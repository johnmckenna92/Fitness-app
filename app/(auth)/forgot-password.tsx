import React, { useState } from 'react';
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
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../../lib/supabase';
import { useTheme } from '../../ctx/ThemeContext';
import { AppText } from '../../components/ui/AppText';
import { MacroStackLogo } from '../../components/ui/MacroStackLogo';

export default function ForgotPasswordScreen() {
  const { colors } = useTheme();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleResetPassword = async () => {
    setErrorMessage(null);
    const trimmed = email.trim().toLowerCase();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(trimmed, {
        redirectTo: 'https://macrostack.co.uk/auth/confirm',
      });
      setLoading(false);

      if (error) {
        setErrorMessage('Unable to send a reset link right now. Please try again shortly.');
        return;
      }

      setSubmittedEmail(trimmed);
      setIsSubmitted(true);
    } catch {
      setLoading(false);
      setErrorMessage('Unable to send a reset link right now. Please try again shortly.');
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.kb}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <TouchableOpacity
            style={[styles.backBtn, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder }]}
            onPress={() => router.replace('/(auth)/login')}
          >
            <Ionicons name="arrow-back" size={24} color={colors.text} />
          </TouchableOpacity>

          <View style={styles.content}>
            <View style={{ marginBottom: 24, alignItems: isSubmitted ? 'center' : 'flex-start' }}>
              <MacroStackLogo variant="wordmark" size="sm" />
            </View>
            {isSubmitted ? (
              <View style={styles.successBox}>
                <View style={[styles.iconCircle, { backgroundColor: colors.inputBg, borderColor: colors.primary }]}>
                  <Ionicons name="mail-unread-outline" size={36} color={colors.primary} />
                </View>
                <AppText style={[styles.title, { color: colors.text }]}>Check Your Inbox</AppText>
                <AppText style={[styles.subtitle, { color: colors.textSecondary, textAlign: 'center' }]}>A password reset link has been sent to:</AppText>
                <AppText style={[styles.emailHighlight, { color: colors.primary }]}>{submittedEmail}</AppText>
                <AppText style={[styles.infoText, { color: colors.textSecondary }]}>
                  Please check your inbox (and spam folder) and tap the link to update your password.
                </AppText>
                <TouchableOpacity style={[styles.btn, { backgroundColor: colors.primary }]} onPress={() => router.replace('/(auth)/login')}>
                  <AppText style={[styles.btnText, { color: colors.onPrimary }]}>Back to Sign In</AppText>
                </TouchableOpacity>
                <TouchableOpacity style={styles.secBtn} onPress={() => setIsSubmitted(false)}>
                  <AppText style={[styles.secBtnText, { color: colors.textSecondary }]}>Try another email</AppText>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <AppText style={[styles.title, { color: colors.text }]}>Reset Password</AppText>
                <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>
                  Enter your email address and we&apos;ll send you a link to reset your password.
                </AppText>
                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.inputBg,
                      borderColor: errorMessage ? colors.destructive : colors.inputBorder,
                      color: colors.text,
                    },
                  ]}
                  placeholder="Email"
                  placeholderTextColor={colors.textMuted}
                  value={email}
                  maxLength={254}
                  onChangeText={(val) => {
                    setEmail(val);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  autoCorrect={false}
                  editable={!loading}
                />
                {errorMessage ? (
                  <AppText style={[styles.inlineError, { color: colors.destructive }]}>
                    {errorMessage}
                  </AppText>
                ) : null}
                <TouchableOpacity style={[styles.btn, { backgroundColor: colors.primary }]} onPress={handleResetPassword} disabled={loading}>
                  {loading ? <ActivityIndicator color={colors.onPrimary} /> : <AppText style={[styles.btnText, { color: colors.onPrimary }]}>Send Reset Link</AppText>}
                </TouchableOpacity>
                <View style={styles.footer}>
                  <AppText style={[styles.footerText, { color: colors.textSecondary }]}>Remember your password? </AppText>
                  <TouchableOpacity onPress={() => router.replace('/(auth)/login')}>
                    <AppText style={[styles.linkText, { color: colors.primary }]}>Sign In</AppText>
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
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 24,
  },
  content: { flex: 1, justifyContent: 'center' },
  title: { fontSize: 28, fontWeight: 'bold', marginBottom: 8 },
  subtitle: { fontSize: 15, lineHeight: 22, marginBottom: 24 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    fontSize: 16,
  },
  inlineError: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: -8,
    marginBottom: 12,
  },
  btn: {
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
    width: '100%',
  },
  btnText: { fontSize: 16, fontWeight: 'bold' },
  secBtn: { padding: 14, alignItems: 'center', marginTop: 8 },
  secBtnText: { fontSize: 14, fontWeight: '600' },
  footer: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 24 },
  footerText: { fontSize: 14 },
  linkText: { fontSize: 14, fontWeight: '600' },
  successBox: { alignItems: 'center', paddingVertical: 16 },
  iconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  emailHighlight: { fontSize: 16, fontWeight: '700', marginBottom: 16, textAlign: 'center' },
  infoText: { fontSize: 14, lineHeight: 20, textAlign: 'center', marginBottom: 24 },
});
