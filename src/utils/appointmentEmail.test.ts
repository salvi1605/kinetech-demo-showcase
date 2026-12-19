/// <reference types="bun" />
import { beforeEach, describe, expect, mock, test } from 'bun:test';

let calls: { name: string; body: any }[] = [];
let rpcCalls: string[] = [];
let respond: () => { data: any; error: any } = () => ({ data: { success: true }, error: null });

mock.module('@/integrations/supabase/client', () => ({
  supabase: {
    functions: { invoke: async (name: string, opts: { body: any }) => { calls.push({ name, body: opts.body }); return respond(); } },
    rpc: async (name: string) => { rpcCalls.push(name); return { data: null, error: null }; },
  },
}));

const { SEND_EMAIL_FALLBACK_ERROR, sendAppointmentEmail } = await import('./appointmentEmail');

const info = { templateName: 'appointment-info' as const, appointmentId: 'turno-1', clinicId: 'clinica-1', recipientEmail: 'ana@prueba.test', templateData: { patientName: 'Ana' } };

beforeEach(() => {
  calls = [];
  rpcCalls = [];
  respond = () => ({ data: { success: true }, error: null });
});

describe('envío manual de correos de turno', () => {
  test('manda la referencia del turno y la clínica, y no registra nada desde la app', async () => {
    expect(await sendAppointmentEmail(info)).toBe('sent');
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe('send-appointment-email');
    expect(calls[0].body).toMatchObject({ templateName: 'appointment-info', appointmentId: 'turno-1', clinicId: 'clinica-1', recipientEmail: 'ana@prueba.test' });
    expect(calls[0].body.idempotencyKey).toMatch(/^appointment-info-turno-1-\d+$/);
    expect(calls[0].body.fromLabel).toBeUndefined();
    expect(rpcCalls).toEqual([]);
  });

  test('próximos turnos: manda el paciente y los turnos incluidos', async () => {
    await sendAppointmentEmail({ templateName: 'upcoming-appointments', patientId: 'pac-1', appointmentIds: ['t1', 't2'], recipientEmail: 'ana@prueba.test', templateData: {} });
    expect(calls[0].body).toMatchObject({ patientId: 'pac-1', appointmentIds: ['t1', 't2'] });
    expect(calls[0].body.idempotencyKey).toMatch(/^upcoming-appointments-pac-1-\d+$/);
  });

  test('si el servidor rechaza, se muestra su mensaje y no un error genérico en inglés', async () => {
    respond = () => ({ data: null, error: { message: 'Edge Function returned a non-2xx status code', context: new Response(JSON.stringify({ error: 'No tienes permiso para enviar este correo.' }), { status: 403 }) } });
    await expect(sendAppointmentEmail(info)).rejects.toThrow('No tienes permiso para enviar este correo.');
  });

  test('si no hay mensaje del servidor, se muestra uno propio', async () => {
    respond = () => ({ data: null, error: { message: 'Failed to fetch' } });
    await expect(sendAppointmentEmail(info)).rejects.toThrow(SEND_EMAIL_FALLBACK_ERROR);
  });

  test('una dirección dada de baja no cuenta como enviado', async () => {
    respond = () => ({ data: { success: false, reason: 'email_suppressed' }, error: null });
    expect(await sendAppointmentEmail(info)).toBe('suppressed');
  });

  test('una respuesta sin confirmación de envío no cuenta como enviado', async () => {
    respond = () => ({ data: {}, error: null });
    await expect(sendAppointmentEmail(info)).rejects.toThrow(SEND_EMAIL_FALLBACK_ERROR);
  });
});
