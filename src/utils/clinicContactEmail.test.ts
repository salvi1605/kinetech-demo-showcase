/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  CLINIC_EMAIL_INVALID,
  CLINIC_EMAIL_TOO_LONG,
  clinicContactEmailSchema,
  normalizeClinicContactEmail,
} from './clinicContactEmail';

const messageFor = (value: unknown) => {
  const result = clinicContactEmailSchema.safeParse(value);
  return result.success ? null : result.error.issues[0].message;
};

describe('email de la clínica', () => {
  test('es opcional: vacío o solo espacios se acepta', () => {
    expect(messageFor('')).toBeNull();
    expect(messageFor('   ')).toBeNull();
    expect(messageFor(undefined)).toBeNull();
  });

  test('acepta un email válido, aun con espacios alrededor', () => {
    expect(messageFor('recepcion@clinica.com')).toBeNull();
    expect(messageFor('  recepcion@clinica.com.ar ')).toBeNull();
  });

  test('rechaza formatos inválidos con un mensaje en tuteo', () => {
    for (const bad of ['recepcion', 'recepcion@', '@clinica.com', 'recepcion@clinica', 'a b@clinica.com', 'a@b@c.com']) {
      expect(messageFor(bad)).toBe(CLINIC_EMAIL_INVALID);
    }
    expect(CLINIC_EMAIL_INVALID.startsWith('Escribe ')).toBe(true);
  });

  test('rechaza más de 320 caracteres', () => {
    expect(messageFor(`${'a'.repeat(320)}@clinica.com`)).toBe(CLINIC_EMAIL_TOO_LONG);
  });

  test('guarda el email sin espacios y null cuando queda vacío', () => {
    expect(normalizeClinicContactEmail('  recepcion@clinica.com ')).toBe('recepcion@clinica.com');
    expect(normalizeClinicContactEmail('')).toBeNull();
    expect(normalizeClinicContactEmail('   ')).toBeNull();
    expect(normalizeClinicContactEmail(null)).toBeNull();
  });
});
