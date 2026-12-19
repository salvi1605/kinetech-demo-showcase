/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { ResolvedAvailability } from './availabilityResolver';
import {
  countSlotOccupancy,
  defaultOfferDate,
  formatOfferDeadline,
  formatOfferSlot,
  isOfferExpired,
  offerDefaults,
  slotCapacity,
  validateOffer,
  type OfferCandidate,
  type OfferContext,
} from './waitlistOffers';

// Sábado 19/12/2026 a las 10:00 (hora local)
const NOW = new Date(2026, 11, 19, 10, 0, 0);
const inHours = (h: number) => new Date(NOW.getTime() + h * 3600_000).toISOString();

// Lunes 21/12/2026: el profesional atiende 08:00–12:00 con capacidad 2
const resolved = (over: Partial<ResolvedAvailability> = {}): ResolvedAvailability => ({
  version: null,
  daySlots: [{ weekday: 1, from: '08:00', to: '12:00', capacity: 2, slotMinutes: 30 }],
  configured: true,
  ...over,
});

const ctx = (over: Partial<OfferContext> = {}): OfferContext => ({
  resolved: resolved(),
  exceptions: [],
  practitionerAppointments: [],
  clinicAppointmentsAtStart: 0,
  pendingOffers: [],
  subSlotsPerBlock: 5,
  ...over,
});

const candidate = (over: Partial<OfferCandidate> = {}): OfferCandidate => ({
  entryStatus: 'waiting',
  hasPendingOffer: false,
  patientVisible: true,
  patientEmail: 'lucia@example.com',
  patientEmailConsent: true,
  practitionerId: 'pr-1',
  date: '2026-12-21',
  startTime: '10:00',
  durationMinutes: 30,
  treatmentTypeId: 't1',
  ...over,
});

describe('validaciones del diálogo de oferta', () => {
  test('un hueco válido pasa', () => {
    expect(validateOffer(candidate(), ctx(), NOW)).toBeNull();
  });

  test('la anotación debe seguir en espera y sin otra oferta pendiente', () => {
    expect(validateOffer(candidate({ entryStatus: 'offered' }), ctx(), NOW)).toBe('Esta anotación ya no está en espera. Actualiza la lista.');
    expect(validateOffer(candidate({ entryStatus: 'removed' }), ctx(), NOW)).toContain('ya no está en espera');
    expect(validateOffer(candidate({ hasPendingOffer: true }), ctx(), NOW)).toBe('Este paciente ya tiene una oferta pendiente.');
  });

  test('sin email en la ficha se bloquea y lo dice', () => {
    expect(validateOffer(candidate({ patientEmail: null }), ctx(), NOW)).toBe('El paciente no tiene email en su ficha. Cárgalo antes de ofrecerle un hueco.');
    expect(validateOffer(candidate({ patientEmail: '   ' }), ctx(), NOW)).toContain('no tiene email');
  });

  test('sin autorización de email se bloquea y pide actualizarla en la ficha', () => {
    expect(validateOffer(candidate({ patientEmailConsent: false }), ctx(), NOW))
      .toBe('El paciente no autorizó recibir emails. Primero actualiza su autorización en la ficha.');
  });

  test('si el usuario no puede ver la ficha del paciente, no se ofrece', () => {
    expect(validateOffer(candidate({ patientVisible: false }), ctx(), NOW)).toContain('No tienes acceso a la ficha');
  });

  test('exige fecha, hora, duración y tipo de turno', () => {
    expect(validateOffer(candidate({ date: '' }), ctx(), NOW)).toBe('Elige la fecha del hueco.');
    expect(validateOffer(candidate({ startTime: '' }), ctx(), NOW)).toBe('Elige la hora de inicio del hueco.');
    expect(validateOffer(candidate({ durationMinutes: 0 }), ctx(), NOW)).toBe('Elige la duración del hueco.');
    expect(validateOffer(candidate({ treatmentTypeId: null }), ctx(), NOW)).toBe('Elige el tipo de turno.');
  });

  test('no se ofrece un hueco que ya pasó', () => {
    expect(validateOffer(candidate({ date: '2026-12-18' }), ctx(), NOW)).toBe('Ese hueco ya pasó. Elige una fecha y hora futuras.');
    expect(validateOffer(candidate({ date: '2026-12-19', startTime: '10:00' }), ctx(), NOW)).toContain('ya pasó');
    expect(validateOffer(candidate({ date: '2026-12-19', startTime: '10:30' }), ctx(), NOW)).toBeNull();
  });
});

