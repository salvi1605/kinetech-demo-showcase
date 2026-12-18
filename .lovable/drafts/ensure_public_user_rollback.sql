-- REVERSIÓN de la migración de login (Paso 2, aplicada el 18/12/2026). NO aplicar salvo que el dueño lo pida.
-- Orden: 1) volver a desplegar la versión anterior de las funciones del servidor ensure-public-user,
-- create-user y update-user (commit 0203971 o anterior); 2) aplicar este archivo.
-- No modifica filas: los emails ya guardados quedan como están.

DROP TRIGGER IF EXISTS trg_users_normalize_email ON public.users;
DROP FUNCTION IF EXISTS public.fn_normalize_user_email();
DROP FUNCTION IF EXISTS public.ensure_public_user(uuid, text, text);

-- Definición anterior de sync_auth_user (coincidencia exacta de email)
CREATE OR REPLACE FUNCTION public.sync_auth_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Actualizar public.users si existe un registro con el mismo email
  UPDATE public.users
  SET auth_user_id = NEW.id,
      updated_at = now()
  WHERE email = NEW.email
    AND auth_user_id IS NULL;
  
  RETURN NEW;
END;
$function$;
