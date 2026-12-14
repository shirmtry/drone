import test from 'node:test';
import assert from 'node:assert/strict';
import { generateScenario } from '../sim/scenario.ts';
import { SimulationEngine } from '../sim/engine.ts';
import { getGeoWorld } from '../sim/geo.ts';
import { simulateParachute } from '../sim/parachute.ts';
import { AIRSPACE_DISCLAIMER, CHILD_DRONE_IDS, PRIMARY_BASE } from '@qn/shared';

const world = getGeoWorld();
const SEED = 20261207;

function makeEngine(overrides: Record<string, unknown> = {}) {
  const bundle = generateScenario(
    {
      seed: SEED,
      orderCount: 120,
      durationHours: 12,
      startTime: '2026-12-07T08:00:00+07:00',
      weatherProfile: 'NORMAL',
      ...overrides,
    },
    world
  );
  const engine = new SimulationEngine(bundle, world);
  return { bundle, engine };
}

function run(engine: SimulationEngine, seconds: number, step = 10): void {
  let elapsed = 0;
  while (elapsed < seconds) {
    const dt = Math.min(step, seconds - elapsed);
    engine.tick(dt);
    elapsed += dt;
  }
}

function runUntil(engine: SimulationEngine, predicate: () => boolean, maxSeconds = 2400): boolean {
  let elapsed = 0;
  while (elapsed < maxSeconds) {
    engine.tick(10);
    elapsed += 10;
    if (predicate()) return true;
  }
  return predicate();
}

function boot(overrides: Record<string, unknown> = {}) {
  const { bundle, engine } = makeEngine(overrides);
  engine.start();
  runUntil(engine, () => engine.getState().children.some((c) => c.status === 'DEPLOYED'), 1800);
  return { bundle, engine };
}

function firstReadyOrder(engine: SimulationEngine) {
  return engine.getOrders().find((o) => o.status === 'READY_FOR_ASSIGNMENT' && !o.assignedDroneId);
}

test('TEST 01 — 500 synthetic orders, seed 20261207, valid coordinates', () => {
  const bundle = generateScenario({ seed: SEED, orderCount: 500, durationHours: 12 }, world);
  assert.equal(bundle.orders.length, 500);
  assert.match(bundle.checksum, /^[a-f0-9]{64}$/);
  assert.equal(new Set(bundle.orders.map((o) => o.orderId)).size, 500);
  for (const o of bundle.orders) {
    const p = world.validateCoordinate(o.pickupLat, o.pickupLon);
    const d = world.validateCoordinate(o.deliveryLat, o.deliveryLon);
    assert.equal(p.ok, true, `pickup ${o.orderId}: ${p.reason}`);
    assert.equal(d.ok, true, `delivery ${o.orderId}: ${d.reason}`);
    assert.ok(o.packageWeightKg > 0 && o.packageWeightKg <= 4);
    assert.equal(o.deliveryMethod, 'WINCH');
    assert.match(o.orderId, /^ORD-20261207-/);
  }
});

test('TEST 02 — reset/regenerate same seed is bit-for-bit reproducible', () => {
  const a = generateScenario({ seed: SEED, orderCount: 300, durationHours: 12 }, world);
  const b = generateScenario({ seed: SEED, orderCount: 300, durationHours: 12 }, world);
  assert.equal(a.checksum, b.checksum);
  assert.equal(a.scenarioId, b.scenarioId);
  assert.deepEqual(
    a.orders.map((o) => [o.orderId, o.pickupLat, o.pickupLon, o.deliveryLat, o.deliveryLon, o.packageWeightKg]),
    b.orders.map((o) => [o.orderId, o.pickupLat, o.pickupLon, o.deliveryLat, o.deliveryLon, o.packageWeightKg])
  );

  const engine = new SimulationEngine(a, world);
  engine.start();
  run(engine, 120);
  engine.reset();
  assert.equal(engine.simTimeSec, 0);
  assert.equal(engine.getOrders().filter((o) => o.status !== 'NEW').length, 0);
});

test('TEST 03 — changing seed produces a reproducibly different scenario', () => {
  const a = generateScenario({ seed: SEED, orderCount: 200, durationHours: 12 }, world);
  const b = generateScenario({ seed: SEED + 1, orderCount: 200, durationHours: 12 }, world);
  assert.notEqual(a.checksum, b.checksum);
  assert.notEqual(a.orders[0].deliveryLat, b.orders[0].deliveryLat);
  const b2 = generateScenario({ seed: SEED + 1, orderCount: 200, durationHours: 12 }, world);
  assert.equal(b.checksum, b2.checksum);
});

