'use strict';

require('dotenv').config();

const path = require('path');
const dns = require('dns');
const crypto = require('crypto');
const express = require('express');
const { MongoClient } = require('mongodb');

const PORT = Number(process.env.PORT) || 3000;
const MONGODB_URI = (process.env.MONGODB_URI || '').trim();
const MONGODB_DB = (process.env.MONGODB_DB || 'waypulse').trim();
const TRIPS_COLLECTION = 'trips';
const USERS_COLLECTION = 'users';
const SESSIONS_COLLECTION = 'sessions';
const SESSION_COOKIE = 'wp_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const ROOT_DIR = path.resolve(__dirname, '..');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '5mb' }));

// Security headers for all responses
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self)');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' https://unpkg.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.fr https://*.basemaps.cartocdn.com https://unpkg.com",
      "connect-src 'self' https://unpkg.com https://fonts.googleapis.com https://fonts.gstatic.com https://router.project-osrm.org https://tile.openstreetmap.org https://*.tile.openstreetmap.fr https://*.basemaps.cartocdn.com",
      "worker-src 'self'",
      "manifest-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'"
    ].join('; ')
  );
  next();
});

// ===== MongoDB Atlas Connection State =====
let mongoClient = null;
let tripsCollection = null;
let usersCollection = null;
let sessionsCollection = null;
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
    dbMessage = 'MONGODB_URI is not configured yet. Running in local-storage fallback mode.';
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

    tripsCollection = db.collection(TRIPS_COLLECTION);
    usersCollection = db.collection(USERS_COLLECTION);
    sessionsCollection = db.collection(SESSIONS_COLLECTION);

    // Users indexes
    await usersCollection.createIndex({ email: 1 }, { unique: true });
    await usersCollection.createIndex({ id: 1 }, { unique: true });

    // Sessions indexes (TTL automatically removes expired sessions)
    await sessionsCollection.createIndex({ tokenHash: 1 }, { unique: true });
    await sessionsCollection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await sessionsCollection.createIndex({ userId: 1 });

    // Trips indexes (migrate away from legacy global unique id index safely)
    try {
      const idxList = await tripsCollection.indexes();
      if (idxList.some((idx) => idx.name === 'id_1' && idx.unique)) {
        await tripsCollection.dropIndex('id_1');
      }
    } catch {}
    await tripsCollection.createIndex({ userId: 1, id: 1 }, { unique: true });
    await tripsCollection.createIndex({ userId: 1, startedAt: -1 });

    dbStatus = 'connected';
    dbMessage = `Connected to MongoDB Atlas (${MONGODB_DB})`;
    console.log('[WayPulse DB] ' + dbMessage);
  } catch (err) {
    dbStatus = 'error';
    dbMessage = `Could not connect to MongoDB Atlas: ${err.message}`;
    tripsCollection = null;
    usersCollection = null;
    sessionsCollection = null;
    console.error('[WayPulse DB] ' + dbMessage);
  }
}

async function ensureConnected() {
  if (dbStatus === 'connected' && tripsCollection && usersCollection && sessionsCollection) return;
  if (!connectPromise) {
    connectPromise = connectToAtlas().finally(() => {
      if (dbStatus !== 'connected') {
        connectPromise = null;
      }
    });
  }
  return connectPromise;
}

// ===== Auth & Crypto Helpers =====
function hashPassword(password) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) return reject(err);
      resolve(`${salt}:${derived.toString('hex')}`);
    });
  });
}

