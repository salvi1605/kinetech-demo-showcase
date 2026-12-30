/// <reference types="bun" />
import React from 'react';
import { describe, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

let role = 'receptionist';
const emptyAppointments: any[] = [];
const emptyPractitioners: any[] = [];
const emptyPatients: any[] = [];
const emptyTreatments: any[] = [];
const emptyMap = new Map();
const searchParams = new URLSearchParams();
const baseState = {
  userRole: role,
  isImpersonatingRole: false,
  currentClinicId: 'demo-clinic',
  calendarWeekStart: '2027-01-04',
  patients: emptyPatients,
  practitioners: emptyPractitioners,
  appointments: emptyAppointments,
  availability: [],
  selectedSlots: new Set<string>(),
  filterPractitionerId: undefined,
  filterPatientSearch: undefined,
  selectedPractitionerId: undefined,
  selectedTreatmentType: undefined,
  currentUserId: 'demo-user',
};

let legacyState: Record<string, unknown> = {};
mock.module('@/contexts/AppContext', () => ({
  runAutoNoAsistio: () => 0,
  useApp: () => ({ state: { ...baseState, ...legacyState, userRole: role }, dispatch: () => {} }),
}));
mock.module('react-router-dom', () => ({
  useLocation: () => ({ pathname: '/' }), NavLink: ({ children }: any) => <a>{children}</a>,
  useNavigate: () => () => {},
  useSearchParams: () => [searchParams, () => {}],
}));
mock.module('@/integrations/supabase/client', () => ({
  supabase: { rpc: () => Promise.resolve({ data: null, error: null }) },
}));
mock.module('@/hooks/use-toast', () => ({ useToast: () => ({ toast: () => {} }), toast: () => {} }));
mock.module('@/components/shared/SeoHead', () => ({ SeoHead: () => null }));
mock.module('@/hooks/useAppointmentsForClinic', () => ({
  useAppointmentsForClinic: () => ({ appointments: emptyAppointments, isLoading: false, refetch: () => {} }),
}));
mock.module('@/hooks/useScheduleExceptions', () => ({
  useScheduleExceptions: () => ({ exceptionsMap: emptyMap, isBlocked: () => ({ blocked: false }) }),
}));
mock.module('@/hooks/usePractitioners', () => ({
  usePractitioners: () => ({ practitioners: emptyPractitioners, loading: false }),
}));
mock.module('@/hooks/usePatients', () => ({
  usePatients: () => ({ patients: emptyPatients, loading: false }),
}));
mock.module('@/hooks/useTreatments', () => ({ useTreatments: () => ({ treatments: emptyTreatments }) }));
mock.module('@/hooks/useFirstVisitPatients', () => ({ useFirstVisitPatients: () => emptyMap }));
mock.module('@/hooks/useWaitlist', () => ({ useWaitlistCounts: () => ({ data: undefined }) }));
mock.module('@/hooks/useClinicSettings', () => ({
  useClinicSettings: () => ({
    settings: { workday_start: '08:00', workday_end: '18:00', min_slot_minutes: 30, sub_slots_per_block: 5 },
    isLoading: false,
  }),
  generateTimeSlots: () => ['08:00'],
  formatTimeShort: (time: string) => time,
}));
mock.module('@/lib/appointmentService', () => ({ updateAppointmentStatus: () => {} }));
mock.module('@/lib/noShowCharge', () => ({ canEditCharge: () => false }));

const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
const stub = () => null;
mock.module('@/components/ui/checkbox', () => ({ Checkbox: stub }));
mock.module('@/components/ui/select', () => ({ Select: Pass, SelectContent: Pass, SelectItem: Pass, SelectTrigger: Pass, SelectValue: Pass }));
mock.module('@/components/ui/dialog', () => ({ Dialog: Pass, DialogContent: Pass, DialogDescription: Pass, DialogFooter: Pass, DialogHeader: Pass, DialogTitle: Pass }));
mock.module('@/components/ui/sheet', () => ({ Sheet: Pass, SheetContent: Pass, SheetHeader: Pass, SheetTitle: Pass, SheetTrigger: Pass }));
mock.module('@/components/ui/tabs', () => ({ Tabs: Pass, TabsContent: Pass, TabsList: Pass, TabsTrigger: Pass }));
mock.module('@/components/ui/skeleton', () => ({ Skeleton: stub }));
mock.module('@/components/ui/tooltip', () => ({ Tooltip: Pass, TooltipContent: Pass, TooltipProvider: Pass, TooltipTrigger: Pass }));
mock.module('@/components/dialogs/NewAppointmentDialog', () => ({
  NewAppointmentDialog: ({ open }: { open: boolean }) => open ? <p>Nuevo Turno abierto</p> : null,
}));
mock.module('@/components/dialogs/AppointmentDetailDialog', () => ({ AppointmentDetailDialog: stub }));
mock.module('@/components/dialogs/MassCreateAppointmentDialog', () => ({ MassCreateAppointmentDialog: stub }));
mock.module('@/components/shared/NoShowChargeButton', () => ({ NoShowChargeButton: stub, ChargedBadge: stub }));
mock.module('@/components/shared/LoadingSkeleton', () => ({ LoadingSkeleton: stub }));
mock.module('@/components/shared/KinesioCombobox', () => ({ KinesioCombobox: stub }));
mock.module('@/components/shared/TreatmentMultiSelect', () => ({ TreatmentMultiSelect: stub }));
mock.module('@/components/shared/DynamicTreatmentSelect', () => ({ DynamicTreatmentSelect: stub }));
mock.module('@/components/navigation/WeekNavigatorCompact', () => ({ WeekNavigatorCompact: stub }));
mock.module('@/components/shared/FloatingActionButton', () => ({
  FloatingActionButton: ({ children, ariaLabel, onClick }: { children: React.ReactNode; ariaLabel: string; onClick: () => void }) => (
    <button aria-label={ariaLabel} onClick={onClick}>{children}</button>
  ),
}));
mock.module('@/components/calendar/PendingNotesHealthProBanner', () => ({ PendingNotesHealthProBanner: stub }));
mock.module('@/components/calendar/PendingNotesAdminBanner', () => ({ PendingNotesAdminBanner: stub }));
mock.module('@/components/waitlist/WaitlistPanel', () => ({ WaitlistPanel: stub }));
mock.module('@/components/waitlist/WaitlistIndicator', () => ({ WaitlistIndicator: stub }));

(globalThis as any).window ??= { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true };

let Calendar: React.ComponentType | undefined;

async function renderCalendar() {
  if (!Calendar) ({ Calendar } = await import('./Calendar'));
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<Calendar />); });
  return renderer;
}

