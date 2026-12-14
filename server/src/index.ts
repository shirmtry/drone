import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import swaggerUi from 'swagger-ui-express';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import {
  APP_VERSION,
  AIRSPACE_DISCLAIMER,
  GENERATOR_VERSION,
  PRIMARY_BASE,
  RECOVERY_HUB_CANDIDATES,
  SCENARIO_VERSION,
  SIMULATION_MODE,
  type ScenarioConfig,
} from '@qn/shared';
import { GEO_DIR, HOST, PORT, SIM, WEB_DIST } from './config.ts';
import { Db } from './db.ts';
import { getGeoWorld } from './sim/geo.ts';
import { generateScenario, scenarioSummary, type ScenarioBundle } from './sim/scenario.ts';
import { SimulationEngine, type EngineSnapshot } from './sim/engine.ts';
import { simulateParachute } from './sim/parachute.ts';
import { openApiSpec } from './openapi.ts';

const db = new Db();
const world = getGeoWorld();
const engines = new Map<string, SimulationEngine>();
const lastSync = new Map<string, number>();
const lastOrderSync = new Map<string, number>();
const lastSnapshot = new Map<string, number>();
let activeScenarioId: string | null = null;

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

app.use(cors({ origin: true, credentials: false }));
app.use(express.json({ limit: '8mb' }));
app.use(express.urlencoded({ extended: false }));

// Hard safety gate: the API can never enter live-flight mode.
app.use((req, res, next) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const header = String(req.headers['x-simulation-mode'] ?? '').toLowerCase();
  const liveHeader = String(req.headers['x-live-flight-mode'] ?? '').toLowerCase();
  if (body.liveFlightMode === true || liveHeader === 'true' || header === 'false') {
    res.status(403).json({
      error: 'LIVE_FLIGHT_MODE is permanently disabled in this release.',
      safety: 'Digital simulation only. No real aircraft command channel exists.',
    });
    return;
  }
  next();
});

function getEngineOrNull(id?: string | null): SimulationEngine | null {
  const sid = id ?? activeScenarioId;
  if (!sid) return null;
  const cached = engines.get(sid);
  if (cached) return cached;
  const bundle = db.getScenarioBundle(sid);
  if (!bundle) return null;
  const engine = new SimulationEngine(bundle, world);
  engines.set(sid, engine);
  activeScenarioId = sid;
  return engine;
}

function requireEngine(req: express.Request, res: express.Response): SimulationEngine | null {
  const engine = getEngineOrNull(req.params.id ?? (req.query.scenarioId as string | undefined) ?? null);
  if (!engine) {
    res.status(404).json({
      error: 'Scenario not found. Generate a scenario first.',
      hint: 'POST /api/scenarios with { "seed": 20261207, "orderCount": 500 }',
    });
    return null;
  }
  return engine;
}

function syncEngine(engine: SimulationEngine, full = false): void {
  try {
    db.updateScenarioState(engine.scenarioId, engine.status, engine.simTimeSec);
    db.insertEvents(engine.scenarioId, engine.events.slice(-300));
    db.insertAlerts(engine.scenarioId, engine.alerts.slice(-100));
    if (full) {
      db.syncOrders(engine.scenarioId, engine.getOrders());
      const samples = engine.getState().children.flatMap((c) => {
        const history = engine.getTelemetry(c.id).slice(-1);
        return history.map((s) => ({
          droneId: c.id,
          simTimeSec: s.simTimeSec,
          lat: s.lat,
          lon: s.lon,
          altAglM: s.altAglM,
          socPct: s.socPct,
          speedMps: s.speedMps,
          status: s.status,
          remainingWh: s.remainingWh,
        }));
      });
      db.insertTelemetry(engine.scenarioId, samples);
    }
  } catch (error) {
    console.error('[db-sync]', error);
  }
}

// ---------------------------------------------------------------------------
// Simulation loop: one authoritative state per scenario.
// ---------------------------------------------------------------------------

