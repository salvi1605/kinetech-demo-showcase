/// <reference types="bun" />
import React from 'react';
import { beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { en, es } from '@/i18n';

type Op = { table: string; action: string; payload?: any };
let ops: Op[] = [];
let failTables: string[] = [];
let rowsOf: Record<string, any[]> = {};
let invoked: any[] = [];
let invokeResult: any;
const toasts: { title: string; description?: string; variant?: string }[] = [];

mock.module('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'auth-1' } } }) },
    functions: { invoke: async (_name: string, { body }: any) => { invoked.push(body); return invokeResult; } },
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: () => {},
    from: (table: string) => {
      const op: Op = { table, action: 'select' };
      ops.push(op);
      const result = () => failTables.includes(table)
        ? { data: null, error: { message: 'new row violates row-level security policy' } }
        : { data: op.action === 'select' ? rowsOf[table] ?? [] : [{ id: 'x' }], error: null };
      const b: any = {
        insert: (payload: any) => { op.action = 'insert'; op.payload = payload; return b; },
        update: (payload: any) => { op.action = 'update'; op.payload = payload; return b; },
        delete: () => { op.action = 'delete'; return b; },
        single: async () => ({ data: { id: 'u1' }, error: null }),
        maybeSingle: async () => ({ data: null, error: null }),
        then: (ok: any, ko: any) => Promise.resolve(result()).then(ok, ko),
      };
      for (const m of ['select', 'eq', 'in', 'or', 'order', 'limit', 'gte', 'lte', 'is', 'not']) b[m] = () => b;
      return b;
    },
  },
}));

