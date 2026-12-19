import * as React from 'npm:react@18.3.1'
import { renderAsync } from 'npm:@react-email/components@0.0.22'
import { EmailAPIError, sendLovableEmail } from 'npm:@lovable.dev/email-js@0.3.1'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors'
import { z } from 'npm:zod@3.23.8'
import { authenticateCronRequest } from '../_shared/cron-auth.ts'
import { TEMPLATES } from '../_shared/transactional-email-templates/registry.ts'
import {
  buildReminderTemplateData,
  REMINDER_TYPE,
  reminderIdempotencyKey,
  runReminderReview,
  safeTimeZone,
  timeToMinutes,
  type ReminderLogRow,
  type ReminderPatient,
  type ReviewerAppointment,
  type ReviewerClinic,
  type ReviewerDeps,
} from './logic.ts'

// Revisor de recordatorios automáticos por email (24 h antes del turno). ÚNICO envío automático
// del producto. Lo dispara la tarea programada cada 30 minutos (credencial administrada) y
// también puede invocarlo a mano un super_admin con su sesión, para QA.
// Solo actúa en clínicas con `clinic_settings.auto_email_reminders_enabled` encendido.
const SITE_NAME = 'agendixpro'
const SENDER_DOMAIN = 'notify.agendixpro.app'
const FROM_DOMAIN = 'agendixpro.app'
const TEMPLATE_NAME = 'appointment-reminder'
const PAGE = 1000
const IN_CHUNK = 100

const BodySchema = z.object({
  clinicId: z.string().uuid().optional(),
  dryRun: z.boolean().optional(),
}).strict()

interface Clinic extends ReviewerClinic {
  name: string
  address: string | null
  contact_phone: string | null
  appointment_instructions: string | null
  email_custom_message: string | null
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

const chunks = <T,>(items: T[], size: number): T[][] => {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

const must = <T,>(res: { data: T | null; error: { message: string; code?: string } | null }, what: string): T => {
  if (res.error) throw new Error(`${what}: ${res.error.code ?? ''} ${res.error.message}`)
  return res.data as T
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const apiKey = Deno.env.get('LOVABLE_API_KEY')
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  if (!apiKey || !supabaseUrl || !serviceKey || !anonKey) {
    console.error('Missing required environment variables')
    return json({ error: 'Server configuration error' }, 500)
  }
  const admin = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })

