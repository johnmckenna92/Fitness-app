import { createClient } from "jsr:@supabase/supabase-js@^2";
import { enforceAiGuard } from "../_shared/aiGuard.ts";
import { getCorsHeaders } from "../_shared/cors.ts";

export interface MacroExtractionResponse {
  macros: { calories: number | null; protein: number | null; carbs: number | null; fats: number | null };
  confidence: "high" | "medium" | "low";
  notes: string;
  protocol_notes: string;
}

const MAX_BASE64_BYTES = 6 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);

const SYSTEM_PROMPT = `You are a precise sports nutrition parser. Extract daily prescribed targets for Calories, Protein (g), Carbohydrates (g), and Fats (g) from this document. If a value is missing or unreadable, return null for that specific field. Evaluate your extraction and return a confidence level ('high', 'medium', 'low'). You must extract any qualitative rules, meal timings (e.g., '5 meals a day'), hydration (e.g., '3L water'), or physical targets (e.g., '10k steps') into the protocol_notes string field. Do not leave this empty if qualitative instructions exist. If none exist, return an empty string.`;

const JSON_SCHEMA = {
  type: "OBJECT",
  properties: {
    macros: {
      type: "OBJECT",
      properties: {
        calories: { type: "NUMBER", nullable: true },
        protein: { type: "NUMBER", nullable: true },
        carbs: { type: "NUMBER", nullable: true },
        fats: { type: "NUMBER", nullable: true },
      },
      required: ["calories", "protein", "carbs", "fats"],
    },
    confidence: { type: "STRING", enum: ["high", "medium", "low"] },
    notes: { type: "STRING" },
    protocol_notes: { type: "STRING" },
  },
  required: ["macros", "confidence", "notes", "protocol_notes"],
};

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405, headers: corsHeaders });

  const fallback: MacroExtractionResponse = {
    macros: { calories: null, protein: null, carbs: null, fats: null },
    confidence: "low",
    notes: "Unable to parse document targets. Please verify and enter manually.",
    protocol_notes: "",
  };

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return Response.json({ error: "Unauthorized" }, { status: 401, headers: corsHeaders });

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return Response.json({ error: "Server configuration error" }, { status: 500, headers: corsHeaders });
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) return Response.json({ error: "Unauthorized" }, { status: 401, headers: corsHeaders });

    const adminDb = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: callerProfile } = await adminDb.from("profiles").select("role, is_super_admin").eq("id", user.id).maybeSingle();
    if (callerProfile?.role !== "trainer" && callerProfile?.is_super_admin !== true) {
      return Response.json({ error: "Forbidden: Trainer access required." }, { status: 403, headers: corsHeaders });
    }

    const { filePath, fileBase64, mimeType } = await req.json().catch(() => ({}));
    let base64Data = typeof fileBase64 === "string" ? fileBase64.trim() : "";
    let detectedMime = typeof mimeType === "string" && ALLOWED_MIME_TYPES.has(mimeType) ? mimeType : "application/pdf";

    if (!base64Data && typeof filePath === "string" && filePath.trim()) {
      const cleanPath = filePath.trim().replace(/^\/+/, "");
      if (cleanPath.includes("..") || !cleanPath.startsWith(`${user.id}/`)) {
        return Response.json({ error: "Forbidden: Invalid document path." }, { status: 403, headers: corsHeaders });
      }
      const { data, error } = await adminDb.storage.from("pt-plans").download(cleanPath);
      if (error || !data) {
        fallback.notes = "Document could not be retrieved. Please enter targets manually.";
        return Response.json(fallback, { status: 404, headers: corsHeaders });
      }
      if (data.size > MAX_BASE64_BYTES) return Response.json({ error: "Document exceeds maximum size limit." }, { status: 413, headers: corsHeaders });
      detectedMime = ALLOWED_MIME_TYPES.has(data.type) ? data.type : detectedMime;
      const buf = new Uint8Array(await data.arrayBuffer());
      let binary = "";
      for (let i = 0; i < buf.byteLength; i++) binary += String.fromCharCode(buf[i]);
      base64Data = btoa(binary);
    }

    if (!base64Data) {
      fallback.notes = "No file content was provided for scanning.";
      return Response.json(fallback, { status: 400, headers: corsHeaders });
    }
    if (base64Data.length > MAX_BASE64_BYTES) return Response.json({ error: "Payload exceeds maximum size limit." }, { status: 413, headers: corsHeaders });

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      fallback.notes = "Smart document import is currently unavailable. Please enter targets manually.";
      return Response.json(fallback, { status: 503, headers: corsHeaders });
    }

    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent", {
      method: "POST",
      signal: AbortSignal.timeout(25000),
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ parts: [{ inline_data: { mime_type: detectedMime, data: base64Data } }, { text: "Extract daily prescribed targets for calories, protein, carbs, and fats." }] }],
        generationConfig: { response_mime_type: "application/json", response_schema: JSON_SCHEMA },
      }),
    });

    if (!res.ok) {
      console.error("[parse-pt-plan] Upstream error:", res.status);
      fallback.notes = "Document import request failed. Please check manually.";
      return Response.json(fallback, { status: 200, headers: corsHeaders });
    }

    const result = await res.json();
    const raw = result.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!raw) return Response.json(fallback, { status: 200, headers: corsHeaders });

    const parsed = JSON.parse(raw.replace(/^```json/, "").replace(/^```/, "").replace(/```$/, "").trim());
    return Response.json({
      macros: {
        calories: typeof parsed.macros?.calories === "number" ? parsed.macros.calories : null,
        protein: typeof parsed.macros?.protein === "number" ? parsed.macros.protein : null,
        carbs: typeof parsed.macros?.carbs === "number" ? parsed.macros.carbs : null,
        fats: typeof parsed.macros?.fats === "number" ? parsed.macros.fats : null,
      },
      confidence: ["high", "medium", "low"].includes(parsed.confidence) ? parsed.confidence : "low",
      notes: typeof parsed.notes === "string" ? parsed.notes : "",
      protocol_notes: typeof parsed.protocol_notes === "string" ? parsed.protocol_notes : "",
    } satisfies MacroExtractionResponse, { status: 200, headers: corsHeaders });
  } catch (err: unknown) {
    console.error("[parse-pt-plan] Exception:", err);
    fallback.notes = "Processing error. Please enter targets manually.";
    return Response.json(fallback, { status: 200, headers: corsHeaders });
  }
});


    const guard = await enforceAiGuard({ req, corsHeaders, feature: "vision_meal", userClient, userId: user.id });
    if (!guard.allowed && guard.response) return guard.response;
