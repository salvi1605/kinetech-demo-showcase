\set a '''00000000-0000-0000-0000-00000000000a'''
\set b '''00000000-0000-0000-0000-00000000000b'''
CREATE FUNCTION t_assert(ok boolean, msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok THEN RAISE NOTICE 'ok: %', msg; ELSE RAISE NOTICE 'FALLO: %', msg; END IF; END $$;
CREATE FUNCTION t_fails(q text, msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN EXECUTE q; RAISE NOTICE 'FALLO: % (no falló)', msg; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'ok: % [%]', msg, SQLERRM; END $$;
CREATE FUNCTION t_as(uid text, role text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('test.uid', uid, false), set_config('test.role', role, false) $$;
INSERT INTO users VALUES ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001'), ('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002'), ('10000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000003'), ('10000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-000000000004'), ('10000000-0000-0000-0000-000000000005','20000000-0000-0000-0000-000000000005');
INSERT INTO user_roles VALUES ('10000000-0000-0000-0000-000000000001', :a, 'admin_clinic'), ('10000000-0000-0000-0000-000000000002', :a, 'receptionist'), ('10000000-0000-0000-0000-000000000003', :b, 'tenant_owner'), ('10000000-0000-0000-0000-000000000004', NULL, 'super_admin'), ('10000000-0000-0000-0000-000000000005', :a, 'health_pro');

-- Lo existente queda intacto
SELECT t_assert((SELECT email_reminders_enabled AND NOT auto_email_reminders_enabled AND reminder_quiet_start='21:00' AND reminder_quiet_end='08:00' FROM clinic_settings WHERE clinic_id=:a), 'clínica existente: envío manual sin cambios, automático apagado, silencio 21:00–08:00');
SELECT t_assert((SELECT contact_auth_email AND contact_auth_email_at IS NULL AND email_hard_bounce_count=0 AND NOT email_invalid FROM patients WHERE full_name='Paciente Previo'), 'paciente existente: consentimiento sin cambios, sin fecha inventada, contador 0');

-- Interruptor: nace apagado aunque se pida encendido
INSERT INTO clinic_settings (clinic_id, auto_email_reminders_enabled) VALUES (:b, true);
SELECT t_assert((SELECT NOT auto_email_reminders_enabled FROM clinic_settings WHERE clinic_id=:b), 'clínica nueva creada pidiendo encendido: queda apagado');
INSERT INTO clinic_settings (clinic_id, auto_email_reminders_enabled) VALUES (:b, true) ON CONFLICT (clinic_id) DO UPDATE SET auto_email_reminders_enabled = EXCLUDED.auto_email_reminders_enabled;
SELECT t_assert((SELECT auto_email_reminders_enabled FROM clinic_settings WHERE clinic_id=:b), 'encenderlo a propósito sobre una fila existente (upsert) funciona');
INSERT INTO clinic_settings (clinic_id, email_reminders_enabled) VALUES (:b, true) ON CONFLICT (clinic_id) DO UPDATE SET email_reminders_enabled = EXCLUDED.email_reminders_enabled;
SELECT t_assert((SELECT auto_email_reminders_enabled FROM clinic_settings WHERE clinic_id=:b), 'guardar otro ajuste no apaga ni enciende el automático');
SELECT t_assert((SELECT NOT auto_email_reminders_enabled FROM clinic_settings WHERE clinic_id=:a), 'la otra clínica sigue apagada');
SELECT t_fails($$UPDATE clinic_settings SET reminder_quiet_start='08:00', reminder_quiet_end='08:00'$$, 'inicio y fin de silencio iguales se rechaza');

-- Paciente, como personal de la app
SELECT t_as('20000000-0000-0000-0000-000000000002', 'authenticated');
INSERT INTO patients (id, clinic_id, full_name, email, contact_auth_email, email_hard_bounce_count, email_invalid) VALUES ('00000000-0000-0000-0000-0000000000a2', :a, 'Con Permiso', 'uno@example.test', true, 7, true);
INSERT INTO patients (id, clinic_id, full_name, email) VALUES ('00000000-0000-0000-0000-0000000000a3', :a, 'Sin Permiso', 'dos@example.test');
INSERT INTO patients (id, clinic_id, full_name, email) VALUES ('00000000-0000-0000-0000-0000000000b1', :b, 'De Otra Clínica', 'tres@example.test');
SELECT t_assert((SELECT contact_auth_email_at IS NOT NULL AND email_hard_bounce_count=0 AND NOT email_invalid FROM patients WHERE full_name='Con Permiso'), 'alta con autorización: fecha registrada; la app no puede fijar rebotes');
SELECT t_assert((SELECT contact_auth_email IS NOT TRUE AND contact_auth_email_at IS NULL FROM patients WHERE full_name='Sin Permiso'), 'alta por defecto: sin autorización y sin fecha');
UPDATE patients SET contact_auth_email=true, contact_auth_email_at='2000-01-01' WHERE full_name='Sin Permiso';
SELECT t_assert((SELECT contact_auth_email_at > now() - interval '1 minute' FROM patients WHERE full_name='Sin Permiso'), 'al autorizar, la fecha la pone la base (ignora la que mande la app)');
UPDATE patients SET full_name='Sin Permiso', contact_auth_email_at=NULL WHERE full_name='Sin Permiso';
SELECT t_assert((SELECT contact_auth_email_at IS NOT NULL FROM patients WHERE full_name='Sin Permiso'), 'guardar la ficha sin cambiar la autorización conserva la fecha');
UPDATE patients SET contact_auth_email=false WHERE full_name='Sin Permiso';
SELECT t_assert((SELECT contact_auth_email_at IS NULL FROM patients WHERE full_name='Sin Permiso'), 'al retirar la autorización se borra la fecha');
UPDATE patients SET full_name='Paciente Previo' WHERE full_name='Paciente Previo';
SELECT t_assert((SELECT contact_auth_email AND contact_auth_email_at IS NULL FROM patients WHERE full_name='Paciente Previo'), 'autorización anterior: re-guardar no le inventa fecha');

-- Rebotes: los escribe el servidor
SELECT t_as('', 'service_role');
UPDATE patients SET email_hard_bounce_count=3, email_invalid=true WHERE full_name='Con Permiso';
SELECT t_assert((SELECT email_hard_bounce_count=3 AND email_invalid FROM patients WHERE full_name='Con Permiso'), 'el servidor puede marcar 3 rebotes y email inválido');
SELECT t_as('20000000-0000-0000-0000-000000000002', 'authenticated');
UPDATE patients SET email_hard_bounce_count=0, email_invalid=false WHERE full_name='Con Permiso';
SELECT t_assert((SELECT email_hard_bounce_count=3 AND email_invalid FROM patients WHERE full_name='Con Permiso'), 'la app no puede limpiar la marca sin corregir el email');
UPDATE patients SET email=' UNO@example.test ' WHERE full_name='Con Permiso';
SELECT t_assert((SELECT email_hard_bounce_count=3 AND email_invalid FROM patients WHERE full_name='Con Permiso'), 'cambiar solo mayúsculas o espacios no cuenta como corrección');
UPDATE patients SET email='corregido@example.test' WHERE full_name='Con Permiso';
SELECT t_assert((SELECT email_hard_bounce_count=0 AND NOT email_invalid AND contact_auth_email_at IS NOT NULL FROM patients WHERE full_name='Con Permiso'), 'al corregir el email: contador a 0, marca limpia, autorización intacta');

-- Log y no duplicar
SELECT t_as('', 'service_role');
SELECT t_fails($$UPDATE patients SET email_hard_bounce_count=-1$$, 'contador negativo se rechaza');
SELECT t_assert((SELECT bool_and(email_hard_bounce_count=0) FROM patients), 'el intento fallido no dejó nada cambiado');
INSERT INTO appointments VALUES ('00000000-0000-0000-0000-0000000000c1', :a, '00000000-0000-0000-0000-0000000000a2'), ('00000000-0000-0000-0000-0000000000c2', :a, '00000000-0000-0000-0000-0000000000a3'), ('00000000-0000-0000-0000-0000000000d1', :b, '00000000-0000-0000-0000-0000000000b1');
CREATE TEMP TABLE claims AS SELECT claim_auto_reminder('00000000-0000-0000-0000-0000000000c1') AS first;
SELECT t_assert((SELECT first IS NOT NULL FROM claims), 'primera corrida del revisor: reserva el recordatorio');
SELECT t_assert(claim_auto_reminder('00000000-0000-0000-0000-0000000000c1') IS NULL, 'segunda corrida sobre el mismo turno: no reserva nada');
SELECT t_assert((SELECT count(*)=1 AND bool_and(result='queued' AND clinic_id=:a AND patient_id='00000000-0000-0000-0000-0000000000a2') FROM auto_reminder_log WHERE appointment_id='00000000-0000-0000-0000-0000000000c1'), 'queda una sola fila «encolado», con clínica y paciente del turno');
UPDATE auto_reminder_log SET result='sent' WHERE id=(SELECT first FROM claims);
SELECT t_assert(claim_auto_reminder('00000000-0000-0000-0000-0000000000c1') IS NULL, 'ya enviado: una corrida posterior tampoco reserva');
SELECT t_fails($$INSERT INTO auto_reminder_log (clinic_id, appointment_id, result) VALUES ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-0000000000c1','queued')$$, 'ni insertando a mano se duplica (índice único)');
SELECT t_assert(claim_auto_reminder('00000000-0000-0000-0000-0000000000ff') IS NULL, 'turno inexistente: no reserva');
INSERT INTO auto_reminder_log (clinic_id, patient_id, appointment_id, result, reason) VALUES (:a, '00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000c2', 'skipped', 'no_consent');
SELECT t_fails($$INSERT INTO auto_reminder_log (clinic_id, appointment_id, result, reason) VALUES ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-0000000000c2','skipped','no_consent')$$, 'la misma omisión no se registra dos veces');
SELECT t_fails($$INSERT INTO auto_reminder_log (clinic_id, appointment_id, result) VALUES ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-0000000000c2','skipped')$$, 'omitido sin motivo se rechaza');
SELECT t_fails($$INSERT INTO auto_reminder_log (clinic_id, appointment_id, result) VALUES ('00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-0000000000c2','queued')$$, 'turno de otra clínica se rechaza');
SELECT t_fails($$INSERT INTO auto_reminder_log (clinic_id, appointment_id, result) VALUES ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-0000000000c2','failed')$$, 'resultado fuera de encolado/enviado/omitido se rechaza');
SELECT t_assert(claim_auto_reminder('00000000-0000-0000-0000-0000000000d1') IS NOT NULL, 'la otra clínica reserva lo suyo');
DELETE FROM appointments WHERE id='00000000-0000-0000-0000-0000000000c2';
SELECT t_assert((SELECT count(*)=1 FROM auto_reminder_log WHERE reason='no_consent' AND appointment_id IS NULL), 'borrar el turno no borra su rastro en el log');

-- Acceso (RLS)
SET ROLE authenticated;
SELECT t_as('20000000-0000-0000-0000-000000000001', 'authenticated');
SELECT t_assert((SELECT count(*)=2 AND bool_and(clinic_id=:a) FROM auto_reminder_log), 'admin de la clínica A ve solo el log de A');
SELECT t_fails($$INSERT INTO auto_reminder_log (clinic_id, appointment_id, result) VALUES ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-0000000000c1','skipped')$$, 'admin no puede escribir en el log');
SELECT t_fails($$UPDATE auto_reminder_log SET reason='x'$$, 'admin no puede editar el log');
SELECT t_fails($$DELETE FROM auto_reminder_log$$, 'admin no puede borrar el log');
SELECT t_fails($$SELECT claim_auto_reminder('00000000-0000-0000-0000-0000000000c1')$$, 'la app no puede reservar recordatorios');
SELECT t_as('20000000-0000-0000-0000-000000000003', 'authenticated');
SELECT t_assert((SELECT count(*)=1 AND bool_and(clinic_id=:b) FROM auto_reminder_log), 'dueño de la clínica B ve solo el log de B');
SELECT t_as('20000000-0000-0000-0000-000000000004', 'authenticated');
SELECT t_assert((SELECT count(*)=3 FROM auto_reminder_log), 'super_admin ve todo');
SELECT t_as('20000000-0000-0000-0000-000000000002', 'authenticated');
SELECT t_assert((SELECT count(*)=0 FROM auto_reminder_log), 'recepción no ve el log');
SELECT t_as('20000000-0000-0000-0000-000000000005', 'authenticated');
SELECT t_assert((SELECT count(*)=0 FROM auto_reminder_log), 'el profesional no ve el log');
RESET ROLE; SET ROLE anon;
SELECT t_fails($$SELECT count(*) FROM auto_reminder_log$$, 'sin sesión no se puede leer el log');
RESET ROLE;