const patient = {
  id: 'pa1', name: 'Paz Ana', first_surname: 'Paz', first_name: 'Ana', email: 'ana@demo.test', phone: '11', birthDate: '',
  seguro: { contactAuth: { whatsapp: true, email: true }, obraSocial: 'osde' },
};
let role = 'admin_clinic';
const dispatch = () => {};
const list = { practitioners: [], patients: [patient] };
mock.module('@/contexts/AppContext', () => ({
  runAutoNoAsistio: () => 0,
  useApp: () => ({ state: { ...list, userRole: role, isImpersonatingRole: false, isAuthenticated: true, currentClinicId: 'demo-clinic' }, dispatch }),
}));
let locale: 'es' | 'en' = 'es';
mock.module('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ locale, t: locale === 'es' ? es : en, toggleLocale: () => {} }) }));
const navigate = () => {};
mock.module('react-router-dom', () => ({
  useLocation: () => ({ pathname: '/' }), NavLink: ({ children }: any) => <a>{children}</a>,
  useNavigate: () => navigate, useParams: () => ({ id: 'pa1' }),
  Link: ({ children }: any) => <a>{children}</a>,
}));
const toast = (t: any) => { toasts.push(t); };
mock.module('@/hooks/use-toast', () => ({ useToast: () => ({ toast }), toast }));

const Pass = ({ children }: any) => <>{children}</>;
const stub = () => null;
const WhenOpen = ({ open = true, children }: any) => (open ? <>{children}</> : null);
// Como en Radix: Cancelar y la acción cierran el diálogo
const Close = React.createContext<(open: boolean) => void>(() => {});
const ConfirmDialog = ({ open, onOpenChange, children }: any) => (open ? <Close.Provider value={onOpenChange}>{children}</Close.Provider> : null);
const CloseBtn = ({ children, onClick }: any) => {
  const close = React.useContext(Close);
  return <button onClick={async () => { close(false); await onClick?.(); }}>{children}</button>;
};
mock.module('@/components/ui/alert-dialog', () => ({
  AlertDialog: ConfirmDialog, AlertDialogContent: Pass, AlertDialogHeader: Pass, AlertDialogTitle: Pass, AlertDialogDescription: Pass,
  AlertDialogFooter: Pass, AlertDialogAction: CloseBtn, AlertDialogCancel: CloseBtn,
}));
mock.module('@/components/ui/dialog', () => ({
  Dialog: WhenOpen, DialogContent: Pass, DialogDescription: Pass, DialogFooter: Pass, DialogHeader: Pass, DialogTitle: Pass,
}));
mock.module('@/components/ui/tabs', () => ({ Tabs: Pass, TabsContent: Pass, TabsList: Pass, TabsTrigger: Pass }));
mock.module('@/components/ui/select', () => ({ Select: Pass, SelectContent: Pass, SelectItem: Pass, SelectTrigger: Pass, SelectValue: stub }));
mock.module('@/components/ui/dropdown-menu', () => ({ DropdownMenu: Pass, DropdownMenuContent: Pass, DropdownMenuItem: Pass, DropdownMenuTrigger: Pass }));
mock.module('@/components/ui/sheet', () => ({ Sheet: Pass, SheetContent: Pass, SheetHeader: Pass, SheetTitle: Pass, SheetTrigger: Pass }));
mock.module('@/components/ui/avatar', () => ({ Avatar: Pass, AvatarFallback: Pass }));
mock.module('@/components/ui/switch', () => ({ Switch: stub }));
mock.module('@/components/ui/checkbox', () => ({ Checkbox: stub }));
mock.module('@/components/shared/AnimatedMenuItems', () => ({ AnimatedMenuItems: Pass }));
mock.module('@/components/shared/ReminderActions', () => ({ ReminderActions: stub }));
mock.module('@/components/dialogs/NewExceptionDialog', () => ({ NewExceptionDialog: stub }));
mock.module('@/components/dialogs/NewHolidayDialog', () => ({ NewHolidayDialog: stub }));
for (const [path, name] of [
  ['@/components/patients/EditPatientDialogV2', 'EditPatientDialogV2'],
  ['@/components/patients/PatientUploadDocumentDialog', 'PatientUploadDocumentDialog'],
  ['@/components/dialogs/SendAppointmentInfoDialog', 'SendAppointmentInfoDialog'],
  ['@/components/dialogs/SendUpcomingAppointmentsDialog', 'SendUpcomingAppointmentsDialog'],
  ['@/components/dialogs/AppointmentDetailDialog', 'AppointmentDetailDialog'],
]) mock.module(path, () => ({ [name]: stub }));
const dbPatients = [patient];
const none: any[] = [];
mock.module('@/hooks/usePatients', () => ({ usePatients: () => ({ patients: dbPatients, loading: false, refetch: async () => {} }) }));
mock.module('@/hooks/usePractitioners', () => ({ usePractitioners: () => ({ practitioners: none, loading: false }) }));
mock.module('@/hooks/useTreatments', () => ({ useTreatments: () => ({ treatments: none }) }));
mock.module('@/hooks/useClinicSettings', () => ({ useClinicSettings: () => ({ settings: null }) }));
mock.module('@/components/clinics/EditClinicForm', () => ({ EditClinicForm: stub }));
mock.module('@/components/clinics/CreateClinicDialog', () => ({ CreateClinicDialog: stub }));
mock.module('@/components/clinics/AutoEmailRemindersCard', () => ({ AutoEmailRemindersCard: stub }));
mock.module('@/components/clinics/AutoReminderLogCard', () => ({ AutoReminderLogCard: stub }));
const totals = { capacity: 9, booked: 6, completed: 3, noShows: 1, noShowsCharged: 1, noShowsUncharged: 0, scheduledFuture: 2, scheduledPending: 0 };
mock.module('@/hooks/useReportData', () => ({
  useOperationalReport: () => ({ data: { totals, periods: [{ ...totals, label: 'S1' }] }, isLoading: false }),
  useProductivityReport: () => ({ data: [{ name: 'Ana', booked: 6, completed: 3, noShows: 1 }], isLoading: false }),
  useComplianceReport: () => ({ data: [{ name: 'Ana', completedAppts: 3, completedNotes: 3, compliancePct: 100 }], isLoading: false }),
}));
mock.module('recharts', () => Object.fromEntries(
  ['ResponsiveContainer', 'LineChart', 'BarChart', 'Bar', 'Cell', 'XAxis', 'YAxis', 'CartesianGrid', 'Tooltip', 'Legend', 'Pie', 'PieChart']
    .map(n => [n, Pass]).concat([['Line', ({ name }: any) => <i>{name}</i>]] as any)
));

(globalThis as any).window ??= {};
for (const m of ['addEventListener', 'removeEventListener', 'dispatchEvent']) (globalThis as any).window[m] ??= () => true;

// Otras pruebas reemplazan algunos de estos módulos: aquí se cargan los reales
const real = (path: string) => import(`../${path}.tsx?clear`);
const { EditUserDialog } = await real('components/dialogs/EditUserDialog');
const { Exceptions } = await real('pages/Exceptions');
const { PatientDetailTabs } = await real('pages/PatientDetailTabs');
const { default: ClinicSettings } = await real('pages/ClinicSettings');
const { default: PublicLayout } = await real('components/layout/PublicLayout');
const { default: OperationalReport } = await real('components/reports/OperationalReport');
const { default: ProductivityReport } = await real('components/reports/ProductivityReport');
const { default: ComplianceReport } = await real('components/reports/ComplianceReport');

const textOf = (node: any): string => (typeof node === 'string' ? node : (node?.children ?? []).map(textOf).join(''));
const render = async (el: React.ReactElement) => {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(el); });
  return r;
};
const click = (r: ReactTestRenderer, label: string, last = false) => act(async () => {
  const found = r.root.findAll(n => n.type === 'button' && textOf(n).trim() === label);
  expect(found.length).toBeGreaterThan(0);
  await found[last ? found.length - 1 : 0].props.onClick();
});

