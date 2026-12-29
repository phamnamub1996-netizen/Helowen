-- ============================================================================
-- Migration 000003: Full Domain Schema (Expand-and-Contract) — VinClub
-- Hoàn thiện toàn bộ bảng/cột thay thế Firestore + server.mjs:
--   - Ánh xạ Supabase Auth UUID (`auth_user_id`) + `legacy_firebase_uid`
--   - Chuẩn hóa default payment_method = 'wallet', kind = 'interest'
--   - Thêm ràng buộc CHECK thương hiệu chuẩn
--   - Bổ sung 9 bảng: qr_sessions, interest_logs (khung 08:00-10:00 GMT+7),
--     ledger_entries, cskh_messages, direct_messages, wheel_days,
--     admin_audit_logs, project_statuses, push_subscriptions
-- ============================================================================

-- 1. Mở rộng public.users (Supabase Auth UUID + legacy_firebase_uid + nghiệp vụ đầy đủ)
--    Phải chạy TRƯỚC hàm SQL current_app_user_id() vì PostgreSQL kiểm tra cột ngay khi tạo hàm LANGUAGE sql.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS legacy_firebase_uid TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS username TEXT,
  ADD COLUMN IF NOT EXISTS referral_code TEXT,
  ADD COLUMN IF NOT EXISTS avatar_url TEXT,
  ADD COLUMN IF NOT EXISTS registered_at TEXT,
  ADD COLUMN IF NOT EXISTS tier_locked_by_admin BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS account_locked BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS account_lock_reason TEXT,
  ADD COLUMN IF NOT EXISTS withdraw_locked BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS withdraw_lock_reason TEXT,
  ADD COLUMN IF NOT EXISTS daily_interest_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS last_interest_date TEXT,
  ADD COLUMN IF NOT EXISTS info JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS info_locked BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS has_withdraw_pin BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS withdraw_pin_hash TEXT,
  ADD COLUMN IF NOT EXISTS kyc_front_path TEXT,
  ADD COLUMN IF NOT EXISTS kyc_back_path TEXT,
  ADD COLUMN IF NOT EXISTS kyc_submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS kyc_approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS kyc_reject_reason TEXT,
  ADD COLUMN IF NOT EXISTS cards JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS vouchers JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS signed_contract_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS cskh_cleared_before_ms BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS row_version INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_users_auth_user_id ON public.users (auth_user_id);
CREATE INDEX IF NOT EXISTS idx_users_daily_interest ON public.users (daily_interest_enabled, last_interest_date);

-- 2. Cập nhật helper phân quyền ưu tiên Supabase Auth UUID + app_metadata.role
CREATE OR REPLACE FUNCTION public.current_user_uid()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT NULLIF(auth.jwt() ->> 'sub', '');
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin';
$$;

CREATE OR REPLACE FUNCTION public.current_app_user_id()
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id
  FROM public.users u
  WHERE u.auth_user_id = auth.uid()
     OR (u.auth_user_id IS NULL AND u.uid = public.current_user_uid())
     OR (u.auth_user_id IS NULL AND u.legacy_firebase_uid = public.current_user_uid())
  LIMIT 1;
$$;

REVOKE EXECUTE ON FUNCTION public.current_user_uid() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.is_admin() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.current_app_user_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_user_uid() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_app_user_id() TO authenticated, service_role;

-- 3. Chuẩn hóa CHECK brand trên public.investment_projects
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_investment_projects_brand'
      AND conrelid = 'public.investment_projects'::regclass
  ) THEN
    ALTER TABLE public.investment_projects
      ADD CONSTRAINT chk_investment_projects_brand
      CHECK (brand IN ('Vinhomes', 'VinFast', 'Vinpearl', 'Quỹ VinGroup'));
  END IF;
END $$;

-- 4. Mở rộng public.investment_contracts (giữ default payment_method = 'wallet')
ALTER TABLE public.investment_contracts
  ALTER COLUMN payment_method SET DEFAULT 'wallet';

ALTER TABLE public.investment_contracts
  ADD COLUMN IF NOT EXISTS image TEXT,
  ADD COLUMN IF NOT EXISTS payment_terms TEXT,
  ADD COLUMN IF NOT EXISTS duration_minutes INTEGER,
  ADD COLUMN IF NOT EXISTS start_date TEXT,
  ADD COLUMN IF NOT EXISTS maturity_date TEXT,
  ADD COLUMN IF NOT EXISTS reconciliation_status TEXT NOT NULL DEFAULT 'reconciled';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_investment_contracts_recon_status'
      AND conrelid = 'public.investment_contracts'::regclass
  ) THEN
    ALTER TABLE public.investment_contracts
      ADD CONSTRAINT chk_investment_contracts_recon_status
      CHECK (reconciliation_status IN ('pending', 'reconciled'));
  END IF;
