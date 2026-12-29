/**
 * Chuẩn hóa & xác thực tên tài khoản / email và mật khẩu.
 * Xác thực tài khoản & phân quyền quản trị luôn thực hiện phía máy chủ qua Supabase Auth,
 * tuyệt đối không lưu hash mật khẩu hoặc thông tin đăng nhập cứng trong mã nguồn frontend.
 */

const USERNAME_PATTERN = /^[a-z0-9._-]{4,32}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const LOGIN_PASSWORD_PATTERN = /^\d{6}$/;
export const MIN_PASSWORD_LENGTH = 6;
export const MAX_PASSWORD_LENGTH = 128;

const PBKDF2_ITERATIONS = 120_000;
const SALT_BYTES = 16;
const HASH_BITS = 256;

const RESERVED_USERNAMES = new Set(['admin', 'root', 'system', 'superadmin', 'vinclub']);

export const REQUIRED_REFERRAL_CODE = 'V-ECU';

export interface RegistrationValidationInput {
  fullName: string;
  username: string;
  password: string;
  confirmPassword: string;
  phone?: string;
  referralCode?: string;
}

export interface PasswordChangeValidationInput {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export interface ValidationResult {
  ok: boolean;
  error?: string;
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmail(raw: string): boolean {
  return EMAIL_PATTERN.test(normalizeUsername(raw));
}

export function isValidUsername(raw: string): boolean {
  const normalized = normalizeUsername(raw);
  return USERNAME_PATTERN.test(normalized) || EMAIL_PATTERN.test(normalized);
}

export function isReservedAdminUsername(raw: string): boolean {
  return RESERVED_USERNAMES.has(normalizeUsername(raw));
}

export function sanitizeSixDigitPassword(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 6);
}

export function isValidSixDigitPassword(raw: string): boolean {
  return LOGIN_PASSWORD_PATTERN.test(raw);
}

export function isValidAccountPassword(raw: string): boolean {
  return raw.length >= MIN_PASSWORD_LENGTH && raw.length <= MAX_PASSWORD_LENGTH;
}

export function normalizeReferralCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isValidReferralCode(
  raw: string | undefined,
  allowedCodes: readonly string[] = [REQUIRED_REFERRAL_CODE],
  requireReferral = false,
): boolean {
  const normalized = normalizeReferralCode(raw ?? '');
  if (!requireReferral && !normalized) return true;
  if (!normalized) return false;
  const normalizedList = allowedCodes
    .map((c) => normalizeReferralCode(c))
    .filter((c) => c.length > 0);
  const validSet = normalizedList.length > 0 ? normalizedList : [REQUIRED_REFERRAL_CODE];
  return validSet.includes(normalized);
}

export function getPasswordStrength(password: string): {
  level: 0 | 1 | 2 | 3;
  label: string;
} {
  if (!password) return { level: 0, label: '' };
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { level: 1, label: 'Cần ít nhất 6 ký tự' };
  }
  const uniqueChars = new Set(password.split('')).size;
  const sequential = '01234567890123456789';
  const reversed = '98765432109876543210';
  if (uniqueChars <= 2 || sequential.includes(password) || reversed.includes(password)) {
    return { level: 1, label: 'Dễ đoán' };
  }
  if (password.length < 8) {
    return { level: 2, label: 'Trung bình' };
  }
  return { level: 3, label: 'An toàn' };
}

export function validateRegistrationInput(
  input: RegistrationValidationInput,
  referralOptions?: { allowedCodes?: readonly string[]; requireReferral?: boolean },
): ValidationResult {
  const fullName = input.fullName.trim();
  if (fullName.length < 2 || fullName.length > 80) {
    return { ok: false, error: 'Vui lòng nhập họ và tên từ 2 đến 80 ký tự.' };
  }

  const username = normalizeUsername(input.username);
  if (!isValidUsername(username)) {
    return {
      ok: false,
      error:
        'Vui lòng nhập email hợp lệ hoặc tên tài khoản 4–32 ký tự (chữ không dấu, số, dấu chấm, gạch dưới, gạch ngang).',
    };
  }
  if (isReservedAdminUsername(username)) {
    return {
      ok: false,
      error: 'Tên tài khoản này đã được hệ thống sử dụng. Vui lòng chọn tên tài khoản khác.',
    };
  }

  const phoneDigits = (input.phone ?? '').replace(/\D/g, '');
  if (phoneDigits.length > 0 && (phoneDigits.length < 9 || phoneDigits.length > 12)) {
    return { ok: false, error: 'Số điện thoại không hợp lệ (gồm 9–12 chữ số).' };
  }

  if (!isValidAccountPassword(input.password)) {
    return { ok: false, error: 'Mật khẩu đăng nhập phải có ít nhất 6 ký tự.' };
  }
  if (input.password !== input.confirmPassword) {
    return { ok: false, error: 'Mật khẩu xác nhận chưa trùng khớp.' };
  }
  if (
    !isValidReferralCode(
      input.referralCode,
      referralOptions?.allowedCodes,
      referralOptions?.requireReferral ?? false,
    )
  ) {
    return { ok: false, error: 'Mã giới thiệu không hợp lệ.' };
  }

  return { ok: true };
}

