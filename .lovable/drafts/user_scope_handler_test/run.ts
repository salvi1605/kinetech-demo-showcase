// Prueba de punta a punta de update-user y create-user contra un servidor FALSO en memoria.
// Corre el código real de las dos funciones (con Deno) y nunca toca la base ni cuentas reales.
// Uso: bun .lovable/drafts/user_scope_handler_test/run.ts
import { spawn } from 'node:child_process';

const DEMO = 'c-demo', OTRA = 'c-otra';
// Identificador de acceso falso con forma de UUID (el cliente lo exige).
const KEYS = ['super', 'owner', 'admin', 'recep', 'pro', 'otra', 'sinrol', 'pendiente', 'nuevo'];
const A = (k: string) => `00000000-0000-4000-8000-${String(KEYS.indexOf(k) + 1).padStart(12, '0')}`;
type Row = Record<string, any>;
let db: Record<string, Row[]> = {};
let writes: string[] = [];
const seed = () => {
  writes = [];
  const u = (k: string, extra: Row = {}) => ({ id: `u-${k}`, auth_user_id: A(k), email: `${k}@prueba.test`, full_name: k, is_active: true, ...extra });
  const role = (k: string, role_id: string, clinic_id: string | null, active = true) => ({ id: crypto.randomUUID(), user_id: `u-${k}`, role_id, clinic_id, active });
  db = {
    users: ['super', 'owner', 'admin', 'recep', 'pro', 'otra', 'sinrol'].map(k => u(k)).concat([u('pendiente', { auth_user_id: null })]),
    user_roles: [
      role('super', 'super_admin', null), role('super', 'tenant_owner', DEMO), role('super', 'receptionist', DEMO), role('super', 'tenant_owner', OTRA),
      role('owner', 'tenant_owner', DEMO), role('admin', 'admin_clinic', DEMO), role('recep', 'receptionist', DEMO), role('pro', 'health_pro', DEMO),
      role('otra', 'tenant_owner', OTRA),
    ],
  };
};
seed();

