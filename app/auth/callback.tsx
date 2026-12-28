import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import * as Linking from 'expo-linking';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../ctx/ThemeContext';
import { useAuth } from '../../ctx/AuthContext';
import { supabase } from '../../lib/supabase';
import { AppText } from '../../components/ui/AppText';
import { MacroStackLogo } from '../../components/ui/MacroStackLogo';
import {
  hasAuthCallbackParams,
  parseAuthDeepLink,
  verifyAuthDeepLinkOnce,
  type AllowedAuthOtpType,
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
  const { session, profile, isLoading, isProLoading, refreshProfile } = useAuth();
  const localParams = useLocalSearchParams();
  const linkingUrl = Linking.useURL();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [parsedType, setParsedType] = useState<AllowedAuthOtpType | null>(null);

  const hasNavigatedRef = useRef(false);
  const verifiedOkRef = useRef(false);
  const refreshProfileRef = useRef(refreshProfile);
  useEffect(() => {
    refreshProfileRef.current = refreshProfile;
  }, [refreshProfile]);

  const paramUrl = useMemo(
    () => buildUrlFromParams(localParams as Record<string, string | string[] | undefined>),
    [
      localParams.token_hash,
      localParams.type,
      localParams.code,
      localParams.access_token,
      localParams.refresh_token,
      localParams.error,
      localParams.error_description,
    ]
  );

  const routeWithProfile = (prof: { role?: string | null; height?: number | null; weight?: number | null; goals?: string[] | null } | null) => {
    if (hasNavigatedRef.current) return;
    hasNavigatedRef.current = true;
    const userRole = prof?.role ?? 'client';
    if (userRole === 'trainer') {
      router.replace('/trainer-portal' as any);
      return;
    }
    const hasHeight = prof?.height !== null && prof?.height !== undefined;
    const hasWeight = prof?.weight !== null && prof?.weight !== undefined;
    const hasGoals = Array.isArray(prof?.goals) && prof.goals.length > 0;
    if (prof && (!hasHeight || !hasWeight || !hasGoals)) {
      router.replace('/(onboarding)' as any);
    } else if (prof) {
      router.replace('/(tabs)');
    } else {
      router.replace('/(onboarding)' as any);
    }
  };

  useEffect(() => {
    let active = true;
    let emptyTimer: ReturnType<typeof setTimeout> | null = null;

    const run = async () => {
      const initialUrl = await Linking.getInitialURL().catch(() => null);
      const candidateUrl =
        (linkingUrl && hasAuthCallbackParams(linkingUrl) ? linkingUrl : null) ||
        (paramUrl && hasAuthCallbackParams(paramUrl) ? paramUrl : null) ||
        (initialUrl && hasAuthCallbackParams(initialUrl) ? initialUrl : null);

      if (!candidateUrl) {
        emptyTimer = setTimeout(() => {
          if (active && !hasNavigatedRef.current) {
            setErrorMsg('No verification token was found in this link. Please sign in or request a fresh link.');
          }
        }, 450);
        return;
      }

      if (active) setErrorMsg(null);
      const parsed = parseAuthDeepLink(candidateUrl);
      if (active && parsed.type) {
        setParsedType(parsed.type);
      }

      const result = await verifyAuthDeepLinkOnce(candidateUrl);
      if (!active || hasNavigatedRef.current) return;

      if (result.type) {
        setParsedType(result.type);
      }

      if (!result.ok) {
        setErrorMsg(result.errorMessage || 'This link is invalid or has expired.');
        return;
      }

      verifiedOkRef.current = true;

      if (result.type === 'recovery') {
        hasNavigatedRef.current = true;
        router.replace('/(auth)/update-password');
        return;
      }

      await refreshProfileRef.current().catch(() => {});
      if (!active || hasNavigatedRef.current) return;

      const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      if (!active || hasNavigatedRef.current) return;

      if (!sessionData?.session) {
        hasNavigatedRef.current = true;
        router.replace('/(auth)/login');
        return;
      }

      const { data: prof } = await supabase
        .from('profiles')
        .select('role, height, weight, goals')
        .eq('id', sessionData.session.user.id)
        .maybeSingle();
      if (!active || hasNavigatedRef.current) return;

      routeWithProfile(prof);
    };

    void run();

    return () => {
      active = false;
      if (emptyTimer) clearTimeout(emptyTimer);
    };
  }, [linkingUrl, paramUrl]);

  // Reactive fallback: if AuthContext finishes hydrating session + profile after verification
  // (or on remount), transition deterministically without hanging on Verifying Link.
  useEffect(() => {
    if (hasNavigatedRef.current || !verifiedOkRef.current) return;
    if (errorMsg || isLoading || isProLoading) return;
    if (!session || !profile) return;
    if (parsedType === 'recovery') {
      hasNavigatedRef.current = true;
      router.replace('/(auth)/update-password');
      return;
    }
    routeWithProfile(profile);
  }, [session, profile, isLoading, isProLoading, errorMsg, parsedType]);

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

            {parsedType === 'recovery' ? (
              <>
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
              <TouchableOpacity
                style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                onPress={() => router.replace('/(auth)/login')}
                activeOpacity={0.85}
              >
                <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
                  Back to Sign In
                </AppText>
              </TouchableOpacity>
            )}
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
