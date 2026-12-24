/* WayPulse — Crisp SVG Speedometer Gauge with smooth animation */
(function (global) {
  'use strict';

  const CX = 130;
  const CY = 128;
  const R = 98;
  const START_DEG = 135;   // Bottom-left
  const SWEEP_DEG = 270;   // Sweeps clockwise to 45 deg (bottom-right)
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function polarToXY(cx, cy, r, angleDeg) {
    const rad = (angleDeg * Math.PI) / 180;
    return {
      x: cx + r * Math.cos(rad),
      y: cy + r * Math.sin(rad)
    };
  }

  function describeArc(cx, cy, r, startDeg, endDeg) {
    const clampedEnd = Math.min(endDeg, startDeg + 359.9);
    const start = polarToXY(cx, cy, r, startDeg);
    const end = polarToXY(cx, cy, r, clampedEnd);
    const largeArc = clampedEnd - startDeg > 180 ? 1 : 0;
    return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  }

  function createSvgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    return el;
  }

  class Speedometer {
    constructor(mountEl) {
      this.mount = mountEl;
      this.unit = 'kmh';
      this.maxScale = 180; // Auto-expands if user drives faster
      this.currentValue = 0;
      this.targetValue = 0;
      this.maxSpeed = 0;
      this.state = 'idle';
      this.rafId = null;

      this._build();
      this.renderInstant(0, 0);
    }

    _getDefaultMax(unit) {
      return unit === 'mph' ? 120 : 180;
    }

    _computeScale(speed, maxSpeed) {
      const peak = Math.max(speed, maxSpeed);
      if (this.unit === 'mph') {
        if (peak <= 115) return 120;
        return 160;
      }
      if (peak <= 170) return 180;
      return 240;
    }

    _getSpeedColor(ratio, state) {
      if (state === 'paused') return '#F59E0B';
      if (ratio < 0.35) return '#10B981'; // Emerald
      if (ratio < 0.65) return '#2563EB'; // Electric Blue
      if (ratio < 0.85) return '#F59E0B'; // Amber
      return '#EF4444';                   // High Speed Coral/Red
    }

    _build() {
      const svg = createSvgEl('svg', {
        viewBox: '0 0 260 220',
        class: 'speedometer-svg',
        role: 'img',
        'aria-label': 'Speedometer gauge'
      });

      const defs = createSvgEl('defs');
      const grad = createSvgEl('linearGradient', {
        id: 'wpSpeedGrad',
        x1: '0%', y1: '100%', x2: '100%', y2: '0%'
      });
      grad.appendChild(createSvgEl('stop', { offset: '0%', 'stop-color': '#10B981' }));
      grad.appendChild(createSvgEl('stop', { offset: '48%', 'stop-color': '#2563EB' }));
      grad.appendChild(createSvgEl('stop', { offset: '78%', 'stop-color': '#F59E0B' }));
      grad.appendChild(createSvgEl('stop', { offset: '100%', 'stop-color': '#EF4444' }));
      defs.appendChild(grad);
      svg.appendChild(defs);

      // Background Track
      const trackPath = describeArc(CX, CY, R, START_DEG, START_DEG + SWEEP_DEG);
      this.trackEl = createSvgEl('path', {
        d: trackPath,
        fill: 'none',
        stroke: 'var(--gauge-track)',
        'stroke-width': '16',
        'stroke-linecap': 'round'
      });
      svg.appendChild(this.trackEl);

      // Active Progress Arc
      this.arcEl = createSvgEl('path', {
        d: '',
        fill: 'none',
        stroke: 'url(#wpSpeedGrad)',
        'stroke-width': '16',
        'stroke-linecap': 'round'
      });
      svg.appendChild(this.arcEl);

      // Ticks & Labels group
      this.ticksGroup = createSvgEl('g');
      svg.appendChild(this.ticksGroup);

      // Max-speed marker dot on arc
      this.maxMarker = createSvgEl('circle', {
        cx: CX,
        cy: CY,
        r: '5',
        fill: '#EF4444',
        stroke: 'var(--surface)',
        'stroke-width': '2',
        opacity: '0'
      });
      svg.appendChild(this.maxMarker);

      // Glowing tip dot for current speed
      this.tipDot = createSvgEl('circle', {
        cx: CX,
        cy: CY,
        r: '9',
        fill: '#10B981',
        stroke: 'var(--surface)',
        'stroke-width': '3'
      });
      svg.appendChild(this.tipDot);

      // Digital Speed Value
      this.valueText = createSvgEl('text', {
        x: CX,
        y: CY + 12,
        'text-anchor': 'middle',
        fill: 'var(--text-primary)',
        'font-family': 'var(--font-mono)',
        'font-size': '58',
        'font-weight': '700',
        'letter-spacing': '-2'
      });
      this.valueText.textContent = '0';
      svg.appendChild(this.valueText);

      // Unit Label
      this.unitText = createSvgEl('text', {
        x: CX,
        y: CY + 38,
        'text-anchor': 'middle',
        fill: 'var(--text-muted)',
        'font-family': 'var(--font-sans)',
        'font-size': '14',
        'font-weight': '700',
        'letter-spacing': '0.06em'
      });
      this.unitText.textContent = 'km/h';
      svg.appendChild(this.unitText);

      // Status caption inside lower arc opening
      this.stateText = createSvgEl('text', {
        x: CX,
        y: CY + 62,
        'text-anchor': 'middle',
        fill: 'var(--text-muted)',
        'font-family': 'var(--font-sans)',
        'font-size': '10.5',
        'font-weight': '700',
        'letter-spacing': '0.1em'
      });
      this.stateText.textContent = 'READY';
      svg.appendChild(this.stateText);

      this.mount.innerHTML = '';
      this.mount.appendChild(svg);
      this._drawTicks();
    }

    _drawTicks() {
      this.ticksGroup.innerHTML = '';
      const majorCount = this.maxScale % 20 === 0 && this.maxScale <= 180
        ? this.maxScale / 20
        : 6;
      const minorPerMajor = 2;
      const total = majorCount * minorPerMajor;
      const labelFontSize = majorCount > 7 ? '9.5' : '10.5';

      for (let i = 0; i <= total; i++) {
        const isMajor = i % minorPerMajor === 0;
        const ratio = i / total;
        const deg = START_DEG + ratio * SWEEP_DEG;
        const outer = polarToXY(CX, CY, R - 13, deg);
        const inner = polarToXY(CX, CY, R - (isMajor ? 22 : 17), deg);

        this.ticksGroup.appendChild(createSvgEl('line', {
          x1: outer.x.toFixed(1),
          y1: outer.y.toFixed(1),
          x2: inner.x.toFixed(1),
          y2: inner.y.toFixed(1),
          stroke: 'var(--gauge-tick)',
          'stroke-width': isMajor ? '2.2' : '1.4',
          'stroke-linecap': 'round',
          opacity: isMajor ? '0.9' : '0.45'
        }));

        if (isMajor) {
          const labelPos = polarToXY(CX, CY, R - 34, deg);
          const lbl = createSvgEl('text', {
            x: labelPos.x.toFixed(1),
            y: (labelPos.y + 3.5).toFixed(1),
            'text-anchor': 'middle',
            fill: 'var(--text-muted)',
            'font-family': 'var(--font-mono)',
            'font-size': labelFontSize,
            'font-weight': '600'
          });
          lbl.textContent = Math.round(ratio * this.maxScale);
          this.ticksGroup.appendChild(lbl);
        }
      }
    }

    setUnit(unit) {
      if (this.unit === unit) return;
      this.unit = unit;
      this.unitText.textContent = unit === 'mph' ? 'MPH' : 'km/h';
      this.maxScale = this._getDefaultMax(unit);
      this._drawTicks();
    }

    setState(state) {
      this.state = state;
      if (state === 'tracking') {
        this.stateText.textContent = 'LIVE';
        this.stateText.setAttribute('fill', 'var(--brand)');
      } else if (state === 'paused') {
        this.stateText.textContent = 'PAUSED';
        this.stateText.setAttribute('fill', 'var(--amber)');
      } else {
        this.stateText.textContent = 'READY';
        this.stateText.setAttribute('fill', 'var(--text-muted)');
      }
    }

    update(displaySpeed, displayMaxSpeed = 0) {
      this.targetValue = Math.max(0, displaySpeed || 0);
      this.maxSpeed = Math.max(0, displayMaxSpeed || 0);

      const desiredScale = this._computeScale(this.targetValue, this.maxSpeed);
      if (desiredScale !== this.maxScale) {
        this.maxScale = desiredScale;
        this._drawTicks();
      }

      if (!this.rafId) {
        this._tick();
      }
    }

    renderInstant(displaySpeed, displayMaxSpeed = 0) {
      this.currentValue = Math.max(0, displaySpeed || 0);
      this.targetValue = this.currentValue;
      this.maxSpeed = Math.max(0, displayMaxSpeed || 0);
      this._paint(this.currentValue);
    }

    _tick() {
      const diff = this.targetValue - this.currentValue;
      if (Math.abs(diff) < 0.08) {
        this.currentValue = this.targetValue;
        this._paint(this.currentValue);
        this.rafId = null;
        return;
      }
      this.currentValue += diff * 0.22;
      this._paint(this.currentValue);
      this.rafId = requestAnimationFrame(() => this._tick());
    }

    _paint(val) {
      const ratio = Math.min(1, Math.max(0, val / this.maxScale));
      const endDeg = START_DEG + ratio * SWEEP_DEG;

      // Digital value
      const rounded = val < 10 && val > 0.2 ? val.toFixed(1) : String(Math.round(val));
      this.valueText.textContent = rounded;
      this.valueText.setAttribute('font-size', rounded.length >= 3 && !rounded.includes('.') ? '52' : '58');

      // Arc
      if (ratio > 0.005) {
        this.arcEl.setAttribute('d', describeArc(CX, CY, R, START_DEG, endDeg));
        this.arcEl.setAttribute('opacity', '1');
        this.arcEl.setAttribute('stroke', this.state === 'paused' ? '#F59E0B' : 'url(#wpSpeedGrad)');
      } else {
        this.arcEl.setAttribute('opacity', '0');
      }

      // Tip dot
      const tip = polarToXY(CX, CY, R, endDeg);
      this.tipDot.setAttribute('cx', tip.x.toFixed(2));
      this.tipDot.setAttribute('cy', tip.y.toFixed(2));
      this.tipDot.setAttribute('fill', this._getSpeedColor(ratio, this.state));

      // Max speed marker dot
      if (this.maxSpeed > 1) {
        const maxRatio = Math.min(1, this.maxSpeed / this.maxScale);
        const maxPt = polarToXY(CX, CY, R, START_DEG + maxRatio * SWEEP_DEG);
        this.maxMarker.setAttribute('cx', maxPt.x.toFixed(2));
        this.maxMarker.setAttribute('cy', maxPt.y.toFixed(2));
        this.maxMarker.setAttribute('opacity', '0.9');
      } else {
        this.maxMarker.setAttribute('opacity', '0');
      }
    }
  }

  global.WP_Speedometer = Speedometer;
})(window);
