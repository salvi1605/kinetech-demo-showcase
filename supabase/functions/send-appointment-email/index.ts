import * as React from 'npm:react@18.3.1'
import { renderAsync } from 'npm:@react-email/components@0.0.22'
import { EmailAPIError, sendLovableEmail } from 'npm:@lovable.dev/email-js@0.3.1'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors'
import { TEMPLATES } from '../_shared/transactional-email-templates/registry.ts'
import {
  ALLOWED_TEMPLATES,
  AUDIT_ACTION,
  MSG,
  buildFromLabel,
  canSendForClinic,
  isRecipientOverride,
  isUuid,
  resolveReference,
  type RejectReason,
} from './authz.ts'

// Manual appointment emails (info, reminder, upcoming list), triggered only by a
// staff member from the UI. Direct sendLovableEmail call (not the helper) so the
// clinic-branded From label is preserved.
//
// Autorización (reglas puras en ./authz.ts): la clínica se lee de la base a partir del turno o
// paciente referenciado, nunca del cuerpo; quien envía debe tener rol de envío en ESA clínica
// (o ser super_admin). Cada envío y cada rechazo por autorización queda en audit_log, escrito
// aquí con la clave del servidor: el navegador no puede omitirlo ni falsificarlo.
const SENDER_DOMAIN = "notify.agendixpro.app"
const FROM_DOMAIN = "agendixpro.app"

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const json = (data: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const apiKey = Deno.env.get('LOVABLE_API_KEY')
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  if (!apiKey || !supabaseUrl || !supabaseServiceKey || !anonKey) {
    console.error('Missing required environment variables')
    return json({ error: MSG.server }, 500)
  }

  // 1. Sesión: quien llama debe ser un usuario activo de la app.
  const authHeader = req.headers.get('Authorization')
  if (!authHeader?.startsWith('Bearer ')) return json({ error: MSG.noSession }, 401)
  const authClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  })
  const { data: claimsData, error: claimsError } = await authClient.auth.getClaims(authHeader.slice(7))
  const callerId = claimsData?.claims?.sub
  if (claimsError || !callerId) return json({ error: MSG.noSession }, 401)

  const admin = createClient(supabaseUrl, supabaseServiceKey)
  const serverError = (what: string, error: { code?: string; message?: string }) => {
    console.error(what, { code: error.code, message: error.message })
    return json({ error: MSG.server }, 500)
  }

  // user_roles.user_id references public.users.id, not the auth ID: translate first.
  const { data: appUser, error: userError } = await admin
    .from('users')
    .select('id')
    .eq('auth_user_id', callerId)
    .eq('is_active', true)
    .maybeSingle()
  if (userError) return serverError('User lookup failed', userError)
  if (!appUser) return json({ error: MSG.forbidden }, 403)

  // 2. Cuerpo del pedido.
  let body: any
  try {
    body = await req.json()
  } catch {
    return json({ error: MSG.invalidBody }, 400)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: MSG.invalidBody }, 400)

  const templateName: string = body.templateName
  const recipientEmail: string = typeof body.recipientEmail === 'string' ? body.recipientEmail.trim() : ''
  const templateData: Record<string, any> =
    body.templateData && typeof body.templateData === 'object' ? body.templateData : {}
  const idempotencyKey: string =
    typeof body.idempotencyKey === 'string' && body.idempotencyKey ? body.idempotencyKey.slice(0, 200) : crypto.randomUUID()

  if (typeof templateName !== 'string' || !ALLOWED_TEMPLATES.has(templateName) || !TEMPLATES[templateName]) {
    return json({ error: MSG.invalidTemplate }, 400)
  }
  if (!EMAIL_RE.test(recipientEmail) || recipientEmail.length > 320) {
    return json({ error: MSG.invalidRecipient }, 400)
  }
  if (templateData.clinicWhatsappUrl !== undefined &&
      (typeof templateData.clinicWhatsappUrl !== 'string' ||
       !/^https:\/\/wa\.me\/\d{8,15}\?text=[^\s]*$/.test(templateData.clinicWhatsappUrl))) {
    return json({ error: MSG.invalidLink }, 400)
  }
  if (body.clinicId !== undefined && !isUuid(body.clinicId)) return json({ error: MSG.invalidBody }, 400)

  const reference = resolveReference(templateName, body)
  if (!reference) return json({ error: MSG.noReference }, 400)

  // 3. Turno o paciente referenciado: de aquí salen la clínica y el email de la ficha.
  let clinicId: string
  let patientId: string | null
  let patientEmail: string | null = null
  if (reference.kind === 'appointment') {
    const { data: appt, error } = await admin
      .from('appointments')
      .select('id, clinic_id, patient_id')
      .eq('id', reference.appointmentId)
      .maybeSingle()
    if (error) return serverError('Appointment lookup failed', error)
    if (!appt) {
      console.warn('Send rejected: appointment not found', { caller: appUser.id, templateName })
      return json({ error: MSG.forbidden }, 403)
    }
    clinicId = appt.clinic_id
    patientId = appt.patient_id ?? null
    if (patientId) {
      const { data: patient, error: patientError } = await admin
        .from('patients')
        .select('email')
        .eq('id', patientId)
        .eq('clinic_id', clinicId)
        .maybeSingle()
      if (patientError) return serverError('Patient lookup failed', patientError)
      patientEmail = patient?.email ?? null
    }
  } else {
    const { data: patient, error } = await admin
      .from('patients')
      .select('id, clinic_id, email')
      .eq('id', reference.patientId)
      .maybeSingle()
    if (error) return serverError('Patient lookup failed', error)
    if (!patient) {
      console.warn('Send rejected: patient not found', { caller: appUser.id, templateName })
      return json({ error: MSG.forbidden }, 403)
    }
    clinicId = patient.clinic_id
    patientId = patient.id
    patientEmail = patient.email ?? null
  }

  const template = TEMPLATES[templateName]
  const recipient = template.to || recipientEmail
  const wasOverride = isRecipientOverride(recipient, patientEmail)

  // Registro en audit_log: siempre con la clínica real del turno o paciente (nunca sin clínica).
  const basePayload = {
    recipient_email: recipient,
    template_name: templateName,
    was_test: wasOverride,
    source: 'server',
    patient_id: patientId,
  }
  const referenceEntity = reference.kind === 'appointment'
    ? { entity_type: 'appointment', entity_id: reference.appointmentId }
    : { entity_type: 'patient', entity_id: reference.patientId }
  const reject = async (reason: RejectReason) => {
    const { error } = await admin.from('audit_log').insert({
      clinic_id: clinicId,
      user_id: appUser.id,
      ...referenceEntity,
      action: AUDIT_ACTION.REJECTED,
      payload: { ...basePayload, result: 'rejected', reason, at: new Date().toISOString() },
    })
    if (error) console.error('Failed to record rejected send', { code: error.code, message: error.message })
    console.warn('Send rejected', { reason, caller: appUser.id, templateName })
    return json({ error: MSG.forbidden }, 403)
  }

  // 4. Permiso: rol de envío en la clínica del turno o paciente (o super_admin).
  const { data: roleRows, error: roleError } = await admin
    .from('user_roles')
    .select('role_id, clinic_id')
    .eq('user_id', appUser.id)
    .eq('active', true)
  if (roleError) return serverError('Role check failed', roleError)
  if (!canSendForClinic(roleRows ?? [], clinicId)) return await reject('not_in_clinic')
  if (body.clinicId !== undefined && String(body.clinicId).toLowerCase() !== clinicId) return await reject('clinic_mismatch')

  // Próximos turnos: si vienen los turnos, deben ser de ese paciente y de esa clínica.
  let entities = [referenceEntity]
  if (reference.kind === 'patient' && reference.appointmentIds.length > 0) {
    const { data: appts, error } = await admin
      .from('appointments')
      .select('id')
      .in('id', reference.appointmentIds)
      .eq('clinic_id', clinicId)
      .eq('patient_id', reference.patientId)
    if (error) return serverError('Appointments lookup failed', error)
    if ((appts ?? []).length !== reference.appointmentIds.length) return await reject('appointment_mismatch')
    entities = reference.appointmentIds.map(id => ({ entity_type: 'appointment', entity_id: id }))
  }

  const { data: clinic, error: clinicError } = await admin
    .from('clinics')
    .select('name')
    .eq('id', clinicId)
    .maybeSingle()
  if (clinicError) return serverError('Clinic lookup failed', clinicError)
  const fromLabel = buildFromLabel(clinic?.name)

  // 5. Se registra ANTES de enviar: si no se puede registrar, no se envía.
  const { data: auditRows, error: auditError } = await admin
    .from('audit_log')
    .insert(entities.map(entity => ({
      clinic_id: clinicId,
      user_id: appUser.id,
      ...entity,
      action: AUDIT_ACTION.PENDING,
      payload: { ...basePayload, result: 'pending' },
    })))
    .select('id')
  if (auditError || !auditRows || auditRows.length !== entities.length) {
    return serverError('Failed to record send attempt', auditError ?? { message: 'no audit rows returned' })
  }
  const auditIds = auditRows.map((row: { id: string }) => row.id)
  const closeAudit = async (action: string, result: string, error_message?: string) => {
    const { error } = await admin
      .from('audit_log')
      .update({
        action,
        payload: { ...basePayload, result, sent_at: new Date().toISOString(), ...(error_message ? { error: error_message } : {}) },
      })
      .in('id', auditIds)
    if (error) console.error('Failed to close send audit', { action, code: error.code, message: error.message })
  }

  const logRow = async (status: 'sent' | 'suppressed' | 'failed', error_message?: string) => {
    const { error } = await admin.from('email_send_log').insert({
      message_id: null,
      template_name: templateName,
      recipient_email: recipient,
      status,
      error_message: error_message ?? null,
    })
    if (error) console.error('Failed to write email_send_log', { code: error.code, message: error.message })
  }

  // 6. Envío.
  try {
    const element = React.createElement(template.component, templateData)
    const html = await renderAsync(element)
    const text = await renderAsync(element, { plainText: true })
    const subject = typeof template.subject === 'function' ? template.subject(templateData) : template.subject
    await sendLovableEmail(
      {
        to: recipient,
        from: `${fromLabel} <agenda@${FROM_DOMAIN}>`,
        sender_domain: SENDER_DOMAIN,
        subject,
        html,
        text,
        purpose: 'transactional',
        label: templateName,
        idempotency_key: idempotencyKey,
      },
      { apiKey, sendUrl: Deno.env.get('LOVABLE_SEND_URL') }
    )
  } catch (error) {
    if (error instanceof EmailAPIError && error.code === 'recipient_suppressed') {
      await logRow('suppressed')
      await closeAudit(AUDIT_ACTION.FAILED, 'suppressed')
      return json({ success: false, reason: 'email_suppressed' })
    }
    const msg = error instanceof Error ? error.message : String(error)
    await logRow('failed', msg.slice(0, 1000))
    await closeAudit(AUDIT_ACTION.FAILED, 'failed', msg.slice(0, 500))
    console.error('Email send failed', { templateName, error: msg })
    const status = error instanceof EmailAPIError && error.status ? error.status : 500
    return json({ error: MSG.sendFailed, details: msg }, status)
  }

  await logRow('sent')
  await closeAudit(AUDIT_ACTION.SENT, 'sent')
  return json({ success: true })
})
