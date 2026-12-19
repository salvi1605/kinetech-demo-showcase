-- Reversión del paso 2 de recordatorios automáticos (NO aplicada). Antes: quitar la tarea programada.
-- Requiere que no queden filas «failed» en auto_reminder_log.
DROP FUNCTION IF EXISTS public.mark_patient_email_bounced(text);
CREATE UNIQUE INDEX uq_auto_reminder_log_once_per_appointment
  ON public.auto_reminder_log (appointment_id, reminder_type) WHERE result IN ('queued', 'sent');
DROP INDEX IF EXISTS public.uq_auto_reminder_log_reserved_once;
CREATE OR REPLACE FUNCTION public.claim_auto_reminder(p_appointment_id uuid, p_reminder_type text DEFAULT 'email_24h')
RETURNS uuid LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.auto_reminder_log (clinic_id, patient_id, appointment_id, reminder_type, result)
  SELECT a.clinic_id, a.patient_id, a.id, p_reminder_type, 'queued'
  FROM public.appointments a
  WHERE a.id = p_appointment_id
  ON CONFLICT (appointment_id, reminder_type) WHERE result IN ('queued', 'sent') DO NOTHING
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
ALTER TABLE public.auto_reminder_log
  DROP CONSTRAINT auto_reminder_log_result_check,
  ADD CONSTRAINT auto_reminder_log_result_check CHECK (result IN ('queued', 'sent', 'skipped')),
  DROP CONSTRAINT auto_reminder_log_skipped_has_reason,
  ADD CONSTRAINT auto_reminder_log_skipped_has_reason CHECK (result <> 'skipped' OR length(btrim(coalesce(reason, ''))) > 0);
