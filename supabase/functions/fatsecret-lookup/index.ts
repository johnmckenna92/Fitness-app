import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";

const OFF_USER_AGENT = "MacroStack/1.0 (https://macrostack.co.uk)";
const OFF_PRODUCT_FIELDS =
  "code,product_name,brands,quantity,serving_size,serving_quantity,serving_quantity_unit,nutrition_data_per,nutriments,image_front_url,image_url";
const OFF_SEARCH_FIELDS =
  "code,product_name,brands,quantity,nutrition_data_per,nutriments,image_front_url,image_url";

function enforceHttps(url: string | null | undefined): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.startsWith("http://")) return "https://" + trimmed.slice(7);
  if (trimmed.startsWith("//")) return "https:" + trimmed;
  return trimmed;
}

function round1(val: number): number {
  return Math.round((Number.isFinite(val) ? val : 0) * 10) / 10;
}

function num(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function extractKcal100g(n: Record<string, unknown>): number {
  const kcal = num(n["energy-kcal_100g"]);
  if (kcal > 0) return kcal;
  const kj = num(n["energy-kj_100g"] ?? n["energy_100g"]);
  return kj > 0 ? Math.round(kj / 4.184) : 0;
}

function extractSodiumMg100g(n: Record<string, unknown>): number {
  const sodiumG = num(n["sodium_100g"]);
  if (sodiumG > 0) return Math.round(sodiumG * 1000);
  const saltG = num(n["salt_100g"]);
  return saltG > 0 ? Math.round(saltG * 400) : 0;
}

function parsePackSize(raw: string | null | undefined): { amount: number; unit: "ml" | "g" } | null {
  if (!raw || typeof raw !== "string") return null;
  const match = raw.match(/(\d+(?:\.\d+)?)\s*(ml|l|g|kg)\b/i);
  if (!match) return null;
  const amount = Number(match[1]);
  const unitRaw = match[2].toLowerCase();
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (unitRaw === "l") return { amount: Math.round(amount * 1000 * 10) / 10, unit: "ml" };
  if (unitRaw === "kg") return { amount: Math.round(amount * 1000 * 10) / 10, unit: "g" };
  return { amount, unit: unitRaw === "ml" ? "ml" : "g" };
}
function sanitiseSearchTerm(raw: string): string {
  return raw.replace(/[+\-=&|><!(){}[\]^"~*?:\\/]/g, " ").replace(/\s+/g, " ").trim();
}

function normaliseBrand(raw: unknown): string | undefined {
  let candidate: string | undefined;
  let fromTag = false;
  if (Array.isArray(raw)) {
    const first = raw.find((v): v is string => typeof v === "string" && v.trim().length > 0);
    candidate = first?.trim();
    fromTag = true;
  } else if (typeof raw === "string") {
    candidate = raw
      .split(",")
      .map((s) => s.trim())
      .find((s) => s.length > 0);
  }
  if (!candidate) return undefined;
  const hasPrefix = /^[a-z]{2}:/i.test(candidate);
  if (hasPrefix) {
    candidate = candidate.replace(/^[a-z]{2}:/i, "");
    fromTag = true;
  }
  if (fromTag) candidate = candidate.replace(/-/g, " ");
  candidate = candidate.replace(/\s+/g, " ").trim();
  if (!candidate) return undefined;
  if (candidate === candidate.toLowerCase()) {
    candidate = candidate.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
  }
  return candidate;
}

const MACRO_NUTRIMENT_KEYS = [
  "energy-kcal_100g",
  "energy-kj_100g",
  "energy_100g",
  "proteins_100g",
  "carbohydrates_100g",
  "fat_100g",
] as const;

function hasAnyMacroField(nutriments: unknown): boolean {
  if (!nutriments || typeof nutriments !== "object") return false;
  const n = nutriments as Record<string, unknown>;
  return MACRO_NUTRIMENT_KEYS.some((key) => {
    const val = n[key];
    return val !== null && val !== undefined && val !== "" && Number.isFinite(Number(val));
  });
}

async function searchOffBranded(query: string) {
  const clean = sanitiseSearchTerm(query);
  if (!clean) return [];
  const url = new URL("https://search.openfoodfacts.org/search");
  url.searchParams.set("q", `(${clean}) AND countries:"en:united-kingdom"`);
  url.searchParams.set("page_size", "15");
  url.searchParams.set("fields", OFF_SEARCH_FIELDS);
  try {
    const res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(6000),
      headers: { "User-Agent": OFF_USER_AGENT },
    });
    if (!res.ok) return [];
    const data = await res.json();
    const hits = Array.isArray(data?.hits) ? data.hits : [];
    return hits
      .filter((h: any) => h?.code && h?.product_name && hasAnyMacroField(h?.nutriments))
      .slice(0, 10)
      .map((h: any) => {
        const n = h.nutriments || {};
        return {
          food_id: `off:${String(h.code)}`,
          food_name: String(h.product_name),
          brand_name: normaliseBrand(h.brands),
          food_type: "Brand",
          food_description: `Per 100g - Calories: ${Math.round(extractKcal100g(n))}kcal | Fat: ${round1(num(n.fat_100g))}g | Carbs: ${round1(num(n.carbohydrates_100g))}g | Protein: ${round1(num(n.proteins_100g))}g`,
          image_url: enforceHttps(h.image_front_url || h.image_url || null),
        };
      });
  } catch (err) {
    console.warn("[fatsecret-lookup] OFF Search-a-licious degraded:", err);
    return [];
  }
}

function mapCofidRowToFood(row: any) {
  const unit = row.is_liquid ? "ml" : "g";
  const servings: any[] = [
    {
      serving_id: `100${unit}`,
      serving_description: `100 ${unit}`,
      metric_serving_amount: "100.000",
      metric_serving_unit: unit,
      calories: String(Math.round(num(row.calories_kcal))),
      carbohydrate: String(round1(num(row.carbs_g))),
      protein: String(round1(num(row.protein_g))),
      fat: String(round1(num(row.fat_g))),
      saturated_fat: String(round1(num(row.saturated_fat_g))),
      sugar: String(round1(num(row.sugar_g))),
      sodium: String(Math.round(num(row.sodium_mg))),
    },
  ];
  const defAmt = num(row.default_serving_g);
  if (defAmt > 0 && defAmt !== 100) {
    const scale = defAmt / 100;
    servings.unshift({
      serving_id: `default_${defAmt}${unit}`,
      serving_description: row.default_serving_desc || `${defAmt}${unit}`,
      metric_serving_amount: String(defAmt),
      metric_serving_unit: unit,
      calories: String(Math.round(num(row.calories_kcal) * scale)),
      carbohydrate: String(round1(num(row.carbs_g) * scale)),
      protein: String(round1(num(row.protein_g) * scale)),
      fat: String(round1(num(row.fat_g) * scale)),
      saturated_fat: String(round1(num(row.saturated_fat_g) * scale)),
      sugar: String(round1(num(row.sugar_g) * scale)),
      sodium: String(Math.round(num(row.sodium_mg) * scale)),
    });
  }
  return {
    food_id: `cofid:${row.food_code}`,
    food_name: row.food_name,
    food_type: "Generic",
    image_url: null,
    servings: { serving: servings },
  };
}

function mapOffProductToFood(p: any, fallbackCode: string) {
  const n = p?.nutriments || {};
  const isLiquid =
    p?.nutrition_data_per === "100ml" ||
    String(p?.serving_quantity_unit || "").toLowerCase() === "ml" ||
    /\b\d+(?:\.\d+)?\s*m?l\b/i.test(String(p?.quantity || p?.serving_size || ""));
  const baseUnit = isLiquid ? "ml" : "g";

  const kcal100 = extractKcal100g(n);
  const carbs100 = num(n.carbohydrates_100g);
  const protein100 = num(n.proteins_100g);
  const fat100 = num(n.fat_100g);
  const satFat100 = num(n["saturated-fat_100g"]);
  const sugar100 = num(n.sugars_100g);
  const sodium100 = extractSodiumMg100g(n);

  const servings: any[] = [
    {
      serving_id: `100${baseUnit}`,
      serving_description: `100 ${baseUnit}`,
      metric_serving_amount: "100.000",
      metric_serving_unit: baseUnit,
      calories: String(Math.round(kcal100)),
      carbohydrate: String(round1(carbs100)),
      protein: String(round1(protein100)),
      fat: String(round1(fat100)),
      saturated_fat: String(round1(satFat100)),
      sugar: String(round1(sugar100)),
      sodium: String(sodium100),
    },
  ];

  const qtyAmount = num(p?.serving_quantity);
  const qtyUnit = String(p?.serving_quantity_unit || "").toLowerCase() === "ml" ? "ml" : baseUnit;
  const parsedPack = qtyAmount > 0 ? { amount: qtyAmount, unit: qtyUnit } : parsePackSize(p?.serving_size || p?.quantity);

  if (parsedPack && parsedPack.amount > 0 && parsedPack.amount !== 100) {
    const scale = parsedPack.amount / 100;
    const hasServingNutriments = num(n["energy-kcal_serving"]) > 0 && qtyAmount > 0;
    servings.unshift({
      serving_id: `pack_${parsedPack.amount}${parsedPack.unit}`,
      serving_description:
        p?.serving_size?.trim() ||
        (parsedPack.unit === "ml" ? `1 pack (${parsedPack.amount}ml)` : `1 serving (${parsedPack.amount}g)`),
      metric_serving_amount: String(parsedPack.amount),
      metric_serving_unit: parsedPack.unit,
      calories: String(Math.round(hasServingNutriments ? num(n["energy-kcal_serving"]) : kcal100 * scale)),
      carbohydrate: String(hasServingNutriments ? num(n.carbohydrates_serving) : round1(carbs100 * scale)),
      protein: String(hasServingNutriments ? num(n.proteins_serving) : round1(protein100 * scale)),
      fat: String(hasServingNutriments ? num(n.fat_serving) : round1(fat100 * scale)),
      saturated_fat: String(hasServingNutriments ? num(n["saturated-fat_serving"]) : round1(satFat100 * scale)),
      sugar: String(hasServingNutriments ? num(n.sugars_serving) : round1(sugar100 * scale)),
      sodium: String(hasServingNutriments ? Math.round(num(n.sodium_serving) * 1000) : Math.round(sodium100 * scale)),
    });
  }

  return {
    food_id: `off:${String(p?.code || fallbackCode)}`,
    food_name: p?.product_name || "Unknown Product",
    brand_name: normaliseBrand(p?.brands),
    food_type: "Brand",
    image_url: enforceHttps(p?.image_front_url || p?.image_url || null),
    servings: { serving: servings },
  };
}

async function fetchOffProduct(barcode: string) {
  const cleanBarcode = barcode.replace(/^off:/i, "").trim();
  if (!cleanBarcode) return null;
  const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(cleanBarcode)}.json?fields=${OFF_PRODUCT_FIELDS}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(8000),
        headers: { "User-Agent": OFF_USER_AGENT },
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data?.status === 1 && data?.product) return mapOffProductToFood(data.product, cleanBarcode);
      return null;
    } catch (err) {
      const isTimeout =
        err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
      if (isTimeout && attempt === 0) {
        console.warn("[fatsecret-lookup] OFF barcode fetch timed out; retrying once:", cleanBarcode);
        continue;
      }
      throw err;
    }
  }
  return null;
}



Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  let isBarcodeRequest = false;

  // Global try/catch block ensuring all errors include CORS headers
  try {
    // Request parsing
    const rawText = await req.text();

    let body: any = {};
    try {
      body = JSON.parse(rawText);
    } catch (parseErr: any) {
      console.error("JSON Parse Error on incoming body:", parseErr?.stack || parseErr, "Raw Text:", rawText);
    }

    const barcode = body.barcode || body.barcode_number || body.upc || body.gtin;
    if (barcode) {
      isBarcodeRequest = true;
    }
    const query = body.query || body.search || body.search_expression;
    const foodIdParam = body.food_id || body.foodId;

    if (!barcode && !query && !foodIdParam) {
      return Response.json(
        { error: "Missing required 'barcode', 'query', or 'food_id' parameter in request body" },
        { status: 400, headers: corsHeaders }
      );
    }

    // Server-Side Rate Limiter via atomic increment_rate_limit RPC (10 requests per 60 seconds)
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return Response.json({ error: "Missing Authorization header" }, { status: 401, headers: corsHeaders });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    if (!supabaseUrl || !supabaseAnonKey) {
      return Response.json({ error: "Server configuration error." }, { status: 500, headers: corsHeaders });
    }

    const supabase = createClient(
      supabaseUrl,
      supabaseAnonKey,
      { global: { headers: { Authorization: authHeader } } }
    );

    let userId: string | null = null;
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const { data: userData, error: authErr } = await supabase.auth.getUser(token || undefined);
    if (!authErr && userData?.user) {
      userId = userData.user.id;
    } else {
      return Response.json({ error: "Unauthorized" }, { status: 401, headers: corsHeaders });
    }

    if (userId) {
      const { data: banProfile, error: banErr } = await supabase
        .from("profiles")
        .select("is_banned, banned_reason")
        .eq("id", userId)
        .maybeSingle();

      if (banErr) {
        console.error("[fatsecret-lookup] Ban check error:", banErr.message);
      } else if (banProfile?.is_banned) {
        return Response.json(
          {
            error:
              banProfile.banned_reason ||
              "Your account has been suspended. Please contact support.",
          },
          { status: 403, headers: corsHeaders }
        );
      }

      const { data: allowed, error: rpcError } = await supabase.rpc(
        "increment_rate_limit",
        {
          p_user_id: userId,
          p_endpoint: "fatsecret-lookup",
          p_limit: 10,
          p_window_seconds: 60,
        }
      );

      if (rpcError) {
        console.error("Rate limit check error:", rpcError);
      } else if (allowed === false) {
        return Response.json(
          { error: "Too Many Requests. Please wait a moment before trying again." },
          { status: 429, headers: corsHeaders }
        );
      }
    }

    // 1. Barcode Lookup (OFF v2 Primary)
    if (barcode) {
      const cleanBarcode = String(barcode).trim();
      const offFood = await fetchOffProduct(cleanBarcode);
      if (offFood) {
        return Response.json(
          { food: offFood, image_url: offFood.image_url },
          { status: 200, headers: corsHeaders }
        );
      }
      return Response.json({ food: null, foods: { food: [] } }, { status: 200, headers: corsHeaders });
    }

    // 2. Detail Lookup (cofid: | off: | 8-14 digit barcode)
    if (foodIdParam) {
      const rawId = String(foodIdParam).trim();
      if (rawId.startsWith("cofid:")) {
        const foodCode = rawId.slice("cofid:".length);
        const { data: row, error: cofidErr } = await supabase
          .from("uk_cofid_foods")
          .select("*")
          .eq("food_code", foodCode)
          .maybeSingle();

        if (cofidErr) {
          console.error("[fatsecret-lookup] CoFID detail error:", cofidErr.message);
          return Response.json({ food: null }, { status: 200, headers: corsHeaders });
        }
        if (!row) {
          return Response.json({ food: null }, { status: 200, headers: corsHeaders });
        }
        const food = mapCofidRowToFood(row);
        return Response.json({ food, image_url: null }, { status: 200, headers: corsHeaders });
      }

      if (rawId.startsWith("off:") || /^\d{8,14}$/.test(rawId)) {
        const offFood = await fetchOffProduct(rawId);
        if (offFood) {
          return Response.json(
            { food: offFood, image_url: offFood.image_url },
            { status: 200, headers: corsHeaders }
          );
        }
        return Response.json({ food: null }, { status: 200, headers: corsHeaders });
      }

      // Legacy <8-digit FatSecret ID
      return Response.json({ food: null }, { status: 200, headers: corsHeaders });
    }

    // 3. Text Search (UK CoFID primary + OFF UK branded Search-a-licious)
    const searchExpr = String(query || "").trim();
    const limit = Math.min(25, Math.max(1, Number(body.max_results) || 15));

    const [cofidRes, offHits] = await Promise.all([
      supabase.rpc("search_uk_cofid_foods", {
        search_query: searchExpr,
        match_limit: Math.min(limit, 12),
      }),
      searchOffBranded(searchExpr),
    ]);

    if (cofidRes.error) {
      console.error("[fatsecret-lookup] CoFID search error:", cofidRes.error.message);
    }

    const cofidHits = (Array.isArray(cofidRes.data) ? cofidRes.data : []).map((row: any) => ({
      food_id: `cofid:${row.food_code}`,
      food_name: row.food_name,
      food_type: "Generic",
      food_description: `Per 100g - Calories: ${Math.round(num(row.calories_kcal))}kcal | Fat: ${round1(num(row.fat_g))}g | Carbs: ${round1(num(row.carbs_g))}g | Protein: ${round1(num(row.protein_g))}g`,
      image_url: null,
    }));

    const merged = [...cofidHits, ...offHits].slice(0, limit);
    return Response.json({ foods: { food: merged } }, { status: 200, headers: corsHeaders });




  } catch (error) {
    const err = error as Error;
    console.error("FATAL FATSECRET EXCEPTION CAUGHT:", err.message, "Stack:", err.stack, "Full Error:", err);
    const clientErrMsg = isBarcodeRequest
      ? "We couldn't find this barcode right now. Please try searching by name."
      : "An unexpected error occurred during food lookup. Please try searching by name.";
    return new Response(
      JSON.stringify({
        error: clientErrMsg,
      }),
      {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      }
    );
  }
});