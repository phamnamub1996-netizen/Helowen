-- ============================================================================
-- Migration: Security Hardening, RLS Optimization, FK Indexes & Realtime
-- 1. Enable RLS & revoke anon/authenticated access on internal _vinclub_sql_migrations
-- 2. Switch auth helper functions to SECURITY INVOKER with (SELECT auth.*()) initplan
-- 3. Explicitly REVOKE EXECUTE from PUBLIC, anon (and authenticated where service_role-only)
--    to close Supabase default-privilege exposure on SECURITY DEFINER RPCs
-- 4. Eliminate multiple permissive SELECT policies on 11 tables and fix auth_rls_initplan
-- 5. Add covering indexes for unindexed foreign keys (ledger_entries.tx_id, transactions.qr_session_id)
-- 6. Register realtime-subscribed tables in supabase_realtime publication
-- ============================================================================

-- 1. Internal migration tracking table: block PostgREST exposure
DO $$
BEGIN
  IF to_regclass('public._vinclub_sql_migrations') IS NOT NULL THEN
    ALTER TABLE public._vinclub_sql_migrations ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public._vinclub_sql_migrations FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

-- 2. Auth helper functions: switch to SECURITY INVOKER + initplan-friendly (SELECT auth.*())
CREATE OR REPLACE FUNCTION public.current_user_uid()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT NULLIF((SELECT auth.jwt()) ->> 'sub', '');
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin';
$$;

-- Update users SELECT policy before switching current_app_user_id() to SECURITY INVOKER
DROP POLICY IF EXISTS users_select_own_or_admin ON public.users;
CREATE POLICY users_select_own_or_admin
  ON public.users FOR SELECT
  TO authenticated
  USING (
    auth_user_id = (SELECT auth.uid())
    OR uid = public.current_user_uid()
    OR (auth_user_id IS NULL AND legacy_firebase_uid = public.current_user_uid())
    OR public.is_admin()
  );

CREATE OR REPLACE FUNCTION public.current_app_user_id()
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT u.id
  FROM public.users u
  WHERE u.auth_user_id = (SELECT auth.uid())
     OR (u.auth_user_id IS NULL AND u.uid = public.current_user_uid())
     OR (u.auth_user_id IS NULL AND u.legacy_firebase_uid = public.current_user_uid())
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.current_user_uid() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_uid() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.current_app_user_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_app_user_id() TO authenticated, service_role;

