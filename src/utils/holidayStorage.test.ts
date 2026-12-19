/// <reference types="bun" />
import { beforeEach, describe, expect, mock, test } from 'bun:test';

type Op = { table: string; action: string; payload?: any; filters: string[]; returning: boolean };
let ops: Op[] = [];
let respond: (op: Op) => { data: any; error: any } = () => ({ data: [{ id: 'f1' }], error: null });

mock.module('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const op: Op = { table, action: 'select', filters: [], returning: false };
      ops.push(op);
      const b: any = {
        select: () => { op.returning = true; return b; },
        update: (payload: any) => { op.action = 'update'; op.payload = payload; return b; },
        delete: () => { op.action = 'delete'; return b; },
        eq: (col: string, val: any) => { op.filters.push(`${col}=${val}`); return b; },
        then: (resolve: any, reject: any) => Promise.resolve(respond(op)).then(resolve, reject),
      };
      return b;
    },
  },
}));

const { NO_PERMISSION_OVER_HOLIDAY, deleteHoliday, updateHoliday } = await import('./holidayStorage');

beforeEach(() => {
  ops = [];
  respond = () => ({ data: [{ id: 'f1' }], error: null });
});

describe('editar un feriado', () => {
  test('cambia solo ese feriado y pide las filas afectadas', async () => {
    await updateHoliday('f1', { name: 'Año Nuevo', date: '2027-01-01' });
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ table: 'holiday_calendar', action: 'update', payload: { name: 'Año Nuevo', date: '2027-01-01' }, returning: true });
    expect(ops[0].filters).toEqual(['id=f1']);
  });

  test('si la base no cambió ninguna fila (feriado global o sin permiso), falla en vez de mostrar éxito', async () => {
    respond = () => ({ data: [], error: null });
    await expect(updateHoliday('global', { name: 'x', date: '2027-01-01' })).rejects.toThrow(NO_PERMISSION_OVER_HOLIDAY);
  });

  test('un error de la base se propaga', async () => {
    respond = () => ({ data: null, error: new Error('fallo de red') });
    await expect(updateHoliday('f1', { name: 'x', date: '2027-01-01' })).rejects.toThrow('fallo de red');
  });
});

describe('borrar un feriado', () => {
  test('borra solo ese feriado y pide las filas afectadas', async () => {
    await deleteHoliday('f1');
    expect(ops[0]).toMatchObject({ table: 'holiday_calendar', action: 'delete', returning: true });
    expect(ops[0].filters).toEqual(['id=f1']);
  });

  test('si la base no borró ninguna fila (feriado global o sin permiso), falla en vez de mostrar éxito', async () => {
    respond = () => ({ data: [], error: null });
    await expect(deleteHoliday('global')).rejects.toThrow(NO_PERMISSION_OVER_HOLIDAY);
  });
});
