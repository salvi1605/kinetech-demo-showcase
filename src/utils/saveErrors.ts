/**
 * Errores de guardado con un mensaje ya redactado para quien usa la app.
 *
 * Cuando la base rechaza una edición o un borrado por permisos no devuelve error: simplemente no
 * cambia ninguna fila. Por eso las escrituras piden las filas afectadas y las pasan por
 * `assertRowsSaved`, para no mostrar un éxito falso.
 */
export class SaveError extends Error {}

export const NO_PERMISSION_TO_SAVE = 'No tienes permiso para guardar este cambio';

export const assertRowsSaved = (rows: unknown[] | null, message: string) => {
  if (!rows || rows.length === 0) throw new SaveError(message);
};

/** Texto en español para mostrar; nunca el mensaje técnico de la base. */
export const saveErrorMessage = (error: unknown, fallback: string): string => {
  if (error instanceof SaveError) return error.message;
  if ((error as { code?: string } | null)?.code === '42501') return NO_PERMISSION_TO_SAVE;
  return fallback;
};
