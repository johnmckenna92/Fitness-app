import { createClient } from "jsr:@supabase/supabase-js@^2";
import { createServiceClient, enforceAiGuard } from "../_shared/aiGuard.ts";
import { getCorsHeaders } from "../_shared/cors.ts";

interface HeadlineRequestBody {
  month_start_date?: string;
}

interface MonthlyReviewRecord {
  id: string;
  user_id: string;
  month_start_date: string;
  days_logged: number;
  on_track_days: number;
  consistency_pct: number;
  protein_hit_days: number;
  longest_streak_days: number;
  avg_calories: number;
  avg_protein: number;
  strongest_day_label: string | null;
  trickiest_day_label: string | null;
  weight_delta_kg: number | null;
  since_day_one: { months_active?: number } | null;
  headline: string | null;
  headline_generated_at: string | null;
}

function formatUkMonthName(monthStartDate: string): string {
  const dt = new Date(`${monthStartDate}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return monthStartDate;
  return dt.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

function getCurrentUkMonthStart(): string {
  const ukDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return `${ukDate.slice(0, 7)}-01`;
}

function buildDeterministicHeadline(row: MonthlyReviewRecord): string {
  const monthLabel = formatUkMonthName(row.month_start_date);
  const weightNote =
    typeof row.weight_delta_kg === "number" && Number.isFinite(row.weight_delta_kg)
      ? row.weight_delta_kg === 0
        ? "Your weight stayed steady over the month."
        : row.weight_delta_kg < 0
          ? `Your weight dropped ${Math.abs(row.weight_delta_kg).toFixed(1)} kg over the month.`
          : `Your weight gained ${Math.abs(row.weight_delta_kg).toFixed(1)} kg over the month.`
      : `Your longest logging run reached ${row.longest_streak_days} consecutive days.`;

  return `In ${monthLabel}, you hit ${row.on_track_days} On-Track Days across ${row.days_logged} logged days (${row.consistency_pct}% consistency). ${weightNote}`;
}

function isValidHeadline(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 340) return false;
  if (/\b(adherence|yielded|shifted slightly)\b|reflecting steady consistency|\u2014/i.test(trimmed)) return false;
  if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(trimmed)) return false;
  const sentences = trimmed
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return sentences.length >= 1 && sentences.length <= 2;
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (req.method !== "POST") {
      return Response.json(
        { error: "Method not allowed. Please use POST." },
        { status: 405, headers: corsHeaders }
      );
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return Response.json(
        { error: "Missing Authorization header." },
        { status: 401, headers: corsHeaders }
      );
    }

    const body: HeadlineRequestBody = await req.json().catch(() => ({}));
    const monthStartDate = typeof body.month_start_date === "string"
      ? body.month_start_date.trim()
      : "";

    if (!/^\d{4}-\d{2}-01$/.test(monthStartDate)) {
      return Response.json(
        { error: "Invalid 'month_start_date'. Expected YYYY-MM-01." },
        { status: 400, headers: corsHeaders }
      );
    }

    const currentUkMonthStart = getCurrentUkMonthStart();
    if (monthStartDate >= currentUkMonthStart) {
      return Response.json(
        { error: "Monthly reviews unlock on the 1st of the following month." },
        { status: 400, headers: corsHeaders }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    if (!supabaseUrl || !supabaseAnonKey) {
      return Response.json(
        { error: "Backend configuration error." },
        { status: 500, headers: corsHeaders }
      );
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !user) {
      return Response.json(
        { error: "Unauthorized: Invalid or expired token." },
        { status: 401, headers: corsHeaders }
      );
    }

    const userId = user.id;
    const adminClient = createServiceClient();
    if (!adminClient) {
      return Response.json(
        { error: "Service temporarily unavailable." },
        { status: 503, headers: corsHeaders }
      );
    }

    const { data: profileRow, error: profileErr } = await adminClient
      .from("profiles")
      .select("is_banned, banned_reason")
      .eq("id", userId)
      .maybeSingle();

    if (profileErr) {
      return Response.json(
        { error: "Service temporarily unavailable." },
        { status: 503, headers: corsHeaders }
      );
    }

    if (profileRow?.is_banned) {
      return Response.json(
        {
          error:
            profileRow.banned_reason ||
            "Your account has been suspended. Please contact support.",
        },
        { status: 403, headers: corsHeaders }
      );
    }
    const { data: reviewRow, error: reviewErr } = await adminClient
      .from("monthly_reviews")
      .select(
        "id, user_id, month_start_date, days_logged, on_track_days, consistency_pct, protein_hit_days, longest_streak_days, avg_calories, avg_protein, strongest_day_label, trickiest_day_label, weight_delta_kg, since_day_one, headline, headline_generated_at"
      )
      .eq("user_id", userId)
      .eq("month_start_date", monthStartDate)
      .maybeSingle();

    if (reviewErr) {
      return Response.json(
        { error: "Unable to load monthly review." },
        { status: 500, headers: corsHeaders }
      );
    }

    const typedRow = reviewRow as MonthlyReviewRecord | null;
    if (!typedRow || typedRow.days_logged < 10) {
      return Response.json(
        { error: "At least 10 logged days are required to unlock this monthly review." },
        { status: 400, headers: corsHeaders }
      );
    }

    const isCacheFresh = Boolean(typedRow.headline && typedRow.headline.trim().length > 0);

    if (isCacheFresh && typedRow.headline) {
      return Response.json(
        { headline: typedRow.headline.trim(), cached: true, fallback: false },
        { status: 200, headers: corsHeaders }
      );
    }

    const guard = await enforceAiGuard({
      req,
      corsHeaders,
      feature: "monthly_review",
      userClient,
      userId,
    });

    if (!guard.allowed) {
      if (guard.response?.status === 403 || guard.response?.status === 401) {
        return guard.response;
      }
      return Response.json(
        { headline: buildDeterministicHeadline(typedRow), cached: false, fallback: true },
        { status: 200, headers: corsHeaders }
      );
    }

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return Response.json(
        { headline: buildDeterministicHeadline(typedRow), cached: false, fallback: true },
        { status: 200, headers: corsHeaders }
      );
    }

    const weightDeltaNum =
      typeof typedRow.weight_delta_kg === "number" && Number.isFinite(typedRow.weight_delta_kg)
        ? typedRow.weight_delta_kg
        : null;
    const weightDeltaFormatted =
      weightDeltaNum === null
        ? null
        : `${weightDeltaNum > 0 ? "+" : ""}${weightDeltaNum.toFixed(1)} kg`;

    const numericSummary = {
      month_label: formatUkMonthName(typedRow.month_start_date),
      days_logged: typedRow.days_logged,
      on_track_days: typedRow.on_track_days,
      consistency_pct: typedRow.consistency_pct,
      protein_hit_days: typedRow.protein_hit_days,
      longest_streak_days: typedRow.longest_streak_days,
      avg_calories_formatted: `${Math.round(typedRow.avg_calories).toLocaleString("en-GB")} kcal`,
      avg_protein_formatted: `${Math.round(typedRow.avg_protein)} g`,
      strongest_day: typedRow.strongest_day_label,
      trickiest_day: typedRow.trickiest_day_label,
      weight_delta_formatted: weightDeltaFormatted,
      months_active: typedRow.since_day_one?.months_active ?? null,
    };

    const systemPrompt = `You write concise monthly nutrition review headlines for MacroStack.
Rules:
- Use strict British English (e.g. "consistency", "On-Track Days", "kilograms" or "kg").
- Capitalise "Consistency" ONLY at the start of a sentence or in a title; write lowercase "consistency" mid-sentence.
- Match the exact UK units and rounding from numericSummary (e.g. "dropped 1.1 kg", "2,142 kcal" with comma separator, "149 g" with a space before g).
- Write AT MOST 2 short, calm, plain-spoken sentences.
- NEVER use the words "adherence", "yielded", "shifted slightly", "reflecting steady consistency", or em-dashes. Always say "consistency" / "On-Track Days" and phrase weight changes naturally ("dropped X.X kg", "gained X.X kg", "stayed steady").
- NEVER use emojis, exclamation marks, markdown, or bullet points.
- Refer only to the provided aggregate numbers.`;

    const modelName = "gemini-3.5-flash-lite";
    let generatedHeadline: string | null = null;

    try {
      const geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`,
        {
          method: "POST",
          signal: AbortSignal.timeout(8000),
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: `Summarise this monthly statement in 2 crisp sentences:\n${JSON.stringify(numericSummary)}`,
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.35,
              maxOutputTokens: 120,
            },
          }),
        }
      );

      if (geminiRes.ok) {
        const json = await geminiRes.json();
        const parts = Array.isArray(json?.candidates?.[0]?.content?.parts)
          ? (json.candidates[0].content.parts as Array<{ text?: unknown; thought?: unknown }>)
          : [];
        const candidateText = parts
          .filter((p) => !p.thought && typeof p.text === "string")
          .map((p) => String(p.text))
          .join(" ")
          .trim();
        if (candidateText && isValidHeadline(candidateText)) {
          generatedHeadline = candidateText;
        }
      }
    } catch (err) {
      console.warn("[monthly-review-headline] Gemini call failed, using deterministic fallback:", err);
    }

    if (!generatedHeadline) {
      return Response.json(
        { headline: buildDeterministicHeadline(typedRow), cached: false, fallback: true },
        { status: 200, headers: corsHeaders }
      );
    }

    const generatedIso = new Date().toISOString();
    await adminClient
      .from("monthly_reviews")
      .update({
        headline: generatedHeadline,
        headline_generated_at: generatedIso,
        updated_at: generatedIso,
      })
      .eq("user_id", userId)
      .eq("month_start_date", monthStartDate);

    return Response.json(
      { headline: generatedHeadline, cached: false, fallback: false },
      { status: 200, headers: corsHeaders }
    );
  } catch (err) {
    console.error("[monthly-review-headline] Unexpected error:", err);
    return Response.json(
      { error: "Unable to generate monthly review headline." },
      { status: 500, headers: corsHeaders }
    );
  }
});