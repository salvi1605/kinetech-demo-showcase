// Revisor de recordatorios automáticos por email (24 h antes del turno).
// Lógica pura, sin dependencias de Deno ni de la base: se prueba desde src/utils/autoEmailReminders.test.ts.
// Único envío automático permitido en el producto: solo corre en clínicas con el interruptor encendido.

export const REMINDER_TYPE = 'email_24h'
/** Cada cuánto corre el revisor. El adelanto por silencio deja este margen para que haya una corrida antes del silencio. */
export const REVIEW_INTERVAL_MINUTES = 30
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const MINUTE = 60_000
const DAY_MINUTES = 1440

// ---------------------------------------------------------------- Fechas y zona horaria

export const safeTimeZone = (tz: string | null | undefined): string => {
  try {
    new Intl.DateTimeFormat('es', { timeZone: tz || 'UTC' })
    return tz || 'UTC'
  } catch {
    return 'UTC'
  }
}

/** Fecha y hora de pared de un instante en una zona horaria. */
export const localParts = (instant: Date, timeZone: string): { date: string; minutes: number } => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00'
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: (Number(get('hour')) % 24) * 60 + Number(get('minute')),
  }
}

/** "HH:mm[:ss]" → minutos desde la medianoche. */
export const timeToMinutes = (time: string | null | undefined): number => {
  const [h, m] = String(time ?? '').split(':')
  return (Number(h) || 0) * 60 + (Number(m) || 0)
}

/** Instante UTC de una fecha (YYYY-MM-DD) y hora de pared en una zona horaria. */
export const zonedWallTimeToUtc = (dateISO: string, time: string, timeZone: string): Date => {
  const [y, mo, d] = dateISO.split('-').map(Number)
  const minutes = timeToMinutes(time)
  const wallAsUtc = Date.UTC(y, mo - 1, d, Math.floor(minutes / 60), minutes % 60)
  const offsetAt = (ms: number) => {
    const local = localParts(new Date(ms), timeZone)
    const [ly, lmo, ld] = local.date.split('-').map(Number)
    return Date.UTC(ly, lmo - 1, ld, Math.floor(local.minutes / 60), local.minutes % 60) - ms
  }
  const firstGuess = wallAsUtc - offsetAt(wallAsUtc)
  return new Date(wallAsUtc - offsetAt(firstGuess))
}

export const addDaysISO = (dateISO: string, days: number): string => {
  const [y, mo, d] = dateISO.split('-').map(Number)
  return new Date(Date.UTC(y, mo - 1, d + days)).toISOString().slice(0, 10)
}

// ---------------------------------------------------------------- Horario de silencio

/** ¿La hora (en minutos) cae en el silencio [inicio, fin)? El silencio puede cruzar la medianoche. */
export const isQuietMinute = (minutes: number, quietStart: number, quietEnd: number): boolean => {
  if (quietStart === quietEnd) return false
  return quietStart < quietEnd
    ? minutes >= quietStart && minutes < quietEnd
    : minutes >= quietStart || minutes < quietEnd
}

export const quietDurationMinutes = (quietStart: number, quietEnd: number): number =>
  (quietEnd - quietStart + DAY_MINUTES) % DAY_MINUTES

export interface TimingConfig {
  timeZone: string
  /** Minutos desde la medianoche, hora de la clínica. */
  quietStart: number
  quietEnd: number
}

/**
 * Momento en que corresponde enviar: 24 h antes del inicio. Si ese momento cae en silencio,
 * se adelanta a antes de que el silencio empiece (con el margen de una revisión).
 */
export const computeDueAt = (startUtc: Date, cfg: TimingConfig): Date => {
  const ideal = new Date(startUtc.getTime() - 24 * 60 * MINUTE)
  const { minutes } = localParts(ideal, cfg.timeZone)
  if (!isQuietMinute(minutes, cfg.quietStart, cfg.quietEnd)) return ideal
  const sinceQuietStart = (minutes - cfg.quietStart + DAY_MINUTES) % DAY_MINUTES
  return new Date(ideal.getTime() - (sinceQuietStart + REVIEW_INTERVAL_MINUTES) * MINUTE)
}

