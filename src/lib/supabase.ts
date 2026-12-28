import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

export const isSupabaseConfigured = (): boolean =>
  Boolean(supabaseUrl && supabaseAnonKey && /^https?:\/\//i.test(supabaseUrl));

let cachedClient: SupabaseClient | null = null;

/**
 * Trả về singleton Supabase client cho frontend (chỉ dùng anon/publishable key).
 * Tuyệt đối không đưa SUPABASE_SERVICE_ROLE_KEY vào biến môi trường VITE_.
 * Trả về `null` nếu môi trường chưa cấu hình biến Supabase để tránh crash UI khi chạy thử.
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!cachedClient) {
    cachedClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return cachedClient;
}

export const supabase: SupabaseClient | null = getSupabaseClient();

export function getSupabaseFunctionsUrl(): string | null {
  if (!isSupabaseConfigured()) return null;
  return `${supabaseUrl.replace(/\/+$/, '')}/functions/v1`;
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
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    ...(supabaseAnonKey ? { apikey: supabaseAnonKey } : {}),
  };
}
