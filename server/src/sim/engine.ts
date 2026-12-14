import {
  AIRSPACE_DISCLAIMER,
  CHILD_DRONE_IDS,
  PRIMARY_BASE,
  RECOVERY_HUB_CANDIDATES,
  SAFETY_MESSAGE,
  STAGING_CANDIDATES,
  type Alert,
  type BatchState,
  type ChildDrone,
  type DeliveryOrder,
  type DroneRoute,
  type DroneStatus,
  type HubState,
  type Kpis,
  type LatLon,
  type Mission,
  type MissionDecision,
  type MotherDrone,
  type MotherStatus,
  type OrderStatus,
  type ScenarioConfig,
  type SimEvent,
  type SimState,
  type WeatherState,
  type WinchState,
} from '@qn/shared';
import { GeoWorld, getGeoWorld, bearingDeg, destinationPoint, haversineM } from './geo.ts';
import {
  CHILD_SPEC,
  MOTHER_SPEC,
  batteryVoltage,
  childCruisePowerW,
  childHoverPowerW,
  currentFromPower,
  motherCruisePowerW,
  motherHoverPowerW,
  reserveWh,
  thermalModel,
} from './physics.ts';
import { Rng } from './prng.ts';
import { buildRoute, routeToHub } from './route.ts';
import {
  type ScenarioBundle,
  makeInitialBattery,
} from './scenario.ts';

const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  NEW: ['WAITING', 'CANCELLED'],
  WAITING: ['VALIDATING', 'CANCELLED'],
  VALIDATING: ['READY_FOR_ASSIGNMENT', 'FAILED', 'CANCELLED'],
  READY_FOR_ASSIGNMENT: ['ASSIGNED', 'CANCELLED', 'FAILED'],
  ASSIGNED: ['PICKUP_PENDING', 'READY_FOR_ASSIGNMENT', 'FAILED', 'CANCELLED'],
  PICKUP_PENDING: ['PICKED_UP', 'FAILED', 'RETURNED', 'READY_FOR_ASSIGNMENT'],
  PICKED_UP: ['IN_TRANSIT', 'FAILED', 'RETURNED'],
  IN_TRANSIT: ['DELIVERY_PENDING', 'FAILED', 'RETURNED'],
  DELIVERY_PENDING: ['DELIVERED', 'FAILED', 'RETURNED'],
  DELIVERED: [],
  CANCELLED: [],
  FAILED: ['READY_FOR_ASSIGNMENT', 'RETURNED'],
  RETURNED: ['READY_FOR_ASSIGNMENT'],
};

interface ServiceTimer {
  until: number;
  action: 'PICKUP_DONE' | 'DOCK' | 'MAINTENANCE_DONE' | 'WINCH_START';
}

interface TelemetrySample {
  simTimeSec: number;
  lat: number;
  lon: number;
  altAglM: number;
  socPct: number;
  speedMps: number;
  status: DroneStatus;
  remainingWh: number;
}

interface ReplayFrame {
  t: number;
  drones: { id: string; lat: number; lon: number; alt: number; status: string }[];
  mother: { lat: number; lon: number; alt: number; status: string };
  delivered: number;
}

export interface EngineSnapshot {
  version: 1;
  scenarioId: string;
  simTimeSec: number;
  status: SimState['status'];
  speed: number;
  orders: DeliveryOrder[];
  children: ChildDrone[];
  mother: MotherDrone;
  hubs: HubState[];
  missions: Mission[];
  batches: BatchState[];
  weather: WeatherState;
  baseWeather: WeatherState;
  alerts: Alert[];
  events: SimEvent[];
  decisions: MissionDecision[];
  kpis: Kpis;
  totalEnergyWh: number;
  busySeconds: [string, number][];
  telemetry: [string, TelemetrySample[]][];
  replay: ReplayFrame[];
  incidentIndex: number;
  batchCounter: number;
  orderObstructions: [string, number][];
  commPrevStatus: [string, DroneStatus][];
  serviceTimers: [string, ServiceTimer][];
  idleSince: [string, number][];
  startedAt: string | null;
  lastUpdated: string;
  nextAssignmentAt: number;
  nextBatteryCheckAt: number;
  nextKpiAt: number;
  nextReplayAt: number;
  nextMotherCheckAt: number;
  batchCooldownUntil: number;
  gustUntil: number;
  gustDelta: number;
}

export class SimulationEngine {
  readonly bundle: ScenarioBundle;
  readonly world: GeoWorld;
  readonly scenarioId: string;
  status: SimState['status'] = 'IDLE';
  simTimeSec = 0;
  speed: number;
  orders = new Map<string, DeliveryOrder>();
  children = new Map<string, ChildDrone>();
  mother: MotherDrone;
  hubs = new Map<string, HubState>();
  missions = new Map<string, Mission>();
  batches: BatchState[] = [];
  weather: WeatherState;
  baseWeather: WeatherState;
  alerts: Alert[] = [];
  events: SimEvent[] = [];
  decisions: MissionDecision[] = [];
  kpis: Kpis;
  startedAt: string | null = null;
  lastUpdated = new Date().toISOString();

  totalEnergyWh = 0;
  private busySeconds = new Map<string, number>();
  private telemetry = new Map<string, TelemetrySample[]>();
  private replay: ReplayFrame[] = [];
  private incidentIndex = 0;
  private batchCounter = 0;
  private orderObstructions = new Map<string, number>();
  private commPrevStatus = new Map<string, DroneStatus>();
  private serviceTimers = new Map<string, ServiceTimer>();
  private idleSince = new Map<string, number>();
  private stepAccumulator = 0;
  private nextAssignmentAt = 0;
  private nextBatteryCheckAt = 0;
  private nextKpiAt = 0;
  private nextReplayAt = 0;
  private nextMotherCheckAt = 0;
  private batchCooldownUntil = 0;
  private gustUntil = 0;
  private gustDelta = 0;
  private rng: Rng;
  private startMs: number;
  private eventCounter = 0;

  constructor(bundle: ScenarioBundle, world: GeoWorld = getGeoWorld()) {
    this.bundle = bundle;
    this.world = world;
    this.scenarioId = bundle.scenarioId;
    this.speed = bundle.config.simulationSpeed;
    this.weather = structuredClone(bundle.weather);
    this.baseWeather = structuredClone(bundle.weather);
    this.startMs = new Date(bundle.config.startTime).getTime();
    this.rng = new Rng(bundle.config.seed, 'runtime-v1');

    for (const o of bundle.orders) this.orders.set(o.orderId, structuredClone(o));
    for (const h of bundle.hubs) this.hubs.set(h.id, structuredClone(h));

    const base = this.basePosition();
    this.mother = this.makeMother(bundle, base);
    for (const init of bundle.fleet.children) {
      this.children.set(init.id, this.makeChild(init, base));
      this.busySeconds.set(init.id, 0);
      this.telemetry.set(init.id, []);
    }

    this.kpis = this.computeKpis();
    this.addEvent('SCENARIO_LOADED', 'INFO', `Scenario ${bundle.scenarioId} loaded. ${bundle.orders.length} synthetic orders.`);
    this.addEvent(
      'SAFETY_GATE',
      'INFO',
      'SIMULATION_MODE=true, LIVE_FLIGHT_MODE=false. Airspace status: UNKNOWN / UNVERIFIED.'
    );
  }

  private basePosition(): LatLon {
    return { lat: PRIMARY_BASE.lat, lon: PRIMARY_BASE.lon };
  }

  private makeChild(init: ScenarioBundle['fleet']['children'][number], base: LatLon): ChildDrone {
    const ground = this.world.elevationAt(base.lat, base.lon);
    const battery = makeInitialBattery(
      init.socPct,
      init.sohPct,
      init.tempC,
      CHILD_SPEC.batteryCapacityWh,
      init.cycles
    );
    return {
      id: init.id,
      kind: 'CHILD',
      slot: init.slot,
      batchId: null,
      status: init.reserve ? 'DOCKED' : 'AVAILABLE',
      battery,
      position: {
        lat: base.lat,
        lon: base.lon,
        groundElevM: ground,
        altAglM: 0,
        altitudeMslM: ground,
        headingDeg: 0,
        speedMps: 0,
      },
      homeBaseId: PRIMARY_BASE.id,
      currentHubId: PRIMARY_BASE.id,
      assignedOrderId: null,
      missionId: null,
      payloadKg: 0,
      maxPayloadKg: Math.min(this.bundle.config.childPayloadKg, CHILD_SPEC.maxPayloadKg),
      emptyMassKg: CHILD_SPEC.emptyMassKg,
      cruiseSpeedMps: CHILD_SPEC.cruiseSpeedMps,
      healthPct: init.healthPct,
      commQualityPct: 100,
      commLossUntilSec: null,
      route: null,
      winch: this.emptyWinch(),
      flightTimeSec: 0,
      missionsCompleted: 0,
      deliveredCount: 0,
      lastEvent: 'Initialized at simulation base.',
      maintenanceRequired: false,
      createdAt: new Date().toISOString(),
    };
  }

  private makeMother(bundle: ScenarioBundle, base: LatLon): MotherDrone {
    const ground = this.world.elevationAt(base.lat, base.lon);
    return {
      id: 'MOTHER-01',
      kind: 'MOTHER',
      status: 'AT_BASE',
      battery: makeInitialBattery(
        bundle.fleet.mother.socPct,
        bundle.fleet.mother.sohPct,
        bundle.fleet.mother.tempC,
        MOTHER_SPEC.batteryCapacityWh,
        bundle.fleet.mother.cycles
      ),
      position: {
        lat: base.lat,
        lon: base.lon,
        groundElevM: ground,
        altAglM: 0,
        altitudeMslM: ground,
        headingDeg: 0,
        speedMps: 0,
      },
      homeBaseId: PRIMARY_BASE.id,
      carriedChildIds: [],
      capacity: Math.min(bundle.config.motherCapacity, CHILD_DRONE_IDS.length),
      currentBatchId: null,
      batchTrips: 0,
      emptyMassKg: MOTHER_SPEC.emptyMassKg,
      maxTakeoffMassKg: MOTHER_SPEC.maxTakeoffMassKg,
      maxPayloadKg: MOTHER_SPEC.maxPayloadKg,
      cruiseSpeedMps: MOTHER_SPEC.cruiseSpeedMps,
      healthPct: bundle.fleet.mother.healthPct,
      route: null,
      flightTimeSec: 0,
      lastEvent: 'At primary simulation base.',
      createdAt: new Date().toISOString(),
    };
  }

  private emptyWinch(): WinchState {
    return {
      state: 'IDLE',
      cableLengthM: 0,
      packageAltAglM: 0,
      loadKg: 0,
      contact: false,
      abortReason: null,
      startedAtSec: 0,
      elapsedSec: 0,
      deliveryPoint: null,
      windMps: 0,
      exclusionZoneClear: true,
      attachmentConfirmed: true,
    };
  }

  // ---------------------------------------------------------------------------
  // Control API
  // ---------------------------------------------------------------------------

  start(): void {
    if (this.status === 'RUNNING') return;
    if (this.status === 'COMPLETED') return;
    this.status = 'RUNNING';
    this.startedAt = new Date().toISOString();
    this.nextMotherCheckAt = this.simTimeSec + 2;
    this.addEvent('SIMULATION_STARTED', 'INFO', 'Simulation started. Live flight remains disabled.');
  }

  pause(): void {
    if (this.status !== 'RUNNING') return;
    this.status = 'PAUSED';
    this.addEvent('SIMULATION_PAUSED', 'INFO', 'Simulation paused by operator.');
  }

  resume(): void {
    if (this.status !== 'PAUSED') return;
    this.status = 'RUNNING';
    this.addEvent('SIMULATION_RESUMED', 'INFO', 'Simulation resumed by operator.');
  }

  stop(): void {
    if (this.status === 'STOPPED') return;
    this.status = 'STOPPED';
    this.addEvent('SIMULATION_STOPPED', 'WARNING', 'Simulation stopped by operator. Aircraft states frozen.');
  }

  setSpeed(speed: number): void {
    this.speed = Math.max(1, Math.min(100, Number(speed) || 1));
    this.addEvent('SPEED_CHANGED', 'INFO', `Simulation speed set to ${this.speed}x.`);
  }

