/** Reglas puras del flujo de oferta de la lista de espera (sin acceso a datos). */
import type { ResolvedAvailability } from '@/utils/availabilityResolver';
import { parseLocalDate } from '@/utils/dateUtils';
import { toHHmm, type WaitlistEntry, type WaitlistStatus } from '@/utils/waitlist';

/** Horas que tiene el paciente para responder una oferta. */
export const OFFER_TTL_HOURS = 2;

export interface BusyItem {
  startTime: string; // HH:mm
  durationMinutes: number;
}

export interface OfferException {
  type: 'clinic_closed' | 'practitioner_block' | 'extended_hours';
  practitionerId: string | null;
  fromTime: string | null;
  toTime: string | null;
  reason: string | null;
}

/** Estado del día del hueco, leído de la base antes de ofrecer. */
export interface OfferContext {
  /** Horario vigente del profesional en esa fecha (resolutor por fecha). */
  resolved: ResolvedAvailability;
  /** Excepciones de la clínica en esa fecha (los feriados entran como clinic_closed). */
  exceptions: OfferException[];
  /** Turnos no cancelados del profesional ese día. */
  practitionerAppointments: BusyItem[];
  /** Turnos no cancelados de toda la clínica que empiezan a la misma hora (filas de la agenda). */
  clinicAppointmentsAtStart: number;
  /** Ofertas pendientes del profesional para ese día. */
  pendingOffers: (BusyItem & { expiresAt: string })[];
  /** Filas por bloque de la agenda de la clínica. */
  subSlotsPerBlock: number;
}

export interface OfferCandidate {
  entryStatus: WaitlistStatus;
  hasPendingOffer: boolean;
  patientVisible: boolean;
  patientEmail: string | null;
  patientEmailConsent: boolean;
  practitionerId: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  durationMinutes: number;
  treatmentTypeId: string | null;
}

const toMinutes = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};

const overlaps = (aStart: string, aDuration: number, bStart: string, bDuration: number) =>
  toMinutes(aStart) < toMinutes(bStart) + bDuration && toMinutes(bStart) < toMinutes(aStart) + aDuration;

const pad = (n: number) => String(n).padStart(2, '0');
const localDateISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localHHmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Una oferta pendiente deja de contar en cuanto pasa su hora límite, aunque aún no se haya materializado. */
export const isOfferExpired = (offer: { expiresAt: string }, now: Date): boolean =>
  new Date(offer.expiresAt).getTime() <= now.getTime();

/** Franjas en las que el profesional atiende ese día: horario vigente más horarios especiales. */
const workingRanges = (ctx: OfferContext, practitionerId: string) => [
  ...ctx.resolved.daySlots.map(s => ({ from: s.from, to: s.to, capacity: s.capacity })),
  ...ctx.exceptions
    .filter(e => e.type === 'extended_hours' && e.practitionerId === practitionerId && e.fromTime && e.toTime)
    .map(e => ({ from: e.fromTime as string, to: e.toTime as string, capacity: null as number | null })),
];

/**
 * Capacidad del hueco: la del horario vigente en esa franja. Sin horario configurado, o en un
 * horario especial sin capacidad propia, se usan las filas por bloque de la agenda.
 */
export const slotCapacity = (ctx: OfferContext, practitionerId: string, startTime: string): number => {
  const range = workingRanges(ctx, practitionerId).find(r => startTime >= r.from && startTime < r.to);
  const capacity = range?.capacity;
  return capacity && capacity > 0 ? capacity : ctx.subSlotsPerBlock;
};

/** Lugares ya tomados en el hueco: turnos activos que se superponen más ofertas pendientes vigentes. */
export const countSlotOccupancy = (
  ctx: Pick<OfferContext, 'practitionerAppointments' | 'pendingOffers'>,
  startTime: string,
  durationMinutes: number,
  now: Date,
): { appointments: number; offers: number; total: number } => {
  const appointments = ctx.practitionerAppointments.filter(a =>
    overlaps(startTime, durationMinutes, a.startTime, a.durationMinutes)).length;
  const offers = ctx.pendingOffers.filter(o =>
    !isOfferExpired(o, now) && overlaps(startTime, durationMinutes, o.startTime, o.durationMinutes)).length;
  return { appointments, offers, total: appointments + offers };
};

/** Valida lo que no depende del día: anotación, paciente y datos del formulario. */
export const validateOfferBasics = (c: OfferCandidate, now: Date): string | null => {
  if (c.entryStatus !== 'waiting') return 'Esta anotación ya no está en espera. Actualiza la lista.';
  if (c.hasPendingOffer) return 'Este paciente ya tiene una oferta pendiente.';
  if (!c.patientVisible) {
    return 'No tienes acceso a la ficha de este paciente, así que no se puede comprobar su email ni su autorización. Pide a recepción que haga la oferta.';
  }
  if (!c.patientEmail?.trim()) return 'El paciente no tiene email en su ficha. Cárgalo antes de ofrecerle un hueco.';
  if (!c.patientEmailConsent) {
    return 'El paciente no autorizó recibir emails. Primero actualiza su autorización en la ficha.';
  }
  if (!c.date) return 'Elige la fecha del hueco.';
  if (!c.startTime) return 'Elige la hora de inicio del hueco.';
  if (!c.durationMinutes || c.durationMinutes <= 0) return 'Elige la duración del hueco.';
  if (!c.treatmentTypeId) return 'Elige el tipo de turno.';
  const today = localDateISO(now);
  if (c.date < today || (c.date === today && c.startTime <= localHHmm(now))) {
    return 'Ese hueco ya pasó. Elige una fecha y hora futuras.';
  }
  return null;
};

