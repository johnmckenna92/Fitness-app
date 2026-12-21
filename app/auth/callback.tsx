import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import * as Linking from 'expo-linking';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../ctx/ThemeContext';
import { AppText } from '../../components/ui/AppText';
import { MacroStackLogo } from '../../components/ui/MacroStackLogo';
import {
  hasAuthCallbackParams,
  verifyAuthDeepLinkOnce,
} from '../../utils/authDeepLink';

function buildUrlFromParams(params: Record<string, string | string[] | undefined>): string | null {
  const qs = new URLSearchParams();
  for (const key of ['token_hash', 'type', 'code', 'access_token', 'refresh_token', 'error', 'error_description']) {
    const val = params[key];
    if (typeof val === 'string' && val.length > 0) {
      qs.set(key, val);
    }
  }
  const str = qs.toString();
  return str ? `macrostack://auth/callback?${str}` : null;
}

export default function AuthCallbackScreen() {
  const { colors } = useTheme();
  const localParams = useLocalSearchParams();
  const linkingUrl = Linking.useURL();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const run = async () => {
      const paramUrl = buildUrlFromParams(localParams as Record<string, string | string[] | undefined>);
      const initialUrl = await Linking.getInitialURL().catch(() => null);
      const candidateUrl =
        (linkingUrl && hasAuthCallbackParams(linkingUrl) ? linkingUrl : null) ||
        (paramUrl && hasAuthCallbackParams(paramUrl) ? paramUrl : null) ||
        (initialUrl && hasAuthCallbackParams(initialUrl) ? initialUrl : null);

      if (!candidateUrl) {
        if (active) {
          setErrorMsg('No verification token was found in this link. Please request a fresh one.');
        }
        return;
      }

      const result = await verifyAuthDeepLinkOnce(candidateUrl);
      if (!active) return;

      if (!result.ok) {
        setErrorMsg(result.errorMessage || 'This link is invalid or has expired.');
        return;
      }

      if (result.type === 'recovery') {
        router.replace('/(auth)/update-password');
      } else {
        router.replace('/');
      }
    };

    void run();

    return () => {
      active = false;
    };
  }, [linkingUrl, localParams]);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={styles.content}>
        <View style={{ marginBottom: 24 }}>
          <MacroStackLogo variant="wordmark" size="sm" />
        </View>

        {errorMsg ? (
          <>
            <View
              style={[
                styles.iconCircle,
                { backgroundColor: colors.surfaceSubtle, borderColor: colors.destructive },
              ]}
            >
              <Ionicons name="alert-circle-outline" size={36} color={colors.destructive} />
            </View>
            <AppText style={[styles.title, { color: colors.text }]}>Link Expired or Invalid</AppText>
            <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>{errorMsg}</AppText>

            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
              onPress={() => router.replace('/(auth)/forgot-password')}
              activeOpacity={0.85}
            >
              <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
                Request a New Reset Link
              </AppText>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={() => router.replace('/(auth)/login')}
              activeOpacity={0.75}
            >
              <AppText style={[styles.secondaryBtnText, { color: colors.primary }]}>
                Back to Sign In
              </AppText>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <ActivityIndicator size="large" color={colors.primary} style={{ marginBottom: 16 }} />
            <AppText style={[styles.title, { color: colors.text }]}>Verifying Link</AppText>
            <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
              Confirming your MacroStack session...
            </AppText>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { flex: 1, paddingHorizontal: 24, justifyContent: 'center', alignItems: 'center' },
  iconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 1.5,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  title: { fontSize: 22, fontWeight: '800', textAlign: 'center', marginBottom: 8 },
  subtitle: { fontSize: 14, lineHeight: 20, textAlign: 'center', marginBottom: 24 },
  primaryBtn: {
    width: '100%',
    height: 50,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  primaryBtnText: { fontSize: 15, fontWeight: '700' },
  secondaryBtn: { paddingVertical: 10, paddingHorizontal: 16 },
  secondaryBtnText: { fontSize: 14, fontWeight: '600' },
});