  reset(): void {
    this.simTimeSec = 0;
    this.status = 'IDLE';
    this.orders.clear();
    for (const o of this.bundle.orders) this.orders.set(o.orderId, structuredClone(o));
    this.children.clear();
    this.busySeconds.clear();
    this.telemetry.clear();
    const base = this.basePosition();
    for (const init of this.bundle.fleet.children) {
      this.children.set(init.id, this.makeChild(init, base));
      this.busySeconds.set(init.id, 0);
      this.telemetry.set(init.id, []);
    }
    this.mother = this.makeMother(this.bundle, base);
    this.hubs.clear();
    for (const h of this.bundle.hubs) this.hubs.set(h.id, structuredClone(h));
    this.missions.clear();
    this.batches = [];
    this.alerts = [];
    this.events = [];
    this.decisions = [];
    this.totalEnergyWh = 0;
    this.replay = [];
    this.incidentIndex = 0;
    this.batchCounter = 0;
    this.orderObstructions.clear();
    this.commPrevStatus.clear();
    this.serviceTimers.clear();
    this.idleSince.clear();
    this.stepAccumulator = 0;
    this.nextAssignmentAt = 0;
    this.nextBatteryCheckAt = 0;
    this.nextKpiAt = 0;
    this.nextReplayAt = 0;
    this.nextMotherCheckAt = 0;
    this.batchCooldownUntil = 0;
    this.gustUntil = 0;
    this.gustDelta = 0;
    this.weather = structuredClone(this.baseWeather);
    this.kpis = this.computeKpis();
    this.addEvent('SCENARIO_RESET', 'INFO', 'Scenario reset to deterministic initial state.');
  }

  // ---------------------------------------------------------------------------
  // Time stepping
  // ---------------------------------------------------------------------------

  tick(dtSec = 1): void {
    if (this.status !== 'RUNNING') return;
    this.stepAccumulator += Math.max(0, Math.min(10, dtSec));
    let guard = 0;
    while (this.stepAccumulator >= 1 && guard < 20_000) {
      this.step();
      this.stepAccumulator -= 1;
      guard += 1;
    }
    // If the accumulator grows unexpectedly (e.g. tab suspension), drop the
    // backlog rather than freezing or fast-forwarding unboundedly.
    if (this.stepAccumulator > 30) this.stepAccumulator = 0;
    this.lastUpdated = new Date().toISOString();
  }

  stepOnce(dtSec = 60): void {
    const prev = this.status;
    this.status = 'RUNNING';
    this.tick(dtSec);
    this.status = prev === 'RUNNING' ? 'RUNNING' : 'PAUSED';
    this.lastUpdated = new Date().toISOString();
  }

  maybeComplete(): void {
    if (this.status !== 'RUNNING' && this.status !== 'PAUSED') return;
    const all = [...this.orders.values()];
    const terminal = all.every((o) =>
      ['DELIVERED', 'FAILED', 'CANCELLED', 'RETURNED'].includes(o.status)
    );
    const activeMissions = [...this.missions.values()].some(
      (m) => m.stage !== 'COMPLETE' && m.stage !== 'ABORTED'
    );
    const airborne = [...this.children.values()].some((c) =>
      [
        'TO_PICKUP',
        'TO_DELIVERY',
        'DELIVERING',
        'DELIVERED',
        'RETURNING',
        'RECOVERING',
        'ASSIGNED',
        'PICKUP_CONFIRMED',
      ].includes(c.status)
    );
    const winchActive = [...this.children.values()].some(
      (c) => !['IDLE', 'COMPLETE', 'ABORTED'].includes(c.winch.state)
    );
    if (
      all.length &&
      terminal &&
      !activeMissions &&
      !airborne &&
      !winchActive &&
      this.mother.status !== 'TRANSPORTING' &&
      this.mother.status !== 'DEPLOYING'
    ) {
      // Refresh KPIs so the terminal state does not expose a stale 5 s snapshot.
      this.kpis = this.computeKpis();
      this.status = 'COMPLETED';
      this.addEvent('SIMULATION_COMPLETED', 'INFO', 'All synthetic orders reached a terminal state and all aircraft are recovered.');
    }
  }

  private step(): void {
    this.simTimeSec += 1;
    this.activateOrders();
    this.applyIncidents();
    this.expireGust();
    this.updateMother();
    for (const child of this.children.values()) this.updateChild(child);
    if (this.simTimeSec >= this.nextAssignmentAt) {
      this.nextAssignmentAt = this.simTimeSec + 4;
      this.assignMissions();
    }
    if (this.simTimeSec >= this.nextBatteryCheckAt) {
      this.nextBatteryCheckAt = this.simTimeSec + 3;
      this.checkEnergyAndSafety();
    }
    if (this.simTimeSec >= this.nextMotherCheckAt) {
      this.nextMotherCheckAt = this.simTimeSec + 3;
      this.maybeStartBatch();
    }
    if (this.simTimeSec >= this.nextKpiAt) {
      this.nextKpiAt = this.simTimeSec + 5;
      this.kpis = this.computeKpis();
    }
    if (this.simTimeSec >= this.nextReplayAt) {
      this.nextReplayAt = this.simTimeSec + 15;
      this.recordReplay();
    }
    if (this.simTimeSec % 10 === 0) this.recordTelemetry();
    if (this.simTimeSec % 60 === 0) this.cleanup();
  }

