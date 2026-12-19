-- APLICADA el 19/12/2026 como drizzle/migrations/0012_waitlist_offer_flow.sql (lista de espera v1, paso 3 de 4: flujo de oferta manual, aditivo).
-- Reversión: .lovable/drafts/waitlist_offers_rollback.sql
-- No toca validate_and_create_appointment ni ninguna tabla preexistente.

-- ── Estado 'cancelled' en el historial de ofertas ───────────────────────
ALTER TABLE public.waitlist_offers DROP CONSTRAINT waitlist_offers_status_check;
ALTER TABLE public.waitlist_offers ADD CONSTRAINT waitlist_offers_status_check
  CHECK (status IN ('pending', 'confirmed', 'expired', 'rejected', 'cancelled'));
COMMENT ON COLUMN public.waitlist_offers.status IS 'pending: vigente. confirmed: el paciente aceptó y se creó el turno. expired: pasaron las 2 horas sin respuesta (cuenta un silencio). rejected: el paciente dijo que no (reinicia los silencios). cancelled: la clínica la anuló o el correo no salió (no cambia los silencios).';

-- ── Caducidad ───────────────────────────────────────────────────────────
-- Materializa las ofertas vencidas: oferta → expired, anotación → waiting y suma un silencio.
-- Al tercer silencio seguido la anotación baja al final de la cola y el contador vuelve a 0.
-- Idempotente y segura con varias pantallas abiertas: cada oferta la transiciona una sola
-- sesión (FOR UPDATE SKIP LOCKED + status = 'pending'). Nunca ofrece a nadie.
CREATE FUNCTION public.waitlist_expire_offers(p_clinic_id uuid, p_practitioner_id uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $$
DECLARE
  v_offer record;
  v_count integer := 0;
BEGIN
  FOR v_offer IN
    SELECT o.id, o.entry_id
    FROM waitlist_offers o
    WHERE o.clinic_id = p_clinic_id
      AND (p_practitioner_id IS NULL OR o.practitioner_id = p_practitioner_id)
      AND o.status = 'pending'
      AND o.expires_at <= now()
    ORDER BY o.expires_at
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE waitlist_offers SET status = 'expired'
    WHERE id = v_offer.id AND status = 'pending';
    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    UPDATE waitlist_entries e
    SET status = 'waiting',
        queue_order = CASE WHEN e.silence_count + 1 >= 3
                           THEN nextval('public.waitlist_entries_queue_order_seq')
                           ELSE e.queue_order END,
        silence_count = CASE WHEN e.silence_count + 1 >= 3 THEN 0 ELSE e.silence_count + 1 END
    WHERE e.id = v_offer.entry_id AND e.status = 'offered';

    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

-- ── Ofrecer ─────────────────────────────────────────────────────────────
-- Crea la oferta (vence a las 2 horas) y pasa la anotación a 'offered', en una sola transacción.
-- Las validaciones del hueco (horario, excepciones, capacidad, email y autorización) las hace
-- la app antes de llamar; el envío del correo lo hace la función send-waitlist-offer.
CREATE FUNCTION public.waitlist_create_offer(
  p_entry_id uuid,
  p_slot_date date,
  p_slot_start_time time,
  p_slot_duration_minutes integer,
  p_treatment_type_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $$
DECLARE
  v_entry waitlist_entries%ROWTYPE;
  v_offer_id uuid;
  v_expires_at timestamptz;
BEGIN
  SELECT * INTO v_entry FROM waitlist_entries WHERE id = p_entry_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'ENTRY_NOT_FOUND',
      'error_message', 'No se encontró la anotación en la lista de espera.');
  END IF;

  PERFORM waitlist_expire_offers(v_entry.clinic_id, v_entry.practitioner_id);

  SELECT * INTO v_entry FROM waitlist_entries WHERE id = p_entry_id FOR UPDATE;
  IF v_entry.status <> 'waiting' THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'ENTRY_NOT_WAITING',
      'error_message', 'Esta anotación ya no está en espera. Actualiza la lista.');
  END IF;
  IF EXISTS (SELECT 1 FROM waitlist_offers WHERE entry_id = p_entry_id AND status = 'pending') THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'OFFER_PENDING',
      'error_message', 'Este paciente ya tiene una oferta pendiente.');
  END IF;

  INSERT INTO waitlist_offers (
    clinic_id, entry_id, practitioner_id, slot_date, slot_start_time, slot_duration_minutes,
    treatment_type_id, offered_at, expires_at, status, offered_by
  ) VALUES (
    v_entry.clinic_id, v_entry.id, v_entry.practitioner_id, p_slot_date, p_slot_start_time,
    p_slot_duration_minutes, p_treatment_type_id, now(), now() + interval '2 hours', 'pending',
    (SELECT id FROM users WHERE auth_user_id = auth.uid() LIMIT 1)
  ) RETURNING id, expires_at INTO v_offer_id, v_expires_at;

  UPDATE waitlist_entries SET status = 'offered' WHERE id = v_entry.id;

  RETURN jsonb_build_object('success', true, 'offer_id', v_offer_id, 'expires_at', v_expires_at);
