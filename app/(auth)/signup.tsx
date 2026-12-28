import React, { useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../ctx/AuthContext';
import { useTheme } from '../../ctx/ThemeContext';
import {
  CoachInviteCodeInput,
  formatFullCoachInviteCode,
  normaliseCoachInviteSuffix,
} from '../../components/profile/CoachInviteCodeInput';
import { TrainerConsentModal } from '../../components/profile/TrainerConsentModal';
import { triggerSaveTick } from '../../components/ui/SaveTickOverlay';
import { setIsIntentionalBackground } from '../../utils/intentionalBackground';
import { AppText } from '../../components/ui/AppText';
import { MacroStackLogo } from '../../components/ui/MacroStackLogo';

export default function SignupScreen() {
  const { colors } = useTheme();
  const { refreshProfile } = useAuth();
  const params = useLocalSearchParams<{ coach_id?: string }>();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [manualInviteCode, setManualInviteCode] = useState<string | null>(null);
  const inviteSuffix = normaliseCoachInviteSuffix(
    manualInviteCode !== null ? manualInviteCode : (params.coach_id || '')
  );
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [consentModalVisible, setConsentModalVisible] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [pendingSignupContext, setPendingSignupContext] = useState<{
    cleanEmail: string;
    cleanInviteCode: string;
  } | null>(null);



  const passwordCriteria = useMemo(() => ({
    minLength: password.length >= 8,
    hasUpper: /[A-Z]/.test(password),
    hasLower: /[a-z]/.test(password),
    hasNumber: /[0-9]/.test(password),
  }), [password]);

  const strengthScore = useMemo(() => {
    let score = 0;
    if (passwordCriteria.minLength) score += 1;
    if (passwordCriteria.hasUpper && passwordCriteria.hasLower) score += 1;
    if (passwordCriteria.hasNumber) score += 1;
    return score;
  }, [passwordCriteria]);

  const strengthLabel = useMemo(() => {
    if (!password) return { label: '', color: colors.textMuted };
    if (strengthScore <= 1) return { label: 'Weak', color: colors.destructive };
    if (strengthScore === 2) return { label: 'Moderate', color: colors.warning };
    return { label: 'Strong', color: colors.primary };
  }, [password, strengthScore, colors.textMuted, colors.destructive, colors.warning, colors.primary]);

  const passwordsMatch = useMemo(() => {
    return password.length > 0 && confirmPassword.length > 0 && password === confirmPassword;
  }, [password, confirmPassword]);

  const isFormValid = useMemo(() => {
    const isEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
    return isEmailValid && passwordCriteria.minLength && passwordsMatch && termsAccepted && !loading;
  }, [email, passwordCriteria.minLength, passwordsMatch, termsAccepted, loading]);

  const mapSignupError = (err: unknown): string => {
    const msg = (err instanceof Error ? err.message : String((err as { message?: string })?.message ?? '')).toLowerCase();
    if (msg.includes('already registered') || msg.includes('already exists')) {
      return 'An account with this email already exists. Try signing in instead.';
    }
    if (msg.includes('rate limit') || msg.includes('too many')) {
      return 'Too many attempts right now. Please wait a moment and try again.';
    }
    if (msg.includes('password')) {
      return 'Please choose a stronger password (at least 8 characters with uppercase, lowercase, and a number).';
    }
    return 'Could not create your account right now. Please check your details and try again.';
  };

  const executeSignUp = async (
    cleanEmail: string,
    cleanInviteCode: string,
    consentedAt?: string
  ) => {
    setLoading(true);
    try {
      const hasCoachCode = Boolean(cleanInviteCode);
      const effectiveMarketingOptIn = hasCoachCode ? false : marketingOptIn;
      const signupMetadata: Record<string, unknown> = {
        marketing_email_opt_in: effectiveMarketingOptIn,
        marketing_push_opt_in: effectiveMarketingOptIn,
        marketing_consent_source: effectiveMarketingOptIn ? 'mobile_signup' : null,
      };

      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          emailRedirectTo: 'https://macrostack.co.uk/auth/confirm',
          data: signupMetadata,
        },
      });

      if (error) {
        setLoading(false);
        setFormError(mapSignupError(error));
        return;
      }

      if (data?.user?.id && cleanInviteCode && consentedAt) {
        if (data.session) {
          try {
            const { error: rpcError } = await supabase.rpc('consume_trainer_invite', {
              p_invite_code: cleanInviteCode,
              p_user_id: data.user.id,
              p_consented_at: consentedAt,
            } as any);

            if (rpcError) {
              console.warn('consume_trainer_invite RPC error:', rpcError.message);
            } else {
              await refreshProfile();
            }

            triggerSaveTick();
          } catch (linkErr) {
            console.warn('Error during coach linking or invite consumption:', linkErr);
          }
        } else {
          // Email confirmation pending: defer invite consumption until first authenticated sign-in
          await AsyncStorage.setItem(
            `@pending_coach_invite_${cleanEmail}`,
            JSON.stringify({ code: cleanInviteCode, consentedAt })
          ).catch(() => {});
        }
      }

      setLoading(false);
      setConsentModalVisible(false);
      setPendingSignupContext(null);

      const needsEmailConfirmation = !data?.session || Boolean(data?.user && !data.user.email_confirmed_at);
      if (needsEmailConfirmation) {
        router.replace({
          pathname: '/(auth)/check-email',
          params: { email: cleanEmail },
        } as any);
        return;
      }
    } catch (err: unknown) {
      setLoading(false);
      setFormError(mapSignupError(err));
    }
  };

  const handleSignUp = async () => {
    const cleanEmail = email.trim().toLowerCase();
    const cleanSuffix = normaliseCoachInviteSuffix(inviteSuffix);
    const cleanInviteCode = formatFullCoachInviteCode(cleanSuffix);
    setFormError(null);
    setInviteError(null);

    if (!cleanEmail || !password || !confirmPassword) {
      setFormError('Please fill in all required fields.');
      return;
    }
    if (!passwordsMatch) {
      setFormError('Passwords do not match.');
      return;
    }
    if (!passwordCriteria.minLength) {
      setFormError('Password must be at least 8 characters.');
      return;
    }
    if (!termsAccepted) {
      setFormError('Please confirm you are aged 18 or over and agree to the Terms of Service and Privacy Policy.');
      return;
    }

    if (cleanSuffix) {
      if (cleanSuffix.length < 5 || cleanSuffix.length > 12) {
        setInviteError('Please enter a valid coach invite code (e.g. MS-AB12CD34).');
        return;
      }
      setLoading(true);
      try {
        const { data: inviteData, error: inviteErr } = await (supabase.rpc as any)(
          'validate_trainer_invite',
          { p_invite_code: cleanInviteCode }
        );

        if (inviteErr || !inviteData?.valid) {
          setLoading(false);
          setInviteError(
            inviteData?.reason === 'seat_limit_reached'
              ? 'This coach has reached their client seat limit. Please contact your coach.'
              : 'Invalid or expired invite code.'
          );
          return;
        }

        setLoading(false);
        setPendingSignupContext({
          cleanEmail,
          cleanInviteCode,
        });
        setConsentModalVisible(true);
        return;
      } catch {
        setLoading(false);
        setInviteError('Invalid or expired invite code.');
        return;
      }
    }

    await executeSignUp(cleanEmail, '');
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <View style={{ marginBottom: 20, alignItems: 'flex-start' }}>
              <MacroStackLogo variant="wordmark" size="md" />
            </View>
            <AppText style={[styles.title, { color: colors.text }]}>Create Account</AppText>
            <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>Enter email and password to begin</AppText>
          </View>

          <View style={styles.form}>
            <View style={styles.inputGroup}>
              <AppText style={[styles.inputLabel, { color: colors.textSecondary }]}>Email</AppText>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.inputBg,
                    borderColor: colors.inputBorder,
                    color: colors.text,
                  },
                ]}
                placeholder="name@example.com"
                placeholderTextColor={colors.textMuted}
                value={email}
                maxLength={254}
                onChangeText={setEmail}
                autoCapitalize="none"
                keyboardType="email-address"
                autoCorrect={false}
                editable={!loading}
              />
            </View>

            <View style={styles.inputGroup}>
              <AppText style={[styles.inputLabel, { color: colors.textSecondary }]}>Password</AppText>
              <View
                style={[
                  styles.inputWrapper,
                  {
                    backgroundColor: colors.inputBg,
                    borderColor: colors.inputBorder,
                  },
                ]}
              >
                <TextInput
                  style={[styles.inputFlex, { color: colors.text }]}
                  placeholder="Min. 8 characters"
                  placeholderTextColor={colors.textMuted}
                  value={password}
                  maxLength={128}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  editable={!loading}
                />
                <TouchableOpacity onPress={() => setShowPassword(!showPassword)}>
                  <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
              {password.length > 0 && (
                <View style={styles.strengthContainer}>
                  <View style={styles.strengthBarRow}>
                    <View style={[styles.strengthBar, { backgroundColor: colors.borderSubtle }, strengthScore >= 1 && { backgroundColor: strengthLabel.color }]} />
                    <View style={[styles.strengthBar, { backgroundColor: colors.borderSubtle }, strengthScore >= 2 && { backgroundColor: strengthLabel.color }]} />
                    <View style={[styles.strengthBar, { backgroundColor: colors.borderSubtle }, strengthScore >= 3 && { backgroundColor: strengthLabel.color }]} />
                  </View>
                  <AppText style={[styles.strengthText, { color: strengthLabel.color }]}>Strength: {strengthLabel.label}</AppText>
                </View>
              )}
            </View>

            <View style={styles.inputGroup}>
              <View style={styles.labelRow}>
                <AppText style={[styles.inputLabel, { color: colors.textSecondary }]}>Confirm Password</AppText>
                {confirmPassword.length > 0 && (
                  <AppText style={[styles.matchText, { color: passwordsMatch ? colors.primaryText : colors.destructive }]}>
                    {passwordsMatch ? '✓ Match' : '✕ No match'}
                  </AppText>
                )}
              </View>
              <View
                style={[
                  styles.inputWrapper,
                  {
                    backgroundColor: colors.inputBg,
                    borderColor: colors.inputBorder,
                  },
                  confirmPassword.length > 0 && { borderColor: passwordsMatch ? colors.primary : colors.destructive },
                ]}
              >
                <TextInput
                  style={[styles.inputFlex, { color: colors.text }]}
                  placeholder="Confirm your password"
                  placeholderTextColor={colors.textMuted}
                  value={confirmPassword}
                  maxLength={128}
                  onChangeText={setConfirmPassword}
                  secureTextEntry={!showConfirmPassword}
                  autoCapitalize="none"
                  editable={!loading}
                />
                <TouchableOpacity onPress={() => setShowConfirmPassword(!showConfirmPassword)}>
                  <Ionicons name={showConfirmPassword ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.inputGroup}>
              <View style={styles.labelRow}>
                <AppText style={[styles.inputLabel, { color: colors.textSecondary }]}>Coach Invite Code (Optional)</AppText>
                {inviteSuffix.length > 0 && (
                  <AppText style={[styles.matchText, { color: colors.primary }]}>Code Attached</AppText>
                )}
              </View>
              <CoachInviteCodeInput
                value={inviteSuffix}
                onChangeSuffix={(suffix) => {
                  setManualInviteCode(suffix);
                  if (inviteError) setInviteError(null);
                }}
                hasError={Boolean(inviteError)}
                editable={!loading}
                placeholder="AB12CD34"
              />
              {inviteError ? (
                <AppText style={{ color: colors.destructive, fontSize: 12, fontWeight: '600', marginTop: 4 }}>
                  {inviteError}
                </AppText>
              ) : null}
            </View>

            {/* 18+ Age Gate, Terms of Service & Privacy Policy */}
            <View style={styles.checkboxRow}>
              <TouchableOpacity
                onPress={() => {
                  setTermsAccepted(!termsAccepted);
                  if (formError) setFormError(null);
                }}
                activeOpacity={0.7}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: termsAccepted }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons
                  name={termsAccepted ? "checkbox" : "square-outline"}
                  size={22}
                  color={termsAccepted ? colors.primary : colors.textMuted}
                />
              </TouchableOpacity>
              <AppText style={[styles.checkboxLabel, { color: colors.textSecondary }]}>
                I confirm I am aged 18 or over and agree to the{' '}
                <AppText
                  style={{ color: colors.primary, fontWeight: '600' }}
                  onPress={() => {
                    setIsIntentionalBackground(true);
                    void WebBrowser.openBrowserAsync('https://macrostack.co.uk/terms');
                  }}
                >
                  Terms of Service
                </AppText>{' '}
                and{' '}
                <AppText
                  style={{ color: colors.primary, fontWeight: '600' }}
                  onPress={() => {
                    setIsIntentionalBackground(true);
                    void WebBrowser.openBrowserAsync('https://macrostack.co.uk/privacy');
                  }}
                >
                  Privacy Policy
                </AppText>
              </AppText>
            </View>

            {!inviteSuffix && (
              <View style={styles.checkboxRow}>
                <TouchableOpacity
                  onPress={() => setMarketingOptIn((prev) => !prev)}
                  activeOpacity={0.7}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: marketingOptIn }}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons
                    name={marketingOptIn ? 'checkbox' : 'square-outline'}
                    size={22}
                    color={marketingOptIn ? colors.primary : colors.textMuted}
                  />
                </TouchableOpacity>
                <AppText style={[styles.checkboxLabel, { color: colors.textSecondary }]}>
                  Send me occasional feature updates and seasonal offers by email and push notifications (optional)
                </AppText>
              </View>
            )}

            <TouchableOpacity
              style={[
                styles.primaryButton,
                { backgroundColor: colors.primary },
                (!termsAccepted || !isFormValid || loading) && styles.primaryButtonDisabled,
              ]}
              onPress={handleSignUp}
              disabled={loading}
              activeOpacity={0.8}
            >
              {loading ? (
                <ActivityIndicator color={colors.onPrimary} />
              ) : (
                <AppText style={[styles.primaryButtonText, { color: colors.onPrimary }]}>Sign Up</AppText>
              )}
            </TouchableOpacity>
            {formError ? (
              <AppText style={{ color: colors.destructive, fontSize: 13, fontWeight: '600', marginTop: -8 }}>
                {formError}
              </AppText>
            ) : null}

            <View style={styles.footer}>
              <AppText style={[styles.footerText, { color: colors.textSecondary }]}>Already have an account? </AppText>
              <TouchableOpacity onPress={() => router.replace('/(auth)/login')}>
                <AppText style={[styles.linkText, { color: colors.primary }]}>Sign In</AppText>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <TrainerConsentModal
        visible={consentModalVisible}
        isSubmitting={loading}
        onAccept={() => {
          if (!pendingSignupContext) return;
          void executeSignUp(
            pendingSignupContext.cleanEmail,
            pendingSignupContext.cleanInviteCode,
            new Date().toISOString()
          );
        }}
        onDecline={() => {
          setConsentModalVisible(false);
          setPendingSignupContext(null);
          setInviteError('Remove the invite code to register without a coach, or accept to link.');
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 32, paddingBottom: 40, justifyContent: 'center', minHeight: '100%' },
  header: { marginBottom: 28 },
  title: { fontSize: 30, fontWeight: '800', marginBottom: 8 },
  subtitle: { fontSize: 15 },
  form: { gap: 20 },
  inputGroup: { gap: 6 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  inputLabel: { fontSize: 13, fontWeight: '600' },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 16,
    height: 52,
    fontSize: 15,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 16,
    height: 52,
  },
  inputFlex: {
    flex: 1,
    fontSize: 15,
    height: '100%',
    padding: 0,
    backgroundColor: 'transparent',
  },
  validBorder: {},
  invalidBorder: {},
  strengthContainer: { marginTop: 6, gap: 4 },
  strengthBarRow: { flexDirection: 'row', gap: 6 },
  strengthBar: { flex: 1, height: 4, borderRadius: 2 },
  strengthText: { fontSize: 12, fontWeight: '600', alignSelf: 'flex-end' },
  matchText: { fontSize: 12, fontWeight: '600' },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 4,
    marginBottom: 4,
  },
  checkboxLabel: {
    fontSize: 13,
    lineHeight: 18,
    flex: 1,
  },
  primaryButton: {
    borderRadius: 12,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  primaryButtonDisabled: { opacity: 0.45 },
  primaryButtonText: { fontSize: 16, fontWeight: '700' },
  footer: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 14 },
  footerText: { fontSize: 14 },
  linkText: { fontSize: 14, fontWeight: '600' },
  successContainer: { flex: 1, paddingHorizontal: 28, justifyContent: 'center', alignItems: 'center' },
  successIconOuter: {
    width: 88,
    height: 88,
    borderRadius: 44,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 24,
  },
  successTitle: { fontSize: 26, fontWeight: '800', marginBottom: 10, textAlign: 'center' },
  successSubtitle: { fontSize: 15, textAlign: 'center', marginBottom: 6 },
  emailHighlight: { fontSize: 16, fontWeight: '700', marginBottom: 16, textAlign: 'center' },
  successInfo: { fontSize: 14, lineHeight: 22, textAlign: 'center', marginBottom: 32 },
});
