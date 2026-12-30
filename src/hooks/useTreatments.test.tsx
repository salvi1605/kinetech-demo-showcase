/// <reference types="bun" />
import React from 'react';
import { beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { act, create } from 'react-test-renderer';

let failTable: string | null = null;
let queries: { table: string; filters: string[] }[] = [];
const rows: Record<string, any[]> = {
  treatment_types: [{ id: 't1', name: 'RPG', default_duration_minutes: 30, color: null, is_active: true, max_concurrent: 2 }],
  practitioner_treatments: [{ practitioner_id: 'p1', treatment_type_id: 't1' }],
  practitioners: [{ id: 'p1', display_name: 'Ana Paz', color: null }, { id: 'p2', display_name: 'Luis Sosa', color: null }],
};

mock.module('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const query = { table, filters: [] as string[] };
      queries.push(query);
      const b: any = {
        select: () => b,
        eq: (col: string, val: any) => { query.filters.push(`${col}=${val}`); return b; },
        order: () => b,
        then: (resolve: any, reject: any) => Promise.resolve(
          failTable === table ? { data: null, error: { message: 'fallo' } } : { data: rows[table], error: null }
        ).then(resolve, reject),
      };
      return b;
    },
  },
}));
// El estado global no trae profesionales: es el caso de entrar directo a Tratamientos
const state = { currentClinicId: 'demo-clinic', practitioners: [] };
mock.module('@/contexts/AppContext', () => ({ runAutoNoAsistio: () => 0, useApp: () => ({ state }) }));
(globalThis as any).window ??= { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true };

const { useTreatments } = await import('./useTreatments');

async function load() {
  let result!: ReturnType<typeof useTreatments>;
  const Probe = () => { result = useTreatments(); return null; };
  await act(async () => { create(<Probe />); });
  return result;
}

beforeEach(() => {
  failTable = null;
  queries = [];
  spyOn(console, 'error').mockImplementation(() => {});
});

describe('profesionales de la clínica en Tratamientos', () => {
  test('entrando directo se cargan los profesionales activos de la clínica seleccionada', async () => {
    const r = await load();
    expect(r.clinicPractitioners.map(p => p.display_name)).toEqual(['Ana Paz', 'Luis Sosa']);
    expect(r.practitionersError).toBe(false);
    expect(queries.find(q => q.table === 'practitioners')?.filters).toEqual(['clinic_id=demo-clinic', 'is_active=true']);
    expect(queries.every(q => q.filters.includes('clinic_id=demo-clinic'))).toBe(true);
  });

  for (const table of ['practitioners', 'practitioner_treatments', 'treatment_types']) {
    test(`si falla la lectura de ${table}, informa el error en vez de una clínica sin profesionales`, async () => {
      failTable = table;
      const r = await load();
      expect(r.practitionersError).toBe(true);
      expect(r.loading).toBe(false);
    });
  }
});
