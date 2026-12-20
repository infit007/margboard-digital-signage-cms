// MapboxMap.jsx — Live route map & return-trip ("coming back") state machine.
import React, { useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { lineString, point } from "@turf/helpers";
import nearestPointOnLine from "@turf/nearest-point-on-line";
import { tvDisplayAPI } from "../services/api.js";

const MAPBOX_TOKEN = process.env.MAPBOX_TOKEN || "";
if (MAPBOX_TOKEN) {
  mapboxgl.accessToken = MAPBOX_TOKEN;
}

const DEFAULT_ZOOM = 17;
const TERMINAL_ENTER_RADIUS_M = 120;
const TERMINAL_EXIT_RADIUS_M = 220;
const DWELL_FLIP_MS = 2000;
const FLIP_COOLDOWN_MS = 5000;
const DEPART_RADIUS_M = 250;

/* -------------------- helpers -------------------- */
const bearingDeg = (lat1, lng1, lat2, lng2) => {
  try {
    const toRad = (d) => (d * Math.PI) / 180;
    const toDeg = (r) => (r * 180) / Math.PI;
    const phi1 = toRad(lat1);
    const phi2 = toRad(lat2);
    const dLon = toRad(lng2 - lng1);
    const y = Math.sin(dLon) * Math.cos(phi2);
    const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
    const theta = toDeg(Math.atan2(y, x));
    if (!Number.isFinite(theta)) return 0;
    return (theta + 360) % 360;
  } catch {
    return 0;
  }
};

const isFiniteNum = (v) => typeof v === "number" && Number.isFinite(v);
const isLngLatPair = (c) =>
  Array.isArray(c) &&
  c.length >= 2 &&
  isFiniteNum(Number(c[0])) &&
  isFiniteNum(Number(c[1]));

const cleanCoords = (coords) => {
  if (!Array.isArray(coords)) return [];
  const out = [];
  for (const c of coords) {
    if (isLngLatPair(c)) {
      out.push([Number(c[0]), Number(c[1])]);
    }
  }
  return out;
};

const isValid = (loc) =>
  loc &&
  Number.isFinite(loc.lat) &&
  Number.isFinite(loc.lng) &&
  Math.abs(loc.lat) > 0.0001 &&
  Math.abs(loc.lng) > 0.0001;

const haversineMeters = (lat1, lon1, lat2, lon2) => {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
};

const OSM_TILES = [
  "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
];

const getMapPalette = (theme) =>
  theme === "day"
    ? {
        bg: "#ECEFF4",
        rasterPaint: {
          "raster-brightness-min": 0.03,
          "raster-brightness-max": 0.99,
          "raster-saturation": -0.82,
          "raster-contrast": 0.06,
          "raster-fade-duration": 220,
        },
        casing: "#FFFFFF",
        route: "#15803D",
        stopFill: "#D97706",
        stopStroke: "#FFFFFF",
        labelInk: "#0F172A",
        labelHalo: "#FFFFFF",
        startBg: "#FFFFFF",
        startBorder: "#0F172A",
        destBg: "#15803D",
        destBorder: "#FFFFFF",
        busBg: "#FFFFFF",
        busBorder: "#0F172A",
        arrow: "#D97706",
      }
    : {
        bg: "#11151E",
        rasterPaint: {
          // Invert OSM luminance directly inside WebGL shader to blend into #11151E cockpit surface
          "raster-brightness-min": 0.85,
          "raster-brightness-max": 0.09,
          "raster-saturation": -0.94,
          "raster-contrast": 0.22,
          "raster-fade-duration": 220,
        },
        casing: "#11151E",
        route: "#22C55E",
        stopFill: "#F59E0B",
        stopStroke: "#11151E",
        labelInk: "#EEF1F6",
        labelHalo: "#11151E",
        startBg: "#11151E",
        startBorder: "#EEF1F6",
        destBg: "#22C55E",
        destBorder: "#11151E",
        busBg: "#11151E",
        busBorder: "#EEF1F6",
        arrow: "#F59E0B",
      };

/* -------------------- component -------------------- */
const MapboxMap = ({
  currentLocation,
  startLocation,
  endLocation,
  follow = true,
  theme = "night",
  busNumber,
  onNextStop,
  onNextStopDistance,
  onUpcomingStopsChange,
  onFinalDestinationChange,
  onDirectionChange,
  onRouteFlipped,
  routeKey = 0,
  midpointsReloadNonce = 0,
}) => {
  const mapRef = useRef(null);
  const mapContainerRef = useRef(null);
  const suppressFollowUntilRef = useRef(0);
  const initialBoundsDoneRef = useRef(false);
  const initialFlyTimerRef = useRef(null);

  const routeLineRef = useRef(null);
  const routeBoundsRef = useRef(null);
  const routeLoadedRef = useRef(false);
  const lastStartEndHashRef = useRef(null);
  const lastRouteKeyRef = useRef(0);

  const vehicleMarkerRef = useRef(null);
  const vehicleArrowInnerRef = useRef(null); // Rotate INNER element so Mapbox translate() stays intact
  const vehicleArrowTipRef = useRef(null);
  const destinationMarkerRef = useRef(null);
  const startMarkerRef = useRef(null);
  const prevPosRef = useRef(null);
  const appliedThemeRef = useRef(theme);

  const [mapReady, setMapReady] = useState(false);
  const [midpointsVersion, setMidpointsVersion] = useState(0);

  const midpointsRef = useRef([]);
  const orientedRef = useRef([]);
  const progressIdxRef = useRef(0); // Monotonically increasing index of next unvisited midpoint
  const routeStartedRef = useRef(false);
  const tripDirectionRef = useRef(null); // "forward" | "reverse" | null
  const flipInFlightRef = useRef(false);
  const lastFlipAtRef = useRef(0);
  const insideTerminalRef = useRef(false);
  const insideSinceRef = useRef(0);
  const dwellFlipTimerRef = useRef(null);
  const arrivalConfirmedRef = useRef(false);
  const mountedRef = useRef(true);

  // Latest prop refs for async dwell timer callback
  const latestRef = useRef({
    currentLocation,
    startLocation,
    endLocation,
    theme,
    busNumber,
    onRouteFlipped,
    onNextStop,
    onNextStopDistance,
    onUpcomingStopsChange,
    onFinalDestinationChange,
    onDirectionChange,
  });
  latestRef.current = {
    currentLocation,
    startLocation,
    endLocation,
    theme,
    busNumber,
    onRouteFlipped,
    onNextStop,
    onNextStopDistance,
    onUpcomingStopsChange,
    onFinalDestinationChange,
    onDirectionChange,
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (dwellFlipTimerRef.current) {
        clearTimeout(dwellFlipTimerRef.current);
        dwellFlipTimerRef.current = null;
      }
      if (initialFlyTimerRef.current) {
        clearTimeout(initialFlyTimerRef.current);
        initialFlyTimerRef.current = null;
      }
    };
  }, []);

  const clearDwellTimer = () => {
    if (dwellFlipTimerRef.current) {
      clearTimeout(dwellFlipTimerRef.current);
      dwellFlipTimerRef.current = null;
    }
  };

  const getOrientedMidpoints = () => {
    const mps = midpointsRef.current || [];
    return tripDirectionRef.current === "reverse" ? [...mps].reverse() : [...mps];
  };

  const updateMidpointsLayer = (points) => {
    if (!mapRef.current) return;
    try {
      const mpFeatures = (points || []).map((p, i) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [p.lng, p.lat] },
        properties: { name: p.name || `Stop ${i + 1}`, index: i },
      }));
      if (!mapRef.current.getSource("midpoints")) {
        mapRef.current.addSource("midpoints", {
          type: "geojson",
          data: { type: "FeatureCollection", features: mpFeatures },
        });
      } else {
        mapRef.current.getSource("midpoints").setData({
          type: "FeatureCollection",
          features: mpFeatures,
        });
      }
      const pal = getMapPalette(latestRef.current.theme);
      if (!mapRef.current.getLayer("midpoints-circles")) {
        mapRef.current.addLayer({
          id: "midpoints-circles",
          type: "circle",
          source: "midpoints",
          paint: {
            "circle-radius": 5,
            "circle-color": pal.stopFill,
            "circle-stroke-width": 2,
            "circle-stroke-color": pal.stopStroke,
          },
        });
      }
      if (!mapRef.current.getLayer("midpoints-labels")) {
        mapRef.current.addLayer({
          id: "midpoints-labels",
          type: "symbol",
          source: "midpoints",
          layout: {
            "text-field": ["get", "name"],
            "text-size": 11,
            "text-offset": [0, 1.2],
            "text-anchor": "top",
            "text-allow-overlap": false,
            "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
          },
          paint: {
            "text-color": pal.labelInk,
            "text-halo-color": pal.labelHalo,
            "text-halo-width": 1.5,
          },
        });
      }
    } catch (e) {
      console.warn("[Map] midpoint layer update failed:", e?.message || e);
    }
  };

  // Load midpoints when busNumber changes OR after a flip/bus:flipped reload trigger
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!busNumber) {
          midpointsRef.current = [];
          orientedRef.current = [];
          return;
        }
        const j = await tvDisplayAPI.getMidpoints(busNumber);
        if (cancelled || !mountedRef.current) return;

        if (j && j.ok && Array.isArray(j.items)) {
          midpointsRef.current = j.items
            .map((m) => ({
              lat: Number(m.lat),
              lng: Number(m.lng),
              name: m.name || "",
              radius: Number(m.radius_m) || 150,
            }))
            .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
          orientedRef.current = getOrientedMidpoints();
          try {
            localStorage.setItem(`last_midpoints_${busNumber}`, JSON.stringify(midpointsRef.current));
          } catch {}
        }
        setMidpointsVersion((v) => v + 1);
      } catch (e) {
        console.warn("[Map] midpoints fetch failed, keeping cached midpoints:", e?.message || e);
        if (midpointsRef.current.length === 0 && busNumber) {
          try {
            const cached = JSON.parse(localStorage.getItem(`last_midpoints_${busNumber}`) || "[]");
            if (Array.isArray(cached) && cached.length) {
              midpointsRef.current = cached;
              orientedRef.current = getOrientedMidpoints();
              setMidpointsVersion((v) => v + 1);
            }
          } catch {}
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [busNumber, midpointsReloadNonce]);

  /* -------------------- create map ONCE -------------------- */
  useEffect(() => {
    if (mapRef.current || !mapContainerRef.current) return;

    try {
      const initLoc = latestRef.current.currentLocation;
      const initTheme = latestRef.current.theme === "day" ? "day" : "night";
      appliedThemeRef.current = initTheme;
      const initPal = getMapPalette(initTheme);

      mapRef.current = new mapboxgl.Map({
        container: mapContainerRef.current,
        center: isValid(initLoc) ? [initLoc.lng, initLoc.lat] : [0, 0],
        zoom: isValid(initLoc) ? DEFAULT_ZOOM : 2,
        attributionControl: false,
        style: {
          version: 8,
          glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
          sources: {
            basemap: {
              type: "raster",
              tiles: OSM_TILES,
              tileSize: 256,
            },
          },
          layers: [
            {
              id: "bg",
              type: "background",
              paint: { "background-color": initPal.bg },
            },
            {
              id: "basemap",
              type: "raster",
              source: "basemap",
              paint: initPal.rasterPaint,
            },
          ],
        },
      });

      mapRef.current.on("idle", () => {
        setMapReady(true);
        try { mapRef.current?.resize(); } catch {}
      });

      const suppress = () => {
        suppressFollowUntilRef.current = Date.now() + 15000;
      };
      mapRef.current.on("dragstart", suppress);
      mapRef.current.on("zoomstart", suppress);
      mapRef.current.on("rotatestart", suppress);
      mapRef.current.on("pitchstart", suppress);
      mapRef.current.on("touchstart", suppress);
      mapRef.current.on("wheel", suppress);

      mapRef.current.on("error", (e) => {
        console.error("[Map] error event", e?.error || e);
      });

      mapRef.current.on("webglcontextlost", (e) => {
        try { e?.preventDefault?.(); } catch {}
        console.warn("[Map] webglcontextlost: preventing default to allow restore");
      });
    } catch (e) {
      console.error("[Map] failed to create map", e);
    }

    return () => {
      try { mapRef.current?.remove(); } catch {}
      mapRef.current = null;
      vehicleMarkerRef.current = null;
      vehicleArrowInnerRef.current = null;
      vehicleArrowTipRef.current = null;
      destinationMarkerRef.current = null;
      startMarkerRef.current = null;
    };
  }, []);

  // Dynamically sync raster basemap & vector overlay colors on day/night switch
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const mode = theme === "day" ? "day" : "night";
    const pal = getMapPalette(mode);

    try {
      appliedThemeRef.current = mode;
      if (map.getLayer("bg")) {
        map.setPaintProperty("bg", "background-color", pal.bg);
      }
      if (map.getLayer("basemap")) {
        Object.entries(pal.rasterPaint).forEach(([prop, val]) => {
          map.setPaintProperty("basemap", prop, val);
        });
      }
      if (map.getLayer("route-casing")) {
        map.setPaintProperty("route-casing", "line-color", pal.casing);
      }
      if (map.getLayer("route-line")) {
        map.setPaintProperty("route-line", "line-color", pal.route);
      }
      if (map.getLayer("midpoints-circles")) {
        map.setPaintProperty("midpoints-circles", "circle-color", pal.stopFill);
        map.setPaintProperty("midpoints-circles", "circle-stroke-color", pal.stopStroke);
      }
      if (map.getLayer("midpoints-labels")) {
        map.setPaintProperty("midpoints-labels", "text-color", pal.labelInk);
        map.setPaintProperty("midpoints-labels", "text-halo-color", pal.labelHalo);
      }
      if (startMarkerRef.current) {
        const el = startMarkerRef.current.getElement();
        el.style.background = pal.startBg;
        el.style.borderColor = pal.startBorder;
      }
      if (destinationMarkerRef.current) {
        const el = destinationMarkerRef.current.getElement();
        el.style.background = pal.destBg;
        el.style.borderColor = pal.destBorder;
      }
      if (vehicleArrowInnerRef.current) {
        vehicleArrowInnerRef.current.style.background = pal.busBg;
        vehicleArrowInnerRef.current.style.borderColor = pal.busBorder;
      }
      if (vehicleArrowTipRef.current) {
        vehicleArrowTipRef.current.style.borderBottomColor = pal.arrow;
      }
    } catch (e) {
      console.warn("[Map] theme sync failed:", e?.message || e);
    }
  }, [theme, mapReady]);

  // Resize on viewport/orientation changes
  useEffect(() => {
    if (!mapRef.current) return;
    let raf = null;
    let last = 0;
    const onResize = () => {
      const now = Date.now();
      if (now - last < 50) {
        if (raf) cancelAnimationFrame(raf);
        raf = requestAnimationFrame(onResize);
        return;
      }
      last = now;
      try {
        mapRef.current?.resize();
        if (
          routeBoundsRef.current &&
          initialBoundsDoneRef.current &&
          Date.now() >= suppressFollowUntilRef.current
        ) {
          mapRef.current?.fitBounds(routeBoundsRef.current, {
            padding: 46,
            duration: 0,
            essential: true,
          });
        }
      } catch {}
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    let ro = null;
    try {
      ro = new ResizeObserver(() => onResize());
      if (mapContainerRef.current) ro.observe(mapContainerRef.current);
    } catch {}
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      if (raf) cancelAnimationFrame(raf);
      try { ro?.disconnect(); } catch {}
    };
  }, [mapReady]);

  async function buildRoute(forwardStart, forwardEnd, mps) {
    try {
      const coordsList = [
        `${forwardStart.lng},${forwardStart.lat}`,
        ...mps.map((p) => `${p.lng},${p.lat}`),
        `${forwardEnd.lng},${forwardEnd.lat}`,
      ];
      const waypoints = coordsList.join(";");
      const radiuses = new Array(coordsList.length).fill(150).join(";");
      const url = `https://router.project-osrm.org/route/v1/driving/${waypoints}?overview=full&geometries=geojson&steps=false&annotations=false&continue_straight=true&radiuses=${radiuses}`;
      const res = await fetch(url);
      if (!res.ok) return false;
      const data = await res.json();
      const coords = cleanCoords(data?.routes?.[0]?.geometry?.coordinates);
      if (coords.length < 2) return false;

      routeLoadedRef.current = true;
      routeLineRef.current = lineString(coords);

      if (!mapRef.current) return false;
      if (!mapRef.current.getSource("route")) {
        mapRef.current.addSource("route", {
          type: "geojson",
          data: { type: "Feature", geometry: { type: "LineString", coordinates: coords } },
        });
      } else {
        mapRef.current.getSource("route").setData({
          type: "Feature",
          geometry: { type: "LineString", coordinates: coords },
        });
      }

      const pal = getMapPalette(latestRef.current.theme);
      if (!mapRef.current.getLayer("route-casing")) {
        mapRef.current.addLayer({
          id: "route-casing",
          type: "line",
          source: "route",
          paint: { "line-color": pal.casing, "line-width": 7, "line-opacity": 0.9 },
        });
      }
      if (!mapRef.current.getLayer("route-line")) {
        mapRef.current.addLayer({
          id: "route-line",
          type: "line",
          source: "route",
          paint: { "line-color": pal.route, "line-width": 4, "line-opacity": 0.95 },
        });
      }
      return true;
    } catch (e) {
      console.warn("[Map] buildRoute failed:", e?.message || e);
      return false;
    }
  }

  /* -------------------- load route (initial + after flip / midpoints reload) -------------------- */
  useEffect(() => {
    if (!mapReady || !isValid(startLocation) || !isValid(endLocation)) return;

    const currentHash = `${startLocation.lat},${startLocation.lng},${endLocation.lat},${endLocation.lng}`;
    const hashChanged =
      lastStartEndHashRef.current !== null && lastStartEndHashRef.current !== currentHash;
    const keyChanged = routeKey !== lastRouteKeyRef.current;

    if (routeLoadedRef.current && !hashChanged && !keyChanged && midpointsVersion === 0) {
      return;
    }

    if (hashChanged || keyChanged) {
      routeLoadedRef.current = false;
      tripDirectionRef.current = null;
      progressIdxRef.current = 0;
      routeStartedRef.current = false;
    }

    lastStartEndHashRef.current = currentHash;
    lastRouteKeyRef.current = routeKey;

    let cancelled = false;
    const loadRoute = async () => {
      try {
        const mpsBase = midpointsRef.current || [];
        const curLoc = latestRef.current.currentLocation;

        // Initialize trip direction safely once per leg.
        // Default to "forward" (DB start -> end is source of truth). Only switch to "reverse"
        // when clearly sitting inside the end terminal AND not near start.
        if (!tripDirectionRef.current) {
          if (isValid(curLoc)) {
            const dStart = haversineMeters(curLoc.lat, curLoc.lng, startLocation.lat, startLocation.lng);
            const dEnd = haversineMeters(curLoc.lat, curLoc.lng, endLocation.lat, endLocation.lng);
            const atStart = dStart <= TERMINAL_ENTER_RADIUS_M;
            const atEnd = dEnd <= TERMINAL_ENTER_RADIUS_M;
            if (atStart) {
              tripDirectionRef.current = "forward";
            } else if (atEnd && !atStart) {
              tripDirectionRef.current = "reverse";
            } else {
              tripDirectionRef.current = "forward";
            }
          } else {
            tripDirectionRef.current = "forward";
          }
        }

        const isReverse = tripDirectionRef.current === "reverse";
        const fStart = isReverse ? endLocation : startLocation;
        const fEnd = isReverse ? startLocation : endLocation;
        const mpsOriented = isReverse ? [...mpsBase].reverse() : [...mpsBase];

        orientedRef.current = mpsOriented;
        if (hashChanged || keyChanged) {
          progressIdxRef.current = 0;
        }

        const ok = await buildRoute(fStart, fEnd, orientedRef.current);
        if (!ok || cancelled || !mapRef.current) return;

        const {
          onFinalDestinationChange: onDest,
          onNextStop: onNext,
          onUpcomingStopsChange: onUpcoming,
          onDirectionChange: onDir,
        } = latestRef.current;
        if (typeof onDir === "function") {
          onDir(isReverse ? "reverse" : "forward");
        }
        if (typeof onDest === "function") {
          onDest(fEnd?.name || "");
        }
        if (orientedRef.current.length) {
          const idx = Math.min(progressIdxRef.current, orientedRef.current.length - 1);
          if (typeof onNext === "function") {
            onNext(orientedRef.current[idx]?.name || fEnd?.name || "");
          }
          if (typeof onUpcoming === "function") {
            onUpcoming(orientedRef.current.slice(idx + 1, idx + 4).map((s) => s.name).filter(Boolean));
          }
        } else if (typeof onUpcoming === "function") {
          onUpcoming([]);
        }

        updateMidpointsLayer(orientedRef.current);

        const markerPal = getMapPalette(latestRef.current.theme);
        // Start marker (neutral monochrome origin)
        if (!startMarkerRef.current) {
          const startEl = document.createElement("div");
          startEl.style.cssText =
            `width:16px;height:16px;border-radius:50%;background:${markerPal.startBg};border:3px solid ${markerPal.startBorder};`;
          startMarkerRef.current = new mapboxgl.Marker({ element: startEl })
            .setLngLat([fStart.lng, fStart.lat])
            .addTo(mapRef.current);
        } else {
          startMarkerRef.current.setLngLat([fStart.lng, fStart.lat]);
        }

        // Destination marker (semantic emerald)
        if (!destinationMarkerRef.current) {
          const destEl = document.createElement("div");
          destEl.style.cssText =
            `width:18px;height:18px;border-radius:50%;background:${markerPal.destBg};border:3px solid ${markerPal.destBorder};`;
          destinationMarkerRef.current = new mapboxgl.Marker({ element: destEl })
            .setLngLat([fEnd.lng, fEnd.lat])
            .addTo(mapRef.current);
        } else {
          destinationMarkerRef.current.setLngLat([fEnd.lng, fEnd.lat]);
        }

        // Fit full route once, then smoothly ease into current position
        const routeCoords = routeLineRef.current?.geometry?.coordinates || [];
        if (routeCoords.length > 0 && (!initialBoundsDoneRef.current || hashChanged || keyChanged)) {
          let minLng = Infinity;
          let minLat = Infinity;
          let maxLng = -Infinity;
          let maxLat = -Infinity;
          for (const [lng, lat] of routeCoords) {
            if (lng < minLng) minLng = lng;
            if (lat < minLat) minLat = lat;
            if (lng > maxLng) maxLng = lng;
            if (lat > maxLat) maxLat = lat;
          }
          routeBoundsRef.current = [
            [minLng, minLat],
            [maxLng, maxLat],
          ];
          mapRef.current.fitBounds(routeBoundsRef.current, {
            padding: 46,
            duration: 700,
            linear: true,
            essential: true,
          });
          initialBoundsDoneRef.current = true;

          if (initialFlyTimerRef.current) clearTimeout(initialFlyTimerRef.current);
          initialFlyTimerRef.current = setTimeout(() => {
            initialFlyTimerRef.current = null;
            const loc = latestRef.current.currentLocation;
            if (!mapRef.current || !isValid(loc)) return;
            if (Date.now() < suppressFollowUntilRef.current) return;
            try {
              mapRef.current.easeTo({
                center: [loc.lng, loc.lat],
                zoom: DEFAULT_ZOOM,
                duration: 800,
                essential: true,
              });
            } catch {}
          }, 800);
        }
      } catch (e) {
        console.error("[Map] Route load failed", e);
      }
    };

    loadRoute();
    return () => {
      cancelled = true;
    };
  }, [mapReady, startLocation, endLocation, routeKey, midpointsVersion]);

  /* -------------------- execute flip safely -------------------- */
  const executeRouteFlip = async () => {
    const { busNumber: currentBus, onRouteFlipped: flipCb } = latestRef.current;
    clearDwellTimer();

    if (!currentBus) {
      arrivalConfirmedRef.current = false;
      return;
    }

    const now = Date.now();
    if (flipInFlightRef.current || now - lastFlipAtRef.current < FLIP_COOLDOWN_MS) {
      return;
    }

    arrivalConfirmedRef.current = true;
    flipInFlightRef.current = true;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    try {
      const result = await tvDisplayAPI.flipRoute(currentBus, controller.signal);
      clearTimeout(timeoutId);
      if (!result?.ok) {
        console.error("[Map] DB flip returned non-ok:", result);
        arrivalConfirmedRef.current = false;
        return;
      }

      lastFlipAtRef.current = Date.now();
      tripDirectionRef.current = null;
      routeStartedRef.current = false;
      progressIdxRef.current = 0;

      if (typeof flipCb === "function") {
        await flipCb(result);
      }
    } catch (err) {
      clearTimeout(timeoutId);
      console.error("[Map] Route flip failed:", err?.message || err);
      arrivalConfirmedRef.current = false;
    } finally {
      flipInFlightRef.current = false;
    }
  };

  /* -------------------- snap to route -------------------- */
  const snapToRoute = (lat, lng) => {
    const lngNum = Number(lng);
    const latNum = Number(lat);
    if (!isFiniteNum(lngNum) || !isFiniteNum(latNum)) return [lng, lat];
    if (!routeLineRef.current || !isLngLatPair((routeLineRef.current?.geometry?.coordinates || [])[0])) {
      return [lngNum, latNum];
    }
    try {
      const snapped = nearestPointOnLine(
        routeLineRef.current,
        point([lngNum, latNum]),
        { units: "kilometers" }
      );
      const c = snapped?.geometry?.coordinates;
      return isLngLatPair(c) ? [Number(c[0]), Number(c[1])] : [lngNum, latNum];
    } catch {
      return [lngNum, latNum];
    }
  };

  /* -------------------- live GPS updates -------------------- */
  useEffect(() => {
    if (!mapReady || !isValid(currentLocation) || !mapRef.current) return;

    let target = [currentLocation.lng, currentLocation.lat];
    if (routeLineRef.current) {
      target = snapToRoute(currentLocation.lat, currentLocation.lng);
    }

    // Create marker with an OUTER container (owned by Mapbox translate) and INNER rotator (owned by us)
    if (!vehicleMarkerRef.current) {
      const busPal = getMapPalette(latestRef.current.theme);
      const wrapper = document.createElement("div");
      wrapper.style.cssText = "width:22px;height:22px;position:relative;pointer-events:none;";

      const rotator = document.createElement("div");
      rotator.style.cssText =
        `width:18px;height:18px;margin:2px;border-radius:50%;background:${busPal.busBg};border:3px solid ${busPal.busBorder};position:relative;transform-origin:center center;transition:transform 250ms linear;`;

      const arrow = document.createElement("div");
      arrow.style.cssText =
        `width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-bottom:10px solid ${busPal.arrow};position:absolute;top:-10px;left:50%;transform:translateX(-50%);`;
      rotator.appendChild(arrow);
      wrapper.appendChild(rotator);

      vehicleArrowInnerRef.current = rotator;
      vehicleArrowTipRef.current = arrow;
      vehicleMarkerRef.current = new mapboxgl.Marker({
        element: wrapper,
        anchor: "center",
      })
        .setLngLat(target)
        .addTo(mapRef.current);
    } else {
      vehicleMarkerRef.current.setLngLat(target);
    }

    // Rotate inner element only — never overwrite Mapbox's outer translate() transform
    const last = prevPosRef.current;
    if (last && isValid(last) && vehicleArrowInnerRef.current) {
      const moved = haversineMeters(last.lat, last.lng, currentLocation.lat, currentLocation.lng);
      if (moved >= 3) {
        const hdg = bearingDeg(last.lat, last.lng, currentLocation.lat, currentLocation.lng);
        vehicleArrowInnerRef.current.style.transform = `rotate(${hdg}deg)`;
      }
    }
    prevPosRef.current = { ...currentLocation };

    // Smooth camera follow (respects user interaction & initial fitBounds)
    if (follow && initialBoundsDoneRef.current && Date.now() >= suppressFollowUntilRef.current) {
      try {
        mapRef.current.easeTo({
          center: target,
          duration: 600,
          easing: (t) => t,
        });
      } catch {}
    }

    // Track trip departure from starting terminal
    if (!routeStartedRef.current && tripDirectionRef.current) {
      const startTerminal = tripDirectionRef.current === "reverse" ? endLocation : startLocation;
      if (isValid(startTerminal)) {
        const dFromStart = haversineMeters(
          currentLocation.lat,
          currentLocation.lng,
          startTerminal.lat,
          startTerminal.lng
        );
        if (dFromStart > DEPART_RADIUS_M) {
          routeStartedRef.current = true;
        }
      }
    }

    // Terminal arrival geofence + scheduled dwell timer (fires even if GPS stops updating while parked)
    const dir = tripDirectionRef.current;
    if (dir && isValid(startLocation) && isValid(endLocation)) {
      const dStart = haversineMeters(currentLocation.lat, currentLocation.lng, startLocation.lat, startLocation.lng);
      const dEnd = haversineMeters(currentLocation.lat, currentLocation.lng, endLocation.lat, endLocation.lng);

      // Exit geofence hysteresis
      if (
        dStart >= TERMINAL_EXIT_RADIUS_M &&
        dEnd >= TERMINAL_EXIT_RADIUS_M &&
        (insideTerminalRef.current || arrivalConfirmedRef.current || dwellFlipTimerRef.current)
      ) {
        insideTerminalRef.current = false;
        arrivalConfirmedRef.current = false;
        insideSinceRef.current = 0;
        clearDwellTimer();
      }

      const nearStart = dStart <= TERMINAL_ENTER_RADIUS_M;
      const nearEnd = dEnd <= TERMINAL_ENTER_RADIUS_M;
      const atFinal = dir === "forward" ? nearEnd : nearStart;

      // Require that the trip actually started before auto-flipping (prevents accidental flip on boot)
      if (atFinal && routeStartedRef.current && !arrivalConfirmedRef.current && !flipInFlightRef.current) {
        insideTerminalRef.current = true;
        const now = Date.now();
        if (insideSinceRef.current === 0) {
          insideSinceRef.current = now;
        }
        const remainingMs = Math.max(0, DWELL_FLIP_MS - (now - insideSinceRef.current));
        if (!dwellFlipTimerRef.current) {
          dwellFlipTimerRef.current = setTimeout(() => {
            dwellFlipTimerRef.current = null;
            if (!mountedRef.current || !insideTerminalRef.current || arrivalConfirmedRef.current) return;
            executeRouteFlip();
          }, remainingMs);
        }
      } else if (!atFinal && dwellFlipTimerRef.current) {
        clearDwellTimer();
        insideSinceRef.current = 0;
      }
    }

    // Monotonic next-stop tracking using progressIdxRef so passed stops never reappear
    const oriented = orientedRef.current;
    const distCb = latestRef.current.onNextStopDistance;
    if (Array.isArray(oriented) && oriented.length > 0) {
      let idx = Math.max(0, progressIdxRef.current);
      while (idx < oriented.length) {
        const stop = oriented[idx];
        const dist = haversineMeters(currentLocation.lat, currentLocation.lng, stop.lat, stop.lng);
        const radius = Number(stop.radius) || 150;
        if (dist <= radius) {
          idx += 1;
        } else {
          break;
        }
      }
      if (idx !== progressIdxRef.current) {
        progressIdxRef.current = idx;
      }

      const cb = latestRef.current.onNextStop;
      const upcomingCb = latestRef.current.onUpcomingStopsChange;
      if (progressIdxRef.current < oriented.length) {
        const nextStopObj = oriented[progressIdxRef.current];
        const distM = haversineMeters(
          currentLocation.lat,
          currentLocation.lng,
          nextStopObj.lat,
          nextStopObj.lng
        );
        if (typeof cb === "function") cb(nextStopObj.name || "");
        if (typeof distCb === "function") distCb(Number.isFinite(distM) ? distM : null);
        if (typeof upcomingCb === "function") {
          upcomingCb(
            oriented
              .slice(progressIdxRef.current + 1, progressIdxRef.current + 4)
              .map((s) => s.name)
              .filter(Boolean)
          );
        }
      } else {
        const finalTerm = dir === "reverse" ? startLocation : endLocation;
        const finalDest = finalTerm?.name || "";
        if (typeof cb === "function") cb(finalDest);
        if (typeof distCb === "function") {
          if (isValid(finalTerm)) {
            const distM = haversineMeters(
              currentLocation.lat,
              currentLocation.lng,
              finalTerm.lat,
              finalTerm.lng
            );
            distCb(Number.isFinite(distM) ? distM : null);
          } else {
            distCb(null);
          }
        }
        if (typeof upcomingCb === "function") upcomingCb([]);
      }
    } else if (typeof distCb === "function") {
      const finalTerm = dir === "reverse" ? startLocation : endLocation;
      if (isValid(finalTerm)) {
        const distM = haversineMeters(
          currentLocation.lat,
          currentLocation.lng,
          finalTerm.lat,
          finalTerm.lng
        );
        distCb(Number.isFinite(distM) ? distM : null);
      } else {
        distCb(null);
      }
    }
  }, [currentLocation, follow, mapReady, startLocation, endLocation]);

  return (
    <div
      ref={mapContainerRef}
      style={{
        width: "100%",
        height: "100%",
      }}
    />
  );
};

export default MapboxMap;
