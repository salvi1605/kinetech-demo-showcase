import { supabase } from '@/integrations/supabase/client';
import { assertRowsSaved } from '@/utils/saveErrors';

/**
 * Cambios de acceso de un usuario a UNA clínica, escritos directamente en la tabla de roles.
 *
 * La base aplica el techo de privilegios (nadie fuera de super_admin toca a un super_admin ni a
 * alguien de nivel superior). Cuando rechaza un cambio no devuelve error: simplemente no cambia
 * ninguna fila. Por eso aquí siempre se cuentan las filas afectadas, para no mostrar un éxito falso.
 */
export const NO_PERMISSION_OVER_USER = 'No tienes permisos sobre este usuario';

/** Activa o desactiva todos los roles del usuario en la clínica. */
export async function setClinicUserActive(clinicId: string, userId: string, active: boolean): Promise<void> {
  const { data, error } = await supabase
    .from('user_roles')
    .update({ active })
    .eq('user_id', userId)
    .eq('clinic_id', clinicId)
    .select('id');
  if (error) throw error;
  assertRowsSaved(data, NO_PERMISSION_OVER_USER);
}

/** Quita al usuario de la clínica (borra sus roles ahí; la cuenta no se toca). */
export async function removeUserFromClinic(clinicId: string, userId: string): Promise<void> {
  const { data, error } = await supabase
    .from('user_roles')
    .delete()
    .eq('user_id', userId)
    .eq('clinic_id', clinicId)
    .select('id');
  if (error) throw error;
  assertRowsSaved(data, NO_PERMISSION_OVER_USER);
}
