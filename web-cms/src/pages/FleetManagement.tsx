import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { BACKEND_URL } from "@/config/api";
import { formatIST, formatRelativeAge } from "@/lib/time";
import { UTTARAKHAND_DEPOTS } from "@/lib/depots";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import { StatusPill, StatusTone } from "@/components/ui/status-pill";
import {
  ArrowLeftRight,
  Copy,
  Check,
  Edit3,
  Plus,
  RefreshCw,
  Search,
  Trash,
  Tv,
  ExternalLink,
} from "lucide-react";
import { toast } from "sonner";

type BusStatus = "active" | "maintenance" | "offline";
type BusCategory = "ev" | "small_bus" | "big_bus";
type BusType = "volvo" | "ac" | "non_ac";
type RunningHours = 12 | 15 | 24;

interface BusRow {
  id: string;
  bus_number: string;
  route_name: string;
  status: BusStatus | string;
  gps_latitude: number | null;
  gps_longitude: number | null;
  last_location_update: string | null;
  preset_id?: string | null;
  driver_name?: string | null;
  conductor_name?: string | null;
  driver_phone?: string | null;
  conductor_phone?: string | null;
  start_point?: string | null;
  end_point?: string | null;
  start_latitude?: number | null;
  start_longitude?: number | null;
  end_latitude?: number | null;
  end_longitude?: number | null;
  depo?: string | null;
  category?: BusCategory | string | null;
  sitting_capacity?: number | null;
  running_hours?: number | null;
  bus_type?: BusType | string | null;
}

interface PositionFix {
  lat: number | null;
  lng: number | null;
  last: string | null;
}

interface DeviceRow {
  id: string;
  device_name: string;
  bus_id: string | null;
  status: string;
  last_seen: string | null;
}

interface MidpointRow {
  id?: string;
  name: string;
  latitude: string;
  longitude: string;
  radius_m: string;
  order_index: number;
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

function getBusStatusTone(status: string): StatusTone {
  if (status === "active") return "live";
  if (status === "maintenance") return "warn";
  if (status === "offline") return "alert";
  return "neutral";
}

function getDeviceTone(lastSeen: string | null | undefined): { tone: StatusTone; label: string } {
  if (!lastSeen) return { tone: "neutral", label: "No Beat" };
  const ms = new Date(lastSeen).getTime();
  if (!Number.isFinite(ms)) return { tone: "neutral", label: "No Beat" };
  const ageMin = (Date.now() - ms) / 60000;
  if (ageMin <= 2) return { tone: "live", label: "Online" };
  if (ageMin <= 10) return { tone: "warn", label: "Delayed" };
  return { tone: "alert", label: "Offline" };
}

const FleetManagement = () => {
  const [buses, setBuses] = useState<BusRow[]>([]);
  const [devicesByBusId, setDevicesByBusId] = useState<Record<string, DeviceRow>>({});
  const [positions, setPositions] = useState<Record<string, PositionFix>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedDepotFilter, setSelectedDepotFilter] = useState("");

  // Add dialog state
  const [addOpen, setAddOpen] = useState(false);
  const [busNumber, setBusNumber] = useState("");
  const [routeName, setRouteName] = useState("");
  const [status, setStatus] = useState<BusStatus>("active");
  const [driverName, setDriverName] = useState("");
  const [conductorName, setConductorName] = useState("");
  const [driverPhone, setDriverPhone] = useState("");
  const [conductorPhone, setConductorPhone] = useState("");
  const [startPoint, setStartPoint] = useState("");
  const [endPoint, setEndPoint] = useState("");
  const [startLatitude, setStartLatitude] = useState("");
  const [startLongitude, setStartLongitude] = useState("");
  const [endLatitude, setEndLatitude] = useState("");
  const [endLongitude, setEndLongitude] = useState("");
  const [depo, setDepo] = useState("");
  const [customDepot, setCustomDepot] = useState("");
  const [category, setCategory] = useState<BusCategory>("big_bus");
  const [sittingCapacity, setSittingCapacity] = useState(48);
  const [runningHours, setRunningHours] = useState<RunningHours>(12);
  const [busType, setBusType] = useState<BusType>("non_ac");

