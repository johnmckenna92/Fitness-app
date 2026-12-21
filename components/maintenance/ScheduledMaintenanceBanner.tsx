import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import React, { useEffect, useState } from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { useSystemStatus } from "../../ctx/SystemStatusContext";
import { AppText } from "../ui/AppText";

function formatUkTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function ScheduledMaintenanceBanner() {
  const { colors } = useTheme();
  const { status } = useSystemStatus();
  const [dismissed, setDismissed] = useState(false);
  const [expiredForEnd, setExpiredForEnd] = useState<string | null>(null);

  const windowKey = `@ms_maint_banner_dismissed_${status.maintenance_starts_at ?? "none"}_${status.maintenance_ends_at ?? "none"}_${status.maintenance_message}`;

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(windowKey)
      .then((val) => {
        if (active) setDismissed(val === "1");
      })
      .catch(() => {
        if (active) setDismissed(false);
      });
    return () => {
      active = false;
    };
  }, [windowKey]);

  useEffect(() => {
    const endsAt = status.maintenance_ends_at;
    if (!endsAt) return;
    const endMs = Date.parse(endsAt);
    if (Number.isNaN(endMs)) return;
    const remaining = Math.max(0, endMs - Date.now());
    const timer = setTimeout(() => setExpiredForEnd(endsAt), Math.min(remaining, 2147483647));
    return () => clearTimeout(timer);
  }, [status.maintenance_ends_at]);

  const expired = Boolean(status.maintenance_ends_at && expiredForEnd === status.maintenance_ends_at);
  if (!status.maintenance_notice_active || dismissed || expired) return null;

  const formattedEnd = formatUkTime(status.maintenance_ends_at);
  const message =
    status.maintenance_message.trim() ||
    "Scheduled maintenance is planned. Some smart features may be briefly unavailable.";

  const handleDismiss = () => {
    setDismissed(true);
    void AsyncStorage.setItem(windowKey, "1").catch(() => {});
  };

  return (
    <View
      style={[
        styles.banner,
        {
          backgroundColor: colors.primarySoft,
          borderColor: colors.primaryBorder,
        },
      ]}
    >
      <View style={styles.leftRow}>
        <Ionicons name="information-circle-outline" size={18} color={colors.primaryText} />
        <View style={styles.textWrap}>
          <AppText style={[styles.title, { color: colors.text }]}>
            Maintenance Notice
          </AppText>
          <AppText style={[styles.body, { color: colors.textSecondary }]}>
            {message}
            {formattedEnd ? ` (Ends ${formattedEnd} UK)` : ""}
          </AppText>
        </View>
      </View>
      <TouchableOpacity
        onPress={handleDismiss}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        accessibilityLabel="Dismiss maintenance notice"
        accessibilityRole="button"
      >
        <Ionicons name="close" size={16} color={colors.textSecondary} />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 14,
  },
  leftRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  textWrap: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12.5,
  },
  body: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 12,
    lineHeight: 17,
  },
});
