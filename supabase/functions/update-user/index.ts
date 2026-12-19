import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  buildCallerScope,
  canChangeRolesInClinic,
  canManageAccount,
  isAdminCaller,
  NO_PERMISSION_OVER_USER,
  type RoleRow,
} from "../_shared/userManagementScope.ts";

const allowedOrigins = [
  'https://agendixpro.lovable.app',
  'http://localhost:5173',
  'http://localhost:8080',
];

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('Origin') || '';
  const isAllowed = allowedOrigins.includes(origin) || origin.endsWith('.lovable.app') || origin.endsWith('.lovableproject.com');
  return {
    'Access-Control-Allow-Origin': isAllowed ? origin : allowedOrigins[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
  };
}

// Cryptographically secure password generation
function generateSecurePassword(length: number = 16): string {
  const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%&*';
  const randomValues = new Uint8Array(length);
  crypto.getRandomValues(randomValues);
  return Array.from(randomValues)
    .map(v => charset[v % charset.length])
    .join('');
}

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey);

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'No authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(
      authHeader.replace('Bearer ', '')
    );

    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: currentUser } = await supabaseAdmin
      .from('users')
      .select('id')
      .eq('auth_user_id', user.id)
      .single();

    if (!currentUser) {
      return new Response(JSON.stringify({ error: 'User not found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: adminRoles } = await supabaseAdmin
      .from('user_roles')
      .select('role_id, clinic_id')
      .eq('user_id', currentUser.id)
      .eq('active', true);

    const scope = buildCallerScope(adminRoles as RoleRow[] | null);
    const isSuperAdmin = scope.isSuperAdmin;
    if (!isAdminCaller(scope)) {
      return new Response(JSON.stringify({ error: 'Insufficient permissions' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json();
    const { action, userId, fullName, email, roleId, roleIds, clinicId, isActive } = body;

    const json = (status: number, payload: Record<string, unknown>) =>
      new Response(JSON.stringify(payload), {
        status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });

    const KNOWN_ACTIONS = ['update_profile', 'update_role', 'update_roles', 'toggle_active', 'reset_password'];
    if (!KNOWN_ACTIONS.includes(action)) return json(400, { error: 'Acción no válida' });
    if (!userId || typeof userId !== 'string') return json(400, { error: 'userId requerido' });

    // Roles del usuario objetivo (activos e inactivos): se leen una sola vez, antes de cualquier cambio.
    // Un super_admin no necesita este control: gestiona a todos.
    let targetRoles: RoleRow[] = [];
    if (!isSuperAdmin) {
      const { data: rows, error: targetRolesError } = await supabaseAdmin
        .from('user_roles')
        .select('role_id, clinic_id, active')
        .eq('user_id', userId);
      if (targetRolesError) throw targetRolesError;
      targetRoles = (rows ?? []) as RoleRow[];
    }

    // Techo de privilegios para acciones sobre la CUENTA (contraseña, perfil/email, activar/desactivar):
    // el objetivo no puede ser super_admin, ni tener roles fuera de las clínicas que administra quien
    // llama, ni un nivel superior al suyo. Mismo mensaje en todos los casos, para no revelar el motivo.
    const assertCanManageTargetUser = (): Response | null =>
      canManageAccount(scope, targetRoles, { isSelf: userId === currentUser.id })
        ? null
        : json(403, { error: NO_PERMISSION_OVER_USER });

    // Techo de privilegios para cambios de ROLES en una clínica.
    const assertCanChangeRoles = (requested: string[]): Response | null => {
      const decision = canChangeRolesInClinic(scope, targetRoles, clinicId, requested);
      return decision.ok ? null : json(decision.status, { error: decision.error });
    };

    // Prevent admin from deactivating themselves
    if (action === 'toggle_active' && userId === currentUser.id && !isActive) {
      return new Response(JSON.stringify({ error: 'No puedes desactivarte a ti mismo' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }


    let result: any = {};

    if (action === 'update_profile') {
      const denied = assertCanManageTargetUser();
      if (denied) return denied;

      // El email se guarda en minúsculas y el acceso se cambia primero: si el acceso no se puede
      // actualizar, el perfil no se toca, para que nunca queden desfasados.
      const newEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
      if (!newEmail) {
        return new Response(JSON.stringify({ error: 'El email es obligatorio' }), {
          status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const { data: targetUser, error: targetError } = await supabaseAdmin
        .from('users')
        .select('auth_user_id, email')
        .eq('id', userId)
        .single();
      if (targetError || !targetUser) throw targetError ?? new Error('Usuario no encontrado');

      const previousEmail = (targetUser.email ?? '').trim().toLowerCase();
      const emailChanged = newEmail !== previousEmail;

      if (emailChanged) {
        const { data: emailOwner } = await supabaseAdmin
          .from('users')
          .select('id')
          .eq('email', newEmail)
          .neq('id', userId)
          .maybeSingle();
        if (emailOwner) {
          return new Response(JSON.stringify({ error: 'Ese email ya pertenece a otro usuario' }), {
            status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }

        if (targetUser.auth_user_id) {
          const { error: authEmailError } = await supabaseAdmin.auth.admin.updateUserById(
            targetUser.auth_user_id,
            { email: newEmail },
          );
          if (authEmailError) {
            console.error('update-user: could not update login email');
            return new Response(
              JSON.stringify({ error: 'No se pudo cambiar el email de acceso. El perfil no se modificó.' }),
              { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
            );
          }
        }
      }

      const { error: updateError } = await supabaseAdmin
        .from('users')
        .update({ full_name: fullName, email: newEmail })
        .eq('id', userId);

      if (updateError) {
        // El perfil no se pudo guardar: se devuelve el acceso a su email anterior
        if (emailChanged && targetUser.auth_user_id && previousEmail) {
          await supabaseAdmin.auth.admin.updateUserById(targetUser.auth_user_id, { email: previousEmail });
        }
        throw updateError;
      }

      result.message = 'Perfil actualizado correctamente';
    }

    // Legacy single-role update (kept for backward compat)
    if (action === 'update_role') {
      if (typeof roleId !== 'string' || !roleId) return json(400, { error: 'Debe asignar un rol' });
      const denied = assertCanChangeRoles([roleId]);
      if (denied) return denied;

      const { error: deleteError } = await supabaseAdmin
        .from('user_roles')
        .delete()
        .eq('user_id', userId)
        .eq('clinic_id', clinicId);

      if (deleteError) throw deleteError;

      const { error: insertError } = await supabaseAdmin
        .from('user_roles')
        .insert({
          user_id: userId,
          role_id: roleId,
          clinic_id: clinicId,
          active: true
        });

      if (insertError) throw insertError;

      result.message = 'Rol actualizado correctamente';
    }

    // Multi-role update: accepts roleIds: string[]
    if (action === 'update_roles') {
      if (!Array.isArray(roleIds) || roleIds.length === 0) {
        return new Response(JSON.stringify({ error: 'Debe asignar al menos un rol' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (roleIds.some((r: unknown) => typeof r !== 'string')) return json(400, { error: 'El rol indicado no es válido' });
      const denied = assertCanChangeRoles(roleIds);
      if (denied) return denied;

      // Delete existing roles for this user in this clinic (except super_admin which is global)
      const { error: deleteError } = await supabaseAdmin
        .from('user_roles')
        .delete()
        .eq('user_id', userId)
        .eq('clinic_id', clinicId)
        .neq('role_id', 'super_admin');

      if (deleteError) throw deleteError;

      // Insert all selected roles (super_admin is global → clinic_id null)
      const inserts = roleIds.map((rid: string) => ({
        user_id: userId,
        role_id: rid,
        clinic_id: rid === 'super_admin' ? null : clinicId,
        active: true,
      }));

      const { error: insertError } = await supabaseAdmin
        .from('user_roles')
        .insert(inserts);

      if (insertError) throw insertError;

      result.message = 'Roles actualizados correctamente';
    }

    if (action === 'toggle_active') {
      const denied = assertCanManageTargetUser();
      if (denied) return denied;

      const { error: updateError } = await supabaseAdmin
        .from('users')
        .update({ is_active: isActive })
        .eq('id', userId);

      if (updateError) throw updateError;

      result.message = isActive ? 'Usuario activado' : 'Usuario desactivado';
    }

    if (action === 'reset_password') {
      const denied = assertCanManageTargetUser();
      if (denied) return denied;

      const tempPassword = generateSecurePassword(16);

      const { data: targetUser } = await supabaseAdmin
        .from('users')
        .select('auth_user_id')
        .eq('id', userId)
        .single();

      if (!targetUser?.auth_user_id) {
        throw new Error('Auth user not found');
      }

      const { error: resetError } = await supabaseAdmin.auth.admin.updateUserById(
        targetUser.auth_user_id,
        { password: tempPassword }
      );

      if (resetError) throw resetError;

      result.message = 'Contraseña restablecida';
      result.tempPassword = tempPassword;
    }


    return new Response(JSON.stringify(result), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  } catch (error) {
    console.error('Error in update-user function');
    return new Response(JSON.stringify({ error: 'Error interno del servidor' }), {
      status: 500,
      headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' },
    });
  }
});
