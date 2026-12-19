import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.81.1'
import {
  buildCallerScope,
  canAddExistingUser,
  canAssignRoleOnCreate,
  CANNOT_ADD_EXISTING_USER,
  isAdminCaller,
  type RoleRow,
} from '../_shared/userManagementScope.ts'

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

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      }
    )

    // Verificar que el usuario autenticado sea admin
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'No authorization header' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const token = authHeader.replace('Bearer ', '')
    const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token)
    
    if (userError || !user) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Verificar que el usuario sea admin
    const { data: userRecord } = await supabaseAdmin
      .from('users')
      .select('id')
      .eq('auth_user_id', user.id)
      .single()

    if (!userRecord) {
      return new Response(
        JSON.stringify({ error: 'User record not found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const { data: userRoles } = await supabaseAdmin
      .from('user_roles')
      .select('role_id, clinic_id')
      .eq('user_id', userRecord.id)
      .eq('active', true)

    const scope = buildCallerScope(userRoles as RoleRow[] | null)
    const isSuperAdmin = scope.isSuperAdmin

    if (!isAdminCaller(scope)) {
      return new Response(
        JSON.stringify({ error: 'Only admins, tenant owners, or super admins can create users' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Obtener datos del request
    const { email: rawEmail, password, fullName, roleId, clinicId } = await req.json()
    // El email se guarda siempre en minúsculas, igual que el del acceso
    const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : ''
    if (!email) {
      return new Response(
        JSON.stringify({ error: 'El email es obligatorio' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (typeof roleId !== 'string' || !roleId) {
      return new Response(
        JSON.stringify({ error: 'El rol es obligatorio' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }
    if (roleId !== 'super_admin' && !clinicId) {
      return new Response(
        JSON.stringify({ error: 'clinicId es obligatorio' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Techo de privilegios, antes de crear o tocar nada: quien llama debe administrar la clínica
    // destino y no puede asignar un rol por encima de su nivel (super_admin solo lo asigna un super_admin).
    const roleDecision = canAssignRoleOnCreate(scope, clinicId, roleId)
    if (!roleDecision.ok) {
      return new Response(
        JSON.stringify({ error: roleDecision.error }),
        { status: roleDecision.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Un usuario que ya existe solo se puede agregar si todo su alcance actual está dentro del de quien
    // llama (nunca un super_admin, ni alguien con roles en otras clínicas o de nivel superior). Así nadie
    // suma a su clínica una cuenta ajena para después gestionarla. No cambia nada de esa cuenta.
    const existingUserOutOfScope = async (existingUserId: string): Promise<Response | null> => {
      if (isSuperAdmin) return null
      const { data: rows, error: rolesError } = await supabaseAdmin
        .from('user_roles')
        .select('role_id, clinic_id, active')
        .eq('user_id', existingUserId)
      if (rolesError) throw rolesError
      if (canAddExistingUser(scope, (rows ?? []) as RoleRow[])) return null
      return new Response(
        JSON.stringify({ error: CANNOT_ADD_EXISTING_USER }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Validate password minimum length
    if (!password || password.length < 8) {
      return new Response(
        JSON.stringify({ error: 'La contraseña debe tener al menos 8 caracteres' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }


    let authUserId: string | null = null
    let userId: string

    // Check if user already exists in public.users by email
    const { data: existingPublicUser } = await supabaseAdmin
      .from('users')
      .select('id, auth_user_id')
      .eq('email', email)
      .maybeSingle()

    if (existingPublicUser) {
      userId = existingPublicUser.id
      authUserId = existingPublicUser.auth_user_id

      const outOfScope = await existingUserOutOfScope(userId)
      if (outOfScope) return outOfScope

      // Check if user already has a role in this clinic
      const { data: existingRole } = await supabaseAdmin
        .from('user_roles')
        .select('id')
        .eq('user_id', userId)
        .eq('clinic_id', clinicId)
        .maybeSingle()

      if (existingRole) {
        return new Response(
          JSON.stringify({ error: 'Este usuario ya tiene acceso a esta clínica' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      // If user exists but doesn't have auth_user_id, try to create auth user
      if (!authUserId) {
        const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
        })

        if (authError) {
          if (authError.message.includes('already been registered')) {
            const { data: authUsers } = await supabaseAdmin.auth.admin.listUsers()
            const existingAuthUser = authUsers?.users?.find(u => (u.email ?? '').toLowerCase() === email)
            if (existingAuthUser) {
              authUserId = existingAuthUser.id
              await supabaseAdmin
                .from('users')
                .update({ auth_user_id: authUserId })
                .eq('id', userId)
            }
          } else {
            throw authError
          }
        } else {
          authUserId = authData.user.id
          await supabaseAdmin
            .from('users')
            .update({ 
              auth_user_id: authUserId,
              full_name: fullName,
              updated_at: new Date().toISOString(),
            })
            .eq('id', userId)
        }
      }
    } else {
      const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      })

      if (authError) {
        if (authError.message.includes('already been registered')) {
          const { data: authUsers } = await supabaseAdmin.auth.admin.listUsers()
          const existingAuthUser = authUsers?.users?.find(u => (u.email ?? '').toLowerCase() === email)
          if (existingAuthUser) {
            authUserId = existingAuthUser.id
          } else {
            return new Response(
              JSON.stringify({ error: authError.message }),
              { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            )
          }
        } else {
          return new Response(
            JSON.stringify({ error: authError.message }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          )
        }
      } else {
        authUserId = authData.user.id
      }

      // Si esa cuenta de acceso ya tiene un perfil (con otro email guardado), se usa ese perfil:
      // nunca se crea un segundo perfil para la misma cuenta ni se fusionan perfiles.
      const { data: profileForAccount } = authUserId
        ? await supabaseAdmin.from('users').select('id').eq('auth_user_id', authUserId).maybeSingle()
        : { data: null }

      if (profileForAccount) {
        userId = profileForAccount.id

        const outOfScope = await existingUserOutOfScope(userId)
        if (outOfScope) return outOfScope

        if (roleId !== 'super_admin') {
          const { data: existingRoleForAccount } = await supabaseAdmin
            .from('user_roles')
            .select('id')
            .eq('user_id', userId)
            .eq('clinic_id', clinicId)
            .maybeSingle()

          if (existingRoleForAccount) {
            return new Response(
              JSON.stringify({ error: 'Este usuario ya tiene acceso a esta clínica' }),
              { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            )
          }
        }
      } else {
        const { data: newUser, error: insertError } = await supabaseAdmin
          .from('users')
          .insert({
            auth_user_id: authUserId,
            email,
            full_name: fullName,
          })
          .select('id')
          .single()

        if (insertError) {
          console.error('Error creating user record')
          throw insertError
        }
        userId = newUser.id
      }
    }

    // Handle super_admin role assignment (global, no clinic_id)
    if (roleId === 'super_admin') {
      if (!isSuperAdmin) {
        return new Response(
          JSON.stringify({ error: 'Solo un super_admin puede asignar el rol super_admin' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const { error: roleError } = await supabaseAdmin
        .from('user_roles')
        .insert({
          user_id: userId,
          role_id: 'super_admin',
          clinic_id: null,
          active: true,
        })

      if (roleError) {
        console.error('Error assigning super_admin role')
        throw roleError
      }
    } else {
      const { error: roleError } = await supabaseAdmin
        .from('user_roles')
        .insert({
          user_id: userId,
          role_id: roleId,
          clinic_id: clinicId,
          active: true,
        })

      if (roleError) {
        console.error('Error assigning role')
        throw roleError
      }
    }

    return new Response(
      JSON.stringify({ 
        success: true,
        user: {
          id: userId,
          email,
          full_name: fullName,
        }
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )

  } catch (error) {
    console.error('Error in create-user function')
    return new Response(
      JSON.stringify({ error: 'Error interno del servidor' }),
      { status: 500, headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' } }
    )
  }
})