\set ON_ERROR_STOP on
INSERT INTO clinics VALUES ('c0000000-0000-0000-0000-000000000001');
INSERT INTO practitioners VALUES ('d0000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001');
INSERT INTO users VALUES ('e0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000aa');
INSERT INTO treatment_types VALUES ('f0000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','ATM');
INSERT INTO patients SELECT ('a0000000-0000-0000-0000-00000000000'||g)::uuid, 'c0000000-0000-0000-0000-000000000001' FROM generate_series(1,3) g;
INSERT INTO waitlist_entries (id, clinic_id, patient_id, practitioner_id)
  SELECT ('b0000000-0000-0000-0000-00000000000'||g)::uuid, 'c0000000-0000-0000-0000-000000000001', ('a0000000-0000-0000-0000-00000000000'||g)::uuid, 'd0000000-0000-0000-0000-000000000001' FROM generate_series(1,3) g;

CREATE FUNCTION t_assert(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FALLO: %', label; END IF; RAISE NOTICE 'ok: %', label; END $$;
CREATE FUNCTION t_offer(e uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT waitlist_create_offer(e, CURRENT_DATE + 1, '10:00', 30, 'f0000000-0000-0000-0000-000000000001') $$;
CREATE FUNCTION t_lapse(e uuid) RETURNS void LANGUAGE sql AS $$ UPDATE waitlist_offers SET offered_at = now() - interval '3 hours', expires_at = now() - interval '1 hour' WHERE entry_id = e AND status = 'pending' $$;
CREATE FUNCTION t_entry(e uuid) RETURNS waitlist_entries LANGUAGE sql AS $$ SELECT * FROM waitlist_entries WHERE id = e $$;
\set e1 '''b0000000-0000-0000-0000-000000000001'''
\set e2 '''b0000000-0000-0000-0000-000000000002'''
\set c  '''c0000000-0000-0000-0000-000000000001'''

-- Ofrecer
SELECT t_offer(:e1) AS r \gset
SELECT t_assert((:'r'::jsonb->>'success')::boolean, 'ofrecer crea la oferta');
SELECT t_assert((SELECT status='offered' FROM waitlist_entries WHERE id=:e1), 'la anotación pasa a offered');
SELECT t_assert((SELECT expires_at - offered_at = interval '2 hours' AND offered_by = 'e0000000-0000-0000-0000-000000000001' FROM waitlist_offers WHERE entry_id=:e1), 'vence a las 2 horas y guarda quién ofreció');
SELECT t_assert((t_offer(:e1)->>'error_code') = 'ENTRY_NOT_WAITING', 'no se ofrece dos veces a la misma anotación');
SELECT t_assert((SELECT count(*)=1 FROM waitlist_offers WHERE entry_id=:e1), 'el segundo intento no crea nada');

-- Oferta vigente no caduca
SELECT t_assert(waitlist_expire_offers(:c) = 0, 'una oferta vigente no caduca');

-- Caducidad: silencio 1
SELECT t_lapse(:e1);
SELECT queue_order AS q0 FROM waitlist_entries WHERE id=:e1 \gset
SELECT t_assert(waitlist_expire_offers(:c) = 1, 'caduca la oferta vencida');
SELECT t_assert((SELECT status='waiting' AND silence_count=1 AND queue_order=:q0 FROM waitlist_entries WHERE id=:e1), 'silencio 1: vuelve a espera y conserva su lugar');
SELECT t_assert((SELECT status='expired' FROM waitlist_offers WHERE entry_id=:e1), 'la oferta queda expired');
SELECT t_assert(waitlist_expire_offers(:c) = 0, 'idempotente: repetir no suma otro silencio');
SELECT t_assert((SELECT silence_count=1 FROM waitlist_entries WHERE id=:e1), 'el contador sigue en 1');

-- Rechazar reinicia
SELECT t_offer(:e1) \g /dev/null
SELECT t_assert((waitlist_resolve_offer((SELECT id FROM waitlist_offers WHERE entry_id=:e1 AND status='pending'), 'rejected')->>'success')::boolean, 'rechazó');
SELECT t_assert((SELECT status='waiting' AND silence_count=0 AND queue_order=:q0 FROM waitlist_entries WHERE id=:e1), 'rechazar reinicia los silencios y conserva el lugar');
SELECT t_assert((SELECT status='rejected' AND responded_at IS NOT NULL AND resolved_by IS NOT NULL FROM waitlist_offers WHERE entry_id=:e1 ORDER BY created_at DESC, offered_at DESC LIMIT 1) IS NOT FALSE, 'oferta rejected con respuesta y responsable');

-- Cancelar no cambia silencios
SELECT t_offer(:e1) \g /dev/null
SELECT t_lapse(:e1); SELECT waitlist_expire_offers(:c) \g /dev/null
SELECT t_offer(:e1) \g /dev/null
SELECT id AS oid FROM waitlist_offers WHERE entry_id=:e1 AND status='pending' \gset
SELECT t_assert((waitlist_resolve_offer(:'oid', 'cancelled')->>'success')::boolean, 'cancelar oferta');
SELECT t_assert((SELECT status='waiting' AND silence_count=1 FROM waitlist_entries WHERE id=:e1), 'cancelar no cambia los silencios (sigue en 1)');
SELECT t_assert((SELECT status='cancelled' AND responded_at IS NULL FROM waitlist_offers WHERE id=:'oid'), 'oferta cancelled');
SELECT t_assert((waitlist_resolve_offer(:'oid', 'rejected')->>'error_code')='OFFER_NOT_PENDING', 'una oferta resuelta no se vuelve a resolver');
SELECT t_assert((waitlist_resolve_offer(:'oid', 'expired')->>'error_code')='INVALID_ACTION', 'acción no válida');

-- Tres silencios seguidos: baja al final y reinicia
SELECT t_offer(:e1) \g /dev/null
SELECT t_lapse(:e1); SELECT waitlist_expire_offers(:c) \g /dev/null
SELECT t_assert((SELECT silence_count=2 AND queue_order=:q0 FROM waitlist_entries WHERE id=:e1), 'silencio 2: conserva su lugar');
SELECT t_offer(:e1) \g /dev/null
SELECT t_lapse(:e1); SELECT waitlist_expire_offers(:c) \g /dev/null
SELECT t_assert((SELECT status='waiting' AND silence_count=0 FROM waitlist_entries WHERE id=:e1), 'silencio 3: sigue en la lista y el contador vuelve a 0');
SELECT t_assert((SELECT queue_order = (SELECT max(queue_order) FROM waitlist_entries) AND queue_order > :q0 FROM waitlist_entries WHERE id=:e1), 'silencio 3: baja al final de la cola');
SELECT t_assert((SELECT created_at IS NOT NULL FROM waitlist_entries WHERE id=:e1), 'no se borra');

-- Confirmar: hueco ocupado deja la oferta pendiente
SELECT t_offer(:e2) \g /dev/null
SELECT id AS o2 FROM waitlist_offers WHERE entry_id=:e2 AND status='pending' \gset
UPDATE test_flags SET slot_free = false;
SELECT t_assert((waitlist_confirm_offer(:'o2')->>'error_code')='SLOT_FULL', 'confirmar con hueco ocupado devuelve el error de la validación');
SELECT t_assert((SELECT status='pending' FROM waitlist_offers WHERE id=:'o2') AND (SELECT status='offered' FROM waitlist_entries WHERE id=:e2) AND (SELECT count(*)=0 FROM appointments), 'la oferta sigue pendiente y no se crea turno');
UPDATE test_flags SET slot_free = true;
SELECT t_assert((waitlist_confirm_offer(:'o2')->>'success')::boolean, 'confirmar crea el turno');
SELECT t_assert((SELECT status='confirmed' AND responded_at IS NOT NULL AND resolved_by IS NOT NULL AND appointment_id = (SELECT id FROM appointments) FROM waitlist_offers WHERE id=:'o2'), 'oferta confirmed con turno, respuesta y responsable');
SELECT t_assert((SELECT status='confirmed' FROM waitlist_entries WHERE id=:e2), 'la anotación pasa a confirmed');
SELECT t_assert((waitlist_confirm_offer(:'o2')->>'error_code')='OFFER_NOT_PENDING' AND (SELECT count(*)=1 FROM appointments), 'confirmar dos veces no crea otro turno');

-- Responder tarde no recupera el hueco
SELECT t_offer(:e1) \g /dev/null
SELECT id AS o3 FROM waitlist_offers WHERE entry_id=:e1 AND status='pending' \gset
SELECT t_lapse(:e1);
SELECT t_assert((waitlist_confirm_offer(:'o3')->>'error_code')='OFFER_EXPIRED', 'confirmar una oferta vencida falla');
SELECT t_assert((SELECT status='expired' FROM waitlist_offers WHERE id=:'o3') AND (SELECT status='waiting' AND silence_count=1 FROM waitlist_entries WHERE id=:e1) AND (SELECT count(*)=1 FROM appointments), 'y queda caducada con un silencio, sin turno nuevo');
