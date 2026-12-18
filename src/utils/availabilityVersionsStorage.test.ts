/// <reference types="bun" />
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import type { AvailabilityDay } from '@/components/practitioners/AvailabilityEditor';

type Op = { table: string; action: string; payload?: any; filters: string[] };
let ops: Op[] = [];
let baseRows: any[] = [];
let updatedRows: { id: string }[] = [];
let extendedRows: { from_time: string; to_time: string }[] = [];
let failSlotsInsert = false;

const builder = (table: string) => {
  const op: Op = { table, action: 'select', filters: [] };
  ops.push(op);
  const result = () => {
    if (table === 'availability_versions' && op.action === 'select') return { data: baseRows, error: null };
    if (table === 'availability_versions' && op.action === 'insert') return { data: { id: 'new-version' }, error: null };
    if (table === 'availability_versions' && op.action === 'update') return { data: updatedRows, error: null };
    if (table === 'schedule_exceptions' && op.action === 'select') return { data: extendedRows, error: null };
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

const {
  saveCurrentTemplate,
  createScheduledVersion,
  deleteScheduledVersion,
  updateScheduledVersion,
  setScheduledVersionEnd,
} = await import('./availabilityVersionsStorage');
const { checkPractitionerAvailability } = await import('./appointments/checkPractitionerAvailability');

const days: AvailabilityDay[] = [
  { day: 'lun', active: true, capacity: 3, slots: [{ from: '08:00', to: '12:00' }, { from: '14:00', to: '18:00' }] },
  { day: 'mar', active: false, capacity: 2, slots: [] },
];
const slim = (rows: any[]) => rows.map(r => `${r.weekday} ${r.from_time}-${r.to_time} c${r.capacity} m${r.slot_minutes}`);

beforeEach(() => {
  ops = [];
  baseRows = [{ id: 'base-1' }];
  updatedRows = [{ id: 'v-9' }];
  extendedRows = [];
  failSlotsInsert = false;
});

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

describe('editar un cambio programado', () => {
  const input = { id: 'v-9', clinicId: 'clinic-1', validFrom: '2027-02-01', validUntil: '2027-02-28', days };

  test('actualiza solo ese cambio: ni la plantilla actual ni la versión base', async () => {
    await updateScheduledVersion(input);
    expect(ops.some(o => o.table === 'practitioner_availability')).toBe(false);
    const upd = ops.find(o => o.table === 'availability_versions' && o.action === 'update')!;
    expect(upd.filters).toEqual(['id=v-9', 'clinic_id=clinic-1', 'valid_from not is null']);
    expect(upd.payload).toMatchObject({ valid_from: '2027-02-01', valid_until: '2027-02-28' });
    const slotOps = ops.filter(o => o.table === 'availability_version_slots');
    expect(slotOps.every(o => o.filters.includes('version_id=v-9') || o.payload?.every((r: any) => r.version_id === 'v-9'))).toBe(true);
  });

  test('si no se actualizó ninguna fila (p. ej. es la versión base), no toca ninguna franja', async () => {
    updatedRows = [];
    await expect(updateScheduledVersion(input)).rejects.toThrow('No se encontró el cambio programado');
    expect(ops.some(o => o.table === 'availability_version_slots')).toBe(false);
  });

  test('poner fecha de fin a un horario ya iniciado solo cambia valid_until', async () => {
    await setScheduledVersionEnd({ id: 'v-9', clinicId: 'clinic-1', validUntil: '2027-01-09' });
    const upd = ops.find(o => o.table === 'availability_versions' && o.action === 'update')!;
    expect(upd.filters).toEqual(['id=v-9', 'clinic_id=clinic-1', 'valid_from not is null']);
    expect(upd.payload.valid_until).toBe('2027-01-09');
    expect('valid_from' in upd.payload).toBe(false);
    expect(ops.some(o => o.table === 'availability_version_slots' || o.table === 'practitioner_availability')).toBe(false);
  });
});

describe('validación de horario al editar un turno (lee el resolutor)', () => {
  const slot = (weekday: number, from: string, to: string) => ({ weekday, from_time: `${from}:00`, to_time: `${to}:00`, capacity: 2, slot_minutes: 30 });
  const version = (id: string, validFrom: string | null, validUntil: string | null, slots: any[]) => ({
    id, practitioner_id: 'pro-1', valid_from: validFrom, valid_until: validUntil, created_at: '2026-01-01', availability_version_slots: slots,
  });
  // Base: lunes 08:00–12:00. Cambio desde 2027-02-01 sin fin: lunes 14:00–18:00. 2027-02-01 y 2027-01-25 son lunes.
  const base = version('base-1', null, null, [slot(1, '08:00', '12:00')]);
  const dated = version('v-2', '2027-02-01', null, [slot(1, '14:00', '18:00')]);
  const check = (date: string, startTime: string) =>
    checkPractitionerAvailability({ clinicId: 'clinic-1', practitionerId: 'pro-1', date, startTime });

  test('antes del cambio rige la base; desde valid_from rige la versión fechada', async () => {
    baseRows = [base, dated];
    expect((await check('2027-01-25', '09:00')).available).toBe(true);
    expect((await check('2027-02-01', '09:00')).available).toBe(false);
    expect((await check('2027-02-01', '15:00')).available).toBe(true);
    expect(ops.some(o => o.table === 'practitioner_availability')).toBe(false);
  });

  test('una versión fechada sin horas bloquea en su rango', async () => {
    baseRows = [base, version('v-3', '2027-02-01', null, [])];
    const res = await check('2027-02-01', '09:00');
    expect(res.available).toBe(false);
    expect(res.hasAvailabilityConfigured).toBe(true);
  });

  test('un profesional sin ningún horario cargado no se restringe', async () => {
    baseRows = [];
    expect((await check('2027-02-01', '09:00')).available).toBe(true);
    baseRows = [version('base-1', null, null, [])];
    expect((await check('2027-02-01', '09:00')).available).toBe(true);
  });

  test('el horario especial de esa fecha gana sobre la versión vigente', async () => {
    baseRows = [base, version('v-3', '2027-02-01', null, [])];
    extendedRows = [{ from_time: '09:00:00', to_time: '11:00:00' }];
    expect((await check('2027-02-01', '09:30')).available).toBe(true);
    expect((await check('2027-02-01', '12:00')).available).toBe(false);
  });
});
