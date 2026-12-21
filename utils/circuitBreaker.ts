/**
 * Client-Side Circuit Breaker & Rate-Limit Guard
 * Prevents runaway retry loops and UI freezing when upstream APIs
 * return 429 Too Many Requests or persistent 5xx/network errors.
 */

interface BreakerState {
  failures: number;
  firstFailureAt: number;
  trippedUntil: number;
  lastErrorReason: string | null;
}

const breakers: Record<string, BreakerState> = {};

const DEFAULT_FAILURE_THRESHOLD = 3;
const DEFAULT_ROLLING_WINDOW_MS = 30 * 1000;
const DEFAULT_COOLDOWN_MS = 30 * 1000;
const RATE_LIMIT_COOLDOWN_MS = 15 * 1000;

export function extractHttpStatus(error: any): number | undefined {
  const status = error?.context?.status ?? error?.status ?? error?.statusCode;
  return typeof status === "number" && Number.isFinite(status) ? status : undefined;
}

export function isCircuitBreakerOpen(key: string): { isOpen: boolean; reason?: string } {
  const breaker = breakers[key];
  if (!breaker) {
    return { isOpen: false };
  }

  const now = Date.now();
  if (breaker.trippedUntil > now) {
    const remainingSecs = Math.ceil((breaker.trippedUntil - now) / 1000);
    return {
      isOpen: true,
      reason:
        breaker.lastErrorReason ||
        `Service temporarily unavailable. Retrying allowed in ${remainingSecs}s.`,
    };
  }

  if (breaker.trippedUntil > 0 && breaker.trippedUntil <= now) {
    breaker.failures = 0;
    breaker.firstFailureAt = 0;
    breaker.trippedUntil = 0;
    breaker.lastErrorReason = null;
  }

  return { isOpen: false };
}

export function recordCircuitSuccess(key: string): void {
  if (breakers[key]) {
    breakers[key].failures = 0;
    breakers[key].firstFailureAt = 0;
    breakers[key].trippedUntil = 0;
    breakers[key].lastErrorReason = null;
  }
}

export function recordCircuitFailure(
  key: string,
  error: any,
  options?: { failureThreshold?: number; cooldownMs?: number; status?: number }
): boolean {
  const status = options?.status ?? extractHttpStatus(error);

  // Do not trip on client validation/auth/not-found or aborted requests
  if (status === 400 || status === 401 || status === 404 || error?.name === "AbortError") {
    return false;
  }

  const threshold = options?.failureThreshold ?? DEFAULT_FAILURE_THRESHOLD;
  const now = Date.now();

  if (!breakers[key]) {
    breakers[key] = {
      failures: 0,
      firstFailureAt: now,
      trippedUntil: 0,
      lastErrorReason: null,
    };
  }

  const breaker = breakers[key];

  if (status === 429) {
    const cooldown = options?.cooldownMs ?? RATE_LIMIT_COOLDOWN_MS;
    breaker.trippedUntil = now + cooldown;
    breaker.lastErrorReason = "Too many requests in a short period. Pausing briefly.";
    return true;
  }

  // Reset rolling failure count if outside the 30s window
  if (!breaker.firstFailureAt || now - breaker.firstFailureAt > DEFAULT_ROLLING_WINDOW_MS) {
    breaker.failures = 1;
    breaker.firstFailureAt = now;
  } else {
    breaker.failures += 1;
  }

  if (breaker.failures >= threshold) {
    const cooldown = options?.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    breaker.trippedUntil = now + cooldown;
    breaker.lastErrorReason = `Service failed ${breaker.failures} times. Cooling down for ${Math.round(
      cooldown / 1000
    )}s.`;
    console.warn(`[CircuitBreaker] Tripped for '${key}': ${breaker.lastErrorReason}`);
    return true;
  }

  return false;
}

