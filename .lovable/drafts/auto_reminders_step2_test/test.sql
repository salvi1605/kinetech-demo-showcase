\set a '''00000000-0000-0000-0000-00000000000a'''
\set b '''00000000-0000-0000-0000-00000000000b'''
CREATE FUNCTION t_assert(ok boolean, msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok THEN RAISE NOTICE 'ok: %', msg; ELSE RAISE NOTICE 'FALLO: %', msg; END IF; END $$;
CREATE FUNCTION t_fails(q text, msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN EXECUTE q; RAISE NOTICE 'FALLO: % (no falló)', msg; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'ok: % [%]', msg, SQLERRM; END $$;
CREATE FUNCTION t_as(uid text, role text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('test.uid', uid, false), set_config('test.role', role, false) $$;
SELECT t_as('', 'service_role');
INSERT INTO clinic_settings (clinic_id) VALUES (:b);
INSERT INTO patients (id, clinic_id, full_name, email, contact_auth_email) VALUES
  ('00000000-0000-0000-0000-0000000000a2', :a, 'Rebota A', ' Rebote@Example.test ', true),
  ('00000000-0000-0000-0000-0000000000a3', :a, 'No Rebota', 'otro@example.test', true),
  ('00000000-0000-0000-0000-0000000000b1', :b, 'Rebota B', 'rebote@example.test', true);
INSERT INTO appointments (id, clinic_id, patient_id, status) VALUES
  ('00000000-0000-0000-0000-0000000001a1', :a, '00000000-0000-0000-0000-0000000000a2', 'scheduled'),
  ('00000000-0000-0000-0000-0000000001a2', :a, '00000000-0000-0000-0000-0000000000a3', 'cancelled'),
  ('00000000-0000-0000-0000-0000000001a3', :a, '00000000-0000-0000-0000-0000000000a3', 'scheduled'),
  ('00000000-0000-0000-0000-0000000001b1', :b, '00000000-0000-0000-0000-0000000000b1', 'scheduled');

-- Interruptor apagado: la base no reserva
SELECT t_assert(claim_auto_reminder('00000000-0000-0000-0000-0000000001a1') IS NULL, 'interruptor apagado: no se reserva');
SELECT t_assert((SELECT count(*) = 0 FROM auto_reminder_log), 'interruptor apagado: no queda ninguna fila');
UPDATE clinic_settings SET auto_email_reminders_enabled = true WHERE clinic_id = :a;
SELECT t_assert(claim_auto_reminder('00000000-0000-0000-0000-0000000001b1') IS NULL, 'encender una clínica no habilita la otra');
SELECT t_assert(claim_auto_reminder('00000000-0000-0000-0000-0000000001a2') IS NULL, 'turno cancelado: no se reserva');
SELECT t_assert(claim_auto_reminder('00000000-0000-0000-0000-0000000001a1') IS NOT NULL, 'interruptor encendido: primera reserva');
SELECT t_assert(claim_auto_reminder('00000000-0000-0000-0000-0000000001a1') IS NULL, 'segunda corrida: no se reserva de nuevo');
UPDATE auto_reminder_log SET result = 'sent' WHERE appointment_id = '00000000-0000-0000-0000-0000000001a1';
SELECT t_assert(claim_auto_reminder('00000000-0000-0000-0000-0000000001a1') IS NULL, 'ya enviado: no se reserva de nuevo');

-- Fallo de envío: queda registrado y no se reintenta
SELECT t_assert(claim_auto_reminder('00000000-0000-0000-0000-0000000001a3') IS NOT NULL, 'reserva del segundo turno');
SELECT t_fails($$UPDATE auto_reminder_log SET result = 'failed' WHERE appointment_id = '00000000-0000-0000-0000-0000000001a3'$$, 'fallo sin motivo se rechaza');
UPDATE auto_reminder_log SET result = 'failed', reason = 'send_failed: prueba' WHERE appointment_id = '00000000-0000-0000-0000-0000000001a3';
SELECT t_assert(claim_auto_reminder('00000000-0000-0000-0000-0000000001a3') IS NULL, 'envío fallido: no se reintenta');
SELECT t_fails($$INSERT INTO auto_reminder_log (clinic_id, appointment_id, result) VALUES ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000001a3', 'sent')$$, 'no puede haber un enviado junto a un fallido');
-- Liberar la reserva (límite de envíos) permite reservar de nuevo
DELETE FROM auto_reminder_log WHERE appointment_id = '00000000-0000-0000-0000-0000000001a3';
SELECT t_assert(claim_auto_reminder('00000000-0000-0000-0000-0000000001a3') IS NOT NULL, 'reserva liberada: se puede volver a reservar');
-- Omisiones: una por motivo, y no bloquean un envío posterior
INSERT INTO clinic_settings (clinic_id, auto_email_reminders_enabled) VALUES (:b, true) ON CONFLICT (clinic_id) DO UPDATE SET auto_email_reminders_enabled = true;
INSERT INTO auto_reminder_log (clinic_id, appointment_id, result, reason) VALUES (:b, '00000000-0000-0000-0000-0000000001b1', 'skipped', 'no_consent');
SELECT t_fails($$INSERT INTO auto_reminder_log (clinic_id, appointment_id, result, reason) VALUES ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000001b1', 'skipped', 'no_consent')$$, 'la misma omisión no se registra dos veces');
SELECT t_assert(claim_auto_reminder('00000000-0000-0000-0000-0000000001b1') IS NOT NULL, 'una omisión anterior no impide enviar después');

-- Rebote permanente
SELECT t_assert(mark_patient_email_bounced('REBOTE@example.test') = 2, 'rebote: marca las dos fichas con esa dirección (sin importar mayúsculas ni espacios)');
SELECT t_assert((SELECT bool_and(email_invalid AND email_hard_bounce_count = 1) FROM patients WHERE full_name LIKE 'Rebota%'), 'rebote: email inválido y contador en 1 al primer rebote');
SELECT t_assert((SELECT NOT email_invalid AND email_hard_bounce_count = 0 FROM patients WHERE full_name = 'No Rebota'), 'rebote: otras direcciones no se tocan');
SELECT t_assert((SELECT contact_auth_email FROM patients WHERE full_name = 'Rebota A'), 'rebote: la autorización no cambia');
SELECT t_assert(mark_patient_email_bounced('') = 0 AND mark_patient_email_bounced(NULL) = 0, 'rebote sin dirección: no hace nada');
SELECT t_as('20000000-0000-0000-0000-000000000002', 'authenticated');
UPDATE patients SET full_name = 'Rebota A' WHERE full_name = 'Rebota A';
SELECT t_assert((SELECT email_invalid FROM patients WHERE full_name = 'Rebota A'), 'guardar la ficha sin cambiar el email conserva la marca');
UPDATE patients SET email = 'corregido@example.test' WHERE full_name = 'Rebota A';
SELECT t_assert((SELECT NOT email_invalid AND email_hard_bounce_count = 0 FROM patients WHERE full_name = 'Rebota A'), 'corregir el email desmarca y reinicia el contador');
SELECT t_assert((SELECT email_invalid FROM patients WHERE full_name = 'Rebota B'), 'la otra ficha sigue marcada');
SET ROLE authenticated;
SELECT t_fails($$SELECT mark_patient_email_bounced('x@example.test')$$, 'la app no puede marcar rebotes');
SELECT t_fails($$SELECT claim_auto_reminder('00000000-0000-0000-0000-0000000001a1')$$, 'la app no puede reservar recordatorios');
RESET ROLE;
