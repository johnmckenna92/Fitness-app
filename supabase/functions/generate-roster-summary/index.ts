import { createClient } from "jsr:@supabase/supabase-js@^2";
import { createServiceClient } from "../_shared/aiGuard.ts";
import { getCorsHeaders } from "../_shared/cors.ts";
import { isNudgeTemplateId } from "../_shared/nudgeTemplates.ts";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BANNED_WORD_RE = /\b(adherence|nutritionist|dietitian|dietician|doctor|physician|medical|diagnos(?:e|is)|prescrib(?:e|ed)|treat(?:ment)?)\b/i;

interface BriefingRow {
  client_id: string;
  full_name: string;
  bucket: string;
  days_logged: number;
  window_days: number;
  avg_calories: number;
  target_calories: number;
  avg_protein: number;
  target_protein: number;
  consistency_pct: number;
  weight_delta_kg: number | null;
  training_sessions: number;
  pb_count: number;
  steps_rag: string | null;
  checkin_ready: boolean;
  flags: Array<{ rule_key: string; category: string; label: string; recommended_template?: string }>;
}

interface InterventionItem {
  client_id: string;
  reason: string;
  template_id: string;
}

interface WinItem {
  client_id: string;
  achievement: string;
  template_id: string;
}

interface StructuredBrief {
  brief_version: number;
  top_interventions: InterventionItem[];
  wins_to_praise: WinItem[];
  roster_pulse: string;
}