function emptyStateAction(renderer: ReactTestRenderer) {
  return renderer.root.findAll(node =>
    node.type === 'button' && node.props['aria-label'] === 'Crear el primer turno del calendario'
  );
}

describe('estado vacío de la agenda', () => {
  test('recepción tiene el botón habilitado y abre Nuevo Turno', async () => {
    role = 'receptionist';
    const renderer = await renderCalendar();
    const text = JSON.stringify(renderer.toJSON());
    expect(text).toContain('No hay turnos programados');
    expect(text).toContain('Crea tu primer turno desde el botón');
    expect(text).not.toContain('modo demo');
    const action = emptyStateAction(renderer);
    expect(action).toHaveLength(1);
    expect(action[0].props.disabled).toBeFalsy();
    await act(async () => { action[0].props.onClick(); });
    expect(JSON.stringify(renderer.toJSON())).toContain('Nuevo Turno abierto');
    await act(async () => { renderer.unmount(); });
  });

  test('el profesional no ve un botón muerto ni la invitación al modo demo', async () => {
    role = 'health_pro';
    const renderer = await renderCalendar();
    const text = JSON.stringify(renderer.toJSON());
    expect(text).toContain('No hay turnos programados');
    expect(text).toContain('Todavía no hay turnos programados para esta semana.');
    expect(text).not.toContain('Crear primer turno');
    expect(text).not.toContain('modo demo');
    expect(emptyStateAction(renderer)).toHaveLength(0);
    await act(async () => { renderer.unmount(); });
  });

  test('el antiguo modo demo ya no puede ocultar el estado vacío', async () => {
    role = 'receptionist';
    legacyState = { isDemoMode: true };
    const renderer = await renderCalendar();
    expect(JSON.stringify(renderer.toJSON())).toContain('No hay turnos programados');
    await act(async () => { renderer.unmount(); });
    legacyState = {};
  });
});
