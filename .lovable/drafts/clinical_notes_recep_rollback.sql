-- Reversión de 0022 (borrador; no aplicar salvo decisión expresa).
-- ATENCIÓN: aplicarla REABRE el hallazgo H6: recepción vuelve a poder leer por la base el texto de las
-- evoluciones y resúmenes clínicos de su clínica.
CREATE POLICY "clinical_notes_recep_view" ON public.patient_clinical_notes
  FOR SELECT USING (public.is_receptionist(clinic_id));
