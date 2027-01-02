import { getIsDeviceOffline } from "../hooks/useNetworkStatus";
import { supabase } from "../lib/supabase";
import {
  BodyMeasurement,
  CoachMeasurementRequest,
  MeasurementCadence,
  MeasurementSite,
} from "../types/database";
import {
  enqueueOfflineMutation,
  generateClientMutationId,
  getOfflineReadCache,
  getUkTodayIsoDate,
  setOfflineReadCache,
} from "./offlineStore";
import {
  isNetworkOrTimeoutError,
  notifyOfflineQueueChanged,
} from "./offlineSyncEngine";

export function getUkTodayDateString(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * Mirrors SQL public.get_measurement_cycle_start(p_cadence, p_due_date, p_created_at, p_today)
 * strictly in Europe/London calendar days.
 */
export function getMeasurementCycleStartDate(
  cadence: MeasurementCadence,
  dueDate: string | null | undefined,
  createdAt: string,
  todayUkDate: string = getUkTodayDateString()
): string {
  const createdUk = getUkTodayDateString(new Date(createdAt));
  if (cadence === "monthly") {
    return `${todayUkDate.slice(0, 7)}-01`;
  }
  if (cadence === "weekly") {
    const [y, m, d] = todayUkDate.split("-").map(Number);
    const utc = new Date(Date.UTC(y, m - 1, d));
    const isoDay = utc.getUTCDay() === 0 ? 7 : utc.getUTCDay(); // Mon=1..Sun=7
    utc.setUTCDate(utc.getUTCDate() - (isoDay - 1));
    return utc.toISOString().slice(0, 10);
  }
  if (cadence === "fortnightly") {
    const anchorStr = dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : createdUk;
    const [ay, am, ad] = anchorStr.split("-").map(Number);
    const [ty, tm, td] = todayUkDate.split("-").map(Number);
    const anchorMs = Date.UTC(ay, am - 1, ad);
    const todayMs = Date.UTC(ty, tm - 1, td);
    const diffDays = Math.max(0, Math.floor((todayMs - anchorMs) / 86400000));
    const cycleOffset = Math.floor(diffDays / 14) * 14;
    const cycleStart = new Date(anchorMs + cycleOffset * 86400000);
    return cycleStart.toISOString().slice(0, 10);
  }
  return createdUk;
}

export interface RequestCycleProgress {
  request: CoachMeasurementRequest;
  cycleStartDate: string;
  loggedSites: MeasurementSite[];
  remainingSites: MeasurementSite[];
  completedCount: number;
  totalCount: number;
  isCompleteForCycle: boolean;
}

export function computeRequestCycleProgress(
  request: CoachMeasurementRequest,
  measurements: BodyMeasurement[],
  todayUkDate: string = getUkTodayDateString()
): RequestCycleProgress {
  const cycleStartDate = getMeasurementCycleStartDate(
    request.cadence,
    request.due_date,
    request.created_at,
    todayUkDate
  );

  const loggedInCycle = new Set<MeasurementSite>();
  for (const m of measurements) {
    if (m.measured_date >= cycleStartDate) {
      loggedInCycle.add(m.site);
    }
  }

  const loggedSites = request.sites.filter((s) => loggedInCycle.has(s));
  const remainingSites = request.sites.filter((s) => !loggedInCycle.has(s));

  return {
    request,
    cycleStartDate,
    loggedSites,
    remainingSites,
    completedCount: loggedSites.length,
    totalCount: request.sites.length,
    isCompleteForCycle: remainingSites.length === 0,
  };
}

export async function fetchBodyMeasurements(
  userId: string,
  limit: number = 240
): Promise<BodyMeasurement[]> {
  if (!userId) return [];

  if (await getIsDeviceOffline()) {
    const cached = await getOfflineReadCache<BodyMeasurement[]>(userId, "body_measurements");
    return cached ?? [];
  }

  try {
    const { data, error } = await Promise.race([
      (supabase as any)
        .from("body_measurements")
        .select("*")
        .eq("user_id", userId)
        .order("measured_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(limit),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("body_measurements timeout")), 6000)
      ),
    ]);

    if (error) {
      throw error;
    }

    const rows = (data ?? []) as BodyMeasurement[];
    void setOfflineReadCache(userId, "body_measurements", rows);
    return rows;
  } catch (err) {
    if (isNetworkOrTimeoutError(err)) {
      const cached = await getOfflineReadCache<BodyMeasurement[]>(
        userId,
        "body_measurements"
      );
      return cached ?? [];
    }
    throw err;
  }
}

export async function upsertBodyMeasurement(params: {
  site: MeasurementSite;
  valueCm: number;
  measuredDate?: string;
  note?: string | null;
  requestId?: string | null;
  userId?: string;
}): Promise<BodyMeasurement> {
  const safeVal = Math.round(params.valueCm * 10) / 10;
  const measuredDate = params.measuredDate ?? getUkTodayDateString();
  const cleanNote = params.note?.trim() || null;
  const mutationId = generateClientMutationId();

  const queueUpsertLocally = async (): Promise<BodyMeasurement | null> => {
    let uid = params.userId;
    if (!uid) {
      const { data: sessionRes } = await supabase.auth.getSession();
      uid = sessionRes?.session?.user?.id;
    }
    if (!uid) return null;

    await enqueueOfflineMutation({
      userId: uid,
      entityType: "body_measurement",
      operation: "upsert",
      capturedDateUk: measuredDate,
      clientMutationId: mutationId,
      payload: {
        site: params.site,
        value_cm: safeVal,
        measured_date: measuredDate,
        note: cleanNote,
        request_id: params.requestId ?? null,
      },
    });
    notifyOfflineQueueChanged();
    const nowIso = new Date().toISOString();
    const optimistic: BodyMeasurement = {
      id: mutationId,
      user_id: uid,
      site: params.site,
      value_cm: safeVal,
      measured_date: measuredDate,
      note: cleanNote,
      request_id: params.requestId ?? null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const existing =
      (await getOfflineReadCache<BodyMeasurement[]>(uid, "body_measurements")) ?? [];
    const nextCache = [
      optimistic,
      ...existing.filter(
        (m) => !(m.site === params.site && m.measured_date === measuredDate)
      ),
    ];
    await setOfflineReadCache(uid, "body_measurements", nextCache);
    return optimistic;
  };

  if (await getIsDeviceOffline()) {
    const queued = await queueUpsertLocally();
    if (queued) return queued;
  }

  try {
    const { data, error } = await (supabase as any).rpc("upsert_daily_body_measurement", {
      p_site: params.site,
      p_value_cm: safeVal,
      p_measured_date: measuredDate,
      p_note: cleanNote,
      p_request_id: params.requestId ?? null,
      p_client_mutation_id: mutationId,
    });

    if (error) {
      throw error;
    }

    return data as BodyMeasurement;
  } catch (err) {
    if (isNetworkOrTimeoutError(err)) {
      const queued = await queueUpsertLocally();
      if (queued) return queued;
    }
    throw err;
  }
}

export async function deleteBodyMeasurement(
  measurementId: string,
  userId: string
): Promise<void> {
  if (!measurementId || !userId) return;

  const queueDeleteLocally = async () => {
    await enqueueOfflineMutation({
      userId,
      entityType: "body_measurement",
      operation: "delete",
      capturedDateUk: getUkTodayIsoDate(),
      payload: { measurement_id: measurementId },
    });
    notifyOfflineQueueChanged();
    const existing =
      (await getOfflineReadCache<BodyMeasurement[]>(userId, "body_measurements")) ?? [];
    await setOfflineReadCache(
      userId,
      "body_measurements",
      existing.filter((m) => m.id !== measurementId)
    );
  };

  if (await getIsDeviceOffline()) {
    await queueDeleteLocally();
    return;
  }

  try {
    const { error } = await (supabase as any)
      .from("body_measurements")
      .delete()
      .eq("id", measurementId)
      .eq("user_id", userId);

    if (error) {
      throw error;
    }
  } catch (err) {
    if (isNetworkOrTimeoutError(err)) {
      await queueDeleteLocally();
      return;
    }
    throw err;
  }
}

export async function fetchActiveMeasurementRequests(
  userId: string
): Promise<CoachMeasurementRequest[]> {
  if (!userId) return [];

  if (await getIsDeviceOffline()) {
    const cached = await getOfflineReadCache<CoachMeasurementRequest[]>(
      userId,
      "coach_measurement_requests"
    );
    return cached ?? [];
  }

  try {
    const { data, error } = await Promise.race([
      (supabase as any)
        .from("coach_measurement_requests")
        .select("*")
        .eq("client_id", userId)
        .eq("status", "active")
        .order("created_at", { ascending: false }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("coach_measurement_requests timeout")), 6000)
      ),
    ]);

    if (error) {
      throw error;
    }

    const rows = (data ?? []) as CoachMeasurementRequest[];
    void setOfflineReadCache(userId, "coach_measurement_requests", rows);
    return rows;
  } catch (err) {
    if (isNetworkOrTimeoutError(err)) {
      const cached = await getOfflineReadCache<CoachMeasurementRequest[]>(
        userId,
        "coach_measurement_requests"
      );
      return cached ?? [];
    }
    throw err;
  }
}

export async function dismissMeasurementRequest(requestId: string): Promise<boolean> {
  if (!requestId) return false;

  const { data, error } = await (supabase as any).rpc(
    "dismiss_coach_measurement_request",
    {
      p_request_id: requestId,
    }
  );

  if (error) {
    throw error;
  }

  return Boolean(data);
}
