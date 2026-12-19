-- Reversión de 0021 (borrador; no aplicar salvo decisión expresa). Reabre el hallazgo H5.
-- 1) Quitar la tarea programada (se ejecuta aparte, no en una migración):
--      SELECT cron.unschedule('auto-mark-no-show-hourly');
-- 2) Volver a la función y a los permisos anteriores. Ojo: la app en preview ya no la llama; para que el
--    marcado vuelva a depender de la app hay que restaurar también src/hooks/useAutoNoAsistio.ts.
CREATE OR REPLACE FUNCTION public.auto_mark_no_show()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE appointments
  SET 
    status = 'no_show',
    updated_at = now()
  WHERE 
    status = 'scheduled'
    AND date < CURRENT_DATE;
    
  RAISE NOTICE 'auto_mark_no_show executed successfully';
END;
$function$;
GRANT EXECUTE ON FUNCTION public.auto_mark_no_show() TO PUBLIC, anon, authenticated, service_role;
