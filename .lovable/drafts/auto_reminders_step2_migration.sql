-- Recordatorios automáticos por email, paso 2 de 4: apoyo de base para el revisor (aditivo).
-- No enciende nada: el interruptor de cada clínica sigue como está.
-- Reversión: .lovable/drafts/auto_reminders_step2_rollback.sql

-- 1) Resultado «failed»: el envío falló y ese turno no se reintenta ----------------
ALTER TABLE public.auto_reminder_log
  DROP CONSTRAINT auto_reminder_log_result_check,
  ADD CONSTRAINT auto_reminder_log_result_check CHECK (result IN ('queued', 'sent', 'skipped', 'failed')),
  DROP CONSTRAINT auto_reminder_log_skipped_has_reason,
  ADD CONSTRAINT auto_reminder_log_skipped_has_reason
    CHECK (result NOT IN ('skipped', 'failed') OR length(btrim(coalesce(reason, ''))) > 0);
COMMENT ON COLUMN public.auto_reminder_log.result IS
  'queued = reservado, sent = enviado, skipped = omitido (motivo en reason), failed = el envío falló (motivo en reason; no se reintenta).';

-- La reserva única por turno y tipo ahora también cubre «failed»: un fallo no se reintenta.
CREATE UNIQUE INDEX uq_auto_reminder_log_reserved_once
  ON public.auto_reminder_log (appointment_id, reminder_type)
  WHERE result IN ('queued', 'sent', 'failed');
DROP INDEX public.uq_auto_reminder_log_once_per_appointment;

-- 2) Reserva atómica: además, la base se niega a reservar si la clínica tiene el
--    interruptor apagado o si el turno está cancelado.
CREATE OR REPLACE FUNCTION public.claim_auto_reminder(p_appointment_id uuid, p_reminder_type text DEFAULT 'email_24h')
RETURNS uuid LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.auto_reminder_log (clinic_id, patient_id, appointment_id, reminder_type, result)
  SELECT a.clinic_id, a.patient_id, a.id, p_reminder_type, 'queued'
  FROM public.appointments a
  JOIN public.clinic_settings s ON s.clinic_id = a.clinic_id AND s.auto_email_reminders_enabled
  WHERE a.id = p_appointment_id
    AND a.status::text <> 'cancelled'
  ON CONFLICT (appointment_id, reminder_type) WHERE result IN ('queued', 'sent', 'failed') DO NOTHING
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- 3) Rebote permanente: marca inválido el email en todas las fichas con esa dirección.
--    Solo servidor. El desmarcado al corregir el email lo hace trg_patients_email_reminder_guard.
CREATE FUNCTION public.mark_patient_email_bounced(p_email text)
RETURNS integer LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_count integer;
BEGIN
  IF v_email = '' THEN
    RETURN 0;
  END IF;
  UPDATE public.patients
     SET email_invalid = true,
         email_hard_bounce_count = email_hard_bounce_count + 1
   WHERE lower(btrim(email)) = v_email;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_patient_email_bounced(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_patient_email_bounced(text) TO service_role;

COMMENT ON COLUMN public.patients.email_invalid IS
  'Email marcado inválido al primer rebote permanente. Solo lo escribe el servidor; se limpia al corregir el email.';