setInterval(() => {
  const now = Date.now();
  for (const engine of engines.values()) {
    if (engine.status === 'RUNNING') {
      engine.tick(engine.speed * (SIM.wallIntervalMs / 1000));
      engine.maybeComplete();
    }
    const last = lastSync.get(engine.scenarioId) ?? 0;
    if (now - last > 4000) {
      lastSync.set(engine.scenarioId, now);
      syncEngine(engine, false);
    }
    const lastOrders = lastOrderSync.get(engine.scenarioId) ?? 0;
    if (now - lastOrders > 15000) {
      lastOrderSync.set(engine.scenarioId, now);
      syncEngine(engine, true);
    }
    const lastSnap = lastSnapshot.get(engine.scenarioId) ?? 0;
    if (now - lastSnap > 120000) {
      lastSnapshot.set(engine.scenarioId, now);
      try {
        db.saveSnapshot(engine.scenarioId, engine.simTimeSec, engine.snapshot());
      } catch (error) {
        console.error('[snapshot]', error);
      }
    }
  }
}, SIM.wallIntervalMs);

// ---------------------------------------------------------------------------
// WebSocket broadcast
// ---------------------------------------------------------------------------

const subscriptions = new Map<WebSocket, string>();

wss.on('connection', (socket, req) => {
  const url = new URL(req.url ?? '/ws', `http://${req.headers.host ?? 'localhost'}`);
  const requested = url.searchParams.get('scenarioId') ?? activeScenarioId;
  if (requested) {
    subscriptions.set(socket, requested);
    const engine = getEngineOrNull(requested);
    if (engine) {
      socket.send(JSON.stringify({ type: 'hello', scenarioId: requested, data: engine.getState() }));
    }
  }
  socket.on('message', (raw) => {
    try {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'subscribe' && typeof msg.scenarioId === 'string') {
        subscriptions.set(socket, msg.scenarioId);
        activeScenarioId = msg.scenarioId;
        const engine = getEngineOrNull(msg.scenarioId);
        if (engine) socket.send(JSON.stringify({ type: 'hello', scenarioId: msg.scenarioId, data: engine.getState() }));
      } else if (msg.type === 'ping') {
        socket.send(JSON.stringify({ type: 'pong', at: new Date().toISOString() }));
      }
    } catch {
      socket.send(JSON.stringify({ type: 'error', error: 'Invalid WebSocket message' }));
    }
  });
  socket.on('close', () => subscriptions.delete(socket));
});

setInterval(() => {
  const cache = new Map<string, string>();
  for (const client of wss.clients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    const sid = subscriptions.get(client) ?? activeScenarioId;
    if (!sid) continue;
    const engine = engines.get(sid);
    if (!engine) continue;
    let payload = cache.get(sid);
    if (!payload) {
      payload = JSON.stringify({ type: 'state', scenarioId: sid, data: engine.getState() });
      cache.set(sid, payload);
    }
    client.send(payload);
  }
}, SIM.broadcastMs);

// ---------------------------------------------------------------------------
// Validation schemas
// ---------------------------------------------------------------------------

const scenarioSchema = z.object({
  seed: z.coerce.number().int().min(1).max(2_147_483_647).default(20261207),
  orderCount: z.coerce.number().int().min(1).max(5000).default(500),
  durationHours: z.coerce.number().min(1).max(48).default(12),
  startTime: z.string().optional(),
  demandLevel: z.enum(['LOW', 'MEDIUM', 'HIGH']).default('MEDIUM'),
  weatherProfile: z.enum(['NORMAL', 'WINDY', 'RAIN', 'HEATWAVE']).default('NORMAL'),
  fleetSize: z.coerce.number().int().min(1).max(8).default(8),
  motherCapacity: z.coerce.number().int().min(1).max(8).default(8),
  emergencyHubs: z.coerce.number().int().min(0).max(4).default(4),
  simulationSpeed: z.coerce.number().min(1).max(100).default(1),
  reservePct: z.coerce.number().min(10).max(40).default(20),
  childPayloadKg: z.coerce.number().min(0.5).max(6).default(4),
  reserveChildCount: z.coerce.number().int().min(0).max(8).default(8),
});

const incidentSchema = z.object({
  type: z.enum(['COMM_LOSS', 'HUB_OUTAGE', 'WIND_GUST', 'PERSON_INTRUSION', 'BATTERY_DEGRADATION', 'URGENT_ORDER']),
  targetId: z.string().nullable().optional(),
  durationSec: z.coerce.number().int().min(10).max(7200).default(180),
});

