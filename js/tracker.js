/* WayPulse — Core GPS Trip Tracker Engine & Realistic Demo Simulator */
(function (global) {
  'use strict';

  const { haversineDistance, computeBearing, defaultTripName, uid } = global.WP_Utils;

  // Scenic road loop around Cubbon Park / Vidhana Soudha / MG Road, Bengaluru (used as fallback if no GPS fix yet)
  const DEFAULT_DEMO_LOOP = [
    [12.9763, 77.5929],
    [12.9776, 77.5912],
    [12.9792, 77.5906],
    [12.9804, 77.5919],
    [12.9809, 77.5944],
    [12.9806, 77.5971],
    [12.9794, 77.5994],
    [12.9778, 77.6012],
    [12.9759, 77.6020],
    [12.9742, 77.6009],
    [12.9730, 77.5988],
    [12.9727, 77.5960],
    [12.9738, 77.5939],
    [12.9751, 77.5927],
    [12.9763, 77.5929]
  ];

  // Filter thresholds to suppress stationary GPS jitter while remaining responsive
  const MAX_ACCEPTABLE_ACCURACY_M = 80;
  const MIN_MOVEMENT_M = 2.5;
  const STATIONARY_SPEED_MPS = 0.6; // ~2.1 km/h

  class TripTracker {
    constructor(callbacks = {}) {
      this.onStateChange = callbacks.onStateChange || (() => {});
      this.onTelemetry = callbacks.onTelemetry || (() => {});
      this.onPoint = callbacks.onPoint || (() => {});
      this.onPosition = callbacks.onPosition || (() => {});
      this.onGpsStatus = callbacks.onGpsStatus || (() => {});
      this.onError = callbacks.onError || (() => {});
      this.onPersist = callbacks.onPersist || (() => {});

      this.state = 'idle'; // 'idle' | 'tracking' | 'paused'
      this.isDemo = false;
      this.watchId = null;
      this.timerId = null;
      this.simTimerId = null;
      this.wakeLockSentinel = null;
      this.keepScreenAwake = true;

      this.tripId = null;
      this.tripName = '';
      this.startedAt = null;
      this.segmentStartedAt = null;
      this.pauseStartedAt = null;
      this.movingMsAccum = 0;
      this.pausedMsAccum = 0;

      this.distanceM = 0;
      this.currentSpeedMps = 0;
      this.maxSpeedMps = 0;
      this.headingDeg = null;
      this.altitudeM = null;
      this.accuracyM = null;

      this.segments = [];
      this.lastPoint = null;
      this.lastKnownPosition = null;
      this.lastGpsEventTs = 0;
      this.needsNewSegment = false;
      this.totalPoints = 0;

      // Demo simulation state (distance-accurate along route loop)
      this.demoPath = [];
      this.demoLegDistances = [];
      this.demoTotalLen = 0;
      this.demoDistAlong = 0;
      this.demoLastTickMs = null;
    }

    setKeepScreenAwake(enabled) {
      this.keepScreenAwake = Boolean(enabled);
      if (this.state === 'tracking') {
        if (this.keepScreenAwake) this._requestWakeLock();
        else this._releaseWakeLock();
      }
    }

    async _requestWakeLock() {
      if (!this.keepScreenAwake || !('wakeLock' in navigator)) return;
      try {
        if (!this.wakeLockSentinel) {
          this.wakeLockSentinel = await navigator.wakeLock.request('screen');
          this.wakeLockSentinel.addEventListener('release', () => {
            this.wakeLockSentinel = null;
          });
        }
      } catch {
        // Wake Lock may be denied by battery saver or browser policy — non-fatal
      }
    }

    async _releaseWakeLock() {
      if (this.wakeLockSentinel) {
        try { await this.wakeLockSentinel.release(); } catch {}
        this.wakeLockSentinel = null;
      }
    }

    /** Probe user's initial location cleanly on load (without starting a trip) */
    locateOnce() {
      if (!navigator.geolocation) {
        this.onGpsStatus('unavailable', 'No GPS');
        return;
      }
      this.onGpsStatus('searching', 'Locating');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const { latitude, longitude, accuracy, heading, altitude } = pos.coords;
          this.lastKnownPosition = { lat: latitude, lng: longitude, accuracy, heading, altitude };
          this.accuracyM = accuracy;
          this.altitudeM = altitude;
          this.headingDeg = heading;
          this._emitGpsQuality(accuracy);
          this.onPosition({ lat: latitude, lng: longitude, accuracy, heading, altitude, forceCenter: true });
        },
        () => {
          this.onGpsStatus('idle', 'GPS');
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
      );
    }

    _emitGpsQuality(accuracy) {
      if (this.isDemo) {
        this.onGpsStatus('demo', 'Demo');
        return;
      }
      if (accuracy == null || !Number.isFinite(accuracy)) {
        this.onGpsStatus('idle', 'GPS');
      } else if (accuracy <= 18) {
        this.onGpsStatus('good', `${Math.round(accuracy)}m`);
      } else if (accuracy <= 45) {
        this.onGpsStatus('fair', `${Math.round(accuracy)}m`);
      } else {
        this.onGpsStatus('poor', `${Math.round(accuracy)}m`);
      }
    }

    startTrip() {
      if (!navigator.geolocation) {
        this.onError('Geolocation is not supported on this browser. Try Demo mode to preview live tracking!');
        return false;
      }

      this._resetData();
      this.isDemo = false;
      this.tripId = uid();
      this.startedAt = Date.now();
      this.tripName = defaultTripName(this.startedAt, false);
      this.segmentStartedAt = this.startedAt;
      this.state = 'tracking';
      this.segments = [[]];
      this.needsNewSegment = false;

      this._startClock();
      this._startGpsWatch();
      this._requestWakeLock();
      this.onGpsStatus('searching', 'Locking');
      this.onStateChange(this.state, { isDemo: false });
      this._emitTelemetry();
      this._persistSnapshot();
      return true;
    }

    startDemoTrip() {
      this._resetData();
      this.isDemo = true;
      this.tripId = uid();
      this.startedAt = Date.now();
      this.tripName = defaultTripName(this.startedAt, true);
      this.segmentStartedAt = this.startedAt;
      this.state = 'tracking';
      this.segments = [[]];
      this.needsNewSegment = false;

      // Center demo loop around user's known GPS point if available, else default Cubbon Park loop
      if (this.lastKnownPosition) {
        const baseLat = this.lastKnownPosition.lat;
        const baseLng = this.lastKnownPosition.lng;
        const origLat = DEFAULT_DEMO_LOOP[0][0];
        const origLng = DEFAULT_DEMO_LOOP[0][1];
        this.demoPath = DEFAULT_DEMO_LOOP.map(([lat, lng]) => [
          baseLat + (lat - origLat),
          baseLng + (lng - origLng)
        ]);
      } else {
        this.demoPath = DEFAULT_DEMO_LOOP.map((p) => [...p]);
      }
      this._prepareDemoLoop();

      this._startClock();
      this._startDemoLoop();
      this._requestWakeLock();
      this.onGpsStatus('demo', 'Demo');
      this.onStateChange(this.state, { isDemo: true });
      this._emitTelemetry();
      this._persistSnapshot();
      return true;
    }

    _prepareDemoLoop() {
      this.demoLegDistances = [];
      this.demoTotalLen = 0;
      for (let i = 0; i < this.demoPath.length - 1; i++) {
        const a = this.demoPath[i];
        const b = this.demoPath[i + 1];
        const d = haversineDistance(a[0], a[1], b[0], b[1]);
        this.demoLegDistances.push(d);
        this.demoTotalLen += d;
      }
      this.demoDistAlong = 0;
      this.demoLastTickMs = null;
    }

    _sampleDemoPoint(distAlong) {
      if (!this.demoTotalLen) return { lat: this.demoPath[0][0], lng: this.demoPath[0][1], heading: 0 };
      let remaining = ((distAlong % this.demoTotalLen) + this.demoTotalLen) % this.demoTotalLen;
      for (let i = 0; i < this.demoLegDistances.length; i++) {
        const legLen = this.demoLegDistances[i];
        if (remaining <= legLen || i === this.demoLegDistances.length - 1) {
          const t = legLen > 0 ? Math.min(1, remaining / legLen) : 0;
          const a = this.demoPath[i];
          const b = this.demoPath[i + 1];
          return {
            lat: a[0] + (b[0] - a[0]) * t,
            lng: a[1] + (b[1] - a[1]) * t,
            heading: computeBearing(a[0], a[1], b[0], b[1])
          };
        }
        remaining -= legLen;
      }
      return { lat: this.demoPath[0][0], lng: this.demoPath[0][1], heading: 0 };
    }

    pauseTrip() {
      if (this.state !== 'tracking') return;
      const now = Date.now();
      if (this.segmentStartedAt) {
        this.movingMsAccum += now - this.segmentStartedAt;
        this.segmentStartedAt = null;
      }
      this.pauseStartedAt = now;
      this.currentSpeedMps = 0;
      this.state = 'paused';
      this.needsNewSegment = true;

      if (this.isDemo) {
        this._stopDemoLoop();
      }
      this._releaseWakeLock();
      this.onStateChange(this.state, { isDemo: this.isDemo });
      this._emitTelemetry();
      this._persistSnapshot();
    }

    resumeTrip() {
      if (this.state !== 'paused') return;
      const now = Date.now();
      if (this.pauseStartedAt) {
        this.pausedMsAccum += now - this.pauseStartedAt;
        this.pauseStartedAt = null;
      }
      this.segmentStartedAt = now;
      this.state = 'tracking';
      this.needsNewSegment = true;
      this.lastPoint = null;

      if (this.isDemo) {
        this._startDemoLoop();
      } else if (this.watchId == null) {
        this._startGpsWatch();
      }

      this._requestWakeLock();
      this.onStateChange(this.state, { isDemo: this.isDemo });
      this._emitTelemetry();
      this._persistSnapshot();
    }

    stopTrip() {
      if (this.state === 'idle') return null;

      const now = Date.now();
      if (this.state === 'tracking' && this.segmentStartedAt) {
        this.movingMsAccum += now - this.segmentStartedAt;
      } else if (this.state === 'paused' && this.pauseStartedAt) {
        this.pausedMsAccum += now - this.pauseStartedAt;
      }

      const movingMs = Math.max(0, this.movingMsAccum);
      const pausedMs = Math.max(0, this.pausedMsAccum);
      const avgSpeedMps = movingMs > 1000 ? this.distanceM / (movingMs / 1000) : 0;

      const cleanSegments = this.segments.filter((seg) => seg.length > 0);
      const completedTrip = {
        id: this.tripId || uid(),
        name: this.tripName || defaultTripName(this.startedAt || now, this.isDemo),
        startedAt: this.startedAt || now,
        endedAt: now,
        isDemo: this.isDemo,
        distanceM: this.distanceM,
        movingMs,
        pausedMs,
        avgSpeedMps,
        maxSpeedMps: this.maxSpeedMps,
        pointCount: this.totalPoints,
        segments: cleanSegments
      };

      this._stopAllWatchers();
      this._releaseWakeLock();
      this._resetData();
      this.isDemo = false;
      this.state = 'idle';
      this.accuracyM = this.lastKnownPosition?.accuracy ?? null;
      this.altitudeM = this.lastKnownPosition?.altitude ?? null;
      this.headingDeg = this.lastKnownPosition?.heading ?? null;
      this._emitGpsQuality(this.accuracyM);
      this.onStateChange('idle', { isDemo: false });
      this._emitTelemetry();
      this.onPersist(null);
      return completedTrip;
    }

    discardTrip() {
      this._stopAllWatchers();
      this._releaseWakeLock();
      this._resetData();
      this.state = 'idle';
      this.isDemo = false;
      this.accuracyM = this.lastKnownPosition?.accuracy ?? null;
      this.altitudeM = this.lastKnownPosition?.altitude ?? null;
      this.headingDeg = this.lastKnownPosition?.heading ?? null;
      this._emitGpsQuality(this.accuracyM);
      this.onStateChange('idle', { isDemo: false });
      this._emitTelemetry();
      this.onPersist(null);
    }

    /** Restore a previously saved active trip snapshot as PAUSED so user can resume cleanly */
    restoreSnapshot(snap) {
      if (!snap) return false;
      this._stopAllWatchers();
      this._resetData();

      this.tripId = snap.tripId || uid();
      this.tripName = snap.tripName || defaultTripName(snap.startedAt, snap.isDemo);
      this.startedAt = snap.startedAt || Date.now();
      this.isDemo = Boolean(snap.isDemo);
      this.movingMsAccum = snap.movingMsAccum || 0;
      this.pausedMsAccum = snap.pausedMsAccum || 0;
      this.distanceM = snap.distanceM || 0;
      this.maxSpeedMps = snap.maxSpeedMps || 0;
      this.segments = Array.isArray(snap.segments) && snap.segments.length ? snap.segments : [[]];
      this.totalPoints = this.segments.reduce((sum, s) => sum + s.length, 0);
      this.pauseStartedAt = Date.now();
      this.state = 'paused';
      this.needsNewSegment = true;

      this._startClock();
      this.onStateChange('paused', { isDemo: this.isDemo });
      this._emitTelemetry();
      if (this.isDemo) this.onGpsStatus('demo', 'Demo');
      return true;
    }

    getTelemetry() {
      const now = Date.now();
      const movingMs =
        this.movingMsAccum +
        (this.state === 'tracking' && this.segmentStartedAt ? now - this.segmentStartedAt : 0);
      const pausedMs =
        this.pausedMsAccum +
        (this.state === 'paused' && this.pauseStartedAt ? now - this.pauseStartedAt : 0);
      const avgSpeedMps = movingMs > 1000 ? this.distanceM / (movingMs / 1000) : 0;

      return {
        state: this.state,
        isDemo: this.isDemo,
        currentSpeedMps: this.currentSpeedMps,
        avgSpeedMps,
        maxSpeedMps: this.maxSpeedMps,
        distanceM: this.distanceM,
        movingMs,
        pausedMs,
        headingDeg: this.headingDeg,
        altitudeM: this.altitudeM,
        accuracyM: this.accuracyM,
        pointCount: this.totalPoints
      };
    }

    _resetData() {
      this.tripId = null;
      this.tripName = '';
      this.startedAt = null;
      this.segmentStartedAt = null;
      this.pauseStartedAt = null;
      this.movingMsAccum = 0;
      this.pausedMsAccum = 0;
      this.distanceM = 0;
      this.currentSpeedMps = 0;
      this.maxSpeedMps = 0;
      this.segments = [];
      this.lastPoint = null;
      this.needsNewSegment = false;
      this.totalPoints = 0;
    }

    _startClock() {
      if (this.timerId) clearInterval(this.timerId);
      this.timerId = setInterval(() => {
        if (this.state !== 'idle') {
          this._emitTelemetry();
        }
      }, 500);
    }

    _stopAllWatchers() {
      if (this.timerId) {
        clearInterval(this.timerId);
        this.timerId = null;
      }
      if (this.watchId != null && navigator.geolocation) {
        navigator.geolocation.clearWatch(this.watchId);
        this.watchId = null;
      }
      this._stopDemoLoop();
    }

    _startGpsWatch() {
      if (!navigator.geolocation) return;
      if (this.watchId != null) {
        navigator.geolocation.clearWatch(this.watchId);
      }
      this.watchId = navigator.geolocation.watchPosition(
        (pos) => this._handleGpsPosition(pos),
        (err) => this._handleGpsError(err),
        {
          enableHighAccuracy: true,
          maximumAge: 1000,
          timeout: 15000
        }
      );
    }

    _handleGpsPosition(pos) {
      const { latitude, longitude, accuracy, speed, heading, altitude } = pos.coords;
      const now = pos.timestamp || Date.now();

      this.accuracyM = accuracy;
      this.altitudeM = altitude;
      this._emitGpsQuality(accuracy);

      // Update live puck even when paused so user can still see where they are on the map
      this.lastKnownPosition = { lat: latitude, lng: longitude, accuracy, heading, altitude };
      if (this.state !== 'tracking') {
        this.onPosition({ lat: latitude, lng: longitude, accuracy, heading });
        return;
      }

      // Filter very noisy initial cell-tower fixes
      if (accuracy != null && accuracy > MAX_ACCEPTABLE_ACCURACY_M && this.totalPoints > 0) {
        this.onPosition({ lat: latitude, lng: longitude, accuracy, heading });
        return;
      }

      const candidate = {
        lat: latitude,
        lng: longitude,
        alt: altitude != null && Number.isFinite(altitude) ? altitude : null,
        acc: accuracy,
        ts: now,
        speed: speed != null && Number.isFinite(speed) && speed >= 0 ? speed : null
      };

      let stepDist = 0;
      let computedSpeed = candidate.speed;

      if (this.lastPoint) {
        stepDist = haversineDistance(this.lastPoint.lat, this.lastPoint.lng, candidate.lat, candidate.lng);
        const dtSec = Math.max(0.1, (candidate.ts - this.lastPoint.ts) / 1000);

        // Compute fallback speed if browser doesn't supply coords.speed
        if (computedSpeed == null) {
          computedSpeed = stepDist / dtSec;
        }

        // Ignore unrealistic teleport spikes (> 90 m/s = 324 km/h)
        if (stepDist / dtSec > 90) {
          return;
        }

        // Suppress stationary GPS drift
        const jitterThreshold = Math.max(MIN_MOVEMENT_M, (accuracy || 0) * 0.25);
        if (stepDist < Math.min(jitterThreshold, 8)) {
          if (computedSpeed < STATIONARY_SPEED_MPS) {
            this.currentSpeedMps = 0;
            this._emitTelemetry();
            // Persist immediately when any meaningful point arrives during background transitions
      this.lastGpsEventTs = Date.now();
      this.onPosition({ lat: latitude, lng: longitude, accuracy, heading: this.headingDeg });
            return;
          }
        }

        // Derive heading when moving meaningfully
        if (heading != null && Number.isFinite(heading)) {
          this.headingDeg = heading;
        } else if (stepDist > 3) {
          this.headingDeg = computeBearing(this.lastPoint.lat, this.lastPoint.lng, candidate.lat, candidate.lng);
        }

        this.distanceM += stepDist;
      } else if (heading != null && Number.isFinite(heading)) {
        this.headingDeg = heading;
      }

      // Smooth instant speed slightly to prevent jittery speedometer flicker
      const rawSpeed = computedSpeed != null && Number.isFinite(computedSpeed)
        ? (computedSpeed < STATIONARY_SPEED_MPS ? 0 : computedSpeed)
        : 0;
      this.currentSpeedMps = this.currentSpeedMps > 0 && rawSpeed > 0
        ? this.currentSpeedMps * 0.35 + rawSpeed * 0.65
        : rawSpeed;
      if (rawSpeed > this.maxSpeedMps) {
        this.maxSpeedMps = rawSpeed;
      }
      candidate.speed = this.currentSpeedMps;

      // Record point
      let isNewSeg = false;
      if (this.needsNewSegment) {
        this.segments.push([]);
        this.needsNewSegment = false;
        isNewSeg = true;
      }
      if (!this.segments.length) this.segments.push([]);
      this.segments[this.segments.length - 1].push(candidate);
      this.lastPoint = candidate;
      this.totalPoints += 1;

      // Persist immediately when any meaningful point arrives during background transitions
      this.lastGpsEventTs = Date.now();
      this.onPosition({ lat: latitude, lng: longitude, accuracy, heading: this.headingDeg });
      this.onPoint(candidate, isNewSeg);
      this._emitTelemetry();

      // Persist periodically every 3 points
      if (this.totalPoints % 3 === 0 || isNewSeg) {
        this._persistSnapshot();
      }
    }

    _handleGpsError(err) {
      if (err.code === 1) {
        this.onGpsStatus('poor', 'Denied');
        this.onError('Location permission denied. Enable GPS access or use Demo mode to test the app.');
      } else if (err.code === 2) {
        this.onGpsStatus('poor', 'Lost');
        this.onError('GPS signal unavailable right now. Move outdoors for better reception.');
      } else {
        this.onGpsStatus('fair', 'Retry');
      }
    }

    _startDemoLoop() {
      this._stopDemoLoop();
      this.demoLastTickMs = Date.now();

      const emitStep = () => {
        if (this.state !== 'tracking' || !this.isDemo) return;
        const now = Date.now();
        const dtSec = this.lastPoint ? Math.min(2.0, Math.max(0.05, (now - this.demoLastTickMs) / 1000)) : 0;
        this.demoLastTickMs = now;

        // Realistic speed wave (cruising 22–62 km/h) using exact elapsed moving time
        const elapsedSec = (this.movingMsAccum + (this.segmentStartedAt ? now - this.segmentStartedAt : 0)) / 1000;
        const cruiseKmh = 42 + 18 * Math.sin(elapsedSec * 0.22);
        const targetSpeedMps = Math.max(4.5, cruiseKmh / 3.6);

        // Advance exact physical distance = speed * dt so distance, avg speed & speedometer always agree!
        const stepDist = this.lastPoint ? targetSpeedMps * dtSec : 0;
        this.demoDistAlong += stepDist;

        const sampled = this._sampleDemoPoint(this.demoDistAlong);
        const pt = {
          lat: sampled.lat,
          lng: sampled.lng,
          alt: 912 + Math.sin(this.demoDistAlong * 0.008) * 14,
          acc: 5,
          ts: now,
          speed: targetSpeedMps
        };

        if (this.lastPoint) {
          this.distanceM += stepDist;
        }
        this.currentSpeedMps = targetSpeedMps;
        if (targetSpeedMps > this.maxSpeedMps) this.maxSpeedMps = targetSpeedMps;
        this.headingDeg = sampled.heading;
        this.altitudeM = pt.alt;
        this.accuracyM = 5;

        let isNewSeg = false;
        if (this.needsNewSegment) {
          this.segments.push([]);
          this.needsNewSegment = false;
          isNewSeg = true;
        }
        if (!this.segments.length) this.segments.push([]);
        this.segments[this.segments.length - 1].push(pt);
        this.lastPoint = pt;
        this.totalPoints += 1;

        this.onPosition({ lat: pt.lat, lng: pt.lng, accuracy: 5, heading: pt.heading, forceCenter: this.totalPoints === 1 });
        this.onPoint(pt, isNewSeg);
        this._emitTelemetry();
      };

      emitStep();
      this.simTimerId = setInterval(emitStep, 500);
    }

    _stopDemoLoop() {
      if (this.simTimerId) {
        clearInterval(this.simTimerId);
        this.simTimerId = null;
      }
    }

    /** Immediately save active trip snapshot (called on visibilitychange/pagehide) */
    persistNow() {
      this._persistSnapshot();
    }

    /** Recover GPS watch & wake lock cleanly after screen wakes or app returns to foreground */
    onAppResume() {
      if (this.state !== 'tracking') return;
      this._requestWakeLock();
      this._emitTelemetry();

      if (this.isDemo) return;
      if (this.watchId == null) {
        this._startGpsWatch();
      }
      if (!this.lastGpsEventTs || Date.now() - this.lastGpsEventTs > 4000) {
        if (navigator.geolocation) {
          navigator.geolocation.getCurrentPosition(
            (pos) => this._handleGpsPosition(pos),
            () => {},
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 2000 }
          );
        }
      }
    }

    _persistSnapshot() {
      if (this.state === 'idle') {
        this.onPersist(null);
        return;
      }
      const now = Date.now();
      const movingMs =
        this.movingMsAccum +
        (this.state === 'tracking' && this.segmentStartedAt ? now - this.segmentStartedAt : 0);
      const pausedMs =
        this.pausedMsAccum +
        (this.state === 'paused' && this.pauseStartedAt ? now - this.pauseStartedAt : 0);

      this.onPersist({
        tripId: this.tripId,
        tripName: this.tripName,
        startedAt: this.startedAt,
        isDemo: this.isDemo,
        movingMsAccum: movingMs,
        pausedMsAccum: pausedMs,
        distanceM: this.distanceM,
        maxSpeedMps: this.maxSpeedMps,
        segments: this.segments
      });
    }

    _emitTelemetry() {
      this.onTelemetry(this.getTelemetry());
    }
  }

  global.WP_TripTracker = TripTracker;
})(window);
