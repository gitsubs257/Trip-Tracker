/* WayPulse — Hybrid storage: MongoDB Atlas API + offline-first localStorage fallback */
(function (global) {
  'use strict';

  const KEYS = {
    settings: 'waypulse_settings_v1',
    trips: 'waypulse_trips_v1',
    activeTrip: 'waypulse_active_trip_v1'
  };

  const DEFAULT_SETTINGS = {
    unit: 'kmh',          // 'kmh' | 'mph'
    theme: 'light',       // 'light' | 'dark'
    mapStyle: 'voyager',  // 'voyager' | 'light' | 'dark' | 'osm'
    wakeLock: true
  };

  let cloudConnected = false;
  let cloudStatus = 'checking'; // 'checking' | 'connected' | 'unconfigured' | 'error' | 'offline'
  let cloudMessage = 'Checking cloud sync...';
  let statusListeners = [];

  function emitCloudStatus() {
    const payload = { connected: cloudConnected, status: cloudStatus, message: cloudMessage };
    statusListeners.forEach((fn) => fn(payload));
  }

  function onCloudStatusChange(fn) {
    statusListeners.push(fn);
    fn({ connected: cloudConnected, status: cloudStatus, message: cloudMessage });
  }

  function safeRead(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  function safeWrite(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  function getSettings() {
    const saved = safeRead(KEYS.settings, {});
    return { ...DEFAULT_SETTINGS, ...saved };
  }

  function saveSettings(partial) {
    const next = { ...getSettings(), ...partial };
    safeWrite(KEYS.settings, next);
    return next;
  }

  function getTrips() {
    const trips = safeRead(KEYS.trips, []);
    return Array.isArray(trips) ? trips : [];
  }

  function setLocalTrips(trips) {
    safeWrite(KEYS.trips, Array.isArray(trips) ? trips.slice(0, 100) : []);
  }

  async function checkCloudHealth() {
    if (location.protocol === 'file:') {
      cloudConnected = false;
      cloudStatus = 'offline';
      cloudMessage = 'Saved locally on this device';
      emitCloudStatus();
      return false;
    }

    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (!res.ok) throw new Error('API unavailable');
      const data = await res.json();
      cloudConnected = data.db === 'connected';
      cloudStatus = data.db || 'offline';
      if (cloudConnected) {
        cloudMessage = `Synced with MongoDB Atlas (${data.database || 'waypulse'})`;
      } else if (data.db === 'unconfigured') {
        cloudMessage = 'Local storage (add MONGODB_URI in .env for Atlas sync)';
      } else if (data.db === 'error') {
        cloudMessage = 'MongoDB Atlas error — saving locally';
      } else {
        cloudMessage = 'Saved locally on this device';
      }
    } catch {
      cloudConnected = false;
      cloudStatus = 'offline';
      cloudMessage = 'Local storage (backend offline)';
    }
    emitCloudStatus();
    return cloudConnected;
  }

  async function loadTripsFromCloud() {
    const ok = await checkCloudHealth();
    if (!ok) return getTrips();

    try {
      const res = await fetch('/api/trips', { cache: 'no-store' });
      if (!res.ok) return getTrips();
      const data = await res.json();
      if (Array.isArray(data.trips)) {
        // Merge: if user had local trips created while offline, keep them in cache & push option
        const remoteTrips = data.trips;
        const remoteIds = new Set(remoteTrips.map((t) => t.id));
        const localOnly = getTrips().filter((t) => !remoteIds.has(t.id));
        const merged = [...localOnly, ...remoteTrips]
          .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))
          .slice(0, 100);
        setLocalTrips(merged);
        return merged;
      }
    } catch {
      // Fallback silently to localStorage cache
    }
    return getTrips();
  }

  async function syncLocalTripsToCloud() {
    if (!cloudConnected) return { ok: false, synced: 0 };
    const localTrips = getTrips();
    if (!localTrips.length) return { ok: true, synced: 0 };
    try {
      const res = await fetch('/api/trips/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trips: localTrips })
      });
      if (!res.ok) return { ok: false, synced: 0 };
      const data = await res.json();
      return { ok: true, synced: data.synced || 0 };
    } catch {
      return { ok: false, synced: 0 };
    }
  }

  function saveTrip(trip) {
    const trips = getTrips();
    const idx = trips.findIndex((t) => t.id === trip.id);
    if (idx >= 0) trips[idx] = trip;
    else trips.unshift(trip);
    setLocalTrips(trips);

    if (cloudConnected) {
      fetch('/api/trips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(trip)
      }).catch(() => {});
    }
    return trips;
  }

  function updateTripName(tripId, newName) {
    const cleanName = (newName || '').trim();
    const trips = getTrips();
    const target = trips.find((t) => t.id === tripId);
    if (target && cleanName) {
      target.name = cleanName;
      setLocalTrips(trips);
      if (cloudConnected) {
        fetch(`/api/trips/${encodeURIComponent(tripId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: cleanName })
        }).catch(() => {});
      }
    }
    return target;
  }

  function deleteTrip(tripId) {
    const trips = getTrips().filter((t) => t.id !== tripId);
    setLocalTrips(trips);
    if (cloudConnected) {
      fetch(`/api/trips/${encodeURIComponent(tripId)}`, {
        method: 'DELETE'
      }).catch(() => {});
    }
    return trips;
  }

  function clearTrips() {
    setLocalTrips([]);
    if (cloudConnected) {
      fetch('/api/trips', { method: 'DELETE' }).catch(() => {});
    }
  }

  function saveActiveTrip(snapshot) {
    if (!snapshot) {
      try { localStorage.removeItem(KEYS.activeTrip); } catch {}
      return;
    }
    safeWrite(KEYS.activeTrip, snapshot);
  }

  function getActiveTrip() {
    const snap = safeRead(KEYS.activeTrip, null);
    if (!snap || !Array.isArray(snap.segments)) return null;
    return snap;
  }

  function clearActiveTrip() {
    try { localStorage.removeItem(KEYS.activeTrip); } catch {}
  }

  function getCloudStatus() {
    return { connected: cloudConnected, status: cloudStatus, message: cloudMessage };
  }

  global.WP_Storage = {
    getSettings,
    saveSettings,
    getTrips,
    saveTrip,
    updateTripName,
    deleteTrip,
    clearTrips,
    saveActiveTrip,
    getActiveTrip,
    clearActiveTrip,
    checkCloudHealth,
    loadTripsFromCloud,
    syncLocalTripsToCloud,
    onCloudStatusChange,
    getCloudStatus
  };
})(window);
