import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req, {
    methods: "POST, OPTIONS",
    allowHeaders: "authorization, x-client-info, apikey, content-type",
  });

  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return jsonResponse({ error: "Missing Authorization header" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return jsonResponse({ error: "Server configuration error" }, 500);
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const {
      data: { user },
      error: authError,
    } = await userClient.auth.getUser(token);

    if (authError || !user) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    const payload = await req.json().catch(() => null);
    const photoId =
      payload && typeof payload === "object" && typeof payload.photo_id === "string"
        ? payload.photo_id.trim()
        : "";

    if (!UUID_REGEX.test(photoId)) {
      return jsonResponse({ error: "Invalid photo_id" }, 400);
    }

    const adminDb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Check caller ban status
    const { data: callerProfile, error: callerErr } = await adminDb
      .from("profiles")
      .select("is_banned")
      .eq("id", user.id)
      .maybeSingle();

    if (callerErr) {
      console.error("[get-client-progress-photo] Caller profile error:", callerErr);
      return jsonResponse({ error: "Unable to verify caller status" }, 500);
    }

    if (callerProfile?.is_banned === true) {
      return jsonResponse({ error: "Account access is restricted" }, 403);
    }

    const { data: rateAllowed, error: rateErr } = await adminDb.rpc(
      "increment_rate_limit",
      {
        p_user_id: user.id,
        p_endpoint: "get-client-progress-photo",
        p_limit: 60,
        p_window_seconds: 60,
      }
    );

    if (rateErr) {
      console.error("[get-client-progress-photo] Rate limit error:", rateErr.message);
      return jsonResponse({ error: "Service temporarily unavailable" }, 503);
    }

    if (rateAllowed === false) {
      return jsonResponse({ error: "Too many requests. Please wait a moment." }, 429);
    }

    // Fetch photo metadata via service_role
    const { data: photo, error: photoErr } = await adminDb
      .from("progress_photos")
      .select("id, user_id, storage_path, shared_with_trainer")
      .eq("id", photoId)
      .maybeSingle();

    if (photoErr || !photo) {
      return jsonResponse({ error: "Not found" }, 404);
    }

    if (photo.shared_with_trainer !== true) {
      return jsonResponse({ error: "Not found" }, 404);
    }

    if (
      typeof photo.storage_path !== "string" ||
      !photo.storage_path.startsWith(`${photo.user_id}/`)
    ) {
      return jsonResponse({ error: "Not found" }, 404);
    }

    // Verify active trainer linkage and client data-sharing consent
    const { data: clientProfile, error: clientErr } = await adminDb
      .from("profiles")
      .select("id, trainer_id, client_state, trainer_data_sharing_consented_at")
      .eq("id", photo.user_id)
      .maybeSingle();

    if (
      clientErr ||
      !clientProfile ||
      clientProfile.trainer_id !== user.id ||
      clientProfile.client_state === "deactivated" ||
      clientProfile.trainer_data_sharing_consented_at === null
    ) {
      return jsonResponse({ error: "Not found" }, 404);
    }

    // Download bytes from private progress-photos bucket
    const { data: fileBlob, error: downloadErr } = await adminDb.storage
      .from("progress-photos")
      .download(photo.storage_path);

    if (downloadErr || !fileBlob) {
      console.error("[get-client-progress-photo] Storage download error:", downloadErr);
      return jsonResponse({ error: "Not found" }, 404);
    }

    const lowerPath = photo.storage_path.toLowerCase();
    const contentType = lowerPath.endsWith(".webp") ? "image/webp" : "image/jpeg";
    const bytes = await fileBlob.arrayBuffer();

    return new Response(bytes, {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": contentType,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    console.error("[get-client-progress-photo] Unexpected error:", err);
    return jsonResponse({ error: "Internal server error" }, 500);
  }
});
