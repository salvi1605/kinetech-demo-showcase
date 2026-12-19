import { supabase } from '@/integrations/supabase/client';
import { formatPatientFullName } from '@/utils/formatters';
import { fetchResolvedAvailability } from '@/utils/availabilityVersionsStorage';
import type { OfferContext, OfferException } from '@/utils/waitlistOffers';
import { fetchAllRows } from '@/utils/fetchAllRows';
import type { WaitlistReportOffer } from '@/utils/reportMetrics';
import {
  ACTIVE_WAITLIST_STATUSES,
  DUPLICATE_ENTRY_MESSAGE,
  buildOfferHistory,
  countWaitingByPractitioner,
  isDuplicateEntryError,
  normalizeWeekdays,
  sortQueue,
  toHHmm,
  type WaitlistEntry,
  type WaitlistPendingOffer,
  type WaitlistStatus,
} from '@/utils/waitlist';

/** El paciente ya tiene una anotación activa con ese profesional. */
export class WaitlistDuplicateError extends Error {
  constructor() {
    super(DUPLICATE_ENTRY_MESSAGE);
    this.name = 'WaitlistDuplicateError';
  }
}

/** La anotación ya no está activa (otra persona la retiró o cambió de estado). */
export class WaitlistEntryNotActiveError extends Error {
  constructor() {
    super('Esta anotación ya no está activa. Actualiza la lista e inténtalo de nuevo.');
    this.name = 'WaitlistEntryNotActiveError';
  }
}

export interface WaitlistPreferenceValues {
  treatmentTypeId: string | null;
  preferredWeekdays: number[] | null;
  preferredFromTime: string | null;
  preferredToTime: string | null;
  notes: string | null;
}

export interface CreateWaitlistEntryInput extends WaitlistPreferenceValues {
  clinicId: string;
  patientId: string;
  practitionerId: string;
  createdBy: string | null;
}

const ENTRY_SELECT =
  'id, clinic_id, patient_id, practitioner_id, treatment_type_id, preferred_weekdays, preferred_from_time, preferred_to_time, notes, status, queue_order, silence_count, created_at, ' +
  'patient:patients(full_name, first_surname, second_surname, first_name, second_name, email, contact_auth_email), ' +
  'treatment:treatment_types(name), ' +
  'offers:waitlist_offers(id, slot_date, slot_start_time, slot_duration_minutes, treatment_type_id, offered_at, expires_at, status, treatment:treatment_types(name))';

const mapPendingOffer = (rows: any[] | null | undefined): WaitlistPendingOffer | null => {
  const row = (rows ?? []).find(o => o.status === 'pending');
  if (!row) return null;
  return {
    id: row.id,
    slotDate: row.slot_date,
    slotStartTime: toHHmm(row.slot_start_time) as string,
    slotDurationMinutes: row.slot_duration_minutes,
    treatmentTypeId: row.treatment_type_id ?? null,
    treatmentName: row.treatment?.name ?? null,
    offeredAt: row.offered_at,
    expiresAt: row.expires_at,
  };
};

const mapOfferHistory = (rows: any[] | null | undefined) =>
  buildOfferHistory(
    (rows ?? []).map(o => ({
      id: o.id,
      slotDate: o.slot_date,
      slotStartTime: toHHmm(o.slot_start_time) as string,
      slotDurationMinutes: o.slot_duration_minutes,
      offeredAt: o.offered_at,
      status: o.status,
    })),
  );

const mapEntry = (row: any): WaitlistEntry => ({
  id: row.id,
  clinicId: row.clinic_id,
  patientId: row.patient_id,
  practitionerId: row.practitioner_id,
  treatmentTypeId: row.treatment_type_id ?? null,
  treatmentName: row.treatment?.name ?? null,
  preferredWeekdays: normalizeWeekdays(row.preferred_weekdays),
  preferredFromTime: toHHmm(row.preferred_from_time),
  preferredToTime: toHHmm(row.preferred_to_time),
  notes: row.notes?.trim() || null,
  status: row.status as WaitlistStatus,
  queueOrder: Number(row.queue_order),
  silenceCount: row.silence_count ?? 0,
  createdAt: row.created_at,
  patientName: row.patient ? formatPatientFullName(row.patient) : 'Paciente',
  patientEmail: row.patient?.email?.trim() || null,
  patientEmailConsent: row.patient?.contact_auth_email === true,
  patientVisible: !!row.patient,
  pendingOffer: mapPendingOffer(row.offers),
  offerHistory: mapOfferHistory(row.offers),
});

