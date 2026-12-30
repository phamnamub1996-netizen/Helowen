import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import { getSupabaseClient, verifyAndRefreshSession } from './supabase';

export const USERNAME_AUTH_DOMAIN = 'member.vinclub.app';
export const AUTH_CALLBACK_PATH = '/auth/callback';
export const AUTH_RESET_PASSWORD_PATH = '/auth/reset-password';

export interface AppAuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
  isAnonymous: boolean;
  tenantId: string | null;
  providerData: Array<{
    providerId: string;
    displayName: string | null;
    email: string | null;
    photoURL: string | null;
  }>;
  appMetadata: Record<string, unknown>;
}

export interface SupabaseAuthResult {
  user: User | null;
  session: Session | null;
  needsEmailConfirmation?: boolean;
  error?: string;
}

export interface AuthCallbackResult {
  handled: boolean;
  ok: boolean;
  isRecovery?: boolean;
  nextPath?: string;
  error?: string;
}

function getAppBasePath(): string {
  const raw = typeof import.meta.env?.BASE_URL === 'string' ? import.meta.env.BASE_URL.trim() : '/';
  if (!raw || raw === '/') return '';
  return `/${raw.replace(/^\/+|\/+$/g, '')}`;
}

function getAppOrigin(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  return `${window.location.origin}${getAppBasePath()}`;
}

function mapSupabaseAuthErrorVi(rawMessage: string): string {
  const msg = rawMessage.toLowerCase();
  if (msg.includes('invalid login credentials')) {
    return 'Email/tên tài khoản hoặc mật khẩu không chính xác.';
  }
  if (msg.includes('email not confirmed')) {
    return 'Email chưa được xác nhận. Vui lòng kiểm tra hộp thư để kích hoạt tài khoản.';
  }
  if (msg.includes('user already registered') || msg.includes('already been registered')) {
    return 'Tài khoản hoặc email này đã được đăng ký. Vui lòng đăng nhập.';
  }
  if (msg.includes('password should be at least')) {
    return 'Mật khẩu phải có tối thiểu 6 ký tự.';
  }
  if (msg.includes('rate limit') || msg.includes('too many requests')) {
    return 'Bạn thao tác quá nhanh. Vui lòng đợi một chút rồi thử lại.';
  }
  if (msg.includes('provider is not enabled')) {
    return 'Đăng nhập Google chưa được bật trên Supabase Dashboard (Authentication → Providers → Google).';
  }
  if (msg.includes('invalid path specified in request url') || msg.includes('pgrst125')) {
    return 'URL Supabase chưa đúng. Hãy dùng Project URL gốc (ví dụ https://<PROJECT_REF>.supabase.co), không thêm /rest/v1.';
  }
  return rawMessage;
}

export function toAppAuthUser(user: User | null | undefined): AppAuthUser | null {
  if (!user) return null;
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const appMeta = (user.app_metadata ?? {}) as Record<string, unknown>;
  const provider =
    typeof appMeta.provider === 'string' && appMeta.provider.trim()
      ? appMeta.provider.trim()
      : 'email';
  return {
    uid: user.id,
    email: user.email ?? null,
    displayName:
      typeof meta.display_name === 'string'
        ? meta.display_name
        : typeof meta.full_name === 'string'
          ? meta.full_name
          : typeof meta.name === 'string'
            ? meta.name
            : null,
    photoURL:
      typeof meta.avatar_url === 'string'
        ? meta.avatar_url
        : typeof meta.picture === 'string'
          ? meta.picture
          : null,
    emailVerified: Boolean(user.email_confirmed_at),
    isAnonymous: false,
    tenantId: null,
    providerData: [
      {
        providerId: provider === 'email' ? 'password' : provider,
        displayName:
          typeof meta.display_name === 'string'
            ? meta.display_name
            : typeof meta.full_name === 'string'
              ? meta.full_name
              : null,
        email: user.email ?? null,
        photoURL: typeof meta.avatar_url === 'string' ? meta.avatar_url : null,
      },
    ],
    appMetadata: appMeta,
  };
}

export function normalizeAuthEmail(usernameOrEmail: string): string {
  const normalized = usernameOrEmail.trim().toLowerCase();
  if (normalized.includes('@')) return normalized;
  return `${normalized}@${USERNAME_AUTH_DOMAIN}`;
}

export function extractUsernameFromAuthEmail(email: string | null | undefined): string {
  const normalized = (email ?? '').trim().toLowerCase();
  const suffix = `@${USERNAME_AUTH_DOMAIN}`;
  if (normalized.endsWith(suffix)) {
    return normalized.slice(0, -suffix.length);
  }
  return normalized;
}

