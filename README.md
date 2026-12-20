# MargBoard

**MargBoard** is an open-source **digital signage CMS**, **passenger information display system (PIDS)**, and fleet telemetry platform built for universal screens — transit buses, stations, TVs, and kiosks.

It combines a real-time **digital signage CMS** with live GPS route maps, multilingual stop announcements (Garhwali, Hindi, English), automated terminal turnaround ("return trip") route flipping, targeted ticker news, auto day/night display themes, and offline-capable ad/video playlists.

## Monorepo Structure

| Directory | App | Stack | Default Port |
|---|---|---|---|
| [`backend/`](backend/) | REST API, Socket.IO real-time hub, device pairing auth, SSRF-safe media proxy | Node.js (ESM), Express 4, Socket.IO 4, Supabase JS | `4000` |
| [`web-cms/`](web-cms/) | Admin & Manager digital signage CMS (fleet, telemetry, screen pairing, media, news, schedules, GPS QA simulator) | React 18, TypeScript, Vite 5, Tailwind CSS, shadcn/ui, Supabase JS | `8081` |
| [`signage-display/`](signage-display/) | Universal 24/7 passenger information display (PIDS) PWA for TVs, buses, kiosks, and wall screens | React 18, Webpack 5, Mapbox GL (OSM + OSRM), Turf, Workbox SW | `8082` |

---

## Key Features

- **Digital Signage CMS (`web-cms/`)**: Role-gated Admin & Manager portals with real telemetry (`GET /api/health` latency, Supabase status, Socket.IO state, device heartbeats), Light/Dark UI, media library backed by Supabase Storage, targeted ticker news, overnight-aware schedules, and one-time screen pairing tokens.
- **Universal Signage Display (`signage-display/`)**: 10-foot legible, zero-clutter PIDS display with seamless looping video/image playlists, automatic day/night theme switching (`06:00–17:59` Day / `18:00–05:59` Night, plus `?theme=day|night` override), live OSM route map, Vignelli-style stop progress, offline Workbox caching, and automatic `ErrorBoundary` recovery.
- **Real-Time Transit Backend (`backend/`)**: Supabase JWT + RBAC authentication, SHA-256 device pairing token auth, room-scoped Socket.IO events (`gps:position`, `announce:landmark`, `bus:flipped`, `news:broadcast`), atomic route-flip and media-replacement RPCs, CORS allowlisting, and DNS/IP-validated SSRF-safe media proxying.

---

## Prerequisites

- **Node.js** 18+ (20/22 LTS recommended)
- **npm** (or **bun** for `web-cms/` — `bun.lockb` is present, though `npm` is used in all verification/deploy scripts)
- A **Supabase** project with Auth, Database, Realtime, and Storage bucket `media-files`

---

## Database Setup & Migrations

Run the migrations in [`web-cms/supabase/migrations/`](web-cms/supabase/migrations/) in chronological order against your Supabase project. In particular, apply the Phase 2 hardening migration before starting the backend:

- `web-cms/supabase/migrations/20261219000000_phase2_flip_rpc_and_media_hardening.sql`

This migration adds:
- Atomic `public.flip_route_for_bus(p_bus_number)` RPC (swaps terminals & reverses `route_midpoints` order)
- Atomic `public.replace_bus_media(p_bus_ids, p_items)` RPC (transactional playlist replace)
- `public.devices.device_token_hash` & `last_seen` columns for display pairing and heartbeats
- `public.schedules.is_overnight` boolean flag for midnight-crossing windows
- Hot-path indexes and removal of any anonymous write policies on `media_library`

> Ensure your Supabase Realtime publication includes `news_feeds` and `buses`, and create at least one admin user row in `public.user_roles` (`role = 'admin'`).

---

## Environment Variables

Copy each app's `.env.example` to `.env` and fill in your values.

### `backend/.env` (from [`backend/.env.example`](backend/.env.example))
- `SUPABASE_URL` *(required)* — `https://<project-ref>.supabase.co`
- `SUPABASE_SERVICE_ROLE_KEY` *(required)* — Supabase service role key (server-only)
- `PORT` *(optional, default `4000`)*
- `ALLOWED_ORIGINS` — comma-separated CORS allowlist (e.g., `http://localhost:8081,http://localhost:8082,https://admin.example.com,https://display.example.com`)
- `DEVICE_PAIRING_TOKENS` *(optional)* — comma-separated static fleet bootstrap tokens (in addition to DB-hashed tokens issued by `POST /api/devices/pair`)
- `MEDIA_PROXY_ALLOWED_HOSTS` *(optional)* — extra hostnames allowed by `GET /api/media/public/proxy` (your Supabase host is allowed automatically)
- `JWT_SECRET` *(optional)* — HS256 fallback secret for legacy backend-signed JWTs

