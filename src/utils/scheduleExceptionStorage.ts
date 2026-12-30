import { supabase } from '@/integrations/supabase/client';
import type { TablesUpdate } from '@/integrations/supabase/types';
import { assertRowsSaved } from '@/utils/saveErrors';

export const EXCEPTION_NOT_SAVED = 'No se guardaron los cambios: la excepción ya no existe o no tienes permiso para modificarla';
export const EXCEPTION_NOT_DELETED = 'No se eliminó: la excepción ya no existe o no tienes permiso para eliminarla';

/** Edita una excepción de horario y confirma que la base la guardó. */
export async function updateScheduleException(id: string, changes: TablesUpdate<'schedule_exceptions'>): Promise<void> {
  const { data, error } = await supabase
    .from('schedule_exceptions')
    .update(changes)
    .eq('id', id)
    .select('id');
  if (error) throw error;
  assertRowsSaved(data, EXCEPTION_NOT_SAVED);
}

/** Borra una excepción de horario y confirma que la base la borró. */
export async function deleteScheduleException(id: string): Promise<void> {
  const { data, error } = await supabase
    .from('schedule_exceptions')
    .delete()
    .eq('id', id)
    .select('id');
  if (error) throw error;
  assertRowsSaved(data, EXCEPTION_NOT_DELETED);
}
