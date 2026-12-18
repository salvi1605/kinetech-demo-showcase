import { addDays, format } from 'date-fns';
import type { AvailabilityDay, DayKey } from '@/components/practitioners/AvailabilityEditor';
import { dayKeyToNumber } from '@/utils/availabilityHelpers';
import { parseLocalDate } from '@/utils/dateUtils';

/** Rango de fechas (YYYY-MM-DD) de una versión fechada del horario de un profesional. */
export interface VersionRange {
  id?: string;
  validFrom: string;
  validUntil: string | null;
}

export interface AvailabilityVersion extends VersionRange {
  id: string;
  practitionerId: string;
  days: AvailabilityDay[];
}

export interface AvailabilitySlotRow {
  weekday: number;
  from_time: string;
  to_time: string;
  slot_minutes: number;
  capacity: number;
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const formatDateEs = (iso: string) => format(parseLocalDate(iso), 'dd/MM/yyyy');

export const addDaysISO = (iso: string, days: number) =>
  format(addDays(parseLocalDate(iso), days), 'yyyy-MM-dd');

/** Franjas listas para guardar (misma forma que practitioner_availability). */
export const editorToSlotRows = (days: AvailabilityDay[]): AvailabilitySlotRow[] =>
  days
    .filter(d => d.active)
    .flatMap(day =>
      day.slots.map(slot => ({
        weekday: dayKeyToNumber[day.day],
        from_time: slot.from,
        to_time: slot.to,
        slot_minutes: 30,
        capacity: day.capacity || 2,
      }))
    );

/** Valida la plantilla semanal: fin posterior al inicio y sin franjas superpuestas en el mismo día. */
export const validateWeeklyTemplate = (days: AvailabilityDay[]): string | null => {
  for (const day of days.filter(d => d.active)) {
    for (const slot of day.slots) {
      if (!TIME_RE.test(slot.from) || !TIME_RE.test(slot.to)) {
        return 'Revisa las horas: deben tener el formato HH:mm';
      }
      if (slot.from >= slot.to) {
        return 'La hora de fin debe ser posterior a la de inicio';
      }
    }
    for (let i = 0; i < day.slots.length; i++) {
      for (let j = i + 1; j < day.slots.length; j++) {
        const a = day.slots[i];
        const b = day.slots[j];
        if (a.from < b.to && a.to > b.from) {
          return 'Los horarios no deben superponerse';
        }
      }
    }
  }
  return null;
};

const describeRange = (r: VersionRange) =>
  r.validUntil
    ? `del ${formatDateEs(r.validFrom)} al ${formatDateEs(r.validUntil)}`
    : `desde el ${formatDateEs(r.validFrom)} (sin fecha de fin)`;

/** Versiones que todavía cuentan para las reglas de fechas (no terminadas antes de hoy). */
const stillRelevant = (others: VersionRange[], today: string, selfId?: string) =>
  others.filter(o => o.id !== selfId && (o.validUntil === null || o.validUntil >= today));

/**
 * Valida las fechas de un cambio programado frente a los demás del mismo profesional:
 * solo fechas futuras, fin posterior al inicio, sin superposición y sin huecos.
 */
export const validateVersionDates = (input: {
  id?: string;
  validFrom: string | null;
  validUntil: string | null;
  today: string;
  others: VersionRange[];
}): string | null => {
  const { id, validFrom, validUntil, today } = input;

  if (!validFrom) return 'Elige la fecha «Válido desde».';
  if (validFrom <= today) {
    return '«Válido desde» debe ser una fecha futura: a partir de mañana.';
  }
  if (validUntil && validUntil <= validFrom) {
    return '«Válido hasta» debe ser posterior a «Válido desde».';
  }

  const others = stillRelevant(input.others, today, id);

  for (const o of others) {
    const overlaps =
      (o.validUntil === null || validFrom <= o.validUntil) &&
      (validUntil === null || o.validFrom <= validUntil);
    if (!overlaps) continue;

    if (o.validFrom < validFrom && o.validUntil === null) {
      return `Las fechas se superponen con el cambio programado ${describeRange(o)}. Ponle a ese cambio «Válido hasta» ${formatDateEs(addDaysISO(validFrom, -1))} o elige otra fecha.`;
    }
    if (o.validFrom > validFrom && validUntil === null) {
      return `Ya hay un cambio programado ${describeRange(o)}. Este cambio necesita «Válido hasta» ${formatDateEs(addDaysISO(o.validFrom, -1))}.`;
    }
    return `Las fechas se superponen con el cambio programado ${describeRange(o)}. Ajusta las fechas para que no coincidan.`;
  }

  const previous = others
    .filter(o => o.validFrom < validFrom)
    .sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0];
  if (previous?.validUntil && addDaysISO(previous.validUntil, 1) !== validFrom) {
    return `No puede quedar un hueco entre cambios: el cambio anterior termina el ${formatDateEs(previous.validUntil)}, así que este debe empezar el ${formatDateEs(addDaysISO(previous.validUntil, 1))}.`;
  }

