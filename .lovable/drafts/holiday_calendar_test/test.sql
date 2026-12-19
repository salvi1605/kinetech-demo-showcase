-- Pruebas de la migración 0020. DEMO = clínica «demo» local; OTRA = otra clínica.
\set D 'c0000000-0000-0000-0000-00000000000a'
\set O 'c0000000-0000-0000-0000-00000000000b'
INSERT INTO clinics VALUES (:'D'), (:'O');
-- 1 admin · 2 dueño · 3 recepción · 4 profesional · 5 super_admin · 6 admin de OTRA · 7 con sesión y sin roles · 8 admin con rol inactivo
INSERT INTO users SELECT ('e0000000-0000-0000-0000-00000000000'||g)::uuid, ('00000000-0000-0000-0000-00000000000'||g)::uuid FROM generate_series(1,8) g;
CREATE FUNCTION U(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('e0000000-0000-0000-0000-00000000000'||n)::uuid $$;
INSERT INTO user_roles (user_id, clinic_id, role_id, active) VALUES
 (U(1), :'D', 'admin_clinic', true), (U(2), :'D', 'tenant_owner', true), (U(3), :'D', 'receptionist', true), (U(4), :'D', 'health_pro', true),
 (U(5), NULL, 'super_admin', true), (U(6), :'O', 'admin_clinic', true), (U(8), :'D', 'admin_clinic', false);
CREATE TABLE seed AS SELECT * FROM holiday_calendar WITH NO DATA;
INSERT INTO seed (id, clinic_id, country_code, date, name) VALUES
 ('a0000000-0000-0000-0000-000000000001', NULL, 'AR', '2027-01-01', 'Global'),
 ('a0000000-0000-0000-0000-000000000002', :'D', 'AR', '2027-05-01', 'Demo'),
 ('a0000000-0000-0000-0000-000000000003', :'O', 'AR', '2027-07-09', 'Otra');
CREATE FUNCTION t_reset() RETURNS void LANGUAGE sql AS $$ DELETE FROM holiday_calendar; INSERT INTO holiday_calendar SELECT * FROM seed $$;
SELECT t_reset();
CREATE FUNCTION t_same() RETURNS boolean LANGUAGE sql AS $$
  SELECT NOT EXISTS ((SELECT id, clinic_id, date, name FROM holiday_calendar EXCEPT SELECT id, clinic_id, date, name FROM seed) UNION ALL (SELECT id, clinic_id, date, name FROM seed EXCEPT SELECT id, clinic_id, date, name FROM holiday_calendar)) $$;
CREATE TABLE t_count (n int); INSERT INTO t_count VALUES (0);
CREATE FUNCTION t_assert(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FALLO: %', label; END IF; UPDATE t_count SET n = n + 1; RAISE NOTICE 'ok: %', label; END $$;
CREATE FUNCTION t_as(r text, n int DEFAULT 0) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', CASE WHEN n = 0 THEN '' ELSE '00000000-0000-0000-0000-00000000000'||n END, false), set_config('role', r, false) $$;
-- Ejecuta una sentencia y devuelve cuántas filas afectó o leyó, o 'ERR <código>' si la base la rechaza.
CREATE FUNCTION t_exec(q text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n bigint; BEGIN EXECUTE q; GET DIAGNOSTICS n = ROW_COUNT; RETURN n::text;
EXCEPTION WHEN OTHERS THEN RETURN 'ERR ' || SQLSTATE; END $$;
GRANT EXECUTE ON FUNCTION t_as(text,int), t_exec(text) TO PUBLIC;
\set ins 'INSERT INTO holiday_calendar (clinic_id, country_code, date, name) VALUES '
\set insG 'INSERT INTO holiday_calendar (clinic_id, country_code, date, name) VALUES (NULL, ''AR'', ''2027-12-25'', ''x'')'
\set updG 'UPDATE holiday_calendar SET name = ''x'' WHERE clinic_id IS NULL'
\set delG 'DELETE FROM holiday_calendar WHERE clinic_id IS NULL'
\set sel 'SELECT 1 FROM holiday_calendar'
SELECT :'ins' || format('(%L, ''AR'', ''2027-12-25'', ''x'')', :'D') AS insd, format('UPDATE holiday_calendar SET name = ''x'' WHERE clinic_id = %L', :'D') AS updd, format('DELETE FROM holiday_calendar WHERE clinic_id = %L', :'D') AS deld,
       :'ins' || format('(%L, ''AR'', ''2027-12-25'', ''x'')', :'O') AS inso, format('UPDATE holiday_calendar SET name = ''x'' WHERE clinic_id = %L', :'O') AS updo, format('DELETE FROM holiday_calendar WHERE clinic_id = %L', :'O') AS delo \gset

-- ── ANTES de la migración: el hueco existe ──
SELECT t_as('anon');
SELECT t_exec(:'insG') AS h1, t_exec(:'updG') AS h2, t_exec(:'delG') AS h3 \gset
SELECT t_as('postgres');
SELECT t_assert(:'h1' = '1' AND :'h2' = '2' AND :'h3' = '2', 'ANTES: sin sesión se crea, edita y borra un feriado global (hueco reproducido)');
SELECT t_reset();

\i :mig

-- ── 1. Estructura ──
SELECT t_assert((SELECT count(*) = 4 AND bool_and(roles = '{authenticated}') FROM pg_policies WHERE tablename = 'holiday_calendar'), '4 políticas, todas solo para usuarios con sesión');
SELECT t_assert(NOT has_table_privilege('anon', 'holiday_calendar', 'SELECT') AND NOT has_table_privilege('anon', 'holiday_calendar', 'INSERT') AND NOT has_table_privilege('anon', 'holiday_calendar', 'UPDATE') AND NOT has_table_privilege('anon', 'holiday_calendar', 'DELETE') AND NOT has_table_privilege('anon', 'holiday_calendar', 'TRUNCATE'), 'anónimos: sin ningún permiso de tabla');
SELECT t_assert(has_table_privilege('authenticated', 'holiday_calendar', 'SELECT,INSERT,UPDATE,DELETE') AND has_table_privilege('service_role', 'holiday_calendar', 'SELECT,INSERT,UPDATE,DELETE'), 'usuarios con sesión y servidor: permisos de tabla sin cambio');

-- ── 2. Sin sesión ──
SELECT t_as('anon');
SELECT t_exec(:'insG') AS a1, t_exec(:'updG') AS a2, t_exec(:'delG') AS a3, t_exec(:'insd') AS a4, t_exec(:'updd') AS a5, t_exec(:'deld') AS a6, t_exec(:'sel') AS a7 \gset
SELECT t_as('postgres');
SELECT t_assert(:'a1' = 'ERR 42501' AND :'a2' = 'ERR 42501' AND :'a3' = 'ERR 42501' AND t_same(), 'sin sesión: crear, editar y borrar feriado global rechazado');
SELECT t_assert(:'a4' = 'ERR 42501' AND :'a5' = 'ERR 42501' AND :'a6' = 'ERR 42501' AND t_same(), 'sin sesión: crear, editar y borrar feriado de clínica rechazado');
SELECT t_assert(:'a7' = 'ERR 42501', 'sin sesión: no se lee ningún feriado');

-- ── 3. Admin de demo ──
SELECT t_as('authenticated', 1);
SELECT t_exec(:'sel') AS b0, t_exec(:'insG') AS b1, t_exec(:'updG') AS b2, t_exec(:'delG') AS b3, t_exec(:'inso') AS b4, t_exec(:'updo') AS b5, t_exec(:'delo') AS b6,
       t_exec(format('UPDATE holiday_calendar SET clinic_id = NULL WHERE clinic_id = %L', :'D')) AS b7, t_exec(format('UPDATE holiday_calendar SET clinic_id = %L WHERE clinic_id = %L', :'O', :'D')) AS b8 \gset
SELECT t_as('postgres');
SELECT t_assert(:'b0' = '2', 'admin: lee el feriado global y el de su clínica, no el de otra');
SELECT t_assert(:'b1' = 'ERR 42501' AND :'b2' = '0' AND :'b3' = '0' AND t_same(), 'admin: no crea, edita ni borra un feriado global');
SELECT t_assert(:'b4' = 'ERR 42501' AND :'b5' = '0' AND :'b6' = '0' AND t_same(), 'admin: no toca feriados de otra clínica');
SELECT t_assert(:'b7' = 'ERR 42501' AND :'b8' = 'ERR 42501' AND t_same(), 'admin: no convierte un feriado suyo en global ni lo pasa a otra clínica');
SELECT t_as('authenticated', 1);
SELECT t_exec(:'insd') AS c1 \gset
SELECT t_exec(:'updd') AS c2 \gset
SELECT t_exec(:'deld') AS c3 \gset
SELECT t_as('postgres');
SELECT t_assert(:'c1' = '1' AND :'c2' = '2' AND :'c3' = '2', 'admin: crea, edita y borra los feriados de su clínica como hoy');
SELECT t_reset();
SELECT t_as('authenticated', 2);
SELECT t_exec(:'insd') AS d1, t_exec(:'insG') AS d2, t_exec(:'delG') AS d3 \gset
SELECT t_exec(:'deld') AS d4 \gset
SELECT t_as('postgres');
SELECT t_assert(:'d1' = '1' AND :'d4' = '2' AND :'d2' = 'ERR 42501' AND :'d3' = '0', 'dueño: gestiona los de su clínica, no los globales');
SELECT t_reset();

-- ── 4. Recepción y profesional ──
SELECT t_as('authenticated', 3);
SELECT t_exec(:'sel') AS e0, t_exec(:'insd') AS e1, t_exec(:'updd') AS e2, t_exec(:'deld') AS e3, t_exec(:'insG') AS e4, t_exec(:'updG') AS e5, t_exec(:'delG') AS e6 \gset
SELECT t_as('authenticated', 4);
SELECT t_exec(:'sel') AS f0, t_exec(:'insd') AS f1, t_exec(:'updd') AS f2, t_exec(:'deld') AS f3, t_exec(:'insG') AS f4, t_exec(:'updG') AS f5, t_exec(:'delG') AS f6 \gset
SELECT t_as('postgres');
SELECT t_assert(:'e0' = '2' AND :'f0' = '2', 'recepción y profesional: leen el global y los de su clínica como hoy');
SELECT t_assert(:'e1' = 'ERR 42501' AND :'e2' = '0' AND :'e3' = '0' AND :'e4' = 'ERR 42501' AND :'e5' = '0' AND :'e6' = '0' AND t_same(), 'recepción: no escribe ningún feriado');
SELECT t_assert(:'f1' = 'ERR 42501' AND :'f2' = '0' AND :'f3' = '0' AND :'f4' = 'ERR 42501' AND :'f5' = '0' AND :'f6' = '0' AND t_same(), 'profesional: no escribe ningún feriado');

-- ── 5. Otras cuentas con sesión ──
SELECT t_as('authenticated', 6);
SELECT t_exec(:'sel') AS g0, t_exec(:'insd') AS g1, t_exec(:'updd') AS g2, t_exec(:'deld') AS g3, t_exec(:'insG') AS g4 \gset
SELECT t_as('authenticated', 8);
SELECT t_exec(:'insd') AS g5, t_exec(:'deld') AS g6, t_exec(:'delG') AS g7 \gset
SELECT t_as('authenticated', 7);
SELECT t_exec(:'insd') AS g8, t_exec(:'insG') AS g9, t_exec(:'delG') AS g10 \gset
SELECT t_as('postgres');
SELECT t_assert(:'g0' = '2' AND :'g1' = 'ERR 42501' AND :'g2' = '0' AND :'g3' = '0' AND :'g4' = 'ERR 42501' AND t_same(), 'admin de otra clínica: no ve ni toca los feriados de demo ni los globales');
SELECT t_assert(:'g5' = 'ERR 42501' AND :'g6' = '0' AND :'g7' = '0' AND :'g8' = 'ERR 42501' AND :'g9' = 'ERR 42501' AND :'g10' = '0' AND t_same(), 'admin con rol inactivo y cuenta sin roles: no escriben nada');

-- ── 6. Super_admin ──
SELECT t_as('authenticated', 5);
SELECT t_exec(:'sel') AS s0, t_exec(:'insG') AS s1, t_exec(:'insd') AS s2, t_exec(:'inso') AS s3 \gset
SELECT t_exec(:'updG') AS s4, t_exec(:'updd') AS s5 \gset
SELECT t_exec(:'delG') AS s6, t_exec(:'deld') AS s7, t_exec(:'delo') AS s8 \gset
SELECT t_as('postgres');
SELECT t_assert(:'s0' = '3' AND :'s1' = '1' AND :'s4' = '2' AND :'s6' = '2', 'super_admin: lee todo y crea, edita y borra feriados globales');
SELECT t_assert(:'s2' = '1' AND :'s3' = '1' AND :'s5' = '2' AND :'s7' = '2' AND :'s8' = '2', 'super_admin: crea, edita y borra feriados de cualquier clínica');
SELECT t_reset();

SELECT t_assert(true, 'TOTAL ' || (SELECT n FROM t_count) || ' comprobaciones');

-- ── 7. La reversión escrita funciona ──
\i :rb
SELECT t_as('anon');
SELECT t_exec(:'insG') AS r1 \gset
SELECT t_as('postgres');
SELECT t_assert(:'r1' = '1' AND (SELECT count(*) = 2 FROM pg_policies WHERE tablename = 'holiday_calendar'), 'reversión: vuelve a las dos políticas y permisos anteriores');
