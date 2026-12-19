/// <reference types="bun" />
import { beforeEach, describe, expect, mock, test } from 'bun:test';

type Op = { table: string; action: string; payload?: any; filters: string[] };
let ops: Op[] = [];
let respond: (op: Op) => { data: any; error: any } = () => ({ data: null, error: null });

const builder = (table: string) => {
  const op: Op = { table, action: 'select', filters: [] };
  ops.push(op);
  const b: any = {
    select: () => b,
    insert: (payload: any) => { op.action = 'insert'; op.payload = payload; return b; },
    update: (payload: any) => { op.action = 'update'; op.payload = payload; return b; },
    delete: () => { op.action = 'delete'; return b; },
    eq: (col: string, val: any) => { op.filters.push(`${col}=${val}`); return b; },
    in: (col: string, vals: any[]) => { op.filters.push(`${col} in ${vals.join(',')}`); return b; },
    order: (col: string) => { op.filters.push(`order ${col}`); return b; },
    then: (resolve: any, reject: any) => Promise.resolve(respond(op)).then(resolve, reject),
  };
  return b;
};
mock.module('@/integrations/supabase/client', () => ({ supabase: { from: (t: string) => builder(t) } }));

const {
  WaitlistDuplicateError,
  WaitlistEntryNotActiveError,
  createWaitlistEntry,
  fetchWaitlistEntries,
  removeWaitlistEntry,
  updateWaitlistEntry,
} = await import('./waitlistStorage');

const row = (id: string, queue_order: number, extra: Record<string, any> = {}) => ({
  id, clinic_id: 'c1', patient_id: `p-${id}`, practitioner_id: 'pr-1', treatment_type_id: null,
  preferred_weekdays: null, preferred_from_time: null, preferred_to_time: null, notes: null,
  status: 'waiting', queue_order, silence_count: 0, created_at: '2026-12-01T10:00:00Z',
  patient: { full_name: `Paciente ${id}`, email: 'p@example.com' }, treatment: null, ...extra,
});

const input = {
  clinicId: 'c1', patientId: 'p1', practitionerId: 'pr-1', createdBy: 'u1',
  treatmentTypeId: null, preferredWeekdays: [3, 1], preferredFromTime: '09:00', preferredToTime: '12:00', notes: '  llamar tarde  ',
};

beforeEach(() => {
  ops = [];
  respond = () => ({ data: null, error: null });
});

describe('leer la lista', () => {
  test('consulta solo la clínica, el profesional y los estados activos, y devuelve la cola ordenada', async () => {
    respond = () => ({ data: [row('b', 20), row('a', 10, { status: 'offered', patient: { full_name: 'Sin Correo', email: '  ' }, preferred_from_time: '09:00:00', treatment: { name: 'ATM' } })], error: null });
    const list = await fetchWaitlistEntries('c1', 'pr-1');
    expect(ops[0].table).toBe('waitlist_entries');
    expect(ops[0].filters).toEqual(['clinic_id=c1', 'practitioner_id=pr-1', 'status in waiting,offered', 'order queue_order']);
    expect(list.map(e => e.id)).toEqual(['a', 'b']);
    expect(list[0].patientEmail).toBeNull();
    expect(list[0].preferredFromTime).toBe('09:00');
    expect(list[0].treatmentName).toBe('ATM');
    expect(list[1].patientEmail).toBe('p@example.com');
  });
});

describe('anotar', () => {
  test('inserta con clínica, paciente, profesional y created_by; normaliza días y notas; no fija estado ni orden', async () => {
    await createWaitlistEntry(input);
    expect(ops).toHaveLength(1);
    expect(ops[0].action).toBe('insert');
    expect(ops[0].payload).toEqual({
      clinic_id: 'c1', patient_id: 'p1', practitioner_id: 'pr-1', created_by: 'u1',
      treatment_type_id: null, preferred_weekdays: [1, 3], preferred_from_time: '09:00', preferred_to_time: '12:00', notes: 'llamar tarde',
    });
  });

  test('el duplicado de la base se convierte en un error claro', async () => {
    respond = () => ({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "uq_waitlist_entries_active"' } });
    let caught: any;
    try { await createWaitlistEntry(input); } catch (err) { caught = err; }
    expect(caught).toBeInstanceOf(WaitlistDuplicateError);
    expect(caught.message).toBe('Este paciente ya está en la lista de espera de este profesional.');
  });

  test('otro error de la base no se disfraza de duplicado', async () => {
    const dbError = { code: '42501', message: 'row-level security' };
    respond = () => ({ data: null, error: dbError });
    let caught: any;
    try { await createWaitlistEntry(input); } catch (err) { caught = err; }
    expect(caught).toBe(dbError);
  });
});

describe('retirar y editar', () => {
  test('retirar cambia el estado a removed y nunca borra la fila', async () => {
    respond = () => ({ data: [{ id: 'e1' }], error: null });
    await removeWaitlistEntry('e1', 'c1');
    expect(ops.every(o => o.action !== 'delete')).toBe(true);
    expect(ops[0].action).toBe('update');
    expect(ops[0].payload).toEqual({ status: 'removed' });
    expect(ops[0].filters).toEqual(['id=e1', 'clinic_id=c1', 'status in waiting,offered']);
  });

  test('retirar una anotación que ya no está activa avisa en vez de aparentar éxito', async () => {
    respond = () => ({ data: [], error: null });
    let caught: any;
    try { await removeWaitlistEntry('e1', 'c1'); } catch (err) { caught = err; }
    expect(caught).toBeInstanceOf(WaitlistEntryNotActiveError);
  });

  test('editar solo toca preferencia y notas, dentro de la clínica y en anotaciones activas', async () => {
    respond = () => ({ data: [{ id: 'e1' }], error: null });
    await updateWaitlistEntry('e1', 'c1', { treatmentTypeId: 't1', preferredWeekdays: [], preferredFromTime: null, preferredToTime: '18:00:00', notes: '' });
    expect(ops[0].action).toBe('update');
    expect(ops[0].payload).toEqual({ treatment_type_id: 't1', preferred_weekdays: null, preferred_from_time: null, preferred_to_time: '18:00', notes: null });
    expect(ops[0].filters).toEqual(['id=e1', 'clinic_id=c1', 'status in waiting,offered']);
  });
});
