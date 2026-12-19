-- 0020: Feriados — escritura solo para quien corresponde y nada sin sesión (hallazgo H2 de la auditoría).
--
-- Antes: holidays_admin_full_access valía para todos los comandos y todos los roles (anónimos incluidos)
-- con la condición (clinic_id IS NULL OR is_admin_clinic(clinic_id)): cualquiera, sin sesión, podía crear,
-- editar y borrar feriados globales (clinic_id nulo), y además leerlos. La tabla tenía todos los permisos
-- otorgados a anon.
-- Ahora:
--   - Feriado global (clinic_id nulo): solo super_admin lo crea, edita y borra.
--   - Feriado de una clínica: solo admin o dueño de esa clínica (y super_admin, que is_admin_clinic incluye).
--   - Editar no puede convertir un feriado de clínica en global ni pasarlo a otra clínica (WITH CHECK).
--   - Lectura como hasta hoy para el personal con sesión: feriados globales y los de su clínica
--     (admin, dueño, recepción y profesional). Sin sesión no se lee ni se escribe nada.
-- No se toca ningún dato. No se crean funciones nuevas: se usan is_super_admin, is_admin_clinic,
-- is_receptionist e is_health_pro, que ya existen.

DROP POLICY IF EXISTS "holidays_admin_full_access" ON public.holiday_calendar;
DROP POLICY IF EXISTS "holidays_staff_read" ON public.holiday_calendar;

CREATE POLICY "holidays_staff_read" ON public.holiday_calendar
  FOR SELECT TO authenticated
  USING (
    clinic_id IS NULL
    OR public.is_admin_clinic(clinic_id)
    OR public.is_receptionist(clinic_id)
    OR public.is_health_pro(clinic_id)
  );

CREATE POLICY "holidays_admin_insert" ON public.holiday_calendar
  FOR INSERT TO authenticated
  WITH CHECK (
    (clinic_id IS NULL AND (SELECT public.is_super_admin()))
    OR (clinic_id IS NOT NULL AND public.is_admin_clinic(clinic_id))
  );

CREATE POLICY "holidays_admin_update" ON public.holiday_calendar
  FOR UPDATE TO authenticated
  USING (
    (clinic_id IS NULL AND (SELECT public.is_super_admin()))
    OR (clinic_id IS NOT NULL AND public.is_admin_clinic(clinic_id))
  )
  WITH CHECK (
    (clinic_id IS NULL AND (SELECT public.is_super_admin()))
    OR (clinic_id IS NOT NULL AND public.is_admin_clinic(clinic_id))
  );

CREATE POLICY "holidays_admin_delete" ON public.holiday_calendar
  FOR DELETE TO authenticated
  USING (
    (clinic_id IS NULL AND (SELECT public.is_super_admin()))
    OR (clinic_id IS NOT NULL AND public.is_admin_clinic(clinic_id))
  );

-- Permisos de tabla: los anónimos quedan sin ninguno (ni lectura ni escritura).
REVOKE ALL ON public.holiday_calendar FROM anon;
REVOKE ALL ON public.holiday_calendar FROM PUBLIC;