END $$;

-- 5. Bảng public.qr_sessions (hiệu lực bắt buộc 10 phút phía server)
CREATE TABLE IF NOT EXISTS public.qr_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ref_code TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES public.users(id) ON DELETE CASCADE,
  created_by_uid TEXT,
  amount_vnd BIGINT CHECK (amount_vnd IS NULL OR amount_vnd > 0),
  purpose TEXT NOT NULL DEFAULT 'deposit'
    CHECK (purpose IN ('deposit', 'payment', 'transfer')),
  payload_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'used', 'expired', 'cancelled')),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '10 minutes'),
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_qr_sessions_user_status ON public.qr_sessions (user_id, status);
CREATE INDEX IF NOT EXISTS idx_qr_sessions_expires_at ON public.qr_sessions (expires_at);

-- 6. Mở rộng public.transactions cho đối soát QR 10 phút + máy trạng thái chống gian lận
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS qr_session_id UUID REFERENCES public.qr_sessions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS receipt_path TEXT,
  ADD COLUMN IF NOT EXISTS receipt_sha256 TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_by TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reject_reason TEXT,
  ADD COLUMN IF NOT EXISTS tx_date TEXT,
  ADD COLUMN IF NOT EXISTS tx_time TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_transactions_receipt_sha256
  ON public.transactions (receipt_sha256)
  WHERE receipt_sha256 IS NOT NULL AND status NOT IN ('rejected', 'failed');

-- Mở rộng status CHECK: hỗ trợ cả luồng mới (pending -> reviewing -> verified | rejected)
-- và trạng thái lịch sử (completed | failed).
ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_status_check;
ALTER TABLE public.transactions
  ADD CONSTRAINT transactions_status_check
  CHECK (status IN ('pending', 'reviewing', 'verified', 'rejected', 'completed', 'failed'));

-- 7. Bảng public.interest_logs (chốt lãi NGẪU NHIÊN 08:00-10:00 GMT+7, idempotency 1 lần/ngày)
CREATE TABLE IF NOT EXISTS public.interest_logs (
  id BIGSERIAL PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE, -- '{uid}_{YYYY-MM-DD}'
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  payout_date TEXT NOT NULL,            -- 'YYYY-MM-DD' theo Asia/Ho_Chi_Minh
  tier TEXT NOT NULL CHECK (tier IN ('member', 'gold', 'platinum', 'diamond')),
  base_balance BIGINT NOT NULL CHECK (base_balance >= 0),
  rate_percent NUMERIC(5, 2) NOT NULL CHECK (rate_percent >= 0),
  amount_vnd BIGINT NOT NULL CHECK (amount_vnd >= 0),
  status TEXT NOT NULL CHECK (status IN ('paid', 'skipped')),
  triggered_by TEXT NOT NULL CHECK (triggered_by IN ('cron', 'admin')),
  scheduled_window_start TIMESTAMPTZ,   -- 08:00 GMT+7
  scheduled_window_end TIMESTAMPTZ,     -- 10:00 GMT+7
  scheduled_at TIMESTAMPTZ NOT NULL,    -- phút ngẫu nhiên trong 08:00-10:00 GMT+7
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_interest_logs_user_date
  ON public.interest_logs (user_id, payout_date DESC);

-- 8. Bảng public.ledger_entries (Sổ cái bất biến append-only)
CREATE TABLE IF NOT EXISTS public.ledger_entries (
  id BIGSERIAL PRIMARY KEY,
  entry_key TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  tx_id INTEGER REFERENCES public.transactions(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('credit', 'debit')),
  amount_vnd BIGINT NOT NULL CHECK (amount_vnd > 0),
  balance_before BIGINT NOT NULL CHECK (balance_before >= 0),
  balance_after BIGINT NOT NULL CHECK (balance_after >= 0),
  reason_code TEXT NOT NULL, -- 'deposit' | 'withdraw' | 'interest' | 'investment' | 'refund' | 'wheel' | 'adjustment'
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (direction = 'credit' AND balance_after = balance_before + amount_vnd)
    OR (direction = 'debit' AND balance_after = balance_before - amount_vnd)
  )
);

CREATE INDEX IF NOT EXISTS idx_ledger_entries_user_created
  ON public.ledger_entries (user_id, created_at DESC);

-- 9. Bảng public.cskh_messages (CSKH 24/7)
CREATE TABLE IF NOT EXISTS public.cskh_messages (
  id BIGSERIAL PRIMARY KEY,
  msg_key TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('user', 'admin')),
  sender_name TEXT NOT NULL,
  body TEXT NOT NULL,
  attachment_paths JSONB NOT NULL DEFAULT '[]'::jsonb,
  time_label TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cskh_messages_user_sent
  ON public.cskh_messages (user_id, sent_at DESC);

