-- ============================================================================
-- Migration 000007: Atomic Wallet, Gift, Withdraw, Settlement & Presence RPCs
-- Thay thế hoàn toàn các hàm ghi ví/hợp đồng/presence cũ phía client.
-- Mọi biến động số dư đều:
--   1. Khóa bản ghi bằng SELECT ... FOR UPDATE chống race condition.
--   2. Có idempotency key chống chạy lặp.
--   3. Ghi song song vào public.ledger_entries (append-only, bất biến).
--   4. Phân quyền tối thiểu: GRANT theo đúng caller (authenticated vs service_role).
-- ============================================================================

-- 1. Đổi quà / voucher nguyên tử (client authenticated gọi cho chính mình)
CREATE OR REPLACE FUNCTION public.redeem_gift_atomic(
  p_idempotency_key TEXT,
  p_title TEXT,
  p_cost_vnd BIGINT,
  p_voucher JSONB DEFAULT NULL,
  p_note TEXT DEFAULT NULL
)
RETURNS TABLE (
  tx_id INTEGER,
  tx_code TEXT,
  new_balance BIGINT,
  new_tier TEXT,
  vouchers JSONB,
  already_processed BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id INTEGER := public.current_app_user_id();
  v_user public.users%ROWTYPE;
  v_key TEXT := NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '');
  v_existing public.transactions%ROWTYPE;
  v_now TIMESTAMPTZ := NOW();
  v_next_bal BIGINT;
  v_next_tier TEXT;
  v_next_vouchers JSONB;
  v_tx_id INTEGER;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: user profile not found';
  END IF;
  IF v_key IS NULL OR LENGTH(v_key) > 120 THEN
    RAISE EXCEPTION 'Invalid idempotency key';
  END IF;
  IF p_cost_vnd IS NULL OR p_cost_vnd <= 0 OR p_cost_vnd > 1000000000000 THEN
    RAISE EXCEPTION 'Invalid gift cost amount';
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

  SELECT * INTO v_existing
  FROM public.transactions
  WHERE tx_key = v_key AND user_id = v_user_id
  LIMIT 1;

  IF FOUND THEN
    RETURN QUERY SELECT
      v_existing.id,
      COALESCE(v_existing.tx_code, v_existing.tx_key),
      v_user.available_balance,
      v_user.tier,
      v_user.vouchers,
      TRUE;
    RETURN;
  END IF;

  IF v_user.available_balance < p_cost_vnd THEN
    RAISE EXCEPTION 'Insufficient balance';
  END IF;

  v_next_bal := v_user.available_balance - p_cost_vnd;
  IF v_user.tier_locked_by_admin THEN
    v_next_tier := v_user.tier;
  ELSE
    v_next_tier := CASE
      WHEN v_next_bal >= 8000000000 THEN 'diamond'
      WHEN v_next_bal >= 3000000000 THEN 'platinum'
      WHEN v_next_bal >= 1000000000 THEN 'gold'
      ELSE 'member'
    END;
  END IF;

  v_next_vouchers := CASE
    WHEN p_voucher IS NOT NULL AND jsonb_typeof(p_voucher) = 'object' THEN
      COALESCE(v_user.vouchers, '[]'::jsonb) || jsonb_build_array(p_voucher)
    ELSE
      COALESCE(v_user.vouchers, '[]'::jsonb)
  END;

  UPDATE public.users
  SET available_balance = v_next_bal,
      tier = v_next_tier,
      vouchers = v_next_vouchers,
      row_version = row_version + 1,
      updated_at = v_now
  WHERE id = v_user_id;

  INSERT INTO public.transactions (
    tx_key, user_id, tx_code, kind, status, title,
    amount_vnd, balance_after, note, tx_date, tx_time
  )
  VALUES (
    v_key,
    v_user_id,
    v_key,
    'other',
    'completed',
    COALESCE(NULLIF(TRIM(COALESCE(p_title, '')), ''), 'Đổi quà VinClub'),
    -p_cost_vnd,
    v_next_bal,
    NULLIF(TRIM(COALESCE(p_note, '')), ''),
    TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD'),
    TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI')
  )
  RETURNING id INTO v_tx_id;

  INSERT INTO public.ledger_entries (
    entry_key, user_id, tx_id, direction, amount_vnd,
    balance_before, balance_after, reason_code
  )
  VALUES (
    'gift_' || v_key,
    v_user_id,
    v_tx_id,
    'debit',
    p_cost_vnd,
    v_user.available_balance,
    v_next_bal,
    'gift_redeem'
  );

  RETURN QUERY SELECT v_tx_id, v_key, v_next_bal, v_next_tier, v_next_vouchers, FALSE;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.redeem_gift_atomic(TEXT, TEXT, BIGINT, JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_gift_atomic(TEXT, TEXT, BIGINT, JSONB, TEXT) TO authenticated;

-- 2. Tạo yêu cầu rút tiền nguyên tử (trừ khả dụng + ghi ledger 'debit' + tx pending)
--    Khi Admin từ chối qua admin-ops -> transition_transaction_status sẽ hoàn tiền tự động.
CREATE OR REPLACE FUNCTION public.withdraw_request_atomic(
  p_idempotency_key TEXT,
  p_amount_vnd BIGINT,
  p_channel TEXT DEFAULT 'Chuyển khoản ngân hàng',
  p_note TEXT DEFAULT NULL
)
RETURNS TABLE (
  tx_id INTEGER,
  tx_code TEXT,
  status TEXT,
  new_balance BIGINT,
  new_tier TEXT,
  already_processed BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id INTEGER := public.current_app_user_id();
  v_user public.users%ROWTYPE;
  v_key TEXT := NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '');
  v_existing public.transactions%ROWTYPE;
  v_now TIMESTAMPTZ := NOW();
  v_next_bal BIGINT;
  v_next_tier TEXT;
  v_tx_id INTEGER;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: user profile not found';
  END IF;
  IF v_key IS NULL OR LENGTH(v_key) > 120 THEN
    RAISE EXCEPTION 'Invalid idempotency key';
  END IF;
  IF p_amount_vnd IS NULL OR p_amount_vnd <= 0 OR p_amount_vnd > 1000000000000 THEN
    RAISE EXCEPTION 'Invalid withdraw amount';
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
  IF v_user.withdraw_locked THEN
    RAISE EXCEPTION 'Withdrawals are temporarily locked';
  END IF;

  SELECT * INTO v_existing
  FROM public.transactions
  WHERE tx_key = v_key AND user_id = v_user_id
  LIMIT 1;

  IF FOUND THEN
    RETURN QUERY SELECT
      v_existing.id,
      COALESCE(v_existing.tx_code, v_existing.tx_key),
      v_existing.status,
      v_user.available_balance,
      v_user.tier,
      TRUE;
    RETURN;
  END IF;

  IF v_user.available_balance < p_amount_vnd THEN
    RAISE EXCEPTION 'Insufficient balance';
  END IF;

  v_next_bal := v_user.available_balance - p_amount_vnd;
  IF v_user.tier_locked_by_admin THEN
    v_next_tier := v_user.tier;
  ELSE
    v_next_tier := CASE
      WHEN v_next_bal >= 8000000000 THEN 'diamond'
      WHEN v_next_bal >= 3000000000 THEN 'platinum'
      WHEN v_next_bal >= 1000000000 THEN 'gold'
      ELSE 'member'
    END;
  END IF;

  UPDATE public.users
  SET available_balance = v_next_bal,
      tier = v_next_tier,
      row_version = row_version + 1,
      updated_at = v_now
  WHERE id = v_user_id;

  INSERT INTO public.transactions (
    tx_key, user_id, tx_code, kind, status, title,
    amount_vnd, balance_after, channel, note, tx_date, tx_time
  )
  VALUES (
    v_key,
    v_user_id,
    v_key,
    'withdraw',
    'pending',
    'Yêu cầu rút tiền VNĐ',
    -p_amount_vnd,
    v_next_bal,
    COALESCE(NULLIF(TRIM(COALESCE(p_channel, '')), ''), 'Chuyển khoản ngân hàng'),
    NULLIF(TRIM(COALESCE(p_note, '')), ''),
    TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD'),
    TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI')
  )
  RETURNING id INTO v_tx_id;

  INSERT INTO public.ledger_entries (
    entry_key, user_id, tx_id, direction, amount_vnd,
    balance_before, balance_after, reason_code
  )
  VALUES (
    'wd_' || v_key,
    v_user_id,
    v_tx_id,
    'debit',
    p_amount_vnd,
    v_user.available_balance,
    v_next_bal,
    'withdraw'
  );

  RETURN QUERY SELECT v_tx_id, v_key, 'pending'::TEXT, v_next_bal, v_next_tier, FALSE;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.withdraw_request_atomic(TEXT, BIGINT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.withdraw_request_atomic(TEXT, BIGINT, TEXT, TEXT) TO authenticated;

-- 3. Tất toán hợp đồng đầu tư đáo hạn (CHỈ service_role / Admin Edge Function gọi)
CREATE OR REPLACE FUNCTION public.settle_investment_contract_atomic(
  p_contract_key TEXT,
  p_actor_auth_id UUID DEFAULT NULL,
  p_actor_email TEXT DEFAULT NULL
)
RETURNS TABLE (
  contract_id INTEGER,
  user_id INTEGER,
  status TEXT,
  payout_amount BIGINT,
  new_balance BIGINT,
  new_tier TEXT,
  already_settled BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_contract public.investment_contracts%ROWTYPE;
  v_user public.users%ROWTYPE;
  v_now TIMESTAMPTZ := NOW();
  v_payout BIGINT;
  v_next_bal BIGINT;
  v_next_locked BIGINT;
  v_next_profit BIGINT;
  v_next_tier TEXT;
  v_tx_id INTEGER;
BEGIN
  SELECT * INTO v_contract
  FROM public.investment_contracts
  WHERE contract_key = p_contract_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Investment contract not found: %', p_contract_key;
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE id = v_contract.user_id
  FOR UPDATE;

  IF v_contract.status = 'completed' THEN
    RETURN QUERY SELECT
      v_contract.id,
      v_user.id,
      v_contract.status,
      0::BIGINT,
      v_user.available_balance,
      v_user.tier,
      TRUE;
    RETURN;
  END IF;

  v_payout := GREATEST(0, v_contract.principal + v_contract.expected_profit);
  v_next_bal := LEAST(1000000000000, v_user.available_balance + v_payout);
  v_next_locked := GREATEST(0, v_user.locked_project_balance - v_contract.principal);
  v_next_profit := LEAST(1000000000000, v_user.total_profit_accumulated + GREATEST(0, v_contract.expected_profit));

  IF v_user.tier_locked_by_admin THEN
    v_next_tier := v_user.tier;
  ELSE
    v_next_tier := CASE
      WHEN v_next_bal >= 8000000000 THEN 'diamond'
      WHEN v_next_bal >= 3000000000 THEN 'platinum'
      WHEN v_next_bal >= 1000000000 THEN 'gold'
      ELSE 'member'
    END;
  END IF;

  UPDATE public.investment_contracts
  SET status = 'completed',
      reconciliation_status = 'reconciled',
      settled_at = v_now,
      updated_at = v_now
  WHERE id = v_contract.id;

  UPDATE public.users
  SET available_balance = v_next_bal,
      locked_project_balance = v_next_locked,
      total_profit_accumulated = v_next_profit,
      tier = v_next_tier,
      row_version = row_version + 1,
      updated_at = v_now
  WHERE id = v_user.id;

  IF v_payout > 0 THEN
    INSERT INTO public.transactions (
      tx_key, user_id, tx_code, kind, status, title,
      amount_vnd, balance_after, note, tx_date, tx_time
    )
    VALUES (
      'settle_' || v_contract.contract_key,
      v_user.id,
      v_contract.contract_code,
      'interest',
      'completed',
      'Tất toán hợp đồng ' || v_contract.contract_code,
      v_payout,
      v_next_bal,
      'Gốc: ' || v_contract.principal::text || ' + Lãi: ' || v_contract.expected_profit::text,
      TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD'),
      TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI')
    )
    RETURNING id INTO v_tx_id;

    INSERT INTO public.ledger_entries (
      entry_key, user_id, tx_id, direction, amount_vnd,
      balance_before, balance_after, reason_code
    )
    VALUES (
      'settle_' || v_contract.contract_key,
      v_user.id,
      v_tx_id,
      'credit',
      v_payout,
      v_user.available_balance,
      v_next_bal,
      'interest'
    );
  END IF;

  INSERT INTO public.admin_audit_logs (
    audit_key, action, actor_auth_id, actor_email,
    target_user_id, target_uid_snapshot, target_label, summary, metadata
  )
  VALUES (
    'audit_settle_' || v_contract.contract_key,
    'contract_settle',
    p_actor_auth_id,
    p_actor_email,
    v_user.id,
    v_user.uid,
    COALESCE(v_user.display_name, v_user.email),
    'Tất toán hợp đồng ' || v_contract.contract_code,
    jsonb_build_object(
      'contract_key', v_contract.contract_key,
      'principal', v_contract.principal,
      'expected_profit', v_contract.expected_profit,
      'payout', v_payout
    )
  );

  RETURN QUERY SELECT v_contract.id, v_user.id, 'completed'::TEXT, v_payout, v_next_bal, v_next_tier, FALSE;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.settle_investment_contract_atomic(TEXT, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.settle_investment_contract_atomic(TEXT, UUID, TEXT) TO service_role;

-- 4. Cập nhật trạng thái trực tuyến của chính hội viên (chỉ sửa is_online & last_active_at)
CREATE OR REPLACE FUNCTION public.update_presence_self(p_is_online BOOLEAN)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id INTEGER := public.current_app_user_id();
BEGIN
  IF v_user_id IS NULL THEN
    RETURN FALSE;
  END IF;

  UPDATE public.users
  SET is_online = COALESCE(p_is_online, FALSE),
      last_active_at = NOW(),
      updated_at = NOW()
  WHERE id = v_user_id;

  RETURN FOUND;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_presence_self(BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_presence_self(BOOLEAN) TO authenticated;

-- 5. Cập nhật các trường phi tài chính (vouchers/signed_contract_ids bị khóa ghi trực tiếp)
--    Lưu ý: signed_contract_ids chỉ cập nhật danh sách ID hợp đồng đã ký của chính chủ.
CREATE OR REPLACE FUNCTION public.append_signed_contract_ids_self(p_contract_ids JSONB)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id INTEGER := public.current_app_user_id();
  v_existing JSONB;
  v_merged JSONB;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN FALSE;
  END IF;
  IF p_contract_ids IS NULL OR jsonb_typeof(p_contract_ids) <> 'array' THEN
    RETURN FALSE;
  END IF;

  SELECT COALESCE(signed_contract_ids, '[]'::jsonb) INTO v_existing
  FROM public.users
  WHERE id = v_user_id
  FOR UPDATE;

  SELECT COALESCE(jsonb_agg(DISTINCT elem), '[]'::jsonb) INTO v_merged
  FROM (
    SELECT jsonb_array_elements_text(v_existing) AS elem
    UNION
    SELECT LEFT(TRIM(jsonb_array_elements_text(p_contract_ids)), 120) AS elem
  ) s
  WHERE elem <> '';

  UPDATE public.users
  SET signed_contract_ids = v_merged,
      updated_at = NOW()
  WHERE id = v_user_id;

  RETURN TRUE;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.append_signed_contract_ids_self(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.append_signed_contract_ids_self(JSONB) TO authenticated;
