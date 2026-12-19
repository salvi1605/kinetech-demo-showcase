/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  buildCancelNoticeUrl,
  buildReminderTemplateData,
  computeDueAt,
  dayDDMM,
  isQuietMinute,
  patientEligibility,
  reminderIdempotencyKey,
  reminderTiming,
  runReminderReview,
  zonedWallTimeToUtc,
  type ReminderLogRow,
  type ReminderPatient,
  type ReviewerAppointment,
  type ReviewerClinic,
  type ReviewerDeps,
  type SendOutcome,
} from '../../supabase/functions/auto-email-reminders/logic';
import { buildWhatsAppCancelNoticeUrl, dayDDMM as appDayDDMM } from '@/utils/whatsapp';

const TZ = 'America/Argentina/Buenos_Aires'; // UTC-3, sin horario de verano
const QUIET = { timeZone: TZ, quietStart: 21 * 60, quietEnd: 8 * 60 };
/** Hora de pared de Buenos Aires → instante. */
const ba = (date: string, time: string) => zonedWallTimeToUtc(date, time, TZ);

// Base en memoria que imita las garantías de la base real (reserva única por turno).
const makeWorld = () => {
  const clinics: Array<ReviewerClinic & { enabled: boolean }> = [
    { id: 'A', enabled: true, ...QUIET },
    { id: 'B', enabled: false, ...QUIET },
  ];
  const appointments: ReviewerAppointment[] = [];
  const patients: Array<ReminderPatient & { clinic_id: string }> = [];
  const suppressed = new Set<string>();
  const log: Array<{ id: string; appointment_id: string; result: string; reason: string | null }> = [];
  const sent: Array<{ appointmentId: string; email: string }> = [];
  let nextSend: SendOutcome | 'throw' = 'sent';
  let seq = 0;
  const reserved = (id: string) => log.some((r) => r.appointment_id === id && r.result !== 'skipped');

  const deps: ReviewerDeps = {
    listEnabledClinics: async (clinicId) => clinics.filter((c) => c.enabled && (!clinicId || c.id === clinicId)),
    listAppointments: async (clinicId, from, to) =>
      appointments.filter((a) => a.clinic_id === clinicId && a.date >= from && a.date <= to && a.patient_id && ['scheduled', 'confirmed'].includes(a.status)),
    listLogs: async (ids) => log.filter((r) => ids.includes(r.appointment_id)) as ReminderLogRow[],
    getPatients: async (clinicId, ids) => patients.filter((p) => p.clinic_id === clinicId && ids.includes(p.id)),
    listSuppressed: async (emails) => emails.filter((e) => suppressed.has(e)),
    claim: async (appointmentId) => {
      const appointment = appointments.find((a) => a.id === appointmentId);
      const clinic = clinics.find((c) => c.id === appointment?.clinic_id);
      if (!appointment || !clinic?.enabled || appointment.status === 'cancelled' || reserved(appointmentId)) return null;
      const id = `log-${++seq}`;
      log.push({ id, appointment_id: appointmentId, result: 'queued', reason: null });
      return id;
    },
    send: async ({ appointment, email }) => {
      if (nextSend === 'throw') throw new Error('proveedor caído');
      if (nextSend === 'sent') sent.push({ appointmentId: appointment.id, email });
      return nextSend;
    },
    markSent: async (id) => { log.find((r) => r.id === id)!.result = 'sent'; },
    markFailed: async (id, reason) => { Object.assign(log.find((r) => r.id === id)!, { result: 'failed', reason }); },
    markSkipped: async (id, reason) => { Object.assign(log.find((r) => r.id === id)!, { result: 'skipped', reason }); },
    release: async (id) => { log.splice(log.findIndex((r) => r.id === id), 1); },
    logSkip: async (appointment, reason) => {
      if (log.some((r) => r.appointment_id === appointment.id && r.result === 'skipped' && r.reason === reason)) throw new Error('omisión duplicada');
      log.push({ id: `log-${++seq}`, appointment_id: appointment.id, result: 'skipped', reason });
    },
  };

  const addPatient = (id: string, over: Partial<ReminderPatient> = {}, clinic_id = 'A') => {
    patients.push({ id, clinic_id, email: `${id}@prueba.test`, contact_auth_email: true, email_invalid: false, full_name: 'Ana Prueba', ...over });
  };
  const addAppointment = (id: string, patient_id: string, date: string, start_time: string, over: Partial<ReviewerAppointment> = {}) => {
    appointments.push({ id, clinic_id: 'A', patient_id, date, start_time, status: 'scheduled', created_at: '2026-12-01T12:00:00Z', ...over });
  };
  return { deps, clinics, appointments, patients, suppressed, log, sent, addPatient, addAppointment, setSend: (o: SendOutcome | 'throw') => { nextSend = o; } };
};

