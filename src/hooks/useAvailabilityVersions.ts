import { useQuery } from '@tanstack/react-query';
import { fetchDatedVersions } from '@/utils/availabilityVersionsStorage';

export const availabilityVersionsKey = (clinicId: string | null | undefined) =>
  ['availability-versions', clinicId] as const;

/** Cambios programados de la clínica. Solo se consultan cuando el usuario puede gestionarlos. */
export const useAvailabilityVersions = (clinicId: string | null | undefined, enabled: boolean) =>
  useQuery({
    queryKey: availabilityVersionsKey(clinicId),
    queryFn: () => fetchDatedVersions(clinicId as string),
    enabled: enabled && !!clinicId,
  });
