/* WayPulse — Road-Snapping & Gap-Routing Engine (OSRM / OpenStreetMap, zero API key) */
(function (global) {
  'use strict';

  const { haversineDistance } = global.WP_Utils;

  const OSRM_BASE = 'https://router.project-osrm.org';
  const REQUEST_TIMEOUT_MS = 8500;

  // Consecutive GPS points farther apart than this are routed along real roads
  const GAP_ROUTE_THRESHOLD_M = 65;
  // Minimum point spacing when thinning dense GPS traces before map-matching
  const MATCH_THIN_M = 18;
  // Keep URLs compact and well within OSRM public server limits
  const MAX_ROUTE_WAYPOINTS = 25;
  const MAX_MATCH_WAYPOINTS = 75;
  // If a recorded GPS point is far off the road centerline (e.g. parking lot), keep anchor
  const ENDPOINT_ATTACH_M = 35;

  const CACHE_LIMIT = 50;
  const GAP_CACHE_LIMIT = 120;
  const routeCache = new Map();
  const inflightMap = new Map();
  const gapCache = new Map();
  const gapInflight = new Map();
  const demoLoopCache = new Map();

  function setBounded(map, key, value, limit) {
    if (map.size >= limit && !map.has(key)) {
      const oldestKey = map.keys().next().value;
      map.delete(oldestKey);
    }
    map.set(key, value);
  }

  /** Deterministic FNV-1a 32-bit hash over all segment coordinates */
  function hashSegments(segments) {
    let h = 0x811c9dc5;
    let total = 0;
    const feed = (str) => {
      for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
      }
    };
    const segs = Array.isArray(segments) ? segments : [];
    feed(`s:${segs.length}|`);
    for (const seg of segs) {
      if (!Array.isArray(seg)) continue;
      feed(`n:${seg.length}|`);
      total += seg.length;
      for (const p of seg) {
        if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
        feed(`${p.lat.toFixed(5)},${p.lng.toFixed(5)};`);
      }
    }
    return `wp_${total}_${(h >>> 0).toString(16)}`;
  }

  function sumSegmentDistance(segments) {
    let total = 0;
    for (const seg of segments || []) {
      for (let i = 1; i < seg.length; i++) {
        total += haversineDistance(seg[i - 1].lat, seg[i - 1].lng, seg[i].lat, seg[i].lng);
      }
    }
    return total;
  }

  function sumPolylineDistance(pts) {
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      total += haversineDistance(pts[i - 1].lat, pts[i - 1].lng, pts[i].lat, pts[i].lng);
    }
    return total;
  }

  async function fetchJsonWithTimeout(url, timeoutMs = REQUEST_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Interpolate timestamp, altitude, and speed along road geometry between two anchors */
  function interpolateRoadPoints(rawCoords, startPt, endPt) {
    if (!rawCoords || rawCoords.length === 0) return [];
    const pts = rawCoords.map(([lng, lat]) => ({ lat, lng }));

    if (startPt && haversineDistance(startPt.lat, startPt.lng, pts[0].lat, pts[0].lng) > ENDPOINT_ATTACH_M) {
      pts.unshift({ lat: startPt.lat, lng: startPt.lng });
    }
    const last = pts[pts.length - 1];
    if (endPt && haversineDistance(last.lat, last.lng, endPt.lat, endPt.lng) > ENDPOINT_ATTACH_M) {
      pts.push({ lat: endPt.lat, lng: endPt.lng });
    }

    // Build cumulative distances so metadata scales proportionally along the road
    const cum = [0];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      total += haversineDistance(pts[i - 1].lat, pts[i - 1].lng, pts[i].lat, pts[i].lng);
      cum.push(total);
    }

    const hasTs = startPt?.ts != null && endPt?.ts != null && Number.isFinite(startPt.ts) && Number.isFinite(endPt.ts);
    const hasAlt = startPt?.alt != null && endPt?.alt != null && Number.isFinite(startPt.alt) && Number.isFinite(endPt.alt);
    const avgSpd = hasTs && endPt.ts > startPt.ts && total > 0
      ? total / ((endPt.ts - startPt.ts) / 1000)
      : null;

    return pts.map((p, idx) => {
      const t = total > 0 ? cum[idx] / total : 0;
      const out = { lat: p.lat, lng: p.lng };
      if (hasTs) out.ts = Math.round(startPt.ts + (endPt.ts - startPt.ts) * t);
      if (hasAlt) out.alt = startPt.alt + (endPt.alt - startPt.alt) * t;
      if (avgSpd != null && Number.isFinite(avgSpd)) out.speed = avgSpd;
      return out;
    });
  }

  /** Deduplicate consecutive identical points */
  function dedupePoints(seg) {
    const out = [];
    for (const p of seg || []) {
      if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
      if (out.length === 0) {
        out.push(p);
      } else {
        const prev = out[out.length - 1];
        if (haversineDistance(prev.lat, prev.lng, p.lat, p.lng) >= 1) {
          out.push(p);
        }
      }
    }
    return out;
  }

  /** Thin dense GPS points while preserving first, last, and meaningful movement */
  function thinPoints(pts, minDistM = MATCH_THIN_M) {
    if (pts.length <= 2) return pts.slice();
    const out = [pts[0]];
    let last = pts[0];
    for (let i = 1; i < pts.length - 1; i++) {
      if (haversineDistance(last.lat, last.lng, pts[i].lat, pts[i].lng) >= minDistM) {
        out.push(pts[i]);
        last = pts[i];
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }

  /** Route between a single pair of points along drivable roads */
  async function routePair(fromPt, toPt) {
    if (!fromPt || !toPt) return null;
    const straightDist = haversineDistance(fromPt.lat, fromPt.lng, toPt.lat, toPt.lng);
    if (straightDist < 10) return null;

    const key = `${fromPt.lat.toFixed(5)},${fromPt.lng.toFixed(5)}->${toPt.lat.toFixed(5)},${toPt.lng.toFixed(5)}`;
    if (gapCache.has(key)) return gapCache.get(key);
    if (gapInflight.has(key)) return gapInflight.get(key);

    const url = `${OSRM_BASE}/route/v1/driving/${fromPt.lng.toFixed(6)},${fromPt.lat.toFixed(6)};${toPt.lng.toFixed(6)},${toPt.lat.toFixed(6)}?overview=full&geometries=geojson`;
    const promise = (async () => {
      const data = await fetchJsonWithTimeout(url);
      if (!data || data.code !== 'Ok' || !Array.isArray(data.routes) || !data.routes[0]) {
        return null;
      }
      const route = data.routes[0];
      const coords = route.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) return null;

      // Sanity guard against wildly broken routes
      const roadDist = Number(route.distance) || 0;
      if (roadDist > Math.max(15000, straightDist * 6)) return null;

      const interpolated = interpolateRoadPoints(coords, fromPt, toPt);
      setBounded(gapCache, key, interpolated, GAP_CACHE_LIMIT);
      return interpolated;
    })().finally(() => {
      gapInflight.delete(key);
    });

    gapInflight.set(key, promise);
    return promise;
  }

  /** Route a batch of consecutive sparse waypoints (2..MAX_ROUTE_WAYPOINTS) */
  async function routeWaypointBatch(waypoints) {
    if (waypoints.length < 2) return { points: waypoints, routed: false };
    if (waypoints.length === 2) {
      const pairPts = await routePair(waypoints[0], waypoints[1]);
      return pairPts ? { points: pairPts, routed: true } : { points: waypoints, routed: false };
    }

    const coordStr = waypoints.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
    const url = `${OSRM_BASE}/route/v1/driving/${coordStr}?overview=full&geometries=geojson&steps=false`;
    const data = await fetchJsonWithTimeout(url);

    if (!data || data.code !== 'Ok' || !Array.isArray(data.routes) || !data.routes[0]) {
      // Fallback: try individual pairs so a single bad waypoint doesn't break the whole segment
      let anyRouted = false;
      const fallbackPts = [waypoints[0]];
      for (let i = 1; i < waypoints.length; i++) {
        const pairPts = await routePair(waypoints[i - 1], waypoints[i]);
        if (pairPts && pairPts.length >= 2) {
          fallbackPts.push(...pairPts.slice(1));
          anyRouted = true;
        } else {
          fallbackPts.push(waypoints[i]);
        }
      }
      return { points: fallbackPts, routed: anyRouted };
    }

    const route = data.routes[0];
    const coords = route.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) {
      return { points: waypoints, routed: false };
    }

    const rawDist = sumPolylineDistance(waypoints);
    const roadDist = Number(route.distance) || 0;
    if (rawDist > 0 && roadDist > Math.max(15000, rawDist * 6)) {
      return { points: waypoints, routed: false };
    }

    const interpolated = interpolateRoadPoints(coords, waypoints[0], waypoints[waypoints.length - 1]);
    return { points: interpolated, routed: true };
  }

  /** Snap a dense GPS run (<= GAP_ROUTE_THRESHOLD_M steps) to the nearest road geometry */
  async function matchDenseRun(pts) {
    if (pts.length < 3) return { points: pts, matched: false };
    const rawDist = sumPolylineDistance(pts);
    if (rawDist < 60) return { points: pts, matched: false };

    const thinned = thinPoints(pts, MATCH_THIN_M);
    if (thinned.length < 3) return { points: pts, matched: false };

    const chunks = [];
    for (let i = 0; i < thinned.length; i += MAX_MATCH_WAYPOINTS - 1) {
      const end = Math.min(thinned.length, i + MAX_MATCH_WAYPOINTS);
      const chunk = thinned.slice(i, end);
      if (chunk.length >= 3) chunks.push(chunk);
      if (end >= thinned.length) break;
    }
    if (!chunks.length) return { points: pts, matched: false };

    const combined = [];
    let anyMatched = false;

    for (const chunk of chunks) {
      const coordStr = chunk.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
      const radiusStr = chunk
        .map((p) => {
          const acc = Number(p.acc);
          const r = Number.isFinite(acc) && acc > 0 ? acc : 25;
          // Public OSRM rejects radiuses > ~35m with HTTP 400 TooBig
          return Math.max(20, Math.min(35, Math.round(r)));
        })
        .join(';');

      const url = `${OSRM_BASE}/match/v1/driving/${coordStr}?overview=full&geometries=geojson&radiuses=${radiusStr}&gaps=ignore&tidy=true`;
      const data = await fetchJsonWithTimeout(url);

      let chunkOut = chunk;
      let chunkMatched = false;
      if (data && data.code === 'Ok' && Array.isArray(data.matchings) && data.matchings.length === 1) {
        const m = data.matchings[0];
        const coords = m.geometry?.coordinates;
        const chunkRawDist = sumPolylineDistance(chunk);
        const matchDist = Number(m.distance) || 0;
        if (
          Array.isArray(coords) &&
          coords.length >= 2 &&
          chunkRawDist > 0 &&
          matchDist >= chunkRawDist * 0.5 &&
          matchDist <= chunkRawDist * 2.0
        ) {
          chunkOut = interpolateRoadPoints(coords, chunk[0], chunk[chunk.length - 1]);
          chunkMatched = true;
          anyMatched = true;
        }
      }

      // If /match fails (NoMatch, NoSegment, or split matchings), route along roads between points
      if (!chunkMatched && chunk.length <= MAX_ROUTE_WAYPOINTS) {
        const routed = await routeWaypointBatch(chunk);
        if (routed && routed.routed && Array.isArray(routed.points) && routed.points.length >= 2) {
          chunkOut = routed.points;
          anyMatched = true;
        }
      }

      if (combined.length > 0 && chunkOut.length > 0) {
        combined.push(...chunkOut.slice(1));
      } else {
        combined.push(...chunkOut);
      }
    }

    return anyMatched ? { points: combined, matched: true } : { points: pts, matched: false };
  }

  /** Split one segment into alternating dense runs and sparse gap batches, then snap all to roads */
  async function snapSingleSegment(rawSeg) {
    const pts = dedupePoints(rawSeg);
    if (pts.length < 2) {
      return { points: pts, routedGaps: 0, matchedRuns: 0, unroutedGaps: 0 };
    }

    // Partition edges into 'gap' (> threshold) vs 'dense' (<= threshold)
    const pieces = [];
    let i = 0;
    while (i < pts.length - 1) {
      const dist = haversineDistance(pts[i].lat, pts[i].lng, pts[i + 1].lat, pts[i + 1].lng);
      if (dist > GAP_ROUTE_THRESHOLD_M) {
        const start = i;
        while (
          i < pts.length - 1 &&
          haversineDistance(pts[i].lat, pts[i].lng, pts[i + 1].lat, pts[i + 1].lng) > GAP_ROUTE_THRESHOLD_M
        ) {
          i += 1;
        }
        pieces.push({ kind: 'gap', points: pts.slice(start, i + 1) });
      } else {
        const start = i;
        while (
          i < pts.length - 1 &&
          haversineDistance(pts[i].lat, pts[i].lng, pts[i + 1].lat, pts[i + 1].lng) <= GAP_ROUTE_THRESHOLD_M
        ) {
          i += 1;
        }
        pieces.push({ kind: 'dense', points: pts.slice(start, i + 1) });
      }
    }

    let routedGaps = 0;
    let matchedRuns = 0;
    let unroutedGaps = 0;
    const out = [];

    const appendPiece = (piecePts) => {
      if (!piecePts.length) return;
      if (out.length === 0) {
        out.push(...piecePts);
      } else {
        out.push(...piecePts.slice(1));
      }
    };

    for (const piece of pieces) {
      if (piece.kind === 'gap') {
        const wp = piece.points;
        for (let j = 0; j < wp.length - 1; j += MAX_ROUTE_WAYPOINTS - 1) {
          const batch = wp.slice(j, Math.min(wp.length, j + MAX_ROUTE_WAYPOINTS));
          const res = await routeWaypointBatch(batch);
          appendPiece(res.points);
          if (res.routed) routedGaps += batch.length - 1;
          else unroutedGaps += batch.length - 1;
        }
      } else {
        const res = await matchDenseRun(piece.points);
        appendPiece(res.points);
        if (res.matched) matchedRuns += 1;
      }
    }

    return { points: out, routedGaps, matchedRuns, unroutedGaps };
  }

  /** Fast local check: does this route contain any straight-line GPS gap (> threshold)? */
  function hasLargeGap(segments) {
    for (const seg of segments || []) {
      if (!Array.isArray(seg) || seg.length < 2) continue;
      for (let i = 1; i < seg.length; i++) {
        if (haversineDistance(seg[i - 1].lat, seg[i - 1].lng, seg[i].lat, seg[i].lng) > GAP_ROUTE_THRESHOLD_M) {
          return true;
        }
      }
    }
    return false;
  }

  /** Snap all segments of a trip to real roads (cached in-memory per coordinate hash) */
  async function snapSegmentsToRoads(segments) {
    const cleanSegs = (segments || []).filter((s) => Array.isArray(s) && s.length > 0);
    if (!cleanSegs.length) {
      return {
        segments: cleanSegs,
        distanceM: 0,
        routedGapCount: 0,
        matchedSubrunCount: 0,
        unroutedGapCount: 0,
        usedRoadRouting: false,
        hasUnroutedGap: false
      };
    }

    const cacheKey = hashSegments(cleanSegs);
    if (routeCache.has(cacheKey)) return routeCache.get(cacheKey);
    if (inflightMap.has(cacheKey)) return inflightMap.get(cacheKey);

    const promise = (async () => {
      const snappedSegments = [];
      let routedGapCount = 0;
      let matchedSubrunCount = 0;
      let unroutedGapCount = 0;

      for (const seg of cleanSegs) {
        const res = await snapSingleSegment(seg);
        snappedSegments.push(res.points.length ? res.points : seg);
        routedGapCount += res.routedGaps;
        matchedSubrunCount += res.matchedRuns;
        unroutedGapCount += res.unroutedGaps;
      }

      const result = {
        segments: snappedSegments,
        distanceM: sumSegmentDistance(snappedSegments),
        routedGapCount,
        matchedSubrunCount,
        unroutedGapCount,
        usedRoadRouting: routedGapCount > 0 || matchedSubrunCount > 0,
        hasUnroutedGap: unroutedGapCount > 0
      };

      // Only cache successful road matches so a temporary offline blip retries next time
      if (result.usedRoadRouting && !result.hasUnroutedGap) {
        setBounded(routeCache, cacheKey, result, CACHE_LIMIT);
      }
      return result;
    })().finally(() => {
      inflightMap.delete(cacheKey);
    });

    inflightMap.set(cacheKey, promise);
    return promise;
  }

  /** Helper to splice cached live gap-routes into raw tracker segments */
  function applyLiveGaps(rawSegments, gapMap) {
    if (!gapMap || gapMap.size === 0) return rawSegments;
    return (rawSegments || []).map((seg, segIdx) => {
      if (!Array.isArray(seg) || seg.length < 2) return seg;
      const out = [seg[0]];
      for (let i = 1; i < seg.length; i++) {
        const prev = seg[i - 1];
        const curr = seg[i];
        const key = `${segIdx}:${prev.ts}:${curr.ts}`;
        const roadPts = gapMap.get(key);
        if (roadPts && roadPts.length >= 2) {
          out.push(...roadPts.slice(1));
        } else {
          out.push(curr);
        }
      }
      return out;
    });
  }

  /** Build a real drivable road loop around (centerLat, centerLng) for Demo mode */
  async function buildDemoRoadLoop(centerLat, centerLng) {
    if (!Number.isFinite(centerLat) || !Number.isFinite(centerLng)) return null;
    const key = `${centerLat.toFixed(3)},${centerLng.toFixed(3)}`;
    if (demoLoopCache.has(key)) return demoLoopCache.get(key);

    const dLat = 0.0045; // ~500m
    const dLng = dLat / Math.max(0.2, Math.cos((centerLat * Math.PI) / 180));
    const candidates = [
      [
        [centerLat, centerLng],
        [centerLat + dLat, centerLng + dLng * 0.6],
        [centerLat + dLat * 0.1, centerLng + dLng * 1.15],
        [centerLat - dLat * 0.7, centerLng + dLng * 0.3],
        [centerLat, centerLng]
      ],
      // Fallback for linear highways / rural roads: clean ~1 km out-and-back
      [
        [centerLat, centerLng],
        [centerLat + dLat * 2.0, centerLng + dLng * 1.2],
        [centerLat, centerLng]
      ]
    ];

    for (const wps of candidates) {
      const coordStr = wps.map(([la, ln]) => `${ln.toFixed(6)},${la.toFixed(6)}`).join(';');
      const url = `${OSRM_BASE}/route/v1/driving/${coordStr}?overview=full&geometries=geojson&steps=false`;
      const data = await fetchJsonWithTimeout(url, 5000);
      const route = data && data.code === 'Ok' ? data.routes?.[0] : null;
      const coords = route?.geometry?.coordinates;
      const dist = Number(route?.distance) || 0;
      if (Array.isArray(coords) && coords.length >= 6 && dist >= 400 && dist <= 25000) {
        const loop = coords.map(([lng, lat]) => [lat, lng]);
        setBounded(demoLoopCache, key, loop, 16);
        return loop;
      }
    }

    return null;
  }

  global.WP_Routing = {
    GAP_ROUTE_THRESHOLD_M,
    hasLargeGap,
    routePair,
    snapSegmentsToRoads,
    applyLiveGaps,
    sumSegmentDistance,
    buildDemoRoadLoop
  };
})(window);
