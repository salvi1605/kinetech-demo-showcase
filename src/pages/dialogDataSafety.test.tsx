/// <reference types="bun" />
import React from 'react';
import { beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

type Op = { table: string; action: string; payload?: any; filters: string[] };
let ops: Op[] = [];
let failRead: string | null = null;
let savedRows: { id: string }[] = [];
let updateError: any = null;
const toasts: { kind: string; text: string }[] = [];

const practitioner = {
  id: 'p1', clinic_id: 'demo-clinic', user_id: null, users: null, display_name: 'Ana Paz', prefix: null,
  specialties: ['Kinesiología'], phone: null, email: null, license_id: null, color: '#3b82f6', is_active: true, notes: null,
};

mock.module('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const op: Op = { table, action: 'select', filters: [] };
      ops.push(op);
      const result = () => {
        if (op.action === 'select') {
          if (failRead === table) return { data: null, error: { message: 'Failed to fetch' } };
          if (table === 'practitioners') return { data: practitioner, error: null };
          if (table === 'practitioner_treatments') return { data: [{ treatment_type_id: 't1' }, { treatment_type_id: 't2' }], error: null };
          if (table === 'availability_versions') return { data: [{ id: 'base-1' }], error: null };
          return { data: [], error: null };
        }
        if (op.action === 'update' && table === 'practitioners') return { data: updateError ? null : savedRows, error: updateError };
        return { data: [{ id: 'x' }], error: null };
      };
      const b: any = {
        select: () => b,
        insert: (payload: any) => { op.action = 'insert'; op.payload = payload; return b; },
        update: (payload: any) => { op.action = 'update'; op.payload = payload; return b; },
        delete: () => { op.action = 'delete'; return b; },
        eq: (col: string, val: any) => { op.filters.push(`${col}=${val}`); return b; },
        is: () => b,
        in: (col: string, val: any[]) => { op.filters.push(`${col} in (${val.join(',')})`); return b; },
        order: () => b, limit: () => b, range: () => b,
        single: () => Promise.resolve(result()),
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
        then: (resolve: any, reject: any) => Promise.resolve(result()).then(resolve, reject),
      };
      return b;
    },
  },
}));

const state = { userRole: 'admin_clinic', isImpersonatingRole: false, currentClinicId: 'demo-clinic', practitioners: [], patients: [] };
const dispatch = () => {};
mock.module('@/contexts/AppContext', () => ({ runAutoNoAsistio: () => 0, useApp: () => ({ state, dispatch }) }));
mock.module('react-router-dom', () => ({ useNavigate: () => () => {}, useLocation: () => ({ pathname: '/' }), NavLink: ({ children }: any) => <a>{children}</a> }));
const uiToast = (t: any) => { toasts.push({ kind: t.variant === 'destructive' ? 'error' : 'success', text: `${t.title} ${t.description ?? ''}` }); };
mock.module('@/hooks/use-toast', () => ({ useToast: () => ({ toast: uiToast }), toast: uiToast }));
mock.module('sonner', () => ({
  toast: {
    success: (text: string) => { toasts.push({ kind: 'success', text }); },
    error: (text: string) => { toasts.push({ kind: 'error', text }); },
  },
}));

