import { getSupabaseClient } from './supabase';
import type { CardTier } from '../types';

export type StorageBucketName = 'receipts' | 'kyc-docs' | 'cskh-attachments';

export interface QrSessionResult {
  qrSessionId: string;
  refCode: string;
  expiresAt: string;
}

export interface SubmitDepositQrResult {
  txId: number;
  txCode: string;
  status: string;
}

export interface CreateContractAtomicResult {
  contractId: number;
  contractCode: string;
  reconciliationCode: string;
  balanceAfter: number;
  lockedBalanceAfter: number;
}

export interface SupabasePrivilegeRecord {
  id: number;
  privilege_key: string;
  tier: CardTier;
  category: string;
  title: string;
  detail: string;
  sort_order: number;
  is_active: boolean;
}

export async function createServerQrSession(params: {
  amountVnd?: number | null;
  purpose?: 'deposit' | 'payment' | 'transfer';
}): Promise<QrSessionResult> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Chưa cấu hình Supabase.');

  const { data, error } = await client.rpc('create_qr_session', {
    p_amount_vnd: params.amountVnd ?? null,
    p_purpose: params.purpose ?? 'deposit',
  });
  if (error) throw new Error(error.message);

  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown>;
  return {
    qrSessionId: String(row.qr_session_id),
    refCode: String(row.ref_code),
    expiresAt: String(row.expires_at),
  };
}

export async function submitDepositWithServerQr(params: {
  qrRef: string;
  amountVnd: number;
  receiptPath?: string | null;
  receiptSha256?: string | null;
  channel?: string;
  note?: string;
}): Promise<SubmitDepositQrResult> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Chưa cấu hình Supabase.');

  const { data, error } = await client.rpc('submit_deposit_with_qr', {
    p_qr_ref: params.qrRef,
    p_amount_vnd: Math.floor(params.amountVnd),
    p_receipt_path: params.receiptPath ?? null,
    p_receipt_sha256: params.receiptSha256 ?? null,
    p_channel: params.channel ?? 'VietQR',
    p_note: params.note ?? null,
  });
  if (error) throw new Error(error.message);

  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown>;
  return {
    txId: Number(row.tx_id),
    txCode: String(row.tx_code),
    status: String(row.status),
  };
}

export async function createInvestmentContractAtomic(params: {
  projectKey: string;
  principal: number;
  paymentMethod?: 'wallet' | 'vpoint' | 'bank';
  note?: string;
}): Promise<CreateContractAtomicResult> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Chưa cấu hình Supabase.');

  const { data, error } = await client.rpc('create_investment_contract_atomic', {
    p_project_key: params.projectKey,
    p_principal: Math.floor(params.principal),
    p_payment_method: params.paymentMethod ?? 'wallet',
    p_note: params.note ?? null,
  });
  if (error) throw new Error(error.message);

  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown>;
  return {
    contractId: Number(row.contract_id),
    contractCode: String(row.contract_code),
    reconciliationCode: String(row.reconciliation_code),
    balanceAfter: Number(row.balance_after),
    lockedBalanceAfter: Number(row.locked_balance_after),
  };
}

export async function markSupabaseNotificationRead(notifId: number): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  const { error } = await client.rpc('mark_notification_read', { p_notif_id: notifId });
  return !error;
}

export async function ensureMemberProfileSelf(params: {
  displayName?: string | null;
  username?: string | null;
  phone?: string | null;
  referralCode?: string | null;
  avatarUrl?: string | null;
}): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  const { error } = await client.rpc('ensure_member_profile_self', {
    p_display_name: params.displayName ?? null,
    p_username: params.username ?? null,
    p_phone: params.phone ?? null,
    p_referral_code: params.referralCode ?? null,
    p_avatar_url: params.avatarUrl ?? null,
  });
  return !error;
}

