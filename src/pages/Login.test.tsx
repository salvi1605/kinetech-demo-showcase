/// <reference types="bun" />
import React from 'react';
import { describe, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

mock.module('react-router-dom', () => ({ useNavigate: () => () => {} }));
mock.module('@/contexts/AppContext', () => ({
  useApp: () => ({ state: { isAuthenticated: false } }),
}));
mock.module('@/components/shared/SeoHead', () => ({ SeoHead: () => null }));
mock.module('@/hooks/use-toast', () => ({ useToast: () => ({ toast: () => {} }), toast: () => {} }));
mock.module('@/integrations/supabase/client', () => ({
  supabase: {
    auth: {
      signInWithPassword: mock(),
      signUp: mock(),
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
