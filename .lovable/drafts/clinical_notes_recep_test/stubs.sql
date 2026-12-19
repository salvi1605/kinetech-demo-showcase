-- Esquema mínimo local para probar la migración 0022 (nunca toca la base real).
CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO PUBLIC;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE TABLE public.users (id uuid PRIMARY KEY, auth_user_id uuid UNIQUE);
CREATE TABLE public.user_roles (user_id uuid REFERENCES public.users(id), clinic_id text, role_id text NOT NULL, active boolean DEFAULT true);
CREATE TABLE public.practitioners (id uuid PRIMARY KEY, clinic_id text, user_id uuid, is_active boolean DEFAULT true);
CREATE TABLE public.appointments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clinic_id text, patient_id text, practitioner_id uuid);
CREATE TABLE public.patient_clinical_notes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), patient_id text NOT NULL, clinic_id text NOT NULL, appointment_id uuid, note_type text NOT NULL DEFAULT 'evolution', body text NOT NULL, created_by uuid);
CREATE UNIQUE INDEX idx_unique_evolution_per_appointment ON public.patient_clinical_notes (appointment_id, note_type) WHERE appointment_id IS NOT NULL;
CREATE TABLE public.clinical_note_versions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), note_id uuid NOT NULL REFERENCES public.patient_clinical_notes(id) ON DELETE CASCADE, body text NOT NULL);
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY; ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY; ALTER TABLE public.practitioners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.users, public.appointments TO authenticated, anon;
CREATE POLICY users_self ON public.users FOR SELECT USING (auth_user_id = auth.uid());
-- Funciones: copia de las definiciones reales.
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.users u ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid() AND ur.role_id = 'super_admin' AND ur.clinic_id IS NULL AND ur.active = true) $$;
CREATE FUNCTION public.is_admin_clinic(target_clinic_id text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_super_admin() OR EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.users u ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid() AND ur.clinic_id = target_clinic_id AND ur.role_id IN ('admin_clinic','tenant_owner') AND ur.active = true) $$;
CREATE FUNCTION public.is_receptionist(target_clinic_id text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.users u ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid() AND ur.clinic_id = target_clinic_id AND ur.role_id = 'receptionist' AND ur.active = true) $$;
CREATE FUNCTION public.current_practitioner_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT p.id FROM public.practitioners p JOIN public.users u ON p.user_id = u.id WHERE u.auth_user_id = auth.uid() AND p.is_active = true LIMIT 1 $$;
-- Turnos: lectura para el personal de la clínica (simplificado; no es lo que se prueba).
CREATE POLICY appts_staff ON public.appointments FOR SELECT USING (is_admin_clinic(clinic_id) OR is_receptionist(clinic_id) OR practitioner_id = current_practitioner_id());
-- Permisos y políticas de historias y versiones como están hoy en la base real.
GRANT ALL ON public.patient_clinical_notes, public.clinical_note_versions TO anon, authenticated, service_role;
ALTER TABLE public.patient_clinical_notes ENABLE ROW LEVEL SECURITY; ALTER TABLE public.clinical_note_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY clinical_notes_admin_full_access ON public.patient_clinical_notes FOR ALL USING (is_admin_clinic(clinic_id));
CREATE POLICY clinical_notes_pro_insert_assigned ON public.patient_clinical_notes FOR INSERT WITH CHECK (EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = patient_clinical_notes.patient_id AND a.practitioner_id = current_practitioner_id()));
CREATE POLICY clinical_notes_pro_update_assigned ON public.patient_clinical_notes FOR UPDATE USING ((created_by IN (SELECT users.id FROM users WHERE users.auth_user_id = auth.uid())) OR EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = patient_clinical_notes.patient_id AND a.practitioner_id = current_practitioner_id()));
CREATE POLICY clinical_notes_pro_view_assigned ON public.patient_clinical_notes FOR SELECT USING (EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = patient_clinical_notes.patient_id AND a.practitioner_id = current_practitioner_id()));
CREATE POLICY clinical_notes_recep_view ON public.patient_clinical_notes FOR SELECT USING (is_receptionist(clinic_id));
CREATE POLICY note_versions_admin_full_access ON public.clinical_note_versions FOR ALL USING (EXISTS (SELECT 1 FROM patient_clinical_notes n WHERE n.id = clinical_note_versions.note_id AND is_admin_clinic(n.clinic_id)));
CREATE POLICY note_versions_pro_insert ON public.clinical_note_versions FOR INSERT WITH CHECK (EXISTS (SELECT 1 FROM patient_clinical_notes n JOIN appointments a ON a.patient_id = n.patient_id WHERE n.id = clinical_note_versions.note_id AND a.practitioner_id = current_practitioner_id()));
CREATE POLICY note_versions_pro_view_assigned ON public.clinical_note_versions FOR SELECT USING (EXISTS (SELECT 1 FROM patient_clinical_notes n JOIN appointments a ON a.patient_id = n.patient_id WHERE n.id = clinical_note_versions.note_id AND a.practitioner_id = current_practitioner_id()));
