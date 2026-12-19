// Prueba de punta a punta de send-appointment-email contra un servidor FALSO en memoria.
// Corre el código real de la función (con Deno); nunca toca la base real ni envía correos de verdad.
// Uso: bun .lovable/drafts/send_appointment_email_test/run.ts   (FN=ruta para probar otra versión)
import { spawn } from 'node:child_process';

const FN = process.env.FN ?? 'supabase/functions/send-appointment-email/index.ts';
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DEMO = U(101), OTRA = U(102);
const APPT = U(201), APPT2 = U(202), APPT_SIN_PAC = U(203), APPT_OTRA = U(204), APPT_OTRO_PAC = U(205);
const PAC = U(301), PAC2 = U(302), PAC_OTRA = U(303);
const KEYS = ['super', 'owner', 'admin', 'recep', 'pro', 'otra', 'sinrol', 'inactivo'];
const A = (k: string) => U(KEYS.indexOf(k) + 1);
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (k: string) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: A(k), role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.firma-falsa`;

type Row = Record<string, any>;
let db: Record<string, Row[]> = {};
let sends: Row[] = [];
let failSend = false;
const seed = () => {
  sends = []; failSend = false;
  const u = (k: string, extra: Row = {}) => ({ id: `u-${k}`, auth_user_id: A(k), is_active: true, ...extra });
  const role = (k: string, role_id: string, clinic_id: string | null, active = true) => ({ user_id: `u-${k}`, role_id, clinic_id, active });
  db = {
    users: KEYS.map(k => u(k, k === 'inactivo' ? { is_active: false } : {})),
    user_roles: [role('super', 'super_admin', null), role('owner', 'tenant_owner', DEMO), role('admin', 'admin_clinic', DEMO), role('recep', 'receptionist', DEMO),
      role('pro', 'health_pro', DEMO), role('otra', 'tenant_owner', OTRA), role('otra', 'receptionist', OTRA), role('inactivo', 'receptionist', DEMO),
      role('sinrol', 'receptionist', DEMO, false)],
    clinics: [{ id: DEMO, name: 'Clínica Demo (Ventas)' }, { id: OTRA, name: 'Otra Clínica' }],
    patients: [{ id: PAC, clinic_id: DEMO, email: 'Paciente@prueba.test' }, { id: PAC2, clinic_id: DEMO, email: null }, { id: PAC_OTRA, clinic_id: OTRA, email: 'ajeno@prueba.test' }],
    appointments: [{ id: APPT, clinic_id: DEMO, patient_id: PAC }, { id: APPT2, clinic_id: DEMO, patient_id: PAC }, { id: APPT_SIN_PAC, clinic_id: DEMO, patient_id: null },
      { id: APPT_OTRA, clinic_id: OTRA, patient_id: PAC_OTRA }, { id: APPT_OTRO_PAC, clinic_id: DEMO, patient_id: PAC2 }],
    audit_log: [], email_send_log: [],
  };
};
seed();

const match = (row: Row, params: URLSearchParams) => {
  for (const [k, v] of params) {
    if (k === 'select' || k === 'columns' || k === 'limit' || k === 'order') continue;
    const val = row[k] === null || row[k] === undefined ? 'null' : String(row[k]);
    if (v.startsWith('eq.')) { if (val !== v.slice(3)) return false; }
    else if (v.startsWith('in.')) { if (!v.slice(4, -1).split(',').map(s => s.replace(/"/g, '')).includes(val)) return false; }
    else if (v.startsWith('is.')) { if (val !== v.slice(3)) return false; }
    else throw new Error('filtro no soportado: ' + k + '=' + v);
  }
  return true;
};
const J = (body: unknown, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const mock = Bun.serve({
  port: 54398,
  error(e) { console.log('MOCK ERROR', String(e)); return new Response('x', { status: 500 }); },
  async fetch(req) {
    if (process.env.DEBUG) console.log('REQ', req.method, req.url);
    const url = new URL(req.url);
    const p = url.pathname;
    if (p === '/auth/v1/user') {
      try {
        const sub = JSON.parse(Buffer.from((req.headers.get('Authorization') ?? '').replace('Bearer ', '').split('.')[1], 'base64url').toString()).sub;
        return db.users.some(x => x.auth_user_id === sub) ? J({ id: sub, aud: 'authenticated' }) : J({ msg: 'invalid JWT' }, 401);
      } catch { return J({ msg: 'invalid JWT' }, 401); }
    }
    if (p.startsWith('/enviar')) {
      if (failSend) return J({ error: 'proveedor caído' }, 500);
      sends.push(await req.json());
      return J({ success: true, message_id: 'm-1' });
    }
    if (p.startsWith('/rest/v1/')) {
      const table = p.split('/').pop() as string;
      const rows = db[table];
      if (!rows) return J({ message: 'tabla desconocida ' + table }, 404);
      const wantsObject = (req.headers.get('Accept') ?? '').includes('pgrst.object');
      const out = (list: Row[]) => {
        if (!wantsObject) return J(list);
        if (list.length !== 1) return J({ code: 'PGRST116', details: `The result contains ${list.length} rows`, message: 'JSON object requested, multiple (or no) rows returned' }, 406);
        return J(list[0]);
      };
      if (req.method === 'GET') return out(rows.filter(r => match(r, url.searchParams)));
      if (req.method === 'POST') {
        const body = await req.json();
        const list = (Array.isArray(body) ? body : [body]).map((b: Row) => ({ id: `${table}-${rows.length + Math.random()}`, ...b }));
        rows.push(...list);
        return (req.headers.get('Prefer') ?? '').includes('representation') ? out(list) : J(null, 201);
      }
      if (req.method === 'PATCH') {
        const body = await req.json();
        rows.filter(r => match(r, url.searchParams)).forEach(r => Object.assign(r, body));
        return J(null, 204);
      }
    }
    return J({ message: 'ruta no soportada ' + req.method + ' ' + p }, 500);
  },
});

let ok = 0, bad = 0;
const check = (cond: boolean, label: string, extra = '') => { if (cond) { ok++; console.log('ok:', label); } else { bad++; console.log('FALLO:', label, extra); } };
const audit = () => db.audit_log.map(r => `${r.action}|${r.entity_type}:${r.entity_id}|${r.user_id}|${r.clinic_id}|${r.payload.recipient_email}|${r.payload.template_name}|${r.payload.result}${r.payload.reason ? ':' + r.payload.reason : ''}|test=${r.payload.was_test}|${r.payload.source}`);

const child = spawn('deno', ['run', '--allow-net', '--allow-env', '--allow-read', FN], {
  env: { ...process.env, SUPABASE_URL: 'http://localhost:54398', SUPABASE_SERVICE_ROLE_KEY: 'clave-falsa', SUPABASE_ANON_KEY: 'clave-publica-falsa', LOVABLE_API_KEY: 'clave-falsa', LOVABLE_SEND_URL: 'http://localhost:54398/enviar' },
  stdio: process.env.DEBUG ? 'inherit' : 'ignore',
});
type Res = { status: number; body: Row; sends: Row[]; audit: string[] };
const call = async (as: string, body: Row, opts: { failSend?: boolean } = {}): Promise<Res> => {
  seed(); failSend = !!opts.failSend;
  const res = await fetch('http://localhost:8000', { method: 'POST', headers: as ? { Authorization: `Bearer ${token(as)}`, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json(), sends: [...sends], audit: audit() };
};
// Cuerpos EXACTOS que manda la app publicada antes del cambio (sin ids explícitos).
const data = { patientName: 'Paciente', appointmentDate: 'lunes 21 de diciembre de 2026', appointmentTime: '10:00', practitionerName: 'Lic. Prueba', clinicName: 'Clínica Demo (Ventas)' };
const oldInfo = (appt = APPT, to = 'paciente@prueba.test') => ({ templateName: 'appointment-info', recipientEmail: to, idempotencyKey: `appointment-info-${appt}-${Date.now()}`, fromLabel: 'Clínica Demo (Ventas) | AgendixPro', templateData: data });
const oldReminder = (appt = APPT) => ({ ...oldInfo(appt), templateName: 'appointment-reminder', idempotencyKey: `appointment-reminder-${appt}-${Date.now()}`, templateData: { ...data, appointmentDate: '21/12', clinicWhatsappUrl: 'https://wa.me/5491100000000?text=Hola' } });
const oldUpcoming = (pac = PAC, to = 'paciente@prueba.test') => ({ templateName: 'upcoming-appointments', recipientEmail: to, idempotencyKey: `upcoming-appointments-${pac}-${Date.now()}`, fromLabel: 'Clínica Demo (Ventas) | AgendixPro',
  templateData: { patientName: 'Paciente', clinicName: 'Clínica Demo (Ventas)', appointments: [{ date: 'lunes 21 de diciembre', time: '10:00', practitionerName: 'Lic. Prueba' }] } });
// Cuerpos de la app nueva (en preview).
const newInfo = (extra: Row = {}) => ({ ...oldInfo(), appointmentId: APPT, clinicId: DEMO, ...extra });
const newUpcoming = (extra: Row = {}) => ({ ...oldUpcoming(), patientId: PAC, appointmentIds: [APPT, APPT2], clinicId: DEMO, ...extra });
const none = (r: Res) => r.sends.length === 0;
const FORBIDDEN = 'No tienes permiso para enviar este correo.';

try {
  for (let i = 0; i < 600; i++) { try { await fetch('http://localhost:8000', { method: 'OPTIONS' }); break; } catch { await Bun.sleep(200); } }
  let r: Res;

  // ── Sin sesión y sin permiso de envío ──
  r = await call('', oldInfo());
  check(r.status === 401 && none(r) && r.audit.length === 0, 'sin sesión: rechazado, sin envío', JSON.stringify(r));
  for (const who of ['pro', 'sinrol']) {
    r = await call(who, oldInfo());
    check(r.status === 403 && r.body.error === FORBIDDEN && none(r) && r.audit.join() === `send_info_email_rejected|appointment:${APPT}|u-${who}|${DEMO}|paciente@prueba.test|appointment-info|rejected:not_in_clinic|test=false|server`,
      `${who === 'pro' ? 'profesional' : 'cuenta con el rol de recepción desactivado'}: rechazado, sin envío y con registro del rechazo`, JSON.stringify(r));
  }
  r = await call('inactivo', oldInfo());
  check(r.status === 403 && none(r), 'usuario desactivado: rechazado, sin envío', JSON.stringify(r));

  // ── Personal de otra clínica con datos de la Demo ──
  for (const [label, body] of [['información', oldInfo()], ['recordatorio', oldReminder()], ['próximos turnos', oldUpcoming()], ['información (app nueva)', newInfo()], ['próximos turnos (app nueva)', newUpcoming()]] as [string, Row][]) {
    r = await call('otra', body);
    check(r.status === 403 && r.body.error === FORBIDDEN && none(r) && r.audit.length === 1 && r.audit[0].startsWith('send_info_email_rejected|') && r.audit[0].includes(`|u-otra|${DEMO}|`) && r.audit[0].includes('rejected:not_in_clinic'),
      `personal de otra clínica envía ${label} de la Demo: rechazado, sin envío y con registro del rechazo`, JSON.stringify(r));
  }
  r = await call('otra', newInfo({ clinicId: OTRA }));
  check(r.status === 403 && none(r) && r.audit[0]?.includes('rejected:not_in_clinic'), 'afirmar en el cuerpo que el turno es de su clínica no sirve: manda la clínica real del turno', JSON.stringify(r));
  r = await call('recep', newInfo({ clinicId: OTRA }));
  check(r.status === 403 && none(r) && r.audit[0]?.includes('rejected:clinic_mismatch'), 'clínica del cuerpo distinta a la del turno: rechazado', JSON.stringify(r));
  const msgs = new Set<string>();
  for (const body of [oldInfo(APPT_OTRA), oldInfo(U(999)), oldUpcoming(PAC_OTRA), oldUpcoming(U(998))]) { r = await call('recep', body); msgs.add(`${r.status} ${r.body.error}`); check(none(r), 'recepción de la Demo con turno o paciente ajeno o inexistente: sin envío'); }
  check(msgs.size === 1 && [...msgs][0] === `403 ${FORBIDDEN}`, 'mismo mensaje si el turno o paciente no existe o es de otra clínica', [...msgs].join(' / '));

  // ── Sin referencia verificable ──
  for (const body of [{ ...oldInfo(), idempotencyKey: 'cualquier-cosa' }, { ...oldInfo(), idempotencyKey: undefined }, { ...oldInfo(), clinicId: DEMO, idempotencyKey: 'x' }, { ...oldUpcoming(), idempotencyKey: `upcoming-appointments-na-${Date.now()}` }]) {
    r = await call('recep', body);
    check(r.status === 400 && none(r) && r.body.error.startsWith('Falta la referencia'), 'sin turno ni paciente verificable: rechazado, sin envío', JSON.stringify(r));
  }
  r = await call('recep', newUpcoming({ appointmentIds: [APPT, APPT_OTRA] }));
  check(r.status === 403 && none(r) && r.audit[0]?.includes('rejected:appointment_mismatch'), 'próximos turnos con un turno de otra clínica: rechazado completo', JSON.stringify(r));
  r = await call('recep', newUpcoming({ appointmentIds: [APPT, APPT_OTRO_PAC] }));
  check(r.status === 403 && none(r) && r.audit[0]?.includes('rejected:appointment_mismatch'), 'próximos turnos con un turno de otro paciente: rechazado completo', JSON.stringify(r));
  r = await call('recep', { ...oldInfo(), recipientEmail: 'no-es-email' });
  check(r.status === 400 && none(r), 'email inválido: rechazado como hoy');
  r = await call('recep', { ...oldInfo(), templateName: 'waitlist-offer' });
  check(r.status === 400 && none(r), 'plantilla no permitida: rechazada como hoy');

  // ── Envío legítimo con el cuerpo de la app publicada (compatibilidad) ──
  for (const who of ['recep', 'admin', 'owner', 'super']) {
    r = await call(who, oldInfo());
    check(r.status === 200 && r.body.success === true && r.sends.length === 1 && r.sends[0].to === 'paciente@prueba.test' && r.sends[0].from === 'Clínica Demo (Ventas) | AgendixPro <agenda@agendixpro.app>'
      && r.audit.join() === `send_info_email|appointment:${APPT}|u-${who}|${DEMO}|paciente@prueba.test|appointment-info|sent|test=false|server`,
      `${who} envía información con la app publicada: funciona y queda registrado con quién y clínica`, JSON.stringify(r));
  }
  r = await call('recep', oldReminder());
  check(r.status === 200 && r.sends.length === 1 && r.sends[0].label === 'appointment-reminder' && r.audit[0]?.startsWith(`send_info_email|appointment:${APPT}|u-recep|${DEMO}|`), 'recordatorio con la app publicada: funciona y queda registrado', JSON.stringify(r));
  r = await call('recep', oldUpcoming());
  check(r.status === 200 && r.sends.length === 1 && r.audit.join() === `send_info_email|patient:${PAC}|u-recep|${DEMO}|paciente@prueba.test|upcoming-appointments|sent|test=false|server`, 'próximos turnos con la app publicada: funciona y queda registrado a nivel de paciente', JSON.stringify(r));
  check(db.email_send_log.length === 1 && db.email_send_log[0].status === 'sent', 'el registro técnico de correos sigue escribiéndose');

  // ── Envío legítimo con la app nueva ──
  r = await call('recep', newInfo());
  check(r.status === 200 && r.sends.length === 1 && r.audit.length === 1 && r.audit[0].startsWith(`send_info_email|appointment:${APPT}|u-recep|`), 'app nueva, información: funciona y queda registrado', JSON.stringify(r));
  r = await call('recep', newUpcoming());
  check(r.status === 200 && r.sends.length === 1 && r.audit.length === 2 && r.audit.every(a => a.startsWith('send_info_email|appointment:')) && r.audit.some(a => a.includes(APPT2)), 'app nueva, próximos turnos: un registro por turno', JSON.stringify(r));

  // ── Destinatario distinto al de la ficha (flujo que existe hoy) ──
  r = await call('recep', oldInfo(APPT, 'otra-direccion@prueba.test'));
  check(r.status === 200 && r.sends[0]?.to === 'otra-direccion@prueba.test' && r.audit[0]?.includes('|test=true|'), 'destinatario distinto al de la ficha: se envía como hoy y el servidor lo deja marcado', JSON.stringify(r));
  r = await call('recep', oldInfo(APPT_SIN_PAC, 'manual@prueba.test'));
  check(r.status === 200 && r.audit[0]?.includes('|test=true|'), 'turno sin paciente: se envía como hoy, marcado como destinatario distinto', JSON.stringify(r));
  r = await call('recep', { ...oldInfo(), fromLabel: 'Otra Clínica | AgendixPro' });
  check(r.sends[0]?.from === 'Clínica Demo (Ventas) | AgendixPro <agenda@agendixpro.app>', 'el remitente sale siempre con el nombre real de la clínica, no con el que diga el navegador', JSON.stringify(r.sends));

  // ── Fallo del proveedor ──
  r = await call('recep', oldInfo(), { failSend: true });
  check(r.status >= 500 && r.audit.join().startsWith(`send_info_email_failed|appointment:${APPT}|u-recep|${DEMO}|`) && r.audit[0].includes('|failed|'), 'si el proveedor falla: se avisa y queda registrado como fallido, no como enviado', JSON.stringify(r));
} finally { child.kill('SIGKILL'); mock.stop(true); }
console.log(`TOTAL ${ok} ok, ${bad} fallos`);
process.exit(bad ? 1 : 0);
