import { enforceAiGuard } from "../_shared/aiGuard.ts";
import { getCorsHeaders } from "../_shared/cors.ts";

interface UnifiedRecipeResponse {
  title: string;
  prep_time: string | number;
  cook_time: string | number;
  servings: number | string;
  ingredients: string[];
  instructions: string[];
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  candidate_images?: string[];
}

const MAX_HTML_BYTES = 2 * 1024 * 1024;

function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "::1" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")) return true;
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [, a, b] = ipv4.map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { url } = await req.json().catch(() => ({}));
    const trimmedUrl = typeof url === "string" ? url.trim() : "";

    if (!trimmedUrl) {
      return Response.json(
        { error: "Please provide a valid recipe URL." },
        { status: 400, headers: corsHeaders }
      );
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(trimmedUrl);
    } catch {
      return Response.json(
        { error: "Provided string is not a valid URL." },
        { status: 400, headers: corsHeaders }
      );
    }

    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
      return Response.json(
        { error: "Only HTTP and HTTPS recipe URLs are supported." },
        { status: 400, headers: corsHeaders }
      );
    }

    if (isPrivateOrBlockedHost(parsedUrl.hostname)) {
      return Response.json(
        { error: "This URL host is not permitted." },
        { status: 400, headers: corsHeaders }
      );
    }

    const guard = await enforceAiGuard({ req, corsHeaders, feature: "vision_meal" });
    if (!guard.allowed && guard.response) return guard.response;

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return Response.json(
        { error: "Service temporarily unavailable." },
        { status: 503, headers: corsHeaders }
      );
    }

    let htmlContent = "";
    try {
      const pageResponse = await fetch(parsedUrl.toString(), {
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
          Accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        },
      });

      if (pageResponse.status >= 300 && pageResponse.status < 400) {
        return Response.json(
          { error: "Redirecting recipe URLs are not supported. Please paste the final recipe page URL." },
          { status: 400, headers: corsHeaders }
        );
      }

      if (!pageResponse.ok) {
        return Response.json(
          { error: `Could not load webpage (HTTP ${pageResponse.status}).` },
          { status: 400, headers: corsHeaders }
        );
      }

      const rawBuf = await pageResponse.arrayBuffer();
      if (rawBuf.byteLength > MAX_HTML_BYTES) {
        htmlContent = new TextDecoder().decode(rawBuf.slice(0, MAX_HTML_BYTES));
      } else {
        htmlContent = new TextDecoder().decode(rawBuf);
      }
    } catch {
      return Response.json(
        { error: "Could not fetch the provided recipe URL." },
        { status: 400, headers: corsHeaders }
      );
    }

    // Strip scripts, styles, and heavy non-content tags
    const cleanedHtml = htmlContent
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
      .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
      .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .slice(0, 500000);

    const prompt = `You are a culinary data extractor. Extract the recipe from the provided HTML text and return ONLY a valid, structured JSON object matching the UnifiedRecipe interface.

TARGET JSON SCHEMA:
{
  "title": "Recipe Title",
  "prep_time": "15 mins",
  "cook_time": "25 mins",
  "servings": 4,
  "ingredients": [
    "400g tin chopped tomatoes",
    "200g chicken breast, diced"
  ],
  "instructions": [
    "Heat the pan over medium heat.",
    "Add the diced chicken and cook until browned."
  ],
  "calories": 450,
  "protein": 38,
  "carbs": 24,
  "fats": 12,
  "candidate_images": [
    "https://example.com/image1.jpg",
    "https://example.com/image2.jpg"
  ]
}

STRICT CONSTRAINTS:
1. Enforce UK English spelling at all times (e.g., flavour, colour, savoury).
2. Strictly separate prep_time and cook_time:
   - prep_time: Active hands-on preparation time (e.g. chopping, marinating, mixing, assembling).
   - cook_time: Thermal cooking, baking, simmering, boiling, or roasting duration.
   - Do NOT merge cook_time into prep_time or vice versa. If one is not specified, output "N/A" or a realistic estimate.
3. Servings Extraction:
   - Aggressively search for "Serves X", "Yields X", "Makes X servings", portions, or schema.org "recipeYield" / ld+json metadata to accurately capture servings.
   - Return servings as a clean positive integer number (e.g., 4). If not indicated anywhere, default to 1.
4. Enforce standard UK metric packaging and measurements (e.g., grams (g), kilograms (kg), millilitres (ml), '400g tin' instead of '14oz can', '2 tbsp' instead of cups where appropriate).
5. Strip ALL blogger prose, personal anecdotes, backstory, and promotional fluff. Extract only the concise, actionable steps and ingredients.
6. Numerical macros (calories, protein, carbs, fats) MUST be numbers (per serving). If any macro is not explicitly stated on the webpage, provide your best accurate nutritional estimate based strictly on the listed ingredients, quantities, and servings.
7. In candidate_images, extract up to 5 valid, absolute image URLs found in the HTML that show the finished recipe or cooking steps. Do not include tracking pixels, avatars, or ads.
8. Return ONLY the raw JSON object. Do not include markdown code fences (\`\`\`json or \`\`\`), preamble, or postscript text.

RAW HTML:
${cleanedHtml}`;

    const geminiUrl = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent";

    let response: Response;
    try {
      response = await fetch(geminiUrl, {
        method: "POST",
        signal: AbortSignal.timeout(25000),
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: "application/json",
          },
        }),
      });
    } catch {
      return Response.json(
        { error: "Recipe extraction timed out. Please try again." },
        { status: 502, headers: corsHeaders }
      );
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      console.error("[extract-recipe-url] Upstream error:", response.status, errorText);
      return Response.json(
        { error: "Unable to extract recipe from this webpage." },
        { status: 502, headers: corsHeaders }
      );
    }

    const data = await response.json();
    let output = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();

    if (!output) {
      return Response.json(
        { error: "Unable to extract recipe details. Please try another link." },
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
      return Response.json(
        { error: "Failed to parse Gemini output as JSON.", raw_output: output },
        { status: 500, headers: corsHeaders }
      );
    }

    // Fallback extraction of images from HTML meta tags or img elements if candidate_images is sparse
    const extractedCandidateImages: string[] = Array.isArray(recipe.candidate_images)
      ? recipe.candidate_images.filter((u): u is string => typeof u === "string" && /^https?:\/\//i.test(u))
      : [];

    if (extractedCandidateImages.length < 5) {
      const ogMatch = htmlContent.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
                      htmlContent.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
      if (ogMatch && ogMatch[1] && /^https?:\/\//i.test(ogMatch[1]) && !extractedCandidateImages.includes(ogMatch[1])) {
        extractedCandidateImages.unshift(ogMatch[1]);
      }
    }

    const sanitizedRecipe: UnifiedRecipeResponse = {
      title: typeof recipe.title === "string" ? recipe.title : "Extracted Recipe",
      prep_time: recipe.prep_time ?? "N/A",
      cook_time: recipe.cook_time ?? "N/A",
      servings: Number(recipe.servings) > 0 ? Number(recipe.servings) : 1,
      ingredients: Array.isArray(recipe.ingredients) ? recipe.ingredients.map(String) : [],
      instructions: Array.isArray(recipe.instructions) ? recipe.instructions.map(String) : [],
      calories: Number(recipe.calories) || 0,
      protein: Number(recipe.protein) || 0,
      carbs: Number(recipe.carbs) || 0,
      fats: Number(recipe.fats) || 0,
      candidate_images: extractedCandidateImages.slice(0, 5),
    };

    return Response.json(sanitizedRecipe, {
      status: 200,
      headers: corsHeaders,
    });
  } catch (err: any) {
    return Response.json(
      { error: err?.message || "An unexpected error occurred." },
      { status: 500, headers: corsHeaders }
    );
  }
});
