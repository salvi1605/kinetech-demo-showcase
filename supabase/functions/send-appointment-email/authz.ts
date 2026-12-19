// Reglas puras del envío manual de correos de turno: a qué turno o paciente se refiere el pedido,
// quién puede enviarlo y cómo queda registrado. Sin dependencias: se prueba desde
// src/utils/sendAppointmentEmailAuthz.test.ts.

export const APPOINTMENT_TEMPLATES = ['appointment-info', 'appointment-reminder'] as const
export const PATIENT_TEMPLATE = 'upcoming-appointments'
export const ALLOWED_TEMPLATES = new Set<string>([...APPOINTMENT_TEMPLATES, PATIENT_TEMPLATE])

/** Roles que pueden enviar correos de turno en su clínica (super_admin, en cualquiera). */
export const SEND_ROLES = ['receptionist', 'admin_clinic', 'tenant_owner'] as const

export const MAX_APPOINTMENTS_PER_EMAIL = 200

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const UUID_RE = new RegExp(`^${UUID}$`, 'i')
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)

export type EmailReference =
  | { kind: 'appointment'; appointmentId: string }
  | { kind: 'patient'; patientId: string; appointmentIds: string[] }

/**
 * A qué turno o paciente se refiere el pedido.
 *
 * La app nueva lo manda explícito (appointmentId, o patientId + appointmentIds). La versión publicada
 * antes de este cambio solo lo trae dentro de idempotencyKey («<plantilla>-<id>-<milisegundos>»), y se
 * acepta para que su envío manual siga funcionando. En ambos casos es solo una referencia: la clínica,
 * el paciente y el permiso se leen siempre de la base.
 */
export function resolveReference(templateName: string, body: Record<string, unknown>): EmailReference | null {
  const key = typeof body.idempotencyKey === 'string' ? body.idempotencyKey : ''
  const fromKey = (prefix: string): string | null => {
    const m = new RegExp(`^${prefix}-(${UUID})-\\d{1,16}$`, 'i').exec(key)
    return m ? m[1] : null
  }
  if ((APPOINTMENT_TEMPLATES as readonly string[]).includes(templateName)) {
    if (body.appointmentId !== undefined) {
      return isUuid(body.appointmentId) ? { kind: 'appointment', appointmentId: body.appointmentId.toLowerCase() } : null
    }
    const id = fromKey(templateName)
    return id ? { kind: 'appointment', appointmentId: id.toLowerCase() } : null
  }
  if (templateName === PATIENT_TEMPLATE) {
    let appointmentIds: string[] = []
    if (body.appointmentIds !== undefined) {
      if (!Array.isArray(body.appointmentIds) || body.appointmentIds.length > MAX_APPOINTMENTS_PER_EMAIL || !body.appointmentIds.every(isUuid)) return null
      appointmentIds = [...new Set((body.appointmentIds as string[]).map(id => id.toLowerCase()))]
    }
    if (body.patientId !== undefined) {
      return isUuid(body.patientId) ? { kind: 'patient', patientId: body.patientId.toLowerCase(), appointmentIds } : null
    }
    const id = fromKey(PATIENT_TEMPLATE)
    return id ? { kind: 'patient', patientId: id.toLowerCase(), appointmentIds } : null
  }
  return null
}

export interface CallerRole { role_id: string; clinic_id: string | null }

/** ¿Quien llama (roles activos) puede enviar correos de turno de esa clínica? */
export function canSendForClinic(roles: CallerRole[], clinicId: string): boolean {
  return roles.some(r =>
    (r.role_id === 'super_admin' && r.clinic_id === null) ||
    (r.clinic_id === clinicId && (SEND_ROLES as readonly string[]).includes(r.role_id)))
}

/** ¿El destinatario es otro que el email de la ficha del paciente? (lo decide el servidor, no el navegador) */
export function isRecipientOverride(recipient: string, patientEmail: string | null | undefined): boolean {
  return recipient.trim().toLowerCase() !== (patientEmail ?? '').trim().toLowerCase()
}

/** Remitente visible: siempre el nombre real de la clínica, nunca el que diga el navegador. */
export function buildFromLabel(clinicName: string | null | undefined): string {
  const name = (clinicName ?? '').trim().replace(/[\r\n<>"]/g, '').slice(0, 60) || 'AgendixPro'
  return `${name} | AgendixPro`
}

// Acciones en audit_log. Los lectores existentes (último envío, panel de auditoría) solo miran SENT.
export const AUDIT_ACTION = {
  PENDING: 'send_info_email_pending',
  SENT: 'send_info_email',
  FAILED: 'send_info_email_failed',
  REJECTED: 'send_info_email_rejected',
} as const

export type RejectReason = 'not_in_clinic' | 'clinic_mismatch' | 'appointment_mismatch'

/** Mismo mensaje si el turno o paciente no existe o es de otra clínica: no revela nada. */
export const MSG = {
  noSession: 'Debes iniciar sesión para enviar correos.',
  forbidden: 'No tienes permiso para enviar este correo.',
  noReference: 'Falta la referencia del turno o del paciente para este envío.',
  invalidTemplate: 'La plantilla indicada no es válida.',
  invalidRecipient: 'El email del destinatario no es válido.',
  invalidLink: 'El enlace de WhatsApp no es válido.',
  invalidBody: 'El pedido no es válido.',
  server: 'No se pudo completar el envío. Inténtalo de nuevo.',
  sendFailed: 'No se pudo enviar el correo. Inténtalo de nuevo.',
} as const