export async function updateMyProfileSelf(patch: {
  displayName?: string;
  phone?: string;
  avatarUrl?: string | null;
  info?: Record<string, unknown>;
  infoLocked?: boolean;
  hasWithdrawPin?: boolean;
  withdrawPinHash?: string | null;
  kycStatus?: 'unverified' | 'pending';
  kycFrontPath?: string | null;
  kycBackPath?: string | null;
  cards?: Record<string, unknown>[];
  signedContractIds?: string[];
}): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  const snakePatch: Record<string, unknown> = {};
  if (patch.displayName !== undefined) snakePatch.display_name = patch.displayName;
  if (patch.phone !== undefined) snakePatch.phone = patch.phone;
  if (patch.avatarUrl !== undefined) snakePatch.avatar_url = patch.avatarUrl;
  if (patch.info !== undefined) snakePatch.info = patch.info;
  if (patch.infoLocked !== undefined) snakePatch.info_locked = patch.infoLocked;
  if (patch.hasWithdrawPin !== undefined) snakePatch.has_withdraw_pin = patch.hasWithdrawPin;
  if (patch.withdrawPinHash !== undefined) snakePatch.withdraw_pin_hash = patch.withdrawPinHash;
  if (patch.kycStatus !== undefined) snakePatch.kyc_status = patch.kycStatus;
  if (patch.kycFrontPath !== undefined) snakePatch.kyc_front_path = patch.kycFrontPath;
  if (patch.kycBackPath !== undefined) snakePatch.kyc_back_path = patch.kycBackPath;
  if (patch.cards !== undefined) snakePatch.cards = patch.cards;
  if (patch.signedContractIds !== undefined) {
    snakePatch.signed_contract_ids = patch.signedContractIds;
  }

  const { error } = await client.rpc('update_my_profile_self', {
    p_patch: snakePatch,
  });
  if (error) {
    throw new Error(error.message);
  }
  return true;
}

export async function fetchSupabasePrivileges(): Promise<SupabasePrivilegeRecord[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data, error } = await client
    .from('privileges')
    .select('id, privilege_key, tier, category, title, detail, sort_order, is_active')
    .eq('is_active', true)
    .order('sort_order', { ascending: true });
  if (error || !Array.isArray(data)) return [];
  return data as SupabasePrivilegeRecord[];
}

export async function uploadPrivateAsset(
  bucket: StorageBucketName,
  file: Blob,
  filename: string,
): Promise<string> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Chưa cấu hình Supabase.');

  const { data: userRes } = await client.auth.getUser();
  const authUid = userRes.user?.id;
  if (!authUid) throw new Error('Vui lòng đăng nhập để tải tệp.');

  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  const objectPath = `${authUid}/${Date.now()}_${safeName}`;
  const { error } = await client.storage.from(bucket).upload(objectPath, file, {
    upsert: false,
    contentType: file.type || 'image/jpeg',
  });
  if (error) throw new Error(error.message);
  return objectPath;
}

export async function createPrivateAssetSignedUrl(
  bucket: StorageBucketName,
  objectPath: string,
  expiresInSeconds = 300,
): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client || !objectPath) return null;
  const { data, error } = await client.storage
    .from(bucket)
    .createSignedUrl(objectPath, expiresInSeconds);
  if (error) return null;
  return data.signedUrl;
}

export async function fetchSupabaseProjects() {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data, error } = await client
    .from('investment_projects')
    .select('*')
    .order('sort_order', { ascending: true });
  if (error) return [];
  return data ?? [];
}

export async function fetchSupabaseProjectStatuses(): Promise<Record<string, boolean>> {
  const client = getSupabaseClient();
  if (!client) return {};
  const { data, error } = await client
    .from('project_statuses')
    .select('project_key, is_open');
  if (error || !Array.isArray(data)) return {};
  const map: Record<string, boolean> = {};
  for (const row of data) {
    if (row && typeof row.project_key === 'string' && typeof row.is_open === 'boolean') {
      map[row.project_key] = row.is_open;
    }
  }
  return map;
}

