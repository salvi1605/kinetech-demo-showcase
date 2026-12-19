import { supabase } from '@/integrations/supabase/client';
import { formatPatientFullName } from '@/utils/formatters';
import {
  ACTIVE_WAITLIST_STATUSES,
  DUPLICATE_ENTRY_MESSAGE,
  isDuplicateEntryError,
  normalizeWeekdays,
  sortQueue,
  toHHmm,
  type WaitlistEntry,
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
  'patient:patients(full_name, first_surname, second_surname, first_name, second_name, email), ' +
  'treatment:treatment_types(name)';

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
});

const preferenceColumns = (values: WaitlistPreferenceValues) => ({
  treatment_type_id: values.treatmentTypeId || null,
  preferred_weekdays: normalizeWeekdays(values.preferredWeekdays),
  preferred_from_time: toHHmm(values.preferredFromTime),
  preferred_to_time: toHHmm(values.preferredToTime),
  notes: values.notes?.trim() || null,
});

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
  return sortQueue((data ?? []).map(mapEntry));
};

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
