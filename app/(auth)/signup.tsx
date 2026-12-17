import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../../lib/supabase';
import { useTheme } from '../../ctx/ThemeContext';
import { TrainerConsentModal } from '../../components/profile/TrainerConsentModal';
import { triggerSaveTick } from '../../components/ui/SaveTickOverlay';

export default function SignupScreen() {
  const { colors, isDark } = useTheme();
  const params = useLocalSearchParams<{ coach_id?: string }>();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [manualInviteCode, setManualInviteCode] = useState<string | null>(null);
  const inviteCode = manualInviteCode !== null ? manualInviteCode : (params.coach_id || '');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [registeredEmail, setRegisteredEmail] = useState('');
  const [consentModalVisible, setConsentModalVisible] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [pendingSignupContext, setPendingSignupContext] = useState<{
    cleanEmail: string;
    cleanInviteCode: string;
    extractedTrainerId?: string;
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
    if (!password) return { label: '', color: '#475569' };
    if (strengthScore <= 1) return { label: 'Weak', color: colors.destructive };
    if (strengthScore === 2) return { label: 'Moderate', color: colors.warning };
    return { label: 'Strong', color: colors.primary };
  }, [password, strengthScore, colors.destructive, colors.warning, colors.primary]);

  const passwordsMatch = useMemo(() => {
    return password.length > 0 && confirmPassword.length > 0 && password === confirmPassword;
  }, [password, confirmPassword]);

  const isFormValid = useMemo(() => {
    const isEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
    return isEmailValid && passwordCriteria.minLength && passwordsMatch && termsAccepted && !loading;
  }, [email, passwordCriteria.minLength, passwordsMatch, termsAccepted, loading]);

  const executeSignUp = async (
    cleanEmail: string,
    cleanInviteCode: string,
    extractedTrainerId?: string,
    consentedAt?: string
  ) => {
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: extractedTrainerId ? { trainer_id: extractedTrainerId } : undefined,
        },
      });

      if (error) {
        setLoading(false);
        setFormError(error.message);
        return;
      }

      if (data?.user?.id && cleanInviteCode && consentedAt) {
        try {
          const { error: rpcError } = await supabase.rpc('consume_trainer_invite', {
            p_invite_code: cleanInviteCode,
            p_user_id: data.user.id,
            p_consented_at: consentedAt,
          } as any);

          if (rpcError) {
            console.warn('consume_trainer_invite RPC error:', rpcError.message);
          } else {
            await supabase
              .from('profiles')
              .update({ trainer_data_sharing_consented_at: consentedAt } as any)
              .eq('id', data.user.id);
          }

          triggerSaveTick();
        } catch (linkErr) {
          console.warn('Error during coach linking or invite consumption:', linkErr);
        }
      }

      setLoading(false);
      setConsentModalVisible(false);
      setPendingSignupContext(null);
      setRegisteredEmail(cleanEmail);
      setIsSuccess(true);
    } catch (err: any) {
      setLoading(false);
      setFormError(err?.message || 'Signup failed.');
    }
  };

  const handleSignUp = async () => {
    const cleanEmail = email.trim().toLowerCase();
    const cleanInviteCode = inviteCode.trim();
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

    if (cleanInviteCode) {
      setLoading(true);
      try {
        const { data: inviteData, error: inviteErr } = await (supabase.rpc as any)(
          'validate_trainer_invite',
          { p_invite_code: cleanInviteCode }
        );

        if (inviteErr || !inviteData?.valid) {
          setLoading(false);
          setInviteError('Invalid or expired invite code.');
          return;
        }

        setLoading(false);
        setPendingSignupContext({
          cleanEmail,
          cleanInviteCode,
          extractedTrainerId: inviteData.trainer_id,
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

  if (isSuccess) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={styles.successContainer}>
          <View
            style={[
              styles.successIconOuter,
              {
                backgroundColor: colors.primarySoft,
                borderColor: colors.primary,
              },
            ]}
          >
            <Ionicons name="mail-open-outline" size={44} color={colors.primary} />
          </View>
          <Text style={[styles.successTitle, { color: colors.text }]}>Verify Your Email</Text>
          <Text style={[styles.successSubtitle, { color: colors.textSecondary }]}>
            We&apos;ve sent a verification link to:
          </Text>
          <Text style={[styles.emailHighlight, { color: colors.primary }]}>{registeredEmail}</Text>
          <Text style={[styles.successInfo, { color: colors.textSecondary }]}>
            Please check your email and click the confirmation link to activate your account.
          </Text>
          <TouchableOpacity
            style={[styles.primaryButton, { backgroundColor: colors.primary, width: '100%' }]}
            onPress={() => router.replace('/(auth)/login')}
          >
            <Text style={styles.primaryButtonText}>Go to Sign In</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.text }]}>Create Account</Text>
            <Text style={[styles.subtitle, { color: colors.textSecondary }]}>Enter email and password to begin</Text>
          </View>

          <View style={styles.form}>
            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Email</Text>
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
                onChangeText={setEmail}
                autoCapitalize="none"
                keyboardType="email-address"
                autoCorrect={false}
                editable={!loading}
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Password</Text>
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
                    <View style={[styles.strengthBar, { backgroundColor: isDark ? '#262626' : '#e2e8f0' }, strengthScore >= 1 && { backgroundColor: strengthLabel.color }]} />
                    <View style={[styles.strengthBar, { backgroundColor: isDark ? '#262626' : '#e2e8f0' }, strengthScore >= 2 && { backgroundColor: strengthLabel.color }]} />
                    <View style={[styles.strengthBar, { backgroundColor: isDark ? '#262626' : '#e2e8f0' }, strengthScore >= 3 && { backgroundColor: strengthLabel.color }]} />
                  </View>
                  <Text style={[styles.strengthText, { color: strengthLabel.color }]}>Strength: {strengthLabel.label}</Text>
                </View>
              )}
            </View>

            <View style={styles.inputGroup}>
              <View style={styles.labelRow}>
                <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Confirm Password</Text>
                {confirmPassword.length > 0 && (
                  <Text style={[styles.matchText, { color: passwordsMatch ? colors.primaryText : colors.destructive }]}>
                    {passwordsMatch ? '✓ Match' : '✕ No match'}
                  </Text>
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
                <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Coach Invite Code (Optional)</Text>
                {inviteCode.trim().length > 0 && (
                  <Text style={[styles.matchText, { color: colors.primary }]}>Code Attached</Text>
                )}
              </View>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.inputBg,
                    borderColor: inviteError ? colors.destructive : colors.inputBorder,
                    color: colors.text,
                  },
                ]}
                placeholder="e.g. MS-AB12CD34 (optional)"
                placeholderTextColor={colors.textMuted}
                value={inviteCode}
                onChangeText={(val) => {
                  setManualInviteCode(val);
                  if (inviteError) setInviteError(null);
                }}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!loading}
              />
              {inviteError ? (
                <Text style={{ color: colors.destructive, fontSize: 12, fontWeight: '600', marginTop: 4 }}>
                  {inviteError}
                </Text>
              ) : null}
            </View>

            {/* Terms of Service & Privacy Policy Gate */}
            <TouchableOpacity
              style={styles.checkboxRow}
              onPress={() => setTermsAccepted(!termsAccepted)}
              activeOpacity={0.7}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: termsAccepted }}
            >
              <Ionicons
                name={termsAccepted ? "checkbox" : "square-outline"}
                size={22}
                color={termsAccepted ? colors.primary : colors.textMuted}
              />
              <Text style={[styles.checkboxLabel, { color: colors.textSecondary }]}>
                I agree to the <Text style={{ color: colors.primary, fontWeight: '600' }}>Terms of Service</Text> and <Text style={{ color: colors.primary, fontWeight: '600' }}>Privacy Policy</Text>
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.primaryButton,
                { backgroundColor: colors.primary },
                (!termsAccepted || !isFormValid || loading) && styles.primaryButtonDisabled,
              ]}
              onPress={handleSignUp}
              disabled={!termsAccepted || !isFormValid || loading}
              activeOpacity={0.8}
            >
              {loading ? <ActivityIndicator color="#0a0a0a" /> : <Text style={styles.primaryButtonText}>Sign Up</Text>}
            </TouchableOpacity>
            {formError ? (
              <Text style={{ color: colors.destructive, fontSize: 13, fontWeight: '600', marginTop: -8 }}>
                {formError}
              </Text>
            ) : null}

            <View style={styles.footer}>
              <Text style={[styles.footerText, { color: colors.textSecondary }]}>Already have an account? </Text>
              <TouchableOpacity onPress={() => router.replace('/(auth)/login')}>
                <Text style={[styles.linkText, { color: colors.primary }]}>Sign In</Text>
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
            pendingSignupContext.extractedTrainerId,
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
  primaryButtonText: { color: '#0a0a0a', fontSize: 16, fontWeight: '700' },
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
