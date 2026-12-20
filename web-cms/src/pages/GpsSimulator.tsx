import { useEffect, useRef, useState } from "react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusPill } from "@/components/ui/status-pill";
import { supabase } from "@/integrations/supabase/client";
import { io, Socket } from "socket.io-client";
import { BACKEND_URL } from "@/config/api";
import { Play, Square } from "lucide-react";

const SAMPLE_ROUTE: Array<{ lat: number; lng: number; next: string }> = [
  { lat: 30.3165, lng: 78.0322, next: "Haridwar" },
  { lat: 30.2817, lng: 78.009, next: "Doiwala" },
  { lat: 29.9457, lng: 78.1642, next: "Haridwar" },
  { lat: 29.8042, lng: 77.88, next: "Roorkee" },
  { lat: 29.4724, lng: 77.7085, next: "Muzaffarnagar" },
  { lat: 29.0588, lng: 77.012, next: "Sonipat" },
  { lat: 28.6139, lng: 77.209, next: "New Delhi" },
];

const GpsSimulator = () => {
  const [running, setRunning] = useState(false);
  const [connected, setConnected] = useState(false);
  const [speedMs, setSpeedMs] = useState(20);
  const [deviceId, setDeviceId] = useState("UK-07-A-1001");
  const [lastFix, setLastFix] = useState<{ lat: number; lng: number; next: string } | null>(null);
  const segmentIdx = useRef(0);
  const tParam = useRef(0);
  const timer = useRef<number | null>(null);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      const { data: sessionRes } = await supabase.auth.getSession();
      const token = sessionRes.session?.access_token;
      if (!active) return;
      const socket = io(BACKEND_URL, {
        transports: ["websocket", "polling"],
        autoConnect: true,
        auth: token ? { token } : {},
      });
      socketRef.current = socket;
      socket.on("connect", () => setConnected(true));
      socket.on("disconnect", () => setConnected(false));
    })();
    return () => {
      active = false;
      if (timer.current) window.clearInterval(timer.current);
      socketRef.current?.disconnect();
      socketRef.current = null;
    };
  }, []);

  const stop = () => {
    setRunning(false);
    if (timer.current) window.clearInterval(timer.current);
    timer.current = null;
  };

  const step = () => {
    const a = SAMPLE_ROUTE[segmentIdx.current];
    const b = SAMPLE_ROUTE[segmentIdx.current + 1];
    if (!b) {
      stop();
      return;
    }
    const lat = a.lat + (b.lat - a.lat) * tParam.current;
    const lng = a.lng + (b.lng - a.lng) * tParam.current;
    socketRef.current?.emit("gps:update", { deviceId: deviceId.trim(), lat, lng, nextStop: b.next });
    setLastFix({ lat, lng, next: b.next });

    const dist = Math.hypot(
      (b.lat - a.lat) * 111_000,
      (b.lng - a.lng) * 111_000 * Math.cos((lat * Math.PI) / 180)
    );
    tParam.current += speedMs / Math.max(dist, 1);
    if (tParam.current >= 1) {
      segmentIdx.current += 1;
      tParam.current = 0;
    }
  };

  const start = () => {
    if (running || !deviceId.trim()) return;
    setRunning(true);
    segmentIdx.current = 0;
    tParam.current = 0;
    timer.current = window.setInterval(step, 1000);
  };

  return (
    <DashboardLayout>
      <div className="max-w-2xl space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-foreground">GPS Route Simulator</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Simulate live vehicle movement along Dehradun to New Delhi.
            </p>
          </div>
          <StatusPill
            tone={connected ? "live" : "warn"}
            label={connected ? "Connected" : "Connecting"}
          />
        </div>

        <section className="surface-card space-y-4 p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Bus number</Label>
              <Input value={deviceId} onChange={(e) => setDeviceId(e.target.value)} className="rounded-lg bg-background font-mono text-sm" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Speed (m/s)</Label>
              <Input
                type="number"
                min={1}
                value={String(speedMs)}
                onChange={(e) => setSpeedMs(Math.max(1, Number(e.target.value) || 1))}
                className="rounded-lg bg-background font-mono text-sm tabular-nums"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button onClick={start} disabled={running || !connected} size="sm" className="gap-1.5 rounded-[10px]">
              <Play className="h-3.5 w-3.5" />
              Start simulation
            </Button>
            <Button onClick={stop} variant="outline" size="sm" disabled={!running} className="gap-1.5 rounded-[10px]">
              <Square className="h-3.5 w-3.5" />
              Stop
            </Button>
          </div>

          <div className="border-t border-border pt-3 font-mono text-xs tabular-nums text-muted-foreground">
            {lastFix
              ? `Last sent: ${lastFix.lat.toFixed(5)}, ${lastFix.lng.toFixed(5)} → ${lastFix.next}`
              : "Idle. Press Start simulation to send coordinates every second."}
          </div>
        </section>
      </div>
    </DashboardLayout>
  );
};

export default GpsSimulator;