-- 10. Bảng public.direct_messages (Hộp thư & ký hợp đồng điện tử)
CREATE TABLE IF NOT EXISTS public.direct_messages (
  id BIGSERIAL PRIMARY KEY,
  msg_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('inbox', 'notification')),
  target_user_id INTEGER REFERENCES public.users(id) ON DELETE CASCADE,
  target_scope TEXT NOT NULL DEFAULT 'user' CHECK (target_scope IN ('user', 'all')),
  sender TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  image_url TEXT,
  event_type TEXT CHECK (event_type IS NULL OR event_type IN ('project_open', 'project_closing_soon', 'project_closed', 'general')),
  project_key TEXT,
  project_name TEXT,
  requires_signature BOOLEAN NOT NULL DEFAULT FALSE,
  contract_status TEXT CHECK (contract_status IS NULL OR contract_status IN ('pending_signature', 'signed')),
  contract_code TEXT,
  signed_at TIMESTAMPTZ,
  signed_by_name TEXT,
  signature_path TEXT,
  read_by_user_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_direct_messages_target_created
  ON public.direct_messages (target_user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_direct_messages_updated_at ON public.direct_messages;
CREATE TRIGGER trg_direct_messages_updated_at
  BEFORE UPDATE ON public.direct_messages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 11. Bảng public.wheel_days (Vòng quay may mắn server-authoritative)
CREATE TABLE IF NOT EXISTS public.wheel_days (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  day_key TEXT NOT NULL, -- 'YYYY-MM-DD' theo Asia/Ho_Chi_Minh
  extra_spins INTEGER NOT NULL DEFAULT 0 CHECK (extra_spins >= 0),
  spins_used INTEGER NOT NULL DEFAULT 0 CHECK (spins_used >= 0),
  history JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, day_key)
);

DROP TRIGGER IF EXISTS trg_wheel_days_updated_at ON public.wheel_days;
CREATE TRIGGER trg_wheel_days_updated_at
  BEFORE UPDATE ON public.wheel_days
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 12. Bảng public.admin_audit_logs (Nhật ký kiểm toán bất biến)
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  audit_key TEXT NOT NULL UNIQUE,
  action TEXT NOT NULL,
  actor_auth_id UUID,
  actor_email TEXT,
  target_user_id INTEGER,
  target_uid_snapshot TEXT,
  target_label TEXT,
  summary TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created
  ON public.admin_audit_logs (created_at DESC);

