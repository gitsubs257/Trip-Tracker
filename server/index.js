'use strict';

require('dotenv').config();

const path = require('path');
const dns = require('dns');
const express = require('express');
const { MongoClient } = require('mongodb');

const PORT = Number(process.env.PORT) || 3000;
const MONGODB_URI = (process.env.MONGODB_URI || '').trim();
const MONGODB_DB = (process.env.MONGODB_DB || 'waypulse').trim();
const COLLECTION = 'trips';
const ROOT_DIR = path.resolve(__dirname, '..');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '5mb' }));

// ===== MongoDB Atlas Connection State =====
let mongoClient = null;
let tripsCollection = null;
let connectPromise = null;
let dbStatus = 'unconfigured'; // 'connected' | 'connecting' | 'unconfigured' | 'error'
let dbMessage = 'Add MONGODB_URI to .env to enable MongoDB Atlas cloud sync.';

function isValidUri(uri) {
  return (
    uri.length > 0 &&
    !uri.includes('<username>') &&
    !uri.includes('<password>') &&
    (uri.startsWith('mongodb+srv://') || uri.startsWith('mongodb://'))
  );
}

async function connectToAtlas() {
  if (!isValidUri(MONGODB_URI)) {
    dbStatus = 'unconfigured';
    dbMessage = 'MONGODB_URI is not configured in .env yet. Running in local-storage fallback mode.';
    console.log('[WayPulse DB] ' + dbMessage);
    return;
  }

  dbStatus = 'connecting';
  dbMessage = 'Connecting to MongoDB Atlas...';

  try {
    mongoClient = new MongoClient(MONGODB_URI, {
      serverSelectionTimeoutMS: 8000,
      maxPoolSize: 10
    });
    try {
      await mongoClient.connect();
    } catch (firstErr) {
      // On some Windows networks Node's c-ares resolver refuses SRV queries; retry with public DNS
      if (firstErr.message && firstErr.message.includes('querySrv') && MONGODB_URI.startsWith('mongodb+srv://')) {
        console.warn('[WayPulse DB] Local DNS refused SRV query; retrying with public DNS (8.8.8.8, 1.1.1.1)...');
        try {
          dns.setServers(['8.8.8.8', '1.1.1.1']);
        } catch {}
        mongoClient = new MongoClient(MONGODB_URI, {
          serverSelectionTimeoutMS: 10000,
          maxPoolSize: 10
        });
        await mongoClient.connect();
      } else {
        throw firstErr;
      }
    }
    const db = mongoClient.db(MONGODB_DB);
    await db.command({ ping: 1 });

    tripsCollection = db.collection(COLLECTION);
    await tripsCollection.createIndex({ id: 1 }, { unique: true });
    await tripsCollection.createIndex({ startedAt: -1 });

    dbStatus = 'connected';
    dbMessage = `Connected to MongoDB Atlas (${MONGODB_DB}.${COLLECTION})`;
    console.log('[WayPulse DB] ' + dbMessage);
  } catch (err) {
    dbStatus = 'error';
    dbMessage = `Could not connect to MongoDB Atlas: ${err.message}`;
    tripsCollection = null;
    console.error('[WayPulse DB] ' + dbMessage);
  }
}

async function ensureConnected() {
  if (dbStatus === 'connected' && tripsCollection) return;
  if (!connectPromise) {
    connectPromise = connectToAtlas().finally(() => {
      if (dbStatus !== 'connected') {
        connectPromise = null;
      }
    });
  }
  return connectPromise;
}

// ===== Validation / Sanitization Helpers =====
function toFiniteNumber(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeSegments(segments) {
  if (!Array.isArray(segments)) return [];
  const maxSegments = 50;
  const maxTotalPoints = 20000;
  let total = 0;
  const out = [];

  for (const seg of segments.slice(0, maxSegments)) {
    if (!Array.isArray(seg)) continue;
    const cleanSeg = [];
    for (const pt of seg) {
      if (total >= maxTotalPoints) break;
      if (!pt || typeof pt !== 'object') continue;
      const lat = Number(pt.lat);
      const lng = Number(pt.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;

      const cleanPt = {
        lat,
        lng,
        ts: pt.ts != null ? toFiniteNumber(pt.ts, Date.now()) : Date.now()
      };
      if (pt.alt != null && Number.isFinite(Number(pt.alt))) cleanPt.alt = Number(pt.alt);
      if (pt.acc != null && Number.isFinite(Number(pt.acc))) cleanPt.acc = Number(pt.acc);
      if (pt.speed != null && Number.isFinite(Number(pt.speed))) cleanPt.speed = Number(pt.speed);
      cleanSeg.push(cleanPt);
      total += 1;
    }
    if (cleanSeg.length > 0) out.push(cleanSeg);
    if (total >= maxTotalPoints) break;
  }
  return out;
}

function sanitizeTrip(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim().slice(0, 80);
  if (!id) return null;

  const segments = sanitizeSegments(raw.segments);
  const pointCount = segments.reduce((sum, s) => sum + s.length, 0);

  return {
    id,
    name: String(raw.name || 'Saved Trip').trim().slice(0, 80) || 'Saved Trip',
    startedAt: toFiniteNumber(raw.startedAt, Date.now()),
    endedAt: toFiniteNumber(raw.endedAt, Date.now()),
    isDemo: Boolean(raw.isDemo),
    distanceM: Math.max(0, toFiniteNumber(raw.distanceM, 0)),
    movingMs: Math.max(0, toFiniteNumber(raw.movingMs, 0)),
    pausedMs: Math.max(0, toFiniteNumber(raw.pausedMs, 0)),
    avgSpeedMps: Math.max(0, toFiniteNumber(raw.avgSpeedMps, 0)),
    maxSpeedMps: Math.max(0, toFiniteNumber(raw.maxSpeedMps, 0)),
    pointCount,
    segments,
    updatedAt: Date.now()
  };
}

function requireDb(req, res, next) {
  if (!tripsCollection || dbStatus !== 'connected') {
    return res.status(503).json({
      ok: false,
      db: dbStatus,
      error: dbMessage
    });
  }
  next();
}

// ===== API Routes =====
app.use('/api', async (req, res, next) => {
  await ensureConnected();
  next();
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    db: dbStatus,
    database: dbStatus === 'connected' ? MONGODB_DB : null,
    message: dbMessage
  });
});