function buildDeterministicBrief(rows: BriefingRow[]): StructuredBrief {
  const interventions: InterventionItem[] = rows
    .filter((r) => r.bucket === "needs_attention")
    .slice(0, 3)
    .map((r) => {
      const firstRisk = r.flags.find((f) => f.category === "risk");
      const tpl = firstRisk?.recommended_template && isNudgeTemplateId(firstRisk.recommended_template)
        ? firstRisk.recommended_template
        : "check_in";
      return {
        client_id: r.client_id,
        reason: firstRisk
          ? `${firstRisk.label} (${r.consistency_pct}% consistency)`
          : `${r.consistency_pct}% consistency across ${r.days_logged}/${r.window_days} days`,
        template_id: tpl,
      };
    });

  const wins: WinItem[] = rows
    .filter((r) => r.pb_count > 0 || r.consistency_pct >= 80 || r.flags.some((f) => f.category === "win"))
    .slice(0, 3)
    .map((r) => {
      const winFlag = r.flags.find((f) => f.category === "win");
      const tpl = winFlag?.recommended_template && isNudgeTemplateId(winFlag.recommended_template)
        ? winFlag.recommended_template
        : r.pb_count > 0
          ? "praise_pb"
          : "praise_streak";
      return {
        client_id: r.client_id,
        achievement: winFlag
          ? winFlag.label
          : r.pb_count > 0
            ? `${r.pb_count} personal best${r.pb_count === 1 ? "" : "s"} and ${r.consistency_pct}% consistency`
            : `${r.consistency_pct}% consistency across ${r.days_logged} logged days`,
        template_id: tpl,
      };
    });

  const total = rows.length;
  const attention = rows.filter((r) => r.bucket === "needs_attention").length;
  const avgConsistency =
    total > 0 ? Math.round(rows.reduce((acc, r) => acc + r.consistency_pct, 0) / total) : 0;

  const pulse =
    total === 0
      ? "No active, data-sharing-consented clients found in this window."
      : `Across ${total} active client${total === 1 ? "" : "s"}, average consistency is ${avgConsistency}% with ${attention} needing attention.`;

  return {
    brief_version: 2,
    top_interventions: interventions,
    wins_to_praise: wins,
    roster_pulse: pulse,
  };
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
    const periodStart = typeof body?.period_start === "string" ? body.period_start.trim() : "";
    const periodEnd = typeof body?.period_end === "string" ? body.period_end.trim() : "";
    const forceRefresh = body?.force_refresh === true;

    if (!DATE_RE.test(periodStart) || !DATE_RE.test(periodEnd) || periodEnd < periodStart) {
      return Response.json({ error: "Valid period_start and period_end dates are required." }, { status: 400, headers: corsHeaders });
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

    if (!forceRefresh) {
      const { data: cached } = await adminDb
        .from("ai_roster_summaries")
        .select("structured_brief, generated_at")
        .eq("trainer_id", user.id)
        .eq("summary_period_start", periodStart)
        .eq("summary_period_end", periodEnd)
        .maybeSingle();

      const cachedBrief = cached?.structured_brief as StructuredBrief | undefined;
      if (
        cachedBrief &&
        typeof cachedBrief === "object" &&
        cachedBrief.brief_version === 2 &&
        "roster_pulse" in cachedBrief
      ) {
        const { data: activeRowsData } = await adminDb.rpc("get_trainer_roster_briefing", {
          p_period_start: periodStart,
          p_period_end: periodEnd,
          p_trainer_id: user.id,
        });
        const activeIds = new Set(
          (Array.isArray(activeRowsData?.rows) ? activeRowsData.rows : [])
            .map((r: { client_id?: string }) => r.client_id)
            .filter((id: unknown): id is string => typeof id === "string")
        );
        const prunedBrief: StructuredBrief = {
          brief_version: 2,
          roster_pulse: cachedBrief.roster_pulse,
          top_interventions: Array.isArray(cachedBrief.top_interventions)
            ? cachedBrief.top_interventions.filter((i) => activeIds.has(i.client_id))
            : [],
          wins_to_praise: Array.isArray(cachedBrief.wins_to_praise)
            ? cachedBrief.wins_to_praise.filter((w) => activeIds.has(w.client_id))
            : [],
        };
        return Response.json({ brief: prunedBrief, cached: true, generated_at: cached.generated_at }, { status: 200, headers: corsHeaders });
      }
    }

    const { data: rateAllowed, error: rateErr } = await adminDb.rpc("increment_rate_limit", {
      p_user_id: user.id,
      p_endpoint: "generate-roster-summary",
      p_limit: 10,
      p_window_seconds: 86400,
    });
    if (rateErr) {
      return Response.json({ error: "Service temporarily unavailable." }, { status: 503, headers: corsHeaders });
    }
    if (rateAllowed === false) {
      return Response.json({ error: "Daily Executive Action Brief allowance (10/day) reached. Please try again tomorrow." }, { status: 429, headers: corsHeaders });
    }

    const { data: briefing, error: briefErr } = await adminDb.rpc("get_trainer_roster_briefing", {
      p_period_start: periodStart,
      p_period_end: periodEnd,
      p_trainer_id: user.id,
    });
    if (briefErr || !briefing) {
      console.error("[generate-roster-summary] RPC error:", briefErr?.code, briefErr?.message);
      return Response.json(
        { error: "We could not load your roster briefing right now. Please refresh the page or try again in a moment." },
        { status: 500, headers: corsHeaders }
      );
    }

    const rows = Array.isArray(briefing.rows) ? (briefing.rows as BriefingRow[]) : [];
    const fallbackBrief = buildDeterministicBrief(rows);

    if (rows.length === 0) {
      return Response.json({ brief: fallbackBrief, cached: false, fallback: true }, { status: 200, headers: corsHeaders });
    }

    const tokenToClientId = new Map<string, string>();
    const anonymisedClients = rows.map((r, idx) => {
      const tok = `C${idx + 1}`;
      tokenToClientId.set(tok, r.client_id);
      return {
        token: tok,
        bucket: r.bucket,
        days_logged: r.days_logged,
        window_days: r.window_days,
        avg_calories: r.avg_calories,
        target_calories: r.target_calories,
        avg_protein_g: r.avg_protein,
        target_protein_g: r.target_protein,
        consistency_pct: r.consistency_pct,
        weight_delta_kg: r.weight_delta_kg,
        training_sessions: r.training_sessions,
        pb_count: r.pb_count,
        steps_status: r.steps_rag === "red" ? "low daily steps" : r.steps_rag === "amber" ? "moderate daily steps" : r.steps_rag === "green" ? "step target met" : "no step data",
        checkin_ready: r.checkin_ready,
        flags: r.flags.map((f) => f.label),
      };
    });

    let finalBrief: StructuredBrief = fallbackBrief;
    let usedFallback = true;

    const windowDays =
      Math.max(
        1,
        Math.round((Date.parse(`${periodEnd}T00:00:00Z`) - Date.parse(`${periodStart}T00:00:00Z`)) / 86400000) + 1
      );

    const apiKey = Deno.env.get("GEMINI_API_KEY")?.trim();
    if (apiKey) {
      const systemPrompt = `You are a UK personal training roster assistant.
Analyse ONLY the anonymised numeric client summaries provided (tokens C1, C2, etc.) for the exact ${windowDays}-day window (${periodStart} to ${periodEnd}).
Return strict JSON with keys:
- "top_interventions": array of up to 3 objects { "token": "C1", "reason": "Capitalised plain UK English sentence explaining the metric.", "template_id": one of ["logging_reminder","protein_nudge","overdue_checkin","check_in","steps_nudge","hydration_reminder"] }
- "wins_to_praise": array of up to 3 objects { "token": "C2", "achievement": "Capitalised plain UK English sentence highlighting the win.", "template_id": one of ["praise_streak","praise_pb","consistency_kudos"] }
- "roster_pulse": 1 crisp capitalised UK English sentence summarising the roster for this ${windowDays}-day window.
Rules:
- Strict British English. Always start every reason, achievement, and roster_pulse with a capital letter.
- NEVER reference a different timeframe than ${windowDays} days (e.g. do NOT say "over thirty days" when window_days is 7 or 14).
- NEVER copy internal slugs or jargon like "logging dropoff flag", "steps indicator is red", "steps_rag", or "rule_key". Write natural coaching English (e.g. "Logging dropped off over the past 3 days" or "Daily steps averaged below target").
- NEVER use the words "adherence", "nutritionist", "dietitian", or medical claims.
- Do not invent metrics or tokens not present in the input.`;

      try {
        const res = await fetch(
          "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
          {
            method: "POST",
            signal: AbortSignal.timeout(8000),
            headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{
                role: "user",
                parts: [{
                  text: JSON.stringify({
                    period_start: periodStart,
                    period_end: periodEnd,
                    window_days: windowDays,
                    counts: briefing.counts,
                    clients: anonymisedClients,
                  }),
                }],
              }],
              generationConfig: {
                temperature: 0.25,
                maxOutputTokens: 1536,
                responseMimeType: "application/json",
              },
            }),
          }
        );

        if (res.ok) {
          const json = await res.json();
          const rawText = String(json?.candidates?.[0]?.content?.parts?.[0]?.text ?? "").trim();
          const parsed = rawText ? JSON.parse(rawText) : null;
          if (parsed && typeof parsed === "object" && !BANNED_WORD_RE.test(rawText)) {
            const interventions: InterventionItem[] = Array.isArray(parsed.top_interventions)
              ? parsed.top_interventions
                  .slice(0, 3)
                  .map((item: { token?: unknown; reason?: unknown; template_id?: unknown }) => {
                    const cid = typeof item.token === "string" ? tokenToClientId.get(item.token) : undefined;
                    const tpl = typeof item.template_id === "string" && isNudgeTemplateId(item.template_id) ? item.template_id : "check_in";
                    const reason = typeof item.reason === "string" ? item.reason.trim().slice(0, 180) : "";
                    return cid && reason ? { client_id: cid, reason, template_id: tpl } : null;
                  })
                  .filter((x: InterventionItem | null): x is InterventionItem => x !== null)
              : fallbackBrief.top_interventions;

            const wins: WinItem[] = Array.isArray(parsed.wins_to_praise)
              ? parsed.wins_to_praise
                  .slice(0, 3)
                  .map((item: { token?: unknown; achievement?: unknown; template_id?: unknown }) => {
                    const cid = typeof item.token === "string" ? tokenToClientId.get(item.token) : undefined;
                    const tpl = typeof item.template_id === "string" && isNudgeTemplateId(item.template_id) ? item.template_id : "praise_streak";
                    const achievement = typeof item.achievement === "string" ? item.achievement.trim().slice(0, 180) : "";
                    return cid && achievement ? { client_id: cid, achievement, template_id: tpl } : null;
                  })
                  .filter((x: WinItem | null): x is WinItem => x !== null)
              : fallbackBrief.wins_to_praise;

            const pulse =
              typeof parsed.roster_pulse === "string" && parsed.roster_pulse.trim().length > 0
                ? parsed.roster_pulse.trim().slice(0, 260)
                : fallbackBrief.roster_pulse;

            finalBrief = { brief_version: 2, top_interventions: interventions, wins_to_praise: wins, roster_pulse: pulse };
            usedFallback = false;
          }
        }
      } catch (err) {
        console.warn("[generate-roster-summary] Gemini fallback:", err instanceof Error ? err.message : "unknown");
      }
    }

    const nowIso = new Date().toISOString();
    await adminDb.from("ai_roster_summaries").upsert(
      {
        trainer_id: user.id,
        summary_period_start: periodStart,
        summary_period_end: periodEnd,
        metrics_overview: briefing.counts ?? {},
        ai_summary_text: finalBrief.roster_pulse,
        action_items: finalBrief.top_interventions,
        structured_brief: finalBrief,
        generated_at: nowIso,
        updated_at: nowIso,
      },
      { onConflict: "trainer_id,summary_period_start,summary_period_end" }
    );

    return Response.json({ brief: finalBrief, cached: false, fallback: usedFallback, generated_at: nowIso }, { status: 200, headers: corsHeaders });
  } catch (err) {
    console.error("[generate-roster-summary] Unexpected error:", err);
    return Response.json({ error: "Unable to generate roster summary right now." }, { status: 500, headers: corsHeaders });
  }
});
