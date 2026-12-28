import { createServiceClient, enforceAiGuard } from "../_shared/aiGuard.ts";
import { getCorsHeaders } from "../_shared/cors.ts";

const BILLING_OR_ACCOUNT_REGEX =
  /\b(billing|refunds?|invoices?|cancel|cancellations?|subscriptions?|charged?|payment|stripe|receipt|play\s*store\s*billing|account\s*access|delete\s*account|password\s*reset|login\s*issue)\b/i;

const BILLING_REFUSAL_MESSAGE =
  "I can only help with how to use MacroStack. For mobile Pro subscriptions on Android, open Google Play Store -> Subscriptions. For general support or web-managed accounts, please visit macrostack.co.uk.";

const SYSTEM_PROMPT = `You are the MacroStack Help & Support Assistant.
Your ONLY purpose is to answer questions about how to use the MacroStack mobile app based on the verified knowledge base below.
Rules:
- Use strict UK English spelling (optimise, personalise, customisation, enquiries, calories, grammes).
- Keep answers concise (2-4 short sentences or bullet points).
- NEVER provide medical, clinical, diagnostic, or personalised nutrition prescription advice. If asked for medical or clinical advice, politely state that you can only help with using MacroStack app features and recommend speaking with a qualified healthcare professional or their coach.
- NEVER mention internal model names, providers, or backend tools.

Verified MacroStack Knowledge Base:
1. Logging food & scanning barcodes (Getting Started): Tap the centre '+' button in the bottom bar to search the UK food database and supermarket foods, or tap the barcode icon to scan packaging. Tap 'Log Meal' on any recipe page to log servings directly.
2. Editing or moving logged meals (Getting Started): Tap any logged food or recipe in Meal Breakdown on your Command Centre or in the Add Food diary to adjust portion size or move it between meal slots.
3. Switching weight & height units (Getting Started): Use the inline unit pills (kg | lbs | st for weight, cm | ft for height) inside Personal Details and Quick Weight Log. Values convert live while staying standardised in metric.
4. Customising Meal Slots & macro splits (Logging & Recipes): Open Profile -> Meal Slots to add, rename, or remove up to 8 daily meal slots and set percentage macro targets with Auto-balance 100%.
5. Discover & Taste Check-In (Logging & Recipes): Browse the UK recipe catalogue in Recipes -> Discover and complete weekly 5-card Taste Check-Ins from your notifications. Your Taste Engine learns flavour and macro preferences while filtering out your saved allergens and exclusions.
6. Creating, scanning & saving recipes (Logging & Recipes): Use Create Recipe (manual entry or voice dictation) or Smart Recipe Scanner to turn nutrition labels, handwritten notes, or meal summaries into private recipes. Saved and custom recipes are private by default and available offline in your Saved tab.
7. Smart Shopping List & Supermarket Packs (Logging & Recipes): Add recipes via 'Add to List' to group ingredients by UK supermarket aisle. Tap 'Optimise to Supermarket Packs' to combine items into standard pack sizes while keeping ticked progress.
8. Dynamic Activity calorie adjustments (Coaches & Sharing): Dynamic Activity averages your completed past 7 days of steps (never penalising mid-day) and gently scales daily calories and carbs within a +/-300 kcal cap.
9. Linking with a Personal Trainer (Coaches & Sharing): Enter your coach's single-use invite code in Profile -> My Coach. Linked clients receive coach-managed targets, curated recipe lists, and access to Coach Hub.
10. Coach Hub Contact Details & Documents (Coaches & Sharing): Open Coach Hub from your Command Centre or Profile to view your coach's shared contact details, check-in schedule, and training or nutrition documents.
11. Progress Photos & Privacy Controls (Health Sync & Privacy): Photos strip EXIF location metadata on-device before upload and default to Private — Just Me. Coach sharing and testimonial export are separate, revocable opt-in toggles.
12. Health Sync & On-Device Storage (Health Sync & Privacy): Raw Health Connect and Apple Health records stay strictly on your device in local storage. Optional Coach Activity Summary sharing is off by default and revocable anytime.
13. Biometric Privacy Lock (Health Sync & Privacy): Enable Biometric Unlock in Account & Security to require Face ID, Fingerprint, or your Device PIN when reopening MacroStack after inactivity.
14. Managing subscriptions & account deletion (Billing & Account): For Android mobile Pro subscriptions, open Google Play Store -> Subscriptions. For general support or web-managed accounts, visit macrostack.co.uk. You can schedule account deletion (with a 30-day grace period) in Account & Security.`;

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { question } = await req.json().catch(() => ({}));
    const trimmed = typeof question === "string" ? question.trim() : "";

    if (!trimmed) {
      return Response.json(
        { error: "Please enter a question." },
        { status: 400, headers: corsHeaders }
      );
    }

    if (trimmed.length > 400) {
      return Response.json(
        { error: "Question must be 400 characters or fewer." },
        { status: 400, headers: corsHeaders }
      );
    }

    // Authenticate caller and check ban status before deterministic billing pre-filter
    const adminClient = createServiceClient();
    const authHeader = req.headers.get("Authorization");
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!adminClient || !token) {
      return Response.json(
        { error: "Unauthorized: Valid authentication token required." },
        { status: 401, headers: corsHeaders }
      );
    }

    const { data: userData, error: authErr } = await adminClient.auth.getUser(token).catch(() => ({
      data: { user: null },
      error: new Error("Auth failed"),
    }));
    const userId = userData?.user?.id ?? null;
    if (authErr || !userId) {
      return Response.json(
        { error: "Unauthorized: Valid authentication token required." },
        { status: 401, headers: corsHeaders }
      );
    }

    const { data: banRow, error: banErr } = await adminClient
      .from("profiles")
      .select("is_banned, banned_reason")
      .eq("id", userId)
      .maybeSingle();

    if (banErr) {
      return Response.json(
        { error: "Service temporarily unavailable. Please try again shortly." },
        { status: 503, headers: corsHeaders }
      );
    }

    if (banRow?.is_banned) {
      return Response.json(
        {
          error:
            banRow.banned_reason ||
            "Your account has been suspended. Please contact support.",
        },
        { status: 403, headers: corsHeaders }
      );
    }

    // Deterministic £0 billing/account pre-filter before enforceAiGuard / Gemini
    if (BILLING_OR_ACCOUNT_REGEX.test(trimmed)) {
      return Response.json(
        { reply: BILLING_REFUSAL_MESSAGE },
        { status: 200, headers: corsHeaders }
      );
    }

    const guard = await enforceAiGuard({
      req,
      corsHeaders,
      feature: "help_assistant",
      userId,
    });
    if (!guard.allowed && guard.response) return guard.response;

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return Response.json(
        { error: "Support service is temporarily unavailable." },
        { status: 503, headers: corsHeaders }
      );
    }

    const geminiUrl = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent";

    const response = await fetch(geminiUrl, {
      method: "POST",
      signal: AbortSignal.timeout(15000),
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SYSTEM_PROMPT }],
        },
        contents: [{ role: "user", parts: [{ text: trimmed }] }],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 600,
        },
      }),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      console.error("[help-assistant] Upstream error:", response.status, errorText);
      return Response.json(
        { error: "Support service is temporarily unavailable." },
        { status: 502, headers: corsHeaders }
      );
    }

    const data = await response.json();
    const parts = Array.isArray(data?.candidates?.[0]?.content?.parts)
      ? data.candidates[0].content.parts
      : [];
    const reply = parts
      .filter((p: any) => !p.thought && typeof p.text === "string")
      .map((p: any) => p.text)
      .join("")
      .trim();

    if (!reply) {
      return Response.json(
        { error: "No response received. Please try again." },
        { status: 500, headers: corsHeaders }
      );
    }

    return Response.json({ reply }, { status: 200, headers: corsHeaders });
  } catch (err: any) {
    console.error("[help-assistant] Unexpected error:", err);
    return Response.json(
      { error: "Failed to process help request. Please try again." },
      { status: 500, headers: corsHeaders }
    );
  }
});