const preferenceColumns = (values: WaitlistPreferenceValues) => ({
  treatment_type_id: values.treatmentTypeId || null,
  preferred_weekdays: normalizeWeekdays(values.preferredWeekdays),
  preferred_from_time: toHHmm(values.preferredFromTime),
  preferred_to_time: toHHmm(values.preferredToTime),
  notes: values.notes?.trim() || null,
});

/**
 * El profesional no ve la ficha de pacientes que nunca atendió (regla de privacidad). Solo para los
 * anotados en SU lista de espera activa, la base devuelve nombre y email por `waitlist_entry_patients`.
 * Se consulta únicamente si alguna fila llegó sin ficha (recepción y administración nunca la usan).
 * Si la consulta falla, esas filas siguen ocultas: nunca se muestra más de lo que la base permite.
 */
const withOwnWaitlistPatients = async (clinicId: string, practitionerId: string, rows: any[]): Promise<any[]> => {
  if (!rows.some(r => !r.patient)) return rows;
  const { data, error } = await supabase.rpc('waitlist_entry_patients', {
    p_clinic_id: clinicId,
    p_practitioner_id: practitionerId,
  });
  if (error) {
    console.error('Error loading own waitlist patients:', error);
    return rows;
  }
  const byEntry = new Map<string, any>(((data as any[]) ?? []).map(p => [p.entry_id, p]));
  return rows.map(r => (r.patient || !byEntry.has(r.id) ? r : { ...r, patient: byEntry.get(r.id) }));
};

/** Anotaciones activas de un profesional, en orden de cola. */
export const fetchWaitlistEntries = async (clinicId: string, practitionerId: string): Promise<WaitlistEntry[]> => {
  const { data, error } = await supabase
    .from('waitlist_entries')
    .select(ENTRY_SELECT)
    .eq('clinic_id', clinicId)
    .eq('practitioner_id', practitionerId)
    .in('status', ACTIVE_WAITLIST_STATUSES)
    .order('queue_order', { ascending: true });
  if (error) throw error;
  const rows = await withOwnWaitlistPatients(clinicId, practitionerId, (data ?? []) as any[]);
  return sortQueue(rows.map(mapEntry));
};

/**
 * Personas en espera por profesional (solo anotaciones «En espera»), con una única consulta por clínica.
 * La base ya limita al profesional a su propia lista.
 */
export const fetchWaitingCounts = async (clinicId: string): Promise<Record<string, number>> => {
  const rows = await fetchAllRows<{ practitioner_id: string }>((from, to) =>
    supabase
      .from('waitlist_entries')
      .select('id, practitioner_id')
      .eq('clinic_id', clinicId)
      .eq('status', 'waiting')
      .order('id')
      .range(from, to),
  );
  return countWaitingByPractitioner(rows);
};

/** Ofertas hechas en un período (por fecha y hora de la oferta), para el reporte de lista de espera. */
export const fetchWaitlistOffersForReport = async (input: {
  clinicId: string;
  /** Inicio del período (incluido) y fin (excluido), en ISO. */
  fromIso: string;
  toIso: string;
  practitionerId?: string;
}): Promise<WaitlistReportOffer[]> =>
  fetchAllRows<WaitlistReportOffer>((from, to) => {
    let q = supabase
      .from('waitlist_offers')
      .select('id, practitioner_id, status, offered_at, responded_at, appointment_id')
      .eq('clinic_id', input.clinicId)
      .gte('offered_at', input.fromIso)
      .lt('offered_at', input.toIso);
    if (input.practitionerId) q = q.eq('practitioner_id', input.practitionerId);
    return q.order('id').range(from, to);
  });

/** Anota a un paciente. Si ya tiene una anotación activa con ese profesional lanza WaitlistDuplicateError. */
export const createWaitlistEntry = async (input: CreateWaitlistEntryInput): Promise<void> => {
  const { error } = await supabase.from('waitlist_entries').insert({
    clinic_id: input.clinicId,
    patient_id: input.patientId,
    practitioner_id: input.practitionerId,
    created_by: input.createdBy || null,
    ...preferenceColumns(input),
  });
  if (error) {
    if (isDuplicateEntryError(error)) throw new WaitlistDuplicateError();
    throw error;
  }
};

