-- Pruebas de la migración 0018. Clínica A = «demo» local; clínica B = otra clínica.
\set cA '''c0000000-0000-0000-0000-00000000000a'''
\set cB '''c0000000-0000-0000-0000-00000000000b'''
\set p1 '''d0000000-0000-0000-0000-000000000001'''
\set p2 '''d0000000-0000-0000-0000-000000000002'''
\set pB '''d0000000-0000-0000-0000-00000000000b'''
\set paA '''a0000000-0000-0000-0000-00000000000a'''
\set paB '''a0000000-0000-0000-0000-00000000000b'''
\set nada '''99999999-9999-9999-9999-999999999999'''
INSERT INTO clinics VALUES (:cA,'A'),(:cB,'B');
INSERT INTO clinic_settings VALUES (:cA,5),(:cB,5);
-- usuarios: sesión = 0000…0N ; perfil = e000…0N
INSERT INTO users (id, auth_user_id, email, full_name)
  SELECT ('e0000000-0000-0000-0000-00000000000'||g)::uuid, ('00000000-0000-0000-0000-00000000000'||g)::uuid, 'u'||g||'@x.test', 'U'||g FROM generate_series(1,9) g;
INSERT INTO user_roles (user_id, clinic_id, role_id, active) VALUES
 ('e0000000-0000-0000-0000-000000000001', :cA, 'admin_clinic', true),
 ('e0000000-0000-0000-0000-000000000002', :cA, 'receptionist', true),
 ('e0000000-0000-0000-0000-000000000003', :cA, 'health_pro', true),
 ('e0000000-0000-0000-0000-000000000004', :cA, 'health_pro', true),
 ('e0000000-0000-0000-0000-000000000005', :cA, 'tenant_owner', true),
 ('e0000000-0000-0000-0000-000000000006', :cB, 'receptionist', true),
 ('e0000000-0000-0000-0000-000000000007', NULL, 'super_admin', true),
 ('e0000000-0000-0000-0000-000000000009', :cA, 'receptionist', false);   -- 8 = sin roles, 9 = rol inactivo
INSERT INTO practitioners (id, clinic_id, user_id, display_name) VALUES
 (:p1, :cA, 'e0000000-0000-0000-0000-000000000003', 'P1'), (:p2, :cA, 'e0000000-0000-0000-0000-000000000004', 'P2'), (:pB, :cB, NULL, 'PB');
INSERT INTO patients (id, clinic_id, full_name) VALUES (:paA, :cA, 'Paciente A'), (:paB, :cB, 'Paciente B');
INSERT INTO treatment_types (id, clinic_id, name) VALUES ('f0000000-0000-0000-0000-00000000000a', :cA, 'FKT'), ('f0000000-0000-0000-0000-00000000000b', :cB, 'FKT');
-- P2 tiene horario 08:00–12:00 todos los días y un bloqueo dentro de 3 días (para comprobar que las validaciones siguen)
INSERT INTO availability_versions (id, clinic_id, practitioner_id) VALUES ('b0000000-0000-0000-0000-000000000002', :cA, :p2);
INSERT INTO availability_version_slots (version_id, weekday, from_time, to_time) SELECT 'b0000000-0000-0000-0000-000000000002', g, '08:00', '12:00' FROM generate_series(0,6) g;
INSERT INTO schedule_exceptions (clinic_id, practitioner_id, date, type, reason) VALUES (:cA, :p2, CURRENT_DATE + 3, 'practitioner_block', 'licencia');

