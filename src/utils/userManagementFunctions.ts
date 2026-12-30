import { supabase } from '@/integrations/supabase/client';
import { es } from '@/i18n';
import { authErrorMessage } from '@/lib/auth/authErrors';
import { SaveError } from '@/utils/saveErrors';

const SESSION_EXPIRED = 'Tu sesión venció. Vuelve a iniciar sesión e inténtalo de nuevo.';
const EMAIL_IN_USE = 'Ya existe una cuenta con este email.';
const NOT_ALLOWED = 'No tienes permiso para gestionar usuarios.';

/** Mensajes del servidor que ya están escritos para quien usa la app. */
const READY_MESSAGES = new Set([
  'El email es obligatorio',
  'El rol es obligatorio',
  'La contraseña debe tener al menos 8 caracteres',
  'Este usuario ya tiene acceso a esta clínica',
  'Ese email ya pertenece a otro usuario',
  'No se pudo cambiar el email de acceso. El perfil no se modificó.',
  'No puedes desactivarte a ti mismo',
  'Debe asignar al menos un rol',
  'El rol indicado no es válido',
  'No tienes permisos sobre este usuario',
  'No tienes permisos para asignar ese rol',
  'No tienes permisos sobre la clínica destino',
  'No puedes agregar este email desde tu cuenta. Si necesitas darle acceso, pide ayuda al administrador del sistema.',
]);

const TRANSLATED: Record<string, string> = {
  'No authorization header': SESSION_EXPIRED,
  Unauthorized: SESSION_EXPIRED,
  'User not found': SESSION_EXPIRED,
  'User record not found': SESSION_EXPIRED,
  'Insufficient permissions': NOT_ALLOWED,
  'Only admins, tenant owners, or super admins can create users': NOT_ALLOWED,
  'Solo un super_admin puede asignar el rol super_admin': 'Solo un Super Admin puede asignar ese rol.',
  'clinicId es obligatorio': 'Selecciona una clínica.',
};

/** Texto en español para un mensaje del servidor; lo desconocido usa `fallback`, nunca el texto crudo. */
export const userServerMessage = (message: string | null, fallback: string): string => {
  if (!message) return fallback;
  if (READY_MESSAGES.has(message)) return message;
  if (TRANSLATED[message]) return TRANSLATED[message];
  return authErrorMessage({ message }, { ...es.auth.errors, alreadyRegistered: EMAIL_IN_USE, loginFailed: fallback }, 'loginFailed');
};

/** El motivo de un rechazo viene en el cuerpo de la respuesta, no en el error. */
const bodyError = async (error: unknown): Promise<string | null> => {
  const response = (error as { context?: unknown } | null)?.context;
  if (!response || typeof (response as Response).json !== 'function') return (error as Error)?.message ?? null;
  try {
    const body = await (response as Response).json();
    return typeof body?.error === 'string' ? body.error : null;
  } catch {
    return null;
  }
};

/**
 * Único camino de la app a `create-user` y `update-user`. Si algo falla lanza un `SaveError` con un
 * mensaje listo para mostrar.
 */
export async function invokeUserFunction(
  name: 'create-user' | 'update-user',
  body: Record<string, unknown>,
  fallback: string
): Promise<any> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) throw new SaveError(userServerMessage(await bodyError(error), fallback));
  if (data?.error) throw new SaveError(userServerMessage(String(data.error), fallback));
  return data;
}
