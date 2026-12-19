import * as z from 'zod';
import { format } from 'date-fns';

/**
 * Reglas puras de la interfaz de recordatorios automáticos por email:
 * quién administra la sección, validación del horario de silencio, texto de la
 * autorización del paciente y traducción del registro a lenguaje claro.
 * El envío en sí vive en la función `auto-email-reminders`; aquí no se decide
 * ningún destinatario.
 */

/** Roles que ven y editan la sección y su registro (super_admin entra por RoleGuard). */
export const AUTO_REMINDER_ADMIN_ROLES = ['admin_clinic', 'tenant_owner'] as const;

export const canManageAutoReminders = (
  role: string | null | undefined,
  isImpersonatingRole = false,
): boolean => {
  if (role === 'super_admin') return !isImpersonatingRole;
  return (AUTO_REMINDER_ADMIN_ROLES as readonly string[]).includes(role ?? '');
};

export const DEFAULT_QUIET_START = '21:00';
export const DEFAULT_QUIET_END = '08:00';

export const QUIET_TIME_INVALID = 'Escribe una hora válida con formato HH:mm, por ejemplo 21:00.';
export const QUIET_SAME_TIME = 'El inicio y el fin del silencio no pueden ser la misma hora.';

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const quietHoursSchema = z
  .object({
    start: z.string().regex(HHMM, QUIET_TIME_INVALID),
    end: z.string().regex(HHMM, QUIET_TIME_INVALID),
  })
  .refine((v) => v.start !== v.end, { message: QUIET_SAME_TIME, path: ['end'] });

export interface QuietHoursErrors {
  start?: string;
  end?: string;
}

/** Devuelve los errores por campo; objeto vacío cuando el horario es válido. */
export const validateQuietHours = (start: string, end: string): QuietHoursErrors => {
  const result = quietHoursSchema.safeParse({ start, end });
  if (result.success) return {};
  const errors: QuietHoursErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0] as 'start' | 'end';
    if (!errors[field]) errors[field] = issue.message;
  }
  return errors;
};

/** "21:00:00" → "21:00"; valor vacío → el valor por defecto. */
export const toHHmm = (value: string | null | undefined, fallback: string): string =>
  value && HHMM.test(value.slice(0, 5)) ? value.slice(0, 5) : fallback;

/** Un rango cruza la medianoche cuando el inicio es posterior al fin (21:00–08:00). */
export const quietCrossesMidnight = (start: string, end: string): boolean => start > end;

export const describeQuietHours = (start: string, end: string): string =>
  quietCrossesMidnight(start, end)
    ? `No se envían recordatorios entre las ${start} y las ${end} del día siguiente.`
    : `No se envían recordatorios entre las ${start} y las ${end}.`;

// ---------- Autorización del paciente ----------

export const CONSENT_NONE = 'Sin autorización: no recibirá recordatorios automáticos por email.';
export const CONSENT_UNDATED = 'Autorización anterior, sin fecha registrada.';

/** Nunca inventa una fecha: sin fecha guardada lo dice tal cual. */
export const emailConsentLabel = (
  authorized: boolean | null | undefined,
  authorizedAt: string | null | undefined,
): string => {
  if (!authorized) return CONSENT_NONE;
  if (!authorizedAt) return CONSENT_UNDATED;
  const date = new Date(authorizedAt);
  if (Number.isNaN(date.getTime())) return CONSENT_UNDATED;
  return `Autorizado el ${format(date, 'dd/MM/yyyy')}.`;
};

export const CONSENT_PENDING_GRANT = 'La fecha de autorización se registrará al guardar.';
export const CONSENT_PENDING_REVOKE =
  'Al guardar se quitará la autorización: no recibirá recordatorios automáticos por email.';

/** Texto mientras se edita: si la casilla cambió respecto de lo guardado, no muestra una fecha que aún no existe. */
export const emailConsentDraftLabel = (
  draftAuthorized: boolean,
  savedAuthorized: boolean,
  savedAuthorizedAt: string | null | undefined,
): string => {
  if (draftAuthorized === savedAuthorized) return emailConsentLabel(savedAuthorized, savedAuthorizedAt);
  return draftAuthorized ? CONSENT_PENDING_GRANT : CONSENT_PENDING_REVOKE;
};

export const EMAIL_INVALID_NOTICE =
  'Un correo enviado a esta dirección rebotó de forma permanente. Este paciente no recibirá recordatorios automáticos hasta que corrijas su email.';

// ---------- Registro ----------

export type ReminderResultTone = 'success' | 'muted' | 'destructive' | 'pending';

const RESULTS: Record<string, { label: string; tone: ReminderResultTone }> = {
  sent: { label: 'Enviado', tone: 'success' },
  skipped: { label: 'Omitido', tone: 'muted' },
  failed: { label: 'Falló', tone: 'destructive' },
  queued: { label: 'En curso', tone: 'pending' },
};

export const reminderResult = (result: string): { label: string; tone: ReminderResultTone } =>
  RESULTS[result] ?? { label: 'Desconocido', tone: 'muted' };

const SKIP_REASONS: Record<string, string> = {
  no_consent: 'El paciente no tiene autorización de contacto por email.',
  no_email: 'El paciente no tiene un email cargado.',
  invalid_email_format: 'El email del paciente no tiene un formato válido.',
  email_marked_invalid: 'El email está marcado como inválido por un rebote anterior.',
  email_suppressed: 'El paciente se dio de baja de los correos o su dirección está bloqueada.',
  email_suppressed_by_provider: 'El servicio de correo rechazó la dirección porque está dada de baja o bloqueada.',
  patient_not_found: 'No se encontró la ficha del paciente.',
  patient_deactivated: 'El paciente está desactivado.',
  appointment_started: 'El turno ya había empezado cuando correspondía enviar el recordatorio.',
};

export const REASON_UNKNOWN = 'Motivo no especificado.';
export const REASON_SEND_FAILED = 'El servicio de correo no pudo enviar el mensaje. Este turno no se reintenta.';

/** Motivo en lenguaje claro; nunca muestra el detalle técnico del proveedor. */
export const reminderReasonLabel = (result: string, reason: string | null | undefined): string => {
  if (result === 'sent') return 'Recordatorio entregado al servicio de correo.';
  if (result === 'queued') return 'El envío está en curso.';
  if (result === 'failed') return REASON_SEND_FAILED;
  if (!reason) return REASON_UNKNOWN;
  return SKIP_REASONS[reason] ?? REASON_UNKNOWN;
};
