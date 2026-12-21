import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { supabase } from '../../lib/supabase';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../ctx/ThemeContext';
import { AppText } from '../../components/ui/AppText';
import { MacroStackLogo } from '../../components/ui/MacroStackLogo';

export default function LoginScreen() {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(
    typeof params.email === 'string' ? params.email.trim().toLowerCase() : ''
  );
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);

  const handleLogin = async () => {
    setLoginError(null);
    setUnconfirmedEmail(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setLoginError('Enter your email and password.');
      return;
    }
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
    setLoading(false);
    if (error) {
      const msg = (error.message || '').toLowerCase();
      if (msg.includes('email not confirmed') || msg.includes('not confirmed')) {
        setUnconfirmedEmail(cleanEmail);
        setLoginError('Please confirm your email address before signing in.');
      } else {
        setLoginError('Incorrect email or password.');
      }
    } else {
      router.replace('/');
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.content}>
            <View style={{ marginBottom: 24, alignItems: 'flex-start' }}>
              <MacroStackLogo variant="wordmark" size="md" />
            </View>
            <AppText style={[styles.title, { color: colors.text }]}>Welcome Back</AppText>
            <AppText style={[styles.subtitle, { color: colors.textSecondary }]}>Sign in to your account</AppText>

            <TextInput
              style={[
                styles.input,
                {
                  backgroundColor: colors.inputBg,
                  borderColor: loginError ? colors.destructive : colors.inputBorder,
                  color: colors.text,
                },
              ]}
              placeholder="Email"
              placeholderTextColor={colors.textMuted}
              value={email}
              maxLength={254}
              onChangeText={(val) => {
                setEmail(val);
                if (loginError) setLoginError(null);
                if (unconfirmedEmail) setUnconfirmedEmail(null);
              }}
              autoCapitalize="none"
              keyboardType="email-address"
            />
            <TextInput
              style={[
                styles.input,
                {
                  backgroundColor: colors.inputBg,
                  borderColor: loginError ? colors.destructive : colors.inputBorder,
                  color: colors.text,
                },
              ]}
              placeholder="Password"
              placeholderTextColor={colors.textMuted}
              value={password}
              maxLength={128}
              onChangeText={(val) => {
                setPassword(val);
                if (loginError) setLoginError(null);
              }}
              autoCapitalize="none"
              secureTextEntry
            />
            {loginError ? (
              <AppText style={[styles.inlineError, { color: colors.destructive }]}>
                {loginError}
              </AppText>
            ) : null}

            {unconfirmedEmail ? (
              <TouchableOpacity
                style={[styles.verifyBanner, { borderColor: colors.primary, backgroundColor: colors.primarySoft }]}
                onPress={() =>
                  router.push({
                    pathname: '/(auth)/check-email',
                    params: { email: unconfirmedEmail },
                  } as any)
                }
                activeOpacity={0.8}
              >
                <AppText style={[styles.verifyBannerText, { color: colors.primaryText }]}>
                  Open Email Verification Screen
                </AppText>
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity
              style={styles.forgotBtn}
              onPress={() => router.push('/(auth)/forgot-password')}
            >
              <AppText style={[styles.forgotText, { color: colors.primary }]}>Forgot password?</AppText>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.button, { backgroundColor: colors.primary }]}
              onPress={handleLogin}
              disabled={loading}
              activeOpacity={0.8}
            >
              <AppText style={[styles.buttonText, { color: colors.onPrimary }]}>{loading ? 'Signing In...' : 'Sign In'}</AppText>
            </TouchableOpacity>

            <View style={styles.footer}>
              <AppText style={[styles.footerText, { color: colors.textSecondary }]}>Don&apos;t have an account? </AppText>
              <TouchableOpacity onPress={() => router.push('/(auth)/signup')}>
                <AppText style={[styles.linkText, { color: colors.primary }]}>Register</AppText>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { flexGrow: 1, justifyContent: 'center' },
  content: { padding: 24 },
  title: { fontSize: 28, fontWeight: 'bold', marginBottom: 8 },
  subtitle: { fontSize: 16, marginBottom: 32 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    fontSize: 16,
  },
  forgotBtn: {
    alignSelf: 'flex-end',
    marginBottom: 20,
    marginTop: -4,
  },
  forgotText: {
    fontSize: 14,
    fontWeight: '500',
  },
  button: {
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  buttonText: { color: '#0a0a0a', fontSize: 16, fontWeight: 'bold' },
  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 24,
  },
  footerText: {
    fontSize: 14,
  },
  linkText: {
    fontSize: 14,
    fontWeight: '600',
  },
  inlineError: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: -6,
    marginBottom: 14,
  },
  verifyBanner: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
    marginBottom: 14,
  },
  verifyBannerText: {
    fontSize: 13,
    fontWeight: '700',
  },
});

