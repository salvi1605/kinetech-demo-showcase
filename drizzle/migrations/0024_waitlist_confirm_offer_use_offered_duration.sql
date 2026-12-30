DROP FUNCTION IF EXISTS public.validate_and_create_appointment(uuid, uuid, uuid, date, time without time zone, integer, text, text, text);

CREATE OR REPLACE FUNCTION public.validate_and_create_appointment(
  p_clinic_id uuid,
  p_practitioner_id uuid,
  p_patient_id uuid,
  p_date date,
  p_start_time time without time zone,
  p_sub_slot integer DEFAULT 1,
  p_treatment_type_key text DEFAULT 'fkt'::text,
  p_notes text DEFAULT ''::text,
  p_mode text DEFAULT 'in_person'::text,
  p_duration_minutes integer DEFAULT 30
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_treatment_type_id UUID;
  v_treatment_name TEXT;
  v_appointment_id UUID;
  v_has_availability BOOLEAN;
  v_weekday INT;
  v_avail_text TEXT;
  v_can_treat BOOLEAN;
  v_candidate_max_concurrent INT;
  v_existing_count INT;
  v_existing_min_concurrent INT;
  v_existing_exclusive_name TEXT;
  v_max_sub_slots INT;
  v_lock_key BIGINT;
  v_has_extended BOOLEAN;
  v_block_reason TEXT;
  v_is_blocked BOOLEAN;
  v_duration_minutes INT;
BEGIN
  -- [0018] Autorización: sin sesión no se opera.
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para realizar esta operación.' USING ERRCODE = '42501';
  END IF;

  -- [0018] Quien llama debe poder gestionar turnos de ese profesional en esa clínica.
  -- (Con campos obligatorios vacíos sigue respondiendo MISSING_FIELDS más abajo.)
  IF p_clinic_id IS NOT NULL AND p_practitioner_id IS NOT NULL AND p_patient_id IS NOT NULL
     AND NOT public.can_manage_appointment(p_clinic_id, p_practitioner_id) THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'FORBIDDEN',
      'error_message', 'No tienes permiso para crear turnos para este profesional en esta clínica.');
  END IF;

  IF p_sub_slot IS NULL OR p_sub_slot < 1 THEN
    p_sub_slot := 1;
  END IF;

  v_duration_minutes := CASE
    WHEN p_duration_minutes IS NOT NULL AND p_duration_minutes > 0 THEN p_duration_minutes
    ELSE 30
  END;

  v_lock_key := abs(hashtext(p_practitioner_id::text || p_clinic_id::text || p_date::text || p_start_time::text));
  PERFORM pg_advisory_xact_lock(v_lock_key);

  IF p_clinic_id IS NULL OR p_practitioner_id IS NULL OR p_patient_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'MISSING_FIELDS',
      'error_message', 'Faltan campos obligatorios');
  END IF;

  IF p_date < CURRENT_DATE THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'PAST_DATE',
      'error_message', 'No se pueden crear turnos en fechas pasadas');
  END IF;

  -- ── 1.5 PRACTITIONER BLOCK CHECK (NEW) ──
  -- Reject if practitioner has a practitioner_block exception covering this date/time.
  SELECT EXISTS(
    SELECT 1 FROM schedule_exceptions
    WHERE clinic_id = p_clinic_id
      AND practitioner_id = p_practitioner_id
      AND date = p_date
      AND type = 'practitioner_block'
      AND (
        -- Full-day block (no time range)
        (from_time IS NULL OR to_time IS NULL)
        -- Or partial block covering this start_time
        OR (p_start_time >= from_time AND p_start_time < to_time)
      )
  ), (
    SELECT reason FROM schedule_exceptions
    WHERE clinic_id = p_clinic_id
      AND practitioner_id = p_practitioner_id
      AND date = p_date
      AND type = 'practitioner_block'
      AND (
        (from_time IS NULL OR to_time IS NULL)
        OR (p_start_time >= from_time AND p_start_time < to_time)
      )
    LIMIT 1
  )
  INTO v_is_blocked, v_block_reason;

  IF v_is_blocked THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'BLOCKED',
      'error_message', 'Profesional no disponible: ' || COALESCE(UPPER(v_block_reason), 'BLOQUEO'));
  END IF;

  -- 2. Availability check
  v_weekday := EXTRACT(DOW FROM p_date)::INT;
  SELECT EXISTS(
    SELECT 1 FROM resolved_practitioner_availability(p_clinic_id, p_practitioner_id, p_date) pa
    WHERE pa.weekday = v_weekday AND p_start_time >= pa.from_time AND p_start_time < pa.to_time
  ) INTO v_has_availability;

  IF NOT v_has_availability THEN
    SELECT EXISTS(
      SELECT 1 FROM schedule_exceptions
      WHERE clinic_id = p_clinic_id AND practitioner_id = p_practitioner_id
        AND date = p_date AND type = 'extended_hours'
        AND p_start_time >= from_time AND p_start_time < to_time
    ) INTO v_has_extended;

    IF v_has_extended THEN
      v_has_availability := true;
    END IF;
  END IF;

  IF NOT v_has_availability THEN
    IF practitioner_has_schedule_on(p_clinic_id, p_practitioner_id, p_date) THEN
      SELECT STRING_AGG(
        CASE weekday WHEN 0 THEN 'Dom' WHEN 1 THEN 'Lun' WHEN 2 THEN 'Mar'
          WHEN 3 THEN 'Mié' WHEN 4 THEN 'Jue' WHEN 5 THEN 'Vie' WHEN 6 THEN 'Sáb' END
        || ' ' || SUBSTRING(from_time::TEXT FROM 1 FOR 5) || '–' || SUBSTRING(to_time::TEXT FROM 1 FOR 5), ', '
      ) INTO v_avail_text
      FROM resolved_practitioner_availability(p_clinic_id, p_practitioner_id, p_date)
      WHERE weekday = v_weekday;
      RETURN jsonb_build_object('success', false, 'error_code', 'OUT_OF_HOURS',
        'error_message', 'Fuera del horario del profesional. Disponible: ' || COALESCE(v_avail_text, 'N/A'));
    END IF;
  END IF;

  SELECT COALESCE(cs.sub_slots_per_block, 5) INTO v_max_sub_slots
  FROM clinic_settings cs WHERE cs.clinic_id = p_clinic_id;
  v_max_sub_slots := COALESCE(v_max_sub_slots, 5);

  IF p_sub_slot > v_max_sub_slots THEN
    p_sub_slot := 1;
  END IF;

  IF EXISTS(
    SELECT 1 FROM appointments
    WHERE clinic_id = p_clinic_id AND date = p_date AND start_time = p_start_time AND sub_slot = p_sub_slot
      AND status <> 'cancelled'
  ) THEN
    p_sub_slot := NULL;
    FOR i IN 1..v_max_sub_slots LOOP
      IF NOT EXISTS(
        SELECT 1 FROM appointments
        WHERE clinic_id = p_clinic_id AND date = p_date AND start_time = p_start_time AND sub_slot = i
          AND status <> 'cancelled'
      ) THEN
        p_sub_slot := i;
        EXIT;
      END IF;
    END LOOP;

    IF p_sub_slot IS NULL THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'SLOT_FULL',
        'error_message', 'Todos los sub-slots del bloque están ocupados');
    END IF;
  END IF;

  v_treatment_name := CASE p_treatment_type_key
    WHEN 'fkt' THEN 'FKT' WHEN 'atm' THEN 'ATM'
    WHEN 'drenaje' THEN 'Drenaje linfático' WHEN 'drenaje_ultra' THEN 'Drenaje + Ultrasonido'
    WHEN 'masaje' THEN 'Masaje' WHEN 'vestibular' THEN 'Vestibular'
    WHEN 'otro' THEN 'Otro' ELSE p_treatment_type_key
  END;

  SELECT EXISTS(
    SELECT 1 FROM practitioner_treatments pt JOIN treatment_types tt ON pt.treatment_type_id = tt.id
    WHERE pt.practitioner_id = p_practitioner_id AND pt.clinic_id = p_clinic_id AND tt.name = v_treatment_name
  ) INTO v_can_treat;

  IF NOT v_can_treat THEN
    IF EXISTS(SELECT 1 FROM practitioner_treatments WHERE practitioner_id = p_practitioner_id AND clinic_id = p_clinic_id) THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'TREATMENT_NOT_ALLOWED',
        'error_message', 'Este profesional no tiene habilitado el tratamiento: ' || v_treatment_name);
    END IF;
  END IF;

  SELECT id INTO v_treatment_type_id FROM treatment_types
  WHERE clinic_id = p_clinic_id AND name = v_treatment_name AND (is_active = true OR is_active IS NULL) LIMIT 1;

  IF v_treatment_type_id IS NULL THEN
    SELECT id INTO v_treatment_type_id FROM treatment_types
    WHERE clinic_id = p_clinic_id AND (is_active = true OR is_active IS NULL) ORDER BY created_at LIMIT 1;
  END IF;

  v_candidate_max_concurrent := NULL;
  IF v_treatment_type_id IS NOT NULL THEN
    SELECT tt.max_concurrent INTO v_candidate_max_concurrent FROM treatment_types tt WHERE tt.id = v_treatment_type_id;
  END IF;
  v_candidate_max_concurrent := COALESCE(v_candidate_max_concurrent, 2);

  SELECT COUNT(*) INTO v_existing_count
  FROM appointments
  WHERE practitioner_id = p_practitioner_id
    AND clinic_id = p_clinic_id
    AND date = p_date
    AND start_time = p_start_time
    AND status <> 'cancelled';

  IF v_candidate_max_concurrent = 1 AND v_existing_count > 0 THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'EXCLUSIVE_CONFLICT',
      'error_message', 'Conflicto: el tratamiento ' || v_treatment_name || ' es exclusivo y el profesional ya tiene citas en este horario');
  END IF;

  IF v_existing_count > 0 THEN
    SELECT MIN(COALESCE(tt.max_concurrent, 2)) INTO v_existing_min_concurrent
    FROM appointments a
    LEFT JOIN treatment_types tt ON a.treatment_type_id = tt.id
    WHERE a.practitioner_id = p_practitioner_id
      AND a.clinic_id = p_clinic_id
      AND a.date = p_date
      AND a.start_time = p_start_time
      AND a.status <> 'cancelled';

    IF v_existing_min_concurrent = 1 THEN
      SELECT tt.name INTO v_existing_exclusive_name
      FROM appointments a
      LEFT JOIN treatment_types tt ON a.treatment_type_id = tt.id
      WHERE a.practitioner_id = p_practitioner_id
        AND a.clinic_id = p_clinic_id
        AND a.date = p_date
        AND a.start_time = p_start_time
        AND a.status <> 'cancelled'
        AND COALESCE(tt.max_concurrent, 2) = 1
      LIMIT 1;

      RETURN jsonb_build_object('success', false, 'error_code', 'EXCLUSIVE_CONFLICT',
        'error_message', 'El profesional ya tiene ' || COALESCE(v_existing_exclusive_name, 'tratamiento exclusivo') || ' en este horario');
    END IF;

    IF (v_existing_count + 1) > LEAST(v_candidate_max_concurrent, v_existing_min_concurrent, v_max_sub_slots) THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'SLOT_FULL',
        'error_message', 'Se alcanzó el límite de pacientes simultáneos para este profesional en este horario');
    END IF;
  END IF;

  INSERT INTO appointments (
    clinic_id, practitioner_id, patient_id, date, start_time,
    duration_minutes, sub_slot, status, notes, treatment_type_id, mode, created_by, updated_by
  ) VALUES (
    p_clinic_id, p_practitioner_id, p_patient_id, p_date, p_start_time,
    v_duration_minutes, p_sub_slot, 'scheduled', p_notes, v_treatment_type_id, p_mode::appointment_mode,
    (SELECT id FROM users WHERE auth_user_id = auth.uid() LIMIT 1),
    (SELECT id FROM users WHERE auth_user_id = auth.uid() LIMIT 1)
  ) RETURNING id INTO v_appointment_id;

  INSERT INTO patient_clinical_notes (
    patient_id, clinic_id, practitioner_id, appointment_id,
    note_date, start_time, note_type, body, treatment_type, status, created_by
  ) VALUES (
    p_patient_id, p_clinic_id, p_practitioner_id, v_appointment_id,
    p_date, p_start_time, 'evolution', '', p_treatment_type_key, 'active',
    (SELECT id FROM users WHERE auth_user_id = auth.uid() LIMIT 1)
  ) ON CONFLICT (appointment_id, note_type) WHERE appointment_id IS NOT NULL DO NOTHING;

  RETURN jsonb_build_object('success', true, 'appointment_id', v_appointment_id, 'sub_slot', p_sub_slot);
