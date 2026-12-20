import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { ThemeProvider } from "@/components/theme-provider";
import Index from "./pages/Index";
import Auth from "./pages/Auth";
import Dashboard from "./pages/Dashboard";
import FleetManagement from "./pages/FleetManagement";
import Media from "./pages/Media";
import News from "./pages/News";
import Schedules from "./pages/Schedules";
import GpsSimulator from "./pages/GpsSimulator";
import Onboarding from "./pages/Onboarding";
import Plans from "./pages/Plans";
import AuditLogs from "./pages/AuditLogs";
import NotFound from "./pages/NotFound";
import ManagerDashboard from "./pages/manager/ManagerDashboard";
import ManagerFleetManagement from "./pages/manager/ManagerFleetManagement";
import ManagerNews from "./pages/manager/ManagerNews";

const queryClient = new QueryClient();

const App = () => (
  <ThemeProvider>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Index />} />
            <Route path="/auth" element={<Auth />} />
            <Route path="/onboarding" element={<Onboarding />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/fleet" element={<FleetManagement />} />
            <Route path="/media" element={<Media />} />
            <Route path="/news" element={<News />} />
            <Route path="/schedules" element={<Schedules />} />
            <Route path="/simulator" element={<GpsSimulator />} />
            <Route path="/plans" element={<Plans />} />
            <Route path="/audit-logs" element={<AuditLogs />} />
            {/* Manager Console Routes */}
            <Route path="/manager/dashboard" element={<ManagerDashboard />} />
            <Route path="/manager/fleet" element={<ManagerFleetManagement />} />
            <Route path="/manager/news" element={<ManagerNews />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  </ThemeProvider>
);

export default App;