CREATE TABLE t_count (n int); INSERT INTO t_count VALUES (0);
CREATE FUNCTION t_assert(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FALLO: %', label; END IF; UPDATE t_count SET n = n + 1; RAISE NOTICE 'ok: %', label; END $$;
-- Cambia de sesión: rol de base + usuario (n = 0 → sin usuario).
CREATE FUNCTION t_as(r text, n int DEFAULT 0) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', CASE WHEN n = 0 THEN '' ELSE '00000000-0000-0000-0000-00000000000'||n END, false), set_config('role', r, false) $$;
-- Ejecuta y devuelve el resultado, o 'ERR <código>: <mensaje>' si la base lo rechaza.
CREATE FUNCTION t_try(q text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text; BEGIN EXECUTE 'SELECT (' || q || ')::text' INTO r; RETURN r;
EXCEPTION WHEN OTHERS THEN RETURN 'ERR ' || SQLSTATE || ': ' || SQLERRM; END $$;
GRANT EXECUTE ON FUNCTION t_as(text,int), t_try(text) TO PUBLIC;
CREATE FUNCTION t_n() RETURNS bigint LANGUAGE sql AS 'SELECT count(*) FROM appointments';
-- llamadas abreviadas
CREATE FUNCTION t_create(c uuid, p uuid, pa uuid, h time, d int DEFAULT 1) RETURNS text LANGUAGE sql AS $$
  SELECT t_try(format('validate_and_create_appointment(%L,%L,%L,CURRENT_DATE+%s,%L,1,''fkt'','''',''in_person'')', c, p, pa, d, h)) $$;
GRANT EXECUTE ON FUNCTION t_create(uuid,uuid,uuid,time,int) TO PUBLIC;

-- Estado previo como en la base real: permisos explícitos para anon/authenticated/service_role además de PUBLIC.
GRANT EXECUTE ON FUNCTION delete_appointments_batch(uuid[]), validate_and_create_appointments_batch(jsonb),
  validate_and_create_appointment(uuid,uuid,uuid,date,time,integer,text,text,text),
  validate_and_update_appointment(uuid,uuid,date,time,integer,text,text,text) TO anon, authenticated, service_role;

-- ── ANTES de la migración: el hueco existe ──
SELECT t_as('anon');
SELECT t_create(:cA, :p1, :paA, '09:00') AS r \gset
SELECT t_as('postgres');
SELECT t_assert((:'r'::jsonb->>'success')::boolean AND t_n() = 1, 'ANTES: un anónimo crea un turno (hueco reproducido)');
DELETE FROM appointments; DELETE FROM audit_log;

\i :mig

-- turnos de base (creados como sistema): uno de P1, uno de P2, uno de la clínica B
INSERT INTO appointments (id, clinic_id, practitioner_id, patient_id, date, start_time, sub_slot) VALUES
 ('10000000-0000-0000-0000-000000000001', :cA, :p1, :paA, CURRENT_DATE + 1, '09:00', 1),
 ('10000000-0000-0000-0000-000000000002', :cA, :p2, :paA, CURRENT_DATE + 1, '09:00', 1),
 ('10000000-0000-0000-0000-00000000000b', :cB, :pB, :paB, CURRENT_DATE + 1, '09:00', 1);
\set t1 '''10000000-0000-0000-0000-000000000001'''
\set t2 '''10000000-0000-0000-0000-000000000002'''
\set tB '''10000000-0000-0000-0000-00000000000b'''
\set upd1 'validate_and_update_appointment(''10000000-0000-0000-0000-000000000001'', NULL, NULL, ''10:00'')'
\set upd2 'validate_and_update_appointment(''10000000-0000-0000-0000-000000000002'', NULL, NULL, ''10:00'')'
\set updX 'validate_and_update_appointment(''99999999-9999-9999-9999-999999999999'', NULL, NULL, ''10:00'')'
\set del1 'delete_appointments_batch(ARRAY[''10000000-0000-0000-0000-000000000001'']::uuid[])'
\set del2 'delete_appointments_batch(ARRAY[''10000000-0000-0000-0000-000000000002'']::uuid[])'
\set batchA 'validate_and_create_appointments_batch(''[{"clinic_id":"c0000000-0000-0000-0000-00000000000a","practitioner_id":"d0000000-0000-0000-0000-000000000001","patient_id":"a0000000-0000-0000-0000-00000000000a","date":"2999-01-01","start_time":"11:00"}]'')'

-- ── 1. Permisos de ejecución ──
SELECT t_assert((SELECT count(*) = 4 AND bool_and(NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('otro_rol', p.oid, 'EXECUTE')
   AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND has_function_privilege('service_role', p.oid, 'EXECUTE') AND p.prosecdef AND p.proconfig = ARRAY['search_path=public'])
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('delete_appointments_batch','validate_and_create_appointment','validate_and_create_appointments_batch','validate_and_update_appointment')),
  'permisos: las 4 sin anon ni PUBLIC; authenticated y service_role las conservan; SECURITY DEFINER con search_path fijo');
SELECT t_assert((SELECT NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('otro_rol', p.oid, 'EXECUTE') AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']
  FROM pg_proc p WHERE p.proname = 'can_manage_appointment'), 'auxiliar: sin anon ni PUBLIC, SECURITY DEFINER con search_path fijo');

-- ── 2. Anónimo ──
SELECT t_as('anon');
SELECT t_create(:cA, :p1, :paA, '11:00') AS a1, t_try(:'batchA') AS a2, t_try(:'upd1') AS a3, t_try(:'del1') AS a4, t_try('can_manage_appointment(''c0000000-0000-0000-0000-00000000000a'', NULL)') AS a5 \gset
SELECT t_as('postgres');
SELECT t_assert(:'a1' LIKE 'ERR 42501: permission denied%', 'anónimo: crear rechazado por permiso');
SELECT t_assert(:'a2' LIKE 'ERR 42501: permission denied%', 'anónimo: crear en lote rechazado por permiso');
SELECT t_assert(:'a3' LIKE 'ERR 42501: permission denied%', 'anónimo: editar rechazado por permiso');
SELECT t_assert(:'a4' LIKE 'ERR 42501: permission denied%', 'anónimo: borrar rechazado por permiso');
SELECT t_assert(:'a5' LIKE 'ERR 42501: permission denied%', 'anónimo: la función auxiliar también rechazada');
SELECT t_assert(t_n() = 3, 'anónimo: nada cambió');

-- ── 3. Rol con permiso pero sin sesión de usuario (p. ej. servidor sin usuario) ──
SELECT t_as('service_role');
SELECT t_create(:cA, :p1, :paA, '11:00') AS a1, t_try(:'batchA') AS a2, t_try(:'upd1') AS a3, t_try(:'del1') AS a4 \gset
SELECT t_as('postgres');
SELECT t_assert(:'a1' LIKE 'ERR 42501: Debes iniciar sesión%' AND :'a2' LIKE 'ERR 42501: Debes iniciar sesión%' AND :'a3' LIKE 'ERR 42501: Debes iniciar sesión%' AND :'a4' LIKE 'ERR 42501: Debes iniciar sesión%' AND t_n() = 3,
  'sin sesión de usuario: las 4 rechazadas antes de leer o escribir');

-- ── 4. Usuario autenticado de OTRA clínica (recepción de B sobre A) ──
SELECT t_as('authenticated', 6);
SELECT t_create(:cA, :p1, :paA, '11:00') AS a1, t_try(:'batchA') AS a2, t_try(:'upd1') AS a3, t_try(:'updX') AS a3x, t_try(:'del1') AS a4,
  t_try('delete_appointments_batch(ARRAY[''99999999-9999-9999-9999-999999999999'']::uuid[])') AS a4x \gset
SELECT t_as('postgres');
SELECT t_assert(:'a1'::jsonb->>'error_code' = 'FORBIDDEN' AND t_n() = 3, 'otra clínica: crear rechazado, no se crea nada');
SELECT t_assert(:'a2' LIKE 'ERR 42501: No tienes permiso para crear%' AND t_n() = 3, 'otra clínica: crear en lote rechazado');
SELECT t_assert(:'a3'::jsonb->>'error_code' = 'NOT_FOUND' AND (SELECT start_time = '09:00' FROM appointments WHERE id = :t1), 'otra clínica: editar rechazado, turno intacto');
SELECT t_assert(:'a3' = :'a3x', 'editar: respuesta idéntica para turno de otra clínica y turno inexistente');
SELECT t_assert(:'a4' LIKE 'ERR 42501: No se encontraron algunos turnos%' AND t_n() = 3, 'otra clínica: borrar rechazado, turno intacto');
SELECT t_assert(:'a4' = :'a4x', 'borrar: respuesta idéntica para turno de otra clínica y turno inexistente');
SELECT t_assert((SELECT count(*) = 0 FROM audit_log), 'los intentos rechazados no dejan filas falsas en la auditoría');

-- ── 5. Usuario sin roles y usuario con rol desactivado ──
SELECT t_as('authenticated', 8);
SELECT t_create(:cA, :p1, :paA, '11:00') AS a1, t_try(:'upd1') AS a3, t_try(:'del1') AS a4 \gset
SELECT t_as('authenticated', 9);
SELECT t_create(:cA, :p1, :paA, '11:00') AS b1, t_try(:'upd1') AS b3, t_try(:'del1') AS b4 \gset
SELECT t_as('postgres');
SELECT t_assert(:'a1'::jsonb->>'error_code' = 'FORBIDDEN' AND :'a3'::jsonb->>'error_code' = 'NOT_FOUND' AND :'a4' LIKE 'ERR 42501%' AND t_n() = 3, 'usuario sin roles: crear, editar y borrar rechazados');
SELECT t_assert(:'b1'::jsonb->>'error_code' = 'FORBIDDEN' AND :'b3'::jsonb->>'error_code' = 'NOT_FOUND' AND :'b4' LIKE 'ERR 42501%' AND t_n() = 3, 'rol desactivado: crear, editar y borrar rechazados');

-- ── 6. Profesional (P1) sobre turnos ajenos de su misma clínica ──
SELECT t_as('authenticated', 3);
SELECT t_create(:cA, :p2, :paA, '11:00') AS a1, t_try(:'upd2') AS a3, t_try(:'del2') AS a4,
  t_try('validate_and_update_appointment(''10000000-0000-0000-0000-000000000001'', ''d0000000-0000-0000-0000-000000000002'')') AS a5,
  t_try('delete_appointments_batch(ARRAY[''10000000-0000-0000-0000-000000000001'',''10000000-0000-0000-0000-000000000002'']::uuid[])') AS a6,
  t_try('validate_and_create_appointments_batch(''[{"clinic_id":"c0000000-0000-0000-0000-00000000000a","practitioner_id":"d0000000-0000-0000-0000-000000000001","patient_id":"a0000000-0000-0000-0000-00000000000a","date":"2999-01-01","start_time":"11:00"},{"clinic_id":"c0000000-0000-0000-0000-00000000000a","practitioner_id":"d0000000-0000-0000-0000-000000000002","patient_id":"a0000000-0000-0000-0000-00000000000a","date":"2999-01-01","start_time":"11:00"}]'')') AS a7 \gset
SELECT t_as('postgres');
SELECT t_assert(:'a1'::jsonb->>'error_code' = 'FORBIDDEN' AND t_n() = 3, 'profesional: crear para otro profesional rechazado');
SELECT t_assert(:'a3'::jsonb->>'error_code' = 'NOT_FOUND' AND (SELECT start_time = '09:00' FROM appointments WHERE id = :t2), 'profesional: editar turno ajeno rechazado');
SELECT t_assert(:'a4' LIKE 'ERR 42501%' AND t_n() = 3, 'profesional: borrar turno ajeno rechazado');
SELECT t_assert(:'a5'::jsonb->>'error_code' = 'FORBIDDEN' AND (SELECT practitioner_id = :p1 FROM appointments WHERE id = :t1), 'profesional: pasar su turno a otro profesional rechazado');
SELECT t_assert(:'a6' LIKE 'ERR 42501%' AND t_n() = 3, 'profesional: lote de borrado con uno propio y uno ajeno, rechazado entero');
SELECT t_assert(:'a7' LIKE 'ERR 42501%' AND t_n() = 3, 'profesional: lote de creación con uno propio y uno ajeno, rechazado entero');

-- ── 7. Flujo legítimo: profesional con lo suyo ──
SELECT t_as('authenticated', 3);
SELECT t_create(:cA, :p1, :paA, '14:00', 2) AS a1 \gset
SELECT t_try(format('validate_and_update_appointment(%L, NULL, NULL, ''15:00'')', :'a1'::jsonb->>'appointment_id')) AS a2 \gset
SELECT t_try(format('validate_and_update_appointment(%L, NULL, NULL, NULL, NULL, ''completed'')', :'a1'::jsonb->>'appointment_id')) AS a2b \gset
SELECT t_as('postgres');
SELECT t_assert((:'a1'::jsonb->>'success')::boolean AND (SELECT created_by = 'e0000000-0000-0000-0000-000000000003' FROM appointments WHERE id = (:'a1'::jsonb->>'appointment_id')::uuid), 'profesional: crea su propio turno (queda quién lo creó)');
SELECT t_assert((SELECT count(*) = 1 FROM patient_clinical_notes WHERE appointment_id = (:'a1'::jsonb->>'appointment_id')::uuid), 'al crear se genera la evolución vacía, como antes');
SELECT t_assert((:'a2'::jsonb->>'success')::boolean AND (:'a2b'::jsonb->>'success')::boolean AND (SELECT start_time = '15:00' AND status = 'completed' FROM appointments WHERE id = (:'a1'::jsonb->>'appointment_id')::uuid), 'profesional: reprograma y cambia el estado de su turno');
SELECT t_assert((SELECT count(*) = 2 FROM audit_log WHERE entity_id = (:'a1'::jsonb->>'appointment_id')::uuid AND action IN ('reschedule','update')), 'la edición queda en auditoría, como antes');
SELECT t_as('authenticated', 3);
SELECT t_try(format('delete_appointments_batch(ARRAY[%L]::uuid[])', :'a1'::jsonb->>'appointment_id')) AS a3 \gset
SELECT t_as('postgres');
SELECT t_assert((:'a3'::jsonb->>'deleted_count')::int = 1 AND t_n() = 3, 'profesional: borra su propio turno');

-- ── 8. Flujo legítimo: recepción, admin, dueño y super_admin ──
SELECT t_as('authenticated', 2);
SELECT t_create(:cA, :p1, :paA, '16:00', 2) AS a1 \gset
SELECT t_try(format('validate_and_update_appointment(%L, ''d0000000-0000-0000-0000-000000000002'', NULL, ''10:00'')', :'a1'::jsonb->>'appointment_id')) AS a2 \gset
SELECT t_try(format('delete_appointments_batch(ARRAY[%L]::uuid[])', :'a1'::jsonb->>'appointment_id')) AS a3 \gset
SELECT t_as('postgres');
SELECT t_assert((:'a1'::jsonb->>'success')::boolean AND (:'a2'::jsonb->>'success')::boolean AND (:'a3'::jsonb->>'deleted_count')::int = 1 AND t_n() = 3, 'recepción: crea, cambia de profesional y horario, y borra en su clínica');
SELECT t_as('authenticated', 1);
SELECT t_create(:cA, :p2, :paA, '08:30', 2) AS a1 \gset
SELECT t_try(format('validate_and_update_appointment(%L, NULL, NULL, ''09:30'')', :'a1'::jsonb->>'appointment_id')) AS a2 \gset
SELECT t_try(format('delete_appointments_batch(ARRAY[%L]::uuid[])', :'a1'::jsonb->>'appointment_id')) AS a3 \gset
SELECT t_as('postgres');
SELECT t_assert((:'a1'::jsonb->>'success')::boolean AND (:'a2'::jsonb->>'success')::boolean AND (:'a3'::jsonb->>'deleted_count')::int = 1 AND t_n() = 3, 'admin de clínica: crea, edita y borra en su clínica');
SELECT t_as('authenticated', 5);
SELECT t_create(:cA, :p1, :paA, '17:00', 2) AS a1, t_create(:cB, :pB, :paB, '17:00', 2) AS ab \gset
SELECT t_try(format('delete_appointments_batch(ARRAY[%L]::uuid[])', :'a1'::jsonb->>'appointment_id')) AS a3 \gset
SELECT t_as('postgres');
SELECT t_assert((:'a1'::jsonb->>'success')::boolean AND (:'a3'::jsonb->>'deleted_count')::int = 1 AND :'ab'::jsonb->>'error_code' = 'FORBIDDEN' AND t_n() = 3, 'dueño: opera en su clínica y no en otra');
SELECT t_as('authenticated', 7);
SELECT t_create(:cB, :pB, :paB, '17:00', 2) AS a1 \gset
SELECT t_try(format('validate_and_update_appointment(%L, NULL, NULL, ''18:00'')', :'a1'::jsonb->>'appointment_id')) AS a2 \gset
SELECT t_try(format('delete_appointments_batch(ARRAY[%L]::uuid[])', :'a1'::jsonb->>'appointment_id')) AS a3 \gset
SELECT t_as('postgres');
SELECT t_assert((:'a1'::jsonb->>'success')::boolean AND (:'a2'::jsonb->>'success')::boolean AND (:'a3'::jsonb->>'deleted_count')::int = 1 AND t_n() = 3, 'super_admin: crea, edita y borra en cualquier clínica');

-- ── 9. Validaciones de siempre siguen iguales (recepción) ──
SELECT t_as('authenticated', 2);
SELECT t_create(:cA, :p2, :paA, '15:00', 2) AS v1, t_create(:cA, :p2, :paA, '09:00', 3) AS v2, t_create(:cA, :p1, :paA, '09:00', -1) AS v3,
  t_try('validate_and_create_appointment(''c0000000-0000-0000-0000-00000000000a'', ''d0000000-0000-0000-0000-000000000001'', NULL, CURRENT_DATE + 1, ''09:00'')') AS v4,
  t_try('validate_and_update_appointment(''10000000-0000-0000-0000-000000000002'', NULL, NULL, ''15:00'')') AS v5,
  t_try('delete_appointments_batch(ARRAY[]::uuid[])') AS v6, t_try('validate_and_create_appointments_batch(''[]'')') AS v7 \gset
SELECT t_as('postgres');
SELECT t_assert(:'v1'::jsonb->>'error_code' = 'OUT_OF_HOURS', 'sigue rechazando fuera del horario vigente');
SELECT t_assert(:'v2'::jsonb->>'error_code' = 'BLOCKED', 'sigue rechazando un día bloqueado');
SELECT t_assert(:'v3'::jsonb->>'error_code' = 'PAST_DATE', 'sigue rechazando fechas pasadas');
SELECT t_assert(:'v4'::jsonb->>'error_code' = 'MISSING_FIELDS', 'sigue avisando campos faltantes');
SELECT t_assert(:'v5'::jsonb->>'error_code' = 'OUT_OF_HOURS', 'editar: sigue rechazando fuera de horario');
SELECT t_assert((:'v6'::jsonb->>'deleted_count')::int = 0 AND :'v7' = '[]' AND t_n() = 3, 'lotes vacíos: responden como antes');

-- ── 10. Lotes (recepción de A) ──
SELECT format('[{"clinic_id":%s,"practitioner_id":%s,"patient_id":%s,"date":"%s","start_time":"13:00"},{"clinic_id":%s,"practitioner_id":%s,"patient_id":%s,"date":"%s","start_time":"13:30"},{"clinic_id":%s,"practitioner_id":%s,"patient_id":%s,"date":"%s","start_time":"09:00"}]',
  to_jsonb(:cA::text), to_jsonb(:p1::text), to_jsonb(:paA::text), CURRENT_DATE + 2, to_jsonb(:cA::text), to_jsonb(:p1::text), to_jsonb(:paA::text), CURRENT_DATE + 2,
  to_jsonb(:cB::text), to_jsonb(:pB::text), to_jsonb(:paB::text), CURRENT_DATE + 2) AS mixto \gset
SELECT (:'mixto'::jsonb - 2)::text AS limpio \gset
SELECT t_as('authenticated', 2);
SELECT t_try(format('validate_and_create_appointments_batch(%L)', :'mixto')) AS m1 \gset
SELECT t_as('postgres');
SELECT t_assert(:'m1' LIKE 'ERR 42501: No tienes permiso para crear uno o más%' AND t_n() = 3, 'lote mixto de creación (2 propios + 1 de otra clínica): rechazado entero, no se crea ninguno');
SELECT t_as('authenticated', 2);
SELECT t_try(format('validate_and_create_appointments_batch(%L)', :'limpio')) AS m2 \gset
SELECT t_as('postgres');
SELECT t_assert((SELECT count(*) = 2 AND bool_and((e->>'success')::boolean) FROM jsonb_array_elements(:'m2'::jsonb) e) AND t_n() = 5, 'lote legítimo de creación: se crean todos');
SELECT string_agg(e->>'appointment_id', ',') AS ids FROM jsonb_array_elements(:'m2'::jsonb) e \gset
SELECT t_as('authenticated', 2);
SELECT t_try(format('delete_appointments_batch(string_to_array(%L, '','')::uuid[])', :'ids' || ',10000000-0000-0000-0000-00000000000b')) AS d1,
       t_try(format('delete_appointments_batch(string_to_array(%L, '','')::uuid[])', :'ids' || ',99999999-9999-9999-9999-999999999999')) AS d2 \gset
SELECT t_as('postgres');
SELECT t_assert(:'d1' LIKE 'ERR 42501%' AND :'d1' = :'d2' AND t_n() = 5, 'lote mixto de borrado (con uno de otra clínica o inexistente): rechazado entero, mismo mensaje, no se borra ninguno');
SELECT t_assert((SELECT count(*) = 0 FROM audit_log WHERE action = 'delete' AND entity_id = ANY(string_to_array(:'ids', ',')::uuid[])), 'el lote rechazado no deja borrados falsos en auditoría');
SELECT t_as('authenticated', 2);
SELECT t_try(format('delete_appointments_batch(string_to_array(%L, '','')::uuid[])', :'ids')) AS d3 \gset
SELECT t_as('postgres');
SELECT t_assert((:'d3'::jsonb->>'deleted_count')::int = 2 AND (:'d3'::jsonb->>'requested_count')::int = 2 AND t_n() = 3, 'lote legítimo de borrado: se borran todos');
SELECT t_assert((SELECT count(*) = 2 FROM audit_log WHERE action = 'delete' AND entity_id = ANY(string_to_array(:'ids', ',')::uuid[]) AND user_id = 'e0000000-0000-0000-0000-000000000002'), 'los borrados legítimos quedan en auditoría con su autor');

-- ── 11. Lista de espera: confirmar sigue creando el turno ──
INSERT INTO waitlist_entries (id, clinic_id, patient_id, practitioner_id) VALUES ('b1000000-0000-0000-0000-000000000001', :cA, :paA, :p1);
SELECT t_as('authenticated', 2);
SELECT t_try('waitlist_create_offer(''b1000000-0000-0000-0000-000000000001'', CURRENT_DATE + 4, ''10:00'', 30, ''f0000000-0000-0000-0000-00000000000a'')') AS o1 \gset
SELECT t_try(format('waitlist_confirm_offer(%L)', :'o1'::jsonb->>'offer_id')) AS o2 \gset
SELECT t_as('postgres');
SELECT t_assert((:'o2'::jsonb->>'success')::boolean AND (SELECT a.date = CURRENT_DATE + 4 AND a.start_time = '10:00' AND a.practitioner_id = :p1 FROM appointments a WHERE a.id = (:'o2'::jsonb->>'appointment_id')::uuid),
  'lista de espera (recepción): confirmar la oferta crea el turno');
SELECT t_assert((SELECT o.status = 'confirmed' AND o.appointment_id IS NOT NULL FROM waitlist_offers o WHERE o.id = (:'o1'::jsonb->>'offer_id')::uuid) AND (SELECT status = 'confirmed' FROM waitlist_entries WHERE id = 'b1000000-0000-0000-0000-000000000001'), 'la oferta y la anotación quedan confirmadas');
UPDATE waitlist_entries SET status = 'removed' WHERE id = 'b1000000-0000-0000-0000-000000000001';
INSERT INTO waitlist_entries (id, clinic_id, patient_id, practitioner_id) VALUES ('b1000000-0000-0000-0000-000000000002', :cA, :paA, :p1);
SELECT t_as('authenticated', 3);
SELECT t_try('waitlist_create_offer(''b1000000-0000-0000-0000-000000000002'', CURRENT_DATE + 5, ''10:00'', 30, ''f0000000-0000-0000-0000-00000000000a'')') AS o1 \gset
SELECT t_try(format('waitlist_confirm_offer(%L)', :'o1'::jsonb->>'offer_id')) AS o2 \gset
SELECT t_as('postgres');
SELECT t_assert((:'o2'::jsonb->>'success')::boolean AND t_n() = 5, 'lista de espera (profesional, su propia lista): confirmar crea el turno');

SELECT t_assert(true, 'TOTAL ' || (SELECT n FROM t_count) || ' comprobaciones');

-- ── 12. La reversión escrita funciona (vuelve al estado anterior) ──
\i :rb
SELECT t_assert((SELECT count(*) = 4 AND bool_and(has_function_privilege('anon', p.oid, 'EXECUTE')) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('delete_appointments_batch','validate_and_create_appointment','validate_and_create_appointments_batch','validate_and_update_appointment'))
  AND NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'can_manage_appointment'), 'reversión: deja las 4 funciones como estaban y quita la auxiliar');
