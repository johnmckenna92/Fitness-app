import { createClient } from "jsr:@supabase/supabase-js@^2";
import Stripe from "npm:stripe@^14.25.0";

const PRICE_TIER_LOOKUP: Record<string, string> = {
  price_1UafjLKWNmTjTb7F2pdeCWv8: "pro",
  price_pro_monthly: "pro",
  price_1UafkgKWNmTjTb7FaeO07EHX: "athlete",
  price_athlete_monthly: "athlete",
};

const PRICE_ADDON_LOOKUP: Record<string, string> = {
  price_adaptive_training_blueprint: "adaptive_training_blueprint",
  price_dynamic_activity_level: "dynamic_activity_level",
  price_smart_label_scanner: "smart_label_scanner",
  price_intelligent_coach_chat: "intelligent_coach_chat",
  price_web_recipe_importer: "web_recipe_importer",
  price_cooking_mode: "cooking_mode",
  price_ai_meal_planner: "ai_meal_planner",
  price_grocery_analytics: "grocery_analytics",
  price_bespoke_tile_editor: "bespoke_tile_editor",
  price_telemetry_flags: "telemetry_flags",
  price_push_triggers: "push_triggers",
};

const PRICE_SEATS_LOOKUP: Record<string, number> = {
  price_client_seats_5: 5,
  price_client_seats_10: 10,
  price_client_seats_unlimited: 9999,
};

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

        let targetUserId = session.client_reference_id || session.metadata?.userId || null;
        if (!targetUserId && customer) {
          const { data: profileByCust } = await supabaseAdmin.from("profiles").select("id").eq("stripe_customer_id", customer).maybeSingle();
          targetUserId = profileByCust?.id || null;
        }
        if (!targetUserId) return Response.json({ error: "Unable to resolve user ID" }, { status: 400 });

        if (resolvedAddonKey) {
          const { data: existingLicense } = await supabaseAdmin
            .from("trainer_licenses").select("tier, max_clients, add_ons").eq("trainer_id", targetUserId).maybeSingle();
          const currentAddons = Array.isArray(existingLicense?.add_ons) ? (existingLicense.add_ons as string[]) : [];
          const mergedAddons = Array.from(new Set([...currentAddons, resolvedAddonKey]));

          const { error: licenseErr } = await supabaseAdmin.from("trainer_licenses").upsert({
            trainer_id: targetUserId, tier: existingLicense?.tier || "pro",
            max_clients: existingLicense?.max_clients ?? 1, add_ons: mergedAddons,
            is_active: true, updated_at: new Date().toISOString(),
          }, { onConflict: "trainer_id" });
          if (licenseErr) throw licenseErr;

          if (customer) {
            await supabaseAdmin.from("profiles").update({ stripe_customer_id: customer, updated_at: new Date().toISOString() }).eq("id", targetUserId);
          }
          break;
        }

        if (resolvedSeats) {
          const { data: existingLicense } = await supabaseAdmin
            .from("trainer_licenses").select("tier, max_clients, add_ons").eq("trainer_id", targetUserId).maybeSingle();
          const currentMax = existingLicense?.max_clients ?? 1;
          const nextMaxClients = resolvedSeats >= 9999 ? 9999 : currentMax + resolvedSeats;

          const { error: seatsErr } = await supabaseAdmin.from("trainer_licenses").upsert({
            trainer_id: targetUserId, tier: existingLicense?.tier || "pro",
            max_clients: nextMaxClients, add_ons: Array.isArray(existingLicense?.add_ons) ? existingLicense.add_ons : [],
            is_active: true, updated_at: new Date().toISOString(),
          }, { onConflict: "trainer_id" });
          if (seatsErr) throw seatsErr;

          if (customer) {
            await supabaseAdmin.from("profiles").update({ stripe_customer_id: customer, updated_at: new Date().toISOString() }).eq("id", targetUserId);
          }
          break;
        }

        if (resolvedTier) {
          const { error: updateErr } = await supabaseAdmin.from("profiles").update({
            subscription_tier: resolvedTier, stripe_customer_id: customer,
            subscription_status: "active", is_pro: true, stripe_subscription_id: subscriptionId,
            updated_at: new Date().toISOString(),
          }).eq("id", targetUserId);
          if (updateErr) throw updateErr;
        }
        break;
      }

      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription
        const customerId = typeof subscription.customer === 'string'
          ? subscription.customer
          : subscription.customer?.id || null
        const subscriptionId = subscription.id

        if (subscriptionId) {
          await supabaseAdmin
            .from('profiles')
            .update({
              subscription_tier: 'standard',
              subscription_status: 'canceled',
              stripe_subscription_id: null,
              updated_at: new Date().toISOString(),
            })
            .eq('stripe_subscription_id', subscriptionId)
        }

        if (customerId) {
          await supabaseAdmin
            .from('profiles')
            .update({
              subscription_tier: 'standard',
              subscription_status: 'canceled',
              stripe_subscription_id: null,
              updated_at: new Date().toISOString(),
            })
            .eq('stripe_customer_id', customerId)
        }
        break
      }

      default:
        console.log(`[stripe-webhook] Unhandled event type: ${event.type}`)
        break
    }

    return new Response(
      JSON.stringify({ received: true, event: event.type }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error processing webhook event'
    console.error('[stripe-webhook] Handler error:', err)
    return new Response(
      JSON.stringify({ error: message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
