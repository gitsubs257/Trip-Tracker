/* WayPulse — Pure utility helpers */
(function (global) {
  'use strict';

  const EARTH_RADIUS_M = 6371000;
  const KMH_TO_MPH = 0.621371;
  const KM_TO_MI = 0.621371;
  const M_TO_FT = 3.28084;

  function toRad(deg) {
    return (deg * Math.PI) / 180;
  }

  function toDeg(rad) {
    return (rad * 180) / Math.PI;
  }

  /** Haversine distance in meters between two lat/lng pairs */
  function haversineDistance(lat1, lng1, lat2, lng2) {
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return EARTH_RADIUS_M * c;
  }

  /** Bearing in degrees [0, 360) from point 1 to point 2 */
  function computeBearing(lat1, lng1, lat2, lng2) {
    const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
    const x =
      Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
      Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
  }

  function bearingToCompass(deg) {
    if (deg == null || Number.isNaN(deg)) return '--';
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
    return `${dirs[idx]} ${Math.round(deg)}°`;
  }

  /** Speed helpers (canonical unit internally is m/s) */
  function mpsToDisplaySpeed(mps, unit = 'kmh') {
    const kmh = Math.max(0, (mps || 0) * 3.6);
    return unit === 'mph' ? kmh * KMH_TO_MPH : kmh;
  }

  function metersToDisplayDistance(meters, unit = 'kmh') {
    const km = Math.max(0, (meters || 0) / 1000);
    return unit === 'mph' ? km * KM_TO_MI : km;
  }

  function speedUnitLabel(unit = 'kmh') {
    return unit === 'mph' ? 'mph' : 'km/h';
  }

  function distUnitLabel(unit = 'kmh') {
    return unit === 'mph' ? 'mi' : 'km';
  }

  function formatAltitude(meters, unit = 'kmh') {
    if (meters == null || !Number.isFinite(meters)) return '--';
    if (unit === 'mph') return `${Math.round(meters * M_TO_FT)} ft`;
    return `${Math.round(meters)} m`;
  }

  function formatAccuracy(meters, unit = 'kmh') {
    if (meters == null || !Number.isFinite(meters)) return '--';
    if (unit === 'mph') return `±${Math.round(meters * M_TO_FT)} ft`;
    return `±${Math.round(meters)} m`;
  }

  function formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    if (hrs > 0) return `${hrs}:${pad(mins)}:${pad(secs)}`;
    return `${pad(mins)}:${pad(secs)}`;
  }

  function formatDateTime(ts) {
    if (!ts) return '';
    try {
      return new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      }).format(new Date(ts));
    } catch {
      return new Date(ts).toLocaleString();
    }
  }

  function defaultTripName(ts = Date.now(), isDemo = false) {
    const d = new Date(ts);
    const h = d.getHours();
    let part = 'Trip';
    if (h >= 5 && h < 12) part = 'Morning Trip';
    else if (h >= 12 && h < 17) part = 'Afternoon Trip';
    else if (h >= 17 && h < 21) part = 'Evening Trip';
    else part = 'Night Trip';
    return isDemo ? `Demo ${part}` : part;
  }

  function uid() {
    return `trip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function escapeXml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function tripToGpx(trip) {
    const name = escapeXml(trip.name || 'WayPulse Trip');
    const created = new Date(trip.startedAt || Date.now()).toISOString();
    const segments = Array.isArray(trip.segments) && trip.segments.length
      ? trip.segments
      : [trip.points || []];

    const trkSegsXml = segments
      .filter((seg) => seg.length > 0)
      .map((seg) => {
        const pts = seg.map((p) => {
          const ele = p.alt != null ? `<ele>${Number(p.alt).toFixed(1)}</ele>` : '';
          const time = p.ts ? `<time>${new Date(p.ts).toISOString()}</time>` : '';
          const spd = p.speed != null ? `<extensions><speed>${Number(p.speed).toFixed(2)}</speed></extensions>` : '';
          return `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}">${ele}${time}${spd}</trkpt>`;
        }).join('\n');
        return `    <trkseg>\n${pts}\n    </trkseg>`;
      })
      .join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="WayPulse Trip Tracker" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${name}</name>
    <time>${created}</time>
  </metadata>
  <trk>
    <name>${name}</name>
