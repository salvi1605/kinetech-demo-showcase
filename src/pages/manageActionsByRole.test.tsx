/// <reference types="bun" />
import React from 'react';
import { describe, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

let role = 'admin_clinic';
let impersonating = false;
let practitioners: any[] = [];
let holidays: any[] = [];

mock.module('@/contexts/AppContext', () => ({
  runAutoNoAsistio: () => 0,
  useApp: () => ({
    state: { userRole: role, isImpersonatingRole: impersonating, currentClinicId: 'demo-clinic', practitioners: [] },
    dispatch: () => {},
  }),
}));
mock.module('react-router-dom', () => ({ useNavigate: () => () => {}, useLocation: () => ({ pathname: '/' }), NavLink: ({ children }: any) => <a>{children}</a> }));
mock.module('@/hooks/usePractitioners', () => ({ usePractitioners: () => ({ practitioners, loading: false }) }));
mock.module('@/hooks/useTreatments', () => ({
  useTreatments: () => ({
    loading: false,
    treatments: [{ id: 't1', name: 'RPG', description: null, default_duration_minutes: 30, color: null, is_active: true, max_concurrent: 2, practitioners: [] }],
  }),
}));
mock.module('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const b: any = {
        select: () => b, eq: () => b, or: () => b,
        order: () => Promise.resolve({ data: table === 'holiday_calendar' ? holidays : [], error: null }),
      };
      return b;
    },
  },
}));

// Radix necesita DOM real; para verificar visibilidad alcanza con contenedores simples.
const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
mock.module('@/components/ui/tabs', () => ({ Tabs: Pass, TabsList: Pass, TabsTrigger: Pass, TabsContent: Pass }));
mock.module('@/components/ui/select', () => ({ Select: Pass, SelectContent: Pass, SelectItem: Pass, SelectTrigger: Pass, SelectValue: Pass }));
mock.module('@/components/ui/switch', () => ({ Switch: () => null }));
const stub = () => null;
mock.module('@/components/shared/FloatingActionButton', () => ({
  FloatingActionButton: ({ children, ariaLabel }: any) => <button aria-label={ariaLabel}>{children}</button>,
}));
const EditTreatment = ({ open }: { open: boolean }) => (open ? <p>Editar Tratamiento abierto</p> : null);
mock.module('@/components/dialogs/NewProfessionalDialog', () => ({ NewProfessionalDialog: stub }));
mock.module('@/components/dialogs/EditProfessionalDialog', () => ({ EditProfessionalDialog: stub }));
mock.module('@/components/dialogs/NewTreatmentDialog', () => ({ NewTreatmentDialog: stub }));
mock.module('@/components/dialogs/EditTreatmentDialog', () => ({ EditTreatmentDialog: EditTreatment }));
mock.module('@/components/dialogs/NewExceptionDialog', () => ({ NewExceptionDialog: stub }));
mock.module('@/components/dialogs/NewHolidayDialog', () => ({ NewHolidayDialog: stub }));

(globalThis as any).window ??= { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true };

const { Practitioners } = await import('./Practitioners');
const { default: Treatments } = await import('./Treatments');
const { Exceptions } = await import('./Exceptions');

const as = (nextRole: string, imp = false) => { role = nextRole; impersonating = imp; };

async function render(Page: React.ComponentType, interact?: (r: ReactTestRenderer) => void) {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<Page />); });
  if (interact) await act(async () => { interact(r); });
  const text = JSON.stringify(r.toJSON());
  await act(async () => { r.unmount(); });
  return text;
}

const pro = (id: string, isActive: boolean) => ({ id, name: 'Ana Paz', specialty: 'Kinesiología', email: '', phone: '', schedule: [], isActive });
const clickTreatmentCard = (r: ReactTestRenderer) => {
  const card = r.root.findAll(n => typeof n.type === 'string' && typeof n.props.onClick === 'function' && n.findAllByType('h3').length > 0);
  card[0]?.props.onClick();
};

const roles: [string, boolean, boolean][] = [
  ['admin_clinic', false, true],
  ['tenant_owner', false, true],
  ['super_admin', false, true],
  ['receptionist', false, false],
  ['health_pro', false, false],
  ['receptionist', true, false],
];

for (const [r, imp, allowed] of roles) {
  describe(`${r}${imp ? ' (rol elegido por un super_admin)' : ''} ${allowed ? 'puede' : 'no puede'} gestionar`, () => {
    test('profesionales', async () => {
      as(r, imp);
      practitioners = [pro('p1', true), pro('p2', false)];
      const list = await render(Practitioners);
      expect(list).toContain('Ver Agenda');
      for (const label of ['"Nuevo Profesional"', '"aria-label":"Nuevo Profesional"', '"Editar"', '"Reactivar"']) {
        expect(list.includes(label)).toBe(allowed);
      }
      practitioners = [];
      expect((await render(Practitioners)).includes('Agregar Primer Profesional')).toBe(allowed);
    });

    test('tratamientos: abrir la edición desde la tarjeta', async () => {
      as(r, imp);
      const text = await render(Treatments, clickTreatmentCard);
      expect(text).toContain('RPG');
      expect(text.includes('Editar Tratamiento abierto')).toBe(allowed);
    });

    test('feriados, sin cambiar quién crea excepciones', async () => {
      as(r, imp);
      holidays = [{ id: 'f1', date: '2027-01-01', name: 'Año Nuevo', country_code: 'AR', clinic_id: 'demo-clinic' }];
      const text = await render(Exceptions);
      expect(text).toContain('Año Nuevo');
      expect(text).toContain('Nueva Excepción');
      for (const label of ['Agregar feriado', 'Cargar feriados AR', 'Editar feriado', 'Eliminar feriado']) {
        expect(text.includes(label)).toBe(allowed);
      }
      holidays = [];
      expect((await render(Exceptions)).includes('Cargar feriados AR')).toBe(allowed);
    });
  });
}
