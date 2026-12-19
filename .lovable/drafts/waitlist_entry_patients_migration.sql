-- Privacidad del profesional en SU lista de espera.
-- Devuelve nombre y email (con su autorización) de los pacientes anotados en la lista de espera
-- del profesional que llama, y solo mientras la anotación esté activa (En espera u Ofrecido).
-- No cambia ninguna política de `patients`: esos pacientes siguen sin aparecer en su lista de
-- pacientes ni en historias clínicas. Recepción y administración no la necesitan (ya ven la ficha).
-- Reversión: DROP FUNCTION public.waitlist_entry_patients(uuid, uuid);
CREATE FUNCTION public.waitlist_entry_patients(p_clinic_id uuid, p_practitioner_id uuid)
RETURNS TABLE (
  entry_id uuid,
  full_name text,
  first_surname text,
  second_surname text,
  first_name text,
  second_name text,
  email text,
  contact_auth_email boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT w.id, p.full_name, p.first_surname, p.second_surname, p.first_name, p.second_name,
         p.email, p.contact_auth_email
  FROM public.waitlist_entries w
  JOIN public.patients p ON p.id = w.patient_id AND p.clinic_id = w.clinic_id
  WHERE w.clinic_id = p_clinic_id
    AND w.practitioner_id = p_practitioner_id
    AND w.status IN ('waiting', 'offered')
    -- Mismo criterio que la política de lectura de waitlist_entries para el profesional:
    AND public.is_health_pro(w.clinic_id)
    AND w.practitioner_id = public.current_practitioner_id();
$$;

REVOKE EXECUTE ON FUNCTION public.waitlist_entry_patients(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.waitlist_entry_patients(uuid, uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.waitlist_entry_patients(uuid, uuid) IS
  'Nombre y email de los pacientes en la lista de espera ACTIVA del profesional que llama. No abre la tabla patients.';