const parachuteSchema = z.object({
  mode: z.enum(['CARGO', 'EMERGENCY_DRONE']).default('CARGO'),
  triggerAltitudeAglM: z.coerce.number().min(5).max(300).default(30),
  windSpeedMps: z.coerce.number().min(0).max(30).default(5),
  windDirectionDeg: z.coerce.number().min(0).max(360).default(90),
  packageMassKg: z.coerce.number().min(0.5).max(80).default(4),
  canopyAreaM2: z.coerce.number().min(0.5).max(100).optional(),
  dragCoefficient: z.coerce.number().min(0.4).max(2).optional(),
  localGroundElevM: z.coerce.number().min(-10).max(1500).optional(),
  originLat: z.coerce.number().optional(),
  originLon: z.coerce.number().optional(),
});

function parseOr400<T>(schema: z.ZodType<T>, body: unknown, res: express.Response): T | null {
  const result = schema.safeParse(body);
  if (!result.success) {
    res.status(400).json({ error: 'Invalid request', details: result.error.flatten() });
    return null;
  }
  return result.data;
}

// ---------------------------------------------------------------------------
// Scenario endpoints
// ---------------------------------------------------------------------------

app.post('/api/scenarios', (req, res) => {
  const config = parseOr400(scenarioSchema, req.body ?? {}, res);
  if (!config) return;
  try {
    const bundle = generateScenario(config, world);
    db.saveScenario(bundle);
    const engine = new SimulationEngine(bundle, world);
    engines.set(bundle.scenarioId, engine);
    activeScenarioId = bundle.scenarioId;
    const summary = scenarioSummary(bundle);
    res.status(201).json({
      scenario: summary,
      orderCount: bundle.orders.length,
      ordersSample: bundle.orders.slice(0, 25),
      warnings: bundle.warnings,
      checksum: bundle.checksum,
      reproducibility: {
        sameSeedSameConfigProducesSameChecksum: true,
        generatorVersion: GENERATOR_VERSION,
        scenarioVersion: SCENARIO_VERSION,
      },
    });
  } catch (error) {
    res.status(500).json({ error: 'Scenario generation failed', details: String(error) });
  }
});

app.get('/api/scenarios', (_req, res) => {
  const rows = db.listScenarios().map((s) => {
    const engine = engines.get(s.id);
    return {
      ...s,
      active: s.id === activeScenarioId,
      liveStatus: engine?.status ?? s.status,
      liveSimTimeSec: engine?.simTimeSec ?? s.simTimeSec,
    };
  });
  res.json({ scenarios: rows, activeScenarioId });
});

app.get('/api/scenarios/:id', (req, res) => {
  const summary = db.getScenarioSummary(req.params.id);
  if (!summary) {
    res.status(404).json({ error: 'Scenario not found' });
    return;
  }
  const engine = engines.get(req.params.id);
  res.json({
    ...summary,
    status: engine?.status ?? summary.status,
    simTimeSec: engine?.simTimeSec ?? summary.simTimeSec,
    active: req.params.id === activeScenarioId,
  });
});

app.post('/api/scenarios/:id/generate-orders', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  res.json({
    scenarioId: engine.scenarioId,
    checksum: engine.bundle.checksum,
    orderCount: engine.bundle.orders.length,
    orders: engine.getOrders(),
    note: 'Synthetic orders generated deterministically. Not real customer demand.',
  });
});

app.get('/api/scenarios/:id/orders', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  res.json({ orders: engine.getOrders() });
});

function control(fn: (engine: SimulationEngine) => void) {
  return (req: express.Request, res: express.Response) => {
    const engine = requireEngine(req, res);
    if (!engine) return;
    try {
      fn(engine);
      activeScenarioId = engine.scenarioId;
      syncEngine(engine, true);
      res.json({ ok: true, state: engine.getState() });
    } catch (error) {
      res.status(400).json({ error: String(error) });
    }
  };
}

app.post('/api/scenarios/:id/start', control((e) => e.start()));
app.post('/api/scenarios/:id/pause', control((e) => e.pause()));
app.post('/api/scenarios/:id/resume', control((e) => e.resume()));
app.post('/api/scenarios/:id/stop', control((e) => e.stop()));
app.post('/api/scenarios/:id/reset', control((e) => e.reset()));