// Turno el lunes 21/12/2026 a las 15:00: el recordatorio corresponde desde el domingo 20/12 a las 15:00.
const NOW = ba('2026-12-20', '15:03');

describe('horario y zona de la clínica', () => {
  test('convierte la hora de la clínica al instante correcto', () => {
    expect(ba('2026-12-21', '15:00').toISOString()).toBe('2026-12-21T18:00:00.000Z');
    expect(zonedWallTimeToUtc('2026-07-01', '10:00:00', 'Europe/Madrid').toISOString()).toBe('2026-07-01T08:00:00.000Z');
    expect(zonedWallTimeToUtc('2026-01-15', '10:00', 'Europe/Madrid').toISOString()).toBe('2026-01-15T09:00:00.000Z');
  });

  test('silencio 21:00–08:00 cruza la medianoche; el inicio es silencio y el fin ya no', () => {
    const q = (h: number, m = 0) => isQuietMinute(h * 60 + m, 21 * 60, 8 * 60);
    expect([q(20, 59), q(21), q(23, 30), q(0), q(7, 59), q(8), q(12)]).toEqual([false, true, true, true, true, false, false]);
    expect(isQuietMinute(13 * 60, 12 * 60, 14 * 60)).toBe(true);
    expect(isQuietMinute(15 * 60, 12 * 60, 14 * 60)).toBe(false);
  });

  test('fuera del silencio, el envío corresponde exactamente 24 h antes', () => {
    expect(computeDueAt(ba('2026-12-21', '15:00'), QUIET).toISOString()).toBe(ba('2026-12-20', '15:00').toISOString());
    expect(computeDueAt(ba('2026-12-21', '08:00'), QUIET).toISOString()).toBe(ba('2026-12-20', '08:00').toISOString());
  });

  test('si 24 h antes cae en silencio, se adelanta a antes de las 21:00', () => {
    // Turno a las 07:00: 24 h antes son las 07:00 (silencio) → sale la tarde anterior, antes de las 21:00.
    expect(computeDueAt(ba('2026-12-21', '07:00'), QUIET).toISOString()).toBe(ba('2026-12-19', '20:30').toISOString());
    // Turno a las 21:30: 24 h antes son las 21:30 (silencio) → sale ese mismo día antes de las 21:00.
    expect(computeDueAt(ba('2026-12-21', '21:30'), QUIET).toISOString()).toBe(ba('2026-12-20', '20:30').toISOString());
  });

  test('respeta un horario de silencio configurado por la clínica', () => {
    const custom = { timeZone: TZ, quietStart: 19 * 60, quietEnd: 9 * 60 };
    expect(computeDueAt(ba('2026-12-21', '08:30'), custom).toISOString()).toBe(ba('2026-12-19', '18:30').toISOString());
    expect(computeDueAt(ba('2026-12-21', '09:00'), custom).toISOString()).toBe(ba('2026-12-20', '09:00').toISOString());
  });

  test('qué corresponde hacer en cada momento', () => {
    const start = ba('2026-12-21', '07:00');
    expect(reminderTiming(start, ba('2026-12-19', '20:03'), QUIET)).toBe('not_due');
    expect(reminderTiming(start, ba('2026-12-19', '20:33'), QUIET)).toBe('send');
    expect(reminderTiming(start, ba('2026-12-19', '21:03'), QUIET)).toBe('wait_quiet');
    expect(reminderTiming(start, ba('2026-12-20', '08:03'), QUIET)).toBe('send');
    expect(reminderTiming(start, ba('2026-12-21', '07:00'), QUIET)).toBe('started');
  });
});

