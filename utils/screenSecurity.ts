import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ScreenCapture from 'expo-screen-capture';
import { Platform } from 'react-native';

const BIOMETRICS_STORAGE_KEY = '@app_prefs_biometrics_enabled';

/**
 * Syncs Android/iOS app-switcher privacy (FLAG_SECURE on Android) with the user's
 * Biometric Lock preference. Wrapped in availability + try/catch guards so older
 * dev client builds without the native module never crash on reload.
 */
export async function syncScreenCaptureSecurity(explicitEnabled?: boolean): Promise<void> {
  if (Platform.OS === 'web') return;

  try {
    let enabled = explicitEnabled;
    if (enabled === undefined) {
      const pref = await AsyncStorage.getItem(BIOMETRICS_STORAGE_KEY);
      enabled = pref === 'true';
    }

    if (enabled) {
      if (typeof ScreenCapture?.preventScreenCaptureAsync === 'function') {
        await ScreenCapture.preventScreenCaptureAsync();
      }
    } else {
      if (typeof ScreenCapture?.allowScreenCaptureAsync === 'function') {
        await ScreenCapture.allowScreenCaptureAsync();
      }
    }
  } catch (err) {
    console.warn('[screenSecurity] Failed to update screen capture protection:', err);
  }
}
