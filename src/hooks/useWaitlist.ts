import { useQuery } from '@tanstack/react-query';
import { fetchWaitlistEntries } from '@/utils/waitlistStorage';

export const waitlistKey = (clinicId: string | null | undefined, practitionerId: string | null | undefined) =>
  ['waitlist', clinicId, practitionerId] as const;

/** Anotaciones activas de la lista de espera de un profesional. */
export const useWaitlist = (clinicId: string | null | undefined, practitionerId: string | null | undefined) =>
  useQuery({
    queryKey: waitlistKey(clinicId, practitionerId),
    queryFn: () => fetchWaitlistEntries(clinicId as string, practitionerId as string),
    enabled: !!clinicId && !!practitionerId,
  });