END;
$$;

-- ── Rechazó / Cancelar oferta ───────────────────────────────────────────
-- rejected: el paciente dijo que no → vuelve a espera y los silencios se reinician a 0.
-- cancelled: la clínica anuló la oferta o el correo no salió → vuelve a espera, silencios sin cambio.
CREATE FUNCTION public.waitlist_resolve_offer(p_offer_id uuid, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $$
DECLARE
  v_entry_id uuid;
BEGIN
  IF p_action NOT IN ('rejected', 'cancelled') THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_ACTION',
      'error_message', 'Acción no válida.');
  END IF;

  UPDATE waitlist_offers
  SET status = p_action,
      responded_at = CASE WHEN p_action = 'rejected' THEN now() ELSE responded_at END,
      resolved_by = (SELECT id FROM users WHERE auth_user_id = auth.uid() LIMIT 1)
  WHERE id = p_offer_id AND status = 'pending'
  RETURNING entry_id INTO v_entry_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'OFFER_NOT_PENDING',
      'error_message', 'Esta oferta ya no está pendiente. Actualiza la lista.');
  END IF;

  UPDATE waitlist_entries
  SET status = 'waiting',
      silence_count = CASE WHEN p_action = 'rejected' THEN 0 ELSE silence_count END
  WHERE id = v_entry_id AND status = 'offered';

  RETURN jsonb_build_object('success', true);
END;
$$;

-- ── Confirmar ───────────────────────────────────────────────────────────
-- El paciente aceptó: crea el turno por la validación existente (validate_and_create_appointment)
-- y, solo si el turno se creó, marca la oferta y la anotación como confirmadas. Si la validación
-- falla (hueco ocupado, bloqueo, etc.) devuelve ese error y la oferta sigue pendiente.
CREATE FUNCTION public.waitlist_confirm_offer(p_offer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $$
DECLARE
  v_offer waitlist_offers%ROWTYPE;
  v_entry waitlist_entries%ROWTYPE;
  v_treatment text;
  v_result jsonb;
BEGIN
  SELECT * INTO v_offer FROM waitlist_offers WHERE id = p_offer_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'OFFER_NOT_FOUND',
      'error_message', 'No se encontró la oferta.');
  END IF;

  -- Responder tarde no recupera el hueco: primero se materializa la caducidad.
  PERFORM waitlist_expire_offers(v_offer.clinic_id, v_offer.practitioner_id);

  SELECT * INTO v_offer FROM waitlist_offers WHERE id = p_offer_id FOR UPDATE;
  IF v_offer.status = 'expired' OR (v_offer.status = 'pending' AND v_offer.expires_at <= now()) THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'OFFER_EXPIRED',
      'error_message', 'La oferta caducó: pasaron las 2 horas para responder y el hueco ya no está reservado para este paciente.');
  END IF;
  IF v_offer.status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'OFFER_NOT_PENDING',
      'error_message', 'Esta oferta ya no está pendiente. Actualiza la lista.');
  END IF;

  SELECT * INTO v_entry FROM waitlist_entries WHERE id = v_offer.entry_id FOR UPDATE;
  SELECT name INTO v_treatment FROM treatment_types WHERE id = v_offer.treatment_type_id;

  v_result := validate_and_create_appointment(
    v_offer.clinic_id, v_offer.practitioner_id, v_entry.patient_id,
    v_offer.slot_date, v_offer.slot_start_time, 1, COALESCE(v_treatment, 'fkt'), '', 'in_person'
  )::jsonb;

  IF NOT COALESCE((v_result->>'success')::boolean, false) THEN
    RETURN v_result;
  END IF;

  UPDATE waitlist_offers
  SET status = 'confirmed',
      responded_at = now(),
      resolved_by = (SELECT id FROM users WHERE auth_user_id = auth.uid() LIMIT 1),
      appointment_id = (v_result->>'appointment_id')::uuid
  WHERE id = v_offer.id;

  UPDATE waitlist_entries SET status = 'confirmed', silence_count = 0 WHERE id = v_entry.id;

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.waitlist_expire_offers(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.waitlist_create_offer(uuid, date, time, integer, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.waitlist_resolve_offer(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.waitlist_confirm_offer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.waitlist_expire_offers(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.waitlist_create_offer(uuid, date, time, integer, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.waitlist_resolve_offer(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.waitlist_confirm_offer(uuid) TO authenticated, service_role;
