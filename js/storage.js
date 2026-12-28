/* WayPulse — Hybrid per-user storage: Account-synced MongoDB Atlas API + offline-first localStorage */
(function (global) {
  'use strict';

  const KEYS = {
    settings: 'waypulse_settings_v1',
    legacyTrips: 'waypulse_trips_v1',
    guestTrips: 'waypulse_trips_guest_v1',
    userTripsPrefix: 'waypulse_trips_user_',
    activeTrip: 'waypulse_active_trip_v1'
  };

  const DEFAULT_SETTINGS = {
    unit: 'kmh',          // 'kmh' | 'mph'
    theme: 'light',       // 'light' | 'dark'
    mapStyle: 'voyager',  // 'voyager' | 'light' | 'dark' | 'osm'
    wakeLock: true
  };

  let currentUser = null;
  let dbStatus = 'checking'; // 'checking' | 'connected' | 'unconfigured' | 'error' | 'offline'
  let cloudConnected = false;
  let cloudMessage = 'Checking cloud sync...';
  const statusListeners = [];
  const authListeners = [];
  const tripDetailCache = new Map(); // in-memory cache for fetched full trips

  function activeTripsKey() {
    return currentUser ? `${KEYS.userTripsPrefix}${currentUser.id}` : KEYS.guestTrips;
  }

  function emitCloudStatus() {
    const payload = getCloudStatus();
    statusListeners.forEach((fn) => fn(payload));
  }

  function emitAuthChange() {
    authListeners.forEach((fn) => fn(currentUser));
  }

  function onCloudStatusChange(fn) {
    statusListeners.push(fn);
    fn(getCloudStatus());
  }

  function onAuthChange(fn) {
    authListeners.push(fn);
    fn(currentUser);
  }

  function getCloudStatus() {
    return {
      connected: cloudConnected,
      status: dbStatus,
      authenticated: Boolean(currentUser),
      user: currentUser,
      message: cloudMessage
    };
  }

  function getUser() {
    return currentUser;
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

  // One-time read migration from legacy v1 guest key
  function getGuestTrips() {
    const guest = safeRead(KEYS.guestTrips, null);
    if (Array.isArray(guest)) return guest;
    const legacy = safeRead(KEYS.legacyTrips, []);
    return Array.isArray(legacy) ? legacy : [];
  }

  function clearGuestTrips() {
    try {
      localStorage.removeItem(KEYS.guestTrips);
      localStorage.removeItem(KEYS.legacyTrips);
    } catch {}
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
    if (!currentUser) return getGuestTrips();
    const trips = safeRead(activeTripsKey(), []);
    return Array.isArray(trips) ? trips : [];
  }

  function setLocalTrips(trips) {
    const list = Array.isArray(trips) ? trips.slice(0, 200) : [];
    const ok = safeWrite(activeTripsKey(), list);
    if (!ok && list.length > 0) {
      // Storage quota safeguard: strip heavy segment arrays from older trips to preserve metadata
      const slim = list.map((t, idx) => {
        if (idx < 5) return t;
        const { segments: _omit, ...meta } = t;
        return meta;
      });
      safeWrite(activeTripsKey(), slim);
    }
  }

  function updateCloudMessage() {
    if (dbStatus === 'offline') {
      cloudMessage = 'Offline — saved locally on this device';
    } else if (dbStatus === 'unconfigured') {
      cloudMessage = 'Local storage (cloud DB not configured)';
    } else if (dbStatus === 'error') {
      cloudMessage = 'Cloud temporarily unavailable — saving locally';
    } else if (dbStatus === 'connected') {
      cloudMessage = currentUser
        ? `Synced across devices (${currentUser.email})`
        : 'Sign in to sync trips across devices';
    } else {
      cloudMessage = 'Checking cloud sync...';
    }
  }

  async function apiJson(url, options = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      ...options
    });
    let data = {};
    try {
      data = await res.json();
    } catch {}
    return { ok: res.ok, status: res.status, data };
  }

  async function checkSessionAndCloud() {
    if (location.protocol === 'file:') {
      dbStatus = 'offline';
      cloudConnected = false;
      currentUser = null;
      updateCloudMessage();
      emitAuthChange();
      emitCloudStatus();
      return { connected: false, user: null };
    }

    try {
      const { ok, data } = await apiJson('/api/auth/me');
      if (!ok) throw new Error('API unavailable');
      dbStatus = data.db || 'offline';
      cloudConnected = dbStatus === 'connected';
      currentUser = cloudConnected ? (data.user || null) : null;
    } catch {
      dbStatus = 'offline';
      cloudConnected = false;
    }
    updateCloudMessage();
    emitAuthChange();
    emitCloudStatus();
    return { connected: cloudConnected, user: currentUser };
  }

  async function register({ name, email, password }) {
    try {
      const { ok, data } = await apiJson('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name, email, password })
      });
      if (!ok) {
        return { ok: false, error: data.error || 'Could not create account.' };
      }
      currentUser = data.user;
      dbStatus = 'connected';
      cloudConnected = true;
      updateCloudMessage();
      emitAuthChange();
      emitCloudStatus();
      const guestSynced = await migrateGuestTripsToAccount();
      await loadTripsFromCloud();
      return { ok: true, user: currentUser, guestSynced };
    } catch {
      return { ok: false, error: 'Network error. Please check your connection.' };
    }
  }

  async function login({ email, password }) {
    try {
      const { ok, data } = await apiJson('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
      });
      if (!ok) {
        return { ok: false, error: data.error || 'Invalid email or password.' };
      }
      currentUser = data.user;
      dbStatus = 'connected';
      cloudConnected = true;
      tripDetailCache.clear();
      updateCloudMessage();
      emitAuthChange();
      emitCloudStatus();
      const guestSynced = await migrateGuestTripsToAccount();
      await loadTripsFromCloud();
      return { ok: true, user: currentUser, guestSynced };
    } catch {
      return { ok: false, error: 'Network error. Please check your connection.' };
    }
  }

  async function logout() {
    try {
      await apiJson('/api/auth/logout', { method: 'POST' });
    } catch {}
    currentUser = null;
    tripDetailCache.clear();
    updateCloudMessage();
    emitAuthChange();
    emitCloudStatus();
  }

  async function migrateGuestTripsToAccount() {
    if (!currentUser || !cloudConnected) return 0;
    const guestTrips = getGuestTrips().filter((t) => Array.isArray(t.segments) && t.segments.length > 0);
    if (!guestTrips.length) return 0;
    try {
      const { ok, data } = await apiJson('/api/trips/bulk', {
        method: 'POST',
        body: JSON.stringify({ trips: guestTrips })
      });
      if (ok) {
        clearGuestTrips();
        return data.synced || 0;
      }
    } catch {}
    return 0;
  }

  async function loadTripsFromCloud() {
    const status = await checkSessionAndCloud();
    if (!status.connected || !status.user) return getTrips();

    try {
      const { ok, data } = await apiJson('/api/trips');
      if (!ok || !Array.isArray(data.trips)) return getTrips();

      const localTrips = getTrips();
      const localById = new Map(localTrips.map((t) => [t.id, t]));
      const remoteTrips = data.trips;
      const remoteIds = new Set(remoteTrips.map((t) => t.id));

      // Keep any offline-pending local trips that haven't reached the server yet
      const localOnly = localTrips.filter((t) => !remoteIds.has(t.id) && t.syncPending);

      // Merge remote summary metadata with any already-cached segments locally
      const mergedRemote = remoteTrips.map((rt) => {
        const cached = localById.get(rt.id);
        const mem = tripDetailCache.get(rt.id);
        const segments = mem?.segments || cached?.segments;
        return segments ? { ...rt, segments } : rt;
      });

      const merged = [...localOnly, ...mergedRemote]
        .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))
        .slice(0, 200);
      setLocalTrips(merged);

      // Automatically flush pending offline trips when back online
      if (localOnly.length > 0) {
        syncPendingTrips().catch(() => {});
      }
      return merged;
    } catch {
      return getTrips();
    }
  }

  async function ensureTripDetails(tripId) {
    if (!tripId) return null;
    const mem = tripDetailCache.get(tripId);
    if (mem && Array.isArray(mem.segments)) return mem;

    const trips = getTrips();
    const local = trips.find((t) => t.id === tripId);
    if (local && Array.isArray(local.segments)) {
      tripDetailCache.set(tripId, local);
      return local;
    }

    if (!currentUser || !cloudConnected) return local || null;

    try {
      const { ok, data } = await apiJson(`/api/trips/${encodeURIComponent(tripId)}`);
      if (!ok || !data.trip) return local || null;
      const fullTrip = data.trip;
      tripDetailCache.set(tripId, fullTrip);

      // Cache full trip inside local list so repeat views & offline opens work instantly
      const idx = trips.findIndex((t) => t.id === tripId);
      if (idx >= 0) {
        trips[idx] = { ...trips[idx], ...fullTrip };
        setLocalTrips(trips);
      }
      return fullTrip;
    } catch {
      return local || null;
    }
  }

  async function syncPendingTrips() {
    if (!cloudConnected || !currentUser) return { ok: false, synced: 0 };
    const trips = getTrips();
    const toSync = trips.filter((t) => t.syncPending && Array.isArray(t.segments));
    if (!toSync.length) return { ok: true, synced: 0 };
    try {
      const { ok, data } = await apiJson('/api/trips/bulk', {
        method: 'POST',
        body: JSON.stringify({ trips: toSync })
      });
      if (!ok) return { ok: false, synced: 0 };
      const syncedIds = new Set(toSync.map((t) => t.id));
      const updated = getTrips().map((t) => (syncedIds.has(t.id) ? { ...t, syncPending: false } : t));
      setLocalTrips(updated);
      return { ok: true, synced: data.synced || toSync.length };
    } catch {
      return { ok: false, synced: 0 };
    }
  }

  async function syncLocalTripsToCloud() {
    if (!cloudConnected || !currentUser) return { ok: false, synced: 0 };
    const localTrips = getTrips().filter((t) => Array.isArray(t.segments) && t.segments.length > 0);
    if (!localTrips.length) return { ok: true, synced: 0 };
    try {
      const { ok, data } = await apiJson('/api/trips/bulk', {
        method: 'POST',
        body: JSON.stringify({ trips: localTrips })
      });
      if (!ok) return { ok: false, synced: 0 };
      const updated = getTrips().map((t) => ({ ...t, syncPending: false }));
      setLocalTrips(updated);
      return { ok: true, synced: data.synced || 0 };
    } catch {
      return { ok: false, synced: 0 };
    }
  }

  function saveTrip(trip) {
    const canCloud = cloudConnected && Boolean(currentUser);
    const localCopy = canCloud ? { ...trip, syncPending: true } : { ...trip };
    tripDetailCache.set(trip.id, trip);

    const trips = getTrips();
    const idx = trips.findIndex((t) => t.id === trip.id);
    if (idx >= 0) trips[idx] = localCopy;
    else trips.unshift(localCopy);
    setLocalTrips(trips);

    if (canCloud) {
      apiJson('/api/trips', {
        method: 'POST',
        body: JSON.stringify(trip)
      }).then(({ ok }) => {
        if (ok) {
          const latest = getTrips().map((t) => (t.id === trip.id ? { ...t, syncPending: false } : t));
          setLocalTrips(latest);
        }
      }).catch(() => {});
    }
    return trips;
  }

  function handleAuthExpiry(status) {
    if (status === 401 && currentUser) {
      currentUser = null;
      tripDetailCache.clear();
      updateCloudMessage();
      emitAuthChange();
      emitCloudStatus();
      return true;
    }
    return false;
  }

  function updateTripName(tripId, newName) {
    const cleanName = (newName || '').trim();
    const trips = getTrips();
    const target = trips.find((t) => t.id === tripId);
    if (target && cleanName) {
      target.name = cleanName;
      setLocalTrips(trips);
      const cached = tripDetailCache.get(tripId);
      if (cached) cached.name = cleanName;
      if (cloudConnected && currentUser) {
        apiJson(`/api/trips/${encodeURIComponent(tripId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: cleanName })
        }).then(({ ok, status }) => {
          if (!ok) handleAuthExpiry(status);
        }).catch(() => {});
      }
    }
    return target;
  }

  function restoreTrip(trip) {
    if (!trip || !trip.id) return getTrips();
    const trips = getTrips();
    if (!trips.some((t) => t.id === trip.id)) {
      trips.push(trip);
      trips.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
      setLocalTrips(trips);
    }
    if (Array.isArray(trip.segments)) {
      tripDetailCache.set(trip.id, trip);
    }
    return trips;
  }

  function deleteTrip(tripId, options = {}) {
    const skipCloud = Boolean(options.skipCloud);
    tripDetailCache.delete(tripId);
    const trips = getTrips().filter((t) => t.id !== tripId);
    setLocalTrips(trips);
    if (!skipCloud && cloudConnected && currentUser) {
      apiJson(`/api/trips/${encodeURIComponent(tripId)}`, {
        method: 'DELETE'
      }).then(({ ok, status }) => {
        if (!ok) handleAuthExpiry(status);
      }).catch(() => {});
    }
    return trips;
  }

  function commitTripDelete(tripId) {
    if (cloudConnected && currentUser) {
      apiJson(`/api/trips/${encodeURIComponent(tripId)}`, {
        method: 'DELETE'
      }).then(({ ok, status }) => {
        if (!ok) handleAuthExpiry(status);
      }).catch(() => {});
    }
  }

  function clearTrips() {
    tripDetailCache.clear();
    setLocalTrips([]);
    if (cloudConnected && currentUser) {
      apiJson('/api/trips', { method: 'DELETE' }).catch(() => {});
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

  global.WP_Storage = {
    getSettings,
    saveSettings,
    getTrips,
    getUser,
    saveTrip,
    updateTripName,
    restoreTrip,
    deleteTrip,
    commitTripDelete,
    clearTrips,
    ensureTripDetails,
    saveActiveTrip,
    getActiveTrip,
    clearActiveTrip,
    checkSessionAndCloud,
    loadTripsFromCloud,
    syncPendingTrips,
    syncLocalTripsToCloud,
    register,
    login,
    logout,
    onCloudStatusChange,
    onAuthChange,
    getCloudStatus
  };
})(window);
