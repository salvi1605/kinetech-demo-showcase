import { parseLocalDate } from '@/utils/dateUtils';

/** Franja semanal de una versión de horario. Horas en HH:mm. */
export interface ResolverSlot {
  weekday: number; // 0 = domingo … 6 = sábado
  from: string;
  to: string;
  capacity: number | null;
  slotMinutes: number | null;
}

/** Versión de horario de un profesional. validFrom null = versión base (plantilla actual). */
export interface ResolverVersion {
  id: string;
  practitionerId: string;
  validFrom: string | null; // YYYY-MM-DD
  validUntil: string | null;
  createdAt?: string;
  slots: ResolverSlot[];
}

export interface ResolvedAvailability {
  /** Versión vigente en la fecha; null si el profesional no tiene ninguna. */
  version: ResolverVersion | null;
  /** Franjas de esa versión para el día de semana de la fecha. */
  daySlots: ResolverSlot[];
  /**
   * Hay un horario definido para esa fecha: rige una versión fechada (aunque no tenga horas)
   * o la versión base tiene al menos una franja. Si es false, la reserva no se restringe.
   */
  configured: boolean;
}

export const weekdayOfDate = (dateISO: string) => parseLocalDate(dateISO).getDay();

/**
 * Resolutor único de horarios por fecha.
 * Rige la versión fechada cuyo rango [validFrom, validUntil] contiene la fecha (desde el inicio
 * del día validFrom); si ninguna la contiene, rige la versión base. Las versiones terminadas
 * o todavía no iniciadas no intervienen.
 */
export const pickVersionForDate = (
  versions: ResolverVersion[],
  practitionerId: string,
  dateISO: string
): ResolverVersion | null => {
  const own = versions.filter(v => v.practitionerId === practitionerId);

  const dated = own
    .filter(v => v.validFrom !== null && v.validFrom <= dateISO && (v.validUntil === null || dateISO <= v.validUntil))
    .sort((a, b) => (b.validFrom as string).localeCompare(a.validFrom as string));
  if (dated.length > 0) return dated[0];

  const bases = own
    .filter(v => v.validFrom === null)
    .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  return bases[0] || null;
};

export const resolveAvailability = (
  versions: ResolverVersion[],
  practitionerId: string,
  dateISO: string
): ResolvedAvailability => {
  const version = pickVersionForDate(versions, practitionerId, dateISO);
  if (!version) return { version: null, daySlots: [], configured: false };
  const weekday = weekdayOfDate(dateISO);
  return {
    version,
    daySlots: version.slots.filter(s => s.weekday === weekday),
    configured: version.validFrom !== null || version.slots.length > 0,
  };
};
