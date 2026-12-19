CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-0000-0000-0000000000aa'::uuid $$;
CREATE TABLE public.clinics (id uuid PRIMARY KEY);
CREATE TABLE public.patients (id uuid PRIMARY KEY, clinic_id uuid);
CREATE TABLE public.practitioners (id uuid PRIMARY KEY, clinic_id uuid);
CREATE TABLE public.treatment_types (id uuid PRIMARY KEY, clinic_id uuid, name text);
CREATE TABLE public.users (id uuid PRIMARY KEY, auth_user_id uuid);
CREATE TABLE public.appointments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), clinic_id uuid, patient_id uuid, date date, start_time time);
CREATE FUNCTION public.is_admin_clinic(uuid) RETURNS boolean LANGUAGE sql AS 'SELECT true';
CREATE FUNCTION public.is_receptionist(uuid) RETURNS boolean LANGUAGE sql AS 'SELECT true';
CREATE FUNCTION public.is_health_pro(uuid) RETURNS boolean LANGUAGE sql AS 'SELECT true';
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql AS 'SELECT true';
CREATE FUNCTION public.current_practitioner_id() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
CREATE TABLE public.test_flags (slot_free boolean);
INSERT INTO public.test_flags VALUES (true);
CREATE FUNCTION public.validate_and_create_appointment(p_clinic_id uuid, p_practitioner_id uuid, p_patient_id uuid, p_date date, p_start_time time, p_sub_slot integer, p_treatment_type_key text, p_notes text, p_mode text)
RETURNS json LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  IF NOT (SELECT slot_free FROM test_flags) THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'SLOT_FULL', 'error_message', 'Se alcanzó el límite');
  END IF;
  INSERT INTO appointments (clinic_id, patient_id, date, start_time) VALUES (p_clinic_id, p_patient_id, p_date, p_start_time) RETURNING id INTO v;
  RETURN jsonb_build_object('success', true, 'appointment_id', v, 'sub_slot', 1);
END $$;
