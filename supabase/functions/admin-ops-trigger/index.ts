import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    return JSON.parse(atob(padded)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function normalizeDisplayTier(
  subscriptionTier: string | null | undefined,
  trialTier: string | null | undefined,
  trialEndsAt: string | null | undefined
): "free" | "pro" | "athlete" {
  const nowMs = Date.now();
  if (trialTier && trialEndsAt && new Date(trialEndsAt).getTime() > nowMs) {
    const t = String(trialTier).toLowerCase();
    if (t === "athlete") return "athlete";
    if (t === "pro") return "pro";
  }
  const raw = String(subscriptionTier || "free").toLowerCase();
  if (raw === "athlete") return "athlete";
  if (raw === "pro") return "pro";
  return "free";
}

function getMondayOfWeek(dateInput?: string): string {
  const base = dateInput ? new Date(`${dateInput}T00:00:00Z`) : new Date();
  const day = base.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  base.setUTCDate(base.getUTCDate() + diff);
  return base.toISOString().slice(0, 10);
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

function resolveMonthStartDate(
  raw: unknown
): { ok: true; monthStart: string } | { ok: false; error: string } {
  const currentUkMonth = getCurrentUkMonthStart();
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return { ok: true, monthStart: currentUkMonth };
  }
  const s = String(raw).trim();
  if (!/^\d{4}-\d{2}-01$/.test(s)) {
    return { ok: false, error: "Invalid month_start_date. Expected YYYY-MM-01." };
  }
  const [y, m] = s.split("-").map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) {
    return { ok: false, error: "Invalid calendar month in month_start_date." };
  }
  if (s > currentUkMonth) {
    return { ok: false, error: "Future months cannot be processed." };
  }
  return { ok: true, monthStart: s };
}

function shiftCalendarMonth(monthStart: string, deltaMonths: number): string {
  const [y, m] = monthStart.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return dt.toISOString().slice(0, 10);
}

