import { Ionicons } from "@expo/vector-icons";
import { ChevronRight } from "lucide-react-native";
import React from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import Animated, {
  FadeInDown,
  FadeOutUp,
  LinearTransition,
} from "react-native-reanimated";
import {
  getSlotLabelForArchetype,
  ResolvedStackLayer,
  STACK_SLOT_ORDER,
  StackArchetypeId,
  StackLayerSlot,
} from "../../constants/stackCatalogue";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { AppText } from "../ui/AppText";

export interface LayerChangeBadge {
  kind: "swapped" | "trimmed";
  summary: string;
}

export interface StackLayerVisualProps {
  archetype: StackArchetypeId;
  layers: ResolvedStackLayer[];
  activeLayerSlot: StackLayerSlot | null;
  availableSlots: StackLayerSlot[];
  swappedSlots?: Set<StackLayerSlot>;
  layerChangeMap?: Map<StackLayerSlot, LayerChangeBadge>;
  onSelectLayer: (slot: StackLayerSlot) => void;
  renderCustomLayerArt?: (layer: ResolvedStackLayer) => React.ReactNode;
}

export function StackLayerVisual({
  archetype,
  layers,
  activeLayerSlot,
  availableSlots,
  swappedSlots,
  layerChangeMap,
  onSelectLayer,
  renderCustomLayerArt,
}: StackLayerVisualProps) {
  const { colors } = useTheme();
  const layerBySlot = new Map(layers.map((l) => [l.slot, l]));
  const activeVisualSlots = STACK_SLOT_ORDER.filter((slot) => layerBySlot.has(slot));
  const missingOptionalSlots = STACK_SLOT_ORDER.filter(
    (slot) => availableSlots.includes(slot) && !layerBySlot.has(slot)
  );

  return (
    <View style={styles.container}>
      <View
        style={[
          styles.stageCard,
          { backgroundColor: colors.card, borderColor: colors.cardBorder },
        ]}
      >
        {activeVisualSlots.map((slot, index) => {
          const layer = layerBySlot.get(slot)!;
          const slotLabel = getSlotLabelForArchetype(archetype, slot);
          const isActive = activeLayerSlot === slot;
          const changeInfo = layerChangeMap?.get(slot);
          const isChanged = Boolean(changeInfo || swappedSlots?.has(slot));

          return (
            <Animated.View
              key={`${slot}-${layer.ingredient.id}`}
              entering={FadeInDown.duration(160)}
              exiting={FadeOutUp.duration(120)}
              layout={LinearTransition.springify().damping(18).stiffness(180)}
            >
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => onSelectLayer(slot)}
                accessibilityRole="button"
                accessibilityLabel={`Customise ${slotLabel}: ${layer.ingredient.name}, ${layer.grams}g`}
                style={[
                  styles.layerRow,
                  index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
                  isActive && {
                    backgroundColor: colors.primarySoft,
                    borderRadius: 12,
                  },
                ]}
              >
                {renderCustomLayerArt ? (
                  <View style={styles.customArtWrap}>{renderCustomLayerArt(layer)}</View>
                ) : null}

                <View style={styles.layerBody}>
                  <View style={styles.layerTop}>
                    <View style={styles.slotLabelWrap}>
                      <AppText
                        style={[
                          styles.slotTag,
                          { color: isActive ? colors.primaryText : colors.textMuted },
                        ]}
                        numberOfLines={1}
                      >
                        {slotLabel.toUpperCase()}
                      </AppText>
                      {isChanged ? (
                        <View
                          style={[
                            styles.swappedPill,
                            { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
                          ]}
                        >
                          <AppText style={[styles.swappedPillText, { color: colors.primaryText }]}>
                            {changeInfo?.kind === "trimmed" ? "Trimmed" : "Swapped"}
                          </AppText>
                        </View>
                      ) : null}
                    </View>
                    <AppText
                      style={[
                        styles.gramsTag,
                        { color: isActive ? colors.primaryText : colors.text },
                      ]}
                    >
                      {layer.grams}g
                    </AppText>
                  </View>

                  <View style={styles.layerBottom}>
                    <AppText style={[styles.ingredientTag, { color: colors.text, flex: 1 }]} numberOfLines={1}>
                      {layer.ingredient.name}
                    </AppText>
                    <AppText style={[styles.kcalTag, { color: colors.textSecondary }]} numberOfLines={1}>
                      {layer.calories} kcal · {layer.protein}g P
                    </AppText>
                  </View>

                  {changeInfo ? (
                    <AppText style={[styles.changeSubNote, { color: colors.primaryText }]} numberOfLines={1}>
                      {changeInfo.summary}
                    </AppText>
                  ) : null}
                </View>

                <ChevronRight
                  size={16}
                  color={isActive ? colors.primaryText : colors.textMuted}
                />
              </TouchableOpacity>
            </Animated.View>
          );
        })}
      </View>

      {missingOptionalSlots.length > 0 ? (
        <View style={styles.optionalWrap}>
          {missingOptionalSlots.map((slot) => {
            const slotLabel = getSlotLabelForArchetype(archetype, slot);
            return (
              <TouchableOpacity
                key={`add-${slot}`}
                activeOpacity={0.8}
                onPress={() => onSelectLayer(slot)}
                accessibilityRole="button"
                accessibilityLabel={`Add ${slotLabel}`}
                style={[
                  styles.addOptionalPill,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.borderSubtle,
                  },
                ]}
              >
                <Ionicons name="add" size={14} color={colors.primaryText} />
                <AppText style={[styles.addOptionalText, { color: colors.textSecondary }]}>
                  Add {slotLabel}
                </AppText>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 10 },
  stageCard: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  layerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 4,
  },
  customArtWrap: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  layerBody: {
    flex: 1,
    gap: 3,
  },
  layerTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  slotLabelWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
  },
  swappedPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
    borderWidth: 1,
  },
  swappedPillText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 9.5,
  },
  slotTag: { fontFamily: FONT_FAMILY.bold, fontSize: 10, letterSpacing: 0.6 },
  gramsTag: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12, fontVariant: ["tabular-nums"] },
  layerBottom: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  ingredientTag: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  kcalTag: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 11.5,
    fontVariant: ["tabular-nums"],
  },
  optionalWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  addOptionalPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: "dashed",
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  addOptionalText: { fontFamily: FONT_FAMILY.semibold, fontSize: 12 },
  changeSubNote: { fontFamily: FONT_FAMILY.semibold, fontSize: 11, fontVariant: ["tabular-nums"] },
});
