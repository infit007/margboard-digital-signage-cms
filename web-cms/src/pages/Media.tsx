import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { BACKEND_URL } from "@/config/api";
import { formatIST } from "@/lib/time";
import { useOrg } from "@/hooks/use-org";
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
import { StatusPill } from "@/components/ui/status-pill";
import { ExternalLink, FileVideo, Image as ImageIcon, Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";

interface MediaItem {
  id: string;
  name: string;
  type: "file" | "link" | string;
  url: string;
  bus_id?: string | null;
  bus_number?: string | null;
  created_at: string;
  file_size?: number | null;
}

interface BusOption {
  id: string;
  bus_number: string;
  route_name: string;
}

function formatFileSize(bytes: number): string {
  if (!bytes) return "—";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

function isImageUrl(url: string): boolean {
  return /\.(jpg|jpeg|png|gif|webp)(\?.*)?$/i.test(url);
}

const Media = () => {
  const { org, usage, refetch: refetchOrg } = useOrg();
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [buses, setBuses] = useState<BusOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploading, setUploading] = useState(false);

  const [mediaName, setMediaName] = useState("");
  const [selectedBus, setSelectedBus] = useState("none");
  const [videoLink, setVideoLink] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchMediaItems = useCallback(async () => {
    try {
      setLoadError(null);
      const { data, error } = await supabase
        .from("media_library")
        .select("id, name, type, url, bus_id, created_at, file_size, buses(bus_number)")
        .order("created_at", { ascending: false });

      if (error) {
        if (error.code === "42P01") {
          setMediaItems([]);
          return;
        }
        throw error;
      }

      const raw = (data as unknown as Array<{
        id: string;
        name: string;
        type: string;
        url: string;
        bus_id?: string | null;
        created_at: string;
        file_size?: number | null;
        buses?: { bus_number?: string } | null;
      }>) || [];

      const byUrl = new Map<string, MediaItem>();
      for (const row of raw) {
        const item: MediaItem = {
          id: row.id,
          name: row.name,
          type: row.type,
          url: row.url,
          bus_id: row.bus_id,
          bus_number: row.buses?.bus_number || null,
          created_at: row.created_at,
          file_size: row.file_size,
        };
        const existing = byUrl.get(item.url);
        if (!existing || new Date(item.created_at).getTime() > new Date(existing.created_at).getTime()) {
          byUrl.set(item.url, item);
        }
      }
      setMediaItems(Array.from(byUrl.values()));
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : "Failed to load media library";
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchBuses = useCallback(async () => {
    const { data, error } = await supabase
      .from("buses")
      .select("id, bus_number, route_name")
      .order("bus_number");
    if (!error && data) setBuses(data);
  }, []);

  useEffect(() => {
    fetchMediaItems();
    fetchBuses();
  }, [fetchMediaItems, fetchBuses]);

  const resetForm = () => {
    setMediaName("");
    setSelectedBus("none");
    setVideoLink("");
    setSelectedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const maxFileMb = org?.max_file_size_mb ?? 20;
  const maxFileBytes = maxFileMb * 1024 * 1024;
  const maxMediaItems = org?.max_media_items ?? 5;
  const currentMediaCount = usage?.media_items ?? mediaItems.length;

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile && !videoLink.trim()) {
      toast.error("Select a file or provide a direct media URL");
      return;
    }

    if (maxMediaItems !== null && currentMediaCount >= maxMediaItems) {
      toast.error(`Media limit reached (${maxMediaItems} assets on your plan). Delete an asset or upgrade your plan.`);
      return;
    }

    if (selectedFile && selectedFile.size > maxFileBytes) {
      toast.error(`File exceeds the ${maxFileMb} MB limit (${formatFileSize(selectedFile.size)} selected).`);
      return;
    }

    setUploading(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) {
        toast.error("Session expired. Please sign in again.");
        return;
      }

      let mediaUrl = videoLink.trim();
      let mediaType: "file" | "link" = "link";
      let fileSize = 0;

      if (selectedFile) {
        const ext = selectedFile.name.split(".").pop() || "bin";
        const fileName = `${org?.id || "default"}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
        const { error: uploadError } = await supabase.storage
          .from("media-files")
          .upload(fileName, selectedFile);
        if (uploadError) throw uploadError;
        const { data: urlData } = supabase.storage.from("media-files").getPublicUrl(fileName);
        mediaUrl = urlData.publicUrl;
        mediaType = "file";
        fileSize = selectedFile.size;
      }

      const finalName = mediaName.trim() || (selectedFile ? selectedFile.name : "Media Link");
      const res = await fetch(`${BACKEND_URL}/api/media`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          name: finalName,
          type: mediaType,
          url: mediaUrl,
          bus_id: selectedBus === "none" ? null : selectedBus,
          size_bytes: fileSize,
        }),
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 413 || res.status === 403 || res.status === 429) {
          toast.error(body?.message || body?.error || `Request blocked (${res.status})`);
          return;
        }
        throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      }

      toast.success("Added to media library");
      setUploadOpen(false);
      resetForm();
      fetchMediaItems();
      refetchOrg();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Failed to upload media");
    } finally {
      setUploading(false);
    }
  };

  const deleteMedia = async (item: MediaItem) => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) {
        toast.error("Session expired. Please sign in again.");
        return;
      }

      const res = await fetch(`${BACKEND_URL}/api/media/${item.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      }

      toast.success("Media removed and quota freed");
      fetchMediaItems();
      refetchOrg();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Failed to delete media");
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-foreground">Media Library</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Videos and images ready for onboard bus screens.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="gap-1.5 rounded-[10px] text-xs" onClick={fetchMediaItems}>
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </Button>
            <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
              <DialogTrigger asChild>
                <Button size="sm" className="gap-1.5 rounded-[10px]">
                  <Plus className="h-4 w-4" />
                  Add asset
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-lg rounded-2xl bg-card border-border">
                <DialogHeader>
                  <DialogTitle className="font-display">Add media asset</DialogTitle>
                </DialogHeader>
                <form id="media-upload-form" onSubmit={handleUpload} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Asset name</Label>
                    <Input
                      value={mediaName}
                      onChange={(e) => setMediaName(e.target.value)}
                      placeholder="Optional, defaults to filename"
                      className="rounded-lg bg-background"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Assign to vehicle (optional)</Label>
                    <Select value={selectedBus} onValueChange={setSelectedBus}>
                      <SelectTrigger className="rounded-lg bg-background"><SelectValue placeholder="All / Unassigned" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">No specific vehicle</SelectItem>
                        {buses.map((b) => (
                          <SelectItem key={b.id} value={b.id}>
                            {b.bus_number} · {b.route_name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Upload video or image</Label>
                    <Input
                      ref={fileInputRef}
                      type="file"
                      accept="video/mp4,video/webm,video/quicktime,image/jpeg,image/png,image/webp,image/gif"
                      className="rounded-lg bg-background text-xs"
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        setSelectedFile(file);
                        if (file) setVideoLink("");
                      }}
                    />
                    <p className="text-xs text-muted-foreground">
                      Max {maxFileMb} MB per file · {currentMediaCount} / {maxMediaItems === null ? "Unlimited" : maxMediaItems} assets used.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium text-muted-foreground">Or direct media URL</Label>
                    <Input
                      value={videoLink}
                      onChange={(e) => {
                        setVideoLink(e.target.value);
                        if (e.target.value) {
                          setSelectedFile(null);
                          if (fileInputRef.current) fileInputRef.current.value = "";
                        }
                      }}
                      placeholder="https://..."
                      className="rounded-lg bg-background font-mono text-xs"
                    />
                  </div>
                </form>
                <DialogFooter>
                  <Button type="submit" form="media-upload-form" className="rounded-[10px]" disabled={uploading}>
                    {uploading ? "Uploading..." : "Save asset"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        {loadError && (
          <div className="rounded-xl border border-status-alert/25 bg-status-alert/10 px-4 py-3 text-sm text-status-alert">
            {loadError}
          </div>
        )}

        <div className="surface-card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                <th className="px-5 py-3.5 font-medium">Asset</th>
                <th className="px-5 py-3.5 font-medium">Type</th>
                <th className="px-5 py-3.5 font-medium">Assigned bus</th>
                <th className="px-5 py-3.5 font-medium">Size</th>
                <th className="px-5 py-3.5 font-medium">Uploaded (IST)</th>
                <th className="px-5 py-3.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-xs text-muted-foreground">
                    Loading media assets...
                  </td>
                </tr>
              ) : mediaItems.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center text-sm text-muted-foreground">
                    No media assets yet. Upload a video or image to build bus playlists.
                  </td>
                </tr>
              ) : (
                mediaItems.map((item) => {
                  const isImg = isImageUrl(item.url);
                  return (
                    <tr key={item.id} className="transition-colors duration-150 hover:bg-muted/40">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2.5">
                          {isImg ? (
                            <ImageIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
                          ) : (
                            <FileVideo className="h-4 w-4 shrink-0 text-muted-foreground" />
                          )}
                          <span className="font-medium text-foreground">{item.name}</span>
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <StatusPill tone="neutral" label={isImg ? "Image" : item.type === "link" ? "Link" : "Video"} />
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs tabular-nums text-muted-foreground">
                        {item.bus_number || "Library"}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs tabular-nums text-muted-foreground">
                        {item.file_size ? formatFileSize(item.file_size) : "-"}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs tabular-nums text-muted-foreground">
                        {formatIST(item.created_at)}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 gap-1.5 rounded-[10px] px-2.5 text-xs"
                            onClick={() => window.open(item.url, "_blank", "noopener,noreferrer")}
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Preview
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 rounded-[10px] px-2.5 text-xs text-status-alert hover:border-status-alert/40 hover:bg-status-alert/10"
                            onClick={() => deleteMedia(item)}
                            aria-label={`Delete ${item.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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
      </div>
    </DashboardLayout>
  );
};

export default Media;
