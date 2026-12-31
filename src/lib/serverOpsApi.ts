import {
  getSupabaseAccessToken,
  getSupabaseFunctionsUrl,
  getSupabasePublishableKey,
} from './supabase';
import type { CardTier, DirectInboxMessage, Voucher } from '../types';

export interface ServerWheelSpinRecord {
  id: number;
  label: string;
  time: string;
  kind: 'points' | 'voucher' | 'miss';
}

export interface ServerWheelState {
  dayKey: string;
  dailyTopUpAmount: number;
  milestoneSpins: number;
  extraSpins: number;
  spinsUsed: number;
  availableSpins: number;
  history: ServerWheelSpinRecord[];
}

export interface BuyWheelSpinResponse {
  ok: true;
  points: number;
  tier: CardTier;
  wheelState: ServerWheelState;
}

export interface SpinWheelResponse {
  ok: true;
  prizeIndex: number;
  prizeId: string;
  kind: 'points' | 'voucher' | 'miss';
  amount?: number;
  points: number;
  tier: CardTier;
  vouchers: Voucher[];
  wheelState: ServerWheelState;
}

export interface AdminDeleteUserResponse {
  ok: true;
  uid: string;
  userId?: number;
  authDeleted?: boolean;
  deletedSubdocs: number;
  deletedDirectMessages: number;
  deletedNotifications: number;
}

export interface AdminTxDecisionResponse {
  ok: true;
  uid: string;
  txId: string;
  status: 'completed' | 'failed';
  points: number;
  tier: CardTier;
  note: string;
  notice: DirectInboxMessage;
}

export interface AdminKycDecisionResponse {
  ok: true;
  uid: string;
  kycStatus: 'verified' | 'unverified';
  kycApprovedAt: number | null;
  kycRejectReason: string | null;
  notice: DirectInboxMessage;
}

export interface AdminUpdateTierResponse {
  ok: true;
  uid: string;
  tier: CardTier;
  tierLockedByAdmin: boolean;
  notice: DirectInboxMessage;
}

export interface AdminResetPasswordResponse {
  ok: true;
  uid: string;
}

export interface DailyInterestRunResponse {
  ok: true;
  skippedBeforeCutoff?: boolean;
  timezone?: string;
  payoutTime?: string;
  vietnamNow?: {
    dateKey: string;
  };
  summary?: {
    scanned: number;
    creditedCount: number;
    alreadyProcessedCount: number;
    skippedCount: number;
    failedCount: number;
    totalInterestPaid: number;
  };
}

export interface DailyInterestRunSuccessResponse extends DailyInterestRunResponse {
  skippedBeforeCutoff?: false;
  vietnamNow: { dateKey: string };
  summary: NonNullable<DailyInterestRunResponse['summary']>;
}

export class ServerOpsError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status = 500, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function resolveFunctionUrl(path: string): string {
  const base = getSupabaseFunctionsUrl();
  if (!base) {
    throw new ServerOpsError(
      'Chưa cấu hình VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY để gọi Supabase Edge Functions.',
      503,
      'SUPABASE_NOT_CONFIGURED',
    );
  }
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

async function getBearerHeaders(): Promise<Record<string, string>> {
  const token = await getSupabaseAccessToken();
  if (!token) {
    throw new ServerOpsError(
      'Vui lòng đăng nhập lại (Supabase Auth) để thực hiện thao tác bảo mật.',
      401,
      'AUTH_REQUIRED',
    );
  }
  const publishableKey = getSupabasePublishableKey();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    ...(publishableKey ? { apikey: publishableKey } : {}),
  };
}

async function requestJson<T>(functionPath: string, init: RequestInit): Promise<T> {
  const res = await fetch(resolveFunctionUrl(functionPath), init);
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }
  if (!res.ok || data.ok !== true) {
    const message =
      typeof data.error === 'string' && data.error.trim().length > 0
        ? data.error
        : `Lỗi máy chủ Supabase (${res.status}).`;
    const code = typeof data.code === 'string' ? data.code : undefined;
    throw new ServerOpsError(message, res.status, code);
  }
  return data as unknown as T;
}

export async function fetchServerWheelState(): Promise<ServerWheelState> {
  const headers = await getBearerHeaders();
  const res = await requestJson<{ ok: true; wheelState: ServerWheelState }>('/wheel/state', {
    method: 'GET',
    headers,
  });
  return res.wheelState;
}

export async function buyServerWheelSpin(): Promise<BuyWheelSpinResponse> {
  const headers = await getBearerHeaders();
  return requestJson<BuyWheelSpinResponse>('/wheel/buy-spin', {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  });
}

export async function spinServerWheel(): Promise<SpinWheelResponse> {
  const headers = await getBearerHeaders();
  return requestJson<SpinWheelResponse>('/wheel/spin', {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  });
}

