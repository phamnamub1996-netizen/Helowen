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

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  const url = new URL(req.url);
  const subPath = url.pathname.replace(/^\/push\/?/, '').replace(/\/+$/, '');

  if (subPath === 'public-key' && req.method === 'GET') {
    const publicKey = (Deno.env.get('VAPID_PUBLIC_KEY') ?? '').trim();
    return jsonResponse(req, 200, {
      ok: Boolean(publicKey),
      publicKey: publicKey || null,
    }, true);
  }

  const caller = await verifyRequestUser(req);
  if (!caller) {
    return jsonResponse(req, 401, { ok: false, error: 'Unauthorized' });
  }

  const supabase = createServiceClient();
  const { data: user } = await supabase
    .from('users')
    .select('id')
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
    if (parsed.protocol !== 'https:' || !isAllowedPushHost(parsed.hostname) || !p256dh || !authSecret) {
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

  return jsonResponse(req, 404, { ok: false, error: 'Push route not found' });
});
