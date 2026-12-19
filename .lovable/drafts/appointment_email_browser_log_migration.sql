-- 0023: El registro de envíos de correos de turno pasa a escribirlo solo el servidor (hallazgo H7).
--
-- Antes: después de enviar, el navegador llamaba a log_appointment_email_sent para dejar el registro en
-- audit_log. Eso se podía omitir (enviar sin registrar) o falsificar (registrar un envío que no existió,
-- con cualquier destinatario).
-- Ahora: la función send-appointment-email escribe ella misma el registro (envíos, fallos y rechazos).
-- Esta función queda sin efecto: no escribe nada y devuelve NULL. Se conserva, con la misma firma, solo
-- para que la versión de la app publicada antes de este cambio no falle al llamarla después de enviar.
-- Los registros anteriores no se tocan.
-- Reversión: .lovable/drafts/appointment_email_browser_log_rollback.sql

CREATE OR REPLACE FUNCTION public.log_appointment_email_sent(p_appointment_id uuid, p_recipient_email text, p_template_name text, p_was_test boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Sin efecto a propósito: el registro lo escribe el servidor al enviar (send-appointment-email).
  RETURN NULL;
END;
$function$;

COMMENT ON FUNCTION public.log_appointment_email_sent(uuid, text, text, boolean) IS
  'DEPRECATED: sin efecto. El registro de envíos lo escribe send-appointment-email en audit_log. Se conserva solo por compatibilidad con la app publicada antes del cambio.';

REVOKE ALL ON FUNCTION public.log_appointment_email_sent(uuid, text, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.log_appointment_email_sent(uuid, text, text, boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.log_appointment_email_sent(uuid, text, text, boolean) TO authenticated, service_role;
