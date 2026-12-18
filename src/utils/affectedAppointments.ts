import type { AvailabilityDay } from '@/components/practitioners/AvailabilityEditor';
import { dayKeyToNumber } from '@/utils/availabilityHelpers';
import { weekdayOfDate } from '@/utils/availabilityResolver';

export interface AppointmentForImpact {
  id: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm o HH:mm:ss
  durationMinutes: number;
  status: string;
  patientName: string;
  practitionerName: string;
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
};

/** Franjas del día unidas cuando son contiguas o se tocan, en minutos. */
const mergedRangesByWeekday = (days: AvailabilityDay[]) => {
  const map = new Map<number, { from: number; to: number }[]>();
  days
    .filter(d => d.active)
    .forEach(d => {
      const sorted = d.slots
        .map(s => ({ from: toMinutes(s.from), to: toMinutes(s.to) }))
        .sort((a, b) => a.from - b.from);
      const merged: { from: number; to: number }[] = [];
      sorted.forEach(r => {
        const last = merged[merged.length - 1];
        if (last && r.from <= last.to) last.to = Math.max(last.to, r.to);
        else merged.push({ ...r });
      });
      map.set(dayKeyToNumber[d.day], merged);
    });
  return map;
};

/**
 * Turnos que quedan fuera del horario de una versión programada.
 * Cuenta los turnos no cancelados, desde hoy en adelante, con fecha dentro de
 * [validFrom, validUntil], cuyo horario (inicio + duración) no queda completo dentro
 * de una franja de ese día de semana: día que la versión no trabaja, o turno total
 * o parcialmente fuera de franja. Solo informa: nunca modifica turnos.
 */
export const computeAffectedAppointments = (input: {
  appointments: AppointmentForImpact[];
  days: AvailabilityDay[];
  validFrom: string;
  validUntil: string | null;
  today: string;
}): AppointmentForImpact[] => {
  const ranges = mergedRangesByWeekday(input.days);

  return input.appointments
    .filter(a => a.status !== 'cancelled')
    .filter(a => a.date >= input.today && a.date >= input.validFrom)
    .filter(a => input.validUntil === null || a.date <= input.validUntil)
    .filter(a => {
      const start = toMinutes(a.startTime);
      const end = start + (a.durationMinutes || 0);
      const dayRanges = ranges.get(weekdayOfDate(a.date)) || [];
      return !dayRanges.some(r => start >= r.from && end <= r.to);
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
};