export type ReminderTiming = 'not_due' | 'wait_quiet' | 'send' | 'started'

/** Qué corresponde hacer con un turno en este instante. */
export const reminderTiming = (startUtc: Date, now: Date, cfg: TimingConfig): ReminderTiming => {
  if (now.getTime() >= startUtc.getTime()) return 'started'
  if (now.getTime() < computeDueAt(startUtc, cfg).getTime()) return 'not_due'
  // El turno se creó tarde y la corrida cae en silencio: se espera a que termine.
  if (isQuietMinute(localParts(now, cfg.timeZone).minutes, cfg.quietStart, cfg.quietEnd)) return 'wait_quiet'
  return 'send'
}

// ---------------------------------------------------------------- Filtros del paciente

export interface ReminderPatient {
  id: string
  email: string | null
  contact_auth_email: boolean | null
  email_invalid: boolean | null
  is_deleted?: boolean | null
  full_name?: string | null
  first_name?: string | null
  preferred_name?: string | null
}

export type SkipReason =
  | 'patient_not_found'
  | 'patient_deactivated'
  | 'no_consent'
  | 'no_email'
  | 'invalid_email_format'
  | 'email_marked_invalid'
  | 'email_suppressed'
  | 'email_suppressed_by_provider'
  | 'appointment_started'

/** Motivos que ya no se vuelven a evaluar para ese turno. */
const TERMINAL_SKIP_REASONS: ReadonlySet<string> = new Set(['email_suppressed_by_provider', 'appointment_started'])

export const normalizeEmail = (email: string | null | undefined): string =>
  typeof email === 'string' ? email.trim().toLowerCase() : ''

/**
 * Filtros completos antes de enviar. La autorización vale aunque no tenga fecha registrada
 * (las anteriores al registro de fecha siguen siendo válidas).
 */
export const patientEligibility = (
  patient: ReminderPatient | undefined,
  suppressed: ReadonlySet<string>
): { ok: true; email: string; reason?: undefined } | { ok: false; reason: SkipReason; email?: undefined } => {
  if (!patient) return { ok: false, reason: 'patient_not_found' }
  if (patient.is_deleted === true) return { ok: false, reason: 'patient_deactivated' }
  if (patient.contact_auth_email !== true) return { ok: false, reason: 'no_consent' }
  const email = typeof patient.email === 'string' ? patient.email.trim() : ''
  if (!email) return { ok: false, reason: 'no_email' }
  if (email.length > 320 || !EMAIL_RE.test(email)) return { ok: false, reason: 'invalid_email_format' }
  if (patient.email_invalid === true) return { ok: false, reason: 'email_marked_invalid' }
  if (suppressed.has(email.toLowerCase())) return { ok: false, reason: 'email_suppressed' }
  return { ok: true, email }
}

// ---------------------------------------------------------------- Contenido (igual al recordatorio manual)

/** Nombre corto para el saludo: preferido > primer nombre > primera palabra del nombre completo. */
export const patientFirstName = (p: Pick<ReminderPatient, 'full_name' | 'first_name' | 'preferred_name'>): string | undefined =>
  p.preferred_name?.trim() || p.first_name?.trim() || p.full_name?.trim().split(/\s+/)[0] || undefined

/** "sábado 19/12", igual que dayDDMM de src/utils/whatsapp.ts. */
export const dayDDMM = (dateISO: string): string => {
  const [y, mo, d] = dateISO.split('-').map(Number)
  const weekday = new Intl.DateTimeFormat('es', { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(y, mo - 1, d, 12)))
  return `${weekday} ${String(d).padStart(2, '0')}/${String(mo).padStart(2, '0')}`
}

