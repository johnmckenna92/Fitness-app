import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";

interface SwipePayload {
  recipe_id: string | number;
  direction: 1 | -1 | "right" | "left" | "like" | "dislike";
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      throw new Error("Missing Supabase environment variables");
    }

    // 1. Auth Validation: Extract active user
    const supabase = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 2. Payload Validation
    const body = await req.json().catch(() => null);
    let rawSwipes: SwipePayload[] = [];
    if (Array.isArray(body)) {
      rawSwipes = body;
    } else if (body && Array.isArray(body.swipes)) {
      rawSwipes = body.swipes;
    }

    if (!rawSwipes || rawSwipes.length === 0) {
      return new Response(
        JSON.stringify({ error: "No valid swipes provided" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const validSwipes = rawSwipes
      .filter(
        (s) =>
          s &&
          s.recipe_id !== undefined &&
          Number.isFinite(Number(s.recipe_id)) &&
          (s.direction === 1 ||
            s.direction === -1 ||
            s.direction === "right" ||
            s.direction === "left" ||
            s.direction === "like" ||
            s.direction === "dislike")
      )
      .slice(0, 50);

    if (validSwipes.length === 0) {
      return new Response(
        JSON.stringify({ error: "No valid swipe objects in payload" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Initialize Service Role Client for database operations
    const serviceClient = createClient(supabaseUrl, serviceRoleKey);

    // 2b. Ban check (SECURITY_RULES.md #6)
    const { data: banProfile, error: banErr } = await serviceClient
      .from("profiles")
      .select("is_banned, banned_reason")
      .eq("id", user.id)
      .maybeSingle();

    if (banErr) {
      throw new Error(`Ban check error: ${banErr.message}`);
    }
    if (banProfile?.is_banned) {
      return new Response(
        JSON.stringify({
          error:
            banProfile.banned_reason ||
            "Your account has been suspended. Please contact support.",
        }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 3. Data Retrieval: User's taste profile & batch recipe embeddings
    const { data: profile, error: profileError } = await serviceClient
      .from("profiles")
      .select("taste_profile")
      .eq("id", user.id)
      .single();

    if (profileError) {
      throw new Error(`Profile fetch error: ${profileError.message}`);
    }

    let tasteProfile: number[] = [];
    if (profile?.taste_profile) {
      tasteProfile =
        typeof profile.taste_profile === "string"
          ? JSON.parse(profile.taste_profile)
          : profile.taste_profile;
    }

    if (!Array.isArray(tasteProfile) || tasteProfile.length !== 1536) {
      // Initialize 1536-dimensional zero vector
      tasteProfile = new Array(1536).fill(0);
    }

    const recipeIds = validSwipes.map((s) => Number(s.recipe_id));
    const { data: recipes, error: recipesError } = await serviceClient
      .from("recipes")
      .select("id, embedding")
      .in("id", recipeIds);

    if (recipesError) {
      throw new Error(`Recipes fetch error: ${recipesError.message}`);
    }

    const recipeMap = new Map<number, number[]>();
    recipes?.forEach((r) => {
      if (r.embedding) {
        const emb =
          typeof r.embedding === "string"
            ? JSON.parse(r.embedding)
            : r.embedding;
        if (Array.isArray(emb) && emb.length === 1536) {
          recipeMap.set(Number(r.id), emb);
        }
      }
    });

    // 4. Vector Mathematics Engine (LR = 0.1)
    const LR = 0.1;
    for (const swipe of validSwipes) {
      const embedding = recipeMap.get(Number(swipe.recipe_id));
      if (!embedding) continue;

      const isRight =
        swipe.direction === 1 ||
        swipe.direction === "right" ||
        swipe.direction === "like";

      for (let i = 0; i < 1536; i++) {
        if (isRight) {
          tasteProfile[i] += embedding[i] * LR; // Right swipe (+1.0)
        } else {
          tasteProfile[i] -= embedding[i] * LR * 1.5; // Left swipe (-1.5)
        }
      }
    }

    // 5. Spherical Normalization
    let magSq = 0;
    for (let i = 0; i < 1536; i++) {
      magSq += tasteProfile[i] * tasteProfile[i];
    }
    const magnitude = Math.sqrt(magSq);

    if (magnitude > 0) {
      for (let i = 0; i < 1536; i++) {
        tasteProfile[i] = tasteProfile[i] / magnitude;
      }
    }

    // Format for pgvector insertion
    const finalVector = `[${tasteProfile.join(",")}]`;

    // Map ledger entries
    const ledgerEntries = validSwipes.map((s) => {
      const isRight =
        s.direction === 1 ||
        s.direction === "right" ||
        s.direction === "like";
      return {
        user_id: user.id,
        recipe_id: Number(s.recipe_id),
        direction: isRight ? "right" : "left",
      };
    });

    // 6. Database Transaction: Concurrent Supabase calls (skip zero-vector updates to avoid NaN cosine distance)
    const ledgerPromise = serviceClient.from("swipes").insert(ledgerEntries);
    const updatePromise =
      magnitude > 0
        ? serviceClient
            .from("profiles")
            .update({ taste_profile: finalVector })
            .eq("id", user.id)
        : Promise.resolve({ error: null });

    const [updateResult, insertResult] = await Promise.all([
      updatePromise,
      ledgerPromise,
    ]);

    if (updateResult.error) {
      throw new Error(`Vector update failed: ${updateResult.error.message}`);
    }
    if (insertResult.error) {
      throw new Error(`Ledger insert failed: ${insertResult.error.message}`);
    }

    return new Response(
      JSON.stringify({
        success: true,
        processed: ledgerEntries.length,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (error: any) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

