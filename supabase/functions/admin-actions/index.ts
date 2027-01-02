import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";
import {
  escapeHtml,
  renderBrandedEmail,
  sendAdminSecurityAlertEmail,
  sendTransactionalEmail,
} from "../_shared/email.ts";

type AdminAction =
  | "get_overview"
  | "list_users"
  | "list_trainers_grouped"
  | "list_trainer_clients"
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

    if (Deno.env.get("REQUIRE_ADMIN_MFA") !== "false") {
      const claims = decodeJwtPayload(token);
      if (claims?.aal !== "aal2") {
        return jsonResponse(
          { error: "Multi-factor authentication (AAL2) is required for administrative actions." },
          403
        );
      }
    } else {
      console.warn("[admin-actions] REQUIRE_ADMIN_MFA is explicitly set to 'false'; AAL2 enforcement disabled.");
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

    const fetchEmailMapForIds = async (userIds: string[]) => {
      const uniqueIds = Array.from(new Set(userIds.filter((id) => typeof id === "string" && id.trim().length > 0)));
      const map = new Map<string, string | null>();
      if (uniqueIds.length === 0) return map;
      const { data, error } = await adminDb.rpc("admin_get_user_emails", { p_user_ids: uniqueIds });
      if (!error && Array.isArray(data)) {
        for (const row of data as Array<{ user_id?: string; email?: string | null }>) {
          if (row.user_id) map.set(row.user_id, row.email ?? null);
        }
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
      const search = String(payload.search ?? "").trim();
      const filter = String(payload.filter ?? "all").toLowerCase();
      const page = Math.max(1, Number(payload.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(payload.page_size ?? 25)));

      const { data: rpcData, error: rpcErr } = await adminDb.rpc("admin_list_users_paginated", {
        p_search: search,
        p_filter: filter,
        p_page: page,
        p_page_size: pageSize,
      });

      if (rpcErr || !rpcData) {
        console.error("[admin-actions] admin_list_users_paginated error:", rpcErr?.message);
        return jsonResponse({ error: "Failed to load user directory." }, 500);
      }

      const result = rpcData as {
        rows?: unknown[];
        total_count?: number;
        page?: number;
        page_size?: number;
        summary_counts?: Record<string, number>;
      };

      return jsonResponse({
        users: Array.isArray(result.rows) ? result.rows : [],
        total: Number(result.total_count ?? 0),
        page: Number(result.page ?? page),
        page_size: Number(result.page_size ?? pageSize),
        summary_counts: result.summary_counts ?? null,
      });
    }

    if (action === "list_trainers_grouped") {
      const search = String(payload.search ?? "").trim();
      const page = Math.max(1, Number(payload.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(payload.page_size ?? 25)));

      const { data: rpcData, error: rpcErr } = await adminDb.rpc("admin_list_trainers_paginated", {
        p_search: search,
        p_page: page,
        p_page_size: pageSize,
      });

      if (rpcErr || !rpcData) {
        console.error("[admin-actions] admin_list_trainers_paginated error:", rpcErr?.message);
        return jsonResponse({ error: "Failed to load trainers directory." }, 500);
      }

      const result = rpcData as {
        rows?: unknown[];
        total_count?: number;
        page?: number;
        page_size?: number;
      };

      return jsonResponse({
        trainers: Array.isArray(result.rows) ? result.rows : [],
        total: Number(result.total_count ?? 0),
        page: Number(result.page ?? page),
        page_size: Number(result.page_size ?? pageSize),
      });
    }

    if (action === "list_trainer_clients") {
      const trainerId = String(payload.trainer_id ?? "").trim();
      if (!trainerId) return jsonResponse({ error: "trainer_id is required" }, 400);
      const search = String(payload.search ?? "").trim();
      const page = Math.max(1, Number(payload.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(payload.page_size ?? 25)));

      const { data: rpcData, error: rpcErr } = await adminDb.rpc("admin_list_trainer_clients", {
        p_trainer_id: trainerId,
        p_search: search,
        p_page: page,
        p_page_size: pageSize,
      });

      if (rpcErr || !rpcData) {
        console.error("[admin-actions] admin_list_trainer_clients error:", rpcErr?.message);
        return jsonResponse({ error: "Failed to load trainer clients." }, 500);
      }

      const result = rpcData as {
        rows?: unknown[];
        total_count?: number;
        page?: number;
        page_size?: number;
      };

      return jsonResponse({
        clients: Array.isArray(result.rows) ? result.rows : [],
        total: Number(result.total_count ?? 0),
        page: Number(result.page ?? page),
        page_size: Number(result.page_size ?? pageSize),
      });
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

      if (tier !== "pro") return jsonResponse({ error: "trial_tier must be 'pro'" }, 400);
      if (![7, 30, 3650].includes(durationDays)) return jsonResponse({ error: "duration_days must be 7, 30, or 3650" }, 400);

      const { data: targetProf, error: targetProfErr } = await adminDb
        .from("profiles")
        .select("id, role, is_super_admin, trainer_id, client_state, subscription_tier, is_pro")
        .eq("id", targetUserId)
        .maybeSingle();

      if (targetProfErr) return jsonResponse({ error: "Failed to verify target account." }, 503);
      if (!targetProf) return jsonResponse({ error: "Target account not found." }, 404);
      if (targetProf.is_super_admin === true) {
        return jsonResponse({ error: "Super-admin accounts cannot be granted standalone Pro trials." }, 400);
      }
      if (targetProf.role === "trainer") {
        return jsonResponse({ error: "Trainer accounts cannot be granted standalone Pro trials." }, 400);
      }
      if (targetProf.trainer_id && targetProf.client_state !== "deactivated") {
        return jsonResponse({ error: "Coach-linked clients cannot be granted standalone Pro trials." }, 400);
      }
      const existingTier = String(targetProf.subscription_tier || "free").toLowerCase();
      if (targetProf.is_pro === true || existingTier === "pro" || existingTier === "athlete") {
        return jsonResponse({ error: "User already has an active paid Pro plan." }, 409);
      }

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

      const { data: targetProfile, error: targetErr } = await adminDb
        .from("profiles")
        .select("id, is_super_admin")
        .eq("id", targetUserId)
        .maybeSingle();

      if (targetErr) return jsonResponse({ error: "Failed to verify target account." }, 503);
      if (!targetProfile) return jsonResponse({ error: "Target account not found." }, 404);
      if (targetProfile.is_super_admin === true) {
        return jsonResponse({ error: "Super-admin accounts cannot be suspended." }, 403);
      }

      if (isBanned) {
        if (!reason) return jsonResponse({ error: "A suspension reason is required." }, 400);
        const { data: banLimitRes, error: limitErr } = await adminDb.rpc(
          "check_and_increment_admin_ban_limits",
          { p_admin_id: callerUser.id }
        );

        if (limitErr) {
          console.error("[admin-actions] Ban rate limit RPC error:", limitErr.message);
          return jsonResponse({ error: "Failed to verify administrative rate limit." }, 503);
        }
        const limitObj = (banLimitRes ?? {}) as { allowed?: boolean; window?: string; limit?: number };
        if (limitObj.allowed !== true) {
          const msg =
            limitObj.window === "24h"
              ? "Safety guardrail triggered: maximum of 3 account suspensions per 24 hours exceeded."
              : "Safety guardrail triggered: maximum of 1 account suspension per hour exceeded.";
          return jsonResponse({ error: msg }, 429);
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

      if (isBanned) {
        void sendAdminSecurityAlertEmail({
          actionLabel: "Account Suspended",
          actorAdminId: callerUser.id,
          summaryLines: [
            `Target User ID: ${targetUserId}`,
            `Reason: ${reason.slice(0, 160)}`,
          ],
        }).catch(() => {});
      }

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

      let previousLockout: boolean | null = null;
      if (lockout !== undefined) {
        const { data: prevCfg } = await adminDb
          .from("system_config")
          .select("value")
          .eq("key", "app_maintenance_lockout")
          .maybeSingle();
        previousLockout = prevCfg?.value === true || prevCfg?.value === "true";
      }

      const { error: upsertErr } = await adminDb
        .from("system_config")
        .upsert(rows, { onConflict: "key" });
      if (upsertErr) return jsonResponse({ error: "Failed to update maintenance configuration." }, 500);

      const auditDetails: Record<string, unknown> = {};
      for (const r of rows) auditDetails[r.key] = r.value;
      await writeAuditLog("update_maintenance_config", null, auditDetails);

      if (lockout !== undefined && previousLockout !== null && lockout !== previousLockout) {
        void sendAdminSecurityAlertEmail({
          actionLabel: lockout ? "Full App Lockout Enabled" : "Full App Lockout Disabled",
          actorAdminId: callerUser.id,
          summaryLines: [
            `app_maintenance_lockout: ${String(previousLockout)} -> ${String(lockout)}`,
          ],
        }).catch(() => {});
      }

      return jsonResponse({
        success: true,
        ...auditDetails,
        updated_at: nowIso,
      });
    }

    if (action === "get_usage_leaderboard") {
      const period = String(payload.period ?? "daily") === "monthly" ? "monthly" : "daily";
      const sinceDate = period === "daily" ? utcTodayDate() : utcDaysAgoDate(30);

      const { data: usageRows, error: usageErr } = await adminDb
        .from("ai_usage_daily")
        .select("user_id, feature, count, usage_date")
        .gte("usage_date", sinceDate);
      if (usageErr) return jsonResponse({ error: "Failed to load usage leaderboard." }, 500);

      const aggMap = new Map<string, { total_calls: number; by_feature: Record<string, number> }>();
      for (const row of usageRows ?? []) {
        const current = aggMap.get(row.user_id) ?? { total_calls: 0, by_feature: {} };
        const count = Number(row.count) || 0;
        current.total_calls += count;
        current.by_feature[row.feature] = (current.by_feature[row.feature] ?? 0) + count;
        aggMap.set(row.user_id, current);
      }

      const topEntries = Array.from(aggMap.entries())
        .sort((a, b) => b[1].total_calls - a[1].total_calls)
        .slice(0, 50);
      const topIds = topEntries.map(([uid]) => uid);

      const [profilesRes, emailMap] = await Promise.all([
        topIds.length > 0
          ? adminDb
              .from("profiles")
              .select("id, full_name, role, subscription_tier, trial_tier, trial_ends_at, is_banned, trainer_id, client_state, is_super_admin")
              .in("id", topIds)
          : Promise.resolve({ data: [] as any[], error: null }),
        fetchEmailMapForIds(topIds),
      ]);

      const profileMap = new Map((profilesRes.data ?? []).map((p) => [p.id, p]));
      const leaderboard = topEntries.map(([userId, stats]) => {
        const prof = profileMap.get(userId);
        return {
          user_id: userId,
          full_name: prof?.full_name ?? null,
          email: emailMap.get(userId) ?? null,
          role: prof?.role ?? "client",
          subscription_tier: prof?.subscription_tier === "standard" ? "free" : (prof?.subscription_tier ?? "free"),
          is_banned: Boolean(prof?.is_banned),
          trainer_id: prof?.trainer_id ?? null,
          client_state: prof?.client_state ?? null,
          is_super_admin: Boolean(prof?.is_super_admin),
          total_calls: stats.total_calls,
          by_feature: stats.by_feature,
        };
      });

      return jsonResponse({ period, leaderboard });
    }

    if (action === "get_audit_logs") {
      const { data: logsRows, error: logsErr } = await adminDb
        .from("admin_audit_logs")
        .select("id, admin_id, action, target_user_id, details, created_at")
        .order("created_at", { ascending: false })
        .limit(50);
      if (logsErr) return jsonResponse({ error: "Failed to load audit logs." }, 500);

      const referencedIds = Array.from(
        new Set(
          (logsRows ?? [])
            .flatMap((r) => [r.admin_id, r.target_user_id])
            .filter((id): id is string => typeof id === "string" && id.length > 0)
        )
      );

      const [profilesRes, emailMap] = await Promise.all([
        referencedIds.length > 0
          ? adminDb.from("profiles").select("id, full_name").in("id", referencedIds)
          : Promise.resolve({ data: [] as any[], error: null }),
        fetchEmailMapForIds(referencedIds),
      ]);
      const nameMap = new Map((profilesRes.data ?? []).map((p) => [p.id, p.full_name]));

      const logs = (logsRows ?? []).map((row) => ({
        id: row.id,
        admin_id: row.admin_id,
        admin_name: nameMap.get(row.admin_id) ?? null,
        admin_email: emailMap.get(row.admin_id) ?? null,
        action: row.action,
        target_user_id: row.target_user_id,
        target_name: row.target_user_id ? nameMap.get(row.target_user_id) ?? null : null,
        target_email: row.target_user_id ? emailMap.get(row.target_user_id) ?? null : null,
        details: row.details ?? {},
        created_at: row.created_at,
      }));
      return jsonResponse({ logs });
    }

    if (action === "list_support_tickets") {
      const statusFilter = String(payload.status ?? "all").trim().toLowerCase();
      let ticketQuery = adminDb
        .from("support_tickets")
        .select("id, user_id, subject, message, ai_reply, status, created_at, updated_at")
        .order("updated_at", { ascending: false, nullsFirst: false })
        .limit(100);
      if (statusFilter !== "all") {
        ticketQuery = ticketQuery.eq("status", statusFilter);
      }

      const { data: ticketRows, error: ticketsErr } = await ticketQuery;
      if (ticketsErr) return jsonResponse({ error: "Failed to load support tickets." }, 500);

      const referencedIds = Array.from(
        new Set((ticketRows ?? []).map((t) => t.user_id).filter((id): id is string => Boolean(id)))
      );
      const [profilesRes, emailMap] = await Promise.all([
        referencedIds.length > 0
          ? adminDb.from("profiles").select("id, full_name, role").in("id", referencedIds)
          : Promise.resolve({ data: [] as any[], error: null }),
        fetchEmailMapForIds(referencedIds),
      ]);
      const profileMap = new Map((profilesRes.data ?? []).map((p) => [p.id, p]));

      const tickets = (ticketRows ?? []).map((t) => {
        const prof = profileMap.get(t.user_id);
        return {
          ...t,
          user_name: prof?.full_name ?? null,
          user_email: emailMap.get(t.user_id) ?? null,
          user_role: prof?.role ?? "client",
        };
      });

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
      const { data: ideasRows, error: ideasErr } = await adminDb
        .from("ideas_hub")
        .select("id, user_id, title, description, category, upvotes_count, status, admin_note, show_submitter_credit, submitter_first_name, reward_granted_at, reward_note, created_at, updated_at")
        .order("upvotes_count", { ascending: false })
        .limit(200);

      if (ideasErr) return jsonResponse({ error: "Failed to load ideas." }, 500);
      const referencedIds = Array.from(
        new Set((ideasRows ?? []).map((i) => i.user_id).filter((id): id is string => Boolean(id)))
      );
      const { data: profRows } =
        referencedIds.length > 0
          ? await adminDb.from("profiles").select("id, full_name, role").in("id", referencedIds)
          : { data: [] as any[] };
      const profileMap = new Map((profRows ?? []).map((p) => [p.id, p]));

      const ideas = (ideasRows ?? []).map((idea) => {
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
