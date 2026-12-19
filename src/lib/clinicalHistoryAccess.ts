/**
 * Quién puede ver la historia clínica (evoluciones, resúmenes y versiones) de un paciente.
 *
 * Recepción no la ve: ni se le muestra ni se le pide a la base. Mantener esta regla alineada con las
 * políticas de `patient_clinical_notes` y `clinical_note_versions`: si la app pidiera las historias con
 * una sesión de recepción, la base no devolvería nada y el intento de completar evoluciones «faltantes»
 * terminaría en un aviso de error.
 */
export const canViewClinicalHistory = (role: string | null | undefined): boolean =>
  role !== 'receptionist';