app.post('/api/scenarios/:id/step', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  const seconds = Math.max(1, Math.min(3600, Number(req.body?.seconds ?? 60)));
  if (engine.status === 'RUNNING') engine.pause();
  engine.stepOnce(seconds);
  syncEngine(engine, true);
  res.json({ ok: true, steppedSeconds: seconds, state: engine.getState() });
});

app.post('/api/scenarios/:id/speed', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  const speed = Number(req.body?.speed);
  if (![1, 2, 5, 10, 25, 100].includes(speed)) {
    res.status(400).json({ error: 'speed must be one of 1,2,5,10,25,100' });
    return;
  }
  engine.setSpeed(speed);
  syncEngine(engine, false);
  res.json({ ok: true, state: engine.getState() });
});

app.get('/api/scenarios/:id/state', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  res.json(engine.getState());
});

app.post('/api/scenarios/:id/save', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  db.saveSnapshot(engine.scenarioId, engine.simTimeSec, engine.snapshot());
  db.audit(engine.scenarioId, 'operator', 'SNAPSHOT_SAVED', `simTime=${engine.simTimeSec}`);
  res.json({ ok: true, simTimeSec: engine.simTimeSec, savedAt: new Date().toISOString() });
});

app.post('/api/scenarios/:id/load', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  const snapshot = db.getLatestSnapshot(engine.scenarioId);
  if (!snapshot) {
    res.status(404).json({ error: 'No snapshot saved for this scenario' });
    return;
  }
  try {
    engine.restore(snapshot.state as EngineSnapshot);
    db.audit(engine.scenarioId, 'operator', 'SNAPSHOT_LOADED', `simTime=${snapshot.simTimeSec}`);
    res.json({ ok: true, restoredSimTimeSec: snapshot.simTimeSec, state: engine.getState() });
  } catch (error) {
    res.status(400).json({ error: String(error) });
  }
});

app.get('/api/scenarios/:id/replay', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  res.json({ scenarioId: engine.scenarioId, frames: engine.getReplay() });
});

app.post('/api/scenarios/compare', (req, res) => {
  const schema = z.object({
    seedA: z.coerce.number().int().min(1),
    seedB: z.coerce.number().int().min(1),
    orderCount: z.coerce.number().int().min(10).max(2000).default(200),
    weatherProfile: z.enum(['NORMAL', 'WINDY', 'RAIN', 'HEATWAVE']).default('NORMAL'),
  });
  const input = parseOr400(schema, req.body ?? {}, res);
  if (!input) return;
  const base: Partial<ScenarioConfig> = {
    orderCount: input.orderCount,
    weatherProfile: input.weatherProfile,
    startTime: '2026-12-07T08:00:00+07:00',
  };
  const a = generateScenario({ ...base, seed: input.seedA }, world);
  const b = generateScenario({ ...base, seed: input.seedB }, world);
  const stats = (bundle: ScenarioBundle) => {
    const weights = bundle.orders.map((o) => o.packageWeightKg);
    const zones = new Map<string, number>();
    for (const o of bundle.orders) zones.set(o.deliveryZone, (zones.get(o.deliveryZone) ?? 0) + 1);
    return {
      checksum: bundle.checksum,
      orderCount: bundle.orders.length,
      avgWeightKg: Math.round((weights.reduce((s, w) => s + w, 0) / Math.max(1, weights.length)) * 100) / 100,
      maxWeightKg: Math.max(...weights),
      zones: [...zones.entries()].map(([zone, count]) => ({ zone, count })),
      firstOrder: bundle.orders[0],
      weather: bundle.weather,
    };
  };
  res.json({
    seedA: input.seedA,
    seedB: input.seedB,
    a: stats(a),
    b: stats(b),
    different: a.checksum !== b.checksum,
    note: 'Comparison is deterministic. Synthetic demand only.',
  });
});

// ---------------------------------------------------------------------------
// Fleet, orders, missions, recovery, telemetry, analytics
// ---------------------------------------------------------------------------

app.get('/api/fleet', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  const state = engine.getState();
  res.json({
    mother: state.mother,
    children: state.children,
    kpis: state.kpis,
    batches: state.batches,
    airspace: state.airspace,
    safety: state.safety,
  });
});

app.get('/api/fleet/mother', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  res.json(engine.getState().mother);
});

