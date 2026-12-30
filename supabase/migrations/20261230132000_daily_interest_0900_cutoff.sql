-- Enforce the daily-interest cutoff using the database clock and Vietnam calendar date.
CREATE OR REPLACE FUNCTION public.enforce_daily_interest_0900_cutoff()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_now TIMESTAMPTZ := clock_timestamp();
  v_today TEXT;
  v_cutoff TIMESTAMPTZ;
BEGIN
  v_today := TO_CHAR(v_now AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD');
  IF NEW.payout_date IS DISTINCT FROM v_today THEN
    RAISE EXCEPTION 'Daily interest payout date must match the current Vietnam date';
  END IF;

  v_cutoff := ((v_today || ' 09:00:00')::TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh');
  IF v_now < v_cutoff THEN
    RAISE EXCEPTION 'Daily interest cannot be settled before 09:00 Asia/Ho_Chi_Minh';
  END IF;

  NEW.scheduled_window_start := v_cutoff;
  NEW.scheduled_window_end := v_cutoff;
  NEW.scheduled_at := v_cutoff;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_daily_interest_0900_cutoff() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_interest_logs_0900_cutoff ON public.interest_logs;
CREATE TRIGGER trg_interest_logs_0900_cutoff
  BEFORE INSERT ON public.interest_logs
  FOR EACH ROW EXECUTE FUNCTION public.enforce_daily_interest_0900_cutoff();

DROP TRIGGER IF EXISTS trg_interest_logs_immutable ON public.interest_logs;
CREATE TRIGGER trg_interest_logs_immutable
  BEFORE UPDATE OR DELETE ON public.interest_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_mutation();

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

  IF EXISTS (SELECT 1 FROM public.ledger_entries WHERE user_id = v_user.id)
     OR EXISTS (SELECT 1 FROM public.interest_logs WHERE user_id = v_user.id) THEN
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

REVOKE EXECUTE ON FUNCTION public.admin_delete_user_cascade(INTEGER, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_user_cascade(INTEGER, UUID, TEXT) TO service_role;

DO $$
DECLARE
  v_vault_secrets_ready BOOLEAN;
  v_schedule_command CONSTANT TEXT := $command$
    SELECT net.http_post(
      url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url') || '/functions/v1/daily-interest',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret')
      ),
      body := '{}'::jsonb
    );
  $command$;
BEGIN
  PERFORM cron.unschedule(jobid)
  FROM cron.job
  WHERE jobname IN ('vinclub-daily-interest-window', 'vinclub-daily-interest-0900');

  SELECT COUNT(DISTINCT name) = 2
  INTO v_vault_secrets_ready
  FROM vault.decrypted_secrets
  WHERE name IN ('project_url', 'cron_secret');

  IF v_vault_secrets_ready THEN
    PERFORM cron.schedule(
      'vinclub-daily-interest-0900',
      '*/5 2 * * *',
      v_schedule_command
    );
  END IF;
END;
$$;
