-- Esquema mínimo local para probar la migración 0018 (nunca toca la base real).
CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role; CREATE ROLE otro_rol;
CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO PUBLIC;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_user::text $$;
CREATE TYPE public.appointment_status AS ENUM ('scheduled','confirmed','completed','cancelled','no_show');
CREATE TYPE public.appointment_mode AS ENUM ('in_person','virtual','home_visit');
CREATE TABLE public.clinics (id uuid PRIMARY KEY, name text);
CREATE TABLE public.users (id uuid PRIMARY KEY, auth_user_id uuid UNIQUE, email text, full_name text, created_at timestamptz DEFAULT now());
CREATE TABLE public.user_roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES public.users(id), clinic_id uuid, role_id text, active boolean DEFAULT true);
CREATE TABLE public.practitioners (id uuid PRIMARY KEY, clinic_id uuid REFERENCES public.clinics(id), user_id uuid, display_name text, is_active boolean DEFAULT true);
CREATE TABLE public.patients (id uuid PRIMARY KEY, clinic_id uuid, full_name text, first_surname text, second_surname text, first_name text, second_name text, email text, contact_auth_email boolean);
CREATE TABLE public.treatment_types (id uuid PRIMARY KEY, clinic_id uuid, name text, is_active boolean DEFAULT true, max_concurrent integer NOT NULL DEFAULT 2, created_at timestamptz DEFAULT now());
CREATE TABLE public.practitioner_treatments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), practitioner_id uuid, treatment_type_id uuid, clinic_id uuid);
CREATE TABLE public.clinic_settings (clinic_id uuid PRIMARY KEY, sub_slots_per_block integer NOT NULL DEFAULT 5);
CREATE TABLE public.schedule_exceptions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clinic_id uuid, practitioner_id uuid, date date, from_time time, to_time time, reason text, type text);
CREATE TABLE public.practitioner_availability (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clinic_id uuid, practitioner_id uuid, weekday smallint, from_time time, to_time time, slot_minutes integer, capacity integer, created_at timestamptz DEFAULT now());
CREATE TABLE public.appointments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clinic_id uuid NOT NULL, practitioner_id uuid NOT NULL, patient_id uuid, treatment_type_id uuid,
  date date NOT NULL, start_time time NOT NULL, duration_minutes integer NOT NULL DEFAULT 30, sub_slot smallint NOT NULL DEFAULT 1, status public.appointment_status NOT NULL DEFAULT 'scheduled',
  mode public.appointment_mode NOT NULL DEFAULT 'in_person', notes text, created_by uuid, updated_by uuid, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), is_charged boolean NOT NULL DEFAULT false);
CREATE TABLE public.patient_clinical_notes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), patient_id uuid, clinic_id uuid, practitioner_id uuid, appointment_id uuid REFERENCES public.appointments(id) ON DELETE CASCADE,
  note_date date, start_time time, note_type text, body text, treatment_type text, status text, created_by uuid, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX uq_notes_appt_type ON public.patient_clinical_notes (appointment_id, note_type) WHERE appointment_id IS NOT NULL;
CREATE TABLE public.audit_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clinic_id uuid, user_id uuid, entity_type text, entity_id uuid, action text, payload jsonb, created_at timestamptz DEFAULT now());

-- Funciones de rol: copia de las definiciones reales.
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.users u ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid() AND ur.role_id = 'super_admin' AND ur.clinic_id IS NULL AND ur.active = true) $$;
CREATE FUNCTION public.is_admin_clinic(target_clinic_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_super_admin() OR EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.users u ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid() AND ur.clinic_id = target_clinic_id AND ur.role_id IN ('admin_clinic','tenant_owner') AND ur.active = true) $$;
CREATE FUNCTION public.is_receptionist(target_clinic_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.users u ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid() AND ur.clinic_id = target_clinic_id AND ur.role_id = 'receptionist' AND ur.active = true) $$;
CREATE FUNCTION public.is_health_pro(target_clinic_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.users u ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid() AND ur.clinic_id = target_clinic_id AND ur.role_id = 'health_pro' AND ur.active = true) $$;
CREATE FUNCTION public.current_practitioner_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT p.id FROM public.practitioners p JOIN public.users u ON p.user_id = u.id WHERE u.auth_user_id = auth.uid() AND p.is_active = true LIMIT 1 $$;
CREATE FUNCTION public.fn_validate_appointment_clinic_consistency() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.patient_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM patients WHERE id = NEW.patient_id AND clinic_id = NEW.clinic_id) THEN
    RAISE EXCEPTION 'El paciente no pertenece a la clínica de la cita'; END IF;
  IF NOT EXISTS (SELECT 1 FROM practitioners WHERE id = NEW.practitioner_id AND clinic_id = NEW.clinic_id) THEN
    RAISE EXCEPTION 'El profesional no pertenece a la clínica de la cita'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_appt_consistency BEFORE INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.fn_validate_appointment_clinic_consistency();
-- Las funciones de lista de espera corren con los permisos de quien llama: en la base real estas tablas
-- tienen permiso de lectura para authenticated (filtrado por RLS). Aquí basta con el permiso.
GRANT SELECT ON public.users, public.treatment_types, public.patients, public.practitioners, public.appointments, public.clinics TO authenticated;
