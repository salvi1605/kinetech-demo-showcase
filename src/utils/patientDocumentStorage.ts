import { supabase } from '@/integrations/supabase/client';
import { assertRowsSaved, SaveError } from '@/utils/saveErrors';

export const DOCUMENT_FILE_NOT_DELETED = 'No se pudo eliminar el archivo, así que el documento sigue en la ficha. Inténtalo de nuevo.';
export const DOCUMENT_RECORD_NOT_DELETED = 'El archivo se eliminó, pero el documento sigue en la lista. Vuelve a eliminarlo para completar.';

const bucket = () => supabase.storage.from('patient-documents');

/** Sin permiso, el almacenamiento no devuelve error: devuelve una lista vacía, igual que si el archivo ya no existe. */
const fileStillExists = async (path: string): Promise<boolean> => {
  const cut = path.lastIndexOf('/');
  const name = path.slice(cut + 1);
  const { data, error } = await bucket().list(path.slice(0, Math.max(cut, 0)), { search: name });
  if (error) throw error;
  return (data ?? []).some(file => file.name === name);
};

/**
 * Elimina un documento: primero el archivo y, solo si se borró de verdad, su registro.
 * Si el archivo ya no estaba (reintento tras un fallo a medias), completa el borrado del registro.
 */
export async function deletePatientDocument(id: string, path: string): Promise<void> {
  try {
    const { data, error } = await bucket().remove([path]);
    if (error) throw error;
    if (!data?.length && (await fileStillExists(path))) throw new Error('file not removed');
  } catch (error) {
    console.error('Error deleting document file:', error);
    throw new SaveError(DOCUMENT_FILE_NOT_DELETED);
  }

  const { data, error } = await supabase.from('patient_documents').delete().eq('id', id).select('id');
  if (error) {
    console.error('Error deleting document record:', error);
    throw new SaveError(DOCUMENT_RECORD_NOT_DELETED);
  }
  assertRowsSaved(data, DOCUMENT_RECORD_NOT_DELETED);
}
