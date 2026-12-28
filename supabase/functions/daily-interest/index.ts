import { createServiceClient, verifyCronSecret, verifyRequestUser } from '../_shared/auth.ts';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';

// Quy tắc lãi suất NGẪU NHIÊN trong khung 08:00–10:00 (Asia/Ho_Chi_Minh)
// Nguồn chốt lãi DUY NHẤT của toàn hệ thống (thay thế hoàn toàn server.mjs & client Firestore cron).
const DAILY_INTEREST_TIMEZONE = 'Asia/Ho_Chi_Minh';
const WINDOW_START_HOUR = 8;
const WINDOW_END_HOUR = 10;
const WINDOW_MINUTES = (WINDOW_END_HOUR - WINDOW_START_HOUR) * 60; // 120 phút

const DAILY_INTEREST_RATES = {
  member: 0.2,
  gold: 0.4,
  platinum: 0.8,
  diamond: 1.2,
} as const;

function getVietnamClock(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: DAILY_INTEREST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const pick = (type: string, fallback: string) =>
    parts.find((p) => p.type === type)?.value ?? fallback;
  const hour = Number(pick('hour', '0')) % 24;
  const minute = Number(pick('minute', '0'));
  const dateKey = `${pick('year', '2026')}-${pick('month', '01')}-${pick('day', '01')}`;

  return {
    dateKey,
    hour,
    minute,
    minutesSinceWindowStart: (hour - WINDOW_START_HOUR) * 60 + minute,
    isBeforeWindow: hour < WINDOW_START_HOUR,
    isAfterWindowEnd: hour >= WINDOW_END_HOUR,
    timeLabel: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

// Tính phút trả lãi ngẫu nhiên nhưng ổn định (deterministic) trong ngày cho từng user:
// SHA-256(userUid + ':' + dateKey) -> offset [0, 119] phút tính từ 08:00 GMT+7.
async function computeRandomPayoutSlot(uid: string, dateKey: string): Promise<{
  offsetMinutes: number;
  scheduledAtIso: string;
}> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${uid}:${dateKey}:daily-interest`),
  );
  const view = new DataView(digest);
  const offsetMinutes = view.getUint32(0, false) % WINDOW_MINUTES;
  const payoutHour = WINDOW_START_HOUR + Math.floor(offsetMinutes / 60);
  const payoutMinute = offsetMinutes % 60;
  const scheduledAtIso = `${dateKey}T${String(payoutHour).padStart(2, '0')}:${String(payoutMinute).padStart(2, '0')}:00+07:00`;
  return { offsetMinutes, scheduledAtIso };
}

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse(req, 405, { ok: false, error: 'Method Not Allowed' });
  }

  let triggeredBy: 'cron' | 'admin' = 'cron';
  const hasCronSecret = verifyCronSecret(req);
  if (!hasCronSecret) {
    const caller = await verifyRequestUser(req);
    if (!caller) {
      return jsonResponse(req, 401, { ok: false, error: 'Unauthorized' });
    }
    if (!caller.isAdmin) {
      return jsonResponse(req, 403, { ok: false, error: 'Forbidden: Admin access required' });
    }
    triggeredBy = 'admin';
  }

  let dryRun = false;
  let forceAllDue = false;
  try {
    const body = (await req.json()) as { dryRun?: boolean; forceAllDue?: boolean };
    if (body && typeof body.dryRun === 'boolean') dryRun = body.dryRun;
    if (body && typeof body.forceAllDue === 'boolean' && triggeredBy === 'admin') {
      forceAllDue = body.forceAllDue;
    }
  } catch {
    // Mặc định chạy thật khi pg_cron gọi không kèm body
  }

  const vnNow = getVietnamClock();
  if (vnNow.isBeforeWindow && !forceAllDue) {
    return jsonResponse(req, 200, {
      ok: true,
      skippedBeforeWindow: true,
      timezone: DAILY_INTEREST_TIMEZONE,
      payoutWindow: '08:00-10:00 GMT+7',
      vietnamNow: vnNow,
    });
  }

  try {
    const supabase = createServiceClient();
    const { data: users, error } = await supabase
      .from('users')
      .select('id, uid, tier, available_balance, last_interest_date')
      .eq('daily_interest_enabled', true)
      .eq('account_locked', false)
      .or(`last_interest_date.is.null,last_interest_date.neq.${vnNow.dateKey}`);

    if (error) {
      console.error('daily-interest user scan failed:', error.code);
      return jsonResponse(req, 500, { ok: false, error: 'Failed to load eligible users' });
    }

    let creditedCount = 0;
    let alreadyProcessedCount = 0;
    let skippedCount = 0;
    let notYetDueCount = 0;
    let failedCount = 0;
    let totalInterestPaid = 0;

    for (const user of users ?? []) {
      const slot = await computeRandomPayoutSlot(String(user.uid), vnNow.dateKey);
      const isDue =
        forceAllDue ||
        vnNow.isAfterWindowEnd ||
        vnNow.minutesSinceWindowStart >= slot.offsetMinutes;

      if (!isDue) {
        notYetDueCount += 1;
        continue;
      }

      if (dryRun) {
        skippedCount += 1;
        continue;
      }

      const { data: rpcRows, error: rpcErr } = await supabase.rpc('settle_daily_interest_user', {
        p_user_id: user.id,
        p_date_key: vnNow.dateKey,
        p_triggered_by: triggeredBy,
        p_scheduled_at: slot.scheduledAtIso,
      });

      if (rpcErr) {
        failedCount += 1;
        console.error('settle_daily_interest_user failed:', user.id, rpcErr.code);
        continue;
      }

      const row = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
      if (row?.status === 'paid') {
        creditedCount += 1;
        totalInterestPaid += Number(row.amount_vnd ?? 0);
      } else if (row?.status === 'already_processed') {
        alreadyProcessedCount += 1;
      } else {
        skippedCount += 1;
      }
    }

    return jsonResponse(req, 200, {
      ok: true,
      authoritative: true,
      dryRun,
      triggeredBy,
      timezone: DAILY_INTEREST_TIMEZONE,
      payoutWindow: '08:00-10:00 GMT+7',
      rates: DAILY_INTEREST_RATES,
      vietnamNow: vnNow,
      summary: {
        scanned: (users ?? []).length,
        creditedCount,
        alreadyProcessedCount,
        skippedCount,
        notYetDueCount,
        failedCount,
        totalInterestPaid,
      },
    });
  } catch (err) {
    console.error('daily-interest edge error:', err instanceof Error ? err.message : 'unknown');
    return jsonResponse(req, 500, { ok: false, error: 'Daily interest execution failed' });
  }
});
