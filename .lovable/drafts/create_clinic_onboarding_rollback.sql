-- Reversión: vuelve a crear la función bloqueada tal como estaba (no reactiva la creación de clínicas).
CREATE OR REPLACE FUNCTION public.create_clinic_onboarding(p_name text, p_country_code text DEFAULT NULL::text, p_timezone text DEFAULT 'America/Argentina/Buenos_Aires'::text, p_default_currency text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RAISE EXCEPTION 'La creación de clínicas está deshabilitada. Contacte al administrador del sistema.';
END;
$function$;
GRANT EXECUTE ON FUNCTION public.create_clinic_onboarding(text, text, text, text) TO authenticated;
