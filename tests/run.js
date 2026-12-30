'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

function walkJsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.vercel') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJsFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

async function main() {
  // 1. Syntax check every JS file
  const jsFiles = walkJsFiles(ROOT);
  for (const f of jsFiles) {
    execFileSync(process.execPath, ['--check', f], { stdio: 'inherit' });
  }
  console.log(`PASS: syntax check (${jsFiles.length} JS files)`);

  // 2. Validate JSON configs
  for (const name of ['package.json', 'manifest.json', 'vercel.json']) {
    JSON.parse(fs.readFileSync(path.join(ROOT, name), 'utf8'));
  }
  console.log('PASS: JSON configs valid');

  // 3. Ensure index.html asset query versions match sw.js APP_SHELL
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const htmlAssets = [...html.matchAll(/(?:href|src)="\.\/((?:css|js)\/[^"]+\?v=\d+)"/g)].map((m) => `/${m[1]}`);
  for (const asset of htmlAssets) {
    assert(sw.includes(`'${asset}'`), `sw.js APP_SHELL missing exact versioned asset: ${asset}`);
  }
  console.log(`PASS: index.html <-> sw.js cache versions aligned (${htmlAssets.length} assets)`);

  // 4. Regression check: guard against removed typo identifier routeWaypoints(
  const routingSrc = fs.readFileSync(path.join(ROOT, 'js', 'routing.js'), 'utf8');
  assert(!/\brouteWaypoints\s*\(/.test(routingSrc), 'js/routing.js must call routeWaypointBatch, not routeWaypoints');
  console.log('PASS: routing fallback identifier check');

  // 4b. Regression check: ensure server CSP connect-src allows every SW-intercepted CDN & tile host
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server', 'index.js'), 'utf8');
  const connectMatch = serverSrc.match(/"connect-src ([^"]+)"/);
  assert(connectMatch, 'server/index.js must define CSP connect-src');
  for (const host of [
    'https://unpkg.com',
    'https://fonts.googleapis.com',
    'https://fonts.gstatic.com',
    'https://router.project-osrm.org',
    'https://tile.openstreetmap.org',
    'https://*.tile.openstreetmap.fr',
    'https://*.basemaps.cartocdn.com'
  ]) {
    assert(connectMatch[1].includes(host), `CSP connect-src missing required host for SW fetch(): ${host}`);
  }
  console.log('PASS: CSP connect-src covers SW-intercepted CDNs & tile hosts');

  // 5. Unit test utils helpers
  global.window = global;
  require(path.join(ROOT, 'js', 'utils.js'));
  const U = global.WP_Utils;

  let ts = 1700000000000;
  const pts = [];
  const push = (count, kmh, dtMs = 5000) => {
    for (let i = 0; i < count; i++) {
      pts.push({ lat: 12.97 + pts.length * 0.0004, lng: 77.59, ts, speed: kmh / 3.6 });
      ts += dtMs;
    }
  };
  push(4, 0);   // stopped
  push(3, 22);  // slow traffic
  push(24, 52); // most travelled cruising speed
  push(2, 82);  // brief overtake
  const typicalKmh = U.computeMostTravelledSpeed([pts], 0) * 3.6;
  assert(typicalKmh >= 50 && typicalKmh <= 55, `Expected ~52 km/h, got ${typicalKmh}`);

  const bigSeg = Array.from({ length: 250 }, (_, i) => ({
    lat: 12.97 + i * 0.0001,
    lng: 77.59 + Math.sin(i * 0.1) * 0.001
  }));
  const preview = U.buildPreviewSegments([bigSeg], 64);
  assert.strictEqual(preview.length, 1);
  assert.strictEqual(preview[0].length, 64);
  assert.strictEqual(preview[0][0][0], 12.97);
  console.log('PASS: WP_Utils unit tests');

  // 6. Unit test Demo corner preservation
  require(path.join(ROOT, 'js', 'tracker.js'));
  const tracker = new global.WP_TripTracker();
  tracker.demoPath = [
    [12.97, 77.59],
    [12.9701, 77.59],
    [12.9701, 77.5902],
    [12.97, 77.59]
  ];
  tracker._prepareDemoLoop();
  const corners = tracker._collectDemoVertices(0, tracker.demoLegDistances[0] + 5);
  assert.strictEqual(corners.length, 1);
  assert.strictEqual(corners[0].lat, 12.9701);
  assert.strictEqual(corners[0].lng, 77.59);
  console.log('PASS: Demo corner vertex preservation');

  // 6b. Unit test continuous location-off detection callbacks
  const statuses = [];
  const locTracker = new global.WP_TripTracker({
    onLocationStatus: (s) => statuses.push(s)
  });
  locTracker._applyLocationProbeError({ code: 2 });
  locTracker._applyLocationProbeError({ code: 1 });
  locTracker._setLocationStatus('ok');
  assert.deepStrictEqual(statuses, ['off', 'denied', 'ok']);
  console.log('PASS: Location-off status monitor transitions');

  // 7. Offline mocked test for js/routing.js match -> routeWaypointBatch fallback
  const origFetch = global.fetch;
  let routeFallbackHit = false;
  global.fetch = async (url) => {
    if (String(url).includes('/match/v1/driving/')) {
      return { ok: false, status: 400, json: async () => ({ code: 'NoMatch' }) };
    }
    if (String(url).includes('/route/v1/driving/')) {
      routeFallbackHit = true;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          code: 'Ok',
          routes: [{
            distance: 320,
            geometry: {
              coordinates: [
                [77.5900, 12.9700],
                [77.5905, 12.9704],
                [77.5910, 12.9708],
                [77.5915, 12.9712]
              ]
            }
          }]
        })
      };
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  try {
    require(path.join(ROOT, 'js', 'routing.js'));
    const denseSeg = [
      { lat: 12.9700, lng: 77.5900, acc: 55, ts: 1000 },
      { lat: 12.9704, lng: 77.5905, acc: 55, ts: 5000 },
      { lat: 12.9708, lng: 77.5910, acc: 55, ts: 9000 },
      { lat: 12.9712, lng: 77.5915, acc: 55, ts: 13000 }
    ];
    const snapped = await global.WP_Routing.snapSegmentsToRoads([denseSeg]);
    assert(routeFallbackHit, 'Expected /route fallback to be invoked when /match fails');
    assert(snapped.usedRoadRouting, 'Expected usedRoadRouting=true from fallback');
  } finally {
    global.fetch = origFetch;
  }
  console.log('PASS: WP_Routing match -> routeWaypointBatch fallback');

  // 8. Verify Express root export
  const app = require(path.join(ROOT, 'index.js'));
  assert.strictEqual(typeof app, 'function', 'index.js must export the Express app function');
  console.log('PASS: Express entrypoint export');

  console.log('\nALL TESTS PASSED');
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