END;
$function$;

REVOKE ALL ON FUNCTION public.validate_and_create_appointment(uuid, uuid, uuid, date, time without time zone, integer, text, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_and_create_appointment(uuid, uuid, uuid, date, time without time zone, integer, text, text, text, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.waitlist_confirm_offer(p_offer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_offer waitlist_offers%ROWTYPE;
  v_entry waitlist_entries%ROWTYPE;
  v_treatment text;
  v_duration_minutes int;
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

  -- Usar la duración guardada en la oferta; si faltara, usar la del hueco liberado (turno cancelado),
  -- o el bloque del horario vigente / clínica, y 30 como último respaldo.
  v_duration_minutes := NULLIF(v_offer.slot_duration_minutes, 0);
  IF v_duration_minutes IS NULL OR v_duration_minutes <= 0 THEN
    SELECT a.duration_minutes
    INTO v_duration_minutes
    FROM appointments a
    WHERE a.clinic_id = v_offer.clinic_id
      AND a.practitioner_id = v_offer.practitioner_id
      AND a.date = v_offer.slot_date
      AND a.start_time = v_offer.slot_start_time
      AND a.status = 'cancelled'
      AND a.duration_minutes > 0
    ORDER BY a.updated_at DESC NULLS LAST, a.created_at DESC NULLS LAST
    LIMIT 1;
  END IF;
  IF v_duration_minutes IS NULL OR v_duration_minutes <= 0 THEN
    SELECT pa.slot_minutes
    INTO v_duration_minutes
    FROM resolved_practitioner_availability(v_offer.clinic_id, v_offer.practitioner_id, v_offer.slot_date) pa
    WHERE pa.weekday = EXTRACT(DOW FROM v_offer.slot_date)::INT
      AND v_offer.slot_start_time >= pa.from_time
      AND v_offer.slot_start_time < pa.to_time
      AND pa.slot_minutes > 0
    LIMIT 1;
  END IF;
  IF v_duration_minutes IS NULL OR v_duration_minutes <= 0 THEN
    SELECT cs.min_slot_minutes
    INTO v_duration_minutes
    FROM clinic_settings cs
    WHERE cs.clinic_id = v_offer.clinic_id
      AND cs.min_slot_minutes > 0
    LIMIT 1;
  END IF;
  v_duration_minutes := COALESCE(v_duration_minutes, 30);

  v_result := validate_and_create_appointment(
    v_offer.clinic_id, v_offer.practitioner_id, v_entry.patient_id,
    v_offer.slot_date, v_offer.slot_start_time, 1, COALESCE(v_treatment, 'fkt'), '', 'in_person',
    v_duration_minutes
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
$function$;

REVOKE ALL ON FUNCTION public.waitlist_confirm_offer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.waitlist_confirm_offer(uuid) TO authenticated, service_role;