/** Igual que normalizeArPhoneForWhatsApp de src/utils/whatsapp.ts (una prueba compara ambas). */
export const normalizeArPhoneForWhatsApp = (phone?: string | null): string | null => {
  if (!phone) return null
  let raw = phone.trim().replace(/[^\d+]/g, '')
  if (!raw) return null
  if (raw.startsWith('00')) raw = `+${raw.slice(2)}`
  let digits = raw.replace(/\+/g, '')
  const hadPlus = raw.startsWith('+')
  if (hadPlus && !digits.startsWith('54')) {
    return digits.length >= 8 && digits.length <= 15 ? digits : null
  }
  if (digits.startsWith('54') && digits.length >= 12) digits = digits.slice(2)
  if (digits.startsWith('9') && digits.length === 11) digits = digits.slice(1)
  if (digits.startsWith('0')) digits = digits.slice(1)
  if (digits.length === 12) {
    for (const areaLen of [2, 3, 4]) {
      if (digits.slice(areaLen, areaLen + 2) === '15') {
        digits = digits.slice(0, areaLen) + digits.slice(areaLen + 2)
        break
      }
    }
  }
  if (digits.length !== 10) return null
  return `549${digits}`
}

/** Enlace «no podré asistir», igual que buildWhatsAppCancelNoticeUrl de src/utils/whatsapp.ts. */
export const buildCancelNoticeUrl = (input: {
  clinicPhone?: string | null
  patientFirstName?: string | null
  date: string
  startTime: string
}): string | undefined => {
  const phone = normalizeArPhoneForWhatsApp(input.clinicPhone)
  if (!phone) return undefined
  const introduction = input.patientFirstName?.trim() ? `Hola, soy ${input.patientFirstName.trim()}.` : 'Hola.'
  const text = `${introduction} No podré asistir a mi turno del ${dayDDMM(input.date)} a las ${String(input.startTime).slice(0, 5)}.`
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
}

export interface ReminderContentInput {
  clinic: {
    name?: string | null
    address?: string | null
    contact_phone?: string | null
    appointment_instructions?: string | null
    email_custom_message?: string | null
  }
  patient: Pick<ReminderPatient, 'full_name' | 'first_name' | 'preferred_name'>
  appointment: { date: string; start_time: string }
  practitionerName?: string | null
  treatmentName?: string | null
}

/** Datos de la plantilla `appointment-reminder`, con la marca de recordatorio automático. */
export const buildReminderTemplateData = (i: ReminderContentInput) => {
  const firstName = patientFirstName(i.patient)
  const clinicName = i.clinic.name?.trim() || 'AgendixPro'
  const startHHmm = String(i.appointment.start_time).slice(0, 5)
  return {
    patientName: firstName,
    appointmentDate: dayDDMM(i.appointment.date),
    appointmentTime: startHHmm,
    practitionerName: i.practitionerName?.trim() || undefined,
    treatmentName: i.treatmentName?.trim() || undefined,
    clinicName,
    clinicAddress: i.clinic.address?.trim() || undefined,
    clinicPhone: i.clinic.contact_phone?.trim() || undefined,
    clinicWhatsappUrl: buildCancelNoticeUrl({
      clinicPhone: i.clinic.contact_phone,
      patientFirstName: firstName,
      date: i.appointment.date,
      startTime: startHHmm,
    }),
    appointmentInstructions: i.clinic.appointment_instructions?.trim() || undefined,
    customMessage: i.clinic.email_custom_message?.trim() || undefined,
    isAutomatic: true,
  }
}

export const reminderIdempotencyKey = (appointmentId: string) => `auto-reminder-${REMINDER_TYPE}-${appointmentId}`

// ---------------------------------------------------------------- Revisor

export interface ReviewerClinic extends TimingConfig {
  id: string
}

export interface ReviewerAppointment {
  id: string
  clinic_id: string
  patient_id: string | null
  date: string
  start_time: string
  status: string
  created_at?: string | null
}