${trkSegsXml}
  </trk>
</gpx>`;
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 100);
  }

  function sanitizeFilename(name) {
    return (name || 'waypulse-trip')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 48) || 'waypulse-trip';
  }

  function showToast(message, durationMs = 2600) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, durationMs);
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = String(str ?? '');
    return div.innerHTML;
  }

  /** Compute the speed (m/s) the vehicle spent the most time travelling at (5 km/h mode bucket) */
  function computeMostTravelledSpeed(segments, fallbackMps = 0) {
    const segs = Array.isArray(segments) ? segments : [];
    const bins = new Map(); // binIdx -> { weight, weightedSum }
    const BIN_SIZE_KMH = 5;

    for (const seg of segs) {
      if (!Array.isArray(seg) || seg.length === 0) continue;
      for (let i = 0; i < seg.length; i++) {
        const pt = seg[i];
        if (!pt || !Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) continue;

        let speedMps = pt.speed != null && Number.isFinite(Number(pt.speed))
          ? Number(pt.speed)
          : null;
        let weight = 1;

        if (i > 0) {
          const prev = seg[i - 1];
          const dtSec = prev && Number.isFinite(pt.ts) && Number.isFinite(prev.ts)
            ? (pt.ts - prev.ts) / 1000
            : NaN;
          if (Number.isFinite(dtSec) && dtSec > 0) {
            weight = Math.min(15, Math.max(0.5, dtSec));
          }
          if (speedMps == null && prev && Number.isFinite(dtSec) && dtSec >= 0.2 && dtSec <= 60) {
            speedMps = haversineDistance(prev.lat, prev.lng, pt.lat, pt.lng) / dtSec;
          }
        }

        // Ignore stops (< ~2.2 km/h) and unrealistic spikes (> 324 km/h)
        if (speedMps == null || !Number.isFinite(speedMps) || speedMps < 0.6 || speedMps > 90) {
          continue;
        }

        const kmh = speedMps * 3.6;
        const bin = Math.floor(kmh / BIN_SIZE_KMH);
        const cur = bins.get(bin) || { weight: 0, weightedSum: 0 };
        cur.weight += weight;
        cur.weightedSum += speedMps * weight;
        bins.set(bin, cur);
      }
    }

    let best = null;
    for (const bucket of bins.values()) {
      if (!best || bucket.weight > best.weight) {
        best = bucket;
      }
    }
    if (best && best.weight > 0) {
      return best.weightedSum / best.weight;
    }
    return Math.max(0, Number(fallbackMps) || 0);
  }

  /** Produce a tiny simplified [[lat, lng], ...] preview per segment (< 1KB) for History mini-maps */
  function buildPreviewSegments(segments, maxTotalPoints = 64) {
    const valid = (Array.isArray(segments) ? segments : [])
      .filter((s) => Array.isArray(s) && s.length > 0);
    if (!valid.length) return [];

    const total = valid.reduce((sum, s) => sum + s.length, 0);
    const out = [];

    for (const seg of valid) {
      const share = Math.max(2, Math.round((seg.length / total) * maxTotalPoints));
      if (seg.length <= share) {
        out.push(seg.map((p) => [
          Number(Number(p.lat).toFixed(5)),
          Number(Number(p.lng).toFixed(5))
        ]));
      } else {
        const picked = [];
        for (let i = 0; i < share; i++) {
          const idx = i === share - 1
            ? seg.length - 1
            : Math.round((i / (share - 1)) * (seg.length - 1));
          const p = seg[idx];
          picked.push([
            Number(Number(p.lat).toFixed(5)),
            Number(Number(p.lng).toFixed(5))
          ]);
        }
        out.push(picked);
      }
    }
    return out;
  }

  global.WP_Utils = {
    haversineDistance,
    computeBearing,
    bearingToCompass,
    mpsToDisplaySpeed,
    metersToDisplayDistance,
    speedUnitLabel,
    distUnitLabel,
    formatAltitude,
    formatAccuracy,
    formatDuration,
    formatDateTime,
    defaultTripName,
    uid,
    tripToGpx,
    downloadFile,
    sanitizeFilename,
    showToast,
    escapeHtml,
    computeMostTravelledSpeed,
    buildPreviewSegments
  };
})(window);
