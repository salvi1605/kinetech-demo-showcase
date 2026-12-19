-- Lista de espera v1, paso 1 de 4: solo modelo de datos (aditivo).
-- Reversión: .lovable/drafts/waitlist_rollback.sql

-- ── Helpers ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_waitlist_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE SEQUENCE public.waitlist_entries_queue_order_seq AS bigint;

-- ── waitlist_entries ────────────────────────────────────────────────────
CREATE TABLE public.waitlist_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id),
  patient_id uuid NOT NULL REFERENCES public.patients(id),
  practitioner_id uuid NOT NULL REFERENCES public.practitioners(id),
  treatment_type_id uuid NULL REFERENCES public.treatment_types(id) ON DELETE SET NULL,
  preferred_weekdays smallint[] NULL,
  preferred_from_time time NULL,
  preferred_to_time time NULL,
  notes text NULL,
  status text NOT NULL DEFAULT 'waiting',
  queue_order bigint NOT NULL DEFAULT nextval('public.waitlist_entries_queue_order_seq'),
  silence_count smallint NOT NULL DEFAULT 0,
  created_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT waitlist_entries_status_check
    CHECK (status IN ('waiting', 'offered', 'confirmed', 'removed')),
  CONSTRAINT waitlist_entries_weekdays_check
    CHECK (preferred_weekdays IS NULL OR preferred_weekdays <@ ARRAY[0,1,2,3,4,5,6]::smallint[]),
  CONSTRAINT waitlist_entries_time_range_check
    CHECK (preferred_from_time IS NULL OR preferred_to_time IS NULL OR preferred_from_time < preferred_to_time),
  CONSTRAINT waitlist_entries_silence_count_check
    CHECK (silence_count >= 0)
);

ALTER SEQUENCE public.waitlist_entries_queue_order_seq OWNED BY public.waitlist_entries.queue_order;

COMMENT ON TABLE public.waitlist_entries IS 'Lista de espera: una anotación de un paciente en la cola de un profesional. Caducar o rechazar una oferta no cambia el estado a un valor propio: la persona vuelve a waiting y el resultado queda en waitlist_offers.';
COMMENT ON COLUMN public.waitlist_entries.preferred_weekdays IS 'Días preferidos, misma convención que availability_version_slots.weekday (0 = domingo … 6 = sábado). NULL = cualquier día.';
COMMENT ON COLUMN public.waitlist_entries.queue_order IS 'Orden de la cola (ascendente). Bajar al final = asignar un nuevo valor de la secuencia; created_at conserva la fecha de anotación.';
COMMENT ON COLUMN public.waitlist_entries.silence_count IS 'Silencios seguidos (ofertas caducadas sin respuesta). Rechazar no suma y lo reinicia.';

CREATE UNIQUE INDEX uq_waitlist_entries_active
  ON public.waitlist_entries (clinic_id, patient_id, practitioner_id)
  WHERE status IN ('waiting', 'offered');
CREATE INDEX idx_waitlist_entries_queue
  ON public.waitlist_entries (clinic_id, practitioner_id, status, queue_order);
CREATE INDEX idx_waitlist_entries_patient ON public.waitlist_entries (patient_id);
CREATE INDEX idx_waitlist_entries_practitioner ON public.waitlist_entries (practitioner_id);
CREATE INDEX idx_waitlist_entries_treatment_type ON public.waitlist_entries (treatment_type_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.waitlist_entries TO authenticated;
GRANT ALL ON public.waitlist_entries TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.waitlist_entries_queue_order_seq TO authenticated, service_role;

ALTER TABLE public.waitlist_entries ENABLE ROW LEVEL SECURITY;

CREATE POLICY waitlist_entries_select ON public.waitlist_entries
  FOR SELECT TO authenticated
  USING (
    public.is_admin_clinic(clinic_id)
    OR public.is_receptionist(clinic_id)
    OR (public.is_health_pro(clinic_id) AND practitioner_id = (SELECT public.current_practitioner_id()))
  );

CREATE POLICY waitlist_entries_insert ON public.waitlist_entries
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin_clinic(clinic_id)
    OR public.is_receptionist(clinic_id)
    OR (public.is_health_pro(clinic_id) AND practitioner_id = (SELECT public.current_practitioner_id()))
  );

