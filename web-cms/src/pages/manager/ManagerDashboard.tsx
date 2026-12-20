import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useTelemetry, HealthState, SocketState } from "@/hooks/use-telemetry";
import { formatIST, formatRelativeAge } from "@/lib/time";
import ManagerLayout from "@/components/layout/ManagerLayout";
import { Button } from "@/components/ui/button";
import { StatusPill, StatusTone } from "@/components/ui/status-pill";
import { ArrowRight, Bus, Newspaper, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

interface Stats {
  totalBuses: number;
  activeBuses: number;
  newsItems: number;
  activeNews: number;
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
  if (state === "online") return { label: "Healthy", className: "text-status-live" };
  if (state === "degraded") return { label: "Degraded", className: "text-status-warn font-semibold" };
  if (state === "offline") return { label: "Offline", className: "text-status-alert font-semibold" };
  return { label: "Checking", className: "text-muted-foreground" };
}

function getInlineSocket(state: SocketState): { label: string; className: string } {
  if (state === "connected") return { label: "Connected", className: "text-status-live" };
  if (state === "reconnecting") return { label: "Reconnecting", className: "text-status-warn font-semibold" };
  return { label: "Disconnected", className: "text-status-alert font-semibold" };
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

const ManagerDashboard = () => {
  const navigate = useNavigate();
  const telemetry = useTelemetry();
  const [stats, setStats] = useState<Stats>({
    totalBuses: 0,
    activeBuses: 0,
    newsItems: 0,
    activeNews: 0,
  });
  const [snapshot, setSnapshot] = useState<FleetSnapshotRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const fetchStats = useCallback(async () => {
    try {
      setLoadError(null);
      const [busesResult, newsResult] = await Promise.all([
        supabase
          .from("buses")
          .select("id, bus_number, route_name, start_point, end_point, depo, status, last_location_update", {
            count: "exact",
          })
          .order("last_location_update", { ascending: false, nullsFirst: false }),
        supabase.from("news_feeds").select("id, is_active", { count: "exact" }),
      ]);
      if (busesResult.error) throw busesResult.error;
      if (newsResult.error) throw newsResult.error;

      const allBuses = (busesResult.data as unknown as FleetSnapshotRow[]) || [];
      const activeOnly = allBuses.filter((b) => b.status === "active");

      setStats({
        totalBuses: busesResult.count || 0,
        activeBuses: activeOnly.length,
        newsItems: newsResult.count || 0,
        activeNews: newsResult.data?.filter((n) => n.is_active).length || 0,
      });
      setSnapshot(activeOnly.slice(0, 5));
    } catch (error: unknown) {
      setLoadError(error instanceof Error ? error.message : "Failed to load metrics");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStats();
    const busChannel = supabase
      .channel("manager-dashboard-buses")
      .on("postgres_changes", { event: "*", schema: "public", table: "buses" }, fetchStats)
      .subscribe();
    const newsChannel = supabase
      .channel("manager-dashboard-news")
      .on("postgres_changes", { event: "*", schema: "public", table: "news_feeds" }, fetchStats)
      .subscribe();
    return () => {
      supabase.removeChannel(busChannel);
      supabase.removeChannel(newsChannel);
    };
  }, [fetchStats]);

  const apiHealth = getInlineHealth(telemetry.apiState);
  const dbHealth = getInlineHealth(telemetry.supabaseState);
  const syncHealth = getInlineSocket(telemetry.socketState);

  return (
    <ManagerLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-foreground">Depot Overview</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Monitor vehicle activity, live system health, and passenger updates.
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

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: "Total vehicles", value: stats.totalBuses, hint: "Registered fleet" },
            { label: "Active on route", value: stats.activeBuses, hint: "Currently running" },
            { label: "Ticker notices", value: stats.newsItems, hint: "Saved messages" },
            { label: "Active notices", value: stats.activeNews, hint: "Shown on displays" },
          ].map((kpi) => (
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
          <section className="surface-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="font-display text-base font-semibold">System health</h2>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {telemetry.lastCheckedAt ? `Checked ${formatIST(telemetry.lastCheckedAt)} IST` : "Checking..."}
              </span>
            </div>
            <div className="divide-y divide-border">
              <div className="flex items-center justify-between px-5 py-3.5">
                <div>
                  <div className="text-sm font-medium text-foreground">Backend API</div>
                  <div className="text-xs text-muted-foreground tabular-nums">
                    {telemetry.apiLatencyMs !== null
                      ? `API response · ${telemetry.apiLatencyMs} ms`
                      : "Checking response time"}
                  </div>
                </div>
                <span className={cn("text-sm font-medium", apiHealth.className)}>{apiHealth.label}</span>
              </div>
              <div className="flex items-center justify-between px-5 py-3.5">
                <div>
                  <div className="text-sm font-medium text-foreground">Database</div>
                  <div className="text-xs text-muted-foreground">Database connection</div>
                </div>
                <span className={cn("text-sm font-medium", dbHealth.className)}>{dbHealth.label}</span>
              </div>
              <div className="flex items-center justify-between px-5 py-3.5">
                <div>
                  <div className="text-sm font-medium text-foreground">Live updates</div>
                  <div className="text-xs text-muted-foreground">Real-time screen sync</div>
                </div>
                <span className={cn("text-sm font-medium", syncHealth.className)}>{syncHealth.label}</span>
              </div>
            </div>
          </section>

          <section className="surface-card overflow-hidden">
            <div className="border-b border-border px-5 py-4">
              <h2 className="font-display text-base font-semibold">Quick actions</h2>
            </div>
            <div className="divide-y divide-border">
              {[
                {
                  icon: Bus,
                  title: "Fleet view",
                  detail: "Inspect vehicle status, GPS freshness, and route assignments.",
                  path: "/manager/fleet",
                },
                {
                  icon: Newspaper,
                  title: "Push news & media",
                  detail: "Publish ticker notices and assign existing playlists to buses.",
                  path: "/manager/news",
                },
              ].map((a) => {
                const Icon = a.icon;
                return (
                  <button
                    key={a.path}
                    type="button"
                    onClick={() => navigate(a.path)}
                    className="group flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors duration-200 hover:bg-muted/60"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-secondary text-muted-foreground transition-colors duration-200 group-hover:text-foreground">
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-foreground">{a.title}</div>
                        <div className="truncate text-xs text-muted-foreground">{a.detail}</div>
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
              onClick={() => navigate("/manager/fleet")}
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
                      No active vehicles found.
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
                      <tr key={bus.id} className="transition-colors duration-150 hover:bg-muted/40">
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
    </ManagerLayout>
  );
};

export default ManagerDashboard;