function verifyPassword(password, storedHash) {
  return new Promise((resolve) => {
    if (!storedHash || typeof storedHash !== 'string') return resolve(false);
    const parts = storedHash.split(':');
    if (parts.length !== 2) return resolve(false);
    const [salt, keyHex] = parts;
    if (!salt || !keyHex) return resolve(false);
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) return resolve(false);
      try {
        const expected = Buffer.from(keyHex, 'hex');
        if (expected.length !== derived.length) return resolve(false);
        resolve(crypto.timingSafeEqual(expected, derived));
      } catch {
        resolve(false);
      }
    });
  });
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function generateUserId() {
  return `usr_${crypto.randomBytes(12).toString('hex')}`;
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function isSecureRequest(req) {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  if (proto === 'https') return true;
  return process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
}

function setSessionCookie(req, res, rawToken) {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req, res) {
  const parts = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0'
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function publicUser(doc) {
  if (!doc) return null;
  return {
    id: doc.id,
    name: doc.name,
    email: doc.email,
    createdAt: doc.createdAt
  };
}

function isValidEmail(email) {
  return typeof email === 'string' && email.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function createSession(userId, req) {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 200);
  await sessionsCollection.insertOne({
    tokenHash,
    userId,
    userAgent,
    createdAt: now,
    expiresAt
  });
  return rawToken;
}

// Basic in-memory sliding-window rate limiter for auth endpoints
const authRateBuckets = new Map();
function checkAuthRateLimit(req, res, next) {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const maxAttempts = 25;
  const ip = String(req.ip || req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();

  if (authRateBuckets.size > 500) {
    for (const [k, list] of authRateBuckets.entries()) {
      const fresh = list.filter((ts) => now - ts < windowMs);
      if (fresh.length === 0) authRateBuckets.delete(k);
      else authRateBuckets.set(k, fresh);
    }
  }

  const hits = (authRateBuckets.get(ip) || []).filter((ts) => now - ts < windowMs);
  if (hits.length >= maxAttempts) {
    return res.status(429).json({
      ok: false,
      error: 'Too many attempts. Please wait a few minutes and try again.'
    });
  }
  hits.push(now);
  authRateBuckets.set(ip, hits);
  next();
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

function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeMostTravelledSpeedMps(segments, fallbackMps = 0) {
  const segs = Array.isArray(segments) ? segments : [];
  const bins = new Map();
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
          speedMps = haversineMeters(prev.lat, prev.lng, pt.lat, pt.lng) / dtSec;
        }
      }

      if (speedMps == null || !Number.isFinite(speedMps) || speedMps < 0.6 || speedMps > 90) {
        continue;
      }

      const bin = Math.floor((speedMps * 3.6) / BIN_SIZE_KMH);
      const cur = bins.get(bin) || { weight: 0, weightedSum: 0 };
      cur.weight += weight;
      cur.weightedSum += speedMps * weight;
      bins.set(bin, cur);
    }
  }

  let best = null;
  for (const b of bins.values()) {
    if (!best || b.weight > best.weight) best = b;
  }
  return best && best.weight > 0 ? best.weightedSum / best.weight : Math.max(0, Number(fallbackMps) || 0);
}

function buildPreviewSegments(segments, maxTotalPoints = 64) {
  const valid = (Array.isArray(segments) ? segments : []).filter((s) => Array.isArray(s) && s.length > 0);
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

function sanitizeTrip(raw, userId) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim().slice(0, 80);
  if (!id || !userId) return null;

  const segments = sanitizeSegments(raw.segments);
  const pointCount = segments.reduce((sum, s) => sum + s.length, 0);
  const avgSpeedMps = Math.max(0, toFiniteNumber(raw.avgSpeedMps, 0));
  const typicalSpeedMps = computeMostTravelledSpeedMps(segments, avgSpeedMps);
  const previewSegments = buildPreviewSegments(segments, 64);

  return {
    id,
    userId,
    name: String(raw.name || 'Saved Trip').trim().slice(0, 80) || 'Saved Trip',
    startedAt: toFiniteNumber(raw.startedAt, Date.now()),
    endedAt: toFiniteNumber(raw.endedAt, Date.now()),
    isDemo: Boolean(raw.isDemo),
    distanceM: Math.max(0, toFiniteNumber(raw.distanceM, 0)),
    movingMs: Math.max(0, toFiniteNumber(raw.movingMs, 0)),
    pausedMs: Math.max(0, toFiniteNumber(raw.pausedMs, 0)),
    avgSpeedMps,
    typicalSpeedMps,
    maxSpeedMps: Math.max(0, toFiniteNumber(raw.maxSpeedMps, 0)),
    pointCount,
    previewSegments,
    segments,
    updatedAt: Date.now()
  };
}

function requireDb(req, res, next) {
  if (!tripsCollection || !usersCollection || !sessionsCollection || dbStatus !== 'connected') {
    return res.status(503).json({
      ok: false,
      db: dbStatus,
      error: dbMessage
    });
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({
      ok: false,
      error: 'Please sign in to access your synced trips.'
    });
  }
  next();
}

// ===== API Middleware =====
app.use('/api', async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  await ensureConnected();
  req.user = null;
  req.sessionTokenHash = null;

  if (dbStatus === 'connected' && sessionsCollection && usersCollection) {
    const cookies = parseCookies(req);
    const rawToken = cookies[SESSION_COOKIE];
    if (rawToken && rawToken.length >= 20 && rawToken.length <= 128) {
      try {
        const tokenHash = hashToken(rawToken);
        const session = await sessionsCollection.findOne({
          tokenHash,
          expiresAt: { $gt: new Date() }
        });
        if (session) {
          const userDoc = await usersCollection.findOne(
            { id: session.userId },
            { projection: { _id: 0, passwordHash: 0 } }
          );
          if (userDoc) {
            req.user = publicUser(userDoc);
            req.sessionTokenHash = tokenHash;
          }
        }
      } catch (err) {
        console.warn('[WayPulse Auth] Session lookup error:', err.message);
      }
    }
  }
  next();
});

