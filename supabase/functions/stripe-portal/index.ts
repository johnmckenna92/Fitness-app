import { createClient } from "jsr:@supabase/supabase-js@^2";
import Stripe from "npm:stripe@^14.25.0";
import { getCorsHeaders } from "../_shared/cors.ts";

const ALLOWED_ORIGINS = new Set([
  "https://macrostack.co.uk",
  "https://www.macrostack.co.uk",
  "https://app.macrostack.co.uk",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

const ALLOWED_RETURN_PATHS = new Set(["/client-dashboard", "/add-ons", "/plan", "/roster"]);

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
    if (!authHeader?.startsWith("Bearer ")) {
      return jsonResponse({ error: "Missing Authorization header" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const stripeSecretKey = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey || !stripeSecretKey) {
      return jsonResponse({ error: "Server configuration error" }, 500);
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const {
      data: { user },
      error: authError,
    } = await userClient.auth.getUser(token);
    if (authError || !user) return jsonResponse({ error: "Unauthorized: Invalid token" }, 401);

    const payload = await req.json().catch(() => null);
    if (!payload || typeof payload !== "object") {
      return jsonResponse({ error: "Invalid JSON request payload" }, 400);
    }

    const action = typeof payload.action === "string" ? payload.action.trim() : "";
    if (
      action !== "create_portal_session" &&
      action !== "list_invoices" &&
      action !== "pause_subscriptions_for_deletion" &&
      action !== "resume_subscriptions_on_reactivation"
    ) {
      return jsonResponse({ error: "Invalid action" }, 400);
    }

    const adminDb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: profile, error: profileError } = await adminDb
      .from("profiles")
      .select("stripe_customer_id, is_banned, account_status")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError) {
      console.error("[stripe-portal] Profile lookup error:", profileError);
      return jsonResponse({ error: "Unable to verify account status." }, 500);
    }

    if (profile?.is_banned === true) {
      return jsonResponse({ error: "Account access is restricted." }, 403);
    }

    const customerId =
      typeof profile?.stripe_customer_id === "string" &&
      profile.stripe_customer_id.startsWith("cus_")
        ? profile.stripe_customer_id
        : null;

    const stripe = new Stripe(stripeSecretKey, {
      apiVersion: "2025-03-31.basil",
      httpClient: Stripe.createFetchHttpClient(),
    });

    if (action === "create_portal_session") {
      if (!customerId) {
        return jsonResponse({ error: "No active billing account found." }, 404);
      }

      const safeReturnPath =
        typeof payload.return_path === "string" && ALLOWED_RETURN_PATHS.has(payload.return_path)
          ? payload.return_path
          : "/plan";

      const reqOrigin = req.headers.get("origin") ?? "";
      const safeOrigin = ALLOWED_ORIGINS.has(reqOrigin) ? reqOrigin : "https://macrostack.co.uk";

      const session = await stripe.billingPortal.sessions.create({
        customer: customerId,
        return_url: `${safeOrigin}${safeReturnPath}`,
      });

      if (!session.url) {
        return jsonResponse({ error: "Failed to generate billing portal URL" }, 500);
      }

      return jsonResponse({ portal_url: session.url }, 200);
    }

    if (action === "pause_subscriptions_for_deletion") {
      if (profile?.account_status !== "pending_deletion") {
        return jsonResponse({ error: "Account deletion is not currently scheduled." }, 409);
      }
      if (!customerId) {
        return jsonResponse({ paused: 0 }, 200);
      }
      const subs = await stripe.subscriptions.list({
        customer: customerId,
        status: "all",
        limit: 100,
      });
      let paused = 0;
      for (const sub of subs.data) {
        if (
          (sub.status === "active" || sub.status === "trialing") &&
          !sub.cancel_at_period_end
        ) {
          await stripe.subscriptions.update(sub.id, {
            cancel_at_period_end: true,
            metadata: {
              ...(sub.metadata ?? {}),
              paused_for_account_deletion: "true",
            },
          });
          paused += 1;
        }
      }
      return jsonResponse({ paused }, 200);
    }

    if (action === "resume_subscriptions_on_reactivation") {
      if (profile?.account_status !== "active") {
        return jsonResponse({ error: "Account is not currently active." }, 409);
      }
      if (!customerId) {
        return jsonResponse({ resumed: 0 }, 200);
      }
      const subs = await stripe.subscriptions.list({
        customer: customerId,
        status: "all",
        limit: 100,
      });
      let resumed = 0;
      for (const sub of subs.data) {
        if (
          (sub.status === "active" || sub.status === "trialing") &&
          sub.cancel_at_period_end === true &&
          sub.metadata?.paused_for_account_deletion === "true"
        ) {
          await stripe.subscriptions.update(sub.id, {
            cancel_at_period_end: false,
            metadata: {
              ...(sub.metadata ?? {}),
              paused_for_account_deletion: "",
            },
          });
          resumed += 1;
        }
      }
      return jsonResponse({ resumed }, 200);
    }

    // action === "list_invoices"
    if (!customerId) {
      return jsonResponse({ invoices: [] }, 200);
    }

    const invoiceList = await stripe.invoices.list({
      customer: customerId,
      limit: 24,
    });

    const invoices = invoiceList.data
      .filter((inv) => inv.status !== "draft")
      .map((inv) => {
        const lineDescriptions = (inv.lines?.data ?? [])
          .map((line) => line.description?.trim())
          .filter((desc): desc is string => Boolean(desc));
        const description =
          lineDescriptions.length > 0
            ? lineDescriptions.join(" + ")
            : inv.description?.trim() || "MacroStack Subscription";

        const minorAmount =
          typeof inv.total === "number"
            ? inv.total
            : typeof inv.amount_paid === "number"
              ? inv.amount_paid
              : 0;

        return {
          id: inv.id,
          number: inv.number ?? inv.id,
          date: inv.created ? new Date(inv.created * 1000).toISOString() : null,
          description,
          amount: minorAmount / 100,
          currency: (inv.currency ?? "gbp").toUpperCase(),
          status: inv.status ?? "open",
          pdfUrl: inv.invoice_pdf ?? inv.hosted_invoice_url ?? null,
        };
      });

    return jsonResponse({ invoices }, 200);
  } catch (err: unknown) {
    console.error("[stripe-portal] Unexpected error:", err);
    return jsonResponse({ error: "Unable to process billing request. Please try again." }, 500);
  }
});