/** Valida el hueco contra el día: excepciones, horario vigente y capacidad. */
export const validateOfferSlot = (c: OfferCandidate, ctx: OfferContext, now: Date): string | null => {
  const closed = ctx.exceptions.find(e => e.type === 'clinic_closed');
  if (closed) return `La clínica está cerrada ese día${closed.reason ? ` (${closed.reason})` : ''}.`;

  const block = ctx.exceptions.find(e =>
    e.type === 'practitioner_block' && e.practitionerId === c.practitionerId &&
    (!e.fromTime || !e.toTime || (c.startTime >= e.fromTime && c.startTime < e.toTime)));
  if (block) return `El profesional tiene un bloqueo en ese horario${block.reason ? ` (${block.reason})` : ''}.`;

  const ranges = workingRanges(ctx, c.practitionerId);
  // Sin horario configurado la reserva no se restringe, igual que en el resto de la agenda.
  if (ctx.resolved.configured || ranges.length > 0) {
    if (ranges.length === 0) return 'El profesional no atiende ese día según su horario vigente.';
    if (!ranges.some(r => c.startTime >= r.from && c.startTime < r.to)) {
      return `El hueco queda fuera del horario del profesional ese día. Atiende: ${ranges.map(r => `${r.from}–${r.to}`).join(', ')}.`;
    }
  }

  const capacity = slotCapacity(ctx, c.practitionerId, c.startTime);
  const used = countSlotOccupancy(ctx, c.startTime, c.durationMinutes, now);
  if (used.total >= capacity) {
    const detail = [
      used.appointments > 0 ? (used.appointments === 1 ? '1 turno' : `${used.appointments} turnos`) : null,
      used.offers > 0 ? (used.offers === 1 ? '1 oferta pendiente' : `${used.offers} ofertas pendientes`) : null,
    ].filter(Boolean).join(' y ');
    return `No queda lugar en ese horario: la capacidad es ${capacity} y ya hay ${detail}.`;
  }
  if (ctx.clinicAppointmentsAtStart >= ctx.subSlotsPerBlock) {
    return 'No quedan filas libres en la agenda de la clínica para esa hora.';
  }
  return null;
};

/** Validación completa antes de crear la oferta. Devuelve el primer motivo que la bloquea, o null. */
export const validateOffer = (c: OfferCandidate, ctx: OfferContext, now: Date): string | null =>
  validateOfferBasics(c, now) ?? validateOfferSlot(c, ctx, now);

/** Primera fecha desde hoy que coincide con los días preferidos; sin preferencia, hoy. */
export const defaultOfferDate = (preferredWeekdays: number[] | null, now: Date): string => {
  if (!preferredWeekdays || preferredWeekdays.length === 0) return localDateISO(now);
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let i = 0; i < 7; i++) {
    if (preferredWeekdays.includes(day.getDay())) return localDateISO(day);
    day.setDate(day.getDate() + 1);
  }
  return localDateISO(now);
};

/** Valores iniciales del diálogo de oferta, tomados de la preferencia de la anotación. */
export const offerDefaults = (
  entry: Pick<WaitlistEntry, 'preferredWeekdays' | 'preferredFromTime' | 'treatmentTypeId'>,
  now: Date,
  slotMinutes: number,
) => ({
  date: defaultOfferDate(entry.preferredWeekdays, now),
  startTime: toHHmm(entry.preferredFromTime) ?? '',
  durationMinutes: slotMinutes,
  treatmentTypeId: entry.treatmentTypeId ?? '',
});

const SHORT_DAY = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

/** "lun 21/12/2026 · 10:00 (30 min)". */
export const formatOfferSlot = (o: { slotDate: string; slotStartTime: string; slotDurationMinutes: number }): string => {
  const d = parseLocalDate(o.slotDate);
  return `${SHORT_DAY[d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} · ${o.slotStartTime} (${o.slotDurationMinutes} min)`;
};

/** Hora límite para responder: "hoy a las 15:30" o "el 21/12/2026 a las 15:30". */
export const formatOfferDeadline = (expiresAt: string, now: Date): string => {
  const d = new Date(expiresAt);
  const time = localHHmm(d);
  return localDateISO(d) === localDateISO(now)
    ? `hoy a las ${time}`
    : `el ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} a las ${time}`;
};
