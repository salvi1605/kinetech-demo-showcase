import { createEmailWebhookHandler } from 'npm:@lovable.dev/email-js@0.3.1'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { processEmailOutcome, type OutcomeEvent, type OutcomeReason, type OutcomeStore } from './outcome.ts'

// Notification-only record of terminal email outcomes in the app's kept tables.
// Lovable enforces suppression at send time; these rows never gate manual sends.
// A permanent bounce also marks the address invalid on matching patient records.
const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
)

const fail = (what: string, error: { code?: string; message: string }, eventId: string): never => {
  console.error(what, { code: error.code, message: error.message, event_id: eventId })
  throw new Error(what)
}

const storeFor = (eventId: string): OutcomeStore => ({
  async alreadyProcessed(id) {
    const { data, error } = await supabase.from('email_send_log').select('id').eq('metadata->>event_id', id).limit(1)
    if (error) fail('Failed to check processed event', error, eventId)
    return (data ?? []).length > 0
  },
  async upsertSuppression(email, reason) {
    const { error } = await supabase
      .from('suppressed_emails')
      .upsert({ email, reason, metadata: null }, { onConflict: 'email' })
    if (error) fail('Failed to write suppression', error, eventId)
  },
  async markPatientsBounced(email) {
    const { data, error } = await supabase.rpc('mark_patient_email_bounced', { p_email: email })
    if (error) fail('Failed to mark patient email as invalid', error, eventId)
    return typeof data === 'number' ? data : 0
  },
  async insertLog(row) {
    const { error } = await supabase.from('email_send_log').insert({ ...row, template_name: 'system' })
    if (error) fail('Failed to write send log', error, eventId)
  },
})

const record = (reason: OutcomeReason) => (event: OutcomeEvent) =>
  processEmailOutcome(storeFor(event.event_id), event, reason)

const handler = createEmailWebhookHandler({
  apiKey: Deno.env.get('LOVABLE_API_KEY')!,
  on: {
    'email.bounced': record('bounce'),
    'email.complaint': record('complaint'),
    'email.unsubscribed': record('unsubscribe'),
  },
})

Deno.serve((req) => handler(req))
