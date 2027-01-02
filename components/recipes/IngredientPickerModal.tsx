import { Ionicons } from "@expo/vector-icons";
import { CameraView, useCameraPermissions } from "expo-camera";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  Modal,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BottomSheetModal } from "../BottomSheetModal";
import { AppText } from "../ui/AppText";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useNetworkStatus } from "../../hooks/useNetworkStatus";
import { supabase } from "../../lib/supabase";
import { setIsIntentionalBackground } from "../../utils/intentionalBackground";

export interface RecipeIngredientItem {
  id: string;
  display_text: string;
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fats: number | null;
  macro_source: "cofid" | "off" | "manual" | "estimated" | "legacy";
}

interface SearchFoodHit {
  food_id: string;
  food_name: string;
  brand_name?: string;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  base_amount: number;
  unit: "g" | "ml";
  source: "cofid" | "off";
}

interface IngredientPickerModalProps {
  visible: boolean;
  onClose: () => void;
  onAddIngredient: (item: RecipeIngredientItem) => void;
}

export function IngredientPickerModal({
  visible,
  onClose,
  onAddIngredient,
}: IngredientPickerModalProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const maxSheetHeight = Math.max(380, Math.round(windowHeight * 0.82));
  const { colors } = useTheme();
  const { suppressLockForPicker } = useAuth();
  const { isOffline } = useNetworkStatus();
  const [permission, requestPermission] = useCameraPermissions();

  const [mode, setMode] = useState<"search" | "barcode" | "manual">("search");
  const [query, setQuery] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [results, setResults] = useState<SearchFoodHit[]>([]);
  const [selectedHit, setSelectedHit] = useState<SearchFoodHit | null>(null);
  const [amountInput, setAmountInput] = useState("100");
  const [hasScanned, setHasScanned] = useState(false);
  const [torchEnabled, setTorchEnabled] = useState(false);

  const [manualName, setManualName] = useState("");
  const [manualAmount, setManualAmount] = useState("");
  const [manualCal, setManualCal] = useState("");
  const [manualProt, setManualProt] = useState("");
  const [manualCarbs, setManualCarbs] = useState("");
  const [manualFats, setManualFats] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);

  const handleModalClose = () => {
    setSelectedHit(null);
    setSearchError(null);
    setManualError(null);
    setHasScanned(false);
    setTorchEnabled(false);
    if (mode === "barcode") setMode("search");
    onClose();
  };

  useEffect(() => {
    if (!visible || mode !== "barcode") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setTorchEnabled(false);
      setMode("search");
      return true;
    });
    return () => sub.remove();
  }, [visible, mode]);

  const parseHitFromServing = (raw: any): SearchFoodHit | null => {
    if (!raw?.food_name) return null;
    const idStr = String(raw.food_id || "");
    const source: "cofid" | "off" = idStr.startsWith("cofid:") ? "cofid" : "off";

    const servings = raw?.servings?.serving;
    const s = Array.isArray(servings) ? servings[0] : servings;
    if (s) {
      const metricUnit = String(s.metric_serving_unit || "g").toLowerCase() === "ml" ? "ml" : "g";
      const baseAmt = Math.max(1, Number(s.metric_serving_amount) || 100);
      return {
        food_id: idStr,
        food_name: String(raw.food_name),
        brand_name: raw.brand_name ? String(raw.brand_name) : undefined,
        calories: Math.max(0, Number(s.calories) || 0),
        protein: Math.max(0, Number(s.protein) || 0),
        carbs: Math.max(0, Number(s.carbohydrate) || 0),
        fats: Math.max(0, Number(s.fat) || 0),
        base_amount: baseAmt,
        unit: metricUnit,
        source,
      };
    }

    const desc = typeof raw?.food_description === "string" ? raw.food_description : "";
    if (!desc) return null;
    const perMatch = desc.match(/Per\s+([\d.]+)\s*(g|ml)/i);
    const calMatch = desc.match(/Calories:\s*([\d.]+)\s*kcal/i);
    const fatMatch = desc.match(/Fat:\s*([\d.]+)\s*g/i);
    const carbMatch = desc.match(/Carbs:\s*([\d.]+)\s*g/i);
    const protMatch = desc.match(/Protein:\s*([\d.]+)\s*g/i);
    if (!calMatch && !protMatch) return null;

    return {
      food_id: idStr,
      food_name: String(raw.food_name),
      brand_name: raw.brand_name ? String(raw.brand_name) : undefined,
      calories: Math.max(0, Number(calMatch?.[1] || 0)),
      protein: Math.max(0, Number(protMatch?.[1] || 0)),
      carbs: Math.max(0, Number(carbMatch?.[1] || 0)),
      fats: Math.max(0, Number(fatMatch?.[1] || 0)),
      base_amount: Math.max(1, Number(perMatch?.[1] || 100)),
      unit: perMatch?.[2]?.toLowerCase() === "ml" ? "ml" : "g",
      source,
    };
  };

  const handleSearch = async () => {
    const trimmed = query.trim();
    if (!trimmed || isOffline) return;
    setIsSearching(true);
    setSearchError(null);
    setSelectedHit(null);
    try {
      const { data, error } = await supabase.functions.invoke("food-lookup", {
        body: { query: trimmed, source_mode: "all" },
      });
      if (error || data?.error) {
        setSearchError("Could not search foods right now. Try manual entry.");
        setResults([]);
        return;
      }
      const rawFoods = data?.foods?.food;
      const list = Array.isArray(rawFoods) ? rawFoods : rawFoods ? [rawFoods] : [];
      const mapped = list.map(parseHitFromServing).filter((x): x is SearchFoodHit => Boolean(x));
      setResults(mapped);
      if (mapped.length === 0) {
        setSearchError("No UK foods matched that search. Try a simpler term or manual entry.");
      }
    } catch {
      setSearchError("Could not search foods right now.");
    } finally {
      setIsSearching(false);
    }
  };

  const handleOpenBarcode = async () => {
    if (isOffline) {
      setSearchError("Connect to the internet to scan barcodes.");
      return;
    }
    if (!permission?.granted) {
      suppressLockForPicker();
      setIsIntentionalBackground(true);
      const res = await requestPermission();
      if (!res.granted) {
        setSearchError("Camera permission is needed to scan barcodes.");
        return;
      }
    }
    setHasScanned(false);
    setSearchError(null);
    setMode("barcode");
  };

  const handleBarcodeScanned = async ({ data: barcodeData }: { data: string }) => {
    if (hasScanned || !barcodeData) return;
    setHasScanned(true);
    setTorchEnabled(false);
    setMode("search");
    setIsSearching(true);
    setSearchError(null);
    try {
      const { data, error } = await supabase.functions.invoke("food-lookup", {
        body: { barcode: barcodeData },
      });
      if (error || data?.error || !data?.food) {
        setSearchError("Barcode not found in UK database. Try searching or manual entry.");
        return;
      }
      const hit = parseHitFromServing(data.food);
      if (hit) {
        setSelectedHit(hit);
        setAmountInput(String(Math.round(hit.base_amount)));
        setResults([hit]);
      } else {
        setSearchError("Could not read nutrition values for this barcode.");
      }
    } catch {
      setSearchError("Barcode lookup failed. Please try again.");
    } finally {
      setIsSearching(false);
    }
  };

  const handleConfirmSelected = () => {
    if (!selectedHit) return;
    const amt = Math.max(1, parseFloat(amountInput.replace(",", ".")) || selectedHit.base_amount);
    const factor = amt / selectedHit.base_amount;
    const label = selectedHit.brand_name
      ? `${Math.round(amt)}${selectedHit.unit} ${selectedHit.brand_name} ${selectedHit.food_name}`
      : `${Math.round(amt)}${selectedHit.unit} ${selectedHit.food_name}`;
    onAddIngredient({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      display_text: label.slice(0, 140),
      calories: Math.round(selectedHit.calories * factor),
      protein: Math.round(selectedHit.protein * factor * 10) / 10,
      carbs: Math.round(selectedHit.carbs * factor * 10) / 10,
      fats: Math.round(selectedHit.fats * factor * 10) / 10,
      macro_source: selectedHit.source,
    });
    setSelectedHit(null);
    setQuery("");
    setResults([]);
    onClose();
  };

  const handleConfirmManual = () => {
    const name = manualName.trim();
    if (!name) {
      setManualError("Please enter an ingredient name.");
      return;
    }
    const amt = manualAmount.trim();
    const displayText = amt ? `${amt} ${name}` : name;
    const cal = manualCal.trim() ? Math.max(0, Math.round(Number(manualCal) || 0)) : 0;
    const prot = manualProt.trim() ? Math.max(0, Math.round((Number(manualProt) || 0) * 10) / 10) : 0;
    const carbs = manualCarbs.trim() ? Math.max(0, Math.round((Number(manualCarbs) || 0) * 10) / 10) : 0;
    const fats = manualFats.trim() ? Math.max(0, Math.round((Number(manualFats) || 0) * 10) / 10) : 0;
    onAddIngredient({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      display_text: displayText.slice(0, 140),
      calories: cal,
      protein: prot,
      carbs: carbs,
      fats: fats,
      macro_source: "manual",
    });
    setManualName("");
    setManualAmount("");
    setManualCal("");
    setManualProt("");
    setManualCarbs("");
    setManualFats("");
    setManualError(null);
    onClose();
  };

  const previewAmt = selectedHit
    ? Math.max(1, parseFloat(amountInput.replace(",", ".")) || selectedHit.base_amount)
    : 100;
  const previewFactor = selectedHit ? previewAmt / selectedHit.base_amount : 1;

  return (
    <>
      <BottomSheetModal visible={visible && mode !== "barcode"} onClose={handleModalClose}>
        <View
          style={[
            st.sheet,
            {
              backgroundColor: colors.surface,
              borderColor: colors.cardBorder,
              maxHeight: maxSheetHeight,
              paddingBottom: Math.max(insets.bottom, 16) + 8,
            },
          ]}
        >
          <View style={st.header}>
            <AppText style={[st.title, { color: colors.text }]}>Add Ingredient</AppText>
            <TouchableOpacity onPress={handleModalClose} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <View style={st.modeRow}>
            <TouchableOpacity
              onPress={() => setMode("search")}
              style={[
                st.modeTab,
                {
                  backgroundColor: mode === "search" ? colors.primarySoft : colors.surfaceSubtle,
                  borderColor: mode === "search" ? colors.primaryBorder : colors.cardBorder,
                },
              ]}
            >
              <Ionicons name="search-outline" size={14} color={mode === "search" ? colors.primaryText : colors.textSecondary} />
              <AppText style={[st.modeText, { color: mode === "search" ? colors.primaryText : colors.textSecondary }]}>
                UK Foods
              </AppText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handleOpenBarcode}
              style={[
                st.modeTab,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.cardBorder,
                },
              ]}
            >
              <Ionicons name="barcode-outline" size={14} color={colors.textSecondary} />
              <AppText style={[st.modeText, { color: colors.textSecondary }]}>
                Barcode
              </AppText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setMode("manual")}
              style={[
                st.modeTab,
                {
                  backgroundColor: mode === "manual" ? colors.primarySoft : colors.surfaceSubtle,
                  borderColor: mode === "manual" ? colors.primaryBorder : colors.cardBorder,
                },
              ]}
            >
              <Ionicons name="create-outline" size={14} color={mode === "manual" ? colors.primaryText : colors.textSecondary} />
              <AppText style={[st.modeText, { color: mode === "manual" ? colors.primaryText : colors.textSecondary }]}>
                Manual
              </AppText>
            </TouchableOpacity>
          </View>
          {mode === "manual" ? (
          <ScrollView
            style={st.scrollBody}
            contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 20 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <AppText style={[st.label, { color: colors.textSecondary }]}>INGREDIENT NAME</AppText>
            <TextInput
              value={manualName}
              onChangeText={(t) => {
                setManualName(t);
                setManualError(null);
              }}
              placeholder="e.g. Chicken breast"
              placeholderTextColor={colors.textMuted}
              maxLength={100}
              style={[st.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]}
            />
            <AppText style={[st.label, { color: colors.textSecondary }]}>QUANTITY (OPTIONAL)</AppText>
            <TextInput
              value={manualAmount}
              onChangeText={setManualAmount}
              placeholder="e.g. 200g or 1 tbsp"
              placeholderTextColor={colors.textMuted}
              maxLength={40}
              style={[st.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]}
            />
            <View style={st.macroRow}>
              <View style={st.macroCol}>
                <AppText style={[st.label, { color: colors.textSecondary }]}>KCAL</AppText>
                <TextInput
                  value={manualCal}
                  onChangeText={(t) => setManualCal(t.replace(/[^0-9]/g, ""))}
                  keyboardType="numeric"
                  placeholder="0"
                  placeholderTextColor={colors.textMuted}
                  maxLength={5}
                  style={[st.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]}
                />
              </View>
              <View style={st.macroCol}>
                <AppText style={[st.label, { color: colors.textSecondary }]}>PROTEIN (G)</AppText>
                <TextInput
                  value={manualProt}
                  onChangeText={(t) => setManualProt(t.replace(/[^0-9.]/g, ""))}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={colors.textMuted}
                  maxLength={5}
                  style={[st.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]}
                />
              </View>
            </View>
            <View style={st.macroRow}>
              <View style={st.macroCol}>
                <AppText style={[st.label, { color: colors.textSecondary }]}>CARBS (G)</AppText>
                <TextInput
                  value={manualCarbs}
                  onChangeText={(t) => setManualCarbs(t.replace(/[^0-9.]/g, ""))}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={colors.textMuted}
                  maxLength={5}
                  style={[st.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]}
                />
              </View>
              <View style={st.macroCol}>
                <AppText style={[st.label, { color: colors.textSecondary }]}>FATS (G)</AppText>
                <TextInput
                  value={manualFats}
                  onChangeText={(t) => setManualFats(t.replace(/[^0-9.]/g, ""))}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={colors.textMuted}
                  maxLength={5}
                  style={[st.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]}
                />
              </View>
            </View>
            {manualError ? <AppText style={[st.errorText, { color: colors.destructive }]}>{manualError}</AppText> : null}
            <TouchableOpacity onPress={handleConfirmManual} style={[st.primaryBtn, { backgroundColor: colors.primary }]}>
              <AppText style={[st.primaryBtnText, { color: colors.onPrimary }]}>Add Ingredient</AppText>
            </TouchableOpacity>
          </ScrollView>
        ) : (
          <ScrollView
            style={[st.scrollBody, { minHeight: 280 }]}
            contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 20 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={st.searchRow}>
              <TextInput
                value={query}
                onChangeText={setQuery}
                onSubmitEditing={handleSearch}
                returnKeyType="search"
                placeholder={isOffline ? "Search requires internet..." : "Search UK CoFID or supermarket foods..."}
                placeholderTextColor={colors.textMuted}
                editable={!isOffline}
                maxLength={80}
                style={[st.searchInput, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]}
              />
              <TouchableOpacity
                onPress={handleSearch}
                disabled={isSearching || isOffline || !query.trim()}
                style={[st.searchBtn, { backgroundColor: isOffline ? colors.surfaceSubtle : colors.primary }]}
              >
                {isSearching ? (
                  <ActivityIndicator size="small" color={colors.onPrimary} />
                ) : (
                  <Ionicons name="search" size={18} color={isOffline ? colors.textMuted : colors.onPrimary} />
                )}
              </TouchableOpacity>
            </View>

            {searchError ? <AppText style={[st.errorText, { color: colors.destructive }]}>{searchError}</AppText> : null}

            {selectedHit ? (
              <View style={[st.selectedCard, { backgroundColor: colors.surfaceSubtle, borderColor: colors.primaryBorder }]}>
                <AppText style={[st.hitName, { color: colors.text }]}>
                  {selectedHit.brand_name ? `${selectedHit.brand_name} · ${selectedHit.food_name}` : selectedHit.food_name}
                </AppText>
                <View style={st.amountRow}>
                  <AppText style={{ fontSize: 13, fontWeight: "600", color: colors.textSecondary }}>Amount ({selectedHit.unit}):</AppText>
                  <TextInput
                    value={amountInput}
                    onChangeText={(t) => setAmountInput(t.replace(/[^0-9.]/g, ""))}
                    keyboardType="decimal-pad"
                    maxLength={6}
                    style={[st.amountInput, { backgroundColor: colors.surface, borderColor: colors.cardBorder, color: colors.text }]}
                  />
                </View>
                <AppText style={[st.tabularMeta, { color: colors.textSecondary }]}>
                  {Math.round(selectedHit.calories * previewFactor)} kcal · P {Math.round(selectedHit.protein * previewFactor)}g · C {Math.round(selectedHit.carbs * previewFactor)}g · F {Math.round(selectedHit.fats * previewFactor)}g
                </AppText>
                <TouchableOpacity onPress={handleConfirmSelected} style={[st.primaryBtn, { backgroundColor: colors.primary, marginTop: 10 }]}>
                  <AppText style={[st.primaryBtnText, { color: colors.onPrimary }]}>Add to Recipe</AppText>
                </TouchableOpacity>
              </View>
            ) : (
              results.map((hit) => (
                <TouchableOpacity
                  key={hit.food_id}
                  onPress={() => {
                    setSelectedHit(hit);
                    setAmountInput(String(Math.round(hit.base_amount)));
                  }}
                  style={[st.hitRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder }]}
                >
                  <View style={{ flex: 1 }}>
                    <AppText style={[st.hitName, { color: colors.text }]} numberOfLines={1}>
                      {hit.brand_name ? `${hit.brand_name} · ${hit.food_name}` : hit.food_name}
                    </AppText>
                    <AppText style={[st.tabularMeta, { color: colors.textSecondary }]}>
                      Per {Math.round(hit.base_amount)}{hit.unit}: {Math.round(hit.calories)} kcal · P {Math.round(hit.protein)}g
                    </AppText>
                  </View>
                  <Ionicons name="add-circle-outline" size={20} color={colors.primaryText} />
                </TouchableOpacity>
              ))
            )}
          </ScrollView>
        )}
        </View>
      </BottomSheetModal>

      <Modal
        visible={visible && mode === "barcode"}
        animationType="fade"
        presentationStyle="fullScreen"
        onRequestClose={() => {
          setTorchEnabled(false);
          setMode("search");
        }}
      >
        <View style={[st.scannerModal, { backgroundColor: colors.background }]}>
          <View
            style={[
              st.scannerHeader,
              {
                paddingTop: Math.max(insets.top, 12) + 8,
                backgroundColor: colors.surface,
                borderBottomColor: colors.cardBorder,
              },
            ]}
          >
            <AppText style={[st.scannerTitle, { color: colors.text }]}>Scan Barcode</AppText>
            <View style={st.scannerActions}>
              <TouchableOpacity
                onPress={() => setTorchEnabled((v) => !v)}
                accessibilityLabel={torchEnabled ? "Turn torch off" : "Turn torch on"}
                accessibilityRole="button"
                style={[
                  st.scannerIconBtn,
                  {
                    backgroundColor: torchEnabled ? colors.primarySoft : colors.surfaceSubtle,
                    borderColor: torchEnabled ? colors.primaryBorder : colors.cardBorder,
                  },
                ]}
              >
                <Ionicons
                  name={torchEnabled ? "flash" : "flash-off"}
                  size={18}
                  color={torchEnabled ? colors.primaryText : colors.text}
                />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  setTorchEnabled(false);
                  setMode("search");
                }}
                accessibilityLabel="Close barcode scanner"
                accessibilityRole="button"
                style={[
                  st.scannerIconBtn,
                  { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder },
                ]}
              >
                <Ionicons name="close" size={20} color={colors.text} />
              </TouchableOpacity>
            </View>
          </View>
          <View style={[st.scannerBody, { backgroundColor: colors.background, paddingBottom: insets.bottom }]}>
            <CameraView
              style={st.scannerCamera}
              facing="back"
              enableTorch={torchEnabled}
              onBarcodeScanned={handleBarcodeScanned}
              barcodeScannerSettings={{ barcodeTypes: ["ean13", "ean8", "upc_a", "upc_e"] }}
            />
          </View>
        </View>
      </Modal>
    </>
  );
}


