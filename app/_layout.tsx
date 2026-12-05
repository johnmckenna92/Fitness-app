import '../global.css';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  AppStateStatus,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Stack, router, useSegments, useRootNavigationState } from 'expo-router';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from '../ctx/AuthContext';
import { ThemeProvider, useTheme } from '../ctx/ThemeContext';
import { StatusBar } from 'expo-status-bar';
import Toast, { BaseToast, ErrorToast, ToastConfig } from 'react-native-toast-message';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { GlobalAlert } from '../components/CustomAlert';
import { AppLockModal } from '../components/security/AppLockModal';
import { SaveTickOverlay, triggerSaveTick } from '../components/ui/SaveTickOverlay';
import { Ionicons } from '@expo/vector-icons';
import { ShieldCheck } from 'lucide-react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { supabase } from '../lib/supabase';

import { getIsIntentionalBackground, setIsIntentionalBackground } from '../utils/intentionalBackground';
import { syncScreenCaptureSecurity } from '../utils/screenSecurity';
import {
  configureNotificationHandler,
  getNotificationsModule,
  registerDevicePushToken,
} from '../services/pushNotificationService';

void SplashScreen.preventAutoHideAsync().catch(() => {});

export { ErrorBoundary } from 'expo-router';
export { setIsIntentionalBackground };

const createToastConfig = (colors: any, isDark: boolean): ToastConfig => ({
  success: (props) => (
    <BaseToast
      {...props}
      style={{
        backgroundColor: colors.surface,
        borderLeftColor: colors.primary,
        borderLeftWidth: 6,
        borderColor: colors.cardBorder,
        borderWidth: 1,
        borderRadius: 14,
        height: 'auto',
        minHeight: 64,
        paddingVertical: 12,
        width: '92%',
        alignItems: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: isDark ? 0.35 : 0.12,
        shadowRadius: 8,
        elevation: 6,
      }}
      contentContainerStyle={{
        paddingLeft: 12,
        paddingRight: 16,
      }}
      text1Style={{
        fontSize: 15,
        fontWeight: '700',
        color: colors.text,
      }}
      text2Style={{
        fontSize: 13,
        color: colors.textSecondary,
        marginTop: 2,
        lineHeight: 18,
      }}
      text1NumberOfLines={2}
      text2NumberOfLines={0}
      renderLeadingIcon={() => (
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: 16,
            backgroundColor: colors.surfaceSubtle,
            borderWidth: 1,
            borderColor: colors.primary,
            justifyContent: 'center',
            alignItems: 'center',
            marginLeft: 14,
          }}
        >
          <Ionicons name="checkmark" size={18} color={colors.primary} />
        </View>
      )}
    />
  ),
  error: (props) => (
    <ErrorToast
      {...props}
      style={{
        backgroundColor: colors.surface,
        borderLeftColor: colors.destructive,
        borderLeftWidth: 6,
        borderColor: colors.cardBorder,
        borderWidth: 1,
        borderRadius: 14,
        height: 'auto',
        minHeight: 64,
        paddingVertical: 12,
        width: '92%',
        alignItems: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: isDark ? 0.35 : 0.12,
        shadowRadius: 8,
        elevation: 6,
      }}
      contentContainerStyle={{
        paddingLeft: 12,
        paddingRight: 16,
      }}
      text1Style={{
        fontSize: 15,
        fontWeight: '700',
        color: colors.text,
      }}
      text2Style={{
        fontSize: 13,
        color: colors.textSecondary,
        marginTop: 2,
        lineHeight: 18,
      }}
      text1NumberOfLines={2}
      text2NumberOfLines={0}
      renderLeadingIcon={() => (
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: 16,
            backgroundColor: colors.surfaceSubtle,
            borderWidth: 1,
            borderColor: colors.destructive,
            justifyContent: 'center',
            alignItems: 'center',
            marginLeft: 14,
          }}
        >
          <Ionicons name="alert-circle-outline" size={18} color={colors.destructive} />
        </View>
      )}
    />
  ),
  info: (props) => (
    <BaseToast
      {...props}
      style={{
        backgroundColor: colors.surface,
        borderLeftColor: colors.primary,
        borderLeftWidth: 6,
        borderColor: colors.cardBorder,
        borderWidth: 1,
        borderRadius: 14,
        height: 'auto',
        minHeight: 64,
        paddingVertical: 12,
        width: '92%',
        alignItems: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: isDark ? 0.35 : 0.12,
        shadowRadius: 8,
        elevation: 6,
      }}
      contentContainerStyle={{
        paddingLeft: 12,
        paddingRight: 16,
      }}
      text1Style={{
        fontSize: 15,
        fontWeight: '700',
        color: colors.text,
      }}
      text2Style={{
        fontSize: 13,
        color: colors.textSecondary,
        marginTop: 2,
        lineHeight: 18,
      }}
      text1NumberOfLines={2}
      text2NumberOfLines={0}
      renderLeadingIcon={() => (
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: 16,
            backgroundColor: colors.surfaceSubtle,
            borderWidth: 1,
            borderColor: colors.primary,
            justifyContent: 'center',
            alignItems: 'center',
            marginLeft: 14,
          }}
        >
          <Ionicons name="information-circle-outline" size={18} color={colors.primary} />
        </View>
      )}
    />
  ),
});

