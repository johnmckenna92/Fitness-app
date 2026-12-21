import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";
import {
  escapeHtml,
  renderBrandedEmail,
  sendTransactionalEmail,
} from "../_shared/email.ts";

type AdminAction =
  | "get_overview"
  | "list_users"
  | "grant_trial"
  | "set_ban_status"
  | "toggle_system_ai"
  | "update_maintenance_config"
  | "get_usage_leaderboard"
  | "get_audit_logs"
  | "list_support_tickets"
  | "get_support_ticket_thread"
  | "reply_support_ticket"
  | "update_support_ticket_status"
  | "list_ideas"
  | "update_idea";

interface RequestBody {
  action?: AdminAction;
  payload?: Record<string, unknown>;
}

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

function utcTodayDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function utcDaysAgoDate(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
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
    const authHeader = req.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return jsonResponse({ error: "Missing Authorization header" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !serviceRoleKey) {
      console.error("[admin-actions] Missing Supabase service configuration");
      return jsonResponse({ error: "Server configuration error" }, 500);
    }

    const adminDb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const { data: { user: callerUser }, error: authError } = await adminDb.auth.getUser(token);
    if (authError || !callerUser) {
      return jsonResponse({ error: "Unauthorised: Invalid session token" }, 401);
    }

    if (Deno.env.get("REQUIRE_ADMIN_MFA") === "true") {
      const claims = decodeJwtPayload(token);
      if (claims?.aal !== "aal2") {
        return jsonResponse(
          { error: "Multi-factor authentication (AAL2) is required for administrative actions." },
          403
        );
      }
    }

    const { data: callerProfile, error: profileErr } = await adminDb
      .from("profiles")
      .select("id, is_super_admin, is_banned, full_name")
      .eq("id", callerUser.id)
      .maybeSingle();

    if (profileErr || callerProfile?.is_super_admin !== true || callerProfile?.is_banned === true) {
      return jsonResponse({ error: "Forbidden: Super-admin clearance required" }, 403);
    }

    let body: RequestBody;
    try {
      body = (await req.json()) as RequestBody;
    } catch {
      return jsonResponse({ error: "Invalid JSON request body" }, 400);
    }

    const action = body?.action;
    const payload = body?.payload ?? {};
    if (!action) return jsonResponse({ error: "Action is required" }, 400);

    const fetchAuthUserMap = async () => {
      const map = new Map<string, { email: string | null; last_sign_in_at: string | null }>();
      let page = 1;
      const perPage = 1000;
      while (true) {
        const { data, error } = await adminDb.auth.admin.listUsers({ page, perPage });
        if (error || !data?.users?.length) break;
        for (const u of data.users) {
          map.set(u.id, { email: u.email ?? null, last_sign_in_at: u.last_sign_in_at ?? null });
        }
        if (data.users.length < perPage) break;
        page += 1;
      }
      return map;
    };

    const writeAuditLog = async (
      auditAction: string,
      targetUserId: string | null,
      details: Record<string, unknown>
    ) => {
      const { error: auditErr } = await adminDb.from("admin_audit_logs").insert({
        admin_id: callerUser.id,
        action: auditAction,
        target_user_id: targetUserId,
        details,
      });
      if (auditErr) {
        console.error("[admin-actions] Audit log insert error:", auditErr.message);
        throw new Error("Failed to record audit log entry");
      }
    };

    if (action === "get_overview") {
      const today = utcTodayDate();
      const nowIso = new Date().toISOString();
      const [cfgRes, totalRes, trialsRes, bannedRes, usageRes] = await Promise.all([
        adminDb
          .from("system_config")
          .select("key, value, updated_at")
          .in("key", [
            "ai_enabled",
            "app_maintenance_lockout",
            "maintenance_notice_active",
            "maintenance_message",
            "maintenance_starts_at",
            "maintenance_ends_at",
          ]),
        adminDb.from("profiles").select("id", { count: "exact", head: true }),
        adminDb.from("profiles").select("id", { count: "exact", head: true }).not("trial_tier", "is", null).gt("trial_ends_at", nowIso),
        adminDb.from("profiles").select("id", { count: "exact", head: true }).eq("is_banned", true),
        adminDb.from("ai_usage_daily").select("count").eq("usage_date", today),
      ]);

      const cfgMap = new Map<string, { value: unknown; updated_at: string | null }>();
      for (const row of cfgRes.data ?? []) {
        cfgMap.set(row.key, { value: row.value, updated_at: row.updated_at ?? null });
      }

      const readBool = (key: string, fallback: boolean): boolean => {
        const entry = cfgMap.get(key);
        if (!entry || entry.value === undefined || entry.value === null) return fallback;
        return entry.value !== false && entry.value !== "false";
      };
      const readBoolTrueDefaultFalse = (key: string): boolean => {
        const entry = cfgMap.get(key);
        if (!entry) return false;
        return entry.value === true || entry.value === "true";
      };
      const readString = (key: string): string => {
        const entry = cfgMap.get(key);
        return typeof entry?.value === "string" ? entry.value : "";
      };
      const readNullableString = (key: string): string | null => {
        const entry = cfgMap.get(key);
        return typeof entry?.value === "string" && entry.value.trim().length > 0 ? entry.value : null;
      };

      const aiEnabled = readBool("ai_enabled", true);
      const todaysCalls = (usageRes.data ?? []).reduce((sum, row) => sum + (Number(row.count) || 0), 0);
      return jsonResponse({
        ai_enabled: aiEnabled,
        ai_updated_at: cfgMap.get("ai_enabled")?.updated_at ?? null,
        app_maintenance_lockout: readBoolTrueDefaultFalse("app_maintenance_lockout"),
        maintenance_notice_active: readBoolTrueDefaultFalse("maintenance_notice_active"),
        maintenance_message: readString("maintenance_message"),
        maintenance_starts_at: readNullableString("maintenance_starts_at"),
        maintenance_ends_at: readNullableString("maintenance_ends_at"),
        total_users: totalRes.count ?? 0,
        active_trials: trialsRes.count ?? 0,
        suspended_accounts: bannedRes.count ?? 0,
        todays_total_calls: todaysCalls,
      });
    }

    if (action === "list_users") {
      const search = String(payload.search ?? "").trim().toLowerCase();
      const filter = String(payload.filter ?? "all").toLowerCase();
      const page = Math.max(1, Number(payload.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(payload.page_size ?? 20)));
      const thirtyDaysAgo = utcDaysAgoDate(30);

      const [profilesRes, authMap, usageRes] = await Promise.all([
        adminDb
          .from("profiles")
          .select("id, full_name, role, subscription_tier, subscription_status, trial_tier, trial_ends_at, is_banned, banned_reason, is_super_admin, updated_at")
          .order("updated_at", { ascending: false, nullsFirst: false }),
        fetchAuthUserMap(),
        adminDb.from("ai_usage_daily").select("user_id, count").gte("usage_date", thirtyDaysAgo),
      ]);

      if (profilesRes.error) return jsonResponse({ error: "Failed to load user directory." }, 500);

      const usageMap = new Map<string, number>();
      for (const row of usageRes.data ?? []) {
        usageMap.set(row.user_id, (usageMap.get(row.user_id) ?? 0) + (Number(row.count) || 0));
      }

      const nowMs = Date.now();
      const merged = (profilesRes.data ?? []).map((p) => {
        const authInfo = authMap.get(p.id);
        const hasActiveTrial = Boolean(p.trial_tier && p.trial_ends_at && new Date(p.trial_ends_at).getTime() > nowMs);
        const rawTier = String(p.subscription_tier || "free").toLowerCase();
        const normalizedTier = rawTier === "standard" ? "free" : rawTier;
        const effectiveTier =
          p.role === "trainer"
            ? "trainer"
            : hasActiveTrial
              ? String(p.trial_tier)
              : normalizedTier === "pro" || normalizedTier === "athlete"
                ? normalizedTier
                : "free";

        return {
          id: p.id, email: authInfo?.email ?? null, full_name: p.full_name, role: p.role,
          subscription_tier: normalizedTier, effective_tier: effectiveTier, trial_tier: p.trial_tier,
          trial_ends_at: p.trial_ends_at, has_active_trial: hasActiveTrial,
          is_banned: Boolean(p.is_banned), banned_reason: p.banned_reason ?? null,
          is_super_admin: Boolean(p.is_super_admin),
          last_active_at: authInfo?.last_sign_in_at ?? p.updated_at ?? null,
          usage_30d: usageMap.get(p.id) ?? 0,
        };
      });

      const filtered = merged.filter((u) => {
        if (search) {
          const nameMatch = (u.full_name ?? "").toLowerCase().includes(search);
          const emailMatch = (u.email ?? "").toLowerCase().includes(search);
          if (!nameMatch && !emailMatch) return false;
        }
        if (filter === "all") return true;
        if (filter === "suspended") return u.is_banned;
        if (filter === "trial") return u.has_active_trial;
        if (filter === "trainer") return u.role === "trainer";
        if (filter === "pro") return u.effective_tier === "pro";
        if (filter === "athlete") return u.effective_tier === "athlete";
        if (filter === "free") return u.effective_tier === "free" && u.role !== "trainer";
        return true;
      });

      const total = filtered.length;
      const start = (page - 1) * pageSize;
      return jsonResponse({ users: filtered.slice(start, start + pageSize), total, page, page_size: pageSize });
    }

    if (action === "grant_trial") {
      const targetUserId = String(payload.target_user_id ?? "").trim();
      const mode = String(payload.mode ?? "grant");
      const tier = payload.tier ? String(payload.tier).toLowerCase() : null;
      const durationDays = Number(payload.duration_days ?? 7);

      if (!targetUserId) return jsonResponse({ error: "target_user_id is required" }, 400);

      if (mode === "revoke") {
        const { error: updErr } = await adminDb
          .from("profiles")
          .update({ trial_tier: null, trial_ends_at: null, updated_at: new Date().toISOString() })
          .eq("id", targetUserId);
        if (updErr) return jsonResponse({ error: "Failed to revoke trial." }, 500);
        await writeAuditLog("revoke_trial", targetUserId, { revoked: true });
        return jsonResponse({ success: true, trial_tier: null, trial_ends_at: null });
      }

      if (tier !== "pro" && tier !== "athlete") return jsonResponse({ error: "trial_tier must be 'pro' or 'athlete'" }, 400);
      if (![7, 30, 3650].includes(durationDays)) return jsonResponse({ error: "duration_days must be 7, 30, or 3650" }, 400);

      const endsAt = new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000).toISOString();
      const { error: updErr } = await adminDb
        .from("profiles")
        .update({ trial_tier: tier, trial_ends_at: endsAt, updated_at: new Date().toISOString() })
        .eq("id", targetUserId);
      if (updErr) return jsonResponse({ error: "Failed to grant trial." }, 500);

      await writeAuditLog("grant_trial", targetUserId, { trial_tier: tier, duration_days: durationDays, trial_ends_at: endsAt });
      return jsonResponse({ success: true, trial_tier: tier, trial_ends_at: endsAt });
    }

    if (action === "set_ban_status") {
      const targetUserId = String(payload.target_user_id ?? "").trim();
      const isBanned = Boolean(payload.is_banned);
      const reason = String(payload.banned_reason ?? "").trim();

      if (!targetUserId) return jsonResponse({ error: "target_user_id is required" }, 400);
      if (targetUserId === callerUser.id) return jsonResponse({ error: "Self-suspension is strictly prohibited." }, 400);

      if (isBanned) {
        if (!reason) return jsonResponse({ error: "A suspension reason is required." }, 400);
        const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
        const { count: recentBansCount, error: countErr } = await adminDb
          .from("admin_audit_logs")
          .select("id", { count: "exact", head: true })
          .eq("admin_id", callerUser.id)
          .eq("action", "ban_user")
          .gte("created_at", oneHourAgo);

        if (countErr) return jsonResponse({ error: "Failed to verify administrative rate limit." }, 500);
        if ((recentBansCount ?? 0) >= 5) {
          return jsonResponse({ error: "Safety guardrail triggered: maximum of 5 account suspensions per hour exceeded." }, 429);
        }
      }

      const { error: authBanErr } = await adminDb.auth.admin.updateUserById(targetUserId, {
        ban_duration: isBanned ? "876000h" : "none",
      });
      if (authBanErr) {
        console.error("[admin-actions] Failed to update auth ban_duration:", authBanErr.message);
        return jsonResponse({ error: "Failed to update authentication suspension status." }, 500);
      }

      const { error: updErr } = await adminDb
        .from("profiles")
        .update({ is_banned: isBanned, banned_reason: isBanned ? reason : null, updated_at: new Date().toISOString() })
        .eq("id", targetUserId);
      if (updErr) return jsonResponse({ error: "Failed to update suspension status." }, 500);

      await writeAuditLog(isBanned ? "ban_user" : "unban_user", targetUserId, {
        is_banned: isBanned, banned_reason: isBanned ? reason : null,
      });
      return jsonResponse({ success: true, is_banned: isBanned, banned_reason: isBanned ? reason : null });
    }

    if (action === "toggle_system_ai") {
      const enabled = Boolean(payload.enabled);
      const nowIso = new Date().toISOString();
      const { error: upsertErr } = await adminDb
        .from("system_config")
        .upsert({ key: "ai_enabled", value: enabled, updated_at: nowIso }, { onConflict: "key" });
      if (upsertErr) return jsonResponse({ error: "Failed to update system configuration." }, 500);
      await writeAuditLog("toggle_system_ai", null, { ai_enabled: enabled });
      return jsonResponse({ success: true, ai_enabled: enabled, updated_at: nowIso });
    }

    if (action === "update_maintenance_config") {
      const nowIso = new Date().toISOString();
      const parseOptionalIso = (raw: unknown, fieldName: string): { ok: true; value: string | null } | { ok: false; error: string } => {
        if (raw === null || raw === undefined || raw === "") return { ok: true, value: null };
        if (typeof raw !== "string") return { ok: false, error: `${fieldName} must be an ISO timestamp or null.` };
        const ms = Date.parse(raw);
        if (Number.isNaN(ms)) return { ok: false, error: `${fieldName} is not a valid date/time.` };
        return { ok: true, value: new Date(ms).toISOString() };
      };

      const aiEnabled = typeof payload.ai_enabled === "boolean" ? payload.ai_enabled : undefined;
      const lockout = typeof payload.app_maintenance_lockout === "boolean" ? payload.app_maintenance_lockout : undefined;
      const noticeActive = typeof payload.maintenance_notice_active === "boolean" ? payload.maintenance_notice_active : undefined;
      const rawMessage = typeof payload.maintenance_message === "string" ? payload.maintenance_message.trim() : undefined;

      if (rawMessage !== undefined && rawMessage.length > 280) {
        return jsonResponse({ error: "Maintenance notice message must be 280 characters or fewer." }, 400);
      }
      if (noticeActive === true && (!rawMessage || rawMessage.length === 0)) {
        return jsonResponse({ error: "Please enter a maintenance notice message before enabling the banner." }, 400);
      }

      const startsRes = "maintenance_starts_at" in payload
        ? parseOptionalIso(payload.maintenance_starts_at, "maintenance_starts_at")
        : { ok: true as const, value: undefined };
      if (!startsRes.ok) return jsonResponse({ error: startsRes.error }, 400);

      const endsRes = "maintenance_ends_at" in payload
        ? parseOptionalIso(payload.maintenance_ends_at, "maintenance_ends_at")
        : { ok: true as const, value: undefined };
      if (!endsRes.ok) return jsonResponse({ error: endsRes.error }, 400);

      if (startsRes.value && endsRes.value && Date.parse(endsRes.value) <= Date.parse(startsRes.value)) {
        return jsonResponse({ error: "Maintenance end time must be after start time." }, 400);
      }

      const rows: Array<{ key: string; value: unknown; updated_at: string }> = [];
      if (aiEnabled !== undefined) rows.push({ key: "ai_enabled", value: aiEnabled, updated_at: nowIso });
      if (lockout !== undefined) rows.push({ key: "app_maintenance_lockout", value: lockout, updated_at: nowIso });
      if (noticeActive !== undefined) rows.push({ key: "maintenance_notice_active", value: noticeActive, updated_at: nowIso });
      if (rawMessage !== undefined) rows.push({ key: "maintenance_message", value: rawMessage, updated_at: nowIso });
      if (startsRes.value !== undefined) rows.push({ key: "maintenance_starts_at", value: startsRes.value, updated_at: nowIso });
      if (endsRes.value !== undefined) rows.push({ key: "maintenance_ends_at", value: endsRes.value, updated_at: nowIso });

      if (rows.length === 0) {
        return jsonResponse({ error: "No maintenance fields provided to update." }, 400);
      }

      const { error: upsertErr } = await adminDb
        .from("system_config")
        .upsert(rows, { onConflict: "key" });
      if (upsertErr) return jsonResponse({ error: "Failed to update maintenance configuration." }, 500);

      const auditDetails: Record<string, unknown> = {};
      for (const r of rows) auditDetails[r.key] = r.value;
      await writeAuditLog("update_maintenance_config", null, auditDetails);

      return jsonResponse({
        success: true,
        ...auditDetails,
        updated_at: nowIso,
      });
    }

    if (action === "get_usage_leaderboard") {
      const period = String(payload.period ?? "daily") === "monthly" ? "monthly" : "daily";
      const sinceDate = period === "daily" ? utcTodayDate() : utcDaysAgoDate(30);

      const [usageRes, profilesRes, authMap] = await Promise.all([
        adminDb.from("ai_usage_daily").select("user_id, feature, count, usage_date").gte("usage_date", sinceDate),
        adminDb.from("profiles").select("id, full_name, role, subscription_tier, trial_tier, trial_ends_at, is_banned"),
        fetchAuthUserMap(),
      ]);
      if (usageRes.error) return jsonResponse({ error: "Failed to load usage leaderboard." }, 500);

      const profileMap = new Map((profilesRes.data ?? []).map((p) => [p.id, p]));
      const aggMap = new Map<string, { total_calls: number; by_feature: Record<string, number> }>();
      for (const row of usageRes.data ?? []) {
        const current = aggMap.get(row.user_id) ?? { total_calls: 0, by_feature: {} };
        const count = Number(row.count) || 0;
        current.total_calls += count;
        current.by_feature[row.feature] = (current.by_feature[row.feature] ?? 0) + count;
        aggMap.set(row.user_id, current);
      }

      const leaderboard = Array.from(aggMap.entries())
        .map(([userId, stats]) => {
          const prof = profileMap.get(userId);
          const authInfo = authMap.get(userId);
          return {
            user_id: userId, full_name: prof?.full_name ?? null, email: authInfo?.email ?? null,
            role: prof?.role ?? "client",
            subscription_tier: prof?.subscription_tier === "standard" ? "free" : (prof?.subscription_tier ?? "free"),
            is_banned: Boolean(prof?.is_banned), total_calls: stats.total_calls, by_feature: stats.by_feature,
          };
        })
        .sort((a, b) => b.total_calls - a.total_calls)
        .slice(0, 50);

      return jsonResponse({ period, leaderboard });
    }

    if (action === "get_audit_logs") {
      const [logsRes, profilesRes, authMap] = await Promise.all([
        adminDb.from("admin_audit_logs").select("id, admin_id, action, target_user_id, details, created_at").order("created_at", { ascending: false }).limit(50),
        adminDb.from("profiles").select("id, full_name"),
        fetchAuthUserMap(),
      ]);
      if (logsRes.error) return jsonResponse({ error: "Failed to load audit logs." }, 500);
      const nameMap = new Map((profilesRes.data ?? []).map((p) => [p.id, p.full_name]));

      const logs = (logsRes.data ?? []).map((row) => ({
        id: row.id, admin_id: row.admin_id, admin_name: nameMap.get(row.admin_id) ?? null,
        admin_email: authMap.get(row.admin_id)?.email ?? null, action: row.action,
        target_user_id: row.target_user_id,
        target_name: row.target_user_id ? nameMap.get(row.target_user_id) ?? null : null,
        target_email: row.target_user_id ? authMap.get(row.target_user_id)?.email ?? null : null,
        details: row.details ?? {}, created_at: row.created_at,
      }));
      return jsonResponse({ logs });
    }

    if (action === "list_support_tickets") {
      const statusFilter = String(payload.status ?? "all").trim().toLowerCase();
      const [ticketsRes, profilesRes, authMap] = await Promise.all([
        adminDb
          .from("support_tickets")
          .select("id, user_id, subject, message, ai_reply, status, created_at, updated_at")
          .order("updated_at", { ascending: false, nullsFirst: false })
          .limit(100),
        adminDb.from("profiles").select("id, full_name, role"),
        fetchAuthUserMap(),
      ]);

      if (ticketsRes.error) return jsonResponse({ error: "Failed to load support tickets." }, 500);
      const profileMap = new Map((profilesRes.data ?? []).map((p) => [p.id, p]));

      const tickets = (ticketsRes.data ?? [])
        .map((t) => {
          const prof = profileMap.get(t.user_id);
          const authInfo = authMap.get(t.user_id);
          return {
            ...t,
            user_name: prof?.full_name ?? null,
            user_email: authInfo?.email ?? null,
            user_role: prof?.role ?? "client",
          };
        })
        .filter((t) => statusFilter === "all" || t.status === statusFilter);

      return jsonResponse({ tickets });
    }

    if (action === "get_support_ticket_thread") {
      const ticketId = String(payload.ticket_id ?? "").trim();
      if (!ticketId) return jsonResponse({ error: "ticket_id is required" }, 400);

      const { data: messages, error: msgErr } = await adminDb
        .from("support_ticket_messages")
        .select("id, ticket_id, sender_id, sender_role, body, created_at")
        .eq("ticket_id", ticketId)
        .order("created_at", { ascending: true });

      if (msgErr) return jsonResponse({ error: "Failed to load ticket messages." }, 500);
      return jsonResponse({ messages: messages ?? [] });
    }

    if (action === "reply_support_ticket") {
      const ticketId = String(payload.ticket_id ?? "").trim();
      const bodyText = String(payload.body ?? "").trim();
      const nextStatus = String(payload.status ?? "replied").trim();
      if (!ticketId) return jsonResponse({ error: "ticket_id is required" }, 400);
      if (!bodyText || bodyText.length > 2000) {
        return jsonResponse({ error: "Reply must be between 1 and 2,000 characters." }, 400);
      }
      if (!["open", "replied", "resolved"].includes(nextStatus)) {
        return jsonResponse({ error: "Invalid ticket status." }, 400);
      }

      const { data: ticket, error: ticketErr } = await adminDb
        .from("support_tickets")
        .select("id, user_id, subject")
        .eq("id", ticketId)
        .maybeSingle();

      if (ticketErr || !ticket) return jsonResponse({ error: "Support ticket not found." }, 404);

      const nowIso = new Date().toISOString();
      const { data: insertedMsg, error: msgErr } = await adminDb
        .from("support_ticket_messages")
        .insert({
          ticket_id: ticketId,
          sender_id: callerUser.id,
          sender_role: "admin",
          body: bodyText,
        })
        .select("*")
        .single();

      if (msgErr || !insertedMsg) {
        return jsonResponse({ error: "Failed to post support reply." }, 500);
      }

      const { error: updErr } = await adminDb
        .from("support_tickets")
        .update({ status: nextStatus, updated_at: nowIso })
        .eq("id", ticketId);
      if (updErr) return jsonResponse({ error: "Failed to update ticket status." }, 500);

      // In-app notification for ticket creator (clean hook point for Pass G email alert)
      await adminDb
        .from("notifications")
        .insert({
          user_id: ticket.user_id,
          type: "support_reply",
          title: `Support Reply: ${String(ticket.subject || "Your Enquiry").slice(0, 80)}`,
          message: bodyText.slice(0, 180),
          deep_link: "/(tabs)/profile/help-support",
          action_payload: { ticket_id: ticketId, route: "/(tabs)/profile/help-support" },
          is_read: false,
        })
        .then(() => {}, (e) => console.warn("[admin-actions] Support notification skipped:", e));

      // Non-blocking branded email alert (privacy-safe: escaped subject + portal link only)
      try {
        const { data: ticketUserData } = await adminDb.auth.admin.getUserById(ticket.user_id);
        const recipientEmail = ticketUserData?.user?.email;
        if (recipientEmail) {
          const safeSubjectTitle = String(ticket.subject || "Your Enquiry").slice(0, 80);
          const { html, text } = renderBrandedEmail({
            preheader: "You have a new reply from MacroStack Support.",
            heading: "New reply to your support enquiry",
            bodyHtml: `
              <p style="margin:0 0 12px 0;">Hello,</p>
              <p style="margin:0 0 12px 0;">
                Our team has replied to your support enquiry: <strong>${escapeHtml(safeSubjectTitle)}</strong>.
              </p>
              <p style="margin:0;">
                Open the Support page in MacroStack to read the full reply and respond if needed.
              </p>
            `,
            ctaLabel: "View Support Thread",
            ctaUrl: "https://macrostack.co.uk/support",
            footerNote: "MacroStack Support · Replies are handled securely inside your account.",
          });

          await sendTransactionalEmail({
            to: recipientEmail,
            from: "MacroStack Support <support@macrostack.co.uk>",
            replyTo: "support@macrostack.co.uk",
            subject: `Support Reply: ${safeSubjectTitle}`,
            html,
            text,
          });
        }
      } catch (emailErr) {
        console.warn("[admin-actions] Support reply email alert skipped:", emailErr);
      }

      await writeAuditLog("reply_support_ticket", ticket.user_id, {
        ticket_id: ticketId,
        status: nextStatus,
      });

      return jsonResponse({ message: insertedMsg, status: nextStatus });
    }

    if (action === "update_support_ticket_status") {
      const ticketId = String(payload.ticket_id ?? "").trim();
      const nextStatus = String(payload.status ?? "").trim();
      if (!ticketId) return jsonResponse({ error: "ticket_id is required" }, 400);
      if (!["open", "replied", "resolved"].includes(nextStatus)) {
        return jsonResponse({ error: "Invalid ticket status." }, 400);
      }

      const { data: updated, error: updErr } = await adminDb
        .from("support_tickets")
        .update({ status: nextStatus, updated_at: new Date().toISOString() })
        .eq("id", ticketId)
        .select("id, user_id, status")
        .maybeSingle();

      if (updErr || !updated) return jsonResponse({ error: "Failed to update ticket status." }, 500);

      await writeAuditLog("update_support_ticket_status", updated.user_id, {
        ticket_id: ticketId,
        status: nextStatus,
      });

      return jsonResponse({ success: true, status: nextStatus });
    }

    if (action === "list_ideas") {
      const [ideasRes, profilesRes] = await Promise.all([
        adminDb
          .from("ideas_hub")
          .select("id, user_id, title, description, category, upvotes_count, status, admin_note, show_submitter_credit, submitter_first_name, reward_granted_at, reward_note, created_at, updated_at")
          .order("upvotes_count", { ascending: false }),
        adminDb.from("profiles").select("id, full_name, role"),
      ]);

      if (ideasRes.error) return jsonResponse({ error: "Failed to load ideas." }, 500);
      const profileMap = new Map((profilesRes.data ?? []).map((p) => [p.id, p]));

      const ideas = (ideasRes.data ?? []).map((idea) => {
        const prof = profileMap.get(idea.user_id);
        return {
          ...idea,
          submitter_name: prof?.full_name ?? null,
          submitter_role: prof?.role ?? "client",
        };
      });

      return jsonResponse({ ideas });
    }

    if (action === "update_idea") {
      const ideaId = String(payload.idea_id ?? "").trim();
      if (!ideaId) return jsonResponse({ error: "idea_id is required" }, 400);

      const { data: existingIdea, error: fetchErr } = await adminDb
        .from("ideas_hub")
        .select("id, user_id, status, show_submitter_credit, submitter_first_name, reward_granted_at")
        .eq("id", ideaId)
        .maybeSingle();

      if (fetchErr || !existingIdea) return jsonResponse({ error: "Idea not found." }, 404);

      const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };

      if (typeof payload.status === "string") {
        const status = payload.status.trim();
        if (!["submitted", "under_review", "planned", "in_progress", "shipped", "completed", "declined"].includes(status)) {
          return jsonResponse({ error: "Invalid roadmap status." }, 400);
        }
        updates.status = status;
      }

      if ("admin_note" in payload) {
        const note = typeof payload.admin_note === "string" ? payload.admin_note.trim() : "";
        if (note.length > 500) return jsonResponse({ error: "Admin note must be 500 characters or fewer." }, 400);
        updates.admin_note = note || null;
      }

      if (typeof payload.show_submitter_credit === "boolean") {
        updates.show_submitter_credit = payload.show_submitter_credit;
        if (payload.show_submitter_credit) {
          const { data: subProf } = await adminDb
            .from("profiles")
            .select("full_name")
            .eq("id", existingIdea.user_id)
            .maybeSingle();
          const firstName = String(subProf?.full_name || "").trim().split(/\s+/)[0] || null;
          updates.submitter_first_name = firstName ? firstName.slice(0, 60) : null;
        } else {
          updates.submitter_first_name = null;
        }
      }

      if (typeof payload.grant_contributor_badge === "boolean") {
        updates.reward_granted_at = payload.grant_contributor_badge
          ? existingIdea.reward_granted_at || new Date().toISOString()
          : null;
      }

      if ("reward_note" in payload) {
        const rNote = typeof payload.reward_note === "string" ? payload.reward_note.trim() : "";
        if (rNote.length > 200) return jsonResponse({ error: "Reward note must be 200 characters or fewer." }, 400);
        updates.reward_note = rNote || null;
      }

      const { data: updatedIdea, error: updErr } = await adminDb
        .from("ideas_hub")
        .update(updates)
        .eq("id", ideaId)
        .select("*")
        .single();

      if (updErr || !updatedIdea) return jsonResponse({ error: "Failed to update idea." }, 500);

      await writeAuditLog("update_idea", existingIdea.user_id, {
        idea_id: ideaId,
        status: updatedIdea.status,
        show_submitter_credit: updatedIdea.show_submitter_credit,
        reward_granted: Boolean(updatedIdea.reward_granted_at),
      });

      return jsonResponse({ idea: updatedIdea });
    }

    return jsonResponse({ error: `Unsupported action: ${action}` }, 400);
  } catch (err: unknown) {
    console.error("[admin-actions] Unexpected error:", err);
    return jsonResponse({ error: "Internal server error" }, 500);
  }
});
