-- ============================================================================
-- Migration 000004: Immutable Triggers & Atomic RPCs (Ledger / QR / Interest)
--
-- Đảm bảo toàn vẹn số dư, chống gian lận giao dịch và chốt lãi 08:00-10:00 GMT+7
-- đúng 1 lần/ngày qua khóa bi quan (FOR UPDATE) + khóa idempotency.
-- ============================================================================

-- 1. Chặn UPDATE / DELETE trên sổ cái bất biến và nhật ký kiểm toán
CREATE OR REPLACE FUNCTION public.prevent_immutable_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; % is not permitted.', TG_TABLE_NAME, TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_ledger_entries_immutable ON public.ledger_entries;
CREATE TRIGGER trg_ledger_entries_immutable
  BEFORE UPDATE OR DELETE ON public.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_admin_audit_logs_immutable ON public.admin_audit_logs;
CREATE TRIGGER trg_admin_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.admin_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_mutation();

-- 2. Tạo phiên QR hiệu lực đúng 10 phút phía server
CREATE OR REPLACE FUNCTION public.create_qr_session(
  p_amount_vnd BIGINT DEFAULT NULL,
  p_purpose TEXT DEFAULT 'deposit'
)
RETURNS TABLE (
  qr_session_id UUID,
  ref_code TEXT,
  expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id INTEGER := public.current_app_user_id();
  v_ref TEXT;
  v_id UUID;
  v_exp TIMESTAMPTZ;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_purpose NOT IN ('deposit', 'payment', 'transfer') THEN
    RAISE EXCEPTION 'Invalid QR purpose';
  END IF;
  IF p_amount_vnd IS NOT NULL AND p_amount_vnd <= 0 THEN
    RAISE EXCEPTION 'QR amount must be positive';
  END IF;

  v_ref := 'VCQR-' || TO_CHAR(NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYYMMDDHH24MISS') || '-' ||
           UPPER(SUBSTR(MD5(gen_random_uuid()::text), 1, 6));
  v_exp := NOW() + INTERVAL '10 minutes';

  INSERT INTO public.qr_sessions (ref_code, user_id, created_by_uid, amount_vnd, purpose, status, expires_at)
  VALUES (v_ref, v_user_id, public.current_user_uid(), p_amount_vnd, p_purpose, 'active', v_exp)
  RETURNING id INTO v_id;

  RETURN QUERY SELECT v_id, v_ref, v_exp;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_qr_session(BIGINT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_qr_session(BIGINT, TEXT) TO authenticated;

-- 3. Gửi yêu cầu nạp tiền kèm QR (kiểm tra còn hạn 10 phút + chống dùng lại ảnh biên lai)
CREATE OR REPLACE FUNCTION public.submit_deposit_with_qr(
  p_qr_ref TEXT,
  p_amount_vnd BIGINT,
  p_receipt_path TEXT DEFAULT NULL,
  p_receipt_sha256 TEXT DEFAULT NULL,
  p_channel TEXT DEFAULT 'VietQR',
  p_note TEXT DEFAULT NULL
)
RETURNS TABLE (
  tx_id INTEGER,
  tx_code TEXT,
  status TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id INTEGER := public.current_app_user_id();
  v_qr public.qr_sessions%ROWTYPE;
  v_tx_id INTEGER;
  v_tx_code TEXT;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_amount_vnd IS NULL OR p_amount_vnd <= 0 THEN
    RAISE EXCEPTION 'Deposit amount must be positive';
  END IF;

  SELECT * INTO v_qr
  FROM public.qr_sessions
  WHERE ref_code = TRIM(p_qr_ref)
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR session not found';
  END IF;
  IF v_qr.user_id IS DISTINCT FROM v_user_id AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'QR session does not belong to current user';
  END IF;
  IF v_qr.status <> 'active' THEN
    RAISE EXCEPTION 'QR session is no longer active (status: %)', v_qr.status;
  END IF;
  IF v_now > v_qr.expires_at THEN
    UPDATE public.qr_sessions SET status = 'expired' WHERE id = v_qr.id;
    RAISE EXCEPTION 'QR session expired (10-minute validity exceeded)';
  END IF;
  IF v_qr.amount_vnd IS NOT NULL AND v_qr.amount_vnd <> p_amount_vnd THEN
    RAISE EXCEPTION 'Amount does not match QR session amount';
  END IF;

  IF p_receipt_sha256 IS NOT NULL AND LENGTH(TRIM(p_receipt_sha256)) > 0 THEN
    IF EXISTS (
      SELECT 1 FROM public.transactions
      WHERE receipt_sha256 = TRIM(p_receipt_sha256)
        AND status NOT IN ('rejected', 'failed')
    ) THEN
      RAISE EXCEPTION 'Duplicate receipt image detected';
    END IF;
  END IF;

  UPDATE public.qr_sessions
  SET status = 'used', used_at = v_now
  WHERE id = v_qr.id;

  v_tx_code := 'DEP-' || TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYMMDDHH24MISS') || '-' ||
               UPPER(SUBSTR(MD5(gen_random_uuid()::text), 1, 4));

  INSERT INTO public.transactions (
    tx_key, user_id, tx_code, kind, status, title, amount_vnd,
    channel, note, qr_session_id, receipt_path, receipt_sha256,
    tx_date, tx_time
  )
  VALUES (
    v_tx_code, v_user_id, v_tx_code, 'deposit', 'pending',
    'Yêu cầu nạp VNĐ qua ' || COALESCE(NULLIF(TRIM(p_channel), ''), 'VietQR'),
    p_amount_vnd,
    COALESCE(NULLIF(TRIM(p_channel), ''), 'VietQR'),
    NULLIF(TRIM(COALESCE(p_note, '')), ''),
    v_qr.id,
    NULLIF(TRIM(COALESCE(p_receipt_path, '')), ''),
    NULLIF(TRIM(COALESCE(p_receipt_sha256, '')), ''),
    TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD'),
    TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI')
  )
  RETURNING id INTO v_tx_id;

  RETURN QUERY SELECT v_tx_id, v_tx_code, 'pending'::TEXT;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.submit_deposit_with_qr(TEXT, BIGINT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_deposit_with_qr(TEXT, BIGINT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 4. Chuyển trạng thái giao dịch atomic (pending -> reviewing -> verified | rejected)
--    Chỉ cấp quyền cho service_role (gọi từ Edge Function admin-ops đã xác minh Admin)
CREATE OR REPLACE FUNCTION public.transition_transaction_status(
  p_tx_id INTEGER,
  p_next_status TEXT,
  p_actor_auth_id UUID,
  p_actor_email TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS TABLE (
  tx_id INTEGER,
  user_id INTEGER,
  new_status TEXT,
  balance_after BIGINT,
  new_tier TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx public.transactions%ROWTYPE;
  v_user public.users%ROWTYPE;
  v_abs_amt BIGINT;
  v_next_bal BIGINT;
  v_next_tier TEXT;
  v_direction TEXT;
  v_ledger_reason TEXT;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF p_next_status NOT IN ('reviewing', 'verified', 'rejected') THEN
    RAISE EXCEPTION 'Invalid target status: %', p_next_status;
  END IF;

  SELECT * INTO v_tx
  FROM public.transactions
  WHERE id = p_tx_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found';
  END IF;

  -- Chặn nhảy cóc hoặc xử lý lại giao dịch đã kết thúc
  IF v_tx.status = 'pending' AND p_next_status NOT IN ('reviewing', 'verified', 'rejected') THEN
    RAISE EXCEPTION 'Invalid transition from pending to %', p_next_status;
  END IF;
  IF v_tx.status = 'reviewing' AND p_next_status NOT IN ('verified', 'rejected') THEN
    RAISE EXCEPTION 'Invalid transition from reviewing to %', p_next_status;
  END IF;
  IF v_tx.status IN ('verified', 'rejected', 'completed', 'failed') THEN
    RAISE EXCEPTION 'Transaction already finalized (status: %)', v_tx.status;
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE id = v_tx.user_id
  FOR UPDATE;

  v_abs_amt := ABS(v_tx.amount_vnd);
  v_next_bal := v_user.available_balance;
  v_next_tier := v_user.tier;

  -- Ghi sổ cái khi verified nạp tiền hoặc rejected rút tiền (hoàn tiền)
  IF p_next_status = 'verified' AND v_tx.kind = 'deposit' THEN
    v_next_bal := LEAST(1000000000000, v_user.available_balance + v_abs_amt);
    v_direction := 'credit';
    v_ledger_reason := 'deposit';
  ELSIF p_next_status = 'rejected' AND v_tx.kind = 'withdraw' THEN
    v_next_bal := LEAST(1000000000000, v_user.available_balance + v_abs_amt);
    v_direction := 'credit';
    v_ledger_reason := 'refund';
  END IF;

  IF v_direction IS NOT NULL AND v_abs_amt > 0 THEN
    IF NOT v_user.tier_locked_by_admin THEN
      v_next_tier := CASE
        WHEN v_next_bal >= 8000000000 THEN 'diamond'
        WHEN v_next_bal >= 3000000000 THEN 'platinum'
        WHEN v_next_bal >= 1000000000 THEN 'gold'
        ELSE 'member'
      END;
    END IF;

    INSERT INTO public.ledger_entries (
      entry_key, user_id, tx_id, direction, amount_vnd,
      balance_before, balance_after, reason_code
    )
    VALUES (
      'tx_' || v_tx.id::text || '_' || p_next_status,
      v_user.id, v_tx.id, v_direction, v_abs_amt,
      v_user.available_balance, v_next_bal, v_ledger_reason
    );

    UPDATE public.users
    SET available_balance = v_next_bal,
        tier = v_next_tier,
        row_version = row_version + 1,
        updated_at = v_now
    WHERE id = v_user.id;
  END IF;

  UPDATE public.transactions
  SET status = p_next_status,
      balance_after = v_next_bal,
      reviewed_by = COALESCE(p_actor_email, 'admin'),
      reviewed_at = v_now,
      reject_reason = CASE WHEN p_next_status = 'rejected' THEN COALESCE(NULLIF(TRIM(p_reason), ''), 'Không đạt điều kiện đối soát') ELSE NULL END,
      note = COALESCE(NULLIF(TRIM(p_reason), ''), note),
      updated_at = v_now
  WHERE id = v_tx.id;

  INSERT INTO public.admin_audit_logs (
    audit_key, action, actor_auth_id, actor_email,
    target_user_id, target_uid_snapshot, target_label, summary, metadata
  )
  VALUES (
    'audit_tx_' || v_tx.id::text || '_' || p_next_status || '_' || EXTRACT(EPOCH FROM v_now)::bigint::text,
    'tx_' || p_next_status,
    p_actor_auth_id,
    p_actor_email,
    v_user.id,
    v_user.uid,
    COALESCE(v_user.display_name, v_user.email),
    'Chuyển trạng thái giao dịch #' || v_tx.id::text || ' -> ' || p_next_status,
    jsonb_build_object('tx_code', v_tx.tx_code, 'kind', v_tx.kind, 'amount_vnd', v_abs_amt, 'reason', p_reason)
  );

  RETURN QUERY SELECT v_tx.id, v_user.id, p_next_status, v_next_bal, v_next_tier;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.transition_transaction_status(INTEGER, TEXT, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transition_transaction_status(INTEGER, TEXT, UUID, TEXT, TEXT) TO service_role;

-- 5. Chốt lãi ngày NGẪU NHIÊN trong khung 08:00–10:00 GMT+7 (atomic + idempotent + kind = 'interest')
CREATE OR REPLACE FUNCTION public.settle_daily_interest_user(
  p_user_id INTEGER,
  p_date_key TEXT,
  p_triggered_by TEXT DEFAULT 'cron',
  p_scheduled_at TIMESTAMPTZ DEFAULT NOW()
)
RETURNS TABLE (
  status TEXT,
  idempotency_key TEXT,
  tier TEXT,
  base_balance BIGINT,
  rate_percent NUMERIC,
  amount_vnd BIGINT,
  balance_after BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_idem TEXT;
  v_tier TEXT;
  v_bps INTEGER;
  v_rate NUMERIC(5, 2);
  v_interest BIGINT;
  v_next_bal BIGINT;
  v_next_tier TEXT;
  v_next_profit BIGINT;
  v_tx_id INTEGER;
  v_log_status TEXT;
  v_window_start TIMESTAMPTZ;
  v_window_end TIMESTAMPTZ;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF p_triggered_by NOT IN ('cron', 'admin') THEN
    RAISE EXCEPTION 'Invalid triggered_by value';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'skipped'::TEXT, ''::TEXT, 'member'::TEXT, 0::BIGINT, 0::NUMERIC, 0::BIGINT, 0::BIGINT;
    RETURN;
  END IF;

  v_idem := v_user.uid || '_' || p_date_key;

  IF EXISTS (SELECT 1 FROM public.interest_logs WHERE idempotency_key = v_idem)
     OR v_user.last_interest_date = p_date_key THEN
    RETURN QUERY SELECT 'already_processed'::TEXT, v_idem, v_user.tier, v_user.available_balance, 0::NUMERIC, 0::BIGINT, v_user.available_balance;
    RETURN;
  END IF;

  IF NOT v_user.daily_interest_enabled THEN
    RETURN QUERY SELECT 'skipped'::TEXT, v_idem, v_user.tier, v_user.available_balance, 0::NUMERIC, 0::BIGINT, v_user.available_balance;
    RETURN;
  END IF;

  v_tier := CASE
    WHEN v_user.tier_locked_by_admin THEN v_user.tier
    WHEN v_user.available_balance >= 8000000000 THEN 'diamond'
    WHEN v_user.available_balance >= 3000000000 THEN 'platinum'
    WHEN v_user.available_balance >= 1000000000 THEN 'gold'
    ELSE 'member'
  END;

  v_bps := CASE v_tier
    WHEN 'diamond' THEN 12
    WHEN 'platinum' THEN 8
    WHEN 'gold' THEN 4
    ELSE 2
  END;
  v_rate := v_bps::NUMERIC / 10.0;
  v_interest := FLOOR((v_user.available_balance::NUMERIC * v_bps) / 1000.0)::BIGINT;
  v_log_status := CASE WHEN v_interest > 0 THEN 'paid' ELSE 'skipped' END;

  v_window_start := (p_date_key || ' 08:00:00+07')::TIMESTAMPTZ;
  v_window_end := (p_date_key || ' 10:00:00+07')::TIMESTAMPTZ;

  v_next_bal := LEAST(1000000000000, v_user.available_balance + v_interest);
  v_next_tier := CASE
    WHEN v_user.tier_locked_by_admin THEN v_user.tier
    WHEN v_next_bal >= 8000000000 THEN 'diamond'
    WHEN v_next_bal >= 3000000000 THEN 'platinum'
    WHEN v_next_bal >= 1000000000 THEN 'gold'
    ELSE 'member'
  END;
  v_next_profit := LEAST(1000000000000, v_user.total_profit_accumulated + v_interest);

  INSERT INTO public.interest_logs (
    idempotency_key, user_id, payout_date, tier, base_balance,
    rate_percent, amount_vnd, status, triggered_by,
    scheduled_window_start, scheduled_window_end, scheduled_at, paid_at
  )
  VALUES (
    v_idem, v_user.id, p_date_key, v_tier, v_user.available_balance,
    v_rate, v_interest, v_log_status, p_triggered_by,
    v_window_start, v_window_end, p_scheduled_at,
    CASE WHEN v_interest > 0 THEN v_now ELSE NULL END
  );

  IF v_interest > 0 THEN
    INSERT INTO public.transactions (
      tx_key, user_id, tx_code, kind, status, title,
      amount_vnd, balance_after, channel, note, tx_date, tx_time
    )
    VALUES (
      'int_' || v_idem,
      v_user.id,
      'LAI-' || REPLACE(p_date_key, '-', ''),
      'interest',
      'completed',
      'Lãi số dư khả dụng (' || UPPER(v_tier) || ' ' || v_rate::TEXT || '%)',
      v_interest,
      v_next_bal,
      'Chốt lãi ngẫu nhiên 08:00–10:00 (Asia/Ho_Chi_Minh)',
      'Tính ' || v_rate::TEXT || '%/ngày trên số dư khả dụng ' || v_user.available_balance::TEXT || ' đ.',
      p_date_key,
      TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI')
    )
    RETURNING id INTO v_tx_id;

    INSERT INTO public.ledger_entries (
      entry_key, user_id, tx_id, direction, amount_vnd,
      balance_before, balance_after, reason_code
    )
    VALUES (
      'ledger_int_' || v_idem,
      v_user.id, v_tx_id, 'credit', v_interest,
      v_user.available_balance, v_next_bal, 'interest'
    );
  END IF;

  UPDATE public.users
  SET available_balance = v_next_bal,
      tier = v_next_tier,
      total_profit_accumulated = v_next_profit,
      last_interest_date = p_date_key,
      row_version = row_version + 1,
      updated_at = v_now
  WHERE id = v_user.id;

  RETURN QUERY SELECT v_log_status, v_idem, v_tier, v_user.available_balance, v_rate, v_interest, v_next_bal;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.settle_daily_interest_user(INTEGER, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.settle_daily_interest_user(INTEGER, TEXT, TEXT, TIMESTAMPTZ) TO service_role;

-- 6. Xóa đồng bộ người dùng (ghi audit log trước khi cascade xóa dữ liệu DB)
--    Kết hợp với supabase.auth.admin.deleteUser(auth_user_id) trong Edge Function admin-ops
CREATE OR REPLACE FUNCTION public.admin_delete_user_cascade(
  p_target_user_id INTEGER,
  p_actor_auth_id UUID,
  p_actor_email TEXT
)
RETURNS TABLE (
  deleted_user_id INTEGER,
  deleted_auth_user_id UUID,
  deleted_uid TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.users%ROWTYPE;
BEGIN
  SELECT * INTO v_user
  FROM public.users
  WHERE id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found';
  END IF;

  INSERT INTO public.admin_audit_logs (
    audit_key, action, actor_auth_id, actor_email,
    target_user_id, target_uid_snapshot, target_label, summary, metadata
  )
  VALUES (
    'audit_del_user_' || v_user.id::text || '_' || EXTRACT(EPOCH FROM NOW())::bigint::text,
    'delete_user',
    p_actor_auth_id,
    p_actor_email,
    v_user.id,
    v_user.uid,
    COALESCE(v_user.display_name, v_user.email),
    'Xóa đồng bộ người dùng Supabase Auth + DB cascade: ' || v_user.uid,
    jsonb_build_object('email', v_user.email, 'legacy_firebase_uid', v_user.legacy_firebase_uid)
  );

  -- Nếu chưa có lịch sử sổ cái, xóa cứng cascade; nếu đã có ledger_entries (bất biến),
  -- xóa PII + ngắt Auth UUID + khóa tài khoản để giữ nguyên tính toàn vẹn kế toán.
  IF EXISTS (SELECT 1 FROM public.ledger_entries WHERE user_id = v_user.id) THEN
    DELETE FROM public.push_subscriptions WHERE user_id = v_user.id;
    DELETE FROM public.search_history WHERE user_id = v_user.id;
    DELETE FROM public.cskh_messages WHERE user_id = v_user.id;

    UPDATE public.users
    SET auth_user_id = NULL,
        email = 'deleted_' || v_user.id::text || '@deleted.local',
        display_name = 'Tài khoản đã xóa',
        username = NULL,
        phone = NULL,
        avatar_url = NULL,
        info = '{}'::jsonb,
        cards = '[]'::jsonb,
        withdraw_pin_hash = NULL,
        has_withdraw_pin = FALSE,
        kyc_front_path = NULL,
        kyc_back_path = NULL,
        account_locked = TRUE,
        account_lock_reason = 'Tài khoản đã được xóa bởi Quản trị viên',
        daily_interest_enabled = FALSE,
        is_online = FALSE,
        updated_at = NOW()
    WHERE id = v_user.id;
  ELSE
    DELETE FROM public.users WHERE id = v_user.id;
  END IF;

  RETURN QUERY SELECT v_user.id, v_user.auth_user_id, v_user.uid;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_delete_user_cascade(INTEGER, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_delete_user_cascade(INTEGER, UUID, TEXT) TO service_role;

-- 7. Đối soát toàn vẹn sổ cái (SUM(credit - debit) so với users.available_balance)
CREATE OR REPLACE FUNCTION public.verify_ledger_integrity()
RETURNS TABLE (
  user_id INTEGER,
  uid TEXT,
  user_balance BIGINT,
  ledger_balance BIGINT,
  discrepancy BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    u.id AS user_id,
    u.uid,
    u.available_balance AS user_balance,
    COALESCE(
      SUM(CASE WHEN l.direction = 'credit' THEN l.amount_vnd ELSE -l.amount_vnd END),
      0
    )::BIGINT AS ledger_balance,
    (
      u.available_balance - COALESCE(
        SUM(CASE WHEN l.direction = 'credit' THEN l.amount_vnd ELSE -l.amount_vnd END),
        0
      )
    )::BIGINT AS discrepancy
  FROM public.users u
  LEFT JOIN public.ledger_entries l ON l.user_id = u.id
  GROUP BY u.id, u.uid, u.available_balance
  HAVING u.available_balance <> COALESCE(
    SUM(CASE WHEN l.direction = 'credit' THEN l.amount_vnd ELSE -l.amount_vnd END),
    0
  );
$$;

REVOKE EXECUTE ON FUNCTION public.verify_ledger_integrity() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_ledger_integrity() TO service_role;