describe('horario vigente y excepciones', () => {
  test('fuera de la franja del horario vigente', () => {
    expect(validateOffer(candidate({ startTime: '12:00' }), ctx(), NOW))
      .toBe('El hueco queda fuera del horario del profesional ese día. Atiende: 08:00–12:00.');
    expect(validateOffer(candidate({ startTime: '11:30' }), ctx(), NOW)).toBeNull();
  });

  test('día que el horario vigente no trabaja', () => {
    expect(validateOffer(candidate(), ctx({ resolved: resolved({ daySlots: [] }) }), NOW))
      .toBe('El profesional no atiende ese día según su horario vigente.');
  });

  test('sin horario configurado no se restringe y la capacidad son las filas de la agenda', () => {
    const c = ctx({ resolved: { version: null, daySlots: [], configured: false } });
    expect(validateOffer(candidate(), c, NOW)).toBeNull();
    expect(slotCapacity(c, 'pr-1', '10:00')).toBe(5);
  });

  test('día cerrado o feriado', () => {
    const closed = ctx({ exceptions: [{ type: 'clinic_closed', practitionerId: null, fromTime: null, toTime: null, reason: 'Navidad' }] });
    expect(validateOffer(candidate(), closed, NOW)).toBe('La clínica está cerrada ese día (Navidad).');
  });

  test('bloqueo del profesional: día completo, parcial y de otro profesional', () => {
    const block = (from: string | null, to: string | null, practitionerId = 'pr-1') =>
      ctx({ exceptions: [{ type: 'practitioner_block', practitionerId, fromTime: from, toTime: to, reason: 'Congreso' }] });
    expect(validateOffer(candidate(), block(null, null), NOW)).toBe('El profesional tiene un bloqueo en ese horario (Congreso).');
    expect(validateOffer(candidate(), block('09:00', '11:00'), NOW)).toContain('bloqueo');
    expect(validateOffer(candidate(), block('11:00', '12:00'), NOW)).toBeNull();
    expect(validateOffer(candidate(), block(null, null, 'pr-2'), NOW)).toBeNull();
  });

  test('un horario especial habilita el hueco fuera del horario habitual', () => {
    const extended = ctx({ exceptions: [{ type: 'extended_hours', practitionerId: 'pr-1', fromTime: '14:00', toTime: '16:00', reason: null }] });
    expect(validateOffer(candidate({ startTime: '14:30' }), extended, NOW)).toBeNull();
    expect(slotCapacity(extended, 'pr-1', '14:30')).toBe(5);
  });
});