  // 1. Autenticación: la tarea programada, o un super_admin con sesión (invocación manual).
  let trigger: 'schedule' | 'manual' = 'schedule'
  if (authenticateCronRequest(req) !== null) {
    trigger = 'manual'
    const authHeader = req.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) return json({ error: 'Unauthorized' }, 401)
    const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } })
    const { data: claimsData, error: claimsError } = await userClient.auth.getClaims(authHeader.slice(7))
    const callerId = claimsData?.claims?.sub
    if (claimsError || !callerId) return json({ error: 'Unauthorized' }, 401)
    const { data: appUser } = await admin.from('users').select('id').eq('auth_user_id', callerId).eq('is_active', true).maybeSingle()
    if (!appUser) return json({ error: 'Forbidden' }, 403)
    const { data: roles } = await admin
      .from('user_roles').select('role_id').eq('user_id', appUser.id).eq('active', true).eq('role_id', 'super_admin').is('clinic_id', null).limit(1)
    if (!roles || roles.length === 0) return json({ error: 'Forbidden' }, 403)
  }

  let raw: unknown = {}
  try {
    const text = await req.text()
    raw = text.trim() ? JSON.parse(text) : {}
  } catch {
    return json({ error: 'Invalid JSON in request body' }, 400)
  }
  const parsed = BodySchema.safeParse(raw)
  if (!parsed.success) return json({ error: parsed.error.flatten() }, 400)

  // Nombres de profesionales y tratamientos, por clínica y solo cuando hay algo para enviar.
  const names = new Map<string, Promise<{ practitioners: Map<string, string>; treatments: Map<string, string> }>>()
  const namesFor = (clinicId: string) => {
    if (!names.has(clinicId)) {
      names.set(clinicId, (async () => {
        const [p, t] = await Promise.all([
          admin.from('practitioners').select('id, display_name').eq('clinic_id', clinicId),
          admin.from('treatment_types').select('id, name').eq('clinic_id', clinicId),
        ])
        return {
          practitioners: new Map((must(p, 'practitioners') as any[]).map((r) => [r.id, r.display_name])),
          treatments: new Map((must(t, 'treatment_types') as any[]).map((r) => [r.id, r.name])),
        }
      })())
    }
    return names.get(clinicId)!
  }
  const extra = new Map<string, { practitioner_id: string | null; treatment_type_id: string | null }>()

  const logSend = async (recipient: string, status: 'sent' | 'suppressed' | 'failed', metadata: Record<string, unknown>, error_message?: string) => {
    const { error } = await admin.from('email_send_log').insert({
      message_id: null,
      template_name: TEMPLATE_NAME,
      recipient_email: recipient,
      status,
      error_message: error_message ?? null,
      metadata,
    })
    if (error) console.error('Failed to write email_send_log', { code: error.code })
  }

  const deps: ReviewerDeps<Clinic> = {
    async listEnabledClinics(clinicId) {
      let query = admin
        .from('clinic_settings')
        .select('clinic_id, reminder_quiet_start, reminder_quiet_end, email_custom_message, clinic:clinics!inner(id, name, timezone, is_active, address, contact_phone, appointment_instructions)')
        .eq('auto_email_reminders_enabled', true)
      if (clinicId) query = query.eq('clinic_id', clinicId)
      const rows = must(await query, 'clinic_settings') as any[]
      return rows
        .filter((r) => r.clinic && r.clinic.is_active !== false)
        .map((r) => ({
          id: r.clinic_id,
          timeZone: safeTimeZone(r.clinic.timezone),
          quietStart: timeToMinutes(r.reminder_quiet_start),
          quietEnd: timeToMinutes(r.reminder_quiet_end),
          name: r.clinic.name ?? '',
          address: r.clinic.address ?? null,
          contact_phone: r.clinic.contact_phone ?? null,
          appointment_instructions: r.clinic.appointment_instructions ?? null,
          email_custom_message: r.email_custom_message ?? null,
        }))
    },
    async listAppointments(clinicId, fromDate, toDate) {
      const all: ReviewerAppointment[] = []
      for (let from = 0; ; from += PAGE) {
        const rows = must(await admin
          .from('appointments')
          .select('id, clinic_id, patient_id, practitioner_id, treatment_type_id, date, start_time, status, created_at')
          .eq('clinic_id', clinicId)
          .gte('date', fromDate)
          .lte('date', toDate)
          .in('status', ['scheduled', 'confirmed'])
          .not('patient_id', 'is', null)
          .order('id')
          .range(from, from + PAGE - 1), 'appointments') as any[]
        for (const r of rows) {
          extra.set(r.id, { practitioner_id: r.practitioner_id, treatment_type_id: r.treatment_type_id })
          all.push({ id: r.id, clinic_id: r.clinic_id, patient_id: r.patient_id, date: r.date, start_time: r.start_time, status: r.status, created_at: r.created_at })
        }
        if (rows.length < PAGE) break
      }
      return all
    },
    async listLogs(appointmentIds) {
      const all: ReminderLogRow[] = []
      for (const ids of chunks(appointmentIds, IN_CHUNK)) {
        all.push(...(must(await admin
          .from('auto_reminder_log')
          .select('appointment_id, result, reason')
          .eq('reminder_type', REMINDER_TYPE)
          .in('appointment_id', ids), 'auto_reminder_log') as ReminderLogRow[]))
      }
      return all
    },
    async getPatients(clinicId, patientIds) {
      const all: ReminderPatient[] = []
      for (const ids of chunks(patientIds, IN_CHUNK)) {
        all.push(...(must(await admin
          .from('patients')
          .select('id, full_name, first_name, preferred_name, email, contact_auth_email, email_invalid, is_deleted')
          .eq('clinic_id', clinicId)
          .in('id', ids), 'patients') as ReminderPatient[]))
      }
      return all
    },
    async listSuppressed(emails) {
      const all: string[] = []
      for (const part of chunks(emails, IN_CHUNK)) {
        const rows = must(await admin.from('suppressed_emails').select('email').in('email', part), 'suppressed_emails') as any[]
        all.push(...rows.map((r) => String(r.email).toLowerCase()))
      }
      return all
    },
    async claim(appointmentId) {
      const id = must(await admin.rpc('claim_auto_reminder', { p_appointment_id: appointmentId, p_reminder_type: REMINDER_TYPE }), 'claim_auto_reminder')
      return typeof id === 'string' && id ? id : null
    },
    async send({ clinic, appointment, patient, email, logId }) {
      const { practitioners, treatments } = await namesFor(clinic.id)
      const ids = extra.get(appointment.id)
      const templateData = buildReminderTemplateData({
        clinic,
        patient,
        appointment,
        practitionerName: ids?.practitioner_id ? practitioners.get(ids.practitioner_id) : undefined,
        treatmentName: ids?.treatment_type_id ? treatments.get(ids.treatment_type_id) : undefined,
      })
      const template = TEMPLATES[TEMPLATE_NAME]
      const element = React.createElement(template.component, templateData)
      const html = await renderAsync(element)
      const text = await renderAsync(element, { plainText: true })
      const subject = typeof template.subject === 'function' ? template.subject(templateData) : template.subject
      // Mismo remitente que el recordatorio manual.
      const fromLabel = `${templateData.clinicName} | AgendixPro`.replace(/[\r\n<>"]/g, '').slice(0, 80)
      const metadata = { automatic: true, reminder_type: REMINDER_TYPE, appointment_id: appointment.id, clinic_id: clinic.id, auto_reminder_log_id: logId }
      try {
        await sendLovableEmail(
          {
            to: email,
            from: `${fromLabel || SITE_NAME} <agenda@${FROM_DOMAIN}>`,
            sender_domain: SENDER_DOMAIN,
            subject,
            html,
            text,
            purpose: 'transactional',
            label: TEMPLATE_NAME,
            idempotency_key: reminderIdempotencyKey(appointment.id),
          },
          { apiKey, sendUrl: Deno.env.get('LOVABLE_SEND_URL') }
        )
      } catch (error) {
        if (error instanceof EmailAPIError && error.code === 'recipient_suppressed') {
          await logSend(email, 'suppressed', metadata)
          return 'suppressed'
        }
        if (error instanceof EmailAPIError && error.status === 429) return 'rate_limited'
        const msg = error instanceof Error ? error.message : String(error)
        await logSend(email, 'failed', metadata, msg.slice(0, 1000))
        console.error('Automatic reminder send failed', { appointment_id: appointment.id, error: msg })
        throw error
      }
      await logSend(email, 'sent', metadata)
      return 'sent'
    },
    async markSent(logId) {
      must(await admin.from('auto_reminder_log').update({ result: 'sent', reason: null }).eq('id', logId).select('id'), 'markSent')
    },
    async markFailed(logId, reason) {
      must(await admin.from('auto_reminder_log').update({ result: 'failed', reason }).eq('id', logId).select('id'), 'markFailed')
    },
    async markSkipped(logId, reason) {
      must(await admin.from('auto_reminder_log').update({ result: 'skipped', reason }).eq('id', logId).select('id'), 'markSkipped')
    },
    async release(logId) {
      must(await admin.from('auto_reminder_log').delete().eq('id', logId).eq('result', 'queued').select('id'), 'release')
    },
    async logSkip(appointment, reason) {
      const { error } = await admin.from('auto_reminder_log').insert({
        clinic_id: appointment.clinic_id,
        patient_id: appointment.patient_id,
        appointment_id: appointment.id,
        reminder_type: REMINDER_TYPE,
        result: 'skipped',
        reason,
      })
      // 23505: otra corrida ya registró esa misma omisión.
      if (error && error.code !== '23505') throw new Error(`logSkip: ${error.code ?? ''} ${error.message}`)
    },
  }

  try {
    const summary = await runReminderReview(deps, { clinicId: parsed.data.clinicId, dryRun: parsed.data.dryRun })
    console.log('Automatic reminder review', JSON.stringify({ trigger, ...summary }))
    return json({ ok: true, trigger, ...summary })
  } catch (error) {
    console.error('Automatic reminder review failed', { error: error instanceof Error ? error.message : String(error) })
    return json({ ok: false, error: 'Review failed' }, 500)
  }
})
