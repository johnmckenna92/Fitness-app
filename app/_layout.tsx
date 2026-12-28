import '../global.css';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  AppStateStatus,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Stack, router, useSegments, useRootNavigationState } from 'expo-router';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from '../ctx/AuthContext';
import { SystemStatusProvider, useSystemStatus } from '../ctx/SystemStatusContext';
import { ThemeProvider, useTheme } from '../ctx/ThemeContext';
import { MaintenanceLockoutView } from '../components/maintenance/MaintenanceLockoutView';
import { StatusBar } from 'expo-status-bar';
import Toast, { BaseToast, ErrorToast, ToastConfig } from 'react-native-toast-message';
import { BottomSheetModal } from '../components/BottomSheetModal';
import { GlobalAlert } from '../components/CustomAlert';
import { AppLockModal } from '../components/security/AppLockModal';
import { OfflineGraceExpiredView } from '../components/security/OfflineGraceExpiredView';
import { SaveTickOverlay, triggerSaveTick } from '../components/ui/SaveTickOverlay';
import { getIsDeviceOffline } from '../hooks/useNetworkStatus';
import { Ionicons } from '@expo/vector-icons';
import { ShieldCheck } from 'lucide-react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';
import * as SplashScreen from 'expo-splash-screen';
import { hasAuthCallbackParams, parseAuthDeepLink } from '../utils/authDeepLink';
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
import { getEffectiveTier } from '../utils/entitlements';
import {
  configureNotificationHandler,
  getNotificationsModule,
  registerDevicePushTokenWithStatus,
  syncLocalWeighInReminder,
  syncWeeklyTasteCheckInReminder,
} from '../services/pushNotificationService';
import { AppText } from '../components/ui/AppText';
import {
  flushOfflineQueue,
  isAuthRevocationError,
  isNetworkOrTimeoutError,
  subscribeNetInfoAutoFlush,
  triggerVerifiedAutoFlush,
} from '../services/offlineSyncEngine';
import { getCalibrationEligibility } from '../services/tasteCalibrationService';
import {
  getLocalWeighInSchedule,
  resolveWeighInScheduleConfig,
} from '../utils/weighInSchedule';
import {
  countDistinctWeightDaysLast7,
  getLocalDateString,
  hasWeightLogForDate,
} from '../services/dailyLogsService';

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
  const {
    session,
    profile,
    role,
    isLocked,
    isLoading,
    isProLoading,
    isOfflineMode,
    offlineGraceExpired,
    offlineGraceReason,
    reverifyOnlineSession,
    unlock,
    signOut,
    isPickerSuppressed,
  } = useAuth();
  const [retryingOfflineGrace, setRetryingOfflineGrace] = useState(false);
  const { status: systemStatus, loading: systemStatusLoading, refreshStatus } = useSystemStatus();
  const segments = useSegments();
  const rootNavigationState = useRootNavigationState();
  const appState = useRef(AppState.currentState);
  const backgroundedAtRef = useRef<number | null>(null);
  const isAuthenticating = useRef(false);
  const hasAutoPromptedLockRef = useRef(false);
  const [isAuthenticatingUi, setIsAuthenticatingUi] = useState(false);
  const [showBiometricsPrompt, setShowBiometricsPrompt] = useState(false);
  const hasVerifiedSession = useRef(false);
  const handledNotificationIdRef = useRef<string | null>(null);
  const pendingNotificationRouteRef = useRef<string | null>(null);
  const handledAuthUrlRef = useRef<string | null>(null);
  const [notificationTick, setNotificationTick] = useState(0);

  const authenticateBiometrics = useCallback(async () => {
    if (isAuthenticating.current) return;
    isAuthenticating.current = true;
    setIsAuthenticatingUi(true);
    try {
      const biometricsPref = await AsyncStorage.getItem('@app_prefs_biometrics_enabled');
      if (biometricsPref !== 'true') {
        await unlock();
        return;
      }

      const enrolledLevel = await LocalAuthentication.getEnrolledLevelAsync();
      if (enrolledLevel === LocalAuthentication.SecurityLevel.NONE) {
        await unlock();
        return;
      }

      const authOptions: LocalAuthentication.LocalAuthenticationOptions = {
        promptMessage: 'Unlock MacroStack',
        fallbackLabel: 'Use Device Passcode',
        cancelLabel: 'Cancel',
        disableDeviceFallback: false,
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

  // Auto-trigger biometric/passcode prompt once when the lock screen becomes visible
  useEffect(() => {
    const shouldLock = Boolean(session && isLocked);
    if (!shouldLock) {
      hasAutoPromptedLockRef.current = false;
      return;
    }
    if (hasAutoPromptedLockRef.current) return;
    hasAutoPromptedLockRef.current = true;
    void authenticateBiometrics();
  }, [session, isLocked, authenticateBiometrics]);

  // Sync recurring local weigh-in reminder whenever schedule or profile changes
  useEffect(() => {
    if (!profile?.id) return;
    let active = true;
    void (async () => {
      try {
        const [localDays, hasLoggedToday, weighInDaysLast7] = await Promise.all([
          getLocalWeighInSchedule(profile.id),
          hasWeightLogForDate(profile.id, getLocalDateString()),
          countDistinctWeightDaysLast7(profile.id),
        ]);
        if (!active) return;
        const { isActiveTrainerLinked: isTrainerLinked, isPro: hasProAccess } = getEffectiveTier(profile);
        const { days, time } = resolveWeighInScheduleConfig({
          profile,
          isActiveTrainerLinked: isTrainerLinked,
          hasProAccess,
          localCustomDays: localDays,
        });
        await syncLocalWeighInReminder({
          userId: profile.id,
          days,
          time,
          hasLoggedToday,
          muteWhenWeighingDaily: Boolean(profile.mute_scheduled_weigh_in_when_daily),
          weighInDaysLast7,
        });
        const tasteEligibility = await getCalibrationEligibility({
          userId: profile.id,
          dietaryPreferences: profile.dietary_preferences,
          hardExclusions: profile.hard_exclusions,
        }).catch(() => ({ eligible: false }));
        if (!active) return;
        await syncWeeklyTasteCheckInReminder({
          userId: profile.id,
          isDue: tasteEligibility.eligible,
        });
      } catch (err) {
        console.warn('[RootLayout] Weigh-in reminder sync warning:', err);
      }
    })();
    return () => {
      active = false;
    };
  }, [profile]);

  useEffect(() => {
    let isMounted = true;
    const currentGroup = segments[0];
    if (!session || !profile || profile.is_banned || isLoading || isProLoading || isLocked || currentGroup !== '(tabs)') {
      return;
    }

    (async () => {
      try {
        const [prompted, hasHardware, isEnrolled] = await Promise.all([
          AsyncStorage.getItem('@app_prefs_biometrics_prompted'),
          LocalAuthentication.hasHardwareAsync(),
          LocalAuthentication.isEnrolledAsync(),
        ]);
        if (isMounted && prompted !== 'true' && hasHardware && isEnrolled) {
          setShowBiometricsPrompt(true);
        }
      } catch {
        // Non-blocking
      }
    })();

    return () => {
      isMounted = false;
    };
  }, [session, profile, isLoading, isProLoading, isLocked, segments]);

  const handleEnableBiometricsPrompt = useCallback(async () => {
    try {
      setIsIntentionalBackground(true);
      const authRes = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Confirm biometric unlock',
        fallbackLabel: 'Use Device Passcode',
      });
      if (authRes.success) {
        await AsyncStorage.setItem('@app_prefs_biometrics_enabled', 'true');
        await AsyncStorage.setItem('@app_prefs_biometrics_prompted', 'true');
        triggerSaveTick();
      } else {
        await AsyncStorage.setItem('@app_prefs_biometrics_enabled', 'false');
        await AsyncStorage.setItem('@app_prefs_biometrics_prompted', 'true');
      }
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

  useEffect(() => {
    void configureNotificationHandler();
  }, []);

  const pushRegisteredRef = useRef<string | null>(null);

  // Register device push token on sign-in only if OS permission was already granted
  useEffect(() => {
    const uid = session?.user?.id;
    if (!uid) {
      pushRegisteredRef.current = null;
      return;
    }
    let active = true;
    void (async () => {
      const pushPref = await AsyncStorage.getItem('@app_notif_prefs_push').catch(() => null);
      if (!active || pushPref === 'false') return;
      const res = await registerDevicePushTokenWithStatus(uid, { requestPermission: false });
      if (active && res.status === 'registered') {
        pushRegisteredRef.current = uid;
      }
    })();
    return () => {
      active = false;
    };
  }, [session?.user?.id]);

  useEffect(() => {
    const Notifications = getNotificationsModule();
    if (!Notifications) return;

    const resolveNotificationRoute = (data: Record<string, any> | undefined): string | null => {
      const raw = typeof data?.route === 'string' ? data.route.trim() : '';
      if (!raw || !raw.startsWith('/')) return null;
      if (raw === '/' || raw === '/(tabs)/index') return '/(tabs)';
      if (raw === '/(tabs)/profile' || raw.startsWith('/(tabs)/profile/')) {
        return raw.replace('/(tabs)/profile', '/profile');
      }
      return raw;
    };

    const handleNotificationResponse = (response: any) => {
      try {
        const data = response?.notification?.request?.content?.data as Record<string, any> | undefined;
        const route = resolveNotificationRoute(data);
        if (!route) return;

        const identifier =
          typeof response?.notification?.request?.identifier === 'string' &&
          response.notification.request.identifier.trim()
            ? response.notification.request.identifier.trim()
            : `${response?.notification?.date ?? 'notif'}:${route}`;

        if (handledNotificationIdRef.current === identifier) {
          return;
        }
        handledNotificationIdRef.current = identifier;
        pendingNotificationRouteRef.current = route;
        setNotificationTick((t) => t + 1);
      } catch (err) {
        console.warn('[RootLayout] Notification response parse error:', err);
      }
    };

    try {
      void Notifications.getLastNotificationResponseAsync()
        .then((response) => {
          if (response) {
            handleNotificationResponse(response);
            if (typeof Notifications.clearLastNotificationResponseAsync === 'function') {
              void Notifications.clearLastNotificationResponseAsync().catch(() => {});
            }
          }
        })
        .catch(() => {});

      const sub = Notifications.addNotificationResponseReceivedListener((response) => {
        handleNotificationResponse(response);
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

  // Drain queued notification route only after navigation, auth, profile, lock, and base stack are ready
  useEffect(() => {
    const pendingRoute = pendingNotificationRouteRef.current;
    if (!pendingRoute) return;
    if (!rootNavigationState?.key || isLoading || isProLoading) return;
    if (!session || !profile || isLocked) return;

    const rootSegment = segments[0] as string | undefined;
    // Wait until app/index.tsx and (auth) have resolved to the base tab stack
    if (!rootSegment || rootSegment === 'index' || rootSegment === '(auth)' || rootSegment === 'auth' || rootSegment === 'update-password') {
      return;
    }

    const isBanned = Boolean(profile?.is_banned);
    const isLockedByTrainer =
      profile?.account_status === 'locked_trainer_revoked' ||
      profile?.account_status === 'inactive';
    if (isBanned || isLockedByTrainer) {
      pendingNotificationRouteRef.current = null;
      return;
    }

    const userRole = role ?? profile?.role ?? 'client';
    if (userRole === 'trainer') {
      pendingNotificationRouteRef.current = null;
      if (rootSegment !== 'trainer-portal') {
        router.replace('/trainer-portal' as any);
      }
      return;
    }

    const hasHeight = profile?.height !== null && profile?.height !== undefined;
    const hasWeight = profile?.weight !== null && profile?.weight !== undefined;
    const hasGoals = Array.isArray(profile?.goals) && profile?.goals.length > 0;
    if (!hasHeight || !hasWeight || !hasGoals) {
      pendingNotificationRouteRef.current = null;
      return;
    }

    const target = pendingRoute;
    pendingNotificationRouteRef.current = null;

    try {
      if (target === '/(tabs)') {
        if (rootSegment !== '(tabs)') {
          router.replace('/(tabs)' as any);
        }
        return;
      }

      const targetSegment = target.replace(/^\//, '').split('/')[0];
      if (rootSegment !== targetSegment) {
        router.push(target as any);
      }
    } catch (err) {
      console.warn('[RootLayout] Notification deep-link error:', err);
    }
  }, [
    notificationTick,
    rootNavigationState?.key,
    isLoading,
    isProLoading,
    session,
    profile,
    role,
    isLocked,
    segments,
  ]);

  // AppState listener: reset intentional background flag on foreground return & retry push registration if needed
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState: AppStateStatus) => {
      if (nextAppState.match(/inactive|background/)) {
        if (backgroundedAtRef.current === null) {
          backgroundedAtRef.current = Date.now();
        }
      } else if (
        appState.current?.match(/inactive|background/) &&
        nextAppState === 'active'
      ) {
        backgroundedAtRef.current = null;
        if (getIsIntentionalBackground() || isPickerSuppressed) {
          setIsIntentionalBackground(false);
        }
        const uid = session?.user?.id;
        if (uid) {
          void triggerVerifiedAutoFlush(uid, {
            onBeforeFlush: reverifyOnlineSession,
            onRevoked: () => {
              void signOut().then(() => {
                router.replace('/(auth)/login');
              });
            },
            retryOnRemaining: true,
            ignoreBackoff: true,
          });
        }
        if (uid && pushRegisteredRef.current !== uid) {
          void AsyncStorage.getItem('@app_notif_prefs_push')
            .then((pref) => {
              if (pref === 'false') return;
              return registerDevicePushTokenWithStatus(uid, { requestPermission: false }).then((res) => {
                if (res.status === 'registered') {
                  pushRegisteredRef.current = uid;
                }
              });
            })
            .catch(() => {});
        }
      }
      appState.current = nextAppState;
    });

    return () => {
      subscription.remove();
    };
  }, [isPickerSuppressed, session?.user?.id, reverifyOnlineSession, signOut]);

  // Authenticated startup auto-flush (independent of hasVerifiedSession)
  useEffect(() => {
    const uid = session?.user?.id;
    if (!uid || isLoading || isProLoading) return;
    void triggerVerifiedAutoFlush(uid, {
      onBeforeFlush: reverifyOnlineSession,
      onRevoked: () => {
        void signOut().then(() => {
          router.replace('/(auth)/login');
        });
      },
      delayMs: 400,
      retryOnRemaining: true,
      ignoreBackoff: true,
    });
  }, [session?.user?.id, isLoading, isProLoading, reverifyOnlineSession, signOut]);

  // TD-036: Auto-flush offline queue on network reconnection (offline -> online)
  useEffect(() => {
    const uid = session?.user?.id;
    if (!uid) return;
    return subscribeNetInfoAutoFlush(
      uid,
      () => {
        void signOut().then(() => {
          router.replace('/(auth)/login');
        });
      },
      reverifyOnlineSession
    );
  }, [session?.user?.id, signOut, reverifyOnlineSession]);

  // Route cold-start and warm auth deep links (macrostack://auth/callback or legacy macrostack://update-password)
  // into /auth/callback without duplicating token verification.
  useEffect(() => {
    if (!rootNavigationState?.key) return;

    const handleIncomingAuthUrl = (url: string | null) => {
      if (!url || !hasAuthCallbackParams(url)) return;
      if (handledAuthUrlRef.current === url) return;
      handledAuthUrlRef.current = url;

      const rootSegment = segments[0] as string | undefined;
      if (rootSegment === 'auth') return;

      const parsed = parseAuthDeepLink(url);
      const qs = new URLSearchParams();
      if (parsed.tokenHash) qs.set('token_hash', parsed.tokenHash);
      if (parsed.type) qs.set('type', parsed.type);
      if (parsed.code) qs.set('code', parsed.code);
      if (parsed.accessToken) qs.set('access_token', parsed.accessToken);
      if (parsed.refreshToken) qs.set('refresh_token', parsed.refreshToken);
      if (parsed.errorMessage) qs.set('error_description', parsed.errorMessage);

      const queryStr = qs.toString();
      router.replace((queryStr ? `/auth/callback?${queryStr}` : '/auth/callback') as any);
    };

    void Linking.getInitialURL().then(handleIncomingAuthUrl).catch(() => {});
    const sub = Linking.addEventListener('url', (event) => {
      handleIncomingAuthUrl(event.url);
    });

    return () => {
      sub.remove();
    };
  }, [rootNavigationState?.key, segments]);

  useEffect(() => {
    if (isLoading || !rootNavigationState?.key) return;

    // Wait for profile/pro hydration to finish before routing when a session exists.
    if (session && isProLoading) return;

    const verifySessionAndRoute = async () => {
      const rootSegment = segments[0] as string | undefined;
      const inAuthGroup = rootSegment === '(auth)' || rootSegment === 'auth';
      const isAuthCallback = rootSegment === 'auth';
      const isInviteRoute = rootSegment === 'invite';
      const isUpdatePassword =
        (inAuthGroup && (segments[1] as string) === 'update-password') ||
        rootSegment === 'update-password';
      const inOnboarding =
        rootSegment === 'onboarding' || rootSegment === '(onboarding)';
      const inTrainerPortal = rootSegment === 'trainer-portal';
      const isRoot = !rootSegment || (rootSegment as string) === 'index';

      // 1. Kick unauthenticated users to login if not already in auth flow or invite bridge
      if (!session) {
        hasVerifiedSession.current = false;
        if (!inAuthGroup && !isAuthCallback && !isUpdatePassword && !isInviteRoute) {
          router.replace('/(auth)/login');
        }
        return;
      }

      if (isAuthCallback || isUpdatePassword || isInviteRoute) {
        return;
      }

      // 1a. Keep unconfirmed accounts on check-email if an unconfirmed session is emitted
      if (inAuthGroup && (segments[1] as string) === 'check-email' && !session.user?.email_confirmed_at) {
        return;
      }

      // 1b. STRICT AUTH INTERCEPTOR: Validate local session against Supabase backend
      // Fail closed on any revocation/401/403; grant offline grace ONLY on network/timeout when cached profile exists.
      if (session && !hasVerifiedSession.current) {
        const deviceOffline = await getIsDeviceOffline();
        if (deviceOffline && profile) {
          // Offline boot: keep cached non-banned session active until network returns
        } else {
          try {
            const getUserPromise = supabase.auth.getUser();
            const timeoutPromise = new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('getUser timeout')), 8000)
            );
            const { data: userData, error } = await Promise.race([getUserPromise, timeoutPromise]);
            if (error) {
              if (!isAuthRevocationError(error) && isNetworkOrTimeoutError(error) && profile) {
                // Offline grace: keep cached non-banned session active until network returns
              } else {
                console.warn('[RootLayout] Dead or revoked session detected. Kicking out.');
                await signOut();
                router.replace('/(auth)/login');
                return;
              }
            } else if (!userData?.user) {
              console.warn('[RootLayout] Missing user on session check. Kicking out.');
              await signOut();
              router.replace('/(auth)/login');
              return;
            } else {
              hasVerifiedSession.current = true;
              const verified = await reverifyOnlineSession();
              if (verified) {
                void flushOfflineQueue(userData.user.id);
              }
            }
          } catch (err) {
            if (isAuthRevocationError(err) || !isNetworkOrTimeoutError(err) || !profile) {
              await signOut();
              router.replace('/(auth)/login');
              return;
            }
          }
        }
      }

      if (!profile) {
        return;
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
        router.replace((userRole === 'trainer' ? '/trainer-portal' : '/(tabs)') as any);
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
        router.replace((userRole === 'trainer' ? '/trainer-portal' : '/(tabs)') as any);
        return;
      }

      // 2. Dynamic RBAC Routing Interceptor
      if (userRole === 'trainer') {
        // Strict trainer allowlist: only trainer-portal, suspended, update-password, and auth callbacks
        if (!inTrainerPortal && !inSuspendedScreen && !isUpdatePassword && !isAuthCallback) {
          router.replace('/trainer-portal' as any);
          return;
        }
      } else {
        // Client boundary: block from trainer-portal holding screen
        if (inTrainerPortal) {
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

        const isAllowedDuringOnboarding =
          inOnboarding ||
          isUpdatePassword ||
          isRoot;

        if (isProfileIncomplete) {
          if (!isAllowedDuringOnboarding) {
            router.replace('/(onboarding)' as any);
          }
          return;
        }

        // Notice: Do NOT auto-redirect out of inOnboarding here.
        // The Taste Check-In gate completes by calling router.replace('/(tabs)')
        // after the 8-card deck calibration or "Skip for now".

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
  }, [session, profile, role, isLoading, isProLoading, isOfflineMode, segments, rootNavigationState?.key, signOut, reverifyOnlineSession]);

  const { effectiveTheme, colors } = useTheme();

  if (isLoading) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, justifyContent: 'center', alignItems: 'center' }}>
        <StatusBar style={effectiveTheme === 'dark' ? 'light' : 'dark'} />
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  if (session && offlineGraceExpired) {
    return (
      <>
        <StatusBar style={effectiveTheme === 'dark' ? 'light' : 'dark'} />
        <OfflineGraceExpiredView
          userId={session.user.id}
          reason={offlineGraceReason}
          checking={retryingOfflineGrace}
          onRetry={() => {
            if (retryingOfflineGrace) return;
            setRetryingOfflineGrace(true);
            void reverifyOnlineSession()
              .then((ok) => {
                if (ok) {
                  void flushOfflineQueue(session.user.id);
                }
              })
              .finally(() => setRetryingOfflineGrace(false));
          }}
          onSignOut={() => void signOut()}
        />
      </>
    );
  }

  if (systemStatus.app_maintenance_lockout && profile?.is_super_admin !== true) {
    return (
      <>
        <StatusBar style={effectiveTheme === 'dark' ? 'light' : 'dark'} />
        <MaintenanceLockoutView
          message={systemStatus.maintenance_message}
          endsAt={systemStatus.maintenance_ends_at}
          checking={systemStatusLoading}
          onCheckAgain={() => void refreshStatus()}
        />
      </>
    );
  }

  return (
    <>
      <StatusBar style={effectiveTheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right', contentStyle: { backgroundColor: colors.background } }}>
        <Stack.Screen name="index" options={{ animation: 'fade' }} />
        <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
        <Stack.Screen name="trainer-portal" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="recipe/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="recipe/cooking-mode" options={{ presentation: 'fullScreenModal', headerShown: false }} />
        <Stack.Screen name="recipe/create" options={{ headerShown: false }} />
        <Stack.Screen name="recipe/import-ocr" options={{ presentation: 'modal', headerShown: false }} />

        <Stack.Screen name="(auth)" options={{ animation: 'fade' }} />
        <Stack.Screen name="auth/callback" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="update-password" />
        <Stack.Screen name="account-security" options={{ headerShown: false }} />
        <Stack.Screen name="dietary-allergens" options={{ headerShown: false }} />
        <Stack.Screen name="build-stack" options={{ headerShown: false }} />
        <Stack.Screen name="health-sync" options={{ headerShown: false }} />
        <Stack.Screen 
          name="(onboarding)" 
          options={{ 
            gestureEnabled: false,
            headerShown: false,
            animation: 'fade',
          }} 
        />
        <Stack.Screen name="upgrade" options={{ presentation: 'modal', headerShown: false }} />
        <Stack.Screen name="subscription" options={{ headerShown: false }} />
        <Stack.Screen name="offer/[slug]" options={{ headerShown: false }} />
        <Stack.Screen name="daily-blueprint" options={{ headerShown: false }} />
        <Stack.Screen name="weekly-report" options={{ headerShown: false }} />
        <Stack.Screen name="monthly-review" options={{ headerShown: false }} />
        <Stack.Screen name="weight" options={{ headerShown: false }} />
        <Stack.Screen name="workout/live" options={{ headerShown: false }} />

        <Stack.Screen 
          name="fix-meal" 
          options={{ 
            headerShown: false,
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
            animation: 'fade',
          }}
        />
        <Stack.Screen
          name="suspended"
          options={{
            headerShown: false,
            gestureEnabled: false,
            animation: 'fade',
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
        <Stack.Screen
          name="coach-hub"
          options={{
            headerShown: false,
          }}
        />
        <Stack.Screen
          name="progress-photos"
          options={{
            headerShown: false,
          }}
        />
        <Stack.Screen
          name="body-measurements"
          options={{
            headerShown: false,
          }}
        />
        <Stack.Screen
          name="profile"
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
          <AppText style={[biometricPromptStyles.title, { color: colors.text }]}>
            Enable Biometrics for Faster Unlock?
          </AppText>
          <AppText style={[biometricPromptStyles.subtitle, { color: colors.textSecondary }]}>
            Enable biometric unlock for quick, private access when reopening the app. You can change this anytime in Account & Security.
          </AppText>
          <TouchableOpacity
            style={[biometricPromptStyles.primaryBtn, { backgroundColor: colors.primary }]}
            onPress={handleEnableBiometricsPrompt}
            activeOpacity={0.8}
          >
            <AppText style={[biometricPromptStyles.primaryBtnText, { color: colors.onPrimary }]}>
              Enable Biometrics
            </AppText>
          </TouchableOpacity>
          <TouchableOpacity
            style={[biometricPromptStyles.secondaryBtn, { borderColor: colors.cardBorder }]}
            onPress={handleUseDevicePinOnlyPrompt}
            activeOpacity={0.75}
          >
            <AppText style={[biometricPromptStyles.secondaryBtnText, { color: colors.textSecondary }]}>
              Not Now
            </AppText>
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
      <SystemStatusProvider>
        <AuthProvider>
          <RootLayoutNav />
          <ToastOverlay config={toastConfig} />
          <SaveTickOverlay />
          <GlobalAlert />
        </AuthProvider>
      </SystemStatusProvider>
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





