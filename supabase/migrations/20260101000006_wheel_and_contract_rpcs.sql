-- ============================================================================
-- Migration 000006: Atomic Wheel & Investment Contract RPCs
--
-- Khép kín toàn bộ giao dịch biến động số dư qua sổ cái bất biến:
--   1. wheel_buy_spin_atomic: trừ tiền mua lượt quay + ghi ledger_entries (FOR UPDATE)
--   2. wheel_spin_settle_atomic: trừ lượt quay + cộng thưởng tiền/voucher + ghi ledger_entries
--   3. create_investment_contract_atomic: tạo hợp đồng đầu tư atomic (default payment_method='wallet')
-- ============================================================================

-- 1. Mua thêm 1 lượt quay may mắn (atomic, khóa bi quan FOR UPDATE)
CREATE OR REPLACE FUNCTION public.wheel_buy_spin_atomic(
  p_user_id INTEGER,
  p_day_key TEXT,
  p_cost BIGINT DEFAULT 200000
)
RETURNS TABLE (
  new_balance BIGINT,
  new_tier TEXT,
  extra_spins INTEGER,
  spins_used INTEGER,
  history JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_day public.wheel_days%ROWTYPE;
  v_next_bal BIGINT;
  v_next_tier TEXT;
  v_tx_id INTEGER;
  v_tx_key TEXT;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF p_cost IS NULL OR p_cost <= 0 THEN
    RAISE EXCEPTION 'Spin cost must be positive';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found';
  END IF;
  IF v_user.account_locked THEN
    RAISE EXCEPTION 'Account is locked';
  END IF;
  IF v_user.available_balance < p_cost THEN
    RAISE EXCEPTION 'Insufficient balance to buy spin';
  END IF;

  INSERT INTO public.wheel_days (user_id, day_key, extra_spins, spins_used, history)
  VALUES (v_user.id, p_day_key, 0, 0, '[]'::jsonb)
  ON CONFLICT (user_id, day_key) DO NOTHING;

  SELECT * INTO v_day
  FROM public.wheel_days
  WHERE user_id = v_user.id AND day_key = p_day_key
  FOR UPDATE;

  v_next_bal := v_user.available_balance - p_cost;
  v_next_tier := CASE
    WHEN v_user.tier_locked_by_admin THEN v_user.tier
    WHEN v_next_bal >= 8000000000 THEN 'diamond'
    WHEN v_next_bal >= 3000000000 THEN 'platinum'
    WHEN v_next_bal >= 1000000000 THEN 'gold'
    ELSE 'member'
  END;

  v_tx_key := 'wheel_buy_' || v_user.id::text || '_' || p_day_key || '_' ||
              (v_day.extra_spins + 1)::text || '_' || SUBSTR(MD5(gen_random_uuid()::text), 1, 6);

  INSERT INTO public.transactions (
    tx_key, user_id, tx_code, kind, status, title,
    amount_vnd, balance_after, channel, note, tx_date, tx_time
  )
  VALUES (
    v_tx_key,
    v_user.id,
    'VQ-MUA-' || TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYMMDDHH24MISS'),
    'other',
    'completed',
    'Đổi lượt quay Vòng quay may mắn',
    -p_cost,
    v_next_bal,
    'Vòng quay may mắn',
    'Trừ ' || p_cost::text || ' đ để thêm 1 lượt quay ngày ' || p_day_key,
    p_day_key,
    TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI')
  )
  RETURNING id INTO v_tx_id;

  INSERT INTO public.ledger_entries (
    entry_key, user_id, tx_id, direction, amount_vnd,
    balance_before, balance_after, reason_code
  )
  VALUES (
    'ledger_' || v_tx_key,
    v_user.id, v_tx_id, 'debit', p_cost,
    v_user.available_balance, v_next_bal, 'wheel'
  );

  UPDATE public.users
  SET available_balance = v_next_bal,
      tier = v_next_tier,
      row_version = row_version + 1,
      updated_at = v_now
  WHERE id = v_user.id;

  UPDATE public.wheel_days
  SET extra_spins = v_day.extra_spins + 1,
      updated_at = v_now
  WHERE id = v_day.id
  RETURNING * INTO v_day;

  RETURN QUERY SELECT v_next_bal, v_next_tier, v_day.extra_spins, v_day.spins_used, v_day.history;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.wheel_buy_spin_atomic(INTEGER, TEXT, BIGINT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.wheel_buy_spin_atomic(INTEGER, TEXT, BIGINT) TO service_role;

-- 2. Quay thưởng atomic (tính milestone server-side, khóa dòng, cộng thưởng vào ledger)
CREATE OR REPLACE FUNCTION public.wheel_spin_settle_atomic(
  p_user_id INTEGER,
  p_day_key TEXT,
  p_prize_id TEXT,
  p_prize_kind TEXT,
  p_amount BIGINT DEFAULT 0,
  p_label TEXT DEFAULT 'Chúc may mắn lần sau',
  p_time_str TEXT DEFAULT '00:00',
  p_voucher_title TEXT DEFAULT NULL
)
RETURNS TABLE (
  new_balance BIGINT,
  new_tier TEXT,
  vouchers JSONB,
  daily_topup BIGINT,
  milestone_spins INTEGER,
  extra_spins INTEGER,
  spins_used INTEGER,
  history JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_day public.wheel_days%ROWTYPE;
  v_topup BIGINT := 0;
  v_milestone INTEGER := 0;
  v_next_bal BIGINT;
  v_next_tier TEXT;
  v_next_vouchers JSONB;
  v_next_history JSONB;
  v_tx_id INTEGER;
  v_tx_key TEXT;
  v_now TIMESTAMPTZ := NOW();
  v_record JSONB;
BEGIN
  IF p_prize_kind NOT IN ('points', 'voucher', 'miss') THEN
    RAISE EXCEPTION 'Invalid prize kind';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found';
  END IF;
  IF v_user.account_locked THEN
    RAISE EXCEPTION 'Account is locked';
  END IF;

  INSERT INTO public.wheel_days (user_id, day_key, extra_spins, spins_used, history)
  VALUES (v_user.id, p_day_key, 0, 0, '[]'::jsonb)
  ON CONFLICT (user_id, day_key) DO NOTHING;

  SELECT * INTO v_day
  FROM public.wheel_days
  WHERE user_id = v_user.id AND day_key = p_day_key
  FOR UPDATE;

  SELECT COALESCE(SUM(GREATEST(0, t.amount_vnd)), 0)::BIGINT INTO v_topup
  FROM public.transactions t
  WHERE t.user_id = v_user.id
    AND t.kind = 'deposit'
    AND t.tx_date = p_day_key
    AND t.status IN ('verified', 'completed');

  v_milestone := CASE
    WHEN v_topup >= 5000000 THEN 6
    WHEN v_topup >= 2000000 THEN 4
    WHEN v_topup >= 500000 THEN 2
    ELSE 0
  END;

  IF (v_milestone + v_day.extra_spins - v_day.spins_used) <= 0 THEN
    RAISE EXCEPTION 'No available wheel spins';
  END IF;

  v_next_bal := v_user.available_balance;
  v_next_tier := v_user.tier;
  v_next_vouchers := COALESCE(v_user.vouchers, '[]'::jsonb);

  IF p_prize_kind = 'points' AND COALESCE(p_amount, 0) > 0 THEN
    v_next_bal := LEAST(1000000000000, v_user.available_balance + p_amount);
    v_next_tier := CASE
      WHEN v_user.tier_locked_by_admin THEN v_user.tier
      WHEN v_next_bal >= 8000000000 THEN 'diamond'
      WHEN v_next_bal >= 3000000000 THEN 'platinum'
      WHEN v_next_bal >= 1000000000 THEN 'gold'
      ELSE 'member'
    END;

    v_tx_key := 'wheel_win_' || v_user.id::text || '_' || p_day_key || '_' ||
                (v_day.spins_used + 1)::text || '_' || SUBSTR(MD5(gen_random_uuid()::text), 1, 6);

    INSERT INTO public.transactions (
      tx_key, user_id, tx_code, kind, status, title,
      amount_vnd, balance_after, channel, note, tx_date, tx_time
    )
    VALUES (
      v_tx_key,
      v_user.id,
      'VQ-THUONG-' || TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYMMDDHH24MISS'),
      'other',
      'completed',
      'Trúng thưởng Vòng quay may mắn',
      p_amount,
      v_next_bal,
      'Vòng quay may mắn',
      'Cộng thưởng ' || p_label || ' (' || p_prize_id || ')',
      p_day_key,
      p_time_str
    )
    RETURNING id INTO v_tx_id;

    INSERT INTO public.ledger_entries (
      entry_key, user_id, tx_id, direction, amount_vnd,
      balance_before, balance_after, reason_code
    )
    VALUES (
      'ledger_' || v_tx_key,
      v_user.id, v_tx_id, 'credit', p_amount,
      v_user.available_balance, v_next_bal, 'wheel'
    );
  ELSIF p_prize_kind = 'voucher' AND NULLIF(TRIM(COALESCE(p_voucher_title, '')), '') IS NOT NULL THEN
    v_next_vouchers := jsonb_build_array(
      jsonb_build_object(
        'id', 'vc_' || p_prize_id || '_' || EXTRACT(EPOCH FROM v_now)::bigint::text,
        'title', p_voucher_title,
        'source', 'Vòng quay may mắn',
        'dayKey', p_day_key,
        'used', FALSE
      )
    ) || v_next_vouchers;
  END IF;

  UPDATE public.users
  SET available_balance = v_next_bal,
      tier = v_next_tier,
      vouchers = v_next_vouchers,
      row_version = row_version + 1,
      updated_at = v_now
  WHERE id = v_user.id;

  v_record := jsonb_build_object(
    'id', (EXTRACT(EPOCH FROM v_now) * 1000)::bigint,
    'label', p_label,
    'time', p_time_str,
    'kind', p_prize_kind
  );

  SELECT COALESCE(jsonb_agg(elem ORDER BY ord), '[]'::jsonb)
  INTO v_next_history
  FROM (
    SELECT elem, ord
    FROM jsonb_array_elements(jsonb_build_array(v_record) || COALESCE(v_day.history, '[]'::jsonb))
      WITH ORDINALITY AS t(elem, ord)
    WHERE ord <= 50
  ) sub;

  UPDATE public.wheel_days
  SET spins_used = v_day.spins_used + 1,
      history = v_next_history,
      updated_at = v_now
  WHERE id = v_day.id
  RETURNING * INTO v_day;

  RETURN QUERY SELECT
    v_next_bal,
    v_next_tier,
    v_next_vouchers,
    v_topup,
    v_milestone,
    v_day.extra_spins,
    v_day.spins_used,
    v_day.history;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.wheel_spin_settle_atomic(INTEGER, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.wheel_spin_settle_atomic(INTEGER, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT) TO service_role;

-- 3. Tạo hợp đồng đầu tư atomic (trừ số dư khả dụng, cộng vốn khóa dự án, mặc định payment_method='wallet')
CREATE OR REPLACE FUNCTION public.create_investment_contract_atomic(
  p_project_key TEXT,
  p_principal BIGINT,
  p_payment_method TEXT DEFAULT 'wallet',
  p_note TEXT DEFAULT NULL
)
RETURNS TABLE (
  contract_id INTEGER,
  contract_code TEXT,
  reconciliation_code TEXT,
  balance_after BIGINT,
  locked_balance_after BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id INTEGER := public.current_app_user_id();
  v_user public.users%ROWTYPE;
  v_project public.investment_projects%ROWTYPE;
  v_method TEXT := COALESCE(NULLIF(LOWER(TRIM(p_payment_method)), ''), 'wallet');
  v_next_bal BIGINT;
  v_next_locked BIGINT;
  v_next_tier TEXT;
  v_expected_profit BIGINT := 0;
  v_code TEXT;
  v_recon TEXT;
  v_contract_id INTEGER;
  v_tx_id INTEGER;
  v_now TIMESTAMPTZ := NOW();
  v_date_key TEXT := TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD');
  v_time_str TEXT := TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI');
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_principal IS NULL OR p_principal <= 0 THEN
    RAISE EXCEPTION 'Principal amount must be positive';
  END IF;
  IF v_method NOT IN ('wallet', 'vpoint', 'bank') THEN
    RAISE EXCEPTION 'Unsupported payment method: %', v_method;
  END IF;

  SELECT * INTO v_project
  FROM public.investment_projects
  WHERE project_key = TRIM(p_project_key);

  IF NOT FOUND OR NOT v_project.is_open THEN
    RAISE EXCEPTION 'Project is unavailable or closed';
  END IF;
  IF v_project.min_investment > 0 AND p_principal < v_project.min_investment THEN
    RAISE EXCEPTION 'Principal below minimum investment';
  END IF;
  IF v_project.max_investment > 0 AND p_principal > v_project.max_investment THEN
    RAISE EXCEPTION 'Principal exceeds maximum investment';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found';
  END IF;
  IF v_user.account_locked THEN
    RAISE EXCEPTION 'Account is locked';
  END IF;
  IF v_user.available_balance < p_principal THEN
    RAISE EXCEPTION 'Insufficient available balance';
  END IF;

  v_next_bal := v_user.available_balance - p_principal;
  v_next_locked := v_user.locked_project_balance + p_principal;
  v_next_tier := CASE
    WHEN v_user.tier_locked_by_admin THEN v_user.tier
    WHEN v_next_bal >= 8000000000 THEN 'diamond'
    WHEN v_next_bal >= 3000000000 THEN 'platinum'
    WHEN v_next_bal >= 1000000000 THEN 'gold'
    ELSE 'member'
  END;

  IF v_project.profit_rate_num IS NOT NULL AND v_project.profit_rate_num > 0 THEN
    v_expected_profit := FLOOR((p_principal::NUMERIC * v_project.profit_rate_num) / 100.0)::BIGINT;
  END IF;

  v_code := 'HD-' || TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYMMDDHH24MISS') || '-' ||
            UPPER(SUBSTR(MD5(gen_random_uuid()::text), 1, 4));
  v_recon := 'DS-' || UPPER(SUBSTR(MD5(gen_random_uuid()::text), 1, 8));

  INSERT INTO public.transactions (
    tx_key, user_id, tx_code, kind, status, title,
    amount_vnd, balance_after, channel, note, tx_date, tx_time
  )
  VALUES (
    'inv_' || v_code,
    v_user.id,
    v_code,
    'investment',
    'completed',
    'Đầu tư gói ' || v_project.name,
    -p_principal,
    v_next_bal,
    v_method,
    NULLIF(TRIM(COALESCE(p_note, '')), ''),
    v_date_key,
    v_time_str
  )
  RETURNING id INTO v_tx_id;

  INSERT INTO public.ledger_entries (
    entry_key, user_id, tx_id, direction, amount_vnd,
    balance_before, balance_after, reason_code
  )
  VALUES (
    'ledger_inv_' || v_code,
    v_user.id, v_tx_id, 'debit', p_principal,
    v_user.available_balance, v_next_bal, 'investment'
  );

  INSERT INTO public.investment_contracts (
    contract_key, user_id, project_id, contract_code, reconciliation_code,
    brand, project_name, principal, expected_profit,
    profit_rate_str, duration_text, duration_minutes,
    payment_method, status, signed_at, start_date, reconciliation_status
  )
  VALUES (
    v_code, v_user.id, v_project.id, v_code, v_recon,
    v_project.brand, v_project.name, p_principal, v_expected_profit,
    v_project.profit_rate_label, v_project.duration_text, v_project.duration_minutes,
    v_method, 'active', v_now, v_date_key, 'reconciled'
  )
  RETURNING id INTO v_contract_id;

  UPDATE public.users
  SET available_balance = v_next_bal,
      locked_project_balance = v_next_locked,
      tier = v_next_tier,
      row_version = row_version + 1,
      updated_at = v_now
  WHERE id = v_user.id;

  RETURN QUERY SELECT v_contract_id, v_code, v_recon, v_next_bal, v_next_locked;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_investment_contract_atomic(TEXT, BIGINT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_investment_contract_atomic(TEXT, BIGINT, TEXT, TEXT) TO authenticated;
