import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import type { Organization } from "@/hooks/use-org";
import { Button } from "@/components/ui/button";
import { X } from "lucide-react";

interface CmsTourProps {
  open: boolean;
  stepIndex: number;
  org: Organization | null;
  onStepChange: (nextIndex: number) => void;
  onClose: (markDone: boolean) => void;
  onHighlightPath: (path: string | null) => void;
}

export interface TourStep {
  title: string;
  body: string;
  navPath: string | null;
}

export function buildTourSteps(org: Organization | null): TourStep[] {
  const planName = org?.plan ? org.plan.charAt(0).toUpperCase() + org.plan.slice(1) : "Starter";
  const maxScreens = org?.max_screens ?? 3;
  const maxMedia = org?.max_media_items ?? 5;
  const maxFileMb = org?.max_file_size_mb ?? 20;

  return [
    {
      title: `Welcome to ${org?.name || "MargBoard"}`,
      body: `Your workspace is on the ${planName} plan: ${maxScreens === null ? "Unlimited" : maxScreens} displays, ${maxMedia === null ? "Unlimited" : maxMedia} media assets, and ${maxFileMb} MB max per file. All data is strictly isolated to your organization.`,
      navPath: "/plans",
    },
    {
      title: "Live Telemetry Overview",
      body: "Monitor real backend latency, Supabase health, Socket.IO connectivity, and active display heartbeats from Overview. Healthy systems stay calm and quiet; degraded links surface warnings immediately.",
      navPath: "/dashboard",
    },
    {
      title: "Fleet & Pair Display",
      body: "Add buses or screens in Fleet, issue one-time pairing tokens for Signage Display PWAs, flip routes for return trips, and revoke lost displays immediately.",
      navPath: "/fleet",
    },
    {
      title: "Media Library",
      body: `Upload videos or images (up to ${maxFileMb} MB per file) to canonical Supabase Storage. Deleting an asset cleans up storage and frees your workspace quota right away.`,
      navPath: "/media",
    },
    {
      title: "Push News & Deploy Ads",
      body: "Broadcast targeted ticker announcements and deploy playlists atomically to one or many displays over room-scoped Socket.IO channels.",
      navPath: "/news",
    },
    {
      title: "GPS Simulator & Help Assistant",
      body: "Use the GPS Simulator to test live map tracking and room-scoped landmark announcements. Need a refresher later? Open the offline Help Assistant in the bottom-right corner anytime.",
      navPath: "/simulator",
    },
  ];
}

const CmsTour = ({ open, stepIndex, org, onStepChange, onClose, onHighlightPath }: CmsTourProps) => {
  const navigate = useNavigate();
  const steps = buildTourSteps(org);
  const current = steps[Math.min(Math.max(stepIndex, 0), steps.length - 1)];
  const isFirst = stepIndex <= 0;
  const isLast = stepIndex >= steps.length - 1;

  useEffect(() => {
    if (!open) {
      onHighlightPath(null);
      return;
    }
    onHighlightPath(current.navPath);
    return () => onHighlightPath(null);
  }, [open, current.navPath, onHighlightPath]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 p-4 backdrop-blur-[2px] sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Interactive CMS Tour"
    >
      <div className="surface-card w-full max-w-md space-y-4 p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {stepIndex + 1} / {steps.length}
            </span>
            <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">
              {current.title}
            </h2>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onClose(true)}
            className="h-8 w-8 rounded-[8px]"
            aria-label="Close tour"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <p className="text-sm leading-relaxed text-muted-foreground">{current.body}</p>

        {/* Progress dots */}
        <div className="flex items-center gap-1.5" aria-hidden="true">
          {steps.map((s, idx) => (
            <span
              key={s.title}
              className={
                idx === stepIndex
                  ? "h-1.5 w-6 rounded-full bg-status-live transition-all"
                  : "h-1.5 w-1.5 rounded-full bg-border"
              }
            />
          ))}
        </div>

        <div className="flex items-center justify-between pt-2">
          <Button variant="ghost" size="sm" onClick={() => onClose(true)} className="text-xs text-muted-foreground">
            Skip tour
          </Button>

          <div className="flex items-center gap-2">
            {!isFirst && (
              <Button variant="outline" size="sm" onClick={() => onStepChange(stepIndex - 1)} className="rounded-[8px]">
                Back
              </Button>
            )}
            {isLast ? (
              <Button
                size="sm"
                onClick={() => {
                  onClose(true);
                  navigate("/fleet");
                }}
                className="rounded-[8px]"
              >
                Finish & Open Fleet
              </Button>
            ) : (
              <Button size="sm" onClick={() => onStepChange(stepIndex + 1)} className="rounded-[8px]">
                Next
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default CmsTour;