export interface ReminderLogRow {
  appointment_id: string | null
  result: string
  reason: string | null
}

export type SendOutcome = 'sent' | 'suppressed' | 'rate_limited'

/** Todo lo que el revisor necesita del exterior. La implementación real vive en index.ts. */
export interface ReviewerDeps<C extends ReviewerClinic = ReviewerClinic> {
  /** Solo clínicas activas con el interruptor automático encendido. */
  listEnabledClinics(clinicId?: string): Promise<C[]>
  /** Turnos con paciente, entre dos fechas (inclusive), de UNA clínica. */
  listAppointments(clinicId: string, fromDate: string, toDate: string): Promise<ReviewerAppointment[]>
  listLogs(appointmentIds: string[]): Promise<ReminderLogRow[]>
  getPatients(clinicId: string, patientIds: string[]): Promise<ReminderPatient[]>
  /** Direcciones (en minúsculas) presentes en la lista de bajas y rebotes. */
  listSuppressed(emails: string[]): Promise<string[]>
  /** Reserva atómica. Devuelve el id del registro, o null si ya estaba reservado. */
  claim(appointmentId: string): Promise<string | null>
  /** Envía el correo. Lanza un error si el envío falla. */
  send(input: { clinic: C; appointment: ReviewerAppointment; patient: ReminderPatient; email: string; logId: string }): Promise<SendOutcome>
  markSent(logId: string): Promise<void>
  markFailed(logId: string, reason: string): Promise<void>
  /** Convierte la reserva en una omisión con motivo. */
  markSkipped(logId: string, reason: string): Promise<void>
  /** Libera la reserva para que la próxima corrida lo intente de nuevo (límite de envíos). */
  release(logId: string): Promise<void>
  /** Registra una omisión; el mismo motivo para el mismo turno se registra una sola vez. */
  logSkip(appointment: ReviewerAppointment, reason: string): Promise<void>
}

export interface ClinicRunSummary {
  clinicId: string
  /** Turnos cuyo momento de envío llegó en esta corrida y aún no tenían recordatorio. */
  due: number
  sent: number
  failed: number
  alreadyReserved: number
  waitingQuiet: number
  rateLimited: boolean
  skipped: Record<string, number>
}

export interface RunSummary {
  ranAt: string
  dryRun: boolean
  clinics: ClinicRunSummary[]
}

const NOT_CANCELLED = new Set(['scheduled', 'confirmed'])

export const failureReason = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error)
  return `send_failed: ${message}`.slice(0, 500)
}

