// Helper xác thực cho Supabase Edge Functions.
// Mọi khóa (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CRON_SECRET) chỉ đọc từ Deno.env,
// tuyệt đối không hardcode trong mã nguồn.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface VerifiedCaller {
  id: string;
  email: string;
  isAdmin: boolean;
}

export function createServiceClient(): SupabaseClient {
  const url = (Deno.env.get('SUPABASE_URL') ?? '').trim();
  const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  if (!url || !serviceKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variable');
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function verifyRequestUser(req: Request): Promise<VerifiedCaller | null> {
  const authHeader = (req.headers.get('authorization') ?? '').trim();
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const url = (Deno.env.get('SUPABASE_URL') ?? '').trim();
  const anonKey = (
    Deno.env.get('SUPABASE_ANON_KEY') ??
    Deno.env.get('SUPABASE_PUBLISHABLE_KEY') ??
    ''
  ).trim();
  if (!url || !anonKey) return null;

  const client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) return null;

  const appRole = data.user.app_metadata?.role;
  return {
    id: data.user.id,
    email: data.user.email ?? '',
    isAdmin: appRole === 'admin',
  };
}

export function timingSafeSecretMatch(expected: string, candidate: string): boolean {
  if (!expected || !candidate) return false;
  const encoder = new TextEncoder();
  const a = encoder.encode(expected);
  const b = encoder.encode(candidate);
  if (a.length !== b.length) return false;

  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function verifyCronSecret(req: Request): boolean {
  const configured = (Deno.env.get('CRON_SECRET') ?? '').trim();
  if (!configured) return false;

  const headerSecret = (req.headers.get('x-cron-secret') ?? '').trim();
  const authHeader = (req.headers.get('authorization') ?? '').trim();
  const bearerValue = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  return (
    timingSafeSecretMatch(configured, headerSecret) ||
    timingSafeSecretMatch(configured, bearerValue)
  );
}
