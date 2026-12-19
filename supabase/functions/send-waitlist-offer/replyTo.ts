// Casilla de respuesta del correo de oferta de lista de espera.
// 1) Email propio de la clínica (clinics.contact_email), si está cargado y es válido.
// 2) Si no, el email de quien hizo la oferta (comportamiento anterior).
// 3) Si ninguno es válido, el correo sale sin reply-to.
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const clean = (value: string | null | undefined) => {
  const email = typeof value === 'string' ? value.trim() : ''
  return email && email.length <= 320 && EMAIL_RE.test(email) ? email : null
}

export type ReplyToSource = 'clinic' | 'staff' | 'none'

export const resolveReplyTo = (
  clinicEmail: string | null | undefined,
  staffEmail: string | null | undefined
): { replyTo: string | undefined; source: ReplyToSource } => {
  const clinic = clean(clinicEmail)
  if (clinic) return { replyTo: clinic, source: 'clinic' }
  const staff = clean(staffEmail)
  if (staff) return { replyTo: staff, source: 'staff' }
  return { replyTo: undefined, source: 'none' }
}
