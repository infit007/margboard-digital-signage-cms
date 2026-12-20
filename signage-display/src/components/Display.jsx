// Display.jsx — MargBoard TV Passenger Information Display.
// Phase 3: Swiss/Transit PID layout, 5% overscan safe padding, live IST clock,
// connection/last-synced pill, React LandmarkOverlay (XSS-safe), branded standby,
// zero runtime <style> injection, and all Phase 2 socket/GPS/flip hardening intact.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tvDisplayAPI } from "../services/api";
import { getSharedSocket } from "../services/socket";
import { getToken } from "../services/auth";
import { createAutoAnnouncer } from "../modules/autoAnnounceGps";
import { attachLandmarkAnnouncements } from "../modules/landmarkListener";
import {
  formatClockIST,
  formatClockISTWithSeconds,
  formatDistanceCompact,
  getDisplayTheme,
} from "../utils/time";
import LandmarkOverlay from "./LandmarkOverlay";
import MapboxMap from "./MapboxMap";
import { useLocation } from "../context/LocationContext.jsx";

const LANDMARK_SHOW_MS = 12000;
const LANDMARK_GAP_MS = 2000;

const isValidCoord = (lat, lng) =>
  typeof lat === "number" &&
  typeof lng === "number" &&
  Number.isFinite(lat) &&
  Number.isFinite(lng) &&
  lat >= -90 &&
  lat <= 90 &&
  lng >= -180 &&
  lng <= 180;

const PLACEHOLDER_NEWS_RE = /^(message|test|placeholder|sample|lorem ipsum)$/i;

