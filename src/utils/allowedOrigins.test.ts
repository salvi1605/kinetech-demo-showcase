/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { getCorsHeaders } from '../../supabase/functions/_shared/allowedOrigins';

const allowed = (origin?: string) =>
  getCorsHeaders(new Request('https://api.test/fn', { headers: origin ? { Origin: origin } : {} }))[
    'Access-Control-Allow-Origin'
  ];

describe('orígenes permitidos en las funciones de usuarios y exportación', () => {
  test('devuelve el mismo origen que pidió cuando es propio', () => {
    for (const origin of [
      'https://agendixpro.app',
      'https://agendixpro.lovable.app',
      'https://id-preview--329e94e7-01e8-4e59-bbcd-319023dcdc81.lovable.app',
    ]) {
      expect(allowed(origin)).toBe(origin);
    }
  });

  test('no autoriza ningún otro origen, ni parecidos ni sin origen', () => {
    for (const origin of [
      'https://otra-app.lovable.app',
      'https://otra.lovableproject.com',
      'https://agendixpro.app.malicioso.com',
      'http://agendixpro.app',
      'https://malicioso.com',
      undefined,
    ]) {
      expect(allowed(origin)).toBeUndefined();
    }
  });
});
