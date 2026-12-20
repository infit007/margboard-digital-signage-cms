import { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { Organization, OrgUsage } from "@/hooks/use-org";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ArrowRight, HelpCircle, PlayCircle, Send, X } from "lucide-react";
import { cn } from "@/lib/utils";

interface CmsAssistantProps {
  org: Organization | null;
  usage: OrgUsage | null;
  onReplayTour?: () => void;
}

interface AssistantAction {
  label: string;
  path: string;
}

interface ChatMessage {
  id: string;
  role: "assistant" | "user";
  text: string;
  action?: AssistantAction;
}

interface KnowledgeEntry {
  id: string;
  keywords: string[];
  weight?: number;
  reply: (ctx: { org: Organization | null; usage: OrgUsage | null; path: string }) => {
    text: string;
    action?: AssistantAction;
  };
}

const QUICK_QUESTIONS = [
  "How do I pair a display?",
  "What are my media limits?",
  "How do I push news?",
  "How does return-trip flip work?",
];

const KNOWLEDGE_BASE: KnowledgeEntry[] = [
  {
    id: "pair",
    keywords: ["pair", "display", "tv", "screen", "token", "connect", "device", "revoke"],
    reply: ({ org, usage }) => {
      const limit = org?.max_screens ?? 3;
      const used = usage?.screens ?? 0;
      return {
        text: `Open Fleet, pick a vehicle row, and click Pair TV to generate a one-time pairing token. Paste that token on your Signage Display setup screen. Your workspace is using ${used} of ${limit === null ? "Unlimited" : limit} display slots. You can revoke any lost screen from Fleet to free a slot immediately.`,
        action: { label: "Open Fleet", path: "/fleet" },
      };
    },
  },
  {
    id: "media_limits",
    keywords: ["media", "upload", "limit", "quota", "mb", "size", "video", "image", "storage", "file", "20", "asset"],
    reply: ({ org, usage }) => {
      const maxFile = org?.max_file_size_mb ?? 20;
      const maxItems = org?.max_media_items ?? 5;
      const maxStorage = org?.storage_limit_mb ?? 100;
      const usedItems = usage?.media_items ?? 0;
      const usedMb = usage?.storage_used_mb ?? 0;
      return {
        text: `Your ${org?.name || "workspace"} (${org?.plan || "starter"}) allows up to ${maxFile} MB per file, ${maxItems === null ? "Unlimited" : maxItems} media assets (${usedItems} used), and ${maxStorage} MB total storage (${usedMb} MB used). Files over ${maxFile} MB are blocked on both the CMS and backend API.`,
        action: { label: "Upload Media", path: "/media" },
      };
    },
  },
  {
    id: "playlist",
    keywords: ["playlist", "assign", "deploy", "ad", "ads", "push ads", "loop"],
    reply: () => ({
      text: "Go to Push News & Media to select one or more displays and assign your media playlist atomically. Displays receive updates over room-scoped Socket.IO events and cache assets offline for seamless looping.",
      action: { label: "Push News & Media", path: "/news" },
    }),
  },
  {
    id: "news",
    keywords: ["news", "ticker", "broadcast", "announcement", "notice", "message"],
    reply: () => ({
      text: "In Push News & Media, write a headline/notice, optionally target specific depots or buses, and click Save & Broadcast. Ticker updates are delivered immediately to matching org-scoped display rooms.",
      action: { label: "Open News", path: "/news" },
    }),
  },
  {
    id: "simulator",
    keywords: ["gps", "sim", "simulator", "test", "map", "landmark", "tts", "voice"],
    reply: () => ({
      text: "Use the GPS Simulator to stream test coordinates along a route. Watch the live map marker rotate on your paired display and trigger room-scoped landmark announcements without driving a vehicle.",
      action: { label: "Open GPS Simulator", path: "/simulator" },
    }),
  },
  {
    id: "flip",
    keywords: ["flip", "return", "turnaround", "reverse", "coming back", "route"],
    reply: () => ({
      text: "Routes flip atomically via the flip_route_for_bus RPC, swapping start/end terminals and reversing midpoint order. You can trigger it manually in Fleet or let the display auto-flip after departing and dwelling at the destination terminal.",
      action: { label: "Open Fleet", path: "/fleet" },
    }),
  },
  {
    id: "offline",
    keywords: ["offline", "cache", "service worker", "disconnect", "reconnect", "sync"],
    reply: () => ({
      text: "Signage displays cache last valid route data, midpoints, and media playlists in localStorage and Workbox caches (api-v2 capped at 60 entries). If the network drops, displays keep looping safely and show a subtle Reconnecting indicator.",
    }),
  },
  {
    id: "plans",
    keywords: ["plan", "tier", "starter", "growth", "enterprise", "upgrade", "rate", "429", "audit", "log"],
    reply: ({ org }) => ({
      text: `Plans track capacity limits only: Starter (3 displays, 5 media, 20 MB max, 100 MB storage, 10 schedules), Growth (25 displays, 50 media, 50 MB max, 2 GB storage), and Enterprise (unlimited). Balanced per-user rate limits protect pushes (20/5m), uploads (15/10m), and pair/flip actions (15/5m). You are on ${org?.plan || "starter"}.`,
      action: { label: "View Plans & Quotas", path: "/plans" },
    }),
  },
  {
    id: "schedules",
    keywords: ["schedule", "overnight", "midnight", "time", "window", "ist"],
    reply: ({ org, usage }) => ({
      text: `Schedules use UTC timestamps displayed in IST (Asia/Kolkata) and support explicit overnight flags for windows crossing midnight. Used: ${usage?.schedules ?? 0} of ${org?.max_schedules ?? 10}.`,
      action: { label: "Open Schedules", path: "/schedules" },
    }),
  },
];

