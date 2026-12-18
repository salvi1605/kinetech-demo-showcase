import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

    if (!supabaseUrl || !serviceRoleKey) {
      console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
      return new Response(JSON.stringify({ error: "Server misconfiguration" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      console.error("No authorization header provided");
      return new Response(JSON.stringify({ error: "No authorization header" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token);

    if (authError || !user) {
      console.error("Auth validation failed:", authError?.message ?? "no user returned");
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => ({} as any));
    const fullNameFromBody = typeof body?.fullName === "string" ? body.fullName.trim() : "";

    // El perfil se resuelve por la cuenta (auth_user_id), nunca por el email.
    const email = (user.email ?? "").trim().toLowerCase();
    // Solo se usa para completar un perfil nuevo o sin nombre: no pisa el nombre ya guardado.
    const fullName =
      fullNameFromBody ||
      (typeof (user.user_metadata as any)?.full_name === "string"
        ? String((user.user_metadata as any).full_name).trim()
        : "");

    if (!email) {
      return new Response(JSON.stringify({ error: "User email not available" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: ensured, error: ensureError } = await supabaseAdmin.rpc("ensure_public_user", {
      p_auth_user_id: user.id,
      p_email: email,
      p_full_name: fullName,
    });

    const result = ensured as { status?: string; id?: string | null; email?: string; full_name?: string | null } | null;

    if (ensureError || !result) {
      console.error("ensure-public-user rpc error:", ensureError?.message);
      return new Response(JSON.stringify({ error: "Failed to ensure public user" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!result.id) {
      // El email ya pertenece al perfil de otra cuenta: no se crea ni se fusiona nada.
      console.error("ensure-public-user: email owned by another account, nothing changed");
      return new Response(
        JSON.stringify({ error: "Email already belongs to another profile", code: "email_owned_by_other_account" }),
        { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    if (result.status === "email_conflict") {
      // El perfil de esta cuenta sigue siendo usable; su email no se cambió porque otro perfil ya lo usa.
      console.warn("ensure-public-user: profile email differs from login email and is taken by another profile");
    }

    const upsertedUser = { id: result.id, full_name: result.full_name, email: result.email };

    return new Response(
      JSON.stringify({ success: true, user: upsertedUser }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (error) {
    console.error("Error in ensure-public-user:", error?.message ?? error);
    return new Response(JSON.stringify({ error: "Error interno del servidor" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
