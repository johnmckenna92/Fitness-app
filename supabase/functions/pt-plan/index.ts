import { enforceAiGuard } from "../_shared/aiGuard.ts";
import { getCorsHeaders } from "../_shared/cors.ts";

const MAX_IMAGE_BASE64_BYTES = 5 * 1024 * 1024;

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { imageBase64, mimeType = "image/jpeg", goals } = await req.json().catch(() => ({}));

    if (!imageBase64 || typeof imageBase64 !== "string") {
      return Response.json(
        { error: "No image provided" },
        { status: 400, headers: corsHeaders }
      );
    }

    if (imageBase64.length > MAX_IMAGE_BASE64_BYTES) {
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
        { error: "Document import service is temporarily unavailable." },
        { status: 503, headers: corsHeaders }
      );
    }

    const cleanImage = imageBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, "");

    const userGoals =
      Array.isArray(goals) && goals.length > 0
        ? goals.join(", ")
        : typeof goals === "string" && goals.trim()
        ? goals.trim()
        : "General Fitness & Health";

    const systemGoalsPrefix = `SYSTEM: The user's fitness goals are ${userGoals}. Tailor your entire breakdown, tone, and recommendations to actively support these goals.\n\n`;

    const prompt = `${systemGoalsPrefix}You are an expert UK sports nutrition specialist.
Analyse this personal trainer (PT) plan, macro target sheet, or nutrition document.
Extract exact numbers matching the database schema for daily targets:
- calories: target total calories (number or null)
- protein: target protein in grams (number or null)
- carbs: target carbs in grams (number or null)
- fats: target fats in grams (number or null)
- meals_per_day: number of meals per day between 3 and 6 if specified (e.g. "4 meals a day" -> 4), otherwise null
- pt_notes: concise text string covering all dietary constraints, rules, forbidden foods, workout guidelines, and coach instructions.

If a range is given for any target, take the upper value.
Respond ONLY with a valid, raw JSON object matching this exact structure:
{
  "calories": 2400,
  "protein": 180,
  "carbs": 220,
  "fats": 70,
  "meals_per_day": 4,
  "pt_notes": "string with dietary rules and guidelines"
}`;

    const geminiUrl = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent";

    let response: Response;
    try {
      response = await fetch(geminiUrl, {
        method: "POST",
        signal: AbortSignal.timeout(25000),
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                { inlineData: { mimeType, data: cleanImage } },
                { text: prompt },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
          },
        }),
      });
    } catch {
      return Response.json(
        { error: "Document import timed out. Please try again." },
        { status: 502, headers: corsHeaders }
      );
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      console.error("[pt-plan] Upstream error:", response.status, errorText);
      return Response.json(
        { error: "Unable to parse document right now. Please try again." },
        { status: 502, headers: corsHeaders }
      );
    }

    const data = await response.json();
    const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";

    if (!rawJson) {
      return Response.json(
        { error: "Unable to extract targets from document." },
        { status: 502, headers: corsHeaders }
      );
    }

    const cleaned = rawJson.replace(/^```json\s*/i, "").replace(/\s*```$/, "").trim();
    const parsed = JSON.parse(cleaned);

    const extractedNotes = parsed.pt_notes ?? parsed.protocol_notes ?? parsed.notes ?? null;

    return Response.json(
      {
        ...parsed,
        pt_notes: extractedNotes,
        protocol_notes: extractedNotes,
        notes: extractedNotes,
      },
      {
        headers: corsHeaders,
        status: 200,
      }
    );
  } catch (error: any) {
    console.error("pt-plan error:", error);
    return Response.json(
      { error: "Unable to parse document right now. Please try again." },
      { headers: corsHeaders, status: 500 }
    );
  }
});

