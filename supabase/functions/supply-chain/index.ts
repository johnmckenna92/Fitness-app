import { enforceAiGuard } from "../_shared/aiGuard.ts";
import { getCorsHeaders } from "../_shared/cors.ts";

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { ingredients } = await req.json().catch(() => ({}));

    if (!ingredients || !Array.isArray(ingredients) || ingredients.length === 0 || ingredients.length > 250) {
      return Response.json(
        { error: "Invalid or empty ingredients array provided." },
        { status: 400, headers: corsHeaders }
      );
    }

    const guard = await enforceAiGuard({ req, corsHeaders, feature: "shopping_optimiser" });
    if (!guard.allowed && guard.response) return guard.response;

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return Response.json(
        { error: "Grocery optimiser service is temporarily unavailable." },
        { status: 503, headers: corsHeaders }
      );
    }

    const systemInstruction =
      "You are a UK supermarket grocery optimiser. Group the provided ingredients by UK supermarket aisle (e.g. 'Produce & Fresh', 'Meat, Fish & Poultry', 'Dairy & Eggs', 'Tins, Grains & Pantry', 'Bakery & Other'). Combine duplicates and convert quantities into standard UK supermarket pack sizes (g, kg, ml, litres, 400g tins, 6-pack eggs) using UK English spelling (courgette, aubergine, mince, flavour). Return ONLY a JSON array of objects with 'aisle' and 'items' (array of strings).";

    const userContent = `Weekly Protocol Raw Ingredients:\n${JSON.stringify(ingredients)}`;

    let response: Response;
    try {
      response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
        {
          method: "POST",
          signal: AbortSignal.timeout(20000),
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: systemInstruction }],
            },
            contents: [
              {
                role: "user",
                parts: [{ text: userContent }],
              },
            ],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 2048,
              responseMimeType: "application/json",
              responseSchema: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    aisle: { type: "STRING" },
                    items: {
                      type: "ARRAY",
                      items: { type: "STRING" },
                    },
                  },
                  required: ["aisle", "items"],
                },
              },
            },
          }),
        }
      );
    } catch {
      return Response.json(
        { error: "Grocery optimiser timed out. Please try again." },
        { status: 502, headers: corsHeaders }
      );
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      console.error(`[supply-chain] Upstream error (${response.status}):`, errorText);
      return Response.json(
        { error: "Grocery optimiser is temporarily unavailable." },
        { status: 502, headers: corsHeaders }
      );
    }

    const data = await response.json();
    const parts = Array.isArray(data.candidates?.[0]?.content?.parts)
      ? data.candidates[0].content.parts
      : [];
    const outputText = parts
      .filter((p: any) => !p.thought && typeof p.text === "string")
      .map((p: any) => p.text)
      .join("")
      .trim();

    if (!outputText) {
      return Response.json(
        { error: "Unable to organise grocery list right now." },
        { status: 502, headers: corsHeaders }
      );
    }

    const cleaned = outputText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();

    const parsed = JSON.parse(cleaned);
    const items = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.aisles)
      ? parsed.aisles
      : Array.isArray(parsed?.sections)
      ? parsed.sections
      : Array.isArray(parsed?.items)
      ? parsed.items
      : [];

    return Response.json(items, {
      headers: corsHeaders,
      status: 200,
    });
  } catch (error: any) {
    console.error("[supply-chain] Unhandled error:", error?.message || error);
    return Response.json(
      { error: error?.message || "Failed to optimize grocery list." },
      { headers: corsHeaders, status: 500 }
    );
  }
});