describe('filtros del paciente', () => {
  const base: ReminderPatient = { id: 'p', email: 'ana@prueba.test', contact_auth_email: true, email_invalid: false };
  const none = new Set<string>();
  test('la autorización vale aunque no tenga fecha registrada', () => {
    expect(patientEligibility({ ...base }, none)).toEqual({ ok: true, email: 'ana@prueba.test' });
  });
  test('cada filtro corta con su motivo', () => {
    const reason = (p: ReminderPatient | undefined, s = none) => { const r = patientEligibility(p, s); return r.ok ? 'ok' : r.reason; };
    expect(reason(undefined)).toBe('patient_not_found');
    expect(reason({ ...base, contact_auth_email: false })).toBe('no_consent');
    expect(reason({ ...base, contact_auth_email: null })).toBe('no_consent');
    expect(reason({ ...base, email: '  ' })).toBe('no_email');
    expect(reason({ ...base, email: null })).toBe('no_email');
    expect(reason({ ...base, email: 'ana@prueba' })).toBe('invalid_email_format');
    expect(reason({ ...base, email_invalid: true })).toBe('email_marked_invalid');
    expect(reason({ ...base, email: 'Ana@Prueba.test' }, new Set(['ana@prueba.test']))).toBe('email_suppressed');
    expect(reason({ ...base, is_deleted: true })).toBe('patient_deactivated');
  });
});

