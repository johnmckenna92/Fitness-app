import React, { useEffect, useState } from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { CloudUpload } from "lucide-react-native";
import { AppText } from "./AppText";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { countPendingOfflineMutations } from "../../services/offlineStore";
import {
  flushOfflineQueue,
  subscribeOfflineQueueChanges,
} from "../../services/offlineSyncEngine";

export function PendingSyncPill({ userId }: { userId?: string | null }) {
  const { colors } = useTheme();
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    if (!userId) {
      return;
    }
    let active = true;
    const refresh = () => {
      void countPendingOfflineMutations(userId).then((cnt) => {
        if (active) setPendingCount(cnt);
      });
    };
    refresh();
    const unsub = subscribeOfflineQueueChanges(refresh);
    return () => {
      active = false;
      unsub();
    };
  }, [userId]);

  const displayCount = userId ? pendingCount : 0;
  if (!userId || displayCount <= 0) return null;

  return (
    <TouchableOpacity
      activeOpacity={0.8}
      disabled={syncing}
      onPress={() => {
        if (!userId || syncing) return;
        setSyncing(true);
        void flushOfflineQueue(userId, { ignoreBackoff: true }).finally(() => setSyncing(false));
      }}
      accessibilityRole="button"
      accessibilityLabel="Saved on device, waiting to sync. Tap to retry."
      style={[
        styles.pill,
        {
          backgroundColor: colors.surfaceSubtle,
          borderColor: colors.borderSubtle,
        },
      ]}
    >
      <View style={[styles.dot, { backgroundColor: colors.warning }]} />
      <CloudUpload size={13} color={colors.textSecondary} />
      <AppText style={[styles.text, { color: colors.textSecondary }]} numberOfLines={1}>
        {syncing
          ? "Syncing..."
          : `Saved on device · Waiting to sync (${pendingCount})`}
      </AppText>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  text: {
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 11.5,
    fontVariant: ["tabular-nums"],
  },
});