// ===== Health & Auth Routes =====
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    db: dbStatus,
    database: dbStatus === 'connected' ? MONGODB_DB : null,
    authenticated: Boolean(req.user),
    message: dbMessage
  });
});

app.get('/api/auth/me', (req, res) => {
  res.json({
    ok: true,
    db: dbStatus,
    user: req.user || null
  });
});

app.post('/api/auth/register', requireDb, checkAuthRateLimit, async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!name || name.length < 2) {
    return res.status(400).json({ ok: false, error: 'Please enter your name (at least 2 characters).' });
  }
  if (!isValidEmail(email)) {
    return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
  }
  if (password.length < 6 || password.length > 128) {
    return res.status(400).json({ ok: false, error: 'Password must be between 6 and 128 characters.' });
  }

  try {
    const existing = await usersCollection.findOne({ email }, { projection: { _id: 1 } });
    if (existing) {
      return res.status(409).json({ ok: false, error: 'An account with this email already exists. Try signing in.' });
    }

    const now = Date.now();
    const passwordHash = await hashPassword(password);
    const userDoc = {
      id: generateUserId(),
      name,
      email,
      passwordHash,
      createdAt: now,
      updatedAt: now
    };
    await usersCollection.insertOne(userDoc);

    const rawToken = await createSession(userDoc.id, req);
    setSessionCookie(req, res, rawToken);

    res.status(201).json({ ok: true, user: publicUser(userDoc) });
  } catch (err) {
    if (err && err.code === 11000) {
      return res.status(409).json({ ok: false, error: 'An account with this email already exists.' });
    }
    console.error('[POST /api/auth/register]', err.message);
    res.status(500).json({ ok: false, error: 'Could not create account. Please try again.' });
  }
});

