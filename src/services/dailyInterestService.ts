import { getSupabaseClient } from '../lib/supabase';
import type { CardTier, InterestLogRecord, InvestmentRecord } from '../types';

export const DAILY_INTEREST_TIMEZONE = 'Asia/Ho_Chi_Minh';
export const DAILY_INTEREST_WINDOW_START_HOUR = 8;
export const DAILY_INTEREST_WINDOW_END_HOUR = 10;
export const DAILY_INTEREST_CUTOFF_HOUR = DAILY_INTEREST_WINDOW_START_HOUR;

/** Tỷ lệ lãi ngày (%) theo hạng thẻ — áp dụng duy nhất trên availableBalance */
export const DAILY_INTEREST_RATES: Record<CardTier, number> = {
  member: 0.2,
  gold: 0.4,
  platinum: 0.8,
  diamond: 1.2,
};

/** Cơ số nguyên phần nghìn (basis points / 1000) để tránh sai số dấu phẩy động và khớp tuyệt đối Firestore Rules */
export const DAILY_INTEREST_BPS: Record<CardTier, number> = {
  member: 2,
  gold: 4,
  platinum: 8,
  diamond: 12,
};

export const DAILY_INTEREST_TIER_LABELS: Record<CardTier, string> = {
  member: 'Member',
  gold: 'Gold',
  platinum: 'Platinum',
  diamond: 'Diamond',
};

export interface VietnamTimeInfo {
  dateKey: string;
  hour: number;
  minute: number;
  isAfterCutoff: boolean;
  timeLabel: string;
  scheduledLabel: string;
  nextRunLabel: string;
}

export interface DailyInterestCalculation {
  tier: CardTier;
  baseBalance: number;
  rate: number;
  amount: number;
}

export interface SingleUserDailyInterestResult {
  uid: string;
  dateKey: string;
  idempotencyKey: string;
  status: 'paid' | 'skipped' | 'already_processed' | 'before_cutoff' | 'failed';
  tier?: CardTier;
  baseBalance: number;
  rate: number;
  amount: number;
  newAvailableBalance?: number;
  totalProfitAccumulated?: number;
  reason?: string;
}

export interface DailyInterestBatchSummary {
  dateKey: string;
  timezone: string;
  executedAt: number;
  totalUsers: number;
  creditedCount: number;
  skippedCount: number;
  alreadyProcessedCount: number;
  failedCount: number;
  totalInterestPaid: number;
  results: SingleUserDailyInterestResult[];
}

export function getTierForAvailableBalance(availableBalance: number): CardTier {
  const safe = Number.isFinite(availableBalance) ? Math.max(0, availableBalance) : 0;
  if (safe >= 8_000_000_000) return 'diamond';
  if (safe >= 3_000_000_000) return 'platinum';
  if (safe >= 1_000_000_000) return 'gold';
  return 'member';
}

export function getVietnamTimeInfo(now: Date = new Date()): VietnamTimeInfo {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: DAILY_INTEREST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const getPart = (type: Intl.DateTimeFormatPartTypes, fallback: string) =>
    parts.find((p) => p.type === type)?.value ?? fallback;

  const year = getPart('year', String(now.getUTCFullYear()));
  const month = getPart('month', String(now.getUTCMonth() + 1).padStart(2, '0'));
  const day = getPart('day', String(now.getUTCDate()).padStart(2, '0'));
  const rawHour = Number(getPart('hour', '0'));
  const hour = Number.isFinite(rawHour) ? rawHour % 24 : 0;
  const rawMinute = Number(getPart('minute', '0'));
  const minute = Number.isFinite(rawMinute) ? rawMinute : 0;

  const dateKey = `${year}-${month}-${day}`;
  const isAfterCutoff = hour >= DAILY_INTEREST_WINDOW_START_HOUR;
  const timeLabel = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const scheduledLabel = `08:00–10:00 (${day}/${month}/${year})`;
  const nextRunLabel =
    hour >= DAILY_INTEREST_WINDOW_END_HOUR
      ? '08:00–10:00 ngày mai (GMT+7)'
      : '08:00–10:00 hôm nay (GMT+7)';

  return {
    dateKey,
    hour,
    minute,
    isAfterCutoff,
    timeLabel,
    scheduledLabel,
    nextRunLabel,
  };
}

export function buildInterestIdempotencyKey(uid: string, dateKey: string): string {
  return `${uid}_${dateKey}`;
}

/**
 * Tính lãi ngày dựa duy nhất trên số dư khả dụng (availableBalance),
 * KHÔNG bao gồm lockedProjectBalance hay vốn đang đầu tư dự án. Làm tròn xuống VNĐ.
 * Nếu Quản trị viên đã ấn định hạng thẻ (forcedTier), áp dụng đúng lãi suất quy định của hạng thẻ đó.
 */
export function computeDailyInterest(
  availableBalance: number,
  forcedTier?: CardTier | null,
): DailyInterestCalculation {
  const baseBalance = Number.isFinite(availableBalance)
    ? Math.max(0, Math.floor(availableBalance))
    : 0;
  const tier: CardTier =
    forcedTier === 'member' ||
    forcedTier === 'gold' ||
    forcedTier === 'platinum' ||
    forcedTier === 'diamond'
      ? forcedTier
      : getTierForAvailableBalance(baseBalance);
  const rate = DAILY_INTEREST_RATES[tier];
  const bps = DAILY_INTEREST_BPS[tier];
  const amount = Math.floor((baseBalance * bps) / 1000);
  return {
    tier,
    baseBalance,
    rate,
    amount,
  };
}