  private activateOrders(): void {
    for (const order of this.orders.values()) {
      if (order.status !== 'NEW') continue;
      const offset = Math.max(0, Math.round((new Date(order.createdAt).getTime() - this.startMs) / 1000));
      if (this.simTimeSec < offset) continue;
      this.transitionOrder(order, 'WAITING', 'Order creation time reached.');
      this.transitionOrder(order, 'VALIDATING', 'Synthetic validation: coordinates, mass, category and delivery method.');
      this.transitionOrder(
        order,
        'READY_FOR_ASSIGNMENT',
        'Validated for simulation. Airspace remains UNKNOWN / UNVERIFIED; simulation-only corridor.'
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Mother drone
  // ---------------------------------------------------------------------------

  private updateMother(): void {
    const m = this.mother;
    if (m.status === 'EMERGENCY' || m.status === 'OFFLINE') return;
    if (m.status === 'LOADING') {
      this.chargeMother();
      const timer = this.serviceTimers.get(m.id);
      if (!timer || this.simTimeSec >= timer.until) {
        this.serviceTimers.delete(m.id);
        if (m.carriedChildIds.length === 0) {
          m.status = 'AT_BASE';
          return;
        }
        m.status = 'LOADED';
        this.addEvent('MOTHER_LOADED', 'INFO', `Mother drone loaded with ${m.carriedChildIds.length} child drones.`);
        this.launchMother();
      }
      return;
    }
    if (m.status === 'TRANSPORTING') {
      this.moveMother(1);
      return;
    }
    if (m.status === 'STAGING') {
      if (!this.serviceTimers.has(m.id)) {
        this.serviceTimers.set(m.id, { until: this.simTimeSec + 12, action: 'PICKUP_DONE' });
      }
      const timer = this.serviceTimers.get(m.id)!;
      if (this.simTimeSec >= timer.until) {
        this.serviceTimers.delete(m.id);
        m.status = 'DEPLOYING';
        this.addEvent('MOTHER_DEPLOYING', 'INFO', 'Mother drone at simulated staging point; beginning safety-gated deployment.');
      }
      return;
    }
    if (m.status === 'DEPLOYING') {
      if (!this.serviceTimers.has(m.id)) {
        this.serviceTimers.set(m.id, { until: this.simTimeSec + 6, action: 'PICKUP_DONE' });
      }
      const timer = this.serviceTimers.get(m.id)!;
      if (this.simTimeSec < timer.until) return;
      this.serviceTimers.delete(m.id);
      const childId = m.carriedChildIds[0];
      if (childId) {
        this.deployChild(childId);
      }
      if (m.carriedChildIds.length === 0) {
        const batch = this.batches.find((b) => b.id === m.currentBatchId);
        if (batch) batch.status = 'DEPLOYED';
        m.status = 'RETURNING';
        m.route = routeToHub(this.world, m.position, this.basePosition(), {
          kind: 'MOTHER',
          startAltAglM: m.position.altAglM,
          cruiseAltAglM: 110,
          payloadKg: 0,
        });
        this.addEvent('MOTHER_RETURNING', 'INFO', 'All children deployed. Mother drone returning to primary base.');
      }
      return;
    }
    if (m.status === 'RETURNING' && m.route) {
      this.moveMother(1);
      return;
    }
    if (m.status === 'LANDED' || m.status === 'AT_BASE' || m.status === 'CHARGING') {
      this.chargeMother();
      return;
    }
  }

  private launchMother(): void {
    const m = this.mother;
    const batch = this.batches.find((b) => b.id === m.currentBatchId);
    if (!batch) {
      m.status = 'AT_BASE';
      return;
    }
    const staging = STAGING_CANDIDATES.find((s) => s.id === batch.stagingId) ?? STAGING_CANDIDATES[0];
    const payloadKg = m.carriedChildIds.reduce((sum, id) => sum + (this.children.get(id)?.emptyMassKg ?? 7), 0);
    m.route = buildRoute(this.world, m.position, { lat: staging.lat, lon: staging.lon }, {
      kind: 'MOTHER',
      startAltAglM: 0,
      cruiseAltAglM: 110,
      endAltAglM: 80,
      endKind: 'STAGING',
      payloadKg,
      windMps: this.weather.windSpeedMps,
      sohPct: m.battery.sohPct,
      label: 'Mother transport',
    });
    m.route.missionId = batch.id;
    m.status = 'TRANSPORTING';
    batch.status = 'TRANSPORTING';
    m.batchTrips += 1;
    this.addEvent(
      'MOTHER_TRANSPORT',
      'INFO',
      `Mother drone transporting ${m.carriedChildIds.length} children to ${staging.name} (simulation-only staging).`,
      { droneId: m.id, data: { stagingId: staging.id } }
    );
    this.addDecision({
      droneId: m.id,
      action: 'TRANSPORT_BATCH',
      reason: `Staging selected by pending-order density; capacity ${m.carriedChildIds.length}/${m.capacity}. All staging points are simulation-only.`,
      orderIds: [],
    });
  }

  private deployChild(childId: string): void {
    const child = this.children.get(childId);
    if (!child) return;
    const m = this.mother;
    const deployedCount = m.capacity - m.carriedChildIds.length;
    const angle = (deployedCount / Math.max(1, m.capacity)) * Math.PI * 2;
    const offset = destinationPoint(m.position, (angle * 180) / Math.PI, 18);
    child.status = 'DEPLOYED';
    child.position = {
      lat: offset.lat,
      lon: offset.lon,
      groundElevM: this.world.elevationAt(offset.lat, offset.lon),
      altAglM: Math.max(35, m.position.altAglM - 25),
      altitudeMslM: this.world.elevationAt(offset.lat, offset.lon) + Math.max(35, m.position.altAglM - 25),
      headingDeg: (angle * 180) / Math.PI,
      speedMps: 0,
    };
    child.route = null;
    child.currentHubId = null;
    child.batchId = m.currentBatchId;
    child.lastEvent = 'Deployed at simulation staging point.';
    this.idleSince.set(childId, this.simTimeSec);
    m.carriedChildIds.splice(m.carriedChildIds.indexOf(childId), 1);
    const batch = this.batches.find((b) => b.id === m.currentBatchId);
    if (batch) {
      batch.status = 'DEPLOYING';
    }
    this.addEvent('CHILD_DEPLOYED', 'INFO', `${childId} deployed at simulation staging point.`, {
      droneId: childId,
      data: { airspace: AIRSPACE_DISCLAIMER.status },
    });
  }

  private releaseHubSlot(child: ChildDrone): void {
    if (!child.currentHubId) return;
    const hub = this.hubs.get(child.currentHubId);
    if (hub && hub.occupied > 0) hub.occupied -= 1;
  }

  private moveMother(dt: number): void {
    const m = this.mother;
    if (!m.route) return;
    const done = this.advanceRoute(m, m.route, dt, 'MOTHER');
    if (done) {
      m.route = null;
      if (m.status === 'TRANSPORTING') {
        m.status = 'STAGING';
        this.serviceTimers.delete(m.id);
        this.addEvent('MOTHER_STAGING', 'INFO', 'Mother drone arrived at simulated staging point.');
      } else if (m.status === 'RETURNING') {
        m.status = 'LANDED';
        const batch = this.batches.find((b) => b.id === m.currentBatchId);
        if (batch) batch.status = 'COMPLETE';
        m.currentBatchId = null;
        m.status = 'CHARGING';
        m.battery.currentA = 0;
        this.batchCooldownUntil = this.simTimeSec + 90;
        this.addEvent('MOTHER_LANDED', 'INFO', 'Mother drone landed at primary base. Loading conditions must be revalidated before another batch.');
        this.addDecision({
          droneId: m.id,
          action: 'RETURN_TO_BASE',
          reason: 'Deployment cycle complete. Physical landing and loading-condition checks required before next batch.',
          orderIds: [],
        });
      }
    }
  }

  private chargeMother(): void {
    const m = this.mother;
    if (m.status === 'LOADED' || m.status === 'TRANSPORTING') return;
    if (m.battery.socPct < 99.5) {
      const powerW = 2500;
      const gainWh = (powerW * 1) / 3600;
      m.battery.remainingWh = Math.min(m.battery.capacityWh, m.battery.remainingWh + gainWh);
      m.battery.socPct = Math.round((m.battery.remainingWh / m.battery.capacityWh) * 1000) / 10;
      m.battery.voltageV = batteryVoltage(m.battery.socPct);
      m.battery.currentA = currentFromPower(powerW, m.battery.voltageV);
      m.battery.tempC = thermalModel(m.battery.tempC, powerW, 1);
      if (m.status === 'LANDED' || m.status === 'AT_BASE') m.status = 'CHARGING';
    } else if (m.status === 'CHARGING') {
      m.status = 'AT_BASE';
      m.battery.currentA = 0;
    }
  }

  private maybeStartBatch(): void {
    const m = this.mother;
    if (m.status !== 'AT_BASE' && m.status !== 'LANDED' && m.status !== 'CHARGING') return;
    if (m.currentBatchId) return;
    if (this.simTimeSec < this.batchCooldownUntil) return;
    const pending = this.pendingOrders().length;
    if (pending === 0) return;
    const available = [...this.children.values()].filter(
      (c) =>
        (c.status === 'AVAILABLE' || c.status === 'READY_FOR_MISSION' || c.status === 'DOCKED') &&
        c.currentHubId === PRIMARY_BASE.id &&
        c.battery.socPct >= 80 &&
        c.healthPct >= 70 &&
        !c.missionId
    );
    if (!available.length) return;
    if (available.length < m.capacity && pending > available.length * 2) {
      // Wait briefly for more charged aircraft, but do not deadlock forever.
      if (this.simTimeSec % 60 !== 0) return;
    }
    const selected = available.slice(0, m.capacity);
    if (!selected.length) return;
    this.batchCounter += 1;
    const batchId = `BATCH-${String(this.batchCounter).padStart(2, '0')}`;
    const staging = this.chooseStaging();
    const batch: BatchState = {
      id: batchId,
      index: this.batchCounter,
      childIds: selected.map((c) => c.id),
      status: 'LOADING',
      createdAtSec: this.simTimeSec,
      stagingId: staging.id,
      motherTrip: m.batchTrips + 1,
    };
    this.batches.push(batch);
    m.currentBatchId = batchId;
    m.status = 'LOADING';
    m.carriedChildIds = selected.map((c) => c.id);
    for (const child of selected) {
      this.releaseHubSlot(child);
      child.status = 'LOADED';
      child.batchId = batchId;
      child.missionId = null;
      child.assignedOrderId = null;
      child.route = null;
      child.payloadKg = 0;
      child.lastEvent = `Loaded onto mother drone for ${batchId}.`;
      child.position = {
        ...child.position,
        lat: m.position.lat,
        lon: m.position.lon,
        altAglM: 0,
        speedMps: 0,
      };
    }
    this.serviceTimers.set(m.id, { until: this.simTimeSec + 25, action: 'PICKUP_DONE' });
    this.addEvent(
      'BATCH_LOADING',
      'INFO',
      `${batchId}: loading ${selected.length}/${m.capacity} child drones. Capacity and mass checks passed in simulation.`,
      { data: { batchId, stagingId: staging.id } }
    );
    this.addDecision({
      droneId: m.id,
      action: 'LOAD_BATCH',
      reason: `Loaded ${selected.length} available, charged child drones. Staging selected: ${staging.name}.`,
      orderIds: [],
    });
  }

  private chooseStaging(): (typeof STAGING_CANDIDATES)[number] {    const pending = this.pendingOrders();
    let best = STAGING_CANDIDATES[0];
    let bestScore = -Infinity;
    for (const staging of STAGING_CANDIDATES) {
      let score = 0;
      for (const o of pending) {
        const d = haversineM(staging, { lat: o.pickupLat, lon: o.pickupLon });
        if (d < 5000) score += 1 + (5000 - d) / 5000;
      }
      if (score > bestScore) {
        bestScore = score;
        best = staging;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------------------
  // Child drones
  // ---------------------------------------------------------------------------

  private updateChild(child: ChildDrone): void {
    if (child.status === 'LOADED') {
      const m = this.mother;
      child.position.lat = m.position.lat;
      child.position.lon = m.position.lon;
      child.position.altAglM = Math.max(0, m.position.altAglM - 3);
      child.position.groundElevM = m.position.groundElevM;
      child.position.altitudeMslM = child.position.groundElevM + child.position.altAglM;
      child.position.headingDeg = m.position.headingDeg;
      child.position.speedMps = m.position.speedMps;
      return;
    }
    if (child.status === 'OFFLINE') return;

    if (child.status === 'COMM_LOSS') {
      if (child.commLossUntilSec !== null && this.simTimeSec >= child.commLossUntilSec) {
        const prev = this.commPrevStatus.get(child.id) ?? 'RETURNING';
        this.commPrevStatus.delete(child.id);
        child.commLossUntilSec = null;
        child.commQualityPct = 96;
        child.status = prev;
        child.lastEvent = 'Communication restored. Safe-state recovery resumed.';
        this.addEvent('COMM_RESTORED', 'INFO', `${child.id} communication restored.`, { droneId: child.id });
      } else {
        this.hoverEnergy(child, 1);
        if (child.winch.state !== 'IDLE' && child.winch.state !== 'COMPLETE' && child.winch.state !== 'ABORTED') {
          this.abortWinch(child, 'Communication loss during winch operation.');
        }
        return;
      }
    }

    if (child.status === 'CHARGING' || child.status === 'DOCKED') {
      this.chargeChild(child);
      return;
    }
    if (child.status === 'MAINTENANCE') {
      const timer = this.serviceTimers.get(child.id);
      if (timer && this.simTimeSec >= timer.until) {
        this.serviceTimers.delete(child.id);
        child.status = 'READY_FOR_MISSION';
        child.healthPct = Math.min(100, child.healthPct + 20);
        child.maintenanceRequired = false;
        child.lastEvent = 'Simulated maintenance complete.';
        this.addEvent('MAINTENANCE_COMPLETE', 'INFO', `${child.id} maintenance complete.`, { droneId: child.id });
      }
      return;
    }
    if (child.status === 'RECOVERING') {
      const timer = this.serviceTimers.get(child.id);
      if (timer && this.simTimeSec >= timer.until) {
        this.serviceTimers.delete(child.id);
        this.finishRecovery(child);
      }
      return;
    }

    const service = this.serviceTimers.get(child.id);
    if (service) {
      this.hoverEnergy(child, 1);
      if (this.simTimeSec >= service.until) {
        this.serviceTimers.delete(child.id);
        if (service.action === 'PICKUP_DONE') this.finishPickup(child);
        else if (service.action === 'DOCK') this.finishRecovery(child);
        else if (service.action === 'WINCH_START') this.startWinch(child);
        else if (service.action === 'MAINTENANCE_DONE') {
          child.status = 'READY_FOR_MISSION';
          child.maintenanceRequired = false;
        }
      }
      return;
    }

    if (child.winch.state !== 'IDLE' && child.winch.state !== 'COMPLETE' && child.winch.state !== 'ABORTED') {
      this.updateWinch(child, 1);
      return;
    }

    if (child.route) {
      const done = this.advanceRoute(child, child.route, 1, 'CHILD');
      if (done) {
        child.route = null;
        this.onChildRouteComplete(child);
      }
      return;
    }

    // Idle aircraft: track idle time and release staging aircraft if no feasible work.
    if (
      child.status === 'DEPLOYED' ||
      child.status === 'AVAILABLE' ||
      child.status === 'READY_FOR_MISSION'
    ) {
      if (!this.idleSince.has(child.id)) this.idleSince.set(child.id, this.simTimeSec);
      const idleFor = this.simTimeSec - (this.idleSince.get(child.id) ?? this.simTimeSec);
      if (idleFor > 900 && child.status === 'DEPLOYED' && !child.missionId) {
        this.sendToRecovery(child, 'No feasible order after 15 simulated minutes at staging.');
      }
    }
  }

  private advanceRoute(
    vehicle: ChildDrone | MotherDrone,
    route: DroneRoute,
    dt: number,
    kind: 'CHILD' | 'MOTHER'
  ): boolean {
    if (route.currentIndex >= route.waypoints.length) return true;
    const target = route.waypoints[route.currentIndex];
    const pos = vehicle.position;
    const horizontal = haversineM(pos, target);
    const altDiff = target.altAglM - pos.altAglM;
    const isMother = kind === 'MOTHER';
    const cruise = isMother ? MOTHER_SPEC.cruiseSpeedMps : CHILD_SPEC.cruiseSpeedMps;
    const climb = isMother ? MOTHER_SPEC.climbSpeedMps : CHILD_SPEC.climbSpeedMps;
    const descent = isMother ? MOTHER_SPEC.descentSpeedMps : CHILD_SPEC.descentSpeedMps;
    let movingHorizontal = false;
    let movingVertical = false;

    if (horizontal > 1.2) {
      const stepM = Math.min(cruise * dt, horizontal);
      const t = stepM / horizontal;
      const next = {
        lat: pos.lat + (target.lat - pos.lat) * t,
        lon: pos.lon + (target.lon - pos.lon) * t,
      };
      pos.headingDeg = (bearingDeg(pos, next) + 360) % 360;
      pos.lat = next.lat;
      pos.lon = next.lon;
      pos.speedMps = Math.round((stepM / dt) * 10) / 10;
      movingHorizontal = true;
    } else {
      pos.speedMps = 0;
    }
    if (Math.abs(altDiff) > 0.8) {
      const rate = altDiff > 0 ? climb : descent;
      pos.altAglM += Math.sign(altDiff) * Math.min(rate * dt, Math.abs(altDiff));
      movingVertical = true;
    }
    pos.altAglM = Math.max(0, Math.round(pos.altAglM * 10) / 10);
    pos.groundElevM = this.world.elevationAt(pos.lat, pos.lon);
    pos.altitudeMslM = Math.round((pos.groundElevM + pos.altAglM) * 10) / 10;

    if (isMother) {
      const m = vehicle as MotherDrone;
      const payload = m.carriedChildIds.reduce(
        (sum, id) => sum + (this.children.get(id)?.emptyMassKg ?? 7),
        0
      );
      const power = movingVertical && altDiff > 0
        ? motherHoverPowerW(payload, this.weather.windSpeedMps) + 250
        : movingHorizontal
          ? motherCruisePowerW(payload, this.weather.windSpeedMps)
          : motherHoverPowerW(payload, this.weather.windSpeedMps);
      this.consumeMotherEnergy(m, power, dt);
      m.flightTimeSec += dt;
    } else {
      const c = vehicle as ChildDrone;
      const power = movingVertical && altDiff > 0
        ? childHoverPowerW(c.payloadKg, this.weather.windSpeedMps) + 70
        : movingHorizontal
          ? childCruisePowerW(c.payloadKg, this.weather.windSpeedMps)
          : childHoverPowerW(c.payloadKg, this.weather.windSpeedMps);
      this.consumeChildEnergy(c, power, dt);
      c.flightTimeSec += dt;
      this.busySeconds.set(c.id, (this.busySeconds.get(c.id) ?? 0) + dt);
    }

    if (horizontal <= 1.2 && Math.abs(altDiff) <= 0.8) {
      route.currentIndex += 1;
      if (route.currentIndex >= route.waypoints.length) return true;
    }
    return false;
  }

  private consumeChildEnergy(child: ChildDrone, powerW: number, dt: number): void {
    const wh = (powerW * dt) / 3600;
    child.battery.remainingWh = Math.max(0, child.battery.remainingWh - wh);
    this.totalEnergyWh += wh;
    const soc = (child.battery.remainingWh / child.battery.capacityWh) * 100;
    child.battery.socPct = Math.round(soc * 10) / 10;
    child.battery.voltageV = batteryVoltage(soc);
    child.battery.currentA = currentFromPower(powerW, child.battery.voltageV);
    child.battery.tempC = thermalModel(child.battery.tempC, powerW, dt);
    if (soc <= 1) {
      child.battery.socPct = 1;
      if (child.status !== 'EMERGENCY') {
        child.status = 'EMERGENCY';
        this.addAlert('CRITICAL', child.id, 'BATTERY_DEPLETED', `${child.id} reached 1% simulated state of charge. Emergency state; no safe landing site is assumed.`, { droneId: child.id });
      }
    }
  }

  private consumeMotherEnergy(m: MotherDrone, powerW: number, dt: number): void {
    const wh = (powerW * dt) / 3600;
    m.battery.remainingWh = Math.max(0, m.battery.remainingWh - wh);
    this.totalEnergyWh += wh;
    const soc = (m.battery.remainingWh / m.battery.capacityWh) * 100;
    m.battery.socPct = Math.round(soc * 10) / 10;
    m.battery.voltageV = batteryVoltage(soc, 14);
    m.battery.currentA = currentFromPower(powerW, m.battery.voltageV);
    m.battery.tempC = thermalModel(m.battery.tempC, powerW, dt);
    if (soc <= 2 && m.status !== 'EMERGENCY') {
      m.status = 'EMERGENCY';
      this.addAlert('CRITICAL', m.id, 'MOTHER_BATTERY_EMERGENCY', `${m.id} reached 2% simulated state of charge. Emergency procedure required.`, { droneId: m.id });
    }
  }

  private hoverEnergy(child: ChildDrone, dt: number): void {
    this.consumeChildEnergy(
      child,
      childHoverPowerW(child.payloadKg, this.weather.windSpeedMps),
      dt
    );
    child.flightTimeSec += dt;
    this.busySeconds.set(child.id, (this.busySeconds.get(child.id) ?? 0) + dt);
  }

  private chargeChild(child: ChildDrone): void {
    if (child.battery.socPct >= 99.5) {
      child.battery.currentA = 0;
      child.battery.remainingWh = child.battery.capacityWh;
      child.battery.socPct = 100;
      child.battery.voltageV = batteryVoltage(100);
      if (child.healthPct < 70) {
        child.status = 'MAINTENANCE';
        child.maintenanceRequired = true;
        this.serviceTimers.set(child.id, { until: this.simTimeSec + 600, action: 'MAINTENANCE_DONE' });
        this.addEvent('MAINTENANCE_REQUIRED', 'WARNING', `${child.id} requires simulated maintenance.`, { droneId: child.id });
      } else {
        child.status = child.currentHubId === PRIMARY_BASE.id ? 'READY_FOR_MISSION' : 'AVAILABLE';
        child.lastEvent = 'Fully charged and ready.';
        this.addEvent('FULLY_CHARGED', 'INFO', `${child.id} fully charged at ${child.currentHubId}.`, { droneId: child.id });
      }
      return;
    }
    const powerW = 520;
    const gainWh = (powerW * 1) / 3600;
    child.battery.remainingWh = Math.min(child.battery.capacityWh, child.battery.remainingWh + gainWh);
    child.battery.socPct = Math.round((child.battery.remainingWh / child.battery.capacityWh) * 1000) / 10;
    child.battery.voltageV = batteryVoltage(child.battery.socPct);
    child.battery.currentA = -currentFromPower(powerW, child.battery.voltageV);
    child.battery.tempC = thermalModel(child.battery.tempC, powerW, 1);
  }

  // ---------------------------------------------------------------------------
  // Mission assignment
  // ---------------------------------------------------------------------------

  private assignMissions(): void {
    const idle = [...this.children.values()].filter(
      (c) =>
        (c.status === 'DEPLOYED' || c.status === 'AVAILABLE' || c.status === 'READY_FOR_MISSION') &&
        !c.missionId &&
        c.battery.socPct > 25 &&
        // Aircraft at the primary base must first be loaded onto the mother
        // drone. They cannot self-deploy from the base.
        !(c.currentHubId === PRIMARY_BASE.id && c.status !== 'DEPLOYED')
    );
    if (!idle.length) return;
    const pending = this.pendingOrders();
    if (!pending.length) return;

    for (const child of idle) {
      const candidates = pending.filter((o) => !o.assignedDroneId && o.packageWeightKg <= child.maxPayloadKg);
      let best: { order: DeliveryOrder; score: number; energy: number; group: DeliveryOrder[] } | null = null;
      for (const order of candidates) {
        const evalResult = this.evaluateOrderForDrone(child, order);
        if (!evalResult.feasible) continue;
        if (!best || evalResult.score > best.score) {
          best = { order, score: evalResult.score, energy: evalResult.energy, group: evalResult.group };
        }
      }
      if (!best) continue;
      this.createMission(child, [best.order, ...best.group], best.energy);
    }
  }

  private evaluateOrderForDrone(
    child: ChildDrone,
    order: DeliveryOrder
  ): { feasible: boolean; score: number; energy: number; group: DeliveryOrder[] } {
    const pickup = { lat: order.pickupLat, lon: order.pickupLon };
    const delivery = { lat: order.deliveryLat, lon: order.deliveryLon };
    const toPickup = buildRoute(this.world, child.position, pickup, {
      cruiseAltAglM: 70,
      endAltAglM: 25,
      endKind: 'PICKUP',
      payloadKg: child.payloadKg,
      windMps: this.weather.windSpeedMps,
      sohPct: child.battery.sohPct,
      startAltAglM: child.position.altAglM,
    });
    const toDelivery = buildRoute(this.world, pickup, delivery, {
      cruiseAltAglM: 70,
      endAltAglM: 25,
      endKind: 'DELIVERY',
      payloadKg: child.payloadKg + order.packageWeightKg,
      windMps: this.weather.windSpeedMps,
      sohPct: child.battery.sohPct,
      startAltAglM: 25,
    });
    const recovery = this.bestRecoveryOption(child, delivery, child.payloadKg + order.packageWeightKg);
    const reserve = reserveWh('CHILD', child.battery.capacityWh);
    const serviceWh = 18;
    const totalEnergy =
      toPickup.estimatedEnergyWh +
      toDelivery.estimatedEnergyWh +
      (recovery?.energyWh ?? 0) +
      serviceWh;
    const usable = child.battery.remainingWh - reserve;
    if (totalEnergy > usable) return { feasible: false, score: -Infinity, energy: totalEnergy, group: [] };
    if (this.weather.windSpeedMps > CHILD_SPEC.maxWindMps) {
      return { feasible: false, score: -Infinity, energy: totalEnergy, group: [] };
    }
    if (!recovery) return { feasible: false, score: -Infinity, energy: totalEnergy, group: [] };

    let group: DeliveryOrder[] = [];
    let groupWeight = order.packageWeightKg;
    if (child.maxPayloadKg - child.payloadKg - order.packageWeightKg >= 0.4) {
      const partner = this.pendingOrders().find(
        (o) =>
          o.orderId !== order.orderId &&
          !o.assignedDroneId &&
          haversineM(pickup, { lat: o.pickupLat, lon: o.pickupLon }) < 200 &&
          haversineM(delivery, { lat: o.deliveryLat, lon: o.deliveryLon }) < 300 &&
          groupWeight + o.packageWeightKg <= child.maxPayloadKg - child.payloadKg
      );
      if (partner) {
        group = [partner];
        groupWeight += partner.packageWeightKg;
      }
    }

    const now = this.simTimeSec;
    const deadlineSec = (new Date(order.deadline).getTime() - this.startMs) / 1000;
    const slack = deadlineSec - now;
    const priorityScore = order.priority === 'CRITICAL' ? 120 : order.priority === 'EXPRESS' ? 60 : 20;
    const urgency = Math.max(-80, Math.min(80, (3600 - slack) / 45));
    const proximity = Math.max(0, 60 - toPickup.distanceM / 250);
    const energyPenalty = (totalEnergy / Math.max(1, usable)) * 35;
    const loadBonus = group.length ? 12 : 0;
    const score = priorityScore + urgency + proximity - energyPenalty + loadBonus;
    return { feasible: true, score, energy: totalEnergy, group };
  }

  private createMission(child: ChildDrone, orders: DeliveryOrder[], energyEstimateWh: number): void {
    const primary = orders[0];
    const pickup = { lat: primary.pickupLat, lon: primary.pickupLon };
    const delivery = { lat: primary.deliveryLat, lon: primary.deliveryLon };
    const totalWeight = orders.reduce((s, o) => s + o.packageWeightKg, 0);
    if (totalWeight > child.maxPayloadKg - child.payloadKg) {
      this.addEvent('ASSIGNMENT_REJECTED', 'WARNING', `Payload ${totalWeight.toFixed(2)} kg exceeds ${child.id} capacity.`, { droneId: child.id, orderId: primary.orderId });
      return;
    }
    if (child.missionId) {
      this.addEvent('ASSIGNMENT_REJECTED', 'WARNING', `${child.id} already has an active mission.`, { droneId: child.id });
      return;
    }
    this.releaseHubSlot(child);
    const missionId = `MSN-${this.simTimeSec.toString(36).toUpperCase()}-${child.id.replace('UAV-', '')}`;
    const toPickup = buildRoute(this.world, child.position, pickup, {
      cruiseAltAglM: 70,
      endAltAglM: 25,
      endKind: 'PICKUP',
      payloadKg: child.payloadKg,
      windMps: this.weather.windSpeedMps,
      sohPct: child.battery.sohPct,
      startAltAglM: child.position.altAglM,
      label: `${missionId} pickup`,
    });
    const toDelivery = buildRoute(this.world, pickup, delivery, {
      cruiseAltAglM: 70,
      endAltAglM: 25,
      endKind: 'DELIVERY',
      payloadKg: child.payloadKg + totalWeight,
      windMps: this.weather.windSpeedMps,
      sohPct: child.battery.sohPct,
      startAltAglM: 25,
      label: `${missionId} delivery`,
    });
    const waypoints = [
      ...toPickup.waypoints,
      ...toDelivery.waypoints.slice(1),
    ];
    const route: DroneRoute = {
      ...toPickup,
      missionId,
      waypoints,
      currentIndex: Math.min(1, waypoints.length - 1),
      distanceM: toPickup.distanceM + toDelivery.distanceM,
      estimatedDurationSec: toPickup.estimatedDurationSec + toDelivery.estimatedDurationSec,
      estimatedEnergyWh: Math.round((toPickup.estimatedEnergyWh + toDelivery.estimatedEnergyWh) * 10) / 10,
      risk: this.weather.windSpeedMps > 9 ? 'HIGH' : this.weather.windSpeedMps > 6 ? 'MEDIUM' : 'LOW',
    };
    const mission: Mission = {
      id: missionId,
      droneId: child.id,
      batchId: child.batchId,
      orderIds: orders.map((o) => o.orderId),
      stage: 'TO_PICKUP',
      pickup,
      delivery,
      route,
      distanceM: route.distanceM,
      energyEstimateWh: route.estimatedEnergyWh,
      risk: route.risk,
      createdAt: new Date().toISOString(),
      startedAtSec: this.simTimeSec,
      completedAtSec: null,
      notes: ['All corridors are simulation-only; airspace status UNKNOWN / UNVERIFIED.'],
    };
    this.missions.set(missionId, mission);
    child.missionId = missionId;
    child.assignedOrderId = primary.orderId;
    child.status = 'TO_PICKUP';
    child.route = route;
    child.payloadKg += totalWeight;
    this.idleSince.delete(child.id);
    for (const order of orders) {
      order.assignedDroneId = child.id;
      order.energyEstimateWh = Math.round(energyEstimateWh * 10) / 10;
      order.estimatedDeliveryTime = new Date(
        this.startMs + (this.simTimeSec + route.estimatedDurationSec + 120) * 1000
      ).toISOString();
      this.transitionOrder(order, 'ASSIGNED', `Assigned to ${child.id} by swarm scoring.`);
    }
    this.addEvent(
      'MISSION_ASSIGNED',
      'INFO',
      `${child.id} assigned ${orders.length} order(s): ${orders.map((o) => o.orderId).join(', ')}.`,
      { droneId: child.id, orderId: primary.orderId, data: { missionId } }
    );
    this.addDecision({
      droneId: child.id,
      action: 'ASSIGN_MISSION',
      reason: `Selected ${primary.orderId} (${primary.priority}) with ${orders.length > 1 ? `${orders.length - 1} grouped order(s); ` : ''}energy ${energyEstimateWh.toFixed(0)} Wh within usable reserve; route risk ${route.risk}.`,
      orderIds: orders.map((o) => o.orderId),
      score: Math.round(energyEstimateWh),
    });
  }

  private finishPickup(child: ChildDrone): void {
    const mission = child.missionId ? this.missions.get(child.missionId) : null;
    if (!mission) return;
    const orders = mission.orderIds.map((id) => this.orders.get(id)).filter(Boolean) as DeliveryOrder[];
    for (const order of orders) {
      if (order.status === 'ASSIGNED' || order.status === 'PICKUP_PENDING') {
        this.transitionOrder(order, 'PICKED_UP', `Pickup confirmed by ${child.id}.`);
      }
    }
    child.status = 'PICKUP_CONFIRMED';
    child.lastEvent = 'Pickup confirmed.';
    mission.stage = 'TO_DELIVERY';
    mission.notes.push('Pickup confirmed at synthetic public-area node.');
    const toDelivery = buildRoute(this.world, child.position, mission.delivery, {
      cruiseAltAglM: 70,
      endAltAglM: 25,
      endKind: 'DELIVERY',
      payloadKg: child.payloadKg,
      windMps: this.weather.windSpeedMps,
      sohPct: child.battery.sohPct,
      startAltAglM: child.position.altAglM,
      label: `${mission.id} delivery`,
    });
    toDelivery.missionId = mission.id;
    child.route = toDelivery;
    child.status = 'TO_DELIVERY';
    mission.route = toDelivery;
    for (const order of orders) {
      if (order.status === 'PICKED_UP') this.transitionOrder(order, 'IN_TRANSIT', 'En route to delivery point.');
    }
    this.addEvent('PICKUP_CONFIRMED', 'INFO', `${child.id} confirmed pickup for ${orders.length} order(s).`, {
      droneId: child.id,
      orderId: orders[0]?.orderId,
    });
  }

  private onChildRouteComplete(child: ChildDrone): void {
    const mission = child.missionId ? this.missions.get(child.missionId) : null;
    if (child.status === 'RETURNING' || child.route?.waypoints[child.route.waypoints.length - 1]?.kind === 'LANDING') {
      child.status = 'RECOVERING';
      this.serviceTimers.set(child.id, { until: this.simTimeSec + 8, action: 'DOCK' });
      child.lastEvent = 'Recovery point reached; docking.';
      this.addEvent('RECOVERY_ARRIVED', 'INFO', `${child.id} arrived at ${child.currentHubId}.`, { droneId: child.id });
      return;
    }
    if (!mission) return;
    if (mission.stage === 'TO_PICKUP') {
      mission.stage = 'PICKUP';
      const orders = mission.orderIds.map((id) => this.orders.get(id)).filter(Boolean) as DeliveryOrder[];
      for (const order of orders) {
        if (order.status === 'ASSIGNED') this.transitionOrder(order, 'PICKUP_PENDING', 'Aircraft hovering at pickup point.');
      }
      child.status = 'PICKUP_CONFIRMED';
      child.lastEvent = 'At pickup point; confirming package attachment.';
      this.serviceTimers.set(child.id, { until: this.simTimeSec + 12, action: 'PICKUP_DONE' });
      return;
    }
    if (mission.stage === 'TO_DELIVERY') {
      mission.stage = 'DELIVERY';
      const orders = mission.orderIds.map((id) => this.orders.get(id)).filter(Boolean) as DeliveryOrder[];
      for (const order of orders) {
        if (order.status === 'IN_TRANSIT') this.transitionOrder(order, 'DELIVERY_PENDING', 'At delivery point; winch pre-check required.');
      }
      child.status = 'DELIVERING';
      child.lastEvent = 'Delivery point reached; starting winch pre-check.';
      this.startWinch(child);
      return;
    }
    if (mission.stage === 'RETURNING') {
      mission.stage = 'COMPLETE';
      mission.completedAtSec = this.simTimeSec;
      child.status = 'RECOVERING';
      this.serviceTimers.set(child.id, { until: this.simTimeSec + 8, action: 'DOCK' });
      child.lastEvent = 'Recovery point reached; docking.';
      this.addEvent('RECOVERY_ARRIVED', 'INFO', `${child.id} arrived at ${child.currentHubId}.`, { droneId: child.id });
      return;
    }
  }

  // ---------------------------------------------------------------------------
  // Winch
  // ---------------------------------------------------------------------------

  private startWinch(child: ChildDrone): void {
    const mission = child.missionId ? this.missions.get(child.missionId) : null;
    if (!mission) return;
    const order = this.orders.get(mission.orderIds[0]);
    child.winch = {
      state: 'PRECHECK',
      cableLengthM: 0,
      packageAltAglM: child.position.altAglM,
      loadKg: child.payloadKg,
      contact: false,
      abortReason: null,
      startedAtSec: this.simTimeSec,
      elapsedSec: 0,
      deliveryPoint: mission.delivery,
      windMps: this.weather.windSpeedMps,
      exclusionZoneClear: order ? !this.isObstructed(order.orderId) : true,
      attachmentConfirmed: true,
    };
    child.lastEvent = 'Winch pre-check started.';
    this.addEvent('WINCH_PRECHECK', 'INFO', `${child.id} winch pre-check at delivery point.`, {
      droneId: child.id,
      orderId: order?.orderId,
    });
  }

  private updateWinch(child: ChildDrone, dt: number): void {
    const w = child.winch;
    const mission = child.missionId ? this.missions.get(child.missionId) : null;
    if (!mission) return;
    w.elapsedSec += dt;
    this.hoverEnergy(child, dt);
    const obstructed = mission.orderIds.some((id) => this.isObstructed(id));
    w.exclusionZoneClear = !obstructed;
    w.windMps = this.weather.windSpeedMps;

    if (w.state === 'PRECHECK') {
      if (w.elapsedSec >= 5) {
        if (this.weather.windSpeedMps > this.weather.winchWindLimitMps) {
          this.abortWinch(child, `Wind ${this.weather.windSpeedMps.toFixed(1)} m/s exceeds winch limit ${this.weather.winchWindLimitMps} m/s.`);
          return;
        }
        if (obstructed) {
          this.abortWinch(child, 'Simulated person or obstruction inside the delivery exclusion zone.');
          return;
        }
        if (!w.attachmentConfirmed) {
          this.abortWinch(child, 'Cargo attachment not confirmed.');
          return;
        }
        w.state = 'LOWERING';
        this.addEvent('WINCH_LOWERING', 'INFO', `${child.id} lowering package under controlled winch.`, { droneId: child.id });
      }
      return;
    }
    if (w.state === 'LOWERING') {
      if (obstructed) {
        this.abortWinch(child, 'Exclusion zone became occupied during lowering.');
        return;
      }
      if (this.weather.windSpeedMps > this.weather.winchWindLimitMps) {
        this.abortWinch(child, 'Wind exceeded winch envelope during lowering.');
        return;
      }
      w.cableLengthM = Math.min(30, w.cableLengthM + 0.8 * dt);
      w.packageAltAglM = Math.max(2, child.position.altAglM - w.cableLengthM);
      if (w.packageAltAglM <= 2.05) {
        w.state = 'GROUND_CONTACT';
        w.contact = true;
        w.elapsedSec = 0;
        this.addEvent('WINCH_GROUND_CONTACT', 'INFO', `${child.id} package reached simulated ground contact.`, { droneId: child.id });
      }
      return;
    }
    if (w.state === 'GROUND_CONTACT') {
      if (obstructed) {
        this.abortWinch(child, 'Exclusion zone occupied before release.');
        return;
      }
      if (w.elapsedSec >= 3) {
        w.state = 'RELEASING';
        w.elapsedSec = 0;
      }
      return;
    }
    if (w.state === 'RELEASING') {
      if (w.elapsedSec >= 3) {
        this.completeDelivery(child);
        w.state = 'RETRACTING';
        w.elapsedSec = 0;
        w.loadKg = 0;
        this.addEvent('WINCH_RETRACTING', 'INFO', `${child.id} package released; retracting cable.`, { droneId: child.id });
      }
      return;
    }
    if (w.state === 'RETRACTING') {
      w.cableLengthM = Math.max(0, w.cableLengthM - 1.2 * dt);
      if (w.cableLengthM <= 0) {
        w.state = 'COMPLETE';
        w.elapsedSec = 0;
        this.addEvent('WINCH_COMPLETE', 'INFO', `${child.id} winch cycle complete.`, { droneId: child.id });
        this.sendToRecovery(child, 'Delivery complete; selecting recovery option.');
      }
      return;
    }
  }

  private completeDelivery(child: ChildDrone): void {
    const mission = child.missionId ? this.missions.get(child.missionId) : null;
    if (!mission) return;
    const orders = mission.orderIds.map((id) => this.orders.get(id)).filter(Boolean) as DeliveryOrder[];
    for (const order of orders) {
      if (order.status === 'DELIVERY_PENDING') {
        order.actualDeliveryTime = new Date(this.startMs + this.simTimeSec * 1000).toISOString();
        this.transitionOrder(order, 'DELIVERED', `Winch delivery completed by ${child.id} after ground-contact confirmation.`);
      }
    }
    child.deliveredCount += orders.length;
    child.missionsCompleted += 1;
    child.payloadKg = 0;
    child.status = 'DELIVERED';
    child.lastEvent = 'Delivery confirmed.';
    mission.stage = 'COMPLETE';
    mission.completedAtSec = this.simTimeSec;
    this.addEvent('DELIVERY_COMPLETE', 'INFO', `${child.id} completed ${orders.length} delivery(ies).`, {
      droneId: child.id,
      orderId: orders[0]?.orderId,
    });
    this.addDecision({
      droneId: child.id,
      action: 'DELIVERY_COMPLETE',
      reason: 'Package lowered by winch, ground contact confirmed, cargo released, cable retracted. Order marked DELIVERED.',
      orderIds: orders.map((o) => o.orderId),
    });
  }

  private abortWinch(child: ChildDrone, reason: string): void {
    const w = child.winch;
    w.state = 'ABORTED';
    w.abortReason = reason;
    w.elapsedSec = 0;
    const mission = child.missionId ? this.missions.get(child.missionId) : null;
    if (mission) {
      mission.stage = 'ABORTED';
      mission.completedAtSec = this.simTimeSec;
      mission.notes.push(`Winch aborted: ${reason}`);
      const orders = mission.orderIds.map((id) => this.orders.get(id)).filter(Boolean) as DeliveryOrder[];
      for (const order of orders) {
        order.failureReason = reason;
        order.attempts += 1;
        if (order.status === 'DELIVERY_PENDING' || order.status === 'IN_TRANSIT' || order.status === 'PICKED_UP') {
          this.transitionOrder(order, 'FAILED', `Delivery aborted: ${reason}`);
        } else if (order.status === 'ASSIGNED' || order.status === 'PICKUP_PENDING') {
          this.transitionOrder(order, 'READY_FOR_ASSIGNMENT', `Mission aborted before pickup: ${reason}`);
        }
      }
    }
    child.status = 'RETURNING';
    child.lastEvent = `Winch aborted: ${reason}`;
    this.addAlert('WARNING', child.id, 'WINCH_ABORTED', `${child.id} winch aborted: ${reason}`, {
      droneId: child.id,
      orderId: mission?.orderIds[0],
    });
    this.sendToRecovery(child, `Delivery aborted: ${reason}`);
  }

  // ---------------------------------------------------------------------------
  // Recovery + energy
  // ---------------------------------------------------------------------------

  private bestRecoveryOption(
    child: ChildDrone,
    from: LatLon,
    payloadKg: number,
    requireFeasible = true
  ): { hub: HubState; energyWh: number; distanceM: number } | null {
    const options: { hub: HubState; energyWh: number; distanceM: number }[] = [];
    for (const hub of this.hubs.values()) {
      if (!hub.available || !hub.simulationUsable) continue;
      if (hub.occupied >= hub.capacity && hub.id !== PRIMARY_BASE.id) continue;
      const route = routeToHub(this.world, from, hub, {
        payloadKg,
        windMps: this.weather.windSpeedMps,
        sohPct: child.battery.sohPct,
        cruiseAltAglM: 70,
        startAltAglM: child.position.altAglM,
      });
      options.push({ hub, energyWh: route.estimatedEnergyWh, distanceM: route.distanceM });
    }
    if (!options.length) return null;
    const reserve = reserveWh('CHILD', child.battery.capacityWh);
    const usable = child.battery.remainingWh - reserve;
    const candidates = requireFeasible ? options.filter((o) => o.energyWh <= usable) : options;
    if (!candidates.length) return null;
    candidates.sort((a, b) => {
      const aPrimary = a.hub.id === PRIMARY_BASE.id ? -180 : 0;
      const bPrimary = b.hub.id === PRIMARY_BASE.id ? -180 : 0;
      const aScore = a.energyWh + a.distanceM / 18 + aPrimary;
      const bScore = b.energyWh + b.distanceM / 18 + bPrimary;
      return aScore - bScore;
    });
    return candidates[0];
  }

  private sendToRecovery(child: ChildDrone, reason: string): void {
    if (child.status === 'LOADED' || child.status === 'CHARGING' || child.status === 'DOCKED') return;
    if (child.status === 'EMERGENCY') return;
    if (child.status === 'RETURNING' && child.route) {
      const target = child.currentHubId ? this.hubs.get(child.currentHubId) : null;
      if (target?.available) return;
    }
    const option = this.bestRecoveryOption(child, child.position, child.payloadKg);
    if (!option) {
      child.status = 'EMERGENCY';
      child.winch = { ...this.emptyWinch(), abortReason: 'No verified reachable recovery option.' };
      this.addAlert(
        'CRITICAL',
        child.id,
        'NO_RECOVERY_OPTION',
        `${child.id}: no verified reachable recovery hub within energy reserve. Holding emergency state; no landing site is invented.`,
        { droneId: child.id }
      );
      this.addEvent('EMERGENCY_HOLD', 'CRITICAL', `${child.id} entered emergency hold: ${reason}`, { droneId: child.id });
      return;
    }
    child.status = 'RETURNING';
    child.currentHubId = option.hub.id;
    child.route = routeToHub(this.world, child.position, option.hub, {
      payloadKg: child.payloadKg,
      windMps: this.weather.windSpeedMps,
      sohPct: child.battery.sohPct,
      cruiseAltAglM: 70,
      startAltAglM: child.position.altAglM,
    });
    child.route.missionId = child.missionId;
    const mission = child.missionId ? this.missions.get(child.missionId) : null;
    if (mission && mission.stage !== 'COMPLETE' && mission.stage !== 'ABORTED') {
      mission.stage = 'RETURNING';
      mission.notes.push(`Recovery to ${option.hub.id}: ${reason}`);
    }
    child.lastEvent = `Returning to ${option.hub.id}: ${reason}`;
    this.addDecision({
      droneId: child.id,
      action: 'RECOVER',
      reason: `${reason} Selected ${option.hub.name} (${option.energyWh.toFixed(0)} Wh estimated, ${Math.round(option.distanceM)} m). Safety reserve maintained.`,
      orderIds: mission?.orderIds ?? [],
    });
    this.addEvent('RECOVERY_SELECTED', 'WARNING', `${child.id} returning to ${option.hub.id}. ${reason}`, {
      droneId: child.id,
      data: { hubId: option.hub.id, energyWh: option.energyWh },
    });
  }

  private finishRecovery(child: ChildDrone): void {    const hub = child.currentHubId ? this.hubs.get(child.currentHubId) : null;
    child.route = null;
    child.status = 'CHARGING';
    child.position.altAglM = 0;
    child.position.speedMps = 0;
    child.position.groundElevM = this.world.elevationAt(child.position.lat, child.position.lon);
    child.position.altitudeMslM = child.position.groundElevM;
    child.lastEvent = `Docked at ${hub?.id ?? 'unknown hub'} and charging.`;
    if (hub) {
      hub.occupied = Math.min(hub.capacity, hub.occupied + 1);
      hub.recoveryEvents += 1;
    }
    const mission = child.missionId ? this.missions.get(child.missionId) : null;
    if (mission) {
      mission.stage = 'COMPLETE';
      if (mission.completedAtSec === null) mission.completedAtSec = this.simTimeSec;
    }
    child.missionId = null;
    child.assignedOrderId = null;
    this.addEvent('DOCKED', 'INFO', `${child.id} docked at ${hub?.id ?? 'hub'}; charging.`, {
      droneId: child.id,
      data: { hubId: hub?.id },
    });
  }

  private checkEnergyAndSafety(): void {
    const childLimit = CHILD_SPEC.maxWindMps;
    for (const child of this.children.values()) {
      if (
        child.status === 'LOADED' ||
        child.status === 'CHARGING' ||
        child.status === 'DOCKED' ||
        child.status === 'MAINTENANCE' ||
        child.status === 'OFFLINE' ||
        child.status === 'EMERGENCY' ||
        child.status === 'COMM_LOSS'
      )
        continue;
      if (this.weather.windSpeedMps > childLimit && child.status !== 'RETURNING' && child.status !== 'RECOVERING') {
        this.addAlert('WARNING', child.id, 'WIND_LIMIT', `${child.id}: wind ${this.weather.windSpeedMps.toFixed(1)} m/s exceeds child limit. Mission re-evaluated.`, { droneId: child.id });
        if (child.winch.state !== 'IDLE' && child.winch.state !== 'COMPLETE' && child.winch.state !== 'ABORTED') {
          this.abortWinch(child, 'Wind limit exceeded during delivery.');
        }
        this.sendToRecovery(child, 'Adverse wind exceeds configured child operating envelope.');
        continue;
      }
      if (child.status === 'RETURNING' || child.status === 'RECOVERING') continue;
      const option = this.bestRecoveryOption(child, child.position, child.payloadKg, false);
      const reserve = reserveWh('CHILD', child.battery.capacityWh);
      if (!option) {
        child.status = 'EMERGENCY';
        this.addAlert('CRITICAL', child.id, 'NO_SAFE_RECOVERY', `${child.id}: no verified reachable hub with energy reserve. Emergency hold; operator action required.`, { droneId: child.id });
        continue;
      }
      // Keep an operational margin above the hard reserve: recover while a
      // verified hub is still reachable rather than waiting for a breach.
      if (option.energyWh + reserve * 1.15 > child.battery.remainingWh) {
        if (child.winch.state !== 'IDLE' && child.winch.state !== 'COMPLETE' && child.winch.state !== 'ABORTED') {
          this.abortWinch(child, 'Insufficient energy margin to complete delivery and recover.');
        }
        const mission = child.missionId ? this.missions.get(child.missionId) : null;
        if (mission && mission.stage !== 'RETURNING' && mission.stage !== 'COMPLETE' && mission.stage !== 'ABORTED') {
          const orders = mission.orderIds.map((id) => this.orders.get(id)).filter(Boolean) as DeliveryOrder[];
          for (const order of orders) {
            if (order.status === 'ASSIGNED' || order.status === 'PICKUP_PENDING') {
              order.assignedDroneId = null;
              this.transitionOrder(order, 'READY_FOR_ASSIGNMENT', 'Mission aborted for energy reserve; order returned to queue.');
            } else if (
              order.status === 'PICKED_UP' ||
              order.status === 'IN_TRANSIT' ||
              order.status === 'DELIVERY_PENDING'
            ) {
              order.assignedDroneId = null;
              this.transitionOrder(order, 'FAILED', 'Mission aborted for energy reserve before delivery; package recovery required.');
            }
          }
          mission.stage = 'ABORTED';
          mission.notes.push('Aborted for energy reserve before delivery.');
          child.missionId = null;
          child.assignedOrderId = null;
          child.payloadKg = 0;
        }
        this.sendToRecovery(child, 'Energy reserve would be violated by continuing the mission.');
        this.addAlert('WARNING', child.id, 'ENERGY_RESERVE', `${child.id}: predicted energy to recovery plus reserve exceeds remaining energy. Returning early.`, {
          droneId: child.id,
          data: { energyToHubWh: option.energyWh, reserveWh: reserve, remainingWh: child.battery.remainingWh },
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Incidents
  // ---------------------------------------------------------------------------

  private applyIncidents(): void {
    while (this.incidentIndex < this.bundle.incidents.length) {
      const inc = this.bundle.incidents[this.incidentIndex];
      if (inc.atSec > this.simTimeSec) break;
      this.incidentIndex += 1;
      this.applyIncident(inc);
    }
  }

  applyIncident(inc: { type: string; targetId: string | null; durationSec: number; note: string; id?: string }): void {
    if (inc.type === 'COMM_LOSS') {
      const child = inc.targetId ? this.children.get(inc.targetId) : this.pickActiveChild();
      if (!child || child.status === 'OFFLINE' || child.status === 'LOADED') return;
      this.commPrevStatus.set(child.id, child.status);
      child.commLossUntilSec = this.simTimeSec + inc.durationSec;
      child.commQualityPct = 4;
      child.status = 'COMM_LOSS';
      child.lastEvent = 'Simulated communication loss; safe-state hold.';
      this.addAlert('WARNING', child.id, 'COMM_LOSS', `${child.id} communication loss. Safe-state hold; winch inhibited.`, { droneId: child.id });
      return;
    }
    if (inc.type === 'HUB_OUTAGE') {
      const hub = inc.targetId ? this.hubs.get(inc.targetId) : null;
      if (!hub) return;
      hub.available = false;
      hub.verificationStatus = 'SIMULATION_CANDIDATE_NOT_APPROVED';
      hub.notes.push(`Simulated outage at ${new Date(this.startMs + this.simTimeSec * 1000).toISOString()}.`);
      this.addAlert('WARNING', hub.id, 'HUB_OUTAGE', `${hub.id} simulated outage. Excluded from recovery ranking.`, { data: { hubId: hub.id } });
      for (const child of this.children.values()) {
        if (child.currentHubId === hub.id && child.status === 'RETURNING' && child.route) {
          this.sendToRecovery(child, `${hub.id} became unavailable during recovery.`);
        }
      }
      // Reopen after duration.
      this.pendingHubReopen.set(hub.id, this.simTimeSec + inc.durationSec);
      return;
    }
    if (inc.type === 'WIND_GUST') {
      this.gustDelta = 4.5;
      this.gustUntil = this.simTimeSec + inc.durationSec;
      this.weather.windSpeedMps = Math.round((this.baseWeather.windSpeedMps + this.gustDelta) * 10) / 10;
      this.weather.gustMps = Math.round(this.weather.windSpeedMps * 1.5 * 10) / 10;
      this.weather.updatedAt = new Date().toISOString();
      this.addAlert('WARNING', 'WEATHER', 'WIND_GUST', `Simulated wind gust: ${this.weather.windSpeedMps.toFixed(1)} m/s. Missions re-evaluated.`);
      return;
    }
    if (inc.type === 'PERSON_INTRUSION') {
      const delivering = [...this.children.values()].find(
        (c) => c.winch.state !== 'IDLE' && c.winch.state !== 'COMPLETE' && c.winch.state !== 'ABORTED'
      );
      const child = delivering ?? this.pickActiveChild();
      const mission = child?.missionId ? this.missions.get(child.missionId) : null;
      const orderId = mission?.orderIds[0];
      if (orderId) {
        this.orderObstructions.set(orderId, this.simTimeSec + inc.durationSec);
        this.addAlert('WARNING', child!.id, 'EXCLUSION_ZONE', `Simulated person/obstruction at delivery point for ${orderId}. No cargo release.`, {
          droneId: child!.id,
          orderId,
        });
        if (child && child.winch.state !== 'IDLE' && child.winch.state !== 'COMPLETE' && child.winch.state !== 'ABORTED') {
          this.abortWinch(child, 'Simulated person entered the controlled delivery exclusion zone.');
        }
      }
      return;
    }
    if (inc.type === 'BATTERY_DEGRADATION') {
      const child = inc.targetId ? this.children.get(inc.targetId) : this.pickActiveChild();
      if (!child) return;
      child.battery.sohPct = Math.max(60, Math.round((child.battery.sohPct - 5) * 10) / 10);
      child.healthPct = Math.max(50, Math.round((child.healthPct - 4) * 10) / 10);
      this.addAlert('WARNING', child.id, 'BATTERY_DEGRADATION', `${child.id} simulated state-of-health degradation to ${child.battery.sohPct}%.`, { droneId: child.id });
      return;
    }
    if (inc.type === 'URGENT_ORDER') {
      const candidate = [...this.orders.values()].find(
        (o) => o.status === 'READY_FOR_ASSIGNMENT' && !o.assignedDroneId
      );
      if (!candidate) return;
      candidate.priority = 'CRITICAL';
      candidate.deadline = new Date(this.startMs + (this.simTimeSec + 1800) * 1000).toISOString();
      candidate.history.push({
        status: candidate.status,
        at: new Date().toISOString(),
        simTimeSec: this.simTimeSec,
        note: 'Simulated urgent-demand injection; priority escalated.',
      });
      this.addAlert('WARNING', 'DEMAND', 'URGENT_ORDER', `Simulated urgent order ${candidate.orderId} injected with 30-minute deadline.`, { orderId: candidate.orderId });
    }
  }

  private pendingHubReopen = new Map<string, number>();

  private expireGust(): void {
    if (this.gustUntil && this.simTimeSec >= this.gustUntil) {
      this.gustUntil = 0;
      this.gustDelta = 0;
      this.weather = { ...structuredClone(this.baseWeather), updatedAt: new Date().toISOString() };
      this.addEvent('WEATHER_RESTORED', 'INFO', 'Simulated wind gust ended; weather reverted to scenario baseline.');
    }
    for (const [hubId, at] of this.pendingHubReopen) {
      if (this.simTimeSec >= at) {
        const hub = this.hubs.get(hubId);
        if (hub) {
          hub.available = true;
          hub.notes.push('Simulated outage cleared.');
          this.addEvent('HUB_RESTORED', 'INFO', `${hubId} simulated outage cleared.`);
        }
        this.pendingHubReopen.delete(hubId);
      }
    }
  }

  private pickActiveChild(): ChildDrone | null {
    const active = [...this.children.values()].filter(
      (c) => c.status !== 'OFFLINE' && c.status !== 'DOCKED' && c.status !== 'LOADED'
    );
    if (!active.length) return null;
    return active[this.rng.int(0, active.length - 1)];
  }

  // ---------------------------------------------------------------------------
  // Analytics + state
  // ---------------------------------------------------------------------------

  private computeKpis(): Kpis {
    const all = [...this.orders.values()];
    const completed = all.filter((o) => o.status === 'DELIVERED');
    const failed = all.filter((o) => o.status === 'FAILED' || o.status === 'CANCELLED');
    const pending = all.filter((o) => ['NEW', 'WAITING', 'VALIDATING', 'READY_FOR_ASSIGNMENT'].includes(o.status));
    const active = all.filter((o) =>
      ['ASSIGNED', 'PICKUP_PENDING', 'PICKED_UP', 'IN_TRANSIT', 'DELIVERY_PENDING'].includes(o.status)
    );
    const assigned = all.filter((o) => o.assignedDroneId !== null);
    const available = [...this.children.values()].filter((c) =>
      ['AVAILABLE', 'DEPLOYED', 'READY_FOR_MISSION'].includes(c.status)
    );
    const activeFleet = [...this.children.values()].filter((c) =>
      ['ASSIGNED', 'TO_PICKUP', 'PICKUP_CONFIRMED', 'TO_DELIVERY', 'DELIVERING', 'RETURNING', 'RECOVERING'].includes(c.status)
    );
    const avgDeliveryMinutes = completed.length
      ? Math.round(
          (completed.reduce((sum, o) => {
            if (!o.actualDeliveryTime) return sum;
            return sum + (new Date(o.actualDeliveryTime).getTime() - new Date(o.createdAt).getTime()) / 60000;
          }, 0) /
            completed.length) *
            10
        ) / 10
      : null;
    const onTime = completed.filter(
      (o) => o.actualDeliveryTime && new Date(o.actualDeliveryTime).getTime() <= new Date(o.deadline).getTime()
    ).length;
    const utilization =
      this.children.size && this.simTimeSec > 0
        ? Math.round(
            ([...this.busySeconds.values()].reduce((a, b) => a + b, 0) /
              (this.simTimeSec * this.children.size)) *
              1000
          ) / 10
        : 0;
    const cost = completed.length
      ? Math.round((completed.length * 0.35 + (this.totalEnergyWh / 1000) * 0.12) / completed.length * 100) / 100
      : null;
    return {
      ordersTotal: all.length,
      ordersCompleted: completed.length,
      ordersFailed: failed.length,
      ordersPending: pending.length,
      ordersActive: active.length,
      ordersAssigned: assigned.length,
      fleetAvailable: available.length,
      fleetActive: activeFleet.length,
      avgDeliveryMinutes,
      totalEnergyWh: Math.round(this.totalEnergyWh * 10) / 10,
      utilizationPct: Math.min(100, utilization),
      recoveryEvents: [...this.hubs.values()].reduce((s, h) => s + h.recoveryEvents, 0),
      motherTrips: this.mother.batchTrips,
      costPerDeliveryUsd: cost,
      onTimePct: completed.length ? Math.round((onTime / completed.length) * 1000) / 10 : null,
    };
  }

  private recordTelemetry(): void {
    for (const child of this.children.values()) {
      const list = this.telemetry.get(child.id) ?? [];
      list.push({
        simTimeSec: this.simTimeSec,
        lat: child.position.lat,
        lon: child.position.lon,
        altAglM: child.position.altAglM,
        socPct: child.battery.socPct,
        speedMps: child.position.speedMps,
        status: child.status,
        remainingWh: Math.round(child.battery.remainingWh * 10) / 10,
      });
      if (list.length > 720) list.splice(0, list.length - 720);
      this.telemetry.set(child.id, list);
    }
  }

  private recordReplay(): void {
    this.replay.push({
      t: this.simTimeSec,
      drones: [...this.children.values()].map((c) => ({
        id: c.id,
        lat: c.position.lat,
        lon: c.position.lon,
        alt: c.position.altAglM,
        status: c.status,
      })),
      mother: {
        lat: this.mother.position.lat,
        lon: this.mother.position.lon,
        alt: this.mother.position.altAglM,
        status: this.mother.status,
      },
      delivered: this.kpis.ordersCompleted,
    });
    if (this.replay.length > 6000) this.replay.splice(0, this.replay.length - 6000);
  }

  private cleanup(): void {
    for (const child of this.children.values()) {
      if (child.battery.tempC > 48) {
        child.healthPct = Math.max(0, child.healthPct - 0.2);
        child.maintenanceRequired = true;
      }
      if (child.healthPct < 60 && child.status === 'READY_FOR_MISSION') {
        child.status = 'MAINTENANCE';
        this.serviceTimers.set(child.id, { until: this.simTimeSec + 600, action: 'MAINTENANCE_DONE' });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Public queries
  // ---------------------------------------------------------------------------

  getOrders(): DeliveryOrder[] {
    return [...this.orders.values()];
  }

  getOrder(id: string): DeliveryOrder | undefined {
    return this.orders.get(id);
  }

  getChild(id: string): ChildDrone | undefined {
    return this.children.get(id);
  }

  getHub(id: string): HubState | undefined {
    return this.hubs.get(id);
  }

  getMissions(): Mission[] {
    return [...this.missions.values()];
  }

  getTelemetry(droneId: string): TelemetrySample[] {
    return this.telemetry.get(droneId) ?? [];
  }

  getReplay(): ReplayFrame[] {
    return this.replay;
  }

  assignForTest(droneId: string, orderId: string): { ok: boolean; missionId?: string; reason?: string } {
    const child = this.children.get(droneId);
    if (!child) return { ok: false, reason: 'unknown drone' };
    if (child.missionId) return { ok: false, reason: 'drone already has an active mission' };
    const order = this.orders.get(orderId);
    if (!order) return { ok: false, reason: 'unknown order' };
    if (order.assignedDroneId) return { ok: false, reason: 'order already assigned' };
    if (order.packageWeightKg > child.maxPayloadKg - child.payloadKg) {
      return { ok: false, reason: 'package exceeds payload capacity' };
    }
    if (order.status !== 'READY_FOR_ASSIGNMENT') {
      return { ok: false, reason: `order status ${order.status} is not assignable` };
    }
    const evaluation = this.evaluateOrderForDrone(child, order);
    this.createMission(child, [order], evaluation.energy);
    const mission = child.missionId ? this.missions.get(child.missionId) : null;
    return mission ? { ok: true, missionId: mission.id } : { ok: false, reason: 'assignment rejected by safety checks' };
  }

  recoveryOptionsForTest(droneId: string): { hubId: string; energyWh: number; distanceM: number; available: boolean }[] {
    const child = this.children.get(droneId);
    if (!child) return [];
    const options: { hubId: string; energyWh: number; distanceM: number; available: boolean }[] = [];
    for (const hub of this.hubs.values()) {
      if (!hub.available || !hub.simulationUsable) continue;
      const route = routeToHub(this.world, child.position, hub, {
        payloadKg: child.payloadKg,
        windMps: this.weather.windSpeedMps,
        sohPct: child.battery.sohPct,
        cruiseAltAglM: 70,
        startAltAglM: child.position.altAglM,
      });
      options.push({
        hubId: hub.id,
        energyWh: route.estimatedEnergyWh,
        distanceM: route.distanceM,
        available: true,
      });
    }
    return options;
  }

  getAnalytics() {
    const orders = [...this.orders.values()];
    const byWard = new Map<string, { total: number; delivered: number; failed: number }>();
    for (const o of orders) {
      const row = byWard.get(o.deliveryZone) ?? { total: 0, delivered: 0, failed: 0 };
      row.total += 1;
      if (o.status === 'DELIVERED') row.delivered += 1;
      if (o.status === 'FAILED') row.failed += 1;
      byWard.set(o.deliveryZone, row);
    }
    const byPriority = new Map<string, { total: number; delivered: number }>();
    for (const o of orders) {
      const row = byPriority.get(o.priority) ?? { total: 0, delivered: 0 };
      row.total += 1;
      if (o.status === 'DELIVERED') row.delivered += 1;
      byPriority.set(o.priority, row);
    }
    const failureReasons = new Map<string, number>();
    for (const o of orders) {
      if (o.status === 'FAILED') {
        const key = o.failureReason ?? 'Unknown';
        failureReasons.set(key, (failureReasons.get(key) ?? 0) + 1);
      }
    }
    return {
      kpis: this.kpis,
      byWard: [...byWard.entries()].map(([zone, v]) => ({ zone, ...v })),
      byPriority: [...byPriority.entries()].map(([priority, v]) => ({ priority, ...v })),
      failureReasons: [...failureReasons.entries()].map(([reason, count]) => ({ reason, count })),
      energyPerDrone: [...this.children.values()].map((c) => ({
        id: c.id,
        energyWh: Math.round(c.flightTimeSec * 250 / 3600),
        socPct: c.battery.socPct,
        delivered: c.deliveredCount,
      })),
      hubUsage: [...this.hubs.values()].map((h) => ({
        id: h.id,
        recoveryEvents: h.recoveryEvents,
        occupied: h.occupied,
        capacity: h.capacity,
        available: h.available,
      })),
      motherTrips: this.mother.batchTrips,
      totalEnergyWh: Math.round(this.totalEnergyWh * 10) / 10,
      simTimeSec: this.simTimeSec,
    };
  }

  getState(): SimState {
    const state: SimState = {
      scenarioId: this.scenarioId,
      seed: this.bundle.config.seed,
      checksum: this.bundle.checksum,
      status: this.status,
      simTimeSec: this.simTimeSec,
      simClockIso: new Date(this.startMs + this.simTimeSec * 1000).toISOString(),
      speed: this.speed,
      config: this.bundle.config,
      mother: structuredClone(this.mother),
      children: [...this.children.values()].map((c) => structuredClone(c)),
      hubs: [...this.hubs.values()].map((h) => structuredClone(h)),
      missions: [...this.missions.values()]
        .sort((a, b) => b.startedAtSec - a.startedAtSec)
        .slice(0, 80)
        .map((m) => structuredClone(m)),
      batches: structuredClone(this.batches),
      kpis: structuredClone(this.kpis),
      alerts: this.alerts.slice(-40).map((a) => structuredClone(a)),
      events: this.events.slice(-120).map((e) => structuredClone(e)),
      decisions: this.decisions.slice(-80).map((d) => structuredClone(d)),
      weather: structuredClone(this.weather),
      airspace: AIRSPACE_DISCLAIMER,
      safety: {
        simulationMode: true,
        liveFlightMode: false,
        message: SAFETY_MESSAGE,
      },
      startedAt: this.startedAt,
      lastUpdated: this.lastUpdated,
    };
    return state;
  }

  // ---------------------------------------------------------------------------
  // Events, alerts, decisions
  // ---------------------------------------------------------------------------

  addEvent(
    type: string,
    severity: SimEvent['severity'],
    message: string,
    extra: { droneId?: string; orderId?: string; data?: Record<string, unknown> } = {}
  ): void {
    this.eventCounter += 1;
    const event: SimEvent = {
      id: `EVT-${this.eventCounter}`,
      at: new Date(this.startMs + this.simTimeSec * 1000).toISOString(),
      simTimeSec: this.simTimeSec,
      type,
      severity,
      message,
      ...extra,
    };
    this.events.push(event);
    if (this.events.length > 1000) this.events.splice(0, this.events.length - 1000);
  }

  addAlert(
    severity: Alert['severity'],
    source: string,
    code: string,
    message: string,
    data?: Record<string, unknown>
  ): void {
    this.eventCounter += 1;
    const alert: Alert = {
      id: `ALR-${this.eventCounter}`,
      at: new Date(this.startMs + this.simTimeSec * 1000).toISOString(),
      simTimeSec: this.simTimeSec,
      severity,
      source,
      code,
      message,
      acknowledged: false,
      data,
    };
    this.alerts.push(alert);
    if (this.alerts.length > 200) this.alerts.splice(0, this.alerts.length - 200);
    this.addEvent(code, severity, message, { droneId: data?.droneId as string | undefined, orderId: data?.orderId as string | undefined, data });
  }

  addDecision(input: Omit<MissionDecision, 'at' | 'simTimeSec'>): void {
    this.decisions.push({
      ...input,
      at: new Date(this.startMs + this.simTimeSec * 1000).toISOString(),
      simTimeSec: this.simTimeSec,
    });
    if (this.decisions.length > 500) this.decisions.splice(0, this.decisions.length - 500);
  }

  transitionOrder(order: DeliveryOrder, next: OrderStatus, note: string): void {
    if (order.status === next) return;
    const allowed = ORDER_TRANSITIONS[order.status] ?? [];
    if (!allowed.includes(next)) {
      throw new Error(`Invalid order transition ${order.orderId}: ${order.status} -> ${next}`);
    }
    order.status = next;
    order.history.push({
      status: next,
      at: new Date(this.startMs + this.simTimeSec * 1000).toISOString(),
      simTimeSec: this.simTimeSec,
      note,
    });
    if (next === 'FAILED') {
      order.failureReason = note;
      order.assignedDroneId = null;
    }
    if (next === 'DELIVERED') {
      order.assignedDroneId = order.assignedDroneId ?? null;
    }
    this.addEvent(`ORDER_${next}`, next === 'FAILED' ? 'WARNING' : 'INFO', `${order.orderId}: ${next}. ${note}`, {
      orderId: order.orderId,
    });
  }

  private pendingOrders(): DeliveryOrder[] {
    return [...this.orders.values()].filter(
      (o) => o.status === 'READY_FOR_ASSIGNMENT' && !o.assignedDroneId
    );
  }

  private isObstructed(orderId: string): boolean {
    const until = this.orderObstructions.get(orderId);
    if (!until) return false;
    if (this.simTimeSec >= until) {
      this.orderObstructions.delete(orderId);
      return false;
    }
    return true;
  }

  // Test / operator controls -------------------------------------------------

  setHubAvailable(hubId: string, available: boolean): void {
    const hub = this.hubs.get(hubId);
    if (!hub) throw new Error(`Unknown hub ${hubId}`);
    hub.available = available;
    this.addAlert(
      available ? 'INFO' : 'WARNING',
      hubId,
      available ? 'HUB_RESTORED_BY_OPERATOR' : 'HUB_UNAVAILABLE_BY_OPERATOR',
      `${hubId} availability set to ${available} by operator (simulation).`,
      { data: { hubId } }
    );
    if (!available) {
      for (const child of this.children.values()) {
        if (child.currentHubId === hubId && child.status === 'RETURNING') {
          this.sendToRecovery(child, `${hubId} set unavailable by operator.`);
        }
      }
    }
  }

  obstructDelivery(orderId: string, durationSec = 300): void {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`Unknown order ${orderId}`);
    this.orderObstructions.set(orderId, this.simTimeSec + durationSec);
    this.addAlert('WARNING', 'DELIVERY', 'EXCLUSION_ZONE_OBSTRUCTED', `Delivery exclusion zone for ${orderId} marked obstructed. No cargo release permitted.`, { orderId });
    const child = [...this.children.values()].find((c) => c.missionId && this.missions.get(c.missionId)?.orderIds.includes(orderId));
    if (child && child.winch.state !== 'IDLE' && child.winch.state !== 'COMPLETE' && child.winch.state !== 'ABORTED') {
      this.abortWinch(child, 'Delivery exclusion zone obstructed by operator test.');
    }
  }

  forceBattery(droneId: string, socPct: number): void {
    const child = this.children.get(droneId);
    if (!child) throw new Error(`Unknown child drone ${droneId}`);
    child.battery.socPct = Math.max(0, Math.min(100, socPct));
    child.battery.remainingWh = Math.round((child.battery.capacityWh * child.battery.socPct) / 100 * 10) / 10;
    child.battery.voltageV = batteryVoltage(child.battery.socPct);
    this.addAlert('WARNING', droneId, 'BATTERY_FORCED', `${droneId} state of charge forced to ${child.battery.socPct}% for testing.`, { droneId });
  }

  simulateWinchForTest(orderId: string): { released: boolean; reason: string } {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`Unknown order ${orderId}`);
    if (this.isObstructed(orderId)) return { released: false, reason: 'Exclusion zone obstructed; no release.' };
    if (this.weather.windSpeedMps > this.weather.winchWindLimitMps) {
      return { released: false, reason: 'Wind exceeds winch envelope; no release.' };
    }
    return { released: true, reason: 'Ground contact confirmed and cargo released.' };
  }

  setWeather(profile: ScenarioBundle['weather']['profile'], windMps: number): void {
    this.weather.profile = profile;
    this.weather.windSpeedMps = windMps;
    this.weather.gustMps = Math.round(windMps * 1.4 * 10) / 10;
    this.weather.updatedAt = new Date().toISOString();
    this.baseWeather = structuredClone(this.weather);
    this.addAlert('WARNING', 'WEATHER', 'WEATHER_CHANGED', `Weather changed by operator: ${profile}, wind ${windMps} m/s.`, {});
  }

  // Snapshot / restore -------------------------------------------------------

  snapshot(): EngineSnapshot {
    return {
      version: 1,
      scenarioId: this.scenarioId,
      simTimeSec: this.simTimeSec,
      status: this.status,
      speed: this.speed,
      orders: structuredClone([...this.orders.values()]),
      children: structuredClone([...this.children.values()]),
      mother: structuredClone(this.mother),
      hubs: structuredClone([...this.hubs.values()]),
      missions: structuredClone([...this.missions.values()]),
      batches: structuredClone(this.batches),
      weather: structuredClone(this.weather),
      baseWeather: structuredClone(this.baseWeather),
      alerts: structuredClone(this.alerts),
      events: structuredClone(this.events),
      decisions: structuredClone(this.decisions),
      kpis: structuredClone(this.kpis),
      totalEnergyWh: this.totalEnergyWh,
      busySeconds: [...this.busySeconds.entries()],
      telemetry: [...this.telemetry.entries()].map(([id, list]) => [id, structuredClone(list)]),
      replay: structuredClone(this.replay),
      incidentIndex: this.incidentIndex,
      batchCounter: this.batchCounter,
      orderObstructions: [...this.orderObstructions.entries()],
      commPrevStatus: [...this.commPrevStatus.entries()],
      serviceTimers: [...this.serviceTimers.entries()],
      idleSince: [...this.idleSince.entries()],
      startedAt: this.startedAt,
      lastUpdated: this.lastUpdated,
      nextAssignmentAt: this.nextAssignmentAt,
      nextBatteryCheckAt: this.nextBatteryCheckAt,
      nextKpiAt: this.nextKpiAt,
      nextReplayAt: this.nextReplayAt,
      nextMotherCheckAt: this.nextMotherCheckAt,
      batchCooldownUntil: this.batchCooldownUntil,
      gustUntil: this.gustUntil,
      gustDelta: this.gustDelta,
    };
  }

  restore(snapshot: EngineSnapshot): void {
    if (snapshot.scenarioId !== this.scenarioId) throw new Error('Snapshot belongs to another scenario');
    this.simTimeSec = snapshot.simTimeSec;
    this.status = snapshot.status;
    this.speed = snapshot.speed;
    this.orders = new Map(snapshot.orders.map((o) => [o.orderId, structuredClone(o)]));
    this.children = new Map(snapshot.children.map((c) => [c.id, structuredClone(c)]));
    this.mother = structuredClone(snapshot.mother);
    this.hubs = new Map(snapshot.hubs.map((h) => [h.id, structuredClone(h)]));
    this.missions = new Map(snapshot.missions.map((m) => [m.id, structuredClone(m)]));
    this.batches = structuredClone(snapshot.batches);
    this.weather = structuredClone(snapshot.weather);
    this.baseWeather = structuredClone(snapshot.baseWeather);
    this.alerts = structuredClone(snapshot.alerts);
    this.events = structuredClone(snapshot.events);
    this.decisions = structuredClone(snapshot.decisions);
    this.kpis = structuredClone(snapshot.kpis);
    this.totalEnergyWh = snapshot.totalEnergyWh;
    this.busySeconds = new Map(snapshot.busySeconds);
    this.telemetry = new Map(snapshot.telemetry.map(([id, list]) => [id, structuredClone(list)]));
    this.replay = structuredClone(snapshot.replay);
    this.incidentIndex = snapshot.incidentIndex;
    this.batchCounter = snapshot.batchCounter;
    this.orderObstructions = new Map(snapshot.orderObstructions);
    this.commPrevStatus = new Map(snapshot.commPrevStatus);
    this.serviceTimers = new Map(snapshot.serviceTimers);
    this.idleSince = new Map(snapshot.idleSince);
    this.startedAt = snapshot.startedAt;
    this.lastUpdated = snapshot.lastUpdated;
    this.nextAssignmentAt = snapshot.nextAssignmentAt;
    this.nextBatteryCheckAt = snapshot.nextBatteryCheckAt;
    this.stepAccumulator = 0;
    this.nextKpiAt = snapshot.nextKpiAt;
    this.nextReplayAt = snapshot.nextReplayAt;
    this.nextMotherCheckAt = snapshot.nextMotherCheckAt;
    this.batchCooldownUntil = snapshot.batchCooldownUntil;
    this.gustUntil = snapshot.gustUntil;
    this.gustDelta = snapshot.gustDelta;
  }
}
