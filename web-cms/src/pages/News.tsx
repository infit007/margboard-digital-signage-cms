import { useCallback, useEffect, useRef, useState } from "react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/ui/status-pill";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { BACKEND_URL } from "@/config/api";
import { formatIST } from "@/lib/time";
import { UTTARAKHAND_DEPOTS } from "@/lib/depots";
import { io, Socket } from "socket.io-client";
import { RefreshCw, Send, Upload } from "lucide-react";

interface NewsRow {
  id: string;
  title: string;
  content: string;
  priority: number;
  is_active: boolean;
  created_at: string;
}

interface BusSummary {
  id: string;
  bus_number: string;
  depo?: string | null;
}

interface MediaSummary {
  url: string;
  type: string;
  name?: string;
}

function getMediaKindLabel(item: MediaSummary): { label: string; tone: "live" | "warn" | "neutral" } {
  const url = (item.url || "").toLowerCase();
  if (/\.(mp4|webm|ogg|mov|avi|m4v)(\?.*)?$/.test(url)) {
    return { label: "Video", tone: "live" };
  }
  if (/\.(jpg|jpeg|png|gif|webp|svg)(\?.*)?$/.test(url)) {
    return { label: "Image", tone: "warn" };
  }
  if (item.type === "link") return { label: "Link", tone: "neutral" };
  return { label: "Media", tone: "neutral" };
}

