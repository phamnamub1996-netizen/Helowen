import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import { getSupabaseClient } from './supabase';

export const BOOTSTRAP_ADMIN_EMAIL = 'phamnamub1996@gmail.com';
export const BOOTSTRAP_ADMIN_UID = 'vLb30CBb7bMTLsYgBCjZCgBc3c53';
export const USERNAME_AUTH_DOMAIN = 'member.vinclub.app';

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
  error?: string;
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
          : null,
    photoURL: typeof meta.avatar_url === 'string' ? meta.avatar_url : null,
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
  return email.endsWith(`@${USERNAME_AUTH_DOMAIN}`);
}

export async function getSupabaseSession(): Promise<Session | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error) return null;
  return data.session ?? null;
}

export async function getSupabaseCurrentUser(): Promise<User | null> {
  const session = await getSupabaseSession();
  return session?.user ?? null;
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
      error: 'Chưa cấu hình VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY.',
    };
  }
  const email = normalizeAuthEmail(usernameOrEmail);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    return { user: null, session: null, error: error.message };
  }
  return { user: data.user, session: data.session };
}

export async function registerWithSupabasePassword(
  usernameOrEmail: string,
  password: string,
  displayName?: string,
): Promise<SupabaseAuthResult> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      user: null,
      session: null,
      error: 'Chưa cấu hình VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY.',
    };
  }
  const email = normalizeAuthEmail(usernameOrEmail);
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: displayName?.trim() ? { data: { display_name: displayName.trim() } } : undefined,
  });
  if (error) {
    return { user: null, session: null, error: error.message };
  }
  return { user: data.user, session: data.session };
}

export async function signInWithSupabaseGoogle(): Promise<AppAuthUser> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Chưa cấu hình VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY.');
  }
  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
    },
  });
  if (error) throw new Error(error.message);
  const user = await getSupabaseCurrentUser();
  const adapted = toAppAuthUser(user);
  if (!adapted) {
    throw new Error('Đang chuyển hướng đăng nhập Google qua Supabase Auth.');
  }
  return adapted;
}

export async function updateSupabasePassword(
  newPassword: string,
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: 'Chưa cấu hình Supabase.' };
  }
  const { error } = await client.auth.updateUser({ password: newPassword });
  if (error) return { ok: false, error: error.message };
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
  callback: (user: AppAuthUser | null) => void,
): () => void {
  const client = getSupabaseClient();
  if (!client) {
    callback(null);
    return () => undefined;
  }

  let cancelled = false;
  void getSupabaseSession().then((session) => {
    if (!cancelled) {
      callback(toAppAuthUser(session?.user));
    }
  });

  const unsub = onSupabaseAuthChange((_event, session) => {
    if (!cancelled) {
      callback(toAppAuthUser(session?.user));
    }
  });

  return () => {
    cancelled = true;
    unsub();
  };
}