/** Edita la preferencia y las notas de una anotación activa. No cambia paciente, profesional, estado ni orden. */
export const updateWaitlistEntry = async (id: string, clinicId: string, values: WaitlistPreferenceValues): Promise<void> => {
  const { data, error } = await supabase
    .from('waitlist_entries')
    .update(preferenceColumns(values))
    .eq('id', id)
    .eq('clinic_id', clinicId)
    .in('status', ACTIVE_WAITLIST_STATUSES)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new WaitlistEntryNotActiveError();
};

/** Retira una anotación activa: cambia su estado a 'removed'. Nunca borra la fila. */
export const removeWaitlistEntry = async (id: string, clinicId: string): Promise<void> => {
  const { data, error } = await supabase
    .from('waitlist_entries')
    .update({ status: 'removed' })
    .eq('id', id)
    .eq('clinic_id', clinicId)
    .in('status', ACTIVE_WAITLIST_STATUSES)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new WaitlistEntryNotActiveError();
};

// ── Ofertas (paso 3) ─────────────────────────────────────────────────────

/** Error de una acción de oferta con un mensaje listo para mostrar. */
export class WaitlistOfferError extends Error {
  code: string;
  constructor(message: string, code = 'ERROR') {
    super(message);
    this.name = 'WaitlistOfferError';
    this.code = code;
  }
}

type RpcResult = { success?: boolean; error_code?: string; error_message?: string; offer_id?: string; expires_at?: string; appointment_id?: string };

const unwrap = (data: unknown, fallback: string): RpcResult => {
  const result = (data ?? {}) as RpcResult;
  if (!result.success) throw new WaitlistOfferError(result.error_message || fallback, result.error_code || 'ERROR');
  return result;
};

/**
 * Materializa las ofertas vencidas (oferta caducada, anotación de vuelta en espera, un silencio más;
 * al tercero baja al final). Idempotente: devuelve cuántas ofertas caducó esta llamada.
 */
export const expireWaitlistOffers = async (clinicId: string, practitionerId?: string | null): Promise<number> => {
  const { data, error } = await supabase.rpc('waitlist_expire_offers', {
    p_clinic_id: clinicId,
    p_practitioner_id: practitionerId || undefined,
  });
  if (error) throw error;
  return Number(data ?? 0);
};

/** Datos del día necesarios para validar un hueco: horario vigente, excepciones, turnos y ofertas pendientes. */
export const fetchOfferContext = async (input: {
  clinicId: string;
  practitionerId: string;
  date: string;
  startTime: string;
  subSlotsPerBlock: number;
}): Promise<OfferContext> => {
  const { clinicId, practitionerId, date } = input;
  const [resolved, exceptionsRes, holidaysRes, appointmentsRes, offersRes] = await Promise.all([
    fetchResolvedAvailability(clinicId, practitionerId, date),
    supabase.from('schedule_exceptions').select('type, practitioner_id, from_time, to_time, reason').eq('clinic_id', clinicId).eq('date', date),
    supabase.from('holiday_calendar').select('name').or(`clinic_id.eq.${clinicId},clinic_id.is.null`).eq('date', date),
    supabase
      .from('appointments')
      .select('practitioner_id, start_time, duration_minutes')
      .eq('clinic_id', clinicId)
      .eq('date', date)
      .neq('status', 'cancelled'),
    supabase
      .from('waitlist_offers')
      .select('slot_start_time, slot_duration_minutes, expires_at')
      .eq('clinic_id', clinicId)
      .eq('practitioner_id', practitionerId)
      .eq('slot_date', date)
      .eq('status', 'pending'),
  ]);
  const firstError = exceptionsRes.error || holidaysRes.error || appointmentsRes.error || offersRes.error;
  if (firstError) throw firstError;

  const exceptions: OfferException[] = [
    ...(exceptionsRes.data ?? []).map(e => ({
      type: e.type as OfferException['type'],
      practitionerId: e.practitioner_id,
      fromTime: toHHmm(e.from_time),
      toTime: toHHmm(e.to_time),
      reason: e.reason,
    })),
    ...(holidaysRes.data ?? []).map(h => ({
      type: 'clinic_closed' as const,
      practitionerId: null,
      fromTime: null,
      toTime: null,
      reason: h.name,
    })),
  ];
  const appointments = appointmentsRes.data ?? [];
  const start = toHHmm(input.startTime);

  return {
    resolved,
    exceptions,
    practitionerAppointments: appointments
      .filter(a => a.practitioner_id === practitionerId)
      .map(a => ({ startTime: toHHmm(a.start_time) as string, durationMinutes: a.duration_minutes })),
    clinicAppointmentsAtStart: appointments.filter(a => toHHmm(a.start_time) === start).length,
    pendingOffers: (offersRes.data ?? []).map(o => ({
      startTime: toHHmm(o.slot_start_time) as string,
      durationMinutes: o.slot_duration_minutes,
      expiresAt: o.expires_at,
    })),
    subSlotsPerBlock: input.subSlotsPerBlock,
  };
};

