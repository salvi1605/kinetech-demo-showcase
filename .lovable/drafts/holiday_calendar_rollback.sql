-- Reversión de 0020 (borrador; no aplicar salvo decisión expresa): vuelve a las dos políticas y a los
-- permisos de tabla anteriores. Reabre el hallazgo H2.
DROP POLICY IF EXISTS "holidays_admin_insert" ON public.holiday_calendar;
DROP POLICY IF EXISTS "holidays_admin_update" ON public.holiday_calendar;
DROP POLICY IF EXISTS "holidays_admin_delete" ON public.holiday_calendar;
DROP POLICY IF EXISTS "holidays_staff_read" ON public.holiday_calendar;
CREATE POLICY "holidays_admin_full_access" ON public.holiday_calendar
  FOR ALL USING ((clinic_id IS NULL) OR public.is_admin_clinic(clinic_id));
CREATE POLICY "holidays_staff_read" ON public.holiday_calendar
  FOR SELECT USING ((clinic_id IS NULL) OR public.is_receptionist(clinic_id) OR public.is_health_pro(clinic_id));
GRANT ALL ON public.holiday_calendar TO anon;