-- 13. Bảng public.project_statuses (Bật/tắt mở vốn dự án realtime)
CREATE TABLE IF NOT EXISTS public.project_statuses (
  project_key TEXT PRIMARY KEY REFERENCES public.investment_projects(project_key) ON DELETE CASCADE,
  is_open BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_project_statuses_updated_at ON public.project_statuses;
CREATE TRIGGER trg_project_statuses_updated_at
  BEFORE UPDATE ON public.project_statuses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 14. Bảng public.push_subscriptions (Lưu bền vững thay cho Map trong RAM của server.mjs)
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth_secret TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'web',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
  ON public.push_subscriptions (user_id);

DROP TRIGGER IF EXISTS trg_push_subscriptions_updated_at ON public.push_subscriptions;
CREATE TRIGGER trg_push_subscriptions_updated_at
  BEFORE UPDATE ON public.push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- BẬT ROW LEVEL SECURITY & POLICIES CHO TOÀN BỘ 9 BẢNG MỚI
-- ============================================================================
ALTER TABLE public.qr_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interest_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cskh_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.direct_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wheel_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_statuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

-- qr_sessions: user chỉ xem của chính mình; ghi qua RPC create_qr_session / submit_deposit_with_qr
DROP POLICY IF EXISTS qr_sessions_select_own_or_admin ON public.qr_sessions;
CREATE POLICY qr_sessions_select_own_or_admin
  ON public.qr_sessions FOR SELECT TO authenticated
  USING (user_id = public.current_app_user_id() OR public.is_admin());

DROP POLICY IF EXISTS qr_sessions_write_admin_only ON public.qr_sessions;
CREATE POLICY qr_sessions_write_admin_only
  ON public.qr_sessions FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- interest_logs: user chỉ xem lịch sử lãi của mình; ghi chỉ qua service_role / RPC
DROP POLICY IF EXISTS interest_logs_select_own_or_admin ON public.interest_logs;
CREATE POLICY interest_logs_select_own_or_admin
  ON public.interest_logs FOR SELECT TO authenticated
  USING (user_id = public.current_app_user_id() OR public.is_admin());

DROP POLICY IF EXISTS interest_logs_write_admin_only ON public.interest_logs;
CREATE POLICY interest_logs_write_admin_only
  ON public.interest_logs FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ledger_entries: user xem của mình, Admin xem toàn bộ; không ai sửa/xóa trực tiếp
DROP POLICY IF EXISTS ledger_entries_select_own_or_admin ON public.ledger_entries;
CREATE POLICY ledger_entries_select_own_or_admin
  ON public.ledger_entries FOR SELECT TO authenticated
  USING (user_id = public.current_app_user_id() OR public.is_admin());

-- cskh_messages: user đọc & gửi tin nhắn role='user' trong thread của chính mình; Admin quản trị
DROP POLICY IF EXISTS cskh_messages_select_own_or_admin ON public.cskh_messages;
CREATE POLICY cskh_messages_select_own_or_admin
  ON public.cskh_messages FOR SELECT TO authenticated
  USING (user_id = public.current_app_user_id() OR public.is_admin());

DROP POLICY IF EXISTS cskh_messages_insert_own_or_admin ON public.cskh_messages;
CREATE POLICY cskh_messages_insert_own_or_admin
  ON public.cskh_messages FOR INSERT TO authenticated
  WITH CHECK (
    (user_id = public.current_app_user_id() AND sender_role = 'user')
    OR public.is_admin()
  );

DROP POLICY IF EXISTS cskh_messages_manage_admin_only ON public.cskh_messages;
CREATE POLICY cskh_messages_manage_admin_only
  ON public.cskh_messages FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS cskh_messages_delete_admin_only ON public.cskh_messages;
CREATE POLICY cskh_messages_delete_admin_only
  ON public.cskh_messages FOR DELETE TO authenticated
  USING (public.is_admin());

-- direct_messages: user đọc tin của mình hoặc broadcast; ghi/ký chỉ qua Admin hoặc server
DROP POLICY IF EXISTS direct_messages_select_own_or_broadcast ON public.direct_messages;
CREATE POLICY direct_messages_select_own_or_broadcast
  ON public.direct_messages FOR SELECT TO authenticated
  USING (
    (target_scope = 'all' AND target_user_id IS NULL)
    OR target_user_id = public.current_app_user_id()
    OR public.is_admin()
  );

DROP POLICY IF EXISTS direct_messages_write_admin_only ON public.direct_messages;
CREATE POLICY direct_messages_write_admin_only
  ON public.direct_messages FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- wheel_days: chỉ đọc của mình; ghi chỉ qua Edge Function wheel (service_role)
DROP POLICY IF EXISTS wheel_days_select_own_or_admin ON public.wheel_days;
CREATE POLICY wheel_days_select_own_or_admin
  ON public.wheel_days FOR SELECT TO authenticated
  USING (user_id = public.current_app_user_id() OR public.is_admin());

-- admin_audit_logs: chỉ Admin đọc; ghi chỉ qua RPC / service_role
DROP POLICY IF EXISTS admin_audit_logs_select_admin_only ON public.admin_audit_logs;
CREATE POLICY admin_audit_logs_select_admin_only
  ON public.admin_audit_logs FOR SELECT TO authenticated
  USING (public.is_admin());

-- project_statuses: công khai đọc; chỉ Admin cập nhật
DROP POLICY IF EXISTS project_statuses_select_public ON public.project_statuses;
CREATE POLICY project_statuses_select_public
  ON public.project_statuses FOR SELECT TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS project_statuses_write_admin_only ON public.project_statuses;
CREATE POLICY project_statuses_write_admin_only
  ON public.project_statuses FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- push_subscriptions: user chỉ quản lý thiết bị của chính mình; Admin quản trị
DROP POLICY IF EXISTS push_subscriptions_own_select ON public.push_subscriptions;
CREATE POLICY push_subscriptions_own_select
  ON public.push_subscriptions FOR SELECT TO authenticated
  USING (user_id = public.current_app_user_id() OR public.is_admin());

DROP POLICY IF EXISTS push_subscriptions_own_insert ON public.push_subscriptions;
CREATE POLICY push_subscriptions_own_insert
  ON public.push_subscriptions FOR INSERT TO authenticated
  WITH CHECK (user_id = public.current_app_user_id() OR public.is_admin());

DROP POLICY IF EXISTS push_subscriptions_own_delete ON public.push_subscriptions;
CREATE POLICY push_subscriptions_own_delete
  ON public.push_subscriptions FOR DELETE TO authenticated
  USING (user_id = public.current_app_user_id() OR public.is_admin());
