import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatIST } from "@/lib/time";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/ui/status-pill";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";

interface ScheduleRow {
  id: string;
  bus_id: string | null;
  media_id: string | null;
  start_time: string;
  end_time: string;
  priority: number | null;
  is_active: boolean | null;
  is_overnight?: boolean | null;
}

interface BusOption {
  id: string;
  bus_number: string;
}

interface MediaOption {
  id: string;
  name: string;
}

const Schedules = () => {
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [buses, setBuses] = useState<BusOption[]>([]);
  const [media, setMedia] = useState<MediaOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  const [busId, setBusId] = useState("");
  const [mediaId, setMediaId] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [priority, setPriority] = useState(1);
  const [isOvernight, setIsOvernight] = useState(false);

  const fetchAll = useCallback(async () => {
    try {
      const [sRes, bRes, mRes] = await Promise.all([
        supabase.from("schedules").select("*").order("start_time", { ascending: false }),
        supabase.from("buses").select("id, bus_number").order("bus_number"),
        supabase.from("media_library").select("id, name").order("created_at", { ascending: false }),
      ]);
      if (sRes.error) {
        if (sRes.error.code === "PGRST205" || sRes.error.code === "42P01") {
          setSchedules([]);
        } else {
          throw sRes.error;
        }
      } else {
        setSchedules((sRes.data as unknown as ScheduleRow[]) || []);
      }
      setBuses((bRes.data as BusOption[]) || []);
      setMedia((mRes.data as MediaOption[]) || []);
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Failed to load schedules");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!startTime || !endTime) {
      toast.error("Start and end timestamps are required");
      return;
    }
    const start = new Date(startTime);
    const end = new Date(endTime);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      toast.error("Invalid start or end date/time");
      return;
    }
    if (end.getTime() <= start.getTime()) {
      toast.error("End time must be after start time (use next day date for overnight windows)");
      return;
    }

    setCreating(true);
    try {
      const { error } = await supabase.from("schedules").insert([
        {
          bus_id: busId || null,
          media_id: mediaId || null,
          start_time: start.toISOString(),
          end_time: end.toISOString(),
          priority,
          is_active: true,
          ...(isOvernight ? { is_overnight: true } : {}),
        } as never,
      ]);
      if (error) throw error;
      toast.success("Schedule created");
      setStartTime("");
      setEndTime("");
      setPriority(1);
      setIsOvernight(false);
      fetchAll();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Failed to create schedule");
    } finally {
      setCreating(false);
    }
  };

  const toggleSchedule = async (id: string, active: boolean) => {
    const { error } = await supabase.from("schedules").update({ is_active: active }).eq("id", id);
    if (error) return toast.error(error.message);
    fetchAll();
  };

  const deleteSchedule = async (id: string) => {
    const { error } = await supabase.from("schedules").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Schedule deleted");
    fetchAll();
  };

  const busMap = new Map(buses.map((b) => [b.id, b.bus_number]));
  const mediaMap = new Map(media.map((m) => [m.id, m.name]));

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-foreground">Playback Schedules</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Schedule time-windowed playlists, including overnight runs.
            </p>
          </div>
          <Button variant="outline" size="sm" className="gap-1.5 rounded-[10px] text-xs" onClick={fetchAll}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>

        <section className="surface-card overflow-hidden">
          <div className="border-b border-border px-5 py-4">
            <h2 className="font-display text-base font-semibold">Create schedule window</h2>
          </div>
          <form onSubmit={handleCreate} className="grid gap-4 p-5 md:grid-cols-12">
            <div className="md:col-span-3 space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Vehicle</Label>
              <Select value={busId || "__ALL__"} onValueChange={(v) => setBusId(v === "__ALL__" ? "" : v)}>
                <SelectTrigger className="rounded-lg bg-background text-xs"><SelectValue placeholder="All vehicles" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__ALL__">All vehicles</SelectItem>
                  {buses.map((b) => <SelectItem key={b.id} value={b.id}>{b.bus_number}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="md:col-span-3 space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Media asset</Label>
              <Select value={mediaId || "__NONE__"} onValueChange={(v) => setMediaId(v === "__NONE__" ? "" : v)}>
                <SelectTrigger className="rounded-lg bg-background text-xs"><SelectValue placeholder="Select asset" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__NONE__">Unlinked</SelectItem>
                  {media.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="md:col-span-2 space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Start</Label>
              <Input type="datetime-local" value={startTime} onChange={(e) => setStartTime(e.target.value)} required className="rounded-lg bg-background font-mono text-xs" />
            </div>
            <div className="md:col-span-2 space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">End</Label>
              <Input type="datetime-local" value={endTime} onChange={(e) => setEndTime(e.target.value)} required className="rounded-lg bg-background font-mono text-xs" />
            </div>
            <div className="md:col-span-2 space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Priority</Label>
              <Input type="number" value={priority} onChange={(e) => setPriority(Number(e.target.value) || 1)} className="rounded-lg bg-background font-mono text-xs tabular-nums" />
            </div>
            <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <Switch checked={isOvernight} onCheckedChange={setIsOvernight} />
                <span className="text-xs text-muted-foreground">Overnight window (crosses midnight)</span>
              </div>
              <Button type="submit" size="sm" disabled={creating} className="gap-1.5 rounded-[10px]">
                <Plus className="h-3.5 w-3.5" />
                {creating ? "Saving..." : "Add schedule"}
              </Button>
            </div>
          </form>
        </section>

        <section className="surface-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                <th className="px-5 py-3.5 font-medium">Vehicle</th>
                <th className="px-5 py-3.5 font-medium">Asset</th>
                <th className="px-5 py-3.5 font-medium">Start (IST)</th>
                <th className="px-5 py-3.5 font-medium">End (IST)</th>
                <th className="px-5 py-3.5 font-medium">Window</th>
                <th className="px-5 py-3.5 font-medium">Status</th>
                <th className="px-5 py-3.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-xs text-muted-foreground">
                    Loading schedules...
                  </td>
                </tr>
              ) : schedules.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-sm text-muted-foreground">
                    No schedules configured yet.
                  </td>
                </tr>
              ) : (
                schedules.map((s) => (
                  <tr key={s.id} className="transition-colors duration-150 hover:bg-muted/40">
                    <td className="px-5 py-3.5 font-mono text-xs tabular-nums">
                      {s.bus_id ? busMap.get(s.bus_id) || s.bus_id.slice(0, 8) : "All"}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-foreground">
                      {s.media_id ? mediaMap.get(s.media_id) || s.media_id.slice(0, 8) : "-"}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs tabular-nums text-muted-foreground">
                      {formatIST(s.start_time)}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs tabular-nums text-muted-foreground">
                      {formatIST(s.end_time)}
                    </td>
                    <td className="px-5 py-3.5">
                      {s.is_overnight ? <StatusPill tone="warn" label="Overnight" /> : <span className="text-xs text-muted-foreground">Standard</span>}
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusPill tone={s.is_active ? "live" : "neutral"} label={s.is_active ? "Active" : "Paused"} />
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-3">
                        <Switch checked={Boolean(s.is_active)} onCheckedChange={(v) => toggleSchedule(s.id, v)} />
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 rounded-[10px] px-2.5 text-status-alert hover:border-status-alert/40 hover:bg-status-alert/10"
                          onClick={() => deleteSchedule(s.id)}
                          aria-label="Delete schedule"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      </div>
    </DashboardLayout>
  );
};

export default Schedules;