app.get('/api/fleet/children', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  res.json({ children: engine.getState().children });
});

app.get('/api/fleet/:droneId', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  const state = engine.getState();
  if (state.mother.id === req.params.droneId) {
    res.json(state.mother);
    return;
  }
  const child = state.children.find((c) => c.id === req.params.droneId);
  if (!child) {
    res.status(404).json({ error: 'Drone not found' });
    return;
  }
  res.json({ ...child, telemetry: engine.getTelemetry(child.id) });
});

app.get('/api/orders', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  const all = engine.getOrders();
  const status = String(req.query.status ?? '').split(',').filter(Boolean);
  const priority = String(req.query.priority ?? '').split(',').filter(Boolean);
  const search = String(req.query.search ?? '').toLowerCase().trim();
  const zone = String(req.query.zone ?? '').trim();
  const sort = String(req.query.sort ?? 'createdAt');
  const dir = String(req.query.dir ?? 'desc') === 'asc' ? 1 : -1;
  const page = Math.max(1, Number(req.query.page ?? 1));
  const pageSize = Math.max(1, Math.min(200, Number(req.query.pageSize ?? 50)));
  let items = all;
  if (status.length) items = items.filter((o) => status.includes(o.status));
  if (priority.length) items = items.filter((o) => priority.includes(o.priority));
  if (zone) items = items.filter((o) => o.deliveryZone === zone || o.pickupZone === zone);
  if (search) {
    items = items.filter((o) =>
      [o.orderId, o.pickupId, o.deliveryId, o.category, o.deliveryZone, o.pickupZone, o.assignedDroneId ?? '']
        .join(' ')
        .toLowerCase()
        .includes(search)
    );
  }
  const sorters: Record<string, (o: (typeof items)[number]) => number | string> = {
    createdAt: (o) => new Date(o.createdAt).getTime(),
    deadline: (o) => new Date(o.deadline).getTime(),
    weight: (o) => o.packageWeightKg,
    status: (o) => o.status,
    priority: (o) => ({ CRITICAL: 0, EXPRESS: 1, STANDARD: 2 })[o.priority] ?? 3,
    orderId: (o) => o.orderId,
  };
  const sorter = sorters[sort] ?? sorters.createdAt;
  items = [...items].sort((a, b) => {
    const av = sorter(a);
    const bv = sorter(b);
    if (av < bv) return -1 * dir;
    if (av > bv) return 1 * dir;
    return 0;
  });
  const total = items.length;
  const statusCounts: Record<string, number> = {};
  for (const o of all) statusCounts[o.status] = (statusCounts[o.status] ?? 0) + 1;
  res.json({
    items: items.slice((page - 1) * pageSize, page * pageSize),
    total,
    page,
    pageSize,
    statusCounts,
    zones: [...new Set(all.map((o) => o.deliveryZone))],
  });
});

app.get('/api/orders/:orderId', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  const order = engine.getOrder(req.params.orderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  const mission = engine.getMissions().find((m) => m.orderIds.includes(order.orderId));
  res.json({ order, mission: mission ?? null });
});

app.get('/api/missions', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  res.json({ missions: engine.getMissions(), decisions: engine.getState().decisions });
});

app.get('/api/recovery-hubs', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  res.json({
    hubs: engine.getState().hubs,
    candidates: RECOVERY_HUB_CANDIDATES,
    primaryBase: PRIMARY_BASE,
    disclaimer:
      'All hubs are SIMULATION CANDIDATES — NOT APPROVED FOR REAL FLIGHT. Coordinates reference real public landmarks but no ground access, ownership, obstacle, power or legal verification has been completed.',
    airspace: AIRSPACE_DISCLAIMER,
  });
});

app.get('/api/telemetry', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  const droneId = String(req.query.droneId ?? '');
  if (droneId) {
    res.json({ droneId, samples: engine.getTelemetry(droneId) });
    return;
  }
  const samples = engine.getState().children.map((c) => ({
    droneId: c.id,
    latest: engine.getTelemetry(c.id).slice(-1)[0] ?? null,
  }));
  res.json({ samples });
});

app.get('/api/analytics', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  res.json({
    ...engine.getAnalytics(),
    safety: engine.getState().safety,
    airspace: engine.getState().airspace,
    note: 'All metrics are simulated. Cost figures are illustrative, not commercial quotes.',
  });
});

