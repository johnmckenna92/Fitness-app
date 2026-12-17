import { enforceAiGuard } from "../_shared/aiGuard.ts";
import { getCorsHeaders } from "../_shared/cors.ts";
import { formatTransientEnhancedContext } from "../_shared/enhancedContext.ts";

const MAX_IMAGE_BASE64_BYTES = 5 * 1024 * 1024;

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { meal, imageBase64, mimeType, enhanced_context } = await req.json().catch(() => ({}));
    const trimmed = typeof meal === "string" ? meal.trim() : "";
    const hasImage = typeof imageBase64 === "string" && imageBase64.trim().length > 0;

    if (!trimmed && !hasImage) {
      return Response.json(
        { error: "Please enter a meal idea or attach a photo to fix." },
        { status: 400, headers: corsHeaders }
      );
    }

    if (hasImage && imageBase64.length > MAX_IMAGE_BASE64_BYTES) {
      return Response.json(
        { error: "Image payload exceeds maximum size limit." },
        { status: 413, headers: corsHeaders }
      );
    }

    const guard = await enforceAiGuard({ req, corsHeaders, feature: "vision_meal" });
    if (!guard.allowed && guard.response) return guard.response;

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return Response.json(
        { error: "Meal optimisation service is temporarily unavailable." },
        { status: 503, headers: corsHeaders }
      );
    }

    const userMealContext = trimmed || "the meal or supermarket nutrition label shown in the photo";
    const enhancedBlock = formatTransientEnhancedContext(enhanced_context);
    const prompt = `You are an elite UK sports nutritionist. The user wants to eat: ${userMealContext}. ${hasImage ? "Use the attached supermarket meal / nutrition label photo to identify the item and its current macros. " : ""}Re-engineer this meal to maximise protein and optimise macros for body recomposition, using UK supermarket ingredients and UK English spelling. Keep prep time under 20 minutes and keep the response concise (around 200-250 words total using punchy bullet points).${enhancedBlock} Output strictly in Markdown with headers: ## The Problem, ## The Fix, ## Upgraded Macros, ## Quick Instructions.`;

    const modelName = hasImage ? "gemini-3.8-flash" : "gemini-3.5-flash-lite";
    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`;

    const parts: any[] = [{ text: prompt }];
    if (hasImage) {
      const cleanBase64 = imageBase64.includes(",") ? imageBase64.split(",")[1] : imageBase64;
      parts.push({
        inlineData: {
          mimeType: typeof mimeType === "string" && mimeType.startsWith("image/") ? mimeType : "image/jpeg",
          data: cleanBase64,
        },
      });
    }

    const generationConfig: Record<string, unknown> = {
      temperature: 0.5,
      maxOutputTokens: hasImage ? 750 : 650,
    };

    let response: Response;
    try {
      response = await fetch(geminiUrl, {
        method: "POST",
        signal: AbortSignal.timeout(25000),
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig,
        }),
      });
    } catch {
      return Response.json(
        { error: "Meal optimisation timed out. Please try again." },
        { status: 502, headers: corsHeaders }
      );
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      console.error("[fix-meal] Upstream error:", response.status, errorText);
      return Response.json(
        { error: "Unable to optimise meal right now. Please try again." },
        { status: 502, headers: corsHeaders }
      );
    }

    const data = await response.json();
    const candidateParts = Array.isArray(data.candidates?.[0]?.content?.parts)
      ? data.candidates[0].content.parts
      : [];
    const output = candidateParts
      .filter((p: any) => !p.thought && typeof p.text === "string")
      .map((p: any) => p.text)
      .join("")
      .trim();

    if (!output) {
      return Response.json(
        { error: "No response received. Please try again." },
        { status: 502, headers: corsHeaders }
      );
    }

    return Response.json(
      { markdown: output },
      { status: 200, headers: corsHeaders }
    );
  } catch (err: any) {
    console.error("[fix-meal] Unexpected error:", err);
    return Response.json(
      { error: "Failed to fix meal." },
      { status: 500, headers: corsHeaders }
    );
  }
});


