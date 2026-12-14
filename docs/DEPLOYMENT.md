# Deployment Guide

This guide covers the **simulation-only** deployment. It does not authorize any real flight
operation, and no configuration option can enable live aircraft control.

---

## 1. Prerequisites

| Requirement | Notes |
| --- | --- |
| Node.js >= 22.5 | Tested on Node 24.19.0. `node:sqlite` (`DatabaseSync`) is required. |
| npm >= 10 | npm workspaces are used. Tested on npm 11.17. |
| Disk | ~50 MB for dependencies + web build; GIS data is small (single-digit MB). |
| Chrome (optional) | Only for `npm run test:ui` headless verification. |

No native build tools are required: the local database uses Node's built-in SQLite module.

---

## 2. Local production run

```bash
npm ci
npm run build
npm start
```

`npm start` runs `server/src/index.ts` via `tsx` with `NODE_ENV=production`, listens on
`http://0.0.0.0:8787`, serves the API, WebSocket and the built `web/dist` bundle.

First run:

1. Open `http://127.0.0.1:8787`.
2. Go to **Scenario / Seed**, keep seed `20261207`, 500 orders, 12 hours.
3. Click **Generate scenario**, then **Start**.

If the web bundle is missing, the server still answers API routes but the root page returns a
build message. Rebuild with `npm run build -w web`. The server evaluates the existence of
`web/dist` at startup; **restart the server after the first build** if it was started before
the directory existed.

### Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `8787` | HTTP/WebSocket port. |
| `HOST` | `0.0.0.0` | Bind address. Use `127.0.0.1` to restrict to loopback. |
| `DATABASE_FILE` | `<repo>/data/simulation.db` | SQLite file path. Created automatically. |
| `NODE_ENV` | `development` | Set to `production` by `npm start`. |

Example (PowerShell):

```powershell
$env:PORT=9000; $env:HOST='127.0.0.1'; npm start
```

---

## 3. Persistence and retention

The local store is a single SQLite file in WAL mode:

- `simulation_seeds` — seed/checksum lineage.
- `simulation_scenarios` — full deterministic bundle JSON plus live status/time.
- `delivery_orders`, `delivery_packages`, `delivery_events`, `drone_missions`,
  `drone_routes`, `mission_assignments`, `recovery_events`, `charging_sessions`,
  `maintenance_records`, `weather_scenarios`.
- `drone_telemetry`, `simulation_events`, `system_alerts`, `snapshots`, `audit_logs`.
- Geographic/airspace/base/hub tables.

Retention built into the engine/server:

- Live state keeps the latest ~120 events, 40 alerts, 80 decisions and 80 missions.
- Snapshots: 20 most recent per scenario.
- Telemetry: sampled every 10 simulated seconds; in-memory history retained for 3600
  simulated seconds per drone. Database rows are appended for durability.

Back up by stopping the process and copying `data/simulation.db` (plus `-wal`/`-shm` if
present), or use SQLite's online backup API. Do not copy only the main file while a writer is
active.

### Resetting the local database

Stop the server, delete `data/simulation.db*`, restart. The schema and baseline
roles/airspace rows are recreated automatically. This is safe: all data is synthetic.

---

## 4. Network exposure

The default development setup has **no authentication** and is intended for loopback or a
trusted demo network. If you expose it:

- Put it behind a reverse proxy with TLS and authentication.
- Keep `HOST=127.0.0.1` and proxy from the same host.
- Do not expose `/api` publicly without rate limiting; scenario generation is CPU-bound.
- The API is read/write for simulation state. There is no multi-tenant authorization model.
- Never present the deployment as an operational aviation system.

Example nginx fragment (WebSocket support required for live updates):

```nginx
location / {
  proxy_pass http://127.0.0.1:8787;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
}
```

The UI still functions without WebSocket (store falls back to REST sync), but live updates
will lag.

---

## 5. PostGIS production path

The local SQLite schema is intentionally a development fallback. The intended production
storage model is PostgreSQL + PostGIS, documented in `db/postgres/schema.sql`:

- `geometry(Point, 4326)` / `PointZ` for positions and telemetry.
- `LineStringZ` for routes.
- `MultiPolygon` for wards.
- GiST spatial indexes for zones, features, hubs, orders, routes and telemetry.
- The same scenario/order/fleet/event tables and deterministic checksums.

Bring-up outline:

```bash
createdb quynhon_digital_twin
psql -d quynhon_digital_twin -c 'CREATE EXTENSION IF NOT EXISTS postgis;'
psql -d quynhon_digital_twin -f db/postgres/schema.sql
```

**Status:** the PostGIS schema is a documented reference path, not a wired runtime driver in
this release. The server currently runs exclusively on `node:sqlite`. A production migration
would require a repository layer implementing `Db` against `pg`, plus integration tests.
This is listed as partial in the final report.

---

## 6. Performance notes

- A 500-order scenario is generated in ~130 ms.
- A full 24h simulated run takes ~15 s of wall time in the CLI smoke runner.
- At 100× the server advances ~5 simulated seconds per 50 ms loop iteration while
  broadcasting every 200 ms.
- State payloads are bounded (latest event/decision windows), keeping WebSocket frames
  reasonable. `/api/scenarios/:id/state` is roughly 150–200 KB for a busy scenario.
- Multiple scenarios can be cached in memory; each engine is independent. For long-running
  demos, prefer a handful of scenarios and reset rather than accumulating hundreds.

---

## 7. Verification in deployment

```bash
npm run typecheck
npm test
npm run smoke:24h
npm run build
npm run test:ui      # optional, needs Chrome
```

Expected: 20/20 tests, smoke reaches `COMPLETED` with 500/500 delivered and 0 failed, UI
smoke reports `UI SMOKE: PASS` with 0 console errors and 0 runtime exceptions.

Check the live server:

```bash
curl http://127.0.0.1:8787/api/health
curl http://127.0.0.1:8787/api/safety
```

`/api/safety` must report simulation mode true and live flight false.

---

## 8. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| UI says "Backend unavailable" | API not running, wrong port, or `localhost` resolved to IPv6. Use `127.0.0.1`. |
| Root page shows a build message | `web/dist` missing or server started before build. Run `npm run build -w web` and restart the server. |
| `database is locked` | Two writers on the same SQLite file. Stop the other process; the DB layer uses an 8 s busy timeout. |
| WebSocket shows `SYNC` instead of `LIVE` | Proxy is not forwarding `Upgrade` headers, or the API restarted. REST polling continues to work. |
| Scenario generation returns 500 | Check server logs; invalid `startTime` or missing GeoJSON can cause it. Re-run `npm run geo:build`. |
| Order IDs collide after generating the same seed twice | Fixed: order IDs include a deterministic config tag, and scenario checksums cover config + generated state. |
| Simulation never completes | Ensure all orders are terminal and all children are recovered. `maybeComplete` ignores `DELIVERY` until winch retraction and recovery finish. |
| Snapshots do not advance live time | A loaded snapshot restores state; press Play/Resume to continue advancing. |

---

## 9. Security and safety gates

- `LIVE_FLIGHT_MODE` is not a supported feature and cannot be enabled by config.
- Requests attempting it are rejected with HTTP 403 by global middleware.
- The parachute endpoint cannot return `hardwareDeploymentEnabled: true`.
- The UI has no control to arm, launch, release or deploy real hardware.
- All synthetic coordinates, hubs and routes are candidate/simulation data only.

For the full list of what remains unapproved, see
[SAFETY_AND_APPROVALS.md](SAFETY_AND_APPROVALS.md).