app.get('/api/events', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  const state = engine.getState();
  res.json({ events: state.events, alerts: state.alerts, decisions: state.decisions });
});

// ---------------------------------------------------------------------------
// Operator / test controls
// ---------------------------------------------------------------------------

app.post('/api/sim/incidents', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  const input = parseOr400(incidentSchema, req.body ?? {}, res);
  if (!input) return;
  engine.applyIncident({
    type: input.type,
    targetId: input.targetId ?? null,
    durationSec: Number(input.durationSec ?? 180),
    note: 'Operator-injected simulation incident.',
  });
  syncEngine(engine, true);
  res.json({ ok: true, state: engine.getState() });
});

app.post('/api/scenarios/:id/incidents', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  const input = parseOr400(incidentSchema, req.body ?? {}, res);
  if (!input) return;
  engine.applyIncident({
    type: input.type,
    targetId: input.targetId ?? null,
    durationSec: Number(input.durationSec ?? 180),
    note: 'Operator-injected simulation incident.',
  });
  syncEngine(engine, true);
  res.json({ ok: true, state: engine.getState() });
});

app.post('/api/scenarios/:id/obstruct', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  const orderId = String(req.body?.orderId ?? '');
  const durationSec = Math.max(10, Math.min(3600, Number(req.body?.durationSec ?? 300)));
  try {
    engine.obstructDelivery(orderId, durationSec);
    res.json({ ok: true, orderId, durationSec, note: 'No cargo release will be permitted while obstructed.' });
  } catch (error) {
    res.status(400).json({ error: String(error) });
  }
});

app.post('/api/scenarios/:id/hubs/:hubId/availability', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  try {
    engine.setHubAvailable(req.params.hubId, Boolean(req.body?.available));
    syncEngine(engine, true);
    res.json({ ok: true, state: engine.getState() });
  } catch (error) {
    res.status(400).json({ error: String(error) });
  }
});

app.post('/api/scenarios/:id/weather', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  const profile = String(req.body?.profile ?? 'NORMAL') as ScenarioConfig['weatherProfile'];
  const wind = Math.max(0, Math.min(25, Number(req.body?.windSpeedMps ?? 5)));
  engine.setWeather(profile, wind);
  syncEngine(engine, true);
  res.json({ ok: true, state: engine.getState() });
});

app.post('/api/scenarios/:id/battery', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  try {
    engine.forceBattery(String(req.body?.droneId), Number(req.body?.socPct));
    syncEngine(engine, true);
    res.json({ ok: true, state: engine.getState() });
  } catch (error) {
    res.status(400).json({ error: String(error) });
  }
});

app.post('/api/scenarios/:id/winch-test', (req, res) => {
  const engine = requireEngine(req, res);
  if (!engine) return;
  try {
    const result = engine.simulateWinchForTest(String(req.body?.orderId));
    res.json(result);
  } catch (error) {
    res.status(400).json({ error: String(error) });
  }
});

app.post('/api/parachute/simulate', (req, res) => {
  const input = parseOr400(parachuteSchema, req.body ?? {}, res);
  if (!input) return;
  res.json(
    simulateParachute({
      ...input,
      mode: input.mode ?? 'CARGO',
      triggerAltitudeAglM: Number(input.triggerAltitudeAglM ?? 30),
      windSpeedMps: Number(input.windSpeedMps ?? 5),
      windDirectionDeg: Number(input.windDirectionDeg ?? 90),
      packageMassKg: Number(input.packageMassKg ?? 4),
    })
  );
});

// ---------------------------------------------------------------------------
// Geo, safety, health, docs
// ---------------------------------------------------------------------------

app.get('/api/geo/layers', (_req, res) => {
  res.json({
    manifest: world.manifest,
    bounds: {
      minLat: 13.6,
      maxLat: 13.95,
      minLon: 109.05,
      maxLon: 109.35,
    },
    wards: world.wards.map((w) => ({
      id: w.id,
      name: w.name,
      nameEn: w.nameEn,
      centroid: w.centroid,
      vertices: w.rings[0].length,
    })),
    counts: {
      wards: world.wards.length,
      roads: world.roads.length,
      buildings: world.buildings.length,
      waterBodies: world.waterRings.length,
      terrainSamples: world.terrain.n * world.terrain.m,
    },
    layers: {
      wards: '/geo/wards.geojson',
      roads: '/geo/roads.geojson',
      water: '/geo/water.geojson',
      coastline: '/geo/coastline.geojson',
      buildings: '/geo/buildings.geojson',
      terrain: '/geo/terrain.json',
    },
    airspace: AIRSPACE_DISCLAIMER,
    attribution: '© OpenStreetMap contributors (ODbL 1.0). Terrain: Open-Elevation public API.',
  });
});

