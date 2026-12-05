import React, { useState } from 'react';
import {
  View,
  Text,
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
import { showAppAlert } from '../../components/CustomAlert';
import { useTheme } from '../../ctx/ThemeContext';

export default function ForgotPasswordScreen() {
  const { colors } = useTheme();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState('');

  const handleResetPassword = async () => {
    const trimmed = email.trim();
    if (!trimmed) {
      showAppAlert('Error', 'Please enter your email address.');
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(trimmed, {
        redirectTo: 'macrostack://update-password',
      });
      setLoading(false);

      if (error) {
        showAppAlert('Error', error.message);
        return;
      }

      setSubmittedEmail(trimmed);
      setIsSubmitted(true);
      showAppAlert(
        'Check Your Inbox',
        `A password reset link has been sent to ${trimmed}. Please check your inbox and tap the link to reset your password.`,
        [{ text: 'OK' }]
      );
    } catch (err: any) {
      setLoading(false);
      showAppAlert('Error', err?.message || 'Failed to send reset link.');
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
            {isSubmitted ? (
              <View style={styles.successBox}>
                <View style={[styles.iconCircle, { backgroundColor: colors.inputBg, borderColor: colors.primary }]}>
                  <Ionicons name="mail-unread-outline" size={36} color={colors.primary} />
                </View>
                <Text style={[styles.title, { color: colors.text }]}>Check Your Inbox</Text>
                <Text style={[styles.subtitle, { color: colors.textSecondary }]}>A password reset link has been sent to:</Text>
                <Text style={[styles.emailHighlight, { color: colors.primary }]}>{submittedEmail}</Text>
                <Text style={[styles.infoText, { color: colors.textSecondary }]}>
                  Please check your inbox (and spam folder) and click the link to update your password.
                </Text>
                <TouchableOpacity style={[styles.btn, { backgroundColor: colors.primary }]} onPress={() => router.replace('/(auth)/login')}>
                  <Text style={styles.btnText}>Back to Sign In</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.secBtn} onPress={() => setIsSubmitted(false)}>
                  <Text style={[styles.secBtnText, { color: colors.textSecondary }]}>Try another email</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <Text style={[styles.title, { color: colors.text }]}>Reset Password</Text>
                <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
                  Enter your email address and we&apos;ll send you a link to reset your password.
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.inputBg,
                      borderColor: colors.inputBorder,
                      color: colors.text,
                    },
                  ]}
                  placeholder="Email"
                  placeholderTextColor={colors.textMuted}
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  autoCorrect={false}
                  editable={!loading}
                />
                <TouchableOpacity style={[styles.btn, { backgroundColor: colors.primary }]} onPress={handleResetPassword} disabled={loading}>
                  {loading ? <ActivityIndicator color={colors.background} /> : <Text style={[styles.btnText, { color: colors.background }]}>Send Reset Link</Text>}
                </TouchableOpacity>
                <View style={styles.footer}>
                  <Text style={[styles.footerText, { color: colors.textSecondary }]}>Remember your password? </Text>
                  <TouchableOpacity onPress={() => router.replace('/(auth)/login')}>
                    <Text style={[styles.linkText, { color: colors.primary }]}>Sign In</Text>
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
  btn: {
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  btnText: { color: '#0a0a0a', fontSize: 16, fontWeight: 'bold' },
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
