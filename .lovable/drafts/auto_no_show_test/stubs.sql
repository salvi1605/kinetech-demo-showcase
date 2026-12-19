-- Esquema mínimo local para probar la migración 0021 (nunca toca la base real).
CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO PUBLIC;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.role', true), '') $$;
CREATE TABLE public.clinics (id text PRIMARY KEY, timezone text NOT NULL DEFAULT 'America/Argentina/Buenos_Aires');
CREATE TABLE public.clinic_settings (clinic_id text PRIMARY KEY REFERENCES public.clinics(id), auto_mark_no_show boolean NOT NULL DEFAULT true);
CREATE TABLE public.users (id uuid PRIMARY KEY, auth_user_id uuid UNIQUE);
CREATE TABLE public.user_roles (user_id uuid REFERENCES public.users(id), clinic_id text, role_id text NOT NULL, active boolean DEFAULT true);
CREATE TABLE public.appointments (id serial PRIMARY KEY, clinic_id text NOT NULL REFERENCES public.clinics(id), date date NOT NULL, status text NOT NULL, label text, updated_at timestamptz);
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY; ALTER TABLE public.users ENABLE ROW LEVEL SECURITY; ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.users u ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid() AND ur.role_id = 'super_admin' AND ur.clinic_id IS NULL AND ur.active = true) $$;
-- Función y permisos como están hoy en la base real.
CREATE FUNCTION public.auto_mark_no_show() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  UPDATE appointments SET status = 'no_show', updated_at = now() WHERE status = 'scheduled' AND date < CURRENT_DATE;
  RAISE NOTICE 'auto_mark_no_show executed successfully';
END; $function$;
GRANT EXECUTE ON FUNCTION public.auto_mark_no_show() TO anon, authenticated, service_role;