function formatUkMonthLabel(monthStart: string): string {
  const dt = new Date(`${monthStart}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return monthStart;
  return dt.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

async function deriveDeterministicUuid(seed: string): Promise<string> {
  const encoded = new TextEncoder().encode(seed);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

const QA_WEIGHT_SLOTS = ["m0_d01", "m0_d06", "m0_d12", "m2_d10"] as const;

async function deriveQaWeightIds(targetUserId: string, monthStart: string): Promise<string[]> {
  return Promise.all(
    QA_WEIGHT_SLOTS.map((slot) =>
      deriveDeterministicUuid(`macrostack-qa-weight:${targetUserId}:${monthStart}:${slot}`)
    )
  );
}

function addDaysUtc(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function sendExpoPushMessages(
  tokens: string[],
  title: string,
  body: string,
  data: Record<string, unknown>
) {
  const validTokens = tokens
    .map((t) => t.trim())
    .filter((t) => t.startsWith("ExponentPushToken[") || t.startsWith("ExpoPushToken["));
  if (validTokens.length === 0) return { ok: true, sent: 0, status: 200, tickets: [] };

  const headers: Record<string, string> = {
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate",
    "Content-Type": "application/json",
  };
  const expoAccessToken = Deno.env.get("EXPO_ACCESS_TOKEN");
  if (expoAccessToken) headers["Authorization"] = `Bearer ${expoAccessToken}`;

  const res = await fetch(EXPO_PUSH_URL, {
    method: "POST",
    signal: AbortSignal.timeout(10000),
    headers,
    body: JSON.stringify(validTokens.map((to) => ({ to, sound: "default", title, body, data }))),
  });
  const ticketJson = await res.json().catch(() => ({}));
  return { ok: res.ok, sent: res.ok ? validTokens.length : 0, status: res.status, tickets: ticketJson };
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !serviceKey) {
      return jsonResponse({ error: "Missing Supabase service configuration." }, 500);
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) return jsonResponse({ error: "Missing Authorization header." }, 401);

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: callerData, error: callerErr } = await admin.auth.getUser(token);
    const callerId = callerData?.user?.id;
    if (callerErr || !callerId) return jsonResponse({ error: "Invalid or expired token." }, 401);

    if (Deno.env.get("REQUIRE_ADMIN_MFA") === "true") {
      const claims = decodeJwtPayload(token);
      if (claims?.aal !== "aal2") {
        return jsonResponse(
          { error: "Multi-factor authentication (AAL2) is required for operational triggers." },
          403
        );
      }
    }

    const { data: callerProfile } = await admin
      .from("profiles")
      .select("is_super_admin")
      .eq("id", callerId)
      .maybeSingle();

    if (callerProfile?.is_super_admin !== true) {
      return jsonResponse({ error: "Forbidden: Super-admin access required." }, 403);
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, any>;
    const action = String(body?.action || "");
    const payload: Record<string, any> =
      body?.payload && typeof body.payload === "object" ? body.payload : body;

    const writeAuditLog = async (auditAction: string, targetUserId: string | null, details: Record<string, unknown>) => {
      await admin.from("admin_audit_logs").insert({
        admin_id: callerId,
        action: auditAction,
        target_user_id: targetUserId,
        details,
      });
    };

    if (action === "lookup_users") {
      const query = String(payload.query ?? "").trim().toLowerCase();
      const limit = Math.min(25, Math.max(1, Number(payload.limit ?? 12)));

      const emailMap = new Map<string, string | null>();
      let page = 1;
      while (true) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
        if (error || !data?.users?.length) break;
        for (const u of data.users) emailMap.set(u.id, u.email ?? null);
        if (data.users.length < 1000) break;
        page += 1;
      }

      const [profilesRes, tokensRes] = await Promise.all([
        admin.from("profiles").select("id, full_name, role, subscription_tier, trial_tier, trial_ends_at, beta_tester").order("updated_at", { ascending: false, nullsFirst: false }),
        admin.from("push_tokens").select("user_id"),
      ]);
      if (profilesRes.error) return jsonResponse({ error: "Failed to lookup users." }, 500);

      const tokenCountMap = new Map<string, number>();
      for (const row of tokensRes.data ?? []) {
        const uid = String((row as { user_id: string }).user_id);
        tokenCountMap.set(uid, (tokenCountMap.get(uid) ?? 0) + 1);
      }

      const results = (profilesRes.data ?? [])
        .map((p) => ({
          id: p.id,
          email: emailMap.get(p.id) ?? null,
          full_name: p.full_name ?? null,
          role: p.role ?? "client",
          subscription_tier: (() => {
            const t = String(p.subscription_tier || "free").toLowerCase();
            return t === "standard" ? "free" : t;
          })(),
          effective_tier: normalizeDisplayTier(p.subscription_tier, p.trial_tier, p.trial_ends_at),
          trial_tier: p.trial_tier ?? null,
          trial_ends_at: p.trial_ends_at ?? null,
          push_token_count: tokenCountMap.get(p.id) ?? 0,
          beta_tester: Boolean(p.beta_tester),
        }))
        .filter((u) => !query || u.id.toLowerCase().includes(query) || (u.email ?? "").toLowerCase().includes(query) || (u.full_name ?? "").toLowerCase().includes(query))
        .slice(0, limit);

      return jsonResponse({ users: results });
    }

    const targetUserId = String(payload?.target_user_id ?? payload?.targetUserId ?? "").trim();
    if (!targetUserId) return jsonResponse({ error: "target_user_id is required." }, 400);

    if (action === "get_user_ops_info") {
      const [profileRes, authRes, tokensRes] = await Promise.all([
        admin.from("profiles").select("id, full_name, role, subscription_tier, trial_tier, trial_ends_at, beta_tester").eq("id", targetUserId).maybeSingle(),
        admin.auth.admin.getUserById(targetUserId),
        admin.from("push_tokens").select("token").eq("user_id", targetUserId),
      ]);
      if (profileRes.error || !profileRes.data) return jsonResponse({ error: "Target user profile not found." }, 404);
      const p = profileRes.data;
      return jsonResponse({
        user: {
          id: p.id, email: authRes.data?.user?.email ?? null, full_name: p.full_name ?? null,
          role: p.role ?? "client",
          subscription_tier: (() => {
            const t = String(p.subscription_tier || "free").toLowerCase();
            return t === "standard" ? "free" : t;
          })(),
          effective_tier: normalizeDisplayTier(p.subscription_tier, p.trial_tier, p.trial_ends_at),
          trial_tier: p.trial_tier ?? null, trial_ends_at: p.trial_ends_at ?? null,
          push_token_count: (tokensRes.data ?? []).length,
          beta_tester: Boolean(p.beta_tester),
        },
      });
    }
    if (action === "generate_weekly_report") {
      const weekStart = getMondayOfWeek(
        typeof payload?.week_start_date === "string" ? payload.week_start_date : undefined
      );
      const weekEnd = addDaysUtc(weekStart, 6);
      const sendPush = Boolean(payload?.send_push ?? true);

      const [{ data: targetProfile }, { data: logs }, { data: weights }] = await Promise.all([
        admin.from("profiles").select("target_calories, macro_variance").eq("id", targetUserId).maybeSingle(),
        admin
          .from("daily_logs")
          .select("calories, protein, carbs, fats, logged_at")
          .eq("user_id", targetUserId)
          .gte("logged_at", `${weekStart}T00:00:00Z`)
          .lte("logged_at", `${weekEnd}T23:59:59Z`),
        admin
          .from("weight_logs")
          .select("weight_kg, logged_at")
          .eq("user_id", targetUserId)
          .gte("logged_at", `${weekStart}T00:00:00Z`)
          .lte("logged_at", `${weekEnd}T23:59:59Z`)
          .order("logged_at", { ascending: true }),
      ]);

      const dayBuckets = new Map<string, { calories: number; protein: number; carbs: number; fats: number; weight_kg: number | null }>();
      for (let i = 0; i < 7; i++) {
        dayBuckets.set(addDaysUtc(weekStart, i), { calories: 0, protein: 0, carbs: 0, fats: 0, weight_kg: null });
      }
      for (const l of logs || []) {
        const cur = dayBuckets.get(String(l.logged_at).slice(0, 10));
        if (cur) {
          cur.calories += Number(l.calories) || 0;
          cur.protein += Number(l.protein) || 0;
          cur.carbs += Number(l.carbs) || 0;
          cur.fats += Number(l.fats) || 0;
        }
      }
      for (const w of weights || []) {
        const cur = dayBuckets.get(String(w.logged_at).slice(0, 10));
        if (cur) cur.weight_kg = Number(w.weight_kg);
      }

      const dailySeries = Array.from(dayBuckets.entries()).map(([date, v]) => ({
        date, calories: Math.round(v.calories), protein: Math.round(v.protein),
        carbs: Math.round(v.carbs), fats: Math.round(v.fats), weight_kg: v.weight_kg,
      }));
      const loggedDays = dailySeries.filter((d) => d.calories > 0);
      const daysLogged = loggedDays.length;
      const avgCalories = daysLogged > 0 ? Math.round(loggedDays.reduce((s, d) => s + d.calories, 0) / daysLogged) : 0;
      const avgProtein = daysLogged > 0 ? Math.round(loggedDays.reduce((s, d) => s + d.protein, 0) / daysLogged) : 0;
      const targetCal = Number(targetProfile?.target_calories) || 2000;
      const variance = (Number(targetProfile?.macro_variance) || 20) / 100;
      const onTargetDays = loggedDays.filter((d) => Math.abs(d.calories - targetCal) / targetCal <= variance).length;
      const adherencePct = daysLogged > 0 ? Math.round((onTargetDays / daysLogged) * 100) : 0;

      const weightStartKg = weights && weights.length > 0 ? Number(weights[0].weight_kg) : null;
      const weightEndKg = weights && weights.length > 0 ? Number(weights[weights.length - 1].weight_kg) : null;
      const weightDeltaKg = weightStartKg !== null && weightEndKg !== null ? Math.round((weightEndKg - weightStartKg) * 100) / 100 : null;

      const { data: reportRow, error: upsertErr } = await admin
        .from("weekly_reports")
        .upsert({
          user_id: targetUserId, week_start_date: weekStart, avg_calories: avgCalories,
          avg_protein: avgProtein, avg_steps: 0, weight_start_kg: weightStartKg,
          weight_end_kg: weightEndKg, weight_delta_kg: weightDeltaKg, days_logged: daysLogged,
          adherence_pct: adherencePct, daily_series: dailySeries, updated_at: new Date().toISOString(),
        }, { onConflict: "user_id,week_start_date" })
        .select().single();

      if (upsertErr) return jsonResponse({ error: "Failed to save weekly report." }, 400);

      let pushResult: unknown = null;
      if (sendPush) {
        const { data: tokenRows } = await admin.from("push_tokens").select("token").eq("user_id", targetUserId);
        const tokens = (tokenRows || []).map((r: any) => String(r.token ?? ""));
        if (tokens.length > 0) {
          pushResult = await sendExpoPushMessages(tokens, "MacroStack", "Your weekly review is ready", {
            route: "/weekly-report", week_start_date: weekStart,
          });
        }
        await admin.from("notifications").insert({
          user_id: targetUserId, type: "weekly_report", title: "Weekly Review Ready",
          message: "Your weekly review is ready",
          action_payload: { route: "/weekly-report", week_start_date: weekStart }, is_read: false,
        });
      }

      await writeAuditLog("generate_weekly_report", targetUserId, { week_start_date: weekStart, send_push: sendPush });
      return jsonResponse({ success: true, target_user_id: targetUserId, week_start_date: weekStart, send_push: sendPush, report: reportRow, push: pushResult });
    }
    if (action === "send_test_push") {
      const title = typeof payload?.title === "string" && payload.title.trim() ? payload.title.trim() : "MacroStack";
      const message = typeof payload?.body === "string" && payload.body.trim() ? payload.body.trim() : "Test notification from MacroStack Ops";
      const route = typeof payload?.route === "string" && payload.route.trim() ? payload.route.trim() : "/weekly-report";

      const { data: tokenRows, error: tokErr } = await admin.from("push_tokens").select("token, platform").eq("user_id", targetUserId);
      if (tokErr) return jsonResponse({ error: "Failed to fetch push tokens." }, 400);

      const tokens = (tokenRows || []).map((r: any) => String(r.token ?? ""));
      const expoResponse = await sendExpoPushMessages(tokens, title, message, { route });
      await writeAuditLog("send_test_push", targetUserId, { route, token_count: tokens.length, expo_status: expoResponse.status });
      return jsonResponse({ success: expoResponse.ok, token_count: tokens.length, tokenCount: tokens.length, expo_response: expoResponse.tickets, expoResponse });
    }

    if (action === "set_user_tier") {
      const requestedTier = String(payload?.tier || "").toLowerCase();
      if (!["free", "standard", "pro", "athlete"].includes(requestedTier)) {
        return jsonResponse({ error: "tier must be one of: free, pro, athlete." }, 400);
      }
      const dbTier = requestedTier === "standard" ? "free" : requestedTier;
      const displayTier = dbTier;

      const { data: updated, error: tierErr } = await admin
        .from("profiles")
        .update({
          subscription_tier: dbTier,
          subscription_status: dbTier === "free" ? "inactive" : "active",
          is_pro: dbTier !== "free",
          trial_tier: null,
          trial_ends_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", targetUserId)
        .select("id, subscription_tier, subscription_status, is_pro")
        .single();

      if (tierErr) return jsonResponse({ error: "Failed to update user tier." }, 400);
      await writeAuditLog("set_user_tier", targetUserId, { requested_tier: requestedTier, subscription_tier: dbTier });
      return jsonResponse({ success: true, target_user_id: targetUserId, subscription_tier: dbTier, effective_tier: displayTier, profile: updated });
    }

    if (action === "trigger_monthly_review") {
      const monthRes = resolveMonthStartDate(payload?.month_start_date ?? payload?.monthStartDate);
      if (!monthRes.ok) return jsonResponse({ error: monthRes.error }, 400);
      const monthStartDate = monthRes.monthStart;

      const { data: rpcData, error: rpcErr } = await admin.rpc("compute_monthly_review_for_user", {
        p_user_id: targetUserId,
        p_month_start: monthStartDate,
      });

      if (rpcErr || !rpcData) {
        console.error("[admin-ops-trigger] compute_monthly_review_for_user failed:", rpcErr);
        return jsonResponse({ error: "Failed to compute monthly review." }, 500);
      }

      const unlocked = Boolean((rpcData as Record<string, unknown>).unlocked);
      const status = typeof (rpcData as Record<string, unknown>).status === "string"
        ? String((rpcData as Record<string, unknown>).status)
        : undefined;
      const releaseDate = typeof (rpcData as Record<string, unknown>).release_date === "string"
        ? String((rpcData as Record<string, unknown>).release_date)
        : undefined;
      const daysUntilRelease = typeof (rpcData as Record<string, unknown>).days_until_release === "number"
        ? Number((rpcData as Record<string, unknown>).days_until_release)
        : undefined;
      const daysLogged = Number((rpcData as Record<string, unknown>).days_logged ?? 0);
      const review = ((rpcData as Record<string, unknown>).review ?? null) as Record<string, unknown> | null;

      let notificationSent = false;
      if (unlocked && review) {
        const consistencyPct = Number(review.consistency_pct ?? 0);
        const onTrackDays = Number(review.on_track_days ?? 0);
        const monthLabel = formatUkMonthLabel(monthStartDate);
        const message = `Your ${monthLabel} statement is ready: ${consistencyPct}% Consistency with ${onTrackDays} On-Track Days across ${daysLogged} logged days.`;

        const { error: notifErr } = await admin.from("notifications").insert({
          user_id: targetUserId,
          type: "monthly_review",
          title: "Monthly MacroStack Review Ready",
          message,
          deep_link: `/monthly-review?month=${monthStartDate}`,
          action_payload: { route: "/monthly-review", month: monthStartDate },
          is_read: false,
        });
        notificationSent = !notifErr;
      }

      await writeAuditLog("trigger_monthly_review", targetUserId, {
        month_start_date: monthStartDate,
        unlocked,
        status,
        days_logged: daysLogged,
        notification_sent: notificationSent,
      });

      return jsonResponse({
        unlocked,
        status,
        release_date: releaseDate,
        days_until_release: daysUntilRelease,
        days_logged: daysLogged,
        month_start_date: monthStartDate,
        review,
        notification_sent: notificationSent,
      });
    }

    if (action === "clear_monthly_review_qa") {
      const monthRes = resolveMonthStartDate(payload?.month_start_date ?? payload?.monthStartDate);
      if (!monthRes.ok) return jsonResponse({ error: monthRes.error }, 400);
      const monthStartDate = monthRes.monthStart;

      const { data: targetProfile, error: profErr } = await admin
        .from("profiles")
        .select("id, beta_tester")
        .eq("id", targetUserId)
        .maybeSingle();

      if (profErr || !targetProfile) {
        return jsonResponse({ error: "Target user profile not found." }, 404);
      }
      if (targetProfile.beta_tester !== true) {
        return jsonResponse(
          { error: "Forbidden: QA data cleanup is restricted to beta tester accounts." },
          403
        );
      }

      const { data: deletedDaily } = await admin
        .from("daily_logs")
        .delete()
        .eq("user_id", targetUserId)
        .like("food_name", "[QA]%")
        .select("id");

      const qaWeightIdSet = new Set<string>(await deriveQaWeightIds(targetUserId, monthStartDate));
      const { data: auditRows } = await admin
        .from("admin_audit_logs")
        .select("details")
        .eq("action", "seed_monthly_review_qa")
        .eq("target_user_id", targetUserId);

      for (const row of auditRows ?? []) {
        const ids = (row as { details?: { qa_weight_log_ids?: unknown } })?.details?.qa_weight_log_ids;
        if (Array.isArray(ids)) {
          for (const id of ids) {
            if (typeof id === "string" && id.trim()) qaWeightIdSet.add(id.trim());
          }
        }
      }

      const qaWeightIds = Array.from(qaWeightIdSet);
      let clearedWeightLogs = 0;
      if (qaWeightIds.length > 0) {
        const { data: deletedWeights } = await admin
          .from("weight_logs")
          .delete()
          .eq("user_id", targetUserId)
          .in("id", qaWeightIds)
          .select("id");
        clearedWeightLogs = deletedWeights?.length ?? 0;
      }

      const { data: deletedReviews } = await admin
        .from("monthly_reviews")
        .delete()
        .eq("user_id", targetUserId)
        .eq("month_start_date", monthStartDate)
        .select("id");

      const { data: deletedNotifs } = await admin
        .from("notifications")
        .delete()
        .eq("user_id", targetUserId)
        .eq("type", "monthly_review")
        .or(`deep_link.eq./monthly-review?month=${monthStartDate},action_payload->>qa_seed.eq.true`)
        .select("id");

      const clearedDailyLogs = deletedDaily?.length ?? 0;
      const clearedReviews = deletedReviews?.length ?? 0;
      const clearedNotifications = deletedNotifs?.length ?? 0;

      await writeAuditLog("clear_monthly_review_qa", targetUserId, {
        month_start_date: monthStartDate,
        cleared_daily_logs: clearedDailyLogs,
        cleared_weight_logs: clearedWeightLogs,
        cleared_reviews: clearedReviews,
        cleared_notifications: clearedNotifications,
      });

      return jsonResponse({
        cleared_daily_logs: clearedDailyLogs,
        cleared_weight_logs: clearedWeightLogs,
        cleared_reviews: clearedReviews,
        cleared_notifications: clearedNotifications,
        month_start_date: monthStartDate,
      });
    }

    if (action === "seed_monthly_review_qa") {
      const monthRes = resolveMonthStartDate(payload?.month_start_date ?? payload?.monthStartDate);
      if (!monthRes.ok) return jsonResponse({ error: monthRes.error }, 400);
      const monthStartDate = monthRes.monthStart;

      const { data: targetProfile, error: profErr } = await admin
        .from("profiles")
        .select("id, beta_tester, target_calories, target_protein, weight")
        .eq("id", targetUserId)
        .maybeSingle();

      if (profErr || !targetProfile) {
        return jsonResponse({ error: "Target user profile not found." }, 404);
      }
      if (targetProfile.beta_tester !== true) {
        return jsonResponse(
          { error: "Forbidden: Synthetic QA seeding is restricted to beta tester accounts." },
          403
        );
      }

      await admin.from("daily_logs").delete().eq("user_id", targetUserId).like("food_name", "[QA]%");
      await admin
        .from("notifications")
        .delete()
        .eq("user_id", targetUserId)
        .eq("type", "monthly_review")
        .eq("deep_link", `/monthly-review?month=${monthStartDate}`);

      const targetCal = Math.max(1200, Number(targetProfile.target_calories) || 2000);
      const targetProt = Math.max(60, Number(targetProfile.target_protein) || 150);
      const monthPrefix = monthStartDate.slice(0, 7);

      const qaDailyRows: Array<Record<string, unknown>> = [];
      for (let day = 1; day <= 12; day++) {
        const dayStr = `${monthPrefix}-${String(day).padStart(2, "0")}`;
        const isOnTrackDay = day <= 9;
        const scale = isOnTrackDay ? 1.0 : day === 10 ? 0.62 : 1.38;
        const dayCal = Math.round(targetCal * scale);
        const dayProt = Math.round(targetProt * (isOnTrackDay ? 1.02 : 0.72));
        const bCal = Math.round(dayCal * 0.28);
        const lCal = Math.round(dayCal * 0.36);
        const dCal = Math.max(100, dayCal - bCal - lCal);
        const bProt = Math.round(dayProt * 0.26);
        const lProt = Math.round(dayProt * 0.38);
        const dProt = Math.max(10, dayProt - bProt - lProt);

        qaDailyRows.push(
          {
            user_id: targetUserId,
            meal_type: "Breakfast",
            food_name: "[QA] Porridge with Whey & Berries",
            calories: bCal,
            protein: bProt,
            carbs: Math.round((bCal * 0.52) / 4),
            fats: Math.round((bCal * 0.22) / 9),
            serving_size: 1,
            serving_unit: "serving",
            logged_at: `${dayStr}T08:30:00Z`,
          },
          {
            user_id: targetUserId,
            meal_type: "Lunch",
            food_name: "[QA] Chicken Breast, Rice & Greens",
            calories: lCal,
            protein: lProt,
            carbs: Math.round((lCal * 0.48) / 4),
            fats: Math.round((lCal * 0.2) / 9),
            serving_size: 1,
            serving_unit: "serving",
            logged_at: `${dayStr}T13:00:00Z`,
          },
          {
            user_id: targetUserId,
            meal_type: "Dinner",
            food_name: "[QA] Salmon, New Potatoes & Courgette",
            calories: dCal,
            protein: dProt,
            carbs: Math.round((dCal * 0.4) / 4),
            fats: Math.round((dCal * 0.32) / 9),
            serving_size: 1,
            serving_unit: "serving",
            logged_at: `${dayStr}T19:15:00Z`,
          }
        );

        if (day % 2 === 1) {
          qaDailyRows.push({
            user_id: targetUserId,
            meal_type: "Snack",
            food_name: "[QA] Greek Yoghurt & Almonds",
            calories: 180,
            protein: 18,
            carbs: 10,
            fats: 7,
            serving_size: 1,
            serving_unit: "serving",
            logged_at: `${dayStr}T16:00:00Z`,
          });
        }
      }
      const prevMonth1 = shiftCalendarMonth(monthStartDate, -1).slice(0, 7);
      const prevMonth2 = shiftCalendarMonth(monthStartDate, -2).slice(0, 7);
      qaDailyRows.push(
        {
          user_id: targetUserId,
          meal_type: "Lunch",
          food_name: "[QA] Prior Month Baseline Meal",
          calories: Math.round(targetCal * 0.35),
          protein: Math.round(targetProt * 0.35),
          carbs: 55,
          fats: 16,
          serving_size: 1,
          serving_unit: "serving",
          logged_at: `${prevMonth1}-10T12:30:00Z`,
        },
        {
          user_id: targetUserId,
          meal_type: "Lunch",
          food_name: "[QA] Starting Month Baseline Meal",
          calories: Math.round(targetCal * 0.35),
          protein: Math.round(targetProt * 0.35),
          carbs: 55,
          fats: 16,
          serving_size: 1,
          serving_unit: "serving",
          logged_at: `${prevMonth2}-10T12:30:00Z`,
        }
      );

      const { error: dlInsertErr } = await admin.from("daily_logs").insert(qaDailyRows);
      if (dlInsertErr) {
        console.error("[admin-ops-trigger] QA daily_logs insert failed:", dlInsertErr);
        return jsonResponse({ error: "Failed to seed QA daily logs." }, 500);
      }

      const qaWeightIds = await deriveQaWeightIds(targetUserId, monthStartDate);
      const baseWeight = Math.min(290, Math.max(35, Number(targetProfile.weight) || 80));
      const qaWeightRows = [
        { id: qaWeightIds[0], user_id: targetUserId, weight_kg: Number((baseWeight + 0.5).toFixed(2)), logged_at: `${monthPrefix}-01T08:00:00Z` },
        { id: qaWeightIds[1], user_id: targetUserId, weight_kg: Number((baseWeight + 0.2).toFixed(2)), logged_at: `${monthPrefix}-06T08:00:00Z` },
        { id: qaWeightIds[2], user_id: targetUserId, weight_kg: Number((baseWeight - 0.3).toFixed(2)), logged_at: `${monthPrefix}-12T08:00:00Z` },
        { id: qaWeightIds[3], user_id: targetUserId, weight_kg: Number((baseWeight + 1.4).toFixed(2)), logged_at: `${prevMonth2}-10T08:00:00Z` },
      ];

      const { error: wlUpsertErr } = await admin.from("weight_logs").upsert(qaWeightRows, { onConflict: "id" });
      if (wlUpsertErr) {
        console.error("[admin-ops-trigger] QA weight_logs upsert failed:", wlUpsertErr);
        return jsonResponse({ error: "Failed to seed QA weight logs." }, 500);
      }

      const { data: rpcData, error: rpcErr } = await admin.rpc("compute_monthly_review_for_user", {
        p_user_id: targetUserId,
        p_month_start: monthStartDate,
      });
      if (rpcErr || !rpcData) {
        console.error("[admin-ops-trigger] QA compute_monthly_review_for_user failed:", rpcErr);
        return jsonResponse({ error: "Failed to compute seeded monthly review." }, 500);
      }

      const unlocked = Boolean((rpcData as Record<string, unknown>).unlocked);
      const status = typeof (rpcData as Record<string, unknown>).status === "string"
        ? String((rpcData as Record<string, unknown>).status)
        : undefined;
      const releaseDate = typeof (rpcData as Record<string, unknown>).release_date === "string"
        ? String((rpcData as Record<string, unknown>).release_date)
        : undefined;
      const daysUntilRelease = typeof (rpcData as Record<string, unknown>).days_until_release === "number"
        ? Number((rpcData as Record<string, unknown>).days_until_release)
        : undefined;
      const daysLogged = Number((rpcData as Record<string, unknown>).days_logged ?? 0);
      const review = ((rpcData as Record<string, unknown>).review ?? null) as Record<string, unknown> | null;

      let notificationSent = false;
      if (unlocked && review) {
        const consistencyPct = Number(review.consistency_pct ?? 0);
        const onTrackDays = Number(review.on_track_days ?? 0);
        const monthLabel = formatUkMonthLabel(monthStartDate);
        const message = `Your ${monthLabel} statement is ready: ${consistencyPct}% Consistency with ${onTrackDays} On-Track Days across ${daysLogged} logged days.`;

        const { error: notifErr } = await admin.from("notifications").insert({
          user_id: targetUserId,
          type: "monthly_review",
          title: "Monthly MacroStack Review Ready",
          message,
          deep_link: `/monthly-review?month=${monthStartDate}`,
          action_payload: { route: "/monthly-review", month: monthStartDate, qa_seed: true },
          is_read: false,
        });
        notificationSent = !notifErr;
      }

      await writeAuditLog("seed_monthly_review_qa", targetUserId, {
        month_start_date: monthStartDate,
        seeded_daily_logs: qaDailyRows.length,
        seeded_weight_logs: qaWeightRows.length,
        qa_weight_log_ids: qaWeightIds,
        unlocked,
        status,
        days_logged: daysLogged,
        notification_sent: notificationSent,
      });

      return jsonResponse({
        unlocked,
        status,
        release_date: releaseDate,
        days_until_release: daysUntilRelease,
        days_logged: daysLogged,
        month_start_date: monthStartDate,
        seeded_daily_logs: qaDailyRows.length,
        seeded_weight_logs: qaWeightRows.length,
        review,
        notification_sent: notificationSent,
      });
    }

    return jsonResponse({ error: `Unsupported action: ${action}` }, 400);
  } catch (err: unknown) {
    console.error("[admin-ops-trigger] Unexpected error:", err);
    return jsonResponse({ error: "Internal server error." }, 500);
  }
});