export async function fetchSupabaseMyProfile() {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data: userRes } = await client.auth.getUser();
  if (!userRes.user) return null;
  const { data, error } = await client
    .from('users')
    .select(
      [
        'id',
        'uid',
        'auth_user_id',
        'legacy_firebase_uid',
        'email',
        'username',
        'display_name',
        'member_code',
        'phone',
        'referral_code',
        'avatar_url',
        'registered_at',
        'tier',
        'tier_locked_by_admin',
        'available_balance',
        'locked_project_balance',
        'total_profit_accumulated',
        'kyc_status',
        'kyc_front_path',
        'kyc_back_path',
        'kyc_submitted_at',
        'kyc_approved_at',
        'kyc_reject_reason',
        'info',
        'info_locked',
        'has_withdraw_pin',
        'withdraw_pin_hash',
        'cards',
        'vouchers',
        'signed_contract_ids',
        'account_locked',
        'account_lock_reason',
        'withdraw_locked',
        'withdraw_lock_reason',
        'daily_interest_enabled',
        'last_interest_date',
        'cskh_cleared_before_ms',
        'is_online',
        'last_active_at',
        'row_version',
      ].join(', '),
    )
    .or(`auth_user_id.eq.${userRes.user.id},uid.eq.${userRes.user.id}`)
    .maybeSingle();
  if (error) return null;
  return data as Record<string, unknown> | null;
}

export async function fetchSupabaseMyLedger(limitCount = 50) {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data, error } = await client
    .from('ledger_entries')
    .select(
      'id, entry_key, tx_id, direction, amount_vnd, balance_before, balance_after, reason_code, created_at',
    )
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) return [];
  return data ?? [];
}

export async function fetchSupabaseCskhMessages(limitCount = 100) {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data, error } = await client
    .from('cskh_messages')
    .select('id, msg_key, sender_role, sender_name, body, attachment_paths, time_label, sent_at')
    .order('sent_at', { ascending: true })
    .limit(limitCount);
  if (error) return [];
  return data ?? [];
}