beforeEach(() => {
  ops = []; failTables = []; rowsOf = {}; invoked = []; toasts.length = 0;
  invokeResult = { data: { tempPassword: 'Temporal#1' }, error: null };
  role = 'admin_clinic'; locale = 'es';
  spyOn(console, 'error').mockImplementation(() => {});
});

describe('Restablecer contraseña', () => {
  const user = { id: 'u9', email: 'luis@demo.test', full_name: 'Luis Sosa', is_active: true, user_roles: [{ role_id: 'receptionist', clinic_id: 'demo-clinic' }] };
  const open = () => render(
    <EditUserDialog open onOpenChange={() => {}} user={user} roles={[{ id: 'receptionist', description: null }]} clinics={[]} onSuccess={() => {}} />
  );

  test('pide confirmación y avisa que la contraseña actual dejará de funcionar; cancelar no llama al servidor', async () => {
    const r = await open();
    await click(r, 'Restablecer Contraseña');
    expect(textOf(r.root)).toContain('dejará de funcionar');
    expect(invoked).toEqual([]);
    await click(r, 'Cancelar', true);
    expect(textOf(r.root)).not.toContain('dejará de funcionar');
    expect(invoked).toEqual([]);
  });

  test('al confirmar, llama una sola vez y muestra la contraseña temporal', async () => {
    const r = await open();
    await click(r, 'Restablecer Contraseña');
    await click(r, 'Sí, restablecer');
    expect(invoked).toEqual([{ action: 'reset_password', userId: 'u9', resetPassword: true }]);
    expect(textOf(r.root)).toContain('Temporal#1');
  });

  test('si el servidor falla, el mensaje es claro y en español', async () => {
    invokeResult = { data: null, error: { message: 'Edge Function returned a non-2xx status code' } };
    const r = await open();
    await click(r, 'Restablecer Contraseña');
    await click(r, 'Sí, restablecer');
    expect(toasts).toEqual([{ title: 'Error', description: 'No se pudo restablecer la contraseña. Inténtalo de nuevo.', variant: 'destructive' }]);
  });
});

describe('Configuración de clínica sin clínicas', () => {
  test('solo un super_admin ve la opción de crear', async () => {
    for (const [r, allowed] of [['admin_clinic', false], ['tenant_owner', false], ['super_admin', true]] as const) {
      role = r;
      const text = textOf((await render(<ClinicSettings />)).root);
      expect(text).toContain('No tienes clínicas asignadas');
      expect(text.includes('Crear Primera Clínica')).toBe(allowed);
      expect(text.includes('El acceso lo habilita el administrador de tu clínica')).toBe(!allowed);
    }
  });
});

