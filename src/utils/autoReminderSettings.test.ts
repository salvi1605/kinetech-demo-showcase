/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  CONSENT_NONE,
  CONSENT_UNDATED,
  QUIET_SAME_TIME,
  QUIET_TIME_INVALID,
  REASON_SEND_FAILED,
  REASON_UNKNOWN,
  canManageAutoReminders,
  describeQuietHours,
  CONSENT_PENDING_GRANT,
  CONSENT_PENDING_REVOKE,
  emailConsentDraftLabel,
  emailConsentLabel,
  quietCrossesMidnight,
  reminderReasonLabel,
  reminderResult,
  toHHmm,
  validateQuietHours,
} from './autoReminderSettings';

describe('quién administra los recordatorios automáticos', () => {
  test('admin y dueño sí; recepción y profesional no', () => {
    expect(canManageAutoReminders('admin_clinic')).toBe(true);
    expect(canManageAutoReminders('tenant_owner')).toBe(true);
    expect(canManageAutoReminders('receptionist')).toBe(false);
    expect(canManageAutoReminders('health_pro')).toBe(false);
    expect(canManageAutoReminders(null)).toBe(false);
  });

  test('super_admin sí, salvo cuando simula otro rol', () => {
    expect(canManageAutoReminders('super_admin')).toBe(true);
    expect(canManageAutoReminders('super_admin', true)).toBe(false);
  });
});

describe('horario de silencio', () => {
  test('acepta el rango por defecto que cruza la medianoche', () => {
    expect(validateQuietHours('21:00', '08:00')).toEqual({});
    expect(quietCrossesMidnight('21:00', '08:00')).toBe(true);
  });

  test('acepta un rango dentro del mismo día', () => {
    expect(validateQuietHours('13:00', '15:30')).toEqual({});
    expect(quietCrossesMidnight('13:00', '15:30')).toBe(false);
  });

  test('rechaza horas con formato inválido, campo por campo', () => {
    expect(validateQuietHours('25:00', '08:00')).toEqual({ start: QUIET_TIME_INVALID });
    expect(validateQuietHours('21:00', '8:00')).toEqual({ end: QUIET_TIME_INVALID });
    expect(validateQuietHours('', '21:60')).toEqual({ start: QUIET_TIME_INVALID, end: QUIET_TIME_INVALID });
    expect(validateQuietHours('21:00:00', '08:00')).toEqual({ start: QUIET_TIME_INVALID });
  });

  test('rechaza inicio y fin iguales', () => {
    expect(validateQuietHours('21:00', '21:00')).toEqual({ end: QUIET_SAME_TIME });
  });

  test('describe el rango sin ambigüedad', () => {
    expect(describeQuietHours('21:00', '08:00')).toBe('No se envían recordatorios entre las 21:00 y las 08:00 del día siguiente.');
    expect(describeQuietHours('13:00', '15:00')).toBe('No se envían recordatorios entre las 13:00 y las 15:00.');
  });

  test('normaliza la hora guardada en la base', () => {
    expect(toHHmm('21:00:00', '00:00')).toBe('21:00');
    expect(toHHmm(null, '08:00')).toBe('08:00');
    expect(toHHmm('basura', '08:00')).toBe('08:00');
  });
});

describe('autorización de email del paciente', () => {
  test('sin autorización lo dice', () => {
    expect(emailConsentLabel(false, null)).toBe(CONSENT_NONE);
    expect(emailConsentLabel(false, '2026-12-19T12:00:00Z')).toBe(CONSENT_NONE);
  });

  test('autorización anterior sin fecha: no inventa una fecha', () => {
    expect(emailConsentLabel(true, null)).toBe(CONSENT_UNDATED);
    expect(emailConsentLabel(true, 'no-es-fecha')).toBe(CONSENT_UNDATED);
    expect(emailConsentLabel(true, null)).not.toMatch(/\d/);
  });

  test('con fecha la muestra en DD/MM/YYYY', () => {
    expect(emailConsentLabel(true, '2026-12-19T15:00:00Z')).toBe('Autorizado el 19/12/2026.');
  });
});

describe('autorización mientras se edita', () => {
  test('sin cambios muestra lo guardado', () => {
    expect(emailConsentDraftLabel(true, true, '2026-12-19T15:00:00Z')).toBe('Autorizado el 19/12/2026.');
    expect(emailConsentDraftLabel(true, true, null)).toBe(CONSENT_UNDATED);
    expect(emailConsentDraftLabel(false, false, null)).toBe(CONSENT_NONE);
  });

  test('al marcarla no muestra una fecha que todavía no existe', () => {
    expect(emailConsentDraftLabel(true, false, null)).toBe(CONSENT_PENDING_GRANT);
  });

  test('al desmarcarla avisa que se quita, sin conservar la fecha anterior', () => {
    expect(emailConsentDraftLabel(false, true, '2026-12-19T15:00:00Z')).toBe(CONSENT_PENDING_REVOKE);
  });
});

describe('registro en lenguaje claro', () => {
  test('resultados', () => {
    expect(reminderResult('sent').label).toBe('Enviado');
    expect(reminderResult('skipped').label).toBe('Omitido');
    expect(reminderResult('failed').label).toBe('Falló');
    expect(reminderResult('queued').label).toBe('En curso');
    expect(reminderResult('otro').label).toBe('Desconocido');
  });

  test('cada motivo que registra el revisor tiene texto propio', () => {
    const reasons = [
      'no_consent', 'no_email', 'invalid_email_format', 'email_marked_invalid', 'email_suppressed',
      'email_suppressed_by_provider', 'patient_not_found', 'patient_deactivated', 'appointment_started',
    ];
    const labels = reasons.map((reason) => reminderReasonLabel('skipped', reason));
    expect(labels).not.toContain(REASON_UNKNOWN);
    expect(new Set(labels).size).toBe(reasons.length);
  });

  test('un fallo no expone el detalle técnico del proveedor', () => {
    expect(reminderReasonLabel('failed', 'send_failed: 500 upstream timeout at host x')).toBe(REASON_SEND_FAILED);
  });

  test('motivo ausente o desconocido', () => {
    expect(reminderReasonLabel('skipped', null)).toBe(REASON_UNKNOWN);
    expect(reminderReasonLabel('skipped', 'algo_nuevo')).toBe(REASON_UNKNOWN);
  });

  test('ningún texto usa voseo', () => {
    const all = [
      CONSENT_NONE, CONSENT_UNDATED, QUIET_SAME_TIME, QUIET_TIME_INVALID, REASON_SEND_FAILED,
      reminderReasonLabel('skipped', 'no_consent'), describeQuietHours('21:00', '08:00'),
    ].join(' ');
    expect(all).not.toMatch(/\b(escribí|elegí|corregí|tenés|podés|querés|guardá|encendé)\b/i);
  });
});
