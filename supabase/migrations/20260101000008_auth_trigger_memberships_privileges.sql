-- ============================================================================
-- Migration 000008: Auth Signup Trigger, Memberships, Privileges & Safe Profile RPCs
-- - Tạo bảng public.memberships & public.privileges (bật RLS đầy đủ)
-- - Tạo view security_invoker: public.profiles & public.wallet_transactions
-- - Trigger auth.users -> tự động khởi tạo public.users + public.memberships khi đăng ký
-- - RPC an toàn cho hội viên tự khởi tạo/cập nhật thông tin hồ sơ không nhạy cảm
--   (tuyệt đối không cho client sửa số dư, hạng thẻ hoặc trạng thái khóa)
-- ============================================================================

-- 1. Bảng thẻ hội viên (memberships) gắn 1-1 với public.users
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

CREATE INDEX IF NOT EXISTS idx_memberships_auth_user_id ON public.memberships (auth_user_id);
CREATE INDEX IF NOT EXISTS idx_memberships_tier ON public.memberships (tier);

DROP TRIGGER IF EXISTS trg_memberships_updated_at ON public.memberships;
CREATE TRIGGER trg_memberships_updated_at
  BEFORE UPDATE ON public.memberships
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS memberships_select_own_or_admin ON public.memberships;
CREATE POLICY memberships_select_own_or_admin
  ON public.memberships FOR SELECT
  TO authenticated
  USING (
    auth_user_id = auth.uid()
    OR user_id = public.current_app_user_id()
    OR public.is_admin()
  );

DROP POLICY IF EXISTS memberships_write_admin_only ON public.memberships;
CREATE POLICY memberships_write_admin_only
  ON public.memberships FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Backfill memberships cho các hội viên hiện có
INSERT INTO public.memberships (user_id, auth_user_id, member_code, tier, status)
SELECT
  u.id,
  u.auth_user_id,
  COALESCE(NULLIF(u.member_code, ''), 'VC-' || UPPER(SUBSTRING(REPLACE(u.uid, '-', '') FROM 1 FOR 8))),
  u.tier,
  CASE WHEN COALESCE(u.account_locked, FALSE) THEN 'suspended' ELSE 'active' END
FROM public.users u
ON CONFLICT (user_id) DO NOTHING;