### `web-cms/.env` (from [`web-cms/.env.example`](web-cms/.env.example))
- `VITE_SUPABASE_URL` *(required)*
- `VITE_SUPABASE_PUBLISHABLE_KEY` *(required)*
- `VITE_BACKEND_URL` *(required in prod)* — backend origin, no trailing slash (e.g., `http://localhost:4000`)

### `signage-display/.env` (from [`signage-display/.env.example`](signage-display/.env.example))
- `CMS_BASE_URL` *(required in prod)* — backend origin, no trailing slash (injected at build time by Webpack)
- `TV_SUPABASE_URL` *(optional)*
- `TV_SUPABASE_ANON` *(optional)*
- `MAPBOX_TOKEN` *(optional — map uses keyless OSM raster tiles + OSRM routing by default)*

---

## Local Development

Install dependencies once per app:

```bash
cd backend && npm ci
cd ../web-cms && npm ci
cd ../signage-display && npm ci
```

Run all three apps in separate terminals:

```bash
# Terminal 1: Backend API + Socket.IO (http://localhost:4000)
cd backend && npm run dev

# Terminal 2: Admin & Manager Digital Signage CMS (http://localhost:8081)
cd web-cms && npm run dev

# Terminal 3: MargBoard Universal Signage Display PWA (http://localhost:8082)
cd signage-display && npm start
```

> **Note:** `web-cms/` also includes `bun.lockb` if you prefer `bun install && bun run dev`.

---

## Pairing a Display & Local End-to-End QA

1. **Sign in to the CMS** (`http://localhost:8081/auth`) with an account assigned `role = 'admin'` in `public.user_roles`.
2. **Pair a Screen:** Open **Fleet** → click **Pair TV** on a vehicle row → click **Issue Pairing Token** → copy the one-time token (`tv_device_token`).
3. **Start the Signage Display:** Open `http://localhost:8082`, enter the **Bus Number**, **Depot**, and paste the **Device Pairing Token**, then click **Start MargBoard**.
   - Verify the display connects cleanly and the Fleet table shows the device heartbeat updating (`Online`).
4. **Test Live GPS & Landmark Announcements:** Open **GPS Simulator** (`http://localhost:8081/simulator`), enter the same **Bus Number**, and click **Start Simulation**.
   - Watch the route map marker rotate smoothly and trigger room-scoped Garhwali/Hindi/English landmark banners & TTS only for that bus.
5. **Test Return-Trip Flip ("Coming Back"):**
   - **Manual:** Click **Flip** on the vehicle row in **Fleet**. Verify origin/destination swap and the display shows the amber **`Return trip`** status while reloading midpoints.
   - **Automatic:** When a vehicle departs (>250 m from start) and dwells inside the destination terminal geofence (≤120 m) for ≥2 seconds, the display calls `POST /api/buses/flip` automatically.

---

## Verification Commands

```bash
# Backend syntax check
cd backend && node --check src/server.js

# Web CMS build, typecheck, and lint
cd web-cms && npm run build && npx tsc --noEmit && npm run lint

# Signage display production build (Webpack + Workbox SW)
cd signage-display && npm run build
```

## Security Notes

- Canonical media store is **`public.media_library`** backed by Supabase Storage (`media-files`); legacy Cloudinary upload route `/api/media/upload` is retired (`410 Gone`).
- All write, push, pairing, and debug routes require verified Supabase JWTs + role checks; autonomous display routes (`flip`, `heartbeat`, `announce-gps`, Socket.IO `gps:update`) require a valid pairing token (`x-device-token` / `auth.deviceToken`).
- Socket.IO events (`gps:position`, `announce:landmark`, `bus:flipped`, `news:broadcast`) are room-scoped to prevent cross-bus leakage.
- `GET /api/media/public/proxy` blocks non-HTTP(S) protocols, redirects, non-allowlisted hosts, and private/loopback/metadata IPs to prevent SSRF.
