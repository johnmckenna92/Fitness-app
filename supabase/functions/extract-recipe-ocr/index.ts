import { enforceAiGuard, enforceFeatureEntitlement } from "../_shared/aiGuard.ts";
import { getCorsHeaders } from "../_shared/cors.ts";

const MAX_IMAGE_BASE64_BYTES = 5 * 1024 * 1024;

interface UnifiedRecipeResponse {
  title: string;
  servings: number;
  prep_time: string | number;
  ingredients: string[];
  instructions: string[];
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  image_type?: "screenshot" | "book_page" | "actual_food";
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (req.method !== "POST") {
      return Response.json(
        { error: "Method not allowed. Use POST." },
        { status: 405, headers: corsHeaders }
      );
    }

    const { images } = await req.json().catch(() => ({}));

    if (!Array.isArray(images) || images.length === 0 || images.length > 5) {
      return Response.json(
        { error: "Invalid payload: 'images' must be an array of 1 to 5 base64 strings." },
        { status: 400, headers: corsHeaders }
      );
    }

    const entitlement = await enforceFeatureEntitlement({
      req,
      corsHeaders,
      requiredSuite: "smart_kitchen",
      legacyKeys: ["smart_label_scanner", "recipe_ocr"],
      allowStandalonePro: true,
      featureLabel: "Smart Recipe Scanner",
    });
    if (!entitlement.allowed && entitlement.response) return entitlement.response;

    const guard = await enforceAiGuard({
      req,
      corsHeaders,
      feature: "vision_meal",
      userId: entitlement.userId,
    });
    if (!guard.allowed && guard.response) return guard.response;

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return Response.json(
        { error: "Recipe scanner service is temporarily unavailable." },
        { status: 503, headers: corsHeaders }
      );
    }

    const imageParts = [];
    for (let i = 0; i < images.length; i++) {
      const rawImage = images[i];
      if (typeof rawImage !== "string" || !rawImage.trim()) {
        return Response.json(
          { error: `Invalid image at index ${i}: Base64 string expected.` },
          { status: 400, headers: corsHeaders }
        );
      }
      if (rawImage.length > MAX_IMAGE_BASE64_BYTES) {
        return Response.json(
          { error: "Image payload exceeds maximum size limit." },
          { status: 413, headers: corsHeaders }
        );
      }

      let mimeType = "image/jpeg";
      let base64Data = rawImage.trim();
      const match = base64Data.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,(.+)$/s);
      if (match) {
        mimeType = match[1];
        base64Data = match[2];
      }

      imageParts.push({
        inlineData: {
          mimeType,
          data: base64Data,
        },
      });
    }

    const promptText = `You are a factual UK nutrition and recipe data extractor. Read the provided nutrition label, handwritten note, or meal summary screenshot(s) and return ONLY a valid structured JSON object matching the target schema.

TARGET JSON SCHEMA:
{
  "title": "Recipe Title",
  "servings": 1,
  "prep_time": "15 mins",
  "ingredients": ["400g tin chopped tomatoes", "200g chicken breast, diced"],
  "instructions": [],
  "calories": 450,
  "protein": 38,
  "carbs": 24,
  "fats": 12,
  "image_type": "screenshot"
}

STRICT CONSTRAINTS:
1. Enforce UK English spelling at all times (e.g. flavour, colour, savoury, courgette, aubergine).
2. Normalise all measurements and packaging to standard UK metric units (grams 'g', millilitres 'ml', '400g tin' instead of '14oz can').
3. Extract STRICTLY FACTUAL data only: title, servings (integer 1..20, default 1), ingredient list/quantities, and macros per serving.
4. NEVER copy copyrighted prose, blog stories, editorial descriptions, or third-party app brand names. Only include "instructions" when brief factual method steps are explicitly written in a handwritten note or user printout; otherwise return [].
5. Numerical macros (calories, protein, carbs, fats) MUST be numbers per serving. If any macro is missing, estimate strictly from the listed factual ingredients and quantities.
6. Classify the image(s) into "image_type": 'screenshot' (digital UI/meal summary/nutrition label screenshot), 'book_page' (printed card/handwritten note), or 'actual_food' (photo of plated food).
7. Return ONLY the raw JSON object without markdown fences or preamble.`;

    const contents = [
      {
        role: "user",
        parts: [{ text: promptText }, ...imageParts],
      },
    ];

    const geminiUrl = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent";

    let response: Response;
    try {
      response = await fetch(geminiUrl, {
        method: "POST",
        signal: AbortSignal.timeout(25000),
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents,
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 3072,
            responseMimeType: "application/json",
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
      });
    } catch {
      return Response.json(
        { error: "Recipe scanner timed out. Please try again." },
        { status: 502, headers: corsHeaders }
      );
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      console.error("[extract-recipe-ocr] Upstream error:", response.status, errorText);
      return Response.json(
        { error: "Unable to process recipe images. Please try again." },
        { status: 502, headers: corsHeaders }
      );
    }

    const data = await response.json();
    const candidateParts = Array.isArray(data.candidates?.[0]?.content?.parts)
      ? data.candidates[0].content.parts
      : [];
    let output = candidateParts
      .filter((p: any) => !p.thought && typeof p.text === "string")
      .map((p: any) => p.text)
      .join("")
      .trim();

    if (!output) {
      return Response.json(
        { error: "Unable to extract recipe details. Please try clearer photos." },
        { status: 502, headers: corsHeaders }
      );
    }

    if (output.startsWith("```json")) {
      output = output.slice(7);
    } else if (output.startsWith("```")) {
      output = output.slice(3);
    }
    if (output.endsWith("```")) {
      output = output.slice(0, -3);
    }
    output = output.trim();

    let recipe: UnifiedRecipeResponse;
    try {
      recipe = JSON.parse(output);
    } catch {
      console.error("[extract-recipe-ocr] Failed to parse structured output");
      return Response.json(
        { error: "Unable to extract recipe details. Please try clearer photos." },
        { status: 500, headers: corsHeaders }
      );
    }

    let detectedImageType: "screenshot" | "book_page" | "actual_food" = "screenshot";
    if (recipe.image_type === "actual_food" || recipe.image_type === "book_page") {
      detectedImageType = recipe.image_type;
    }

    const rawServings = Number(recipe.servings);
    const clampedServings = Number.isFinite(rawServings)
      ? Math.min(20, Math.max(1, Math.round(rawServings)))
      : 1;

    const sanitizedRecipe: UnifiedRecipeResponse = {
      title: typeof recipe.title === "string" && recipe.title.trim() ? recipe.title.trim() : "Scanned Recipe",
      servings: clampedServings,
      prep_time: recipe.prep_time ?? "N/A",
      ingredients: Array.isArray(recipe.ingredients) ? recipe.ingredients.map(String) : [],
      instructions: Array.isArray(recipe.instructions) ? recipe.instructions.map(String) : [],
      calories: Math.max(0, Math.round(Number(recipe.calories) || 0)),
      protein: Math.max(0, Math.round(Number(recipe.protein) || 0)),
      carbs: Math.max(0, Math.round(Number(recipe.carbs) || 0)),
      fats: Math.max(0, Math.round(Number(recipe.fats) || 0)),
      image_type: detectedImageType,
    };

    return Response.json(sanitizedRecipe, {
      status: 200,
      headers: corsHeaders,
    });
  } catch (err: any) {
    console.error("[extract-recipe-ocr] Unexpected error:", err);
    return Response.json(
      { error: "Unable to extract recipe details right now. Please try again." },
      { status: 500, headers: corsHeaders }
    );
  }
});
