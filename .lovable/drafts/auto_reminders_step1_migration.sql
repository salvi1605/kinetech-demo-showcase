-- Recordatorios automáticos por email, paso 1 de 4: SOLO modelo de datos (aditivo).
-- Nada de esto envía correos ni activa nada: el interruptor nuevo nace apagado.
-- Reversión: .lovable/drafts/auto_reminders_step1_rollback.sql

-- 1) Interruptor por clínica y horarios de silencio -------------------------------
-- `email_reminders_enabled` ya existe y habilita el envío MANUAL: no se reutiliza ni se toca.
ALTER TABLE public.clinic_settings
  ADD COLUMN auto_email_reminders_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN reminder_quiet_start time without time zone NOT NULL DEFAULT '21:00',
  ADD COLUMN reminder_quiet_end time without time zone NOT NULL DEFAULT '08:00',
  ADD CONSTRAINT clinic_settings_quiet_hours_distinct CHECK (reminder_quiet_start <> reminder_quiet_end);

COMMENT ON COLUMN public.clinic_settings.auto_email_reminders_enabled IS
  'Recordatorio automático por email 24 h antes. Nace apagado en toda clínica y solo lo enciende un admin/dueño. Independiente de email_reminders_enabled (envío manual).';
COMMENT ON COLUMN public.clinic_settings.reminder_quiet_start IS
  'Inicio del horario de silencio (hora de la clínica). En silencio no sale ningún recordatorio automático.';
COMMENT ON COLUMN public.clinic_settings.reminder_quiet_end IS
  'Fin del horario de silencio (hora de la clínica).';

-- Garantía de «nace apagado»: aunque la fila se cree pidiendo el interruptor encendido,
-- queda apagado. Se hace DESPUÉS de insertar para no alterar los guardados tipo upsert
-- que usa la configuración sobre filas existentes.
CREATE FUNCTION public.fn_clinic_settings_auto_reminders_start_off()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF NEW.auto_email_reminders_enabled THEN
    UPDATE public.clinic_settings SET auto_email_reminders_enabled = false WHERE id = NEW.id;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER trg_clinic_settings_auto_reminders_start_off
  AFTER INSERT ON public.clinic_settings
  FOR EACH ROW EXECUTE FUNCTION public.fn_clinic_settings_auto_reminders_start_off();

-- 2) Paciente: fecha del consentimiento y marca de rebotes -------------------------
-- `contact_auth_email` ya es la autorización de contacto por email: se reutiliza.
ALTER TABLE public.patients
  ADD COLUMN contact_auth_email_at timestamp with time zone,
  ADD COLUMN email_hard_bounce_count integer NOT NULL DEFAULT 0,
  ADD COLUMN email_invalid boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT patients_email_hard_bounce_count_not_negative CHECK (email_hard_bounce_count >= 0);

COMMENT ON COLUMN public.patients.contact_auth_email_at IS
  'Cuándo se registró la autorización de email vigente. La fija la base, no la app. NULL = sin autorización o autorización anterior a este registro.';
COMMENT ON COLUMN public.patients.email_hard_bounce_count IS
  'Rebotes duros acumulados del email actual. Solo lo escribe el servidor; vuelve a 0 al corregir el email.';
COMMENT ON COLUMN public.patients.email_invalid IS
  'Email marcado inválido tras 3 rebotes duros. Solo lo escribe el servidor; se limpia al corregir el email.';

CREATE FUNCTION public.fn_patients_email_reminder_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  -- Sesión de la app (personal). El servidor (service_role) y las migraciones no entran aquí.
  v_from_app boolean := coalesce(auth.role(), '') IN ('authenticated', 'anon');
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.contact_auth_email IS TRUE THEN
      IF v_from_app OR NEW.contact_auth_email_at IS NULL THEN
        NEW.contact_auth_email_at := now();
      END IF;
    ELSE
      NEW.contact_auth_email_at := NULL;
    END IF;
    IF v_from_app THEN
      NEW.email_hard_bounce_count := 0;
      NEW.email_invalid := false;
    END IF;
    RETURN NEW;
  END IF;

  -- Fecha del consentimiento: se fija al autorizar, se borra al retirar.
  IF NEW.contact_auth_email IS TRUE THEN
    IF OLD.contact_auth_email IS NOT TRUE THEN
      NEW.contact_auth_email_at := now();
    ELSIF v_from_app THEN
      NEW.contact_auth_email_at := OLD.contact_auth_email_at;
    END IF;
  ELSE
    NEW.contact_auth_email_at := NULL;
  END IF;

  -- Rebotes: corregir el email reinicia contador y marca; la app no puede tocarlos de otro modo.
  IF lower(btrim(coalesce(NEW.email, ''))) IS DISTINCT FROM lower(btrim(coalesce(OLD.email, ''))) THEN
    NEW.email_hard_bounce_count := 0;
    NEW.email_invalid := false;
  ELSIF v_from_app THEN
    NEW.email_hard_bounce_count := OLD.email_hard_bounce_count;
    NEW.email_invalid := OLD.email_invalid;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_patients_email_reminder_guard
  BEFORE INSERT OR UPDATE ON public.patients
  FOR EACH ROW EXECUTE FUNCTION public.fn_patients_email_reminder_guard();

