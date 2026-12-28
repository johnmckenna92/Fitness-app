import { createClient } from "jsr:@supabase/supabase-js@^2";
import { createServiceClient } from "../_shared/aiGuard.ts";
import { getCorsHeaders } from "../_shared/cors.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BANNED_WORD_RE = /\b(adherence|nutritionist|dietitian|dietician|doctor|physician|medical|diagnos(?:e|is)|prescrib(?:e|ed)|treat(?:ment)?|yielded|shifted slightly)\b|reflecting steady consistency|\u2014/i;

interface CheckInSnapshot {
  window_days: number;
  period_start: string;
  period_end: string;
  days_logged: number;
  on_track_days: number;
  consistency_pct: number;
  avg_calories: number;
  target_calories: number;
  avg_protein: number;
  target_protein: number;
  avg_carbs: number;
  target_carbs: number;
  avg_fats: number;
  target_fats: number;
  weight_start_kg: number | null;
  weight_latest_kg: number | null;
  weight_delta_kg: number | null;
  completed_workouts: number;
  pb_count: number;
  mid_workout_swaps: number;
  measurement_deltas: Array<{ site: string; latest_cm: number; delta_cm: number | null; measured_date: string }>;
  checkins: {
    pending_photos: number;
    completed_photos: number;
    pending_measurements: number;
    completed_measurements: number;
  };
}

