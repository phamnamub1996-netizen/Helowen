import { createServiceClient, verifyRequestUser } from '../_shared/auth.ts';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';

const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';
const EXTRA_SPIN_COST = 200_000;

const WHEEL_PRIZES = [
  { id: 'vnd-50k', kind: 'points' as const, amount: 50_000, weight: 22 },
  { id: 'vpl-20', kind: 'voucher' as const, title: 'Giảm 20% phòng nghỉ', weight: 10 },
  { id: 'vnd-200k', kind: 'points' as const, amount: 200_000, weight: 14 },
  { id: 'miss', kind: 'miss' as const, weight: 16 },
  { id: 'vnd-100k', kind: 'points' as const, amount: 100_000, weight: 18 },
  { id: 'vf-sac', kind: 'voucher' as const, title: 'Miễn phí 5 lượt sạc', weight: 8 },
  { id: 'vnd-500k', kind: 'points' as const, amount: 500_000, weight: 5 },
  { id: 'vui-ve', kind: 'voucher' as const, title: 'Cặp vé vui chơi cả ngày', weight: 7 },
];
const TOTAL_WEIGHT = WHEEL_PRIZES.reduce((sum, p) => sum + p.weight, 0);

function getDayKey(now = new Date()): { dayKey: string; timeStr: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: VIETNAM_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const pick = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return {
    dayKey: `${pick('year')}-${pick('month')}-${pick('day')}`,
    timeStr: `${pick('hour') === '24' ? '00' : pick('hour')}:${pick('minute')}`,
  };
}

function milestoneSpinsForDeposit(total: number): number {
  if (total >= 5_000_000) return 6;
  if (total >= 2_000_000) return 4;
  if (total >= 500_000) return 2;
  return 0;
}

function pickWeightedPrizeIndex(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  let roll = buf[0] % TOTAL_WEIGHT;
  for (let i = 0; i < WHEEL_PRIZES.length; i += 1) {
    roll -= WHEEL_PRIZES[i].weight;
    if (roll < 0) return i;
  }
  return 0;
}

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  const caller = await verifyRequestUser(req);
  if (!caller) {
    return jsonResponse(req, 401, { ok: false, error: 'Unauthorized' });
  }

  const supabase = createServiceClient();
  const { dayKey, timeStr } = getDayKey();
  const url = new URL(req.url);
  const subPath = url.pathname.replace(/^\/wheel\/?/, '').replace(/\/+$/, '');

  const { data: user } = await supabase
    .from('users')
    .select('id, uid, tier, available_balance, account_locked')
    .eq('auth_user_id', caller.id)
    .maybeSingle();

  if (!user) {
    return jsonResponse(req, 404, { ok: false, error: 'Không tìm thấy hồ sơ hội viên.' });
  }
  if (user.account_locked) {
    return jsonResponse(req, 403, { ok: false, error: 'Tài khoản đang bị tạm khóa.' });
  }

  const [{ data: wheelDay }, { data: deposits }] = await Promise.all([
    supabase
      .from('wheel_days')
      .select('*')
      .eq('user_id', user.id)
      .eq('day_key', dayKey)
      .maybeSingle(),
    supabase
      .from('transactions')
      .select('amount_vnd')
      .eq('user_id', user.id)
      .eq('kind', 'deposit')
      .eq('tx_date', dayKey)
      .in('status', ['verified', 'completed']),
  ]);

  const dailyTopUpAmount = (deposits ?? []).reduce(
    (sum, row) => sum + Math.max(0, Number(row.amount_vnd ?? 0)),
    0,
  );
  const milestoneSpins = milestoneSpinsForDeposit(dailyTopUpAmount);
  const extraSpins = Number(wheelDay?.extra_spins ?? 0);
  const spinsUsed = Number(wheelDay?.spins_used ?? 0);
  const history = Array.isArray(wheelDay?.history) ? wheelDay.history : [];

  const statePayload = (nextExtra = extraSpins, nextUsed = spinsUsed, nextHistory = history) => ({
    dayKey,
    dailyTopUpAmount,
    milestoneSpins,
    extraSpins: nextExtra,
    spinsUsed: nextUsed,
    availableSpins: Math.max(0, milestoneSpins + nextExtra - nextUsed),
    history: nextHistory,
  });

  if (subPath === 'state' && req.method === 'GET') {
    return jsonResponse(req, 200, { ok: true, wheelState: statePayload() });
  }

  if (subPath === 'buy-spin' && req.method === 'POST') {
    const balance = Number(user.available_balance ?? 0);
    if (balance < EXTRA_SPIN_COST) {
      return jsonResponse(req, 400, { ok: false, error: 'Số dư không đủ để đổi lượt quay.' });
    }
    const nextExtra = extraSpins + 1;
    await supabase.from('wheel_days').upsert(
      { user_id: user.id, day_key: dayKey, extra_spins: nextExtra, spins_used: spinsUsed, history },
      { onConflict: 'user_id,day_key' },
    );
    return jsonResponse(req, 200, {
      ok: true,
      points: balance - EXTRA_SPIN_COST,
      tier: user.tier,
      wheelState: statePayload(nextExtra, spinsUsed, history),
    });
  }

  if (subPath === 'spin' && req.method === 'POST') {
    if (milestoneSpins + extraSpins - spinsUsed <= 0) {
      return jsonResponse(req, 400, { ok: false, error: 'Chưa có lượt quay khả dụng.' });
    }
    const prizeIndex = pickWeightedPrizeIndex();
    const prize = WHEEL_PRIZES[prizeIndex];
    const nextUsed = spinsUsed + 1;
    const label =
      prize.kind === 'points'
        ? `+${prize.amount.toLocaleString('vi-VN')} đ`
        : prize.kind === 'voucher'
          ? prize.title
          : 'Chúc may mắn lần sau';
    const nextHistory = [{ id: Date.now(), label, time: timeStr, kind: prize.kind }, ...history].slice(0, 50);

    await supabase.from('wheel_days').upsert(
      { user_id: user.id, day_key: dayKey, extra_spins: extraSpins, spins_used: nextUsed, history: nextHistory },
      { onConflict: 'user_id,day_key' },
    );

    return jsonResponse(req, 200, {
      ok: true,
      prizeIndex,
      prizeId: prize.id,
      kind: prize.kind,
      amount: prize.kind === 'points' ? prize.amount : undefined,
      wheelState: statePayload(extraSpins, nextUsed, nextHistory),
    });
  }

  return jsonResponse(req, 404, { ok: false, error: 'Wheel route not found' });
});
