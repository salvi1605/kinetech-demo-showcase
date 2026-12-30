import { supabase } from '@/integrations/supabase/client';
import type { TablesUpdate } from '@/integrations/supabase/types';
import { assertRowsSaved } from '@/utils/saveErrors';

export const TREATMENT_NOT_SAVED = 'No se guardaron los cambios: el tratamiento ya no existe o no tienes permiso para modificarlo';

/** Edita el tratamiento y confirma que la base lo guardó. */
export async function updateTreatment(id: string, changes: TablesUpdate<'treatment_types'>): Promise<void> {
  const { data, error } = await supabase
    .from('treatment_types')
    .update(changes)
    .eq('id', id)
    .select('id');
  if (error) throw error;
  assertRowsSaved(data, TREATMENT_NOT_SAVED);
}

/** Agrega profesionales a un tratamiento. */
export async function addTreatmentPractitioners(
  clinicId: string,
  treatmentId: string,
  practitionerIds: string[]
): Promise<void> {
  if (practitionerIds.length === 0) return;
  const { error } = await supabase.from('practitioner_treatments').insert(
    practitionerIds.map(practitionerId => ({
      practitioner_id: practitionerId,
      treatment_type_id: treatmentId,
      clinic_id: clinicId,
    }))
  );
  if (error) throw error;
}

/** Reemplaza solo los vínculos de profesionales activos; los inactivos se conservan. */
export async function replaceTreatmentPractitioners(
  clinicId: string,
  treatmentId: string,
  practitionerIds: string[],
  activePractitionerIds: string[]
): Promise<void> {
  if (activePractitionerIds.length === 0) return;

  const activeIds = new Set(activePractitionerIds);
  const selectedActiveIds = practitionerIds.filter(id => activeIds.has(id));
  const { error } = await supabase
    .from('practitioner_treatments')
    .delete()
    .eq('treatment_type_id', treatmentId)
    .in('practitioner_id', activePractitionerIds);
  if (error) throw error;
  await addTreatmentPractitioners(clinicId, treatmentId, selectedActiveIds);
}
