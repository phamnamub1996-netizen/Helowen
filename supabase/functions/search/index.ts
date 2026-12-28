import { createServiceClient, verifyRequestUser } from '../_shared/auth.ts';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';

const ALLOWED_CATEGORIES = new Set(['feature', 'project', 'news', 'utility']);
const ALLOWED_BRANDS = new Set(['Vinhomes', 'VinFast', 'Vinpearl', 'Quỹ VinGroup']);

function normalizeVietnameseSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeIlikePattern(token: string): string {
  return token.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function mapCatalogRow(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    itemKey: String(row.item_key ?? ''),
    category: String(row.category ?? 'feature'),
    label: String(row.label ?? ''),
    subtitle: String(row.subtitle ?? ''),
    keywords: String(row.keywords ?? ''),
    action: String(row.action ?? ''),
    targetBrand: row.target_brand ? String(row.target_brand) : null,
    badge: row.badge ? String(row.badge) : null,
    hitCount: Number(row.hit_count ?? 0),
    sortOrder: Number(row.sort_order ?? 100),
  };
}

function mapHistoryRow(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    query: String(row.query ?? ''),
    selectedItemKey: row.selected_item_key ? String(row.selected_item_key) : null,
    selectedLabel: row.selected_label ? String(row.selected_label) : null,
    selectedAction: row.selected_action ? String(row.selected_action) : null,
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  const caller = await verifyRequestUser(req);
  if (!caller) {
    return jsonResponse(req, 401, { ok: false, error: 'Unauthorized' });
  }

  try {
    const supabase = createServiceClient();
    const url = new URL(req.url);
    const subPath = url.pathname.replace(/^\/search\/?/, '').replace(/\/+$/, '');

    const { data: appUser } = await supabase
      .from('users')
      .select('id')
      .eq('auth_user_id', caller.id)
      .maybeSingle();

    // GET /search
    if (!subPath && req.method === 'GET') {
      const rawQuery = (url.searchParams.get('q') ?? '').slice(0, 120).trim();
      const rawCategory = (url.searchParams.get('category') ?? '').trim();
      const rawLimit = Number(url.searchParams.get('limit') ?? '12');
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 1), 30) : 12;

      let query = supabase
        .from('search_catalog_items')
        .select(
          'id, item_key, category, label, subtitle, keywords, action, target_brand, badge, hit_count, sort_order',
        );

      if (rawCategory && ALLOWED_CATEGORIES.has(rawCategory)) {
        query = query.eq('category', rawCategory);
      }

      if (rawQuery) {
        const normalized = normalizeVietnameseSearch(rawQuery);
        const tokens = normalized.split(' ').filter(Boolean).slice(0, 6);
        for (const token of tokens) {
          query = query.ilike('search_normalized', `%${escapeIlikePattern(token)}%`);
        }
      }

      const [itemsRes, popularRes, historyRes] = await Promise.all([
        query
          .order('hit_count', { ascending: false })
          .order('sort_order', { ascending: true })
          .limit(limit),
        supabase
          .from('search_catalog_items')
          .select(
            'id, item_key, category, label, subtitle, keywords, action, target_brand, badge, hit_count, sort_order',
          )
          .order('hit_count', { ascending: false })
          .order('sort_order', { ascending: true })
          .limit(6),
        appUser
          ? supabase
              .from('search_history')
              .select('id, query, selected_item_key, selected_label, selected_action, created_at')
              .eq('user_id', appUser.id)
              .order('created_at', { ascending: false })
              .limit(10)
          : Promise.resolve({ data: [], error: null }),
      ]);

      if (itemsRes.error) {
        console.error('search query failed:', itemsRes.error.code);
        return jsonResponse(req, 500, { ok: false, error: 'Search query failed' });
      }

      return jsonResponse(req, 200, {
        ok: true,
        items: (itemsRes.data ?? []).map((r) => mapCatalogRow(r as Record<string, unknown>)),
        popularItems: (popularRes.data ?? []).map((r) =>
          mapCatalogRow(r as Record<string, unknown>),
        ),
        recentHistory: (historyRes.data ?? []).map((r) =>
          mapHistoryRow(r as Record<string, unknown>),
        ),
      });
    }

    // POST /search/history
    if (subPath === 'history' && req.method === 'POST') {
      if (!appUser) {
        return jsonResponse(req, 404, { ok: false, error: 'User profile not found' });
      }
      const body = (await req.json().catch(() => ({}))) as {
        query?: string;
        selectedItemKey?: string;
        selectedLabel?: string;
        selectedAction?: string;
      };
      const cleanQuery = String(body.query ?? '').trim().slice(0, 120);
      if (!cleanQuery) {
        return jsonResponse(req, 400, { ok: false, error: 'Query is required' });
      }

      const { data: inserted, error } = await supabase
        .from('search_history')
        .insert({
          user_id: appUser.id,
          query: cleanQuery,
          normalized_query: normalizeVietnameseSearch(cleanQuery),
          selected_item_key: body.selectedItemKey ? String(body.selectedItemKey).slice(0, 120) : null,
          selected_label: body.selectedLabel ? String(body.selectedLabel).slice(0, 200) : null,
          selected_action: body.selectedAction ? String(body.selectedAction).slice(0, 120) : null,
        })
        .select('id, query, selected_item_key, selected_label, selected_action, created_at')
        .single();

      if (error) {
        return jsonResponse(req, 500, { ok: false, error: 'Failed to save search history' });
      }

      return jsonResponse(req, 200, {
        ok: true,
        entry: mapHistoryRow(inserted as Record<string, unknown>),
      });
    }

    // DELETE /search/history
    if (subPath === 'history' && req.method === 'DELETE') {
      if (!appUser) {
        return jsonResponse(req, 404, { ok: false, error: 'User profile not found' });
      }
      const { error } = await supabase.from('search_history').delete().eq('user_id', appUser.id);
      if (error) {
        return jsonResponse(req, 500, { ok: false, error: 'Failed to clear search history' });
      }
      return jsonResponse(req, 200, { ok: true });
    }

    // DELETE /search/history/:id
    const delMatch = subPath.match(/^history\/(\d+)$/);
    if (delMatch && req.method === 'DELETE') {
      if (!appUser) {
        return jsonResponse(req, 404, { ok: false, error: 'User profile not found' });
      }
      const historyId = Number(delMatch[1]);
      const { data, error } = await supabase
        .from('search_history')
        .delete()
        .eq('id', historyId)
        .eq('user_id', appUser.id)
        .select('id');

      if (error) {
        return jsonResponse(req, 500, { ok: false, error: 'Failed to delete history entry' });
      }
      return jsonResponse(req, 200, { ok: true, deleted: (data?.length ?? 0) > 0 });
    }

    // POST /search/sync (Admin-only)
    if (subPath === 'sync' && req.method === 'POST') {
      if (!caller.isAdmin) {
        return jsonResponse(req, 403, { ok: false, error: 'Forbidden: Admin access required' });
      }
      const body = (await req.json().catch(() => ({}))) as {
        projects?: Array<Record<string, unknown>>;
      };
      const projects = Array.isArray(body.projects) ? body.projects.slice(0, 50) : [];
      if (!projects.length) {
        return jsonResponse(req, 400, { ok: false, error: 'No projects supplied' });
      }

      const upserts = projects
        .filter((p) => typeof p.id === 'string' && typeof p.name === 'string')
        .map((p, idx) => {
          const id = String(p.id).trim().slice(0, 80);
          const name = String(p.name).trim().slice(0, 200);
          const rawBrand = String(p.brand ?? '').trim();
          const brand = ALLOWED_BRANDS.has(rawBrand) ? rawBrand : 'Quỹ VinGroup';
          const subtitle = String(p.subtitle ?? p.location ?? brand).slice(0, 240);
          const keywords = `${name} ${brand} ${subtitle}`.slice(0, 400);
          return {
            item_key: `project:${id}`,
            category: 'project',
            label: name,
            subtitle,
            keywords,
            search_normalized: normalizeVietnameseSearch(keywords),
            action: `project:${id}`,
            target_brand: brand,
            badge: p.rateLabel ? String(p.rateLabel).slice(0, 40) : null,
            sort_order: 20 + idx,
          };
        });

      const { error } = await supabase
        .from('search_catalog_items')
        .upsert(upserts, { onConflict: 'item_key' });

      if (error) {
        return jsonResponse(req, 500, { ok: false, error: 'Failed to sync project catalog' });
      }
      return jsonResponse(req, 200, { ok: true, synced: upserts.length });
    }

    return jsonResponse(req, 405, { ok: false, error: 'Method Not Allowed' });
  } catch (err) {
    console.error('search edge function error:', err instanceof Error ? err.message : 'unknown');
    return jsonResponse(req, 500, { ok: false, error: 'Search service unavailable' });
  }
});
