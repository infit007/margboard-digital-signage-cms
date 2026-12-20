import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { ArrowRight, Bus, CalendarClock, FileVideo, Radio } from "lucide-react";

const CAPABILITIES = [
  {
    icon: Bus,
    title: "Fleet & return trips",
    detail: "Track live vehicle locations, terminal turnarounds, stops, and depot assignments.",
  },
  {
    icon: FileVideo,
    title: "Media library",
    detail: "Upload videos and images and deploy playlists across bus screens with zero downtime.",
  },
  {
    icon: Radio,
    title: "Real-time announcements",
    detail: "Send targeted ticker updates to specific vehicles or depots instantly.",
  },
  {
    icon: CalendarClock,
    title: "Playback schedules",
    detail: "Schedule time-windowed playlists with overnight support.",
  },
];

const Index = () => {
  const navigate = useNavigate();

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground transition-colors duration-300">
      <header className="border-b border-border bg-card/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-2.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-status-live" aria-hidden="true" />
            <span className="font-display text-lg font-bold tracking-tight">MargBoard</span>
            <span className="hidden sm:inline border-l border-border pl-2.5 text-xs text-muted-foreground">
              Control Center
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <ThemeToggle />
            <Button size="sm" onClick={() => navigate("/auth")} className="gap-1.5 rounded-[10px]">
              Sign in
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-16 lg:py-24">
        <div className="max-w-3xl space-y-6">
          <h1 className="font-display text-4xl font-bold leading-[1.06] tracking-tight text-foreground sm:text-6xl">
            Fleet operations and on-bus signage, unified.
          </h1>

          <p className="max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
            Operate live vehicle tracking, return-trip routing, multilingual stop announcements,
            paired bus screens, and scheduled playlists from one calm console.
          </p>

          <div className="flex flex-wrap gap-3 pt-2">
            <Button size="lg" onClick={() => navigate("/auth")} className="gap-2 rounded-[10px]">
              Open Admin Console
              <ArrowRight className="h-4 w-4" />
            </Button>
            <Button
              size="lg"
              variant="outline"
              onClick={() => navigate("/auth")}
              className="rounded-[10px]"
            >
              Manager Console
            </Button>
          </div>
        </div>

        <section className="mt-16 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {CAPABILITIES.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.title} className="surface-card space-y-3 p-6">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] bg-secondary text-foreground">
                  <Icon className="h-4 w-4" />
                </span>
                <h2 className="font-display text-base font-semibold text-foreground">{item.title}</h2>
                <p className="text-sm leading-relaxed text-muted-foreground">{item.detail}</p>
              </div>
            );
          })}
        </section>
      </main>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex h-12 max-w-6xl items-center justify-between px-6 text-xs text-muted-foreground">
          <span>MargBoard Operations</span>
          <span className="font-mono tabular-nums">IST (UTC+5:30)</span>
        </div>
      </footer>
    </div>
  );
};

export default Index;
