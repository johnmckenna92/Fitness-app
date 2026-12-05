import React, { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { router } from 'expo-router';
import { useAuth } from '../ctx/AuthContext';
import { useTheme } from '../ctx/ThemeContext';

export const BIOMETRICS_STORAGE_KEY = '@app_prefs_biometrics_enabled';

export default function WelcomeRoutingScreen() {
  const { session, profile, role, isLoading, isProLoading } = useAuth();
  const { colors } = useTheme();

  useEffect(() => {
    if (isLoading) return;

    if (!session) {
      router.replace('/(auth)/login');
      return;
    }

    if (isProLoading || !profile) return;

    const userRole = role ?? profile?.role ?? 'client';
    if (userRole === 'trainer') {
      router.replace('/(trainer-tabs)' as any);
      return;
    }

    const hasHeight = profile?.height !== null && profile?.height !== undefined;
    const hasWeight = profile?.weight !== null && profile?.weight !== undefined;
    const hasGoals = Array.isArray(profile?.goals) && profile?.goals.length > 0;
    const isOnboardingCompleted = Boolean(hasHeight && hasWeight && hasGoals);

    if (!isOnboardingCompleted) {
      router.replace('/(onboarding)' as any);
    } else {
      router.replace('/(tabs)');
    }
  }, [isLoading, isProLoading, session, profile, role]);

  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.background }}>
      <ActivityIndicator size="large" color={colors.primary} />
    </View>
  );
}