export function isSupabaseAdminUser(user: User | AppAuthUser | null | undefined): boolean {
  if (!user) return false;
  const appMeta = 'app_metadata' in user ? user.app_metadata : user.appMetadata;
  return appMeta?.role === 'admin';
}

export function isMemberSyncEligible(user: AppAuthUser | null | undefined): boolean {
  if (!user) return false;
  if (user.emailVerified) return true;
  const email = (user.email ?? '').trim().toLowerCase();
  return email.endsWith(`@${USERNAME_AUTH_DOMAIN}`) || Boolean(user.uid);
}

export async function getSupabaseSession(): Promise<Session | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error) return null;
  return data.session ?? null;
}

export async function getSupabaseCurrentUser(): Promise<User | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.auth.getUser();
  if (error) return null;
  return data.user ?? null;
}

/**
 * Chủ động làm mới & xác thực phiên Supabase Auth bằng `getClaims()` / `getUser()`.
 */
export async function refreshSupabaseBrowserSession(): Promise<{
  authenticated: boolean;
  userId: string | null;
  role: string | null;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { authenticated: false, userId: null, role: null };
  }
  return verifyAndRefreshSession(client);
}

export async function signInWithSupabasePassword(
  usernameOrEmail: string,
  password: string,
): Promise<SupabaseAuthResult> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      user: null,
      session: null,
      error: 'Chưa cấu hình VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY.',
    };
  }
  const email = normalizeAuthEmail(usernameOrEmail);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    return { user: null, session: null, error: mapSupabaseAuthErrorVi(error.message) };
  }
  return { user: data.user, session: data.session };
}

export async function registerWithSupabasePassword(
  usernameOrEmail: string,
  password: string,
  displayName?: string,
  extraMeta?: { phone?: string; referralCode?: string },
): Promise<SupabaseAuthResult> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      user: null,
      session: null,
      error: 'Chưa cấu hình VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY.',
    };
  }
  const email = normalizeAuthEmail(usernameOrEmail);
  const cleanUsername = extractUsernameFromAuthEmail(email);
  const origin = getAppOrigin();
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: origin ? `${origin}${AUTH_CALLBACK_PATH}` : undefined,
      data: {
        ...(displayName?.trim() ? { display_name: displayName.trim() } : {}),
        username: cleanUsername,
        ...(extraMeta?.phone?.trim() ? { phone: extraMeta.phone.trim() } : {}),
        ...(extraMeta?.referralCode?.trim() ? { referral_code: extraMeta.referralCode.trim() } : {}),
      },
    },
  });
  if (error) {
    return { user: null, session: null, error: mapSupabaseAuthErrorVi(error.message) };
  }
  return {
    user: data.user,
    session: data.session,
    needsEmailConfirmation: Boolean(data.user && !data.session),
  };
}

export async function sendSupabasePasswordReset(
  usernameOrEmail: string,
): Promise<{ ok: boolean; message?: string; error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      ok: false,
      error: 'Chưa cấu hình VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY.',
    };
  }
  const trimmed = usernameOrEmail.trim().toLowerCase();
  if (!trimmed || !trimmed.includes('@')) {
    return {
      ok: false,
      error: 'Vui lòng nhập địa chỉ email hợp lệ đã liên kết với tài khoản để nhận liên kết đặt lại mật khẩu.',
    };
  }
  const origin = getAppOrigin();
  const redirectTo = origin
    ? `${origin}${AUTH_CALLBACK_PATH}?next=${encodeURIComponent(AUTH_RESET_PASSWORD_PATH)}`
    : undefined;
  const { error } = await client.auth.resetPasswordForEmail(trimmed, { redirectTo });
  if (error) {
    return { ok: false, error: mapSupabaseAuthErrorVi(error.message) };
  }
  return {
    ok: true,
    message:
      'Nếu email tồn tại trong hệ thống, liên kết đặt lại mật khẩu đã được gửi. Vui lòng kiểm tra hộp thư (kể cả mục Spam).',
  };
}

export async function signInWithSupabaseGoogle(nextPath = '/'): Promise<{ redirecting: true }> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Chưa cấu hình VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY.');
  }
  const origin = getAppOrigin();
  const safeNext = nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/';
  const redirectTo = origin
    ? `${origin}${AUTH_CALLBACK_PATH}${safeNext !== '/' ? `?next=${encodeURIComponent(safeNext)}` : ''}`
    : undefined;

  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      queryParams: {
        access_type: 'offline',
        prompt: 'select_account',
      },
    },
  });
  if (error) {
    throw new Error(mapSupabaseAuthErrorVi(error.message));
  }
  return { redirecting: true };
}

