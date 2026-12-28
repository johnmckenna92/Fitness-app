import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@^2";
import Stripe from "npm:stripe@^14.25.0";

const PRICE_TIER_LOOKUP: Record<string, string> = {
  price_1UafjLKWNmTjTb7F2pdeCWv8: "pro",
  price_pro_monthly: "pro",
  price_1UafkgKWNmTjTb7FaeO07EHX: "athlete",
  price_athlete_monthly: "athlete",
};

const PRICE_ADDON_LOOKUP: Record<string, string> = {
  // Canonical 3 coach capability suites
  price_1Ul9BSKWNmTjTb7F7QQWlcx8: "smart_kitchen",
  price_1Ul9BwKWNmTjTb7FJ12TUPat: "coach_automation",
  price_1Ul9ChKWNmTjTb7FpdXqY6H4: "adaptive_performance",
  // Legacy granular IDs mapped to parent suites for backward-compatible reconciliation
  price_adaptive_training_blueprint: "adaptive_performance",
  price_dynamic_activity_level: "adaptive_performance",
  price_smart_label_scanner: "smart_kitchen",
  price_web_recipe_importer: "smart_kitchen",
  price_cooking_mode: "smart_kitchen",
  price_ai_meal_planner: "smart_kitchen",
  price_grocery_analytics: "smart_kitchen",
  price_intelligent_coach_chat: "coach_automation",
  price_telemetry_flags: "coach_automation",
  price_push_triggers: "coach_automation",
  price_recipe_ocr: "smart_kitchen",
  price_bespoke_tile_editor: "bespoke_tile_editor",
};

const PRICE_SEATS_LOOKUP: Record<string, number> = {
  price_client_seats_5: 5,
  price_1Ul9DRKWNmTjTb7FE0ITPjDt: 10,
  price_1Ul9DkKWNmTjTb7FhFaDpHnD: 25,
  price_1Ul9E3KWNmTjTb7FMA4o6F4h: 9999,
};

type ReconcileScope = "tier" | "trainer" | "all";

function resolveSubscriptionCancelAtIso(
  sub: Stripe.Subscription,
  item: Stripe.SubscriptionItem
): string | null {
  if (typeof sub.cancel_at === "number" && sub.cancel_at > 0) {
    return new Date(sub.cancel_at * 1000).toISOString();
  }
  if (sub.cancel_at_period_end) {
    const itemPeriodEnd = (item as unknown as { current_period_end?: number }).current_period_end;
    const subPeriodEnd = (sub as unknown as { current_period_end?: number }).current_period_end;
    const epoch =
      typeof itemPeriodEnd === "number" && itemPeriodEnd > 0
        ? itemPeriodEnd
        : typeof subPeriodEnd === "number" && subPeriodEnd > 0
          ? subPeriodEnd
          : null;
    if (epoch) {
      return new Date(epoch * 1000).toISOString();
    }
  }
  return null;
}

async function resolveUserIdFromStripe(
  supabaseAdmin: SupabaseClient,
  customerId: string | null,
  metadataUserId?: string | null
): Promise<string | null> {
  if (metadataUserId) return metadataUserId;
  if (!customerId) return null;
  const { data: profileByCust } = await supabaseAdmin
    .from("profiles")
    .select("id")
    .eq("stripe_customer_id", customerId)
    .maybeSingle();
  return profileByCust?.id || null;
}