describe('Excepciones que no se pudieron cargar', () => {
  test('avisa y permite reintentar, sin decir que no hay', async () => {
    failTables = ['schedule_exceptions', 'holiday_calendar'];
    const r = await render(<Exceptions />);
    expect(textOf(r.root)).toContain('No se pudieron cargar las excepciones ni los feriados');
    expect(textOf(r.root)).not.toContain('No hay excepciones');
    expect(textOf(r.root)).not.toContain('No hay feriados cargados');
    failTables = [];
    rowsOf = { holiday_calendar: [{ id: 'f1', date: '2027-01-01', name: 'Año Nuevo' }] };
    await click(r, 'Reintentar');
    expect(textOf(r.root)).not.toContain('No se pudieron cargar');
    expect(textOf(r.root)).toContain('Año Nuevo');
    expect(textOf(r.root)).toContain('No hay excepciones');
  });

  test('un fallo al borrar un feriado no muestra el texto técnico', async () => {
    rowsOf = { holiday_calendar: [{ id: 'f1', date: '2027-01-01', name: 'Año Nuevo' }] };
    const r = await render(<Exceptions />);
    await act(async () => { r.root.findAll(n => n.type === 'button' && n.props['aria-label'] === 'Eliminar feriado')[0].props.onClick(); });
    failTables = ['holiday_calendar'];
    await click(r, 'Eliminar');
    expect(toasts.map(t => t.description)).toEqual(['No se pudo eliminar el feriado. Inténtalo de nuevo.']);
  });
});

describe('Ficha del paciente', () => {
  test('si fallan los documentos, avisa y permite reintentar en vez de mostrar la lista vacía', async () => {
    failTables = ['patient_documents'];
    const r = await render(<PatientDetailTabs />);
    expect(textOf(r.root)).toContain('No se pudieron cargar los documentos');
    expect(textOf(r.root)).not.toContain('No hay documentos subidos');
    failTables = [];
    await click(r, 'Reintentar');
    expect(textOf(r.root)).toContain('No hay documentos subidos');
  });

  test('ya no ofrece la preferencia de recordatorio y guardar no toca el dato guardado', async () => {
    const r = await render(<PatientDetailTabs />);
    expect(textOf(r.root)).not.toContain('Preferencia de Recordatorio');
    expect(textOf(r.root)).toContain('Obra Social/Seguro');
    await click(r, 'Editar');
    await click(r, 'Guardar');
    const save = ops.find(o => o.table === 'patients' && o.action === 'update')!;
    expect(save.payload).toMatchObject({ first_surname: 'Paz', contact_auth_email: true, obra_social: 'osde' });
    expect(save.payload).not.toHaveProperty('reminder_preference');
    expect(toasts.map(t => t.title)).toEqual(['Datos guardados']);
  });
});

describe('Nombres de estados en Reportes', () => {
  test('usan Reservado, Asistió y No Asistió', async () => {
    const props = { dateFrom: '2027-01-01', dateTo: '2027-01-31', groupBy: 'week' as const };
    const text = (await Promise.all([<OperationalReport {...props} />, <ProductivityReport {...props} />, <ComplianceReport {...props} />].map(render)))
      .map(r => textOf(r.root)).join(' ');
    for (const label of ['Total de turnos', 'Asistió', 'No Asistió', 'Reservados (futuros)', 'Turnos (Asistió)']) expect(text).toContain(label);
    expect(text).not.toMatch(/agendados|completados|programados|no-show|\bcitas?\b/i);
  });
});

describe('Sitio público', () => {
  const labels = async () => {
    const r = await render(<PublicLayout>x</PublicLayout>);
    return r.root.findAll(n => n.type === 'button' && !!n.props['aria-label']).map(n => n.props['aria-label']);
  };

  test('las etiquetas de idioma y menú siguen el idioma de la interfaz', async () => {
    expect(await labels()).toEqual(['Cambiar idioma a inglés', 'Abrir menú']);
    locale = 'en';
    expect(await labels()).toEqual(['Switch language to Spanish', 'Open menu']);
  });

  test('la pregunta de precio incluye el tope de 6 profesionales y el adicional, igual que Precios', () => {
    const answer = (t: typeof es, q: string) => t.faq.items.find(i => i.q === q)!.a;
    expect(answer(es, '¿Cuánto cuesta?')).toContain('USD 250/mes hasta 6 profesionales, más USD 30/mes por cada profesional adicional');
    expect(answer(en, 'How much does it cost?')).toContain('USD 250/month for up to 6 professionals, plus USD 30/month for each additional professional');
  });
});
