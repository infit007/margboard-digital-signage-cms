import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { BACKEND_URL } from "@/config/api";
import { formatISTClock } from "@/lib/time";
import { useOrg } from "@/hooks/use-org";
import CmsAssistant from "@/components/CmsAssistant";
import CmsTour from "@/components/CmsTour";
import { User } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { LayoutDashboard, Bus, Newspaper, LogOut, Menu, X } from "lucide-react";
import { cn } from "@/lib/utils";

interface ManagerLayoutProps {
  children: React.ReactNode;
}

const MENU_ITEMS = [
  { icon: LayoutDashboard, label: "Overview", path: "/manager/dashboard" },
  { icon: Bus, label: "Fleet View", path: "/manager/fleet" },
  { icon: Newspaper, label: "Push News & Media", path: "/manager/news" },
];

const ManagerLayout = ({ children }: ManagerLayoutProps) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { org, usage } = useOrg();
  const [user, setUser] = useState<User | null>(null);
  const [tourOpen, setTourOpen] = useState(false);
  const [tourStep, setTourStep] = useState(0);
  const [highlightPath, setHighlightPath] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [loading, setLoading] = useState(true);
  const [clock, setClock] = useState(() => formatISTClock(new Date()));
  const [apiOnline, setApiOnline] = useState<"checking" | "online" | "offline">("checking");

  useEffect(() => {
    let active = true;
    const checkUser = async () => {
      const {
        data: { user: currentUser },
      } = await supabase.auth.getUser();
      if (!currentUser) {
        navigate("/auth");
        return;
      }

      const { data: roles, error } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", currentUser.id)
        .in("role", ["manager", "admin"]);

      if (!active) return;
      if (error || !roles || roles.length === 0) {
        navigate("/auth");
        return;
      }

      setUser(currentUser);
      setLoading(false);
    };

    checkUser();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        navigate("/auth");
      } else if (session?.user) {
        setUser(session.user);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [navigate]);

  useEffect(() => {
    const id = window.setInterval(() => setClock(formatISTClock(new Date())), 15000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    let active = true;
    const ping = async () => {
      try {
        const res = await fetch(`${BACKEND_URL}/api/health`, { cache: "no-store" });
        if (active) setApiOnline(res.ok ? "online" : "offline");
      } catch {
        if (active) setApiOnline("offline");
      }
    };
    ping();
    const id = window.setInterval(ping, 30000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  const handleLogout = async () => {
    await supabase.auth.signOut();
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <div className="surface-card px-8 py-6 text-center space-y-2">
          <div className="flex items-center justify-center gap-2 font-display text-lg font-bold tracking-tight">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-status-live" aria-hidden="true" />
            MargBoard
          </div>
          <p className="text-xs text-muted-foreground">Verifying manager session...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground transition-colors duration-300">
      {/* Sidebar */}
      <aside
        className={cn(
          "fixed left-0 top-0 z-50 h-full w-64 border-r border-border bg-card transition-transform duration-200",
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex h-full flex-col">
          <div className="flex h-14 items-center justify-between px-5">
            <div className="flex items-center gap-2.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-status-live" aria-hidden="true" />
              <div className="leading-tight">
                <div className="font-display text-base font-bold tracking-tight text-foreground">
                  MargBoard
                </div>
                <div className="text-xs text-muted-foreground">Manager Console</div>
              </div>
            </div>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setSidebarOpen(false)}
              className="h-8 w-8 rounded-[10px] lg:hidden"
              aria-label="Close sidebar"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3" aria-label="Manager navigation">
            {MENU_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = location.pathname === item.path;
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => navigate(item.path)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-sm font-medium transition-colors duration-150",
                    isActive
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="border-t border-border p-3 space-y-2.5">
            <div className="px-2">
              <p className="truncate text-xs font-medium text-foreground">{user?.email}</p>
              <p className="text-xs text-muted-foreground">Manager</p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="w-full justify-start gap-2 rounded-[10px] text-xs hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
              onClick={handleLogout}
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </Button>
          </div>
        </div>
      </aside>

      <div className={cn("transition-[margin] duration-200", sidebarOpen ? "lg:ml-64" : "ml-0")}>
        <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-border bg-card/90 px-4 backdrop-blur-md lg:px-6">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setSidebarOpen((v) => !v)}
              className="h-8 w-8 rounded-[10px]"
              aria-label="Toggle sidebar"
            >
              <Menu className="h-4 w-4" />
            </Button>
            <span className="hidden sm:inline text-sm font-medium text-muted-foreground">
              Depot Operations
            </span>
          </div>

          <div className="flex items-center gap-3">
            {apiOnline === "offline" && (
              <span className="rounded-lg border border-status-alert/25 bg-status-alert/10 px-2.5 py-1 text-xs font-medium text-status-alert">
                API offline
              </span>
            )}
            <span className="font-mono text-xs font-medium tabular-nums text-foreground">
              {clock} <span className="text-muted-foreground">IST</span>
            </span>
            <ThemeToggle />
          </div>
        </header>

        <main className="mx-auto max-w-[1440px] p-4 sm:p-5 lg:p-6">{children}</main>
      </div>

      <CmsAssistant org={org} usage={usage} onReplayTour={() => { setTourStep(0); setTourOpen(true); }} />
      <CmsTour
        open={tourOpen}
        stepIndex={tourStep}
        org={org}
        onStepChange={setTourStep}
        onClose={(markDone) => {
          setTourOpen(false);
          setHighlightPath(null);
          if (markDone && user?.id) {
            try { window.localStorage.setItem(`margboard_tour_done_${user.id}`, "1"); } catch { /* ignore */ }
          }
        }}
        onHighlightPath={setHighlightPath}
      />
    </div>
  );
};

export default ManagerLayout;
