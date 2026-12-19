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
    gte: (col: string, val: any) => { op.filters.push(`${col}>=${val}`); return b; },
    lt: (col: string, val: any) => { op.filters.push(`${col}<${val}`); return b; },
    range: (from: number, to: number) => { op.filters.push(`range ${from}-${to}`); return b; },
    then: (resolve: any, reject: any) => Promise.resolve(respond(op)).then(resolve, reject),
  };
  return b;
};
type Call = { kind: 'rpc' | 'fn'; name: string; args: any };
let calls: Call[] = [];
let rpcRespond: (name: string, args: any) => { data: any; error: any } = () => ({ data: null, error: null });
let fnRespond: (name: string, args: any) => { data: any; error: any } = () => ({ data: { success: true }, error: null });
mock.module('@/integrations/supabase/client', () => ({
  supabase: {
    from: (t: string) => builder(t),
    rpc: (name: string, args: any) => { calls.push({ kind: 'rpc', name, args }); return Promise.resolve(rpcRespond(name, args)); },
    functions: {
      invoke: (name: string, opts: any) => { calls.push({ kind: 'fn', name, args: opts?.body }); return Promise.resolve(fnRespond(name, opts?.body)); },
    },
  },
}));

const {
  WaitlistDuplicateError,
  WaitlistEntryNotActiveError,
  createWaitlistEntry,
  fetchWaitlistEntries,
  removeWaitlistEntry,
  updateWaitlistEntry,
  WaitlistOfferError,
  confirmWaitlistOffer,
  expireWaitlistOffers,
  offerWaitlistSlot,
  resolveWaitlistOffer,
  fetchWaitingCounts,
  fetchWaitlistOffersForReport,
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
  calls = [];
  rpcRespond = () => ({ data: null, error: null });
  fnRespond = () => ({ data: { success: true }, error: null });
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

describe('privacidad del profesional en su propia lista', () => {
  const own = { entry_id: 'b', full_name: 'Bruno Paz', email: 'bruno@example.com', contact_auth_email: true };

  test('si todas las filas traen ficha (recepción, administración), no se consulta nada más', async () => {
    respond = () => ({ data: [row('a', 10)], error: null });
    await fetchWaitlistEntries('c1', 'pr-1');
    expect(calls).toEqual([]);
  });

  test('una fila sin ficha se completa con los datos de su propia lista, pedidos por clínica y profesional', async () => {
    respond = () => ({ data: [row('a', 10), row('b', 20, { patient: null })], error: null });
    rpcRespond = () => ({ data: [own], error: null });
    const [a, b] = await fetchWaitlistEntries('c1', 'pr-1');
    expect(calls).toEqual([{ kind: 'rpc', name: 'waitlist_entry_patients', args: { p_clinic_id: 'c1', p_practitioner_id: 'pr-1' } }]);
    expect(a.patientName).toBe('Paciente A');
    expect(b.patientVisible).toBe(true);
    expect(b.patientName).toBe('Bruno Paz');
    expect(b.patientEmail).toBe('bruno@example.com');
    expect(b.patientEmailConsent).toBe(true);
  });

  test('lo que la base no devuelve sigue oculto y sin poder ofrecerse', async () => {
    respond = () => ({ data: [row('b', 10, { patient: null }), row('z', 20, { patient: null })], error: null });
    rpcRespond = () => ({ data: [own], error: null });
    const [, z] = await fetchWaitlistEntries('c1', 'pr-1');
    expect(z.patientVisible).toBe(false);
    expect(z.patientName).toBe('Paciente');
    expect(z.patientEmail).toBeNull();
  });

  test('si la consulta falla, la lista carga igual y la fila queda oculta', async () => {
    respond = () => ({ data: [row('b', 10, { patient: null })], error: null });
    rpcRespond = () => ({ data: null, error: new Error('boom') });
    const [b] = await fetchWaitlistEntries('c1', 'pr-1');
    expect(b.patientVisible).toBe(false);
    expect(b.patientName).toBe('Paciente');
  });
});

describe('oferta pendiente en la lista', () => {
  test('la anotación ofrecida trae su oferta pendiente, la autorización de email y si la ficha es visible', async () => {
    respond = () => ({
      data: [
        row('a', 10, {
          status: 'offered',
          patient: { full_name: 'Ana Ruiz', email: 'ana@example.com', contact_auth_email: true },
          offers: [
            { id: 'o-old', status: 'expired', slot_date: '2026-12-20', slot_start_time: '09:00:00', slot_duration_minutes: 30, expires_at: '2026-12-19T12:00:00Z', offered_at: '2026-12-19T10:00:00Z' },
            { id: 'o-1', status: 'pending', slot_date: '2026-12-21', slot_start_time: '10:00:00', slot_duration_minutes: 30, treatment_type_id: 't1', treatment: { name: 'ATM' }, expires_at: '2026-12-19T15:30:00Z', offered_at: '2026-12-19T13:30:00Z' },
          ],
        }),
        row('b', 20, { patient: null }),
      ],
      error: null,
    });
    const [offered, hidden] = await fetchWaitlistEntries('c1', 'pr-1');
    expect(offered.pendingOffer).toEqual({
      id: 'o-1', slotDate: '2026-12-21', slotStartTime: '10:00', slotDurationMinutes: 30,
      treatmentTypeId: 't1', treatmentName: 'ATM', offeredAt: '2026-12-19T13:30:00Z', expiresAt: '2026-12-19T15:30:00Z',
    });
    expect(offered.patientEmailConsent).toBe(true);
    expect(offered.patientVisible).toBe(true);
    expect(hidden.pendingOffer).toBeNull();
    expect(hidden.patientVisible).toBe(false);
    expect(hidden.patientEmailConsent).toBe(false);
  });
});

describe('ofrecer', () => {
  const values = { entryId: 'e1', date: '2026-12-21', startTime: '10:00', durationMinutes: 30, treatmentTypeId: 't1' };

  test('crea la oferta en el servidor y envía el correo solo con el id de la oferta', async () => {
    rpcRespond = () => ({ data: { success: true, offer_id: 'o-1', expires_at: '2026-12-19T15:30:00Z' }, error: null });
    const result = await offerWaitlistSlot(values);
    expect(result).toEqual({ offerId: 'o-1', expiresAt: '2026-12-19T15:30:00Z' });
    expect(calls).toEqual([
      { kind: 'rpc', name: 'waitlist_create_offer', args: { p_entry_id: 'e1', p_slot_date: '2026-12-21', p_slot_start_time: '10:00', p_slot_duration_minutes: 30, p_treatment_type_id: 't1' } },
      { kind: 'fn', name: 'send-waitlist-offer', args: { offerId: 'o-1' } },
    ]);
  });

  test('si la oferta no se puede crear no se envía ningún correo', async () => {
    rpcRespond = () => ({ data: { success: false, error_code: 'ENTRY_NOT_WAITING', error_message: 'Esta anotación ya no está en espera. Actualiza la lista.' }, error: null });
    let caught: any;
    try { await offerWaitlistSlot(values); } catch (err) { caught = err; }
    expect(caught).toBeInstanceOf(WaitlistOfferError);
    expect(caught.code).toBe('ENTRY_NOT_WAITING');
    expect(calls.filter(c => c.kind === 'fn')).toHaveLength(0);
  });

  test('si el correo falla, la oferta se cancela y el error lo dice', async () => {
    rpcRespond = name => name === 'waitlist_create_offer'
      ? { data: { success: true, offer_id: 'o-1', expires_at: 'x' }, error: null }
      : { data: { success: true }, error: null };
    fnRespond = () => ({ data: null, error: { context: { json: async () => ({ success: false, error: 'No se pudo enviar el correo de la oferta.' }) } } });
    let caught: any;
    try { await offerWaitlistSlot(values); } catch (err) { caught = err; }
    expect(caught).toBeInstanceOf(WaitlistOfferError);
    expect(caught.code).toBe('EMAIL_FAILED');
    expect(caught.message).toBe('No se pudo enviar el correo de la oferta. La oferta no quedó vigente y el paciente sigue en espera.');
    expect(calls[2]).toEqual({ kind: 'rpc', name: 'waitlist_resolve_offer', args: { p_offer_id: 'o-1', p_action: 'cancelled' } });
  });

  test('un paciente dado de baja de los correos también deja la oferta cancelada', async () => {
    rpcRespond = name => name === 'waitlist_create_offer'
      ? { data: { success: true, offer_id: 'o-1', expires_at: 'x' }, error: null }
      : { data: { success: true }, error: null };
    fnRespond = () => ({ data: { success: false, error: 'Este paciente ya no recibe correos.' }, error: null });
    let caught: any;
    try { await offerWaitlistSlot(values); } catch (err) { caught = err; }
    expect(caught.message).toContain('Este paciente ya no recibe correos.');
    expect(calls.some(c => c.name === 'waitlist_resolve_offer' && c.args.p_action === 'cancelled')).toBe(true);
  });
});

describe('confirmar, rechazar, cancelar y caducar', () => {
  test('confirmar devuelve el turno creado', async () => {
    rpcRespond = () => ({ data: { success: true, appointment_id: 'ap-1' }, error: null });
    expect(await confirmWaitlistOffer('o-1')).toEqual({ appointmentId: 'ap-1' });
    expect(calls[0]).toEqual({ kind: 'rpc', name: 'waitlist_confirm_offer', args: { p_offer_id: 'o-1' } });
  });

  test('si el hueco ya se ocupó, confirmar lanza el error de la validación', async () => {
    rpcRespond = () => ({ data: { success: false, error_code: 'SLOT_FULL', error_message: 'Se alcanzó el límite de pacientes simultáneos para este profesional en este horario' }, error: null });
    let caught: any;
    try { await confirmWaitlistOffer('o-1'); } catch (err) { caught = err; }
    expect(caught).toBeInstanceOf(WaitlistOfferError);
    expect(caught.code).toBe('SLOT_FULL');
    expect(caught.message).toBe('Se alcanzó el límite de pacientes simultáneos para este profesional en este horario');
  });

  test('rechazar y cancelar envían la acción correspondiente', async () => {
    rpcRespond = () => ({ data: { success: true }, error: null });
    await resolveWaitlistOffer('o-1', 'rejected');
    await resolveWaitlistOffer('o-2', 'cancelled');
    expect(calls.map(c => c.args)).toEqual([
      { p_offer_id: 'o-1', p_action: 'rejected' },
      { p_offer_id: 'o-2', p_action: 'cancelled' },
    ]);
  });

  test('caducar devuelve cuántas ofertas vencieron', async () => {
    rpcRespond = () => ({ data: 2, error: null });
    expect(await expireWaitlistOffers('c1', 'pr-1')).toBe(2);
    expect(calls[0]).toEqual({ kind: 'rpc', name: 'waitlist_expire_offers', args: { p_clinic_id: 'c1', p_practitioner_id: 'pr-1' } });
  });
});

describe('indicador, historial y reporte (paso 4)', () => {
  test('los conteos del indicador salen de una sola consulta por clínica, solo con anotaciones En espera', async () => {
    respond = () => ({ data: [{ id: '1', practitioner_id: 'pr-1' }, { id: '2', practitioner_id: 'pr-2' }, { id: '3', practitioner_id: 'pr-1' }], error: null });
    const counts = await fetchWaitingCounts('c1');
    expect(ops).toHaveLength(1);
    expect(ops[0].table).toBe('waitlist_entries');
    expect(ops[0].filters).toEqual(['clinic_id=c1', 'status=waiting', 'order id', 'range 0-999']);
    expect(counts).toEqual({ 'pr-1': 2, 'pr-2': 1 });
  });

  test('con más de 1000 personas en espera sigue pidiendo tandas hasta contar todas', async () => {
    respond = op => {
      const first = op.filters.includes('range 0-999');
      return { data: Array.from({ length: first ? 1000 : 5 }, (_, i) => ({ id: `${i}`, practitioner_id: 'pr-1' })), error: null };
    };
    expect(await fetchWaitingCounts('c1')).toEqual({ 'pr-1': 1005 });
    expect(ops).toHaveLength(2);
  });

  test('cada fila trae su historial de ofertas resueltas, aparte de la pendiente', async () => {
    const offers = [
      { id: 'o1', slot_date: '2026-12-10', slot_start_time: '09:00:00', slot_duration_minutes: 30, treatment_type_id: null, offered_at: '2026-12-09T12:00:00Z', expires_at: '2026-12-09T14:00:00Z', status: 'expired' },
      { id: 'o2', slot_date: '2026-12-21', slot_start_time: '10:30:00', slot_duration_minutes: 30, treatment_type_id: null, offered_at: '2026-12-19T12:00:00Z', expires_at: '2026-12-19T14:00:00Z', status: 'pending' },
      { id: 'o3', slot_date: '2026-12-15', slot_start_time: '11:00:00', slot_duration_minutes: 30, treatment_type_id: null, offered_at: '2026-12-14T12:00:00Z', expires_at: '2026-12-14T14:00:00Z', status: 'rejected' },
    ];
    respond = () => ({ data: [row('a', 10, { status: 'offered', offers }), row('b', 20)], error: null });
    const [a, b] = await fetchWaitlistEntries('c1', 'pr-1');
    expect(a.pendingOffer?.id).toBe('o2');
    expect(a.offerHistory.map(h => [h.id, h.result, h.slotDate, h.slotStartTime])).toEqual([
      ['o3', 'rejected', '2026-12-15', '11:00'],
      ['o1', 'expired', '2026-12-10', '09:00'],
    ]);
    expect(b.offerHistory).toEqual([]);
  });

  test('el reporte lee las ofertas de la clínica por fecha de oferta, con el profesional solo si se filtra', async () => {
    respond = () => ({ data: [], error: null });
    await fetchWaitlistOffersForReport({ clinicId: 'c1', fromIso: 'A', toIso: 'B' });
    await fetchWaitlistOffersForReport({ clinicId: 'c1', fromIso: 'A', toIso: 'B', practitionerId: 'pr-1' });
    expect(ops[0].table).toBe('waitlist_offers');
    expect(ops[0].filters).toEqual(['clinic_id=c1', 'offered_at>=A', 'offered_at<B', 'order id', 'range 0-999']);
    expect(ops[1].filters).toEqual(['clinic_id=c1', 'offered_at>=A', 'offered_at<B', 'practitioner_id=pr-1', 'order id', 'range 0-999']);
  });
});