// Radix necesita DOM real; para estos flujos alcanza con contenedores simples.
const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
const stub = () => null;
mock.module('@/components/ui/dialog', () => ({
  Dialog: ({ open = true, children }: any) => (open ? <>{children}</> : null),
  DialogContent: Pass, DialogDescription: Pass, DialogFooter: Pass, DialogHeader: Pass, DialogTitle: Pass,
}));
const Select = ({ onValueChange, children }: any) => <div data-select onChange={onValueChange}>{children}</div>;
mock.module('@/components/ui/select', () => ({ Select, SelectContent: Pass, SelectItem: Pass, SelectTrigger: Pass, SelectValue: Pass }));
const TabsList = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
const TabsTrigger = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
mock.module('@/components/ui/tabs', () => ({ Tabs: Pass, TabsContent: Pass, TabsList, TabsTrigger }));
mock.module('@/components/ui/tooltip', () => ({ Tooltip: Pass, TooltipContent: Pass, TooltipProvider: Pass, TooltipTrigger: Pass }));
mock.module('@/components/ui/switch', () => ({ Switch: stub }));
mock.module('@/components/ui/checkbox', () => ({
  Checkbox: ({ checked, onCheckedChange }: any) => <input type="checkbox" checked={checked} onChange={onCheckedChange} />,
}));
mock.module('@/components/ui/alert-dialog', () => Object.fromEntries(
  ['', 'Action', 'Cancel', 'Content', 'Description', 'Footer', 'Header', 'Title'].map(n => [`AlertDialog${n}`, stub])
));
mock.module('@/components/practitioners/PractitionerColorPickerModal', () => ({ PractitionerColorPickerModal: stub }));
mock.module('@/components/practitioners/AvailabilityEditor', () => ({ AvailabilityEditor: stub }));
mock.module('@/components/practitioners/PractitionerTreatmentEditor', () => ({
  PractitionerTreatmentEditor: ({ selectedTreatmentIds, onChange }: any) => (
    <button type="button" data-ids={selectedTreatmentIds.join(',')} onClick={() => onChange(['t1'])}>Desmarcar t2</button>
  ),
}));
mock.module('@/hooks/useAvailableUsersForPractitioner', () => ({ useAvailableUsersForPractitioner: () => ({ users: [], loading: false }) }));
mock.module('@/hooks/useUnlinkedPractitioners', () => ({
  useUnlinkedPractitioners: () => ({ practitioners: [{ id: 'p1', display_name: 'Ana Paz', specialty: '' }], loading: false }),
}));

let treatmentsHook: any;
mock.module('@/hooks/useTreatments', () => ({ useTreatments: () => treatmentsHook }));

const noPatients: any[] = [];
mock.module('@/hooks/usePatients', () => ({ usePatients: () => ({ patients: noPatients, loading: false, refetch: () => {} }) }));
mock.module('@/hooks/useInactivePatients', () => ({ useInactivePatients: () => ({ patients: noPatients, loading: false, refetch: () => {} }) }));
mock.module('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
mock.module('@/components/shared/FloatingActionButton', () => ({ FloatingActionButton: stub }));
mock.module('@/components/patients/NewPatientDialogV2', () => ({ NewPatientDialogV2: stub }));
mock.module('@/components/patients/EditPatientDialogV2', () => ({ EditPatientDialogV2: stub }));
mock.module('@/components/patients/ClinicalHistoryDialog', () => ({ ClinicalHistoryDialog: stub }));

(globalThis as any).window ??= { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true };

// Otras pruebas de la suite reemplazan estos diálogos por contenedores vacíos: aquí se usan los reales
const realDialog = (name: string) => import(`../components/dialogs/${name}.tsx?real`);
const editTreatment = await realDialog('EditTreatmentDialog');
const newTreatment = await realDialog('NewTreatmentDialog');
mock.module('@/components/dialogs/EditTreatmentDialog', () => ({ EditTreatmentDialog: editTreatment.EditTreatmentDialog }));
mock.module('@/components/dialogs/NewTreatmentDialog', () => ({ NewTreatmentDialog: newTreatment.NewTreatmentDialog }));
const { LinkPractitionerModal } = await realDialog('LinkPractitionerModal');
const { EditProfessionalDialog } = await realDialog('EditProfessionalDialog');
const { NewProfessionalDialog } = await realDialog('NewProfessionalDialog');
const { default: Treatments } = await import('./Treatments');
const { Patients } = await import('./Patients');

const textOf = (node: any): string => (typeof node === 'string' ? node : (node?.children ?? []).map(textOf).join(''));
const button = (r: ReactTestRenderer, label: string) => {
  const found = r.root.findAll(n => n.type === 'button' && textOf(n).includes(label));
  expect(found).toHaveLength(1);
  return found[0];
};
async function render(element: React.ReactElement) {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(element); });
  return r;
}
const submit = (r: ReactTestRenderer) => act(async () => {
  await r.root.findByType('form').props.onSubmit({ preventDefault: () => {}, persist: () => {} });
});
const writes = () => ops.filter(o => o.action !== 'select');