/**
 * Xử lý OAuth PKCE callback (`/auth/callback?code=...`) và liên kết khôi phục mật khẩu (`/auth/reset-password`).
 * Luôn dọn sạch tham số query/hash nhạy cảm khỏi URL sau khi đổi phiên thành công.
 */
export async function handleSupabaseAuthCallback(): Promise<AuthCallbackResult> {
  if (typeof window === 'undefined') {
    return { handled: false, ok: false };
  }

  const url = new URL(window.location.href);
  const basePath = getAppBasePath();
  const rawPathname = url.pathname.replace(/\/+$/, '') || '/';
  const pathname =
    basePath && rawPathname.startsWith(basePath)
      ? rawPathname.slice(basePath.length) || '/'
      : rawPathname;
  const code = url.searchParams.get('code');
  const errorDesc =
    url.searchParams.get('error_description') || url.searchParams.get('error');
  const nextRaw = url.searchParams.get('next') || '/';
  const nextPath = nextRaw.startsWith('/') && !nextRaw.startsWith('//') ? nextRaw : '/';
  const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
  const typeParam = url.searchParams.get('type') || hashParams.get('type');
  const isRecovery =
    typeParam === 'recovery' ||
    pathname === AUTH_RESET_PASSWORD_PATH ||
    nextPath === AUTH_RESET_PASSWORD_PATH;

  if (pathname !== AUTH_CALLBACK_PATH && !code && !errorDesc && !isRecovery) {
    return { handled: false, ok: true };
  }

  const toPublicPath = (p: string) => `${basePath}${p === '/' ? '/' : p}`;

  if (errorDesc) {
    window.history.replaceState({}, '', toPublicPath('/'));
    return {
      handled: true,
      ok: false,
      error: mapSupabaseAuthErrorVi(errorDesc),
    };
  }

  const client = getSupabaseClient();
  if (!client) {
    return {
      handled: true,
      ok: false,
      error: 'Chưa cấu hình VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY.',
    };
  }

  if (code) {
    // getSession() đợi SDK hoàn tất detectSessionInUrl (PKCE auto-exchange) trước để tránh đổi code 2 lần
    const existing = await client.auth.getSession();
    if (!existing.data.session) {
      const { error } = await client.auth.exchangeCodeForSession(code);
      if (error) {
        window.history.replaceState({}, '', toPublicPath('/'));
        return {
          handled: true,
          ok: false,
          error: mapSupabaseAuthErrorVi(error.message),
        };
      }
    } else {
      await verifyAndRefreshSession(client);
    }
  } else {
    await verifyAndRefreshSession(client);
  }

  const targetPath = isRecovery ? AUTH_RESET_PASSWORD_PATH : nextPath;
  if (pathname === AUTH_CALLBACK_PATH || code) {
    window.history.replaceState({}, '', toPublicPath(targetPath));
  }

  return {
    handled: true,
    ok: true,
    isRecovery,
    nextPath: targetPath,
  };
}

export async function updateSupabasePassword(
  newPassword: string,
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: 'Chưa cấu hình Supabase.' };
  }
  const { error } = await client.auth.updateUser({ password: newPassword });
  if (error) return { ok: false, error: mapSupabaseAuthErrorVi(error.message) };
  return { ok: true };
}

export async function signOutSupabase(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  await client.auth.signOut();
}

export function onSupabaseAuthChange(
  callback: (event: AuthChangeEvent, session: Session | null) => void,
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => undefined;
  const { data } = client.auth.onAuthStateChange(callback);
  return () => {
    data.subscription.unsubscribe();
  };
}

export function onAppAuthStateChanged(
  callback: (user: AppAuthUser | null, event?: AuthChangeEvent) => void,
): () => void {
  const client = getSupabaseClient();
  if (!client) {
    callback(null);
    return () => undefined;
  }

  let cancelled = false;
  void (async () => {
    await verifyAndRefreshSession(client);
    const session = await getSupabaseSession();
    if (!cancelled) {
      callback(toAppAuthUser(session?.user), 'INITIAL_SESSION');
    }
  })();

  const unsub = onSupabaseAuthChange((event, session) => {
    if (!cancelled) {
      callback(toAppAuthUser(session?.user), event);
    }
  });

  return () => {
    cancelled = true;
    unsub();
  };
}