export function validatePasswordChangeInput(
  input: PasswordChangeValidationInput,
): ValidationResult {
  if (!input.currentPassword) {
    return { ok: false, error: 'Vui lòng nhập mật khẩu hiện tại.' };
  }
  if (!isValidAccountPassword(input.newPassword)) {
    return { ok: false, error: 'Mật khẩu mới phải có ít nhất 6 ký tự.' };
  }
  if (input.newPassword === input.currentPassword) {
    return { ok: false, error: 'Mật khẩu mới cần khác với mật khẩu hiện tại.' };
  }
  if (input.newPassword !== input.confirmPassword) {
    return { ok: false, error: 'Xác nhận mật khẩu mới chưa trùng khớp.' };
  }
  return { ok: true };
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function randomSaltBytes(): Uint8Array {
  const salt = new Uint8Array(SALT_BYTES);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(salt);
    return salt;
  }
  for (let i = 0; i < SALT_BYTES; i++) {
    salt[i] = Math.floor(Math.random() * 256);
  }
  return salt;
}

async function derivePbkdf2(password: string, salt: Uint8Array): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const saltBuffer = new Uint8Array(salt).buffer as ArrayBuffer;
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    HASH_BITS,
  );
  return new Uint8Array(bits);
}

function fallbackHash(password: string, saltHex: string): Uint8Array {
  const input = new TextEncoder().encode(`vinclub-auth-fb:${saltHex}:${password}`);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const out = new Uint8Array(32);
  for (let round = 0; round < 2048; round++) {
    for (let i = 0; i < input.length; i++) {
      h1 ^= input[i] ^ (round & 0xff);
      h1 = Math.imul(h1, 0x01000193);
      h2 = Math.imul(h2 ^ input[i], 0x85ebca6b);
    }
  }
  for (let i = 0; i < 32; i++) {
    h1 = Math.imul(h1 ^ (i + 19), 0x01000193);
    h2 = Math.imul(h2 ^ (i * 37), 0x85ebca6b);
    out[i] = ((h1 >>> ((i % 4) * 8)) ^ (h2 >>> (((i + 2) % 4) * 8))) & 0xff;
  }
  return out;
}

export async function hashAccountPassword(password: string): Promise<string> {
  const salt = randomSaltBytes();
  const saltHex = bytesToHex(salt);
  if (typeof crypto !== 'undefined' && Boolean(crypto.subtle)) {
    const derived = await derivePbkdf2(password, salt);
    return `pbkdf2_sha256$${saltHex}$${bytesToHex(derived)}`;
  }
  const derived = fallbackHash(password, saltHex);
  return `fb_sha256$${saltHex}$${bytesToHex(derived)}`;
}

export async function verifyAccountPassword(
  password: string,
  storedHash?: string | null,
): Promise<boolean> {
  if (!storedHash || typeof storedHash !== 'string' || !password) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [scheme, saltHex, expectedHex] = parts;
  const salt = hexToBytes(saltHex);
  const expected = hexToBytes(expectedHex);
  if (!salt || !expected) return false;

  if (scheme === 'pbkdf2_sha256') {
    if (typeof crypto === 'undefined' || !crypto.subtle) {
      return false;
    }
    const derived = await derivePbkdf2(password, salt);
    return constantTimeEqual(derived, expected);
  }
  if (scheme === 'fb_sha256') {
    const derived = fallbackHash(password, saltHex);
    return constantTimeEqual(derived, expected);
  }
  return false;
}
