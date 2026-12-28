// Helper CORS cho Supabase Edge Functions.
// Cấu hình danh sách domain được phép qua biến môi trường ALLOWED_ORIGINS (phân tách bằng dấu phẩy).

const DEFAULT_DEV_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
];

function getAllowedOrigins(): string[] {
  const raw = (Deno.env.get('ALLOWED_ORIGINS') ?? '').trim();
  if (!raw) return DEFAULT_DEV_ORIGINS;
  return raw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

export function buildCorsHeaders(req: Request, allowPublic = false): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const allowed = getAllowedOrigins();

  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
  };

  if (allowPublic && !origin) {
    headers['Access-Control-Allow-Origin'] = '*';
  } else if (origin && allowed.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }

  return headers;
}

export function handleCorsPreflight(req: Request, allowPublic = false): Response | null {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req, allowPublic) });
  }
  return null;
}

export function jsonResponse(
  req: Request,
  status: number,
  body: unknown,
  allowPublic = false,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...buildCorsHeaders(req, allowPublic),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
