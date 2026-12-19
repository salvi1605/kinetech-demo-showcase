-- 0022: Historias clínicas — recepción deja de leer evoluciones por la base (hallazgo H6).
--
-- Antes: clinical_notes_recep_view dejaba a recepción leer todas las filas de patient_clinical_notes de
-- su clínica (texto de evoluciones y resúmenes clínicos), aunque la interfaz no las muestra.
-- Ahora: se elimina esa política. Recepción no lee patient_clinical_notes; ya no tenía, ni tiene, ninguna
-- política sobre clinical_note_versions, y no hay vistas ni funciones que le devuelvan ese texto.
-- Sin cambios: profesional (lee y escribe las de sus pacientes asignados), admin/dueño (acceso completo
-- en su clínica) y super_admin. No se toca ningún dato ni ninguna otra política.
-- Nota: una cuenta que además de recepción tenga rol de profesional o de admin conserva el acceso que
-- le dan esos otros roles.
-- Reversión: .lovable/drafts/clinical_notes_recep_rollback.sql (recrea la política; aplicarla REABRE la
-- lectura de historias clínicas por recepción).

DROP POLICY IF EXISTS "clinical_notes_recep_view" ON public.patient_clinical_notes;
