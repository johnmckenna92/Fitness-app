import { enforceAiGuard } from "../_shared/aiGuard.ts";
import { getCorsHeaders } from "../_shared/cors.ts";

const SYSTEM_PROMPT = `You are the MacroStack Help & Support Assistant.
Your ONLY purpose is to answer questions about how to use the MacroStack mobile app (Command Centre widgets, Daily Blueprint, Dynamic Activity, logging food & barcode scanning, Recipes & Bookmarks, Smart Shopping List optimisation, Profile settings, Biometric Lock, and Trainer Linking).
Rules:
- Use strict UK English spelling (optimise, personalise, calories, grammes/grams).
- Keep answers concise (2–4 short sentences or bullet points).
- NEVER provide medical, clinical, diagnostic, or personalised nutrition prescription advice. If asked for medical or clinical advice, politely state that you can only help with using MacroStack app features and recommend speaking with a qualified healthcare professional or their coach.
- NEVER mention internal model names, providers, or backend tools.`;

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

    const guard = await enforceAiGuard({ req, corsHeaders, feature: "help_assistant" });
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
    return Response.json(
      { error: err?.message || "Failed to process help request." },
      { status: 500, headers: corsHeaders }
    );
  }
});
