import { Linking, Platform } from "react-native";
import { supabase } from "../lib/supabase";
import { setIsIntentionalBackground } from "../utils/intentionalBackground";
import { sanitiseUserFacingError } from "./offlineSyncEngine";

export const PLAY_PRO_SKU = "macrostack_pro_monthly";
export const PLAY_PACKAGE_NAME = "uk.co.macrostack.app";

export interface PlayProductInfo {
  productId: string;
  localizedPrice: string;
  offerToken?: string;
}

export interface PlayPurchaseOutcome {
  ok: boolean;
  cancelled?: boolean;
  message?: string;
}

function loadIapModule(): any | null {
  if (Platform.OS !== "android") return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-iap");
  } catch {
    return null;
  }
}

export function isPlayBillingAvailable(): boolean {
  const iap = loadIapModule();
  return Boolean(iap && typeof iap.initConnection === "function");
}

export async function fetchPlayProProduct(): Promise<PlayProductInfo | null> {
  const iap = loadIapModule();
  if (!iap) return null;

  try {
    await iap.initConnection();
    const subs = await iap.fetchProducts({ skus: [PLAY_PRO_SKU], type: "subs" });
    const match = Array.isArray(subs)
      ? subs.find((s: any) => s?.id === PLAY_PRO_SKU || s?.productId === PLAY_PRO_SKU) || subs[0]
      : null;
    if (!match) return null;

    const androidOffers = Array.isArray(match.subscriptionOfferDetailsAndroid)
      ? match.subscriptionOfferDetailsAndroid
      : Array.isArray(match.subscriptionOfferDetails)
      ? match.subscriptionOfferDetails
      : [];
    const firstOffer = androidOffers[0] ?? null;
    const pricingPhase = firstOffer?.pricingPhases?.pricingPhaseList?.[0] ?? null;

    return {
      productId: match.id || match.productId || PLAY_PRO_SKU,
      localizedPrice:
        pricingPhase?.formattedPrice || match.displayPrice || match.localizedPrice || "£9.99",
      offerToken: firstOffer?.offerToken,
    };
  } catch (err) {
    console.warn("[playBillingService] fetchPlayProProduct warning:", err);
    return null;
  } finally {
    try {
      await iap.endConnection();
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function verifyPurchaseWithServer(purchase: any): Promise<void> {
  const purchaseToken = purchase?.purchaseToken || purchase?.transactionReceipt || "";
  if (!purchaseToken) {
    throw new Error("Missing Google Play purchase token.");
  }

  const { data, error } = await supabase.functions.invoke("verify-play-purchase", {
    body: {
      purchaseToken,
      productId: purchase?.productId || PLAY_PRO_SKU,
      packageName: PLAY_PACKAGE_NAME,
      orderId: purchase?.transactionId || purchase?.orderId,
    },
  });

  if (error) {
    throw new Error(sanitiseUserFacingError(error, "Purchase verification failed. Please try again."));
  }
  if (!data?.verified || !data?.active) {
    throw new Error("Subscription could not be activated. Please try restoring your purchase.");
  }
}

export async function purchasePlayProSubscription(): Promise<PlayPurchaseOutcome> {
  const iap = loadIapModule();
  if (!iap) {
    return {
      ok: false,
      message: "Google Play Billing requires an updated Android build. Please install the Play Store release.",
    };
  }

  let purchaseUpdateSub: { remove?: () => void } | null = null;
  let purchaseErrorSub: { remove?: () => void } | null = null;

  try {
    await iap.initConnection();
    const subs = await iap.fetchProducts({ skus: [PLAY_PRO_SKU], type: "subs" });
    const product = Array.isArray(subs)
      ? subs.find((s: any) => s?.id === PLAY_PRO_SKU || s?.productId === PLAY_PRO_SKU) || subs[0]
      : null;

    const androidOffers = Array.isArray(product?.subscriptionOfferDetailsAndroid)
      ? product.subscriptionOfferDetailsAndroid
      : Array.isArray(product?.subscriptionOfferDetails)
      ? product.subscriptionOfferDetails
      : [];
    const offerToken = androidOffers[0]?.offerToken ?? undefined;

    if (!product || !offerToken) {
      return {
        ok: false,
        message:
          "Google Play subscription details are currently unavailable on this device. Please ensure you installed MacroStack from Google Play and try again.",
      };
    }

    const outcome = await new Promise<PlayPurchaseOutcome>((resolve) => {
      let settled = false;
      const finish = (res: PlayPurchaseOutcome) => {
        if (settled) return;
        settled = true;
        resolve(res);
      };

      purchaseUpdateSub = iap.purchaseUpdatedListener(async (purchase: any) => {
        try {
          await verifyPurchaseWithServer(purchase);
          if (typeof iap.finishTransaction === "function") {
            await iap.finishTransaction({ purchase, isConsumable: false });
          }
          finish({ ok: true });
        } catch (verifyErr: any) {
          finish({
            ok: false,
            message: sanitiseUserFacingError(verifyErr, "Could not verify purchase. Please try again."),
          });
        }
      });

      purchaseErrorSub = iap.purchaseErrorListener((err: any) => {
        const isCancel =
          err?.code === "user-cancelled" ||
          err?.code === "E_USER_CANCELLED" ||
          err?.responseCode === 1 ||
          /cancel/i.test(String(err?.message || ""));
        finish({
          ok: false,
          cancelled: isCancel,
          message: isCancel
            ? undefined
            : sanitiseUserFacingError(err, "Google Play checkout did not complete."),
        });
      });

      iap
        .requestPurchase({
          request: {
            google: {
              skus: [PLAY_PRO_SKU],
              subscriptionOffers: [{ sku: PLAY_PRO_SKU, offerToken }],
            },
          },
          type: "subs",
        })
        .catch((reqErr: any) => {
          const isCancel =
            reqErr?.code === "user-cancelled" ||
            reqErr?.code === "E_USER_CANCELLED" ||
            /cancel/i.test(String(reqErr?.message || ""));
          finish({
            ok: false,
            cancelled: isCancel,
            message: isCancel
              ? undefined
              : sanitiseUserFacingError(reqErr, "Unable to open Google Play checkout."),
          });
        });
    });

    return outcome;
  } catch (err: any) {
    return {
      ok: false,
      message: sanitiseUserFacingError(err, "Google Play Billing is currently unavailable."),
    };
  } finally {
    try {
      (purchaseUpdateSub as any)?.remove?.();
      (purchaseErrorSub as any)?.remove?.();
      await iap.endConnection();
    } catch {
      // Ignore cleanup errors
    }
  }
}

export async function restorePlayPurchases(): Promise<PlayPurchaseOutcome> {
  const iap = loadIapModule();
  if (!iap) {
    return { ok: false, message: "Google Play Billing is unavailable in this build." };
  }

  try {
    await iap.initConnection();
    if (typeof iap.restorePurchases === "function") {
      await iap.restorePurchases().catch(() => {});
    }
    const purchases = await iap.getAvailablePurchases();
    const match = Array.isArray(purchases)
      ? purchases.find((p: any) => p?.productId === PLAY_PRO_SKU)
      : null;

    if (!match) {
      return { ok: false, message: "No active Google Play subscription was found for this account." };
    }

    await verifyPurchaseWithServer(match);
    if (typeof iap.finishTransaction === "function") {
      await iap.finishTransaction({ purchase: match, isConsumable: false });
    }
    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      message: sanitiseUserFacingError(err, "Failed to restore Google Play purchases."),
    };
  } finally {
    try {
      await iap.endConnection();
    } catch {
      // Ignore cleanup errors
    }
  }
}

export async function openPlaySubscriptionManagement(): Promise<void> {
  const url = `https://play.google.com/store/account/subscriptions?sku=${PLAY_PRO_SKU}&package=${PLAY_PACKAGE_NAME}`;
  setIsIntentionalBackground(true);
  try {
    await Linking.openURL(url);
  } catch (err) {
    setIsIntentionalBackground(false);
    throw err;
  }
}
