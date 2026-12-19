-- Pruebas de la migración 0019. DEMO = clínica «demo» local; OTRA = otra clínica.
\set DEMO '''c0000000-0000-0000-0000-00000000000a'''
\set OTRA '''c0000000-0000-0000-0000-00000000000b'''
INSERT INTO clinics VALUES (:DEMO), (:OTRA);
-- usuarios: sesión 0000…0N, perfil e000…0N
-- 1 admin · 2 dueño · 3 recepción · 4 profesional · 5 super_admin · 6 dueño de OTRA · 7 sin roles · 8 recepción de OTRA · 9 ex super_admin (rol inactivo)
INSERT INTO users SELECT ('e0000000-0000-0000-0000-00000000000'||g)::uuid, ('00000000-0000-0000-0000-00000000000'||g)::uuid FROM generate_series(1,9) g;
CREATE FUNCTION U(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('e0000000-0000-0000-0000-00000000000'||n)::uuid $$;
GRANT EXECUTE ON FUNCTION U(int) TO PUBLIC;
CREATE TABLE seed (user_id uuid, clinic_id uuid, role_id text, active boolean);
INSERT INTO seed VALUES
 (U(1), :DEMO, 'admin_clinic', true), (U(2), :DEMO, 'tenant_owner', true), (U(3), :DEMO, 'receptionist', true), (U(4), :DEMO, 'health_pro', true),
 (U(5), NULL, 'super_admin', true), (U(5), :DEMO, 'tenant_owner', true), (U(5), :DEMO, 'receptionist', true), (U(5), :OTRA, 'tenant_owner', true),
 (U(6), :OTRA, 'tenant_owner', true), (U(8), :OTRA, 'receptionist', true),
 (U(9), NULL, 'super_admin', false), (U(9), :DEMO, 'receptionist', true);
CREATE FUNCTION t_reset() RETURNS void LANGUAGE sql AS $$ DELETE FROM user_roles; INSERT INTO user_roles (user_id, clinic_id, role_id, active) SELECT * FROM seed $$;
SELECT t_reset();
CREATE FUNCTION t_same() RETURNS boolean LANGUAGE sql AS $$
  SELECT NOT EXISTS ((SELECT user_id, clinic_id, role_id, active FROM user_roles EXCEPT SELECT * FROM seed) UNION ALL (SELECT * FROM seed EXCEPT SELECT user_id, clinic_id, role_id, active FROM user_roles)) $$;
CREATE TABLE t_count (n int); INSERT INTO t_count VALUES (0);
CREATE FUNCTION t_assert(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FALLO: %', label; END IF; UPDATE t_count SET n = n + 1; RAISE NOTICE 'ok: %', label; END $$;
CREATE FUNCTION t_as(r text, n int DEFAULT 0) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', CASE WHEN n = 0 THEN '' ELSE '00000000-0000-0000-0000-00000000000'||n END, false), set_config('role', r, false) $$;
-- Ejecuta una escritura y devuelve cuántas filas afectó, o 'ERR <código>' si la base la rechaza.
CREATE FUNCTION t_exec(q text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n bigint; BEGIN EXECUTE q; GET DIAGNOSTICS n = ROW_COUNT; RETURN n::text;
EXCEPTION WHEN OTHERS THEN RETURN 'ERR ' || SQLSTATE; END $$;
GRANT EXECUTE ON FUNCTION t_as(text,int), t_exec(text) TO PUBLIC;
\set ins 'INSERT INTO user_roles (user_id, clinic_id, role_id, active) VALUES '
\set D 'c0000000-0000-0000-0000-00000000000a'
\set O 'c0000000-0000-0000-0000-00000000000b'

-- ── ANTES de la migración: el hueco existe ──
SELECT t_as('authenticated', 1);
SELECT t_exec(:'ins' || format('(U(1), %L, ''tenant_owner'', true)', :'D')) AS h1,
       t_exec(format('DELETE FROM user_roles WHERE user_id = U(5) AND clinic_id = %L', :'D')) AS h2,
       t_exec(:'ins' || format('(U(6), %L, ''receptionist'', true)', :'D')) AS h3 \gset
SELECT t_as('postgres');
SELECT t_assert(:'h1' = '1' AND :'h2' = '2' AND :'h3' = '1', 'ANTES: un admin se da el rol de dueño, borra los roles de un super_admin y suma a un dueño ajeno (hueco reproducido)');
SELECT t_reset();

\i :mig

-- ── 1. Permisos de las funciones auxiliares ──
SELECT t_assert((SELECT count(*) = 4 AND bool_and(NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND p.proconfig = ARRAY['search_path=public'])
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('clinic_role_level','caller_admin_level','can_write_user_role','can_add_user_role')), 'auxiliares: nunca ejecutables por anónimos, search_path fijo');
SELECT t_assert((SELECT count(*) = 5 FROM pg_policies WHERE tablename = 'user_roles'), 'siguen siendo 5 políticas en la tabla de roles');

-- ── 2. Admin: darse el rol de dueño ──
SELECT t_as('authenticated', 1);
SELECT t_exec(:'ins' || format('(U(1), %L, ''tenant_owner'', true)', :'D')) AS a1,
       t_exec(format('UPDATE user_roles SET role_id = ''tenant_owner'' WHERE user_id = U(1) AND clinic_id = %L', :'D')) AS a2,
       t_exec(:'ins' || '(U(1), NULL, ''super_admin'', true)') AS a3,
       t_exec(:'ins' || format('(U(3), %L, ''tenant_owner'', true)', :'D')) AS a4 \gset
SELECT t_as('postgres');
SELECT t_assert(:'a1' = 'ERR 42501' AND t_same(), 'admin se da el rol de dueño por inserción directa: rechazado, sin fila creada');
SELECT t_assert(:'a2' = 'ERR 42501' AND t_same(), 'admin convierte su propio rol en dueño: rechazado');
SELECT t_assert(:'a3' = 'ERR 42501' AND t_same(), 'admin se da super_admin: rechazado');
SELECT t_assert(:'a4' = 'ERR 42501' AND t_same(), 'admin asigna dueño a otro: rechazado');

-- ── 3. Admin sobre un dueño y sobre un super_admin ──
SELECT t_as('authenticated', 1);
SELECT t_exec(format('UPDATE user_roles SET active = false WHERE user_id = U(2) AND clinic_id = %L', :'D')) AS b1,
       t_exec(format('DELETE FROM user_roles WHERE user_id = U(2) AND clinic_id = %L', :'D')) AS b2,
       t_exec(format('UPDATE user_roles SET active = false WHERE user_id = U(5) AND clinic_id = %L', :'D')) AS b3,
       t_exec(format('DELETE FROM user_roles WHERE user_id = U(5) AND clinic_id = %L', :'D')) AS b4,
       t_exec('DELETE FROM user_roles WHERE user_id = U(5)') AS b5,
       t_exec(format('DELETE FROM user_roles WHERE user_id = U(9) AND clinic_id = %L', :'D')) AS b6,
       t_exec(format('UPDATE user_roles SET role_id = ''receptionist'' WHERE user_id = U(2) AND clinic_id = %L', :'D')) AS b7 \gset
SELECT t_as('postgres');
SELECT t_assert(:'b1' = '0' AND :'b2' = '0' AND :'b7' = '0' AND t_same(), 'admin desactiva, quita o degrada a un dueño: 0 filas, roles intactos');
SELECT t_assert(:'b3' = '0' AND :'b4' = '0' AND :'b5' = '0' AND t_same(), 'admin desactiva o quita roles de un super_admin (incluido su rol de recepción): 0 filas, roles intactos');
SELECT t_assert(:'b6' = '0' AND t_same(), 'super_admin con el rol inactivo sigue fuera de alcance');

-- ── 4. Dueño sobre un super_admin ──
SELECT t_as('authenticated', 2);
SELECT t_exec(format('UPDATE user_roles SET active = false WHERE user_id = U(5) AND clinic_id = %L', :'D')) AS c1,
       t_exec(format('DELETE FROM user_roles WHERE user_id = U(5) AND clinic_id = %L', :'D')) AS c2,
       t_exec(:'ins' || '(U(2), NULL, ''super_admin'', true)') AS c3 \gset
SELECT t_as('postgres');
SELECT t_assert(:'c1' = '0' AND :'c2' = '0' AND :'c3' = 'ERR 42501' AND t_same(), 'dueño sobre un super_admin o dándose super_admin: rechazado, roles intactos');

-- ── 5. Sumar a la clínica a un usuario existente ──
SELECT t_as('authenticated', 1);
SELECT t_exec(:'ins' || format('(U(5), %L, ''health_pro'', true)', :'D')) AS d1,
       t_exec(:'ins' || format('(U(6), %L, ''receptionist'', true)', :'D')) AS d2,
       t_exec(:'ins' || format('(U(8), %L, ''receptionist'', true)', :'D')) AS d3,
       t_exec(:'ins' || format('(U(3), %L, ''receptionist'', true)', :'O')) AS d4,
       t_exec(format('UPDATE user_roles SET user_id = U(6) WHERE user_id = U(3) AND clinic_id = %L', :'D')) AS d5 \gset
SELECT t_as('postgres');
SELECT t_assert(:'d1' = 'ERR 42501' AND t_same(), 'admin suma un rol a un super_admin: rechazado');
SELECT t_assert(:'d2' = 'ERR 42501' AND t_same(), 'admin suma a su clínica a un dueño de otra clínica: rechazado');
SELECT t_assert(:'d3' = 'ERR 42501' AND t_same(), 'admin suma a su clínica a alguien con roles en otra clínica: rechazado');
SELECT t_assert(:'d4' = 'ERR 42501' AND t_same(), 'admin escribe roles en una clínica que no administra: rechazado');
SELECT t_assert(:'d5' = 'ERR 42501' AND t_same(), 'admin reasigna una fila a un usuario ajeno: rechazado');
SELECT t_as('authenticated', 1);
SELECT t_exec(:'ins' || format('(U(7), %L, ''receptionist'', true)', :'D')) AS d6 \gset
SELECT t_as('postgres');
SELECT t_assert(:'d6' = '1', 'admin suma a un usuario sin roles (dentro de su alcance): funciona, igual que create-user');
SELECT t_reset();

-- ── 6. Flujo legítimo: admin y dueño con su equipo ──
SELECT t_as('authenticated', 1);
SELECT t_exec(format('UPDATE user_roles SET active = false WHERE user_id = U(3) AND clinic_id = %L', :'D')) AS e1 \gset
SELECT t_exec(format('UPDATE user_roles SET active = true WHERE user_id = U(3) AND clinic_id = %L', :'D')) AS e2,
       t_exec(:'ins' || format('(U(3), %L, ''health_pro'', true), (U(3), %L, ''admin_clinic'', true)', :'D', :'D')) AS e3 \gset
SELECT t_exec(format('DELETE FROM user_roles WHERE user_id = U(3) AND clinic_id = %L', :'D')) AS e4,
       t_exec(format('DELETE FROM user_roles WHERE user_id = U(4) AND clinic_id = %L', :'D')) AS e5 \gset
SELECT (SELECT count(*) FROM user_roles) AS vis \gset
SELECT t_as('postgres');
SELECT t_assert(:'e1' = '1' AND :'e2' = '1', 'admin desactiva y reactiva a su recepción: funciona como hoy');
SELECT t_assert(:'e3' = '2', 'admin suma a su recepción los roles de profesional y admin (su mismo nivel): funciona');
SELECT t_assert(:'e4' = '3' AND :'e5' = '1' AND (SELECT count(*) = 0 FROM user_roles WHERE user_id IN (U(3), U(4))), 'admin quita de su clínica a recepción y a un profesional: funciona como hoy');
SELECT t_assert(:vis = 5, 'la lectura no cambió: el admin sigue viendo solo los roles de su clínica');
SELECT t_reset();
SELECT t_as('authenticated', 2);
SELECT t_exec(format('UPDATE user_roles SET active = false WHERE user_id = U(1) AND clinic_id = %L', :'D')) AS f1,
       t_exec(:'ins' || format('(U(3), %L, ''tenant_owner'', true)', :'D')) AS f2 \gset
SELECT t_exec(format('DELETE FROM user_roles WHERE user_id = U(1) AND clinic_id = %L', :'D')) AS f3 \gset
SELECT t_as('postgres');
SELECT t_assert(:'f1' = '1' AND :'f2' = '1' AND :'f3' = '1', 'dueño desactiva y quita a un admin, y asigna dueño en su clínica: funciona');
SELECT t_reset();

-- ── 7. Recepción, profesional y anónimo no escriben roles ──
SELECT t_as('authenticated', 3);
SELECT t_exec(:'ins' || format('(U(3), %L, ''admin_clinic'', true)', :'D')) AS g1, t_exec('UPDATE user_roles SET role_id = ''admin_clinic'' WHERE user_id = U(3)') AS g2, t_exec('DELETE FROM user_roles') AS g3 \gset
SELECT t_as('anon');
SELECT t_exec(:'ins' || format('(U(3), %L, ''admin_clinic'', true)', :'D')) AS g4, t_exec('DELETE FROM user_roles') AS g5 \gset
SELECT t_as('postgres');
SELECT t_assert(:'g1' = 'ERR 42501' AND :'g2' = '0' AND :'g3' = '0' AND :'g4' = 'ERR 42501' AND :'g5' = '0' AND t_same(), 'recepción y anónimo: no escriben ninguna fila de roles');

-- ── 8. Super_admin gestiona todo (panel de super_admin) ──
SELECT t_as('authenticated', 5);
SELECT t_exec(:'ins' || '(U(7), NULL, ''super_admin'', true)') AS s1,
       t_exec(:'ins' || format('(U(6), %L, ''tenant_owner'', true)', :'D')) AS s2,
       t_exec(format('UPDATE user_roles SET active = false WHERE user_id = U(2) AND clinic_id = %L', :'D')) AS s3 \gset
SELECT t_exec('DELETE FROM user_roles WHERE user_id = U(7) AND role_id = ''super_admin''') AS s4,
       t_exec(format('DELETE FROM user_roles WHERE user_id = U(2) AND clinic_id = %L', :'D')) AS s5,
       t_exec('DELETE FROM user_roles WHERE user_id = U(9)') AS s6 \gset
SELECT t_as('postgres');
SELECT t_assert(:'s1' = '1' AND :'s4' = '1', 'super_admin promueve y revoca un super_admin: funciona');
SELECT t_assert(:'s2' = '1' AND :'s3' = '1' AND :'s5' = '1' AND :'s6' = '2', 'super_admin asigna dueño, desactiva y quita roles de cualquiera: funciona');
SELECT t_reset();

SELECT t_assert(true, 'TOTAL ' || (SELECT n FROM t_count) || ' comprobaciones');

-- ── 9. La reversión escrita funciona ──
\i :rb
SELECT t_as('authenticated', 1);
SELECT t_exec(:'ins' || format('(U(1), %L, ''tenant_owner'', true)', :'D')) AS r1 \gset
SELECT t_as('postgres');
SELECT t_assert(:'r1' = '1' AND NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname IN ('can_write_user_role','can_add_user_role','caller_admin_level','clinic_role_level')), 'reversión: vuelve a las políticas anteriores y quita las auxiliares');
