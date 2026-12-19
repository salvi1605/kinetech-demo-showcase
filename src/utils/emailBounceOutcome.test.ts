/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { processEmailOutcome, type OutcomeStore } from '../../supabase/functions/handle-email-events/outcome';

const makeStore = () => {
  const patients = [
    { id: 'p1', email: ' Rebote@Example.test ', email_invalid: false, email_hard_bounce_count: 0 },
    { id: 'p2', email: 'rebote@example.test', email_invalid: false, email_hard_bounce_count: 0 },
    { id: 'p3', email: 'otra@example.test', email_invalid: false, email_hard_bounce_count: 0 },
  ];
  const suppressed = new Map<string, string>();
  const logs: Array<{ status: string; metadata: Record<string, unknown>; recipient_email: string }> = [];
  const store: OutcomeStore = {
    alreadyProcessed: async (id) => logs.some((l) => l.metadata.event_id === id),
    upsertSuppression: async (email, reason) => { suppressed.set(email, reason); },
    markPatientsBounced: async (email) => {
      const hit = patients.filter((p) => p.email.trim().toLowerCase() === email);
      hit.forEach((p) => { p.email_invalid = true; p.email_hard_bounce_count += 1; });
      return hit.length;
    },
    insertLog: async (row) => { logs.push(row); },
  };
  return { store, patients, suppressed, logs };
};

const event = (id: string, recipient = 'REBOTE@example.test') => ({ event_id: id, data: { recipient, message_id: 'm1' } });

test('un rebote permanente marca inválido el email al primer rebote, en todas las fichas con esa dirección', async () => {
  const s = makeStore();
  await processEmailOutcome(s.store, event('e1'), 'bounce');
  expect(s.patients.map((p) => [p.email_invalid, p.email_hard_bounce_count])).toEqual([[true, 1], [true, 1], [false, 0]]);
  expect(s.suppressed.get('rebote@example.test')).toBe('bounce');
  expect(s.logs).toHaveLength(1);
  expect(s.logs[0]).toMatchObject({ status: 'bounced', recipient_email: 'rebote@example.test', metadata: { event_id: 'e1', patients_marked_invalid: 2 } });
});

test('el mismo aviso reenviado no vuelve a contar el rebote', async () => {
  const s = makeStore();
  await processEmailOutcome(s.store, event('e1'), 'bounce');
  await processEmailOutcome(s.store, event('e1'), 'bounce');
  expect(s.patients[0].email_hard_bounce_count).toBe(1);
  expect(s.logs).toHaveLength(1);
});

test('una queja o una desuscripción no marcan el email como inválido', async () => {
  const s = makeStore();
  await processEmailOutcome(s.store, event('e2'), 'complaint');
  await processEmailOutcome(s.store, event('e3'), 'unsubscribe');
  expect(s.patients.some((p) => p.email_invalid)).toBe(false);
  expect(s.suppressed.get('rebote@example.test')).toBe('unsubscribe');
  expect(s.logs.map((l) => l.status)).toEqual(['complained', 'suppressed']);
});