/** Tính tổng vốn đang khóa trong các hợp đồng gói dự án đang hoạt động (không được tính lãi ngày). */
export function computeLockedProjectBalance(investments: InvestmentRecord[]): number {
  return investments.reduce((sum, inv) => {
    if (inv.status !== 'active') return sum;
    const principal = Number.isFinite(inv.amount) ? Math.max(0, Math.round(inv.amount)) : 0;
    return sum + principal;
  }, 0);
}

/**
 * ĐÃ VÔ HIỆU HÓA GHI LÃI TRÊN CLIENT/FIRESTORE ĐỂ TRÁNH CỘNG TRÙNG.
 * Nguồn sự thật duy nhất (SSOT) chốt lãi ngày là Supabase Edge Function `daily-interest`
 * chạy qua `pg_cron` (khung giờ ngẫu nhiên 08:00–10:00 GMT+7, idempotency `{uid}_{YYYY-MM-DD}`,
 * `kind = 'interest'`).
 */
export async function calculateDailyInterestForUser(
  uid: string,
  options?: {
    dateKey?: string;
    triggeredBy?: 'cron' | 'admin' | 'member_sync';
    forceBeforeCutoff?: boolean;
  },
): Promise<SingleUserDailyInterestResult> {
  const vnNow = getVietnamTimeInfo();
  const dateKey = options?.dateKey ?? vnNow.dateKey;
  const idempotencyKey = buildInterestIdempotencyKey(uid, dateKey);

  return {
    uid,
    dateKey,
    idempotencyKey,
    status: vnNow.isAfterCutoff ? 'skipped' : 'before_cutoff',
    baseBalance: 0,
    rate: 0,
    amount: 0,
    reason:
      'Chốt lãi ngày được thực thi duy nhất trên Supabase Edge Function `daily-interest` (khung giờ ngẫu nhiên 08:00–10:00 GMT+7).',
  };
}

/**
 * Hàm batch client đã được vô hiệu hóa để tránh xung đột cron kép với Supabase `pg_cron`.
 * Quản trị viên vui lòng kích hoạt chốt lãi qua Edge Function `daily-interest`.
 */
export async function calculateDailyInterestForAllUsers(options?: {
  dateKey?: string;
  triggeredBy?: 'cron' | 'admin';
  forceBeforeCutoff?: boolean;
}): Promise<DailyInterestBatchSummary> {
  const vnNow = getVietnamTimeInfo();
  const dateKey = options?.dateKey ?? vnNow.dateKey;

  return {
    dateKey,
    timezone: DAILY_INTEREST_TIMEZONE,
    executedAt: Date.now(),
    totalUsers: 0,
    creditedCount: 0,
    skippedCount: 0,
    alreadyProcessedCount: 0,
    failedCount: 0,
    totalInterestPaid: 0,
    results: [],
  };
}

/** Đọc nhật ký chốt lãi hàng ngày từ Supabase `interest_logs` (RLS khóa theo hội viên). */
export async function fetchUidScopedInterestLogs(
  requestedUid: string | null | undefined,
): Promise<{ logs: InterestLogRecord[] | null; uidScoped: boolean }> {
  const supabase = getSupabaseClient();
  if (!supabase || !requestedUid) {
    return { logs: null, uidScoped: false };
  }

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const authUid = sessionData.session?.user?.id;
    if (!authUid) {
      return { logs: null, uidScoped: false };
    }

    const { data, error } = await supabase
      .from('interest_logs')
      .select(
        'id, idempotency_key, interest_date, tier, base_balance, rate_percent, amount_vnd, status, triggered_by, scheduled_at, created_at',
      )
      .order('created_at', { ascending: false })
      .limit(60);

    if (error || !data) {
      return { logs: null, uidScoped: false };
    }

    const logs: InterestLogRecord[] = data.map((row) => {
      const rawTier = row.tier;
      const tier: CardTier =
        rawTier === 'diamond' || rawTier === 'platinum' || rawTier === 'gold' || rawTier === 'member'
          ? rawTier
          : 'member';
      return {
        id: String(row.idempotency_key ?? row.id),
        userId: requestedUid,
        idempotencyKey: String(row.idempotency_key ?? row.id),
        date: String(row.interest_date ?? ''),
        tier,
        baseBalance: Number(row.base_balance ?? 0),
        rate: Number(row.rate_percent ?? DAILY_INTEREST_RATES[tier]),
        amount: Number(row.amount_vnd ?? 0),
        status: row.status === 'paid' ? 'paid' : 'skipped',
        triggeredBy:
          row.triggered_by === 'cron' ||
          row.triggered_by === 'admin' ||
          row.triggered_by === 'member_sync'
            ? row.triggered_by
            : undefined,
        scheduledAt: typeof row.scheduled_at === 'string' ? row.scheduled_at : undefined,
        createdAt: row.created_at ? Date.parse(String(row.created_at)) : Date.now(),
      };
    });
    return { logs, uidScoped: true };
  } catch {
    return { logs: null, uidScoped: false };
  }
}