  const next = others
    .filter(o => o.validFrom > validFrom)
    .sort((a, b) => a.validFrom.localeCompare(b.validFrom))[0];
  if (next && validUntil && addDaysISO(validUntil, 1) !== next.validFrom) {
    return `No puede quedar un hueco entre cambios: el cambio siguiente empieza el ${formatDateEs(next.validFrom)}, así que este debe terminar el ${formatDateEs(addDaysISO(next.validFrom, -1))}.`;
  }

  return null;
};

/**
 * Valida la fecha de fin de un horario que ya empezó a regir (lo único editable en ese caso):
 * no puede quedar en el pasado y debe empalmar, sin hueco ni superposición, con el cambio siguiente.
 */
export const validateVersionEndDate = (input: {
  id: string;
  validFrom: string;
  validUntil: string | null;
  today: string;
  others: VersionRange[];
}): string | null => {
  const { id, validFrom, validUntil, today } = input;

  if (validUntil && validUntil < today) {
    return '«Válido hasta» no puede ser una fecha pasada: elige hoy o una fecha posterior.';
  }

  const next = stillRelevant(input.others, today, id)
    .filter(o => o.validFrom > validFrom)
    .sort((a, b) => a.validFrom.localeCompare(b.validFrom))[0];
  if (next) {
    const expected = addDaysISO(next.validFrom, -1);
    if (validUntil !== expected) {
      return `El cambio siguiente empieza el ${formatDateEs(next.validFrom)}, así que este debe terminar el ${formatDateEs(expected)}.`;
    }
  }
  return null;
};

/** Borrar un cambio que está entre otros dos dejaría un hueco de fechas. */
export const validateVersionDeletion = (
  target: VersionRange,
  allVersions: VersionRange[],
  today: string
): string | null => {
  const others = stillRelevant(allVersions, today, target.id);
  const previous = others.some(o => o.validFrom < target.validFrom && o.validUntil !== null);
  const next = others.some(o => o.validFrom > target.validFrom);
  if (previous && next) {
    return 'No se puede borrar este cambio porque dejaría un hueco entre el cambio anterior y el siguiente. Borra primero el cambio posterior o ajusta las fechas.';
  }
  return null;
};

const DAY_SHORT: Record<DayKey, string> = {
  lun: 'Lun', mar: 'Mar', mié: 'Mié', jue: 'Jue', vie: 'Vie', sáb: 'Sáb', dom: 'Dom',
};

/** Resumen legible: agrupa los días que comparten las mismas franjas. Ej.: «Lun, Mié: 08:00–12:00 y 14:00–18:00». */
export const summarizeTemplate = (days: AvailabilityDay[]): string[] => {
  const groups: { hours: string; days: string[] }[] = [];
  days
    .filter(d => d.active && d.slots.length > 0)
    .forEach(d => {
      const hours = [...d.slots]
        .sort((a, b) => a.from.localeCompare(b.from))
        .map(s => `${s.from}–${s.to}`)
        .join(' y ');
      const group = groups.find(g => g.hours === hours);
      if (group) group.days.push(DAY_SHORT[d.day]);
      else groups.push({ hours, days: [DAY_SHORT[d.day]] });
    });
  if (groups.length === 0) return ['Sin horarios de atención'];
  return groups.map(g => `${g.days.join(', ')}: ${g.hours}`);
};
