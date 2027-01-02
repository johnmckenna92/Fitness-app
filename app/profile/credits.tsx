import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import React, { useState } from "react";
import { ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../../components/ui/AppText";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { setIsIntentionalBackground } from "../../utils/intentionalBackground";

export default function CreditsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const [linkError, setLinkError] = useState<string | null>(null);

  const openExternal = async (url: string) => {
    setLinkError(null);
    try {
      setIsIntentionalBackground(true);
      await WebBrowser.openBrowserAsync(url);
    } catch {
      setLinkError("Unable to open browser right now. Please try again later.");
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Credits & Licences"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/profile" as any))}
      />
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 16) + 24 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>DATA &amp; MEDIA SOURCES</AppText>
          <AppText style={[styles.intro, { color: colors.textSecondary }]}>
            MacroStack uses UK nutritional datasets and self-hosted exercise demonstration visuals under the licences below.
          </AppText>
          {linkError ? (
            <AppText style={[styles.errorText, { color: colors.destructive }]}>{linkError}</AppText>
          ) : null}
        </View>

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.sectionTitle, { color: colors.text }]}>Exercise Visuals</AppText>
          <AppText style={[styles.body, { color: colors.textSecondary }]}>
            Self-hosted WebP exercise demonstration visuals are sourced from RepDB under the RepDB Free Tier Licence.
          </AppText>
          <TouchableOpacity
            onPress={() => void openExternal("https://repdb.co")}
            activeOpacity={0.8}
            style={[styles.linkBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
          >
            <AppText style={[styles.linkBtnText, { color: colors.primaryText }]}>Exercise data by RepDB</AppText>
            <Ionicons name="open-outline" size={14} color={colors.primaryText} />
          </TouchableOpacity>
        </View>

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.sectionTitle, { color: colors.text }]}>UK Food Composition Data</AppText>
          <AppText style={[styles.body, { color: colors.textSecondary }]}>
            UK food composition data sourced from the Composition of Foods Integrated Dataset (CoFID 2021), published by Public Health England and the Food Standards Agency.
          </AppText>
          <AppText style={[styles.body, { color: colors.textSecondary }]}>
            Contains public sector information licensed under the Open Government Licence v3.0.
          </AppText>
          <TouchableOpacity
            onPress={() => void openExternal("https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/")}
            activeOpacity={0.8}
            style={[styles.linkBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <AppText style={[styles.linkBtnText, { color: colors.text }]}>Open Government Licence v3.0</AppText>
            <Ionicons name="open-outline" size={14} color={colors.textMuted} />
          </TouchableOpacity>
        </View>

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.sectionTitle, { color: colors.text }]}>Packaged UK Food Products</AppText>
          <AppText style={[styles.body, { color: colors.textSecondary }]}>
            Packaged UK product data supplemented by Open Food Facts under the Open Database Licence (ODbL).
          </AppText>
          <TouchableOpacity
            onPress={() => void openExternal("https://opendatacommons.org/licenses/odbl/")}
            activeOpacity={0.8}
            style={[styles.linkBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <AppText style={[styles.linkBtnText, { color: colors.text }]}>Open Database Licence (ODbL)</AppText>
            <Ionicons name="open-outline" size={14} color={colors.textMuted} />
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 40, gap: 14 },
  card: { borderRadius: 20, borderWidth: 1, padding: 18, gap: 10 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.8 },
  intro: { fontFamily: FONT_FAMILY.regular, fontSize: 13.5, lineHeight: 20 },
  sectionTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  body: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 19 },
  errorText: { fontFamily: FONT_FAMILY.semibold, fontSize: 12.5 },
  linkBtn: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 2,
  },
  linkBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
});
