# 21-Step Definition-of-Done Demo

This script demonstrates every major capability and the safety boundaries. It takes about
10–15 minutes at 100× speed.

**Before you start:** use a fresh database for a clean, reproducible run.

```bash
# stop any running server first
rm -f data/simulation.db data/simulation.db-wal data/simulation.db-shm   # macOS/Linux
# PowerShell: Remove-Item data/simulation.db* -Force

npm run build
npm start
```

> All checks use simulation data. Never imply that any step authorizes real flight.

---

### Step 1 — Safety gate is live

Open `http://127.0.0.1:8787/api/safety` and `http://127.0.0.1:8787/api/health`.

**Expected:** `simulationMode: true`, `liveFlightMode: false`, airspace
`UNKNOWN_UNVERIFIED`, database `ok: true`.

### Step 2 — UI boots with the safety banner

Open `http://127.0.0.1:8787/`.

**Expected:** dark cockpit UI loads, visible banner: *digital simulation only, live flight
disabled*. Sidebar shows **SIMULATION ONLY / Live flight disabled**.

### Step 3 — Airspace is never shown as cleared

Check the sidebar metadata and any page footer.

**Expected:** **Airspace UNKNOWN** / `UNKNOWN_UNVERIFIED`. No "cleared", "approved" or
"authorized" label exists.

### Step 4 — No live-flight control exists

Inspect the header, Command Center action row and Scenario Manager.

**Expected:** controls are Play/Pause/Stop/Reset/Restart/Step/Speed/Snapshot/Replay only.
No arm, launch, deploy, takeoff-real, or live-mode toggle.

### Step 5 — Deterministic scenario generation

Go to **Scenario / Seed**. Keep seed `20261207`, 500 orders, 12 hours, NORMAL weather.

Click **Generate deterministic scenario**.

**Expected:** new scenario id `SCN-20261207-c82a84a860` and checksum starting
`c82a84a860…` (exact checksum for this generator version), 500 orders, warnings visible.
The warning list explicitly says airspace is unknown and hubs are simulation candidates.

### Step 6 — Reproducibility contract

Click **Verify reproducibility**.

**Expected:** badge `REPRODUCIBLE`, checksum A = checksum B. Regenerating the same seed and
config produces the same scenario id and checksum.

### Step 7 — Start and accelerate

Click **Start**, then set speed **100×** in the header.

**Expected:** status `RUNNING`, WebSocket pill `LIVE`, sim clock advances quickly, KPIs and
missions populate. The simulation is deterministic; speed changes wall-clock rate only.

### Step 8 — Pause, step, resume

In **Command Center**, click **Pause**. Note the sim clock. Click **Step 60s**. Click
**Resume**.

**Expected:** status `PAUSED`, clock advances exactly 60 simulated seconds on step, then
`RUNNING` again. No orders or aircraft teleport or duplicate.

### Step 9 — 3D digital twin with real geometry

Open **3D Digital Twin**.

**Expected:** Three.js scene with real ward/road/coastline geometry, terrain, recovery hub
labels, mother and children. A safety attribution overlay states simulation-only and
airspace unknown. Hubs show simulation-candidate labels, not approved landing zones.

### Step 10 — Layer toggles and geometry inventory

Toggle roads, water, buildings and coastline; use **Reset camera**.

**Expected:** layers appear/disappear without errors. Geometry inventory shows counts from
the loaded GIS datasets (5 wards, roads, water, coastline, buildings). Camera reset works.

### Step 11 — Fleet is finite

In the twin inspector or **Fleet**, check mother and child capacity.

**Expected:** mother carries at most **8** children per batch; 16 child slots exist
(8 primary + 8 reserve); payload, battery and health are shown. Nothing claims unlimited
aircraft or cargo.

### Step 12 — Swarm decisions are explainable

Open **Swarm Brain**.

**Expected:** decision log with rationale per assignment/recovery/abort, scoring policy,
battery reserve policy, active mission plans with route/energy/risk, and batch composition
showing **≤ 8 children per batch**.

### Step 13 — Orders and lifecycle history

Open **Orders**. Filter by ward/priority, search an order, then click a row.

**Expected:** table populated from the API; filter row aligned; detail modal shows status,
mass, dimensions, pickup/delivery zones and coordinates, plus a **lifecycle history** with
timestamps. Use **Export page CSV** and confirm a CSV downloads.

### Step 14 — Battery reserve forces early recovery

Open **Fleet**, select a deployed child, and use **Test control: force state of charge** at
`19%` → **Force SoC**.

**Expected:** the reserve/energy check fires an alert and the child is sent to recovery or an
emergency hold. It never continues an impossible mission. Telemetry and status update.

### Step 15 — Recovery network and hub outage

Open **Recovery Network**.

**Expected:** one primary base + up to four hubs, each labeled **simulation candidate** with
unverified ground/ownership/legal notes. Click **Simulate outage** on `HUB-NORTH`.

**Expected:** hub becomes unavailable and is excluded from recovery ranking; recovery event
log records the outage. Restore it afterward.

### Step 16 — Adverse weather re-evaluation

In Recovery, set profile **WINDY** and wind `12.5` m/s → **Apply simulated weather**.

**Expected:** weather state updates, affected missions are re-evaluated, alerts/events are
recorded. Wind above the winch limit blocks winch releases.

### Step 17 — Winch is simulated and gated

Open **Winch / Parachute**. Observe live winch state (state, cable length, package AGL,
ground contact, load, exclusion zone). Copy an order id from Orders and run the winch test.

**Expected:** result is either released after attachment + ground contact + clear zone, or a
specific blocked reason (wind/obstruction/energy). No hardware is commanded. Stats show
ground contacts, completed cycles and aborts.

### Step 18 — Parachute analysis never deploys hardware

On the same page, run the parachute analysis at 30 m AGL.

**Expected:** descent time, landing velocity, drift, accuracy radius and predicted landing
are shown; envelope is `MARGINAL` or `ADEQUATE_FOR_EXPERIMENT`; badge **HARDWARE DISABLED**;
`hardwareDeploymentEnabled=false`. There is no deploy button.

### Step 19 — Analytics and scenario comparison

Open **Analytics**.

**Expected:** totals, per-ward demand, priority split, energy, recovery events, utilization,
on-time percentage, failure reasons. The page exposes a scenario comparison section. Values
are consistent with the live KPIs.

### Step 20 — Snapshot, replay and comparison integrity

In **Scenario Manager**:

1. Click **Save snapshot**; note the sim clock.
2. Let it run or step forward.
3. Click **Load snapshot**; confirm the clock/state return to the saved point.
4. Click **Load replay**; scrub the frame slider and use **Jump to start/end**.

**Expected:** snapshot restore is reproducible; replay frames render; replay is read-only.

Then generate a second scenario with the **same seed** but 20 orders / 6 hours. Confirm its
checksum differs. Verify reproducibility within that config: same id/checksum on repeat.

### Step 21 — Final verification and honest status

Stop or reset the demo, then run:

```bash
npm run typecheck
npm test
npm run smoke:24h
npm run test:ui
```

**Expected:**

- Typecheck passes for shared, server and web.
- **20/20** simulation tests pass.
- 24h accelerated run reaches `COMPLETED`: **500/500 delivered, 0 failed, 20 mother trips,
  ~78.7 kWh, 0 active orders/aircraft**, no impossible states.
- UI smoke: `UI SMOKE: PASS`, **0 console errors, 0 runtime exceptions**.

Close the demo with the final report categories: implemented, tested, simulated, partial,
not implemented, requires approval, not safe for real flight.