const st = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: 18,
    paddingTop: 16,
    overflow: "hidden",
  },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  title: { fontSize: 17, fontWeight: "800" },
  modeRow: { flexDirection: "row", gap: 8, marginBottom: 12 },
  modeTab: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
  },
  modeText: { fontSize: 12, fontWeight: "700" },
  scrollBody: { flexShrink: 1 },
  scannerModal: { flex: 1 },
  scannerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  scannerTitle: { fontSize: 17, fontWeight: "800" },
  scannerActions: { flexDirection: "row", alignItems: "center", gap: 10 },
  scannerIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  scannerBody: { flex: 1, overflow: "hidden" },
  scannerCamera: { flex: 1 },
  searchRow: { flexDirection: "row", gap: 8, marginBottom: 10 },
  searchInput: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  searchBtn: { width: 44, borderRadius: 10, justifyContent: "center", alignItems: "center" },
  hitRow: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 10, borderWidth: 1, marginBottom: 8 },
  hitName: { fontSize: 14, fontWeight: "700", marginBottom: 2 },
  tabularMeta: { fontSize: 12, fontVariant: ["tabular-nums"] },
  selectedCard: { padding: 14, borderRadius: 12, borderWidth: 1, marginBottom: 12 },
  amountRow: { flexDirection: "row", alignItems: "center", gap: 10, marginVertical: 10 },
  amountInput: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6, width: 88, fontSize: 14, fontWeight: "700", fontVariant: ["tabular-nums"] },
  label: { fontSize: 11, fontWeight: "700", letterSpacing: 0.4, marginBottom: 4, marginTop: 8 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  macroRow: { flexDirection: "row", gap: 10 },
  macroCol: { flex: 1 },
  errorText: { fontSize: 12, fontWeight: "600", marginTop: 8 },
  primaryBtn: { marginTop: 14, paddingVertical: 12, borderRadius: 12, alignItems: "center" },
  primaryBtnText: { fontSize: 14, fontWeight: "800" },
});
