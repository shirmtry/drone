# Quy Nhơn Aerial Logistics Digital Twin

> **DIGITAL SIMULATION ONLY — LIVE FLIGHT CONTROL IS DISABLED.**
> No synthetic order, route, recovery hub, winch operation or parachute analysis is an
> approved real-world operation. Airspace is **UNKNOWN / UNVERIFIED**, not cleared.

A deterministic, seed-driven 3D digital twin for a mother-drone + 8-child aerial logistics
network in Quy Nhơn (Gia Lai, Vietnam). It combines a real GIS basemap, a discrete-time
physics/energy simulation, a recovery-hub network, a seed/checksum reproducibility contract,
a REST + WebSocket API, a SQLite persistence layer, and a nine-page operations dashboard.

The project is built to answer one question honestly: *given finite aircraft, finite
batteries, finite cargo capacity and unknown airspace, what can a simulation actually prove?*
It never fabricates airspace clearance, surveyed landing zones, manufacturer specifications,
or a live command channel.

---

## Safety statement

- `liveFlightMode` is permanently `false`. A hard middleware gate rejects any request that
  tries to enable live flight (`403`), and there is no UI control that could enable it.
- Every route is labeled simulation-only. The airspace object is always
  `UNKNOWN_UNVERIFIED`, `legalClearance: false`.
- Recovery hubs and the primary base are real public-landmark coordinates used as
  **simulation candidates**, not approved or surveyed landing zones.
- Parachute analysis is physics only; `hardwareDeploymentEnabled` is always `false`.
- Winch releases are simulated and require attachment confirmation, ground contact and a
  clear exclusion zone. No hardware is commanded.

Read [docs/SAFETY_AND_APPROVALS.md](docs/SAFETY_AND_APPROVALS.md) before demonstrating or
extending the project.

---

## Quick start

Requirements: **Node.js >= 22.5** (tested on Node 24.19), npm >= 10, Windows/macOS/Linux.

```bash
npm install
npm run build          # typecheck shared/server, build web
npm start              # production server on http://127.0.0.1:8787
```

Open <http://127.0.0.1:8787>. The API is served from the same origin:

| URL | Purpose |
| --- | --- |
| `/` | Command Center |
| `/twin` | 3D Digital Twin |
| `/swarm` | Swarm Brain |
| `/orders` | Orders |
| `/fleet` | Fleet |
| `/recovery` | Recovery Network |
| `/winch` | Winch / Parachute |
| `/analytics` | Analytics |
| `/scenarios` | Scenario / Seed Manager |
| `/api/docs` | Swagger UI |
| `/api/openapi.json` | OpenAPI document |
| `/ws` | Live state WebSocket |

Development mode (API + Vite with hot reload):

```bash
npm run dev
# API  http://127.0.0.1:8787
# Web  http://127.0.0.1:5173
```

> Use `127.0.0.1`, not `localhost`, for local API checks on Windows. Node 24 may resolve
> `localhost` to IPv6 `::1` while the server is bound to IPv4.

### Generate a deterministic scenario from the CLI

```bash
npm run seed -w server -- 20261207 500 12
```

The command prints the scenario id, checksum and warnings, and stores the scenario in
`data/simulation.db`. Running it twice with identical arguments must print an identical
checksum. In the UI, the same operation is **Scenario / Seed → Generate scenario**.

Reference result:

```
scenario       SCN-20261207-c82a84a860
orders         500
checksum       c82a84a860e045120442852bcaef88421ffd196407ed5dbee112ac243b48ddb4
```

---

## Architecture

```
quynhon-aerial-logistics/
├── shared/                 # Canonical domain types, constants, disclaimers
├── server/                 # Express + ws API, simulation engine, SQLite, tests
│   └── src/
│       ├── config.ts       # Ports, paths, fixed tick/broadcast constants
│       ├── db.ts           # node:sqlite persistence (no native modules)
│       ├── db/schema.sql   # Local SQLite schema
│       ├── openapi.ts      # OpenAPI 3 document
│       ├── index.ts        # REST + WebSocket + static web host + safety gate
│       ├── sim/
│       │   ├── prng.ts     # Seeded deterministic PRNG + stable checksum
│       │   ├── geo.ts      # WGS84 geometry, ward sampling, elevation
│       │   ├── physics.ts  # Energy/power/reserve assumptions (not specs)
│       │   ├── scenario.ts # Deterministic orders, weather, fleet, incidents
│       │   ├── route.ts    # Waypoint generation + energy estimates
│       │   ├── engine.ts   # Authoritative tick-based simulation state machine
│       │   └── parachute.ts# Descent/drift analysis; hardware always disabled
│       ├── cli/
│       │   ├── seed.ts     # Deterministic scenario seed CLI
│       │   └── smoke.ts    # 24h / 500-order accelerated smoke runner
│       └── tests/          # 20 mandatory simulation tests
├── web/                    # Vite + React + TypeScript + Three.js dashboard
├── data/
│   ├── geo/                # Normalized OSM + terrain layers + provenance manifest
│   └── simulation.db       # Local SQLite database (gitignored)
├── db/postgres/schema.sql  # PostGIS production schema (reference path)
├── scripts/
│   ├── build-geo.mjs       # Reproducible GIS normalization pipeline
│   └── ui-smoke.mjs        # Headless-Chrome UI verification (CDP)
└── docs/
```