-- 3. Explicitly revoke anon & authenticated EXECUTE from service_role-only & trigger functions
REVOKE ALL ON FUNCTION public.transition_transaction_status(INTEGER, TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_transaction_status(INTEGER, TEXT, UUID, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.settle_daily_interest_user(INTEGER, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_daily_interest_user(INTEGER, TEXT, TEXT, TIMESTAMPTZ) TO service_role;

REVOKE ALL ON FUNCTION public.admin_delete_user_cascade(INTEGER, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_user_cascade(INTEGER, UUID, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.verify_ledger_integrity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_ledger_integrity() TO service_role;

REVOKE ALL ON FUNCTION public.wheel_buy_spin_atomic(INTEGER, TEXT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wheel_buy_spin_atomic(INTEGER, TEXT, BIGINT) TO service_role;

REVOKE ALL ON FUNCTION public.wheel_spin_settle_atomic(INTEGER, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wheel_spin_settle_atomic(INTEGER, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.settle_investment_contract_atomic(TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_investment_contract_atomic(TEXT, UUID, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_membership_from_user() FROM PUBLIC, anon, authenticated;

-- 4. Explicitly revoke anon EXECUTE from authenticated self-service SECURITY DEFINER RPCs
REVOKE ALL ON FUNCTION public.mark_notification_read(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_notification_read(INTEGER) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.create_qr_session(BIGINT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_qr_session(BIGINT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.submit_deposit_with_qr(TEXT, BIGINT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_deposit_with_qr(TEXT, BIGINT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.create_investment_contract_atomic(TEXT, BIGINT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_investment_contract_atomic(TEXT, BIGINT, TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.redeem_gift_atomic(TEXT, TEXT, BIGINT, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_gift_atomic(TEXT, TEXT, BIGINT, JSONB, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.withdraw_request_atomic(TEXT, BIGINT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.withdraw_request_atomic(TEXT, BIGINT, TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.update_presence_self(BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_presence_self(BOOLEAN) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.append_signed_contract_ids_self(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.append_signed_contract_ids_self(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.ensure_member_profile_self(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_member_profile_self(TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.update_my_profile_self(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_my_profile_self(JSONB) TO authenticated, service_role;

-- 5. Fix auth_rls_initplan on public.memberships
DROP POLICY IF EXISTS memberships_select_own_or_admin ON public.memberships;
CREATE POLICY memberships_select_own_or_admin
  ON public.memberships FOR SELECT
  TO authenticated
  USING (
    auth_user_id = (SELECT auth.uid())
    OR user_id = public.current_app_user_id()
    OR public.is_admin()
  );

-- 6. Split FOR ALL admin write policies into INSERT/UPDATE/DELETE to avoid duplicate SELECT policies
-- 6a. investment_projects
DROP POLICY IF EXISTS projects_write_admin_only ON public.investment_projects;
DROP POLICY IF EXISTS projects_insert_admin_only ON public.investment_projects;
CREATE POLICY projects_insert_admin_only ON public.investment_projects FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS projects_update_admin_only ON public.investment_projects;
CREATE POLICY projects_update_admin_only ON public.investment_projects FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS projects_delete_admin_only ON public.investment_projects;
CREATE POLICY projects_delete_admin_only ON public.investment_projects FOR DELETE TO authenticated USING (public.is_admin());

-- 6b. investment_contracts
DROP POLICY IF EXISTS contracts_write_admin_only ON public.investment_contracts;
DROP POLICY IF EXISTS contracts_insert_admin_only ON public.investment_contracts;
CREATE POLICY contracts_insert_admin_only ON public.investment_contracts FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS contracts_update_admin_only ON public.investment_contracts;
CREATE POLICY contracts_update_admin_only ON public.investment_contracts FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS contracts_delete_admin_only ON public.investment_contracts;
CREATE POLICY contracts_delete_admin_only ON public.investment_contracts FOR DELETE TO authenticated USING (public.is_admin());

-- 6c. transactions
DROP POLICY IF EXISTS transactions_write_admin_only ON public.transactions;
DROP POLICY IF EXISTS transactions_insert_admin_only ON public.transactions;
CREATE POLICY transactions_insert_admin_only ON public.transactions FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS transactions_update_admin_only ON public.transactions;
CREATE POLICY transactions_update_admin_only ON public.transactions FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS transactions_delete_admin_only ON public.transactions;
CREATE POLICY transactions_delete_admin_only ON public.transactions FOR DELETE TO authenticated USING (public.is_admin());

-- 6d. notifications
DROP POLICY IF EXISTS notifications_write_admin_only ON public.notifications;
DROP POLICY IF EXISTS notifications_insert_admin_only ON public.notifications;
CREATE POLICY notifications_insert_admin_only ON public.notifications FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS notifications_update_admin_only ON public.notifications;
CREATE POLICY notifications_update_admin_only ON public.notifications FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS notifications_delete_admin_only ON public.notifications;
CREATE POLICY notifications_delete_admin_only ON public.notifications FOR DELETE TO authenticated USING (public.is_admin());

-- 6e. search_catalog_items
DROP POLICY IF EXISTS search_catalog_write_admin_only ON public.search_catalog_items;
DROP POLICY IF EXISTS search_catalog_insert_admin_only ON public.search_catalog_items;
CREATE POLICY search_catalog_insert_admin_only ON public.search_catalog_items FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS search_catalog_update_admin_only ON public.search_catalog_items;
CREATE POLICY search_catalog_update_admin_only ON public.search_catalog_items FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS search_catalog_delete_admin_only ON public.search_catalog_items;
CREATE POLICY search_catalog_delete_admin_only ON public.search_catalog_items FOR DELETE TO authenticated USING (public.is_admin());

-- 6f. qr_sessions
DROP POLICY IF EXISTS qr_sessions_write_admin_only ON public.qr_sessions;
DROP POLICY IF EXISTS qr_sessions_insert_admin_only ON public.qr_sessions;
CREATE POLICY qr_sessions_insert_admin_only ON public.qr_sessions FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS qr_sessions_update_admin_only ON public.qr_sessions;
CREATE POLICY qr_sessions_update_admin_only ON public.qr_sessions FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS qr_sessions_delete_admin_only ON public.qr_sessions;
CREATE POLICY qr_sessions_delete_admin_only ON public.qr_sessions FOR DELETE TO authenticated USING (public.is_admin());

-- 6g. interest_logs
DROP POLICY IF EXISTS interest_logs_write_admin_only ON public.interest_logs;
DROP POLICY IF EXISTS interest_logs_insert_admin_only ON public.interest_logs;
CREATE POLICY interest_logs_insert_admin_only ON public.interest_logs FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS interest_logs_update_admin_only ON public.interest_logs;
CREATE POLICY interest_logs_update_admin_only ON public.interest_logs FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS interest_logs_delete_admin_only ON public.interest_logs;
CREATE POLICY interest_logs_delete_admin_only ON public.interest_logs FOR DELETE TO authenticated USING (public.is_admin());

-- 6h. direct_messages
DROP POLICY IF EXISTS direct_messages_write_admin_only ON public.direct_messages;
DROP POLICY IF EXISTS direct_messages_insert_admin_only ON public.direct_messages;
CREATE POLICY direct_messages_insert_admin_only ON public.direct_messages FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS direct_messages_update_admin_only ON public.direct_messages;
CREATE POLICY direct_messages_update_admin_only ON public.direct_messages FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS direct_messages_delete_admin_only ON public.direct_messages;
CREATE POLICY direct_messages_delete_admin_only ON public.direct_messages FOR DELETE TO authenticated USING (public.is_admin());

-- 6i. project_statuses
DROP POLICY IF EXISTS project_statuses_write_admin_only ON public.project_statuses;
DROP POLICY IF EXISTS project_statuses_insert_admin_only ON public.project_statuses;
CREATE POLICY project_statuses_insert_admin_only ON public.project_statuses FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS project_statuses_update_admin_only ON public.project_statuses;
CREATE POLICY project_statuses_update_admin_only ON public.project_statuses FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS project_statuses_delete_admin_only ON public.project_statuses;
CREATE POLICY project_statuses_delete_admin_only ON public.project_statuses FOR DELETE TO authenticated USING (public.is_admin());

-- 6j. memberships
DROP POLICY IF EXISTS memberships_write_admin_only ON public.memberships;
DROP POLICY IF EXISTS memberships_insert_admin_only ON public.memberships;
CREATE POLICY memberships_insert_admin_only ON public.memberships FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS memberships_update_admin_only ON public.memberships;
CREATE POLICY memberships_update_admin_only ON public.memberships FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS memberships_delete_admin_only ON public.memberships;
CREATE POLICY memberships_delete_admin_only ON public.memberships FOR DELETE TO authenticated USING (public.is_admin());

-- 6k. privileges
DROP POLICY IF EXISTS privileges_write_admin_only ON public.privileges;
DROP POLICY IF EXISTS privileges_insert_admin_only ON public.privileges;
CREATE POLICY privileges_insert_admin_only ON public.privileges FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS privileges_update_admin_only ON public.privileges;
CREATE POLICY privileges_update_admin_only ON public.privileges FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS privileges_delete_admin_only ON public.privileges;
CREATE POLICY privileges_delete_admin_only ON public.privileges FOR DELETE TO authenticated USING (public.is_admin());

-- 7. Covering indexes for unindexed foreign keys
CREATE INDEX IF NOT EXISTS idx_ledger_entries_tx_id ON public.ledger_entries (tx_id);
CREATE INDEX IF NOT EXISTS idx_transactions_qr_session_id ON public.transactions (qr_session_id);

-- 8. Enable Supabase Realtime publication for client-subscribed tables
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
    'direct_messages'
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
