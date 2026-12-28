import { createServiceClient } from '../_shared/auth.ts';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req, true);
  if (preflight) return preflight;

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return jsonResponse(req, 405, { ok: false, error: 'Method Not Allowed' }, true);
  }

  const startedAt = Date.now();
  let dbConnected = false;

  try {
    const supabase = createServiceClient();
    const { error } = await supabase
      .from('investment_projects')
      .select('id', { head: true, count: 'exact' })
      .limit(1);
    dbConnected = !error;
  } catch {
    dbConnected = false;
  }

  return jsonResponse(
    req,
    dbConnected ? 200 : 503,
    {
      ok: dbConnected,
      status: dbConnected ? 'ok' : 'degraded',
      service: 'vinclub-supabase-edge',
      serverTime: new Date().toISOString(),
      latencyMs: Date.now() - startedAt,
      db: { connected: dbConnected },
    },
    true,
  );
});
