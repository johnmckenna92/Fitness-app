import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Linking from 'expo-linking';
import { supabase } from '../../lib/supabase';
import { useTheme } from '../../ctx/ThemeContext';
import { AppText } from '../../components/ui/AppText';
import { MacroStackLogo } from '../../components/ui/MacroStackLogo';
import { hasAuthCallbackParams, verifyAuthDeepLinkOnce } from '../../utils/authDeepLink';

function buildCandidateUrlFromParams(params: Record<string, string | string[] | undefined>): string | null {
  const qs = new URLSearchParams();
  for (const key of ['token_hash', 'type', 'code', 'access_token', 'refresh_token', 'error', 'error_description']) {
    const val = params[key];
    if (typeof val === 'string' && val.length > 0) {
      qs.set(key, val);
    }
  }
  const str = qs.toString();
  return str ? `macrostack://update-password?${str}` : null;
}

export default function UpdatePasswordScreen() {
  const { colors } = useTheme();
  const localParams = useLocalSearchParams();
  const linkingUrl = Linking.useURL();

  const [checkingSession, setCheckingSession] = useState(true);
  const [hasActiveSession, setHasActiveSession] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isUpdated, setIsUpdated] = useState(false);

  useEffect(() => {
    let active = true;

    const verifySession = async () => {
      try {
        const paramUrl = buildCandidateUrlFromParams(localParams as Record<string, string | string[] | undefined>);
        const initialUrl = await Linking.getInitialURL().catch(() => null);
        const candidateUrl =
          (linkingUrl && hasAuthCallbackParams(linkingUrl) ? linkingUrl : null) ||
          (paramUrl && hasAuthCallbackParams(paramUrl) ? paramUrl : null) ||
          (initialUrl && hasAuthCallbackParams(initialUrl) ? initialUrl : null);

        if (candidateUrl) {
          const result = await verifyAuthDeepLinkOnce(candidateUrl);
          if (!active) return;
          if (!result.ok) {
            setHasActiveSession(false);
            setSessionError(
              result.errorMessage || 'Your reset link is invalid or has expired. Please request a new one.'
            );
            setCheckingSession(false);
            return;
          }
        }

        const { data: sessionData } = await supabase.auth.getSession();
        if (!active) return;

        if (sessionData.session?.user) {
          setHasActiveSession(true);
          setSessionError(null);
        } else {
          setHasActiveSession(false);
          setSessionError('Your reset link is invalid or has expired. Please request a new password reset link.');
        }
      } catch {
        if (active) {
          setHasActiveSession(false);
          setSessionError('Unable to verify your reset link. Please request a new one.');
        }
      } finally {
        if (active) {
          setCheckingSession(false);
        }
      }
    };

    void verifySession();

    return () => {
      active = false;
    };
  }, [linkingUrl, localParams]);

  const passwordValid = useMemo(() => {
    return (
      newPassword.length >= 8 &&
      /[A-Z]/.test(newPassword) &&
      /[a-z]/.test(newPassword) &&
      /[0-9]/.test(newPassword)
    );
  }, [newPassword]);

  const handleUpdatePassword = async () => {
    setFormError(null);
    if (!passwordValid) {
      setFormError(
        'Password must be at least 8 characters and include uppercase, lowercase, and a number.'
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setFormError('Passwords do not match. Please verify your new password.');
      return;
    }

    setLoading(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData.session) {
        setLoading(false);
        setHasActiveSession(false);
        setSessionError('Your reset link has expired. Please request a new password reset link.');
        return;
      }

      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        setLoading(false);
        setFormError('Could not update your password. Please request a new reset link and try again.');
        return;
      }

      await supabase.auth.signOut({ scope: 'global' });
      setLoading(false);
      setIsUpdated(true);
    } catch {
      setLoading(false);
      setFormError('Unable to update your password right now. Please try again.');
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.kb}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.content}>
            <View style={{ marginBottom: 24, alignItems: 'center' }}>
              <MacroStackLogo variant="wordmark" size="sm" />
            </View>

            {checkingSession ? (
              <View style={styles.stateBox}>
                <ActivityIndicator size="large" color={colors.primary} style={{ marginBottom: 16 }} />
                <AppText style={[styles.title, { color: colors.text }]}>Verifying Link</AppText>
                <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
                  Checking your password reset session...
                </AppText>
              </View>
            ) : isUpdated ? (
              <View style={styles.stateBox}>
                <View style={[styles.iconCircle, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
                  <Ionicons name="checkmark-circle-outline" size={36} color={colors.primary} />
                </View>
                <AppText style={[styles.title, { color: colors.text }]}>Password Updated</AppText>
                <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
                  Your password has been updated. Please sign in with your new password.
                </AppText>
                <TouchableOpacity
                  style={[styles.btn, { backgroundColor: colors.primary, width: '100%' }]}
                  onPress={() => router.replace('/(auth)/login')}
                >
                  <AppText style={[styles.btnText, { color: colors.onPrimary }]}>Sign In</AppText>
                </TouchableOpacity>
              </View>
            ) : !hasActiveSession ? (
              <View style={styles.stateBox}>
                <View style={[styles.iconCircle, { backgroundColor: colors.surfaceSubtle, borderColor: colors.destructive }]}>
                  <Ionicons name="alert-circle-outline" size={36} color={colors.destructive} />
                </View>
                <AppText style={[styles.title, { color: colors.text }]}>Link Expired or Invalid</AppText>
                <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
                  {sessionError || 'Your reset link is invalid or has expired. Please request a new one.'}
                </AppText>
                <TouchableOpacity
                  style={[styles.btn, { backgroundColor: colors.primary, width: '100%' }]}
                  onPress={() => router.replace('/(auth)/forgot-password')}
                >
                  <AppText style={[styles.btnText, { color: colors.onPrimary }]}>Request a New Reset Link</AppText>
                </TouchableOpacity>
                <View style={styles.footer}>
                  <TouchableOpacity onPress={() => router.replace('/(auth)/login')}>
                    <AppText style={[styles.linkText, { color: colors.primary }]}>Back to Sign In</AppText>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <>
                <View style={[styles.iconCircle, { backgroundColor: colors.inputBg, borderColor: colors.primary }]}>
                  <Ionicons name="key-outline" size={36} color={colors.primary} />
                </View>
                <AppText style={[styles.title, { color: colors.text }]}>Update Password</AppText>
                <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
                  Enter and confirm your new password below.
                </AppText>

                <View style={[styles.inputWrapper, { backgroundColor: colors.inputBg, borderColor: formError ? colors.destructive : colors.inputBorder }]}>
                  <TextInput
                    style={[styles.input, { color: colors.text }]}
                    placeholder="New Password (min. 8 chars)"
                    placeholderTextColor={colors.textMuted}
                    value={newPassword}
                    maxLength={128}
                    onChangeText={(val) => {
                      setNewPassword(val);
                      if (formError) setFormError(null);
                    }}
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    editable={!loading}
                  />
                  <TouchableOpacity
                    style={styles.eyeBtn}
                    onPress={() => setShowPassword(!showPassword)}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  >
                    <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.textMuted} />
                  </TouchableOpacity>
                </View>

                <View style={[styles.inputWrapper, { backgroundColor: colors.inputBg, borderColor: formError ? colors.destructive : colors.inputBorder }]}>
                  <TextInput
                    style={[styles.input, { color: colors.text }]}
                    placeholder="Confirm New Password"
                    placeholderTextColor={colors.textMuted}
                    value={confirmPassword}
                    maxLength={128}
                    onChangeText={(val) => {
                      setConfirmPassword(val);
                      if (formError) setFormError(null);
                    }}
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    editable={!loading}
                  />
                </View>

                {formError ? (
                  <AppText style={[styles.inlineError, { color: colors.destructive }]}>
                    {formError}
                  </AppText>
                ) : null}

                <TouchableOpacity style={[styles.btn, { backgroundColor: colors.primary }]} onPress={handleUpdatePassword} disabled={loading}>
                  {loading ? (
                    <ActivityIndicator color={colors.onPrimary} />
                  ) : (
                    <AppText style={[styles.btnText, { color: colors.onPrimary }]}>Update Password</AppText>
                  )}
                </TouchableOpacity>

                <View style={styles.footer}>
                  <TouchableOpacity onPress={() => router.replace('/(auth)/login')}>
                    <AppText style={[styles.linkText, { color: colors.primary }]}>Back to Sign In</AppText>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  kb: { flex: 1 },
  scroll: { flexGrow: 1, padding: 24, justifyContent: 'center' },
  content: { flex: 1, justifyContent: 'center' },
  stateBox: { alignItems: 'center', width: '100%' },
  inlineError: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: -6,
    marginBottom: 12,
  },
  iconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
    alignSelf: 'center',
  },
  title: { fontSize: 28, fontWeight: 'bold', marginBottom: 8, textAlign: 'center' },
  subtitle: { fontSize: 15, lineHeight: 22, marginBottom: 28, textAlign: 'center' },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    marginBottom: 16,
    paddingHorizontal: 16,
  },
  input: {
    flex: 1,
    paddingVertical: 16,
    fontSize: 16,
    backgroundColor: 'transparent',
  },
  eyeBtn: { padding: 4 },
  btn: {
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  btnText: { color: '#0a0a0a', fontSize: 16, fontWeight: 'bold' },
  footer: { alignItems: 'center', marginTop: 24 },
  linkText: { fontSize: 14, fontWeight: '600' },
});