const match = (row: Row, params: URLSearchParams) => {
  for (const [k, v] of params) {
    if (k === 'select' || k === 'columns') continue;
    const val = row[k] === null || row[k] === undefined ? 'null' : String(row[k]);
    if (v.startsWith('eq.')) { if (val !== v.slice(3)) return false; }
    else if (v.startsWith('neq.')) { if (val === v.slice(4)) return false; }
    else if (v.startsWith('in.')) { if (!v.slice(4, -1).split(',').map(s => s.replace(/"/g, '')).includes(val)) return false; }
    else if (v.startsWith('is.')) { if (val !== v.slice(3)) return false; }
    else throw new Error('filtro no soportado: ' + k + '=' + v);
  }
  return true;
};
const J = (body: unknown, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const mock = Bun.serve({
  port: 54399,
  error(e) { console.log('MOCK ERROR', String(e)); return new Response('x', { status: 500 }); },
  async fetch(req) {
    if (process.env.DEBUG) console.log('REQ', req.method, req.url);
    const url = new URL(req.url);
    const p = url.pathname;
    if (p === '/auth/v1/user') {
      const token = (req.headers.get('Authorization') ?? '').replace('Bearer ', '');
      const found = db.users.find(x => x.auth_user_id === token);
      return found ? J({ id: token, aud: 'authenticated', email: found.email }) : J({ msg: 'invalid JWT' }, 401);
    }
    if (p.startsWith('/auth/v1/admin/users')) {
      const body = req.method === 'GET' ? {} : await req.json();
      if (req.method === 'PUT') { writes.push(`auth.update ${p.split('/').pop()} ${Object.keys(body).join(',')}`); return J({ id: p.split('/').pop(), ...body }); }
      if (req.method === 'POST') { writes.push(`auth.create ${body.email}`); return J({ id: A('nuevo'), email: body.email }); }
      return J({ users: [] });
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
        const list = (Array.isArray(body) ? body : [body]).map((b: Row) => ({ id: b.id ?? `nuevo-${table}-${rows.length}`, ...b }));
        list.forEach((b: Row) => { rows.push(b); writes.push(`${table}.insert ${table === 'user_roles' ? `${b.user_id}:${b.role_id}@${b.clinic_id}` : b.email}`); });
        return (req.headers.get('Prefer') ?? '').includes('representation') ? out(list) : J(null, 201);
      }
      if (req.method === 'PATCH') {
        const body = await req.json();
        rows.filter(r => match(r, url.searchParams)).forEach(r => { Object.assign(r, body); writes.push(`${table}.update ${r.id} ${Object.keys(body).join(',')}`); });
        return J(null, 204);
      }
      if (req.method === 'DELETE') {
        const gone = rows.filter(r => match(r, url.searchParams));
        db[table] = rows.filter(r => !gone.includes(r));
        gone.forEach(r => writes.push(`${table}.delete ${r.user_id}:${r.role_id}@${r.clinic_id}`));
        return J(null, 204);
      }
    }
    return J({ message: 'ruta no soportada ' + req.method + ' ' + p }, 500);
  },
});

let ok = 0, bad = 0;
const check = (cond: boolean, label: string, extra = '') => { if (cond) { ok++; console.log('ok:', label); } else { bad++; console.log('FALLO:', label, extra); } };

async function withFunction(name: string, fn: (call: (as: string, body: Row) => Promise<{ status: number; body: Row; writes: string[] }>) => Promise<void>) {
  const child = spawn('deno', ['run', '--allow-net', '--allow-env', `supabase/functions/${name}/index.ts`], {
    env: { ...process.env, SUPABASE_URL: 'http://localhost:54399', SUPABASE_SERVICE_ROLE_KEY: 'clave-falsa-de-prueba' }, stdio: 'ignore',
  });
  try {
    for (let i = 0; i < 300; i++) { try { await fetch('http://localhost:8000', { method: 'OPTIONS' }); break; } catch { await Bun.sleep(200); } }
    await fn(async (as, body) => {
      seed();
      const res = await fetch('http://localhost:8000', { method: 'POST', headers: as ? { Authorization: `Bearer ${A(as)}`, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: res.status, body: await res.json(), writes: [...writes] };
    });
  } finally { child.kill('SIGKILL'); await Bun.sleep(300); }
}
const denied = (r: { status: number; writes: string[] }) => r.status === 403 && r.writes.length === 0;

await withFunction('update-user', async call => {
  let r = await call('', { action: 'reset_password', userId: 'u-recep' });
  check(r.status === 401 && r.writes.length === 0, 'update-user sin sesión: rechazado');
  r = await call('recep', { action: 'reset_password', userId: 'u-pro' });
  check(denied(r), 'recepción no gestiona usuarios');

  for (const caller of ['admin', 'owner']) {
    r = await call(caller, { action: 'reset_password', userId: 'u-super' });
    check(denied(r) && !('tempPassword' in r.body), `${caller} → super_admin: reset_password rechazado, sin contraseña temporal y sin tocar la cuenta`, JSON.stringify(r));
    r = await call(caller, { action: 'update_profile', userId: 'u-super', email: 'tomado@prueba.test', fullName: 'x' });
    check(denied(r), `${caller} → super_admin: cambio de email rechazado`, JSON.stringify(r));
    r = await call(caller, { action: 'toggle_active', userId: 'u-super', isActive: false });
    check(denied(r), `${caller} → super_admin: desactivar rechazado`, JSON.stringify(r));
    r = await call(caller, { action: 'update_roles', userId: 'u-super', clinicId: DEMO, roleIds: ['receptionist'] });
    check(denied(r), `${caller} → super_admin: cambio de roles rechazado`, JSON.stringify(r));
    r = await call(caller, { action: 'update_role', userId: 'u-super', clinicId: DEMO, roleId: 'receptionist' });
    check(denied(r), `${caller} → super_admin: cambio de rol único rechazado`, JSON.stringify(r));
  }
  const msgs = new Set<string>();
  for (const [target, body] of [['owner', { action: 'reset_password' }], ['owner', { action: 'update_profile', email: 'x@prueba.test', fullName: 'x' }], ['owner', { action: 'toggle_active', isActive: false }],
    ['otra', { action: 'reset_password' }], ['sinrol', { action: 'reset_password' }], ['no-existe', { action: 'reset_password' }], ['super', { action: 'reset_password' }]] as [string, Row][]) {
    r = await call('admin', { ...body, userId: `u-${target}` });
    msgs.add(r.body.error);
    check(denied(r), `admin → ${target} (${body.action}): rechazado`, JSON.stringify(r));
  }
  check(msgs.size === 1 && [...msgs][0] === 'No tienes permisos sobre este usuario', 'mismo mensaje para super_admin, dueño, otra clínica, sin roles e inexistente');
  r = await call('admin', { action: 'update_roles', userId: 'u-owner', clinicId: DEMO, roleIds: ['receptionist'] });
  check(denied(r), 'admin no cambia los roles de un dueño');
  r = await call('admin', { action: 'update_roles', userId: 'u-recep', clinicId: DEMO, roleIds: ['tenant_owner'] });
  check(denied(r) && r.body.error === 'No tienes permisos para asignar ese rol', 'admin no asigna dueño');
  r = await call('owner', { action: 'update_roles', userId: 'u-recep', clinicId: DEMO, roleIds: ['super_admin'] });
  check(denied(r), 'dueño no asigna super_admin');
  r = await call('owner', { action: 'update_roles', userId: 'u-otra', clinicId: DEMO, roleIds: ['receptionist'] });
  check(denied(r), 'dueño no suma a su clínica a un usuario de otra clínica cambiándole roles');
  r = await call('owner', { action: 'update_roles', userId: 'u-recep', clinicId: OTRA, roleIds: ['receptionist'] });
  check(denied(r), 'dueño no cambia roles en una clínica ajena');
  r = await call('owner', { action: 'toggle_active', userId: 'u-owner', isActive: false });
  check(r.status === 400 && r.writes.length === 0, 'nadie se desactiva a sí mismo');

  for (const caller of ['admin', 'owner']) {
    r = await call(caller, { action: 'update_profile', userId: 'u-recep', email: 'Recep.Nuevo@prueba.test', fullName: 'Recepción' });
    check(r.status === 200 && r.writes.join('|') === `auth.update ${A('recep')} email|users.update u-recep full_name,email`, `${caller} → su recepción: perfil y email`, JSON.stringify(r));
    r = await call(caller, { action: 'reset_password', userId: 'u-recep' });
    check(r.status === 200 && typeof r.body.tempPassword === 'string' && r.writes.join('|') === `auth.update ${A('recep')} password`, `${caller} → su recepción: restablecer contraseña`, JSON.stringify(r));
    r = await call(caller, { action: 'toggle_active', userId: 'u-recep', isActive: false });
    check(r.status === 200 && r.writes.join('|') === 'users.update u-recep is_active', `${caller} → su recepción: desactivar`, JSON.stringify(r));
    r = await call(caller, { action: 'update_roles', userId: 'u-recep', clinicId: DEMO, roleIds: ['receptionist', 'health_pro'] });
    check(r.status === 200 && r.writes.length === 3, `${caller} → su recepción: cambiar roles`, JSON.stringify(r));
  }
  r = await call('owner', { action: 'reset_password', userId: 'u-admin' });
  check(r.status === 200 && !!r.body.tempPassword, 'dueño → admin de su clínica: funciona');
  r = await call('owner', { action: 'update_roles', userId: 'u-admin', clinicId: DEMO, roleIds: ['tenant_owner'] });
  check(r.status === 200, 'dueño asigna dueño en su clínica');
  for (const target of ['owner', 'otra', 'admin', 'recep']) {
    r = await call('super', { action: 'reset_password', userId: `u-${target}` });
    check(r.status === 200 && !!r.body.tempPassword, `super_admin → ${target}: restablecer contraseña funciona`);
  }
  r = await call('super', { action: 'update_profile', userId: 'u-owner', email: 'owner2@prueba.test', fullName: 'Dueño' });
  check(r.status === 200 && r.writes.length === 2, 'super_admin → dueño: perfil y email');
  r = await call('super', { action: 'toggle_active', userId: 'u-otra', isActive: false });
  check(r.status === 200, 'super_admin → usuario de otra clínica: desactivar');
  r = await call('super', { action: 'update_roles', userId: 'u-otra', clinicId: OTRA, roleIds: ['admin_clinic'] });
  check(r.status === 200, 'super_admin → cambia roles en cualquier clínica');
});

await withFunction('create-user', async call => {
  const base = { password: 'Clave-de-prueba-1', fullName: 'Nombre', clinicId: DEMO, roleId: 'receptionist' };
  let r = await call('', { ...base, email: 'nuevo@prueba.test' });
  check(r.status === 401 && r.writes.length === 0, 'create-user sin sesión: rechazado');
  r = await call('recep', { ...base, email: 'nuevo@prueba.test' });
  check(denied(r), 'recepción no crea usuarios');
  const msgs = new Set<string>();
  for (const [caller, target] of [['admin', 'super'], ['owner', 'super'], ['admin', 'owner'], ['owner', 'otra']]) {
    r = await call(caller, { ...base, email: `${target}@prueba.test` });
    msgs.add(r.body.error);
    check(denied(r), `${caller} agrega email existente de ${target}: rechazado sin alterar la cuenta`, JSON.stringify(r));
  }
  check(msgs.size === 1 && [...msgs][0].startsWith('No puedes agregar este email'), 'mismo mensaje para super_admin, dueño y usuario de otra clínica');
  r = await call('admin', { ...base, email: 'nuevo@prueba.test', roleId: 'tenant_owner' });
  check(denied(r), 'admin no crea un dueño (y no se crea la cuenta)');
  r = await call('owner', { ...base, email: 'nuevo@prueba.test', roleId: 'super_admin', clinicId: null });
  check(denied(r), 'dueño no crea un super_admin (y no se crea la cuenta)');
  r = await call('owner', { ...base, email: 'nuevo@prueba.test', clinicId: OTRA });
  check(denied(r), 'dueño no crea usuarios en una clínica ajena');
  for (const caller of ['admin', 'owner']) {
    r = await call(caller, { ...base, email: 'Nuevo@prueba.test' });
    check(r.status === 200 && r.body.success === true && r.writes.join('|') === `auth.create nuevo@prueba.test|users.insert nuevo@prueba.test|user_roles.insert ${r.body.user.id}:receptionist@${DEMO}`, `${caller} crea un usuario nuevo legítimo`, JSON.stringify(r));
  }
  r = await call('owner', { ...base, email: 'sinrol@prueba.test' });
  check(r.status === 200 && r.writes.join('|') === `user_roles.insert u-sinrol:receptionist@${DEMO}`, 'agregar un usuario existente dentro de su alcance: solo suma el rol, no toca contraseña, email ni activación', JSON.stringify(r));
  r = await call('owner', { ...base, email: 'pendiente@prueba.test' });
  check(r.status === 200 && r.writes[0] === 'auth.create pendiente@prueba.test' && r.writes.at(-1) === `user_roles.insert u-pendiente:receptionist@${DEMO}`, 'perfil precargado sin cuenta y sin roles: se le crea el acceso, como hoy', JSON.stringify(r));
  r = await call('owner', { ...base, email: 'recep@prueba.test' });
  check(r.status === 400 && r.writes.length === 0, 'usuario que ya está en la clínica: avisa, como hoy');
  r = await call('super', { ...base, email: 'otra@prueba.test' });
  check(r.status === 200 && r.writes.join('|') === `user_roles.insert u-otra:receptionist@${DEMO}`, 'super_admin agrega a un dueño de otra clínica: funciona');
  r = await call('super', { ...base, email: 'nuevo@prueba.test', roleId: 'super_admin', clinicId: null });
  check(r.status === 200, 'super_admin crea un super_admin: funciona');
});

mock.stop(true);
console.log(`TOTAL ${ok} ok, ${bad} fallos`);
process.exit(bad ? 1 : 0);
