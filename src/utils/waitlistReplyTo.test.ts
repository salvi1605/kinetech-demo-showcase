/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { resolveReplyTo } from '../../supabase/functions/send-waitlist-offer/replyTo';

test('usa el email de la clínica cuando está cargado', () => {
  expect(resolveReplyTo('recepcion@clinica.com', 'ana@personal.com')).toEqual({
    replyTo: 'recepcion@clinica.com',
    source: 'clinic',
  })
})

test('quita espacios del email de la clínica', () => {
  expect(resolveReplyTo('  recepcion@clinica.com ', 'ana@personal.com').replyTo).toEqual('recepcion@clinica.com')
})

test('sin email de clínica, responde a quien ofreció', () => {
  for (const empty of [null, undefined, '', '   ']) {
    expect(resolveReplyTo(empty, 'ana@personal.com')).toEqual({ replyTo: 'ana@personal.com', source: 'staff' })
  }
})

test('un email de clínica inválido cae al de quien ofreció', () => {
  expect(resolveReplyTo('no-es-un-email', 'ana@personal.com').source).toEqual('staff')
  expect(resolveReplyTo('a@b.com\r\nBcc: x@y.com', 'ana@personal.com').source).toEqual('staff')
})

test('sin ningún email válido, no hay reply-to', () => {
  expect(resolveReplyTo(null, null)).toEqual({ replyTo: undefined, source: 'none' })
  expect(resolveReplyTo('', 'mal')).toEqual({ replyTo: undefined, source: 'none' })
})
