import * as React from 'npm:react@18.3.1'
import { renderAsync } from 'npm:@react-email/components@0.0.22'
import { EmailAPIError, sendLovableEmail } from 'npm:@lovable.dev/email-js@0.3.1'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors'
import { z } from 'npm:zod@3.23.8'
import { TEMPLATES } from '../_shared/transactional-email-templates/registry.ts'
import { EMAIL_RE, resolveReplyTo } from './replyTo.ts'

// Correo de oferta de la lista de espera. Envío MANUAL: solo lo dispara una persona del
// equipo al apretar «Ofrecer». Recibe únicamente el id de la oferta: destinatario, clínica
// y contenido se leen del servidor, nunca del navegador.
const SITE_NAME = 'agendixpro'
const SENDER_DOMAIN = 'notify.agendixpro.app'
const FROM_DOMAIN = 'agendixpro.app'
const TEMPLATE_NAME = 'waitlist-offer'

const BodySchema = z.object({ offerId: z.string().uuid() })

const json = (data: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

const fail = (status: number, error_code: string, error: string) => json({ success: false, error_code, error }, status)

const safeTimeZone = (tz: string | null | undefined) => {
  try {
    new Intl.DateTimeFormat('es', { timeZone: tz || 'UTC' })
    return tz || 'UTC'
  } catch {
    return 'UTC'
  }
}

/** "lunes, 21 de diciembre de 2026" a partir de YYYY-MM-DD (sin corrimiento de zona). */
const formatSlotDay = (dateISO: string) =>
  new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${dateISO}T12:00:00Z`))

/** "hoy a las 15:30" o "el 21/12/2026 a las 15:30", en la hora de la clínica. */
const formatDeadline = (expiresAt: string, timeZone: string) => {
  const date = new Date(expiresAt)
  const day = (d: Date) =>
    new Intl.DateTimeFormat('es', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone }).format(d)
  const time = new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(date)
  return day(date) === day(new Date()) ? `hoy a las ${time}` : `el ${day(date)} a las ${time}`
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return fail(405, 'METHOD_NOT_ALLOWED', 'Method not allowed')

  const apiKey = Deno.env.get('LOVABLE_API_KEY')
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  if (!apiKey || !supabaseUrl || !serviceKey || !anonKey) {
    console.error('Missing required environment variables')
    return fail(500, 'SERVER_CONFIG', 'Error de configuración del servidor.')
  }

  const authHeader = req.headers.get('Authorization')
  if (!authHeader?.startsWith('Bearer ')) return fail(401, 'UNAUTHORIZED', 'Unauthorized')
  // Cliente con la sesión de quien llama: las lecturas pasan por los permisos de la base.
  const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } })
  const { data: claimsData, error: claimsError } = await userClient.auth.getClaims(authHeader.slice(7))
  const callerId = claimsData?.claims?.sub
  if (claimsError || !callerId) return fail(401, 'UNAUTHORIZED', 'Unauthorized')

  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return fail(400, 'INVALID_BODY', 'Invalid JSON in request body')
  }
  const parsed = BodySchema.safeParse(raw)
  if (!parsed.success) return json({ success: false, error_code: 'INVALID_BODY', error: parsed.error.flatten().fieldErrors }, 400)
  const { offerId } = parsed.data

  // 1. La oferta se lee con la sesión del usuario: si no puede operar esa lista, no la ve.
  const { data: offer, error: offerError } = await userClient
    .from('waitlist_offers')
    .select('id, clinic_id, entry_id, practitioner_id, slot_date, slot_start_time, treatment_type_id, expires_at, status')
    .eq('id', offerId)
    .maybeSingle()
  if (offerError) {
    console.error('Offer lookup failed', { code: offerError.code })
    return fail(500, 'SERVER_ERROR', 'No se pudo leer la oferta.')
  }
  if (!offer) return fail(404, 'OFFER_NOT_FOUND', 'No se encontró la oferta o no tienes permiso para verla.')
  if (offer.status !== 'pending' || new Date(offer.expires_at).getTime() <= Date.now()) {
    return fail(409, 'OFFER_NOT_PENDING', 'La oferta ya no está pendiente.')
  }

  // 2. Datos del correo, siempre de la misma clínica que la oferta.
  const admin = createClient(supabaseUrl, serviceKey)
  const [staffRes, entryRes, clinicRes, practitionerRes, treatmentRes] = await Promise.all([
    admin.from('users').select('id, email').eq('auth_user_id', callerId).eq('is_active', true).maybeSingle(),
    admin
      .from('waitlist_entries')
      .select('id, clinic_id, patient:patients(clinic_id, full_name, first_name, preferred_name, email, contact_auth_email)')
      .eq('id', offer.entry_id)
      .eq('clinic_id', offer.clinic_id)
      .maybeSingle(),
    admin.from('clinics').select('name, contact_phone, contact_email, timezone').eq('id', offer.clinic_id).maybeSingle(),
    admin.from('practitioners').select('display_name').eq('id', offer.practitioner_id).eq('clinic_id', offer.clinic_id).maybeSingle(),
    offer.treatment_type_id
      ? admin.from('treatment_types').select('name').eq('id', offer.treatment_type_id).eq('clinic_id', offer.clinic_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ])
  if (staffRes.error || entryRes.error || clinicRes.error || practitionerRes.error || treatmentRes.error) {
    console.error('Offer data lookup failed')
    return fail(500, 'SERVER_ERROR', 'No se pudieron leer los datos de la oferta.')
  }
  if (!staffRes.data) return fail(403, 'FORBIDDEN', 'Tu usuario no está activo.')
  const patient = (entryRes.data as any)?.patient
  const clinic = clinicRes.data
  if (!patient || patient.clinic_id !== offer.clinic_id || !clinic) {
    return fail(404, 'OFFER_NOT_FOUND', 'No se encontraron los datos de la oferta.')
  }

  // 3. Email y autorización del paciente (se vuelven a comprobar en el servidor).
  const recipient = typeof patient.email === 'string' ? patient.email.trim() : ''
  if (!recipient || !EMAIL_RE.test(recipient) || recipient.length > 320) {
    return fail(422, 'NO_EMAIL', 'El paciente no tiene un email válido en su ficha.')
  }
  if (patient.contact_auth_email !== true) {
    return fail(422, 'NO_CONSENT', 'El paciente no autorizó recibir emails. Primero actualiza su autorización en la ficha.')
  }

  const clinicName = (clinic.name || '').trim()
  const templateData = {
    patientName: (patient.preferred_name || patient.first_name || patient.full_name || '').trim(),
    clinicName,
    practitionerName: practitionerRes.data?.display_name || '',
    slotDay: formatSlotDay(offer.slot_date),
    slotTime: String(offer.slot_start_time).slice(0, 5),
    treatmentName: (treatmentRes.data as any)?.name || '',
    deadlineText: formatDeadline(offer.expires_at, safeTimeZone(clinic.timezone)),
    clinicPhone: clinic.contact_phone || '',
  }

  const template = TEMPLATES[TEMPLATE_NAME]
  const element = React.createElement(template.component, templateData)
  const html = await renderAsync(element)
  const text = await renderAsync(element, { plainText: true })
  const subject = typeof template.subject === 'function' ? template.subject(templateData) : template.subject
  const fromLabel = clinicName.replace(/[\r\n<>"]/g, '').slice(0, 80)
  // La respuesta del paciente llega a la casilla de la clínica; si no la cargó, a quien hizo la oferta.
  const { replyTo, source: replyToSource } = resolveReplyTo(clinic.contact_email, staffRes.data.email)

  const logRow = async (status: 'sent' | 'suppressed' | 'failed', error_message?: string) => {
    const { error } = await admin.from('email_send_log').insert({
      message_id: null,
      template_name: TEMPLATE_NAME,
      recipient_email: recipient,
      status,
      error_message: error_message ?? null,
      metadata: { offer_id: offer.id, clinic_id: offer.clinic_id, reply_to_source: replyToSource },
    })
    if (error) console.error('Failed to write email_send_log', { code: error.code })
  }

  try {
    await sendLovableEmail(
      {
        to: recipient,
        from: `${fromLabel || SITE_NAME} <agenda@${FROM_DOMAIN}>`,
        sender_domain: SENDER_DOMAIN,
        subject,
        html,
        text,
        purpose: 'transactional',
        label: TEMPLATE_NAME,
        idempotency_key: `waitlist-offer-${offer.id}`,
        reply_to: replyTo,
      },
      { apiKey, sendUrl: Deno.env.get('LOVABLE_SEND_URL') }
    )
  } catch (error) {
    if (error instanceof EmailAPIError && error.code === 'recipient_suppressed') {
      await logRow('suppressed')
      return fail(422, 'EMAIL_SUPPRESSED', 'Este paciente ya no recibe correos (se dio de baja o su casilla los rechazó).')
    }
    const msg = error instanceof Error ? error.message : String(error)
    await logRow('failed', msg.slice(0, 1000))
    console.error('Waitlist offer email failed', { error: msg })
    return fail(502, 'SEND_FAILED', 'No se pudo enviar el correo de la oferta.')
  }

  await logRow('sent')
  return json({ success: true, replyTo: replyTo ?? null })
})
