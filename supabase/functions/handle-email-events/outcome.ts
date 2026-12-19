// Registro de resultados terminales de correo (rebote permanente, queja, desuscripción).
// Lógica pura: se prueba desde src/utils/emailBounceOutcome.test.ts.
// Un rebote permanente marca inválido el email en las fichas de pacientes con esa dirección
// (al primer rebote). El desmarcado ocurre en la base cuando el personal corrige el email.

export type OutcomeReason = 'bounce' | 'complaint' | 'unsubscribe'

export const OUTCOME_STATUS: Record<OutcomeReason, 'bounced' | 'complained' | 'suppressed'> = {
  bounce: 'bounced',
  complaint: 'complained',
  unsubscribe: 'suppressed',
}

export const OUTCOME_MESSAGE: Record<OutcomeReason, string> = {
  bounce: 'Permanent bounce — email address is invalid or rejected',
  complaint: 'Spam complaint — recipient marked email as spam',
  unsubscribe: 'Recipient unsubscribed',
}

export interface OutcomeEvent {
  event_id: string
  data: { recipient: string; message_id?: string | null }
}

export interface OutcomeStore {
  /** ¿Ya se registró este mismo aviso? (el proveedor puede reenviarlo) */
  alreadyProcessed(eventId: string): Promise<boolean>
  upsertSuppression(email: string, reason: OutcomeReason): Promise<void>
  /** Marca inválido el email en las fichas con esa dirección. Devuelve cuántas fichas marcó. */
  markPatientsBounced(email: string): Promise<number>
  insertLog(row: {
    message_id: string | null
    recipient_email: string
    status: string
    error_message: string
    metadata: Record<string, unknown>
  }): Promise<void>
}

export async function processEmailOutcome(store: OutcomeStore, event: OutcomeEvent, reason: OutcomeReason): Promise<void> {
  if (await store.alreadyProcessed(event.event_id)) return
  const email = event.data.recipient.trim().toLowerCase()
  await store.upsertSuppression(email, reason)
  const metadata: Record<string, unknown> = { event_id: event.event_id }
  if (reason === 'bounce') metadata.patients_marked_invalid = await store.markPatientsBounced(email)
  await store.insertLog({
    message_id: event.data.message_id ?? null,
    recipient_email: email,
    status: OUTCOME_STATUS[reason],
    error_message: OUTCOME_MESSAGE[reason],
    metadata,
  })
}
