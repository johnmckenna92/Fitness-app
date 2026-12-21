import { ShieldCheck } from "lucide-react-native";
import React from "react";
import {
  ActivityIndicator,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { BottomSheetModal } from "../BottomSheetModal";
import { AppText } from "../ui/AppText";

interface TrainerConsentModalProps {
  visible: boolean;
  isSubmitting?: boolean;
  trainerName?: string | null;
  onAccept: () => void;
  onDecline: () => void;
}

export function TrainerConsentModal({
  visible,
  isSubmitting = false,
  trainerName,
  onAccept,
  onDecline,
}: TrainerConsentModalProps) {
  const { colors } = useTheme();

  return (
    <BottomSheetModal
      visible={visible}
      onClose={isSubmitting ? () => {} : onDecline}
    >
      <View
        style={[
          styles.sheet,
          {
            backgroundColor: colors.surface,
            borderColor: colors.cardBorder,
          },
        ]}
      >
        <View style={styles.headerRow}>
          <View
            style={[
              styles.iconCircle,
              {
                backgroundColor: colors.primarySoft,
              },
            ]}
          >
            <ShieldCheck size={22} color={colors.primaryText} />
          </View>
          <View style={styles.titleBlock}>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
              COACH DATA SHARING CONSENT
            </AppText>
            <AppText style={[styles.title, { color: colors.text }]}>
              {trainerName
                ? `Link with ${trainerName}`
                : "Authorise Coach Access"}
            </AppText>
          </View>
        </View>

        <View
          style={[
            styles.consentBox,
            {
              backgroundColor: colors.surfaceSubtle,
              borderColor: colors.borderSubtle,
            },
          ]}
        >
          <AppText style={[styles.consentText, { color: colors.text }]}>
            Authorise your coach to access your nutrition targets, meal logs,
            weigh-in history, and consistency status. Raw health data
            remains private on your device.
          </AppText>
        </View>

        <AppText style={[styles.footnote, { color: colors.textSecondary }]}>
          You can revoke access and unlink from your coach at any time in
          Profile → My Coach.
        </AppText>

        <View style={styles.actions}>
          <TouchableOpacity
            onPress={onDecline}
            disabled={isSubmitting}
            activeOpacity={0.8}
            style={[
              styles.declineBtn,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.borderSubtle,
              },
            ]}
          >
            <AppText style={[styles.declineText, { color: colors.textSecondary }]}>
              Decline
            </AppText>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={onAccept}
            disabled={isSubmitting}
            activeOpacity={0.85}
            style={[styles.acceptBtn, { backgroundColor: colors.primary }]}
          >
            {isSubmitting ? (
              <ActivityIndicator size="small" color={colors.onPrimary} />
            ) : (
              <AppText style={[styles.acceptText, { color: colors.onPrimary }]}>
                Authorise &amp; Link
              </AppText>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    padding: 24,
    paddingBottom: 36,
    gap: 16,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  titleBlock: {
    flex: 1,
    gap: 2,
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
  consentBox: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
  },
  consentText: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 14,
    lineHeight: 21,
  },
  footnote: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 12,
    lineHeight: 17,
  },
  actions: {
    flexDirection: "row",
    gap: 12,
    marginTop: 4,
  },
  declineBtn: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  declineText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 14,
  },
  acceptBtn: {
    flex: 1.5,
    height: 48,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  acceptText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 14,
  },
});
