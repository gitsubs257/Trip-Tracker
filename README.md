# WayPulse — Trip & Route Tracker

Mobile-first GPS trip and route tracker (PWA) with a live `0–180 km/h` speedometer, road-snapped route mapping, multi-device accounts backed by MongoDB Atlas, and offline-first trip history.

**Live Production URL:** https://trip-tracker-1.vercel.app

## Features

- **Live Speedometer & Telemetry:** Smooth SVG gauge (`0, 20, 40, ..., 180 km/h` or `0–120 mph`, auto-expanding above peak), distance, moving duration, paused time, max speed, heading, altitude, and GPS accuracy.
- **Road-Snapped Paths (OSRM / OpenStreetMap):** Dense traces are matched to real roads and sparse GPS gaps (`> 65m`) are routed along drivable streets instead of straight lines. Demo mode also follows real road loops with corner-vertex preservation.
- **Multi-Device Login & Per-User History:** Built-in `scrypt` password hashing, MongoDB-backed HttpOnly sessions (30-day TTL), per-user trip isolation, and offline-first sync with automatic migration of guest trips on sign-in.
- **History Cards:** Mini SVG route preview map, **Top Speed**, **Avg Speed** (most-travelled 5 km/h speed range weighted by time, not dragged down by stops), distance, duration, one-tap map view, GPX export, and **Undo Delete**.
- **PWA & Background Support:** Installable on Android, iOS, and desktop with shortcuts (`/?action=start`, `/?action=history`), stale-while-revalidate caching, update reload prompt, Wake Lock, background snapshot recovery, and optional silent lock-screen trip notification with Pause/Resume/Stop controls (doesn't interrupt Spotify/music).

> **Note on background GPS in web apps:** Mobile OSes (especially iOS Safari) suspend browser geolocation shortly after the screen locks. For true OS-level screen-off tracking like a music app, wrap this web app in Capacitor with a native foreground location service.

## Local Setup

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure environment variables**
   Copy `.env.example` to `.env` and set your MongoDB Atlas connection string:
   ```env
   MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority&appName=WayPulse
   MONGODB_DB=waypulse
   PORT=3000
   ```
   *(If `MONGODB_URI` is omitted, the app runs seamlessly in local-storage mode.)*

3. **Run locally**
   ```bash
   npm run dev
   ```
   Open http://localhost:3000.

4. **Run tests**
   ```bash
   npm test
   ```

## Project Structure

```
├── index.html          # App shell, modals, PWA meta & versioned assets
├── index.js            # Vercel Express entrypoint (re-exports server/index.js)
├── vercel.json         # Bundles frontend static allowlist into Vercel function
├── manifest.json       # PWA manifest with PNG/maskable icons & shortcuts
├── sw.js               # Service worker (offline shell, SWR assets, notification actions)
├── css/styles.css      # Mobile-first light/dark responsive styles
├── icons/              # SVG + 180/192/512/maskable PNG app icons
├── js/
│   ├── utils.js        # Distance, bearing, GPX export, mode speed & preview helpers
│   ├── routing.js      # OSRM road-matching, gap routing & demo road loops
│   ├── storage.js      # Auth API + per-user localStorage cache & offline sync queue
│   ├── speedometer.js  # Animated SVG speedometer (0–180 km/h / 0–120 mph)
│   ├── map.js          # Leaflet map controller & summary modal preview
│   ├── tracker.js      # GPS watch engine, Wake Lock & road-following demo simulator
│   └── app.js          # UI controller, auth modal, history cards, undo & PWA hooks
├── server/index.js     # Express API (auth, sessions, trips, static allowlist, CSP)
└── tests/run.js        # Automated syntax, config, cache-sync & unit tests
```

## Deployment (Vercel)

- Required environment variables in Vercel Project Settings: `MONGODB_URI` and `MONGODB_DB`.
- Deploy manually via CLI:
  ```bash
  npx vercel --prod
  ```
- For automatic deploys on push, install the [Vercel GitHub App](https://github.com/apps/vercel) and link `gitsubs257/Trip-Tracker`.
