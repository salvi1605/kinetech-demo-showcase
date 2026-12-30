/**
 * Orígenes web propios autorizados a llamar funciones con sesión de usuario.
 * Lista exacta, sin comodines: un origen que no esté aquí no recibe autorización.
 */
export const ALLOWED_ORIGINS: readonly string[] = [
  'https://agendixpro.app',
  'https://agendixpro.lovable.app',
  'https://id-preview--329e94e7-01e8-4e59-bbcd-319023dcdc81.lovable.app',
];

const ALLOWED_HEADERS =
  'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version';

export function getCorsHeaders(req: Request): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': ALLOWED_HEADERS,
    // La respuesta depende del origen: evita que una caché la reutilice para otro.
    'Vary': 'Origin',
  };
  const origin = req.headers.get('Origin');
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}
