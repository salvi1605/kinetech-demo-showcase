-- Paso 1/4: versiones fechadas de la disponibilidad semanal (solo aditivo).
-- Reversión: DROP TABLE public.availability_version_slots; DROP TABLE public.availability_versions;

CREATE TABLE public.availability_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  practitioner_id uuid NOT NULL REFERENCES public.practitioners(id) ON DELETE CASCADE,
  valid_from date,
  valid_until date,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT availability_versions_range_check
    CHECK (valid_from IS NULL OR valid_until IS NULL OR valid_from <= valid_until)
);

COMMENT ON TABLE public.availability_versions IS 'Versiones fechadas del horario semanal de un profesional. valid_from NULL = vigente desde siempre; valid_until NULL = vigente indefinidamente.';

CREATE TABLE public.availability_version_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL REFERENCES public.availability_versions(id) ON DELETE CASCADE,
  weekday smallint NOT NULL,
  from_time time without time zone NOT NULL,
  to_time time without time zone NOT NULL,
  capacity integer DEFAULT 1,
  slot_minutes integer DEFAULT 30,
  CONSTRAINT availability_version_slots_weekday_check CHECK (weekday >= 0 AND weekday <= 6),
  CONSTRAINT availability_version_slots_time_check CHECK (from_time < to_time)
);

COMMENT ON TABLE public.availability_version_slots IS 'Franjas semanales de una versión de horario. weekday usa la misma convención que practitioner_availability (0 = domingo).';

CREATE INDEX availability_versions_practitioner_id_idx ON public.availability_versions (practitioner_id);
CREATE INDEX availability_versions_clinic_id_idx ON public.availability_versions (clinic_id);
CREATE INDEX availability_versions_created_by_idx ON public.availability_versions (created_by);
CREATE INDEX availability_version_slots_version_id_idx ON public.availability_version_slots (version_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.availability_versions TO authenticated;
GRANT ALL ON public.availability_versions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.availability_version_slots TO authenticated;
GRANT ALL ON public.availability_version_slots TO service_role;

ALTER TABLE public.availability_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.availability_version_slots ENABLE ROW LEVEL SECURITY;

-- availability_versions: lectura para el personal de la clínica; escritura solo admin/dueño (is_admin_clinic incluye super_admin)
CREATE POLICY availability_versions_staff_select ON public.availability_versions
  FOR SELECT TO authenticated
  USING (public.is_admin_clinic(clinic_id) OR public.is_receptionist(clinic_id) OR public.is_health_pro(clinic_id));

CREATE POLICY availability_versions_admin_insert ON public.availability_versions
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin_clinic(clinic_id)
    AND practitioner_id IN (SELECT p.id FROM public.practitioners p WHERE p.clinic_id = availability_versions.clinic_id)
  );

CREATE POLICY availability_versions_admin_update ON public.availability_versions
  FOR UPDATE TO authenticated
  USING (public.is_admin_clinic(clinic_id))
  WITH CHECK (
    public.is_admin_clinic(clinic_id)
    AND practitioner_id IN (SELECT p.id FROM public.practitioners p WHERE p.clinic_id = availability_versions.clinic_id)
  );

CREATE POLICY availability_versions_admin_delete ON public.availability_versions
  FOR DELETE TO authenticated
  USING (public.is_admin_clinic(clinic_id));

-- availability_version_slots: hereda el acceso de su versión
CREATE POLICY availability_version_slots_staff_select ON public.availability_version_slots
  FOR SELECT TO authenticated
  USING (version_id IN (
    SELECT v.id FROM public.availability_versions v
    WHERE public.is_admin_clinic(v.clinic_id) OR public.is_receptionist(v.clinic_id) OR public.is_health_pro(v.clinic_id)
  ));

CREATE POLICY availability_version_slots_admin_insert ON public.availability_version_slots
  FOR INSERT TO authenticated
  WITH CHECK (version_id IN (SELECT v.id FROM public.availability_versions v WHERE public.is_admin_clinic(v.clinic_id)));

CREATE POLICY availability_version_slots_admin_update ON public.availability_version_slots
  FOR UPDATE TO authenticated
  USING (version_id IN (SELECT v.id FROM public.availability_versions v WHERE public.is_admin_clinic(v.clinic_id)))
  WITH CHECK (version_id IN (SELECT v.id FROM public.availability_versions v WHERE public.is_admin_clinic(v.clinic_id)));

CREATE POLICY availability_version_slots_admin_delete ON public.availability_version_slots
  FOR DELETE TO authenticated
  USING (version_id IN (SELECT v.id FROM public.availability_versions v WHERE public.is_admin_clinic(v.clinic_id)));

-- Backfill: una versión base (sin fechas) por profesional con horario, y copia de sus franjas
INSERT INTO public.availability_versions (clinic_id, practitioner_id, valid_from, valid_until)
SELECT DISTINCT pa.clinic_id, pa.practitioner_id, NULL::date, NULL::date
FROM public.practitioner_availability pa;

INSERT INTO public.availability_version_slots (version_id, weekday, from_time, to_time, capacity, slot_minutes)
SELECT v.id, pa.weekday, pa.from_time, pa.to_time, pa.capacity, pa.slot_minutes
FROM public.practitioner_availability pa
JOIN public.availability_versions v
  ON v.clinic_id = pa.clinic_id AND v.practitioner_id = pa.practitioner_id;