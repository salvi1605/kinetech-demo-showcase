/// <reference types="bun" />
import React from 'react';
import { describe, expect, mock, test } from 'bun:test';
import { act, create } from 'react-test-renderer';

// Un estado con el modo encendido, como quedaba al usar el interruptor: ya no debe tener ningún efecto
const state = {
  userRole: 'admin_clinic', isDemoMode: true, sidebarExpanded: true, isAuthenticated: true, isSuperAdmin: false,
  isImpersonatingRole: false, currentClinicId: 'demo-clinic', currentClinicName: 'Clínica Simulada',
  currentUser: { email: 'ana@example.test' }, appointments: [], practitioners: [],
};
mock.module('@/contexts/AppContext', () => ({ useApp: () => ({ state, dispatch: () => {} }), runAutoNoAsistio: () => 0 }));
mock.module('@/lib/devTools', () => ({ isDevToolsEnabled: true }));
mock.module('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
mock.module('@/integrations/supabase/client', () => ({ supabase: { auth: { signOut: async () => ({}) } } }));
mock.module('react-router-dom', () => ({
  useLocation: () => ({ pathname: '/calendar' }), useNavigate: () => () => {},
  NavLink: ({ children }: any) => <a>{children}</a>,
}));
const Pass = ({ children }: any) => <>{children}</>;
mock.module('framer-motion', () => ({ motion: { div: Pass } }));
mock.module('@/components/shared/AnimatedMenuItems', () => ({ AnimatedMenuItems: Pass }));
mock.module('@/components/ui/popover', () => ({ Popover: Pass, PopoverContent: Pass, PopoverTrigger: Pass }));
mock.module('@/components/ui/calendar', () => ({ Calendar: () => null }));
mock.module('@/components/ui/select', () => ({ Select: Pass, SelectContent: Pass, SelectItem: Pass, SelectTrigger: Pass, SelectValue: () => null }));
mock.module('@/components/ui/sheet', () => ({ Sheet: Pass, SheetContent: Pass, SheetHeader: Pass, SheetTitle: Pass, SheetTrigger: Pass }));
mock.module('@/components/ui/tooltip', () => ({ Tooltip: Pass, TooltipContent: Pass, TooltipProvider: Pass, TooltipTrigger: Pass }));
mock.module('@/components/ui/sidebar', () => Object.fromEntries(
  ['Sidebar', 'SidebarContent', 'SidebarGroup', 'SidebarGroupContent', 'SidebarGroupLabel', 'SidebarMenu', 'SidebarMenuButton', 'SidebarMenuItem', 'SidebarTrigger']
    .map(n => [n, Pass])
));

const { Topbar } = await import('./Topbar.tsx?nodemo' as string);
const { BottomNav } = await import('./BottomNav.tsx?nodemo' as string);
const { AppSidebar } = await import('./AppSidebar.tsx?nodemo' as string);

const textOf = (node: any): string => (typeof node === 'string' ? node : (node?.children ?? []).map(textOf).join(' '));
const textFor = async (element: React.ReactElement) => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(element); });
  const text = textOf(r.root);
  await act(async () => { r.unmount(); });
  return text;
};

describe('Modo Demo eliminado', () => {
  test('la barra superior no lo ofrece y conserva las demás herramientas de prueba', async () => {
    const text = await textFor(<Topbar />);
    expect(text).not.toMatch(/demo/i);
    for (const kept of ['Test: Fecha', 'Simular cambio de día', 'Clínica Simulada', 'Administrador']) expect(text).toContain(kept);
  });

  test('la barra inferior no muestra el distintivo y conserva su navegación', async () => {
    const text = await textFor(<BottomNav />);
    expect(text).not.toMatch(/demo/i);
    for (const kept of ['Agenda', 'Pacientes', 'Profesionales', 'Más']) expect(text).toContain(kept);
  });

  test('la barra lateral no muestra el distintivo y conserva su navegación', async () => {
    const text = await textFor(<AppSidebar />);
    expect(text).not.toMatch(/demo/i);
    for (const kept of ['Agenda', 'Reportes', 'Usuarios', 'Cerrar sesión']) expect(text).toContain(kept);
  });
});
