-- ============================================================================================
-- APLICADA el 19/12/2026 como drizzle/migrations/0009_availability_resolver_by_date.sql, con aprobación del dueño, junto con la publicación. Se conserva como referencia.
-- Paso 3/4: resolutor de horarios por fecha en el servidor.
--
-- DECISIÓN DEL DUEÑO (18/12/2026, Paso 4/4): esta migración se aplica RECIÉN AL PUBLICAR,
-- junto con el resto de lo que esté preparado, y nunca antes. Motivos:
--   1. La base es una sola para preview y producción: aplicarla antes cambia de inmediato las
--      validaciones de reserva de producción (turno nuevo, creación masiva, edición y reprogramación).
--   2. La app publicada todavía no sincroniza la versión base: si alguien edita un horario desde
--      producción antes de publicar, el servidor validaría contra una versión base desactualizada.
-- Hasta entonces, validate_and_create_appointment y validate_and_update_appointment siguen leyendo
-- practitioner_availability.
-- ============================================================================================
-- Reversión: volver a crear validate_and_create_appointment y validate_and_update_appointment con su
-- definición anterior (leían practitioner_availability) y eliminar las tres funciones nuevas.

-- 1. Reconciliar la versión base con practitioner_availability (por si hubo ediciones desde la app publicada)
INSERT INTO public.availability_versions (clinic_id, practitioner_id, valid_from, valid_until)
SELECT DISTINCT pa.clinic_id, pa.practitioner_id, NULL::date, NULL::date
FROM public.practitioner_availability pa
WHERE NOT EXISTS (
  SELECT 1 FROM public.availability_versions v
  WHERE v.clinic_id = pa.clinic_id AND v.practitioner_id = pa.practitioner_id AND v.valid_from IS NULL
);

DELETE FROM public.availability_version_slots s
USING public.availability_versions v
WHERE s.version_id = v.id AND v.valid_from IS NULL;

INSERT INTO public.availability_version_slots (version_id, weekday, from_time, to_time, capacity, slot_minutes)
SELECT b.id, pa.weekday, pa.from_time, pa.to_time, pa.capacity, pa.slot_minutes
FROM public.practitioner_availability pa
JOIN LATERAL (
  SELECT v.id FROM public.availability_versions v
  WHERE v.clinic_id = pa.clinic_id AND v.practitioner_id = pa.practitioner_id AND v.valid_from IS NULL
  ORDER BY v.created_at, v.id LIMIT 1
) b ON true;

-- 2. Resolutor: versión fechada cuyo rango contiene la fecha; si ninguna, la versión base
CREATE OR REPLACE FUNCTION public.resolve_availability_version_id(p_clinic_id uuid, p_practitioner_id uuid, p_date date)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $fn$
  SELECT COALESCE(
    (SELECT v.id FROM public.availability_versions v
      WHERE v.clinic_id = p_clinic_id AND v.practitioner_id = p_practitioner_id
        AND v.valid_from IS NOT NULL AND v.valid_from <= p_date
        AND (v.valid_until IS NULL OR p_date <= v.valid_until)
      ORDER BY v.valid_from DESC, v.id LIMIT 1),
    (SELECT v.id FROM public.availability_versions v
      WHERE v.clinic_id = p_clinic_id AND v.practitioner_id = p_practitioner_id AND v.valid_from IS NULL
      ORDER BY v.created_at, v.id LIMIT 1)
  );
$fn$;

CREATE OR REPLACE FUNCTION public.resolved_practitioner_availability(p_clinic_id uuid, p_practitioner_id uuid, p_date date)
RETURNS TABLE(weekday smallint, from_time time without time zone, to_time time without time zone, capacity integer, slot_minutes integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $fn$
  SELECT s.weekday, s.from_time, s.to_time, s.capacity, s.slot_minutes
  FROM public.availability_version_slots s
  WHERE s.version_id = public.resolve_availability_version_id(p_clinic_id, p_practitioner_id, p_date);
$fn$;

-- Hay horario definido en la fecha: rige una versión fechada, o la base tiene al menos una franja
CREATE OR REPLACE FUNCTION public.practitioner_has_schedule_on(p_clinic_id uuid, p_practitioner_id uuid, p_date date)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM public.availability_versions v
    WHERE v.id = public.resolve_availability_version_id(p_clinic_id, p_practitioner_id, p_date)
      AND (v.valid_from IS NOT NULL
           OR EXISTS (SELECT 1 FROM public.availability_version_slots s WHERE s.version_id = v.id))
  );