app.get('/api/safety', (_req, res) => {
  res.json({
    appVersion: APP_VERSION,
    simulationMode: SIMULATION_MODE,
    liveFlightMode: false,
    airspace: AIRSPACE_DISCLAIMER,
    gate: [
      { item: 'Verified aircraft engineering specifications', status: 'NOT_SATISFIED', note: 'All performance values are labeled simulation assumptions.' },
      { item: 'Structural and aerodynamic validation', status: 'NOT_SATISFIED' },
      { item: 'Flight controller validation', status: 'NOT_SATISFIED' },
      { item: 'Independent battery and power-system validation', status: 'NOT_SATISFIED' },
      { item: 'Verified payload and centre-of-gravity limits', status: 'NOT_SATISFIED' },
      { item: 'Tested communication-loss behavior', status: 'SIMULATED_ONLY' },
      { item: 'Verified geofencing and airspace authorization', status: 'UNKNOWN_UNVERIFIED' },
      { item: 'Approved operating procedures', status: 'NOT_SATISFIED' },
      { item: 'Tested delivery equipment', status: 'SIMULATED_ONLY' },
      { item: 'Validated emergency recovery facilities', status: 'SIMULATION_CANDIDATES_ONLY' },
      { item: 'Authorized operators', status: 'NOT_SATISFIED' },
      { item: 'Government registration and flight permits', status: 'NOT_SATISFIED' },
      { item: 'Documented safety assessment', status: 'PARTIAL_SIMULATION_ASSESSMENT' },
      { item: 'Successful controlled testing', status: 'SIMULATED_ONLY' },
      { item: 'Explicit operator authorization', status: 'NOT_SATISFIED' },
    ],
    conclusion: 'NOT READY FOR REAL AIRCRAFT OPERATION. Digital simulation only.',
  });
});

app.get('/api/health', (_req, res) => {
  const dbHealth = db.health();
  res.json({
    status: 'ok',
    appVersion: APP_VERSION,
    simulationMode: true,
    liveFlightMode: false,
    database: dbHealth,
    activeScenarioId,
    engines: [...engines.values()].map((e) => ({
      id: e.scenarioId,
      status: e.status,
      simTimeSec: e.simTimeSec,
      speed: e.speed,
    })),
    airspace: AIRSPACE_DISCLAIMER.status,
    time: new Date().toISOString(),
  });
});

app.get('/api/openapi.json', (_req, res) => res.json(openApiSpec));
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec, { customSiteTitle: 'Quy Nhon Aerial Logistics API' }));

app.use('/geo', express.static(GEO_DIR, { maxAge: '1h' }));

if (fs.existsSync(WEB_DIST)) {
  app.use(express.static(WEB_DIST));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/geo') || req.path.startsWith('/ws')) {
      next();
      return;
    }
    res.sendFile(path.join(WEB_DIST, 'index.html'));
  });
}

app.use((req, res) => {
  res.status(404).json({ error: `No route ${req.method} ${req.path}` });
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[api-error]', error);
  res.status(500).json({ error: 'Internal server error', details: String(error) });
});

server.listen(PORT, HOST, () => {
  console.log(`[qn-logistics] API listening on http://localhost:${PORT}`);
  console.log('[qn-logistics] SIMULATION_MODE=true LIVE_FLIGHT_MODE=false');
  console.log('[qn-logistics] Airspace: UNKNOWN / UNVERIFIED — simulation only');
  const latest = db.listScenarios()[0];
  if (latest) {
    activeScenarioId = latest.id;
    console.log(`[qn-logistics] Active scenario: ${latest.id}`);
  }
});

process.on('SIGINT', () => {
  for (const engine of engines.values()) syncEngine(engine, true);
  db.close();
  server.close(() => process.exit(0));
});
