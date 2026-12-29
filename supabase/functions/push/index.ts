import webpush from 'web-push';
import { createServiceClient, verifyRequestUser } from '../_shared/auth.ts';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';

function isAllowedPushHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return false;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) return false;
  const exact = new Set([
    'fcm.googleapis.com',
    'android.googleapis.com',
    'updates.push.services.mozilla.com',
    'web.push.apple.com',
  ]);
  return exact.has(host) || host.endsWith('.push.apple.com') || host.endsWith('.notify.windows.com');
}

function sanitizeImageUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:')) return undefined;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return trimmed;
  } catch {
    return undefined;
  }
  return undefined;
}

function sanitizeAppUrl(raw: unknown, action: string): string {
  if (typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//')) {
    return raw.slice(0, 200);
  }
  return action === 'cskh' ? '/?open=cskh' : '/?open=notifications';
}

function configureVapid(): { ok: boolean; publicKey: string } {
  const publicKey = (Deno.env.get('VAPID_PUBLIC_KEY') ?? '').trim();
  const privateKey = (Deno.env.get('VAPID_PRIVATE_KEY') ?? '').trim();
  const subject = (Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@vinclub.app').trim();
  if (!publicKey || !privateKey) {
    return { ok: false, publicKey };
  }
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return { ok: true, publicKey };
}

async function deliverToUserSubscriptions(
  supabase: ReturnType<typeof createServiceClient>,
  targetUserId: number,
  payload: Record<string, unknown>,
): Promise<number> {
  const { data: subs, error } = await supabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth_secret')
    .eq('user_id', targetUserId);

  if (error || !subs || subs.length === 0) return 0;

  let delivered = 0;
  const body = JSON.stringify(payload);
  for (const sub of subs) {
    try {
      const parsed = new URL(String(sub.endpoint));
      if (parsed.protocol !== 'https:' || !isAllowedPushHost(parsed.hostname)) {
        continue;
      }
      await webpush.sendNotification(
        {
          endpoint: String(sub.endpoint),
          keys: {
            p256dh: String(sub.p256dh),
            auth: String(sub.auth_secret),
          },
        },
        body,
        { TTL: 3600 },
      );
      delivered += 1;
    } catch (err) {
      const statusCode = (err as { statusCode?: number })?.statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await supabase.from('push_subscriptions').delete().eq('id', sub.id);
      }
    }
  }
  return delivered;
}

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  const subPath = url.pathname.replace(/^\/push\/?/, '').replace(/\/+$/, '');

  const preflight = handleCorsPreflight(req, subPath === 'public-key');
  if (preflight) return preflight;

  if (subPath === 'public-key' && req.method === 'GET') {
    const publicKey = (Deno.env.get('VAPID_PUBLIC_KEY') ?? '').trim();
    return jsonResponse(
      req,
      200,
      {
        ok: Boolean(publicKey),
        publicKey: publicKey || null,
      },
      true,
    );
  }

  const caller = await verifyRequestUser(req);
  if (!caller) {
    return jsonResponse(req, 401, { ok: false, error: 'Unauthorized' });
  }

  const supabase = createServiceClient();
  const { data: user } = await supabase
    .from('users')
    .select('id, uid')
    .eq('auth_user_id', caller.id)
    .maybeSingle();

  if (!user) {
    return jsonResponse(req, 404, { ok: false, error: 'User profile not found' });
  }

  if (subPath === 'subscribe' && req.method === 'POST') {
    const body = (await req.json().catch(() => ({}))) as {
      subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
      platform?: string;
    };
    const endpoint = String(body.subscription?.endpoint ?? '').trim();
    const p256dh = String(body.subscription?.keys?.p256dh ?? '').trim();
    const authSecret = String(body.subscription?.keys?.auth ?? '').trim();

    let parsed: URL;
    try {
      parsed = new URL(endpoint);
    } catch {
      return jsonResponse(req, 400, { ok: false, error: 'Invalid push endpoint' });
    }
    if (
      parsed.protocol !== 'https:' ||
      !isAllowedPushHost(parsed.hostname) ||
      !p256dh ||
      !authSecret
    ) {
      return jsonResponse(req, 400, { ok: false, error: 'Unsupported push subscription' });
    }

    const { error } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: user.id,
        endpoint,
        p256dh,
        auth_secret: authSecret,
        platform: String(body.platform ?? 'web').slice(0, 40),
      },
      { onConflict: 'endpoint' },
    );
    if (error) {
      return jsonResponse(req, 500, { ok: false, error: 'Failed to store subscription' });
    }

    const { count } = await supabase
      .from('push_subscriptions')
      .select('id', { head: true, count: 'exact' })
      .eq('user_id', user.id);

    return jsonResponse(req, 200, { ok: true, deviceCount: count ?? 1 });
  }

  if (subPath === 'unsubscribe' && req.method === 'POST') {
    const body = (await req.json().catch(() => ({}))) as { endpoint?: string };
    const endpoint = String(body.endpoint ?? '').trim();
    if (endpoint) {
      await supabase
        .from('push_subscriptions')
        .delete()
        .eq('endpoint', endpoint)
        .eq('user_id', user.id);
    }
    return jsonResponse(req, 200, { ok: true });
  }

  // POST /push/send — chỉ Admin được gửi tới user khác; hội viên chỉ được gửi tới chính mình
  if (subPath === 'send' && req.method === 'POST') {
    const vapid = configureVapid();
    if (!vapid.ok) {
      return jsonResponse(req, 503, { ok: false, error: 'VAPID keys are not configured' });
    }

    const body = (await req.json().catch(() => ({}))) as {
      targetUserId?: string;
      title?: string;
      body?: string;
      tag?: string;
      url?: string;
      image?: string;
      action?: string;
      unreadCount?: number;
    };
    const requestedTarget = String(body.targetUserId ?? '').trim();
    let targetDbId: number | null = null;

    if (!requestedTarget || requestedTarget === user.uid || requestedTarget === caller.id) {
      targetDbId = user.id;
    } else if (caller.isAdmin) {
      if (!/^[a-zA-Z0-9_:-]{1,128}$/.test(requestedTarget)) {
        return jsonResponse(req, 400, { ok: false, error: 'Invalid target user identifier' });
      }
      const { data: targetRow } = await supabase
        .from('users')
        .select('id')
        .or(`uid.eq.${requestedTarget},legacy_firebase_uid.eq.${requestedTarget}`)
        .maybeSingle();
      targetDbId = targetRow?.id ?? null;
    } else {
      return jsonResponse(req, 403, { ok: false, error: 'Forbidden: cannot push to another user' });
    }

    if (!targetDbId) {
      return jsonResponse(req, 404, { ok: false, error: 'Target user not found' });
    }

    const action =
      body.action === 'cskh' || body.action === 'open' ? body.action : 'notifications';
    const image = sanitizeImageUrl(body.image);
    const delivered = await deliverToUserSubscriptions(supabase, targetDbId, {
      title: String(body.title ?? 'VinClub').slice(0, 120),
      body: String(body.body ?? '').slice(0, 400),
      tag: String(body.tag ?? `vinclub-${Date.now()}`).slice(0, 80),
      url: sanitizeAppUrl(body.url, action),
      action,
      ...(image ? { image } : {}),
      ...(typeof body.unreadCount === 'number'
        ? { unreadCount: Math.max(0, Math.floor(body.unreadCount)) }
        : {}),
    });

    return jsonResponse(req, 200, { ok: true, delivered });
  }

  // POST /push/test — gửi thử Web Push tới thiết bị của chính người gọi
  if (subPath === 'test' && req.method === 'POST') {
    const vapid = configureVapid();
    if (!vapid.ok) {
      return jsonResponse(req, 503, { ok: false, error: 'VAPID keys are not configured' });
    }
    const body = (await req.json().catch(() => ({}))) as {
      delaySeconds?: number;
      title?: string;
      body?: string;
    };
    const delaySeconds = Math.min(Math.max(Math.floor(Number(body.delaySeconds ?? 0)), 0), 10);
    if (delaySeconds > 0) {
      await new Promise((resolve) => setTimeout(resolve, delaySeconds * 1000));
    }

    const delivered = await deliverToUserSubscriptions(supabase, user.id, {
      title: String(body.title ?? 'VinClub · Thông báo thử nghiệm').slice(0, 120),
      body: String(body.body ?? 'Kết nối thông báo nền Supabase thành công.').slice(0, 400),
      tag: `vinclub-test-${Date.now()}`,
      url: '/?open=notifications',
      action: 'notifications',
    });

    return jsonResponse(req, 200, {
      ok: delivered > 0,
      scheduled: delaySeconds > 0,
      delaySeconds,
      delivered,
      ...(delivered === 0 ? { error: 'Chưa có thiết bị nào đăng ký nhận Web Push.' } : {}),
    });
  }

  return jsonResponse(req, 404, { ok: false, error: 'Push route not found' });
});