const Display = ({ busNumber, depot, theme }) => {
  const activeTheme = theme || getDisplayTheme();
  const selectedBusNumber = busNumber || localStorage.getItem("tv_bus_number") || "";
  const selectedDepot = depot || localStorage.getItem("tv_depot") || "";

  // Route & vehicle state
  const [busData, setBusData] = useState(null);
  const [currentLocation, setCurrentLocation] = useState(null);
  const [startLocation, setStartLocation] = useState(null);
  const [endLocation, setEndLocation] = useState(null);
  const [nextStop, setNextStop] = useState("");
  const [nextStopDistanceM, setNextStopDistanceM] = useState(null);
  const [upcomingStops, setUpcomingStops] = useState([]);
  const [finalDestination, setFinalDestination] = useState("");
  const [isReturnTrip, setIsReturnTrip] = useState(() => {
    try {
      const bus = busNumber || localStorage.getItem("tv_bus_number") || "";
      return bus ? localStorage.getItem(`tv_trip_leg_${bus}`) === "return" : false;
    } catch {
      return false;
    }
  });
  const [routeKey, setRouteKey] = useState(0);
  const [midpointsReloadNonce, setMidpointsReloadNonce] = useState(0);

  // Clock & connectivity state (for non-blocking status badge)
  const [clockText, setClockText] = useState(() => formatClockISTWithSeconds(new Date()));
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine !== false
  );
  const [isSocketConnected, setIsSocketConnected] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState(() => {
    try {
      const saved = localStorage.getItem("last_synced_at");
      return saved ? Number(saved) : null;
    } catch {
      return null;
    }
  });

  // Landmark React overlay state
  const [activeAnnouncement, setActiveAnnouncement] = useState(null);

  // Media / ticker state — single source of truth via playlist[playlistIndex]
  const [ticker, setTicker] = useState("");
  const [tickerShouldScroll, setTickerShouldScroll] = useState(false);
  const [playlist, setPlaylist] = useState([]);
  const [playlistIndex, setPlaylistIndex] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);
  const mediaContent = playlist[playlistIndex] || null;
  const nextMediaItem = playlist.length > 1 ? playlist[(playlistIndex + 1) % playlist.length] : null;

  // Refs to prevent stale closures in socket/interval callbacks
  const prevPlaylistRef = useRef([]);
  const playlistRef = useRef([]);
  const lastAdvanceAtRef = useRef(0);
  const consecutiveErrorsRef = useRef(0);
  const missingTokenLoggedRef = useRef(false);
  const lastFlipToggleAtRef = useRef(0);
  const toggleTripLeg = useCallback(() => {
    const now = Date.now();
    // Guard against double-toggle when both HTTP onRouteFlipped and Socket bus:flipped fire
    if (now - lastFlipToggleAtRef.current < 4000) return;
    lastFlipToggleAtRef.current = now;
    setIsReturnTrip((prev) => {
      const next = !prev;
      const bus = selectedBusRef.current;
      if (bus) {
        try { localStorage.setItem(`tv_trip_leg_${bus}`, next ? "return" : "outbound"); } catch {}
      }
      return next;
    });
  }, []);

  const busDataRef = useRef(null);
  const effectiveLocRef = useRef(null);
  const selectedBusRef = useRef(selectedBusNumber);
  const selectedDepotRef = useRef(selectedDepot);
  const autoAnnouncerRef = useRef(null);
  const lastApproachShownRef = useRef(new Map());
  const showingUntilRef = useRef(0);
  const gapUntilRef = useRef(0);
  const landmarkTimerRef = useRef(null);
  const wasPlayingBeforeAlertRef = useRef(false);

  const imageTimerRef = useRef(null);
  const timerRef = useRef(null);
  const mediaRetryTimeoutRef = useRef(null);
  const mediaRetryIntervalRef = useRef(null);
  const heartbeatRef = useRef(null);
  const socketRef = useRef(null);
  const videoRef = useRef(null);
  const lastLivePositionRef = useRef(null);
  const tickerTrackRef = useRef(null);
  const tickerAnimRef = useRef(null);

  playlistRef.current = playlist;
  busDataRef.current = busData;
  selectedBusRef.current = selectedBusNumber;
  selectedDepotRef.current = selectedDepot;

  if (!autoAnnouncerRef.current) {
    autoAnnouncerRef.current = createAutoAnnouncer();
  }

  // Single shared device GPS watcher from LocationContext
  const { position: devicePosition, error: deviceError, permission, isWatching } = useLocation();

  const effectiveCurrentLocation = useMemo(() => {
    return devicePosition || currentLocation;
  }, [devicePosition, currentLocation]);

  effectiveLocRef.current = effectiveCurrentLocation;

  const markSynced = useCallback(() => {
    const ts = Date.now();
    setLastSyncedAt(ts);
    try { localStorage.setItem("last_synced_at", String(ts)); } catch {}
  }, []);

  // Live IST clock tick (1s, properly cleaned up)
  useEffect(() => {
    const tick = () => setClockText(formatClockISTWithSeconds(new Date()));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  // Browser online/offline listeners
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    if (deviceError) {
      console.warn("[MargBoard] Device GPS error:", deviceError?.message || deviceError);
    }
  }, [deviceError]);

  useEffect(() => {
    if (permission) {
      console.log("[MargBoard] GPS watch status:", { permission, isWatching });
    }
  }, [permission, isWatching]);

  // GPU-accelerated ticker marquee (only duplicates span when text overflows viewport)
  useEffect(() => {
    if (!ticker) {
      setTickerShouldScroll(false);
      try { tickerAnimRef.current?.cancel?.(); } catch {}
      return undefined;
    }
    const el = tickerTrackRef.current;
    if (!el) return undefined;
    const viewport = el.parentElement;
    if (!viewport) return undefined;

    try { tickerAnimRef.current?.cancel?.(); } catch {}

      const start = () => {
      try {
        tickerAnimRef.current?.cancel?.();
        const first = el.querySelector(".mb-ticker-item");
        if (!first) return;
        const textWidth = Math.ceil(first.getBoundingClientRect().width || first.scrollWidth || 0);
        const boxWidth = viewport.clientWidth || 0;
        const overflows = textWidth > boxWidth - 16;
        setTickerShouldScroll(overflows);

        el.style.transform = "translate3d(0, 0, 0)";
        if (!overflows) return;

        // Start immediately visible across the full width (zero right-edge delay)
        const speed = window.innerWidth >= 1367 ? 74 : 58;
        const durationMs = Math.max(12000, Math.round((textWidth / speed) * 1000));
        tickerAnimRef.current = el.animate(
          [
            { transform: "translate3d(0, 0, 0)" },
            { transform: `translate3d(-${textWidth}px, 0, 0)` },
          ],
          { duration: durationMs, iterations: Infinity, easing: "linear" }
        );
      } catch {}
    };

    start();
    window.addEventListener("resize", start);
    return () => {
      window.removeEventListener("resize", start);
      try { tickerAnimRef.current?.cancel?.(); } catch {}
    };
  }, [ticker]);

  // ---- Media caching helpers ----
  const cacheMediaUrl = async (url) => {
    if (!url) return;
    try {
      const lower = url.toLowerCase();
      const isVideo = [".mp4", ".webm", ".ogg", ".avi", ".mov", ".m4v"].some((e) => lower.includes(e));
      const isImage = [".jpg", ".jpeg", ".png", ".gif", ".webp"].some((e) => lower.includes(e));
      const cacheName = isVideo ? "videos-v2" : isImage ? "images-v2" : "static-v2";
      const cache = await caches.open(cacheName);
      const req = new Request(url, { mode: "no-cors" });
      const hit = await cache.match(req);
      if (!hit) {
        const res = await fetch(req).catch(() => null);
        if (res) {
          try { await cache.put(req, res.clone()); } catch {}
        }
      }
    } catch {}
  };

  const ensurePlaylistCached = async (urls, waitAll = false) => {
    try {
      const list = (urls || []).filter(Boolean);
      const concurrency = waitAll ? 2 : 3;
      let idx = 0;
      const workers = new Array(concurrency).fill(0).map(async () => {
        while (idx < list.length) {
          const cur = list[idx++];
          await cacheMediaUrl(cur);
        }
      });
      if (waitAll) await Promise.all(workers);
      else await Promise.race([Promise.all(workers), new Promise((r) => setTimeout(r, 5000))]);
      try { localStorage.setItem("offline_playlist", JSON.stringify(list)); } catch {}
    } catch {}
  };

  const postSwMessage = (message) => {
    try {
      if (navigator?.serviceWorker?.controller) {
        navigator.serviceWorker.controller.postMessage(message);
      } else if ("serviceWorker" in navigator) {
        navigator.serviceWorker.getRegistration().then((reg) => {
          try { reg?.active?.postMessage(message); } catch {}
        });
      }
    } catch {}
  };

  const warmupCache = (urls) => {
    if (Array.isArray(urls) && urls.length) {
      postSwMessage({ type: "CACHE_URLS", urls });
    }
  };

  const purgeCache = (urls) => {
    if (Array.isArray(urls) && urls.length) {
      postSwMessage({ type: "PURGE_URLS", urls });
    }
  };

  // ---- Apply a bus object into state + cache ----
  const applyBusData = useCallback((bus) => {
    if (!bus) return;
    setBusData(bus);
    busDataRef.current = bus;
    setNextStop((prev) => prev || bus.start_point || "");
    setFinalDestination(bus.end_point || "");

    const sLat = Number(bus.start_latitude);
    const sLng = Number(bus.start_longitude);
    const eLat = Number(bus.end_latitude);
    const eLng = Number(bus.end_longitude);

    const newStartLocation = isValidCoord(sLat, sLng)
      ? { lat: sLat, lng: sLng, name: bus.start_point || "" }
      : null;
    const newEndLocation = isValidCoord(eLat, eLng)
      ? { lat: eLat, lng: eLng, name: bus.end_point || "" }
      : null;

    setStartLocation(newStartLocation);
    setEndLocation(newEndLocation);

    if (newStartLocation && newEndLocation) {
      setRouteKey((prev) => prev + 1);
    }

    const gLat = Number(bus.gps_latitude);
    const gLng = Number(bus.gps_longitude);
    if (isValidCoord(gLat, gLng)) {
      const pos = { lat: gLat, lng: gLng, ts: Date.now() };
      setCurrentLocation(pos);
      lastLivePositionRef.current = pos;
    }
  }, []);

  // ---- Load bus data (retains last cached route on failure — never blanks TV) ----
  const loadBusData = useCallback(
    async ({ forceMidpointsReload = false } = {}) => {
      const activeBus = selectedBusRef.current;
      if (!activeBus) return;

      try {
        const bus = await tvDisplayAPI.getBusByNumber(activeBus);
        if (!bus) {
          console.warn("[MargBoard] Empty bus response; keeping last cached data");
          return;
        }
        applyBusData(bus);
        markSynced();
        try {
          localStorage.setItem("last_bus_data", JSON.stringify(bus));
          localStorage.setItem(`last_bus_data_${activeBus}`, JSON.stringify(bus));
        } catch {}
        if (forceMidpointsReload) {
          setMidpointsReloadNonce((n) => n + 1);
        }
      } catch (error) {
        console.warn("[MargBoard] Bus fetch failed, retaining cached state:", error?.message || error);
        if (!busDataRef.current) {
          try {
            const cached = JSON.parse(
              localStorage.getItem(`last_bus_data_${activeBus}`) ||
                localStorage.getItem("last_bus_data") ||
                "null"
            );
            if (cached) applyBusData(cached);
          } catch {}
        }
      }
    },
    [applyBusData, markSynced]
  );

  // ---- Load media playlist ----
  const loadMediaContent = useCallback(async () => {
    const activeBus = selectedBusRef.current;
    try {
      let list = [];
      let media = null;

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        const cachedList = JSON.parse(localStorage.getItem("last_media_playlist") || "[]");
        if (Array.isArray(cachedList) && cachedList.length) {
          setPlaylist(cachedList);
          setPlaylistIndex(0);
          ensurePlaylistCached(cachedList.map((i) => i.url));
          return;
        }
      }

      if (activeBus) {
        const knownBus = busDataRef.current;
        if (knownBus?.id) {
          try {
            const mediaData = await tvDisplayAPI.getMediaForBus(knownBus.id);
            if (Array.isArray(mediaData) && mediaData.length) {
              list = mediaData;
              media = mediaData[0];
            }
          } catch {}
        }
        if (!media) {
          try {
            const byNumber = await tvDisplayAPI.getMediaForBusNumber(activeBus);
            if (Array.isArray(byNumber) && byNumber.length) {
              list = byNumber;
              media = byNumber[0];
            }
          } catch {}
        }
      }

      if (!media) {
        try {
          const globalList = await tvDisplayAPI.getMedia();
          if (Array.isArray(globalList) && globalList.length) {
            list = globalList;
            media = globalList[0];
          }
        } catch {}
        if (!media) {
          setPlaylist([]);
          setPlaylistIndex(0);
          return;
        }
      }

      const normalize = (m) => {
        const rawUrl = m?.url || "";
        const url = rawUrl.toLowerCase();
        const isVideo = [".mp4", ".webm", ".ogg", ".avi", ".mov", ".m4v"].some((e) => url.includes(e));
        const isImage = [".jpg", ".jpeg", ".png", ".gif", ".webp"].some((e) => url.includes(e));
        const type = isVideo ? "video" : isImage ? "image" : m?.type === "link" ? "video" : m?.type || "video";
        return { type, url: rawUrl, name: m?.name || "Media" };
      };

      const seen = new Set();
      const deduped = [];
      for (const item of (list.length ? list : [media]).map(normalize).filter((x) => x.url)) {
        if (!seen.has(item.url)) {
          seen.add(item.url);
          deduped.push(item);
        }
      }

      const currentList = playlistRef.current || [];
      const same =
        currentList.length === deduped.length &&
        currentList.every((u, i) => u.url === deduped[i].url);

      if (!same) {
        setPlaylist(deduped);
        setPlaylistIndex(0);
        consecutiveErrorsRef.current = 0;
        const newSet = new Set(deduped.map((i) => i.url));
        const removed = (prevPlaylistRef.current || []).filter((u) => !newSet.has(u));
        if (removed.length) purgeCache(removed);
        prevPlaylistRef.current = deduped.map((i) => i.url);
      }

      markSynced();
      try { localStorage.setItem("last_media_playlist", JSON.stringify(deduped)); } catch {}
      warmupCache(deduped.map((i) => i.url));
      ensurePlaylistCached(deduped.map((i) => i.url), false);
    } catch (error) {
      console.warn("[MargBoard] Media fetch failed, falling back to cache:", error?.message || error);
      try {
        const cached = JSON.parse(localStorage.getItem("last_media_playlist") || "[]");
        if (Array.isArray(cached) && cached.length) {
          setPlaylist(cached);
          setPlaylistIndex(0);
        }
      } catch {}
    }
  }, [markSynced]);

  // ---- News ticker (deduplicates identical active rows & joins distinct notices) ----
  const loadNewsTicker = useCallback(async () => {
    try {
      const newsData = await tvDisplayAPI.getNews();
      markSynced();
      if (Array.isArray(newsData) && newsData.length) {
        const seen = new Set();
        const realTexts = [];
        for (const row of newsData) {
          const text = String(row?.title || row?.content || "").trim();
          if (!text) continue;
          if (PLACEHOLDER_NEWS_RE.test(text)) continue;
          const key = text.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          realTexts.push(text);
        }
        const combined = realTexts.slice(0, 6).join("   •   ");
        setTicker(combined);
        try { localStorage.setItem("last_news", combined); } catch {}
      } else {
        setTicker("");
      }
    } catch {
      try {
        setTicker(localStorage.getItem("last_news") || "");
      } catch {}
    }
  }, [markSynced]);

  // ---- Single-source-of-truth debounced playlist advance (no double-skip bug) ----
  const advancePlaylist = useCallback((isError = false) => {
    const list = playlistRef.current;
    if (!list || list.length === 0) return;

    const now = Date.now();
    if (now - lastAdvanceAtRef.current < 400) return;
    lastAdvanceAtRef.current = now;

    if (isError) {
      consecutiveErrorsRef.current += 1;
      if (consecutiveErrorsRef.current > list.length * 2) return;
    } else {
      consecutiveErrorsRef.current = 0;
    }

    if (list.length === 1) {
      const v = videoRef.current;
      if (v && list[0]?.type === "video") {
        try {
          v.currentTime = 0;
          const p = v.play();
          if (p && typeof p.then === "function") p.catch(() => {});
        } catch {}
      } else {
        setReloadNonce((n) => n + 1);
      }
      return;
    }

    setPlaylistIndex((prev) => (prev + 1) % list.length);
  }, []);

  // Preload next image so transitions are instant with zero blank frame
  useEffect(() => {
    if (!nextMediaItem || nextMediaItem.type !== "image" || !nextMediaItem.url) return;
    const img = new Image();
    img.src = nextMediaItem.url;
  }, [nextMediaItem]);

  // Image slide timer (6s) — videos advance immediately on native onEnded
  useEffect(() => {
    if (!mediaContent || playlist.length <= 1 || mediaContent.type !== "image") return undefined;
    if (imageTimerRef.current) clearTimeout(imageTimerRef.current);
    imageTimerRef.current = setTimeout(() => advancePlaylist(false), 6000);
    return () => {
      if (imageTimerRef.current) {
        clearTimeout(imageTimerRef.current);
        imageTimerRef.current = null;
      }
    };
  }, [mediaContent, playlist.length, playlistIndex, advancePlaylist]);

  // Video stall recovery (only skips if genuinely stuck buffering while not paused by alert)
  useEffect(() => {
    const v = videoRef.current;
    if (!v || mediaContent?.type !== "video") return undefined;
    let stallTimer = null;
    const clearStall = () => {
      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
    };
    const scheduleStall = () => {
      if (stallTimer || activeAnnouncement || v.ended) return;
      stallTimer = setTimeout(() => {
        stallTimer = null;
        if (!v.ended && v.readyState < 3 && !activeAnnouncement) {
          advancePlaylist(true);
        }
      }, 10000);
    };
    v.addEventListener("waiting", scheduleStall);
    v.addEventListener("stalled", scheduleStall);
    v.addEventListener("playing", clearStall);
    v.addEventListener("canplay", clearStall);
    return () => {
      clearStall();
      v.removeEventListener("waiting", scheduleStall);
      v.removeEventListener("stalled", scheduleStall);
      v.removeEventListener("playing", clearStall);
      v.removeEventListener("canplay", clearStall);
    };
  }, [mediaContent?.url, mediaContent?.type, activeAnnouncement, advancePlaylist]);

  // Pause/resume video cleanly while React LandmarkOverlay is visible
  useEffect(() => {
    const v = videoRef.current;
    if (!v || mediaContent?.type !== "video") return;
    if (activeAnnouncement) {
      if (!v.paused && !v.ended) {
        wasPlayingBeforeAlertRef.current = true;
        try { v.pause(); } catch {}
      }
    } else if (wasPlayingBeforeAlertRef.current) {
      wasPlayingBeforeAlertRef.current = false;
      if (v.ended) {
        advancePlaylist(false);
        return;
      }
      try {
        const p = v.play();
        if (p && typeof p.then === "function") p.catch(() => {});
      } catch {}
    }
  }, [activeAnnouncement, mediaContent?.type, advancePlaylist]);

  // ---- SINGLE shared Socket.IO client + TTS + React LandmarkOverlay ----
  useEffect(() => {
    const socket = getSharedSocket();
    socketRef.current = socket;

    const registerRooms = () => {
      setIsSocketConnected(true);
      const bus = selectedBusRef.current;
      const dep = selectedDepotRef.current;
      const orgId = busDataRef.current?.org_id || localStorage.getItem("tv_org_id") || "";
      const busId = busDataRef.current?.id || localStorage.getItem("tv_bus_id") || "";
      if (bus || dep || busId) {
        socket.emit("tv:register", { busNumber: bus, busId, orgId, depot: dep });
      }
    };

    const handleRevoked = (reason) => {
      console.warn("[MargBoard] Display token revoked:", reason);
      try {
        localStorage.removeItem("tv_device_token");
        localStorage.removeItem("tv_token");
        localStorage.removeItem("tv_org_id");
        localStorage.removeItem("tv_bus_id");
        localStorage.setItem(
          "tv_revoked_notice",
          reason || "This display was revoked by an administrator. Enter a new pairing token to reconnect."
        );
      } catch {
        // ignore storage errors
      }
      setIsSocketConnected(false);
      window.location.reload();
    };

    const onDeviceRevoked = (payload) => handleRevoked(payload?.reason);
    const onConnectError = (err) => {
      if (err?.data?.code === "DEVICE_REVOKED" || err?.message === "device_token_revoked") {
        handleRevoked("This display pairing token was revoked. Enter a new token to reconnect.");
      }
    };

    const onDisconnect = () => setIsSocketConnected(false);

    if (socket.connected) registerRooms();
    else setIsSocketConnected(false);

    socket.on("connect", registerRooms);
    socket.on("disconnect", onDisconnect);
    socket.on("device:revoked", onDeviceRevoked);
    socket.on("connect_error", onConnectError);

    // Attach TTS announcements on the SAME shared socket
    const detachTts = attachLandmarkAnnouncements(socket, () => selectedBusRef.current);

    // Drive React <LandmarkOverlay /> from the SAME shared socket (zero innerHTML)
    const onLandmark = (payload) => {
      if (!payload || payload.type !== "LANDMARK") return;
      const myBus = String(selectedBusRef.current || "").trim();
      const incomingBus = String(payload.busId || "").trim();
      if (!myBus || !incomingBus || incomingBus !== myBus) return;

      const name = String(payload.name || "").trim();
      if (!name) return;
      const stage = String(payload.stage || "APPROACHING").toUpperCase();
      const now = Date.now();

      if (stage === "APPROACHING") {
        const last = lastApproachShownRef.current.get(name) || 0;
        if (now - last < 5000) return;
        lastApproachShownRef.current.set(name, now);
        if (lastApproachShownRef.current.size > 100) {
          const firstKey = lastApproachShownRef.current.keys().next().value;
          if (firstKey !== undefined) lastApproachShownRef.current.delete(firstKey);
        }
      }

      if (now < showingUntilRef.current || now < gapUntilRef.current) return;

      setActiveAnnouncement({ name, stage, ts: now });
      showingUntilRef.current = now + LANDMARK_SHOW_MS;
      gapUntilRef.current = showingUntilRef.current + LANDMARK_GAP_MS;

      if (landmarkTimerRef.current) clearTimeout(landmarkTimerRef.current);
      landmarkTimerRef.current = setTimeout(() => {
        landmarkTimerRef.current = null;
        setActiveAnnouncement(null);
      }, LANDMARK_SHOW_MS);
    };

    const clearMediaRetries = () => {
      if (mediaRetryTimeoutRef.current) {
        clearTimeout(mediaRetryTimeoutRef.current);
        mediaRetryTimeoutRef.current = null;
      }
      if (mediaRetryIntervalRef.current) {
        clearInterval(mediaRetryIntervalRef.current);
        mediaRetryIntervalRef.current = null;
      }
    };

    const onMediaUpdate = (data) => {
      const myBus = selectedBusRef.current;
      const myBusId = busDataRef.current?.id;
      if (data?.busNumber && myBus && data.busNumber !== myBus) return;
      if (data?.busId && myBusId && data.busId !== myBusId) return;

      const currentUrls = (playlistRef.current || []).map((i) => i?.url).filter(Boolean);
      if (currentUrls.length) purgeCache(currentUrls);

      clearMediaRetries();
      mediaRetryTimeoutRef.current = setTimeout(() => {
        mediaRetryTimeoutRef.current = null;
        loadMediaContent();
      }, 500);

      let remaining = 2;
      mediaRetryIntervalRef.current = setInterval(() => {
        remaining -= 1;
        loadMediaContent();
        if (remaining <= 0 && mediaRetryIntervalRef.current) {
          clearInterval(mediaRetryIntervalRef.current);
          mediaRetryIntervalRef.current = null;
        }
      }, 5000);
    };

    const onNewsBroadcast = (payload) => {
      const myBus = selectedBusRef.current;
      const myDepot = selectedDepotRef.current;
      const targets = payload?.targets || {};
      const deviceIds = Array.isArray(targets.deviceIds) ? targets.deviceIds : [];
      const depots = Array.isArray(targets.depots) ? targets.depots : [];
      const matchesDevice = deviceIds.length === 0 || (myBus && deviceIds.includes(myBus));
      const matchesDepot = depots.length === 0 || (myDepot && depots.includes(myDepot));
      if (matchesDevice && matchesDepot) {
        const text = String(payload?.title || payload?.content || "").trim();
        if (PLACEHOLDER_NEWS_RE.test(text)) return;
        setTicker(text);
        markSynced();
        try { localStorage.setItem("last_news", text); } catch {}
      }
    };

    const onBusFlipped = (payload) => {
      const myBus = selectedBusRef.current;
      if (!myBus || (payload?.busNumber && payload.busNumber !== myBus)) return;
      console.log("[MargBoard] bus:flipped received, reloading bus data & midpoints");
      toggleTripLeg();
      loadBusData({ forceMidpointsReload: true });
    };

    const handlePosition = (data) => {
      if (!data) return;
      const myBus = selectedBusRef.current;
      const incomingBus = data.deviceId || data.busNumber || data.bus_number;
      if (incomingBus && myBus && incomingBus !== myBus) return;

      const lat = Number(data.lat ?? data.latitude ?? data.lat_gps ?? data.geo?.lat);
      const lng = Number(data.lng ?? data.longitude ?? data.long_gps ?? data.geo?.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const pos = { lat, lng, ts: Date.now() };
      lastLivePositionRef.current = pos;
      setCurrentLocation(pos);
      markSynced();
    };

    socket.on("announce:landmark", onLandmark);
    socket.on("media:update", onMediaUpdate);
    socket.on("media:refresh", onMediaUpdate);
    socket.on("playlist:update", onMediaUpdate);
    socket.on("news:broadcast", onNewsBroadcast);
    socket.on("bus:flipped", onBusFlipped);
    socket.on("gps:position", handlePosition);
    socket.on("position", handlePosition);
    socket.on("location", handlePosition);
    socket.on("device:location", handlePosition);
    socket.on("vehicle:position", handlePosition);

    // 10s GPS + device heartbeat using refs (only emit auth mutations when pairing token exists)
    heartbeatRef.current = setInterval(() => {
      const myBus = selectedBusRef.current;
      if (!myBus) return;
      if (!getToken()) {
        if (!missingTokenLoggedRef.current) {
          missingTokenLoggedRef.current = true;
          console.info("[MargBoard] Read-only preview mode (no tv_device_token) — skipping heartbeat & gps:update.");
        }
        return;
      }
      const pos = lastLivePositionRef.current || effectiveLocRef.current;
      if (pos && Number.isFinite(pos.lat) && Number.isFinite(pos.lng)) {
        socket.emit("gps:update", {
          deviceId: myBus,
          busId: busDataRef.current?.id || null,
          lat: pos.lat,
          lng: pos.lng,
        });
      }
      tvDisplayAPI
        .sendHeartbeat(myBus)
        .then((hb) => {
          if (hb?.orgId) localStorage.setItem("tv_org_id", hb.orgId);
          if (hb?.busId) localStorage.setItem("tv_bus_id", hb.busId);
          markSynced();
        })
        .catch(() => {});
    }, 10000);

    return () => {
      clearMediaRetries();
      if (landmarkTimerRef.current) {
        clearTimeout(landmarkTimerRef.current);
        landmarkTimerRef.current = null;
      }
      if (heartbeatRef.current) {
        clearInterval(heartbeatRef.current);
        heartbeatRef.current = null;
      }
      detachTts();
      socket.off("connect", registerRooms);
      socket.off("disconnect", onDisconnect);
      socket.off("device:revoked", onDeviceRevoked);
      socket.off("connect_error", onConnectError);
      socket.off("announce:landmark", onLandmark);
      socket.off("media:update", onMediaUpdate);
      socket.off("media:refresh", onMediaUpdate);
      socket.off("playlist:update", onMediaUpdate);
      socket.off("news:broadcast", onNewsBroadcast);
      socket.off("bus:flipped", onBusFlipped);
      socket.off("gps:position", handlePosition);
      socket.off("position", handlePosition);
      socket.off("location", handlePosition);
      socket.off("device:location", handlePosition);
      socket.off("vehicle:position", handlePosition);
    };
  }, [selectedBusNumber, selectedDepot, loadBusData, loadMediaContent, markSynced, toggleTripLeg]);

  // Emit GPS & check landmark announcements whenever LocationContext updates (requires pairing token)
  useEffect(() => {
    if (!effectiveCurrentLocation || !selectedBusNumber) return;
    if (!getToken()) return;
    const { lat, lng } = effectiveCurrentLocation;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

    if (socketRef.current) {
      socketRef.current.emit("gps:update", { deviceId: selectedBusNumber, lat, lng });
    }
    autoAnnouncerRef.current?.reportPosition(selectedBusNumber, lat, lng);
  }, [effectiveCurrentLocation?.lat, effectiveCurrentLocation?.lng, selectedBusNumber]);

  // Initial load + 60s poll
  useEffect(() => {
    autoAnnouncerRef.current?.reset();
    loadBusData({ forceMidpointsReload: true });
    loadMediaContent();
    loadNewsTicker();

    try {
      const prev = JSON.parse(localStorage.getItem("offline_playlist") || "[]");
      if (Array.isArray(prev) && prev.length) {
        ensurePlaylistCached(prev);
      }
    } catch {}

    timerRef.current = setInterval(() => {
      loadBusData();
      loadNewsTicker();
    }, 60000);

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [selectedBusNumber, loadBusData, loadMediaContent, loadNewsTicker]);

  // Derived display strings
  const originLabel = busData?.start_point || selectedDepot || "Depot";
  const destLabel = finalDestination || busData?.end_point || "Destination";
  const nextStopLabel = nextStop || destLabel || "Pending";
  const nextStopDistText =
    effectiveCurrentLocation && typeof nextStopDistanceM === "number"
      ? formatDistanceCompact(nextStopDistanceM)
      : "";

  const isNextAtTerminal =
    String(nextStopLabel || "").trim().toLowerCase() ===
    String(destLabel || "").trim().toLowerCase();

  const visibleUpcomingStops = useMemo(() => {
    const destKey = String(destLabel || "").trim().toLowerCase();
    const nextKey = String(nextStopLabel || "").trim().toLowerCase();
    const originKey = String(originLabel || "").trim().toLowerCase();
    return (upcomingStops || [])
      .map((s) => String(s || "").trim())
      .filter((s) => {
        if (!s) return false;
        const k = s.toLowerCase();
        return k !== destKey && k !== nextKey && k !== originKey;
      })
      .slice(0, 3);
  }, [upcomingStops, destLabel, nextStopLabel, originLabel]);

  // Balanced journey rows from Origin -> Active Next -> Upcoming -> Terminal (zero dead void)
  const journeyRows = useMemo(() => {
    const rows = [];
    const originKey = String(originLabel || "").trim().toLowerCase();
    const nextKey = String(nextStopLabel || "").trim().toLowerCase();

    if (originLabel && originKey !== nextKey) {
      rows.push({
        key: `origin-${originLabel}`,
        kind: "origin",
        name: originLabel,
        meta: "Origin",
      });
    }

    rows.push({
      key: `active-${nextStopLabel}`,
      kind: isNextAtTerminal ? "active-terminal" : "active",
      name: nextStopLabel,
      meta: isNextAtTerminal ? "Final stop" : "Arriving next",
      dist: nextStopDistText,
    });

    visibleUpcomingStops.forEach((stopName, i) => {
      rows.push({
        key: `upcoming-${stopName}-${i}`,
        kind: "upcoming",
        name: stopName,
      });
    });

    if (!isNextAtTerminal && destLabel) {
      rows.push({
        key: `terminal-${destLabel}`,
        kind: "terminal",
        name: destLabel,
        meta: "Terminal",
      });
    }

    return rows;
  }, [originLabel, nextStopLabel, isNextAtTerminal, nextStopDistText, visibleUpcomingStops, destLabel]);

  const isConnected = isOnline && isSocketConnected;
  const lastSyncLabel = lastSyncedAt ? formatClockIST(lastSyncedAt) : "--:--";

  return (
    <div className="mb-tv-shell" data-theme={activeTheme}>
      {/* Floating Rounded Top Header (zero [● LIVE] box when healthy) */}
      <header className="mb-header">
        <div className="mb-header-left">
          <div className="mb-route-plate">{selectedBusNumber || "Unset"}</div>

          <div className="mb-route-title">
            <span className="mb-route-endpoint">{originLabel}</span>
            <span className="mb-route-arrow" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12h14" />
                <path d="m13 6 6 6-6 6" />
              </svg>
            </span>
            <span className="mb-route-endpoint">{destLabel}</span>
          </div>

          {isReturnTrip && <span className="mb-status-pill">Return trip</span>}
        </div>

        <div className="mb-header-right">
          {!isConnected && (
            <span className="mb-status-pill">Reconnecting · {lastSyncLabel}</span>
          )}

          <div className="mb-clock-wrap">
            <span className="mb-clock">{clockText}</span>
            <span className="mb-clock-tz">IST</span>
          </div>
        </div>
      </header>

      {/* Main Bento Stage (~66% Cinema Frame / ~34% Right Column) */}
      <main className="mb-stage">
        {/* Left: Rounded Cinema Media Frame */}
        <section className="mb-cinema-stage" aria-label="Media Signage">
          {mediaContent ? (
            mediaContent.type === "video" ? (
              <video
                key={`${reloadNonce}-${playlistIndex}-${mediaContent.url}`}
                src={mediaContent.url}
                className="mb-media-item"
                autoPlay
                muted
                loop={playlist.length === 1}
                playsInline
                preload="auto"
                controls={false}
                crossOrigin="anonymous"
                ref={videoRef}
                onEnded={() => advancePlaylist(false)}
                onError={() => advancePlaylist(true)}
                onCanPlay={(e) => {
                  if (activeAnnouncement) return;
                  try {
                    const p = e.currentTarget.play();
                    if (p && typeof p.then === "function") p.catch(() => {});
                  } catch {}
                }}
              />
            ) : (
              <img
                key={`${reloadNonce}-${playlistIndex}-${mediaContent.url}`}
                src={mediaContent.url}
                className="mb-media-item is-image"
                alt=""
                crossOrigin="anonymous"
                onError={() => advancePlaylist(true)}
              />
            )
          ) : (
            <div className="mb-standby">
              <div className="mb-standby-brand">MargBoard</div>
              <div className="mb-standby-meta">
                {selectedBusNumber ? `Vehicle ${selectedBusNumber}` : "Passenger display"}
                {selectedDepot ? ` · ${selectedDepot}` : ""}
              </div>
            </div>
          )}

          {/* Hidden preloader for next video so playlist transitions have zero black stall */}
          {nextMediaItem?.type === "video" && nextMediaItem.url && (
            <video
              key={`preload-${nextMediaItem.url}`}
              src={nextMediaItem.url}
              preload="auto"
              muted
              playsInline
              crossOrigin="anonymous"
              className="mb-media-preloader"
              aria-hidden="true"
            />
          )}

          {/* Floating rounded Landmark toast inside the media stage */}
          <LandmarkOverlay announcement={activeAnnouncement} />
        </section>

        {/* Right Column: Live Map Card (44%) + Route Progress Card (56%) */}
        <aside className="mb-rail" aria-label="Live Route Status">
          <div className="mb-map-card">
            <MapboxMap
              startLocation={startLocation}
              endLocation={endLocation}
              currentLocation={effectiveCurrentLocation}
              theme={activeTheme}
              busNumber={selectedBusNumber}
              routeKey={routeKey}
              midpointsReloadNonce={midpointsReloadNonce}
              onNextStop={(name) => setNextStop(name || "")}
              onNextStopDistance={(dist) =>
                setNextStopDistanceM(typeof dist === "number" && Number.isFinite(dist) ? dist : null)
              }
              onUpcomingStopsChange={(list) => setUpcomingStops(Array.isArray(list) ? list : [])}
              onFinalDestinationChange={(name) => setFinalDestination(name || "")}
              onDirectionChange={() => {}}
              onRouteFlipped={async () => {
                toggleTripLeg();
                await loadBusData({ forceMidpointsReload: true });
              }}
              follow
            />
          </div>

          <div className="mb-stops-card" aria-label="Route Stop Progression">
            <div className="mb-stops-list">
              {journeyRows.map((row, idx) => {
                const isFirst = idx === 0;
                const isLast = idx === journeyRows.length - 1;
                const isActive = row.kind === "active" || row.kind === "active-terminal";
                const isTerminal = row.kind === "terminal" || row.kind === "active-terminal";
                const classes = [
                  "mb-stop-row",
                  row.kind === "origin" ? "is-origin" : "",
                  isActive ? "is-active" : "",
                  row.kind === "upcoming" ? "is-upcoming" : "",
                  isTerminal ? "is-terminal" : "",
                  isFirst ? "is-first" : "",
                  isLast ? "is-last" : "",
                ]
                  .filter(Boolean)
                  .join(" ");

                return (
                  <div className={classes} key={row.key}>
                    <div className="mb-stop-gutter" aria-hidden="true">
                      <span className="mb-stop-dot" />
                    </div>

                    {isActive ? (
                      <div className="mb-stop-active-stack">
                        <div className="mb-stop-name">{row.name}</div>
                        <div className="mb-stop-subline">
                          <strong>{row.meta}</strong>
                          {row.dist ? (
                            <>
                              {" · "}
                              <span className="mb-stop-dist">{row.dist}</span>
                            </>
                          ) : null}
                        </div>
                      </div>
                    ) : (
                      <div className="mb-stop-main">
                        <div className="mb-stop-name">{row.name}</div>
                        {row.meta && <span className="mb-stop-inline-meta">{row.meta}</span>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </aside>
      </main>

      {/* Bottom Ticker Capsule (full-width scrolling text with soft edge fade) */}
      <footer className="mb-ticker-bar">
        {ticker ? (
          <>
            <div className="mb-ticker-pill">Updates</div>
            <div className="mb-ticker-viewport">
              <div className="mb-ticker-track" ref={tickerTrackRef}>
                <span className="mb-ticker-item">{ticker}</span>
                {tickerShouldScroll && (
                  <span className="mb-ticker-item" aria-hidden="true">{ticker}</span>
                )}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="mb-ticker-pill is-quiet">Route</div>
            <div className="mb-quiet-summary">
              <span>{originLabel}</span>
              <span aria-hidden="true">→</span>
              <span>{destLabel}</span>
              {selectedDepot && <span>· {selectedDepot}</span>}
              {busData?.route_name && <span>· {busData.route_name}</span>}
            </div>
          </>
        )}
      </footer>
    </div>
  );
};

export default Display;