-- 2. Bảng đặc quyền theo hạng thẻ (privileges)
CREATE TABLE IF NOT EXISTS public.privileges (
  id SERIAL PRIMARY KEY,
  privilege_key TEXT NOT NULL UNIQUE,
  tier TEXT NOT NULL
    CHECK (tier IN ('member', 'gold', 'platinum', 'diamond')),
  category TEXT NOT NULL DEFAULT 'ecosystem',
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 100,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_privileges_tier_sort ON public.privileges (tier, sort_order);

DROP TRIGGER IF EXISTS trg_privileges_updated_at ON public.privileges;
CREATE TRIGGER trg_privileges_updated_at
  BEFORE UPDATE ON public.privileges
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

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

-- Seed danh mục đặc quyền hội viên chuẩn (idempotent)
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

-- 3. Views chuẩn tương thích cho truy vấn profiles & wallet_transactions (giữ chặt RLS với security_invoker)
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

-- 4. Đồng bộ tier & status của public.memberships mỗi khi public.users cập nhật
CREATE OR REPLACE FUNCTION public.sync_membership_from_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.memberships (user_id, auth_user_id, member_code, tier, status)
  VALUES (
    NEW.id,
    NEW.auth_user_id,
    COALESCE(NULLIF(NEW.member_code, ''), 'VC-' || UPPER(SUBSTRING(REPLACE(NEW.uid, '-', '') FROM 1 FOR 8))),
    NEW.tier,
    CASE WHEN COALESCE(NEW.account_locked, FALSE) THEN 'suspended' ELSE 'active' END
  )
  ON CONFLICT (user_id) DO UPDATE SET
    auth_user_id = COALESCE(EXCLUDED.auth_user_id, public.memberships.auth_user_id),
    member_code = COALESCE(NULLIF(EXCLUDED.member_code, ''), public.memberships.member_code),
    tier = EXCLUDED.tier,
    status = EXCLUDED.status,
    updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_users_sync_membership ON public.users;
CREATE TRIGGER trg_users_sync_membership
  AFTER INSERT OR UPDATE OF auth_user_id, member_code, tier, account_locked
  ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.sync_membership_from_user();

-- 5. Trigger tự động khởi tạo hồ sơ hội viên khi có user mới trên auth.users (Email/Password hoặc Google OAuth)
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
  v_phone TEXT := NULLIF(TRIM(COALESCE(v_meta ->> 'phone', '')), '');
  v_ref TEXT := NULLIF(TRIM(COALESCE(v_meta ->> 'referral_code', '')), '');
  v_avatar TEXT := NULLIF(TRIM(COALESCE(v_meta ->> 'avatar_url', v_meta ->> 'picture', '')), '');
  v_member_code TEXT := 'VC-' || UPPER(SUBSTRING(REPLACE(v_uid, '-', '') FROM 1 FOR 8));
BEGIN
  INSERT INTO public.users (
    uid,
    auth_user_id,
    email,
    display_name,
    username,
    member_code,
    phone,
    referral_code,
    avatar_url,
    registered_at,
    tier,
    available_balance,
    locked_project_balance,
    total_profit_accumulated,
    kyc_status
  )
  VALUES (
    v_uid,
    NEW.id,
    v_email,
    UPPER(COALESCE(v_display, v_username, 'HỘI VIÊN VINCLUB')),
    LOWER(COALESCE(v_username, v_uid)),
    v_member_code,
    v_phone,
    v_ref,
    v_avatar,
    TO_CHAR(NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY HH24:MI'),
    'member',
    0,
    0,
    0,
    'unverified'
  )
  ON CONFLICT (uid) DO UPDATE SET
    auth_user_id = EXCLUDED.auth_user_id,
    email = COALESCE(NULLIF(EXCLUDED.email, ''), public.users.email),
    display_name = COALESCE(NULLIF(public.users.display_name, ''), EXCLUDED.display_name),
    avatar_url = COALESCE(public.users.avatar_url, EXCLUDED.avatar_url),
    updated_at = NOW();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- 6. RPC an toàn: hội viên tự khởi tạo/đồng bộ hồ sơ lần đầu (không bao giờ chạm số dư/hạng thẻ/khóa)
CREATE OR REPLACE FUNCTION public.ensure_member_profile_self(
  p_display_name TEXT DEFAULT NULL,
  p_username TEXT DEFAULT NULL,
  p_phone TEXT DEFAULT NULL,
  p_referral_code TEXT DEFAULT NULL,
  p_avatar_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_auth_uid UUID := auth.uid();
  v_uid TEXT := public.current_user_uid();
  v_email TEXT := COALESCE(NULLIF(auth.jwt() ->> 'email', ''), v_uid || '@member.vinclub.app');
  v_member_code TEXT;
  v_user_id INTEGER;
BEGIN
  IF v_auth_uid IS NULL OR v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  v_member_code := 'VC-' || UPPER(SUBSTRING(REPLACE(v_uid, '-', '') FROM 1 FOR 8));

  INSERT INTO public.users (
    uid,
    auth_user_id,
    email,
    display_name,
    username,
    member_code,
    phone,
    referral_code,
    avatar_url,
    registered_at,
    tier,
    available_balance,
    locked_project_balance,
    total_profit_accumulated,
    kyc_status
  )
  VALUES (
    v_uid,
    v_auth_uid,
    v_email,
    UPPER(COALESCE(NULLIF(TRIM(p_display_name), ''), NULLIF(TRIM(p_username), ''), 'HỘI VIÊN VINCLUB')),
    LOWER(COALESCE(NULLIF(TRIM(p_username), ''), SPLIT_PART(v_email, '@', 1))),
    v_member_code,
    NULLIF(TRIM(p_phone), ''),
    NULLIF(UPPER(TRIM(p_referral_code)), ''),
    NULLIF(TRIM(p_avatar_url), ''),
    TO_CHAR(NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY HH24:MI'),
    'member',
    0,
    0,
    0,
    'unverified'
  )
  ON CONFLICT (uid) DO UPDATE SET
    auth_user_id = COALESCE(public.users.auth_user_id, EXCLUDED.auth_user_id),
    display_name = COALESCE(NULLIF(TRIM(public.users.display_name), ''), EXCLUDED.display_name),
    username = COALESCE(NULLIF(TRIM(public.users.username), ''), EXCLUDED.username),
    phone = COALESCE(NULLIF(TRIM(public.users.phone), ''), EXCLUDED.phone),
    referral_code = COALESCE(NULLIF(TRIM(public.users.referral_code), ''), EXCLUDED.referral_code),
    avatar_url = COALESCE(NULLIF(TRIM(public.users.avatar_url), ''), EXCLUDED.avatar_url),
    is_online = TRUE,
    last_active_at = NOW(),
    updated_at = NOW()
  RETURNING id INTO v_user_id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'user_id', v_user_id,
    'uid', v_uid
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ensure_member_profile_self(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ensure_member_profile_self(TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- 7. RPC an toàn: hội viên chỉ được cập nhật các trường hồ sơ cá nhân không liên quan tiền tệ/quyền hạn
CREATE OR REPLACE FUNCTION public.update_my_profile_self(
  p_patch JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id INTEGER := public.current_app_user_id();
  v_existing RECORD;
  v_next_kyc_status TEXT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;

  SELECT * INTO v_existing FROM public.users WHERE id = v_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;

  -- Chỉ cho phép hội viên tự chuyển trạng thái KYC sang 'pending' hoặc 'unverified' nếu chưa được duyệt
  v_next_kyc_status := v_existing.kyc_status;
  IF (p_patch ? 'kyc_status')
     AND v_existing.kyc_status <> 'verified'
     AND (p_patch ->> 'kyc_status') IN ('unverified', 'pending') THEN
    v_next_kyc_status := p_patch ->> 'kyc_status';
  END IF;

  UPDATE public.users
  SET
    display_name = CASE
      WHEN p_patch ? 'display_name' AND NULLIF(TRIM(p_patch ->> 'display_name'), '') IS NOT NULL
      THEN LEFT(TRIM(p_patch ->> 'display_name'), 80)
      ELSE display_name
    END,
    phone = CASE
      WHEN p_patch ? 'phone'
      THEN LEFT(COALESCE(TRIM(p_patch ->> 'phone'), ''), 24)
      ELSE phone
    END,
    avatar_url = CASE
      WHEN p_patch ? 'avatar_url'
      THEN NULLIF(TRIM(COALESCE(p_patch ->> 'avatar_url', '')), '')
      ELSE avatar_url
    END,
    info = CASE
      WHEN p_patch ? 'info' AND jsonb_typeof(p_patch -> 'info') = 'object'
      THEN COALESCE(info, '{}'::jsonb) || (p_patch -> 'info')
      ELSE info
    END,
    info_locked = CASE
      WHEN p_patch ? 'info_locked' AND (p_patch ->> 'info_locked')::BOOLEAN = TRUE
      THEN TRUE
      ELSE info_locked
    END,
    has_withdraw_pin = CASE
      WHEN p_patch ? 'has_withdraw_pin'
      THEN COALESCE((p_patch ->> 'has_withdraw_pin')::BOOLEAN, has_withdraw_pin)
      ELSE has_withdraw_pin
    END,
    withdraw_pin_hash = CASE
      WHEN p_patch ? 'withdraw_pin_hash'
      THEN NULLIF(TRIM(COALESCE(p_patch ->> 'withdraw_pin_hash', '')), '')
      ELSE withdraw_pin_hash
    END,
    kyc_status = v_next_kyc_status,
    kyc_front_path = CASE
      WHEN p_patch ? 'kyc_front_path'
      THEN NULLIF(TRIM(COALESCE(p_patch ->> 'kyc_front_path', '')), '')
      ELSE kyc_front_path
    END,
    kyc_back_path = CASE
      WHEN p_patch ? 'kyc_back_path'
      THEN NULLIF(TRIM(COALESCE(p_patch ->> 'kyc_back_path', '')), '')
      ELSE kyc_back_path
    END,
    kyc_submitted_at = CASE
      WHEN v_next_kyc_status = 'pending' AND v_existing.kyc_status <> 'pending'
      THEN NOW()
      ELSE kyc_submitted_at
    END,
    cards = CASE
      WHEN p_patch ? 'cards' AND jsonb_typeof(p_patch -> 'cards') = 'array'
      THEN p_patch -> 'cards'
      ELSE cards
    END,
    signed_contract_ids = CASE
      WHEN p_patch ? 'signed_contract_ids' AND jsonb_typeof(p_patch -> 'signed_contract_ids') = 'array'
      THEN p_patch -> 'signed_contract_ids'
      ELSE signed_contract_ids
    END,
    is_online = CASE
      WHEN p_patch ? 'is_online'
      THEN COALESCE((p_patch ->> 'is_online')::BOOLEAN, is_online)
      ELSE is_online
    END,
    last_active_at = CASE
      WHEN p_patch ? 'is_online' OR p_patch ? 'last_active_at'
      THEN NOW()
      ELSE last_active_at
    END,
    updated_at = NOW()
  WHERE id = v_user_id;

  RETURN jsonb_build_object('ok', TRUE, 'user_id', v_user_id);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_my_profile_self(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_my_profile_self(JSONB) TO authenticated, service_role;
