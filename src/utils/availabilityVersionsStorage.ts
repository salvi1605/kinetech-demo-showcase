import { supabase } from '@/integrations/supabase/client';
import type { AvailabilityDay } from '@/components/practitioners/AvailabilityEditor';
import { dbAvailabilityToEditor } from '@/utils/availabilityHelpers';
import { editorToSlotRows, type AvailabilityVersion } from '@/utils/availabilityVersions';

const replaceVersionSlots = async (versionId: string, days: AvailabilityDay[]) => {
  const { error: deleteError } = await supabase
    .from('availability_version_slots')
    .delete()
    .eq('version_id', versionId);
  if (deleteError) throw deleteError;

  const rows = editorToSlotRows(days).map(r => ({ ...r, version_id: versionId }));
  if (rows.length > 0) {
    const { error } = await supabase.from('availability_version_slots').insert(rows);
    if (error) throw error;
  }
};

/**
 * Deja las franjas de la versión base (valid_from NULL) idénticas a la plantilla actual.
 * Si el profesional todavía no tiene versión base, la crea.
 */
export const syncBaseVersionSlots = async (
  clinicId: string,
  practitionerId: string,
  days: AvailabilityDay[]
) => {
  const { data: existing, error: findError } = await supabase
    .from('availability_versions')
    .select('id')
    .eq('clinic_id', clinicId)
    .eq('practitioner_id', practitionerId)
    .is('valid_from', null)
    .order('created_at', { ascending: true })
    .limit(1);
  if (findError) throw findError;

  let baseId = existing?.[0]?.id;
  if (!baseId) {
    const { data: created, error: createError } = await supabase
      .from('availability_versions')
      .insert({ clinic_id: clinicId, practitioner_id: practitionerId, valid_from: null, valid_until: null })
      .select('id')
      .single();
    if (createError) throw createError;
    baseId = created.id;
  }

  await replaceVersionSlots(baseId, days);
};

/**
 * Guarda la plantilla actual (aplica de inmediato) en practitioner_availability
 * y sincroniza la versión base. `baseSynced` indica si la sincronización funcionó.
 */
export const saveCurrentTemplate = async (
  clinicId: string,
  practitionerId: string,
  days: AvailabilityDay[]
): Promise<{ baseSynced: boolean }> => {
  const { error: deleteError } = await supabase
    .from('practitioner_availability')
    .delete()
    .eq('clinic_id', clinicId)
    .eq('practitioner_id', practitionerId);
  if (deleteError) throw deleteError;

  const rows = editorToSlotRows(days).map(r => ({
    ...r,
    clinic_id: clinicId,
    practitioner_id: practitionerId,
  }));
  if (rows.length > 0) {
    const { error } = await supabase.from('practitioner_availability').insert(rows);
    if (error) throw error;
  }

  try {
    await syncBaseVersionSlots(clinicId, practitionerId, days);
    return { baseSynced: true };
  } catch (err) {
    console.error('Error syncing base availability version:', err);
    return { baseSynced: false };
  }
};

/** Versiones fechadas (cambios programados) de toda la clínica, con sus franjas. */
export const fetchDatedVersions = async (clinicId: string): Promise<AvailabilityVersion[]> => {
  const { data, error } = await supabase
    .from('availability_versions')
    .select('id, practitioner_id, valid_from, valid_until, availability_version_slots(weekday, from_time, to_time, capacity)')
    .eq('clinic_id', clinicId)
    .not('valid_from', 'is', null)
    .order('valid_from', { ascending: true })
    .order('id', { ascending: true });
  if (error) throw error;

  return (data || []).map(v => ({
    id: v.id,
    practitionerId: v.practitioner_id,
    validFrom: v.valid_from as string,
    validUntil: v.valid_until,
    days: dbAvailabilityToEditor(v.availability_version_slots || []),
  }));
};

export const createScheduledVersion = async (input: {
  clinicId: string;
  practitionerId: string;
  validFrom: string;
  validUntil: string | null;
  days: AvailabilityDay[];
  createdBy?: string | null;
}) => {
  const { data: created, error } = await supabase
    .from('availability_versions')
    .insert({
      clinic_id: input.clinicId,
      practitioner_id: input.practitionerId,
      valid_from: input.validFrom,
      valid_until: input.validUntil,
      created_by: input.createdBy || null,
    })
    .select('id')
    .single();
  if (error) throw error;

  try {
    await replaceVersionSlots(created.id, input.days);
  } catch (slotError) {
    // No dejar una versión sin franjas si falló la segunda parte
    await supabase.from('availability_versions').delete().eq('id', created.id);
    throw slotError;
  }
};

export const updateScheduledVersion = async (input: {
  id: string;
  clinicId: string;
  validFrom: string;
  validUntil: string | null;
  days: AvailabilityDay[];
}) => {
  const { error } = await supabase
    .from('availability_versions')
    .update({
      valid_from: input.validFrom,
      valid_until: input.validUntil,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.id)
    .eq('clinic_id', input.clinicId)
    .not('valid_from', 'is', null);
  if (error) throw error;

  await replaceVersionSlots(input.id, input.days);
};

/** Borra un cambio programado; sus franjas se eliminan en cascada. Nunca borra la versión base. */
export const deleteScheduledVersion = async (id: string, clinicId: string) => {
  const { error } = await supabase
    .from('availability_versions')
    .delete()
    .eq('id', id)
    .eq('clinic_id', clinicId)
    .not('valid_from', 'is', null);
  if (error) throw error;
};
