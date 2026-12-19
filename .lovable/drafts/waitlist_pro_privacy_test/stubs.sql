-- Réplica mínima del esquema real, con las MISMAS funciones de rol y políticas de `patients`.
CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
CREATE TABLE public.users (id uuid PRIMARY KEY, auth_user_id uuid);
CREATE TABLE public.user_roles (user_id uuid, clinic_id uuid, role_id text, active boolean DEFAULT true);
CREATE TABLE public.practitioners (id uuid PRIMARY KEY, clinic_id uuid, user_id uuid, is_active boolean DEFAULT true);
CREATE TABLE public.patients (id uuid PRIMARY KEY, clinic_id uuid, full_name text, first_surname text, second_surname text, first_name text, second_name text, email text, contact_auth_email boolean, document_id text);
CREATE TABLE public.appointments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clinic_id uuid, patient_id uuid, practitioner_id uuid);
CREATE TABLE public.waitlist_entries (id uuid PRIMARY KEY, clinic_id uuid, patient_id uuid, practitioner_id uuid, status text DEFAULT 'waiting');

CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS 'SELECT false';
CREATE FUNCTION public.current_practitioner_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT p.id FROM public.practitioners p JOIN public.users u ON p.user_id = u.id
  WHERE u.auth_user_id = auth.uid() AND p.is_active = true LIMIT 1; $$;
CREATE FUNCTION public.is_health_pro(target_clinic_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.users u ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid() AND ur.clinic_id = target_clinic_id AND ur.role_id = 'health_pro' AND ur.active = true); $$;
CREATE FUNCTION public.is_receptionist(target_clinic_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.users u ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid() AND ur.clinic_id = target_clinic_id AND ur.role_id = 'receptionist' AND ur.active = true); $$;
CREATE FUNCTION public.is_admin_clinic(target_clinic_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_super_admin() OR EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.users u ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid() AND ur.clinic_id = target_clinic_id AND ur.role_id IN ('admin_clinic','tenant_owner') AND ur.active = true); $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.waitlist_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
-- Políticas reales de patients (copiadas de producción, sin cambios)
CREATE POLICY patients_admin_full_access ON public.patients USING (is_admin_clinic(clinic_id));
CREATE POLICY patients_pro_view_assigned ON public.patients FOR SELECT USING (EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = patients.id AND a.practitioner_id = current_practitioner_id()));
CREATE POLICY patients_recep_view ON public.patients FOR SELECT USING (is_receptionist(clinic_id));
CREATE POLICY waitlist_entries_select ON public.waitlist_entries FOR SELECT TO authenticated USING (is_admin_clinic(clinic_id) OR is_receptionist(clinic_id) OR (is_health_pro(clinic_id) AND practitioner_id = (SELECT current_practitioner_id())));
CREATE POLICY appointments_all ON public.appointments USING (true);