  // Edit dialog state
  const [editOpen, setEditOpen] = useState(false);
  const [editingBus, setEditingBus] = useState<BusRow | null>(null);
  const [eBusNumber, setEBusNumber] = useState("");
  const [eRouteName, setERouteName] = useState("");
  const [eStatus, setEStatus] = useState<BusStatus>("active");
  const [eDriverName, setEDriverName] = useState("");
  const [eConductorName, setEConductorName] = useState("");
  const [eDriverPhone, setEDriverPhone] = useState("");
  const [eConductorPhone, setEConductorPhone] = useState("");
  const [eStartPoint, setEStartPoint] = useState("");
  const [eEndPoint, setEEndPoint] = useState("");
  const [eStartLatitude, setEStartLatitude] = useState("");
  const [eStartLongitude, setEStartLongitude] = useState("");
  const [eEndLatitude, setEEndLatitude] = useState("");
  const [eEndLongitude, setEEndLongitude] = useState("");
  const [eDepo, setEDepo] = useState("");
  const [eCustomDepot, setECustomDepot] = useState("");
  const [eCategory, setECategory] = useState<BusCategory>("big_bus");
  const [eSittingCapacity, setESittingCapacity] = useState(48);
  const [eRunningHours, setERunningHours] = useState<RunningHours>(12);
  const [eBusType, setEBusType] = useState<BusType>("non_ac");
  const [eMidpoints, setEMidpoints] = useState<MidpointRow[]>([]);

  // Pair TV Display dialog state
  const [pairOpen, setPairOpen] = useState(false);
  const [pairBus, setPairBus] = useState<BusRow | null>(null);
  const [pairDeviceName, setPairDeviceName] = useState("");
  const [pairing, setPairing] = useState(false);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  // Flip route state
  const [flippingBus, setFlippingBus] = useState<string | null>(null);

