import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AppState, AppStateStatus } from "react-native";
import {
  DEFAULT_SYSTEM_STATUS,
  fetchPublicSystemStatus,
  type PublicSystemStatus,
} from "../services/systemStatusService";

interface SystemStatusContextValue {
  status: PublicSystemStatus;
  loading: boolean;
  refreshStatus: () => Promise<PublicSystemStatus>;
  markAiPausedLocally: () => void;
}

const SystemStatusContext = createContext<SystemStatusContextValue>({
  status: DEFAULT_SYSTEM_STATUS,
  loading: true,
  refreshStatus: async () => DEFAULT_SYSTEM_STATUS,
  markAiPausedLocally: () => {},
});

export function SystemStatusProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<PublicSystemStatus>(DEFAULT_SYSTEM_STATUS);
  const [loading, setLoading] = useState(true);
  const appStateRef = useRef<string>(AppState.currentState ?? "active");

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    const next = await fetchPublicSystemStatus();
    setStatus(next);
    setLoading(false);
    return next;
  }, []);

  const markAiPausedLocally = useCallback(() => {
    setStatus((prev) => ({ ...prev, ai_paused: true }));
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      const next = await fetchPublicSystemStatus();
      if (!active) return;
      setStatus(next);
      setLoading(false);
    })();

    const sub = AppState.addEventListener("change", (nextState: AppStateStatus) => {
      if (appStateRef.current.match(/inactive|background/) && nextState === "active") {
        void fetchPublicSystemStatus().then((next) => {
          if (active) setStatus(next);
        });
      }
      appStateRef.current = nextState;
    });

    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  return (
    <SystemStatusContext.Provider
      value={{ status, loading, refreshStatus, markAiPausedLocally }}
    >
      {children}
    </SystemStatusContext.Provider>
  );
}

export function useSystemStatus(): SystemStatusContextValue {
  return useContext(SystemStatusContext);
}
