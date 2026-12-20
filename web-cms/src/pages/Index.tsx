import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ArrowRight,
  Check,
  HelpCircle,
  Lock,
  Monitor,
  RefreshCw,
  WifiOff,
} from "lucide-react";

const WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Create Workspace",
    detail: "Launch an isolated organization on the Starter plan in seconds with strict tenant-scoped data and audit logs.",
  },
  {
    step: "02",
    title: "Upload Ads & Routes",
    detail: "Manage videos, images, ticker updates, overnight schedules, and intermediate stops from one calm CMS.",
  },
  {
    step: "03",
    title: "Pair Any Screen",
    detail: "Issue a one-time pairing token for any bus TV, kiosk, or wall display and revoke access anytime.",
  },
];

const HIGHLIGHTS = [
  {
    icon: RefreshCw,
    title: "Return-trip auto-flip",
    detail: "Terminals swap and midpoint orders reverse atomically once a vehicle dwells at the destination.",
  },
  {
    icon: HelpCircle,
    title: "Zero-API-key assistant",
    detail: "Built-in offline CMS guide answers pairing, quota, and workflow questions using live workspace usage.",
  },
  {
    icon: WifiOff,
    title: "Offline-safe playback",
    detail: "Displays cache playlists and route geometry locally so screens stay informative through dead zones.",
  },
  {
    icon: Lock,
    title: "Tenant isolation",
    detail: "Every API call, Socket.IO room, and database row is scoped strictly by organization UUID.",
  },
];

const PLAN_CARDS = [
  {
    id: "starter",
    name: "Starter",
    tagline: "Default workspace for pilots and testing.",
    blurredPrice: "₹999 / mo",
    cta: "Start with Starter",
    features: [
      "3 Displays",
      "5 Media Assets",
      "20 MB max file size",
      "100 MB Storage",
      "10 Schedules",
    ],
  },
  {
    id: "growth",
    name: "Growth",
    tagline: "Expanded limits for multi-route fleets.",
    blurredPrice: "₹3,499 / mo",
    cta: "Upgrade to Growth",
    features: [
      "25 Displays",
      "50 Media Assets",
      "50 MB max file size",
      "2 GB Storage",
      "50 Schedules",
    ],
  },
  {
    id: "enterprise",
    name: "Enterprise",
    tagline: "Unlimited capacity with multi-depot roles.",
    blurredPrice: "Custom",
    cta: "Contact for Enterprise",
    features: [
      "Unlimited Displays",
      "Unlimited Media Assets",
      "Custom File Size & Storage",
      "Multi-Depot Roles",
    ],
  },
];

const PREVIEW_TABS = [
  {
    id: "night",
    label: "Passenger Display (Night)",
    src: "/previews/display-night.png",
    alt: "MargBoard onboard passenger display in Night mode with live video, dark route map, and stop progress",
    caption: "Onboard Passenger Display · Night Mode (18:00–05:59)",
    meta: "Auto Day/Night · Live GPS · Multilingual Alerts",
  },
  {
    id: "day",
    label: "Passenger Display (Day)",
    src: "/previews/display-day.png",
    alt: "MargBoard onboard passenger display in Day mode with live video, light route map, and stop progress",
    caption: "Onboard Passenger Display · Day Mode (06:00–17:59)",
    meta: "Auto Day/Night · Live GPS · Offline-Safe Loop",
  },
  {
    id: "overview",
    label: "CMS Overview",
    src: "/previews/cms-overview.png",
    alt: "MargBoard Operations CMS overview dashboard showing fleet health, telemetry, and media asset count",
    caption: "Operations CMS · Fleet Overview & Live Health",
    meta: "Real Telemetry · Stale GPS Badges · Tenant Isolated",
  },
  {
    id: "playlists",
    label: "Playlists & Ticker",
    src: "/previews/cms-push-news.png",
    alt: "MargBoard Push News and Media screen for assigning atomic playlists and broadcasting ticker alerts",
    caption: "Operations CMS · Push News & Media",
    meta: "Atomic Playlists · Targeted Ticker · Zero Downtime",
  },
] as const;

