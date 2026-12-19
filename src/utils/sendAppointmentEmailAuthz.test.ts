/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  buildFromLabel,
  canSendForClinic,
  isRecipientOverride,
  resolveReference,
} from '../../supabase/functions/send-appointment-email/authz';

const APPT = '11111111-1111-4111-8111-111111111111';
const PATIENT = '22222222-2222-4222-8222-222222222222';
const DEMO = 'clinica-demo';

describe('a qué turno o paciente se refiere el envío', () => {
  test('la app nueva manda el turno explícito', () => {
    expect(resolveReference('appointment-info', { appointmentId: APPT })).toEqual({ kind: 'appointment', appointmentId: APPT });
  });

  test('la app publicada antes del cambio lo trae en la clave del envío y sigue funcionando', () => {
    expect(resolveReference('appointment-reminder', { idempotencyKey: `appointment-reminder-${APPT}-1797698400000` }))
      .toEqual({ kind: 'appointment', appointmentId: APPT });
    expect(resolveReference('upcoming-appointments', { idempotencyKey: `upcoming-appointments-${PATIENT}-1797698400000` }))
      .toEqual({ kind: 'patient', patientId: PATIENT, appointmentIds: [] });
  });

  test('próximos turnos: paciente y turnos explícitos, sin repetidos', () => {
    expect(resolveReference('upcoming-appointments', { patientId: PATIENT, appointmentIds: [APPT, APPT] }))
      .toEqual({ kind: 'patient', patientId: PATIENT, appointmentIds: [APPT] });
  });

  test('sin referencia verificable no hay envío', () => {
    expect(resolveReference('appointment-info', {})).toBeNull();
    expect(resolveReference('appointment-info', { idempotencyKey: 'cualquier-cosa' })).toBeNull();
    expect(resolveReference('appointment-info', { idempotencyKey: `appointment-reminder-${APPT}-1` })).toBeNull();
    expect(resolveReference('upcoming-appointments', { idempotencyKey: 'upcoming-appointments-na-1797698400000' })).toBeNull();
    expect(resolveReference('appointment-info', { appointmentId: 'no-es-un-id', idempotencyKey: `appointment-info-${APPT}-1` })).toBeNull();
    expect(resolveReference('upcoming-appointments', { patientId: PATIENT, appointmentIds: ['x'] })).toBeNull();
    expect(resolveReference('waitlist-offer', { appointmentId: APPT })).toBeNull();
  });
});

describe('quién puede enviar correos de turno de una clínica', () => {
  test('recepción, admin y dueño de esa clínica', () => {
    for (const role_id of ['receptionist', 'admin_clinic', 'tenant_owner']) {
      expect(canSendForClinic([{ role_id, clinic_id: DEMO }], DEMO)).toBe(true);
    }
  });

  test('super_admin en cualquier clínica', () => {
    expect(canSendForClinic([{ role_id: 'super_admin', clinic_id: null }], DEMO)).toBe(true);
  });

  test('personal de otra clínica no', () => {
    expect(canSendForClinic([{ role_id: 'tenant_owner', clinic_id: 'otra' }, { role_id: 'receptionist', clinic_id: 'otra' }], DEMO)).toBe(false);
  });

  test('profesional de la clínica no, ni una cuenta sin roles', () => {
    expect(canSendForClinic([{ role_id: 'health_pro', clinic_id: DEMO }], DEMO)).toBe(false);
    expect(canSendForClinic([], DEMO)).toBe(false);
  });
});

describe('destinatario y remitente', () => {
  test('el email de la ficha no cuenta como destinatario distinto, sin importar mayúsculas ni espacios', () => {
    expect(isRecipientOverride(' Ana@Prueba.test ', 'ana@prueba.test')).toBe(false);
  });

  test('otro email, o paciente sin email en ficha, sí queda marcado como destinatario distinto', () => {
    expect(isRecipientOverride('otra@prueba.test', 'ana@prueba.test')).toBe(true);
    expect(isRecipientOverride('otra@prueba.test', null)).toBe(true);
  });

  test('el remitente lleva el nombre real de la clínica', () => {
    expect(buildFromLabel('Clínica Demo (Ventas)')).toBe('Clínica Demo (Ventas) | AgendixPro');
    expect(buildFromLabel('  ')).toBe('AgendixPro | AgendixPro');
    expect(buildFromLabel('Mala <x@y.z>\n"')).toBe('Mala x@y.z | AgendixPro');
  });
});
