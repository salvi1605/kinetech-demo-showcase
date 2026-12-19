-- Reversión del paso 1 de recordatorios automáticos (NO aplicada; requiere aprobación: borra columnas y el log).
DROP FUNCTION IF EXISTS public.claim_auto_reminder(uuid, text);
DROP TABLE IF EXISTS public.auto_reminder_log;
DROP FUNCTION IF EXISTS public.fn_auto_reminder_log_consistency();
DROP TRIGGER IF EXISTS trg_patients_email_reminder_guard ON public.patients;
DROP FUNCTION IF EXISTS public.fn_patients_email_reminder_guard();
ALTER TABLE public.patients
  DROP CONSTRAINT IF EXISTS patients_email_hard_bounce_count_not_negative,
  DROP COLUMN IF EXISTS contact_auth_email_at,
  DROP COLUMN IF EXISTS email_hard_bounce_count,
  DROP COLUMN IF EXISTS email_invalid;
DROP TRIGGER IF EXISTS trg_clinic_settings_auto_reminders_start_off ON public.clinic_settings;
DROP FUNCTION IF EXISTS public.fn_clinic_settings_auto_reminders_start_off();
ALTER TABLE public.clinic_settings
  DROP CONSTRAINT IF EXISTS clinic_settings_quiet_hours_distinct,
  DROP COLUMN IF EXISTS auto_email_reminders_enabled,
  DROP COLUMN IF EXISTS reminder_quiet_start,
  DROP COLUMN IF EXISTS reminder_quiet_end;
