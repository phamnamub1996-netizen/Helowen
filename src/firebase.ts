// Zero-Firebase compatibility shim.
// Single Source of Truth is Supabase (`src/lib/supabase.ts`, `src/lib/supabaseAuth.ts`).
// All Firebase SDK (`firebase/app`, `firebase/auth`, `firebase/firestore`) runtime imports have been removed.

import {
  USERNAME_AUTH_DOMAIN,
  extractUsernameFromAuthEmail,
  isMemberSyncEligible,
  normalizeAuthEmail,
  registerWithSupabasePassword,
  sendSupabasePasswordReset,
  signInWithSupabaseGoogle,
  signInWithSupabasePassword,
  signOutSupabase,
  toAppAuthUser,
  updateSupabasePassword,
  type AppAuthUser,
} from './lib/supabaseAuth';

export { USERNAME_AUTH_DOMAIN };

export const db = null;
export const auth: { currentUser: AppAuthUser | null } = { currentUser: null };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((p) => ({
          providerId: p.providerId,
          displayName: p.displayName,
          email: p.email,
          photoUrl: p.photoURL,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error('Data Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function signInWithGoogle(nextPath = '/'): Promise<{ redirecting: true }> {
  return signInWithSupabaseGoogle(nextPath);
}

export function usernameToFirebaseEmail(username: string): string {
  return normalizeAuthEmail(username);
}

export function extractUsernameFromFirebaseEmail(email: string | null | undefined): string {
  return extractUsernameFromAuthEmail(email);
}

export function isFirebaseMemberSyncEligible(user: AppAuthUser | null | undefined): boolean {
  return isMemberSyncEligible(user);
}

export async function registerWithFirebaseUsername(
  username: string,
  password: string,
  displayName: string,
  extraMeta?: { phone?: string; referralCode?: string },
): Promise<{
  user: AppAuthUser | null;
  needsEmailConfirmation?: boolean;
  providerDisabled?: boolean;
  code?: string;
}> {
  const res = await registerWithSupabasePassword(username, password, displayName, extraMeta);
  if (res.error) return { user: null, code: res.error };
  return {
    user: toAppAuthUser(res.user),
    needsEmailConfirmation: res.needsEmailConfirmation,
  };
}

export async function signInWithFirebaseUsername(
  username: string,
  password: string,
): Promise<{ user: AppAuthUser | null; providerDisabled?: boolean; code?: string }> {
  const res = await signInWithSupabasePassword(username, password);
  if (res.error) return { user: null, code: res.error };
  return { user: toAppAuthUser(res.user) };
}

export async function resetFirebaseUserPassword(
  email: string,
): Promise<{ ok: boolean; message?: string; error?: string }> {
  return sendSupabasePasswordReset(email);
}

export async function changeFirebaseUserPassword(
  _currentPassword: string,
  newPassword: string,
): Promise<{ ok: boolean; code?: string }> {
  const res = await updateSupabasePassword(newPassword);
  return res.ok ? { ok: true } : { ok: false, code: res.error };
}

export async function signOutFirebase(): Promise<void> {
  await signOutSupabase();
}
