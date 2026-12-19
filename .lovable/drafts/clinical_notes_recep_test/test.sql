-- Pruebas de la migración 0022. Clínicas: demo y otra.
-- 1 admin · 2 dueño · 3 recepción · 4 profesional A (paciente pA) · 5 super_admin · 6 recepción de otra · 7 recepción + profesional B (paciente pB)
INSERT INTO users SELECT ('e0000000-0000-0000-0000-00000000000'||g)::uuid, ('00000000-0000-0000-0000-00000000000'||g)::uuid FROM generate_series(1,7) g;
CREATE FUNCTION U(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('e0000000-0000-0000-0000-00000000000'||n)::uuid $$;
INSERT INTO user_roles VALUES (U(1),'demo','admin_clinic',true), (U(2),'demo','tenant_owner',true), (U(3),'demo','receptionist',true), (U(4),'demo','health_pro',true),
  (U(5),NULL,'super_admin',true), (U(6),'otra','receptionist',true), (U(7),'demo','receptionist',true), (U(7),'demo','health_pro',true);
INSERT INTO practitioners VALUES ('b0000000-0000-0000-0000-00000000000a','demo',U(4),true), ('b0000000-0000-0000-0000-00000000000b','demo',U(7),true), ('b0000000-0000-0000-0000-00000000000c','otra',NULL,true);
INSERT INTO appointments (id, clinic_id, patient_id, practitioner_id) VALUES
  ('a0000000-0000-0000-0000-000000000001','demo','pA','b0000000-0000-0000-0000-00000000000a'), ('a0000000-0000-0000-0000-000000000002','demo','pB','b0000000-0000-0000-0000-00000000000b'),
  ('a0000000-0000-0000-0000-000000000003','otra','pO','b0000000-0000-0000-0000-00000000000c');
CREATE TABLE seed_n AS SELECT * FROM patient_clinical_notes WITH NO DATA; CREATE TABLE seed_v AS SELECT * FROM clinical_note_versions WITH NO DATA;
INSERT INTO seed_n (id, patient_id, clinic_id, appointment_id, note_type, body) VALUES
  ('d0000000-0000-0000-0000-000000000001','pA','demo','a0000000-0000-0000-0000-000000000001','evolution','evolución de pA'),
  ('d0000000-0000-0000-0000-000000000002','pB','demo','a0000000-0000-0000-0000-000000000002','evolution','evolución de pB'),
  ('d0000000-0000-0000-0000-000000000003','pO','otra','a0000000-0000-0000-0000-000000000003','evolution','evolución de otra clínica');
INSERT INTO seed_v (id, note_id, body) SELECT gen_random_uuid(), id, 'versión anterior de ' || patient_id FROM seed_n;
CREATE FUNCTION t_reset() RETURNS void LANGUAGE sql AS $$ DELETE FROM patient_clinical_notes; INSERT INTO patient_clinical_notes SELECT * FROM seed_n; INSERT INTO clinical_note_versions SELECT * FROM seed_v $$;
SELECT t_reset();
CREATE FUNCTION t_same() RETURNS boolean LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM patient_clinical_notes) = 3 AND (SELECT count(*) FROM clinical_note_versions) = 3
     AND NOT EXISTS (SELECT id, body FROM patient_clinical_notes EXCEPT SELECT id, body FROM seed_n) $$;
