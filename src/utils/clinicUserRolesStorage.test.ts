/// <reference types="bun" />
import { beforeEach, describe, expect, mock, test } from 'bun:test';

type Op = { table: string; action: string; payload?: any; filters: string[]; returning: boolean };
let ops: Op[] = [];
let respond: (op: Op) => { data: any; error: any } = () => ({ data: [{ id: 'r1' }], error: null });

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

const { NO_PERMISSION_OVER_USER, removeUserFromClinic, setClinicUserActive } = await import('./clinicUserRolesStorage');

beforeEach(() => {
  ops = [];
  respond = () => ({ data: [{ id: 'r1' }], error: null });
});

describe('activar o desactivar a un usuario en la clínica', () => {
  test('cambia solo los roles de ese usuario en esa clínica y pide las filas afectadas', async () => {
    await setClinicUserActive('clinica-1', 'usuario-1', false);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ table: 'user_roles', action: 'update', payload: { active: false }, returning: true });
    expect(ops[0].filters.sort()).toEqual(['clinic_id=clinica-1', 'user_id=usuario-1']);
  });

  test('si la base no cambió ninguna fila (rechazo por permisos), falla en vez de mostrar éxito', async () => {
    respond = () => ({ data: [], error: null });
    await expect(setClinicUserActive('clinica-1', 'dueño', false)).rejects.toThrow(NO_PERMISSION_OVER_USER);
  });

  test('un error de la base se propaga', async () => {
    respond = () => ({ data: null, error: new Error('fallo de red') });
    await expect(setClinicUserActive('clinica-1', 'usuario-1', true)).rejects.toThrow('fallo de red');
  });
});

describe('quitar a un usuario de la clínica', () => {
  test('borra solo los roles de ese usuario en esa clínica y pide las filas afectadas', async () => {
    await removeUserFromClinic('clinica-1', 'usuario-1');
    expect(ops[0]).toMatchObject({ table: 'user_roles', action: 'delete', returning: true });
    expect(ops[0].filters.sort()).toEqual(['clinic_id=clinica-1', 'user_id=usuario-1']);
  });

  test('si la base no borró ninguna fila (rechazo por permisos), falla en vez de mostrar éxito', async () => {
    respond = () => ({ data: [], error: null });
    await expect(removeUserFromClinic('clinica-1', 'super-admin')).rejects.toThrow(NO_PERMISSION_OVER_USER);
  });
});
