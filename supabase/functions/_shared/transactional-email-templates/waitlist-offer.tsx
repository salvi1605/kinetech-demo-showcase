/// <reference types="npm:@types/react@18.3.1" />

import * as React from 'npm:react@18.3.1'
import {
  Body,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Preview,
  Section,
  Text,
} from 'npm:@react-email/components@0.0.22'
import type { TemplateEntry } from './registry.ts'

interface WaitlistOfferProps {
  patientName?: string
  clinicName?: string
  practitionerName?: string
  /** Día y fecha del hueco, p. ej. "lunes, 21 de diciembre de 2026". */
  slotDay?: string
  /** Hora de inicio HH:mm. */
  slotTime?: string
  treatmentName?: string
  /** Hora límite ya redactada, p. ej. "hoy a las 15:30". */
  deadlineText?: string
  clinicPhone?: string
}

const WaitlistOfferEmail = ({
  patientName,
  clinicName,
  practitionerName,
  slotDay,
  slotTime,
  treatmentName,
  deadlineText,
  clinicPhone,
}: WaitlistOfferProps) => {
  const greetingName = patientName?.trim() || 'Paciente'
  const clinic = clinicName?.trim() || 'AgendixPro'

  return (
    <Html lang="es" dir="ltr">
      <Head />
      <Preview>
        {`Se liberó un turno en ${clinic}${slotDay ? ` para el ${slotDay}` : ''}. Responde este correo para confirmarlo.`}
      </Preview>
      <Body style={main}>
        <Container style={container}>
          <Heading style={h1}>Tienes un turno disponible</Heading>
          <Text style={text}>Hola {greetingName},</Text>
          <Text style={text}>
            Se liberó un turno en <strong>{clinic}</strong> y, como estás en la lista de espera, te lo
            ofrecemos a ti primero:
          </Text>

          <Section style={card}>
            {practitionerName && <Row label="Profesional" value={practitionerName} />}
            {slotDay && <Row label="Día" value={slotDay} />}
            {slotTime && <Row label="Hora" value={slotTime} />}
            {treatmentName && <Row label="Tipo de turno" value={treatmentName} />}
          </Section>

          <Section style={messageBox}>
            <Text style={messageText}>
              Para confirmarlo, <strong>responde este correo</strong>
              {deadlineText ? <> antes de <strong>{deadlineText}</strong></> : null}. Tienes 2 horas para
              responder.
            </Text>
          </Section>

          <Text style={text}>
            El turno queda reservado recién cuando la clínica te confirme. Si no respondes a tiempo, se lo
            ofreceremos a la siguiente persona y tú sigues en la lista de espera.
          </Text>
          <Text style={text}>
            Si ese día no puedes, responde este correo para avisarnos y conservas tu lugar en la lista.
          </Text>

          <Hr style={hr} />
          <Text style={footer}>
            Si no reconoces este mensaje, comunícate con la clínica{clinicPhone ? ` al ${clinicPhone}` : ''}.
          </Text>
        </Container>
      </Body>
    </Html>
  )
}

const Row = ({ label: l, value }: { label: string; value: string }) => (
  <table style={rowTable}>
    <tbody>
      <tr>
        <td style={rowLabel}>{l}</td>
        <td style={rowValue}>{value}</td>
      </tr>
    </tbody>
  </table>
)

export const template = {
  component: WaitlistOfferEmail,
  subject: (data: Record<string, any>) =>
    data?.slotDay ? `Tienes un turno disponible - ${data.slotDay}` : 'Tienes un turno disponible',
  displayName: 'Oferta de lista de espera',
  previewData: {
    patientName: 'María Pérez',
    clinicName: 'AgendixPro Demo',
    practitionerName: 'Lic. Juan Gómez',
    slotDay: 'lunes, 15 de junio de 2026',
    slotTime: '10:30',
    treatmentName: 'FKT',
    deadlineText: 'hoy a las 12:30',
    clinicPhone: '+54 11 1234-5678',
  },
} satisfies TemplateEntry

export default WaitlistOfferEmail

const main = { backgroundColor: '#ffffff', fontFamily: 'Inter, Arial, sans-serif' }
const container = { padding: '24px 28px', maxWidth: '560px' }
const h1 = { fontSize: '22px', fontWeight: 'bold' as const, color: '#0f172a', margin: '0 0 20px' }
const text = { fontSize: '14px', color: '#475569', lineHeight: '1.6', margin: '0 0 16px' }
const messageBox = {
  borderLeft: '3px solid #3B82F6',
  padding: '10px 14px',
  margin: '8px 0 16px',
  backgroundColor: '#eff6ff',
  borderRadius: '4px',
}
const messageText = { fontSize: '14px', color: '#0f172a', lineHeight: '1.6', margin: '0' }
const card = {
  border: '1px solid #e2e8f0',
  borderRadius: '10px',
  padding: '16px 20px',
  margin: '8px 0 8px',
  backgroundColor: '#f8fafc',
}
const rowTable = { width: '100%', borderCollapse: 'collapse' as const, margin: '4px 0' }
const rowLabel = {
  fontSize: '13px',
  color: '#64748b',
  padding: '4px 8px 4px 0',
  width: '40%',
  verticalAlign: 'top' as const,
}
const rowValue = { fontSize: '14px', color: '#0f172a', padding: '4px 0', fontWeight: '500' as const }
const hr = { borderColor: '#e2e8f0', margin: '28px 0 16px' }
const footer = { fontSize: '12px', color: '#94a3b8', margin: '0' }
