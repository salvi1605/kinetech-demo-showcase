-- REVERSIÓN de 0019 (solo si Salvi lo pide): vuelve a las políticas anteriores de user_roles.
-- ATENCIÓN: reabre la escritura directa de roles sin techo de privilegios.
DROP POLICY user_roles_admin_insert ON public.user_roles;
DROP POLICY user_roles_admin_update ON public.user_roles;
DROP POLICY user_roles_admin_delete ON public.user_roles;

CREATE POLICY user_roles_admin_insert ON public.user_roles
  FOR INSERT TO authenticated
  WITH CHECK ((is_super_admin() OR ((clinic_id IS NOT NULL) AND is_admin_clinic(clinic_id))) AND ((role_id <> 'super_admin'::text) OR is_super_admin()));
CREATE POLICY user_roles_admin_update ON public.user_roles
  FOR UPDATE TO authenticated
  USING (is_super_admin() OR ((clinic_id IS NOT NULL) AND is_admin_clinic(clinic_id)))
  WITH CHECK ((is_super_admin() OR ((clinic_id IS NOT NULL) AND is_admin_clinic(clinic_id))) AND ((role_id <> 'super_admin'::text) OR is_super_admin()));
CREATE POLICY user_roles_admin_delete ON public.user_roles
  FOR DELETE TO authenticated
  USING (is_super_admin() OR ((clinic_id IS NOT NULL) AND is_admin_clinic(clinic_id)));

DROP FUNCTION IF EXISTS public.can_add_user_role(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.can_write_user_role(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.caller_admin_level(uuid);
DROP FUNCTION IF EXISTS public.clinic_role_level(text);