export async function runReminderReview<C extends ReviewerClinic>(
  deps: ReviewerDeps<C>,
  options: { now?: Date; clinicId?: string; dryRun?: boolean } = {}
): Promise<RunSummary> {
  const now = options.now ?? new Date()
  const dryRun = options.dryRun === true
  const summary: RunSummary = { ranAt: now.toISOString(), dryRun, clinics: [] }

  for (const clinic of await deps.listEnabledClinics(options.clinicId)) {
    const stats: ClinicRunSummary = {
      clinicId: clinic.id, due: 0, sent: 0, failed: 0, alreadyReserved: 0, waitingQuiet: 0, rateLimited: false, skipped: {},
    }
    summary.clinics.push(stats)
    const countSkip = (reason: string) => { stats.skipped[reason] = (stats.skipped[reason] ?? 0) + 1 }

    const today = localParts(now, clinic.timeZone).date
    // Hacia atrás: turnos que empezaron mientras duraba el silencio. Hacia adelante: 24 h + adelanto por silencio.
    const appointments = await deps.listAppointments(clinic.id, addDaysISO(today, -1), addDaysISO(today, 3))
    const startedLookbackMs = (quietDurationMinutes(clinic.quietStart, clinic.quietEnd) + 60) * MINUTE

    const toSend: ReviewerAppointment[] = []
    const started: ReviewerAppointment[] = []
    for (const appointment of appointments) {
      if (appointment.clinic_id !== clinic.id || !appointment.patient_id || !NOT_CANCELLED.has(appointment.status)) continue
      const startUtc = zonedWallTimeToUtc(appointment.date, appointment.start_time, clinic.timeZone)
      const timing = reminderTiming(startUtc, now, clinic)
      if (timing === 'send') toSend.push(appointment)
      else if (timing === 'wait_quiet') stats.waitingQuiet += 1
      else if (timing === 'started') {
        const createdAt = appointment.created_at ? new Date(appointment.created_at).getTime() : NaN
        const createdBeforeStart = Number.isFinite(createdAt) && createdAt < startUtc.getTime()
        if (createdBeforeStart && now.getTime() - startUtc.getTime() <= startedLookbackMs) started.push(appointment)
      }
    }
    if (toSend.length === 0 && started.length === 0) continue

    const logs = await deps.listLogs([...toSend, ...started].map((a) => a.id))
    const reserved = new Set<string>()
    const skipReasons = new Map<string, Set<string>>()
    for (const row of logs) {
      if (!row.appointment_id) continue
      if (row.result === 'skipped') {
        const set = skipReasons.get(row.appointment_id) ?? new Set<string>()
        set.add(row.reason ?? '')
        skipReasons.set(row.appointment_id, set)
      } else {
        reserved.add(row.appointment_id)
      }
    }
    const isSettled = (id: string) =>
      reserved.has(id) || [...(skipReasons.get(id) ?? [])].some((reason) => TERMINAL_SKIP_REASONS.has(reason))
    const skipOnce = async (appointment: ReviewerAppointment, reason: string) => {
      if (skipReasons.get(appointment.id)?.has(reason)) return
      countSkip(reason)
      if (!dryRun) await deps.logSkip(appointment, reason)
    }

    // El turno ya empezó sin que saliera su recordatorio (se creó tarde, dentro del silencio).
    for (const appointment of started) {
      if (isSettled(appointment.id) || skipReasons.has(appointment.id)) continue
      await skipOnce(appointment, 'appointment_started')
    }

    const pending = toSend.filter((a) => !isSettled(a.id))
    stats.due = pending.length
    if (pending.length === 0) continue

    const patients = await deps.getPatients(clinic.id, [...new Set(pending.map((a) => a.patient_id as string))])
    const patientById = new Map(patients.map((p) => [p.id, p]))
    const emails = [...new Set(patients.map((p) => normalizeEmail(p.email)).filter(Boolean))]
    const suppressed = new Set((emails.length ? await deps.listSuppressed(emails) : []).map((e) => e.toLowerCase()))

    for (const appointment of pending) {
      const patient = patientById.get(appointment.patient_id as string)
      const eligibility = patientEligibility(patient, suppressed)
      if (!eligibility.ok) {
        await skipOnce(appointment, eligibility.reason)
        continue
      }
      if (dryRun) {
        stats.sent += 1
        continue
      }
      // Reserva ANTES de enviar: si otra corrida ya lo tomó, no se envía.
      const logId = await deps.claim(appointment.id)
      if (!logId) {
        stats.alreadyReserved += 1
        continue
      }
      let outcome: SendOutcome
      try {
        outcome = await deps.send({ clinic, appointment, patient: patient as ReminderPatient, email: eligibility.email, logId })
      } catch (error) {
        // Fallo de envío: queda registrado con su motivo y ese turno no se reintenta.
        await deps.markFailed(logId, failureReason(error))
        stats.failed += 1
        continue
      }
      if (outcome === 'sent') {
        await deps.markSent(logId)
        stats.sent += 1
      } else if (outcome === 'suppressed') {
        await deps.markSkipped(logId, 'email_suppressed_by_provider')
        countSkip('email_suppressed_by_provider')
      } else {
        // Límite de envíos del servicio de correo: se libera la reserva y sigue en la próxima corrida.
        await deps.release(logId)
        stats.rateLimited = true
        break
      }
    }
  }
  return summary
}
