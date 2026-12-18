import { useQuery } from '@tanstack/react-query';
import type { AvailabilityDay } from '@/components/practitioners/AvailabilityEditor';
import { computeAffectedAppointments, type AppointmentForImpact } from '@/utils/affectedAppointments';
import { fetchAppointmentsInRange } from '@/utils/availabilityVersionsStorage';
import { todayISO } from '@/utils/dateUtils';

export interface AffectedParams {
  clinicId: string;
  practitionerId: string;
  validFrom: string;
  validUntil: string | null;
  days: AvailabilityDay[];
}

/** Turnos del profesional que quedan fuera del horario de una versión programada. Solo lectura. */
export const loadAffectedAppointments = async (params: AffectedParams): Promise<AppointmentForImpact[]> => {
  const today = todayISO();
  const appointments = await fetchAppointmentsInRange({
    clinicId: params.clinicId,
    practitionerId: params.practitionerId,
    fromDate: params.validFrom > today ? params.validFrom : today,
    untilDate: params.validUntil,
  });
  return computeAffectedAppointments({
    appointments,
    days: params.days,
    validFrom: params.validFrom,
    validUntil: params.validUntil,
    today,
  });
};

export const AFFECTED_APPOINTMENTS_KEY = 'availability-version-affected';

export const useAffectedAppointments = (versionId: string, params: AffectedParams) =>
  useQuery({
    queryKey: [
      AFFECTED_APPOINTMENTS_KEY,
      params.clinicId,
      versionId,
      params.validFrom,
      params.validUntil,
      JSON.stringify(params.days),
    ],
    queryFn: () => loadAffectedAppointments(params),
  });
