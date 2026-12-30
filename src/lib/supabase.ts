import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { normalizeSupabaseProjectUrl } from './supabaseUrl';

let cachedClient: SupabaseClient | null = null;

function readViteEnv(key: 'VITE_SUPABASE_URL' | 'VITE_SUPABASE_PUBLISHABLE_KEY'): string {
  const value = import.meta.env?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

export function getSupabaseUrl(): string {
  return normalizeSupabaseProjectUrl(readViteEnv('VITE_SUPABASE_URL'));
}

export function getSupabasePublishableKey(): string {
  return readViteEnv('VITE_SUPABASE_PUBLISHABLE_KEY');
}

export const isSupabaseConfigured = (): boolean =>
  Boolean(getSupabaseUrl() && getSupabasePublishableKey());

/**
 * Singleton Supabase client cho Vite SPA.
 * Chỉ đọc VITE_SUPABASE_URL và VITE_SUPABASE_PUBLISHABLE_KEY (không bao giờ dùng SERVICE_ROLE_KEY trên frontend).
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (cachedClient) return cachedClient;
  const url = getSupabaseUrl();
  const publishableKey = getSupabasePublishableKey();
  if (!url || !publishableKey) return null;

  cachedClient = createClient(url, publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: 'pkce',
    },
  });
  return cachedClient;
}

export const supabase: SupabaseClient | null = getSupabaseClient();

/**
 * Xác thực & tự làm mới phiên đăng nhập hiện tại qua getClaims() (fallback getUser()).
 */
export async function verifyAndRefreshSession(
  client: SupabaseClient,
): Promise<{
  authenticated: boolean;
  userId: string | null;
  role: string | null;
}> {
  const authApi = client.auth as unknown as {
    getClaims?: () => Promise<{
      data?: { claims?: Record<string, unknown> } | null;
      error?: unknown;
    }>;
  };

  if (typeof authApi.getClaims === 'function') {
    try {
      const { data, error } = await authApi.getClaims();
      if (!error && data?.claims && typeof data.claims.sub === 'string') {
        const appMeta = (data.claims.app_metadata ?? {}) as Record<string, unknown>;
        return {
          authenticated: true,
          userId: data.claims.sub,
          role: typeof appMeta.role === 'string' ? appMeta.role : null,
        };
      }
    } catch {
      // Fallback sang getUser() nếu môi trường chưa hỗ trợ JWKS getClaims()
    }
  }

  try {
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) {
      return { authenticated: false, userId: null, role: null };
    }
    const appMeta = (data.user.app_metadata ?? {}) as Record<string, unknown>;
    return {
      authenticated: true,
      userId: data.user.id,
      role: typeof appMeta.role === 'string' ? appMeta.role : null,
    };
  } catch {
    return { authenticated: false, userId: null, role: null };
  }
}

export function getSupabaseFunctionsUrl(): string | null {
  const url = getSupabaseUrl();
  if (!url || !getSupabasePublishableKey()) return null;
  return `${url.replace(/\/+$/, '')}/functions/v1`;
}

export async function getSupabaseAccessToken(): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data, error } = await client.auth.getSession();
    if (error) return null;
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

export async function getSupabaseAuthHeaders(
  options?: { required?: boolean },
): Promise<Record<string, string> | null> {
  const token = await getSupabaseAccessToken();
  if (!token) {
    if (options?.required) {
      throw new Error('Chưa đăng nhập phiên Supabase Auth hợp lệ.');
    }
    return null;
  }
  const publishableKey = getSupabasePublishableKey();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    ...(publishableKey ? { apikey: publishableKey } : {}),
  };
}
