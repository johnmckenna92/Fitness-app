import { supabase } from "./supabase";
import { EdgeFunctionError, parseEdgeFunctionError } from "../utils/edgeFunctionError";

export interface ImageSafetyResult {
  isSafe: boolean;
  reason: string;
}

/**
 * Validates an image's safety against UGC guidelines using Supabase Edge Function 'image-safety'.
 * Returns an ImageSafetyResult indicating whether the image is safe.
 *
 * @param base64Image - Base64-encoded image string (with or without data URI prefix).
 * @param mimeType - Optional MIME type of the image, defaults to 'image/jpeg'.
 */
export async function validateImageSafety(
  base64Image: string,
  mimeType: string = "image/jpeg",
): Promise<ImageSafetyResult> {
  if (!base64Image || typeof base64Image !== "string" || base64Image.trim().length === 0) {
    return {
      isSafe: false,
      reason: "No image data provided for safety validation.",
    };
  }

  try {
    const { data, error } = await supabase.functions.invoke("image-safety", {
      body: {
        base64Image,
        mimeType,
      },
    });

    if (error) {
      const parsed = await parseEdgeFunctionError(error);
      if (parsed.isExpectedGuard) {
        console.warn("[image-safety] Guardrail:", parsed.status, parsed.message);
      } else {
        console.error("Image safety check returned error:", error);
      }
      return {
        isSafe: false,
        reason: parsed.message,
      };
    }

    const isSafe = Boolean(data?.isSafe);
    const reason =
      typeof data?.reason === "string" && data.reason.trim().length > 0
        ? data.reason.trim()
        : isSafe
        ? "Image meets content safety standards."
        : "Image violates App Store safety guidelines.";

    return {
      isSafe,
      reason,
    };
  } catch (err: any) {
    console.error("Image safety check failed:", err);
    return {
      isSafe: false,
      reason:
        err?.message ||
        "Safety verification could not be completed. Please try again.",
    };
  }
}

export interface FixMealStructuredResult {
  meal_title: string;
  prep_time_mins: number;
  the_problem: string[];
  the_fix: string[];
  upgraded_macros: {
    calories: number;
    protein_g: number;
    carbs_g: number;
    fats_g: number;
    summary_note: string;
  };
  quick_instructions: string[];
}

/**
 * Re-engineers a user's meal idea to increase protein and balance macros for
 * body recomposition with prep time under 20 minutes using Supabase Edge Function 'fix-meal'.
 *
 * @param input - The meal description provided by the user.
 * @returns Structured JSON breakdown.
 */
export async function fixMyMeal(
  input: string,
  imageBase64?: string | null,
  mimeType: string = "image/jpeg",
  enhancedContext?: unknown
): Promise<FixMealStructuredResult> {
  const trimmed = input?.trim();
  if (!trimmed && !imageBase64) {
    throw new Error("Please enter a meal idea or attach a shop meal photo to fix.");
  }

  try {
    const { data, error } = await supabase.functions.invoke("fix-meal", {
      body: {
        meal: trimmed || "Analyse this meal or nutrition label photo and provide a high-protein swap.",
        ...(imageBase64 ? { imageBase64, mimeType } : {}),
        ...(enhancedContext ? { enhanced_context: enhancedContext } : {}),
      },
    });

    if (error) {
      const parsed = await parseEdgeFunctionError(error);
      if (parsed.isExpectedGuard) {
        console.warn("[fix-meal] Guardrail:", parsed.status, parsed.message);
      } else {
        console.error("fixMyMeal error:", error);
      }
      throw new EdgeFunctionError(parsed);
    }

    const res = data?.result;
    if (
      !res ||
      typeof res !== "object" ||
      typeof res.meal_title !== "string" ||
      !Array.isArray(res.the_problem) ||
      !Array.isArray(res.the_fix) ||
      !res.upgraded_macros ||
      !Array.isArray(res.quick_instructions)
    ) {
      throw new Error("Could not format meal breakdown. Please try again.");
    }

    return res as FixMealStructuredResult;
  } catch (err: any) {
    if (err instanceof EdgeFunctionError) {
      throw err;
    }
    console.error("fixMyMeal failed:", err);
    throw new Error("Failed to re-engineer meal. Please try again.");
  }
}


export interface AisleGroup {
  aisle: string;
  items: string[];
}

/**
 * Collates and sums weekly raw ingredients, normalizing them into standard
 * UK supermarket packet sizes grouped by aisle using Supabase Edge Function 'supply-chain'.
 *
 * @param rawIngredients - List of all raw ingredient strings from the weekly protocol.
 * @returns Array of grouped aisle objects with standardized grocery items.
 */
export async function optimizeShoppingList(
  rawIngredients: string[],
): Promise<AisleGroup[]> {
  if (!rawIngredients || rawIngredients.length === 0) {
    return [];
  }

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;

    const { data, error } = await supabase.functions.invoke("supply-chain", {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: { ingredients: rawIngredients },
    });

    if (error) {
      const parsed = await parseEdgeFunctionError(error);
      if (parsed.isExpectedGuard) {
        console.warn("[supply-chain] Guardrail:", parsed.status, parsed.message);
      } else {
        console.error("[supply-chain] error:", parsed.status, parsed.message);
      }
      throw new EdgeFunctionError(parsed);
    }

    if (Array.isArray(data)) {
      if (data.length > 0 && typeof data[0] === "object" && data[0] !== null && "aisle" in data[0]) {
        return data.map((group: any) => ({
          aisle: String(group.aisle || "General"),
          items: Array.isArray(group.items) ? group.items.map((i: any) => String(i).trim()).filter(Boolean) : [],
        }));
      }

      return [{
        aisle: "General",
        items: data.map((item: any) => String(item).trim()).filter(Boolean),
      }];
    }

    if (data && Array.isArray(data.items)) {
      return [{
        aisle: "General",
        items: data.items.map((item: any) => String(item).trim()).filter(Boolean),
      }];
    }

    throw new Error("Invalid format received from grocery optimizer.");
  } catch (err: any) {
    if (err instanceof EdgeFunctionError) {
      throw err;
    }
    console.error("optimizeShoppingList failed:", err);
    throw new Error(
      err?.message || "Failed to organise grocery list items.",
    );
  }
}

/**
 * Queries the lightweight MacroStack Help & Support assistant.
 * Strictly app-usage guidance, zero medical advice.
 */
export async function askHelpAssistant(question: string): Promise<string> {
  const trimmed = question?.trim();
  if (!trimmed) {
    throw new Error("Please enter a question.");
  }

  const { data, error } = await supabase.functions.invoke("help-assistant", {
    body: { question: trimmed },
  });

  if (error) {
    const parsed = await parseEdgeFunctionError(error);
    if (parsed.isExpectedGuard) {
      console.warn("[help-assistant] Guardrail:", parsed.status, parsed.message);
    } else {
      console.error("[help-assistant] error:", error);
    }
    throw new EdgeFunctionError(parsed);
  }

  const reply = data?.reply?.trim();
  if (!reply) {
    throw new Error("No response received. Please try again.");
  }

  return reply;
}

/**
 * Backward compatibility alias for optimizeShoppingList.
 */
export const optimizeSupplyChain = optimizeShoppingList;

