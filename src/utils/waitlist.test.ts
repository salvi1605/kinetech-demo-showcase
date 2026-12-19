/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  DUPLICATE_ENTRY_MESSAGE,
  buildOfferHistory,
  countWaitingByPractitioner,
  offerResultLabel,
  waitlistIndicatorItems,
  hasActiveEntry,
  isDuplicateEntryError,
  normalizeWeekdays,
  sortQueue,
  summarizePreference,
  validatePreferredRange,
  waitlistStatusLabel,
} from './waitlist';

const e = (id: string, queueOrder: number, status: any = 'waiting', createdAt = '2026-12-01T10:00:00Z') => ({
  id, queueOrder, status, createdAt, patientId: `p-${id}`, practitionerId: 'pr-1',
});

describe('orden de la cola', () => {
  test('ordena por queue_order ascendente, sin importar la fecha de anotación', () => {
    const rows = [e('c', 30, 'waiting', '2026-11-01T10:00:00Z'), e('a', 10), e('b', 20, 'offered')];
    expect(sortQueue(rows).map(r => r.id)).toEqual(['a', 'b', 'c']);
  });

  test('solo deja anotaciones activas (en espera y ofrecido)', () => {
    const rows = [e('a', 1, 'removed'), e('b', 2, 'confirmed'), e('c', 3, 'waiting'), e('d', 4, 'offered')];
    expect(sortQueue(rows).map(r => r.id)).toEqual(['c', 'd']);
  });

  test('quien bajó al final (queue_order nuevo y mayor) queda último aunque se haya anotado primero', () => {
    const rows = [e('antiguo', 99, 'waiting', '2026-01-01T10:00:00Z'), e('nuevo', 5, 'waiting', '2026-12-10T10:00:00Z')];
    expect(sortQueue(rows).map(r => r.id)).toEqual(['nuevo', 'antiguo']);
  });

  test('no modifica el arreglo original', () => {
    const rows = [e('b', 2), e('a', 1)];
    sortQueue(rows);
    expect(rows.map(r => r.id)).toEqual(['b', 'a']);
  });
});

describe('resumen de preferencia', () => {
  const none = { weekdays: null, fromTime: null, toTime: null };
  test('sin preferencia', () => {
    expect(summarizePreference(none)).toBe('Cualquier día y horario');
    expect(summarizePreference({ ...none, weekdays: [] })).toBe('Cualquier día y horario');
  });
  test('solo tipo de turno', () => {
    expect(summarizePreference({ ...none, treatmentName: 'ATM' })).toBe('Cualquier día y horario · ATM');
  });
  test('días sueltos, en orden de semana', () => {
    expect(summarizePreference({ ...none, weekdays: [5, 1, 3] })).toBe('Lun, Mié y Vie');
    expect(summarizePreference({ ...none, weekdays: [2] })).toBe('Mar');
  });
  test('lunes a viernes', () => {
    expect(summarizePreference({ ...none, weekdays: [1, 2, 3, 4, 5] })).toBe('Lunes a viernes');
  });
  test('franja completa, solo desde y solo hasta (horas de la base con segundos)', () => {
    expect(summarizePreference({ weekdays: null, fromTime: '09:00:00', toTime: '12:30:00' })).toBe('Cualquier día · de 09:00 a 12:30');
    expect(summarizePreference({ weekdays: [1], fromTime: '14:00', toTime: null })).toBe('Lun · desde las 14:00');
    expect(summarizePreference({ weekdays: [1, 2], fromTime: null, toTime: '12:00' })).toBe('Lun y Mar · hasta las 12:00');
  });
  test('días, franja y tipo de turno', () => {
    expect(summarizePreference({ weekdays: [1, 3], fromTime: '09:00', toTime: '12:00', treatmentName: 'FKT' }))
      .toBe('Lun y Mié · de 09:00 a 12:00 · FKT');
  });
});

describe('días y franja', () => {
  test('normaliza días: sin repetir, válidos, vacío = cualquier día', () => {
    expect(normalizeWeekdays([3, 1, 3, 9, -1])).toEqual([1, 3]);
    expect(normalizeWeekdays([])).toBeNull();
    expect(normalizeWeekdays(null)).toBeNull();
    expect(normalizeWeekdays([0, 6, 1])).toEqual([1, 6, 0]);
  });
  test('la franja exige hasta posterior a desde; cada extremo es opcional', () => {
    expect(validatePreferredRange('12:00', '09:00')).not.toBeNull();
    expect(validatePreferredRange('09:00', '09:00')).not.toBeNull();
    expect(validatePreferredRange('09:00', '12:00')).toBeNull();
    expect(validatePreferredRange('09:00', null)).toBeNull();
    expect(validatePreferredRange(null, null)).toBeNull();
  });
  test('etiquetas de estado', () => {
    expect(waitlistStatusLabel('waiting')).toBe('En espera');
    expect(waitlistStatusLabel('offered')).toBe('Ofrecido');
  });
});

