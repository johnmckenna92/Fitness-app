import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../../lib/supabase';
import { useTheme } from '../../ctx/ThemeContext';
import { AppText } from '../../components/ui/AppText';
import { MacroStackLogo } from '../../components/ui/MacroStackLogo';
import { setIsIntentionalBackground } from '../../utils/intentionalBackground';

export default function CheckEmailScreen() {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ email?: string }>();
  const cleanEmail = typeof params.email === 'string' ? params.email.trim().toLowerCase() : '';

  const [cooldown, setCooldown] = useState<number>(60);
  const [resending, setResending] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleOpenEmailApp = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setIsIntentionalBackground(true);

    try {
      if (Platform.OS === 'ios') {
        const canOpenAppleMail = await Linking.canOpenURL('message://').catch(() => false);
        if (canOpenAppleMail) {
          await Linking.openURL('message://');
          return;
        }
      } else if (Platform.OS === 'android') {
        try {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const IntentLauncher = require('expo-intent-launcher');
          const startActivity = IntentLauncher?.startActivityAsync ?? IntentLauncher?.default?.startActivityAsync;
          if (typeof startActivity === 'function') {
            await startActivity('android.intent.action.MAIN', {
              category: 'android.intent.category.APP_EMAIL',
              flags: 0x10000000,
            });
            return;
          }
        } catch {
          // Fall through to mailto:
        }
        const canMailto = await Linking.canOpenURL('mailto:').catch(() => false);
        if (canMailto) {
          await Linking.openURL('mailto:');
          return;
        }
      }
      setIsIntentionalBackground(false);
      setStatusMessage(
        'Open your email app (such as Gmail or Outlook) and tap the confirmation link in your inbox.'
      );
    } catch {
      setIsIntentionalBackground(false);
      setErrorMessage(
        'Could not open your email app automatically. Open your email inbox manually and tap the confirmation link.'
      );
    }
  };

  const handleResend = async () => {
    if (!cleanEmail || cooldown > 0 || resending) return;
    setResending(true);
    setStatusMessage(null);
    setErrorMessage(null);

    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: cleanEmail,
        options: {
          emailRedirectTo: 'https://macrostack.co.uk/auth/confirm',
        },
      });

      if (error) {
        setErrorMessage('Unable to resend the confirmation email right now. Please try again shortly.');
      } else {
        setStatusMessage('A fresh confirmation link has been sent to your inbox.');
        setCooldown(60);
      }
    } catch {
      setErrorMessage('Unable to resend the confirmation email right now. Please try again shortly.');
    } finally {
      setResending(false);
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ marginBottom: 24 }}>
          <MacroStackLogo variant="wordmark" size="sm" />
        </View>
        <View
          style={[
            styles.iconCircle,
            { backgroundColor: colors.primarySoft, borderColor: colors.primary },
          ]}
        >
          <Ionicons name="mail-open-outline" size={40} color={colors.primary} />
        </View>

        <AppText style={[styles.title, { color: colors.text }]}>Check your email</AppText>

        <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
          We&apos;ve sent a confirmation link to:
        </AppText>

        {cleanEmail ? (
          <AppText style={[styles.emailText, { color: colors.primary }]} selectable>
            {cleanEmail}
          </AppText>
        ) : null}

        <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>
          Open the email and tap the confirmation link to activate your account. If you don&apos;t see it within a minute, check your Spam or Junk folder.
        </AppText>

        {statusMessage ? (
          <View
            style={[
              styles.feedbackBox,
              { backgroundColor: colors.primarySoft, borderColor: colors.primary },
            ]}
          >
            <AppText style={[styles.feedbackText, { color: colors.primaryText }]}>
              {statusMessage}
            </AppText>
          </View>
        ) : null}

        {errorMessage ? (
          <View
            style={[
              styles.feedbackBox,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.destructive },
            ]}
          >
            <AppText style={[styles.feedbackText, { color: colors.destructive }]}>
              {errorMessage}
            </AppText>
          </View>
        ) : null}

        <TouchableOpacity
          style={[styles.primaryButton, { backgroundColor: colors.primary }]}
          onPress={() => void handleOpenEmailApp()}
          activeOpacity={0.85}
        >
          <Ionicons name="open-outline" size={18} color={colors.onPrimary} />
          <AppText style={[styles.primaryButtonText, { color: colors.onPrimary }]}>Open Email App</AppText>
        </TouchableOpacity>

        {cleanEmail ? (
          <TouchableOpacity
            style={[
              styles.secondaryButton,
              { borderColor: colors.cardBorder, backgroundColor: colors.surface },
              (cooldown > 0 || resending) && styles.buttonDisabled,
            ]}
            onPress={() => void handleResend()}
            disabled={cooldown > 0 || resending}
            activeOpacity={0.8}
          >
            {resending ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <AppText style={[styles.secondaryButtonText, { color: colors.text, fontVariant: ['tabular-nums'] }]}>
                {cooldown > 0
                  ? `Resend confirmation email (${cooldown}s)`
                  : 'Resend confirmation email'}
              </AppText>
            )}
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity
          style={styles.tertiaryButton}
          onPress={() =>
            router.replace({
              pathname: '/(auth)/login',
              params: cleanEmail ? { email: cleanEmail } : undefined,
            })
          }
          activeOpacity={0.75}
        >
          <AppText style={[styles.tertiaryButtonText, { color: colors.primary }]}>
            I&apos;ve Verified · Sign In
          </AppText>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingVertical: 32,
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconCircle: {
    width: 84,
    height: 84,
    borderRadius: 42,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 24,
  },
  title: { fontSize: 26, fontWeight: '800', textAlign: 'center', marginBottom: 10 },
  subtitle: { fontSize: 15, textAlign: 'center', marginBottom: 6 },
  emailText: {
    width: '100%',
    flexShrink: 1,
    paddingHorizontal: 8,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 16,
  },
  bodyText: { fontSize: 14, lineHeight: 21, textAlign: 'center', marginBottom: 24 },
  feedbackBox: {
    width: '100%',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 16,
  },
  feedbackText: { fontSize: 13, fontWeight: '600', textAlign: 'center', lineHeight: 19 },
  primaryButton: {
    width: '100%',
    height: 52,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 12,
  },
  primaryButtonText: { color: '#0a0a0a', fontSize: 15, fontWeight: '700' },
  secondaryButton: {
    width: '100%',
    height: 50,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    marginBottom: 14,
  },
  secondaryButtonText: { fontSize: 14, fontWeight: '600' },
  buttonDisabled: { opacity: 0.55 },
  tertiaryButton: { paddingVertical: 10, paddingHorizontal: 16 },
  tertiaryButtonText: { fontSize: 15, fontWeight: '700' },
});