async function reconcileCustomerSubscriptions(
  stripe: Stripe,
  supabaseAdmin: SupabaseClient,
  customerId: string,
  targetUserId: string,
  scope: ReconcileScope
) {
  const subs = await stripe.subscriptions.list({
    customer: customerId,
    status: "all",
    limit: 100,
  });

  const activeSubs = subs.data.filter(
    (s) => s.status === "active" || s.status === "trialing"
  );

  let activeTier: string | null = null;
  let activeTierSubId: string | null = null;
  const activeAddonsSet = new Set<string>();
  const addonCancelAt: Record<string, string> = {};
  let maxClients = 1;
  let seatsCancelAt: string | null = null;

  for (const sub of activeSubs) {
    for (const item of sub.items?.data || []) {
      const priceId = item.price?.id || "";
      const cancelAtIso = resolveSubscriptionCancelAtIso(sub, item);
      if (PRICE_TIER_LOOKUP[priceId]) {
        const resolved = PRICE_TIER_LOOKUP[priceId];
        if (!activeTier || resolved === "athlete") {
          activeTier = resolved;
          activeTierSubId = sub.id;
        }
      }
      if (PRICE_ADDON_LOOKUP[priceId]) {
        const addonKey = PRICE_ADDON_LOOKUP[priceId];
        activeAddonsSet.add(addonKey);
        if (cancelAtIso) {
          addonCancelAt[addonKey] = cancelAtIso;
        }
      }
      if (PRICE_SEATS_LOOKUP[priceId]) {
        const resolvedCap = PRICE_SEATS_LOOKUP[priceId];
        if (resolvedCap > maxClients) {
          maxClients = resolvedCap;
          seatsCancelAt = cancelAtIso;
        } else if (resolvedCap === maxClients && cancelAtIso) {
          seatsCancelAt = cancelAtIso;
        }
      }
    }
  }

  const nowIso = new Date().toISOString();

  if (scope === "tier" || scope === "all") {
    if (activeTier) {
      const { error: updateErr } = await supabaseAdmin
        .from("profiles")
        .update({
          subscription_tier: activeTier,
          stripe_customer_id: customerId,
          subscription_status: "active",
          is_pro: true,
          billing_provider: "stripe",
          stripe_subscription_id: activeTierSubId,
          updated_at: nowIso,
        })
        .eq("id", targetUserId);
      if (updateErr) throw updateErr;
    } else {
      const { data: currentProf } = await supabaseAdmin
        .from("profiles")
        .select("billing_provider, is_pro, subscription_expires_at")
        .eq("id", targetUserId)
        .maybeSingle();

      const hasActiveGooglePlay =
        currentProf?.billing_provider === "google_play" &&
        currentProf?.is_pro === true &&
        (!currentProf.subscription_expires_at ||
          Date.parse(String(currentProf.subscription_expires_at)) + 24 * 60 * 60 * 1000 > Date.now());

      if (!hasActiveGooglePlay) {
        const { error: downgradeErr } = await supabaseAdmin
          .from("profiles")
          .update({
            subscription_tier: "free",
            is_pro: false,
            subscription_status: "cancelled",
            stripe_subscription_id: null,
            updated_at: nowIso,
          })
          .eq("id", targetUserId);
        if (downgradeErr) throw downgradeErr;
      }
    }
  }

  if (scope === "trainer" || scope === "all") {
    const { data: existingLicense } = await supabaseAdmin
      .from("trainer_licenses")
      .select("tier, add_ons, pending_rollout_suites")
      .eq("trainer_id", targetUserId)
      .maybeSingle();

    const CLIENT_ASSIGNABLE_SUITES = new Set([
      "smart_kitchen",
      "adaptive_performance",
    ]);
    const CANONICAL_SUITES = new Set([
      "smart_kitchen",
      "coach_automation",
      "adaptive_performance",
    ]);
    const normalizeSuiteList = (raw: unknown): Set<string> => {
      const out = new Set<string>();
      if (!Array.isArray(raw)) return out;
      for (const item of raw) {
        const k = String(item || "").trim().toLowerCase();
        if (CANONICAL_SUITES.has(k)) {
          out.add(k);
        } else if (
          ["smart_label_scanner", "recipe_ocr", "web_recipe_importer", "cooking_mode", "ai_meal_planner", "grocery_analytics", "flex_stack_builder"].includes(k)
        ) {
          out.add("smart_kitchen");
        } else if (["telemetry_flags", "push_triggers", "intelligent_coach_chat"].includes(k)) {
          out.add("coach_automation");
        } else if (["adaptive_training_blueprint", "dynamic_activity_level"].includes(k)) {
          out.add("adaptive_performance");
        }
      }
      return out;
    };

    const prevSuites = normalizeSuiteList(existingLicense?.add_ons);
    const nextSuites = normalizeSuiteList(Array.from(activeAddonsSet));
    const newlyAddedSuites = Array.from(nextSuites).filter((s) => !prevSuites.has(s));

    const prevPending = Array.isArray(existingLicense?.pending_rollout_suites)
      ? existingLicense.pending_rollout_suites.map((s: unknown) => String(s))
      : [];
    const nextPendingSet = new Set(
      prevPending.filter((s) => nextSuites.has(s) && CLIENT_ASSIGNABLE_SUITES.has(s))
    );

    if (newlyAddedSuites.length > 0) {
      const { count: activeClientCount } = await supabaseAdmin
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .eq("trainer_id", targetUserId)
        .neq("client_state", "deactivated");

      if ((activeClientCount ?? 0) > 0) {
        for (const s of newlyAddedSuites) {
          if (CLIENT_ASSIGNABLE_SUITES.has(s)) {
            nextPendingSet.add(s);
          }
        }
      }
    }

    const { error: licenseErr } = await supabaseAdmin
      .from("trainer_licenses")
      .upsert(
        {
          trainer_id: targetUserId,
          tier: existingLicense?.tier || "pro",
          max_clients: maxClients,
          add_ons: Array.from(activeAddonsSet),
          pending_rollout_suites: Array.from(nextPendingSet),
          seats_cancel_at: seatsCancelAt,
          addon_cancel_at: addonCancelAt,
          is_active: true,
          updated_at: nowIso,
        },
        { onConflict: "trainer_id" }
      );
    if (licenseErr) throw licenseErr;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });

  const stripeSecretKey = Deno.env.get("STRIPE_SECRET_KEY");
  const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!stripeSecretKey || !webhookSecret || !supabaseUrl || !serviceRoleKey) {
    console.error("[stripe-webhook] Missing required environment variables");
    return Response.json({ error: "Server configuration error" }, { status: 500 });
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const stripe = new Stripe(stripeSecretKey, { apiVersion: "2025-03-31.basil", httpClient: Stripe.createFetchHttpClient() });

  const signature = req.headers.get("stripe-signature");
  if (!signature) return Response.json({ error: "Missing stripe-signature header" }, { status: 400 });

  let event: Stripe.Event;
  try {
    const rawBody = await req.text();
    event = await stripe.webhooks.constructEventAsync(rawBody, signature, webhookSecret);
  } catch (err: unknown) {
    console.error("[stripe-webhook] Signature verification failed:", err);
    return Response.json({ error: "Invalid webhook signature" }, { status: 400 });
  }

  const { error: idempErr } = await supabaseAdmin
    .from("stripe_webhook_events")
    .insert({ stripe_event_id: event.id, event_type: event.type });
  if (idempErr) {
    if (idempErr.code === "23505") {
      return Response.json({ received: true, deduplicated: true, event: event.type }, { status: 200 });
    }
    console.error("[stripe-webhook] Idempotency insert error:", idempErr.message);
    return Response.json({ error: "Webhook ledger error" }, { status: 500 });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        const customer = typeof session.customer === "string" ? session.customer : session.customer?.id || null;
        const subscriptionId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id || null;

        const lineItems = await stripe.checkout.sessions.listLineItems(session.id, { limit: 5 });
        const authoritativePriceId = lineItems.data?.[0]?.price?.id || "";

        const resolvedAddonKey = PRICE_ADDON_LOOKUP[authoritativePriceId] || null;
        const resolvedSeats = PRICE_SEATS_LOOKUP[authoritativePriceId] || null;
        const resolvedTier = PRICE_TIER_LOOKUP[authoritativePriceId] || null;

        const targetUserId = await resolveUserIdFromStripe(
          supabaseAdmin,
          customer,
          session.client_reference_id || session.metadata?.userId || null
        );
        if (!targetUserId) return Response.json({ error: "Unable to resolve user ID" }, { status: 400 });

        if (customer) {
          await supabaseAdmin
            .from("profiles")
            .update({ stripe_customer_id: customer, updated_at: new Date().toISOString() })
            .eq("id", targetUserId);
        }

        if (resolvedSeats && customer) {
          const existingSubs = await stripe.subscriptions.list({
            customer,
            status: "all",
            limit: 100,
          });
          for (const sub of existingSubs.data) {
            if (
              sub.id !== subscriptionId &&
              (sub.status === "active" || sub.status === "trialing") &&
              sub.items.data.some((item) => Boolean(PRICE_SEATS_LOOKUP[item.price?.id || ""]))
            ) {
              await stripe.subscriptions.cancel(sub.id);
            }
          }
        }

        if (customer) {
          const scope: ReconcileScope = resolvedTier
            ? "tier"
            : resolvedAddonKey || resolvedSeats
            ? "trainer"
            : "all";
          await reconcileCustomerSubscriptions(stripe, supabaseAdmin, customer, targetUserId, scope);
        } else if (resolvedTier) {
          const { error: updateErr } = await supabaseAdmin
            .from("profiles")
            .update({
              subscription_tier: resolvedTier,
              subscription_status: "active",
              is_pro: true,
              billing_provider: "stripe",
              stripe_subscription_id: subscriptionId,
              updated_at: new Date().toISOString(),
            })
            .eq("id", targetUserId);
          if (updateErr) throw updateErr;
        }
        break;
      }

      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId = typeof subscription.customer === "string"
          ? subscription.customer
          : subscription.customer?.id || null;

        const targetUserId = await resolveUserIdFromStripe(
          supabaseAdmin,
          customerId,
          subscription.metadata?.userId || null
        );

        const items = subscription.items?.data || [];
        const hasTier = items.some((i) => Boolean(PRICE_TIER_LOOKUP[i.price?.id || ""]));
        const hasTrainer = items.some((i) =>
          Boolean(PRICE_ADDON_LOOKUP[i.price?.id || ""] || PRICE_SEATS_LOOKUP[i.price?.id || ""])
        );
        const scope: ReconcileScope =
          hasTier && hasTrainer ? "all" : hasTier ? "tier" : hasTrainer ? "trainer" : "all";

        if (customerId && targetUserId) {
          await reconcileCustomerSubscriptions(stripe, supabaseAdmin, customerId, targetUserId, scope);
        } else if (event.type === "customer.subscription.deleted" && subscription.id) {
          await supabaseAdmin
            .from("profiles")
            .update({
              subscription_tier: "free",
              is_pro: false,
              subscription_status: "cancelled",
              stripe_subscription_id: null,
              updated_at: new Date().toISOString(),
            })
            .eq("stripe_subscription_id", subscription.id);
        }
        break;
      }

      default:
        console.log(`[stripe-webhook] Unhandled event type: ${event.type}`);
        break;
    }

    return Response.json({ received: true, event: event.type }, { status: 200 });
  } catch (err: unknown) {
    await supabaseAdmin
      .from("stripe_webhook_events")
      .delete()
      .eq("stripe_event_id", event.id)
      .then(undefined, (delErr) => {
        console.error("[stripe-webhook] Failed to roll back idempotency row:", delErr);
      });
    console.error("[stripe-webhook] Handler error:", err);
    return Response.json({ error: "Error processing webhook event." }, { status: 500 });
  }
});
