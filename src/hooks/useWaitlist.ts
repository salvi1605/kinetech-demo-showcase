import { useQuery } from '@tanstack/react-query';
import { fetchWaitingCounts, fetchWaitlistEntries } from '@/utils/waitlistStorage';

export const waitlistKey = (clinicId: string | null | undefined, practitionerId: string | null | undefined) =>
  ['waitlist', clinicId, practitionerId] as const;

/** Anotaciones activas de la lista de espera de un profesional. */
export const useWaitlist = (clinicId: string | null | undefined, practitionerId: string | null | undefined) =>
  useQuery({
    queryKey: waitlistKey(clinicId, practitionerId),
    queryFn: () => fetchWaitlistEntries(clinicId as string, practitionerId as string),
    enabled: !!clinicId && !!practitionerId,
  });

export const waitlistCountsKey = (clinicId: string | null | undefined) => ['waitlist-counts', clinicId] as const;

/** Personas en espera por profesional de la clínica (una sola consulta para toda la agenda). */
export const useWaitlistCounts = (clinicId: string | null | undefined) =>
  useQuery({
    queryKey: waitlistCountsKey(clinicId),
    queryFn: () => fetchWaitingCounts(clinicId as string),
    enabled: !!clinicId,
    staleTime: 60_000,
  });
