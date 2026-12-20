import { useState } from "react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { useOrg } from "@/hooks/use-org";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Check, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

function percentOf(used: number, limit: number | null): number {
  if (limit === null || limit <= 0) return 0;
  return Math.min(100, Math.round((used / limit) * 100));
}

function formatLimit(limit: number | null, unit = ""): string {
  if (limit === null) return "Unlimited";
  return unit ? `${limit} ${unit}` : String(limit);
}

const Plans = () => {
  const { org, usage, plans, loading, error, refetch } = useOrg();
  const [selectedPlanName, setSelectedPlanName] = useState<string | null>(null);

  const currentPlan = org?.plan || "starter";
  const maxScreens = org?.max_screens ?? 3;
  const maxMedia = org?.max_media_items ?? 5;
  const maxFileMb = org?.max_file_size_mb ?? 20;
  const storageLimitMb = org?.storage_limit_mb ?? 100;
  const maxSchedules = org?.max_schedules ?? 10;

  const screensUsed = usage?.screens ?? 0;
  const mediaUsed = usage?.media_items ?? 0;
  const storageUsedMb = usage?.storage_used_mb ?? 0;
  const schedulesUsed = usage?.schedules ?? 0;

  const meters = [
    {
      label: "Displays",
      value: `${screensUsed} / ${formatLimit(maxScreens)}`,
      pct: percentOf(screensUsed, maxScreens),
    },
    {
      label: "Media Assets",
      value: `${mediaUsed} / ${formatLimit(maxMedia)}`,
      pct: percentOf(mediaUsed, maxMedia),
    },
    {
      label: "Storage",
      value: `${storageUsedMb} MB / ${storageLimitMb} MB`,
      pct: percentOf(storageUsedMb, storageLimitMb),
    },
    {
      label: "Schedules",
      value: `${schedulesUsed} / ${formatLimit(maxSchedules)}`,
      pct: percentOf(schedulesUsed, maxSchedules),
    },
  ];

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight">Plans & Quotas</h1>
            <p className="text-sm text-muted-foreground">
              {org
                ? `${org.name} is on the ${currentPlan.charAt(0).toUpperCase() + currentPlan.slice(1)} plan.`
                : "Workspace resource limits and live usage."}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={refetch} className="gap-1.5 rounded-[10px]">
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            Refresh usage
          </Button>
        </div>

        {error && (
          <div className="rounded-[12px] border border-status-warn/30 bg-status-warn/10 px-4 py-3 text-xs text-status-warn">
            {error}
          </div>
        )}

        {/* Live Usage Meters */}
        <section className="surface-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold">Live Workspace Usage</h2>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              Max file size: {maxFileMb} MB
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {meters.map((m) => (
              <div key={m.label} className="rounded-[12px] border border-border bg-muted/30 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">{m.label}</span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-foreground">{m.value}</span>
                </div>
                <Progress value={m.pct} className="h-2" />
              </div>
            ))}
          </div>
        </section>

        {/* Plan Comparison Cards (Limits Only — No Prices) */}
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {plans.map((tier) => {
            const isCurrent = tier.id === currentPlan;
            return (
              <div
                key={tier.id}
                className={cn(
                  "surface-card flex flex-col justify-between p-5 space-y-5",
                  isCurrent && "ring-1 ring-status-live/50"
                )}
              >
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display text-lg font-semibold">{tier.name}</h3>
                      {isCurrent && (
                        <span className="rounded-md bg-status-live/15 px-2 py-0.5 text-xs font-medium text-status-live">
                          Current plan
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">{tier.tagline}</p>
                  </div>

                  <ul className="space-y-2">
                    {tier.features.map((feat) => (
                      <li key={feat} className="flex items-center gap-2 text-sm text-foreground">
                        <Check className="h-4 w-4 shrink-0 text-status-live" />
                        <span className="tabular-nums">{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="pt-2">
                  {isCurrent ? (
                    <Button variant="outline" size="sm" className="w-full rounded-[10px]" disabled>
                      Active on this workspace
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full rounded-[10px]"
                      onClick={() => setSelectedPlanName(tier.name)}
                    >
                      Switch to {tier.name}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      </div>

      <Dialog open={selectedPlanName !== null} onOpenChange={(open) => !open && setSelectedPlanName(null)}>
        <DialogContent className="max-w-md rounded-2xl border-border bg-card">
          <DialogHeader>
            <DialogTitle className="font-display">Plan change: {selectedPlanName}</DialogTitle>
            <DialogDescription className="pt-1 text-sm leading-relaxed text-muted-foreground">
              This feature will be introduced later — self-serve plan changes and billing will be available in a future release.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button size="sm" className="rounded-[10px]" onClick={() => setSelectedPlanName(null)}>
              Got it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
};

export default Plans;
