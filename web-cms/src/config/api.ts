// Shared backend API URL resolver for the operator/manager frontend.
// Reads Vite build-time env VITE_BACKEND_URL; falls back to localhost only in dev mode.

function resolveBackendUrl(): string {
  const envUrl = (import.meta.env.VITE_BACKEND_URL || "").trim().replace(/\/+$/, "");
  if (envUrl) return envUrl;
  if (import.meta.env.DEV) return "http://localhost:4000";
  console.warn("[config] VITE_BACKEND_URL is not configured; falling back to window.location.origin");
  return typeof window !== "undefined" ? window.location.origin : "";
}

export const BACKEND_URL = resolveBackendUrl();