beforeEach(() => {
  ops = [];
  toasts.length = 0;
  failRead = null;
  savedRows = [{ id: 'p1' }];
  updateError = null;
  treatmentsHook = {
    loading: false,
    practitionersError: false,
    clinicPractitioners: [{ id: 'p1', display_name: 'Ana Paz', color: null }, { id: 'p2', display_name: 'Luis Sosa', color: null }],
    treatments: [{
      id: 't1', name: 'RPG', description: null, default_duration_minutes: 30, color: null, is_active: true, max_concurrent: 2,
      practitioners: [{ id: 'p1', display_name: 'Ana Paz', color: null }],
    }],
  };
  spyOn(console, 'error').mockImplementation(() => {});
});

describe('Vincular a Profesional', () => {
  const link = async () => {
    const onSuccess = mock(() => {});
    const onOpenChange = mock(() => {});
    const r = await render(
      <LinkPractitionerModal open onOpenChange={onOpenChange} userId="u1" userName="Ana" clinicId="demo-clinic" onSuccess={onSuccess} />
    );
    // El profesional consultado todavía no tiene usuario
    await act(async () => { r.root.findByType(Select).props.onValueChange('p1'); });
    await act(async () => { await r.root.findAll(n => n.type === 'button' && textOf(n) === 'Vincular')[0].props.onClick(); });
    return { onSuccess, onOpenChange };
  };

  test('con la fila guardada, muestra éxito y cierra', async () => {
    const { onSuccess, onOpenChange } = await link();
    expect(writes()).toHaveLength(1);
    expect(writes()[0].payload.user_id).toBe('u1');
    expect(toasts).toEqual([{ kind: 'success', text: 'Profesional vinculado exitosamente' }]);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test('sin filas guardadas, muestra un error y no cierra', async () => {
    savedRows = [];
    const { onSuccess, onOpenChange } = await link();
    expect(toasts).toHaveLength(1);
    expect(toasts[0].kind).toBe('error');
    expect(toasts[0].text).toContain('No se guardaron los cambios');
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  test('un error de la base no muestra el texto técnico', async () => {
    updateError = { message: 'duplicate key value violates unique constraint' };
    const { onOpenChange } = await link();
    expect(toasts).toEqual([{ kind: 'error', text: 'No se pudo vincular el profesional. Inténtalo de nuevo.' }]);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe('Editar Profesional', () => {
  const open = () => render(<EditProfessionalDialog professional={{ id: 'p1', name: 'Ana Paz' } as any} onClose={() => {}} />);

  for (const [table, message] of [
    ['practitioner_treatments', 'No se pudieron cargar los tratamientos de este profesional.'],
    ['availability_versions', 'No se pudieron cargar los datos del profesional.'],
    ['practitioners', 'No se pudieron cargar los datos del profesional.'],
  ]) {
    test(`si falla la lectura de ${table}, avisa y no permite guardar ni borra vínculos`, async () => {
      failRead = table;
      const r = await open();
      expect(textOf(r.root)).toContain(message);
      expect(button(r, 'Guardar Cambios').props.disabled).toBe(true);
      await submit(r);
      expect(writes()).toEqual([]);
    });
  }

  const insertedTreatments = () => ops
    .filter(o => o.table === 'practitioner_treatments' && o.action === 'insert')
    .flatMap(o => o.payload.map((p: any) => p.treatment_type_id));

  test('si la lectura funciona, guardar conserva los tratamientos', async () => {
    const r = await open();
    expect(button(r, 'Guardar Cambios').props.disabled).toBeFalsy();
    await submit(r);
    expect(insertedTreatments()).toEqual(['t1', 't2']);
    expect(toasts.map(t => t.kind)).toEqual(['success']);
  });

  test('desmarcar un tratamiento a propósito sigue quitándolo', async () => {
    const r = await open();
    await act(async () => { button(r, 'Desmarcar t2').props.onClick(); });
    await submit(r);
    expect(insertedTreatments()).toEqual(['t1']);
  });
});

describe('Tratamientos entrando directo', () => {
  const openNew = async () => {
    const r = await render(<Treatments />);
    await act(async () => { button(r, 'Nuevo Tratamiento').props.onClick(); });
    return r;
  };
  const openEdit = async () => {
    const r = await render(<Treatments />);
    const card = r.root.findAll(n => n.type === 'div' && typeof n.props.onClick === 'function')[0];
    await act(async () => { card.props.onClick(); });
    return r;
  };

  test('Nuevo y Editar muestran los profesionales reales aunque el estado global esté vacío', async () => {
    for (const r of [await openNew(), await openEdit()]) {
      expect(textOf(r.root)).toContain('Luis Sosa');
      expect(textOf(r.root)).not.toContain('No hay profesionales configurados');
    }
  });

  test('si la carga falla, avisa en vez de afirmar que no hay profesionales, y editar no guarda', async () => {
    treatmentsHook = { ...treatmentsHook, practitionersError: true, clinicPractitioners: [], treatments: [{ ...treatmentsHook.treatments[0], practitioners: [] }] };
    for (const r of [await openNew(), await openEdit()]) {
      const text = textOf(r.root);
      expect(text).toContain('No se pudieron cargar los profesionales. Recarga la página');
      expect(text).not.toContain('No hay profesionales configurados');
      expect(text).not.toContain('Todos los profesionales');
    }
    const r = await openEdit();
    expect(button(r, 'Guardar cambios').props.disabled).toBe(true);
    await submit(r);
    expect(writes()).toEqual([]);
  });

  test('una clínica sin profesionales lo sigue diciendo', async () => {
    treatmentsHook = { ...treatmentsHook, clinicPractitioners: [] };
    expect(textOf((await openNew()).root)).toContain('No hay profesionales configurados');
  });

  test('al guardar, reemplaza solo activos y no reinserta un profesional inactivo', async () => {
    treatmentsHook = {
      ...treatmentsHook,
      treatments: [{
        ...treatmentsHook.treatments[0],
        practitioners: [
          { id: 'p1', display_name: 'Ana Paz', color: null },
          { id: 'p3', display_name: 'Profesional inactivo', color: null },
        ],
      }],
    };
    const r = await openEdit();
    await submit(r);
    const deletion = writes().find(o => o.table === 'practitioner_treatments' && o.action === 'delete');
    expect(deletion?.filters).toEqual(['treatment_type_id=t1', 'practitioner_id in (p1,p2)']);
    const inserted = writes()
      .filter(o => o.table === 'practitioner_treatments' && o.action === 'insert')
      .flatMap(o => o.payload.map((p: any) => p.practitioner_id));
    expect(inserted).toEqual(['p1']);
    expect(toasts.map(t => t.kind)).toEqual(['success']);
  });

  test('desmarcar un profesional activo sigue quitando su vínculo', async () => {
    const r = await openEdit();
    const checkbox = r.root.findAll(n => n.type === 'input' && n.props.type === 'checkbox')[0];
    await act(async () => { checkbox.props.onChange(); });
    await submit(r);
    expect(writes().some(o => o.table === 'practitioner_treatments' && o.action === 'delete')).toBe(true);
    expect(writes().some(o => o.table === 'practitioner_treatments' && o.action === 'insert')).toBe(false);
  });
});

describe('Pestañas de profesionales en pantallas chicas', () => {
  test('Nuevo y Editar usan desplazamiento horizontal y mantienen la grilla desde sm', async () => {
    for (const dialog of [
      <NewProfessionalDialog onClose={() => {}} />,
      <EditProfessionalDialog professional={{ id: 'p1', name: 'Ana Paz' } as any} onClose={() => {}} />,
    ]) {
      const r = await render(dialog);
      expect(r.root.findByType('form').props.className).toContain('min-w-0');
      const list = r.root.findByType(TabsList);
      expect(list.props.className).toContain('overflow-x-auto');
      expect(list.props.className).toContain('sm:grid');
      expect(list.props.className).toContain('sm:grid-cols-5');
      const triggers = r.root.findAllByType(TabsTrigger);
      expect(triggers).toHaveLength(5);
      expect(triggers.every(t => t.props.className.includes('shrink-0'))).toBe(true);
      await act(async () => { r.unmount(); });
    }
  });
});

describe('Pacientes sin registros', () => {
  test('invita a agregar el primer paciente y no menciona el modo demo', async () => {
    const text = textOf((await render(<Patients />)).root);
    expect(text).toContain('Agrega el primer paciente para comenzar.');
    expect(text.toLowerCase()).not.toContain('demo');
  });
});