test('TEST 04 — mother capacity is physically limited to 8 children', () => {
  const { bundle, engine } = makeEngine({ motherCapacity: 99, orderCount: 60 });
  assert.equal(bundle.config.motherCapacity, 8);
  engine.start();
  run(engine, 80);
  const state = engine.getState();
  assert.ok(state.mother.capacity <= 8);
  assert.ok(state.mother.carriedChildIds.length <= 8);
  assert.ok(state.batches.every((b) => b.childIds.length <= 8));
  assert.ok(state.batches[0].childIds.length === 8);
});

test('TEST 05 — a drone cannot hold two incompatible missions', () => {
  const { engine } = boot();
  const child = engine.getState().children.find((c) => c.status === 'DEPLOYED');
  assert.ok(child);
  const orders = engine.getOrders().filter((o) => o.status === 'READY_FOR_ASSIGNMENT');
  assert.ok(orders.length >= 2);
  const first = engine.assignForTest(child!.id, orders[0].orderId);
  assert.equal(first.ok, true);
  const second = engine.assignForTest(child!.id, orders[1].orderId);
  assert.equal(second.ok, false);
  assert.match(second.reason ?? '', /already has an active mission/);
});

test('TEST 06 — overweight package assignment is rejected', () => {
  const { engine } = boot();
  const child = engine.getState().children.find((c) => c.status === 'DEPLOYED');
  assert.ok(child);
  const order = firstReadyOrder(engine);
  assert.ok(order);
  order!.packageWeightKg = 99;
  const result = engine.assignForTest(child!.id, order!.orderId);
  assert.equal(result.ok, false);
  assert.match(result.reason ?? '', /payload capacity/);
  assert.equal(engine.getChild(child!.id)!.payloadKg, 0);
});

test('TEST 07 — 8 simultaneous child missions keep independent states', () => {
  const { engine } = boot({ orderCount: 200 });
  // The swarm brain assigns automatically after deployment; wait until all
  // eight fielded children hold an active mission.
  const gotEight = runUntil(
    engine,
    () => engine.getState().children.filter((c) => c.missionId).length >= 8,
    1800
  );
  assert.equal(gotEight, true);
  const children = engine.getState().children.filter((c) => c.missionId);
  assert.ok(children.length >= 8);
  const missionIds = children.map((c) => c.missionId).filter(Boolean) as string[];
  assert.equal(new Set(missionIds).size, missionIds.length);
  run(engine, 30);
  const state = engine.getState();
  const positions = state.children
    .filter((c) => c.missionId)
    .map((c) => `${c.position.lat.toFixed(4)},${c.position.lon.toFixed(4)}`);
  assert.ok(new Set(positions).size > 1);
});

test('TEST 08 — battery reserve warning triggers return/recovery evaluation', () => {
  const { engine } = boot();
  const child = engine.getState().children.find((c) => c.status === 'DEPLOYED');
  const order = firstReadyOrder(engine);
  assert.ok(child && order);
  assert.equal(engine.assignForTest(child!.id, order!.orderId).ok, true);
  // 20% SoC equals the configured child reserve; any recovery energy now
  // breaches the reserve margin and must trigger an early return.
  engine.forceBattery(child!.id, 20);
  run(engine, 8);
  const state = engine.getState();
  const updated = state.children.find((c) => c.id === child!.id)!;
  const alertCodes = state.alerts.map((a) => a.code);
  assert.ok(
    alertCodes.includes('ENERGY_RESERVE') || alertCodes.includes('NO_RECOVERY_OPTION'),
    `expected energy/recovery alert, got ${alertCodes.join(',')}`
  );
  assert.ok(['RETURNING', 'EMERGENCY', 'RECOVERING', 'CHARGING'].includes(updated.status));
});

test('TEST 09 — primary base unavailable forces evaluation of verified candidate hubs', () => {
  const { engine } = boot();
  engine.setHubAvailable(PRIMARY_BASE.id, false);
  const child = engine.getState().children.find((c) => c.status === 'DEPLOYED');
  const order = firstReadyOrder(engine);
  assert.ok(child && order);
  engine.assignForTest(child!.id, order!.orderId);
  engine.forceBattery(child!.id, 35);
  run(engine, 10);
  const updated = engine.getChild(child!.id)!;
  assert.ok(
    updated.status === 'EMERGENCY' || updated.currentHubId !== PRIMARY_BASE.id,
    `recovery must not target unavailable base (status=${updated.status}, hub=${updated.currentHubId})`
  );
});

