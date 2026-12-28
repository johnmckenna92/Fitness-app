import { supabase } from '../lib/supabase';

export const ALLOWED_AUTH_OTP_TYPES = [
  'signup',
  'email',
  'recovery',
  'email_change',
  'magiclink',
] as const;

export type AllowedAuthOtpType = (typeof ALLOWED_AUTH_OTP_TYPES)[number];

export function isAllowedAuthOtpType(value: string | null | undefined): value is AllowedAuthOtpType {
  return typeof value === 'string' && (ALLOWED_AUTH_OTP_TYPES as readonly string[]).includes(value);
}

export interface ParsedAuthDeepLink {
  tokenHash: string | null;
  type: AllowedAuthOtpType | null;
  code: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  errorMessage: string | null;
  rawType: string | null;
}

export interface AuthVerifyResult {
  ok: boolean;
  type: AllowedAuthOtpType | null;
  errorMessage?: string;
}

// Module-level single-use deduplication map so cold-start Linking, warm URL listeners,
// and route remounts never verify the same one-time token twice.
const inFlightOrCompletedTokens = new Map<string, Promise<AuthVerifyResult>>();

export function parseAuthDeepLink(urlString: string | null | undefined): ParsedAuthDeepLink {
  if (!urlString) {
    return {
      tokenHash: null,
      type: null,
      code: null,
      accessToken: null,
      refreshToken: null,
      errorMessage: null,
      rawType: null,
    };
  }

  const hashIdx = urlString.indexOf('#');
  const queryIdx = urlString.indexOf('?');
  const params: Record<string, string> = {};

  if (queryIdx !== -1) {
    const queryPart =
      hashIdx !== -1 && hashIdx > queryIdx
        ? urlString.substring(queryIdx + 1, hashIdx)
        : urlString.substring(queryIdx + 1);
    new URLSearchParams(queryPart).forEach((v, k) => {
      params[k] = v;
    });
  }
  if (hashIdx !== -1) {
    new URLSearchParams(urlString.substring(hashIdx + 1)).forEach((v, k) => {
      if (!params[k]) params[k] = v;
    });
  }

  const rawType = params.type ?? null;
  const type = isAllowedAuthOtpType(rawType) ? rawType : null;
  const tokenHash = params.token_hash ?? null;
  const code = params.code ?? null;
  const accessToken = params.access_token ?? null;
  const refreshToken = params.refresh_token ?? null;
  const rawError = params.error_description || params.error;

  let errorMessage: string | null = null;
  if (rawError) {
    errorMessage = 'This link is invalid or has expired. Please request a new one.';
  } else if (rawType && !type) {
    errorMessage = 'This link type is not recognised.';
  }

  return {
    tokenHash,
    type,
    code,
    accessToken,
    refreshToken,
    errorMessage,
    rawType,
  };
}

export function hasAuthCallbackParams(urlString: string | null | undefined): boolean {
  const parsed = parseAuthDeepLink(urlString);
  return Boolean(
    (parsed.tokenHash && parsed.type) ||
      parsed.code ||
      (parsed.accessToken && parsed.refreshToken) ||
      parsed.errorMessage
  );
}

export function verifyAuthDeepLinkOnce(urlString: string | null | undefined): Promise<AuthVerifyResult> {
  const parsed = parseAuthDeepLink(urlString);

  if (parsed.errorMessage) {
    return Promise.resolve({
      ok: false,
      type: parsed.type,
      errorMessage: parsed.errorMessage,
    });
  }

  const dedupeKey = parsed.tokenHash
    ? `otp:${parsed.type ?? 'unknown'}:${parsed.tokenHash}`
    : parsed.code
    ? `code:${parsed.code}`
    : parsed.accessToken && parsed.refreshToken
    ? `session:${parsed.accessToken.slice(0, 24)}`
    : null;

  if (!dedupeKey) {
    return Promise.resolve({
      ok: false,
      type: parsed.type,
      errorMessage: 'No verification token was found in this link.',
    });
  }

  const existing = inFlightOrCompletedTokens.get(dedupeKey);
  if (existing) {
    return existing;
  }

  const promise = (async (): Promise<AuthVerifyResult> => {
    try {
      if (parsed.tokenHash && parsed.type) {
        const { error } = await supabase.auth.verifyOtp({
          token_hash: parsed.tokenHash,
          type: parsed.type,
        });
        if (error) {
          if (parsed.type === 'signup' || parsed.type === 'email') {
            const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
            if (sessionData?.session?.user?.email_confirmed_at) {
              return { ok: true, type: parsed.type };
            }
            return {
              ok: false,
              type: parsed.type,
              errorMessage:
                'This confirmation link has already been used or has expired. If you already confirmed your email, sign in below.',
            };
          }
          return {
            ok: false,
            type: parsed.type,
            errorMessage: 'This link is invalid or has expired. Please request a new one.',
          };
        }
        return { ok: true, type: parsed.type };
      }

      if (parsed.code) {
        const { error } = await supabase.auth.exchangeCodeForSession(parsed.code);
        if (error) {
          return {
            ok: false,
            type: parsed.type,
            errorMessage: 'This link is invalid or has expired. Please request a new one.',
          };
        }
        return { ok: true, type: parsed.type };
      }

      if (parsed.accessToken && parsed.refreshToken) {
        const { error } = await supabase.auth.setSession({
          access_token: parsed.accessToken,
          refresh_token: parsed.refreshToken,
        });
        if (error) {
          return {
            ok: false,
            type: parsed.type,
            errorMessage: 'This link is invalid or has expired. Please request a new one.',
          };
        }
        return { ok: true, type: parsed.type };
      }

      return {
        ok: false,
        type: parsed.type,
        errorMessage: 'This link is invalid or has expired. Please request a new one.',
      };
    } catch {
      return {
        ok: false,
        type: parsed.type,
        errorMessage: 'Unable to verify this link right now. Please try again.',
      };
    }
  })();

  inFlightOrCompletedTokens.set(dedupeKey, promise);
  return promise;
}