const Index = () => {
  const navigate = useNavigate();
  const [signedIn, setSignedIn] = useState(false);
  const [comingSoonPlan, setComingSoonPlan] = useState<string | null>(null);
  const [activePreview, setActivePreview] = useState<(typeof PREVIEW_TABS)[number]["id"]>("night");
  const currentPreview = PREVIEW_TABS.find((t) => t.id === activePreview) || PREVIEW_TABS[0];

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (active) setSignedIn(Boolean(data.session?.user));
    });
    return () => {
      active = false;
    };
  }, []);

  const primaryHref = signedIn ? "/dashboard" : "/auth";

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground transition-colors duration-300">
      {/* Top Navigation */}
      <header className="sticky top-0 z-40 border-b border-border bg-card/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-6">
            <a href="#top" className="flex items-center gap-2.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-status-live" aria-hidden="true" />
              <span className="font-display text-lg font-bold tracking-tight">MargBoard</span>
            </a>
            <nav className="hidden items-center gap-5 text-xs font-medium text-muted-foreground md:flex">
              <a href="#preview" className="transition-colors hover:text-foreground">Preview</a>
              <a href="#features" className="transition-colors hover:text-foreground">Features</a>
              <a href="#plans" className="transition-colors hover:text-foreground">Plans</a>
            </nav>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => navigate("/auth")}
              className="hidden rounded-[10px] text-xs sm:inline-flex"
            >
              Sign in
            </Button>
            <Button size="sm" onClick={() => navigate(primaryHref)} className="gap-1.5 rounded-[10px] text-xs">
              {signedIn ? "Open Dashboard" : "Get started"}
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </header>

      <main id="top" className="mx-auto w-full max-w-6xl flex-1 px-6">
        {/* Hero */}
        <section className="py-16 lg:py-24">
          <div className="max-w-3xl space-y-6">
            <h1 className="font-display text-4xl font-bold leading-[1.06] tracking-tight text-foreground sm:text-6xl">
              Fleet operations and on-bus signage, unified.
            </h1>

            <p className="max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
              Operate live GPS route maps, return-trip turnarounds, multilingual stop announcements,
              paired universal displays, and scheduled playlists from one calm digital signage CMS.
            </p>

            <div className="flex flex-wrap gap-3 pt-2">
              <Button size="lg" onClick={() => navigate(primaryHref)} className="gap-2 rounded-[10px]">
                {signedIn ? "Go to Control Center" : "Start with Starter"}
                <ArrowRight className="h-4 w-4" />
              </Button>
              <Button
                size="lg"
                variant="outline"
                onClick={() => navigate("/auth")}
                className="rounded-[10px]"
              >
                Control Center Sign in
              </Button>
            </div>
          </div>
        </section>

        {/* Interactive Product Showcase */}
        <section id="preview" className="scroll-mt-20 space-y-6 border-t border-border py-16">
          <div className="mx-auto max-w-5xl space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="space-y-1.5">
                <h2 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
                  Built for real screens and calm operators
                </h2>
                <p className="text-sm text-muted-foreground">
                  Explore live captures of the MargBoard passenger display and operations CMS.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                <Monitor className="h-3.5 w-3.5" />
                Live Product Captures
              </span>
            </div>

            {/* Segmented Tab Bar */}
            <div
              className="flex w-full gap-1 overflow-x-auto rounded-xl border border-border bg-muted/60 p-1"
              role="tablist"
              aria-label="Product preview tabs"
            >
              {PREVIEW_TABS.map((tab) => {
                const isActive = tab.id === activePreview;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActivePreview(tab.id)}
                    className={
                      isActive
                        ? "flex-1 whitespace-nowrap rounded-lg bg-card px-3.5 py-2 text-xs font-semibold text-foreground shadow-sm transition-all duration-200"
                        : "flex-1 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-medium text-muted-foreground transition-all duration-200 hover:text-foreground"
                    }
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Single Full-Width Uncropped Showcase Frame */}
            <figure className="overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-4 py-2.5 text-xs">
                <span className="font-medium text-foreground">{currentPreview.caption}</span>
                <span className="font-mono text-[11px] text-muted-foreground">{currentPreview.meta}</span>
              </div>
              <div className="relative w-full bg-background">
                <img
                  key={currentPreview.id}
                  src={currentPreview.src}
                  alt={currentPreview.alt}
                  className="block h-auto w-full animate-in fade-in duration-300"
                />
              </div>
            </figure>
          </div>
        </section>

        {/* How It Works & Capabilities */}
        <section id="features" className="scroll-mt-20 space-y-12 border-t border-border py-16">
          <div className="space-y-6">
            <h2 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              How it works
            </h2>
            <div className="grid gap-4 md:grid-cols-3">
              {WORKFLOW_STEPS.map((item) => (
                <div key={item.step} className="surface-card space-y-3 p-6">
                  <span className="font-mono text-xs font-semibold tabular-nums text-status-live">
                    {item.step}
                  </span>
                  <h3 className="font-display text-base font-semibold text-foreground">{item.title}</h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">{item.detail}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {HIGHLIGHTS.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="surface-card space-y-3 p-5">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] bg-secondary text-foreground">
                    <Icon className="h-4 w-4" />
                  </span>
                  <h3 className="font-display text-sm font-semibold text-foreground">{item.title}</h3>
                  <p className="text-xs leading-relaxed text-muted-foreground">{item.detail}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Plans & Limits (Blurred Prices) */}
        <section id="plans" className="scroll-mt-20 space-y-8 border-t border-border py-16">
          <div className="space-y-1.5">
            <h2 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              Simple workspace plans
            </h2>
            <p className="text-sm text-muted-foreground">
              Every new signup begins on an isolated Starter workspace with predictable resource caps.
            </p>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            {PLAN_CARDS.map((plan) => (
              <div key={plan.id} className="surface-card flex flex-col justify-between space-y-6 p-6">
                <div className="space-y-4">
                  <div className="space-y-1">
                    <h3 className="font-display text-lg font-semibold text-foreground">{plan.name}</h3>
                    <p className="text-xs text-muted-foreground">{plan.tagline}</p>
                  </div>

                  {/* Blurred placeholder price */}
                  <div className="flex items-baseline gap-2.5 border-y border-border py-3">
                    <span
                      className="select-none font-display text-2xl font-bold tabular-nums text-foreground blur-[6px]"
                      aria-hidden="true"
                    >
                      {plan.blurredPrice}
                    </span>
                    <span className="text-xs font-medium text-muted-foreground">Pricing coming soon</span>
                  </div>

                  <ul className="space-y-2">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-center gap-2 text-sm text-foreground">
                        <Check className="h-4 w-4 shrink-0 text-status-live" />
                        <span className="tabular-nums">{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {plan.id === "starter" ? (
                  <Button
                    size="sm"
                    className="w-full rounded-[10px]"
                    onClick={() => navigate(primaryHref)}
                  >
                    {plan.cta}
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full rounded-[10px]"
                    onClick={() => setComingSoonPlan(plan.name)}
                  >
                    {plan.cta}
                  </Button>
                )}
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex h-12 max-w-6xl items-center justify-between px-6 text-xs text-muted-foreground">
          <span>MargBoard Operations</span>
          <span className="font-mono tabular-nums">IST (UTC+5:30)</span>
        </div>
      </footer>

      <Dialog open={comingSoonPlan !== null} onOpenChange={(open) => !open && setComingSoonPlan(null)}>
        <DialogContent className="max-w-md rounded-2xl border-border bg-card">
          <DialogHeader>
            <DialogTitle className="font-display">{comingSoonPlan} plan</DialogTitle>
            <DialogDescription className="pt-1 text-sm leading-relaxed text-muted-foreground">
              This feature will be introduced later — plan upgrades and billing are coming soon.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button size="sm" className="rounded-[10px]" onClick={() => setComingSoonPlan(null)}>
              Got it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default Index;
