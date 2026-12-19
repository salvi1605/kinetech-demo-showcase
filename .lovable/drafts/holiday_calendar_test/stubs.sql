-- Esquema mínimo local para probar la migración 0020 (nunca toca la base real).
CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO PUBLIC;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE TABLE public.clinics (id uuid PRIMARY KEY);
CREATE TABLE public.users (id uuid PRIMARY KEY, auth_user_id uuid UNIQUE);
CREATE TABLE public.user_roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.users(id), clinic_id uuid REFERENCES public.clinics(id), role_id text NOT NULL, active boolean DEFAULT true);
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY; ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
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
-- Tabla, permisos y políticas como están hoy en la base real.
CREATE TABLE public.holiday_calendar (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clinic_id uuid REFERENCES public.clinics(id), country_code text, date date NOT NULL, name text NOT NULL, created_at timestamptz DEFAULT now());
GRANT ALL ON public.holiday_calendar TO anon, authenticated, service_role;
ALTER TABLE public.holiday_calendar ENABLE ROW LEVEL SECURITY;
CREATE POLICY "holidays_admin_full_access" ON public.holiday_calendar FOR ALL USING ((clinic_id IS NULL) OR is_admin_clinic(clinic_id));
CREATE POLICY "holidays_staff_read" ON public.holiday_calendar FOR SELECT USING ((clinic_id IS NULL) OR is_receptionist(clinic_id) OR is_health_pro(clinic_id));
