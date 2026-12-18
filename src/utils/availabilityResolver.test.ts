/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { pickVersionForDate, resolveAvailability, type ResolverVersion } from './availabilityResolver';

const slot = (weekday: number, from: string, to: string) => ({ weekday, from, to, capacity: 2, slotMinutes: 30 });

// Base: lunes a viernes 08–12. 2027-01-04 es lunes.
const base: ResolverVersion = {
  id: 'base', practitionerId: 'pro-1', validFrom: null, validUntil: null, createdAt: '2026-12-01',
  slots: [1, 2, 3, 4, 5].map(d => slot(d, '08:00', '12:00')),
};
// Versión acotada: 11/01 al 24/01, solo lunes 14–18 (no trabaja martes).
const bounded: ResolverVersion = {
  id: 'bounded', practitionerId: 'pro-1', validFrom: '2027-01-11', validUntil: '2027-01-24',
  slots: [slot(1, '14:00', '18:00')],
};
// Versión abierta desde el 01/03: martes 09–13.
const open: ResolverVersion = {
  id: 'open', practitionerId: 'pro-1', validFrom: '2027-03-01', validUntil: null,
  slots: [slot(2, '09:00', '13:00')],
};
const other: ResolverVersion = {
  id: 'other', practitionerId: 'pro-2', validFrom: '2027-01-01', validUntil: null,
  slots: [slot(1, '20:00', '21:00')],
};
const all = [base, bounded, open, other];
const hours = (date: string, versions = all) =>
  resolveAvailability(versions, 'pro-1', date).daySlots.map(s => `${s.from}-${s.to}`);

describe('resolutor de horarios por fecha', () => {
  test('sin versiones fechadas rige la base', () => {
    expect(pickVersionForDate([base], 'pro-1', '2027-01-04')?.id).toBe('base');
    expect(hours('2027-01-04', [base])).toEqual(['08:00-12:00']);
  });

  test('una versión futura no interviene antes de su fecha de inicio', () => {
    expect(pickVersionForDate(all, 'pro-1', '2027-01-10')?.id).toBe('base');
    expect(hours('2027-01-04')).toEqual(['08:00-12:00']);
  });

  test('el cambio aplica desde el inicio del día valid_from', () => {
    expect(pickVersionForDate(all, 'pro-1', '2027-01-11')?.id).toBe('bounded');
    expect(hours('2027-01-11')).toEqual(['14:00-18:00']);
  });

  test('valid_until es inclusivo y después vuelve a regir la base', () => {
    expect(pickVersionForDate(all, 'pro-1', '2027-01-24')?.id).toBe('bounded');
    expect(pickVersionForDate(all, 'pro-1', '2027-01-25')?.id).toBe('base');
    expect(hours('2027-01-25')).toEqual(['08:00-12:00']);
  });

  test('una versión terminada no interfiere', () => {
    expect(pickVersionForDate(all, 'pro-1', '2027-02-15')?.id).toBe('base');
  });

  test('una versión sin fecha de fin rige indefinidamente', () => {
    expect(pickVersionForDate(all, 'pro-1', '2027-03-01')?.id).toBe('open');
    expect(pickVersionForDate(all, 'pro-1', '2030-06-04')?.id).toBe('open');
    expect(hours('2027-03-02')).toEqual(['09:00-13:00']);
  });

  test('día que la versión vigente no trabaja: sin franjas, pero el horario sí está definido', () => {
    const tuesday = resolveAvailability(all, 'pro-1', '2027-01-12');
    expect(tuesday.version?.id).toBe('bounded');
    expect(tuesday.daySlots).toEqual([]);
    expect(tuesday.configured).toBe(true);
  });

  test('una versión fechada sin ninguna hora sigue contando como horario definido', () => {
    const empty: ResolverVersion = { ...bounded, slots: [] };
    expect(resolveAvailability([base, empty], 'pro-1', '2027-01-11').configured).toBe(true);
  });

  test('profesional sin horario cargado: no se restringe', () => {
    expect(resolveAvailability(all, 'pro-9', '2027-01-11')).toEqual({ version: null, daySlots: [], configured: false });
    const emptyBase: ResolverVersion = { ...base, slots: [] };
    expect(resolveAvailability([emptyBase], 'pro-1', '2027-01-04').configured).toBe(false);
  });

  test('las versiones de otro profesional no se mezclan', () => {
    expect(hours('2027-01-04')).not.toContain('20:00-21:00');
  });
});
