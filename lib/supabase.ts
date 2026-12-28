import { createClient, Session } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { AppState, Platform } from 'react-native';
import { Database } from '../types/database.types';

const SECURE_STORE_CHUNK_SIZE = 1800;

const ExpoSecureStoreAdapter = {
  getItem: async (key: string): Promise<string | null> => {
    if (Platform.OS === 'web') {
      if (typeof localStorage === 'undefined') return null;
      return localStorage.getItem(key);
    }
    try {
      const chunkCountStr = await SecureStore.getItemAsync(`${key}_chunks`);
      if (chunkCountStr) {
        const count = parseInt(chunkCountStr, 10);
        if (Number.isFinite(count) && count > 0) {
          const parts: string[] = [];
          for (let i = 0; i < count; i++) {
            const part = await SecureStore.getItemAsync(`${key}_chunk_${i}`);
            if (part === null) return null;
            parts.push(part);
          }
          return parts.join('');
        }
      }
      return await SecureStore.getItemAsync(key);
    } catch (err) {
      console.warn('[SupabaseStorage] getItem failed:', err);
      return null;
    }
  },
  setItem: async (key: string, value: string): Promise<void> => {
    if (Platform.OS === 'web') {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, value);
      }
      return;
    }
    try {
      const prevCountStr = await SecureStore.getItemAsync(`${key}_chunks`);
      const prevCount = prevCountStr ? parseInt(prevCountStr, 10) : 0;

      if (value.length <= SECURE_STORE_CHUNK_SIZE) {
        await SecureStore.setItemAsync(key, value);
        await SecureStore.deleteItemAsync(`${key}_chunks`);
        for (let i = 0; i < prevCount; i++) {
          await SecureStore.deleteItemAsync(`${key}_chunk_${i}`);
        }
        return;
      }

      const totalChunks = Math.ceil(value.length / SECURE_STORE_CHUNK_SIZE);
      for (let i = 0; i < totalChunks; i++) {
        const slice = value.slice(i * SECURE_STORE_CHUNK_SIZE, (i + 1) * SECURE_STORE_CHUNK_SIZE);
        await SecureStore.setItemAsync(`${key}_chunk_${i}`, slice);
      }
      await SecureStore.setItemAsync(`${key}_chunks`, String(totalChunks));
      await SecureStore.deleteItemAsync(key);
      for (let i = totalChunks; i < prevCount; i++) {
        await SecureStore.deleteItemAsync(`${key}_chunk_${i}`);
      }
    } catch (err) {
      console.warn('[SupabaseStorage] setItem failed:', err);
    }
  },
  removeItem: async (key: string): Promise<void> => {
    if (Platform.OS === 'web') {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(key);
      }
      return;
    }
    try {
      const prevCountStr = await SecureStore.getItemAsync(`${key}_chunks`);
      const prevCount = prevCountStr ? parseInt(prevCountStr, 10) : 0;
      await SecureStore.deleteItemAsync(key);
      await SecureStore.deleteItemAsync(`${key}_chunks`);
      for (let i = 0; i < prevCount; i++) {
        await SecureStore.deleteItemAsync(`${key}_chunk_${i}`);
      }
    } catch (err) {
      console.warn('[SupabaseStorage] removeItem failed:', err);
    }
  },
};

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn('[Supabase] Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY');
}

function deriveSupabaseStorageKey(url: string): string {
  try {
    const hostname = new URL(url).hostname;
    const projectRef = hostname.split('.')[0];
    if (projectRef) {
      return `sb-${projectRef}-auth-token`;
    }
  } catch {
    // Fallback
  }
  return 'sb-auth-token';
}

export const SUPABASE_AUTH_STORAGE_KEY = deriveSupabaseStorageKey(supabaseUrl);

export const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: ExpoSecureStoreAdapter,
    storageKey: SUPABASE_AUTH_STORAGE_KEY,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

export async function readRawSecureStoreSession(): Promise<Session | null> {
  try {
    const raw = await ExpoSecureStoreAdapter.getItem(SUPABASE_AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, any>;
    const candidate = parsed?.currentSession ?? parsed?.session ?? parsed;
    if (!candidate || typeof candidate !== 'object') return null;
    const userId = candidate?.user?.id;
    if (typeof userId !== 'string' || !userId.trim()) return null;
    return candidate as Session;
  } catch {
    return null;
  }
}

export async function purgeSecureStoreAuthSession(): Promise<void> {
  await ExpoSecureStoreAdapter.removeItem(SUPABASE_AUTH_STORAGE_KEY);
}

let lastAutoRefreshActive: boolean | null = null;

export function syncSupabaseAutoRefresh(isOnline: boolean): void {
  const shouldRun = Boolean(isOnline && AppState.currentState === 'active');
  if (lastAutoRefreshActive === shouldRun) return;
  lastAutoRefreshActive = shouldRun;
  try {
    if (shouldRun) {
      void supabase.auth.startAutoRefresh();
    } else {
      void supabase.auth.stopAutoRefresh();
    }
  } catch {
    // Non-blocking
  }
}


