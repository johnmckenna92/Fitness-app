import { useEffect, useState } from "react";

export interface NetworkStatus {
  isConnected: boolean;
  isInternetReachable: boolean | null;
  isOffline: boolean;
  isChecking: boolean;
}

interface NetInfoStateLike {
  isConnected?: boolean | null;
  isInternetReachable?: boolean | null;
}

function getNetInfoModule(): any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("@react-native-community/netinfo");
    return mod?.default ?? mod ?? null;
  } catch {
    return null;
  }
}

export function deriveIsOffline(state: NetInfoStateLike | null | undefined): boolean {
  if (!state) return false;
  if (state.isConnected === false) return true;
  if (state.isInternetReachable === false) return true;
  return false;
}

export async function getIsDeviceOffline(): Promise<boolean> {
  const NetInfo = getNetInfoModule();
  if (!NetInfo || typeof NetInfo.fetch !== "function") {
    return false;
  }
  try {
    const state = (await Promise.race([
      NetInfo.fetch(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
    ])) as NetInfoStateLike | null;
    if (!state) return false;
    return deriveIsOffline(state);
  } catch {
    return false;
  }
}

export function useNetworkStatus(): NetworkStatus {
  const [status, setStatus] = useState<NetworkStatus>(() => {
    const hasNetInfo = Boolean(getNetInfoModule());
    return {
      isConnected: true,
      isInternetReachable: hasNetInfo ? null : true,
      isOffline: false,
      isChecking: hasNetInfo,
    };
  });

  useEffect(() => {
    const NetInfo = getNetInfoModule();
    if (!NetInfo) {
      return;
    }

    let mounted = true;
    const applyState = (state: NetInfoStateLike | null | undefined) => {
      if (!mounted || !state) return;
      const isConnected = state.isConnected !== false;
      const isInternetReachable =
        typeof state.isInternetReachable === "boolean" ? state.isInternetReachable : null;
      setStatus({
        isConnected,
        isInternetReachable,
        isOffline: deriveIsOffline(state),
        isChecking: false,
      });
    };

    if (typeof NetInfo.fetch === "function") {
      void Promise.resolve(NetInfo.fetch())
        .then((s) => applyState(s))
        .catch(() => {
          if (mounted) {
            setStatus((prev) => ({ ...prev, isChecking: false }));
          }
        });
    }

    const unsubscribe =
      typeof NetInfo.addEventListener === "function"
        ? NetInfo.addEventListener((state: NetInfoStateLike) => applyState(state))
        : undefined;

    return () => {
      mounted = false;
      if (typeof unsubscribe === "function") {
        unsubscribe();
      }
    };
  }, []);

  return status;
}