export async function deleteUserViaServer(uid: string): Promise<AdminDeleteUserResponse> {
  const headers = await getBearerHeaders();
  const res = await requestJson<{
    ok: true;
    userId?: number;
    uid: string;
    authDeleted?: boolean;
  }>(`/admin-ops/users/${encodeURIComponent(uid)}/delete`, {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  });
  return {
    ok: true,
    uid: res.uid,
    userId: res.userId,
    authDeleted: res.authDeleted,
    deletedSubdocs: 0,
    deletedDirectMessages: 0,
    deletedNotifications: 0,
  };
}

export async function approvePointRequestViaServer(
  uid: string,
  txId: string,
): Promise<AdminTxDecisionResponse> {
  const headers = await getBearerHeaders();
  const res = await requestJson<{ ok: true; result?: Record<string, unknown> }>(
    `/admin-ops/transactions/${encodeURIComponent(txId)}/transition`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ status: 'verified' }),
    },
  );
  const row = res.result ?? {};
  return {
    ok: true,
    uid,
    txId,
    status: 'completed',
    points: Number(row.new_balance ?? row.balance_after ?? 0),
    tier: ((row.new_tier ?? row.tier) as CardTier | undefined) ?? 'member',
    note: 'Đã đối soát & phê duyệt qua Supabase Ledger RPC.',
    notice: buildServerDirectNotice(
      uid,
      `notice_tx_${txId}`,
      'Giao dịch đã được phê duyệt',
      'Số dư đã được cập nhật nguyên tử vào sổ cái bất biến.',
      'VinClub · Biến động số dư',
    ),
  };
}

function buildServerDirectNotice(
  targetUserId: string,
  id: string,
  title: string,
  body: string,
  sender = 'Ban Quản trị VinClub',
): DirectInboxMessage {
  const now = new Date();
  return {
    id,
    kind: 'notification',
    targetUserId,
    title,
    body,
    sender,
    createdAt: now.getTime(),
    date: now.toISOString().slice(0, 10),
    time: now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
    readByUserIds: [],
  };
}

export interface AdminAdjustBalanceResponse {
  ok: true;
  uid: string;
  txId: number;
  txCode: string;
  appliedDeltaVnd: number;
  balanceBefore: number;
  points: number;
  tier: CardTier;
  notice: DirectInboxMessage;
}

export async function adjustUserBalanceViaServer(
  uid: string,
  deltaVnd: number,
  reason?: string,
): Promise<AdminAdjustBalanceResponse> {
  const headers = await getBearerHeaders();
  const res = await requestJson<{ ok: true; uid: string; result?: Record<string, unknown> }>(
    `/admin-ops/users/${encodeURIComponent(uid)}/adjust-balance`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ deltaVnd: Math.round(deltaVnd), reason }),
    },
  );
  const row = res.result ?? {};
  const appliedDelta = Number(row.applied_delta_vnd ?? deltaVnd);
  const newBalance = Number(row.new_balance ?? 0);
  const txCode = String(row.tx_code ?? `ADM-${Date.now()}`);
  const cleanReason =
    reason?.trim() ||
    (appliedDelta > 0 ? 'Quản trị viên cộng tiền trực tiếp' : 'Quản trị viên khấu trừ số dư');
  return {
    ok: true,
    uid: res.uid || uid,
    txId: Number(row.tx_id ?? 0),
    txCode,
    appliedDeltaVnd: appliedDelta,
    balanceBefore: Number(row.balance_before ?? 0),
    points: newBalance,
    tier: ((row.new_tier ?? 'member') as CardTier),
    notice: buildServerDirectNotice(
      uid,
      `notice_adj_${txCode}`,
      'Biến động số dư',
      `${appliedDelta > 0 ? '+' : '-'}${Math.abs(appliedDelta).toLocaleString('vi-VN')} đ · Số dư mới: ${newBalance.toLocaleString('vi-VN')} đ · ${cleanReason}`,
      'VinClub · Biến động số dư',
    ),
  };
}

export async function rejectPointRequestViaServer(
  uid: string,
  txId: string,
  reason?: string,
): Promise<AdminTxDecisionResponse> {
  const headers = await getBearerHeaders();
  const res = await requestJson<{ ok: true; result?: Record<string, unknown> }>(
    `/admin-ops/transactions/${encodeURIComponent(txId)}/transition`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ status: 'rejected', reason }),
    },
  );
  const row = res.result ?? {};
  return {
    ok: true,
    uid,
    txId,
    status: 'failed',
    points: Number(row.new_balance ?? row.balance_after ?? 0),
    tier: ((row.new_tier ?? row.tier) as CardTier | undefined) ?? 'member',
    note: reason || 'Giao dịch bị từ chối sau khi đối soát.',
    notice: buildServerDirectNotice(
      uid,
      `notice_tx_${txId}`,
      'Giao dịch bị từ chối',
      reason || 'Vui lòng kiểm tra lại biên lai hoặc liên hệ CSKH 24/7.',
      'VinClub · Biến động số dư',
    ),
  };
}

