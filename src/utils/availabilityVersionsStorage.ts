import { supabase } from '@/integrations/supabase/client';
import type { AvailabilityDay } from '@/components/practitioners/AvailabilityEditor';
import { dbAvailabilityToEditor } from '@/utils/availabilityHelpers';
import { editorToSlotRows, type AvailabilityVersion } from '@/utils/availabilityVersions';
import {
  resolveAvailability,
  type ResolvedAvailability,
  type ResolverVersion,
} from '@/utils/availabilityResolver';
import type { AppointmentForImpact } from '@/utils/affectedAppointments';
import { fetchAllRows } from '@/utils/fetchAllRows';
import { formatPatientFullName } from '@/utils/formatters';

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
  const baseId = await findOrCreateBaseId(clinicId, practitionerId);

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

const VERSION_NOT_UPDATED = 'No se encontró el cambio programado o no tienes permiso para modificarlo.';

export const updateScheduledVersion = async (input: {
  id: string;
  clinicId: string;
  validFrom: string;
  validUntil: string | null;
  days: AvailabilityDay[];
}) => {
  const { data: updated, error } = await supabase
    .from('availability_versions')
    .update({
      valid_from: input.validFrom,
      valid_until: input.validUntil,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.id)
    .eq('clinic_id', input.clinicId)
    .not('valid_from', 'is', null)
    .select('id');
  if (error) throw error;
  // Si no se actualizó ninguna fila (no es un cambio fechado de esta clínica o no hay permiso),
  // no se tocan las franjas: así nunca se alcanza la versión base.
  if (!updated || updated.length === 0) throw new Error(VERSION_NOT_UPDATED);

  await replaceVersionSlots(input.id, input.days);
};

/**
 * Pone o quita la fecha de fin de un cambio programado, sin tocar su fecha de inicio ni sus horas.
 * Es lo único que se puede cambiar en un horario que ya empezó a regir.
 */
export const setScheduledVersionEnd = async (input: {
  id: string;
  clinicId: string;
  validUntil: string | null;
}) => {
  const { data: updated, error } = await supabase
    .from('availability_versions')
    .update({ valid_until: input.validUntil, updated_at: new Date().toISOString() })
    .eq('id', input.id)
    .eq('clinic_id', input.clinicId)
    .not('valid_from', 'is', null)
    .select('id');
  if (error) throw error;
  if (!updated || updated.length === 0) throw new Error(VERSION_NOT_UPDATED);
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

const VERSION_WITH_SLOTS =
  'id, practitioner_id, valid_from, valid_until, created_at, availability_version_slots(weekday, from_time, to_time, capacity, slot_minutes)';

/** Todas las versiones (base y fechadas) de la clínica o de un profesional, para el resolutor. */
export const fetchResolverVersions = async (
  clinicId: string,
  practitionerId?: string
): Promise<ResolverVersion[]> => {
  let query = supabase.from('availability_versions').select(VERSION_WITH_SLOTS).eq('clinic_id', clinicId);
  if (practitionerId) query = query.eq('practitioner_id', practitionerId);
  const { data, error } = await query.order('created_at', { ascending: true }).order('id', { ascending: true });
  if (error) throw error;

  return (data || []).map(v => ({
    id: v.id,
    practitionerId: v.practitioner_id,
    validFrom: v.valid_from,
    validUntil: v.valid_until,
    createdAt: v.created_at,
    slots: (v.availability_version_slots || []).map(s => ({
      weekday: s.weekday,
      from: s.from_time.substring(0, 5),
      to: s.to_time.substring(0, 5),
      capacity: s.capacity,
      slotMinutes: s.slot_minutes,
    })),
  }));
};

/** Horario vigente de un profesional en una fecha (lectura única para reservas y validaciones). */
export const fetchResolvedAvailability = async (
  clinicId: string,
  practitionerId: string,
  dateISO: string
): Promise<ResolvedAvailability> => {
  const versions = await fetchResolverVersions(clinicId, practitionerId);
  return resolveAvailability(versions, practitionerId, dateISO);
};

type TemplateRow = { weekday: number; from_time: string; to_time: string; capacity: number | null };

/** Plantilla actual (versión base) por profesional, en el formato de practitioner_availability. */
export const fetchBaseTemplateRows = async (
  clinicId: string,
  practitionerId?: string
): Promise<Record<string, TemplateRow[]>> => {
  const versions = await fetchResolverVersions(clinicId, practitionerId);
  const result: Record<string, TemplateRow[]> = {};
  versions
    .filter(v => v.validFrom === null)
    .forEach(v => {
      // Si hubiera más de una base, rige la más antigua (igual que el resolutor)
      if (result[v.practitionerId]) return;
      result[v.practitionerId] = v.slots.map(s => ({
        weekday: s.weekday,
        from_time: s.from,
        to_time: s.to,
        capacity: s.capacity,
      }));
    });
  return result;
};

/** Turnos no cancelados de un profesional dentro del rango de una versión, desde `fromDate`. */
export const fetchAppointmentsInRange = async (input: {
  clinicId: string;
  practitionerId: string;
  fromDate: string;
  untilDate: string | null;
}): Promise<AppointmentForImpact[]> => {
  const rows = await fetchAllRows<any>((from, to) => {
    let query = supabase
      .from('appointments')
      .select(
        'id, date, start_time, duration_minutes, status, patients(full_name, first_surname, second_surname, first_name, second_name), practitioners(display_name)'
      )
      .eq('clinic_id', input.clinicId)
      .eq('practitioner_id', input.practitionerId)
      .neq('status', 'cancelled')
      .gte('date', input.fromDate);
    if (input.untilDate) query = query.lte('date', input.untilDate);
    return query.order('id').range(from, to);
  });

  return rows.map(r => ({
    id: r.id,
    date: r.date,
    startTime: r.start_time.substring(0, 5),
    durationMinutes: r.duration_minutes,
    status: r.status,
    patientName: r.patients ? formatPatientFullName(r.patients) : 'Sin paciente',
    practitionerName: r.practitioners?.display_name || '',
  }));
};

// ───────────────────────── Copiar horario entre profesionales ─────────────────────────

export interface BaseSlotRow {
  weekday: number;
  from_time: string;
  to_time: string;
  capacity: number | null;
  slot_minutes: number | null;
}

/**
 * Franjas de la versión base (valid_from NULL) por profesional.
 * Solo consulta versiones base: nunca lee cambios programados (versiones fechadas).
 */
export const fetchBaseSlotRows = async (
  clinicId: string,
  practitionerId?: string
): Promise<Record<string, BaseSlotRow[]>> => {
  let query = supabase
    .from('availability_versions')
    .select('id, practitioner_id, availability_version_slots(weekday, from_time, to_time, capacity, slot_minutes)')
    .eq('clinic_id', clinicId)
    .is('valid_from', null);
  if (practitionerId) query = query.eq('practitioner_id', practitionerId);
  const { data, error } = await query.order('created_at', { ascending: true }).order('id', { ascending: true });
  if (error) throw error;

  const result: Record<string, BaseSlotRow[]> = {};
  (data || []).forEach(v => {
    // Si hubiera más de una base, rige la más antigua (igual que el resolutor)
    if (result[v.practitioner_id]) return;
    result[v.practitioner_id] = (v.availability_version_slots || []).map(s => ({
      weekday: s.weekday,
      from_time: s.from_time,
      to_time: s.to_time,
      capacity: s.capacity,
      slot_minutes: s.slot_minutes,
    }));
  });
  return result;
};

const findOrCreateBaseId = async (clinicId: string, practitionerId: string): Promise<string> => {
  const { data: existing, error: findError } = await supabase
    .from('availability_versions')
    .select('id')
    .eq('clinic_id', clinicId)
    .eq('practitioner_id', practitionerId)
    .is('valid_from', null)
    .order('created_at', { ascending: true })
    .limit(1);
  if (findError) throw findError;
  if (existing?.[0]?.id) return existing[0].id;

  const { data: created, error: createError } = await supabase
    .from('availability_versions')
    .insert({ clinic_id: clinicId, practitioner_id: practitionerId, valid_from: null, valid_until: null })
    .select('id')
    .single();
  if (createError) throw createError;
  return created.id;
};

const idsOf = (rows: { id: string }[] | null) => (rows || []).map(r => r.id);

const deleteByIds = async (table: 'practitioner_availability' | 'availability_version_slots', ids: string[]) => {
  if (ids.length === 0) return;
  const { data: deleted, error } = await supabase.from(table).delete().in('id', ids).select('id');
  if (error) throw error;

  // Un borrado sin permiso no da error: devuelve menos filas. Se confirma qué quedó, porque en un
  // reintento también faltan las que ya se habían borrado antes.
  const deletedIds = new Set(idsOf(deleted));
  const missing = ids.filter(id => !deletedIds.has(id));
  if (missing.length === 0) return;
  const { data: remaining, error: checkError } = await supabase.from(table).select('id').in('id', missing);
  if (checkError) throw checkError;
  if (!remaining || remaining.length > 0) throw new Error(`${table}: rows were not deleted`);
};

const assertAllInserted = (ids: string[], expected: number) => {
  if (ids.length !== expected) throw new Error(`Expected ${expected} inserted rows, got ${ids.length}`);
};

/**
 * - copied: el destino quedó con el horario del origen, en la versión base y en practitioner_availability.
 * - failed: no se pudo copiar y el destino conserva su horario anterior, sin cambios.
 * - needs_review: falló la limpieza final y el destino puede tener franjas repetidas; hay que revisarlo.
 */
export type CopyTargetStatus = 'copied' | 'failed' | 'needs_review';

export interface CopyTargetResult {
  practitionerId: string;
  status: CopyTargetStatus;
}

/**
 * Reemplaza el horario base de un destino sin dejarlo a medias: primero agrega las franjas nuevas
 * (si algo falla, las quita y el destino queda como estaba) y recién después borra las anteriores.
 */
const copyRowsToTarget = async (
  clinicId: string,
  targetId: string,
  rows: BaseSlotRow[]
): Promise<CopyTargetStatus> => {
  let oldLegacyIds: string[] = [];
  let oldBaseSlotIds: string[] = [];
  let newLegacyIds: string[] = [];
  let newBaseSlotIds: string[] = [];
  let inserted = false;

  const removeOld = async () => {
    await deleteByIds('practitioner_availability', oldLegacyIds);
    await deleteByIds('availability_version_slots', oldBaseSlotIds);
  };

  try {
    const baseId = await findOrCreateBaseId(clinicId, targetId);

    const oldLegacy = await supabase
      .from('practitioner_availability')
      .select('id')
      .eq('clinic_id', clinicId)
      .eq('practitioner_id', targetId);
    if (oldLegacy.error) throw oldLegacy.error;
    oldLegacyIds = idsOf(oldLegacy.data);

    const oldSlots = await supabase.from('availability_version_slots').select('id').eq('version_id', baseId);
    if (oldSlots.error) throw oldSlots.error;
    oldBaseSlotIds = idsOf(oldSlots.data);

    const newLegacy = await supabase
      .from('practitioner_availability')
      .insert(
        rows.map(r => ({
          clinic_id: clinicId,
          practitioner_id: targetId,
          weekday: r.weekday,
          from_time: r.from_time,
          to_time: r.to_time,
          capacity: r.capacity,
          slot_minutes: r.slot_minutes,
        }))
      )
      .select('id');
    if (newLegacy.error) throw newLegacy.error;
    newLegacyIds = idsOf(newLegacy.data);
    assertAllInserted(newLegacyIds, rows.length);

    const newSlots = await supabase
      .from('availability_version_slots')
      .insert(
        rows.map(r => ({
          version_id: baseId,
          weekday: r.weekday,
          from_time: r.from_time,
          to_time: r.to_time,
          ...(r.capacity != null ? { capacity: r.capacity } : {}),
          ...(r.slot_minutes != null ? { slot_minutes: r.slot_minutes } : {}),
        }))
      )
      .select('id');
    if (newSlots.error) throw newSlots.error;
    newBaseSlotIds = idsOf(newSlots.data);
    assertAllInserted(newBaseSlotIds, rows.length);

    inserted = true;
    await removeOld();
    return 'copied';
  } catch (err) {
    console.error('Error copying schedule to practitioner:', err);
    try {
      if (inserted) {
        // Las franjas nuevas ya están completas: se reintenta una vez quitar las anteriores
        await removeOld();
        return 'copied';
      }
      // No se llegó a completar: se quitan las franjas nuevas y el destino queda como estaba
      await deleteByIds('practitioner_availability', newLegacyIds);
      await deleteByIds('availability_version_slots', newBaseSlotIds);
      return 'failed';
    } catch (cleanupError) {
      console.error('Error cleaning up after failed schedule copy:', cleanupError);
      return 'needs_review';
    }
  }
};

export const COPY_SOURCE_EMPTY = 'COPY_SOURCE_EMPTY';
export const COPY_NO_TARGETS = 'COPY_NO_TARGETS';

/**
 * Copia el horario base del profesional origen a la versión base de cada destino y deja
 * practitioner_availability de cada destino idéntica. No lee ni modifica cambios programados.
 * Si el origen no tiene horario, no copia nada (nunca vacía el horario de un destino).
 */
export const copyBaseSchedule = async (input: {
  clinicId: string;
  sourceId: string;
  targetIds: string[];
}): Promise<CopyTargetResult[]> => {
  const targets = Array.from(new Set(input.targetIds)).filter(id => id !== input.sourceId);
  if (targets.length === 0) throw new Error(COPY_NO_TARGETS);

  const rows = (await fetchBaseSlotRows(input.clinicId, input.sourceId))[input.sourceId] || [];
  if (rows.length === 0) throw new Error(COPY_SOURCE_EMPTY);

  const results: CopyTargetResult[] = [];
  for (const practitionerId of targets) {
    results.push({ practitionerId, status: await copyRowsToTarget(input.clinicId, practitionerId, rows) });
  }
  return results;
};