  const fetchBuses = useCallback(async () => {
    try {
      setLoadError(null);
      let query = supabase.from("buses").select("*").order("created_at", { ascending: false });
      if (selectedDepotFilter) {
        query = query.eq("depo", selectedDepotFilter);
      }
      const { data, error } = await query;
      if (error) throw error;
      setBuses((data as unknown as BusRow[]) || []);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : "Failed to load buses";
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [selectedDepotFilter]);

  const fetchDevices = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("devices")
        .select("id, device_name, bus_id, status, last_seen");
      if (error || !data) return;
      const map: Record<string, DeviceRow> = {};
      for (const row of data as DeviceRow[]) {
        if (row.bus_id) map[row.bus_id] = row;
      }
      setDevicesByBusId(map);
    } catch {
      // Devices table optional prior to migration
    }
  }, []);

  useEffect(() => {
    fetchBuses();
    fetchDevices();
    const channel = supabase
      .channel("fleet-buses")
      .on("postgres_changes", { event: "*", schema: "public", table: "buses" }, fetchBuses)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchBuses, fetchDevices]);

  // Poll live positions every 5s
  useEffect(() => {
    let mounted = true;
    const fetchPositions = async () => {
      try {
        const res = await fetch(`${BACKEND_URL}/api/buses/public/positions`, {
          cache: "no-store",
          credentials: "omit",
        });
        if (!res.ok) return;
        const rows = (await res.json()) as Array<{
          bus_number: string;
          lat: number | null;
          lng: number | null;
          last_location_update: string | null;
        }>;
        if (!mounted || !Array.isArray(rows)) return;
        const nextMap: Record<string, PositionFix> = {};
        for (const it of rows) {
          nextMap[it.bus_number] = {
            lat: it.lat ?? null,
            lng: it.lng ?? null,
            last: it.last_location_update ?? null,
          };
        }
        setPositions(nextMap);
      } catch {
        // Keep previous positions on transient network error
      }
    };
    fetchPositions();
    const timer = window.setInterval(fetchPositions, 5000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, []);

  const filteredBuses = buses.filter((b) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      b.bus_number.toLowerCase().includes(q) ||
      (b.route_name || "").toLowerCase().includes(q) ||
      (b.start_point || "").toLowerCase().includes(q) ||
      (b.end_point || "").toLowerCase().includes(q) ||
      (b.depo || "").toLowerCase().includes(q)
    );
  });

  const handleAddBus = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { error } = await supabase.from("buses").insert([
        {
          bus_number: busNumber.trim(),
          route_name: routeName.trim(),
          status,
          driver_name: driverName.trim() || null,
          conductor_name: conductorName.trim() || null,
          driver_phone: driverPhone.trim() || null,
          conductor_phone: conductorPhone.trim() || null,
          start_point: startPoint.trim() || null,
          end_point: endPoint.trim() || null,
          start_latitude: startLatitude ? Number(startLatitude) : null,
          start_longitude: startLongitude ? Number(startLongitude) : null,
          end_latitude: endLatitude ? Number(endLatitude) : null,
          end_longitude: endLongitude ? Number(endLongitude) : null,
          depo: depo === "Other (Custom)" ? customDepot.trim() || null : depo || null,
          category,
          sitting_capacity: sittingCapacity,
          running_hours: runningHours,
          bus_type: busType,
        },
      ]);
      if (error) throw error;
      toast.success("Bus added");
      setAddOpen(false);
      setBusNumber("");
      setRouteName("");
      setStatus("active");
      setDriverName("");
      setConductorName("");
      setDriverPhone("");
      setConductorPhone("");
      setStartPoint("");
      setEndPoint("");
      setStartLatitude("");
      setStartLongitude("");
      setEndLatitude("");
      setEndLongitude("");
      setDepo("");
      setCustomDepot("");
      fetchBuses();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Failed to add bus");
    }
  };

  const openEditFor = (bus: BusRow) => {
    setEditingBus(bus);
    setEBusNumber(bus.bus_number || "");
    setERouteName(bus.route_name || "");
    setEStatus((bus.status as BusStatus) || "active");
    setEDriverName(bus.driver_name || "");
    setEConductorName(bus.conductor_name || "");
    setEDriverPhone(bus.driver_phone || "");
    setEConductorPhone(bus.conductor_phone || "");
    setEStartPoint(bus.start_point || "");
    setEEndPoint(bus.end_point || "");
    setEStartLatitude(bus.start_latitude != null ? String(bus.start_latitude) : "");
    setEStartLongitude(bus.start_longitude != null ? String(bus.start_longitude) : "");
    setEEndLatitude(bus.end_latitude != null ? String(bus.end_latitude) : "");
    setEEndLongitude(bus.end_longitude != null ? String(bus.end_longitude) : "");
    setEDepo(bus.depo || "");
    setECustomDepot("");
    setECategory((bus.category as BusCategory) || "big_bus");
    setESittingCapacity(bus.sitting_capacity || 48);
    setERunningHours(((bus.running_hours as RunningHours) || 12));
    setEBusType((bus.bus_type as BusType) || "non_ac");
    setEditOpen(true);

    (async () => {
      try {
        const { data } = await supabase
          .from("route_midpoints" as "buses")
          .select("id, name, lat, lng, radius_m, order_index, active")
          .eq("bus_number" as "id", bus.bus_number)
          .order("order_index" as "created_at", { ascending: true });
        const raw = (data as unknown as Array<Record<string, unknown>>) || [];
        setEMidpoints(
          raw.map((r, idx) => ({
            id: typeof r.id === "string" ? r.id : undefined,
            name: String(r.name ?? ""),
            latitude: String(r.lat ?? ""),
            longitude: String(r.lng ?? ""),
            radius_m: String(r.radius_m ?? "150"),
            order_index: Number(r.order_index ?? idx),
          }))
        );
      } catch {
        setEMidpoints([]);
      }
    })();
  };

  const saveMidpoints = async (targetBusNumber: string) => {
    const rows = eMidpoints
      .filter((r) => r.name.trim() && r.latitude && r.longitude)
      .map((r, idx) => ({
        bus_number: targetBusNumber,
        name: r.name.trim(),
        lat: Number(r.latitude),
        lng: Number(r.longitude),
        radius_m: r.radius_m ? Number(r.radius_m) : 150,
        order_index: idx,
        active: true,
      }));

    const { error: delErr } = await supabase
      .from("route_midpoints" as "buses")
      .delete()
      .eq("bus_number" as "id", targetBusNumber);
    if (delErr) throw delErr;

    if (rows.length > 0) {
      const { error: insErr } = await supabase
        .from("route_midpoints" as "buses")
        .insert(rows as never);
      if (insErr) throw insErr;
    }
  };

  const handleUpdateBus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBus) return;
    try {
      const { error } = await supabase
        .from("buses")
        .update({
          bus_number: eBusNumber.trim(),
          route_name: eRouteName.trim(),
          status: eStatus,
          driver_name: eDriverName.trim() || null,
          conductor_name: eConductorName.trim() || null,
          driver_phone: eDriverPhone.trim() || null,
          conductor_phone: eConductorPhone.trim() || null,
          start_point: eStartPoint.trim() || null,
          end_point: eEndPoint.trim() || null,
          start_latitude: eStartLatitude ? Number(eStartLatitude) : null,
          start_longitude: eStartLongitude ? Number(eStartLongitude) : null,
          end_latitude: eEndLatitude ? Number(eEndLatitude) : null,
          end_longitude: eEndLongitude ? Number(eEndLongitude) : null,
          depo: eDepo === "Other (Custom)" ? eCustomDepot.trim() || null : eDepo || null,
          category: eCategory,
          sitting_capacity: eSittingCapacity,
          running_hours: eRunningHours,
          bus_type: eBusType,
        })
        .eq("id", editingBus.id);
      if (error) throw error;

      await saveMidpoints(eBusNumber.trim());
      toast.success("Bus and midpoints saved");
      setEditOpen(false);
      setEditingBus(null);
      fetchBuses();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Failed to update bus");
    }
  };

  const openPairDialog = (bus: BusRow) => {
    setPairBus(bus);
    setPairDeviceName(`TV-${bus.bus_number}`);
    setIssuedToken(null);
    setCopiedToken(false);
    setPairOpen(true);
  };

  const handlePairDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pairBus || !pairDeviceName.trim()) return;
    setPairing(true);
    try {
      const { data: sessionRes } = await supabase.auth.getSession();
      const accessToken = sessionRes.session?.access_token;
      if (!accessToken) throw new Error("Session expired. Please sign in again.");

      const res = await fetch(`${BACKEND_URL}/api/devices/pair`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          device_name: pairDeviceName.trim(),
          bus_id: pairBus.id,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { deviceToken?: string; error?: string; message?: string };
      if (!res.ok || !body.deviceToken) {
        throw new Error(body.message || body.error || `Pairing failed (${res.status})`);
      }
      setIssuedToken(body.deviceToken);
      toast.success(`Pairing token issued for ${pairBus.bus_number}`);
      fetchDevices();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Failed to pair device");
    } finally {
      setPairing(false);
    }
  };

  const handleRevokeDevice = async (deviceId: string) => {
    try {
      const { data: sessionRes } = await supabase.auth.getSession();
      const accessToken = sessionRes.session?.access_token;
      if (!accessToken) throw new Error("Session expired. Please sign in again.");

      const res = await fetch(`${BACKEND_URL}/api/devices/${deviceId}/revoke`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        throw new Error(body.message || body.error || `Revoke failed (${res.status})`);
      }
      toast.success("Display revoked and disconnected");
      fetchDevices();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Failed to revoke display");
    }
  };

  const handleCopyToken = async () => {
    if (!issuedToken) return;
    try {
      await navigator.clipboard.writeText(issuedToken);
      setCopiedToken(true);
      toast.success("Token copied to clipboard");
    } catch {
      toast.error("Copy failed — select token manually");
    }
  };

  const handleFlipRoute = async (bus: BusRow) => {
    setFlippingBus(bus.bus_number);
    try {
      const { data: sessionRes } = await supabase.auth.getSession();
      const accessToken = sessionRes.session?.access_token;
      if (!accessToken) throw new Error("Session expired. Please sign in again.");

      const res = await fetch(`${BACKEND_URL}/api/buses/flip`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ busNumber: bus.bus_number }),
      });
      const body = (await res.json()) as {
        ok?: boolean;
        error?: string;
        result?: { start_point?: string; end_point?: string };
      };
      if (!res.ok || !body.ok) {
        throw new Error(body.error || `Flip failed (${res.status})`);
      }
      const swappedLabel =
        body.result?.start_point && body.result?.end_point
          ? `${body.result.start_point} → ${body.result.end_point}`
          : "Route reversed";
      toast.success(`Return trip activated: ${swappedLabel}`);
      fetchBuses();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Failed to flip route");
    } finally {
      setFlippingBus(null);
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-foreground">Fleet Management</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Manage vehicles, stops, return trips, and paired bus screens.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 rounded-[10px] text-xs"
              onClick={() => {
                fetchBuses();
                fetchDevices();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </Button>

            <Dialog open={addOpen} onOpenChange={setAddOpen}>
              <DialogTrigger asChild>
                <Button size="sm" className="gap-1.5 rounded-[10px]">
                  <Plus className="h-4 w-4" />
                  Add vehicle
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-3xl max-h-[90vh] flex flex-col rounded-2xl bg-card border-border">
                <DialogHeader>
                  <DialogTitle className="font-display">Register new vehicle</DialogTitle>
                </DialogHeader>
                <div className="overflow-y-auto flex-1 pr-2">
                  <form id="add-bus-form" onSubmit={handleAddBus} className="space-y-4">
                    <div className="grid gap-4 md:grid-cols-3">
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium text-muted-foreground">Bus number</Label>
                        <Input value={busNumber} onChange={(e) => setBusNumber(e.target.value)} placeholder="UK-07-A-1001" required className="rounded-lg bg-background font-mono" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium text-muted-foreground">Route name</Label>
                        <Input value={routeName} onChange={(e) => setRouteName(e.target.value)} placeholder="Dehradun - Rishikesh" required className="rounded-lg bg-background" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium text-muted-foreground">Status</Label>
                        <Select value={status} onValueChange={(v) => setStatus(v as BusStatus)}>
                          <SelectTrigger className="rounded-lg bg-background"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="active">Active</SelectItem>
                            <SelectItem value="maintenance">Maintenance</SelectItem>
                            <SelectItem value="offline">Offline</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Start point</Label><Input value={startPoint} onChange={(e) => setStartPoint(e.target.value)} className="rounded-lg bg-background" /></div>
                      <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">End point</Label><Input value={endPoint} onChange={(e) => setEndPoint(e.target.value)} className="rounded-lg bg-background" /></div>
                      <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Start latitude</Label><Input type="number" step="0.00000001" value={startLatitude} onChange={(e) => setStartLatitude(e.target.value)} className="rounded-lg bg-background font-mono" /></div>
                      <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Start longitude</Label><Input type="number" step="0.00000001" value={startLongitude} onChange={(e) => setStartLongitude(e.target.value)} className="rounded-lg bg-background font-mono" /></div>
                      <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">End latitude</Label><Input type="number" step="0.00000001" value={endLatitude} onChange={(e) => setEndLatitude(e.target.value)} className="rounded-lg bg-background font-mono" /></div>
                      <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">End longitude</Label><Input type="number" step="0.00000001" value={endLongitude} onChange={(e) => setEndLongitude(e.target.value)} className="rounded-lg bg-background font-mono" /></div>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Driver name</Label><Input value={driverName} onChange={(e) => setDriverName(e.target.value)} className="rounded-lg bg-background" /></div>
                      <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Driver phone</Label><Input value={driverPhone} onChange={(e) => setDriverPhone(e.target.value)} className="rounded-lg bg-background font-mono" /></div>
                      <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Conductor name</Label><Input value={conductorName} onChange={(e) => setConductorName(e.target.value)} className="rounded-lg bg-background" /></div>
                      <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Conductor phone</Label><Input value={conductorPhone} onChange={(e) => setConductorPhone(e.target.value)} className="rounded-lg bg-background font-mono" /></div>
                    </div>

                    <div className="grid gap-4 md:grid-cols-4">
                      <div className="space-y-1.5 md:col-span-2">
                        <Label className="text-xs font-medium text-muted-foreground">Depot</Label>
                        <Select value={depo} onValueChange={(v) => { setDepo(v); if (v !== "Other (Custom)") setCustomDepot(""); }}>
                          <SelectTrigger className="rounded-lg bg-background"><SelectValue placeholder="Select depot" /></SelectTrigger>
                          <SelectContent>
                            {UTTARAKHAND_DEPOTS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                            <SelectItem value="Other (Custom)">Other (custom)</SelectItem>
                          </SelectContent>
                        </Select>
                        {depo === "Other (Custom)" && (
                          <Input className="mt-2 rounded-lg bg-background" placeholder="Custom depot name" value={customDepot} onChange={(e) => setCustomDepot(e.target.value)} />
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium text-muted-foreground">Category</Label>
                        <Select value={category} onValueChange={(v) => setCategory(v as BusCategory)}>
                          <SelectTrigger className="rounded-lg bg-background"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="ev">EV</SelectItem>
                            <SelectItem value="small_bus">Small bus</SelectItem>
                            <SelectItem value="big_bus">Big bus</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium text-muted-foreground">Seats</Label>
                        <Input type="number" value={sittingCapacity} onChange={(e) => setSittingCapacity(Number(e.target.value))} className="rounded-lg bg-background font-mono" />
                      </div>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium text-muted-foreground">Bus type</Label>
                        <Select value={busType} onValueChange={(v) => setBusType(v as BusType)}>
                          <SelectTrigger className="rounded-lg bg-background"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="volvo">Volvo</SelectItem>
                            <SelectItem value="ac">AC</SelectItem>
                            <SelectItem value="non_ac">Non-AC</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium text-muted-foreground">Running hours</Label>
                        <Select value={String(runningHours)} onValueChange={(v) => setRunningHours(Number(v) as RunningHours)}>
                          <SelectTrigger className="rounded-lg bg-background"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="12">12 hours</SelectItem>
                            <SelectItem value="15">15 hours</SelectItem>
                            <SelectItem value="24">24 hours</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </form>
                </div>
                <DialogFooter className="pt-3 border-t border-border">
                  <Button type="submit" form="add-bus-form" className="rounded-[10px]">Save vehicle</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="grid gap-3 md:grid-cols-3">
          <div className="relative md:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search vehicle number, route, origin, destination, or depot..."
              className="rounded-lg bg-card pl-9 text-xs"
            />
          </div>
          <Select
            value={selectedDepotFilter || "__ALL__"}
            onValueChange={(v) => setSelectedDepotFilter(v === "__ALL__" ? "" : v)}
          >
            <SelectTrigger className="rounded-lg bg-card text-xs">
              <SelectValue placeholder="All depots" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__ALL__">All depots</SelectItem>
              {UTTARAKHAND_DEPOTS.map((d) => (
                <SelectItem key={d} value={d}>{d}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {loadError && (
          <div className="rounded-xl border border-status-alert/25 bg-status-alert/10 px-4 py-3 text-sm text-status-alert">
            {loadError}
          </div>
        )}

        {/* Rounded Fleet Table */}
        <div className="surface-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                <th className="px-5 py-3.5 font-medium">Vehicle</th>
                <th className="px-5 py-3.5 font-medium">Route</th>
                <th className="px-5 py-3.5 font-medium">GPS</th>
                <th className="px-5 py-3.5 font-medium">Bus screen</th>
                <th className="px-5 py-3.5 font-medium">Status</th>
                <th className="px-5 py-3.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-xs text-muted-foreground">
                    Loading fleet records...
                  </td>
                </tr>
              ) : filteredBuses.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center text-sm text-muted-foreground">
                    No vehicles match your current filter.
                  </td>
                </tr>
              ) : (
                filteredBuses.map((bus) => {
                  const pos = positions[bus.bus_number];
                  const hasFix = pos && typeof pos.lat === "number" && typeof pos.lng === "number";
                  const lastTs = pos?.last || bus.last_location_update;
                  const gpsHealth = getGpsHealth(lastTs);
                  const device = devicesByBusId[bus.id];
                  const deviceHealth = getDeviceTone(device?.last_seen);

                  return (
                    <tr key={bus.id} className="transition-colors duration-150 hover:bg-muted/40">
                      <td className="px-5 py-3.5 align-top">
                        <div className="font-mono text-sm font-semibold tabular-nums text-foreground">
                          {bus.bus_number}
                        </div>
                        <div className="text-xs text-muted-foreground">{bus.depo || "Unassigned depot"}</div>
                      </td>

                      <td className="px-5 py-3.5 align-top">
                        <div className="font-medium text-foreground">{bus.route_name}</div>
                        <div className="text-xs text-muted-foreground">
                          {bus.start_point && bus.end_point
                            ? `${bus.start_point} → ${bus.end_point}`
                            : "Terminals not configured"}
                        </div>
                      </td>

                      <td className="px-5 py-3.5 align-top">
                        <div className="flex items-center gap-2">
                          <StatusPill tone={gpsHealth.tone} label={gpsHealth.label} />
                          {hasFix && (
                            <a
                              href={`https://www.google.com/maps?q=${pos.lat},${pos.lng}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-0.5 text-muted-foreground hover:text-foreground"
                              title="Open coordinates in Google Maps"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                        <div className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
                          {hasFix ? `${pos.lat!.toFixed(4)}, ${pos.lng!.toFixed(4)}` : "-"}
                          {lastTs ? ` · ${formatRelativeAge(lastTs)}` : ""}
                        </div>
                      </td>

                      <td className="px-5 py-3.5 align-top">
                        {device ? (
                          <>
                            <StatusPill tone={deviceHealth.tone} label={deviceHealth.label} />
                            <div className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
                              {device.last_seen ? `${formatIST(device.last_seen)} IST` : "Awaiting check-in"}
                            </div>
                          </>
                        ) : (
                          <span className="text-xs text-muted-foreground">Not paired</span>
                        )}
                      </td>

                      <td className="px-5 py-3.5 align-top">
                        <StatusPill tone={getBusStatusTone(bus.status)} label={bus.status} />
                      </td>

                      <td className="px-5 py-3.5 align-top">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 gap-1 rounded-[10px] px-2.5 text-xs"
                            disabled={flippingBus === bus.bus_number}
                            onClick={() => handleFlipRoute(bus)}
                            title="Reverse route terminals and stops (Return trip)"
                          >
                            <ArrowLeftRight className="h-3.5 w-3.5" />
                            <span className="hidden xl:inline">
                              {flippingBus === bus.bus_number ? "Flipping..." : "Flip"}
                            </span>
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 gap-1 rounded-[10px] px-2.5 text-xs"
                            onClick={() => openPairDialog(bus)}
                            title="Issue TV pairing token"
                          >
                            <Tv className="h-3.5 w-3.5" />
                            <span className="hidden xl:inline">Pair TV</span>
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 gap-1 rounded-[10px] px-2.5 text-xs"
                            onClick={() => openEditFor(bus)}
                            title="Edit vehicle & stops"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span className="hidden xl:inline">Edit</span>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pair TV Display Dialog */}
        <Dialog open={pairOpen} onOpenChange={setPairOpen}>
          <DialogContent className="max-w-lg rounded-2xl bg-card border-border">
            <DialogHeader>
              <DialogTitle className="font-display">Pair TV display</DialogTitle>
            </DialogHeader>
            {!issuedToken ? (
              <form onSubmit={handlePairDevice} className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  Create a one-time pairing code for{" "}
                  <span className="font-mono font-semibold text-foreground">{pairBus?.bus_number}</span>{" "}
                  to connect the onboard screen securely.
                </p>
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium text-muted-foreground">Device name</Label>
                  <Input
                    value={pairDeviceName}
                    onChange={(e) => setPairDeviceName(e.target.value)}
                    placeholder="TV-UK-07-A-1001"
                    required
                    className="rounded-lg bg-background font-mono text-sm"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 pt-2">
                  {pairBus && devices.find((d) => d.bus_id === pairBus.id) ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="rounded-[10px] text-xs text-status-alert hover:border-status-alert/40 hover:bg-status-alert/10"
                      onClick={() => {
                        const dev = devices.find((d) => d.bus_id === pairBus.id);
                        if (dev) handleRevokeDevice(dev.id);
                      }}
                    >
                      Revoke existing display
                    </Button>
                  ) : (
                    <span />
                  )}
                  <Button type="submit" className="rounded-[10px]" disabled={pairing}>
                    {pairing ? "Generating..." : "Generate pairing token"}
                  </Button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl border border-status-warn/25 bg-status-warn/10 p-3 text-xs text-status-warn">
                  Copy this token now. It is shown only once and cannot be viewed again later.
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    value={issuedToken}
                    className="rounded-lg bg-background font-mono text-xs tabular-nums"
                  />
                  <Button variant="outline" size="icon" className="rounded-[10px]" onClick={handleCopyToken} aria-label="Copy token">
                    {copiedToken ? <Check className="h-4 w-4 text-status-live" /> : <Copy className="h-4 w-4" />}
                  </Button>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-xs text-muted-foreground">
                  <li>Open the <strong className="text-foreground">MargBoard</strong> TV app setup screen.</li>
                  <li>Enter bus number <span className="font-mono text-foreground">{pairBus?.bus_number}</span> and depot.</li>
                  <li>Paste this code into <strong className="text-foreground">Device Pairing Token</strong> and start.</li>
                </ol>
                <DialogFooter>
                  <Button variant="outline" className="rounded-[10px]" onClick={() => setPairOpen(false)}>Done</Button>
                </DialogFooter>
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Edit Bus & Midpoints Dialog */}
        <Dialog open={editOpen} onOpenChange={setEditOpen}>
          <DialogContent className="max-w-4xl max-h-[90vh] flex flex-col rounded-2xl bg-card border-border">
            <DialogHeader>
              <DialogTitle className="font-display">Edit vehicle & stops</DialogTitle>
            </DialogHeader>
            <div className="overflow-y-auto flex-1 pr-2">
              <form id="edit-bus-form" onSubmit={handleUpdateBus} className="space-y-4">
                <div className="grid gap-4 md:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Bus number</Label>
                    <Input value={eBusNumber} onChange={(e) => setEBusNumber(e.target.value)} required className="rounded-lg bg-background font-mono" />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Route name</Label>
                    <Input value={eRouteName} onChange={(e) => setERouteName(e.target.value)} required className="rounded-lg bg-background" />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Status</Label>
                    <Select value={eStatus} onValueChange={(v) => setEStatus(v as BusStatus)}>
                      <SelectTrigger className="rounded-lg bg-background"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="active">Active</SelectItem>
                        <SelectItem value="maintenance">Maintenance</SelectItem>
                        <SelectItem value="offline">Offline</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Start point</Label><Input value={eStartPoint} onChange={(e) => setEStartPoint(e.target.value)} className="rounded-lg bg-background" /></div>
                  <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">End point</Label><Input value={eEndPoint} onChange={(e) => setEEndPoint(e.target.value)} className="rounded-lg bg-background" /></div>
                  <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Start latitude</Label><Input type="number" step="0.00000001" value={eStartLatitude} onChange={(e) => setEStartLatitude(e.target.value)} className="rounded-lg bg-background font-mono" /></div>
                  <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Start longitude</Label><Input type="number" step="0.00000001" value={eStartLongitude} onChange={(e) => setEStartLongitude(e.target.value)} className="rounded-lg bg-background font-mono" /></div>
                  <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">End latitude</Label><Input type="number" step="0.00000001" value={eEndLatitude} onChange={(e) => setEEndLatitude(e.target.value)} className="rounded-lg bg-background font-mono" /></div>
                  <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">End longitude</Label><Input type="number" step="0.00000001" value={eEndLongitude} onChange={(e) => setEEndLongitude(e.target.value)} className="rounded-lg bg-background font-mono" /></div>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Driver name</Label><Input value={eDriverName} onChange={(e) => setEDriverName(e.target.value)} className="rounded-lg bg-background" /></div>
                  <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Driver phone</Label><Input value={eDriverPhone} onChange={(e) => setEDriverPhone(e.target.value)} className="rounded-lg bg-background font-mono" /></div>
                  <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Conductor name</Label><Input value={eConductorName} onChange={(e) => setEConductorName(e.target.value)} className="rounded-lg bg-background" /></div>
                  <div className="space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">Conductor phone</Label><Input value={eConductorPhone} onChange={(e) => setEConductorPhone(e.target.value)} className="rounded-lg bg-background font-mono" /></div>
                </div>

                <div className="grid gap-4 md:grid-cols-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Depot</Label>
                    <Select value={eDepo} onValueChange={(v) => { setEDepo(v); if (v !== "Other (Custom)") setECustomDepot(""); }}>
                      <SelectTrigger className="rounded-lg bg-background"><SelectValue placeholder="Depot" /></SelectTrigger>
                      <SelectContent>
                        {UTTARAKHAND_DEPOTS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                        <SelectItem value="Other (Custom)">Other (custom)</SelectItem>
                      </SelectContent>
                    </Select>
                    {eDepo === "Other (Custom)" && (
                      <Input className="mt-2 rounded-lg bg-background" placeholder="Custom depot" value={eCustomDepot} onChange={(e) => setECustomDepot(e.target.value)} />
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Category</Label>
                    <Select value={eCategory} onValueChange={(v) => setECategory(v as BusCategory)}>
                      <SelectTrigger className="rounded-lg bg-background"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ev">EV</SelectItem>
                        <SelectItem value="small_bus">Small bus</SelectItem>
                        <SelectItem value="big_bus">Big bus</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Seats</Label>
                    <Input type="number" value={eSittingCapacity} onChange={(e) => setESittingCapacity(Number(e.target.value))} className="rounded-lg bg-background font-mono" />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Running hrs</Label>
                    <Select value={String(eRunningHours)} onValueChange={(v) => setERunningHours(Number(v) as RunningHours)}>
                      <SelectTrigger className="rounded-lg bg-background"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="12">12 hours</SelectItem>
                        <SelectItem value="15">15 hours</SelectItem>
                        <SelectItem value="24">24 hours</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Midpoints Editor */}
                <div className="space-y-3 border-t border-border pt-4">
                  <div className="flex items-center justify-between">
                    <Label className="font-display text-sm font-semibold">Route stops (announcements)</Label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="gap-1.5 rounded-[10px] text-xs"
                      onClick={() =>
                        setEMidpoints((prev) => [
                          ...prev,
                          { name: "", latitude: "", longitude: "", radius_m: "150", order_index: prev.length },
                        ])
                      }
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add stop
                    </Button>
                  </div>
                  {eMidpoints.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No intermediate stops configured for this bus.</p>
                  ) : (
                    <div className="space-y-2">
                      {eMidpoints.map((mp, idx) => (
                        <div key={`${mp.id ?? "new"}-${idx}`} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
                          <div className="md:col-span-3">
                            <Label className="text-xs text-muted-foreground">Name</Label>
                            <Input
                              className="rounded-lg bg-background text-xs"
                              value={mp.name}
                              onChange={(e) =>
                                setEMidpoints((prev) => prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r)))
                              }
                            />
                          </div>
                          <div className="md:col-span-3">
                            <Label className="text-xs text-muted-foreground">Latitude</Label>
                            <Input
                              type="number"
                              step="0.00000001"
                              className="rounded-lg bg-background font-mono text-xs"
                              value={mp.latitude}
                              onChange={(e) =>
                                setEMidpoints((prev) => prev.map((r, i) => (i === idx ? { ...r, latitude: e.target.value } : r)))
                              }
                            />
                          </div>
                          <div className="md:col-span-3">
                            <Label className="text-xs text-muted-foreground">Longitude</Label>
                            <Input
                              type="number"
                              step="0.00000001"
                              className="rounded-lg bg-background font-mono text-xs"
                              value={mp.longitude}
                              onChange={(e) =>
                                setEMidpoints((prev) => prev.map((r, i) => (i === idx ? { ...r, longitude: e.target.value } : r)))
                              }
                            />
                          </div>
                          <div className="md:col-span-2">
                            <Label className="text-xs text-muted-foreground">Radius (m)</Label>
                            <Input
                              type="number"
                              className="rounded-lg bg-background font-mono text-xs"
                              value={mp.radius_m}
                              onChange={(e) =>
                                setEMidpoints((prev) => prev.map((r, i) => (i === idx ? { ...r, radius_m: e.target.value } : r)))
                              }
                            />
                          </div>
                          <div className="md:col-span-1 flex justify-end">
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              className="h-9 w-9 rounded-[10px] text-status-alert hover:border-status-alert/40 hover:bg-status-alert/10"
                              onClick={() =>
                                setEMidpoints((prev) =>
                                  prev.filter((_, i) => i !== idx).map((r, i) => ({ ...r, order_index: i }))
                                )
                              }
                              aria-label="Remove stop"
                            >
                              <Trash className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </form>
            </div>
            <DialogFooter className="pt-3 border-t border-border">
              <Button type="submit" form="edit-bus-form" className="rounded-[10px]">Save changes</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </DashboardLayout>
  );
};

export default FleetManagement;