function matchIntent(input: string, ctx: { org: Organization | null; usage: OrgUsage | null; path: string }) {
  const q = input.toLowerCase().trim();
  let best: KnowledgeEntry | null = null;
  let bestScore = 0;

  for (const entry of KNOWLEDGE_BASE) {
    let score = 0;
    for (const kw of entry.keywords) {
      if (q.includes(kw)) {
        score += kw.includes(" ") ? 3 : kw.length >= 5 ? 2 : 1;
      }
    }
    score *= entry.weight ?? 1;
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }

  if (best && bestScore > 0) {
    return best.reply(ctx);
  }

  return {
    text: `I work offline inside MargBoard with zero external API keys. You are currently on ${ctx.path}. Ask me about pairing displays, 20 MB / 5-asset media limits, pushing news, GPS testing, return-trip flips, or workspace plans.`,
    action: { label: "View Plans & Quotas", path: "/plans" },
  };
}

const CmsAssistant = ({ org, usage, onReplayTour }: CmsAssistantProps) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");

  const initialMessage = useMemo<ChatMessage>(
    () => ({
      id: "welcome",
      role: "assistant",
      text: `Hi! I'm your built-in MargBoard guide (offline, no API key). Your ${org?.plan || "starter"} workspace allows ${org?.max_screens ?? 3} displays, ${org?.max_media_items ?? 5} media assets, and ${org?.max_file_size_mb ?? 20} MB max per file.`,
    }),
    [org?.plan, org?.max_screens, org?.max_media_items, org?.max_file_size_mb]
  );

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const thread = messages.length === 0 ? [initialMessage] : messages;

  const ask = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const reply = matchIntent(clean, { org, usage, path: location.pathname });
    const base = messages.length === 0 ? [initialMessage] : messages;
    setMessages([
      ...base,
      { id: `u-${Date.now()}`, role: "user", text: clean },
      { id: `a-${Date.now() + 1}`, role: "assistant", text: reply.text, action: reply.action },
    ]);
    setInput("");
  };

  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col items-end gap-2">
      {open && (
        <div className="surface-card flex h-[440px] w-[340px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden shadow-xl">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div>
              <div className="font-display text-sm font-semibold">Help Assistant</div>
              <div className="text-[11px] text-muted-foreground">Built-in guide · Offline</div>
            </div>
            <div className="flex items-center gap-1">
              {onReplayTour && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setOpen(false);
                    onReplayTour();
                  }}
                  className="h-7 gap-1 px-2 text-xs"
                >
                  <PlayCircle className="h-3.5 w-3.5" />
                  Tour
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setOpen(false)}
                className="h-7 w-7 rounded-[8px]"
                aria-label="Close assistant"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
            {thread.map((msg) => (
              <div
                key={msg.id}
                className={cn(
                  "rounded-[10px] px-3 py-2 text-xs leading-relaxed",
                  msg.role === "user"
                    ? "ml-8 bg-primary text-primary-foreground"
                    : "mr-4 border border-border bg-muted/50 text-foreground"
                )}
              >
                <p>{msg.text}</p>
                {msg.action && (
                  <button
                    type="button"
                    onClick={() => {
                      navigate(msg.action!.path);
                      setOpen(false);
                    }}
                    className="mt-2 inline-flex items-center gap-1 font-medium text-status-live hover:underline"
                  >
                    {msg.action.label}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5 border-t border-border px-3 py-2">
            {QUICK_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => ask(q)}
                className="rounded-md border border-border bg-background px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {q}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
            className="flex items-center gap-2 border-t border-border p-2.5"
          >
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about pairing, limits, flips..."
              className="h-8 rounded-[8px] text-xs"
            />
            <Button type="submit" size="icon" className="h-8 w-8 shrink-0 rounded-[8px]" aria-label="Send question">
              <Send className="h-3.5 w-3.5" />
            </Button>
          </form>
        </div>
      )}

      <Button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="h-11 gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground shadow-lg hover:bg-secondary"
        variant="outline"
      >
        <HelpCircle className="h-4 w-4 text-status-live" />
        Help
      </Button>
    </div>
  );
};

export default CmsAssistant;
