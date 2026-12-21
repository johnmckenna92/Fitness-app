import { Share2, X } from "lucide-react-native";
import React, { useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Switch, TouchableOpacity, View } from "react-native";
import ViewShot from "react-native-view-shot";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { MonthlyReview } from "../../types/database";
import { shareCardImageWithCaption } from "../../utils/shareCardImage";
import { BottomSheetModal } from "../BottomSheetModal";
import { AppText } from "../ui/AppText";
import {
  MonthlyStatementShareCard,
  ShareCardTheme,
} from "./MonthlyStatementShareCard";

interface MonthlyShareCardModalProps {
  visible: boolean;
  onClose: () => void;
  review: MonthlyReview;
  monthLabel: string;
}

export function MonthlyShareCardModal({
  visible,
  onClose,
  review,
  monthLabel,
}: MonthlyShareCardModalProps) {
  const { colors, isDark } = useTheme();
  const [includeSummary, setIncludeSummary] = useState(false);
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
        title: `MacroStack Statement — ${monthLabel}`,
        caption: "Tracked with MacroStack — https://macrostack.co.uk",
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
              STATS-ONLY STATEMENT
            </AppText>
            <AppText style={[styles.title, { color: colors.text }]}>
              Share Monthly Summary
            </AppText>
          </View>
          <TouchableOpacity
            onPress={handleClose}
            activeOpacity={0.75}
            accessibilityLabel="Close share card"
            style={[
              styles.closeBtn,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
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
          <MonthlyStatementShareCard
            review={review}
            monthLabel={monthLabel}
            includeSummary={includeSummary}
            cardTheme={cardTheme}
          />
        </ViewShot>

        <View
          style={[
            styles.toggleRow,
            { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
          ]}
        >
          <View style={{ flex: 1 }}>
            <AppText style={[styles.toggleTitle, { color: colors.text }]}>
              Include Summary
            </AppText>
            <AppText style={[styles.toggleSub, { color: colors.textMuted }]}>
              Macro, consistency &amp; training only. Weight, measurements &amp; photos are always excluded.
            </AppText>
          </View>
          <Switch
            value={includeSummary}
            onValueChange={setIncludeSummary}
            trackColor={{ false: colors.border, true: colors.primary }}
            thumbColor={colors.onPrimary}
          />
        </View>

        <TouchableOpacity
          activeOpacity={0.85}
          disabled={isSharing}
          onPress={() => void handleShare()}
          style={[styles.shareBtn, { backgroundColor: colors.primary, opacity: isSharing ? 0.7 : 1 }]}
        >
          {isSharing ? (
            <ActivityIndicator size="small" color={colors.onPrimary} />
          ) : (
            <>
              <Share2 size={17} color={colors.onPrimary} />
              <AppText style={[styles.shareBtnText, { color: colors.onPrimary }]}>
                Share Statement
              </AppText>
            </>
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
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 28,
    gap: 14,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, marginTop: 2 },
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
  toggleRow: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  toggleTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  toggleSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2 },
  privacyNote: { fontFamily: FONT_FAMILY.regular, fontSize: 12, textAlign: "center" },
  shareBtn: {
    minHeight: 48,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  shareBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15 },
});