import { useEffect } from "react";
import { useLocation, Link } from "react-router-dom";
import { Button } from "@/components/ui/button";

const NotFound = () => {
  const location = useLocation();

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="surface-card w-full max-w-md space-y-4 p-8">
        <div className="flex items-center gap-2 font-display text-sm font-bold text-muted-foreground">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-status-live" aria-hidden="true" />
          MargBoard
        </div>
        <h1 className="font-mono text-4xl font-bold tabular-nums text-foreground">404</h1>
        <p className="text-sm text-muted-foreground">
          Route <code className="font-mono text-foreground">{location.pathname}</code> does not exist.
        </p>
        <Button asChild variant="outline" size="sm" className="rounded-[10px]">
          <Link to="/">Return home</Link>
        </Button>
      </div>
    </div>
  );
};

export default NotFound;