export async function approveKycViaServer(uid: string): Promise<AdminKycDecisionResponse> {
  const headers = await getBearerHeaders();
  const res = await requestJson<{
    ok: true;
    uid: string;
    kycStatus: 'verified' | 'unverified';
    kycRejectReason: string | null;
  }>(`/admin-ops/kyc/${encodeURIComponent(uid)}/decision`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ status: 'verified' }),
  });
  return {
    ok: true,
    uid: res.uid,
    kycStatus: res.kycStatus,
    kycApprovedAt: Date.now(),
    kycRejectReason: null,
    notice: buildServerDirectNotice(
      res.uid,
      `notice_kyc_${res.uid}`,
      'Xác thực KYC thành công',
      'Hồ sơ định danh của bạn đã được phê duyệt.',
      'Bộ phận Thẩm định VinClub',
    ),
  };
}

export async function rejectKycViaServer(
  uid: string,
  reason?: string,
): Promise<AdminKycDecisionResponse> {
  const headers = await getBearerHeaders();
  const res = await requestJson<{
    ok: true;
    uid: string;
    kycStatus: 'verified' | 'unverified';
    kycRejectReason: string | null;
  }>(`/admin-ops/kyc/${encodeURIComponent(uid)}/decision`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ status: 'unverified', reason }),
  });
  return {
    ok: true,
    uid: res.uid,
    kycStatus: res.kycStatus,
    kycApprovedAt: null,
    kycRejectReason: res.kycRejectReason,
    notice: buildServerDirectNotice(
      res.uid,
      `notice_kyc_${res.uid}`,
      'Cần bổ sung hồ sơ KYC',
      res.kycRejectReason || 'Ảnh CCCD chưa rõ nét hoặc thông tin chưa khớp.',
      'Bộ phận Thẩm định VinClub',
    ),
  };
}

export async function updateUserTierViaServer(
  uid: string,
  tier: CardTier | 'auto',
): Promise<AdminUpdateTierResponse> {
  const headers = await getBearerHeaders();
  const res = await requestJson<{
    ok: true;
    uid: string;
    tier: CardTier;
    tierLockedByAdmin: boolean;
  }>(`/admin-ops/users/${encodeURIComponent(uid)}/tier`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ tier }),
  });
  return {
    ok: true,
    uid: res.uid,
    tier: res.tier,
    tierLockedByAdmin: res.tierLockedByAdmin,
    notice: buildServerDirectNotice(
      res.uid,
      `notice_tier_${res.uid}`,
      'Cập nhật hạng thẻ hội viên',
      `Hạng thẻ hiện tại của bạn: ${res.tier.toUpperCase()}.`,
      'Ban Quản trị VinClub',
    ),
  };
}

export async function resetUserPasswordViaServer(
  uid: string,
  password: string,
): Promise<AdminResetPasswordResponse> {
  const headers = await getBearerHeaders();
  return requestJson<AdminResetPasswordResponse>(
    `/admin-ops/users/${encodeURIComponent(uid)}/password`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ password }),
    },
  );
}

export async function runDailyInterestBatchViaServer(): Promise<DailyInterestRunSuccessResponse> {
  const headers = await getBearerHeaders();
  const result = await requestJson<DailyInterestRunResponse>('/daily-interest', {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  });
  if (result.skippedBeforeCutoff) {
    throw new ServerOpsError(
      'Chốt lãi chỉ được thực hiện từ 09:00 (giờ Việt Nam).',
      409,
      'DAILY_INTEREST_BEFORE_CUTOFF',
    );
  }
  const summary = result.summary;
  const dateKey = result.vietnamNow?.dateKey;
  if (!summary || !dateKey) {
    throw new ServerOpsError('Máy chủ không trả về kết quả chốt lãi hợp lệ.');
  }
  return { ...result, skippedBeforeCutoff: false, summary, vietnamNow: { dateKey } };
}

export async function settleContractViaServer(contractKey: string): Promise<{
  ok: true;
  contractId: number;
  status: string;
  payoutAmount: number;
  newBalance: number;
  newTier: CardTier;
  alreadySettled: boolean;
}> {
  const headers = await getBearerHeaders();
  const res = await requestJson<{ ok: true; result?: Record<string, unknown> }>(
    `/admin-ops/contracts/${encodeURIComponent(contractKey)}/settle`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    },
  );
  const row = res.result ?? {};
  return {
    ok: true,
    contractId: Number(row.contract_id ?? 0),
    status: String(row.status ?? 'completed'),
    payoutAmount: Number(row.payout_amount ?? 0),
    newBalance: Number(row.new_balance ?? 0),
    newTier: (row.new_tier as CardTier | undefined) ?? 'member',
    alreadySettled: Boolean(row.already_settled),
  };
}