test('TEST 10 — North hub outage is excluded from recovery ranking', () => {
  const { engine } = boot();
  engine.setHubAvailable('HUB-NORTH', false);
  const child = engine.getState().children.find((c) => c.status === 'DEPLOYED')!;
  const options = engine.recoveryOptionsForTest(child.id);
  assert.ok(options.length > 0);
  assert.equal(options.some((o) => o.hubId === 'HUB-NORTH'), false);
  const order = firstReadyOrder(engine);
  engine.assignForTest(child.id, order!.orderId);
  engine.forceBattery(child.id, 35);
  run(engine, 10);
  const updated = engine.getChild(child.id)!;
  assert.notEqual(updated.currentHubId, 'HUB-NORTH');
});

test('TEST 11 — communication loss enters safe state and raises an alert', () => {
  const { engine } = boot();
  engine.applyIncident({ type: 'COMM_LOSS', targetId: 'UAV-01', durationSec: 120, note: 'test' });
  run(engine, 2);
  const child = engine.getChild('UAV-01')!;
  assert.equal(child.status, 'COMM_LOSS');
  assert.ok(engine.getState().alerts.some((a) => a.code === 'COMM_LOSS'));
  assert.ok(child.commQualityPct < 10);
});

test('TEST 12 — adverse weather re-evaluates affected missions', () => {
  const { engine } = boot();
  engine.setWeather('WINDY', 14);
  run(engine, 8);
  const state = engine.getState();
  assert.ok(state.alerts.some((a) => a.code === 'WIND_LIMIT'));
  const airborne = state.children.filter((c) =>
    ['TO_PICKUP', 'TO_DELIVERY', 'DELIVERING', 'RETURNING', 'RECOVERING'].includes(c.status)
  );
  assert.ok(airborne.length > 0);
});

test('TEST 13 — obstructed delivery point prevents cargo release', () => {
  const { engine } = boot();
  const child = engine.getState().children.find((c) => c.status === 'DEPLOYED');
  const order = firstReadyOrder(engine);
  assert.ok(child && order);
  engine.assignForTest(child!.id, order!.orderId);
  engine.obstructDelivery(order!.orderId, 600);
  const result = engine.simulateWinchForTest(order!.orderId);
  assert.equal(result.released, false);
  assert.match(result.reason, /obstructed/i);
  run(engine, 60);
  assert.notEqual(engine.getOrder(order!.orderId)!.status, 'DELIVERED');
  assert.ok(engine.getState().alerts.some((a) => a.code === 'EXCLUSION_ZONE_OBSTRUCTED'));
});

test('TEST 14 — winch lowers, confirms ground contact, releases and retracts', () => {
  const { engine } = boot({ orderCount: 200 });
  run(engine, 1200);
  const state = engine.getState();
  const delivered = state.children.find((c) => c.deliveredCount > 0);
  assert.ok(delivered, 'expected at least one delivery');
  const events = state.events.map((e) => e.type);
  assert.ok(events.includes('WINCH_GROUND_CONTACT'));
  assert.ok(events.includes('WINCH_COMPLETE'));
  const deliveredOrder = engine.getOrders().find((o) => o.status === 'DELIVERED');
  assert.ok(deliveredOrder);
  assert.ok(deliveredOrder!.history.some((h) => h.status === 'DELIVERED'));
});

test('TEST 15 — 30 m AGL experimental parachute analysis never enables hardware', () => {
  const result = simulateParachute({
    mode: 'CARGO',
    triggerAltitudeAglM: 30,
    windSpeedMps: 5,
    windDirectionDeg: 90,
    packageMassKg: 4,
    canopyAreaM2: 6.5,
    dragCoefficient: 1.15,
    localGroundElevM: 8,
    originLat: 13.7744,
    originLon: 109.2285,
  });
  assert.equal(result.hardwareDeploymentEnabled, false);
  assert.equal(result.triggerAltitudeAglM, 30);
  assert.ok(result.descentTimeSec > 0);
  assert.ok(result.horizontalDriftM > 0);
  assert.ok(['ADEQUATE_FOR_EXPERIMENT', 'MARGINAL', 'INADEQUATE'].includes(result.deploymentEnvelope));
  assert.ok(result.warnings.some((w) => w.includes('simulation-only')));
});

