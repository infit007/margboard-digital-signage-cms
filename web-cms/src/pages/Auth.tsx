import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ThemeToggle } from "@/components/theme-toggle";
import { toast } from "sonner";
import { ArrowLeft, ShieldCheck } from "lucide-react";

const Auth = () => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;

      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (user) {
        const { data: roles, error: roleError } = await supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", user.id)
          .in("role", ["admin", "manager"]);

        if (roleError) throw roleError;

        const hasAdminRole = roles?.some((r) => String(r.role) === "admin");
        const hasManagerRole = roles?.some((r) => String(r.role) === "manager");

        if (hasAdminRole) {
          toast.success("Signed in to MargBoard");
          navigate("/dashboard");
        } else if (hasManagerRole) {
          toast.success("Signed in to Manager Console");
          navigate("/manager/dashboard");
        } else {
          toast.info("Let's set up your Starter workspace.");
          navigate("/onboarding");
        }
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Failed to sign in";
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: fullName },
          emailRedirectTo: `${window.location.origin}/auth`,
        },
      });
      if (error) throw error;

      if (data.session) {
        toast.success("Account created. Create your Starter workspace to begin.");
        navigate("/onboarding");
        return;
      }

      toast.success("Account created. Verify your email, then sign in to launch your Starter workspace.");
      setPassword("");
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Failed to create account";
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-background p-4 text-foreground transition-colors duration-300">
      <div className="absolute left-4 top-4 sm:left-6 sm:top-6">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => navigate("/")}
          className="gap-1.5 rounded-[10px] text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to home
        </Button>
      </div>

      <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
        <ThemeToggle />
      </div>

      <div className="surface-card w-full max-w-md overflow-hidden">
        <div className="border-b border-border px-6 py-5 space-y-2">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-status-live" aria-hidden="true" />
            <span className="font-display text-lg font-bold tracking-tight">MargBoard</span>
          </div>
          <h1 className="font-display text-xl font-semibold text-foreground">Welcome to MargBoard</h1>
          <p className="text-xs text-muted-foreground">
            Sign in to your workspace or create an account to start on an isolated Starter plan immediately.
          </p>
        </div>

        <div className="p-6">
          <Tabs defaultValue="login" className="w-full">
            <TabsList className="mb-5 grid w-full grid-cols-2 rounded-[10px] bg-muted p-1">
              <TabsTrigger value="login" className="rounded-lg text-xs font-medium">
                Sign in
              </TabsTrigger>
              <TabsTrigger value="signup" className="rounded-lg text-xs font-medium">
                Create account
              </TabsTrigger>
            </TabsList>

            <TabsContent value="login">
              <form onSubmit={handleLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="login-email" className="text-xs font-medium text-muted-foreground">
                    Email
                  </Label>
                  <Input
                    id="login-email"
                    type="email"
                    placeholder="you@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    className="rounded-lg bg-background text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="login-password" className="text-xs font-medium text-muted-foreground">
                    Password
                  </Label>
                  <Input
                    id="login-password"
                    type="password"
                    placeholder="Enter password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="rounded-lg bg-background text-sm"
                  />
                </div>
                <Button type="submit" className="w-full rounded-[10px]" disabled={loading}>
                  {loading ? "Signing in..." : "Sign in"}
                </Button>
              </form>
            </TabsContent>

            <TabsContent value="signup">
              <form onSubmit={handleSignup} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="signup-name" className="text-xs font-medium text-muted-foreground">
                    Full name
                  </Label>
                  <Input
                    id="signup-name"
                    type="text"
                    placeholder="Your name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                    className="rounded-lg bg-background text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="signup-email" className="text-xs font-medium text-muted-foreground">
                    Email
                  </Label>
                  <Input
                    id="signup-email"
                    type="email"
                    placeholder="you@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    className="rounded-lg bg-background text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="signup-password" className="text-xs font-medium text-muted-foreground">
                    Password
                  </Label>
                  <Input
                    id="signup-password"
                    type="password"
                    placeholder="Minimum 6 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={6}
                    className="rounded-lg bg-background text-sm"
                  />
                </div>
                <Button type="submit" className="w-full rounded-[10px]" disabled={loading}>
                  {loading ? "Creating account..." : "Create Starter workspace"}
                </Button>
              </form>
            </TabsContent>
          </Tabs>

          <div className="mt-5 flex items-start gap-2 rounded-xl bg-muted/70 px-3.5 py-2.5 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-status-live" />
            <span>
              New accounts launch an isolated Starter workspace (3 displays, 5 media assets, 20 MB max file).
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Auth;