-- 3) Log de auditoría de recordatorios automáticos ---------------------------------
CREATE TABLE public.auto_reminder_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id),
  patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  reminder_type text NOT NULL DEFAULT 'email_24h',
  result text NOT NULL,
  reason text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT auto_reminder_log_type_check CHECK (reminder_type IN ('email_24h')),
  CONSTRAINT auto_reminder_log_result_check CHECK (result IN ('queued', 'sent', 'skipped')),
  CONSTRAINT auto_reminder_log_skipped_has_reason CHECK (result <> 'skipped' OR length(btrim(coalesce(reason, ''))) > 0)
);
COMMENT ON TABLE public.auto_reminder_log IS
  'Auditoría de recordatorios automáticos: una fila por turno y tipo cuando se encola/envía, y una por motivo cuando se omite. Solo escribe el servidor.';
COMMENT ON COLUMN public.auto_reminder_log.result IS 'queued = encolado, sent = enviado, skipped = omitido (con motivo en reason).';

-- Garantía de no duplicar: un turno solo puede tener UN recordatorio encolado o enviado por tipo.
CREATE UNIQUE INDEX uq_auto_reminder_log_once_per_appointment
  ON public.auto_reminder_log (appointment_id, reminder_type)
  WHERE result IN ('queued', 'sent');
-- Una omisión por motivo y turno: el revisor puede correr cada 30 minutos sin llenar el log.
CREATE UNIQUE INDEX uq_auto_reminder_log_skip_once_per_reason
  ON public.auto_reminder_log (appointment_id, reminder_type, reason)
  WHERE result = 'skipped';
CREATE INDEX idx_auto_reminder_log_clinic_created ON public.auto_reminder_log (clinic_id, created_at DESC);
CREATE INDEX idx_auto_reminder_log_patient ON public.auto_reminder_log (patient_id);
CREATE INDEX idx_auto_reminder_log_appointment ON public.auto_reminder_log (appointment_id);

REVOKE ALL ON public.auto_reminder_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.auto_reminder_log TO authenticated;
GRANT ALL ON public.auto_reminder_log TO service_role;
ALTER TABLE public.auto_reminder_log ENABLE ROW LEVEL SECURITY;
-- Lectura: admin y dueño de ESA clínica, y super_admin (is_admin_clinic lo incluye).
-- Sin políticas de alta, edición ni borrado: desde la app no se puede escribir.
CREATE POLICY auto_reminder_log_admin_read ON public.auto_reminder_log
  FOR SELECT TO authenticated
  USING (public.is_admin_clinic(clinic_id));

CREATE FUNCTION public.fn_auto_reminder_log_consistency()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF NEW.appointment_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM appointments WHERE id = NEW.appointment_id AND clinic_id = NEW.clinic_id) THEN
    RAISE EXCEPTION 'El turno no pertenece a la clínica del recordatorio';
  END IF;
  IF NEW.patient_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM patients WHERE id = NEW.patient_id AND clinic_id = NEW.clinic_id) THEN
    RAISE EXCEPTION 'El paciente no pertenece a la clínica del recordatorio';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_auto_reminder_log_consistency
  BEFORE INSERT OR UPDATE ON public.auto_reminder_log
  FOR EACH ROW EXECUTE FUNCTION public.fn_auto_reminder_log_consistency();

-- 4) Reserva atómica del recordatorio (la usará el revisor del paso 2) -------------
-- Devuelve el id de la fila «encolado» si ESTA llamada reservó el recordatorio,
-- o NULL si ya estaba encolado o enviado. Dos corridas simultáneas: solo una recibe id.
CREATE FUNCTION public.claim_auto_reminder(p_appointment_id uuid, p_reminder_type text DEFAULT 'email_24h')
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
REVOKE ALL ON FUNCTION public.claim_auto_reminder(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_auto_reminder(uuid, text) TO service_role;
