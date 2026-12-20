import { useCallback, useEffect, useState } from "react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { supabase } from "@/integrations/supabase/client";
import { BACKEND_URL } from "@/config/api";
import { formatIST } from "@/lib/time";
import { Button } from "@/components/ui/button";
import { RefreshCw } from "lucide-react";

interface AuditEntry {
  id: string;
  actor_user_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

const AuditLogs = () => {
  const [logs, setLogs] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) {
        setLoading(false);
        return;
      }

      const res = await fetch(`${BACKEND_URL}/api/orgs/audit-logs?limit=100`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
        cache: "no-store",
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body?.message || body?.error || `HTTP ${res.status}`);
        return;
      }

      const data = await res.json();
      setLogs(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load audit log");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight">Activity Log</h1>
            <p className="text-sm text-muted-foreground">
              Workspace-scoped record of fleet, device pairing, media, and broadcast actions.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={load} className="gap-1.5 rounded-[10px]">
            <RefreshCw className={loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
            Refresh
          </Button>
        </div>

        {error && (
          <div className="rounded-[12px] border border-status-alert/30 bg-status-alert/10 px-4 py-3 text-xs text-status-alert">
            {error}
          </div>
        )}

        <div className="surface-card overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">Time (IST)</th>
                <th className="px-4 py-3 font-medium">Action</th>
                <th className="px-4 py-3 font-medium">Target</th>
                <th className="px-4 py-3 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading && logs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">
                    Loading activity...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">
                    No activity recorded yet.
                  </td>
                </tr>
              ) : (
                logs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-muted/30">
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono tabular-nums text-muted-foreground">
                      {formatIST(entry.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono font-medium text-foreground">
                      {entry.action}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-muted-foreground">
                      {entry.target_type || "-"}
                      {entry.target_id ? `:${entry.target_id.slice(0, 8)}` : ""}
                    </td>
                    <td className="max-w-md truncate px-4 py-2.5 font-mono text-muted-foreground">
                      {Object.keys(entry.metadata || {}).length > 0 ? JSON.stringify(entry.metadata) : "-"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </DashboardLayout>
  );
};

export default AuditLogs;
