-- ============================================================================
-- Migration: Admin Realtime Ops, Full Project Parameters & Atomic Balance RPC
-- 1. Extend public.investment_projects with all editable admin parameters
-- 2. Create public.app_settings for realtime CSKH quick replies & referral config
-- 3. Create public.admin_adjust_balance_atomic (service_role only, immutable ledger)
-- 4. Create public.submit_deposit_request_self, mark_direct_message_read_self,
--    and sign_direct_message_contract_self (authenticated self-service RPCs)
-- 5. Register all operational tables in supabase_realtime with REPLICA IDENTITY FULL
-- ============================================================================

-- 1. Full editable parameter columns on public.investment_projects
ALTER TABLE public.investment_projects
  ADD COLUMN IF NOT EXISTS image_url TEXT,
  ADD COLUMN IF NOT EXISTS panorama_image TEXT,
  ADD COLUMN IF NOT EXISTS badge TEXT,
  ADD COLUMN IF NOT EXISTS payment_terms TEXT,
  ADD COLUMN IF NOT EXISTS project_valuation TEXT,
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS scheduled_open_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS opened_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS auto_close_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS auto_notify_on_toggle BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS last_auto_event_key TEXT;

-- 2. Shared application settings table (CSKH quick replies, referral config)
CREATE TABLE IF NOT EXISTS public.app_settings (
  setting_key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_app_settings_updated_at ON public.app_settings;
CREATE TRIGGER trg_app_settings_updated_at
  BEFORE UPDATE ON public.app_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS app_settings_select_public ON public.app_settings;
CREATE POLICY app_settings_select_public
  ON public.app_settings FOR SELECT TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS app_settings_insert_admin_only ON public.app_settings;
CREATE POLICY app_settings_insert_admin_only
  ON public.app_settings FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS app_settings_update_admin_only ON public.app_settings;
CREATE POLICY app_settings_update_admin_only
  ON public.app_settings FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS app_settings_delete_admin_only ON public.app_settings;
CREATE POLICY app_settings_delete_admin_only
  ON public.app_settings FOR DELETE TO authenticated
  USING (public.is_admin());

GRANT SELECT ON public.app_settings TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_settings TO authenticated;

-- 3. Atomic Admin Balance Adjustment RPC (add / deduct VNĐ with immutable ledger)
--    Restricted strictly to service_role (invoked via Edge Function admin-ops).
CREATE OR REPLACE FUNCTION public.admin_adjust_balance_atomic(
  p_target_user_id INTEGER,
  p_delta_vnd BIGINT,
  p_reason TEXT,
  p_actor_auth_id UUID,
  p_actor_email TEXT
)
RETURNS TABLE (
  tx_id INTEGER,
  tx_code TEXT,
  applied_delta_vnd BIGINT,
  balance_before BIGINT,
  new_balance BIGINT,
  new_tier TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_now TIMESTAMPTZ := NOW();
  v_delta BIGINT;
  v_abs_amt BIGINT;
  v_next_bal BIGINT;
  v_next_tier TEXT;
  v_direction TEXT;
  v_tx_id INTEGER;
  v_tx_code TEXT;
  v_tx_key TEXT;
  v_clean_reason TEXT;
  v_title TEXT;
  v_date_str TEXT;
  v_time_str TEXT;
  v_notif_body TEXT;
BEGIN
  IF p_delta_vnd IS NULL OR p_delta_vnd = 0 THEN
    RAISE EXCEPTION 'Adjustment delta must be non-zero';
  END IF;
  IF ABS(p_delta_vnd) > 1000000000000 THEN
    RAISE EXCEPTION 'Adjustment amount exceeds maximum limit';
  END IF;

  SELECT * INTO v_user
  FROM public.users
  WHERE id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found';
  END IF;

  IF p_delta_vnd > 0 THEN
    v_next_bal := LEAST(1000000000000, v_user.available_balance + p_delta_vnd);
    v_delta := v_next_bal - v_user.available_balance;
  ELSE
    v_next_bal := GREATEST(0, v_user.available_balance + p_delta_vnd);
    v_delta := v_next_bal - v_user.available_balance;
  END IF;

  IF v_delta = 0 THEN
    RAISE EXCEPTION 'Balance cannot be adjusted further (current balance: %)', v_user.available_balance;
  END IF;

  v_abs_amt := ABS(v_delta);
  v_direction := CASE WHEN v_delta > 0 THEN 'credit' ELSE 'debit' END;

  v_next_tier := CASE
    WHEN v_user.tier_locked_by_admin THEN v_user.tier
    WHEN v_next_bal >= 8000000000 THEN 'diamond'
    WHEN v_next_bal >= 3000000000 THEN 'platinum'
    WHEN v_next_bal >= 1000000000 THEN 'gold'
    ELSE 'member'
  END;

  v_date_str := TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD');
  v_time_str := TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI');
  v_tx_code := 'ADM-' || TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYMMDDHH24MISS') || '-' ||
               UPPER(SUBSTR(MD5(gen_random_uuid()::text), 1, 4));
  v_tx_key := 'adm_' || v_user.id::text || '_' || EXTRACT(EPOCH FROM v_now)::bigint::text || '_' ||
              SUBSTR(MD5(gen_random_uuid()::text), 1, 6);

  v_clean_reason := COALESCE(
    NULLIF(TRIM(COALESCE(p_reason, '')), ''),
    CASE
      WHEN v_delta > 0 THEN 'Quản trị viên cộng tiền trực tiếp'
      ELSE 'Quản trị viên khấu trừ số dư'
    END
  );

  v_title := CASE
    WHEN v_delta > 0 THEN 'Cộng số dư từ Quản trị viên'
    ELSE 'Khấu trừ số dư từ Quản trị viên'
  END;

  INSERT INTO public.transactions (
    tx_key, user_id, tx_code, kind, status, title,
    amount_vnd, balance_after, channel, note,
    reviewed_by, reviewed_at, tx_date, tx_time
  )
  VALUES (
    v_tx_key, v_user.id, v_tx_code, 'other', 'completed', v_title,
    v_delta, v_next_bal, 'Hệ thống Quản trị VinClub', v_clean_reason,
    COALESCE(p_actor_email, 'admin'), v_now, v_date_str, v_time_str
  )
  RETURNING id INTO v_tx_id;

  INSERT INTO public.ledger_entries (
    entry_key, user_id, tx_id, direction, amount_vnd,
    balance_before, balance_after, reason_code
  )
  VALUES (
    'ledger_' || v_tx_key,
    v_user.id, v_tx_id, v_direction, v_abs_amt,
    v_user.available_balance, v_next_bal, 'adjustment'
  );

  UPDATE public.users
  SET available_balance = v_next_bal,
      tier = v_next_tier,
      row_version = row_version + 1,
      updated_at = v_now
  WHERE id = v_user.id;

  v_notif_body := (CASE WHEN v_delta > 0 THEN '+' ELSE '-' END) ||
    v_abs_amt::text || ' đ · Số dư mới: ' || v_next_bal::text || ' đ · ' || v_clean_reason;

  INSERT INTO public.notifications (
    notif_key, user_id, target_scope, type, title, content,
    amount_text, balance_text, badge_text, is_read
  )
  VALUES (
    'ntf_' || v_tx_key,
    v_user.id,
    'user',
    CASE WHEN v_delta > 0 THEN 'in' ELSE 'out' END,
    'Biến động số dư',
    v_notif_body,
    (CASE WHEN v_delta > 0 THEN '+' ELSE '-' END) || v_abs_amt::text || ' đ',
    v_next_bal::text || ' đ',
    'Quản trị viên',
    FALSE
  );

  INSERT INTO public.admin_audit_logs (
    audit_key, action, actor_auth_id, actor_email,
    target_user_id, target_uid_snapshot, target_label, summary, metadata
  )
  VALUES (
    'audit_' || v_tx_key,
    'adjust_balance',
    p_actor_auth_id,
    p_actor_email,
    v_user.id,
    v_user.uid,
    COALESCE(v_user.display_name, v_user.email),
    v_title || ' (' || (CASE WHEN v_delta > 0 THEN '+' ELSE '' END) || v_delta::text || ' đ) — ' || v_clean_reason,
    jsonb_build_object(
      'tx_code', v_tx_code,
      'delta_vnd', v_delta,
      'balance_before', v_user.available_balance,
      'balance_after', v_next_bal,
      'reason', v_clean_reason
    )
  );

  RETURN QUERY SELECT v_tx_id, v_tx_code, v_delta, v_user.available_balance, v_next_bal, v_next_tier;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_adjust_balance_atomic(INTEGER, BIGINT, TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_adjust_balance_atomic(INTEGER, BIGINT, TEXT, UUID, TEXT) TO service_role;

-- 4. Authenticated member self-service RPC: submit pending deposit request (with or without receipt)
CREATE OR REPLACE FUNCTION public.submit_deposit_request_self(
  p_tx_key TEXT,
  p_tx_code TEXT,
  p_amount_vnd BIGINT,
  p_channel TEXT DEFAULT 'Chuyển khoản ngân hàng',
  p_note TEXT DEFAULT NULL,
  p_receipt_path TEXT DEFAULT NULL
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
  v_user public.users%ROWTYPE;
  v_now TIMESTAMPTZ := NOW();
  v_clean_key TEXT;
  v_clean_code TEXT;
  v_existing public.transactions%ROWTYPE;
  v_tx_id INTEGER;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_amount_vnd IS NULL OR p_amount_vnd <= 0 OR p_amount_vnd > 1000000000000 THEN
    RAISE EXCEPTION 'Deposit amount is invalid';
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = v_user_id;
  IF v_user.account_locked THEN
    RAISE EXCEPTION 'Account is locked';
  END IF;

  v_clean_key := COALESCE(
    NULLIF(REGEXP_REPLACE(TRIM(COALESCE(p_tx_key, '')), '[^a-zA-Z0-9_-]', '', 'g'), ''),
    'dep_' || v_user_id::text || '_' || EXTRACT(EPOCH FROM v_now)::bigint::text
  );
  v_clean_code := COALESCE(
    NULLIF(REGEXP_REPLACE(TRIM(COALESCE(p_tx_code, '')), '[^a-zA-Z0-9_-]', '', 'g'), ''),
    'NAP-' || TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYMMDDHH24MISS')
  );

  SELECT * INTO v_existing
  FROM public.transactions
  WHERE tx_key = v_clean_key AND user_id = v_user_id
  LIMIT 1;

  IF FOUND THEN
    RETURN QUERY SELECT v_existing.id, COALESCE(v_existing.tx_code, v_clean_code), v_existing.status;
    RETURN;
  END IF;

  INSERT INTO public.transactions (
    tx_key, user_id, tx_code, kind, status, title,
    amount_vnd, channel, note, receipt_path, tx_date, tx_time
  )
  VALUES (
    v_clean_key,
    v_user_id,
    v_clean_code,
    'deposit',
    'pending',
    'Yêu cầu nạp tiền',
    p_amount_vnd,
    COALESCE(NULLIF(TRIM(COALESCE(p_channel, '')), ''), 'Chuyển khoản ngân hàng'),
    NULLIF(TRIM(COALESCE(p_note, '')), ''),
    NULLIF(TRIM(COALESCE(p_receipt_path, '')), ''),
    TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD'),
    TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI')
  )
  RETURNING id INTO v_tx_id;

  RETURN QUERY SELECT v_tx_id, v_clean_code, 'pending'::TEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_deposit_request_self(TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_deposit_request_self(TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- 5. Authenticated member self-service RPCs for direct_messages read & contract signature
CREATE OR REPLACE FUNCTION public.mark_direct_message_read_self(p_msg_key TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id INTEGER := public.current_app_user_id();
  v_uid TEXT := public.current_user_uid();
  v_msg public.direct_messages%ROWTYPE;
  v_next_reads JSONB;
BEGIN
  IF v_user_id IS NULL OR v_uid IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT * INTO v_msg
  FROM public.direct_messages
  WHERE msg_key = TRIM(COALESCE(p_msg_key, ''))
    AND (
      (target_scope = 'all' AND target_user_id IS NULL)
      OR target_user_id = v_user_id
    )
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF COALESCE(v_msg.read_by_user_ids, '[]'::jsonb) ? v_uid THEN
    RETURN TRUE;
  END IF;

  v_next_reads := COALESCE(v_msg.read_by_user_ids, '[]'::jsonb) || to_jsonb(v_uid);
  UPDATE public.direct_messages
  SET read_by_user_ids = v_next_reads, updated_at = NOW()
  WHERE id = v_msg.id;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_direct_message_read_self(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_direct_message_read_self(TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.sign_direct_message_contract_self(
  p_msg_key TEXT,
  p_signer_name TEXT,
  p_signature_path TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id INTEGER := public.current_app_user_id();
  v_uid TEXT := public.current_user_uid();
  v_msg public.direct_messages%ROWTYPE;
  v_next_reads JSONB;
BEGIN
  IF v_user_id IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_msg
  FROM public.direct_messages
  WHERE msg_key = TRIM(COALESCE(p_msg_key, ''))
    AND target_user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  v_next_reads := CASE
    WHEN COALESCE(v_msg.read_by_user_ids, '[]'::jsonb) ? v_uid THEN v_msg.read_by_user_ids
    ELSE COALESCE(v_msg.read_by_user_ids, '[]'::jsonb) || to_jsonb(v_uid)
  END;

  UPDATE public.direct_messages
  SET contract_status = 'signed',
      signed_at = NOW(),
      signed_by_name = LEFT(COALESCE(NULLIF(TRIM(p_signer_name), ''), 'Hội viên VinClub'), 120),
      signature_path = LEFT(TRIM(COALESCE(p_signature_path, '')), 180000),
      read_by_user_ids = v_next_reads,
      updated_at = NOW()
  WHERE id = v_msg.id;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.sign_direct_message_contract_self(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sign_direct_message_contract_self(TEXT, TEXT, TEXT) TO authenticated, service_role;

-- 6. Ensure complete Realtime broadcast & REPLICA IDENTITY FULL for live Admin <-> Member sync
ALTER TABLE public.investment_projects REPLICA IDENTITY FULL;
ALTER TABLE public.project_statuses REPLICA IDENTITY FULL;
ALTER TABLE public.cskh_messages REPLICA IDENTITY FULL;
ALTER TABLE public.direct_messages REPLICA IDENTITY FULL;
ALTER TABLE public.transactions REPLICA IDENTITY FULL;
ALTER TABLE public.notifications REPLICA IDENTITY FULL;
ALTER TABLE public.app_settings REPLICA IDENTITY FULL;

DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'users',
    'transactions',
    'investment_contracts',
    'interest_logs',
    'cskh_messages',
    'investment_projects',
    'project_statuses',
    'notifications',
    'direct_messages',
    'admin_audit_logs',
    'app_settings'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_table IN ARRAY v_tables LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = v_table
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
      END IF;
    END LOOP;
  END IF;
END $$;
