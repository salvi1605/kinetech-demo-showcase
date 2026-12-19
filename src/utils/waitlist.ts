/** Lógica pura de la lista de espera (sin acceso a datos). */

export type WaitlistStatus = 'waiting' | 'offered' | 'confirmed' | 'removed';

/** Estados que cuentan como anotación activa en la cola. */
export const ACTIVE_WAITLIST_STATUSES: WaitlistStatus[] = ['waiting', 'offered'];

export interface WaitlistEntry {
  id: string;
  clinicId: string;
  patientId: string;
  practitionerId: string;
  treatmentTypeId: string | null;
  treatmentName: string | null;
  /** Misma convención que los horarios: 0 = domingo, 1 = lunes … 6 = sábado. null = cualquier día. */
  preferredWeekdays: number[] | null;
  preferredFromTime: string | null;
  preferredToTime: string | null;
  notes: string | null;
  status: WaitlistStatus;
  queueOrder: number;
  silenceCount: number;
  createdAt: string;
  patientName: string;
  patientEmail: string | null;
  /** El paciente autorizó recibir emails (contact_auth_email). */
  patientEmailConsent: boolean;
  /** false cuando el usuario no tiene permiso para ver la ficha de este paciente. */
  patientVisible: boolean;
  /** Oferta vigente de la anotación (solo en estado «Ofrecido»). */
  pendingOffer: WaitlistPendingOffer | null;
}

/** Oferta pendiente de un hueco. */
export interface WaitlistPendingOffer {
  id: string;
  slotDate: string; // YYYY-MM-DD
  slotStartTime: string; // HH:mm
  slotDurationMinutes: number;
  treatmentTypeId: string | null;
  treatmentName: string | null;
  offeredAt: string;
  expiresAt: string;
}

export interface WaitlistPreference {
  weekdays: number[] | null;
  fromTime: string | null;
  toTime: string | null;
  treatmentName?: string | null;
}

export const DUPLICATE_ENTRY_MESSAGE = 'Este paciente ya está en la lista de espera de este profesional.';

/** Días que se pueden elegir como preferencia, en el orden de la agenda (lunes a viernes). */
export const WAITLIST_WEEKDAYS: { value: number; short: string; long: string }[] = [
  { value: 1, short: 'Lun', long: 'Lunes' },
  { value: 2, short: 'Mar', long: 'Martes' },
  { value: 3, short: 'Mié', long: 'Miércoles' },
  { value: 4, short: 'Jue', long: 'Jueves' },
  { value: 5, short: 'Vie', long: 'Viernes' },
];

const SHORT_DAY: Record<number, string> = { 0: 'Dom', 1: 'Lun', 2: 'Mar', 3: 'Mié', 4: 'Jue', 5: 'Vie', 6: 'Sáb' };
// Orden de lectura: la semana empieza el lunes y el domingo va al final.
const dayRank = (d: number) => (d === 0 ? 7 : d);

/** Cola visible: solo anotaciones activas, por queue_order ascendente (desempate por fecha de anotación). */
export const sortQueue = <T extends Pick<WaitlistEntry, 'status' | 'queueOrder' | 'createdAt'>>(entries: T[]): T[] =>
  entries
    .filter(e => ACTIVE_WAITLIST_STATUSES.includes(e.status))
    .sort((a, b) => a.queueOrder - b.queueOrder || a.createdAt.localeCompare(b.createdAt));

/** Días válidos (0–6) sin repetir y ordenados; sin días = null (cualquier día). */
export const normalizeWeekdays = (weekdays: number[] | null | undefined): number[] | null => {
  const clean = Array.from(new Set((weekdays ?? []).filter(d => Number.isInteger(d) && d >= 0 && d <= 6)));
  if (clean.length === 0) return null;
  return clean.sort((a, b) => dayRank(a) - dayRank(b));
};

/** "09:00:00" -> "09:00"; vacío -> null. */
export const toHHmm = (time: string | null | undefined): string | null => (time ? time.slice(0, 5) : null);

const joinList = (items: string[]) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;

const summarizeDays = (weekdays: number[] | null): string => {
  const days = normalizeWeekdays(weekdays);
  if (!days) return 'Cualquier día';
  if (days.length === 5 && days.every((d, i) => d === i + 1)) return 'Lunes a viernes';
  return joinList(days.map(d => SHORT_DAY[d]));
};

const summarizeTime = (fromTime: string | null, toTime: string | null): string | null => {
  const from = toHHmm(fromTime);
  const to = toHHmm(toTime);
  if (from && to) return `de ${from} a ${to}`;
  if (from) return `desde las ${from}`;
  if (to) return `hasta las ${to}`;
  return null;
};

/** Resumen legible de la preferencia: días · franja · tipo de turno. */
export const summarizePreference = (pref: WaitlistPreference): string => {
  const days = normalizeWeekdays(pref.weekdays);
  const time = summarizeTime(pref.fromTime, pref.toTime);
  const treatment = pref.treatmentName?.trim() || null;
  if (!days && !time) return treatment ? `Cualquier día y horario · ${treatment}` : 'Cualquier día y horario';
  return [summarizeDays(days), time, treatment].filter(Boolean).join(' · ');
};

export const waitlistStatusLabel = (status: WaitlistStatus): string => {
  switch (status) {
    case 'waiting': return 'En espera';
    case 'offered': return 'Ofrecido';
    case 'confirmed': return 'Confirmado';
    default: return 'Retirado';
  }
};

/** Valida la franja preferida (cada extremo es opcional). Devuelve el mensaje de error o null. */
export const validatePreferredRange = (fromTime: string | null, toTime: string | null): string | null => {
  const from = toHHmm(fromTime);
  const to = toHHmm(toTime);
  if (from && to && from >= to) return 'La hora «hasta» debe ser posterior a la hora «desde».';
  return null;
};

/** ¿El paciente ya tiene una anotación activa con ese profesional? */
export const hasActiveEntry = (
  entries: Pick<WaitlistEntry, 'patientId' | 'practitionerId' | 'status'>[],
  patientId: string,
  practitionerId: string,
): boolean =>
  entries.some(e => e.patientId === patientId && e.practitionerId === practitionerId && ACTIVE_WAITLIST_STATUSES.includes(e.status));

/** Error de la base por el índice único de anotación activa (paciente + profesional). */
export const isDuplicateEntryError = (error: unknown): boolean => {
  const e = error as { code?: string; message?: string } | null;
  if (!e) return false;
  return e.code === '23505' || (e.message ?? '').includes('uq_waitlist_entries_active');
};
