import { enforceAiGuard } from "../_shared/aiGuard.ts";
import { getCorsHeaders } from "../_shared/cors.ts";

const MAX_IMAGE_BASE64_BYTES = 5 * 1024 * 1024;

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const {
      query,
      scanType,
      imageBase64,
      image,
      mimeType = "image/jpeg",
      profile = {},
      telemetry = {},
    } = body;

    const rawImage =
      imageBase64 ||
      image ||
      (typeof query === "string" && query.startsWith("data:") ? query : null);
    if (typeof rawImage === "string" && rawImage.length > MAX_IMAGE_BASE64_BYTES) {
      return Response.json(
        { error: "Image payload exceeds maximum size limit." },
        { status: 413, headers: corsHeaders }
      );
    }
    const cleanImage = rawImage
      ? rawImage.replace(/^data:image\/[a-zA-Z+]+;base64,/, "")
      : (typeof query === "string" && query.length > 200 && !query.includes(" ") ? query : null);

    const textQuery = cleanImage ? null : (typeof query === "string" ? query : null);

    if (!cleanImage && !textQuery) {
      return Response.json(
        { error: "No image or query provided for analysis." },
        { status: 400, headers: corsHeaders }
      );
    }

    const guard = await enforceAiGuard({ req, corsHeaders, feature: "vision_meal" });
    if (!guard.allowed && guard.response) return guard.response;

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return Response.json(
        { error: "Label scanner service is temporarily unavailable." },
        { status: 503, headers: corsHeaders }
      );
    }

    const mergedGoals = telemetry?.goals || profile?.goals || [];
    const userGoals = Array.isArray(mergedGoals) && mergedGoals.length > 0
      ? mergedGoals.join(", ")
      : typeof mergedGoals === "string" && mergedGoals.trim()
      ? mergedGoals.trim()
      : "General Fitness & Health";

    const dailyTargets = telemetry?.dailyTargets || {
      protein: telemetry?.target_protein ?? profile?.target_protein ?? 0,
      carbs: telemetry?.target_carbs ?? profile?.target_carbs ?? 0,
      fats: telemetry?.target_fats ?? profile?.target_fats ?? 0,
      calories: telemetry?.target_calories ?? profile?.target_calories ?? 0,
    };

    const isTrainingDay = telemetry?.isTrainingDay ?? true;
    const isDeepDive =
      scanType === "deep-dive" ||
      telemetry?.isDeepDive === true ||
      body?.isDeepDive === true;
    const isPro = guard.tier === "pro" || guard.tier === "athlete";
    const isDeepDiveActive = isDeepDive && isPro;

    const ptNotes = telemetry?.pt_notes || profile?.pt_notes || "";
    const ptNotesSection = telemetry?.ptNotesSection || (ptNotes.trim()
      ? `\n\nPersonal Trainer Rules & Plan Guidelines:\n"""\n${ptNotes.trim()}\n"""\nIMPORTANT: Explicitly flag if the scanned food violates any of the uploaded PT rules (e.g., forbidden ingredients, allergens, or dietary restrictions).`
      : "");

    const strictGuardrail =
      "You are a strict nutrition and fitness coach. If the user uploads an image or asks a question unrelated to food, fitness, nutrition, or physical training, you must politely refuse to answer. Do NOT process non-food items.";

    const systemGoalsPrefix = `SYSTEM: ${strictGuardrail}\n\nThe user's fitness goals are ${userGoals}. Tailor your entire breakdown, tone, and recommendations to actively support these goals.\n\n`;

    const deepDiveSystemPrompt =
      `${strictGuardrail} ` +
      `You are an elite clinical nutritionist and sports scientist. Analyze this food label/meal. ` +
      `USER PROTOCOL: Goals: ${userGoals}. Target Macros: ${dailyTargets.protein || 0}g P, ${dailyTargets.carbs || 0}g C, ${dailyTargets.fats || 0}g F. Status: ${isTrainingDay ? "Training Day (High Fuel)" : "Rest Day (Low Fuel)"}. ` +
      `TASK: Ignore standard estimations. Analyze for artificial additives, emulsifiers, and protein bioavailability. ` +
      `Determine if this food optimally fits their specific protocol today. ` +
      `OUTPUT FORMAT: Must be Markdown. Start with '## VERDICT: [🟢 GREEN / 🟡 AMBER / 🔴 RED] - [One sentence summary]'. Then sections for '### Protocol Alignment', '### Chemical/Additive Audit', and '### Protein Quality'.`;

    const standardPrompt = `${systemGoalsPrefix}Analyze this food or nutrition label. 
The user's daily targets are: ${dailyTargets.calories || 0} kcal, ${dailyTargets.protein || 0}g protein, ${dailyTargets.carbs || 0}g carbs, ${dailyTargets.fats || 0}g fats.${ptNotesSection}
Please estimate the macros (Calories, Protein, Carbs, Fats) per typical serving and briefly state if this is a good fit for their targets.
Return a highly structured breakdown of this meal. Use '##' for section headers (e.g., ## Macros, ## Ingredients, ## Health Score) and bullet points for lists. Do not use JSON.`;

    const promptText = isDeepDiveActive ? deepDiveSystemPrompt : standardPrompt;

    const parts: any[] = [];
    if (cleanImage) {
      parts.push({
        inlineData: {
          mimeType: mimeType || "image/jpeg",
          data: cleanImage,
        },
      });
      parts.push({ text: promptText });
    } else {
      parts.push({ text: `${promptText}\n\nItem or Food to analyze:\n${textQuery}` });
    }

    const requestPayload: any = {
      contents: [{ role: "user", parts }],
      systemInstruction: {
        parts: [{ text: isDeepDiveActive ? deepDiveSystemPrompt : `${strictGuardrail}\n\n${standardPrompt}` }],
      },
    };

    const geminiUrl = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent";
    let response: Response;
    try {
      response = await fetch(geminiUrl, {
        method: "POST",
        signal: AbortSignal.timeout(25000),
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(requestPayload),
      });
    } catch {
      return Response.json(
        { error: "Label scanner timed out. Please try again." },
        { status: 502, headers: corsHeaders }
      );
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      console.error("[ingredient-scanner] Upstream error:", response.status, errorText);
      return Response.json(
        { error: "Unable to analyse food label right now. Please try again." },
        { status: 502, headers: corsHeaders }
      );
    }

    const data = await response.json();
    const outputText = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";

    if (!outputText) {
      return Response.json(
        { error: "Unable to extract nutrition details. Please try again." },
        { status: 502, headers: corsHeaders }
      );
    }

    return Response.json(
      { analysis: outputText, markdown: outputText },
      { headers: corsHeaders, status: 200 }
    );
  } catch (error: any) {
    console.error("ingredient-scanner error:", error);
    return Response.json(
      { error: "Unable to analyse food label right now. Please try again." },
      { headers: corsHeaders, status: 500 }
    );
  }
});