function RootLayoutNav() {
  const { session, profile, role, isLocked, isLoading, isProLoading, unlock, signOut, isPickerSuppressed } = useAuth();
  const segments = useSegments();
  const rootNavigationState = useRootNavigationState();
  const appState = useRef(AppState.currentState);
  const backgroundedAtRef = useRef<number | null>(null);
  const isAuthenticating = useRef(false);
  const [isAuthenticatingUi, setIsAuthenticatingUi] = useState(false);
  const [showBiometricsPrompt, setShowBiometricsPrompt] = useState(false);
  const hasVerifiedSession = useRef(false);

  const authenticateBiometrics = useCallback(async () => {
    if (isAuthenticating.current) return;
    isAuthenticating.current = true;
    setIsAuthenticatingUi(true);
    try {
      const enrolledLevel = await LocalAuthentication.getEnrolledLevelAsync();
      if (enrolledLevel === LocalAuthentication.SecurityLevel.NONE) {
        await unlock();
        return;
      }

      const biometricsPref = await AsyncStorage.getItem('@app_prefs_biometrics_enabled');
      const isBiometricsEnabled = biometricsPref === 'true';

      const authOptions: LocalAuthentication.LocalAuthenticationOptions = isBiometricsEnabled
        ? {
            promptMessage: 'Unlock with Biometrics or Device PIN',
            fallbackLabel: 'Use Device PIN',
            cancelLabel: 'Cancel',
            disableDeviceFallback: false,
          }
        : {
            promptMessage: 'Enter Device PIN to unlock',
            promptSubtitle: 'Device PIN required',
            fallbackLabel: 'Use Device PIN',
            cancelLabel: 'Cancel',
            disableDeviceFallback: false,
            requireConfirmation: true,
          };

      const result = await LocalAuthentication.authenticateAsync(authOptions);

      if (result.success) {
        await unlock();
      }
    } catch (e) {
      console.warn('[RootLayout] Biometrics error:', e);
    } finally {
      // Explicitly re-enable the UI button with a fresh onPress trigger
      isAuthenticating.current = false;
      setIsAuthenticatingUi(false);
    }
  }, [unlock]);

  useEffect(() => {
    let isMounted = true;
    if (!session || !profile || isLoading || isProLoading || isLocked) {
      return;
    }

    AsyncStorage.getItem('@app_prefs_biometrics_prompted')
      .then((prompted) => {
        if (isMounted && prompted !== 'true') {
          setShowBiometricsPrompt(true);
        }
      })
      .catch(() => {});

    return () => {
      isMounted = false;
    };
  }, [session, profile, isLoading, isProLoading, isLocked]);

  const handleEnableBiometricsPrompt = useCallback(async () => {
    try {
      await AsyncStorage.setItem('@app_prefs_biometrics_enabled', 'true');
      await AsyncStorage.setItem('@app_prefs_biometrics_prompted', 'true');
      triggerSaveTick();
    } catch (e) {
      console.warn('[RootLayout] Failed saving biometrics prompt:', e);
    } finally {
      setShowBiometricsPrompt(false);
    }
  }, []);

  const handleUseDevicePinOnlyPrompt = useCallback(async () => {
    try {
      await AsyncStorage.setItem('@app_prefs_biometrics_enabled', 'false');
      await AsyncStorage.setItem('@app_prefs_biometrics_prompted', 'true');
    } catch (e) {
      console.warn('[RootLayout] Failed saving PIN-only prompt:', e);
    } finally {
      setShowBiometricsPrompt(false);
    }
  }, []);

  // Sync Android FLAG_SECURE / screen capture privacy on mount & foreground resume
  useEffect(() => {
    void syncScreenCaptureSecurity();
    void configureNotificationHandler();
  }, []);

  // Register device push token on sign-in & handle notification tap deep-linking safely
  useEffect(() => {
    if (!session?.user?.id) return;
    void registerDevicePushToken(session.user.id);
  }, [session?.user?.id]);

  useEffect(() => {
    const Notifications = getNotificationsModule();
    if (!Notifications) return;

    const navigateFromNotificationData = (data: Record<string, any> | undefined) => {
      try {
        const route = typeof data?.route === 'string' ? data.route.trim() : '';
        if (route && route.startsWith('/')) {
          router.push(route as any);
        }
      } catch (err) {
        console.warn('[RootLayout] Notification deep-link error:', err);
      }
    };

    try {
      void Notifications.getLastNotificationResponseAsync()
        .then((response) => {
          const data = response?.notification?.request?.content?.data as Record<string, any> | undefined;
          if (data?.route) navigateFromNotificationData(data);
        })
        .catch(() => {});

      const sub = Notifications.addNotificationResponseReceivedListener((response) => {
        const data = response?.notification?.request?.content?.data as Record<string, any> | undefined;
        navigateFromNotificationData(data);
      });

      return () => {
        try {
          sub.remove();
        } catch {}
      };
    } catch {
      return;
    }
  }, []);

  // AppState listener: 15s background grace period + picker suppression before triggering biometrics
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState: AppStateStatus) => {
      if (nextAppState.match(/inactive|background/)) {
        if (backgroundedAtRef.current === null) {
          backgroundedAtRef.current = Date.now();
        }
        void syncScreenCaptureSecurity();
      } else if (
        appState.current?.match(/inactive|background/) &&
        nextAppState === 'active'
      ) {
        void syncScreenCaptureSecurity();
        const elapsedMs =
          backgroundedAtRef.current !== null ? Date.now() - backgroundedAtRef.current : 0;
        backgroundedAtRef.current = null;

        if (getIsIntentionalBackground() || isPickerSuppressed) {
          setIsIntentionalBackground(false);
        } else if (session && elapsedMs >= 15_000) {
          if (isAuthenticating.current) return;
          authenticateBiometrics();
        }
      }
      appState.current = nextAppState;
    });

    return () => {
      subscription.remove();
    };
  }, [session, authenticateBiometrics, isPickerSuppressed]);

  useEffect(() => {
    if (isLoading || !rootNavigationState?.key) return;

    // Explicitly wait for profile hydration to complete before executing session routing,
    // preventing race conditions where profile is null or updating upon initial login.
    if (session && (isProLoading || !profile)) return;

    const verifySessionAndRoute = async () => {
      const rootSegment = segments[0] as string | undefined;
      const inAuthGroup = rootSegment === '(auth)' || rootSegment === 'auth';
      const isUpdatePassword =
        (inAuthGroup && (segments[1] as string) === 'update-password') ||
        rootSegment === 'update-password';
      const inOnboarding =
        rootSegment === 'onboarding' || rootSegment === '(onboarding)';
      const inClientTabs = rootSegment === '(tabs)' || rootSegment === 'tabs';
      const inTrainerTabs =
        rootSegment === '(trainer-tabs)' || rootSegment === 'trainer-tabs';
      const isRoot = !rootSegment || (rootSegment as string) === 'index';

      // 1. Kick unauthenticated users to login if not already in auth flow
      if (!session) {
        hasVerifiedSession.current = false;
        if (!inAuthGroup && !isUpdatePassword) {
          router.replace('/(auth)/login');
        }
        return;
      }

      // 1b. STRICT AUTH INTERCEPTOR: Validate local session against Supabase backend
      if (session && !hasVerifiedSession.current) {
        const { data: userData, error } = await supabase.auth.getUser();
        if (error || !userData?.user) {
          console.warn('[RootLayout] Dead session detected. Kicking out.');
          await signOut();
          router.replace('/(auth)/login');
          return;
        }
        hasVerifiedSession.current = true;
      }

      const userRole = role ?? profile?.role ?? 'client';

      // 1b-bis. Ban Interceptor: If account is banned, redirect to suspended screen
      const isBanned = Boolean(profile?.is_banned);
      const inSuspendedScreen = rootSegment === 'suspended';
      if (isBanned) {
        if (!inSuspendedScreen) {
          router.replace('/suspended' as any);
        }
        return;
      } else if (inSuspendedScreen) {
        router.replace('/(tabs)');
        return;
      }

      // 1c. Account Locking Interceptor: If account was revoked by trainer, lock out of main app
      const isLockedByTrainer =
        profile?.account_status === 'locked_trainer_revoked' ||
        profile?.account_status === 'inactive';
      const inLockScreen = rootSegment === 'lock';

      if (isLockedByTrainer) {
        if (!inLockScreen) {
          router.replace('/lock');
        }
        return;
      } else if (inLockScreen) {
        router.replace('/(tabs)');
        return;
      }

      // 2. Dynamic RBAC Routing Interceptor
      if (userRole === 'trainer') {
        // Trainer boundary:
        // - Block from auth group (except update-password)
        // - Block from client onboarding and client tabs
        if (inAuthGroup) {
          if (segments[1] === 'update-password') {
            return;
          }
          router.replace('/(trainer-tabs)' as any);
          return;
        }

        if (inClientTabs || inOnboarding) {
          router.replace('/(trainer-tabs)' as any);
          return;
        }
      } else {
        // Client boundary:
        // - Block from trainer tabs
        if (inTrainerTabs) {
          router.replace('/(tabs)');
          return;
        }

        // Post-Login Gatekeeper for clients:
        // Client must strictly pass onboarding gates: height, weight, and goals must be populated.
        const hasHeight = profile?.height !== null && profile?.height !== undefined;
        const hasWeight = profile?.weight !== null && profile?.weight !== undefined;
        const hasGoals = Array.isArray(profile?.goals) && profile?.goals.length > 0;
        const isOnboardingCompleted = Boolean(hasHeight && hasWeight && hasGoals);

        const isProfileIncomplete = !isOnboardingCompleted;

        if (isProfileIncomplete) {
          if (!inOnboarding && !isUpdatePassword && !isRoot) {
            router.replace('/(onboarding)' as any);
          }
          return;
        }

        // Notice: Do NOT auto-redirect out of inOnboarding here.
        // The Taste Profile gate is mandatory and completes by calling router.replace('/(tabs)')
        // after the 10-card deck calibration is swiped.

        // Authenticated client routed out of auth screens
        if (inAuthGroup) {
          if (segments[1] === 'update-password') {
            return;
          }
          router.replace('/');
          return;
        }
      }

      // Notice: app/index.tsx handles Welcome & Biometrics gate and routing to /(onboarding) or /(tabs) / /(trainer-tabs)
    };

    verifySessionAndRoute();
  }, [session, profile, role, isLoading, isProLoading, segments, rootNavigationState?.key, signOut]);

  const { effectiveTheme, colors } = useTheme();

  if (isLoading) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, justifyContent: 'center', alignItems: 'center' }}>
        <StatusBar style={effectiveTheme === 'dark' ? 'light' : 'dark'} />
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <>
      <StatusBar style={effectiveTheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="(trainer-tabs)" />
        <Stack.Screen name="recipe/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="recipe/cooking-mode" options={{ presentation: 'fullScreenModal', headerShown: false }} />
        <Stack.Screen name="recipe/import-url" options={{ presentation: 'modal', headerShown: false }} />
        <Stack.Screen name="recipe/import-ocr" options={{ presentation: 'modal', headerShown: false }} />

        <Stack.Screen name="(auth)" />
        <Stack.Screen name="update-password" />
        <Stack.Screen name="account-security" options={{ headerShown: false }} />
        <Stack.Screen 
          name="(onboarding)" 
          options={{ 
            gestureEnabled: false,
            headerShown: false,
          }} 
        />
        <Stack.Screen name="upgrade" options={{ presentation: 'modal', headerShown: false }} />
        <Stack.Screen name="subscription" options={{ headerShown: false }} />
        <Stack.Screen name="daily-blueprint" options={{ headerShown: false }} />
        <Stack.Screen name="weekly-report" options={{ headerShown: false }} />

        <Stack.Screen name="modal" options={{ presentation: 'modal' }} />
        <Stack.Screen 
          name="scanner" 
          options={{ 
            headerShown: true, 
            title: 'Ingredient Scanner',
            headerStyle: { backgroundColor: colors.surface },
            headerTintColor: colors.text,
            presentation: 'modal'
          }} 
        />
        <Stack.Screen 
          name="fix-meal" 
          options={{ 
            headerShown: true, 
            title: 'Fix My Meal',
            headerStyle: { backgroundColor: colors.surface },
            headerTintColor: colors.text,
            presentation: 'modal'
          }} 
        />
        <Stack.Screen 
          name="chat" 
          options={{ 
            headerShown: true, 
            title: 'Intelligent Coach',
            headerStyle: { backgroundColor: colors.surface },
            headerTintColor: colors.text,
            presentation: 'modal'
          }} 
        />
        <Stack.Screen 
          name="coach/chat" 
          options={{ 
            headerShown: false,
          }} 
        />
        <Stack.Screen
          name="lock"
          options={{
            headerShown: false,
            gestureEnabled: false,
          }}
        />
        <Stack.Screen
          name="suspended"
          options={{
            headerShown: false,
            gestureEnabled: false,
          }}
        />
        <Stack.Screen
          name="trainer/[id]"
          options={{
            headerShown: false,
          }}
        />
        <Stack.Screen
          name="notifications"
          options={{
            headerShown: false,
          }}
        />

      </Stack>

      {/* Post-Signup Biometrics Opt-In Bottom Sheet */}
      <BottomSheetModal
        visible={Boolean(session && showBiometricsPrompt && !isLocked)}
        onClose={handleUseDevicePinOnlyPrompt}
      >
        <View
          style={[
            biometricPromptStyles.sheet,
            { backgroundColor: colors.surface, borderColor: colors.cardBorder },
          ]}
        >
          <View
            style={[
              biometricPromptStyles.iconCircle,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.primary },
            ]}
          >
            <ShieldCheck size={30} color={colors.primary} />
          </View>
          <Text style={[biometricPromptStyles.title, { color: colors.text }]}>
            Enable Biometrics for Faster Unlock?
          </Text>
          <Text style={[biometricPromptStyles.subtitle, { color: colors.textSecondary }]}>
            Your account is protected by your Device PIN by default. Enable Face ID or Fingerprint for instant access.
          </Text>
          <TouchableOpacity
            style={[biometricPromptStyles.primaryBtn, { backgroundColor: colors.primary }]}
            onPress={handleEnableBiometricsPrompt}
            activeOpacity={0.8}
          >
            <Text style={biometricPromptStyles.primaryBtnText}>Enable Biometrics</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[biometricPromptStyles.secondaryBtn, { borderColor: colors.cardBorder }]}
            onPress={handleUseDevicePinOnlyPrompt}
            activeOpacity={0.75}
          >
            <Text style={[biometricPromptStyles.secondaryBtnText, { color: colors.textSecondary }]}>
              Use Device PIN Only
            </Text>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>

      {/* Root Biometric / Device PIN Lock Modal */}
      <AppLockModal
        visible={Boolean(session && isLocked)}
        isAuthenticating={isAuthenticatingUi}
        onUnlock={authenticateBiometrics}
        onSignOut={signOut}
      />
    </>
  );
}

const biometricPromptStyles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 24,
    paddingTop: 26,
    paddingBottom: 34,
    alignItems: 'center',
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  primaryBtn: {
    width: '100%',
    height: 50,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
  },
  primaryBtnText: {
    color: '#0a0a0a',
    fontSize: 15,
    fontWeight: '800',
  },
  secondaryBtn: {
    width: '100%',
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
});

function ToastOverlay({ config }: { config: ToastConfig }) {
  const insets = useSafeAreaInsets();
  return <Toast config={config} topOffset={insets.top + 60} bottomOffset={insets.bottom + 84} />;
}

function RootLayoutInner() {
  const { colors, isDark } = useTheme();
  const toastConfig = React.useMemo(() => createToastConfig(colors, isDark), [colors, isDark]);
  const [fontsLoaded, fontError] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      void SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <SafeAreaProvider style={{ flex: 1, backgroundColor: colors.background }}>
      <AuthProvider>
        <RootLayoutNav />
        <ToastOverlay config={toastConfig} />
        <SaveTickOverlay />
        <GlobalAlert />
      </AuthProvider>
    </SafeAreaProvider>
  );
}

export default function RootLayout() {
  return (
    <ThemeProvider>
      <RootLayoutInner />
    </ThemeProvider>
  );
}





