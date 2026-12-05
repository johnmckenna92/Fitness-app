import { createClient } from "jsr:@supabase/supabase-js@^2";
import { getCorsHeaders } from "../_shared/cors.ts";

const ALLOWED_FATSECRET_METHODS = new Set([
  "foods.search",
  "foods.search.v2",
  "food.get.v2",
  "food.find_id_for_barcode",
]);

/**
 * Enforces HTTPS for image URLs to comply with iOS ATS and Android Cleartext security policies.
 */
function enforceHttps(url: string | null | undefined): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.startsWith("http://")) {
    return "https://" + trimmed.slice(7);
  }
  if (trimmed.startsWith("//")) {
    return "https:" + trimmed;
  }
  return trimmed;
}

/**
 * Extracts the primary image URL from food.get.v2 or food lookup objects.
 * Checks the food_images array / nested structures and returns secure image_url (or null if empty).
 */
function extractImageUrl(foodObj: any): string | null {
  if (!foodObj) return null;

  let rawUrl: string | null = null;

  // 1. Direct string or direct string fields
  if (typeof foodObj === "string") {
    return enforceHttps(foodObj);
  }
  if (typeof foodObj.image_url === "string" && foodObj.image_url.trim()) {
    rawUrl = foodObj.image_url;
  } else if (typeof foodObj.recipe_image === "string" && foodObj.recipe_image.trim()) {
    rawUrl = foodObj.recipe_image;
  } else if (typeof foodObj.food_image === "string" && foodObj.food_image.trim()) {
    rawUrl = foodObj.food_image;
  }

  // 2. Check direct food_images array or nested object
  if (!rawUrl && foodObj.food_images) {
    if (Array.isArray(foodObj.food_images) && foodObj.food_images.length > 0) {
      const primary = foodObj.food_images[0];
      rawUrl = typeof primary === "string" ? primary : primary?.image_url || primary?.url || primary?.value || null;
    } else if (typeof foodObj.food_images === "object") {
      const nested = foodObj.food_images.food_image;
      if (Array.isArray(nested) && nested.length > 0) {
        const item = nested[0];
        rawUrl = typeof item === "string" ? item : item?.image_url || item?.url || item?.value || null;
      } else if (nested) {
        rawUrl = typeof nested === "string" ? nested : nested.image_url || nested.url || nested.value || null;
      }
    }
  }

  // 3. Check recipe_images
  if (!rawUrl && foodObj.recipe_images) {
    const nested = foodObj.recipe_images.recipe_image || foodObj.recipe_images;
    if (Array.isArray(nested) && nested.length > 0) {
      const item = nested[0];
      rawUrl = typeof item === "string" ? item : item?.image_url || item?.url || item?.value || null;
    } else if (nested) {
      rawUrl = typeof nested === "string" ? nested : nested.image_url || nested.url || nested.value || null;
    }
  }

  // 4. Check images array
  if (!rawUrl && Array.isArray(foodObj.images) && foodObj.images.length > 0) {
    const item = foodObj.images[0];
    rawUrl = typeof item === "string" ? item : item?.image_url || item?.url || null;
  }

  return enforceHttps(rawUrl);
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  let isBarcodeRequest = false;

  // Global try/catch block ensuring all errors include CORS headers
  try {
    // Securely retrieve FATSECRET credentials
    const clientId = Deno.env.get("FATSECRET_CLIENT_ID");
    const clientSecret = Deno.env.get("FATSECRET_CLIENT_SECRET");
    
    // Setup the Secure Proxy Client
    const proxyUrl = Deno.env.get("FATSECRET_PROXY_URL");
    if (!proxyUrl) {
      throw new Error("Missing FATSECRET_PROXY_URL environment variable. Proxy routing failed.");
    }
    
    // Inject the Deno proxy client
    const proxyClient = Deno.createHttpClient({
      proxy: { url: proxyUrl }
    });

    // Read raw text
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

    if (!barcode && !query && !foodIdParam && !body.method) {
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

    // Make POST request to OAuth 2.0 token endpoint routing through the proxy
    const basicAuth = btoa(`${clientId}:${clientSecret}`);
    const tokenUrl = "https://oauth.fatsecret.com/connect/token";

    const tokenParams = new URLSearchParams({
      grant_type: "client_credentials",
      scope: "basic",
    });

    async function tryOpenFoodFactsFallback(rawBarcode: any) {
      const cleanBarcode = String(rawBarcode || "").trim();
      if (!cleanBarcode) return null;
      try {
        const offRes = await fetch(
          `https://world.openfoodfacts.org/api/v2/product/${cleanBarcode}`,
          { signal: AbortSignal.timeout(6000) }
        );
        const offData = await offRes.json();
        if (offData.status === 1 && offData.product) {
          const p = offData.product;
          const n = p.nutriments || {};
          const mappedFood: any = {
            food_id: String(cleanBarcode),
            food_name: p.product_name || "Unknown Product",
            brand_name: p.brands || "Unknown Brand",
            food_type: "Brand",
            image_url: enforceHttps(p.image_url || p.image_front_url || null),
            servings: {
              serving: [
                {
                  serving_description:
                    "100 " + (p.nutrition_data_per === "100ml" ? "ml" : "g"),
                  metric_serving_amount: "100.000",
                  metric_serving_unit:
                    p.nutrition_data_per === "100ml" ? "ml" : "g",
                  calories: String(n["energy-kcal_100g"] || 0),
                  carbohydrate: String(n.carbohydrates_100g || 0),
                  protein: String(n.proteins_100g || 0),
                  fat: String(n.fat_100g || 0),
                  saturated_fat: String(n["saturated-fat_100g"] || 0),
                  sugar: String(n.sugars_100g || 0),
                  sodium: String((n.sodium_100g || 0) * 1000),
                },
              ],
            },
          };
          if (p.serving_quantity) {
            mappedFood.servings.serving.unshift({
              serving_description:
                p.serving_size ||
                `${p.serving_quantity} ${p.serving_quantity_unit || "g"}`,
              metric_serving_amount: String(p.serving_quantity),
              metric_serving_unit: p.serving_quantity_unit || "g",
              calories: String(n["energy-kcal_serving"] || 0),
              carbohydrate: String(n.carbohydrates_serving || 0),
              protein: String(n.proteins_serving || 0),
              fat: String(n.fat_serving || 0),
              saturated_fat: String(n["saturated-fat_serving"] || 0),
              sugar: String(n.sugars_serving || 0),
              sodium: String((n.sodium_serving || 0) * 1000),
            });
          }
          return mappedFood;
        }
      } catch (offErr) {
        console.error("OpenFoodFacts fallback lookup failed:", offErr);
      }
      return null;
    }

    let tokenResponse: Response;
    try {
      tokenResponse = await fetch(tokenUrl, {
        method: "POST",
        client: proxyClient, // <-- PROXY ROUTING
        signal: AbortSignal.timeout(8000),
        headers: {
          "Authorization": `Basic ${basicAuth}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: tokenParams.toString(),
      });
    } catch (fetchErr: any) {
      console.error("FatSecret OAuth proxy fetch error:", fetchErr?.stack || fetchErr);
      if (barcode) {
        const offFood = await tryOpenFoodFactsFallback(barcode);
        if (offFood) {
          return new Response(JSON.stringify({ food: offFood }), {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      }
      return new Response(
        JSON.stringify({
          error: "Food database is temporarily unreachable. Please try again later.",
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

    if (!tokenResponse.ok) {
      const errText = await tokenResponse.text();
      console.error(
        "FatSecret OAuth 2.0 authentication failed. HTTP status:",
        tokenResponse.status,
        "Error text:",
        errText
      );
      return new Response(
        JSON.stringify({
          error: "Failed to authenticate with FatSecret OAuth 2.0 service.",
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

    const tokenData = await tokenResponse.json();
    const accessToken = tokenData.access_token;

    if (!accessToken) {
      console.error("No access_token returned by FatSecret OAuth endpoint. Response data:", tokenData);
      throw new Error("No access_token returned by FatSecret OAuth endpoint");
    }

    // Strict parameter isolation per method to prevent FatSecret 400 parameter mismatch errors
    let method = typeof body.method === "string" ? body.method.trim() : "";
    if (!method) {
      if (barcode) {
        method = "food.find_id_for_barcode";
      } else if (foodIdParam) {
        method = "food.get.v2";
      } else {
        method = "foods.search";
      }
    }

    if (!ALLOWED_FATSECRET_METHODS.has(method)) {
      return Response.json(
        { error: "Unsupported lookup method." },
        { status: 400, headers: corsHeaders }
      );
    }

    let apiUrl: URL;

    if (method === "food.find_id_for_barcode") {
      const cleanBarcode = String(barcode).trim();
      const paddedBarcode = cleanBarcode.length <= 13 ? cleanBarcode.padStart(13, "0") : cleanBarcode;
      apiUrl = new URL("https://platform.fatsecret.com/rest/food/barcode/find-by-id/v1");
      apiUrl.searchParams.set("barcode", paddedBarcode);
      apiUrl.searchParams.set("format", "json");
    } else {
      const apiParams = new URLSearchParams({
        method,
        format: "json",
      });

      if (method === "food.get.v2") {
        apiParams.set("food_id", String(foodIdParam || barcode));
      } else if (method === "foods.search" || method === "foods.search.v2") {
        apiParams.set("search_expression", String(query || ""));
        apiParams.set("max_results", String(Math.min(50, Math.max(1, Number(body.max_results) || 15))));
        if (body.page_number !== undefined) {
          apiParams.set("page_number", String(Math.max(0, Number(body.page_number) || 0)));
        }
        apiParams.set("region", body.region || "GB");
        apiParams.set("language", body.language || "en");
      }

      apiUrl = new URL("https://platform.fatsecret.com/rest/server.api");
      apiUrl.search = apiParams.toString();
    }

    // Make FatSecret Data Request routing through the proxy wrapped in try/catch to prevent uncaught 502 crash
    let apiResponse: Response;
    let errorText: string = "";
    let data: any;

    try {
      apiResponse = await fetch(apiUrl.toString(), {
        method: "GET",
        client: proxyClient, // <-- PROXY ROUTING
        signal: AbortSignal.timeout(8000),
        headers: {
          "Authorization": `Bearer ${accessToken}`,
        },
      });

      errorText = await apiResponse.text();
      if (!apiResponse.ok) {
        console.error(
          "FatSecret API Error:",
          "HTTP status:",
          apiResponse.status,
          "Method:",
          method,
          "URL:",
          apiUrl.toString(),
          "Raw error text:",
          errorText
        );
      }

      try {
        data = JSON.parse(errorText);
      } catch (jsonErr: any) {
        console.error(
          "JSON parse error on FatSecret API response:",
          jsonErr?.stack || jsonErr,
          "Raw errorText:",
          errorText
        );
        data = { error: { message: errorText } };
      }
    } catch (fetchErr: any) {
      console.error("FatSecret API proxy fetch error:", fetchErr?.stack || fetchErr);
      if (barcode) {
        const offFood = await tryOpenFoodFactsFallback(barcode);
        if (offFood) {
          return new Response(JSON.stringify({ food: offFood }), {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      }
      const userFacingErr = barcode
        ? "We couldn't find this barcode right now. Please try searching by name."
        : "Failed to connect to food database. Please try again.";
      return new Response(
        JSON.stringify({
          error: userFacingErr,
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

    if (!apiResponse.ok || data?.error) {
      const errMsg =
        data?.error?.message ||
        (typeof data?.error === "string" ? data.error : null) ||
        `FatSecret API returned error status HTTP ${apiResponse.status}`;

      console.error(
        "FatSecret API request failed:",
        "Status:",
        apiResponse.status,
        "Method:",
        method,
        "Parsed error message:",
        errMsg,
        "Raw error text:",
        errorText,
        "Full parsed response:",
        data
      );

      // Gracefully handle IP whitelisting errors (Error 21)
      if (
        data?.error?.code === 21 ||
        errMsg.toLowerCase().includes("invalid ip address")
      ) {
        console.error("[FatSecret IP Whitelisting Rejection] Code 21:", errMsg, "Raw text:", errorText);
        return new Response(
          JSON.stringify({
            error: "Food database is temporarily unavailable. Please try again later.",
            food: null,
            foods: { food: [] },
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

      // Gracefully handle "Invalid barcode" or not found cases as 200 with OpenFoodFacts fallback
      if (
        data?.error?.code === 8 ||
        errMsg.toLowerCase().includes("invalid barcode") ||
        errMsg.toLowerCase().includes("not found")
      ) {
        if (barcode) {
          const offFood = await tryOpenFoodFactsFallback(barcode);
          if (offFood) {
            return Response.json({ food: offFood }, { status: 200, headers: corsHeaders });
          }
        }

        return Response.json(
          { food: null, foods: { food: [] } },
          { status: 200, headers: corsHeaders }
        );
      }

      const clientErrorMsg = barcode
        ? "We couldn't find this barcode right now. Please try searching by name."
        : "We couldn't complete the search right now. Please try searching by name.";

      return new Response(
        JSON.stringify({
          error: clientErrorMsg,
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

    // If barcode lookup returned a food_id, fetch nutritional details for complete food info
    let foodDetails = null;
    const foodId = data?.food_id?.value ?? (typeof data?.food_id === "string" || typeof data?.food_id === "number" ? String(data.food_id) : null);

    if (foodId && foodId !== "0" && method === "food.find_id_for_barcode") {
      try {
        const detailUrl = new URL("https://platform.fatsecret.com/rest/server.api");
        detailUrl.search = new URLSearchParams({
          method: "food.get.v2",
          food_id: String(foodId),
          format: "json",
        }).toString();

        const detailRes = await fetch(detailUrl.toString(), {
          method: "GET",
          client: proxyClient, // <-- PROXY ROUTING
          signal: AbortSignal.timeout(8000),
          headers: {
            "Authorization": `Bearer ${accessToken}`,
          },
        });

        if (detailRes.ok) {
          foodDetails = await detailRes.json();
        } else {
          const detailErrorText = await detailRes.text();
          console.error(
            "Could not retrieve extended food details for food_id:",
            foodId,
            "Status:",
            detailRes.status,
            "Raw detail error text:",
            detailErrorText
          );
        }
      } catch (detailError: any) {
        console.error(
          "Exception retrieving extended food details for food_id:",
          foodId,
          "Stack:",
          detailError?.stack || detailError
        );
      }
    }

    let responsePayload = foodDetails
      ? { ...data, food: foodDetails?.food || foodDetails }
      : data;

    // When mapping food.get.v2 (or barcode lookup resolved food details), check food_images and map image_url
    const resolvedFood = responsePayload.food || (method === "food.get.v2" ? responsePayload : null);
    if (resolvedFood) {
      const primaryImageUrl = extractImageUrl(resolvedFood);
      resolvedFood.image_url = primaryImageUrl;
      responsePayload.image_url = primaryImageUrl;
    }

    // Map foods.search results to include normalized image_url
    if (responsePayload.foods?.food) {
      const foodList = Array.isArray(responsePayload.foods.food)
        ? responsePayload.foods.food
        : [responsePayload.foods.food];

      responsePayload.foods = {
        ...responsePayload.foods,
        food: foodList.map((item: any) => ({
          ...item,
          image_url: extractImageUrl(item),
        })),
      };
    }

    return new Response(JSON.stringify(responsePayload), {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
      },
    });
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