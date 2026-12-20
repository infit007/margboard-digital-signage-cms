import { useCallback, useEffect, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";
import { supabase } from "@/integrations/supabase/client";
import { BACKEND_URL } from "@/config/api";

export type HealthState = "checking" | "online" | "degraded" | "offline";
export type SocketState = "connected" | "reconnecting" | "disconnected";

export interface TelemetrySnapshot {
  apiState: HealthState;
  apiLatencyMs: number | null;
  supabaseState: HealthState;
  socketState: SocketState;
  pairedDevices: number;
  onlineDevices: number;
  devicesAvailable: boolean;
  lastCheckedAt: Date | null;
  refresh: () => void;
}

const POLL_INTERVAL_MS = 15000;
const DEVICE_ONLINE_WINDOW_MS = 2 * 60 * 1000;

/**
 * Live real-world telemetry hook replacing hardcoded green status dots.
 * Measures backend /api/health latency, Supabase query health, Socket.IO state,
 * and paired TV heartbeats from public.devices.
 */
export function useTelemetry(): TelemetrySnapshot {
  const [apiState, setApiState] = useState<HealthState>("checking");
  const [apiLatencyMs, setApiLatencyMs] = useState<number | null>(null);
  const [supabaseState, setSupabaseState] = useState<HealthState>("checking");
  const [socketState, setSocketState] = useState<SocketState>("reconnecting");
  const [pairedDevices, setPairedDevices] = useState(0);
  const [onlineDevices, setOnlineDevices] = useState(0);
  const [devicesAvailable, setDevicesAvailable] = useState(true);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  const lastCheckedRef = useRef(false);
  const devicesMissingRef = useRef(false);
  const socketRef = useRef<Socket | null>(null);

  const runChecks = useCallback(async () => {
    const startApi = performance.now();
    const apiPromise = (async () => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(`${BACKEND_URL}/api/health`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const latency = Math.round(performance.now() - startApi);
        if (!res.ok) {
          setApiState("degraded");
          setApiLatencyMs(latency);
          return;
        }
        setApiLatencyMs(latency);
        setApiState(latency > 1500 ? "degraded" : "online");
      } catch {
        setApiState("offline");
        setApiLatencyMs(null);
      } finally {
        window.clearTimeout(timeout);
      }
    })();

    const dbPromise = (async () => {
      try {
        const { error } = await supabase
          .from("buses")
          .select("id", { count: "exact", head: true });
        setSupabaseState(error ? "degraded" : "online");
      } catch {
        setSupabaseState("offline");
      }
    })();

    const devicesPromise = (async () => {
      if (devicesMissingRef.current) {
        setDevicesAvailable(false);
        return;
      }
      try {
        const { data, error } = await supabase
          .from("devices")
          .select("id, status, last_seen");
        if (error) {
          if (error.code === "PGRST205" || error.code === "42P01" || error.code === "42703") {
            devicesMissingRef.current = true;
          }
          setDevicesAvailable(false);
          return;
        }
        setDevicesAvailable(true);
        const rows = data || [];
        const cutoff = Date.now() - DEVICE_ONLINE_WINDOW_MS;
        const activeCount = rows.filter((d) => {
          if (!d.last_seen) return false;
          const ts = new Date(d.last_seen).getTime();
          return Number.isFinite(ts) && ts >= cutoff;
        }).length;
        setPairedDevices(rows.length);
        setOnlineDevices(activeCount);
      } catch {
        setDevicesAvailable(false);
      }
    })();

    void lastCheckedRef;

    await Promise.allSettled([apiPromise, dbPromise, devicesPromise]);
    setLastCheckedAt(new Date());
  }, []);

  useEffect(() => {
    runChecks();
    const timer = window.setInterval(runChecks, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [runChecks]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { data: sessionRes } = await supabase.auth.getSession();
        const token = sessionRes.session?.access_token;
        if (!active) return;

        const socket = io(BACKEND_URL, {
          transports: ["websocket", "polling"],
          autoConnect: true,
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 1500,
          reconnectionDelayMax: 8000,
          auth: token ? { token } : {},
        });
        socketRef.current = socket;

        socket.on("connect", () => setSocketState("connected"));
        socket.on("disconnect", () => setSocketState("disconnected"));
        socket.on("connect_error", () => setSocketState("reconnecting"));
        socket.io.on("reconnect_attempt", () => setSocketState("reconnecting"));
      } catch {
        setSocketState("disconnected");
      }
    })();

    return () => {
      active = false;
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, []);

  return {
    apiState,
    apiLatencyMs,
    supabaseState,
    socketState,
    pairedDevices,
    onlineDevices,
    devicesAvailable,
    lastCheckedAt,
    refresh: runChecks,
  };
}
