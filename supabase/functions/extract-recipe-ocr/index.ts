import { enforceAiGuard } from "../_shared/aiGuard.ts";
import { getCorsHeaders } from "../_shared/cors.ts";

const MAX_IMAGE_BASE64_BYTES = 5 * 1024 * 1024;

interface UnifiedRecipeResponse {
  title: string;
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

    const guard = await enforceAiGuard({ req, corsHeaders, feature: "vision_meal" });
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

    const promptText = `You are an expert culinary OCR extractor. Read the provided screenshots/images, deduce the complete recipe, and return ONLY a valid, structured JSON object matching the target schema.

TARGET JSON SCHEMA:
{
  "title": "Recipe Title",
  "prep_time": "15 mins",
  "ingredients": ["400g tin chopped tomatoes", "200g chicken breast, diced"],
  "instructions": ["Heat the pan over medium heat.", "Add diced chicken and cook until browned."],
  "calories": 450,
  "protein": 38,
  "carbs": 24,
  "fats": 12,
  "image_type": "screenshot"
}

STRICT CONSTRAINTS:
1. Enforce UK English spelling at all times (e.g. flavour, colour, savoury).
2. Convert all measurements and packaging to standard UK metrics (e.g. grams (g), millilitres (ml), '400g tin' instead of '14oz can', tablespoons instead of cups where appropriate).
3. Extract concise, actionable ingredients and step-by-step instructions.
4. Numerical macros (calories, protein, carbs, fats) MUST be numbers per serving. If any macro is missing from the screenshots, provide your best accurate nutritional estimate based strictly on the listed ingredients and quantities.
5. Classify the uploaded image(s) into "image_type" with one of three exact values: 'screenshot' (if it looks like a mobile/desktop digital screenshot, website UI, or social media capture), 'book_page' (if it looks like a printed cookbook, magazine, physical recipe card, or printed paper text), or 'actual_food' (if it is primarily a photo of a cooked meal, prepared food, or plated dish).
6. Return ONLY the raw JSON object. Do not include markdown code fences (\`\`\`json or \`\`\`), conversational preamble, or postscript text.`;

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
            responseMimeType: "application/json",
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
    let output = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();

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

    const sanitizedRecipe: UnifiedRecipeResponse = {
      title: typeof recipe.title === "string" ? recipe.title : "Extracted Recipe",
      prep_time: recipe.prep_time ?? "N/A",
      ingredients: Array.isArray(recipe.ingredients) ? recipe.ingredients.map(String) : [],
      instructions: Array.isArray(recipe.instructions) ? recipe.instructions.map(String) : [],
      calories: Number(recipe.calories) || 0,
      protein: Number(recipe.protein) || 0,
      carbs: Number(recipe.carbs) || 0,
      fats: Number(recipe.fats) || 0,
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
