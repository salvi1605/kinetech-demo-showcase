-- Pruebas de la migración 0021. El servidor local corre en UTC, como el real.
-- Clínicas: demo (Buenos Aires) · este (UTC+14) · oeste (UTC-12) · apagada (interruptor apagado) ·
--           sinconf (sin fila de configuración) · zonamala (zona horaria inválida → vale Buenos Aires)
INSERT INTO clinics VALUES ('demo', 'America/Argentina/Buenos_Aires'), ('este', 'Pacific/Kiritimati'), ('oeste', 'Etc/GMT+12'),
  ('apagada', 'America/Argentina/Buenos_Aires'), ('sinconf', 'America/Argentina/Buenos_Aires'), ('zonamala', 'Marte/Olimpo');
INSERT INTO clinic_settings VALUES ('demo', true), ('este', true), ('oeste', true), ('apagada', false), ('zonamala', true);
-- 1 recepción de demo · 2 super_admin
INSERT INTO users VALUES ('e0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001'), ('e0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002');
INSERT INTO user_roles VALUES ('e0000000-0000-0000-0000-000000000001', 'demo', 'receptionist', true), ('e0000000-0000-0000-0000-000000000002', NULL, 'super_admin', true);
-- «Hoy» de cada clínica según su zona real (zonamala usa Buenos Aires).
CREATE VIEW lt AS SELECT id, (now() AT TIME ZONE CASE id WHEN 'zonamala' THEN 'America/Argentina/Buenos_Aires' ELSE timezone END)::date AS hoy FROM clinics;
CREATE TABLE seed (clinic_id text, date date, status text, label text);
INSERT INTO seed SELECT id, hoy - 1, 'scheduled', 'ayer' FROM lt UNION ALL SELECT id, hoy - 30, 'scheduled', 'hace un mes' FROM lt
  UNION ALL SELECT id, hoy, 'scheduled', 'hoy' FROM lt UNION ALL SELECT id, hoy + 1, 'scheduled', 'mañana' FROM lt
  UNION ALL SELECT id, hoy - 1, 'completed', 'ayer completado' FROM lt UNION ALL SELECT id, hoy - 1, 'confirmed', 'ayer confirmado' FROM lt
  UNION ALL SELECT id, hoy - 1, 'cancelled', 'ayer cancelado' FROM lt;
CREATE FUNCTION t_reset() RETURNS void LANGUAGE sql AS $$ TRUNCATE appointments; INSERT INTO appointments (clinic_id, date, status, label) SELECT * FROM seed $$;
-- Estado esperado con la regla nueva: ausente solo «ayer» y «hace un mes» de las clínicas con el interruptor encendido.
CREATE FUNCTION t_expected_ok() RETURNS boolean LANGUAGE sql AS $$
  SELECT bool_and(a.status = CASE WHEN a.label IN ('ayer', 'hace un mes') AND a.clinic_id <> 'apagada' THEN 'no_show'
    ELSE (SELECT s.status FROM seed s WHERE s.clinic_id = a.clinic_id AND s.label = a.label) END) AND count(*) = 42 FROM appointments a $$;
