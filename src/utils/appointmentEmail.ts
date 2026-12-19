import { supabase } from '@/integrations/supabase/client';

/**
 * Envío manual de correos de turno (información, recordatorio, próximos turnos).
 *
 * Único punto de la app que llama a `send-appointment-email`. Siempre manda la referencia del turno o
 * del paciente: el servidor lee de ahí la clínica, comprueba el permiso de quien envía y deja el registro
 * del envío. La app no registra nada por su cuenta.
 */
export type AppointmentEmailRequest =
  | {
      templateName: 'appointment-info' | 'appointment-reminder';
      appointmentId: string;
      clinicId?: string;
      recipientEmail: string;
      templateData: Record<string, unknown>;
    }
  | {
      templateName: 'upcoming-appointments';
      patientId: string;
      appointmentIds: string[];
      clinicId?: string;
      recipientEmail: string;
      templateData: Record<string, unknown>;
    };

export type AppointmentEmailResult = 'sent' | 'suppressed';

export const SEND_EMAIL_FALLBACK_ERROR = 'No se pudo enviar el correo.';

/** Mensaje que devolvió el servidor en un rechazo (viene en el cuerpo de la respuesta, no en el error). */
async function serverMessage(error: unknown): Promise<string | null> {
  const response = (error as { context?: unknown } | null)?.context;
  if (!response || typeof (response as Response).json !== 'function') return null;
  try {
    const parsed = await (response as Response).json();
    return typeof parsed?.error === 'string' && parsed.error ? parsed.error : null;
  } catch {
    return null;
  }
}

export async function sendAppointmentEmail(request: AppointmentEmailRequest): Promise<AppointmentEmailResult> {
  const reference = 'appointmentId' in request ? request.appointmentId : request.patientId;
  const { data, error } = await supabase.functions.invoke('send-appointment-email', {
    body: { ...request, idempotencyKey: `${request.templateName}-${reference}-${Date.now()}` },
  });
  if (error) throw new Error((await serverMessage(error)) ?? SEND_EMAIL_FALLBACK_ERROR);
  if (data?.success === false && data?.reason === 'email_suppressed') return 'suppressed';
  if (data?.error || data?.success !== true) throw new Error(typeof data?.error === 'string' ? data.error : SEND_EMAIL_FALLBACK_ERROR);
  return 'sent';
}