describe('duplicado', () => {
  const rows = [
    { patientId: 'p1', practitionerId: 'pr-1', status: 'waiting' as const },
    { patientId: 'p2', practitionerId: 'pr-1', status: 'removed' as const },
    { patientId: 'p3', practitionerId: 'pr-1', status: 'offered' as const },
  ];
  test('detecta una anotación activa del mismo paciente con el mismo profesional', () => {
    expect(hasActiveEntry(rows, 'p1', 'pr-1')).toBe(true);
    expect(hasActiveEntry(rows, 'p3', 'pr-1')).toBe(true);
  });
  test('una anotación retirada o de otro profesional no bloquea', () => {
    expect(hasActiveEntry(rows, 'p2', 'pr-1')).toBe(false);
    expect(hasActiveEntry(rows, 'p1', 'pr-2')).toBe(false);
  });
  test('reconoce el error de índice único de la base', () => {
    expect(isDuplicateEntryError({ code: '23505', message: 'duplicate key value violates unique constraint "uq_waitlist_entries_active"' })).toBe(true);
    expect(isDuplicateEntryError({ code: '42501', message: 'new row violates row-level security policy' })).toBe(false);
    expect(isDuplicateEntryError(null)).toBe(false);
    expect(DUPLICATE_ENTRY_MESSAGE).toBe('Este paciente ya está en la lista de espera de este profesional.');
  });
});

describe('indicador de la agenda (paso 4)', () => {
  const pros = [{ id: 'pr-1', name: 'Lic. Ana' }, { id: 'pr-2', name: 'Lic. Bruno' }, { id: 'pr-3', name: 'Lic. Carla' }];

  test('cuenta por profesional solo las anotaciones En espera', () => {
    expect(countWaitingByPractitioner([
      { practitioner_id: 'pr-1', status: 'waiting' },
      { practitioner_id: 'pr-1', status: 'waiting' },
      { practitioner_id: 'pr-1', status: 'offered' },
      { practitioner_id: 'pr-2', status: 'removed' },
      { practitioner_id: 'pr-3', status: 'waiting' },
      { practitioner_id: null, status: 'waiting' },
    ])).toEqual({ 'pr-1': 2, 'pr-3': 1 });
  });

  test('las filas que ya vienen filtradas por estado se cuentan todas', () => {
    expect(countWaitingByPractitioner([{ practitioner_id: 'pr-2' }, { practitioner_id: 'pr-2' }])).toEqual({ 'pr-2': 2 });
  });

  test('recepción y administración ven los indicadores de todos, sin los que no tienen a nadie', () => {
    for (const role of ['receptionist', 'admin_clinic', 'tenant_owner', 'super_admin']) {
      expect(waitlistIndicatorItems({ 'pr-1': 2, 'pr-3': 1 }, pros, role, undefined)).toEqual([
        { practitionerId: 'pr-1', name: 'Lic. Ana', count: 2 },
        { practitionerId: 'pr-3', name: 'Lic. Carla', count: 1 },
      ]);
    }
  });

  test('el profesional solo ve el indicador de su propia lista', () => {
    expect(waitlistIndicatorItems({ 'pr-1': 2, 'pr-3': 1 }, pros, 'health_pro', 'pr-3')).toEqual([
      { practitionerId: 'pr-3', name: 'Lic. Carla', count: 1 },
    ]);
    expect(waitlistIndicatorItems({ 'pr-1': 2 }, pros, 'health_pro', 'pr-3')).toEqual([]);
    expect(waitlistIndicatorItems({ 'pr-1': 2 }, pros, 'health_pro', undefined)).toEqual([]);
  });

  test('si nadie espera o los conteos no cargaron, no hay indicador', () => {
    expect(waitlistIndicatorItems({}, pros, 'receptionist', undefined)).toEqual([]);
    expect(waitlistIndicatorItems(undefined, pros, 'receptionist', undefined)).toEqual([]);
  });
});

describe('historial de ofertas por anotación (paso 4)', () => {
  const offer = (id: string, status: string, offeredAt: string) =>
    ({ id, slotDate: '2026-12-21', slotStartTime: '10:00', slotDurationMinutes: 30, offeredAt, status });

  test('deja fuera la oferta pendiente y ordena de la más reciente a la más antigua', () => {
    const history = buildOfferHistory([
      offer('a', 'expired', '2026-12-10T10:00:00Z'),
      offer('b', 'pending', '2026-12-19T10:00:00Z'),
      offer('c', 'rejected', '2026-12-15T10:00:00Z'),
      offer('d', 'cancelled', '2026-12-12T10:00:00Z'),
      offer('e', 'confirmed', '2026-12-18T10:00:00Z'),
    ]);
    expect(history.map(h => h.id)).toEqual(['e', 'c', 'd', 'a']);
    expect(history.map(h => offerResultLabel(h.result))).toEqual(['Confirmado', 'Rechazado', 'Cancelado', 'Caducado']);
  });
});
