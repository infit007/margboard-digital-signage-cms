import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useTelemetry, HealthState, SocketState } from "@/hooks/use-telemetry";
import { formatIST, formatRelativeAge } from "@/lib/time";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { Button } from "@/components/ui/button";
import { StatusPill, StatusTone } from "@/components/ui/status-pill";
import { Bus, CalendarClock, FileVideo, Newspaper, RefreshCw, ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

interface Stats {
  totalBuses: number;
  activeBuses: number;
  mediaItems: number;
  activeSchedules: number;
}

interface FleetSnapshotRow {
  id: string;
  bus_number: string;
  route_name: string;
  start_point?: string | null;
  end_point?: string | null;
  depo?: string | null;
  status: string;
  last_location_update?: string | null;
}

function getInlineHealth(state: HealthState): { label: string; className: string } {
  switch (state) {
    case "online":
      return { label: "Healthy", className: "text-status-live" };
    case "degraded":
      return { label: "Degraded", className: "text-status-warn font-semibold" };
    case "offline":
      return { label: "Offline", className: "text-status-alert font-semibold" };
    default:
      return { label: "Checking", className: "text-muted-foreground" };
  }
}

function getInlineSocket(state: SocketState): { label: string; className: string } {
  switch (state) {
    case "connected":
      return { label: "Connected", className: "text-status-live" };
    case "reconnecting":
      return { label: "Reconnecting", className: "text-status-warn font-semibold" };
    default:
      return { label: "Disconnected", className: "text-status-alert font-semibold" };
  }
}

function getGpsFreshness(timestamp?: string | null): { tone: StatusTone; label: string } {
  if (!timestamp) return { tone: "neutral", label: "No fix" };
  const ms = new Date(timestamp).getTime();
  if (!Number.isFinite(ms)) return { tone: "neutral", label: "No fix" };
  const ageMin = (Date.now() - ms) / 60000;
  if (ageMin <= 2) return { tone: "live", label: "Live" };
  if (ageMin <= 10) return { tone: "warn", label: `Stale ${Math.floor(ageMin)}m` };
  return { tone: "alert", label: ageMin < 60 ? `${Math.floor(ageMin)}m ago` : ">1h ago" };
}

const Dashboard = () => {
  const navigate = useNavigate();
  const telemetry = useTelemetry();
  const [stats, setStats] = useState<Stats>({
    totalBuses: 0,
    activeBuses: 0,
    mediaItems: 0,
    activeSchedules: 0,
  });
  const [snapshot, setSnapshot] = useState<FleetSnapshotRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const fetchStats = useCallback(async () => {
    try {
      setLoadError(null);
      const [busesResult, mediaResult, schedulesResult] = await Promise.all([
        supabase
          .from("buses")
          .select("id, bus_number, route_name, start_point, end_point, depo, status, last_location_update", {
            count: "exact",
          })
          .order("last_location_update", { ascending: false, nullsFirst: false }),
        supabase.from("media_library").select("url"),
        supabase.from("schedules").select("id", { count: "exact" }).eq("is_active", true),
      ]);

      if (busesResult.error) throw busesResult.error;
      if (mediaResult.error) throw mediaResult.error;

      const allBuses = (busesResult.data as unknown as FleetSnapshotRow[]) || [];
      const activeOnly = allBuses.filter((b) => b.status === "active");
      const activeSchedules = schedulesResult.error ? 0 : schedulesResult.count || 0;
      const uniqueMediaUrls = new Set(
        ((mediaResult.data as Array<{ url?: string | null }>) || [])
          .map((row) => (typeof row.url === "string" ? row.url.trim() : ""))
          .filter(Boolean)
      );

      setStats({
        totalBuses: busesResult.count || 0,
        activeBuses: activeOnly.length,
        mediaItems: uniqueMediaUrls.size,
        activeSchedules,
      });
      setSnapshot(activeOnly.slice(0, 5));
    } catch (error: unknown) {
      setLoadError(error instanceof Error ? error.message : "Failed to load fleet metrics");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStats();
    const busChannel = supabase
      .channel("dashboard-buses")
      .on("postgres_changes", { event: "*", schema: "public", table: "buses" }, fetchStats)
      .subscribe();
    return () => {
      supabase.removeChannel(busChannel);
    };
  }, [fetchStats]);

  const kpis = [
    { label: "Total vehicles", value: stats.totalBuses, hint: "Registered fleet" },
    { label: "Active on route", value: stats.activeBuses, hint: "Marked active" },
    { label: "Media assets", value: stats.mediaItems, hint: "Videos & images ready" },
    { label: "Active schedules", value: stats.activeSchedules, hint: "Time-windowed playlists" },
  ];

  const apiHealth = getInlineHealth(telemetry.apiState);
  const dbHealth = getInlineHealth(telemetry.supabaseState);
  const syncHealth = getInlineSocket(telemetry.socketState);

  const devicesText = !telemetry.devicesAvailable
    ? { label: "Not set up", className: "text-muted-foreground" }
    : telemetry.pairedDevices === 0
    ? { label: "None paired", className: "text-muted-foreground" }
    : telemetry.onlineDevices > 0
    ? {
        label: `${telemetry.onlineDevices} of ${telemetry.pairedDevices} online`,
        className: "text-status-live tabular-nums",
      }
    : {
        label: `0 of ${telemetry.pairedDevices} online`,
        className: "text-status-warn font-semibold tabular-nums",
      };

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-foreground">Fleet Overview</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Monitor live fleet health, connected bus screens, and content status.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="gap-2 rounded-[10px] text-xs"
            onClick={() => {
              fetchStats();
              telemetry.refresh();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>

        {loadError && (
          <div className="rounded-xl border border-status-alert/25 bg-status-alert/10 px-4 py-3 text-sm text-status-alert">
            {loadError}
          </div>
        )}

        {/* Rounded Bento KPI Row */}
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {kpis.map((kpi) => (
            <div key={kpi.label} className="surface-card px-5 py-4">
              <div className="text-sm font-medium text-muted-foreground">{kpi.label}</div>
              <div className="mt-2 font-mono text-3xl font-bold tabular-nums text-foreground">
                {loading ? "-" : kpi.value}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">{kpi.hint}</div>
            </div>
          ))}
        </section>

        <div className="grid gap-5 lg:grid-cols-2">
          {/* System Health Card (clean inline status text, zero pill spam) */}
          <section className="surface-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="font-display text-base font-semibold">System health</h2>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {telemetry.lastCheckedAt ? `Checked ${formatIST(telemetry.lastCheckedAt)} IST` : "Checking..."}
              </span>
            </div>

            <div className="divide-y divide-border">
              <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                <div>
                  <div className="text-sm font-medium text-foreground">Backend API</div>
                  <div className="text-xs text-muted-foreground tabular-nums">
                    {telemetry.apiLatencyMs !== null
                      ? `API response · ${telemetry.apiLatencyMs} ms`
                      : "Checking response time"}
                  </div>
                </div>
                <span className={cn("text-sm font-medium", apiHealth.className)}>
                  {apiHealth.label}
                </span>
              </div>

              <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                <div>
                  <div className="text-sm font-medium text-foreground">Database</div>
                  <div className="text-xs text-muted-foreground">Database connection</div>
                </div>
                <span className={cn("text-sm font-medium", dbHealth.className)}>
                  {dbHealth.label}
                </span>
              </div>

              <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                <div>
                  <div className="text-sm font-medium text-foreground">Live updates</div>
                  <div className="text-xs text-muted-foreground">Real-time screen sync</div>
                </div>
                <span className={cn("text-sm font-medium", syncHealth.className)}>
                  {syncHealth.label}
                </span>
              </div>

              <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                <div>
                  <div className="text-sm font-medium text-foreground">Bus displays</div>
                  <div className="text-xs text-muted-foreground">
                    {telemetry.devicesAvailable
                      ? "Live screen check-ins"
                      : "Run database setup to track screen check-ins"}
                  </div>
                </div>
                <span className={cn("text-sm font-medium", devicesText.className)}>
                  {devicesText.label}
                </span>
              </div>
            </div>
          </section>

          {/* Quick Actions Card */}
          <section className="surface-card overflow-hidden">
            <div className="border-b border-border px-5 py-4">
              <h2 className="font-display text-base font-semibold">Quick actions</h2>
            </div>
            <div className="divide-y divide-border">
              {[
                {
                  icon: Bus,
                  title: "Manage fleet & pair TVs",
                  detail: "Edit routes, stops, return trips, and connect bus screens.",
                  path: "/fleet",
                },
                {
                  icon: Newspaper,
                  title: "Push news & media",
                  detail: "Send ticker notices and update playlists across bus screens.",
                  path: "/news",
                },
                {
                  icon: FileVideo,
                  title: "Media library",
                  detail: "Upload videos and images ready for onboard signage.",
                  path: "/media",
                },
                {
                  icon: CalendarClock,
                  title: "Playback schedules",
                  detail: "Schedule time-windowed playlists and overnight runs.",
                  path: "/schedules",
                },
              ].map((action) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.path}
                    type="button"
                    onClick={() => navigate(action.path)}
                    className="group flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors duration-200 hover:bg-muted/60"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-secondary text-muted-foreground transition-colors duration-200 group-hover:text-foreground">
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-foreground">{action.title}</div>
                        <div className="truncate text-xs text-muted-foreground">{action.detail}</div>
                      </div>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-foreground" />
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* Active Fleet Snapshot */}
        <section className="surface-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div>
              <h2 className="font-display text-base font-semibold">Active fleet snapshot</h2>
              <p className="text-xs text-muted-foreground">
                Top 5 active vehicles sorted by most recent location update.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate("/fleet")}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground transition-opacity hover:opacity-75"
            >
              Manage all in Fleet
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                  <th className="px-5 py-3 font-medium">Vehicle</th>
                  <th className="px-5 py-3 font-medium">Route</th>
                  <th className="px-5 py-3 font-medium">Depot</th>
                  <th className="px-5 py-3 font-medium text-right">GPS freshness</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {loading ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-xs text-muted-foreground">
                      Loading active vehicles...
                    </td>
                  </tr>
                ) : snapshot.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-sm text-muted-foreground">
                      No active vehicles yet. Add or activate a vehicle in Fleet.
                    </td>
                  </tr>
                ) : (
                  snapshot.map((bus) => {
                    const gps = getGpsFreshness(bus.last_location_update);
                    const routeLabel =
                      bus.start_point && bus.end_point
                        ? `${bus.start_point} → ${bus.end_point}`
                        : bus.route_name || "Route not set";
                    return (
                      <tr
                        key={bus.id}
                        className="transition-colors duration-150 hover:bg-muted/40"
                      >
                        <td className="px-5 py-3 font-mono text-sm font-semibold tabular-nums text-foreground">
                          {bus.bus_number}
                        </td>
                        <td className="px-5 py-3 text-sm text-foreground">{routeLabel}</td>
                        <td className="px-5 py-3 text-sm text-muted-foreground">
                          {bus.depo || "Unassigned"}
                        </td>
                        <td className="px-5 py-3 text-right">
                          <div className="inline-flex items-center gap-2.5">
                            {bus.last_location_update && (
                              <span className="hidden sm:inline font-mono text-xs tabular-nums text-muted-foreground">
                                {formatRelativeAge(bus.last_location_update)}
                              </span>
                            )}
                            <StatusPill tone={gps.tone} label={gps.label} />
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </DashboardLayout>
  );
};

export default Dashboard;