CREATE TABLE t_count (n int); INSERT INTO t_count VALUES (0);
CREATE FUNCTION t_assert(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FALLO: %', label; END IF; UPDATE t_count SET n = n + 1; RAISE NOTICE 'ok: %', label; END $$;
CREATE FUNCTION t_as(r text, n int DEFAULT 0) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', CASE WHEN n = 0 THEN '' ELSE '00000000-0000-0000-0000-00000000000'||n END, false), set_config('role', r, false) $$;
CREATE FUNCTION t_exec(q text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n bigint; BEGIN EXECUTE q; GET DIAGNOSTICS n = ROW_COUNT; RETURN n::text;
EXCEPTION WHEN OTHERS THEN RETURN 'ERR ' || SQLSTATE; END $$;
-- Lo que ve quien llama: pacientes de las evoluciones y de las versiones, ordenados.
CREATE FUNCTION t_see() RETURNS text LANGUAGE sql AS $$
  SELECT coalesce((SELECT string_agg(patient_id, ',' ORDER BY patient_id) FROM patient_clinical_notes), '-') || ' | ' ||
         coalesce((SELECT string_agg(replace(body, 'versión anterior de ', ''), ',' ORDER BY body) FROM clinical_note_versions), '-') $$;
GRANT EXECUTE ON FUNCTION t_as(text,int), t_exec(text), t_see(), U(int) TO PUBLIC;
SET client_min_messages = notice;
\set updA 'UPDATE patient_clinical_notes SET body = ''x'' WHERE patient_id = ''pA'''
\set updB 'UPDATE patient_clinical_notes SET body = ''x'' WHERE patient_id = ''pB'''
\set delA 'DELETE FROM patient_clinical_notes WHERE patient_id = ''pA'''
\set insA 'INSERT INTO patient_clinical_notes (patient_id, clinic_id, note_type, body) VALUES (''pA'', ''demo'', ''snapshot'', ''nueva'')'
\set insB 'INSERT INTO patient_clinical_notes (patient_id, clinic_id, note_type, body) VALUES (''pB'', ''demo'', ''snapshot'', ''nueva'')'
\set insVA 'INSERT INTO clinical_note_versions (note_id, body) VALUES (''d0000000-0000-0000-0000-000000000001'', ''v'')'
\set insVB 'INSERT INTO clinical_note_versions (note_id, body) VALUES (''d0000000-0000-0000-0000-000000000002'', ''v'')'
-- Lo que hace hoy la app publicada cuando recepción abre un turno: intenta crear la evolución vacía «faltante».
\set stub 'INSERT INTO patient_clinical_notes (patient_id, clinic_id, appointment_id, note_type, body) VALUES (''pA'', ''demo'', ''a0000000-0000-0000-0000-000000000001'', ''evolution'', '''') ON CONFLICT (appointment_id, note_type) WHERE appointment_id IS NOT NULL DO NOTHING'

-- ── ANTES de la migración: el hueco existe ──
SELECT t_as('authenticated', 3); SELECT t_see() AS h1 \gset
SELECT t_as('authenticated', 4); SELECT t_see() AS h4 \gset
SELECT t_as('authenticated', 1); SELECT t_see() AS h5 \gset
SELECT t_as('postgres');
SELECT t_assert(:'h1' = 'pA,pB | -', 'ANTES: recepción lee el texto de todas las evoluciones de su clínica (hueco reproducido); no lee versiones');
\set antes_pro :h4
\set antes_admin :h5

\i :mig

-- ── 1. Estructura ──
SELECT t_assert((SELECT count(*) = 4 FROM pg_policies WHERE tablename = 'patient_clinical_notes') AND (SELECT count(*) = 3 FROM pg_policies WHERE tablename = 'clinical_note_versions')
  AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename IN ('patient_clinical_notes', 'clinical_note_versions') AND (coalesce(qual, '') || coalesce(with_check, '')) ILIKE '%is_receptionist%'),
  'se quitó solo la política de recepción; no queda ninguna regla de historias ni de versiones que mencione a recepción');

-- ── 2. Recepción ──
SELECT t_as('authenticated', 3);
SELECT t_see() AS r1, t_exec(:'updA') AS r2, t_exec(:'delA') AS r3, t_exec(:'insA') AS r4, t_exec(:'insVA') AS r5, t_exec('SELECT 1 FROM appointments') AS r6 \gset
SELECT t_as('authenticated', 6); SELECT t_see() AS r7 \gset
SELECT t_as('postgres');
SELECT t_assert(:'r1' = '- | -' AND :'r7' = '- | -', 'recepción: no lee ninguna evolución ni ninguna versión');
SELECT t_assert(:'r2' = '0' AND :'r3' = '0' AND :'r4' = 'ERR 42501' AND :'r5' = 'ERR 42501' AND t_same(), 'recepción: tampoco escribe evoluciones ni versiones (igual que antes)');
SELECT t_assert(:'r6' = '2', 'recepción: sigue leyendo los turnos de su clínica');
SELECT t_as('authenticated', 3); SELECT t_exec(:'stub') AS r8 \gset
SELECT t_as('postgres');
SELECT t_assert(:'r8' = 'ERR 42501' AND t_same(), 'AVISO: el intento de la app publicada de crear la evolución «faltante» como recepción ahora da error (por eso hace falta el cambio en la app)');

-- ── 3. Profesional ──
SELECT t_as('authenticated', 4);
SELECT t_see() AS p1, t_exec(:'updB') AS p2, t_exec(:'insB') AS p3, t_exec(:'insVB') AS p4 \gset
SELECT t_as('postgres');
SELECT t_assert(:'p1' = :'antes_pro' AND :'p1' = 'pA | pA', 'profesional: lee las evoluciones y versiones de sus pacientes, igual que antes, y no las de pacientes ajenos');
SELECT t_assert(:'p2' = '0' AND :'p3' = 'ERR 42501' AND :'p4' = 'ERR 42501' AND t_same(), 'profesional: no escribe en historias de pacientes ajenos');
SELECT t_as('authenticated', 4);
SELECT t_exec(:'updA') AS p5, t_exec(:'insA') AS p6, t_exec(:'insVA') AS p7 \gset
SELECT t_as('postgres');
SELECT t_assert(:'p5' = '1' AND :'p6' = '1' AND :'p7' = '1', 'profesional: edita la evolución, agrega nota y guarda versión de su paciente como hoy');
SELECT t_reset();
SELECT t_as('authenticated', 7); SELECT t_see() AS p8 \gset
SELECT t_as('postgres');
SELECT t_assert(:'p8' = 'pB | pB', 'cuenta con recepción y profesional a la vez: conserva solo lo que le da su rol de profesional');

-- ── 4. Admin, dueño y super_admin ──
SELECT t_as('authenticated', 1);
SELECT t_see() AS a1, t_exec(:'updA') AS a2, t_exec(:'insB') AS a3, t_exec(:'insVB') AS a4 \gset
SELECT t_exec(:'delA') AS a5 \gset
SELECT t_as('postgres');
SELECT t_assert(:'a1' = :'antes_admin' AND :'a1' = 'pA,pB | pA,pB' AND :'a2' = '1' AND :'a3' = '1' AND :'a4' = '1' AND :'a5' = '1', 'admin: lee, edita, crea y borra historias y versiones de su clínica como hoy; no ve las de otra');
SELECT t_reset();
SELECT t_as('authenticated', 2); SELECT t_see() AS o1, t_exec(:'updB') AS o2 \gset
SELECT t_as('authenticated', 5); SELECT t_see() AS s1 \gset
SELECT t_as('postgres');
SELECT t_assert(:'o1' = 'pA,pB | pA,pB' AND :'o2' = '1', 'dueño: acceso completo en su clínica como hoy');
SELECT t_assert(:'s1' = 'pA,pB,pO | pA,pB,pO', 'super_admin: acceso a todas las clínicas como hoy');
SELECT t_reset();

-- ── 5. Sin sesión ──
SELECT t_as('anon');
SELECT t_see() AS n1, t_exec(:'updA') AS n2, t_exec(:'delA') AS n3, t_exec(:'insA') AS n4, t_exec(:'insVA') AS n5 \gset
SELECT t_as('postgres');
SELECT t_assert(:'n1' = '- | -' AND :'n2' = '0' AND :'n3' = '0' AND :'n4' = 'ERR 42501' AND :'n5' = 'ERR 42501' AND t_same(), 'sin sesión: no lee ni escribe nada');

SELECT t_assert(true, 'TOTAL ' || (SELECT n FROM t_count) || ' comprobaciones');

-- ── 6. La reversión escrita funciona (y reabre el acceso) ──
\i :rb
SELECT t_as('authenticated', 3); SELECT t_see() AS z1 \gset
SELECT t_as('postgres');
SELECT t_assert(:'z1' = 'pA,pB | -', 'reversión: recrea la política y recepción vuelve a leer las evoluciones');