export interface OfferSlotValues {
  entryId: string;
  date: string;
  startTime: string;
  durationMinutes: number;
  treatmentTypeId: string | null;
}

/** Lee el mensaje de error que devolvió la función de correo. */
const functionErrorMessage = async (error: any): Promise<string | null> => {
  try {
    const body = await error?.context?.json?.();
    return typeof body?.error === 'string' ? body.error : null;
  } catch {
    return null;
  }
};

/**
 * Ofrece un hueco: crea la oferta (vence a las 2 horas, anotación → Ofrecido) y envía el correo.
 * Si el correo no sale, la oferta se cancela y la anotación vuelve a En espera.
 */
export const offerWaitlistSlot = async (values: OfferSlotValues): Promise<{ offerId: string; expiresAt: string }> => {
  const { data, error } = await supabase.rpc('waitlist_create_offer', {
    p_entry_id: values.entryId,
    p_slot_date: values.date,
    p_slot_start_time: values.startTime,
    p_slot_duration_minutes: values.durationMinutes,
    p_treatment_type_id: values.treatmentTypeId || undefined,
  });
  if (error) throw error;
  const created = unwrap(data, 'No se pudo crear la oferta.');
  const offerId = created.offer_id as string;

  let sendError: string | null = null;
  try {
    const { data: sent, error: fnError } = await supabase.functions.invoke('send-waitlist-offer', { body: { offerId } });
    if (fnError) sendError = (await functionErrorMessage(fnError)) || 'No se pudo enviar el correo de la oferta.';
    else if (!(sent as any)?.success) sendError = (sent as any)?.error || 'No se pudo enviar el correo de la oferta.';
  } catch (err) {
    console.error('Error sending waitlist offer email:', err);
    sendError = 'No se pudo enviar el correo de la oferta.';
  }

  if (sendError) {
    let cancelled = false;
    try {
      await resolveWaitlistOffer(offerId, 'cancelled');
      cancelled = true;
    } catch (err) {
      console.error('Error cancelling waitlist offer after email failure:', err);
    }
    throw new WaitlistOfferError(
      cancelled
        ? `${sendError} La oferta no quedó vigente y el paciente sigue en espera.`
        : `${sendError} No se pudo anular la oferta automáticamente: cancélala desde la lista.`,
      'EMAIL_FAILED',
    );
  }

  return { offerId, expiresAt: created.expires_at as string };
};

/** «Rechazó» (reinicia los silencios) o «Cancelar oferta» (no los cambia). La anotación vuelve a En espera. */
export const resolveWaitlistOffer = async (offerId: string, action: 'rejected' | 'cancelled'): Promise<void> => {
  const { data, error } = await supabase.rpc('waitlist_resolve_offer', { p_offer_id: offerId, p_action: action });
  if (error) throw error;
  unwrap(data, 'No se pudo actualizar la oferta.');
};

/**
 * «Confirmar»: crea el turno por la validación existente. Si el hueco ya se ocupó (o la oferta
 * caducó) lanza WaitlistOfferError con el motivo y no cambia nada.
 */
export const confirmWaitlistOffer = async (offerId: string): Promise<{ appointmentId: string }> => {
  const { data, error } = await supabase.rpc('waitlist_confirm_offer', { p_offer_id: offerId });
  if (error) throw error;
  const result = unwrap(data, 'No se pudo crear el turno.');
  return { appointmentId: result.appointment_id as string };
};
