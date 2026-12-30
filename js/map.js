/* WayPulse — Leaflet Map Controller with Multi-Segment Routes & Live Puck */
(function (global) {
  'use strict';

  // 100% free, zero-API-key basemap layers (using OSM-FR mirrors with automatic failover)
  const TILE_LAYERS = {
    voyager: {
      url: 'https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png',
      fallbackUrls: [
        'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
        'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png'
      ],
      cssClass: 'map-style-standard',
      options: {
        attribution: '&copy; OpenStreetMap France',
        subdomains: 'abc',
        maxZoom: 19
      }
    },
    light: {
      url: 'https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png',
      fallbackUrls: [
        'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
        'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png'
      ],
      cssClass: 'map-style-light',
      options: {
        attribution: '&copy; OpenStreetMap France',
        subdomains: 'abc',
        maxZoom: 19
      }
    },
    dark: {
      url: 'https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png',
      fallbackUrls: [
        'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
        'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png'
      ],
      cssClass: 'map-style-dark',
      options: {
        attribution: '&copy; OpenStreetMap France',
        subdomains: 'abc',
        maxZoom: 19
      }
    },
    osm: {
      url: 'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
      fallbackUrls: [
        'https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png',
        'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png'
      ],
      cssClass: 'map-style-osm',
      options: {
        attribution: '&copy; OpenStreetMap &copy; HOT',
        subdomains: 'abc',
        maxZoom: 19
      }
    }
  };

  // Default pleasant starting viewport (Bengaluru Cubbon Park area) before GPS lock
  const DEFAULT_CENTER = [12.9762, 77.5929];
  const DEFAULT_ZOOM = 14;

  function buildPuckHtml(heading, state) {
    const cls = state === 'tracking' ? 'is-tracking' : state === 'paused' ? 'is-paused' : '';
    const color = state === 'tracking' ? '#10B981' : state === 'paused' ? '#F59E0B' : '#2563EB';
    if (heading != null && Number.isFinite(heading)) {
      return `
        <div class="live-puck-wrap ${cls}">
          <div class="live-puck-pulse"></div>
          <svg class="live-puck-arrow" viewBox="0 0 28 28" style="transform: rotate(${heading}deg);">
            <path d="M14 2 L24 24 L14 19 L4 24 Z" fill="${color}" stroke="#FFFFFF" stroke-width="2.5" stroke-linejoin="round"/>
          </svg>
        </div>`;
    }
    return `
      <div class="live-puck-wrap ${cls}">
        <div class="live-puck-pulse"></div>
        <div class="live-puck-dot"></div>
      </div>`;
  }

  class MapController {
    constructor(containerId, options = {}) {
      this.containerId = containerId;
      this.style = options.initialStyle || 'voyager';
      this.onFollowChange = options.onFollowChange || (() => {});
      this.autoFollow = true;
      this.map = null;
      this.tileLayer = null;
      this.liveMarker = null;
      this.accuracyCircle = null;
      this.startMarker = null;
      this.endMarker = null;
      this.routePolylines = [];
      this.pauseConnectors = [];
      this.lastLatLng = null;
      this.tripState = 'idle';
      this.currentHeading = null;
      this.summaryMap = null;
      this._routeRenderId = 0;
      this._summaryRenderId = 0;
      this._init();
    }

    _init() {
      if (typeof L === 'undefined') {
        console.warn('Leaflet not yet loaded; retrying...');
        setTimeout(() => this._init(), 150);
        return;
      }

      this.map = L.map(this.containerId, {
        center: DEFAULT_CENTER,
        zoom: DEFAULT_ZOOM,
        zoomControl: false,
        attributionControl: true
      });

      this.setStyle(this.style);

      // User manually drags or zooms => turn off autoFollow
      this.map.on('dragstart', () => {
        if (this.autoFollow) {
          this.autoFollow = false;
          this.onFollowChange(false);
        }
      });

      // Keep map sized properly when viewport / orientation changes
      window.addEventListener('resize', () => this.invalidateSize());
    }

    isReady() {
      return Boolean(this.map);
    }

    invalidateSize() {
      if (this.map) {
        setTimeout(() => this.map.invalidateSize({ animate: false }), 120);
      }
    }

    _attachTileLayer(mapInstance, cfg, fallbackIdx = 0) {
      const urls = [cfg.url, ...(cfg.fallbackUrls || [])];
      const url = urls[fallbackIdx] || cfg.url;
      const opts = url.includes('{s}')
        ? cfg.options
        : { ...cfg.options, subdomains: undefined };
      const layer = L.tileLayer(url, opts).addTo(mapInstance);

      let errorCount = 0;
      let loadedAny = false;
      layer.on('tileload', () => {
        loadedAny = true;
        errorCount = 0;
      });
      layer.on('tileerror', () => {
        errorCount += 1;
        // Automatically fail over to the next mirror if primary tiles cannot load
        if (!loadedAny && errorCount >= 4 && fallbackIdx + 1 < urls.length) {
          if (mapInstance.hasLayer(layer)) {
            mapInstance.removeLayer(layer);
          }
          const nextLayer = this._attachTileLayer(mapInstance, cfg, fallbackIdx + 1);
          if (mapInstance === this.map) {
            this.tileLayer = nextLayer;
          }
        }
      });
      return layer;
    }

    setStyle(styleKey) {
      const key = TILE_LAYERS[styleKey] ? styleKey : 'voyager';
      this.style = key;
      if (!this.map) return;

      if (this.tileLayer) {
        this.map.removeLayer(this.tileLayer);
      }
      const cfg = TILE_LAYERS[key];
      const mapEl = document.getElementById(this.containerId);
      if (mapEl) {
        mapEl.classList.remove('map-style-standard', 'map-style-light', 'map-style-dark', 'map-style-osm');
        mapEl.classList.add(cfg.cssClass);
      }
      this.tileLayer = this._attachTileLayer(this.map, cfg, 0);

      // Keep route lines bright in dark mode while preserving subtle outer glow
      const lineColor = key === 'dark' ? '#34D399' : '#2563EB';
      const glowColor = key === 'dark' ? 'rgba(52,211,153,0.22)' : 'rgba(37,99,235,0.20)';
      this.routePolylines.forEach((line, idx) => {
        line.setStyle({ color: idx % 2 === 0 ? glowColor : lineColor });
      });
    }

    setTripState(state) {
      this.tripState = state;
      if (this.liveMarker && this.lastLatLng) {
        this.liveMarker.setIcon(L.divIcon({
          className: '',
          html: buildPuckHtml(this.currentHeading, state),
          iconSize: [44, 44],
          iconAnchor: [22, 22]
        }));
      }
    }

    enableAutoFollow() {
      this.autoFollow = true;
      this.onFollowChange(true);
      if (this.map && this.lastLatLng) {
        this.map.flyTo(this.lastLatLng, Math.max(this.map.getZoom(), 16), {
          duration: 0.55
        });
      }
    }

    updateCurrentPosition(lat, lng, accuracy = null, heading = null, forceCenter = false) {
      if (!this.map) return;
      const latLng = [lat, lng];
      this.lastLatLng = latLng;
      if (heading != null && Number.isFinite(heading)) {
        this.currentHeading = heading;
      }

      const icon = L.divIcon({
        className: '',
        html: buildPuckHtml(this.currentHeading, this.tripState),
        iconSize: [44, 44],
        iconAnchor: [22, 22]
      });

      if (!this.liveMarker) {
        this.liveMarker = L.marker(latLng, { icon, zIndexOffset: 500 }).addTo(this.map);
      } else {
        this.liveMarker.setLatLng(latLng);
        this.liveMarker.setIcon(icon);
      }

      if (accuracy != null && accuracy > 0 && accuracy < 250) {
        if (!this.accuracyCircle) {
          this.accuracyCircle = L.circle(latLng, {
            radius: accuracy,
            color: '#2563EB',
            weight: 1,
            opacity: 0.3,
            fillColor: '#2563EB',
            fillOpacity: 0.08
          }).addTo(this.map);
        } else {
          this.accuracyCircle.setLatLng(latLng);
          this.accuracyCircle.setRadius(accuracy);
        }
      } else if (this.accuracyCircle) {
        this.map.removeLayer(this.accuracyCircle);
        this.accuracyCircle = null;
      }

      if (forceCenter || this.autoFollow) {
        const targetZoom = forceCenter ? 16 : Math.max(this.map.getZoom(), 15);
        this.map.panTo(latLng, { animate: true, duration: 0.45 });
        if (forceCenter && this.map.getZoom() < 15) {
          this.map.setZoom(targetZoom);
        }
      }
    }

    /** Internal helper to draw polylines, pause connectors, and start/end markers */
    _drawRouteLayers(segments, showEndMarker) {
      this._clearRouteLayers();

      const validSegs = (segments || []).filter((seg) => Array.isArray(seg) && seg.length > 0);
      if (!validSegs.length) return;

      const lineColor = this.style === 'dark' ? '#34D399' : '#2563EB';
      const glowColor = this.style === 'dark' ? 'rgba(52,211,153,0.22)' : 'rgba(37,99,235,0.20)';

      validSegs.forEach((seg, idx) => {
        const latLngs = seg.map((p) => [p.lat, p.lng]);

        if (latLngs.length >= 2) {
          // Subtle casing glow for outdoor legibility
          const glow = L.polyline(latLngs, {
            color: glowColor,
            weight: 12,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false
          }).addTo(this.map);

          const line = L.polyline(latLngs, {
            color: lineColor,
            weight: 5,
            opacity: 0.95,
            lineCap: 'round',
            lineJoin: 'round'
          }).addTo(this.map);

          this.routePolylines.push(glow, line);
        }

        // Dashed pause gap connector between consecutive segments
        if (idx > 0 && validSegs[idx - 1].length > 0) {
          const prev = validSegs[idx - 1][validSegs[idx - 1].length - 1];
          const curr = seg[0];
          const connector = L.polyline([[prev.lat, prev.lng], [curr.lat, curr.lng]], {
            color: '#F59E0B',
            weight: 3,
            dashArray: '6 8',
            opacity: 0.85
          }).addTo(this.map);
          this.pauseConnectors.push(connector);
        }
      });

      // Start marker
      const firstPt = validSegs[0][0];
      this.startMarker = L.marker([firstPt.lat, firstPt.lng], {
        icon: L.divIcon({
          className: '',
          html: '<div class="route-pin route-pin-start"></div>',
          iconSize: [18, 18],
          iconAnchor: [9, 9]
        }),
        title: 'Trip Start'
      }).addTo(this.map);

      // End marker (only when viewing a completed trip)
      if (showEndMarker) {
        const lastSeg = validSegs[validSegs.length - 1];
        const lastPt = lastSeg[lastSeg.length - 1];
        this.endMarker = L.marker([lastPt.lat, lastPt.lng], {
          icon: L.divIcon({
            className: '',
            html: '<div class="route-pin route-pin-end"></div>',
            iconSize: [18, 18],
            iconAnchor: [9, 9]
          }),
          title: 'Trip End'
        }).addTo(this.map);
      }
    }

    /** Replace only the active route polylines in place (e.g. after live GPS gap snaps to roads) */
    replaceRoutePolylines(segments) {
      if (!this.map) return;
      this._drawRouteLayers(segments, Boolean(this.endMarker));
    }

    /** Draw full segments array: [[{lat,lng},...], [{lat,lng},...]] */
    renderRoute(segments, options = {}) {
      if (!this.map) return;
      const renderId = ++this._routeRenderId;
      const showEndMarker = Boolean(options.showEndMarker);

      this._drawRouteLayers(segments, showEndMarker);
      if (options.fit) {
        this.fitRoute();
      }

      const validSegs = (segments || []).filter((seg) => Array.isArray(seg) && seg.length > 0);
      const canSnap = Boolean(options.snapToRoads && global.WP_Routing && validSegs.some((s) => s.length >= 2));
      if (!canSnap) return;

      if (typeof options.onRoadStatus === 'function') {
        options.onRoadStatus('matching');
      }

      global.WP_Routing.snapSegmentsToRoads(validSegs).then((result) => {
        if (renderId !== this._routeRenderId || !this.map) return;
        if (result && result.usedRoadRouting && Array.isArray(result.segments)) {
          this._drawRouteLayers(result.segments, showEndMarker);
          if (options.fit) {
            this.fitRoute();
          }
          if (typeof options.onRoadResult === 'function') {
            options.onRoadResult(result);
          }
        }
        if (typeof options.onRoadStatus === 'function') {
          if (result?.usedRoadRouting && !result?.hasUnroutedGap) {
            options.onRoadStatus(result.routedGapCount > 0 ? 'routed' : 'matched', result);
          } else if (result?.hasUnroutedGap) {
            options.onRoadStatus('offline', result);
          } else {
            options.onRoadStatus('raw', result);
          }
        }
      });
    }

    /** Append a single live point cleanly onto the last active segment */
    appendPoint(point, isNewSegment = false) {
      if (!this.map || !point) return;

      if (!this.startMarker) {
        this.startMarker = L.marker([point.lat, point.lng], {
          icon: L.divIcon({
            className: '',
            html: '<div class="route-pin route-pin-start"></div>',
            iconSize: [18, 18],
            iconAnchor: [9, 9]
          }),
          title: 'Trip Start'
        }).addTo(this.map);
      }

      const lineColor = this.style === 'dark' ? '#34D399' : '#2563EB';
      const glowColor = this.style === 'dark' ? 'rgba(52,211,153,0.22)' : 'rgba(37,99,235,0.20)';

      if (isNewSegment || this.routePolylines.length === 0) {
        // Optional dashed gap connector when resuming from pause
        if (isNewSegment && this.routePolylines.length > 0) {
          const prevLine = this.routePolylines[this.routePolylines.length - 1];
          const prevLatLngs = prevLine.getLatLngs();
          if (prevLatLngs.length) {
            const lastPrev = prevLatLngs[prevLatLngs.length - 1];
            const connector = L.polyline([lastPrev, [point.lat, point.lng]], {
              color: '#F59E0B',
              weight: 3,
              dashArray: '6 8',
              opacity: 0.85
            }).addTo(this.map);
            this.pauseConnectors.push(connector);
          }
        }

        const glow = L.polyline([[point.lat, point.lng]], {
          color: glowColor,
          weight: 12,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false
        }).addTo(this.map);

        const line = L.polyline([[point.lat, point.lng]], {
          color: lineColor,
          weight: 5,
          opacity: 0.95,
          lineCap: 'round',
          lineJoin: 'round'
        }).addTo(this.map);

        this.routePolylines.push(glow, line);
      } else {
        const len = this.routePolylines.length;
        this.routePolylines[len - 2].addLatLng([point.lat, point.lng]);
        this.routePolylines[len - 1].addLatLng([point.lat, point.lng]);
      }
    }

    _clearRouteLayers() {
      if (!this.map) return;
      this.routePolylines.forEach((l) => this.map.removeLayer(l));
      this.pauseConnectors.forEach((l) => this.map.removeLayer(l));
      this.routePolylines = [];
      this.pauseConnectors = [];
      if (this.startMarker) {
        this.map.removeLayer(this.startMarker);
        this.startMarker = null;
      }
      if (this.endMarker) {
        this.map.removeLayer(this.endMarker);
        this.endMarker = null;
      }
    }

    clearRoute() {
      this._routeRenderId += 1;
      this._clearRouteLayers();
    }

    fitRoute() {
      if (!this.map) return;
      const bounds = L.latLngBounds([]);
      this.routePolylines.forEach((l) => {
        const latlngs = l.getLatLngs();
        if (latlngs.length) bounds.extend(l.getBounds());
      });
      if (this.startMarker) bounds.extend(this.startMarker.getLatLng());
      if (this.endMarker) bounds.extend(this.endMarker.getLatLng());

      if (bounds.isValid()) {
        this.autoFollow = false;
        this.onFollowChange(false);
        const isDesktop = window.innerWidth >= 900;
        this.map.fitBounds(bounds, {
          paddingTopLeft: [48, isDesktop ? 48 : 96],
          paddingBottomRight: [48, isDesktop ? 48 : 300],
          maxZoom: 17,
          animate: true
        });
      } else if (this.lastLatLng) {
        this.enableAutoFollow();
      }
    }

    /** Render a clean non-interactive route preview inside the Trip Summary modal */
    renderSummaryMap(containerId, trip, options = {}) {
      const renderId = ++this._summaryRenderId;
      if (this.summaryMap) {
        this.summaryMap.remove();
        this.summaryMap = null;
      }
      const el = document.getElementById(containerId);
      if (!el || typeof L === 'undefined') return;

      const sMap = L.map(containerId, {
        zoomControl: false,
        attributionControl: false,
        dragging: false,
        scrollWheelZoom: false,
        doubleClickZoom: false,
        boxZoom: false
      });

      const cfg = TILE_LAYERS[this.style === 'dark' ? 'dark' : 'voyager'];
      el.classList.remove('map-style-standard', 'map-style-light', 'map-style-dark', 'map-style-osm');
      el.classList.add(cfg.cssClass);
      this._attachTileLayer(sMap, cfg, 0);

      const overlayGroup = L.layerGroup().addTo(sMap);

      const drawSummarySegments = (segs) => {
        overlayGroup.clearLayers();
        const bounds = L.latLngBounds([]);

        segs.forEach((seg, idx) => {
          const ll = seg.map((p) => [p.lat, p.lng]);
          if (ll.length >= 2) {
            L.polyline(ll, {
              color: this.style === 'dark' ? '#34D399' : '#2563EB',
              weight: 4.5,
              lineCap: 'round',
              lineJoin: 'round'
            }).addTo(overlayGroup);
          }
          if (idx > 0 && segs[idx - 1].length > 0) {
            const prev = segs[idx - 1][segs[idx - 1].length - 1];
            L.polyline([[prev.lat, prev.lng], [seg[0].lat, seg[0].lng]], {
              color: '#F59E0B',
              weight: 2.5,
              dashArray: '5 6'
            }).addTo(overlayGroup);
          }
          ll.forEach((p) => bounds.extend(p));
        });

        if (segs.length) {
          const first = segs[0][0];
          const lastSeg = segs[segs.length - 1];
          const last = lastSeg[lastSeg.length - 1];
          L.marker([first.lat, first.lng], {
            icon: L.divIcon({
              className: '',
              html: '<div class="route-pin route-pin-start"></div>',
              iconSize: [16, 16],
              iconAnchor: [8, 8]
            })
          }).addTo(overlayGroup);
          if (first !== last) {
            L.marker([last.lat, last.lng], {
              icon: L.divIcon({
                className: '',
                html: '<div class="route-pin route-pin-end"></div>',
                iconSize: [16, 16],
                iconAnchor: [8, 8]
              })
            }).addTo(overlayGroup);
          }
        }

        if (bounds.isValid()) {
          sMap.fitBounds(bounds, { padding: [26, 26], maxZoom: 16 });
        } else {
          sMap.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
        }
      };

      const segs = (trip.segments || []).filter((s) => Array.isArray(s) && s.length > 0);
      drawSummarySegments(segs);

      this.summaryMap = sMap;
      setTimeout(() => {
        if (renderId === this._summaryRenderId && this.summaryMap === sMap) {
          sMap.invalidateSize();
        }
      }, 120);

      if (global.WP_Routing && segs.some((s) => s.length >= 2)) {
        global.WP_Routing.snapSegmentsToRoads(segs).then((result) => {
          if (renderId !== this._summaryRenderId || this.summaryMap !== sMap) return;
          if (result && result.usedRoadRouting && Array.isArray(result.segments)) {
            drawSummarySegments(result.segments);
            if (typeof options.onRoadResult === 'function') {
              options.onRoadResult(result);
            }
          }
        });
      }
    }

    destroySummaryMap() {
      this._summaryRenderId += 1;
      if (this.summaryMap) {
        this.summaryMap.remove();
        this.summaryMap = null;
      }
    }
  }

  global.WP_MapController = MapController;
})(window);
