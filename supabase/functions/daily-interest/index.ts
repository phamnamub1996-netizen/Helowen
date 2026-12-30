import { createServiceClient, verifyCronSecret, verifyRequestUser } from '../_shared/auth.ts';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';

// Lãi hàng ngày chỉ được ghi nhận từ 09:00 theo giờ Việt Nam.
// Nguồn chốt lãi DUY NHẤT của toàn hệ thống (thay thế hoàn toàn server.mjs & client Firestore cron).
const DAILY_INTEREST_TIMEZONE = 'Asia/Ho_Chi_Minh';
const PAYOUT_HOUR = 9;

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
    isBeforeCutoff: hour < PAYOUT_HOUR,
    timeLabel: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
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
  try {
    const body = (await req.json()) as { dryRun?: boolean };
    if (body && typeof body.dryRun === 'boolean') dryRun = body.dryRun;
  } catch {
    // Mặc định chạy thật khi pg_cron gọi không kèm body
  }

  const vnNow = getVietnamClock();
  if (vnNow.isBeforeCutoff) {
    return jsonResponse(req, 200, {
      ok: true,
      skippedBeforeCutoff: true,
      timezone: DAILY_INTEREST_TIMEZONE,
      payoutTime: '09:00 GMT+7',
      vietnamNow: vnNow,
    });
  }

  try {
    const supabase = createServiceClient();
    const pageSize = 500;
    let lastUserId = 0;
    let scanned = 0;
    let creditedCount = 0;
    let alreadyProcessedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    let totalInterestPaid = 0;

    while (true) {
      const { data: users, error } = await supabase
        .from('users')
        .select('id, uid, tier, available_balance, last_interest_date')
        .eq('daily_interest_enabled', true)
        .eq('account_locked', false)
        .or(`last_interest_date.is.null,last_interest_date.neq.${vnNow.dateKey}`)
        .gt('id', lastUserId)
        .order('id', { ascending: true })
        .limit(pageSize);

      if (error) {
        console.error('daily-interest user scan failed:', error.code);
        return jsonResponse(req, 500, { ok: false, error: 'Failed to load eligible users' });
      }

      if (!users?.length) break;
      scanned += users.length;
      lastUserId = users[users.length - 1].id;

      for (const user of users) {
        if (dryRun) {
          skippedCount += 1;
          continue;
        }

        const { data: rpcRows, error: rpcErr } = await supabase.rpc('settle_daily_interest_user', {
          p_user_id: user.id,
          p_date_key: vnNow.dateKey,
          p_triggered_by: triggeredBy,
          p_scheduled_at: `${vnNow.dateKey}T09:00:00+07:00`,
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

      if (users.length < pageSize) break;
    }

    return jsonResponse(req, 200, {
      ok: true,
      authoritative: true,
      dryRun,
      triggeredBy,
      timezone: DAILY_INTEREST_TIMEZONE,
      payoutTime: '09:00 GMT+7',
      rates: DAILY_INTEREST_RATES,
      vietnamNow: vnNow,
      summary: {
        scanned,
        creditedCount,
        alreadyProcessedCount,
        skippedCount,
        failedCount,
        totalInterestPaid,
      },
    });
  } catch (err) {
    console.error('daily-interest edge error:', err instanceof Error ? err.message : 'unknown');
    return jsonResponse(req, 500, { ok: false, error: 'Daily interest execution failed' });
  }
});
