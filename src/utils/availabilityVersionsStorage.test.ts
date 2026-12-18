/// <reference types="bun" />
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import type { AvailabilityDay } from '@/components/practitioners/AvailabilityEditor';

type Op = { table: string; action: string; payload?: any; filters: string[] };
let ops: Op[] = [];
let baseRows: { id: string }[] = [];
let failSlotsInsert = false;

const builder = (table: string) => {
  const op: Op = { table, action: 'select', filters: [] };
  ops.push(op);
  const result = () => {
    if (table === 'availability_versions' && op.action === 'select') return { data: baseRows, error: null };
    if (table === 'availability_versions' && op.action === 'insert') return { data: { id: 'new-version' }, error: null };
    if (table === 'availability_version_slots' && op.action === 'insert' && failSlotsInsert) {
      return { data: null, error: new Error('slots failed') };
    }
    return { data: null, error: null };
  };
  const b: any = {
    select: () => b,
    insert: (payload: any) => { op.action = 'insert'; op.payload = payload; return b; },
    update: (payload: any) => { op.action = 'update'; op.payload = payload; return b; },
    delete: () => { op.action = 'delete'; return b; },
    eq: (col: string, val: any) => { op.filters.push(`${col}=${val}`); return b; },
    is: (col: string, val: any) => { op.filters.push(`${col} is ${val}`); return b; },
    not: (col: string, o: string, val: any) => { op.filters.push(`${col} not ${o} ${val}`); return b; },
    order: () => b,
    limit: () => b,
    single: () => Promise.resolve(result()),
    then: (resolve: any, reject: any) => Promise.resolve(result()).then(resolve, reject),
  };
  return b;
};
mock.module('@/integrations/supabase/client', () => ({ supabase: { from: (t: string) => builder(t) } }));

const { saveCurrentTemplate, createScheduledVersion, deleteScheduledVersion } = await import('./availabilityVersionsStorage');

const days: AvailabilityDay[] = [
  { day: 'lun', active: true, capacity: 3, slots: [{ from: '08:00', to: '12:00' }, { from: '14:00', to: '18:00' }] },
  { day: 'mar', active: false, capacity: 2, slots: [] },
];
const slim = (rows: any[]) => rows.map(r => `${r.weekday} ${r.from_time}-${r.to_time} c${r.capacity} m${r.slot_minutes}`);

beforeEach(() => { ops = []; baseRows = [{ id: 'base-1' }]; failSlotsInsert = false; });

describe('guardar la plantilla actual', () => {
  test('escribe practitioner_availability y deja la versión base con franjas idénticas', async () => {
    const res = await saveCurrentTemplate('clinic-1', 'pro-1', days);
    expect(res.baseSynced).toBe(true);

    const current = ops.find(o => o.table === 'practitioner_availability' && o.action === 'insert')!;
    const baseSlots = ops.find(o => o.table === 'availability_version_slots' && o.action === 'insert')!;
    expect(slim(baseSlots.payload)).toEqual(slim(current.payload));
    expect(baseSlots.payload.every((r: any) => r.version_id === 'base-1')).toBe(true);

    const lookup = ops.find(o => o.table === 'availability_versions' && o.action === 'select')!;
    expect(lookup.filters).toContain('valid_from is null');
    expect(lookup.filters).toContain('practitioner_id=pro-1');
    // No crea ni modifica versiones: solo reemplaza las franjas de la base
    expect(ops.some(o => o.table === 'availability_versions' && o.action !== 'select')).toBe(false);
  });

  test('crea la versión base si el profesional todavía no tiene', async () => {
    baseRows = [];
    await saveCurrentTemplate('clinic-1', 'pro-1', days);
    const created = ops.find(o => o.table === 'availability_versions' && o.action === 'insert')!;
    expect(created.payload).toMatchObject({ clinic_id: 'clinic-1', practitioner_id: 'pro-1', valid_from: null, valid_until: null });
  });

  test('si falla la sincronización, la plantilla queda guardada y se avisa', async () => {
    failSlotsInsert = true;
    const res = await saveCurrentTemplate('clinic-1', 'pro-1', days);
    expect(res.baseSynced).toBe(false);
  });
});

describe('cambios programados', () => {
  test('crear no toca la plantilla actual ni la versión base', async () => {
    await createScheduledVersion({ clinicId: 'clinic-1', practitionerId: 'pro-1', validFrom: '2027-02-01', validUntil: null, days });
    expect(ops.some(o => o.table === 'practitioner_availability')).toBe(false);
    const created = ops.find(o => o.table === 'availability_versions' && o.action === 'insert')!;
    expect(created.payload).toMatchObject({ valid_from: '2027-02-01', valid_until: null });
    const slots = ops.find(o => o.table === 'availability_version_slots' && o.action === 'insert')!;
    expect(slots.payload.every((r: any) => r.version_id === 'new-version')).toBe(true);
  });

  test('si fallan las franjas, no queda una versión a medias', async () => {
    failSlotsInsert = true;
    await expect(
      createScheduledVersion({ clinicId: 'clinic-1', practitionerId: 'pro-1', validFrom: '2027-02-01', validUntil: null, days })
    ).rejects.toThrow('slots failed');
    const rollback = ops.find(o => o.table === 'availability_versions' && o.action === 'delete')!;
    expect(rollback.filters).toContain('id=new-version');
  });

  test('borrar nunca puede alcanzar a la versión base ni a otra clínica', async () => {
    await deleteScheduledVersion('v-9', 'clinic-1');
    const del = ops.find(o => o.table === 'availability_versions' && o.action === 'delete')!;
    expect(del.filters).toEqual(['id=v-9', 'clinic_id=clinic-1', 'valid_from not is null']);
  });
});
