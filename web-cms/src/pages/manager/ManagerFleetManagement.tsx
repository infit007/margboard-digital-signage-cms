import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatIST, formatRelativeAge } from "@/lib/time";
import { UTTARAKHAND_DEPOTS } from "@/lib/depots";
import ManagerLayout from "@/components/layout/ManagerLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill, StatusTone } from "@/components/ui/status-pill";
import { RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";

interface BusRow {
  id: string;
  bus_number: string;
  route_name: string;
  status: "active" | "maintenance" | "offline" | string;
  depo?: string | null;
  driver_name?: string | null;
  conductor_name?: string | null;
  driver_phone?: string | null;
  conductor_phone?: string | null;
  start_point?: string | null;
  end_point?: string | null;
  gps_latitude?: number | null;
  gps_longitude?: number | null;
  last_location_update?: string | null;
}

function getGpsHealth(timestamp: string | null | undefined): { tone: StatusTone; label: string } {
  if (!timestamp) return { tone: "neutral", label: "No Fix" };
  const ms = new Date(timestamp).getTime();
  if (!Number.isFinite(ms)) return { tone: "neutral", label: "No Fix" };
  const ageMin = (Date.now() - ms) / 60000;
  if (ageMin <= 2) return { tone: "live", label: "Live" };
  if (ageMin <= 10) return { tone: "warn", label: `Stale ${Math.floor(ageMin)}m` };
  return { tone: "alert", label: ageMin < 60 ? `Offline ${Math.floor(ageMin)}m` : "Offline >1h" };
}

function getStatusTone(status: string): StatusTone {
  if (status === "active") return "live";
  if (status === "maintenance") return "warn";
  if (status === "offline") return "alert";
  return "neutral";
}

const ManagerFleetManagement = () => {
  const [buses, setBuses] = useState<BusRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [depotFilter, setDepotFilter] = useState("all");

  const fetchBuses = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("buses")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      setBuses((data as unknown as BusRow[]) || []);
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Failed to load buses");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBuses();
    const channel = supabase
      .channel("manager-fleet-buses")
      .on("postgres_changes", { event: "*", schema: "public", table: "buses" }, fetchBuses)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchBuses]);

  const filteredBuses = buses.filter((bus) => {
    const q = searchTerm.trim().toLowerCase();
    const matchesSearch =
      !q ||
      bus.bus_number.toLowerCase().includes(q) ||
      (bus.route_name || "").toLowerCase().includes(q) ||
      (bus.driver_name || "").toLowerCase().includes(q) ||
      (bus.conductor_name || "").toLowerCase().includes(q);
    const matchesStatus = statusFilter === "all" || bus.status === statusFilter;
    const matchesDepot = depotFilter === "all" || bus.depo === depotFilter;
    return matchesSearch && matchesStatus && matchesDepot;
  });

  return (
    <ManagerLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-foreground">Fleet View</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Vehicle directory, crew details, and live location status.
            </p>
          </div>
          <Button variant="outline" size="sm" className="gap-1.5 rounded-[10px] text-xs" onClick={fetchBuses}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>

        <div className="grid gap-3 md:grid-cols-4">
          <div className="relative md:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search vehicle, route, or crew..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="rounded-lg bg-card pl-9 text-xs"
            />
          </div>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="rounded-lg bg-card text-xs"><SelectValue placeholder="All statuses" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="maintenance">Maintenance</SelectItem>
              <SelectItem value="offline">Offline</SelectItem>
            </SelectContent>
          </Select>
          <Select value={depotFilter} onValueChange={setDepotFilter}>
            <SelectTrigger className="rounded-lg bg-card text-xs"><SelectValue placeholder="All depots" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All depots</SelectItem>
              {UTTARAKHAND_DEPOTS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <div className="surface-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                <th className="px-5 py-3.5 font-medium">Vehicle</th>
                <th className="px-5 py-3.5 font-medium">Route</th>
                <th className="px-5 py-3.5 font-medium">Crew</th>
                <th className="px-5 py-3.5 font-medium">GPS</th>
                <th className="px-5 py-3.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-xs text-muted-foreground">
                    Loading fleet...
                  </td>
                </tr>
              ) : filteredBuses.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-12 text-center text-sm text-muted-foreground">
                    No buses match your filters.
                  </td>
                </tr>
              ) : (
                filteredBuses.map((bus) => {
                  const gps = getGpsHealth(bus.last_location_update);
                  return (
                    <tr key={bus.id} className="transition-colors duration-150 hover:bg-muted/40">
                      <td className="px-5 py-3.5 align-top">
                        <div className="font-mono text-sm font-semibold tabular-nums">{bus.bus_number}</div>
                        <div className="text-xs text-muted-foreground">{bus.depo || "Unassigned"}</div>
                      </td>
                      <td className="px-5 py-3.5 align-top">
                        <div className="font-medium">{bus.route_name}</div>
                        <div className="text-xs text-muted-foreground">
                          {bus.start_point && bus.end_point
                            ? `${bus.start_point} → ${bus.end_point}`
                            : "Terminals not specified"}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 align-top text-xs text-muted-foreground">
                        {bus.driver_name && <div>Driver: {bus.driver_name} {bus.driver_phone ? `(${bus.driver_phone})` : ""}</div>}
                        {bus.conductor_name && <div>Conductor: {bus.conductor_name} {bus.conductor_phone ? `(${bus.conductor_phone})` : ""}</div>}
                        {!bus.driver_name && !bus.conductor_name && "-"}
                      </td>
                      <td className="px-5 py-3.5 align-top">
                        <StatusPill tone={gps.tone} label={gps.label} />
                        {bus.last_location_update && (
                          <div className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
                            {formatIST(bus.last_location_update)} IST · {formatRelativeAge(bus.last_location_update)}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3.5 align-top">
                        <StatusPill tone={getStatusTone(bus.status)} label={bus.status} />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </ManagerLayout>
  );
};

export default ManagerFleetManagement;