app.get('/api/trips', requireDb, async (req, res) => {
  try {
    const trips = await tripsCollection
      .find({}, { projection: { _id: 0 } })
      .sort({ startedAt: -1 })
      .limit(100)
      .toArray();
    res.json({ ok: true, trips });
  } catch (err) {
    console.error('[GET /api/trips]', err.message);
    res.status(500).json({ ok: false, error: 'Failed to load trips' });
  }
});

app.post('/api/trips', requireDb, async (req, res) => {
  const trip = sanitizeTrip(req.body);
  if (!trip) {
    return res.status(400).json({ ok: false, error: 'Invalid trip payload' });
  }
  try {
    await tripsCollection.updateOne(
      { id: trip.id },
      { $set: trip },
      { upsert: true }
    );
    res.status(201).json({ ok: true, trip });
  } catch (err) {
    console.error('[POST /api/trips]', err.message);
    res.status(500).json({ ok: false, error: 'Failed to save trip' });
  }
});

app.post('/api/trips/bulk', requireDb, async (req, res) => {
  const rawList = Array.isArray(req.body?.trips) ? req.body.trips : null;
  if (!rawList) {
    return res.status(400).json({ ok: false, error: 'Expected { trips: [...] }' });
  }
  const cleanTrips = rawList.slice(0, 100).map(sanitizeTrip).filter(Boolean);
  if (!cleanTrips.length) {
    return res.json({ ok: true, synced: 0 });
  }
  try {
    const ops = cleanTrips.map((trip) => ({
      updateOne: {
        filter: { id: trip.id },
        update: { $setOnInsert: trip },
        upsert: true
      }
    }));
    const result = await tripsCollection.bulkWrite(ops, { ordered: false });
    res.json({ ok: true, synced: result.upsertedCount || 0 });
  } catch (err) {
    console.error('[POST /api/trips/bulk]', err.message);
    res.status(500).json({ ok: false, error: 'Failed to sync trips' });
  }
});

app.patch('/api/trips/:id', requireDb, async (req, res) => {
  const id = String(req.params.id || '').trim().slice(0, 80);
  const name = String(req.body?.name || '').trim().slice(0, 80);
  if (!id || !name) {
    return res.status(400).json({ ok: false, error: 'Valid trip id and name are required' });
  }
  try {
    const result = await tripsCollection.updateOne(
      { id },
      { $set: { name, updatedAt: Date.now() } }
    );
    if (result.matchedCount === 0) {
      return res.status(404).json({ ok: false, error: 'Trip not found' });
    }
    res.json({ ok: true, id, name });
  } catch (err) {
    console.error('[PATCH /api/trips/:id]', err.message);
    res.status(500).json({ ok: false, error: 'Failed to update trip' });
  }
});

app.delete('/api/trips/:id', requireDb, async (req, res) => {
  const id = String(req.params.id || '').trim().slice(0, 80);
  if (!id) {
    return res.status(400).json({ ok: false, error: 'Invalid trip id' });
  }
  try {
    await tripsCollection.deleteOne({ id });
    res.json({ ok: true, id });
  } catch (err) {
    console.error('[DELETE /api/trips/:id]', err.message);
    res.status(500).json({ ok: false, error: 'Failed to delete trip' });
  }
});

app.delete('/api/trips', requireDb, async (req, res) => {
  try {
    await tripsCollection.deleteMany({});
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /api/trips]', err.message);
    res.status(500).json({ ok: false, error: 'Failed to clear trips' });
  }
});

// ===== Static Frontend Assets (explicit allowlist — never exposes .env or server/) =====
app.use('/css', express.static(path.join(ROOT_DIR, 'css')));
app.use('/js', express.static(path.join(ROOT_DIR, 'js')));
app.use('/icons', express.static(path.join(ROOT_DIR, 'icons')));
app.get('/manifest.json', (req, res) => res.sendFile(path.join(ROOT_DIR, 'manifest.json')));
app.get('/sw.js', (req, res) => res.sendFile(path.join(ROOT_DIR, 'sw.js')));
app.get(['/', '/index.html'], (req, res) => res.sendFile(path.join(ROOT_DIR, 'index.html')));

// 404 for unknown API routes
app.use('/api', (req, res) => {
  res.status(404).json({ ok: false, error: 'API endpoint not found' });
});

async function start() {
  await ensureConnected();
  const server = app.listen(PORT, () => {
    console.log(`[WayPulse] Running at http://localhost:${PORT}`);
  });

  const shutdown = async () => {
    console.log('\n[WayPulse] Shutting down...');
    server.close();
    if (mongoClient) {
      try { await mongoClient.close(); } catch {}
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) {
  start();
}

module.exports = app;
