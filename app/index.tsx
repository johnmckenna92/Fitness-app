import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { router, useRootNavigationState } from 'expo-router';
import { AppText } from '../components/ui/AppText';
import { useAuth } from '../ctx/AuthContext';
import { useTheme } from '../ctx/ThemeContext';

export const BIOMETRICS_STORAGE_KEY = '@app_prefs_biometrics_enabled';

export default function WelcomeRoutingScreen() {
  const { session, profile, role, isLoading, isProLoading, refreshProfile, signOut } = useAuth();
  const { colors } = useTheme();
  const rootNavigationState = useRootNavigationState();
  const hasRedirectedRef = useRef(false);
  const [isRetrying, setIsRetrying] = useState(false);

  useEffect(() => {
    if (hasRedirectedRef.current || !rootNavigationState?.key || isLoading) return;

    if (!session) {
      hasRedirectedRef.current = true;
      router.replace('/(auth)/login');
      return;
    }

    if (isProLoading || !profile) return;

    const userRole = role ?? profile?.role ?? 'client';
    if (userRole === 'trainer') {
      hasRedirectedRef.current = true;
      router.replace('/trainer-portal' as any);
      return;
    }

    const hasHeight = profile?.height !== null && profile?.height !== undefined;
    const hasWeight = profile?.weight !== null && profile?.weight !== undefined;
    const hasGoals = Array.isArray(profile?.goals) && profile?.goals.length > 0;
    const isOnboardingCompleted = Boolean(hasHeight && hasWeight && hasGoals);

    hasRedirectedRef.current = true;
    if (!isOnboardingCompleted) {
      router.replace('/(onboarding)' as any);
    } else {
      router.replace('/(tabs)');
    }
  }, [rootNavigationState?.key, isLoading, isProLoading, session, profile, role]);

  const handleRetry = async () => {
    if (isRetrying) return;
    setIsRetrying(true);
    try {
      await refreshProfile();
    } finally {
      setIsRetrying(false);
    }
  };

  if (!isLoading && !isProLoading && session && !profile) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.cardBorder },
          ]}
        >
          <AppText style={[styles.title, { color: colors.text }]}>
            Unable to Load Profile
          </AppText>
          <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
            Please check your internet connection and try again, or sign out and sign back in.
          </AppText>
          <TouchableOpacity
            style={[
              styles.primaryButton,
              { backgroundColor: colors.primary },
              isRetrying && styles.buttonDisabled,
            ]}
            onPress={handleRetry}
            disabled={isRetrying}
            activeOpacity={0.8}
          >
            {isRetrying ? (
              <ActivityIndicator size="small" color={colors.onPrimary} />
            ) : (
              <AppText style={[styles.primaryButtonText, { color: colors.onPrimary }]}>
                Try Again
              </AppText>
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.secondaryButton, { borderColor: colors.cardBorder }]}
            onPress={signOut}
            disabled={isRetrying}
            activeOpacity={0.75}
          >
            <AppText style={[styles.secondaryButtonText, { color: colors.destructive }]}>
              Sign Out
            </AppText>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ActivityIndicator size="large" color={colors.primary} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 20,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  primaryButton: {
    width: '100%',
    height: 48,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  primaryButtonText: {
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryButton: {
    width: '100%',
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  secondaryButtonText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