### Simulation model

- One authoritative `SimulationEngine` per scenario; the server advances it on a fixed wall
  interval (50 ms) and broadcasts state over WebSocket (200 ms).
- The engine integrates simulation time in 1-second steps with a bounded accumulator, so
  1×–100× speeds and step controls stay deterministic.
- Mother capacity is hard-limited to **8 active child slots** per batch. The fleet contains
  8 primary + 8 reserve children (`UAV-01`…`UAV-16`) so aircraft are never assumed unlimited.
- Batteries have capacity, state of health, temperature, voltage and a mandatory reserve
  (child 20%, mother 18%) plus a hover-time margin that forces early recovery.
- Orders are only assigned when mass, dimensions, range, weather, energy and reserve allow.
  A drone cannot hold two incompatible missions.
- Unknown airspace is never treated as cleared, in the engine or the UI.
- Every assignment, abort, recovery and regroup is written to a rationale log.

### Real geography

`data/geo/manifest.json` records source, license and accuracy for every layer:

- Wards: OpenStreetMap administrative relations for the five current Quy Nhơn wards
  (Quy Nhơn, Đông, Tây, Nam, Bắc).
- Roads, water, coastline, buildings: OpenStreetMap (ODbL 1.0).
- Terrain: Open-Elevation public API, 20×20 grid over the operating area.

All geometry is **planning-grade**. It is not a survey, not an official boundary
certificate, and not obstacle-clearance data. Regenerate with:

```bash
npm run geo:build
```

---

## API overview

All mutating routes are simulation-only. The global safety gate returns `403` for
`liveFlightMode: true`, `X-Live-Flight-Mode: true`, or `X-Simulation-Mode: false`.

| Group | Endpoints |
| --- | --- |
| Scenarios | `POST/GET /api/scenarios`, `GET /api/scenarios/:id`, `POST /api/scenarios/compare` |
| Controls | `start`, `pause`, `resume`, `stop`, `reset`, `step`, `speed` under `/api/scenarios/:id/` |
| State | `GET /api/scenarios/:id/state`, `save`, `load`, `replay` |
| Orders | `GET /api/orders`, `GET /api/orders/:orderId`, `generate-orders` |
| Fleet | `GET /api/fleet`, `/api/fleet/mother`, `/api/fleet/children`, `/api/fleet/:droneId` |
| Ops | `/api/missions`, `/api/recovery-hubs`, `/api/telemetry`, `/api/analytics`, `/api/events` |
| Incidents | `POST /api/scenarios/:id/incidents`, `/obstruct`, `/hubs/:hubId/availability`, `/weather`, `/battery` |
| Analysis | `POST /api/scenarios/:id/winch-test`, `POST /api/parachute/simulate` |
| System | `/api/geo/layers`, `/api/safety`, `/api/health`, `/api/openapi.json` |

The full request/response contract is in `/api/docs`.

---

## Verification

```bash
npm run typecheck      # shared + server + web
npm test               # 20 mandatory simulation tests
npm run smoke:24h      # 500 orders / 24h accelerated run
npm run build          # production web build
npm run test:ui        # headless Chrome UI smoke (requires Chrome)
npm run verify         # typecheck + tests + build
```

Measured on this machine (Node 24.19, seed `20261207`, 500 orders, 12h demand window):

- 20/20 simulation tests pass.
- Accelerated run: **500/500 delivered, 0 failed, 20 mother trips, 78,657.6 Wh,
  459 recovery events, 43.0% child utilization, 33.2% on-time**; simulation reaches
  `COMPLETED` at ≈21.6 simulated hours with no active orders, missions or aircraft.
- UI smoke: all assertions pass with **0 console errors and 0 runtime exceptions**.

See [docs/FINAL_REPORT.md](docs/FINAL_REPORT.md) for the full implemented/tested/partial
breakdown and [docs/DEMO_21_STEPS.md](docs/DEMO_21_STEPS.md) for the demonstration script.

---

## Documentation

- [Deployment guide](docs/DEPLOYMENT.md) — local production, environment, persistence,
  reverse proxy, PostGIS migration path, troubleshooting.
- [Safety and approvals](docs/SAFETY_AND_APPROVALS.md) — invariants, what is not approved,
  data limitations, real-world prerequisites.
- [21-step demo](docs/DEMO_21_STEPS.md) — definition-of-done walkthrough.
- [Final report](docs/FINAL_REPORT.md) — honest status by category.

---

## Data attribution

- © OpenStreetMap contributors, ODbL 1.0 — ward boundaries, roads, water, coastline,
  buildings, landmark coordinates.
- Open-Elevation public API — planning-grade terrain samples.
- Aircraft mass/power/battery values are **engineering assumptions for simulation**, not
  manufacturer data. See `server/src/sim/physics.ts`.

## License

Source code is provided for research and demonstration. Map data remains subject to
OpenStreetMap ODbL 1.0 and Open-Elevation attribution requirements. No aviation approval,
airworthiness, airspace clearance or operational authorization is granted by this repository.
