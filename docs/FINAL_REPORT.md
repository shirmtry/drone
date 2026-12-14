# Final Report

**Project:** Quy Nhơn Aerial Logistics Digital Twin (Gia Lai, Vietnam)
**Release:** 1.0.0 — simulation only
**Verification date:** 2026-12-07
**Runtime:** Node.js 24.19.0, npm 11.17.0, Windows
**Seed used for evidence:** `20261207`, 500 orders, 12-hour demand window

> **Headline:** The simulation, API, persistence, dashboard and 3D twin are implemented and
> verified. Nothing in this repository is approved, certified or safe for real flight. Live
> aircraft control does not exist.

---

## 1. Implemented

### Simulation core

- Seeded deterministic PRNG and stable SHA-256 checksum over config + generated orders,
  weather, incidents, fleet and hubs.
- Deterministic order generation (500 orders by default) from five real Quy Nhơn ward
  polygons, with synthetic public-area pickup/delivery nodes near OSM roads.
- Mother drone + 8 active children per batch, with 8 primary and 8 reserve child slots
  (`UAV-01`…`UAV-16`).
- Tick-based engine (1-second integration, bounded accumulator) supporting 1×–100×,
  pause/resume/stop/reset/restart, single-step and replay.
- Physics/energy model: child and mother mass, payload, cruise/climb/descent power, wind
  penalty, state of health, voltage, temperature, hover energy.
- Mandatory battery reserve (child 20%, mother 18%) plus hover margin; reserve breach
  forces recovery evaluation; `NO_SAFE_RECOVERY` handling instead of inventing a safe site.
- Assignment constraints: payload mass, dimensions, energy, range, weather, reserve,
  incompatible-mission prevention, mother capacity.
- Recovery network: primary simulation base + four candidate hubs, availability/outage,
  charging, occupancy/capacity, ranked recovery options.
- Winch state machine: precheck → lowering → ground contact → releasing → retracting →
  complete, with obstruction/wind/attachment/energy aborts.
- Parachute analysis: descent time, landing velocity, wind drift, predicted landing,
  accuracy radius, envelope classification; hardware deployment permanently disabled.
- Incident injection: comm loss, hub outage, wind gust, person intrusion, battery
  degradation, urgent order.
- Snapshot save/load, replay frames, scenario comparison, deterministic reset.
- Honest completion logic: requires all orders terminal, no active mission, no airborne or
  unrecovered child, no active winch, and refreshes KPIs before marking `COMPLETED`.

### API, persistence and safety

- Express REST API + WebSocket `/ws`, OpenAPI document and Swagger UI.
- `node:sqlite` persistence with WAL, busy timeout, schema migrations, orders, events,
  telemetry, missions, hubs, alerts, snapshots, audit logs.
- Hard live-flight rejection middleware (HTTP 403).
- Airspace always `UNKNOWN_UNVERIFIED` with `legalClearance: false`.
- Static production web hosting from `web/dist`.

### Dashboard (9 pages)

1. **Command Center** — KPIs, controls, snapshots, alerts, active missions, events, incident
   injection, safety gate.
2. **3D Digital Twin** — Three.js scene with real ward/road/coastline/water/building layers,
   terrain, hub labels, mother/child models, layer toggles, inspector, camera reset.
3. **Swarm Brain** — decision rationale log, scoring policy, reserve policy, active plans,
   batch composition (≤8), independent child states.
4. **Orders** — paginated/filterable/sortable table, search, CSV export, order detail modal
   with lifecycle history.
5. **Fleet** — mother and 16 child slots, battery/health/telemetry charts, force-SoC test
   control.
6. **Recovery Network** — candidate hub cards, outage/restore, recovery events, weather
   control, emergency holds, aircraft in recovery.
7. **Winch / Parachute** — live winch state/visual, winch release test, parachute analysis,
   hardware-disabled result.
8. **Analytics** — totals, ward demand, priority split, energy, recovery, utilization,
   on-time, failure reasons, scenario comparison.
9. **Scenario / Seed Manager** — deterministic generation, reproducibility verification,
   active scenario, saved scenarios, snapshot controls, replay scrubber, determinism
   contract.

### Data and documentation

- Real GIS pipeline (`scripts/build-geo.mjs`) producing reproducible OSM layers, terrain,
  and a provenance manifest.
- Local SQLite schema plus a documented PostGIS production schema
  (`db/postgres/schema.sql`).
- README, deployment guide, safety/approvals guide, 21-step demo, this report.
- Seed CLI and 24h smoke runner.

---

## 2. Tested (automated evidence)

### Mandatory simulation tests — 20/20 pass

