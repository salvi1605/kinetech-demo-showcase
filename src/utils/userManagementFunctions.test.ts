/// <reference types="bun" />
import { describe, expect, mock, test } from 'bun:test';

let response: { data: any; error: any } = { data: { ok: true }, error: null };
mock.module('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: async () => response } } }));
const { invokeUserFunction } = await import('./userManagementFunctions');

const FALLBACK = 'No se pudo crear el usuario. Inténtalo de nuevo.';
const rejected = (error: string) => ({
  data: null,
  error: { message: 'Edge Function returned a non-2xx status code', context: { json: async () => ({ error }) } },
});
const messageFor = async (next: typeof response) => {
  response = next;
  return invokeUserFunction('create-user', {}, FALLBACK).then(() => 'ok', (e: Error) => e.message);
};

describe('crear, editar y restablecer contraseña: mensajes', () => {
  test('un motivo ya escrito en español se muestra tal cual', async () => {
    expect(await messageFor(rejected('Este usuario ya tiene acceso a esta clínica'))).toBe('Este usuario ya tiene acceso a esta clínica');
  });

  test('un motivo en inglés se traduce', async () => {
    expect(await messageFor(rejected('Insufficient permissions'))).toBe('No tienes permiso para gestionar usuarios.');
    expect(await messageFor(rejected('A user with this email address has already been registered'))).toBe('Ya existe una cuenta con este email.');
    expect(await messageFor(rejected('Password should contain at least one character of each'))).toContain('La contraseña es débil');
  });

  test('lo desconocido o sin conexión usa el mensaje genérico en español', async () => {
    expect(await messageFor(rejected('relation "users" does not exist'))).toBe(FALLBACK);
    expect(await messageFor({ data: null, error: { message: 'Failed to send a request to the Edge Function', context: {} } })).toBe(FALLBACK);
    expect(await messageFor({ data: { error: 'some raw text' }, error: null })).toBe(FALLBACK);
  });

  test('una respuesta correcta se devuelve sin cambios', async () => {
    expect(await messageFor({ data: { ok: true }, error: null })).toBe('ok');
  });
});