describe('capacidad con turnos y ofertas pendientes', () => {
  test('la capacidad sale de la franja del horario vigente', () => {
    expect(slotCapacity(ctx(), 'pr-1', '10:00')).toBe(2);
  });

  test('un turno más una oferta pendiente vigente llenan una capacidad de 2', () => {
    const c = ctx({
      practitionerAppointments: [{ startTime: '10:00', durationMinutes: 30 }],
      pendingOffers: [{ startTime: '10:00', durationMinutes: 30, expiresAt: inHours(1) }],
    });
    expect(countSlotOccupancy(c, '10:00', 30, NOW)).toEqual({ appointments: 1, offers: 1, total: 2 });
    expect(validateOffer(candidate(), c, NOW))
      .toBe('No queda lugar en ese horario: la capacidad es 2 y ya hay 1 turno y 1 oferta pendiente.');
  });

  test('con un solo lugar tomado todavía se puede ofrecer', () => {
    const c = ctx({ pendingOffers: [{ startTime: '10:00', durationMinutes: 30, expiresAt: inHours(1) }] });
    expect(validateOffer(candidate(), c, NOW)).toBeNull();
  });

  test('una oferta pendiente ya vencida no cuenta', () => {
    const c = ctx({
      practitionerAppointments: [{ startTime: '10:00', durationMinutes: 30 }],
      pendingOffers: [{ startTime: '10:00', durationMinutes: 30, expiresAt: inHours(-0.1) }],
    });
    expect(countSlotOccupancy(c, '10:00', 30, NOW)).toEqual({ appointments: 1, offers: 0, total: 1 });
    expect(validateOffer(candidate(), c, NOW)).toBeNull();
    expect(isOfferExpired({ expiresAt: NOW.toISOString() }, NOW)).toBe(true);
    expect(isOfferExpired({ expiresAt: inHours(0.01) }, NOW)).toBe(false);
  });

  test('solo cuentan los que se superponen con el hueco', () => {
    const c = ctx({
      practitionerAppointments: [
        { startTime: '09:30', durationMinutes: 30 }, // termina justo al empezar: no se superpone
        { startTime: '09:30', durationMinutes: 60 }, // se superpone
        { startTime: '10:30', durationMinutes: 30 }, // empieza al terminar: no se superpone
      ],
      pendingOffers: [{ startTime: '11:00', durationMinutes: 30, expiresAt: inHours(1) }],
    });
    expect(countSlotOccupancy(c, '10:00', 30, NOW).total).toBe(1);
    // Un hueco de 60 minutos alcanza también al turno de las 10:30
    expect(countSlotOccupancy(c, '10:00', 60, NOW).total).toBe(2);
  });

  test('sin filas libres en la agenda de la clínica a esa hora', () => {
    expect(validateOffer(candidate(), ctx({ clinicAppointmentsAtStart: 5 }), NOW))
      .toBe('No quedan filas libres en la agenda de la clínica para esa hora.');
  });
});

describe('prellenado y textos', () => {
  test('la fecha sugerida es el próximo día preferido; sin preferencia, hoy', () => {
    expect(defaultOfferDate(null, NOW)).toBe('2026-12-19');
    expect(defaultOfferDate([1, 3], NOW)).toBe('2026-12-21'); // lunes
    expect(defaultOfferDate([6], NOW)).toBe('2026-12-19'); // hoy es sábado
  });

  test('el diálogo se prellena desde la preferencia de la anotación', () => {
    expect(offerDefaults({ preferredWeekdays: [3], preferredFromTime: '09:00:00', treatmentTypeId: 't9' }, NOW, 30))
      .toEqual({ date: '2026-12-23', startTime: '09:00', durationMinutes: 30, treatmentTypeId: 't9' });
    expect(offerDefaults({ preferredWeekdays: null, preferredFromTime: null, treatmentTypeId: null }, NOW, 45))
      .toEqual({ date: '2026-12-19', startTime: '', durationMinutes: 45, treatmentTypeId: '' });
  });

  test('hueco y hora límite legibles', () => {
    expect(formatOfferSlot({ slotDate: '2026-12-21', slotStartTime: '10:00', slotDurationMinutes: 30 })).toBe('lun 21/12/2026 · 10:00 (30 min)');
    expect(formatOfferDeadline(new Date(2026, 11, 19, 12, 5).toISOString(), NOW)).toBe('hoy a las 12:05');
    expect(formatOfferDeadline(new Date(2026, 11, 20, 0, 30).toISOString(), NOW)).toBe('el 20/12/2026 a las 00:30');
  });
});
