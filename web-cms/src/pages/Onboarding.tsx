import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { BACKEND_URL } from "@/config/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ThemeToggle } from "@/components/theme-toggle";
import { useToast } from "@/hooks/use-toast";
import { Building2, Check, Loader2, LogOut } from "lucide-react";

const STARTER_LIMITS = [
  "3 paired displays",
  "5 media assets in library",
  "20 MB max per file upload",
  "100 MB total cloud storage",
  "10 active schedules",
];

const Onboarding = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (clean.length < 2) {
      toast({
        title: "Workspace name required",
        description: "Enter at least 2 characters for your organization name.",
        variant: "destructive",
      });
      return;
    }

    setSubmitting(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) {
        navigate("/auth");
        return;
      }

      const res = await fetch(`${BACKEND_URL}/api/orgs/bootstrap`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ name: clean }),
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({
          title: res.status === 429 ? "Rate limit reached" : "Could not create workspace",
          description: body?.message || body?.error || `HTTP ${res.status}`,
          variant: "destructive",
        });
        return;
      }

      toast({
        title: "Workspace ready",
        description: `${body?.org?.name || clean} started on the Starter plan.`,
      });
      navigate("/dashboard");
    } catch (err) {
      toast({
        title: "Network error",
        description: err instanceof Error ? err.message : "Failed to reach backend API.",
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    navigate("/auth");
  };

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="flex h-14 items-center justify-between border-b border-border bg-card px-5">
        <div className="flex items-center gap-2 font-display text-base font-bold tracking-tight">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-status-live" aria-hidden="true" />
          MargBoard
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <Button variant="ghost" size="sm" onClick={handleSignOut} className="gap-1.5 text-xs">
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </Button>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center p-4">
        <div className="surface-card w-full max-w-lg space-y-6 p-6 sm:p-8">
          <div className="space-y-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-border bg-secondary">
              <Building2 className="h-5 w-5 text-foreground" />
            </div>
            <h1 className="font-display text-2xl font-semibold tracking-tight">Create your workspace</h1>
            <p className="text-sm text-muted-foreground">
              Every workspace is isolated with its own fleet, displays, playlists, and audit log. New accounts start on the Starter plan.
            </p>
          </div>

          <form onSubmit={handleCreate} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="workspace-name">Organization / Fleet name</Label>
              <Input
                id="workspace-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Himalayan Express Transit"
                maxLength={80}
                required
                className="rounded-[10px]"
              />
            </div>

            <div className="rounded-[12px] border border-border bg-muted/40 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-foreground">Starter plan limits</span>
                <span className="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-[11px] font-medium">
                  Default
                </span>
              </div>
              <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {STARTER_LIMITS.map((item) => (
                  <li key={item} className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Check className="h-3.5 w-3.5 shrink-0 text-status-live" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <Button type="submit" className="w-full rounded-[10px]" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Creating workspace...
                </>
              ) : (
                "Create Workspace"
              )}
            </Button>
          </form>
        </div>
      </main>
    </div>
  );
};

export default Onboarding;
