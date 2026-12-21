import { Share2, X } from "lucide-react-native";
import React, { useRef, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import ViewShot from "react-native-view-shot";
import {
  ResolvedStackLayer,
  StackArchetypeId,
} from "../../constants/stackCatalogue";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { shareCardImageWithCaption } from "../../utils/shareCardImage";
import { BottomSheetModal } from "../BottomSheetModal";
import { ShareCardTheme } from "../review/MonthlyStatementShareCard";
import { AppText } from "../ui/AppText";
import { StackShareCard } from "./StackShareCard";

interface StackShareModalProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  archetype: StackArchetypeId;
  layers: ResolvedStackLayer[];
}

export function StackShareModal({
  visible,
  onClose,
  title,
  archetype,
  layers,
}: StackShareModalProps) {
  const { colors, isDark } = useTheme();
  const [cardThemeOverride, setCardThemeOverride] = useState<ShareCardTheme | null>(null);
  const cardTheme: ShareCardTheme = cardThemeOverride ?? (isDark ? "dark" : "light");
  const [isSharing, setIsSharing] = useState(false);
  const viewShotRef = useRef<React.ComponentRef<typeof ViewShot> | null>(null);

  const handleClose = () => {
    setCardThemeOverride(null);
    onClose();
  };

  const handleShare = async () => {
    if (isSharing) return;
    setIsSharing(true);
    try {
      const captureFn = viewShotRef.current?.capture;
      const uri = typeof captureFn === "function" ? await captureFn() : null;
      await shareCardImageWithCaption({
        imageUri: uri,
        title,
        caption: "Built with MacroStack — https://macrostack.co.uk",
      });
    } finally {
      setIsSharing(false);
    }
  };

  return (
    <BottomSheetModal visible={visible} onClose={handleClose}>
      <View
        style={[
          styles.sheet,
          { backgroundColor: colors.surface, borderColor: colors.cardBorder },
        ]}
      >
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
              STACK SHARE CARD
            </AppText>
            <AppText style={[styles.title, { color: colors.text }]}>
              Share Your Stack
            </AppText>
          </View>
          <TouchableOpacity
            onPress={handleClose}
            activeOpacity={0.75}
            accessibilityLabel="Close share card"
            style={[
              styles.closeBtn,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.borderSubtle,
              },
            ]}
          >
            <X size={18} color={colors.text} />
          </TouchableOpacity>
        </View>

        <View
          style={[
            styles.themeToggleRow,
            { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
          ]}
        >
          {(
            [
              { id: "light", label: "Light" },
              { id: "dark", label: "Obsidian" },
            ] as const
          ).map((opt) => {
            const active = cardTheme === opt.id;
            return (
              <TouchableOpacity
                key={opt.id}
                onPress={() => setCardThemeOverride(opt.id)}
                activeOpacity={0.8}
                style={[
                  styles.themeToggleBtn,
                  active && { backgroundColor: colors.primary },
                ]}
              >
                <AppText
                  style={[
                    styles.themeToggleText,
                    { color: active ? colors.onPrimary : colors.textSecondary },
                  ]}
                >
                  {opt.label}
                </AppText>
              </TouchableOpacity>
            );
          })}
        </View>

        <ViewShot
          ref={viewShotRef}
          options={{ format: "png", quality: 1, result: "tmpfile" }}
        >
          <StackShareCard
            title={title}
            archetype={archetype}
            layers={layers}
            cardTheme={cardTheme}
          />
        </ViewShot>

        <TouchableOpacity
          onPress={() => void handleShare()}
          disabled={isSharing}
          activeOpacity={0.85}
          style={[styles.shareBtn, { backgroundColor: colors.primary, opacity: isSharing ? 0.7 : 1 }]}
        >
          {isSharing ? (
            <ActivityIndicator size="small" color={colors.onPrimary} />
          ) : (
            <View style={styles.shareBtnContent}>
              <Share2 size={16} color={colors.onPrimary} />
              <AppText style={[styles.shareBtnText, { color: colors.onPrimary }]}>
                Share Stack Card
              </AppText>
            </View>
          )}
        </TouchableOpacity>
      </View>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 24,
    gap: 14,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  eyebrow: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.8,
  },
  title: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 18,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  themeToggleRow: {
    flexDirection: "row",
    borderRadius: 10,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  themeToggleBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    alignItems: "center",
  },
  themeToggleText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
  },
  shareBtn: {
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  shareBtnContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  shareBtnText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 15,
  },
});
