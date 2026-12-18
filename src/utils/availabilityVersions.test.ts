/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { AvailabilityDay } from '@/components/practitioners/AvailabilityEditor';
import {
  summarizeTemplate,
  validateVersionDates,
  validateVersionDeletion,
  validateWeeklyTemplate,
} from './availabilityVersions';

const today = '2026-12-18';
const day = (d: AvailabilityDay['day'], slots: [string, string][]): AvailabilityDay => ({
  day: d,
  active: slots.length > 0,
  slots: slots.map(([from, to]) => ({ from, to })),
  capacity: 2,
});

describe('validateWeeklyTemplate', () => {
  test('acepta franjas correctas', () => {
    expect(validateWeeklyTemplate([day('lun', [['08:00', '12:00'], ['14:00', '18:00']])])).toBeNull();
  });
  test('la hora de fin debe ser posterior a la de inicio', () => {
    expect(validateWeeklyTemplate([day('lun', [['12:00', '08:00']])])).toBe(
      'La hora de fin debe ser posterior a la de inicio'
    );
  });
  test('sin franjas superpuestas en el mismo día', () => {
    expect(validateWeeklyTemplate([day('lun', [['08:00', '12:00'], ['11:00', '13:00']])])).toBe(
      'Los horarios no deben superponerse'
    );
  });
});

describe('validateVersionDates', () => {
  const check = (validFrom: string | null, validUntil: string | null, others = [], id?: string) =>
    validateVersionDates({ id, validFrom, validUntil, today, others });

  test('exige fecha de inicio', () => {
    expect(check(null, null)).toContain('Válido desde');
  });
  test('bloquea hoy y fechas pasadas', () => {
    expect(check(today, null)).toContain('fecha futura');
    expect(check('2026-12-01', null)).toContain('fecha futura');
  });
  test('acepta mañana sin fecha de fin', () => {
    expect(check('2026-12-19', null)).toBeNull();
  });
  test('valid_until debe ser posterior a valid_from', () => {
    expect(check('2027-01-10', '2027-01-10')).toContain('posterior');
    expect(check('2027-01-10', '2027-01-05')).toContain('posterior');
    expect(check('2027-01-10', '2027-01-11')).toBeNull();
  });
  test('no permite fechas superpuestas con otro cambio', () => {
    const others = [{ id: 'a', validFrom: '2027-01-10', validUntil: '2027-01-20' }];
    expect(check('2027-01-15', '2027-01-30', others)).toContain('superponen');
    expect(check('2027-01-20', null, others)).toContain('superponen');
  });
  test('un cambio anterior sin fecha de fin choca e indica cómo resolverlo', () => {
    const others = [{ id: 'a', validFrom: '2027-01-10', validUntil: null }];
    expect(check('2027-02-01', null, others)).toContain('31/01/2027');
  });
  test('un cambio sin fecha de fin anterior a otro necesita fecha de fin', () => {
    const others = [{ id: 'a', validFrom: '2027-02-01', validUntil: null }];
    expect(check('2027-01-10', null, others)).toContain('31/01/2027');
    expect(check('2027-01-10', '2027-01-31', others)).toBeNull();
  });
  test('sin huecos: debe empezar al día siguiente del fin del anterior', () => {
    const others = [{ id: 'a', validFrom: '2027-01-10', validUntil: '2027-01-20' }];
    expect(check('2027-01-25', null, others)).toContain('21/01/2027');
    expect(check('2027-01-21', null, others)).toBeNull();
  });
  test('sin huecos: debe terminar el día anterior al siguiente', () => {
    const others = [{ id: 'a', validFrom: '2027-02-01', validUntil: null }];
    expect(check('2027-01-10', '2027-01-20', others)).toContain('31/01/2027');
  });
  test('al editar no se compara consigo mismo', () => {
    const others = [{ id: 'a', validFrom: '2027-01-10', validUntil: '2027-01-20' }];
    expect(check('2027-01-12', '2027-01-25', others, 'a')).toBeNull();
  });
  test('ignora cambios que ya terminaron', () => {
    const others = [{ id: 'a', validFrom: '2026-11-01', validUntil: '2026-11-30' }];
    expect(check('2027-01-10', null, others)).toBeNull();
  });
});

describe('validateVersionDeletion', () => {
  const a = { id: 'a', validFrom: '2027-01-10', validUntil: '2027-01-20' };
  const b = { id: 'b', validFrom: '2027-01-21', validUntil: '2027-01-31' };
  const c = { id: 'c', validFrom: '2027-02-01', validUntil: null };
  test('no deja borrar el cambio del medio', () => {
    expect(validateVersionDeletion(b, [a, b, c], today)).toContain('hueco');
  });
  test('permite borrar el primero y el último', () => {
    expect(validateVersionDeletion(a, [a, b, c], today)).toBeNull();
    expect(validateVersionDeletion(c, [a, b, c], today)).toBeNull();
  });
});

describe('summarizeTemplate', () => {
  test('agrupa días con las mismas franjas', () => {
    expect(
      summarizeTemplate([
        day('lun', [['14:00', '18:00'], ['08:00', '12:00']]),
        day('mar', [['09:00', '13:00']]),
        day('mié', [['08:00', '12:00'], ['14:00', '18:00']]),
        day('jue', []),
      ])
    ).toEqual(['Lun, Mié: 08:00–12:00 y 14:00–18:00', 'Mar: 09:00–13:00']);
  });
  test('sin días activos', () => {
    expect(summarizeTemplate([day('lun', [])])).toEqual(['Sin horarios de atención']);
  });
});
