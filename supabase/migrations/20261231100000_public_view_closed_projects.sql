-- ============================================================================
-- Migration: Allow Members & Public to View Closed Investment Project Cards
-- ============================================================================
-- Ensures that even when an Admin closes (is_open = FALSE) or schedules a
-- project, the investment package card remains visible on the member UI with
-- its "Tạm đóng nhận vốn" / scheduled status.
-- Server-side RPC `create_investment_contract_atomic` still enforces
-- `v_project.is_open = TRUE` so closed packages cannot accept new investments.
-- ============================================================================

DROP POLICY IF EXISTS projects_select_open_or_admin ON public.investment_projects;
DROP POLICY IF EXISTS projects_select_all ON public.investment_projects;

CREATE POLICY projects_select_all
  ON public.investment_projects FOR SELECT
  TO anon, authenticated
  USING (TRUE);