const News = () => {
  const [message, setMessage] = useState("");
  const [priority, setPriority] = useState(1);
  const [isActive, setIsActive] = useState(true);
  const [items, setItems] = useState<NewsRow[]>([]);
  const [targetDepot, setTargetDepot] = useState("");
  const [targetBusNumber, setTargetBusNumber] = useState("");
  const [buses, setBuses] = useState<BusSummary[]>([]);
  const [selectedBusIds, setSelectedBusIds] = useState<string[]>([]);
  const [mediaItems, setMediaItems] = useState<MediaSummary[]>([]);
  const [selectedMediaIdx, setSelectedMediaIdx] = useState<number[]>([]);
  const [uploading, setUploading] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [loadingBusMedia, setLoadingBusMedia] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadNews = useCallback(async () => {
    const { data, error } = await supabase
      .from("news_feeds")
      .select("id, title, content, priority, is_active, created_at")
      .order("created_at", { ascending: false });
    if (error) {
      toast.error(error.message);
      return;
    }
    setItems((data as NewsRow[]) || []);
  }, []);

  const refreshMediaList = useCallback(async () => {
    try {
      const list = (await fetch(`${BACKEND_URL}/api/media/public`).then((r) => r.json())) as MediaSummary[];
      setMediaItems(Array.isArray(list) ? list : []);
    } catch {
      toast.error("Failed to refresh media list");
    }
  }, []);

  useEffect(() => {
    let active = true;
    loadNews();
    (async () => {
      try {
        const { data: sessionRes } = await supabase.auth.getSession();
        const token = sessionRes.session?.access_token;
        if (!active) return;
        socketRef.current = io(BACKEND_URL, {
          transports: ["websocket", "polling"],
          autoConnect: true,
          auth: token ? { token } : {},
        });
      } catch {
        // Handled when attempting push
      }
    })();

    fetch(`${BACKEND_URL}/api/buses/public`)
      .then((r) => r.json())
      .then((d) => { if (active && Array.isArray(d)) setBuses(d as BusSummary[]); })
      .catch(() => {});
    fetch(`${BACKEND_URL}/api/media/public`)
      .then((r) => r.json())
      .then((l) => { if (active) setMediaItems(Array.isArray(l) ? (l as MediaSummary[]) : []); })
      .catch(() => {});

    return () => {
      active = false;
      socketRef.current?.disconnect();
      socketRef.current = null;
    };
  }, [loadNews]);

  const createNews = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = message.trim();
    if (!text) return toast.error("Enter a ticker message first");
    try {
      const { data: sessionRes } = await supabase.auth.getSession();
      const token = sessionRes.session?.access_token;
      if (!token) throw new Error("Session expired — please sign in again");

      const resp = await fetch(`${BACKEND_URL}/api/news`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: text,
          content: text,
          priority,
          is_active: isActive,
          targets: {
            depots: targetDepot ? [targetDepot] : [],
            deviceIds: targetBusNumber.trim() ? [targetBusNumber.trim()] : [],
          },
        }),
      });
      const body = (await resp.json().catch(() => ({}))) as { error?: string };
      if (!resp.ok) throw new Error(body.error || `Failed to save news (${resp.status})`);

      toast.success("News saved");
      setMessage("");
      setPriority(1);
      setIsActive(true);
      loadNews();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to save news");
    }
  };

  const toggleActive = async (id: string, value: boolean) => {
    const { error } = await supabase.from("news_feeds").update({ is_active: value }).eq("id", id);
    if (error) return toast.error(error.message);
    loadNews();
  };

  const pushNow = async (row?: Partial<NewsRow>) => {
    const titleVal = (row?.title || message || "").trim();
    const contentVal = (row?.content || message || "").trim();
    if (!titleVal && !contentVal) return toast.error("Nothing to broadcast");

    try {
      const { data: sessionRes } = await supabase.auth.getSession();
      const token = sessionRes.session?.access_token;
      if (!token) throw new Error("Session expired — please sign in again");

      const targets = {
        deviceIds: targetBusNumber.trim() ? [targetBusNumber.trim()] : [],
        depots: targetDepot ? [targetDepot] : [],
      };

      const endpoint = row ? `${BACKEND_URL}/api/news/push` : `${BACKEND_URL}/api/news`;
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: titleVal,
          content: contentVal,
          priority,
          is_active: true,
          targets,
        }),
      });
      const body = (await resp.json().catch(() => ({}))) as { error?: string };
      if (!resp.ok) throw new Error(body.error || `Broadcast failed (${resp.status})`);

      if (!row) {
        setMessage("");
        loadNews();
      }
      toast.success("Broadcast sent to targeted displays");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Broadcast failed");
    }
  };

  const onUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const ext = file.name.split(".").pop() || "bin";
      const fileName = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const { error: uploadError } = await supabase.storage.from("media-files").upload(fileName, file);
      if (uploadError) throw uploadError;
      const { data: urlData } = supabase.storage.from("media-files").getPublicUrl(fileName);
      const { error: insertError } = await supabase.from("media_library").insert([
        { name: file.name, type: "file", url: urlData.publicUrl, file_size: file.size },
      ]);
      if (insertError) throw insertError;
      await refreshMediaList();
      toast.success("Added to media library");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const fetchBusStreamingMedia = async (busId: string) => {
    setLoadingBusMedia(true);
    try {
      const resp = await fetch(`${BACKEND_URL}/api/media/public/bus/${busId}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const busMedia = (await resp.json()) as MediaSummary[];
      const indices: number[] = [];
      for (const item of busMedia) {
        const idx = mediaItems.findIndex((m) => m.url === item.url && m.type === item.type);
        if (idx !== -1) indices.push(idx);
      }
      setSelectedMediaIdx(indices);
      toast.info(indices.length ? `Pre-selected ${indices.length} active item(s)` : "No media assigned to this bus");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to inspect bus playlist");
    } finally {
      setLoadingBusMedia(false);
    }
  };

  const assignMedia = async () => {
    if (!selectedBusIds.length) return toast.error("Select at least one bus");
    const chosen = selectedMediaIdx.map((i) => mediaItems[i]).filter(Boolean);
    if (!chosen.length) return toast.error("Select at least one media asset");

    setAssigning(true);
    try {
      const { data: sessionRes } = await supabase.auth.getSession();
      const token = sessionRes.session?.access_token;
      if (!token) throw new Error("Session expired — please sign in again");

      const resp = await fetch(`${BACKEND_URL}/api/media/assign`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ busIds: selectedBusIds, items: chosen }),
      });
      const body = (await resp.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!resp.ok) throw new Error(body.error || `Assign failed (${resp.status})`);
      toast.success(body.message || `Playlist updated for ${selectedBusIds.length} vehicle(s)`);

      fetch(`${BACKEND_URL}/api/media/notify-purge`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ busIds: selectedBusIds }),
      }).catch(() => {});
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to assign media");
    } finally {
      setAssigning(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div>
          <h1 className="font-display text-2xl font-bold text-foreground">Push News & Media</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Send ticker notices and update playlists on selected bus screens.
          </p>
        </div>

        {/* Ticker Composer */}
        <section className="surface-card overflow-hidden">
          <div className="border-b border-border px-5 py-4">
            <h2 className="font-display text-base font-semibold">Broadcast ticker notice</h2>
          </div>
          <form onSubmit={createNews} className="grid gap-4 p-5 md:grid-cols-12">
            <div className="md:col-span-5 space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Message</Label>
              <Input
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Ticker announcement text..."
                className="rounded-lg bg-background"
              />
            </div>
            <div className="md:col-span-3 space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Target depot</Label>
              <Select value={targetDepot || "__ALL__"} onValueChange={(v) => setTargetDepot(v === "__ALL__" ? "" : v)}>
                <SelectTrigger className="rounded-lg bg-background text-xs"><SelectValue placeholder="All depots" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__ALL__">All depots</SelectItem>
                  {UTTARAKHAND_DEPOTS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="md:col-span-2 space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Bus number</Label>
              <Input
                value={targetBusNumber}
                onChange={(e) => setTargetBusNumber(e.target.value)}
                placeholder="Optional"
                className="rounded-lg bg-background font-mono text-xs"
              />
            </div>
            <div className="md:col-span-2 space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Priority</Label>
              <Input
                type="number"
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value) || 1)}
                className="rounded-lg bg-background font-mono text-xs tabular-nums"
              />
            </div>
            <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <Switch checked={isActive} onCheckedChange={setIsActive} />
                <span className="text-xs text-muted-foreground">Active immediately</span>
              </div>
              <div className="flex items-center gap-2">
                <Button type="submit" variant="outline" size="sm" className="rounded-[10px]">Save only</Button>
                <Button type="button" size="sm" className="gap-1.5 rounded-[10px]" onClick={() => pushNow()}>
                  <Send className="h-3.5 w-3.5" />
                  Save & broadcast
                </Button>
              </div>
            </div>
          </form>
        </section>

        {/* Playlist Assignment */}
        <section className="surface-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
            <h2 className="font-display text-base font-semibold">Assign playlist to vehicles</h2>
            <Button variant="outline" size="sm" className="gap-1.5 rounded-[10px] text-xs" onClick={refreshMediaList}>
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh library
            </Button>
          </div>
          <div className="grid gap-6 p-5 md:grid-cols-3">
            <div className="space-y-2 min-w-0">
              <Label className="text-xs font-medium text-muted-foreground">Target vehicles</Label>
              <div className="max-h-56 overflow-y-auto divide-y divide-border rounded-xl border border-border bg-background">
                {buses
                  .filter((b) => !targetDepot || b.depo === targetDepot)
                  .map((b) => (
                    <div key={b.id} className="flex items-center gap-2.5 px-3 py-2 text-xs">
                      <input
                        type="checkbox"
                        className="rounded"
                        checked={selectedBusIds.includes(b.id)}
                        onChange={() =>
                          setSelectedBusIds((prev) =>
                            prev.includes(b.id) ? prev.filter((x) => x !== b.id) : [...prev, b.id]
                          )
                        }
                      />
                      <button
                        type="button"
                        disabled={loadingBusMedia}
                        onClick={() => fetchBusStreamingMedia(b.id)}
                        className="font-mono font-medium text-foreground hover:underline text-left"
                      >
                        {b.bus_number}
                      </button>
                      <span className="ml-auto truncate text-muted-foreground">{b.depo || ""}</span>
                    </div>
                  ))}
              </div>
            </div>

            <div className="space-y-2 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-medium text-muted-foreground">Playlist assets</Label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/*,image/*"
                  onChange={onUploadFile}
                  disabled={uploading}
                  className="sr-only"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="h-7 gap-1.5 rounded-lg px-2.5 text-xs"
                >
                  <Upload className="h-3 w-3" />
                  {uploading ? "Uploading..." : "Upload"}
                </Button>
              </div>
              <div className="max-h-56 overflow-y-auto divide-y divide-border rounded-xl border border-border bg-background">
                {mediaItems.length === 0 ? (
                  <div className="p-3 text-xs text-muted-foreground">No media available.</div>
                ) : (
                  mediaItems.map((m, idx) => {
                    const kind = getMediaKindLabel(m);
                    return (
                      <label key={`${m.url}-${idx}`} className="flex items-center gap-2.5 px-3 py-2 text-xs cursor-pointer transition-colors hover:bg-muted/40">
                        <input
                          type="checkbox"
                          className="rounded"
                          checked={selectedMediaIdx.includes(idx)}
                          onChange={() =>
                            setSelectedMediaIdx((prev) =>
                              prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]
                            )
                          }
                        />
                        <span className="truncate text-foreground">{m.name || "Media"}</span>
                        <StatusPill tone={kind.tone} label={kind.label} className="ml-auto px-1.5 py-0 text-[11px]" />
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            <div className="flex flex-col justify-between space-y-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-muted-foreground">Deploy playlist</Label>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Updates selected bus screens safely with zero downtime.
                </p>
              </div>
              <Button onClick={assignMedia} disabled={assigning} className="w-full rounded-[10px]">
                {assigning ? "Deploying..." : `Deploy to ${selectedBusIds.length || 0} vehicle(s)`}
              </Button>
            </div>
          </div>
        </section>

        {/* Ticker Queue Table */}
        <section className="surface-card overflow-x-auto">
          <div className="border-b border-border px-5 py-4">
            <h2 className="font-display text-base font-semibold">Ticker queue ({items.length})</h2>
          </div>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                <th className="px-5 py-3 font-medium">Message</th>
                <th className="px-5 py-3 font-medium">Priority</th>
                <th className="px-5 py-3 font-medium">Created (IST)</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-muted-foreground">
                    No news ticker items yet.
                  </td>
                </tr>
              ) : (
                items.map((n) => (
                  <tr key={n.id} className="transition-colors duration-150 hover:bg-muted/40">
                    <td className="px-5 py-3.5 font-medium text-foreground">{n.title || n.content || "Untitled"}</td>
                    <td className="px-5 py-3.5 font-mono text-xs tabular-nums text-muted-foreground">{n.priority}</td>
                    <td className="px-5 py-3.5 font-mono text-xs tabular-nums text-muted-foreground">
                      {formatIST(n.created_at)}
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusPill tone={n.is_active ? "live" : "neutral"} label={n.is_active ? "Active" : "Paused"} />
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-3">
                        <Switch checked={n.is_active} onCheckedChange={(v) => toggleActive(n.id, v)} />
                        <Button size="sm" variant="outline" className="h-8 rounded-[10px] text-xs gap-1.5" onClick={() => pushNow(n)}>
                          <Send className="h-3 w-3" />
                          Push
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

export default News;
