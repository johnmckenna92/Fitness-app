import * as Sharing from "expo-sharing";
import { Share } from "react-native";
import { setIsIntentionalBackground } from "./intentionalBackground";

export interface ShareCardWithLinkOptions {
  imageUri: string | null | undefined;
  title: string;
  caption: string;
}

/**
 * Shares a captured PNG card alongside a clickable https://macrostack.co.uk caption
 * via react-native-share, falling back cleanly to expo-sharing or text Share.share
 * if the native module is unavailable or cancelled.
 */
export async function shareCardImageWithCaption({
  imageUri,
  title,
  caption,
}: ShareCardWithLinkOptions): Promise<void> {
  if (imageUri) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const rnShareModule = require("react-native-share");
      const RNShare = rnShareModule?.default ?? rnShareModule;
      if (RNShare && typeof RNShare.open === "function") {
        setIsIntentionalBackground(true);
        await RNShare.open({
          title,
          message: caption,
          url: imageUri,
          type: "image/png",
          failOnCancel: false,
        });
        return;
      }
    } catch {
      // Fall through to expo-sharing if react-native-share is unavailable in an older binary
    }

    try {
      const canShareFile = await Sharing.isAvailableAsync();
      if (canShareFile) {
        setIsIntentionalBackground(true);
        await Sharing.shareAsync(imageUri, {
          mimeType: "image/png",
          dialogTitle: title,
          UTI: "public.png",
        });
        return;
      }
    } catch {
      // Fall through to text share
    }
  }

  setIsIntentionalBackground(true);
  try {
    await Share.share({
      title,
      message: caption,
    });
  } catch {
    // User cancelled share sheet
  }
}
