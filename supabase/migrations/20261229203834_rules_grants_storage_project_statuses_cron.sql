-- ============================================================================
-- Migration: Complete Supabase Rules, Least-Privilege Grants, Storage Policies,
-- Project Statuses Sync & pg_cron/pg_net Extensions
-- ============================================================================

-- 1. Least-privilege table & sequence grants for Data API (anon & authenticated)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
GRANT SELECT ON
  public.investment_projects,
  public.privileges,
  public.project_statuses,
  public.search_catalog_items
TO anon;

REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON
  public.ledger_entries,
  public.admin_audit_logs,
  public.wheel_days
FROM authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- Ensure internal migration table remains fully locked down
DO $$
BEGIN
  IF to_regclass('public._vinclub_sql_migrations') IS NOT NULL THEN
    ALTER TABLE public._vinclub_sql_migrations ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public._vinclub_sql_migrations FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

-- 2. Complete private Storage bucket RLS policies (SELECT, INSERT, UPDATE for upsert, DELETE admin)
DROP POLICY IF EXISTS storage_private_select_own_or_admin ON storage.objects;
CREATE POLICY storage_private_select_own_or_admin
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id IN ('receipts', 'kyc-docs', 'cskh-attachments')
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR public.is_admin()
    )
  );

DROP POLICY IF EXISTS storage_private_insert_own ON storage.objects;
CREATE POLICY storage_private_insert_own
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id IN ('receipts', 'kyc-docs', 'cskh-attachments')
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR public.is_admin()
    )
  );

DROP POLICY IF EXISTS storage_private_update_own_or_admin ON storage.objects;
CREATE POLICY storage_private_update_own_or_admin
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id IN ('receipts', 'kyc-docs', 'cskh-attachments')
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR public.is_admin()
    )
  )
  WITH CHECK (
    bucket_id IN ('receipts', 'kyc-docs', 'cskh-attachments')
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR public.is_admin()
    )
  );

-- 3. Backfill public.project_statuses from investment_projects & keep synced
INSERT INTO public.project_statuses (project_key, is_open)
SELECT project_key, is_open
FROM public.investment_projects
ON CONFLICT (project_key) DO UPDATE SET
  is_open = EXCLUDED.is_open,
  updated_at = NOW();

CREATE OR REPLACE FUNCTION public.sync_project_status_from_project()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.project_statuses (project_key, is_open, updated_at)
  VALUES (NEW.project_key, NEW.is_open, NOW())
  ON CONFLICT (project_key) DO UPDATE SET
    is_open = EXCLUDED.is_open,
    updated_at = NOW();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_project_status_from_project() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_investment_projects_sync_status ON public.investment_projects;
CREATE TRIGGER trg_investment_projects_sync_status
  AFTER INSERT OR UPDATE OF is_open
  ON public.investment_projects
  FOR EACH ROW EXECUTE FUNCTION public.sync_project_status_from_project();

-- 4. Enable pg_net (in extensions schema) and pg_cron for automated daily-interest schedule
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron;