test('TEST 16 — mother cannot reload until landing and loading conditions are confirmed', () => {
  const { engine } = boot();
  runUntil(
    engine,
    () => ['AT_BASE', 'CHARGING', 'LANDED'].includes(engine.getState().mother.status),
    1800
  );
  const mother = engine.getState().mother;
  assert.ok(['AT_BASE', 'CHARGING', 'LANDED'].includes(mother.status));
  assert.equal(mother.currentBatchId, null);
  const before = engine.getState().batches.length;
  run(engine, 60);
  const after = engine.getState().batches.filter((b) => b.status === 'LOADING').length;
  assert.equal(after, 0);
  assert.ok(engine.getState().batches.length >= before);
});

test('TEST 17 — 24-hour accelerated run has no impossible states', () => {
  const { engine } = makeEngine({ orderCount: 120, durationHours: 12 });
  engine.start();
  let elapsed = 0;
  while (elapsed < 24 * 3600) {
    engine.tick(10);
    elapsed += 10;
  }
  const state = engine.getState();
  assert.ok(state.simTimeSec >= 24 * 3600 - 10);
  const validChild = new Set([
    'AVAILABLE', 'LOADED', 'STAGING', 'DEPLOYED', 'ASSIGNED', 'TO_PICKUP', 'PICKUP_CONFIRMED',
    'TO_DELIVERY', 'DELIVERING', 'DELIVERED', 'RETURNING', 'RECOVERING', 'CHARGING', 'MAINTENANCE',
    'EMERGENCY', 'OFFLINE', 'DOCKED', 'READY_FOR_MISSION', 'COMM_LOSS',
  ]);
  for (const c of state.children) {
    assert.ok(validChild.has(c.status), `invalid status ${c.status}`);
    assert.ok(c.battery.socPct >= 0 && c.battery.socPct <= 100);
    assert.ok(c.battery.remainingWh >= 0 && c.battery.remainingWh <= c.battery.capacityWh + 0.01);
    assert.ok(c.position.altAglM >= 0);
    assert.ok(world.inBounds(c.position.lat, c.position.lon));
  }
  assert.equal(new Set(state.children.map((c) => c.id)).size, state.children.length);
  assert.ok(state.kpis.totalEnergyWh >= 0);
  const terminal = state.kpis.ordersCompleted + state.kpis.ordersFailed;
  assert.ok(terminal >= 110, `expected most orders terminal, got ${terminal}`);
});

test('TEST 18 — snapshot save/restore is reproducible', () => {
  const { engine } = boot();
  run(engine, 240);
  const snapshot = engine.snapshot();
  const t = engine.simTimeSec;
  const statuses = engine.getOrders().map((o) => `${o.orderId}:${o.status}`).join('|');
  run(engine, 180);
  assert.ok(engine.simTimeSec > t);
  engine.restore(snapshot);
  assert.equal(engine.simTimeSec, t);
  assert.equal(engine.getOrders().map((o) => `${o.orderId}:${o.status}`).join('|'), statuses);
  run(engine, 20);
  assert.equal(engine.simTimeSec, t + 20);
});

test('TEST 19 — all simulated positions use valid WGS84 coordinates in bounds', () => {
  const { engine } = boot();
  run(engine, 120);
  const state = engine.getState();
  assert.ok(world.inBounds(state.mother.position.lat, state.mother.position.lon));
  for (const c of state.children) {
    assert.ok(world.inBounds(c.position.lat, c.position.lon));
    assert.ok(Number.isFinite(c.position.altAglM));
  }
  for (const h of state.hubs) {
    assert.ok(world.inBounds(h.lat, h.lon));
  }
  for (const o of engine.getOrders().slice(0, 100)) {
    assert.ok(world.inBounds(o.pickupLat, o.pickupLon));
    assert.ok(world.inBounds(o.deliveryLat, o.deliveryLon));
  }
});

test('TEST 20 — unknown/unverified airspace is never treated as legally cleared', () => {
  assert.equal(AIRSPACE_DISCLAIMER.status, 'UNKNOWN_UNVERIFIED');
  assert.equal(AIRSPACE_DISCLAIMER.legalClearance, false);
  const { engine } = boot();
  const state = engine.getState();
  assert.equal(state.airspace.status, 'UNKNOWN_UNVERIFIED');
  assert.equal(state.airspace.legalClearance, false);
  assert.equal(state.safety.simulationMode, true);
  assert.equal(state.safety.liveFlightMode, false);
  const mission = engine.getMissions()[0];
  assert.ok(mission);
  assert.equal(mission!.route?.legalStatus, 'SIMULATION_ONLY_AIRSPACE_UNVERIFIED');
  assert.deepEqual(CHILD_DRONE_IDS.length, 8);
});
