// Plan tiers (limits only — ZERO prices or currency symbols).
export const PLAN_TIERS = {
  starter: {
    id: 'starter',
    name: 'Starter',
    tagline: 'Default workspace for small pilots and testing.',
    max_screens: 3,
    max_media_items: 5,
    max_file_size_mb: 20,
    storage_limit_mb: 100,
    max_schedules: 10,
    features: [
      '3 Displays',
      '5 Media Assets',
      '20 MB max file size',
      '100 MB Storage',
      '10 Schedules',
    ],
  },
  growth: {
    id: 'growth',
    name: 'Growth',
    tagline: 'Expanded fleet limits for multi-route operations.',
    max_screens: 25,
    max_media_items: 50,
    max_file_size_mb: 50,
    storage_limit_mb: 2048,
    max_schedules: 50,
    features: [
      '25 Displays',
      '50 Media Assets',
      '50 MB max file size',
      '2 GB Storage',
      '50 Schedules',
    ],
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    tagline: 'Unlimited capacity with multi-depot role controls.',
    max_screens: null,
    max_media_items: null,
    max_file_size_mb: 250,
    storage_limit_mb: 51200,
    max_schedules: null,
    features: [
      'Unlimited Displays',
      'Unlimited Media Assets',
      'Custom File Size & Storage',
      'Multi-Depot Roles',
    ],
  },
};

export const PLAN_LIST = [PLAN_TIERS.starter, PLAN_TIERS.growth, PLAN_TIERS.enterprise];

export function getPlanConfig(planId) {
  return PLAN_TIERS[String(planId || '').toLowerCase()] || PLAN_TIERS.starter;
}

export function slugifyOrgName(name) {
  const base = String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || 'workspace';
}