```text
TEST 01  500 synthetic orders, seed 20261207, valid coordinates
TEST 02  reset/regenerate same seed is bit-for-bit reproducible
TEST 03  changing seed produces a reproducibly different scenario
TEST 04  mother capacity is physically limited to 8 children
TEST 05  a drone cannot hold two incompatible missions
TEST 06  overweight package assignment is rejected
TEST 07  8 simultaneous child missions keep independent states
TEST 08  battery reserve warning triggers return/recovery evaluation
TEST 09  primary base unavailable forces evaluation of verified candidate hubs
TEST 10  North hub outage is excluded from recovery ranking
TEST 11  communication loss enters safe state and raises an alert
TEST 12  adverse weather re-evaluates affected missions
TEST 13  obstructed delivery point prevents cargo release
TEST 14  winch lowers, confirms ground contact, releases and retracts
TEST 15  30 m AGL experimental parachute analysis never enables hardware
TEST 16  mother cannot reload until landing and loading conditions are confirmed
TEST 17  24-hour accelerated run has no impossible states
TEST 18  snapshot save/restore is reproducible
TEST 19  all simulated positions use valid WGS84 coordinates in bounds
TEST 20  unknown/unverified airspace is never treated as legally cleared
```

### 24-hour / 500-order accelerated run

Seed `20261207`, 500 orders, 12h demand window:

```text
scenario id       SCN-20261207-c82a84a860
checksum          c82a84a860e045120442852bcaef88421ffd196407ed5dbee112ac243b48ddb4
end status        COMPLETED at 77,830 simulated seconds (≈21.6 h)
orders total      500
orders completed  500
orders failed     0
orders active     0
orders pending    0
mother trips      20
energy            78,657.6 Wh
recovery events   459
utilization       43.0%
on-time           33.2%
avg delivery      304.9 min
wall time         ≈15.4 s
```

No impossible state was observed: no negative energy, no dual mission, no overloaded
assignment, no cleared-airspace claim, and no completion while an aircraft or winch was
still active.

### UI smoke — PASS

Headless Chrome via CDP (`npm run test:ui`):

- 28 assertions PASS (safety, controls, orders, winch, parachute, reproducibility, replay,
  3D twin, analytics).
- **0 console errors.**
- **0 runtime exceptions.**
- Result: `UI SMOKE: PASS`.

### API/safety checks

- `POST /api/scenarios` with `liveFlightMode: true` → **403**.
- `POST /api/parachute/simulate` at 30 m AGL → `hardwareDeploymentEnabled: false`,
  envelope `MARGINAL`, descent 14.5 s, landing velocity 2.2 m/s.
- `/api/health` → `simulationMode: true`, `liveFlightMode: false`, airspace
  `UNKNOWN_UNVERIFIED`.
- Reproducibility comparison returns identical checksums for identical seed/config.
- Snapshot save/load and replay were exercised through the API and UI.

### Build/typecheck

`npm run verify` passes: shared, server and web typechecks; 20 tests; Vite production build
(~1.33 MB JS / 31.15 kB CSS, gzip ~371 kB / 6.8 kB). The bundle size warning is non-fatal.

---

## 3. Simulated (models, not real-world truth)

- Synthetic customer demand, orders, addresses and deadlines.
- Weather profiles, wind, visibility, temperature and rain.
- Aircraft performance, energy consumption, battery behaviour and charging rates.
- Winch and parachute physics.
- Recovery hub availability, power, occupancy and outages.
- Incidents (comm loss, intrusion, gusts, degradation, urgent orders).
- Cost per delivery and on-time metrics.
- Terrain/building context from planning-grade public data.

All of these are models. They are suitable for demonstration, software testing and
trade-off exploration; they are not operational evidence.

---

## 4. Partial

| Area | What exists | What is missing |
| --- | --- | --- |
| PostGIS production path | Fully written reference schema with geometry types and GiST indexes | No runtime `pg` driver/repository implementation; server currently uses `node:sqlite` only. |
| Authentication / RBAC | Baseline roles/users tables and an operator identity row | No enforced login, session, authorization middleware or per-user audit attribution. |
| Scenario comparison | API + Analytics section; identical seeds reproduce identical checksums | No side-by-side diff visualisation beyond checksum/KPI comparison. |
| Cost / on-time analytics | Deterministic model formulas | Not validated against real operating costs or service-level data. |
| Contract testing | OpenAPI document and typed client | No generated schema-conformance test suite. |
| CI | Local scripts (`verify`, `test:ui`) | No GitHub Actions/other CI configuration committed. |
| Accessibility / i18n | Semantic tables/buttons, keyboard-usable controls | No formal WCAG audit; UI copy is English with Vietnamese place names. |
| Browser coverage | Verified in headless Chrome | Not verified in Firefox/Safari/Edge. |
| Offline GIS updates | Reproducible build script | Requires network access to OSM/Open-Elevation when regenerating. |

---

## 5. Not implemented

- Any live aircraft command channel (MAVLink, DJI SDK, serial, RF, actuator).
- Real winch or parachute hardware deployment.
- Official Vietnamese UAS airspace/geofence/flight-permission data.
- Manufacturer aircraft specifications, airworthiness or type certification.
- Real customer orders, addresses, geocoding or payment integration.
- Production PostgreSQL/PostGIS runtime driver and data migration tooling.
- Authentication, authorization, multi-tenancy, TLS termination and rate limiting.
- Container images, Kubernetes manifests or cloud infrastructure.
- Real-time weather/ADS-B/traffic feeds.
- Email/SMS/push notifications.
- Mobile application.

