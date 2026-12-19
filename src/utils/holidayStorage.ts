import { supabase } from '@/integrations/supabase/client';

/**
 * Edición y borrado de un feriado.
 *
 * La base decide quién puede escribir: los feriados globales (sin clínica) solo el super_admin y los
 * de una clínica solo su admin o dueño. Cuando rechaza una edición o un borrado no devuelve error:
 * simplemente no cambia ninguna fila. Por eso aquí siempre se cuentan las filas afectadas, para no
 * mostrar un éxito falso.
 */
export const NO_PERMISSION_OVER_HOLIDAY = 'No tienes permiso para modificar este feriado';

const assertChanged = (rows: unknown[] | null) => {
  if (!rows || rows.length === 0) {
    throw new Error(NO_PERMISSION_OVER_HOLIDAY);
  }
};

/** Cambia el nombre y la fecha de un feriado. */
export async function updateHoliday(id: string, changes: { name: string; date: string }): Promise<void> {
  const { data, error } = await supabase
    .from('holiday_calendar')
    .update({ name: changes.name, date: changes.date })
    .eq('id', id)
    .select('id');
  if (error) throw error;
  assertChanged(data);
}

/** Borra un feriado. */
export async function deleteHoliday(id: string): Promise<void> {
  const { data, error } = await supabase
    .from('holiday_calendar')
    .delete()
    .eq('id', id)
    .select('id');
  if (error) throw error;
  assertChanged(data);
}
