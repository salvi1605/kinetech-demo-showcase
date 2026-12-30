/// <reference types="bun" />
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import type { AvailabilityDay } from '@/components/practitioners/AvailabilityEditor';

type Op = { table: string; action: string; payload?: any; filters: string[] };
let ops: Op[] = [];
let baseRows: any[] = [];
let updatedRows: { id: string }[] = [];
let extendedRows: { from_time: string; to_time: string }[] = [];
let failSlotsInsert = false;
// Copiar horario: respuestas y fallos simulados por operación
let copyDb: ((op: Op) => any) | null = null;
let failOp: ((op: Op) => boolean) | null = null;
let idSeq = 0;

const builder = (table: string) => {
  const op: Op = { table, action: 'select', filters: [] };
  ops.push(op);
  const result = () => {
    if (failOp && failOp(op)) return { data: null, error: new Error('simulated failure') };
    if (copyDb) {
      const custom = copyDb(op);
      if (custom !== undefined) return { data: custom, error: null };
      if (op.action === 'insert' && Array.isArray(op.payload)) return { data: op.payload.map(() => ({ id: `new-${++idSeq}` })), error: null };
    }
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
    in: (col: string, vals: any[]) => { op.filters.push(`${col} in ${vals.join(',')}`); return b; },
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
  copyBaseSchedule,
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
  copyDb = null;
  failOp = null;
  idSeq = 0;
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

describe('copiar horario entre profesionales', () => {
  const srcSlots = [
    { weekday: 1, from_time: '08:00:00', to_time: '12:00:00', capacity: 3, slot_minutes: 30 },
    { weekday: 3, from_time: '14:00:00', to_time: '18:00:00', capacity: 2, slot_minutes: 30 },
  ];
  const has = (op: Op, f: string) => op.filters.includes(f);
  // Como la base real: un borrado devuelve las filas que borró; sin permiso devuelve [] y no da error
  let gone = new Set<string>();
  let deniedDelete: (op: Op) => boolean = () => false;
  beforeEach(() => { gone = new Set(); deniedDelete = () => false; });
  const idsIn = (op: Op) => (op.filters.find(f => f.startsWith('id in ')) ?? 'id in ').slice(6).split(',');
  const deletedNow = (op: Op) => {
    if (deniedDelete(op)) return [];
    const now = idsIn(op).filter(id => !gone.has(id));
    now.forEach(id => gone.add(id));
    return now.map(id => ({ id }));
  };
  /** Base simulada: `bases` = versión base por profesional; `sourceSlots` = franjas del origen. */
  const db = (opts: { sourceSlots?: any[]; bases?: Record<string, string> }) => (op: Op) => {
    const bases = opts.bases ?? { 'pro-b': 'base-b', 'pro-c': 'base-c' };
    if (op.table === 'availability_versions' && op.action === 'select') {
      if (has(op, 'practitioner_id=pro-src')) {
        return [{ id: 'base-src', practitioner_id: 'pro-src', availability_version_slots: opts.sourceSlots ?? srcSlots }];
      }
      const pro = Object.keys(bases).find(p => has(op, `practitioner_id=${p}`));
      return pro ? [{ id: bases[pro] }] : [];
    }
    if (op.table === 'availability_versions' && op.action === 'insert') return { id: `created-${op.payload.practitioner_id}` };
    if (op.action === 'delete') return deletedNow(op);
    if (op.action === 'select' && op.filters.some(f => f.startsWith('id in '))) return idsIn(op).filter(id => !gone.has(id)).map(id => ({ id }));
    if (op.table === 'practitioner_availability' && op.action === 'select') return [{ id: 'old-legacy-1' }, { id: 'old-legacy-2' }];
    if (op.table === 'availability_version_slots' && op.action === 'select') return [{ id: 'old-slot-1' }];
    return undefined;
  };
  const copy = (targetIds: string[]) => copyBaseSchedule({ clinicId: 'clinic-1', sourceId: 'pro-src', targetIds });
  const shape = (rows: any[]) => rows.map(r => `${r.weekday} ${r.from_time}-${r.to_time} c${r.capacity} m${r.slot_minutes}`);
  const inserts = (table: string) => ops.filter(o => o.table === table && o.action === 'insert');
  const deletes = (table: string) => ops.filter(o => o.table === table && o.action === 'delete');

  test('origen con horario: cada destino queda idéntico en la versión base y en practitioner_availability', async () => {
    copyDb = db({});
    const res = await copy(['pro-b', 'pro-c']);
    expect(res).toEqual([
      { practitionerId: 'pro-b', status: 'copied' },
      { practitionerId: 'pro-c', status: 'copied' },
    ]);

    const legacy = inserts('practitioner_availability');
    const slots = inserts('availability_version_slots');
    expect(legacy.map(o => o.payload[0].practitioner_id)).toEqual(['pro-b', 'pro-c']);
    expect(slots.map(o => o.payload[0].version_id)).toEqual(['base-b', 'base-c']);
    [...legacy, ...slots].forEach(o => expect(shape(o.payload)).toEqual(shape(srcSlots)));
    expect(legacy.every(o => o.payload.every((r: any) => r.clinic_id === 'clinic-1'))).toBe(true);

    // Reemplaza: borra solo las franjas anteriores del destino, por id y después de insertar las nuevas
    expect(deletes('practitioner_availability').map(o => o.filters)).toEqual([
      ['id in old-legacy-1,old-legacy-2'],
      ['id in old-legacy-1,old-legacy-2'],
    ]);
    expect(deletes('availability_version_slots').every(o => o.filters[0] === 'id in old-slot-1')).toBe(true);
    const firstDelete = ops.findIndex(o => o.action === 'delete');
    const firstSlotInsert = ops.findIndex(o => o.table === 'availability_version_slots' && o.action === 'insert');
    expect(firstSlotInsert).toBeLessThan(firstDelete);
  });

  test('origen sin horario: se bloquea y no se escribe nada en ningún destino', async () => {
    copyDb = db({ sourceSlots: [] });
    await expect(copy(['pro-b'])).rejects.toThrow('COPY_SOURCE_EMPTY');
    expect(ops.some(o => o.action !== 'select')).toBe(false);
  });

  test('el origen nunca es destino de sí mismo', async () => {
    copyDb = db({});
    await expect(copy(['pro-src'])).rejects.toThrow('COPY_NO_TARGETS');
    const res = await copy(['pro-src', 'pro-b', 'pro-b']);
    expect(res).toEqual([{ practitionerId: 'pro-b', status: 'copied' }]);
  });

  test('destino sin versión base: se crea y recibe las franjas', async () => {
    copyDb = db({ bases: {} });
    const res = await copy(['pro-b']);
    expect(res[0].status).toBe('copied');
    const created = inserts('availability_versions')[0];
    expect(created.payload).toMatchObject({ clinic_id: 'clinic-1', practitioner_id: 'pro-b', valid_from: null, valid_until: null });
    expect(inserts('availability_version_slots')[0].payload.every((r: any) => r.version_id === 'created-pro-b')).toBe(true);
  });

  test('las versiones fechadas no se leen ni se modifican', async () => {
    copyDb = db({});
    await copy(['pro-b', 'pro-c']);
    const versionOps = ops.filter(o => o.table === 'availability_versions');
    // Toda consulta de versiones filtra por la base; nunca se actualiza ni se borra una versión
    expect(versionOps.every(o => o.action === 'select' && has(o, 'valid_from is null'))).toBe(true);
    // Las franjas solo se tocan por id o dentro de la versión base del destino
    const slotOps = ops.filter(o => o.table === 'availability_version_slots');
    expect(slotOps.every(o =>
      o.action === 'insert'
        ? o.payload.every((r: any) => ['base-b', 'base-c'].includes(r.version_id))
        : o.filters.every(f => f.startsWith('id in old-slot') || ['version_id=base-b', 'version_id=base-c'].includes(f))
    )).toBe(true);
  });

  test('si falla un destino a mitad, queda como estaba y los demás se copian', async () => {
    copyDb = db({});
    // Falla al escribir las franjas de la versión base de pro-b, después de haber escrito practitioner_availability
    failOp = op => op.table === 'availability_version_slots' && op.action === 'insert' && op.payload[0].version_id === 'base-b';
    const res = await copy(['pro-b', 'pro-c']);
    expect(res).toEqual([
      { practitionerId: 'pro-b', status: 'failed' },
      { practitionerId: 'pro-c', status: 'copied' },
    ]);
    // pro-b: se quitan las franjas nuevas ya insertadas y no se borra ninguna de las anteriores
    const legacyDeletes = deletes('practitioner_availability').map(o => o.filters[0]);
    expect(legacyDeletes[0]).toBe('id in new-1,new-2');
    expect(legacyDeletes.filter(f => f.includes('old-legacy'))).toHaveLength(1); // solo pro-c
  });

  test('si tampoco se puede deshacer, el destino se informa como «requiere revisión»', async () => {
    copyDb = db({});
    failOp = op =>
      (op.table === 'availability_version_slots' && op.action === 'insert') ||
      (op.table === 'practitioner_availability' && op.action === 'delete');
    expect(await copy(['pro-b'])).toEqual([{ practitionerId: 'pro-b', status: 'needs_review' }]);
  });

  test('si la base no borra las franjas anteriores y no da error, no se informa como copiado', async () => {
    for (const table of ['practitioner_availability', 'availability_version_slots']) {
      ops = [];
      gone = new Set();
      copyDb = db({});
      deniedDelete = op => op.table === table;
      expect(await copy(['pro-b'])).toEqual([{ practitionerId: 'pro-b', status: 'needs_review' }]);
    }
  });

  test('un borrado parcial tampoco cuenta como copiado', async () => {
    const base = db({});
    copyDb = op => {
      if (op.table === 'practitioner_availability' && op.action === 'delete') {
        gone.add('old-legacy-1');
        return idsIn(op).includes('old-legacy-1') ? [{ id: 'old-legacy-1' }] : [];
      }
      return base(op);
    };
    expect(await copy(['pro-b'])).toEqual([{ practitionerId: 'pro-b', status: 'needs_review' }]);
  });

  test('si el primer intento de limpieza falla a medias, el reintento la completa y queda copiado', async () => {
    copyDb = db({});
    let failures = 0;
    failOp = op => op.table === 'availability_version_slots' && op.action === 'delete' && failures++ === 0;
    expect(await copy(['pro-b'])).toEqual([{ practitionerId: 'pro-b', status: 'copied' }]);
    expect([...gone].sort()).toEqual(['old-legacy-1', 'old-legacy-2', 'old-slot-1']);
  });

  test('si no se confirman todas las franjas nuevas, se quitan y el horario anterior queda intacto', async () => {
    const base = db({});
    copyDb = op => (op.table === 'practitioner_availability' && op.action === 'insert' ? [{ id: 'new-only-one' }] : base(op));
    expect(await copy(['pro-b'])).toEqual([{ practitionerId: 'pro-b', status: 'failed' }]);
    expect([...gone]).toEqual(['new-only-one']);
  });

  test('si al deshacer la base no borra las franjas nuevas, queda «requiere revisión»', async () => {
    copyDb = db({});
    failOp = op => op.table === 'availability_version_slots' && op.action === 'insert';
    deniedDelete = op => op.table === 'practitioner_availability';
    expect(await copy(['pro-b'])).toEqual([{ practitionerId: 'pro-b', status: 'needs_review' }]);
  });
});