None of these are represented by dummy UI controls. Buttons that exist call real simulation
APIs or perform local actions (copy, CSV export, camera reset, navigation).

---

## 6. Requires approval (before any real operation)

- UAS operator registration, remote-pilot licensing and CAAV/airspace authorization.
- Approved flight geography, geofence, altitude limits, corridors and contingency areas.
- BVLOS/EVLOS approval, detect-and-avoid and redundant command/control if applicable.
- Landowner/authority agreements for the primary base and every recovery hub.
- Surveyed landing zones with obstacle, crowd, power and access assessment.
- Validated airframe, battery, winch and parachute hardware; repacking and trigger-test
  procedures; independent safety review.
- Insurance, liability, emergency-services coordination, privacy and noise approvals.
- Security review, authenticated operations, audit and change management.
- Independent verification and validation of simulation and control software.

See [SAFETY_AND_APPROVALS.md](SAFETY_AND_APPROVALS.md) for the detailed checklist.

---

## 7. Not safe for real flight

**This system is not safe for real flight and must not be connected to real aircraft.**

- Airspace is unknown and unverified.
- Hubs/base are candidate coordinates, not surveyed or approved landing zones.
- Aircraft values are engineering assumptions, not manufacturer data.
- The simulation does not model real traffic, turbulence, RF, GPS integrity, crowds,
  emergencies or third-party risk.
- There is no certified control station, redundancy, termination system or airworthiness
  evidence.
- Winch/parachute outputs are analysis only; no hardware is commanded.

Any attempt to use this codebase to command an aircraft would bypass every safety boundary
by design and is out of scope.

---

## 8. Defects found and fixed during final verification

1. **Order-id collision across same-seed configurations.** Scenario ids included the config
   checksum, but order ids were only `ORD-<seed>-<index>`, so generating the same seed with a
   different order count collided on the `delivery_orders` primary key. Fixed by adding a
   deterministic config tag to order ids (`ORD-<seed>-<configTag>-<index>`), preserving
   reproducibility while keeping scenarios independent.
2. **SQLite lock under concurrent CLI + server.** Added an 8-second busy timeout.
3. **Premature completion.** `DELIVERED` children (winch still retracting, not recovered)
   were excluded from the airborne check, so a scenario could be marked `COMPLETED` with an
   active aircraft/winch and stale KPIs. Fixed by treating `DELIVERED` as busy, requiring no
   active winch, and recomputing KPIs at completion.
4. **Stale KPI snapshot at completion.** KPIs are recomputed every 5 simulated seconds; the
   terminal state could expose a 5-second-old count. Fixed by refreshing KPIs in
   `maybeComplete`.
5. **Non-fatal drei `Html` unmount exception.** Replaced DOM-portal labels with canvas
   sprites, eliminating the `removeChild` runtime exception (UI smoke now reports 0).
6. **Seed CLI missing.** Added `server/src/cli/seed.ts` matching the declared npm script.
7. **Filter alignment polish.** Fixed Orders filter row and hub grid layout.

---

## 9. Definition of done

The 21-step demo in [DEMO_21_STEPS.md](DEMO_21_STEPS.md) is executable end-to-end. Verified
outcomes:

| Check | Result |
| --- | --- |
| Safety banner / no live control | PASS |
| Airspace always unverified | PASS |
| Deterministic 500-order generation | PASS |
| Reproducibility (same seed/config) | PASS |
| PLAY/PAUSE/STOP/RESET/RESTART/STEP | PASS |
| Speeds 1×–100× | PASS |
| 3D twin with real GIS + safety attribution | PASS |
| Swarm decisions + ≤8 capacity | PASS |
| Orders filters + lifecycle history + CSV | PASS |
| Fleet battery/health/force-SoC recovery | PASS |
| Recovery hub outage exclusion | PASS |
| Adverse weather re-evaluation | PASS |
| Winch sequence and gating | PASS |
| Parachute analysis, hardware disabled | PASS |
| Snapshot + replay | PASS |
| Scenario comparison | PASS |
| 20/20 mandatory tests | PASS |
| 24h/500-order run with no impossible states | PASS |
| UI smoke, 0 console errors/exceptions | PASS |

---

## 10. Reproduction commands

```bash
npm ci
npm run typecheck
npm test
npm run smoke:24h
npm run build
npm run test:ui      # optional, requires Chrome
npm start            # http://127.0.0.1:8787
```

Expected reference checksum for seed `20261207`, 500 orders, 12h, default config:
`c82a84a860e045120442852bcaef88421ffd196407ed5dbee112ac243b48ddb4`.

The evidence above was produced from this repository state. No test result was hidden,
mocked or bypassed; no live-flight path exists to test.
