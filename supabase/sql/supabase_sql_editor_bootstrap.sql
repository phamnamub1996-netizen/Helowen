-- ============================================================================
-- VinClub — Supabase SQL Editor Quick Bootstrap Script
-- Dán và chạy trực tiếp trên Supabase Dashboard -> SQL Editor nếu bạn chưa dùng
-- Supabase CLI (`supabase db push`).
--
-- Lưu ý:
-- - Khuyến nghị chính thức cho Production là chạy đủ 8 file trong
--   `supabase/migrations/20260101000001..000008_*.sql` bằng `supabase db push`.
-- - Script này tạo/bổ sung ngay các bảng cốt lõi:
--   1. public.users + public.memberships (view public.profiles)
--   2. public.transactions (view public.wallet_transactions)
--   3. public.privileges (kèm dữ liệu đặc quyền theo 4 hạng thẻ)
--   4. Row Level Security (RLS), trigger auth.users -> auto profile, & RPC an toàn
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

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

-- 1. Bảng hồ sơ hội viên (public.users)
CREATE TABLE IF NOT EXISTS public.users (
  id SERIAL PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE,
  auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  username TEXT,
  display_name TEXT,
  member_code TEXT,
  phone TEXT,
  referral_code TEXT,
  avatar_url TEXT,
  registered_at TEXT,
  tier TEXT NOT NULL DEFAULT 'member'
    CHECK (tier IN ('member', 'gold', 'platinum', 'diamond')),
  tier_locked_by_admin BOOLEAN NOT NULL DEFAULT FALSE,
  available_balance BIGINT NOT NULL DEFAULT 0 CHECK (available_balance >= 0),
  locked_project_balance BIGINT NOT NULL DEFAULT 0 CHECK (locked_project_balance >= 0),
  total_profit_accumulated BIGINT NOT NULL DEFAULT 0 CHECK (total_profit_accumulated >= 0),
  daily_interest_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  last_interest_date TEXT,
  account_locked BOOLEAN NOT NULL DEFAULT FALSE,
  account_lock_reason TEXT,
  withdraw_locked BOOLEAN NOT NULL DEFAULT FALSE,
  withdraw_lock_reason TEXT,
  info JSONB NOT NULL DEFAULT '{}'::jsonb,
  info_locked BOOLEAN NOT NULL DEFAULT FALSE,
  has_withdraw_pin BOOLEAN NOT NULL DEFAULT FALSE,
  withdraw_pin_hash TEXT,
  kyc_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (kyc_status IN ('unverified', 'pending', 'verified')),
  kyc_front_path TEXT,
  kyc_back_path TEXT,
  kyc_submitted_at TIMESTAMPTZ,
  kyc_approved_at TIMESTAMPTZ,
  kyc_reject_reason TEXT,
  cards JSONB NOT NULL DEFAULT '[]'::jsonb,
  vouchers JSONB NOT NULL DEFAULT '[]'::jsonb,
  signed_contract_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  cskh_cleared_before_ms BIGINT NOT NULL DEFAULT 0,
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  last_active_at TIMESTAMPTZ,
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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
  LIMIT 1;
$$;

REVOKE EXECUTE ON FUNCTION public.current_user_uid() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.is_admin() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.current_app_user_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_user_uid() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_app_user_id() TO authenticated, service_role;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_select_own_or_admin ON public.users;
CREATE POLICY users_select_own_or_admin
  ON public.users FOR SELECT
  TO authenticated
  USING (auth_user_id = auth.uid() OR uid = public.current_user_uid() OR public.is_admin());

DROP POLICY IF EXISTS users_write_admin_only ON public.users;
CREATE POLICY users_write_admin_only
  ON public.users FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 2. Bảng thẻ hội viên (public.memberships)
CREATE TABLE IF NOT EXISTS public.memberships (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  member_code TEXT NOT NULL UNIQUE,
  tier TEXT NOT NULL DEFAULT 'member'
    CHECK (tier IN ('member', 'gold', 'platinum', 'diamond')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'closed')),
  activated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS memberships_select_own_or_admin ON public.memberships;
CREATE POLICY memberships_select_own_or_admin
  ON public.memberships FOR SELECT
  TO authenticated
  USING (auth_user_id = auth.uid() OR user_id = public.current_app_user_id() OR public.is_admin());

DROP POLICY IF EXISTS memberships_write_admin_only ON public.memberships;
CREATE POLICY memberships_write_admin_only
  ON public.memberships FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 3. Bảng giao dịch ví VNĐ (public.transactions)
CREATE TABLE IF NOT EXISTS public.transactions (
  id SERIAL PRIMARY KEY,
  tx_key TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  tx_code TEXT,
  kind TEXT NOT NULL
    CHECK (kind IN ('deposit', 'withdraw', 'interest', 'investment', 'other')),
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('pending', 'reviewing', 'completed', 'failed', 'rejected')),
  title TEXT NOT NULL,
  amount_vnd BIGINT NOT NULL,
  balance_after BIGINT,
  channel TEXT,
  note TEXT,
  tx_date TEXT,
  tx_time TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS transactions_select_own_or_admin ON public.transactions;
CREATE POLICY transactions_select_own_or_admin
  ON public.transactions FOR SELECT
  TO authenticated
  USING (user_id = public.current_app_user_id() OR public.is_admin());

DROP POLICY IF EXISTS transactions_write_admin_only ON public.transactions;
CREATE POLICY transactions_write_admin_only
  ON public.transactions FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 4. Bảng đặc quyền hạng thẻ (public.privileges)
CREATE TABLE IF NOT EXISTS public.privileges (
  id SERIAL PRIMARY KEY,
  privilege_key TEXT NOT NULL UNIQUE,
  tier TEXT NOT NULL CHECK (tier IN ('member', 'gold', 'platinum', 'diamond')),
  category TEXT NOT NULL DEFAULT 'ecosystem',
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 100,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.privileges ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS privileges_select_active_or_admin ON public.privileges;
CREATE POLICY privileges_select_active_or_admin
  ON public.privileges FOR SELECT
  TO anon, authenticated
  USING (is_active = TRUE OR public.is_admin());

DROP POLICY IF EXISTS privileges_write_admin_only ON public.privileges;
CREATE POLICY privileges_write_admin_only
  ON public.privileges FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

INSERT INTO public.privileges (privilege_key, tier, category, title, detail, sort_order, is_active)
VALUES
  ('member-free', 'member', 'onboarding', 'Đăng ký miễn phí', 'Áp dụng cho mọi hội viên mới (mốc dưới 100.000.000 đ).', 10, TRUE),
  ('member-accumulate', 'member', 'wallet', 'Tích lũy & quy đổi VNĐ toàn hệ sinh thái', 'Hưởng ưu đãi tiêu dùng tại Vinhomes, VinFast, Vinpearl, Vinmec, Vinschool và đối tác.', 20, TRUE),
  ('member-offers', 'member', 'offers', 'Ưu đãi định kỳ cho hội viên', 'Nhận voucher giảm giá và thông báo ưu đãi mới sớm nhất trên ứng dụng.', 30, TRUE),
  ('gold-threshold', 'gold', 'tier', 'Mốc tích lũy từ 100.000.000 đ', 'Áp dụng cho hội viên có tổng giá trị tích lũy từ 100 triệu đến dưới 500 triệu đ.', 40, TRUE),
  ('gold-rate', 'gold', 'finance', 'Lãi suất ưu đãi hạng Gold', 'Cộng hưởng chiết khấu thành viên và quyền lợi sinh lời ưu tiên trên toàn hệ sinh thái.', 50, TRUE),
  ('gold-support', 'gold', 'support', 'Ưu tiên hỗ trợ dịch vụ', 'Hỗ trợ nhanh qua tổng đài & CSKH trực tuyến 24/7 cùng ưu đãi sinh nhật hạng Gold.', 60, TRUE),
  ('platinum-threshold', 'platinum', 'tier', 'Mốc tích lũy từ 500.000.000 đ', 'Áp dụng cho hội viên có tổng giá trị tích lũy từ 500 triệu đến dưới 1 tỷ đ.', 70, TRUE),
  ('platinum-ecosystem', 'platinum', 'ecosystem', 'Đặc quyền Vinpearl & Vinmec ưu tiên', 'Ưu đãi đặt phòng nghỉ dưỡng, nâng hạng phòng và gói khám tổng quát định kỳ.', 80, TRUE),
  ('platinum-vinhomes', 'platinum', 'ecosystem', 'Chiết khấu cao hơn tại Vinhomes & VinFast', 'Ưu tiên suất đặt mua sớm, lái thử tận nơi và bảo dưỡng lưu động.', 90, TRUE),
  ('diamond-threshold', 'diamond', 'tier', 'Mốc tích lũy từ 1.000.000.000 đ trở lên', 'Hạng thẻ cao nhất dành cho hội viên VIP có tổng tích lũy từ 1 tỷ đ trở lên.', 100, TRUE),
  ('diamond-concierge', 'diamond', 'support', 'Chuyên viên chăm sóc riêng 24/7', 'Đường dây nóng ưu tiên tuyệt đối, xử lý yêu cầu trong thời gian ngắn nhất.', 110, TRUE),
  ('diamond-vip', 'diamond', 'ecosystem', 'Đặc quyền thượng lưu toàn hệ sinh thái', 'Ưu đãi cao nhất tại Vinhomes, VinFast, Vinpearl, Vinmec cùng thiệp mời sự kiện riêng tư.', 120, TRUE)
ON CONFLICT (privilege_key) DO NOTHING;

-- 5. Views security_invoker: profiles & wallet_transactions
CREATE OR REPLACE VIEW public.profiles
WITH (security_invoker = true) AS
SELECT
  u.id,
  u.uid,
  u.auth_user_id,
  u.email,
  u.username,
  u.display_name,
  COALESCE(m.member_code, u.member_code) AS member_code,
  u.phone,
  u.referral_code,
  u.avatar_url,
  u.tier,
  COALESCE(m.status, CASE WHEN u.account_locked THEN 'suspended' ELSE 'active' END) AS membership_status,
  u.available_balance,
  u.locked_project_balance,
  u.total_profit_accumulated,
  u.kyc_status,
  u.daily_interest_enabled,
  u.account_locked,
  u.withdraw_locked,
  u.created_at,
  u.updated_at
FROM public.users u
LEFT JOIN public.memberships m ON m.user_id = u.id;

CREATE OR REPLACE VIEW public.wallet_transactions
WITH (security_invoker = true) AS
SELECT
  t.id,
  t.tx_key,
  t.user_id,
  t.tx_code,
  t.kind,
  t.status,
  t.title,
  t.amount_vnd,
  t.balance_after,
  t.channel,
  t.note,
  t.tx_date,
  t.tx_time,
  t.created_at,
  t.updated_at
FROM public.transactions t;

GRANT SELECT ON public.profiles TO authenticated;
GRANT SELECT ON public.wallet_transactions TO authenticated;

-- 6. Trigger tự động khởi tạo hồ sơ & thẻ hội viên khi user đăng ký mới
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := NEW.id::TEXT;
  v_email TEXT := COALESCE(NEW.email, v_uid || '@member.vinclub.app');
  v_meta JSONB := COALESCE(NEW.raw_user_meta_data, '{}'::jsonb);
  v_display TEXT := NULLIF(TRIM(COALESCE(v_meta ->> 'display_name', v_meta ->> 'full_name', v_meta ->> 'name', '')), '');
  v_username TEXT := NULLIF(TRIM(COALESCE(v_meta ->> 'username', SPLIT_PART(v_email, '@', 1))), '');
  v_member_code TEXT := 'VC-' || UPPER(SUBSTRING(REPLACE(v_uid, '-', '') FROM 1 FOR 8));
  v_user_id INTEGER;
BEGIN
  INSERT INTO public.users (
    uid, auth_user_id, email, display_name, username, member_code, phone, referral_code, avatar_url, registered_at
  )
  VALUES (
    v_uid,
    NEW.id,
    v_email,
    UPPER(COALESCE(v_display, v_username, 'HỘI VIÊN VINCLUB')),
    LOWER(COALESCE(v_username, v_uid)),
    v_member_code,
    NULLIF(TRIM(COALESCE(v_meta ->> 'phone', '')), ''),
    NULLIF(UPPER(TRIM(COALESCE(v_meta ->> 'referral_code', ''))), ''),
    NULLIF(TRIM(COALESCE(v_meta ->> 'avatar_url', v_meta ->> 'picture', '')), ''),
    TO_CHAR(NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY HH24:MI')
  )
  ON CONFLICT (uid) DO UPDATE SET
    auth_user_id = EXCLUDED.auth_user_id,
    updated_at = NOW()
  RETURNING id INTO v_user_id;

  INSERT INTO public.memberships (user_id, auth_user_id, member_code, tier, status)
  VALUES (v_user_id, NEW.id, v_member_code, 'member', 'active')
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();
