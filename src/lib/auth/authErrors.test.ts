/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { en, es } from '@/i18n';
import { authErrorMessage } from './authErrors';

describe('errores de acceso', () => {
  const cases: [string, { code?: string; message: string }, keyof typeof es.auth.errors][] = [
    ['contraseña débil', { code: 'weak_password', message: 'Password is known to be weak and easy to guess, please choose a different one.' }, 'weakPassword'],
    ['misma contraseña', { message: 'New password should be different from the old password.' }, 'samePassword'],
    ['email ya registrado', { message: 'User already registered' }, 'alreadyRegistered'],
    ['demasiados intentos', { message: 'For security purposes, you can only request this after 42 seconds.' }, 'rateLimit'],
    ['email inválido', { message: 'Unable to validate email address: invalid format' }, 'invalidEmail'],
    ['sin conexión', { message: 'Failed to fetch' }, 'network'],
  ];
  for (const [name, error, key] of cases) {
    test(`${name}: mensaje propio en cada idioma`, () => {
      expect(authErrorMessage(error, es.auth.errors, 'loginFailed')).toBe(es.auth.errors[key]);
      expect(authErrorMessage(error, en.auth.errors, 'loginFailed')).toBe(en.auth.errors[key]);
    });
  }

  test('lo desconocido usa el mensaje genérico, nunca el texto crudo', () => {
    for (const error of [{ message: 'unexpected_failure: hook timeout' }, null, undefined, 'boom']) {
      expect(authErrorMessage(error, es.auth.errors, 'signupFailed')).toBe(es.auth.errors.signupFailed);
    }
  });
});
