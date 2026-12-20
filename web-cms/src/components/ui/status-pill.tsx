import { cn } from "@/lib/utils";

export type StatusTone = "live" | "warn" | "alert" | "neutral";

interface StatusPillProps {
  tone: StatusTone;
  label: string;
  showDot?: boolean;
  className?: string;
}

const TONE_CLASSES: Record<StatusTone, string> = {
  live: "bg-status-live/10 text-status-live border-status-live/20",
  warn: "bg-status-warn/10 text-status-warn border-status-warn/25",
  alert: "bg-status-alert/10 text-status-alert border-status-alert/25",
  neutral: "bg-muted text-muted-foreground border-border",
};

const DOT_CLASSES: Record<StatusTone, string> = {
  live: "bg-status-live",
  warn: "bg-status-warn",
  alert: "bg-status-alert",
  neutral: "bg-muted-foreground",
};

export function StatusPill({ tone, label, showDot = false, className }: StatusPillProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-xs font-medium leading-5 tabular-nums whitespace-nowrap",
        TONE_CLASSES[tone],
        className
      )}
    >
      {showDot && (
        <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", DOT_CLASSES[tone])} aria-hidden="true" />
      )}
      {label}
    </span>
  );
}