CREATE FUNCTION t_untouched() RETURNS boolean LANGUAGE sql AS $$ SELECT NOT EXISTS (SELECT 1 FROM appointments WHERE updated_at IS NOT NULL) AND (SELECT count(*) = 42 FROM appointments) $$;
CREATE TABLE t_count (n int); INSERT INTO t_count VALUES (0);
CREATE FUNCTION t_assert(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FALLO: %', label; END IF; UPDATE t_count SET n = n + 1; RAISE NOTICE 'ok: %', label; END $$;
-- Simula a quien llama: rol de base, rol de la sesión y usuario (0 = sin usuario).
CREATE FUNCTION t_as(r text, n int DEFAULT 0) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', CASE WHEN n = 0 THEN '' ELSE '00000000-0000-0000-0000-00000000000'||n END, false),
         set_config('request.jwt.claim.role', CASE WHEN r = 'postgres' THEN '' ELSE r END, false), set_config('role', r, false) $$;
CREATE FUNCTION t_call() RETURNS text LANGUAGE plpgsql AS $$
BEGIN PERFORM public.auto_mark_no_show(); RETURN 'OK'; EXCEPTION WHEN OTHERS THEN RETURN 'ERR ' || SQLSTATE; END $$;
GRANT EXECUTE ON FUNCTION t_as(text,int), t_call() TO PUBLIC;
SET client_min_messages = notice;

-- ── ANTES de la migración: el hueco existe ──
SELECT t_reset(); SELECT t_as('anon'); SELECT t_call() AS h1 \gset
SELECT t_as('postgres');
SELECT t_assert(:'h1' = 'OK' AND (SELECT count(DISTINCT clinic_id) = 6 FROM appointments WHERE status = 'no_show' AND label = 'hace un mes'), 'ANTES: sin sesión se ejecuta y marca turnos de todas las clínicas, incluida la que tiene el interruptor apagado (hueco reproducido)');
SELECT t_assert(NOT t_expected_ok() AND (EXISTS (SELECT 1 FROM appointments WHERE label = 'hoy' AND status = 'no_show') OR EXISTS (SELECT 1 FROM appointments WHERE label = 'ayer' AND status = 'scheduled' AND clinic_id <> 'apagada')),
  'ANTES: con la fecha UTC marca turnos de hoy o deja sin marcar los de ayer según la zona de la clínica (error de fecha reproducido)');

\i :mig

-- ── 1. Permisos ──
SELECT t_assert(NOT has_function_privilege('anon', 'public.auto_mark_no_show()', 'EXECUTE') AND NOT has_function_privilege('authenticated', 'public.auto_mark_no_show()', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.auto_mark_no_show()', 'EXECUTE')
  AND (SELECT prosecdef AND proconfig = ARRAY['search_path=public'] AND prorettype = 'void'::regtype FROM pg_proc WHERE proname = 'auto_mark_no_show'),
  'ejecutable solo por el servidor; sigue con search_path fijo y el mismo tipo de retorno');
SELECT t_reset();
SELECT t_as('anon'); SELECT t_call() AS p1 \gset
SELECT t_as('authenticated', 1); SELECT t_call() AS p2 \gset
SELECT t_as('authenticated', 2); SELECT t_call() AS p3 \gset
SELECT t_as('postgres');
SELECT t_assert(:'p1' = 'ERR 42501' AND t_untouched(), 'sin sesión: llamada rechazada por permiso, ningún turno cambia');
SELECT t_assert(:'p2' = 'ERR 42501' AND t_untouched(), 'sesión común (recepción): llamada rechazada por permiso, ningún turno cambia');
SELECT t_assert(:'p3' = 'ERR 42501' AND t_untouched(), 'super_admin desde la app: también rechazada (el permiso se quitó a toda sesión)');

-- ── 2. Defensa interna: aunque alguien vuelva a otorgar el permiso ──
GRANT EXECUTE ON FUNCTION public.auto_mark_no_show() TO anon, authenticated;
SELECT t_as('anon'); SELECT t_call() AS q1 \gset
SELECT t_as('authenticated', 1); SELECT t_call() AS q2 \gset
SELECT t_as('postgres');
SELECT t_assert(:'q1' = 'ERR 42501' AND :'q2' = 'ERR 42501' AND t_untouched(), 'con el permiso otorgado de nuevo: anónimo y sesión común siguen rechazados por la función');
SELECT t_as('authenticated', 2); SELECT t_call() AS q3 \gset
SELECT t_as('postgres');
SELECT t_assert(:'q3' = 'OK' AND t_expected_ok(), 'con el permiso otorgado de nuevo: solo un super_admin con sesión la ejecuta');
REVOKE EXECUTE ON FUNCTION public.auto_mark_no_show() FROM anon, authenticated;

-- ── 3. Marcado correcto, ejecutado como la tarea programada (servidor, sin sesión) ──
SELECT t_reset(); SELECT t_call() AS c1 \gset
SELECT t_assert(:'c1' = 'OK' AND (SELECT status = 'no_show' AND updated_at IS NOT NULL FROM appointments WHERE clinic_id = 'demo' AND label = 'ayer'), 'demo: turno scheduled de ayer (hora de la clínica) queda no_show');
SELECT t_assert((SELECT bool_and(status = 'scheduled' AND updated_at IS NULL) FROM appointments WHERE clinic_id = 'demo' AND label IN ('hoy', 'mañana')), 'demo: turno de hoy y turno futuro intactos');
SELECT t_assert((SELECT bool_and(updated_at IS NULL) AND count(*) = 3 FROM appointments WHERE clinic_id = 'demo' AND label IN ('ayer completado', 'ayer confirmado', 'ayer cancelado')), 'demo: completado, confirmado y cancelado de ayer intactos');
SELECT t_assert((SELECT bool_and(status = CASE WHEN label IN ('ayer', 'hace un mes') THEN 'no_show' ELSE 'scheduled' END) FROM appointments WHERE clinic_id IN ('este', 'oeste') AND label IN ('ayer', 'hace un mes', 'hoy', 'mañana')),
  'clínicas a UTC+14 y UTC-12: cada una usa su propia fecha, no la del servidor');
SELECT t_assert((SELECT bool_and(updated_at IS NULL) FROM appointments WHERE clinic_id = 'apagada'), 'clínica con el interruptor apagado: no se marca nada');
SELECT t_assert((SELECT bool_and(status = 'no_show') FROM appointments WHERE clinic_id IN ('sinconf', 'zonamala') AND label = 'ayer') AND (SELECT bool_and(status = 'scheduled') FROM appointments WHERE clinic_id IN ('sinconf', 'zonamala') AND label = 'hoy'),
  'clínica sin configuración o con zona inválida: se marca con el default, sin romper la ejecución');
SELECT t_assert(t_expected_ok(), 'estado final completo igual al esperado en las 6 clínicas');
UPDATE appointments SET updated_at = NULL; SELECT t_call() AS c2 \gset
SELECT t_assert(:'c2' = 'OK' AND t_untouched(), 'segunda ejecución: no cambia nada (repetible cada hora)');
SELECT t_reset(); SELECT t_as('service_role'); SELECT t_call() AS c3 \gset
SELECT t_as('postgres');
SELECT t_assert(:'c3' = 'OK' AND t_expected_ok(), 'servidor (service_role): ejecuta y marca igual');

SELECT t_assert(true, 'TOTAL ' || (SELECT n FROM t_count) || ' comprobaciones');

-- ── 4. La reversión escrita funciona ──
\i :rb
SELECT t_reset(); SELECT t_as('anon'); SELECT t_call() AS r1 \gset
SELECT t_as('postgres');
SELECT t_assert(:'r1' = 'OK', 'reversión: vuelve a la función y permisos anteriores');