describe('revisor', () => {
  test('interruptor apagado: no envía ni registra nada', async () => {
    const w = makeWorld();
    w.clinics[0].enabled = false;
    w.addPatient('p1');
    w.addAppointment('t1', 'p1', '2026-12-21', '15:00');
    const summary = await runReminderReview(w.deps, { now: NOW });
    expect(summary.clinics).toEqual([]);
    expect(w.sent).toEqual([]);
    expect(w.log).toEqual([]);
  });

  test('encendido: envía una sola vez aunque el revisor corra dos veces', async () => {
    const w = makeWorld();
    w.addPatient('p1');
    w.addAppointment('t1', 'p1', '2026-12-21', '15:00');
    const first = await runReminderReview(w.deps, { now: NOW });
    const second = await runReminderReview(w.deps, { now: ba('2026-12-20', '15:33') });
    expect(first.clinics[0]).toMatchObject({ due: 1, sent: 1 });
    expect(second.clinics[0] ?? { due: 0, sent: 0 }).toMatchObject({ due: 0, sent: 0 });
    expect(w.sent).toEqual([{ appointmentId: 't1', email: 'p1@prueba.test' }]);
    expect(w.log.map((r) => r.result)).toEqual(['sent']);
  });

  test('dos corridas simultáneas: solo una reserva y envía', async () => {
    const w = makeWorld();
    w.addPatient('p1');
    w.addAppointment('t1', 'p1', '2026-12-21', '15:00');
    await Promise.all([runReminderReview(w.deps, { now: NOW }), runReminderReview(w.deps, { now: NOW })]);
    expect(w.sent).toHaveLength(1);
    expect(w.log.filter((r) => r.result !== 'skipped')).toHaveLength(1);
  });

  test('todavía no es el momento: no hace nada', async () => {
    const w = makeWorld();
    w.addPatient('p1');
    w.addAppointment('t1', 'p1', '2026-12-21', '15:00');
    await runReminderReview(w.deps, { now: ba('2026-12-20', '14:33') });
    expect(w.sent).toEqual([]);
    expect(w.log).toEqual([]);
  });

  test('sin autorización: omite, registra el motivo una sola vez y no envía', async () => {
    const w = makeWorld();
    w.addPatient('p1', { contact_auth_email: false });
    w.addAppointment('t1', 'p1', '2026-12-21', '15:00');
    await runReminderReview(w.deps, { now: NOW });
    await runReminderReview(w.deps, { now: ba('2026-12-20', '15:33') });
    expect(w.sent).toEqual([]);
    expect(w.log.map((r) => [r.result, r.reason])).toEqual([['skipped', 'no_consent']]);
  });

  test('si el paciente autoriza después, la siguiente corrida sí envía', async () => {
    const w = makeWorld();
    w.addPatient('p1', { contact_auth_email: false });
    w.addAppointment('t1', 'p1', '2026-12-21', '15:00');
    await runReminderReview(w.deps, { now: NOW });
    w.patients[0].contact_auth_email = true;
    await runReminderReview(w.deps, { now: ba('2026-12-20', '15:33') });
    expect(w.sent).toHaveLength(1);
    expect(w.log.map((r) => r.result).sort()).toEqual(['sent', 'skipped']);
  });

  test('turno cancelado: excluido, sin registro', async () => {
    const w = makeWorld();
    w.addPatient('p1');
    w.addAppointment('t1', 'p1', '2026-12-21', '15:00', { status: 'cancelled' });
    await runReminderReview(w.deps, { now: NOW });
    expect(w.sent).toEqual([]);
    expect(w.log).toEqual([]);
  });

  test('email suprimido, marcado inválido, ausente o mal formado: no sale y queda el motivo', async () => {
    const w = makeWorld();
    w.addPatient('sup');
    w.suppressed.add('sup@prueba.test');
    w.addPatient('inv', { email_invalid: true });
    w.addPatient('sin', { email: null });
    w.addPatient('mal', { email: 'no-es-un-email' });
    ['sup', 'inv', 'sin', 'mal'].forEach((p) => w.addAppointment(`t-${p}`, p, '2026-12-21', '15:00'));
    const summary = await runReminderReview(w.deps, { now: NOW });
    expect(w.sent).toEqual([]);
    expect(summary.clinics[0].skipped).toEqual({ email_suppressed: 1, email_marked_invalid: 1, no_email: 1, invalid_email_format: 1 });
    expect(w.log.every((r) => r.result === 'skipped')).toBe(true);
  });

  test('adelanto por silencio: el turno de las 07:00 sale la tarde anterior, antes de las 21:00', async () => {
    const w = makeWorld();
    w.addPatient('p1');
    w.addAppointment('t1', 'p1', '2026-12-21', '07:00');
    await runReminderReview(w.deps, { now: ba('2026-12-19', '20:03') });
    expect(w.sent).toEqual([]);
    await runReminderReview(w.deps, { now: ba('2026-12-19', '20:33') });
    expect(w.sent).toHaveLength(1);
  });

  test('turno creado tarde, corrida en silencio: espera y envía al terminar el silencio', async () => {
    const w = makeWorld();
    w.addPatient('p1');
    w.addAppointment('t1', 'p1', '2026-12-21', '10:00', { created_at: ba('2026-12-20', '22:00').toISOString() });
    const quiet = await runReminderReview(w.deps, { now: ba('2026-12-20', '22:03') });
    expect(quiet.clinics[0]).toMatchObject({ waitingQuiet: 1, sent: 0 });
    expect(w.log).toEqual([]);
    await runReminderReview(w.deps, { now: ba('2026-12-21', '08:03') });
    expect(w.sent).toHaveLength(1);
  });

  test('turno creado tarde que ya empezó al terminar el silencio: omite y registra el motivo una vez', async () => {
    const w = makeWorld();
    w.addPatient('p1');
    w.addAppointment('t1', 'p1', '2026-12-21', '07:30', { created_at: ba('2026-12-20', '22:00').toISOString() });
    await runReminderReview(w.deps, { now: ba('2026-12-20', '22:03') });
    await runReminderReview(w.deps, { now: ba('2026-12-21', '08:03') });
    await runReminderReview(w.deps, { now: ba('2026-12-21', '08:33') });
    expect(w.sent).toEqual([]);
    expect(w.log.map((r) => [r.result, r.reason])).toEqual([['skipped', 'appointment_started']]);
  });

  test('un turno ya recordado que empezó no genera omisiones', async () => {
    const w = makeWorld();
    w.addPatient('p1');
    w.addAppointment('t1', 'p1', '2026-12-21', '15:00');
    await runReminderReview(w.deps, { now: NOW });
    await runReminderReview(w.deps, { now: ba('2026-12-21', '15:03') });
    expect(w.log.map((r) => r.result)).toEqual(['sent']);
  });

  test('si el envío falla: queda registrado con su motivo y ese turno no se reintenta', async () => {
    const w = makeWorld();
    w.addPatient('p1');
    w.addAppointment('t1', 'p1', '2026-12-21', '15:00');
    w.setSend('throw');
    const first = await runReminderReview(w.deps, { now: NOW });
    w.setSend('sent');
    await runReminderReview(w.deps, { now: ba('2026-12-20', '15:33') });
    expect(first.clinics[0].failed).toBe(1);
    expect(w.sent).toEqual([]);
    expect(w.log.map((r) => [r.result, r.reason])).toEqual([['failed', 'send_failed: proveedor caído']]);
  });

  test('el servicio de correo lo rechaza por baja: omitido y sin nuevos intentos', async () => {
    const w = makeWorld();
    w.addPatient('p1');
    w.addAppointment('t1', 'p1', '2026-12-21', '15:00');
    w.setSend('suppressed');
    await runReminderReview(w.deps, { now: NOW });
    w.setSend('sent');
    await runReminderReview(w.deps, { now: ba('2026-12-20', '15:33') });
    expect(w.sent).toEqual([]);
    expect(w.log.map((r) => [r.result, r.reason])).toEqual([['skipped', 'email_suppressed_by_provider']]);
  });

  test('límite de envíos del servicio: libera la reserva y lo intenta en la próxima corrida', async () => {
    const w = makeWorld();
    w.addPatient('p1');
    w.addAppointment('t1', 'p1', '2026-12-21', '15:00');
    w.setSend('rate_limited');
    const first = await runReminderReview(w.deps, { now: NOW });
    expect(first.clinics[0].rateLimited).toBe(true);
    expect(w.log).toEqual([]);
    w.setSend('sent');
    await runReminderReview(w.deps, { now: ba('2026-12-20', '15:33') });
    expect(w.sent).toHaveLength(1);
  });

  test('aislamiento: los turnos de una clínica apagada no se tocan aunque otra esté encendida', async () => {
    const w = makeWorld();
    w.addPatient('p1');
    w.addPatient('pb', {}, 'B');
    w.addAppointment('t1', 'p1', '2026-12-21', '15:00');
    w.addAppointment('tb', 'pb', '2026-12-21', '15:00', { clinic_id: 'B' });
    await runReminderReview(w.deps, { now: NOW });
    expect(w.sent.map((s) => s.appointmentId)).toEqual(['t1']);
  });

  test('corrida de prueba (dryRun): informa lo que haría sin reservar, enviar ni registrar', async () => {
    const w = makeWorld();
    w.addPatient('p1');
    w.addPatient('p2', { contact_auth_email: false });
    w.addAppointment('t1', 'p1', '2026-12-21', '15:00');
    w.addAppointment('t2', 'p2', '2026-12-21', '15:00');
    const summary = await runReminderReview(w.deps, { now: NOW, dryRun: true });
    expect(summary.clinics[0]).toMatchObject({ due: 2, sent: 1, skipped: { no_consent: 1 } });
    expect(w.sent).toEqual([]);
    expect(w.log).toEqual([]);
  });
});

