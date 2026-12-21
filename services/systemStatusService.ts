import { supabase } from "../lib/supabase";

export interface PublicSystemStatus {
  ai_paused: boolean;
  app_maintenance_lockout: boolean;
  maintenance_notice_active: boolean;
  maintenance_message: string;
  maintenance_starts_at: string | null;
  maintenance_ends_at: string | null;
  source: "rpc" | "fallback" | "default";
}

export const DEFAULT_SYSTEM_STATUS: PublicSystemStatus = {
  ai_paused: false,
  app_maintenance_lockout: false,
  maintenance_notice_active: false,
  maintenance_message: "",
  maintenance_starts_at: null,
  maintenance_ends_at: null,
  source: "default",
};

interface StaticStatusJson {
  lockout?: boolean;
  ai_paused?: boolean;
  message?: string;
  ends_at?: string | null;
}

const RPC_TIMEOUT_MS = 5000;
const STATUS_FALLBACK_URL = "https://macrostack.co.uk/status.json";

async function fetchStaticFallback(): Promise<PublicSystemStatus> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
  try {
    const res = await fetch(STATUS_FALLBACK_URL, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) return DEFAULT_SYSTEM_STATUS;
    const json = (await res.json()) as StaticStatusJson;
    const msg = typeof json.message === "string" ? json.message.trim() : "";
    const endsAt =
      typeof json.ends_at === "string" && json.ends_at.trim().length > 0
        ? json.ends_at.trim()
        : null;
    const endsInPast = endsAt ? Date.parse(endsAt) <= Date.now() : false;

    return {
      ai_paused: Boolean(json.ai_paused),
      app_maintenance_lockout: Boolean(json.lockout),
      maintenance_notice_active: Boolean(msg) && !endsInPast && !json.lockout,
      maintenance_message: msg,
      maintenance_starts_at: null,
      maintenance_ends_at: endsAt,
      source: "fallback",
    };
  } catch {
    return DEFAULT_SYSTEM_STATUS;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPublicSystemStatus(): Promise<PublicSystemStatus> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const rpcPromise = (
      supabase.rpc as unknown as (fn: string) => Promise<{ data: unknown; error: unknown }>
    )("get_public_system_status");
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("RPC timeout")), RPC_TIMEOUT_MS);
    });

    const { data, error } = await Promise.race([rpcPromise, timeoutPromise]);
    if (error || !data || typeof data !== "object") {
      return await fetchStaticFallback();
    }

    const row = data as Record<string, unknown>;
    return {
      ai_paused: Boolean(row.ai_paused),
      app_maintenance_lockout: Boolean(row.app_maintenance_lockout),
      maintenance_notice_active: Boolean(row.maintenance_notice_active),
      maintenance_message:
        typeof row.maintenance_message === "string" ? row.maintenance_message : "",
      maintenance_starts_at:
        typeof row.maintenance_starts_at === "string" ? row.maintenance_starts_at : null,
      maintenance_ends_at:
        typeof row.maintenance_ends_at === "string" ? row.maintenance_ends_at : null,
      source: "rpc",
    };
  } catch {
    return await fetchStaticFallback();
  } finally {
    if (timer) clearTimeout(timer);
  }
}
