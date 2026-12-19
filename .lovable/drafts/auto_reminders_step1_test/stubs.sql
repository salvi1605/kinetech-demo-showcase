-- Réplica mínima del esquema real, con las mismas funciones de rol. Datos ficticios.
CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated, anon, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.role', true), '') $$;
CREATE TABLE public.clinics (id uuid PRIMARY KEY);
CREATE TABLE public.users (id uuid PRIMARY KEY, auth_user_id uuid);
CREATE TABLE public.user_roles (user_id uuid, clinic_id uuid, role_id text, active boolean DEFAULT true);
CREATE TABLE public.clinic_settings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clinic_id uuid NOT NULL UNIQUE REFERENCES clinics(id), email_reminders_enabled boolean NOT NULL DEFAULT false, updated_at timestamptz DEFAULT now());
CREATE TABLE public.patients (id uuid PRIMARY KEY, clinic_id uuid NOT NULL REFERENCES clinics(id), full_name text, email text, contact_auth_email boolean DEFAULT false);
CREATE TABLE public.appointments (id uuid PRIMARY KEY, clinic_id uuid NOT NULL REFERENCES clinics(id), patient_id uuid REFERENCES patients(id) ON DELETE SET NULL, status text DEFAULT 'scheduled');
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.users u ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid() AND ur.role_id = 'super_admin' AND ur.clinic_id IS NULL AND ur.active = true); $$;
CREATE FUNCTION public.is_admin_clinic(target_clinic_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_super_admin() OR EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.users u ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid() AND ur.clinic_id = target_clinic_id AND ur.role_id IN ('admin_clinic','tenant_owner') AND ur.active = true); $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated, service_role;
-- Datos previos a la migración (deben quedar intactos)
INSERT INTO clinics VALUES ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');
INSERT INTO clinic_settings (clinic_id, email_reminders_enabled) VALUES ('00000000-0000-0000-0000-00000000000a', true);
INSERT INTO patients VALUES ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000a', 'Paciente Previo', 'previo@example.test', true);