export async function sendSupabaseCskhMessage(params: {
  senderName: string;
  body: string;
  attachmentPaths?: string[];
  timeLabel?: string;
}): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  const profile = await fetchSupabaseMyProfile();
  if (!profile || typeof profile.id !== 'number') return false;
  const { error } = await client.from('cskh_messages').insert({
    msg_key: `cskh_${profile.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    user_id: profile.id,
    sender_role: 'user',
    sender_name: params.senderName.slice(0, 120),
    body: params.body.slice(0, 2000),
    attachment_paths: params.attachmentPaths ?? [],
    time_label: params.timeLabel ?? null,
  });
  return !error;
}

export interface RedeemGiftAtomicResult {
  txId: number;
  txCode: string;
  newBalance: number;
  newTier: string;
  alreadyProcessed: boolean;
}

export async function redeemGiftAtomic(params: {
  idempotencyKey: string;
  title: string;
  costVnd: number;
  voucher?: Record<string, unknown> | null;
  note?: string;
}): Promise<RedeemGiftAtomicResult> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Chưa cấu hình Supabase.');

  const { data, error } = await client.rpc('redeem_gift_atomic', {
    p_idempotency_key: params.idempotencyKey,
    p_title: params.title,
    p_cost_vnd: Math.floor(Math.abs(params.costVnd)),
    p_voucher: params.voucher ?? null,
    p_note: params.note ?? null,
  });
  if (error) throw new Error(error.message);

  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown>;
  return {
    txId: Number(row.tx_id),
    txCode: String(row.tx_code),
    newBalance: Number(row.new_balance),
    newTier: String(row.new_tier),
    alreadyProcessed: Boolean(row.already_processed),
  };
}

export interface WithdrawRequestAtomicResult {
  txId: number;
  txCode: string;
  status: string;
  newBalance: number;
  newTier: string;
  alreadyProcessed: boolean;
}

export async function withdrawRequestAtomic(params: {
  idempotencyKey: string;
  amountVnd: number;
  channel?: string;
  note?: string;
}): Promise<WithdrawRequestAtomicResult> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Chưa cấu hình Supabase.');

  const { data, error } = await client.rpc('withdraw_request_atomic', {
    p_idempotency_key: params.idempotencyKey,
    p_amount_vnd: Math.floor(Math.abs(params.amountVnd)),
    p_channel: params.channel ?? 'Chuyển khoản ngân hàng',
    p_note: params.note ?? null,
  });
  if (error) throw new Error(error.message);

  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown>;
  return {
    txId: Number(row.tx_id),
    txCode: String(row.tx_code),
    status: String(row.status),
    newBalance: Number(row.new_balance),
    newTier: String(row.new_tier),
    alreadyProcessed: Boolean(row.already_processed),
  };
}

export async function updateMyPresence(isOnline: boolean): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  const { error } = await client.rpc('update_presence_self', {
    p_is_online: Boolean(isOnline),
  });
  return !error;
}

export async function appendSignedContractIdsSelf(contractIds: string[]): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || contractIds.length === 0) return false;
  const { error } = await client.rpc('append_signed_contract_ids_self', {
    p_contract_ids: contractIds,
  });
  return !error;
}

export async function submitDepositRequestSelf(params: {
  txKey: string;
  txCode: string;
  amountVnd: number;
  channel?: string;
  note?: string;
  receiptPath?: string;
}): Promise<{ txId: number; txCode: string; status: string } | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.rpc('submit_deposit_request_self', {
    p_tx_key: params.txKey,
    p_tx_code: params.txCode,
    p_amount_vnd: Math.floor(Math.abs(params.amountVnd)),
    p_channel: params.channel ?? 'Chuyển khoản ngân hàng',
    p_note: params.note ?? null,
    p_receipt_path: params.receiptPath ?? null,
  });
  if (error) throw new Error(error.message);
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    txId: Number(row.tx_id ?? 0),
    txCode: String(row.tx_code ?? params.txCode),
    status: String(row.status ?? 'pending'),
  };
}

export async function markDirectMessageReadSelf(msgKey: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || !msgKey) return false;
  const { error } = await client.rpc('mark_direct_message_read_self', {
    p_msg_key: msgKey,
  });
  return !error;
}

export async function signDirectMessageContractSelf(params: {
  msgKey: string;
  signerName: string;
  signaturePath: string;
}): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || !params.msgKey) return false;
  const { error } = await client.rpc('sign_direct_message_contract_self', {
    p_msg_key: params.msgKey,
    p_signer_name: params.signerName,
    p_signature_path: params.signaturePath,
  });
  if (error) throw new Error(error.message);
  return true;
}

export async function fetchSupabaseAppSettings(): Promise<Record<string, Record<string, unknown>>> {
  const client = getSupabaseClient();
  if (!client) return {};
  const { data, error } = await client
    .from('app_settings')
    .select('setting_key, value');
  if (error || !Array.isArray(data)) return {};
  const map: Record<string, Record<string, unknown>> = {};
  for (const row of data) {
    if (row && typeof row.setting_key === 'string' && row.value && typeof row.value === 'object') {
      map[row.setting_key] = row.value as Record<string, unknown>;
    }
  }
  return map;
}

export async function fetchSupabaseDirectMessages(limitCount = 80) {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data, error } = await client
    .from('direct_messages')
    .select(
      'id, msg_key, kind, target_user_id, target_scope, sender, title, body, image_url, event_type, project_key, project_name, requires_signature, contract_status, contract_code, signed_at, signed_by_name, signature_path, read_by_user_ids, created_at',
    )
    .order('created_at', { ascending: false })
    .limit(limitCount);
  if (error) return [];
  return data ?? [];
}

