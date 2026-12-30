import { supabase } from '@/integrations/supabase/client';
import type { TablesUpdate } from '@/integrations/supabase/types';
import type { AvailabilityDay } from '@/components/practitioners/AvailabilityEditor';
import { saveCurrentTemplate } from '@/utils/availabilityVersionsStorage';
import { assertRowsSaved } from '@/utils/saveErrors';

export const PRACTITIONER_NOT_SAVED = 'No se guardaron los cambios: el profesional ya no existe o no tienes permiso para modificarlo';

/** Edita los datos del profesional y confirma que la base los guardó. */
export async function updatePractitioner(id: string, changes: TablesUpdate<'practitioners'>): Promise<void> {
  const { data, error } = await supabase
    .from('practitioners')
    .update(changes)
    .eq('id', id)
    .select('id');
  if (error) throw error;
  assertRowsSaved(data, PRACTITIONER_NOT_SAVED);
}

const replaceTreatments = async (clinicId: string, practitionerId: string, treatmentIds: string[]) => {
  const { error: deleteError } = await supabase
    .from('practitioner_treatments')
    .delete()
    .eq('practitioner_id', practitionerId);
  if (deleteError) throw deleteError;

  if (treatmentIds.length > 0) {
    const { error } = await supabase.from('practitioner_treatments').insert(
      treatmentIds.map(treatmentId => ({
        clinic_id: clinicId,
        practitioner_id: practitionerId,
        treatment_type_id: treatmentId,
      }))
    );
    if (error) throw error;
  }
};

export type PractitionerDetail = 'los horarios' | 'los tratamientos';

/**
 * Guarda los horarios (plantilla actual y versión base) y los tratamientos de un profesional ya
 * guardado. Devuelve lo que NO se pudo guardar: solo una lista vacía permite mostrar éxito.
 * `availability` en null deja los horarios sin tocar.
 */
export async function savePractitionerDetails(input: {
  clinicId: string;
  practitionerId: string;
  availability: AvailabilityDay[] | null;
  treatmentIds: string[];
}): Promise<PractitionerDetail[]> {
  const { clinicId, practitionerId, availability, treatmentIds } = input;
  const failed: PractitionerDetail[] = [];

  if (availability) {
    try {
      const { baseSynced } = await saveCurrentTemplate(clinicId, practitionerId, availability);
      if (!baseSynced) failed.push('los horarios');
    } catch (error) {
      console.error('Error saving practitioner availability:', error);
      failed.push('los horarios');
    }
  }

  try {
    await replaceTreatments(clinicId, practitionerId, treatmentIds);
  } catch (error) {
    console.error('Error saving practitioner treatments:', error);
    failed.push('los tratamientos');
  }

  return failed;
}