CREATE POLICY waitlist_entries_update ON public.waitlist_entries
  FOR UPDATE TO authenticated
  USING (
    public.is_admin_clinic(clinic_id)
    OR public.is_receptionist(clinic_id)
    OR (public.is_health_pro(clinic_id) AND practitioner_id = (SELECT public.current_practitioner_id()))
  )
  WITH CHECK (
    public.is_admin_clinic(clinic_id)
    OR public.is_receptionist(clinic_id)
    OR (public.is_health_pro(clinic_id) AND practitioner_id = (SELECT public.current_practitioner_id()))
  );

CREATE POLICY waitlist_entries_delete_super_admin ON public.waitlist_entries
  FOR DELETE TO authenticated
  USING ((SELECT public.is_super_admin()));

-- ── waitlist_offers ─────────────────────────────────────────────────────
CREATE TABLE public.waitlist_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id),
  entry_id uuid NOT NULL REFERENCES public.waitlist_entries(id) ON DELETE CASCADE,
  practitioner_id uuid NOT NULL REFERENCES public.practitioners(id),
  slot_date date NOT NULL,
  slot_start_time time NOT NULL,
  slot_duration_minutes integer NOT NULL,
  treatment_type_id uuid NULL REFERENCES public.treatment_types(id) ON DELETE SET NULL,
  offered_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  responded_at timestamptz NULL,
  appointment_id uuid NULL REFERENCES public.appointments(id) ON DELETE SET NULL,
  offered_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  resolved_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT waitlist_offers_status_check
    CHECK (status IN ('pending', 'confirmed', 'expired', 'rejected')),
  CONSTRAINT waitlist_offers_duration_check
    CHECK (slot_duration_minutes > 0),
  CONSTRAINT waitlist_offers_expiry_check
    CHECK (expires_at > offered_at)
);

COMMENT ON TABLE public.waitlist_offers IS 'Lista de espera: historial de ofertas (quién la recibió, qué hueco, cuándo y qué respondió).';
COMMENT ON COLUMN public.waitlist_offers.expires_at IS 'La app lo fija a offered_at + 2 horas.';
COMMENT ON COLUMN public.waitlist_offers.appointment_id IS 'Turno creado al confirmar la oferta.';

CREATE UNIQUE INDEX uq_waitlist_offers_pending_per_entry
  ON public.waitlist_offers (entry_id)
  WHERE status = 'pending';
CREATE INDEX idx_waitlist_offers_entry ON public.waitlist_offers (entry_id);
CREATE INDEX idx_waitlist_offers_expiry ON public.waitlist_offers (clinic_id, status, expires_at);
CREATE INDEX idx_waitlist_offers_practitioner ON public.waitlist_offers (practitioner_id);
CREATE INDEX idx_waitlist_offers_appointment ON public.waitlist_offers (appointment_id);
CREATE INDEX idx_waitlist_offers_treatment_type ON public.waitlist_offers (treatment_type_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.waitlist_offers TO authenticated;
GRANT ALL ON public.waitlist_offers TO service_role;

ALTER TABLE public.waitlist_offers ENABLE ROW LEVEL SECURITY;

CREATE POLICY waitlist_offers_select ON public.waitlist_offers
  FOR SELECT TO authenticated
  USING (
    public.is_admin_clinic(clinic_id)
    OR public.is_receptionist(clinic_id)
    OR (public.is_health_pro(clinic_id) AND practitioner_id = (SELECT public.current_practitioner_id()))
  );

CREATE POLICY waitlist_offers_insert ON public.waitlist_offers
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin_clinic(clinic_id)
    OR public.is_receptionist(clinic_id)
    OR (public.is_health_pro(clinic_id) AND practitioner_id = (SELECT public.current_practitioner_id()))
  );