$fn$;

REVOKE ALL ON FUNCTION public.resolve_availability_version_id(uuid, uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.resolved_practitioner_availability(uuid, uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.practitioner_has_schedule_on(uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_availability_version_id(uuid, uuid, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.resolved_practitioner_availability(uuid, uuid, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.practitioner_has_schedule_on(uuid, uuid, date) TO authenticated, service_role;

-- 3. Validaciones de reserva y edición: mismas reglas, leyendo el horario vigente en la fecha del turno.
--    Único cambio respecto de la versión actual: las tres lecturas de practitioner_availability de cada función.

CREATE OR REPLACE FUNCTION public.validate_and_create_appointment(p_clinic_id uuid, p_practitioner_id uuid, p_patient_id uuid, p_date date, p_start_time time without time zone, p_sub_slot integer DEFAULT 1, p_treatment_type_key text DEFAULT 'fkt'::text, p_notes text DEFAULT ''::text, p_mode text DEFAULT 'in_person'::text)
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
BEGIN
  IF p_sub_slot IS NULL OR p_sub_slot < 1 THEN
    p_sub_slot := 1;
  END IF;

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
    30, p_sub_slot, 'scheduled', p_notes, v_treatment_type_id, p_mode::appointment_mode,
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

CREATE OR REPLACE FUNCTION public.validate_and_update_appointment(p_appointment_id uuid, p_practitioner_id uuid DEFAULT NULL::uuid, p_date date DEFAULT NULL::date, p_start_time time without time zone DEFAULT NULL::time without time zone, p_sub_slot integer DEFAULT NULL::integer, p_status text DEFAULT NULL::text, p_treatment_type_key text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_current RECORD;
  v_new_practitioner_id UUID;
  v_new_date DATE;
  v_new_start_time TIME;
  v_new_status TEXT;
  v_new_treatment_key TEXT;
  v_new_notes TEXT;
  v_weekday INT;
  v_has_any_availability BOOLEAN;
  v_is_within_slot BOOLEAN;
  v_avail_text TEXT;
  v_treatment_name TEXT;
  v_treatment_type_id UUID;
  v_block_reason TEXT;
  v_max_sub_slots INT;
  v_free_slot INT;
  v_date_or_time_changed BOOLEAN;
  v_evo_body TEXT;
  v_has_any_pt BOOLEAN;
  v_candidate_max_concurrent INT;
  v_existing_count INT;
  v_existing_min_concurrent INT;
  v_existing_exclusive_name TEXT;
  v_dest_key1 INT;
  v_dest_key2 INT;
  v_src_key1 INT;
  v_src_key2 INT;
  v_current_user_id UUID;
  v_audit_changes JSONB;
  v_audit_action TEXT;
  v_has_extended BOOLEAN;
BEGIN
  SELECT id INTO v_current_user_id FROM public.users WHERE auth_user_id = auth.uid();

  SELECT a.*, tt.name AS current_treatment_name
  INTO v_current
  FROM appointments a
  LEFT JOIN treatment_types tt ON a.treatment_type_id = tt.id
  WHERE a.id = p_appointment_id;

  IF v_current IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'NOT_FOUND', 'error_message', 'Cita no encontrada');
  END IF;

  -- ── Defensive sub_slot validation ──
  IF p_sub_slot IS NOT NULL AND p_sub_slot < 1 THEN
    p_sub_slot := 1;
  END IF;

  v_new_practitioner_id := COALESCE(p_practitioner_id, v_current.practitioner_id);
  v_new_date := COALESCE(p_date, v_current.date);
  v_new_start_time := COALESCE(p_start_time, v_current.start_time);
  v_new_status := COALESCE(p_status, v_current.status::TEXT);
  v_new_treatment_key := COALESCE(p_treatment_type_key, 'fkt');
  v_new_notes := COALESCE(p_notes, v_current.notes);

  v_date_or_time_changed := (v_new_date <> v_current.date)
    OR (v_new_start_time <> v_current.start_time)
    OR (v_new_practitioner_id <> v_current.practitioner_id);

  v_dest_key1 := hashtext(v_new_practitioner_id::text);
  v_dest_key2 := hashtext(v_current.clinic_id::text || '|' || v_new_date::text || '|' || v_new_start_time::text);

  IF v_date_or_time_changed THEN
    v_src_key1 := hashtext(v_current.practitioner_id::text);
    v_src_key2 := hashtext(v_current.clinic_id::text || '|' || v_current.date::text || '|' || v_current.start_time::text);

    IF (v_src_key1, v_src_key2) = (v_dest_key1, v_dest_key2) THEN
      PERFORM pg_advisory_xact_lock(v_dest_key1, v_dest_key2);
    ELSIF (v_src_key1 < v_dest_key1) OR (v_src_key1 = v_dest_key1 AND v_src_key2 < v_dest_key2) THEN
      PERFORM pg_advisory_xact_lock(v_src_key1, v_src_key2);
      PERFORM pg_advisory_xact_lock(v_dest_key1, v_dest_key2);
    ELSE
      PERFORM pg_advisory_xact_lock(v_dest_key1, v_dest_key2);
      PERFORM pg_advisory_xact_lock(v_src_key1, v_src_key2);
    END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(v_dest_key1, v_dest_key2);
  END IF;

  IF v_date_or_time_changed THEN
    SELECT reason INTO v_block_reason
    FROM schedule_exceptions
    WHERE clinic_id = v_current.clinic_id AND practitioner_id = v_new_practitioner_id
      AND date = v_new_date AND type = 'practitioner_block'
    LIMIT 1;

    IF v_block_reason IS NOT NULL THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'BLOCKED',
        'error_message', 'Profesional no disponible: ' || COALESCE(UPPER(v_block_reason), 'BLOQUEO'));
    END IF;

    v_weekday := EXTRACT(DOW FROM v_new_date)::INT;

    v_has_any_availability := practitioner_has_schedule_on(v_current.clinic_id, v_new_practitioner_id, v_new_date);

    IF v_has_any_availability THEN
      SELECT EXISTS(
        SELECT 1 FROM resolved_practitioner_availability(v_current.clinic_id, v_new_practitioner_id, v_new_date)
        WHERE weekday = v_weekday AND v_new_start_time >= from_time AND v_new_start_time < to_time
      ) INTO v_is_within_slot;

      IF NOT v_is_within_slot THEN
        SELECT EXISTS(
          SELECT 1 FROM schedule_exceptions
          WHERE clinic_id = v_current.clinic_id AND practitioner_id = v_new_practitioner_id
            AND date = v_new_date AND type = 'extended_hours'
            AND v_new_start_time >= from_time AND v_new_start_time < to_time
        ) INTO v_has_extended;

        IF v_has_extended THEN
          v_is_within_slot := true;
        END IF;
      END IF;

      IF NOT v_is_within_slot THEN
        SELECT string_agg(
          SUBSTRING(from_time::TEXT FROM 1 FOR 5) || '–' || SUBSTRING(to_time::TEXT FROM 1 FOR 5), ', '
        ) INTO v_avail_text
        FROM resolved_practitioner_availability(v_current.clinic_id, v_new_practitioner_id, v_new_date)
        WHERE weekday = v_weekday;

        RETURN jsonb_build_object('success', false, 'error_code', 'OUT_OF_HOURS',
          'error_message', 'Fuera del horario del profesional. Disponible: ' || COALESCE(v_avail_text, 'sin horario este día'));
      END IF;
    END IF;
  END IF;

  v_treatment_name := CASE v_new_treatment_key
    WHEN 'fkt' THEN 'FKT' WHEN 'atm' THEN 'ATM'
    WHEN 'drenaje' THEN 'Drenaje linfática' WHEN 'drenaje_ultra' THEN 'Drenaje + Ultrasonido'
    WHEN 'masaje' THEN 'Masaje' WHEN 'vestibular' THEN 'Vestibular'
    WHEN 'otro' THEN 'Otro' ELSE v_new_treatment_key
  END;

  SELECT EXISTS(
    SELECT 1 FROM practitioner_treatments WHERE practitioner_id = v_new_practitioner_id
  ) INTO v_has_any_pt;

  IF v_has_any_pt THEN
    SELECT id INTO v_treatment_type_id
    FROM treatment_types
    WHERE clinic_id = v_current.clinic_id AND name = v_treatment_name AND is_active = true
    LIMIT 1;

    IF v_treatment_type_id IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM practitioner_treatments
      WHERE practitioner_id = v_new_practitioner_id AND treatment_type_id = v_treatment_type_id
    ) THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'TREATMENT_NOT_ALLOWED',
        'error_message', 'El profesional no tiene asignado el tratamiento: ' || v_treatment_name);
    END IF;
  END IF;

  IF v_treatment_type_id IS NULL THEN
    SELECT id INTO v_treatment_type_id
    FROM treatment_types
    WHERE clinic_id = v_current.clinic_id AND name = v_treatment_name AND is_active = true
    LIMIT 1;
  END IF;

  SELECT COALESCE(tt.max_concurrent, 2) INTO v_candidate_max_concurrent
  FROM treatment_types tt WHERE tt.id = v_treatment_type_id;
  v_candidate_max_concurrent := COALESCE(v_candidate_max_concurrent, 2);

  SELECT COALESCE(cs.sub_slots_per_block, 5) INTO v_max_sub_slots
  FROM clinic_settings cs WHERE cs.clinic_id = v_current.clinic_id;
  v_max_sub_slots := COALESCE(v_max_sub_slots, 5);

  SELECT COUNT(*) INTO v_existing_count
  FROM appointments
  WHERE practitioner_id = v_new_practitioner_id AND date = v_new_date
    AND start_time = v_new_start_time AND clinic_id = v_current.clinic_id
    AND status <> 'cancelled' AND id <> p_appointment_id;

  IF v_candidate_max_concurrent = 1 AND v_existing_count > 0 THEN
    RETURN jsonb_build_object('success', false, 'error_code', 'EXCLUSIVE_CONFLICT',
      'error_message', 'Conflicto: el tratamiento ' || v_treatment_name || ' es exclusivo y ya hay citas en este horario');
  END IF;

  IF v_existing_count > 0 THEN
    SELECT MIN(COALESCE(tt.max_concurrent, 2)) INTO v_existing_min_concurrent
    FROM appointments a
    LEFT JOIN treatment_types tt ON a.treatment_type_id = tt.id
    WHERE a.practitioner_id = v_new_practitioner_id AND a.date = v_new_date
      AND a.start_time = v_new_start_time AND a.clinic_id = v_current.clinic_id
      AND a.status <> 'cancelled' AND a.id <> p_appointment_id;

    IF v_existing_min_concurrent = 1 THEN
      SELECT tt.name INTO v_existing_exclusive_name
      FROM appointments a LEFT JOIN treatment_types tt ON a.treatment_type_id = tt.id
      WHERE a.practitioner_id = v_new_practitioner_id AND a.date = v_new_date
        AND a.start_time = v_new_start_time AND a.clinic_id = v_current.clinic_id
        AND a.status <> 'cancelled' AND a.id <> p_appointment_id
        AND COALESCE(tt.max_concurrent, 2) = 1
      LIMIT 1;

      RETURN jsonb_build_object('success', false, 'error_code', 'EXCLUSIVE_CONFLICT',
        'error_message', 'El profesional ya tiene ' || COALESCE(v_existing_exclusive_name, 'tratamiento exclusivo') || ' en este horario');
    END IF;

    IF (v_existing_count + 1) > LEAST(v_candidate_max_concurrent, v_existing_min_concurrent, v_max_sub_slots) THEN
      RETURN jsonb_build_object('success', false, 'error_code', 'SLOT_FULL',
        'error_message', 'Se alcanzó el límite de pacientes simultáneos para este tratamiento');
    END IF;
  END IF;

  v_free_slot := v_current.sub_slot;

  IF v_date_or_time_changed THEN
    IF p_sub_slot IS NOT NULL THEN
      IF p_sub_slot < 1 OR p_sub_slot > v_max_sub_slots THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'SLOT_FULL',
          'error_message', 'Sub-slot ' || p_sub_slot || ' fuera de rango (1-' || v_max_sub_slots || ')');
      END IF;

      IF EXISTS(
        SELECT 1 FROM appointments
        WHERE clinic_id = v_current.clinic_id AND practitioner_id = v_new_practitioner_id
          AND date = v_new_date AND start_time = v_new_start_time AND sub_slot = p_sub_slot
          AND status <> 'cancelled' AND id <> p_appointment_id
      ) THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'SLOT_FULL',
          'error_message', 'El sub-slot ' || p_sub_slot || ' ya está ocupado. Elegí otro.');
      END IF;

      v_free_slot := p_sub_slot;
    ELSE
      v_free_slot := NULL;
      FOR i IN 1..v_max_sub_slots LOOP
        IF NOT EXISTS(
          SELECT 1 FROM appointments
          WHERE clinic_id = v_current.clinic_id AND practitioner_id = v_new_practitioner_id
            AND date = v_new_date AND start_time = v_new_start_time AND sub_slot = i
            AND status <> 'cancelled' AND id <> p_appointment_id
        ) THEN
          v_free_slot := i; EXIT;
        END IF;
      END LOOP;

      IF v_free_slot IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'SLOT_FULL',
          'error_message', 'Todos los turnos del bloque están ocupados (' || v_max_sub_slots || '/' || v_max_sub_slots || '). Elegí otro horario.');
      END IF;
    END IF;
  END IF;

  UPDATE appointments
  SET practitioner_id = v_new_practitioner_id, date = v_new_date,
      start_time = v_new_start_time, sub_slot = v_free_slot,
      status = v_new_status::appointment_status, treatment_type_id = v_treatment_type_id,
      notes = v_new_notes, updated_at = now(),
      updated_by = v_current_user_id
  WHERE id = p_appointment_id;

  IF v_date_or_time_changed THEN
    UPDATE patient_clinical_notes
    SET note_date = v_new_date, start_time = v_new_start_time,
        practitioner_id = v_new_practitioner_id, updated_at = now()
    WHERE appointment_id = p_appointment_id;
  END IF;

  IF v_new_status = 'cancelled' AND v_current.status::TEXT <> 'cancelled' THEN
    SELECT body INTO v_evo_body
    FROM patient_clinical_notes
    WHERE appointment_id = p_appointment_id AND note_type = 'evolution'
    LIMIT 1;

    IF v_evo_body IS NOT NULL THEN
      IF TRIM(v_evo_body) = '' THEN
        DELETE FROM patient_clinical_notes
        WHERE appointment_id = p_appointment_id AND note_type = 'evolution';
      ELSE
        UPDATE patient_clinical_notes
        SET body = body || E'\n[Sistema] Cita cancelada el ' || TO_CHAR(now(), 'DD/MM/YYYY HH24:MI'),
            status = 'canceled', updated_at = now()
        WHERE appointment_id = p_appointment_id AND note_type = 'evolution';
      END IF;
    END IF;
  END IF;

  v_audit_changes := '{}'::jsonb;

  IF v_new_date <> v_current.date THEN
    v_audit_changes := v_audit_changes || jsonb_build_object('date', jsonb_build_object('from', v_current.date, 'to', v_new_date));
  END IF;
  IF v_new_start_time <> v_current.start_time THEN
    v_audit_changes := v_audit_changes || jsonb_build_object('start_time', jsonb_build_object('from', v_current.start_time::text, 'to', v_new_start_time::text));
  END IF;
  IF v_new_practitioner_id <> v_current.practitioner_id THEN
    v_audit_changes := v_audit_changes || jsonb_build_object('practitioner_id', jsonb_build_object('from', v_current.practitioner_id, 'to', v_new_practitioner_id));
  END IF;
  IF v_new_status <> v_current.status::TEXT THEN
    v_audit_changes := v_audit_changes || jsonb_build_object('status', jsonb_build_object('from', v_current.status::text, 'to', v_new_status));
  END IF;
  IF v_free_slot <> v_current.sub_slot THEN
    v_audit_changes := v_audit_changes || jsonb_build_object('sub_slot', jsonb_build_object('from', v_current.sub_slot, 'to', v_free_slot));
  END IF;
  IF v_new_notes IS DISTINCT FROM v_current.notes THEN
    v_audit_changes := v_audit_changes || jsonb_build_object('notes', jsonb_build_object('from', COALESCE(v_current.notes, ''), 'to', COALESCE(v_new_notes, '')));
  END IF;

  IF v_new_status = 'cancelled' AND v_current.status::TEXT <> 'cancelled' THEN
    v_audit_action := 'cancel';
  ELSIF v_date_or_time_changed THEN
    v_audit_action := 'reschedule';
  ELSE
    v_audit_action := 'update';
  END IF;

  IF v_audit_changes <> '{}'::jsonb THEN
    INSERT INTO audit_log (clinic_id, user_id, entity_type, entity_id, action, payload)
    VALUES (
      v_current.clinic_id, v_current_user_id, 'appointment', p_appointment_id, v_audit_action,
      jsonb_build_object('changes', v_audit_changes)
    );
  END IF;

  RETURN jsonb_build_object('success', true, 'appointment_id', p_appointment_id, 'sub_slot', v_free_slot);
END;
$function$;