app.post('/api/auth/login', requireDb, checkAuthRateLimit, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!isValidEmail(email) || !password) {
    return res.status(400).json({ ok: false, error: 'Please enter your email and password.' });
  }

  try {
    const userDoc = await usersCollection.findOne({ email });
    const ok = userDoc ? await verifyPassword(password, userDoc.passwordHash) : false;
    if (!userDoc || !ok) {
      return res.status(401).json({ ok: false, error: 'Invalid email or password.' });
    }

    const rawToken = await createSession(userDoc.id, req);
    setSessionCookie(req, res, rawToken);

    res.json({ ok: true, user: publicUser(userDoc) });
  } catch (err) {
    console.error('[POST /api/auth/login]', err.message);
    res.status(500).json({ ok: false, error: 'Could not sign in. Please try again.' });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  if (req.sessionTokenHash && sessionsCollection && dbStatus === 'connected') {
    try {
      await sessionsCollection.deleteOne({ tokenHash: req.sessionTokenHash });
    } catch {}
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

// ===== Trip Routes (Strictly Per-User) =====
app.get('/api/trips', requireDb, requireAuth, async (req, res) => {
  try {
    // Phase 1: fetch lightweight metadata only (no raw GPS segments transferred over the wire)
    const trips = await tripsCollection
      .find(
        { userId: req.user.id },
        { projection: { _id: 0, userId: 0, segments: 0 } }
      )
      .sort({ startedAt: -1 })
      .limit(200)
      .toArray();

    // Phase 2: only fetch segments for legacy trips missing previewSegments or typicalSpeedMps
    const missingIds = trips
      .filter((t) => (!Array.isArray(t.previewSegments) || !t.previewSegments.length) || !Number.isFinite(t.typicalSpeedMps))
      .map((t) => t.id)
      .filter(Boolean);

    if (missingIds.length > 0) {
      const legacyDocs = await tripsCollection
        .find(
          { userId: req.user.id, id: { $in: missingIds } },
          { projection: { _id: 0, id: 1, avgSpeedMps: 1, segments: 1, previewSegments: 1, typicalSpeedMps: 1 } }
        )
        .toArray();

      const legacyById = new Map(legacyDocs.map((d) => [d.id, d]));
      const backfillOps = [];

      for (const meta of trips) {
        const legacy = legacyById.get(meta.id);
        if (!legacy || !Array.isArray(legacy.segments)) continue;
        const patch = {};
        if (!Array.isArray(meta.previewSegments) || !meta.previewSegments.length) {
          const preview = buildPreviewSegments(legacy.segments, 64);
          if (preview.length) {
            meta.previewSegments = preview;
            patch.previewSegments = preview;
          }
        }
        if (!Number.isFinite(meta.typicalSpeedMps)) {
          const typical = computeMostTravelledSpeedMps(legacy.segments, meta.avgSpeedMps);
          meta.typicalSpeedMps = typical;
          patch.typicalSpeedMps = typical;
        }
        if (Object.keys(patch).length > 0) {
          backfillOps.push({
            updateOne: {
              filter: { userId: req.user.id, id: meta.id },
              update: { $set: patch }
            }
          });
        }
      }

      if (backfillOps.length > 0) {
        tripsCollection.bulkWrite(backfillOps, { ordered: false }).catch(() => {});
      }
    }

    res.json({ ok: true, trips });
  } catch (err) {
    console.error('[GET /api/trips]', err.message);
    res.status(500).json({ ok: false, error: 'Failed to load trips' });
  }
});

app.get('/api/trips/:id', requireDb, requireAuth, async (req, res) => {
  const id = String(req.params.id || '').trim().slice(0, 80);
  if (!id) {
    return res.status(400).json({ ok: false, error: 'Invalid trip id' });
  }
  try {
    const trip = await tripsCollection.findOne(
      { userId: req.user.id, id },
      { projection: { _id: 0, userId: 0 } }
    );
    if (!trip) {
      return res.status(404).json({ ok: false, error: 'Trip not found' });
    }
    res.json({ ok: true, trip });
  } catch (err) {
    console.error('[GET /api/trips/:id]', err.message);
    res.status(500).json({ ok: false, error: 'Failed to load trip' });
  }
});

app.post('/api/trips', requireDb, requireAuth, async (req, res) => {
  const trip = sanitizeTrip(req.body, req.user.id);
  if (!trip) {
    return res.status(400).json({ ok: false, error: 'Invalid trip payload' });
  }
  try {
    await tripsCollection.updateOne(
      { userId: req.user.id, id: trip.id },
      { $set: trip },
      { upsert: true }
    );
    const { userId: _omit, ...publicTrip } = trip;
    res.status(201).json({ ok: true, trip: publicTrip });
  } catch (err) {
    console.error('[POST /api/trips]', err.message);
    res.status(500).json({ ok: false, error: 'Failed to save trip' });
  }
});

app.post('/api/trips/bulk', requireDb, requireAuth, async (req, res) => {
  const rawList = Array.isArray(req.body?.trips) ? req.body.trips : null;
  if (!rawList) {
    return res.status(400).json({ ok: false, error: 'Expected { trips: [...] }' });
  }
  const cleanTrips = rawList
    .slice(0, 100)
    .map((t) => sanitizeTrip(t, req.user.id))
    .filter(Boolean);
  if (!cleanTrips.length) {
    return res.json({ ok: true, synced: 0 });
  }
  try {
    const ops = cleanTrips.map((trip) => ({
      updateOne: {
        filter: { userId: req.user.id, id: trip.id },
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

app.patch('/api/trips/:id', requireDb, requireAuth, async (req, res) => {
  const id = String(req.params.id || '').trim().slice(0, 80);
  const name = String(req.body?.name || '').trim().slice(0, 80);
  if (!id || !name) {
    return res.status(400).json({ ok: false, error: 'Valid trip id and name are required' });
  }
  try {
    const result = await tripsCollection.updateOne(
      { userId: req.user.id, id },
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

app.delete('/api/trips/:id', requireDb, requireAuth, async (req, res) => {
  const id = String(req.params.id || '').trim().slice(0, 80);
  if (!id) {
    return res.status(400).json({ ok: false, error: 'Invalid trip id' });
  }
  try {
    await tripsCollection.deleteOne({ userId: req.user.id, id });
    res.json({ ok: true, id });
  } catch (err) {
    console.error('[DELETE /api/trips/:id]', err.message);
    res.status(500).json({ ok: false, error: 'Failed to delete trip' });
  }
});

app.delete('/api/trips', requireDb, requireAuth, async (req, res) => {
  try {
    await tripsCollection.deleteMany({ userId: req.user.id });
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /api/trips]', err.message);
    res.status(500).json({ ok: false, error: 'Failed to clear trips' });
  }
});

// ===== Static Frontend Assets (explicit allowlist — never exposes .env or server/) =====
const staticOpts = { maxAge: '1d', etag: true, lastModified: true };
app.use('/css', express.static(path.join(ROOT_DIR, 'css'), staticOpts));
app.use('/js', express.static(path.join(ROOT_DIR, 'js'), staticOpts));
app.use('/icons', express.static(path.join(ROOT_DIR, 'icons'), { maxAge: '7d', etag: true }));

app.get('/manifest.json', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(path.join(ROOT_DIR, 'manifest.json'));
});
app.get('/sw.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(ROOT_DIR, 'sw.js'));
});
app.get(['/', '/index.html'], (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  res.sendFile(path.join(ROOT_DIR, 'index.html'));
});

// 404 for unknown API routes
app.use('/api', (req, res) => {
  res.status(404).json({ ok: false, error: 'API endpoint not found' });
});

// Express error handler (avoid leaking stack traces)
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  console.error('[WayPulse Server Error]', err && err.message ? err.message : err);
  res.status(500).json({ ok: false, error: 'Internal server error' });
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