function buildDeterministicTalkingPoints(s: CheckInSnapshot): string[] {
  const points: string[] = [];
  points.push(
    `Nutrition consistency sat at ${s.consistency_pct}% (${s.on_track_days} On-Track Days across ${s.days_logged} logged days), averaging ${s.avg_calories.toLocaleString("en-GB")} kcal and ${s.avg_protein} g protein against ${s.target_calories.toLocaleString("en-GB")} kcal / ${s.target_protein} g targets.`
  );

  if (typeof s.weight_delta_kg === "number") {
    const absDelta = Math.abs(s.weight_delta_kg).toFixed(1);
    points.push(
      `Weight ${s.weight_delta_kg === 0 ? "stayed steady" : s.weight_delta_kg < 0 ? `decreased by ${absDelta} kg` : `increased by ${absDelta} kg`} over the ${s.window_days}-day window (latest ${s.weight_latest_kg?.toFixed(1) ?? "-"} kg).`
    );
  } else {
    points.push(
      `Training volume reached ${s.completed_workouts} completed session${s.completed_workouts === 1 ? "" : "s"} with ${s.pb_count} personal best${s.pb_count === 1 ? "" : "s"} recorded.`
    );
  }

  if (s.checkins.pending_photos > 0 || s.checkins.pending_measurements > 0) {
    points.push("Follow up on outstanding progress photo or body measurement requests before adjusting targets.");
  } else {
    points.push(
      `Confirm recovery and hunger levels ahead of next week${s.mid_workout_swaps > 0 ? ` and review the ${s.mid_workout_swaps} mid-workout exercise swap${s.mid_workout_swaps === 1 ? "" : "s"}` : ""}.`
    );
  }

  return points.slice(0, 3);
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405, headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return Response.json({ error: "Unauthorized" }, { status: 401, headers: corsHeaders });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const adminDb = createServiceClient();
    if (!supabaseUrl || !supabaseAnonKey || !adminDb) {
      return Response.json({ error: "Server configuration error" }, { status: 500, headers: corsHeaders });
    }

    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: { user }, error: authErr } = await userClient.auth.getUser(token);
    if (authErr || !user) {
      return Response.json({ error: "Unauthorized" }, { status: 401, headers: corsHeaders });
    }

    const body = await req.json().catch(() => null);
    const clientId = typeof body?.client_id === "string" ? body.client_id.trim() : "";
    const windowDays = body?.window_days === 14 ? 14 : 7;
    const forceRefresh = body?.force_refresh === true;

    if (!UUID_RE.test(clientId)) {
      return Response.json({ error: "Valid client_id is required." }, { status: 400, headers: corsHeaders });
    }

    const { data: hasLicence, error: licErr } = await adminDb.rpc("trainer_has_coach_automation", {
      p_trainer_id: user.id,
    });
    if (licErr) {
      return Response.json({ error: "Service temporarily unavailable." }, { status: 503, headers: corsHeaders });
    }
    if (!hasLicence) {
      return Response.json({ error: "Coach Automation bolt-on is required." }, { status: 403, headers: corsHeaders });
    }

    const { data: aiCfg, error: cfgErr } = await adminDb
      .from("system_config")
      .select("value")
      .eq("key", "ai_enabled")
      .maybeSingle();
    if (cfgErr) {
      return Response.json({ error: "Service temporarily unavailable." }, { status: 503, headers: corsHeaders });
    }
    if (aiCfg && (aiCfg.value === false || aiCfg.value === "false")) {
      return Response.json(
        { code: "MAINTENANCE_PAUSED", error: "Smart features are temporarily paused for maintenance. Please try again shortly." },
        { status: 503, headers: corsHeaders }
      );
    }

    const { data: snapshotRaw, error: snapErr } = await adminDb.rpc("get_client_checkin_prep_snapshot", {
      p_client_id: clientId,
      p_window_days: windowDays,
      p_trainer_id: user.id,
    });
    if (snapErr || !snapshotRaw) {
      console.error("[coach-checkin-prep] RPC error:", snapErr?.code, snapErr?.message);
      const msg = snapErr?.code === "42501"
        ? "Check-In Prep is available for active, data-sharing-consented clients on your roster."
        : "Unable to load check-in snapshot right now.";
      return Response.json({ error: msg }, { status: snapErr?.code === "42501" ? 403 : 500, headers: corsHeaders });
    }

    const snapshot = snapshotRaw as CheckInSnapshot;

    if (!forceRefresh) {
      const { data: cached } = await adminDb
        .from("coach_checkin_preps")
        .select("snapshot, talking_points, generated_at")
        .eq("trainer_id", user.id)
        .eq("client_id", clientId)
        .eq("window_days", windowDays)
        .eq("period_end", snapshot.period_end)
        .maybeSingle();

      if (cached && Array.isArray(cached.talking_points) && cached.talking_points.length > 0) {
        return Response.json(
          { snapshot, talking_points: cached.talking_points, cached: true, generated_at: cached.generated_at },
          { status: 200, headers: corsHeaders }
        );
      }
    }

    const { data: rateAllowed, error: rateErr } = await adminDb.rpc("increment_rate_limit", {
      p_user_id: user.id,
      p_endpoint: "coach-checkin-prep",
      p_limit: 30,
      p_window_seconds: 86400,
    });
    if (rateErr) {
      return Response.json({ error: "Service temporarily unavailable." }, { status: 503, headers: corsHeaders });
    }
    if (rateAllowed === false) {
      return Response.json({ error: "Daily Check-In Prep allowance (30/day) reached. Please try again tomorrow." }, { status: 429, headers: corsHeaders });
    }

    let talkingPoints = buildDeterministicTalkingPoints(snapshot);
    let usedFallback = true;

    const apiKey = Deno.env.get("GEMINI_API_KEY")?.trim();
    if (apiKey) {
      const systemPrompt = `You prepare concise 1-to-1 check-in talking points for a UK personal trainer.
Given ONLY anonymised numeric training and nutrition metrics, return strict JSON:
{ "talking_points": ["point 1", "point 2", "point 3"] }
Rules:
- Exactly 3 concise, evidence-grounded bullet sentences in British English.
- Reference the exact numbers provided (kcal, g, kg, %, sessions, PBs).
- NEVER use the words "adherence", "nutritionist", "dietitian", "yielded", "shifted slightly", "reflecting steady consistency", em-dashes, or any medical/diagnostic claims.
- Phrase weight changes naturally (e.g. "decreased by 0.4 kg", "increased by 0.2 kg", "stayed steady"). Never use "gained" or "your weight gained".
- Format calorie values with UK commas (e.g. "1,986 kcal").
- Do not include client names or greetings.`;

      try {
        const res = await fetch(
          "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
          {
            method: "POST",
            signal: AbortSignal.timeout(8000),
            headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: "user", parts: [{ text: JSON.stringify(snapshot) }] }],
              generationConfig: {
                temperature: 0.25,
                maxOutputTokens: 768,
                responseMimeType: "application/json",
              },
            }),
          }
        );

        if (res.ok) {
          const json = await res.json();
          const rawText = String(json?.candidates?.[0]?.content?.parts?.[0]?.text ?? "").trim();
          const parsed = rawText ? JSON.parse(rawText) : null;
          if (parsed && Array.isArray(parsed.talking_points) && !BANNED_WORD_RE.test(rawText)) {
            const cleaned = parsed.talking_points
              .filter((p: unknown): p is string => typeof p === "string" && p.trim().length > 0)
              .map((p: string) => p.trim().slice(0, 240))
              .slice(0, 3);
            if (cleaned.length === 3) {
              talkingPoints = cleaned;
              usedFallback = false;
            }
          }
        }
      } catch (err) {
        console.warn("[coach-checkin-prep] Gemini fallback:", err instanceof Error ? err.message : "unknown");
      }
    }

    const nowIso = new Date().toISOString();
    await adminDb.from("coach_checkin_preps").upsert(
      {
        trainer_id: user.id,
        client_id: clientId,
        window_days: windowDays,
        period_end: snapshot.period_end,
        snapshot,
        talking_points: talkingPoints,
        generated_at: nowIso,
      },
      { onConflict: "trainer_id,client_id,window_days,period_end" }
    );

    return Response.json(
      { snapshot, talking_points: talkingPoints, cached: false, fallback: usedFallback, generated_at: nowIso },
      { status: 200, headers: corsHeaders }
    );
  } catch (err) {
    console.error("[coach-checkin-prep] Unexpected error:", err);
    return Response.json({ error: "Unable to generate check-in prep right now." }, { status: 500, headers: corsHeaders });
  }
});
