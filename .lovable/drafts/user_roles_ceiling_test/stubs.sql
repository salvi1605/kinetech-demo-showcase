-- Esquema mínimo local para probar la migración 0019 (nunca toca la base real).
CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO PUBLIC;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE TABLE public.clinics (id uuid PRIMARY KEY);
CREATE TABLE public.users (id uuid PRIMARY KEY, auth_user_id uuid UNIQUE);
CREATE TABLE public.user_roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.users(id), clinic_id uuid REFERENCES public.clinics(id), role_id text NOT NULL, active boolean DEFAULT true,
  CONSTRAINT chk_super_admin_clinic CHECK ((role_id = 'super_admin' AND clinic_id IS NULL) OR (role_id <> 'super_admin' AND clinic_id IS NOT NULL)),
  CONSTRAINT user_roles_unique_user_clinic_role UNIQUE (user_id, clinic_id, role_id));
-- Funciones de rol: copia de las definiciones reales.
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.users u ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid() AND ur.role_id = 'super_admin' AND ur.clinic_id IS NULL AND ur.active = true) $$;
CREATE FUNCTION public.is_admin_clinic(target_clinic_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_super_admin() OR EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.users u ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid() AND ur.clinic_id = target_clinic_id AND ur.role_id IN ('admin_clinic','tenant_owner') AND ur.active = true) $$;
-- Permisos y políticas como están hoy en la base real.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_roles TO authenticated, anon;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
CREATE POLICY user_roles_admin_select ON public.user_roles FOR SELECT TO authenticated USING (is_super_admin() OR ((clinic_id IS NOT NULL) AND is_admin_clinic(clinic_id)));
CREATE POLICY user_roles_user_view_own ON public.user_roles FOR SELECT USING (user_id IN (SELECT users.id FROM users WHERE users.auth_user_id = auth.uid()));
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.users TO authenticated, anon;
CREATE POLICY users_self ON public.users FOR SELECT USING (auth_user_id = auth.uid());
CREATE POLICY user_roles_admin_insert ON public.user_roles FOR INSERT TO authenticated
  WITH CHECK ((is_super_admin() OR ((clinic_id IS NOT NULL) AND is_admin_clinic(clinic_id))) AND ((role_id <> 'super_admin'::text) OR is_super_admin()));
CREATE POLICY user_roles_admin_update ON public.user_roles FOR UPDATE TO authenticated
  USING (is_super_admin() OR ((clinic_id IS NOT NULL) AND is_admin_clinic(clinic_id)))
  WITH CHECK ((is_super_admin() OR ((clinic_id IS NOT NULL) AND is_admin_clinic(clinic_id))) AND ((role_id <> 'super_admin'::text) OR is_super_admin()));
CREATE POLICY user_roles_admin_delete ON public.user_roles FOR DELETE TO authenticated USING (is_super_admin() OR ((clinic_id IS NOT NULL) AND is_admin_clinic(clinic_id)));
