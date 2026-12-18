import { supabase } from '@/integrations/supabase/client';
import { weekdayOfDate } from '@/utils/availabilityResolver';
import { fetchResolvedAvailability } from '@/utils/availabilityVersionsStorage';

interface AvailabilityCheck {
  practitionerId: string;
  date: string;      // YYYY-MM-DD
  startTime: string;  // HH:mm
  clinicId: string;
}

interface AvailabilitySlot {
  from: string; // HH:mm
  to: string;   // HH:mm
}

interface AvailabilityResult {
  available: boolean;
  hasAvailabilityConfigured: boolean;
  availableSlots: AvailabilitySlot[];
  message?: string;
}

/**
 * Normaliza un string de hora a formato HH:mm (5 caracteres).
 * Soporta "08:00:00" → "08:00" y "08:00" → "08:00".
 */
function normalizeTime(time: string): string {
  return time.substring(0, 5);
}

/**
 * Verifica si la hora de inicio de una cita cae dentro de la disponibilidad
 * vigente del profesional en esa fecha (versión fechada o plantilla base),
 * O dentro de una excepción de tipo extended_hours para esa fecha específica.
 *
 * Si el profesional NO tiene disponibilidad configurada, se permite (fail-open)
 * para no bloquear en clínicas que aún no la hayan configurado.
 */
export async function checkPractitionerAvailability(
  candidate: AvailabilityCheck
): Promise<AvailabilityResult> {
  const weekday = weekdayOfDate(candidate.date);

  // Horario vigente en esa fecha (versión fechada o base) y excepciones extended_hours, en paralelo
  const [resolved, extendedRes] = await Promise.all([
    fetchResolvedAvailability(candidate.clinicId, candidate.practitionerId, candidate.date).catch(err => {
      console.error('Error checking practitioner availability:', err);
      return null;
    }),
    supabase
      .from('schedule_exceptions')
      .select('from_time, to_time')
      .eq('practitioner_id', candidate.practitionerId)
      .eq('clinic_id', candidate.clinicId)
      .eq('date', candidate.date)
      .eq('type', 'extended_hours'),
  ]);

  if (!resolved) {
    return { available: true, hasAvailabilityConfigured: false, availableSlots: [] };
  }

  const slots = resolved.daySlots;
  const extendedSlots = extendedRes.data || [];

  if (slots.length === 0 && extendedSlots.length === 0) {
    if (!resolved.configured) {
      // Sin horario configurado → no se restringe (fail-open)
      return { available: true, hasAvailabilityConfigured: false, availableSlots: [] };
    }

    // El horario vigente en esa fecha no incluye este día y no hay extended_hours
    const dayNames = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
    return {
      available: false,
      hasAvailabilityConfigured: true,
      availableSlots: [],
      message: `El profesional no tiene disponibilidad configurada para los ${dayNames[weekday]}`,
    };
  }

  // Combine regular slots + extended_hours into one list
  const availableSlots: AvailabilitySlot[] = [
    ...slots.map(s => ({ from: s.from, to: s.to })),
    ...extendedSlots
      .filter(s => s.from_time && s.to_time)
      .map(s => ({
        from: normalizeTime(s.from_time!),
        to: normalizeTime(s.to_time!),
      })),
  ];

  const startTime = normalizeTime(candidate.startTime);

  // Check if startTime falls within any slot (regular or extended)
  const isWithinSlot = availableSlots.some(slot => {
    return startTime >= slot.from && startTime < slot.to;
  });

  if (isWithinSlot) {
    return { available: true, hasAvailabilityConfigured: true, availableSlots };
  }

  // Format available slots for the message
  const slotsText = availableSlots
    .map(s => `${s.from}–${s.to}`)
    .join(', ');

  return {
    available: false,
    hasAvailabilityConfigured: true,
    availableSlots,
    message: `Fuera del horario del profesional. Disponible: ${slotsText}`,
  };
}
