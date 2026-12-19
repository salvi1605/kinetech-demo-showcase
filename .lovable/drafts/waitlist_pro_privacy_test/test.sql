\set ON_ERROR_STOP on
-- Clínica 1: profesionales A y B, recepción R. Clínica 2: profesional Z.
INSERT INTO users VALUES ('e0000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a'),
                         ('e0000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000b'),
                         ('e0000000-0000-0000-0000-00000000000c','00000000-0000-0000-0000-00000000000c'),
                         ('e0000000-0000-0000-0000-00000000000d','00000000-0000-0000-0000-00000000000d');
INSERT INTO user_roles VALUES ('e0000000-0000-0000-0000-00000000000a','c0000000-0000-0000-0000-000000000001','health_pro'),
                              ('e0000000-0000-0000-0000-00000000000b','c0000000-0000-0000-0000-000000000001','health_pro'),
                              ('e0000000-0000-0000-0000-00000000000c','c0000000-0000-0000-0000-000000000001','receptionist'),
                              ('e0000000-0000-0000-0000-00000000000d','c0000000-0000-0000-0000-000000000002','health_pro');
INSERT INTO practitioners VALUES ('d0000000-0000-0000-0000-00000000000a','c0000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-00000000000a'),
                                 ('d0000000-0000-0000-0000-00000000000b','c0000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-00000000000b'),
                                 ('d0000000-0000-0000-0000-00000000000d','c0000000-0000-0000-0000-000000000002','e0000000-0000-0000-0000-00000000000d');
-- Pacientes (clínica 1): 1 en espera con A; 2 ofrecido con A; 3 en espera con B; 4 sin lista (fuera);
-- 5 atendido por A (turno); 6 retirado de la lista de A; 7 confirmado en la lista de A, sin turno con A.
INSERT INTO patients (id, clinic_id, full_name, email, contact_auth_email, document_id)
  SELECT ('a0000000-0000-0000-0000-00000000000'||g)::uuid, 'c0000000-0000-0000-0000-000000000001', 'Paciente '||g, 'p'||g||'@example.com', true, 'DNI'||g FROM generate_series(1,7) g;
INSERT INTO appointments (clinic_id, patient_id, practitioner_id) VALUES ('c0000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000005','d0000000-0000-0000-0000-00000000000a');
INSERT INTO waitlist_entries VALUES
  ('b0000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-00000000000a','waiting'),
  ('b0000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000002','d0000000-0000-0000-0000-00000000000a','offered'),
  ('b0000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000003','d0000000-0000-0000-0000-00000000000b','waiting'),
  ('b0000000-0000-0000-0000-000000000006','c0000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000006','d0000000-0000-0000-0000-00000000000a','removed'),
  ('b0000000-0000-0000-0000-000000000007','c0000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000007','d0000000-0000-0000-0000-00000000000a','confirmed');

CREATE FUNCTION public.t_assert(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FALLO: %', label; END IF; RAISE NOTICE 'ok: %', label; END $$;
CREATE FUNCTION public.t_names(c uuid, pr uuid) RETURNS text LANGUAGE sql AS
  $$ SELECT coalesce(string_agg(full_name, ',' ORDER BY full_name), '') FROM waitlist_entry_patients(c, pr) $$;
CREATE FUNCTION public.t_visible() RETURNS text LANGUAGE sql AS
  $$ SELECT coalesce(string_agg(full_name, ',' ORDER BY full_name), '') FROM patients $$;
\set c1 '''c0000000-0000-0000-0000-000000000001'''
\set c2 '''c0000000-0000-0000-0000-000000000002'''
\set prA '''d0000000-0000-0000-0000-00000000000a'''
\set prB '''d0000000-0000-0000-0000-00000000000b'''

SET ROLE authenticated;
-- Profesional A
SET test.uid = '00000000-0000-0000-0000-00000000000a';
SELECT t_assert(t_names(:c1, :prA) = 'Paciente 1,Paciente 2', 'A ve el nombre de los pacientes en su lista activa (en espera y ofrecido)');
SELECT t_assert((SELECT email = 'p1@example.com' AND contact_auth_email FROM waitlist_entry_patients(:c1, :prA) WHERE entry_id = 'b0000000-0000-0000-0000-000000000001'), 'A recibe el email y la autorización para poder ofrecer');
SELECT t_assert(t_visible() = 'Paciente 5', 'la lista de pacientes de A sigue mostrando solo a quien atendió');
SELECT t_assert((SELECT count(*) = 0 FROM patients WHERE id = 'a0000000-0000-0000-0000-000000000001'), 'el paciente en su lista de espera NO aparece en su lista de pacientes');
SELECT t_assert(t_names(:c1, :prA) NOT LIKE '%Paciente 4%' AND (SELECT count(*) = 0 FROM patients WHERE id = 'a0000000-0000-0000-0000-000000000004'), 'un paciente fuera de su lista sigue invisible para A');
SELECT t_assert(t_names(:c1, :prB) = '', 'A no ve pacientes de la lista de B aunque pida la lista de B');
SELECT t_assert(t_names(:c1, :prA) NOT LIKE '%Paciente 3%', 'el paciente de la lista de B no aparece en la de A');
SELECT t_assert(t_names(:c1, :prA) NOT LIKE '%Paciente 6%', 'retirado de la lista: vuelve la regla de siempre');
SELECT t_assert(t_names(:c1, :prA) NOT LIKE '%Paciente 7%', 'confirmado: sale de la función (lo verá por su turno, como siempre)');
SELECT t_assert(t_names(:c2, :prA) = '', 'pedir otra clínica no devuelve nada');
-- Profesional B
SET test.uid = '00000000-0000-0000-0000-00000000000b';
SELECT t_assert(t_names(:c1, :prB) = 'Paciente 3', 'B ve solo su propia lista');
SELECT t_assert(t_names(:c1, :prA) = '', 'B no ve la lista de A');
-- Profesional de otra clínica
SET test.uid = '00000000-0000-0000-0000-00000000000d';
SELECT t_assert(t_names(:c1, :prA) = '' AND t_names(:c1, :prB) = '', 'un profesional de otra clínica no ve nada');
-- Recepción: la función no le agrega nada; sigue viendo por su regla de siempre
SET test.uid = '00000000-0000-0000-0000-00000000000c';
SELECT t_assert(t_names(:c1, :prA) = '', 'a recepción la función no le devuelve nada');
SELECT t_assert((SELECT count(*) = 7 FROM patients), 'recepción ve a todos los pacientes, como hoy');
-- Cambio de estado: al retirar, deja de verse
RESET ROLE;
UPDATE waitlist_entries SET status = 'removed' WHERE id = 'b0000000-0000-0000-0000-000000000001';
SET ROLE authenticated;
SET test.uid = '00000000-0000-0000-0000-00000000000a';
SELECT t_assert(t_names(:c1, :prA) = 'Paciente 2', 'al retirar al paciente 1, A deja de verlo');
-- Profesional dado de baja
RESET ROLE;
UPDATE practitioners SET is_active = false WHERE id = 'd0000000-0000-0000-0000-00000000000a';
SET ROLE authenticated;
SELECT t_assert(t_names(:c1, :prA) = '', 'un profesional inactivo no ve nada');
-- Sin sesión
RESET ROLE; SET ROLE anon; SET test.uid = '';
\set ON_ERROR_STOP off
SELECT * FROM public.waitlist_entry_patients(:c1, :prA);
\echo '(arriba debe decir: permission denied for function waitlist_entry_patients)'
