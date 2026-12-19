-- 0019: Techo de privilegios en la escritura directa de la tabla de roles (cierre del hallazgo H1).
--
-- Antes: user_roles_admin_insert / update / delete dejaban a cualquier admin o dueño de una clínica
-- insertar, cambiar y borrar roles de esa clínica para cualquier usuario (salvo asignar super_admin):
-- podía darse el rol de dueño, quitarle roles a un dueño o a un super_admin y sumar a su clínica a
-- cualquier usuario sin pasar por create-user.
-- Ahora: las mismas reglas que update-user y create-user (supabase/functions/_shared/userManagementScope.ts):
--   - super_admin gestiona todo.
--   - Nadie más toca filas de un usuario que sea super_admin (activo o no).
--   - Nadie toca filas de alguien con nivel superior al suyo en esa clínica, ni asigna (a sí mismo o a
--     otro) un rol de nivel superior al propio. Niveles: dueño (2) > admin (1) > recepción / profesional (0).
--   - Sumar a la clínica a un usuario que todavía no pertenece a ella solo si todo su alcance actual
--     está dentro del de quien llama.
-- La lectura (user_roles_admin_select, user_roles_user_view_own) no cambia. No se toca ningún dato.
--
-- Funciones auxiliares: SECURITY DEFINER con search_path fijo porque leen user_roles y users sin pasar
-- por las políticas (así las políticas no se consultan a sí mismas: sin recursión). Solo responden
-- verdadero o falso sobre quien llama. Ejecutables por authenticated y service_role; nunca por anon ni PUBLIC.

-- Nivel de un rol de clínica.
CREATE OR REPLACE FUNCTION public.clinic_role_level(p_role_id text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE p_role_id WHEN 'tenant_owner' THEN 2 WHEN 'admin_clinic' THEN 1 ELSE 0 END;
$function$;

-- Nivel con el que la sesión actual administra una clínica (0 = no la administra).
CREATE OR REPLACE FUNCTION public.caller_admin_level(p_clinic_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(max(public.clinic_role_level(ur.role_id)), 0)
  FROM public.user_roles ur
  JOIN public.users u ON u.id = ur.user_id
  WHERE u.auth_user_id = auth.uid()
    AND ur.clinic_id = p_clinic_id
    AND ur.active = true;
$function$;

-- ¿Puede la sesión actual escribir (cambiar o borrar) una fila de rol con estos valores?
CREATE OR REPLACE FUNCTION public.can_write_user_role(p_user_id uuid, p_clinic_id uuid, p_role_id text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller_level integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  IF public.is_super_admin() THEN
    RETURN true;
  END IF;
  IF p_user_id IS NULL OR p_clinic_id IS NULL OR p_role_id IS NULL OR p_role_id = 'super_admin' THEN
    RETURN false;
  END IF;

  v_caller_level := public.caller_admin_level(p_clinic_id);
  IF v_caller_level < 1 THEN
    RETURN false;                       -- no administra esa clínica
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles t WHERE t.user_id = p_user_id AND t.role_id = 'super_admin') THEN
    RETURN false;                       -- el objetivo es super_admin (activo o no)
  END IF;
  IF public.clinic_role_level(p_role_id) > v_caller_level THEN
    RETURN false;                       -- la fila es de un nivel superior al propio
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.user_roles t
    WHERE t.user_id = p_user_id AND t.clinic_id = p_clinic_id AND t.active = true
      AND public.clinic_role_level(t.role_id) > v_caller_level
  ) THEN
    RETURN false;                       -- el objetivo tiene un nivel superior en esa clínica
  END IF;
  RETURN true;
END;
$function$;

-- ¿Puede la sesión actual dejar una fila de rol con estos valores (alta, o resultado de un cambio)?
-- Además de can_write_user_role: si el usuario todavía no pertenece a la clínica, todo su alcance
-- actual debe estar dentro de clínicas que quien llama administra y sin superar su nivel.
CREATE OR REPLACE FUNCTION public.can_add_user_role(p_user_id uuid, p_clinic_id uuid, p_role_id text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.can_write_user_role(p_user_id, p_clinic_id, p_role_id) THEN
    RETURN false;
  END IF;
  IF public.is_super_admin() THEN
    RETURN true;
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles t WHERE t.user_id = p_user_id AND t.clinic_id = p_clinic_id) THEN
    RETURN true;                        -- ya pertenece a la clínica
  END IF;
  RETURN NOT EXISTS (
    SELECT 1 FROM public.user_roles t
    WHERE t.user_id = p_user_id AND t.active = true AND t.clinic_id IS NOT NULL
      AND public.caller_admin_level(t.clinic_id) < GREATEST(1, public.clinic_role_level(t.role_id))
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.clinic_role_level(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.caller_admin_level(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_write_user_role(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_add_user_role(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clinic_role_level(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.caller_admin_level(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_write_user_role(uuid, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_add_user_role(uuid, uuid, text) TO authenticated, service_role;

DROP POLICY user_roles_admin_insert ON public.user_roles;
DROP POLICY user_roles_admin_update ON public.user_roles;
DROP POLICY user_roles_admin_delete ON public.user_roles;

CREATE POLICY user_roles_admin_insert ON public.user_roles
  FOR INSERT TO authenticated
  WITH CHECK (public.can_add_user_role(user_id, clinic_id, role_id));

CREATE POLICY user_roles_admin_update ON public.user_roles
  FOR UPDATE TO authenticated
  USING (public.can_write_user_role(user_id, clinic_id, role_id))
  WITH CHECK (public.can_add_user_role(user_id, clinic_id, role_id));

CREATE POLICY user_roles_admin_delete ON public.user_roles
  FOR DELETE TO authenticated
  USING (public.can_write_user_role(user_id, clinic_id, role_id));
