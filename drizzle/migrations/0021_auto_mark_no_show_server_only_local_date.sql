-- 0021: Marcado automático de ausentes — solo el servidor, por clínica y con la fecha local (hallazgo H5).
--
-- Antes: auto_mark_no_show() era ejecutable sin sesión y por cualquier usuario, y marcaba como no_show
-- todos los turnos scheduled con date < CURRENT_DATE de TODAS las clínicas, usando la fecha del servidor
-- (UTC). En una clínica de Argentina (UTC-3) eso marcaba como ausentes los turnos de hoy entre las 21:00
-- y la medianoche. La llamaba la app al abrir la agenda y cada hora; no había tarea programada.
-- Ahora:
--   - Solo la ejecuta el servidor (tarea programada «auto-mark-no-show-hourly», creada aparte con
--     cron.schedule, o service_role). Se revoca EXECUTE a PUBLIC, anon y authenticated.
--   - Defensa adicional dentro de la función: aunque alguien vuelva a otorgar el permiso, rechaza a un
--     anónimo y a cualquier sesión que no sea de super_admin.
--   - Un turno se marca solo cuando su fecha ya pasó en la zona horaria de su clínica (clinics.timezone;
--     si el valor no es una zona válida se usa el default de la columna, America/Argentina/Buenos_Aires).
--   - Respeta el interruptor que ya existe por clínica (clinic_settings.auto_mark_no_show): apagado, no
--     se marca nada en esa clínica. Sin fila de configuración vale el default de la columna (encendido).
--   - Igual que antes: solo turnos scheduled de días pasados; hoy, futuros y otros estados no se tocan.
-- Misma firma y mismo tipo de retorno. No se toca ningún dato en la migración.

CREATE OR REPLACE FUNCTION public.auto_mark_no_show()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') = 'anon'
     OR (auth.uid() IS NOT NULL AND NOT public.is_super_admin()) THEN
    RAISE EXCEPTION 'No tienes permiso para realizar esta operación.' USING ERRCODE = '42501';
  END IF;

  WITH clinic_today AS MATERIALIZED (
    SELECT c.id AS clinic_id,
           (now() AT TIME ZONE (
              CASE WHEN EXISTS (SELECT 1 FROM pg_timezone_names tz WHERE tz.name = c.timezone)
                   THEN c.timezone
                   ELSE 'America/Argentina/Buenos_Aires' END))::date AS local_today
    FROM clinics c
    WHERE NOT EXISTS (
      SELECT 1 FROM clinic_settings s
      WHERE s.clinic_id = c.id AND s.auto_mark_no_show = false
    )
  )
  UPDATE appointments a
  SET status = 'no_show',
      updated_at = now()
  FROM clinic_today t
  WHERE a.clinic_id = t.clinic_id
    AND a.status = 'scheduled'
    AND a.date < t.local_today;
END;
$function$;

REVOKE ALL ON FUNCTION public.auto_mark_no_show() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.auto_mark_no_show() FROM anon;
REVOKE ALL ON FUNCTION public.auto_mark_no_show() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.auto_mark_no_show() TO service_role;
