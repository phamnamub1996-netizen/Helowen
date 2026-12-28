-- ============================================================================
-- Migration 000002: Row Level Security (RLS) & Least-Privilege Policies
--
-- Lưu ý bảo mật:
-- 1. Mọi bảng trong schema public đều BẬT RLS để chặn truy cập trái phép qua PostgREST.
-- 2. Service role (chỉ dùng phía server / Edge Functions) tự động bypass RLS —
--    TUYỆT ĐỐI KHÔNG đưa SUPABASE_SERVICE_ROLE_KEY vào frontend (VITE_*).
-- 3. Quyền Admin kiểm tra qua app_metadata.role = 'admin' (chỉ server cấp được,
--    user không thể tự sửa qua Auth client SDK).
-- 4. Hàm current_user_uid() đọc claim `sub` dạng TEXT để tương thích cả UUID của
--    Supabase Auth lẫn Firebase UID (khi bật Third-Party Auth).
-- ============================================================================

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
  WHERE u.uid = public.current_user_uid()
  LIMIT 1;
$$;

-- Chỉ cấp quyền thực thi hàm helper cho role authenticated / service_role
REVOKE EXECUTE ON FUNCTION public.current_user_uid() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.is_admin() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.current_app_user_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_user_uid() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_app_user_id() TO authenticated, service_role;

-- Bật RLS cho toàn bộ 8 bảng
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.investment_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.investment_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_catalog_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_analytics_daily ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 1. public.users
--    - Hội viên chỉ xem được hồ sơ của chính mình.
--    - Tạo/cập nhật/xóa số dư, hạng thẻ, KYC chỉ qua Admin hoặc server/Edge Function.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS users_select_own_or_admin ON public.users;
CREATE POLICY users_select_own_or_admin
  ON public.users FOR SELECT
  TO authenticated
  USING (uid = public.current_user_uid() OR public.is_admin());

DROP POLICY IF EXISTS users_insert_admin_only ON public.users;
CREATE POLICY users_insert_admin_only
  ON public.users FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS users_update_admin_only ON public.users;
CREATE POLICY users_update_admin_only
  ON public.users FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS users_delete_admin_only ON public.users;
CREATE POLICY users_delete_admin_only
  ON public.users FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- ----------------------------------------------------------------------------
-- 2. public.investment_projects
--    - Công khai đọc các dự án đang mở (is_open = TRUE); Admin xem tất cả.
--    - Thêm/sửa/xóa chỉ dành cho Admin / server.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS projects_select_open_or_admin ON public.investment_projects;
CREATE POLICY projects_select_open_or_admin
  ON public.investment_projects FOR SELECT
  TO anon, authenticated
  USING (is_open = TRUE OR public.is_admin());

DROP POLICY IF EXISTS projects_write_admin_only ON public.investment_projects;
CREATE POLICY projects_write_admin_only
  ON public.investment_projects FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 3. public.investment_contracts
--    - Hội viên chỉ đọc hợp đồng của chính mình; Admin đọc tất cả.
--    - Mọi thao tác ghi phải qua Admin hoặc server/Edge Function (bảo toàn số dư).
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS contracts_select_own_or_admin ON public.investment_contracts;
CREATE POLICY contracts_select_own_or_admin
  ON public.investment_contracts FOR SELECT
  TO authenticated
  USING (user_id = public.current_app_user_id() OR public.is_admin());

DROP POLICY IF EXISTS contracts_write_admin_only ON public.investment_contracts;
CREATE POLICY contracts_write_admin_only
  ON public.investment_contracts FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 4. public.transactions
--    - Sổ cái tài chính: hội viên chỉ đọc giao dịch của chính mình; Admin đọc tất cả.
--    - Ghi/duyệt/từ chối giao dịch chỉ thực hiện phía server hoặc Admin.
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- 5. public.notifications
--    - Hội viên đọc thông báo của chính mình hoặc thông báo broadcast ('all').
--    - Ghi/sửa/xóa chỉ dành cho Admin/server; đánh dấu đã đọc qua RPC an toàn bên dưới.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS notifications_select_own_broadcast_or_admin ON public.notifications;
CREATE POLICY notifications_select_own_broadcast_or_admin
  ON public.notifications FOR SELECT
  TO authenticated
  USING (
    (target_scope = 'all' AND user_id IS NULL)
    OR user_id = public.current_app_user_id()
    OR public.is_admin()
  );

DROP POLICY IF EXISTS notifications_write_admin_only ON public.notifications;
CREATE POLICY notifications_write_admin_only
  ON public.notifications FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- RPC an toàn để hội viên chỉ cập nhật đúng cờ is_read trên thông báo cá nhân của họ
CREATE OR REPLACE FUNCTION public.mark_notification_read(p_notif_id INTEGER)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id INTEGER := public.current_app_user_id();
  v_updated INTEGER := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN FALSE;
  END IF;

  UPDATE public.notifications
  SET is_read = TRUE
  WHERE id = p_notif_id
    AND user_id = v_user_id;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.mark_notification_read(INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_notification_read(INTEGER) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. public.search_catalog_items
--    - Công khai đọc danh mục tìm kiếm trang chủ.
--    - Cập nhật danh mục / hit_count chỉ qua Admin hoặc Edge Function.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS search_catalog_select_public ON public.search_catalog_items;
CREATE POLICY search_catalog_select_public
  ON public.search_catalog_items FOR SELECT
  TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS search_catalog_write_admin_only ON public.search_catalog_items;
CREATE POLICY search_catalog_write_admin_only
  ON public.search_catalog_items FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 7. public.search_history
--    - Hội viên chỉ xem, thêm và xóa lịch sử tìm kiếm của chính mình; Admin quản trị.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS search_history_select_own_or_admin ON public.search_history;
CREATE POLICY search_history_select_own_or_admin
  ON public.search_history FOR SELECT
  TO authenticated
  USING (user_id = public.current_app_user_id() OR public.is_admin());

DROP POLICY IF EXISTS search_history_insert_own_or_admin ON public.search_history;
CREATE POLICY search_history_insert_own_or_admin
  ON public.search_history FOR INSERT
  TO authenticated
  WITH CHECK (user_id = public.current_app_user_id() OR public.is_admin());

DROP POLICY IF EXISTS search_history_delete_own_or_admin ON public.search_history;
CREATE POLICY search_history_delete_own_or_admin
  ON public.search_history FOR DELETE
  TO authenticated
  USING (user_id = public.current_app_user_id() OR public.is_admin());

DROP POLICY IF EXISTS search_history_update_admin_only ON public.search_history;
CREATE POLICY search_history_update_admin_only
  ON public.search_history FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 8. public.search_analytics_daily
--    - Chỉ Admin hoặc backend/Edge Function (service_role) đọc và ghi thống kê.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS search_analytics_admin_only ON public.search_analytics_daily;
CREATE POLICY search_analytics_admin_only
  ON public.search_analytics_daily FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());