CREATE POLICY waitlist_offers_update ON public.waitlist_offers
  FOR UPDATE TO authenticated
  USING (
    public.is_admin_clinic(clinic_id)
    OR public.is_receptionist(clinic_id)
    OR (public.is_health_pro(clinic_id) AND practitioner_id = (SELECT public.current_practitioner_id()))
  )
  WITH CHECK (
    public.is_admin_clinic(clinic_id)
    OR public.is_receptionist(clinic_id)
    OR (public.is_health_pro(clinic_id) AND practitioner_id = (SELECT public.current_practitioner_id()))
  );

CREATE POLICY waitlist_offers_delete_super_admin ON public.waitlist_offers
  FOR DELETE TO authenticated
  USING ((SELECT public.is_super_admin()));

-- ── Aislamiento por clínica (mismo patrón que fn_validate_appointment_clinic_consistency) ──
CREATE OR REPLACE FUNCTION public.fn_validate_waitlist_entry_clinic_consistency()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM patients WHERE id = NEW.patient_id AND clinic_id = NEW.clinic_id) THEN
    RAISE EXCEPTION 'El paciente no pertenece a la clínica de la lista de espera';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM practitioners WHERE id = NEW.practitioner_id AND clinic_id = NEW.clinic_id) THEN
    RAISE EXCEPTION 'El profesional no pertenece a la clínica de la lista de espera';
  END IF;
  IF NEW.treatment_type_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM treatment_types WHERE id = NEW.treatment_type_id AND clinic_id = NEW.clinic_id) THEN
    RAISE EXCEPTION 'El tipo de turno no pertenece a la clínica de la lista de espera';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_validate_waitlist_offer_consistency()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM waitlist_entries e
    WHERE e.id = NEW.entry_id AND e.clinic_id = NEW.clinic_id AND e.practitioner_id = NEW.practitioner_id
  ) THEN
    RAISE EXCEPTION 'La oferta no coincide con la clínica y el profesional de su anotación en lista de espera';
  END IF;
  IF NEW.treatment_type_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM treatment_types WHERE id = NEW.treatment_type_id AND clinic_id = NEW.clinic_id) THEN
    RAISE EXCEPTION 'El tipo de turno no pertenece a la clínica de la oferta';
  END IF;
  IF NEW.appointment_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM appointments WHERE id = NEW.appointment_id AND clinic_id = NEW.clinic_id) THEN
    RAISE EXCEPTION 'El turno no pertenece a la clínica de la oferta';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_validate_waitlist_entry_clinic_consistency() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_validate_waitlist_offer_consistency() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_waitlist_entries_clinic_consistency
  BEFORE INSERT OR UPDATE OF clinic_id, patient_id, practitioner_id, treatment_type_id
  ON public.waitlist_entries
  FOR EACH ROW EXECUTE FUNCTION public.fn_validate_waitlist_entry_clinic_consistency();

CREATE TRIGGER trg_waitlist_offers_consistency
  BEFORE INSERT OR UPDATE OF clinic_id, entry_id, practitioner_id, treatment_type_id, appointment_id
  ON public.waitlist_offers
  FOR EACH ROW EXECUTE FUNCTION public.fn_validate_waitlist_offer_consistency();

-- ── updated_at ──────────────────────────────────────────────────────────
CREATE TRIGGER trg_waitlist_entries_updated_at
  BEFORE UPDATE ON public.waitlist_entries
  FOR EACH ROW EXECUTE FUNCTION public.set_waitlist_updated_at();

CREATE TRIGGER trg_waitlist_offers_updated_at
  BEFORE UPDATE ON public.waitlist_offers
  FOR EACH ROW EXECUTE FUNCTION public.set_waitlist_updated_at();