/// <reference types="bun" />
import React from 'react';
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { es, en } from '@/i18n';

mock.module('react-router-dom', () => ({ useNavigate: () => () => {}, useLocation: () => ({ pathname: '/' }), NavLink: ({ children }: any) => <a>{children}</a> }));
mock.module('@/contexts/AppContext', () => ({
  runAutoNoAsistio: () => 0,
  useApp: () => ({ state: { isAuthenticated: false } }),
}));
mock.module('@/components/shared/SeoHead', () => ({ SeoHead: () => null }));
const toasts: { title: string; description: string; variant?: string }[] = [];
const toast = (t: any) => { toasts.push(t); };
mock.module('@/hooks/use-toast', () => ({ useToast: () => ({ toast }), toast }));
let locale: 'es' | 'en' = 'es';
mock.module('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ locale, t: locale === 'es' ? es : en, toggleLocale: () => {} }) }));
const signInWithPassword = mock(async (): Promise<any> => ({ data: {}, error: null }));
const signUp = mock(async (): Promise<any> => ({ data: {}, error: null }));
mock.module('@/integrations/supabase/client', () => ({
  supabase: {
    auth: {
      signInWithPassword,
      signUp,
      resetPasswordForEmail: mock(),
    },
  },
}));

const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
mock.module('@/components/ui/tabs', () => ({
  Tabs: Pass,
  TabsContent: Pass,
  TabsList: Pass,
  TabsTrigger: Pass,
}));
mock.module('@/components/ui/dialog', () => ({
  Dialog: Pass,
  DialogContent: Pass,
  DialogDescription: Pass,
  DialogFooter: Pass,
  DialogHeader: Pass,
  DialogTitle: Pass,
}));

const { Login } = await import('./Login');

describe('login', () => {
  test('no muestra el acceso a crear clínica y conserva el resto del acceso', async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<Login />);
    });

    const text = JSON.stringify(renderer.toJSON());
    expect(text).not.toContain('¿Crear mi clínica?');
    expect(text).toContain('Acceso al Sistema');
    expect(text).toContain('Inicia sesión o crea una cuenta para comenzar');
    expect(text).toContain('Iniciar Sesión');
    expect(text).toContain('Crear Cuenta');
    expect(text).toContain('¿Olvidaste tu contraseña?');
    expect(text).toContain('Nombre Completo');
    expect(text).toContain('Confirmar Contraseña');

    const loginForm = renderer.root.findAllByType('form')[0];
    expect(loginForm.findAll(node => node.type === 'input' && node.props.id === 'login-email')).toHaveLength(1);
    expect(loginForm.findAll(node => node.type === 'input' && node.props.id === 'login-password')).toHaveLength(1);

    await act(async () => { renderer.unmount(); });
  });
});

describe('mensajes de acceso y registro', () => {
  beforeEach(() => {
    toasts.length = 0;
    locale = 'es';
    (globalThis as any).window ??= {};
    (globalThis as any).window.location ??= { origin: 'https://demo.test' };
  });

  const fillAndSubmit = async (formIndex: number, values: Record<string, string>) => {
    let r!: ReactTestRenderer;
    await act(async () => { r = create(<Login />); });
    for (const [id, value] of Object.entries(values)) {
      await act(async () => { r.root.find(n => n.type === 'input' && n.props.id === id).props.onChange({ target: { value } }); });
    }
    await act(async () => { await r.root.findAllByType('form')[formIndex].props.onSubmit({ preventDefault: () => {} }); });
    await act(async () => { r.unmount(); });
  };
  const signup = () => fillAndSubmit(1, {
    'signup-fullname': 'Ana Paz', 'signup-email': 'ana@demo.test', 'signup-password': 'Clave1234', 'signup-confirm-password': 'Clave1234',
  });
  const login = () => fillAndSubmit(0, { 'login-email': 'ana@demo.test', 'login-password': 'Clave1234' });

  test('al registrarse avisa que falta habilitar el acceso y no promete crear una clínica', async () => {
    signUp.mockResolvedValueOnce({ data: { user: { identities: [{}] }, session: null }, error: null });
    await signup();
    expect(toasts).toHaveLength(1);
    expect(toasts[0].title).toBe('Cuenta creada');
    expect(toasts[0].description).toContain('El acceso lo habilita el administrador de tu clínica o el equipo de AgendixPro.');
    expect(toasts[0].description.toLowerCase()).not.toContain('primera clínica');
  });

  test('un email que ya tenía cuenta no se anuncia como cuenta creada', async () => {
    signUp.mockResolvedValueOnce({ data: { user: { identities: [] }, session: null }, error: null });
    await signup();
    expect(toasts).toEqual([{ title: 'Error', description: 'Este email ya está registrado. Intenta iniciar sesión.', variant: 'destructive' }]);
  });

  test('un error desconocido del servidor nunca se muestra crudo, en español ni en inglés', async () => {
    const raw = { message: 'Database error saving new user' };
    signUp.mockResolvedValueOnce({ data: {}, error: raw });
    await signup();
    signInWithPassword.mockResolvedValueOnce({ data: {}, error: raw });
    await login();
    locale = 'en';
    signInWithPassword.mockResolvedValueOnce({ data: {}, error: raw });
    await login();
    expect(toasts.map(t => t.description)).toEqual([
      'No se pudo crear la cuenta. Inténtalo de nuevo.',
      'No se pudo iniciar sesión. Inténtalo de nuevo.',
      "Couldn't sign you in. Please try again.",
    ]);
  });

  test('credenciales incorrectas conserva su mensaje', async () => {
    signInWithPassword.mockResolvedValueOnce({ data: {}, error: { code: 'invalid_credentials', message: 'Invalid login credentials' } });
    await login();
    expect(toasts[0].description).toBe('Credenciales inválidas. Verifica tu email y contraseña.');
  });
});
