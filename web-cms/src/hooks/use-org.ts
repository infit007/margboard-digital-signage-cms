import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { BACKEND_URL } from "@/config/api";

export interface PlanTier {
  id: "starter" | "growth" | "enterprise";
  name: string;
  tagline: string;
  max_screens: number | null;
  max_media_items: number | null;
  max_file_size_mb: number;
  storage_limit_mb: number;
  max_schedules: number | null;
  features: string[];
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  plan: "starter" | "growth" | "enterprise";
  max_screens: number | null;
  max_media_items: number | null;
  max_file_size_mb: number;
  storage_limit_mb: number;
  storage_used_bytes: number;
  max_schedules: number | null;
  subscription_status: string;
  created_at: string;
}

export interface OrgUsage {
  screens: number;
  buses: number;
  media_items: number;
  storage_used_bytes: number;
  storage_used_mb: number;
  schedules: number;
}

const DEFAULT_PLANS: PlanTier[] = [
  {
    id: "starter",
    name: "Starter",
    tagline: "Default workspace for small pilots and testing.",
    max_screens: 3,
    max_media_items: 5,
    max_file_size_mb: 20,
    storage_limit_mb: 100,
    max_schedules: 10,
    features: ["3 Displays", "5 Media Assets", "20 MB max file size", "100 MB Storage", "10 Schedules"],
  },
  {
    id: "growth",
    name: "Growth",
    tagline: "Expanded fleet limits for multi-route operations.",
    max_screens: 25,
    max_media_items: 50,
    max_file_size_mb: 50,
    storage_limit_mb: 2048,
    max_schedules: 50,
    features: ["25 Displays", "50 Media Assets", "50 MB max file size", "2 GB Storage", "50 Schedules"],
  },
  {
    id: "enterprise",
    name: "Enterprise",
    tagline: "Unlimited capacity with multi-depot role controls.",
    max_screens: null,
    max_media_items: null,
    max_file_size_mb: 250,
    storage_limit_mb: 51200,
    max_schedules: null,
    features: ["Unlimited Displays", "Unlimited Media Assets", "Custom File Size & Storage", "Multi-Depot Roles"],
  },
];

export function useOrg() {
  const [org, setOrg] = useState<Organization | null>(null);
  const [usage, setUsage] = useState<OrgUsage | null>(null);
  const [plans, setPlans] = useState<PlanTier[]>(DEFAULT_PLANS);
  const [needsWorkspace, setNeedsWorkspace] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) {
        setLoading(false);
        return;
      }

      const res = await fetch(`${BACKEND_URL}/api/orgs/current`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
        cache: "no-store",
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body?.message || body?.error || `HTTP ${res.status}`);
        setLoading(false);
        return;
      }

      const data = await res.json();
      setOrg(data.org || null);
      setUsage(data.usage || null);
      if (Array.isArray(data.plans) && data.plans.length > 0) {
        setPlans(data.plans);
      }
      setNeedsWorkspace(Boolean(data.needsWorkspace));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load workspace");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refetch();
  }, [refetch]);

  return { org, usage, plans, needsWorkspace, loading, error, refetch };
}
