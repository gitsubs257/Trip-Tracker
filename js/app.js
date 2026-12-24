/* WayPulse — Application Controller & UI Wiring */
(function () {
  'use strict';

  const U = window.WP_Utils;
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
    let viewingSavedTrip = null;
    let pendingRecoverySnap = null;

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
    const desktopRecentList = $('desktopRecentList');
    const desktopViewAllBtn = $('desktopViewAllBtn');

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
    const exitViewingTripBtn = $('exitViewingTripBtn');

    const recoveryBanner = $('recoveryBanner');
    const recoveryDetails = $('recoveryDetails');
    const recoverResumeBtn = $('recoverResumeBtn');
    const recoverDiscardBtn = $('recoverDiscardBtn');

    const sheetHandleBar = $('sheetHandleBar');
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
      },
      onPosition: ({ lat, lng, accuracy, heading, forceCenter }) => {
        mapCtrl.updateCurrentPosition(lat, lng, accuracy, heading, forceCenter);
      },
      onGpsStatus: (quality, label) => {
        gpsBadge.dataset.quality = quality;
        gpsLabel.textContent = label;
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

    function setSheetState(next) {
      currentSheetState = next;
      appShell.dataset.sheet = next;
      setTimeout(() => mapCtrl.invalidateSize(), 260);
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
    }

    // ===== Saved Trip Viewing =====
    function exitViewingSavedTrip() {
      if (!viewingSavedTrip) return;
      viewingSavedTrip = null;
      viewingTripBanner.classList.add('hidden');
      mapCtrl.clearRoute();
      if (tracker.state !== 'idle' && tracker.segments.length) {
        mapCtrl.renderRoute(tracker.segments, { showEndMarker: false });
      }
      if (window.innerWidth < 900 && currentSheetState === 'collapsed') {
        setSheetState('default');
      }
    }

    function viewTripOnMap(trip) {
      if (!trip) return;
      viewingSavedTrip = trip;
      viewingTripTitle.textContent = trip.name || 'Saved Trip';
      viewingTripBanner.classList.remove('hidden');
      historyOverlay.classList.add('hidden');
      mapCtrl.renderRoute(trip.segments || [], { showEndMarker: true, fit: true });
      if (window.innerWidth < 900) {
        setSheetState('collapsed');
      }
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
        const avg = U.mpsToDisplaySpeed(trip.avgSpeedMps, currentUnit).toFixed(1);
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
            <div class="trip-card-stats">
              <div class="trip-card-stat">
                <span>Distance</span>
                <strong class="mono-num">${dist} ${distLbl}</strong>
              </div>
              <div class="trip-card-stat">
                <span>Avg Speed</span>
                <strong class="mono-num">${avg} ${spdLbl}</strong>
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
      sumDist.textContent = `${U.metersToDisplayDistance(trip.distanceM, currentUnit).toFixed(2)} ${dstLbl}`;
      sumAvg.textContent = `${U.mpsToDisplaySpeed(trip.avgSpeedMps, currentUnit).toFixed(1)} ${spdLbl}`;
      sumMax.textContent = `${U.mpsToDisplaySpeed(trip.maxSpeedMps, currentUnit).toFixed(1)} ${spdLbl}`;
      sumDuration.textContent = U.formatDuration(trip.movingMs);
      sumPaused.textContent = U.formatDuration(trip.pausedMs);
      sumPoints.textContent = String(trip.pointCount || 0);
    }

    function openSummaryModal(trip) {
      activeSummaryTrip = trip;
      summaryNameInput.value = trip.name || 'Trip';
      populateSummaryStats(trip);
      summaryOverlay.classList.remove('hidden');
      setTimeout(() => mapCtrl.renderSummaryMap('summaryMap', trip), 60);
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
    sheetToggleBtn.addEventListener('click', () => {
      if (currentSheetState === 'collapsed') setSheetState('default');
      else if (currentSheetState === 'default') setSheetState('expanded');
      else setSheetState('default');
    });
    collapsedSpeedChip.addEventListener('click', () => setSheetState('default'));

    let touchStartY = null;
    sheetHandleBar.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) touchStartY = e.touches[0].clientY;
    }, { passive: true });
    sheetHandleBar.addEventListener('touchend', (e) => {
      if (touchStartY == null) return;
      const dy = e.changedTouches[0].clientY - touchStartY;
      touchStartY = null;
      if (dy < -36) {
        setSheetState(currentSheetState === 'collapsed' ? 'default' : 'expanded');
      } else if (dy > 36) {
        setSheetState(currentSheetState === 'expanded' ? 'default' : 'collapsed');
      }
    }, { passive: true });

    // Trip Start / Demo / Pause / Stop
    startTripBtn.addEventListener('click', () => {
      exitViewingSavedTrip();
      recoveryBanner.classList.add('hidden');
      Storage.clearActiveTrip();
      mapCtrl.clearRoute();
      mapCtrl.enableAutoFollow();
      if (tracker.startTrip()) {
        U.showToast('Trip started — tracking live GPS');
      }
    });

    demoTripBtn.addEventListener('click', () => {
      exitViewingSavedTrip();
      recoveryBanner.classList.add('hidden');
      Storage.clearActiveTrip();
      mapCtrl.clearRoute();
      mapCtrl.enableAutoFollow();
      tracker.startDemoTrip();
      U.showToast('Demo simulation started');
    });

    pauseResumeBtn.addEventListener('click', () => {
      if (tracker.state === 'tracking') {
        tracker.pauseTrip();
        U.showToast('Trip paused');
      } else if (tracker.state === 'paused') {
        tracker.resumeTrip();
        mapCtrl.enableAutoFollow();
        U.showToast('Trip resumed');
      }
    });

    stopTripBtn.addEventListener('click', () => openStopConfirm());

    confirmKeepBtn.addEventListener('click', () => stopConfirmOverlay.classList.add('hidden'));
    confirmDiscardBtn.addEventListener('click', () => {
      stopConfirmOverlay.classList.add('hidden');
      tracker.discardTrip();
      mapCtrl.clearRoute();
      U.showToast('Trip discarded');
    });
    confirmSaveBtn.addEventListener('click', () => {
      stopConfirmOverlay.classList.add('hidden');
      const completed = tracker.stopTrip();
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
    summaryExportGpxBtn.addEventListener('click', () => {
      if (!activeSummaryTrip) return;
      activeSummaryTrip.name = summaryNameInput.value.trim() || activeSummaryTrip.name;
      const gpx = U.tripToGpx(activeSummaryTrip);
      U.downloadFile(`${U.sanitizeFilename(activeSummaryTrip.name)}.gpx`, gpx, 'application/gpx+xml');
      U.showToast('GPX file exported');
    });
    summaryExportJsonBtn.addEventListener('click', () => {
      if (!activeSummaryTrip) return;
      activeSummaryTrip.name = summaryNameInput.value.trim() || activeSummaryTrip.name;
      const json = JSON.stringify(activeSummaryTrip, null, 2);
      U.downloadFile(`${U.sanitizeFilename(activeSummaryTrip.name)}.json`, json, 'application/json');
      U.showToast('JSON file exported');
    });

    // History Drawer actions
    const openHistory = () => {
      renderHistory();
      historyOverlay.classList.remove('hidden');
    };
    historyOpenBtn.addEventListener('click', openHistory);
    desktopViewAllBtn.addEventListener('click', openHistory);
    historyCloseBtn.addEventListener('click', () => historyOverlay.classList.add('hidden'));
    historyOverlay.addEventListener('click', (e) => {
      if (e.target === historyOverlay) historyOverlay.classList.add('hidden');
    });

    historyList.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const card = btn.closest('.trip-card');
      const id = card?.dataset.id;
      const trip = Storage.getTrips().find((t) => t.id === id);
      if (!trip) return;

      const action = btn.dataset.action;
      if (action === 'view') {
        viewTripOnMap(trip);
      } else if (action === 'gpx') {
        U.downloadFile(`${U.sanitizeFilename(trip.name)}.gpx`, U.tripToGpx(trip), 'application/gpx+xml');
        U.showToast('GPX file exported');
      } else if (action === 'delete') {
        Storage.deleteTrip(trip.id);
        if (viewingSavedTrip?.id === trip.id) exitViewingSavedTrip();
        renderHistory();
        U.showToast('Trip removed');
      }
    });

    desktopRecentList.addEventListener('click', (e) => {
      const item = e.target.closest('.recent-item');
      if (!item) return;
      const trip = Storage.getTrips().find((t) => t.id === item.dataset.id);
      if (trip) viewTripOnMap(trip);
    });

    clearHistoryBtn.addEventListener('click', () => {
      if (window.confirm('Delete all saved trips from this device?')) {
        Storage.clearTrips();
        exitViewingSavedTrip();
        renderHistory();
        U.showToast('Trip history cleared');
      }
    });

    // Active Trip Recovery banner
    recoverResumeBtn.addEventListener('click', () => {
      recoveryBanner.classList.add('hidden');
      if (!pendingRecoverySnap) return;
      tracker.restoreSnapshot(pendingRecoverySnap);
      mapCtrl.renderRoute(pendingRecoverySnap.segments || [], { fit: true });
      U.showToast('Trip restored — tap Resume when ready');
      pendingRecoverySnap = null;
    });
    recoverDiscardBtn.addEventListener('click', () => {
      recoveryBanner.classList.add('hidden');
      Storage.clearActiveTrip();
      pendingRecoverySnap = null;
    });

    // Keyboard shortcuts (nice desktop bonus)
    document.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        layerPopover.classList.add('hidden');
        historyOverlay.classList.add('hidden');
        stopConfirmOverlay.classList.add('hidden');
        if (!summaryOverlay.classList.contains('hidden')) closeSummaryModal();
      } else if (e.code === 'Space' && tracker.state !== 'idle') {
        e.preventDefault();
        pauseResumeBtn.click();
      } else if (e.key.toLowerCase() === 'c') {
        mapCtrl.enableAutoFollow();
      }
    });

    // Re-acquire Wake Lock if user switches back to tab mid-trip
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && tracker.state === 'tracking') {
        tracker.setKeepScreenAwake(wakeLockToggle.checked);
      }
    });

    // ===== Boot Sequence =====
    applyTheme(currentTheme);
    syncMapStyleButtons(settings.mapStyle);
    applyUnit(currentUnit);
    renderHistory();

    // Cloud sync status indicator & manual sync
    Storage.onCloudStatusChange(({ connected, status, message }) => {
      dbStatusRow.dataset.status = status;
      dbStatusText.textContent = message;
      syncCloudBtn.classList.toggle('hidden', !connected || Storage.getTrips().length === 0);
    });

    syncCloudBtn.addEventListener('click', async () => {
      syncCloudBtn.disabled = true;
      const result = await Storage.syncLocalTripsToCloud();
      syncCloudBtn.disabled = false;
      if (result.ok) {
        U.showToast(result.synced > 0
          ? `Synced ${result.synced} local ${result.synced === 1 ? 'trip' : 'trips'} to MongoDB Atlas`
          : 'All trips already synced with Atlas');
      } else {
        U.showToast('Sync failed — check server connection');
      }
    });

    // Load latest trips from MongoDB Atlas (if connected)
    Storage.loadTripsFromCloud().then(() => {
      renderHistory();
      const cloud = Storage.getCloudStatus();
      syncCloudBtn.classList.toggle('hidden', !cloud.connected || Storage.getTrips().length === 0);
    });

    // Check for unfinished active trip to recover
    const savedActive = Storage.getActiveTrip();
    if (savedActive && savedActive.distanceM >= 0 && savedActive.segments?.some((s) => s.length > 0)) {
      pendingRecoverySnap = savedActive;
      const dist = U.metersToDisplayDistance(savedActive.distanceM, currentUnit).toFixed(2);
      const dur = U.formatDuration(savedActive.movingMsAccum);
      recoveryDetails.textContent = `${dist} ${U.distUnitLabel(currentUnit)} • ${dur} recorded`;
      recoveryBanner.classList.remove('hidden');
    }

    // Attempt initial GPS lock cleanly
    tracker.locateOnce();

    // Register lightweight PWA service worker
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  });
})();
