/* WayPulse — Application Controller & UI Wiring */
(function () {
  'use strict';

  const U = window.WP_Utils;
  const Routing = window.WP_Routing;
  const Storage = window.WP_Storage;
  const Speedometer = window.WP_Speedometer;
  const MapController = window.WP_MapController;
  const TripTracker = window.WP_TripTracker;

  document.addEventListener('DOMContentLoaded', () => {
    const settings = Storage.getSettings();
    let currentUnit = settings.unit;
    let currentTheme = settings.theme;
    let currentSheetState = 'default'; // 'collapsed' | 'default' | 'expanded'
    let activeSummaryTrip = null;
    let activeSummaryRoad = null;
    let viewingSavedTrip = null;
    let pendingRecoverySnap = null;
    let liveGapRoutes = new Map();

    // ===== DOM References =====
    const $ = (id) => document.getElementById(id);
    const appShell = $('appShell');
    const metaThemeColor = $('metaThemeColor');
    const statusPill = $('statusPill');
    const statusPillText = $('statusPillText');
    const gpsBadge = $('gpsBadge');
    const gpsLabel = $('gpsLabel');
    const unitToggleBtn = $('unitToggleBtn');
    const unitLabel = $('unitLabel');
    const themeToggleBtn = $('themeToggleBtn');
    const historyOpenBtn = $('historyOpenBtn');
    const historyCloseBtn = $('historyCloseBtn');
    const historyCountBadge = $('historyCountBadge');
    const historyOverlay = $('historyOverlay');
    const historyList = $('historyList');
    const historyTotalsSubtitle = $('historyTotalsSubtitle');
    const clearHistoryBtn = $('clearHistoryBtn');
    const dbStatusRow = $('dbStatusRow');
    const dbStatusText = $('dbStatusText');
    const syncCloudBtn = $('syncCloudBtn');
    const historyAuthBanner = $('historyAuthBanner');
    const historySignInBtn = $('historySignInBtn');
    const desktopRecentList = $('desktopRecentList');
    const desktopViewAllBtn = $('desktopViewAllBtn');

    // Account & Auth Modal references
    const accountOpenBtn = $('accountOpenBtn');
    const accountAvatar = $('accountAvatar');
    const accountGuestIcon = accountOpenBtn.querySelector('.account-icon-guest');
    const authOverlay = $('authOverlay');
    const authCloseBtn = $('authCloseBtn');
    const authBadge = $('authBadge');
    const authModalTitle = $('authModalTitle');
    const authGuestView = $('authGuestView');
    const authProfileView = $('authProfileView');
    const authTabLogin = $('authTabLogin');
    const authTabRegister = $('authTabRegister');
    const authForm = $('authForm');
    const authNameGroup = $('authNameGroup');
    const authNameInput = $('authNameInput');
    const authEmailInput = $('authEmailInput');
    const authPasswordInput = $('authPasswordInput');
    const authPwToggleBtn = $('authPwToggleBtn');
    const authErrorBox = $('authErrorBox');
    const authSubmitBtn = $('authSubmitBtn');
    const authInstallBtnGuest = $('authInstallBtnGuest');
    const authInstallBtnUser = $('authInstallBtnUser');
    const profileAvatarLg = $('profileAvatarLg');
    const profileName = $('profileName');
    const profileEmail = $('profileEmail');
    const profileTripCount = $('profileTripCount');
    const profileDistTotal = $('profileDistTotal');
    const profileSyncLabel = $('profileSyncLabel');
    const profileViewHistoryBtn = $('profileViewHistoryBtn');
    const profileSyncNowBtn = $('profileSyncNowBtn');
    const profileSignOutBtn = $('profileSignOutBtn');

    let authMode = 'login'; // 'login' | 'register'
    let deferredInstallPrompt = null;

    const demoBanner = $('demoBanner');
    const collapsedSpeedChip = $('collapsedSpeedChip');
    const collapsedSpeedValue = $('collapsedSpeedValue');
    const collapsedSpeedUnit = $('collapsedSpeedUnit');

    const mapLayerBtn = $('mapLayerBtn');
    const layerPopover = $('layerPopover');
    const fitRouteBtn = $('fitRouteBtn');
    const recenterBtn = $('recenterBtn');
    const recenterPill = $('recenterPill');

    const viewingTripBanner = $('viewingTripBanner');
    const viewingTripTitle = $('viewingTripTitle');
    const viewingTripMeta = $('viewingTripMeta');
    const exitViewingTripBtn = $('exitViewingTripBtn');

    const locationAlertBanner = $('locationAlertBanner');
    const locationAlertTitle = $('locationAlertTitle');
    const locationAlertDesc = $('locationAlertDesc');
    const locationRetryBtn = $('locationRetryBtn');

    const recoveryBanner = $('recoveryBanner');
    const recoveryDetails = $('recoveryDetails');
    const recoverResumeBtn = $('recoverResumeBtn');
    const recoverDiscardBtn = $('recoverDiscardBtn');

    const sheetHandleBar = $('sheetHandleBar');
    const cockpitPanel = $('cockpitPanel');
    const controlsBarEl = cockpitPanel ? cockpitPanel.querySelector('.controls-bar') : null;
    const heroMetricsEl = cockpitPanel ? cockpitPanel.querySelector('.hero-metrics') : null;
    const cockpitScrollEl = cockpitPanel ? cockpitPanel.querySelector('.cockpit-scroll') : null;
    const sheetToggleBtn = $('sheetToggleBtn');
    const sheetCollapseBtn = $('sheetCollapseBtn');
    const sheetExpandBtn = $('sheetExpandBtn');

    const avgSpeedVal = $('avgSpeedVal');
    const distanceVal = $('distanceVal');
    const durationVal = $('durationVal');
    const maxSpeedVal = $('maxSpeedVal');
    const headingVal = $('headingVal');
    const altitudeVal = $('altitudeVal');
    const accuracyVal = $('accuracyVal');
    const pausedTimeVal = $('pausedTimeVal');
    const pointsCountLabel = $('pointsCountLabel');
    const wakeLockToggle = $('wakeLockToggle');
    const bgNotifyToggle = $('bgNotifyToggle');

    const DEFAULT_TITLE = 'WayPulse — Trip & Route Tracker';
    let lastNotifyMs = 0;

    const controlsIdle = $('controlsIdle');
    const controlsActive = $('controlsActive');
    const startTripBtn = $('startTripBtn');
    const demoTripBtn = $('demoTripBtn');
    const pauseResumeBtn = $('pauseResumeBtn');
    const pauseResumeLabel = $('pauseResumeLabel');
    const stopTripBtn = $('stopTripBtn');

    const stopConfirmOverlay = $('stopConfirmOverlay');
    const confirmDist = $('confirmDist');
    const confirmAvg = $('confirmAvg');
    const confirmTime = $('confirmTime');
    const confirmSaveBtn = $('confirmSaveBtn');
    const confirmKeepBtn = $('confirmKeepBtn');
    const confirmDiscardBtn = $('confirmDiscardBtn');

    const summaryOverlay = $('summaryOverlay');
    const summaryCloseBtn = $('summaryCloseBtn');
    const summaryNameInput = $('summaryNameInput');
    const sumDist = $('sumDist');
    const sumAvg = $('sumAvg');
    const sumMax = $('sumMax');
    const sumDuration = $('sumDuration');
    const sumPaused = $('sumPaused');
    const sumPoints = $('sumPoints');
    const summaryExportGpxBtn = $('summaryExportGpxBtn');
    const summaryExportJsonBtn = $('summaryExportJsonBtn');
    const summaryDoneBtn = $('summaryDoneBtn');

    // ===== Initialize Modules =====
    const speedometer = new Speedometer($('speedometerMount'));
    const mapCtrl = new MapController('map', {
      initialStyle: settings.mapStyle,
      onFollowChange: (isFollowing) => {
        recenterBtn.classList.toggle('active', isFollowing);
        recenterPill.classList.toggle('hidden', isFollowing);
      }
    });

    const tracker = new TripTracker({
      onStateChange: (state, meta) => {
        appShell.dataset.state = state;
        statusPill.dataset.state = state;
        speedometer.setState(state);
        mapCtrl.setTripState(state);

        const isActive = state === 'tracking' || state === 'paused';
        controlsIdle.classList.toggle('hidden', isActive);
        controlsActive.classList.toggle('hidden', !isActive);
        demoBanner.classList.toggle('hidden', !(isActive && meta.isDemo));
        if (meta.isDemo && isActive) {
          locationAlertBanner.classList.add('hidden');
        } else {
          updateLocationAlertBanner(tracker.locationStatus);
        }

        const iconPause = pauseResumeBtn.querySelector('.icon-pause');
        const iconPlay = pauseResumeBtn.querySelector('.icon-play');

        if (state === 'tracking') {
          statusPillText.textContent = meta.isDemo ? 'Demo Live' : 'Tracking';
          pauseResumeLabel.textContent = 'Pause';
          iconPause.classList.remove('hidden');
          iconPlay.classList.add('hidden');
        } else if (state === 'paused') {
          statusPillText.textContent = 'Paused';
          pauseResumeLabel.textContent = 'Resume';
          iconPause.classList.add('hidden');
          iconPlay.classList.remove('hidden');
        } else {
          statusPillText.textContent = 'Ready';
          pauseResumeLabel.textContent = 'Pause';
          iconPause.classList.remove('hidden');
          iconPlay.classList.add('hidden');
        }
      },
      onTelemetry: (t) => renderTelemetry(t),
      onPoint: (pt, isNewSeg) => {
        if (!viewingSavedTrip) {
          mapCtrl.appendPoint(pt, isNewSeg);
        }
        // If GPS slept/jumped > GAP_ROUTE_THRESHOLD_M (65m) during a real trip, snap that gap onto actual roads
        if (!tracker.isDemo && !isNewSeg && Routing && tracker.segments.length) {
          const segIdx = tracker.segments.length - 1;
          const seg = tracker.segments[segIdx];
          if (seg && seg.length >= 2) {
            const prevPt = seg[seg.length - 2];
            const straightDist = U.haversineDistance(prevPt.lat, prevPt.lng, pt.lat, pt.lng);
            if (straightDist > Routing.GAP_ROUTE_THRESHOLD_M) {
              const key = `${segIdx}:${prevPt.ts}:${pt.ts}`;
              const tripId = tracker.tripId;
              Routing.routePair(prevPt, pt).then((roadPts) => {
                if (!roadPts || roadPts.length < 2) return;
                if (tracker.state === 'idle' || tracker.tripId !== tripId) return;
                if (liveGapRoutes.has(key)) return;
                liveGapRoutes.set(key, roadPts);

                const roadDist = Routing.sumSegmentDistance([roadPts]);
                if (roadDist > straightDist && roadDist < Math.max(15000, straightDist * 6)) {
                  tracker.distanceM += roadDist - straightDist;
                  tracker.persistNow();
                }
                if (!viewingSavedTrip) {
                  mapCtrl.replaceRoutePolylines(Routing.applyLiveGaps(tracker.segments, liveGapRoutes));
                }
              });
            }
          }
        }
      },
      onPosition: ({ lat, lng, accuracy, heading, forceCenter }) => {
        mapCtrl.updateCurrentPosition(lat, lng, accuracy, heading, forceCenter);
      },
      onGpsStatus: (quality, label) => {
        gpsBadge.dataset.quality = quality;
        gpsLabel.textContent = label;
      },
      onLocationStatus: (status) => {
        updateLocationAlertBanner(status);
      },
      onError: (msg) => U.showToast(msg, 3600),
      onPersist: (snap) => Storage.saveActiveTrip(snap)
    });

    // ===== Apply Saved Preferences =====
    function applyTheme(theme) {
      currentTheme = theme === 'dark' ? 'dark' : 'light';
      document.documentElement.dataset.theme = currentTheme;
      metaThemeColor.setAttribute('content', currentTheme === 'dark' ? '#0F172A' : '#FFFFFF');
      Storage.saveSettings({ theme: currentTheme });
    }

    function syncMapStyleButtons(style) {
      layerPopover.querySelectorAll('.layer-option').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.style === style);
      });
    }

    function applyUnit(unit) {
      currentUnit = unit === 'mph' ? 'mph' : 'kmh';
      const spdLbl = U.speedUnitLabel(currentUnit);
      const dstLbl = U.distUnitLabel(currentUnit);
      unitLabel.textContent = spdLbl;
      collapsedSpeedUnit.textContent = spdLbl;
      document.querySelectorAll('.unit-speed').forEach((el) => { el.textContent = spdLbl; });
      document.querySelectorAll('.unit-dist').forEach((el) => { el.textContent = dstLbl; });
      speedometer.setUnit(currentUnit);
      Storage.saveSettings({ unit: currentUnit });
      renderTelemetry(tracker.getTelemetry());
      renderHistory();
      if (activeSummaryTrip && !summaryOverlay.classList.contains('hidden')) {
        populateSummaryStats(activeSummaryTrip);
      }
    }

    // ===== Continuous GPU-Only Mobile Bottom Sheet (1:1 finger tracking, zero layout reflow) =====
    let sheetSnaps = { expanded: 0, default: 160, collapsed: 320 };
    let currentSheetY = 0;

    function isMobileSheetMode() {
      if (window.innerWidth >= 900) return false;
      if (window.matchMedia && window.matchMedia('(orientation: landscape) and (max-height: 520px)').matches) {
        return false;
      }
      return Boolean(cockpitPanel && controlsBarEl && sheetHandleBar && heroMetricsEl);
    }

    function computeSheetMetrics() {
      if (!cockpitPanel) return null;
      if (!isMobileSheetMode()) {
        cockpitPanel.style.removeProperty('--sheet-h');
        cockpitPanel.style.removeProperty('--controls-h');
        cockpitPanel.style.removeProperty('--sheet-y');
        cockpitPanel.style.transform = '';
        return null;
      }

      const controlsH = Math.ceil(controlsBarEl.getBoundingClientRect().height) || 78;
      const handleH = Math.ceil(sheetHandleBar.getBoundingClientRect().height) || 40;
      const heroH = Math.ceil(heroMetricsEl.getBoundingClientRect().height) || 136;
      const naturalScrollH = cockpitScrollEl ? Math.ceil(cockpitScrollEl.scrollHeight) : heroH + 140;

      const maxAllowedH = Math.max(260, Math.min(window.innerHeight - 96, 560));
      const minExpandedH = controlsH + handleH + heroH + 40;
      const sheetH = Math.max(minExpandedH, Math.min(maxAllowedH, controlsH + handleH + naturalScrollH + 6));

      cockpitPanel.style.setProperty('--controls-h', `${controlsH}px`);
      cockpitPanel.style.setProperty('--sheet-h', `${sheetH}px`);

      const defaultVisibleH = Math.min(sheetH, controlsH + handleH + heroH + 12);
      const collapsedVisibleH = Math.min(sheetH, controlsH + handleH);

      sheetSnaps = {
        expanded: 0,
        default: Math.max(0, Math.round(sheetH - defaultVisibleH)),
        collapsed: Math.max(0, Math.round(sheetH - collapsedVisibleH))
      };
      return sheetSnaps;
    }

    function applySheetY(yPx, animate = true) {
      currentSheetY = yPx;
      if (!isMobileSheetMode()) return;
      if (animate) {
        cockpitPanel.classList.remove('is-dragging');
      } else {
        cockpitPanel.classList.add('is-dragging');
      }
      cockpitPanel.style.setProperty('--sheet-y', `${yPx}px`);
      cockpitPanel.style.transform = `translate3d(0, ${yPx}px, 0)`;
    }

    function setSheetState(next, options = {}) {
      const animate = options.animate !== false;
      currentSheetState = next;
      appShell.dataset.sheet = next;
      if (!isMobileSheetMode()) return;
      const snaps = computeSheetMetrics();
      if (!snaps) return;
      const targetY = snaps[next] != null ? snaps[next] : snaps.default;
      applySheetY(targetY, animate);
    }

    function renderTelemetry(t) {
      const spd = U.mpsToDisplaySpeed(t.currentSpeedMps, currentUnit);
      const avg = U.mpsToDisplaySpeed(t.avgSpeedMps, currentUnit);
      const max = U.mpsToDisplaySpeed(t.maxSpeedMps, currentUnit);
      const dist = U.metersToDisplayDistance(t.distanceM, currentUnit);

      speedometer.update(spd, max);
      collapsedSpeedValue.textContent = spd < 10 && spd > 0.2 ? spd.toFixed(1) : String(Math.round(spd));
      avgSpeedVal.textContent = avg.toFixed(1);
      maxSpeedVal.textContent = max.toFixed(1);
      distanceVal.textContent = dist.toFixed(2);
      durationVal.textContent = U.formatDuration(t.movingMs);
      pausedTimeVal.textContent = U.formatDuration(t.pausedMs);
      headingVal.textContent = U.bearingToCompass(t.headingDeg);
      altitudeVal.textContent = U.formatAltitude(t.altitudeM, currentUnit);
      accuracyVal.textContent = U.formatAccuracy(t.accuracyM, currentUnit);
      pointsCountLabel.textContent = `${t.pointCount} GPS ${t.pointCount === 1 ? 'pt' : 'pts'}`;

      if (t.state === 'tracking' || t.state === 'paused') {
        const spdTxt = `${Math.round(spd)} ${U.speedUnitLabel(currentUnit)}`;
        const dstTxt = `${dist.toFixed(2)} ${U.distUnitLabel(currentUnit)}`;
        document.title = t.state === 'paused'
          ? `Paused • ${dstTxt} — WayPulse`
          : `${spdTxt} • ${dstTxt} — WayPulse`;
        updateTripNotification(t, false);
      } else if (document.title !== DEFAULT_TITLE) {
        document.title = DEFAULT_TITLE;
      }
    }

    async function closeTripNotification() {
      if (!('serviceWorker' in navigator)) return;
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg) return;
        const notes = await reg.getNotifications({ tag: 'waypulse-trip' });
        notes.forEach((n) => n.close());
      } catch {}
    }

    async function updateTripNotification(telemetry, force) {
      if (telemetry.state === 'idle') {
        lastNotifyMs = 0;
        closeTripNotification();
        return;
      }
      if (!bgNotifyToggle.checked) return;
      if (!('Notification' in window) || Notification.permission !== 'granted') return;
      if (!('serviceWorker' in navigator)) return;

      const now = Date.now();
      if (!force && now - lastNotifyMs < 12000) return;
      lastNotifyMs = now;

      try {
        const reg = await navigator.serviceWorker.ready;
        const spdLbl = U.speedUnitLabel(currentUnit);
        const dstLbl = U.distUnitLabel(currentUnit);
        const spd = Math.round(U.mpsToDisplaySpeed(telemetry.currentSpeedMps, currentUnit));
        const avg = U.mpsToDisplaySpeed(telemetry.avgSpeedMps, currentUnit).toFixed(1);
        const dst = U.metersToDisplayDistance(telemetry.distanceM, currentUnit).toFixed(2);
        const dur = U.formatDuration(telemetry.movingMs);
        const isPaused = telemetry.state === 'paused';

        const title = isPaused
          ? `WayPulse • Paused (${dst} ${dstLbl})`
          : `WayPulse • ${spd} ${spdLbl} • ${dst} ${dstLbl}`;
        const body = `${dur} • Avg ${avg} ${spdLbl} — ${isPaused ? 'Tap Resume to continue' : 'Recording trip'}`;

        await reg.showNotification(title, {
          body,
          tag: 'waypulse-trip',
          icon: '/icons/icon-192.png',
          badge: '/icons/icon-192.png',
          silent: true,
          renotify: false,
          requireInteraction: false,
          actions: [
            { action: isPaused ? 'resume' : 'pause', title: isPaused ? 'Resume' : 'Pause' },
            { action: 'stop', title: 'Stop' }
          ]
        });
      } catch {
        // Notification API not supported in this browser context
      }
    }

    // ===== Saved Trip Viewing =====
    function setViewingMeta(text) {
      if (!viewingTripMeta) return;
      viewingTripMeta.textContent = text || '';
      viewingTripMeta.classList.toggle('hidden', !text);
    }

    function exitViewingSavedTrip() {
      if (!viewingSavedTrip) return;
      viewingSavedTrip = null;
      setViewingMeta('');
      viewingTripBanner.classList.add('hidden');
      mapCtrl.clearRoute();
      if (tracker.state !== 'idle' && tracker.segments.length) {
        const displaySegs = Routing ? Routing.applyLiveGaps(tracker.segments, liveGapRoutes) : tracker.segments;
        mapCtrl.renderRoute(displaySegs, { showEndMarker: false });
      }
      if (window.innerWidth < 900 && currentSheetState === 'collapsed') {
        setSheetState('default');
      }
    }

    async function viewTripOnMap(trip) {
      if (!trip) return;
      let fullTrip = trip;
      if (!Array.isArray(fullTrip.segments)) {
        U.showToast('Loading route...', 1600);
        fullTrip = await Storage.ensureTripDetails(trip.id);
      }
      if (!fullTrip || !Array.isArray(fullTrip.segments)) {
        U.showToast('Could not load route details offline');
        return;
      }
      viewingSavedTrip = fullTrip;
      viewingTripTitle.textContent = fullTrip.name || 'Saved Trip';
      setViewingMeta('');
      viewingTripBanner.classList.remove('hidden');
      historyOverlay.classList.add('hidden');
      mapCtrl.renderRoute(fullTrip.segments || [], {
        showEndMarker: true,
        fit: true,
        snapToRoads: true,
        onRoadStatus: (status, result) => {
          if (viewingSavedTrip?.id !== fullTrip.id) return;
          if (status === 'matching') {
            setViewingMeta('Aligning route to roads…');
          } else if (status === 'routed' && result) {
            const distDisp = U.metersToDisplayDistance(result.distanceM, currentUnit).toFixed(1);
            setViewingMeta(`Road path • ${distDisp} ${U.distUnitLabel(currentUnit)}`);
          } else if (status === 'matched') {
            setViewingMeta('Matched to roads');
          } else if (status === 'offline') {
            setViewingMeta('Offline — showing recorded GPS points');
          } else {
            setViewingMeta('');
          }
        }
      });
      if (window.innerWidth < 900) {
        setSheetState('collapsed');
      }
    }

    // ===== History Helpers: Most-Travelled Speed & Mini Route Map =====
    function getTripTypicalSpeedMps(trip) {
      if (!trip) return 0;
      if (Number.isFinite(trip.typicalSpeedMps) && trip.typicalSpeedMps > 0) {
        return trip.typicalSpeedMps;
      }
      if (Array.isArray(trip.segments) && trip.segments.length > 0) {
        const computed = U.computeMostTravelledSpeed(trip.segments, trip.avgSpeedMps || 0);
        if (computed > 0) return computed;
      }
      return Math.max(0, Number(trip.avgSpeedMps) || 0);
    }

    function normalizePreviewSegs(trip) {
      if (Array.isArray(trip.previewSegments) && trip.previewSegments.length > 0) {
        return trip.previewSegments
          .map((seg) => seg
            .filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))
            .map((p) => ({ lat: p[0], lng: p[1] })))
          .filter((s) => s.length > 0);
      }
      if (Array.isArray(trip.segments) && trip.segments.length > 0) {
        return U.buildPreviewSegments(trip.segments, 64)
          .map((seg) => seg.map((p) => ({ lat: p[0], lng: p[1] })))
          .filter((s) => s.length > 0);
      }
      return [];
    }

    function renderMiniRouteSvg(trip) {
      const segs = normalizePreviewSegs(trip);
      const allPts = segs.flat();
      if (allPts.length < 2) {
        return `
          <div class="trip-map-empty">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"></polygon>
              <line x1="9" y1="3" x2="9" y2="18"></line>
              <line x1="15" y1="6" x2="15" y2="21"></line>
            </svg>
            <span>Tap to view map</span>
          </div>`;
      }

      const W = 280;
      const H = 104;
      const PAD = 14;
      let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
      for (const p of allPts) {
        if (p.lat < minLat) minLat = p.lat;
        if (p.lat > maxLat) maxLat = p.lat;
        if (p.lng < minLng) minLng = p.lng;
        if (p.lng > maxLng) maxLng = p.lng;
      }
      const midLat = (minLat + maxLat) / 2;
      const cosLat = Math.max(0.2, Math.cos((midLat * Math.PI) / 180));
      const spanX = Math.max(1e-5, (maxLng - minLng) * cosLat);
      const spanY = Math.max(1e-5, maxLat - minLat);
      const scale = Math.min((W - PAD * 2) / spanX, (H - PAD * 2) / spanY);
      const drawW = spanX * scale;
      const drawH = spanY * scale;
      const offX = (W - drawW) / 2;
      const offY = (H - drawH) / 2;

      const project = (p) => ({
        x: (offX + (p.lng - minLng) * cosLat * scale).toFixed(1),
        y: (offY + (maxLat - p.lat) * scale).toFixed(1)
      });

      const paths = [];
      const connectors = [];
      segs.forEach((seg, idx) => {
        if (seg.length >= 2) {
          const ptsStr = seg.map((p) => {
            const q = project(p);
            return `${q.x},${q.y}`;
          }).join(' ');
          paths.push(`<polyline class="trip-map-glow" points="${ptsStr}" />`);
          paths.push(`<polyline class="trip-map-line" points="${ptsStr}" />`);
        }
        if (idx > 0 && segs[idx - 1].length > 0) {
          const a = project(segs[idx - 1][segs[idx - 1].length - 1]);
          const b = project(seg[0]);
          connectors.push(`<line class="trip-map-gap" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" />`);
        }
      });

      const start = project(segs[0][0]);
      const lastSeg = segs[segs.length - 1];
      const end = project(lastSeg[lastSeg.length - 1]);

      return `
        <svg class="trip-map-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          ${connectors.join('')}
          ${paths.join('')}
          <circle class="trip-map-pin-start" cx="${start.x}" cy="${start.y}" r="4.5" />
          <circle class="trip-map-pin-end" cx="${end.x}" cy="${end.y}" r="4.5" />
        </svg>
        <span class="trip-map-badge">View Map</span>`;
    }

    // ===== History Rendering =====
    function renderHistory() {
      const trips = Storage.getTrips();
      const count = trips.length;

      historyCountBadge.textContent = count > 99 ? '99+' : String(count);
      historyCountBadge.classList.toggle('hidden', count === 0);
      clearHistoryBtn.classList.toggle('hidden', count === 0);

      const totalDistM = trips.reduce((s, t) => s + (t.distanceM || 0), 0);
      const totalDistDisp = U.metersToDisplayDistance(totalDistM, currentUnit).toFixed(1);
      const distLbl = U.distUnitLabel(currentUnit);
      const spdLbl = U.speedUnitLabel(currentUnit);

      historyTotalsSubtitle.textContent = count
        ? `${count} ${count === 1 ? 'trip' : 'trips'} • ${totalDistDisp} ${distLbl} total`
        : 'No trips recorded yet';

      if (!count) {
        const emptyHtml = `
          <div class="empty-state">
            <svg viewBox="0 0 24 24" width="42" height="42" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="6" cy="19" r="3"></circle>
              <circle cx="18" cy="5" r="3"></circle>
              <path d="M12 19h4.5a3.5 3.5 0 0 0 0-7h-8a3.5 3.5 0 0 1 0-7H12"></path>
            </svg>
            <strong>No saved trips yet</strong>
            <p>Tap <b>Start Trip</b> outdoors or try <b>Demo</b> to record your first route with live speed stats.</p>
          </div>`;
        historyList.innerHTML = emptyHtml;
        desktopRecentList.innerHTML = `<p style="font-size:12px;color:var(--text-muted);margin:4px 0;">Your completed trips will appear here.</p>`;
        return;
      }

      historyList.innerHTML = trips.map((trip) => {
        const dist = U.metersToDisplayDistance(trip.distanceM, currentUnit).toFixed(2);
        const top = U.mpsToDisplaySpeed(trip.maxSpeedMps, currentUnit).toFixed(1);
        const typical = U.mpsToDisplaySpeed(getTripTypicalSpeedMps(trip), currentUnit).toFixed(1);
        const calcAvg = U.mpsToDisplaySpeed(trip.avgSpeedMps, currentUnit).toFixed(1);
        const dur = U.formatDuration(trip.movingMs);
        const tag = trip.isDemo ? '<span class="trip-tag">Demo</span>' : '';
        return `
          <article class="trip-card" data-id="${U.escapeHtml(trip.id)}">
            <div class="trip-card-top">
              <div>
                <h3 class="trip-card-title">${U.escapeHtml(trip.name || 'Saved Trip')}</h3>
                <div class="trip-card-date">${U.escapeHtml(U.formatDateTime(trip.startedAt))}</div>
              </div>
              ${tag}
            </div>
            <button type="button" class="trip-card-map" data-action="view" aria-label="View ${U.escapeHtml(trip.name || 'Saved Trip')} on map">
              ${renderMiniRouteSvg(trip)}
            </button>
            <div class="trip-card-stats trip-card-stats-grid">
              <div class="trip-card-stat">
                <span>Top Speed</span>
                <strong class="mono-num trip-stat-top">${top} ${spdLbl}</strong>
              </div>
              <div class="trip-card-stat" title="Most travelled speed while moving (calculated avg: ${calcAvg} ${spdLbl})">
                <span>Avg Speed</span>
                <strong class="mono-num trip-stat-typical">${typical} ${spdLbl}</strong>
              </div>
              <div class="trip-card-stat">
                <span>Distance</span>
                <strong class="mono-num">${dist} ${distLbl}</strong>
              </div>
              <div class="trip-card-stat">
                <span>Time</span>
                <strong class="mono-num">${dur}</strong>
              </div>
            </div>
            <div class="trip-card-actions">
              <button type="button" class="btn-sm btn-primary" data-action="view">View on Map</button>
              <button type="button" class="btn-sm btn-secondary" data-action="gpx" title="Export GPX">GPX</button>
              <button type="button" class="btn-sm btn-danger-ghost" data-action="delete" title="Delete trip">Delete</button>
            </div>
          </article>`;
      }).join('');

      // Desktop inline recent list (top 3)
      desktopRecentList.innerHTML = trips.slice(0, 3).map((trip) => {
        const dist = U.metersToDisplayDistance(trip.distanceM, currentUnit).toFixed(2);
        const dur = U.formatDuration(trip.movingMs);
        return `
          <button type="button" class="recent-item" data-id="${U.escapeHtml(trip.id)}">
            <div class="recent-item-info">
              <strong>${U.escapeHtml(trip.name || 'Saved Trip')}</strong>
              <span>${U.escapeHtml(U.formatDateTime(trip.startedAt))}</span>
            </div>
            <div class="recent-item-metric">
              <strong class="mono-num">${dist} ${distLbl}</strong>
              <span class="mono-num">${dur}</span>
            </div>
          </button>`;
      }).join('');
    }

    // ===== Summary Modal =====
    function populateSummaryStats(trip) {
      const spdLbl = U.speedUnitLabel(currentUnit);
      const dstLbl = U.distUnitLabel(currentUnit);
      const useRoadDist = Boolean(
        activeSummaryRoad &&
        activeSummaryRoad.routedGapCount > 0 &&
        activeSummaryRoad.distanceM > (trip.distanceM || 0)
      );
      const distM = useRoadDist ? activeSummaryRoad.distanceM : trip.distanceM;
      const typicalMps = getTripTypicalSpeedMps(trip);
      sumDist.textContent = `${U.metersToDisplayDistance(distM, currentUnit).toFixed(2)} ${dstLbl}`;
      sumAvg.textContent = `${U.mpsToDisplaySpeed(typicalMps, currentUnit).toFixed(1)} ${spdLbl}`;
      sumMax.textContent = `${U.mpsToDisplaySpeed(trip.maxSpeedMps, currentUnit).toFixed(1)} ${spdLbl}`;
      sumDuration.textContent = U.formatDuration(trip.movingMs);
      sumPaused.textContent = U.formatDuration(trip.pausedMs);
      sumPoints.textContent = String(trip.pointCount || 0);
    }

    function openSummaryModal(trip) {
      activeSummaryTrip = trip;
      activeSummaryRoad = null;
      summaryNameInput.value = trip.name || 'Trip';
      populateSummaryStats(trip);
      summaryOverlay.classList.remove('hidden');
      setTimeout(() => {
        mapCtrl.renderSummaryMap('summaryMap', trip, {
          onRoadResult: (result) => {
            if (!activeSummaryTrip || activeSummaryTrip.id !== trip.id) return;
            activeSummaryRoad = result;
            populateSummaryStats(activeSummaryTrip);
          }
        });
      }, 60);
    }

    function closeSummaryModal() {
      if (activeSummaryTrip) {
        const newName = summaryNameInput.value.trim();
        if (newName && newName !== activeSummaryTrip.name) {
          activeSummaryTrip.name = newName;
          Storage.updateTripName(activeSummaryTrip.id, newName);
          renderHistory();
        }
      }
      activeSummaryRoad = null;
      summaryOverlay.classList.add('hidden');
      mapCtrl.destroySummaryMap();
    }

    // ===== Stop Confirmation =====
    function openStopConfirm() {
      const t = tracker.getTelemetry();
      const spdLbl = U.speedUnitLabel(currentUnit);
      const dstLbl = U.distUnitLabel(currentUnit);
      confirmDist.textContent = `${U.metersToDisplayDistance(t.distanceM, currentUnit).toFixed(2)} ${dstLbl}`;
      confirmAvg.textContent = `${U.mpsToDisplaySpeed(t.avgSpeedMps, currentUnit).toFixed(1)} ${spdLbl}`;
      confirmTime.textContent = U.formatDuration(t.movingMs);
      stopConfirmOverlay.classList.remove('hidden');
    }

    // ===== Event Listeners =====
    unitToggleBtn.addEventListener('click', () => {
      applyUnit(currentUnit === 'kmh' ? 'mph' : 'kmh');
      U.showToast(`Units switched to ${U.speedUnitLabel(currentUnit)}`);
    });

    themeToggleBtn.addEventListener('click', () => {
      const next = currentTheme === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      // Optionally sync map style between voyager/dark when user hasn't picked osm
      if (next === 'dark' && (mapCtrl.style === 'voyager' || mapCtrl.style === 'light')) {
        mapCtrl.setStyle('dark');
        syncMapStyleButtons('dark');
        Storage.saveSettings({ mapStyle: 'dark' });
      } else if (next === 'light' && mapCtrl.style === 'dark') {
        mapCtrl.setStyle('voyager');
        syncMapStyleButtons('voyager');
        Storage.saveSettings({ mapStyle: 'voyager' });
      }
    });

    wakeLockToggle.checked = settings.wakeLock !== false;
    tracker.setKeepScreenAwake(wakeLockToggle.checked);
    wakeLockToggle.addEventListener('change', () => {
      const on = wakeLockToggle.checked;
      tracker.setKeepScreenAwake(on);
      Storage.saveSettings({ wakeLock: on });
      U.showToast(on ? 'Screen will stay awake during trips' : 'Screen auto-lock allowed');
    });

    bgNotifyToggle.checked = Boolean(
      settings.bgNotify && 'Notification' in window && Notification.permission === 'granted'
    );
    bgNotifyToggle.addEventListener('change', async () => {
      if (!bgNotifyToggle.checked) {
        Storage.saveSettings({ bgNotify: false });
        closeTripNotification();
        U.showToast('Lock-screen alert turned off');
        return;
      }
      if (!('Notification' in window) || !('serviceWorker' in navigator)) {
        bgNotifyToggle.checked = false;
        U.showToast('Lock-screen alerts are not supported in this browser');
        return;
      }
      let perm = Notification.permission;
      if (perm === 'default') {
        try { perm = await Notification.requestPermission(); } catch { perm = 'denied'; }
      }
      if (perm !== 'granted') {
        bgNotifyToggle.checked = false;
        Storage.saveSettings({ bgNotify: false });
        U.showToast('Notification permission denied — enable it in browser settings');
        return;
      }
      Storage.saveSettings({ bgNotify: true });
      U.showToast('Lock-screen alert enabled (silent — won\'t interrupt music)');
      if (tracker.state !== 'idle') {
        updateTripNotification(tracker.getTelemetry(), true);
      }
    });

    // Map controls
    mapLayerBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      layerPopover.classList.toggle('hidden');
    });
    layerPopover.addEventListener('click', (e) => {
      const btn = e.target.closest('.layer-option');
      if (!btn) return;
      const style = btn.dataset.style;
      mapCtrl.setStyle(style);
      syncMapStyleButtons(style);
      Storage.saveSettings({ mapStyle: style });
      layerPopover.classList.add('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!layerPopover.classList.contains('hidden') &&
          !layerPopover.contains(e.target) &&
          !mapLayerBtn.contains(e.target)) {
        layerPopover.classList.add('hidden');
      }
    });

    fitRouteBtn.addEventListener('click', () => mapCtrl.fitRoute());
    recenterBtn.addEventListener('click', () => {
      mapCtrl.enableAutoFollow();
      if (!mapCtrl.lastLatLng) tracker.locateOnce();
    });
    recenterPill.addEventListener('click', () => mapCtrl.enableAutoFollow());
    exitViewingTripBtn.addEventListener('click', exitViewingSavedTrip);

    // Sheet size controls & touch swipe gestures
    sheetCollapseBtn.addEventListener('click', () => setSheetState('collapsed'));
    sheetExpandBtn.addEventListener('click', () => setSheetState('expanded'));
    let suppressNextToggleClick = false;
    sheetToggleBtn.addEventListener('click', () => {
      if (suppressNextToggleClick) {
        suppressNextToggleClick = false;
        return;
      }
      if (currentSheetState === 'collapsed') setSheetState('default');
      else if (currentSheetState === 'default') setSheetState('expanded');
      else setSheetState('default');
    });
    collapsedSpeedChip.addEventListener('click', () => setSheetState('default'));

    // True 1:1 finger-following drag (Pointer Events work on both real touch & DevTools mouse emulation)
    let activePointerId = null;
    let dragStartPointerY = 0;
    let dragStartSheetY = 0;
    let lastSampleY = 0;
    let lastSampleTime = 0;
    let instantVelocity = 0; // px/ms
    let dragRaf = null;
    let pendingDragY = 0;
    let didDragMove = false;

    const canStartSheetDrag = (target) => {
      if (!isMobileSheetMode()) return false;
      if (target.closest('.sheet-size-toggles, button:not(.sheet-handle-btn), input, label, a')) {
        return false;
      }
      if (sheetHandleBar.contains(target)) return true;
      // Allow dragging from top of panel / hero area when not scrolled down
      if (cockpitScrollEl && cockpitScrollEl.contains(target) && cockpitScrollEl.scrollTop <= 1) {
        return true;
      }
      return false;
    };

    const startSheetDrag = (pointerId, clientY, target) => {
      if (!canStartSheetDrag(target)) return false;
      const snaps = computeSheetMetrics();
      if (!snaps) return false;
      activePointerId = pointerId;
      dragStartPointerY = clientY;
      dragStartSheetY = currentSheetY;
      lastSampleY = clientY;
      lastSampleTime = performance.now();
      instantVelocity = 0;
      didDragMove = false;
      cockpitPanel.classList.add('is-dragging');
      return true;
    };

    const moveSheetDrag = (clientY) => {
      if (activePointerId == null) return;
      const rawDy = clientY - dragStartPointerY;
      if (!didDragMove && Math.abs(rawDy) < 5) return;
      didDragMove = true;

      // Update smoothed instantaneous velocity for natural flick release
      const now = performance.now();
      const dt = now - lastSampleTime;
      if (dt > 8) {
        const v = (clientY - lastSampleY) / dt;
        instantVelocity = instantVelocity * 0.4 + v * 0.6;
        lastSampleY = clientY;
        lastSampleTime = now;
      }

      // 1:1 tracking between expanded (0) and collapsed, soft rubber-band past ends
      let nextY = dragStartSheetY + rawDy;
      if (nextY < sheetSnaps.expanded) {
        nextY = sheetSnaps.expanded + (nextY - sheetSnaps.expanded) * 0.18;
      } else if (nextY > sheetSnaps.collapsed) {
        nextY = sheetSnaps.collapsed + (nextY - sheetSnaps.collapsed) * 0.18;
      }

      pendingDragY = nextY;
      if (!dragRaf) {
        dragRaf = requestAnimationFrame(() => {
          applySheetY(pendingDragY, false);
          dragRaf = null;
        });
      }
    };

    const finishSheetDrag = () => {
      if (activePointerId == null) return;
      if (dragRaf) {
        cancelAnimationFrame(dragRaf);
        dragRaf = null;
      }
      const moved = didDragMove;
      const releaseY = pendingDragY;
      const v = instantVelocity;
      activePointerId = null;
      didDragMove = false;

      if (!moved) {
        cockpitPanel.classList.remove('is-dragging');
        return;
      }

      suppressNextToggleClick = true;
      setTimeout(() => { suppressNextToggleClick = false; }, 140);

      // Project forward slightly using release velocity so gentle flicks glide to the right snap stop
      const projectedY = releaseY + v * 150;
      const candidates = [
        { state: 'expanded', y: sheetSnaps.expanded },
        { state: 'default', y: sheetSnaps.default },
        { state: 'collapsed', y: sheetSnaps.collapsed }
      ];
      candidates.sort((a, b) => Math.abs(a.y - projectedY) - Math.abs(b.y - projectedY));
      setSheetState(candidates[0].state, { animate: true });
    };

    cockpitPanel.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (startSheetDrag(e.pointerId, e.clientY, e.target)) {
        try { cockpitPanel.setPointerCapture(e.pointerId); } catch {}
      }
    });
    cockpitPanel.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activePointerId) return;
      moveSheetDrag(e.clientY);
    });
    cockpitPanel.addEventListener('pointerup', (e) => {
      if (e.pointerId !== activePointerId) return;
      finishSheetDrag();
    });
    cockpitPanel.addEventListener('pointercancel', (e) => {
      if (e.pointerId !== activePointerId) return;
      finishSheetDrag();
    });

    // Re-sync snap positions cleanly on resize / orientation change
    window.addEventListener('resize', () => {
      if (isMobileSheetMode()) {
        setSheetState(currentSheetState, { animate: false });
      } else {
        computeSheetMetrics();
      }
    });

    // Trip Start / Demo / Pause / Stop
    startTripBtn.addEventListener('click', () => {
      exitViewingSavedTrip();
      recoveryBanner.classList.add('hidden');
      Storage.clearActiveTrip();
      liveGapRoutes.clear();
      mapCtrl.clearRoute();
      mapCtrl.enableAutoFollow();
      if (tracker.startTrip()) {
        updateTripNotification(tracker.getTelemetry(), true);
        U.showToast('Trip started — tracking live GPS');
      }
    });

    demoTripBtn.addEventListener('click', async () => {
      if (demoTripBtn.disabled) return;
      exitViewingSavedTrip();
      recoveryBanner.classList.add('hidden');
      Storage.clearActiveTrip();
      liveGapRoutes.clear();
      mapCtrl.clearRoute();
      mapCtrl.enableAutoFollow();

      let roadLoop = null;
      if (Routing) {
        demoTripBtn.disabled = true;
        const centerLat = tracker.lastKnownPosition ? tracker.lastKnownPosition.lat : 12.97582;
        const centerLng = tracker.lastKnownPosition ? tracker.lastKnownPosition.lng : 77.59864;
        U.showToast(tracker.lastKnownPosition ? 'Finding nearby roads for demo…' : 'Loading real road route for demo…', 1600);
        roadLoop = await Routing.buildDemoRoadLoop(centerLat, centerLng);
        demoTripBtn.disabled = false;
        if (tracker.state !== 'idle') return;
      }

      tracker.startDemoTrip(roadLoop);
      updateTripNotification(tracker.getTelemetry(), true);
      U.showToast(
        roadLoop
          ? (tracker.lastKnownPosition ? 'Demo started on nearby roads' : 'Demo started on real roads')
          : 'Demo simulation started'
      );
    });

    pauseResumeBtn.addEventListener('click', () => {
      if (tracker.state === 'tracking') {
        tracker.pauseTrip();
        updateTripNotification(tracker.getTelemetry(), true);
        U.showToast('Trip paused');
      } else if (tracker.state === 'paused') {
        tracker.resumeTrip();
        mapCtrl.enableAutoFollow();
        updateTripNotification(tracker.getTelemetry(), true);
        U.showToast('Trip resumed');
      }
    });

    stopTripBtn.addEventListener('click', () => openStopConfirm());

    confirmKeepBtn.addEventListener('click', () => stopConfirmOverlay.classList.add('hidden'));
    confirmDiscardBtn.addEventListener('click', () => {
      stopConfirmOverlay.classList.add('hidden');
      tracker.discardTrip();
      liveGapRoutes.clear();
      closeTripNotification();
      mapCtrl.clearRoute();
      U.showToast('Trip discarded');
    });
    confirmSaveBtn.addEventListener('click', () => {
      stopConfirmOverlay.classList.add('hidden');
      const completed = tracker.stopTrip();
      liveGapRoutes.clear();
      closeTripNotification();
      if (!completed) return;
      Storage.saveTrip(completed);
      renderHistory();
      mapCtrl.clearRoute();
      openSummaryModal(completed);
      U.showToast('Trip saved to history!');
    });

    // Summary Modal actions
    summaryCloseBtn.addEventListener('click', closeSummaryModal);
    summaryDoneBtn.addEventListener('click', () => {
      closeSummaryModal();
      if (activeSummaryTrip && activeSummaryTrip.pointCount > 0) {
        viewTripOnMap(activeSummaryTrip);
      }
    });
    summaryOverlay.addEventListener('click', (e) => {
      if (e.target === summaryOverlay) closeSummaryModal();
    });
    summaryExportGpxBtn.addEventListener('click', async () => {
      if (!activeSummaryTrip) return;
      activeSummaryTrip.name = summaryNameInput.value.trim() || activeSummaryTrip.name;
      let exportTrip = activeSummaryTrip;
      if (activeSummaryRoad?.usedRoadRouting && activeSummaryRoad.segments?.length) {
        exportTrip = { ...activeSummaryTrip, segments: activeSummaryRoad.segments };
      } else if (Routing && activeSummaryTrip.segments?.some((s) => s.length >= 2)) {
        const snapped = await Routing.snapSegmentsToRoads(activeSummaryTrip.segments);
        if (snapped?.usedRoadRouting && snapped.segments?.length) {
          exportTrip = { ...activeSummaryTrip, segments: snapped.segments };
        }
      }
      const gpx = U.tripToGpx(exportTrip);
      U.downloadFile(`${U.sanitizeFilename(exportTrip.name)}.gpx`, gpx, 'application/gpx+xml');
      U.showToast('GPX file exported');
    });
    summaryExportJsonBtn.addEventListener('click', () => {
      if (!activeSummaryTrip) return;
      activeSummaryTrip.name = summaryNameInput.value.trim() || activeSummaryTrip.name;
      const json = JSON.stringify(activeSummaryTrip, null, 2);
      U.downloadFile(`${U.sanitizeFilename(activeSummaryTrip.name)}.json`, json, 'application/json');
      U.showToast('JSON file exported');
    });

    // ===== Auth & Profile UI Helpers =====
    function getInitials(name, email) {
      const src = (name || email || 'WP').trim();
      const parts = src.split(/\s+/).filter(Boolean);
      if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
      return src.slice(0, 2).toUpperCase();
    }

    function setAuthMode(mode) {
      authMode = mode === 'register' ? 'register' : 'login';
      const isReg = authMode === 'register';
      authTabLogin.classList.toggle('active', !isReg);
      authTabLogin.setAttribute('aria-selected', String(!isReg));
      authTabRegister.classList.toggle('active', isReg);
      authTabRegister.setAttribute('aria-selected', String(isReg));
      authNameGroup.classList.toggle('hidden', !isReg);
      authNameInput.required = isReg;
      authPasswordInput.autocomplete = isReg ? 'new-password' : 'current-password';
      authSubmitBtn.textContent = isReg ? 'Create Account' : 'Sign In';
      authModalTitle.textContent = isReg ? 'Create your account' : 'Sign in to WayPulse';
      authErrorBox.classList.add('hidden');
      authErrorBox.textContent = '';
    }

    function updateProfileStats() {
      const user = Storage.getUser();
      const trips = Storage.getTrips();
      const totalDistM = trips.reduce((s, t) => s + (t.distanceM || 0), 0);
      profileTripCount.textContent = String(trips.length);
      profileDistTotal.textContent = `${U.metersToDisplayDistance(totalDistM, currentUnit).toFixed(1)} ${U.distUnitLabel(currentUnit)}`;
      const cloud = Storage.getCloudStatus();
      profileSyncLabel.textContent = cloud.connected && user ? 'Synced' : 'Local';
      profileSyncLabel.classList.toggle('profile-sync-ok', Boolean(cloud.connected && user));
    }

    function renderAccountState(user) {
      const signedIn = Boolean(user);
      accountOpenBtn.classList.toggle('is-signed-in', signedIn);
      accountGuestIcon.classList.toggle('hidden', signedIn);
      accountAvatar.classList.toggle('hidden', !signedIn);
      authGuestView.classList.toggle('hidden', signedIn);
      authProfileView.classList.toggle('hidden', !signedIn);

      if (signedIn) {
        const initials = getInitials(user.name, user.email);
        accountAvatar.textContent = initials;
        accountOpenBtn.title = `${user.name} (${user.email})`;
        profileAvatarLg.textContent = initials;
        profileName.textContent = user.name || 'WayPulse User';
        profileEmail.textContent = user.email || '';
        authBadge.textContent = 'Account';
        authModalTitle.textContent = 'Your Account';
        updateProfileStats();
      } else {
        accountOpenBtn.title = 'Sign in to sync across devices';
        authBadge.textContent = 'Cloud Sync';
        setAuthMode(authMode);
      }

      const cloud = Storage.getCloudStatus();
      historyAuthBanner.classList.toggle('hidden', signedIn || cloud.status === 'unconfigured');
      syncCloudBtn.classList.toggle('hidden', !(signedIn && cloud.connected && Storage.getTrips().length > 0));
    }

    function openAuthModal(mode) {
      if (mode) setAuthMode(mode);
      renderAccountState(Storage.getUser());
      authErrorBox.classList.add('hidden');
      authOverlay.classList.remove('hidden');
      if (!Storage.getUser()) {
        setTimeout(() => (authMode === 'register' ? authNameInput : authEmailInput).focus(), 80);
      }
    }

    function closeAuthModal() {
      authOverlay.classList.add('hidden');
    }

    function updateInstallButtons() {
      const show = Boolean(deferredInstallPrompt);
      authInstallBtnGuest.classList.toggle('hidden', !show);
      authInstallBtnUser.classList.toggle('hidden', !show);
    }

    async function promptPwaInstall() {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      try {
        const choice = await deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === 'accepted') {
          U.showToast('WayPulse installed!');
        }
      } catch {}
      deferredInstallPrompt = null;
      updateInstallButtons();
    }

    // History Drawer actions
    const openHistory = () => {
      renderHistory();
      renderAccountState(Storage.getUser());
      historyOverlay.classList.remove('hidden');
    };
    historyOpenBtn.addEventListener('click', openHistory);
    desktopViewAllBtn.addEventListener('click', openHistory);
    historyCloseBtn.addEventListener('click', () => historyOverlay.classList.add('hidden'));
    historyOverlay.addEventListener('click', (e) => {
      if (e.target === historyOverlay) historyOverlay.classList.add('hidden');
    });
    historySignInBtn.addEventListener('click', () => {
      historyOverlay.classList.add('hidden');
      openAuthModal('login');
    });

    // Account & Auth Modal actions
    accountOpenBtn.addEventListener('click', () => openAuthModal());
    authCloseBtn.addEventListener('click', closeAuthModal);
    authOverlay.addEventListener('click', (e) => {
      if (e.target === authOverlay) closeAuthModal();
    });
    authTabLogin.addEventListener('click', () => setAuthMode('login'));
    authTabRegister.addEventListener('click', () => setAuthMode('register'));
    authPwToggleBtn.addEventListener('click', () => {
      const isHidden = authPasswordInput.type === 'password';
      authPasswordInput.type = isHidden ? 'text' : 'password';
      authPwToggleBtn.textContent = isHidden ? 'Hide' : 'Show';
    });

    authForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      authErrorBox.classList.add('hidden');
      const name = authNameInput.value.trim();
      const email = authEmailInput.value.trim();
      const password = authPasswordInput.value;

      if (authMode === 'register' && name.length < 2) {
        authErrorBox.textContent = 'Please enter your name (at least 2 characters).';
        authErrorBox.classList.remove('hidden');
        return;
      }
      if (!email || !password) {
        authErrorBox.textContent = 'Please enter your email and password.';
        authErrorBox.classList.remove('hidden');
        return;
      }

      authSubmitBtn.disabled = true;
      authSubmitBtn.textContent = authMode === 'register' ? 'Creating...' : 'Signing in...';

      const result = authMode === 'register'
        ? await Storage.register({ name, email, password })
        : await Storage.login({ email, password });

      authSubmitBtn.disabled = false;
      authSubmitBtn.textContent = authMode === 'register' ? 'Create Account' : 'Sign In';

      if (!result.ok) {
        authErrorBox.textContent = result.error || 'Authentication failed.';
        authErrorBox.classList.remove('hidden');
        return;
      }

      authPasswordInput.value = '';
      renderHistory();
      renderAccountState(result.user);
      closeAuthModal();

      if (result.guestSynced > 0) {
        U.showToast(`Signed in & synced ${result.guestSynced} local ${result.guestSynced === 1 ? 'trip' : 'trips'}!`);
      } else {
        U.showToast(`Welcome${result.user.name ? ', ' + result.user.name : ''}!`);
      }
    });

    profileViewHistoryBtn.addEventListener('click', () => {
      closeAuthModal();
      openHistory();
    });

    profileSyncNowBtn.addEventListener('click', async () => {
      profileSyncNowBtn.disabled = true;
      await Storage.syncPendingTrips();
      await Storage.loadTripsFromCloud();
      profileSyncNowBtn.disabled = false;
      renderHistory();
      updateProfileStats();
      U.showToast('Trip history refreshed from cloud');
    });

    profileSignOutBtn.addEventListener('click', async () => {
      await Storage.logout();
      exitViewingSavedTrip();
      renderHistory();
      renderAccountState(null);
      closeAuthModal();
      U.showToast('Signed out');
    });

    authInstallBtnGuest.addEventListener('click', promptPwaInstall);
    authInstallBtnUser.addEventListener('click', promptPwaInstall);

    const pendingDeletes = new Map(); // tripId -> { trip, timer }

    function showActionToast(message, actionLabel, onAction, durationMs = 5000) {
      const container = document.getElementById('toastContainer');
      if (!container) return () => {};
      const el = document.createElement('div');
      el.className = 'toast toast-with-action';
      const span = document.createElement('span');
      span.textContent = message;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action-btn';
      btn.textContent = actionLabel;
      el.appendChild(span);
      el.appendChild(btn);
      container.appendChild(el);

      let closed = false;
      const dismiss = () => {
        if (closed) return;
        closed = true;
        el.style.opacity = '0';
        el.style.transition = 'opacity 0.25s ease';
        setTimeout(() => el.remove(), 260);
      };
      const timer = setTimeout(dismiss, durationMs);
      btn.addEventListener('click', () => {
        clearTimeout(timer);
        dismiss();
        if (typeof onAction === 'function') onAction();
      });
      return () => {
        clearTimeout(timer);
        dismiss();
      };
    }

    window.addEventListener('pagehide', () => {
      for (const [id, entry] of pendingDeletes.entries()) {
        clearTimeout(entry.timer);
        Storage.commitTripDelete(id);
      }
      pendingDeletes.clear();
    });

    historyList.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const card = btn.closest('.trip-card');
      const id = card?.dataset.id;
      const trip = Storage.getTrips().find((t) => t.id === id);
      if (!trip) return;

      const action = btn.dataset.action;
      if (action === 'view') {
        await viewTripOnMap(trip);
      } else if (action === 'gpx') {
        const fullTrip = Array.isArray(trip.segments) ? trip : await Storage.ensureTripDetails(trip.id);
        if (!fullTrip || !Array.isArray(fullTrip.segments)) {
          U.showToast('Could not load route points for export');
          return;
        }
        let exportTrip = fullTrip;
        if (Routing && fullTrip.segments.some((s) => s.length >= 2)) {
          const snapped = await Routing.snapSegmentsToRoads(fullTrip.segments);
          if (snapped?.usedRoadRouting && snapped.segments?.length) {
            exportTrip = { ...fullTrip, segments: snapped.segments };
          }
        }
        U.downloadFile(`${U.sanitizeFilename(exportTrip.name)}.gpx`, U.tripToGpx(exportTrip), 'application/gpx+xml');
        U.showToast('GPX file exported');
      } else if (action === 'delete') {
        const tripSnapshot = { ...trip };
        Storage.deleteTrip(trip.id, { skipCloud: true });
        if (viewingSavedTrip?.id === trip.id) exitViewingSavedTrip();
        renderHistory();
        updateProfileStats();

        const timer = setTimeout(() => {
          pendingDeletes.delete(tripSnapshot.id);
          Storage.commitTripDelete(tripSnapshot.id);
        }, 5000);
        pendingDeletes.set(tripSnapshot.id, { trip: tripSnapshot, timer });

        showActionToast('Trip removed', 'Undo', () => {
          const pending = pendingDeletes.get(tripSnapshot.id);
          if (!pending) return;
          clearTimeout(pending.timer);
          pendingDeletes.delete(tripSnapshot.id);
          Storage.restoreTrip(tripSnapshot);
          renderHistory();
          updateProfileStats();
          U.showToast('Trip restored');
        }, 5000);
      }
    });

    desktopRecentList.addEventListener('click', async (e) => {
      const item = e.target.closest('.recent-item');
      if (!item) return;
      const trip = Storage.getTrips().find((t) => t.id === item.dataset.id);
      if (trip) await viewTripOnMap(trip);
    });

    clearHistoryBtn.addEventListener('click', () => {
      const scopeMsg = Storage.getUser()
        ? 'Delete all saved trips from your account?'
        : 'Delete all saved trips from this device?';
      if (window.confirm(scopeMsg)) {
        Storage.clearTrips();
        exitViewingSavedTrip();
        renderHistory();
        updateProfileStats();
        U.showToast('Trip history cleared');
      }
    });

    // Active Trip Recovery banner
    recoverResumeBtn.addEventListener('click', () => {
      recoveryBanner.classList.add('hidden');
      if (!pendingRecoverySnap) return;
      liveGapRoutes.clear();
      tracker.restoreSnapshot(pendingRecoverySnap);
      mapCtrl.renderRoute(pendingRecoverySnap.segments || [], { fit: true, snapToRoads: !pendingRecoverySnap.isDemo });
      U.showToast('Trip restored — tap Resume when ready');
      pendingRecoverySnap = null;
    });
    recoverDiscardBtn.addEventListener('click', () => {
      recoveryBanner.classList.add('hidden');
      Storage.clearActiveTrip();
      liveGapRoutes.clear();
      pendingRecoverySnap = null;
    });

    // Keyboard shortcuts (nice desktop bonus)
    document.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        layerPopover.classList.add('hidden');
        historyOverlay.classList.add('hidden');
        stopConfirmOverlay.classList.add('hidden');
        closeAuthModal();
        if (!summaryOverlay.classList.contains('hidden')) closeSummaryModal();
      } else if (e.code === 'Space' && tracker.state !== 'idle') {
        e.preventDefault();
        pauseResumeBtn.click();
      } else if (e.key.toLowerCase() === 'c') {
        mapCtrl.enableAutoFollow();
      }
    });

    function updateLocationAlertBanner(status) {
      if (tracker.isDemo || status === 'ok' || status === 'checking') {
        locationAlertBanner.classList.add('hidden');
        return;
      }
      if (status === 'denied') {
        locationAlertTitle.textContent = 'Location permission blocked';
        locationAlertDesc.textContent = 'Allow location access in your browser settings to track trips.';
      } else if (status === 'unsupported') {
        locationAlertTitle.textContent = 'GPS not available';
        locationAlertDesc.textContent = 'This browser does not support location tracking. Try Demo mode.';
      } else {
        locationAlertTitle.textContent = 'Location is turned off';
        locationAlertDesc.textContent = 'Turn on Location in your phone settings — we will reconnect automatically.';
      }
      locationAlertBanner.classList.remove('hidden');
    }

    locationRetryBtn.addEventListener('click', () => {
      U.showToast('Checking location…', 1500);
      tracker.recheckLocation(true);
    });

    gpsBadge.addEventListener('click', () => {
      if (tracker.isDemo) return;
      U.showToast('Checking GPS signal…', 1500);
      tracker.recheckLocation(true);
    });

    // Save snapshot immediately when backgrounded/locked; recover GPS & Wake Lock on return
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        if (tracker.state !== 'idle') {
          tracker.persistNow();
          updateTripNotification(tracker.getTelemetry(), true);
        }
      } else if (document.visibilityState === 'visible') {
        tracker.onAppResume();
        if (!tracker.isDemo && tracker.locationStatus !== 'ok') {
          tracker.recheckLocation(false);
        }
      }
    });
    window.addEventListener('pagehide', () => {
      if (tracker.state !== 'idle') {
        tracker.persistNow();
      }
    });

    // Listen for Pause / Resume / Stop clicks from the lock-screen notification
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', (event) => {
        const msg = event.data;
        if (!msg || msg.type !== 'wp-trip-action') return;
        if (msg.action === 'pause' && tracker.state === 'tracking') {
          tracker.pauseTrip();
          updateTripNotification(tracker.getTelemetry(), true);
        } else if (msg.action === 'resume' && tracker.state === 'paused') {
          tracker.resumeTrip();
          updateTripNotification(tracker.getTelemetry(), true);
        } else if (msg.action === 'stop' && tracker.state !== 'idle') {
          openStopConfirm();
        }
      });
    }

    // ===== Boot Sequence =====
    applyTheme(currentTheme);
    syncMapStyleButtons(settings.mapStyle);
    applyUnit(currentUnit);
    renderHistory();
    // Initialize exact mobile bottom-sheet snap position cleanly without initial jump
    setSheetState(currentSheetState, { animate: false });
    requestAnimationFrame(() => setSheetState(currentSheetState, { animate: false }));

    // Cloud sync status indicator & manual sync
    Storage.onCloudStatusChange(({ connected, status, message, user }) => {
      dbStatusRow.dataset.status = status;
      dbStatusText.textContent = message;
      historyAuthBanner.classList.toggle('hidden', Boolean(user) || status === 'unconfigured');
      syncCloudBtn.classList.toggle('hidden', !(connected && user && Storage.getTrips().length > 0));
    });

    Storage.onAuthChange((user) => {
      renderAccountState(user);
    });

    syncCloudBtn.addEventListener('click', async () => {
      syncCloudBtn.disabled = true;
      await Storage.syncPendingTrips();
      const result = await Storage.syncLocalTripsToCloud();
      await Storage.loadTripsFromCloud();
      syncCloudBtn.disabled = false;
      renderHistory();
      if (result.ok) {
        U.showToast(result.synced > 0
          ? `Synced ${result.synced} ${result.synced === 1 ? 'trip' : 'trips'} to your account`
          : 'All trips are up to date');
      } else {
        U.showToast('Sync failed — check your connection');
      }
    });

    // Auto-sync when device reconnects to the internet
    window.addEventListener('online', () => {
      Storage.loadTripsFromCloud().then(() => {
        renderHistory();
        renderAccountState(Storage.getUser());
      });
    });

    // Load session & latest trips from MongoDB Atlas (if signed in)
    Storage.loadTripsFromCloud().then(() => {
      renderHistory();
      renderAccountState(Storage.getUser());
    });

    // PWA install prompt support
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      updateInstallButtons();
    });
    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      updateInstallButtons();
      U.showToast('WayPulse added to your home screen!');
    });

    // Handle PWA shortcut launch actions (?action=start | ?action=history)
    try {
      const action = new URLSearchParams(location.search).get('action');
      if (action === 'history') {
        setTimeout(openHistory, 180);
      } else if (action === 'start') {
        setTimeout(() => startTripBtn.click(), 350);
      }
    } catch {}

    // Check for unfinished active trip to recover
    const savedActive = Storage.getActiveTrip();
    if (savedActive && savedActive.distanceM >= 0 && savedActive.segments?.some((s) => s.length > 0)) {
      pendingRecoverySnap = savedActive;
      const dist = U.metersToDisplayDistance(savedActive.distanceM, currentUnit).toFixed(2);
      const dur = U.formatDuration(savedActive.movingMsAccum);
      recoveryDetails.textContent = `${dist} ${U.distUnitLabel(currentUnit)} • ${dur} recorded`;
      recoveryBanner.classList.remove('hidden');
    }

    // Start continuous location monitor & initial GPS lock
    tracker.startLocationMonitor();
    tracker.locateOnce();

    // Register lightweight PWA service worker and prompt user to reload on new versions
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      const hadController = Boolean(navigator.serviceWorker.controller);
      let refreshShown = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || refreshShown) return;
        refreshShown = true;
        showActionToast('App updated', 'Reload', () => location.reload(), 12000);
      });
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  });
})();
