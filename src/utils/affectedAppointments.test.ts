/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { AvailabilityDay } from '@/components/practitioners/AvailabilityEditor';
import { computeAffectedAppointments, type AppointmentForImpact } from './affectedAppointments';

const day = (d: AvailabilityDay['day'], slots: [string, string][]): AvailabilityDay => ({
  day: d, active: slots.length > 0, capacity: 2, slots: slots.map(([from, to]) => ({ from, to })),
});
// Versión nueva: lunes 08–12 y 12–16 (contiguas), miércoles 14–18. No trabaja martes.
const days = [day('lun', [['08:00', '12:00'], ['12:00', '16:00']]), day('mar', []), day('mié', [['14:00', '18:00']])];

let n = 0;
const apt = (date: string, startTime: string, extra: Partial<AppointmentForImpact> = {}): AppointmentForImpact => ({
  id: `a${++n}`, date, startTime, durationMinutes: 30, status: 'scheduled',
  patientName: 'Paciente Demo', practitionerName: 'Lic. Demo', ...extra,
});
// 2027-01-11 lunes, 12 martes, 13 miércoles
const run = (appointments: AppointmentForImpact[], validUntil: string | null = null, today = '2026-12-18') =>
  computeAffectedAppointments({ appointments, days, validFrom: '2027-01-11', validUntil, today }).map(
    a => `${a.date} ${a.startTime}`
  );

describe('turnos afectados por un cambio programado', () => {
  test('dentro de franja no queda afectado', () => {
    expect(run([apt('2027-01-11', '08:00'), apt('2027-01-11', '15:30'), apt('2027-01-13', '14:00')])).toEqual([]);
  });
  test('día que la versión no trabaja', () => {
    expect(run([apt('2027-01-12', '09:00')])).toEqual(['2027-01-12 09:00']);
  });
  test('totalmente fuera de franja', () => {
    expect(run([apt('2027-01-13', '09:00'), apt('2027-01-11', '16:00')])).toEqual(['2027-01-11 16:00', '2027-01-13 09:00']);
  });
  test('parcialmente fuera de franja cuenta como afectado', () => {
    expect(run([apt('2027-01-13', '17:30', { durationMinutes: 60 })])).toEqual(['2027-01-13 17:30']);
    expect(run([apt('2027-01-13', '17:30')])).toEqual([]);
  });
  test('un turno que cruza dos franjas contiguas no queda afectado', () => {
    expect(run([apt('2027-01-11', '11:30', { durationMinutes: 60 })])).toEqual([]);
  });
  test('excluye cancelados e incluye los demás estados', () => {
    expect(run([apt('2027-01-12', '09:00', { status: 'cancelled' }), apt('2027-01-12', '10:00', { status: 'confirmed' })])).toEqual([
      '2027-01-12 10:00',
    ]);
  });
  test('solo cuenta turnos desde valid_from', () => {
    expect(run([apt('2027-01-05', '09:00'), apt('2027-01-12', '09:00')])).toEqual(['2027-01-12 09:00']);
  });
  test('respeta valid_until (inclusivo)', () => {
    expect(run([apt('2027-01-19', '09:00'), apt('2027-01-26', '09:00')], '2027-01-19')).toEqual(['2027-01-19 09:00']);
  });
  test('no incluye turnos pasados', () => {
    expect(run([apt('2027-01-12', '09:00'), apt('2027-01-19', '09:00')], null, '2027-01-15')).toEqual(['2027-01-19 09:00']);
  });
  test('devuelve el listado ordenado por fecha y hora', () => {
    expect(run([apt('2027-01-19', '09:00'), apt('2027-01-12', '10:00'), apt('2027-01-12', '09:00')])).toEqual([
      '2027-01-12 09:00', '2027-01-12 10:00', '2027-01-19 09:00',
    ]);
  });
});