describe('contenido igual al recordatorio manual', () => {
  test('la fecha y el enlace de aviso coinciden con los de la app', () => {
    for (const date of ['2026-12-19', '2026-12-21', '2027-01-06', '2026-03-01']) {
      expect(dayDDMM(date)).toBe(appDayDDMM(date));
    }
    for (const clinicPhone of ['+54 11 5555-0101', '011 15 5555-0101', '+34 600 123 456', '123', null]) {
      for (const patientFirstName of ['María José', undefined]) {
        const input = { clinicPhone, patientFirstName, date: '2026-12-21', startTime: '15:00' };
        expect(buildCancelNoticeUrl(input)).toBe(buildWhatsAppCancelNoticeUrl(input));
      }
    }
  });

  test('arma los mismos datos que el envío manual, con la marca de automático y sin notas internas', () => {
    const data = buildReminderTemplateData({
      clinic: { name: 'Clínica Demo', address: 'Calle 1', contact_phone: '+54 11 5555-0101', appointment_instructions: 'Trae ropa cómoda.', email_custom_message: 'Hasta pronto.' },
      patient: { full_name: 'Ana María Prueba', first_name: 'Ana', preferred_name: null },
      appointment: { date: '2026-12-21', start_time: '15:00:00' },
      practitionerName: 'Lic. Demo',
      treatmentName: 'ATM',
    });
    expect(data).toMatchObject({
      patientName: 'Ana', appointmentDate: 'lunes 21/12', appointmentTime: '15:00', practitionerName: 'Lic. Demo', treatmentName: 'ATM',
      clinicName: 'Clínica Demo', clinicAddress: 'Calle 1', clinicPhone: '+54 11 5555-0101',
      appointmentInstructions: 'Trae ropa cómoda.', customMessage: 'Hasta pronto.', isAutomatic: true,
    });
    expect(data.clinicWhatsappUrl).toMatch(/^https:\/\/wa\.me\/5491155550101\?text=/);
    expect('notes' in data).toBe(false);
  });

  test('la clave de envío depende solo del turno y del tipo', () => {
    expect(reminderIdempotencyKey('abc')).toBe('auto-reminder-email_24h-abc');
  });
});
