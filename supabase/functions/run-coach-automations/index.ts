import { createClient } from "jsr:@supabase/supabase-js@^2";
import { renderBrandedEmail, sendTransactionalEmail } from "../_shared/email.ts";
import { isNudgeTemplateId, NUDGE_TEMPLATES } from "../_shared/nudgeTemplates.ts";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const viewA = new Uint8Array(hashA);
  const viewB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < viewA.length; i++) diff |= viewA[i] ^ viewB[i];
  return diff === 0;
}

function getUkClock(now: Date): { ukDate: string; ukHour: number; ukDow: number; ukIsoWeek: string } {
  const ukDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);

  const hourStr = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    hour12: false,
  }).format(now);
  const ukHour = Number.parseInt(hourStr, 10) % 24;

  const dt = new Date(`${ukDate}T12:00:00Z`);
  const ukDow = dt.getUTCDay(); // 0=Sun..6=Sat

  // ISO week calculation on UTC noon of UK date
  const temp = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
  const dayNum = temp.getUTCDay() || 7;
  temp.setUTCDate(temp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(temp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((temp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  const ukIsoWeek = `${temp.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;

  return { ukDate, ukHour, ukDow, ukIsoWeek };
}

function shiftDate(dateStr: string, deltaDays: number): string {
  const dt = new Date(`${dateStr}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function advanceDueDatePastToday(dueDateStr: string, cadenceWeeks: number, ukDate: string): string {
  const stepDays = Math.max(1, cadenceWeeks) * 7;
  let next = shiftDate(dueDateStr, stepDays);
  while (next <= ukDate) {
    next = shiftDate(next, stepDays);
  }
  return next;
}

interface CheckInScheduleRow {
  id: string;
  trainer_id: string;
  client_id: string;
  request_type: "progress_photos" | "body_measurements";
  cadence_weeks: number;
  day_of_week: number;
  measurement_sites: string[];
  note: string | null;
  next_due_date: string;
}

interface RuleRow {
  trainer_id: string;
  auto_nudge_logging_dropoff: boolean;
  auto_nudge_overdue_checkin: boolean;
  auto_nudge_protein_miss: boolean;
  auto_nudge_consistency_streak: boolean;
  auto_nudge_new_gym_pb: boolean;
  digest_email_enabled: boolean;
  digest_day_of_week: number;
  digest_slot: string;
  midweek_dropoff_email_enabled: boolean;
  checkin_ready_batch_email_enabled: boolean;
}


async function claimLog(
  adminDb: ReturnType<typeof createClient>,
  trainerId: string,
  clientId: string | null,
  ruleKey: string,
  channel: "auto_nudge" | "digest_email" | "recurring_checkin",
  templateId: string | null,
  dedupeKey: string
): Promise<string | null> {
  const { data, error } = await adminDb
    .from("trainer_automation_logs")
    .insert({
      trainer_id: trainerId,
      client_id: clientId,
      rule_key: ruleKey,
      channel,
      template_id: templateId,
      dedupe_key: dedupeKey,
      status: "pending",
    })
    .select("id")
    .single();

  if (error || !data?.id) return null;
  return String(data.id);
}

async function finishLog(
  adminDb: ReturnType<typeof createClient>,
  logId: string,
  status: "sent" | "skipped_rate_limit" | "skipped_no_token" | "failed",
  releaseDedupe = false
): Promise<void> {
  await adminDb
    .from("trainer_automation_logs")
    .update({
      status,
      ...(releaseDedupe ? { dedupe_key: null } : {}),
    })
    .eq("id", logId);
}

async function processRecurringCheckInSchedules(
  adminDb: ReturnType<typeof createClient>,
  ukDate: string
): Promise<number> {
  const { data: dueSchedules } = await adminDb
    .from("coach_checkin_schedules")
    .select("*")
    .eq("is_active", true)
    .lte("next_due_date", ukDate);

  if (!dueSchedules || dueSchedules.length === 0) return 0;

  const licenceCache = new Map<string, boolean>();
  const expoHeaders: Record<string, string> = {
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate",
    "Content-Type": "application/json",
  };
  const expoAccessToken = Deno.env.get("EXPO_ACCESS_TOKEN");
  if (expoAccessToken) expoHeaders["Authorization"] = `Bearer ${expoAccessToken}`;

  let dispatched = 0;

  for (const sched of dueSchedules as CheckInScheduleRow[]) {
    let hasLic = licenceCache.get(sched.trainer_id);
    if (hasLic === undefined) {
      const { data: licRes } = await adminDb.rpc("trainer_has_coach_automation", {
        p_trainer_id: sched.trainer_id,
      });
      hasLic = Boolean(licRes);
      licenceCache.set(sched.trainer_id, hasLic);
    }
    if (!hasLic) continue;

    const { data: clientProf } = await adminDb
      .from("profiles")
      .select("id, trainer_id, client_state, is_banned, account_status, trainer_data_sharing_consented_at")
      .eq("id", sched.client_id)
      .maybeSingle();

    if (
      !clientProf ||
      clientProf.trainer_id !== sched.trainer_id ||
      clientProf.client_state !== "active" ||
      clientProf.is_banned === true ||
      clientProf.account_status !== "active" ||
      !clientProf.trainer_data_sharing_consented_at
    ) {
      continue;
    }

    const nextDue = advanceDueDatePastToday(sched.next_due_date, sched.cadence_weeks, ukDate);

    let hasOpenRequest = false;
    if (sched.request_type === "progress_photos") {
      const { data: openPhoto } = await adminDb
        .from("progress_photo_requests")
        .select("id")
        .eq("trainer_id", sched.trainer_id)
        .eq("client_id", sched.client_id)
        .eq("status", "pending")
        .limit(1)
        .maybeSingle();
      hasOpenRequest = Boolean(openPhoto?.id);
    } else {
      const { data: openMeas } = await adminDb
        .from("coach_measurement_requests")
        .select("id")
        .eq("trainer_id", sched.trainer_id)
        .eq("client_id", sched.client_id)
        .eq("status", "active")
        .limit(1)
        .maybeSingle();
      hasOpenRequest = Boolean(openMeas?.id);
    }

    if (hasOpenRequest) {
      await adminDb
        .from("coach_checkin_schedules")
        .update({ next_due_date: nextDue })
        .eq("id", sched.id);
      continue;
    }

    const dedupeKey = `recurring_checkin:${sched.request_type}:${sched.client_id}:${sched.next_due_date}`;
    const logId = await claimLog(
      adminDb,
      sched.trainer_id,
      sched.client_id,
      sched.request_type,
      "recurring_checkin",
      sched.request_type,
      dedupeKey
    );
    if (!logId) continue;

    const { data: rateRes, error: rateErr } = await adminDb.rpc(
      "check_and_increment_coach_notification_limits",
      {
        p_coach_id: sched.trainer_id,
        p_client_id: sched.client_id,
        p_notif_type: sched.request_type,
      }
    );
    if (rateErr || !rateRes || rateRes.allowed === false) {
      await finishLog(adminDb, logId, "skipped_rate_limit", true);
      continue;
    }

    let createdReqId: string | null = null;
    if (sched.request_type === "progress_photos") {
      const { data: inserted } = await adminDb
        .from("progress_photo_requests")
        .insert({
          trainer_id: sched.trainer_id,
          client_id: sched.client_id,
          due_date: ukDate,
          note: sched.note || null,
        })
        .select("id")
        .single();
      createdReqId = inserted?.id ? String(inserted.id) : null;
    } else {
      const cadenceLabel =
        sched.cadence_weeks === 1 ? "weekly" : sched.cadence_weeks === 4 ? "monthly" : "fortnightly";
      const { data: inserted } = await adminDb
        .from("coach_measurement_requests")
        .insert({
          trainer_id: sched.trainer_id,
          client_id: sched.client_id,
          sites: sched.measurement_sites,
          cadence: cadenceLabel,
          due_date: ukDate,
          note: sched.note || null,
        })
        .select("id")
        .single();
      createdReqId = inserted?.id ? String(inserted.id) : null;
    }

    if (!createdReqId) {
      await finishLog(adminDb, logId, "failed", true);
      continue;
    }

    const { data: tokenRows } = await adminDb
      .from("push_tokens")
      .select("token")
      .eq("user_id", sched.client_id)
      .eq("is_active", true);
    const tokens = Array.from(
      new Set(
        (tokenRows || [])
          .map((r: { token?: string }) => String(r.token || "").trim())
          .filter((t) => t.startsWith("ExponentPushToken[") || t.startsWith("ExpoPushToken["))
      )
    );

    if (tokens.length > 0) {
      const isPhoto = sched.request_type === "progress_photos";
      try {
        await fetch(EXPO_PUSH_URL, {
          method: "POST",
          signal: AbortSignal.timeout(8000),
          headers: expoHeaders,
          body: JSON.stringify(
            tokens.map((to) => ({
              to,
              sound: "default",
              title: isPhoto ? "Progress Photo Check-In Requested" : "Body Measurement Check-In Requested",
              body: isPhoto
                ? "Your coach's scheduled progress photo check-in is due today."
                : "Your coach's scheduled body measurement check-in is due today.",
              data: {
                route: isPhoto ? "/progress-photos" : "/body-measurements",
                action: isPhoto ? "progress_photo_request" : "body_measurement_request",
                request_id: createdReqId,
              },
            }))
          ),
        });
      } catch {
        // In-app request & notification trigger already succeeded
      }
    }

    await finishLog(adminDb, logId, tokens.length > 0 ? "sent" : "skipped_no_token", false);
    await adminDb
      .from("coach_checkin_schedules")
      .update({
        last_dispatched_at: new Date().toISOString(),
        next_due_date: nextDue,
      })
      .eq("id", sched.id);
    dispatched += 1;
  }

  return dispatched;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  try {
    const cronSecret = Deno.env.get("CRON_SECRET") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    if (!supabaseUrl || !serviceRoleKey || !cronSecret) {
      return Response.json({ error: "Server configuration error" }, { status: 500 });
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    const provided = req.headers.get("x-cron-secret") ?? authHeader.replace(/^Bearer\s+/i, "").trim();
    const isValid =
      provided.length > 0 &&
      ((await timingSafeEqual(provided, cronSecret)) || (await timingSafeEqual(provided, serviceRoleKey)));
    if (!isValid) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const adminDb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { ukDate, ukHour, ukDow, ukIsoWeek } = getUkClock(new Date());
    const isWakingHours = ukHour >= 8 && ukHour < 20;

    const { data: ruleRows, error: ruleErr } = await adminDb
      .from("trainer_automation_rules")
      .select("*");
    if (ruleErr) {
      return Response.json({ error: "Failed to load automation rules." }, { status: 500 });
    }

    const rulesList = (ruleRows || []) as RuleRow[];
    let nudgesSent = 0;
    let emailsSent = 0;
    let recurringCheckInsSent = 0;

    if (isWakingHours) {
      recurringCheckInsSent = await processRecurringCheckInSchedules(adminDb, ukDate);
    }

    for (const rule of rulesList) {
      const { data: hasLicence } = await adminDb.rpc("trainer_has_coach_automation", {
        p_trainer_id: rule.trainer_id,
      });
      if (!hasLicence) continue;

      const wantsAutoNudge =
        isWakingHours &&
        (rule.auto_nudge_logging_dropoff ||
          rule.auto_nudge_overdue_checkin ||
          rule.auto_nudge_protein_miss ||
          rule.auto_nudge_consistency_streak ||
          rule.auto_nudge_new_gym_pb);

      let evaluatedAlerts: Array<{
        client_id: string;
        flags: Array<{ rule_key: string; recommended_template?: string }>;
      }> = [];

      if (wantsAutoNudge || (rule.midweek_dropoff_email_enabled && ukDow === 3 && ukHour >= 8 && ukHour <= 10)) {
        const { data: alertsRes } = await adminDb.rpc("evaluate_trainer_roster_alerts", {
          p_trainer_id: rule.trainer_id,
        });
        evaluatedAlerts = Array.isArray(alertsRes?.clients) ? alertsRes.clients : [];
      }


      if (wantsAutoNudge && evaluatedAlerts.length > 0) {
        const optedInRules = new Set<string>();
        if (rule.auto_nudge_logging_dropoff) optedInRules.add("logging_dropoff");
        if (rule.auto_nudge_overdue_checkin) optedInRules.add("overdue_checkin");
        if (rule.auto_nudge_protein_miss) optedInRules.add("protein_miss_streak");
        if (rule.auto_nudge_consistency_streak) optedInRules.add("consistency_streak");
        if (rule.auto_nudge_new_gym_pb) optedInRules.add("new_gym_pb");

        const expoHeaders: Record<string, string> = {
          Accept: "application/json",
          "Accept-Encoding": "gzip, deflate",
          "Content-Type": "application/json",
        };
        const expoAccessToken = Deno.env.get("EXPO_ACCESS_TOKEN");
        if (expoAccessToken) expoHeaders["Authorization"] = `Bearer ${expoAccessToken}`;

        for (const clientAlert of evaluatedAlerts) {
          for (const flag of clientAlert.flags || []) {
            if (!optedInRules.has(flag.rule_key)) continue;
            const tplId = flag.recommended_template && isNudgeTemplateId(flag.recommended_template)
              ? flag.recommended_template
              : null;
            if (!tplId) continue;

            const dedupeKey = `auto:${flag.rule_key}:${clientAlert.client_id}:${ukIsoWeek}`;
            const logId = await claimLog(adminDb, rule.trainer_id, clientAlert.client_id, flag.rule_key, "auto_nudge", tplId, dedupeKey);
            if (!logId) continue;

            const { data: rateRes, error: rateErr } = await adminDb.rpc("check_and_increment_coach_notification_limits", {
              p_coach_id: rule.trainer_id,
              p_client_id: clientAlert.client_id,
              p_notif_type: tplId,
            });
            if (rateErr || !rateRes || rateRes.allowed === false) {
              await finishLog(adminDb, logId, "skipped_rate_limit", true);
              continue;
            }

            const { data: tokenRows } = await adminDb
              .from("push_tokens")
              .select("token")
              .eq("user_id", clientAlert.client_id)
              .eq("is_active", true);

            const tokens = Array.from(
              new Set(
                (tokenRows || [])
                  .map((r: { token?: string }) => String(r.token || "").trim())
                  .filter((t) => t.startsWith("ExponentPushToken[") || t.startsWith("ExpoPushToken["))
              )
            );
            if (tokens.length === 0) {
              await finishLog(adminDb, logId, "skipped_no_token", false);
              continue;
            }

            const tpl = NUDGE_TEMPLATES[tplId];
            try {
              const expoRes = await fetch(EXPO_PUSH_URL, {
                method: "POST",
                signal: AbortSignal.timeout(8000),
                headers: expoHeaders,
                body: JSON.stringify(
                  tokens.map((to) => ({
                    to,
                    sound: "default",
                    title: tpl.title,
                    body: tpl.body,
                    data: { route: tpl.route, action: "coach_nudge", template_id: tplId },
                  }))
                ),
              });
              if (!expoRes.ok) {
                await finishLog(adminDb, logId, "failed", true);
                continue;
              }
              await adminDb.from("notifications").insert({
                user_id: clientAlert.client_id,
                type: "coach_nudge",
                title: tpl.title,
                message: tpl.body,
                action_payload: { route: tpl.route, template_id: tplId },
                is_read: false,
              });
              await finishLog(adminDb, logId, "sent", false);
              nudgesSent += 1;
            } catch {
              await finishLog(adminDb, logId, "failed", true);
            }
          }
        }
      }

      const wantsWeeklyEmail =
        rule.digest_email_enabled &&
        rule.digest_day_of_week === ukDow &&
        ((rule.digest_slot === "morning_07" && ukHour === 7) ||
          (rule.digest_slot === "evening_18" && ukHour === 18));

      const wantsMidweekEmail =
        rule.midweek_dropoff_email_enabled && ukDow === 3 && ukHour >= 8 && ukHour <= 10;

      const wantsCheckinBatchEmail =
        rule.checkin_ready_batch_email_enabled && ukHour === 18;

      if (!wantsWeeklyEmail && !wantsMidweekEmail && !wantsCheckinBatchEmail) continue;

      const { data: trainerAuth } = await adminDb.auth.admin.getUserById(rule.trainer_id);
      const trainerEmail = trainerAuth?.user?.email;
      const emailConfirmed = Boolean(trainerAuth?.user?.email_confirmed_at);
      if (!trainerEmail || !emailConfirmed) continue;

      if (wantsWeeklyEmail) {
        const dedupeKey = `email:weekly_digest:${rule.trainer_id}:${ukIsoWeek}`;
        const logId = await claimLog(adminDb, rule.trainer_id, null, "weekly_digest", "digest_email", null, dedupeKey);
        if (logId) {
          const { data: brief } = await adminDb.rpc("get_trainer_roster_briefing", {
            p_period_start: shiftDate(ukDate, -6),
            p_period_end: ukDate,
            p_trainer_id: rule.trainer_id,
          });
          const counts = brief?.counts as { needs_attention?: number; checkin_ready?: number; on_track?: number; total?: number } | undefined;
          const total = counts?.total ?? 0;
          if (total > 0) {
            const summaryLine = `${counts?.needs_attention ?? 0} needing attention &middot; ${counts?.checkin_ready ?? 0} check-in ready &middot; ${counts?.on_track ?? 0} on track`;
            const { html, text } = renderBrandedEmail({
              preheader: "Your weekly MacroStack roster summary is ready.",
              heading: "Weekly Roster Briefing Ready",
              bodyHtml: `<p style="margin:0 0 12px 0;">Your 7-day coaching summary is ready in the Coach Portal:</p><p style="margin:0 0 12px 0;font-weight:600;color:#0f172a;">${summaryLine}</p><p style="margin:0;color:#64748b;font-size:13px;">Client names and individual metrics are never included in email summaries for UK GDPR privacy.</p>`,
              ctaLabel: "Open Roster Briefing",
              ctaUrl: "https://macrostack.co.uk/roster?view=briefing",
            });
            const sent = await sendTransactionalEmail({ to: trainerEmail, subject: "Weekly Roster Briefing Ready", html, text });
            await finishLog(adminDb, logId, sent.ok ? "sent" : "failed", !sent.ok);
            if (sent.ok) emailsSent += 1;
          } else {
            await finishLog(adminDb, logId, "sent", false);
          }
        }
      }

      if (wantsMidweekEmail) {
        const dropoffCount = evaluatedAlerts.filter((c) =>
          (c.flags || []).some((f) => f.rule_key === "logging_dropoff")
        ).length;
        if (dropoffCount >= 1) {
          const dedupeKey = `email:midweek_dropoff:${rule.trainer_id}:${ukIsoWeek}`;
          const logId = await claimLog(adminDb, rule.trainer_id, null, "midweek_dropoff", "digest_email", null, dedupeKey);
          if (logId) {
            const { html, text } = renderBrandedEmail({
              preheader: `${dropoffCount} client${dropoffCount === 1 ? "" : "s"} crossed your logging drop-off threshold.`,
              heading: "Mid-Week Logging Alert",
              bodyHtml: `<p style="margin:0 0 12px 0;"><strong>${dropoffCount}</strong> active client${dropoffCount === 1 ? " has" : "s have"} crossed your meal-logging drop-off threshold.</p><p style="margin:0;color:#64748b;font-size:13px;">Open your Alerts &amp; Automations view in the Coach Portal to review and send a quick nudge.</p>`,
              ctaLabel: "View Roster Alerts",
              ctaUrl: "https://macrostack.co.uk/roster?view=alerts",
            });
            const sent = await sendTransactionalEmail({ to: trainerEmail, subject: "Mid-Week Client Logging Alert", html, text });
            await finishLog(adminDb, logId, sent.ok ? "sent" : "failed", !sent.ok);
            if (sent.ok) emailsSent += 1;
          }
        }
      }

      if (wantsCheckinBatchEmail) {
        const { data: brief } = await adminDb.rpc("get_trainer_roster_briefing", {
          p_period_start: ukDate,
          p_period_end: ukDate,
          p_trainer_id: rule.trainer_id,
        });
        const readyCount = Number((brief?.counts as { checkin_ready?: number } | undefined)?.checkin_ready ?? 0);
        if (readyCount >= 1) {
          const dedupeKey = `email:checkin_batch:${rule.trainer_id}:${ukDate}`;
          const logId = await claimLog(adminDb, rule.trainer_id, null, "checkin_batch", "digest_email", null, dedupeKey);
          if (logId) {
            const { html, text } = renderBrandedEmail({
              preheader: `${readyCount} client check-in${readyCount === 1 ? "" : "s"} submitted today.`,
              heading: "Daily Check-In Summary",
              bodyHtml: `<p style="margin:0 0 12px 0;"><strong>${readyCount}</strong> active client${readyCount === 1 ? " has" : "s have"} submitted requested check-in updates today.</p><p style="margin:0;color:#64748b;font-size:13px;">Review submissions and prepare feedback in the Coach Portal.</p>`,
              ctaLabel: "Open Roster Briefing",
              ctaUrl: "https://macrostack.co.uk/roster?view=briefing",
            });
            const sent = await sendTransactionalEmail({ to: trainerEmail, subject: "Daily Client Check-Ins Ready", html, text });
            await finishLog(adminDb, logId, sent.ok ? "sent" : "failed", !sent.ok);
            if (sent.ok) emailsSent += 1;
          }
        }
      }
    }

    return Response.json({ ok: true, ukDate, ukHour, nudgesSent, emailsSent, recurringCheckInsSent });
  } catch (err) {
    console.error("[run-coach-automations] Unexpected error:", err);
    return Response.json({ error: "Internal server error" }, { status: 500 });
  }
});

