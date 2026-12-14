import crypto from 'node:crypto';
import {
  AIRSPACE_DISCLAIMER,
  GENERATOR_VERSION,
  PRIMARY_BASE,
  RECOVERY_HUB_CANDIDATES,
  SCENARIO_VERSION,
  type DeliveryOrder,
  type HubState,
  type OrderCategory,
  type Priority,
  type ScenarioConfig,
  type ScenarioSummary,
  type WeatherState,
} from '@qn/shared';
import { CHILD_SPEC, MOTHER_SPEC, batteryVoltage } from './physics.ts';
import { GeoWorld, getGeoWorld, haversineM } from './geo.ts';
import { Rng } from './prng.ts';

export interface ScenarioIncident {
  id: string;
  atSec: number;
  type:
    | 'COMM_LOSS'
    | 'HUB_OUTAGE'
    | 'WIND_GUST'
    | 'PERSON_INTRUSION'
    | 'BATTERY_DEGRADATION'
    | 'URGENT_ORDER';
  targetId: string | null;
  durationSec: number;
  note: string;
}

export interface InitialChild {
  id: string;
  slot: number;
  reserve: boolean;
  socPct: number;
  sohPct: number;
  healthPct: number;
  tempC: number;
  cycles: number;
}

export interface InitialMother {
  socPct: number;
  sohPct: number;
  healthPct: number;
  tempC: number;
  cycles: number;
}

export interface ScenarioBundle {
  scenarioId: string;
  checksum: string;
  config: ScenarioConfig;
  orders: DeliveryOrder[];
  weather: WeatherState;
  incidents: ScenarioIncident[];
  fleet: { children: InitialChild[]; mother: InitialMother };
  hubs: HubState[];
  generatedAt: string;
  generatorVersion: string;
  scenarioVersion: string;
  warnings: string[];
}

const CATEGORY_WEIGHTS: { value: OrderCategory; weight: number }[] = [
  { value: 'FOOD', weight: 24 },
  { value: 'DRINKS', weight: 18 },
  { value: 'RETAIL', weight: 20 },
  { value: 'DOCUMENTS', weight: 10 },
  { value: 'ELECTRONICS', weight: 12 },
  { value: 'PHARMACY_SIM', weight: 10 },
  { value: 'EMERGENCY_SUPPLIES', weight: 6 },
];

const WARD_DEMAND_WEIGHTS: Record<string, number> = {
  'Phường Quy Nhơn': 30,
  'Phường Quy Nhơn Nam': 24,
  'Phường Quy Nhơn Đông': 17,
  'Phường Quy Nhơn Bắc': 19,
  'Phường Quy Nhơn Tây': 10,
};

function categoryPackage(category: OrderCategory, rng: Rng) {
  switch (category) {
    case 'FOOD':
      return { kg: rng.float(0.4, 2.2), dims: { length: rng.int(18, 30), width: rng.int(15, 26), height: rng.int(8, 16) } };
    case 'DRINKS':
      return { kg: rng.float(0.8, 3.2), dims: { length: rng.int(20, 34), width: rng.int(16, 28), height: rng.int(14, 30) } };
    case 'RETAIL':
      return { kg: rng.float(0.3, 2.6), dims: { length: rng.int(15, 35), width: rng.int(12, 30), height: rng.int(8, 24) } };
    case 'DOCUMENTS':
      return { kg: rng.float(0.1, 0.8), dims: { length: rng.int(22, 34), width: rng.int(15, 24), height: rng.int(2, 6) } };
    case 'ELECTRONICS':
      return { kg: rng.float(0.2, 1.6), dims: { length: rng.int(14, 28), width: rng.int(10, 22), height: rng.int(4, 12) } };
    case 'PHARMACY_SIM':
      return { kg: rng.float(0.1, 1.1), dims: { length: rng.int(12, 24), width: rng.int(10, 20), height: rng.int(5, 14) } };
    case 'EMERGENCY_SUPPLIES':
      return { kg: rng.float(0.8, 3.6), dims: { length: rng.int(20, 36), width: rng.int(16, 30), height: rng.int(10, 24) } };
  }
}

function demandOffsetSec(rng: Rng, durationSec: number): number {
  // Synthetic demand curve: morning and late-afternoon peaks.
  for (let i = 0; i < 50; i++) {
    const t = rng.next();
    const w =
      0.35 +
      0.75 * Math.exp(-(((t - 0.22) / 0.11) ** 2)) +
      0.9 * Math.exp(-(((t - 0.62) / 0.14) ** 2));
    if (rng.next() < w / 2.0) return Math.round(t * durationSec);
  }
  return Math.round(rng.next() * durationSec);
}

function makeWeather(profile: ScenarioConfig['weatherProfile'], rng: Rng): WeatherState {
  const base: Record<string, { wind: [number, number]; vis: [number, number]; temp: [number, number]; rain: number; condition: string }> = {
    NORMAL: { wind: [2.5, 6], vis: [8, 14], temp: [26, 32], rain: 0, condition: 'Partly cloudy' },
    WINDY: { wind: [9, 14], vis: [7, 12], temp: [24, 30], rain: 0, condition: 'Strong coastal wind' },
    RAIN: { wind: [5, 9], vis: [2.5, 6], temp: [23, 28], rain: 6, condition: 'Rain showers' },
    HEATWAVE: { wind: [2, 5], vis: [8, 13], temp: [35, 40], rain: 0, condition: 'Heatwave' },
  };
  const p = base[profile];
  const wind = Math.round(rng.float(p.wind[0], p.wind[1]) * 10) / 10;
  return {
    profile,
    condition: p.condition,
    windSpeedMps: wind,
    windDirectionDeg: rng.int(0, 359),
    gustMps: Math.round(wind * rng.float(1.25, 1.55) * 10) / 10,
    visibilityKm: Math.round(rng.float(p.vis[0], p.vis[1]) * 10) / 10,
    temperatureC: Math.round(rng.float(p.temp[0], p.temp[1]) * 10) / 10,
    rainMmH: p.rain ? Math.round(rng.float(1, p.rain) * 10) / 10 : 0,
    updatedAt: '1970-01-01T00:00:00.000Z',
    childWindLimitMps: 12,
    motherWindLimitMps: 15,
    winchWindLimitMps: 8,
  };
}

function makeHubs(world: GeoWorld): HubState[] {
  return RECOVERY_HUB_CANDIDATES.map((h) => ({
    id: h.id,
    name: h.name,
    nameEn: h.nameEn,
    direction: h.direction,
    lat: h.lat,
    lon: h.lon,
    groundElevM: world.elevationAt(h.lat, h.lon),
    verificationStatus: 'SIMULATION_CANDIDATE_NOT_APPROVED',
    landingZoneStatus: 'UNVERIFIED — simulation candidate only',
    charging: true,
    capacity: 4,
    occupied: 0,
    powerAvailabilityPct: 92,
    maintenanceStatus: 'SIMULATED_AVAILABLE',
    weatherExposure: 'EXPOSED',
    available: true,
    simulationUsable: true,
    source: h.source,
    notes: [
      h.note,
      'Displayed as SIMULATION CANDIDATE — NOT APPROVED FOR REAL FLIGHT.',
    ],
    recoveryEvents: 0,
  }));
}

export function stableStringify(value: unknown): string {
  const seen = new WeakSet();
  const walk = (v: unknown): unknown => {
    if (v === null || typeof v !== 'object') return v;
    if (seen.has(v as object)) return '[circular]';
    seen.add(v as object);
    if (Array.isArray(v)) return v.map(walk);
    const obj = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) out[key] = walk(obj[key]);
    return out;
  };
  return JSON.stringify(walk(value));
}

export function checksumOf(value: unknown): string {
  return crypto.createHash('sha256').update(stableStringify(value)).digest('hex');
}

export function normalizeConfig(input: Partial<ScenarioConfig>): ScenarioConfig {
  const startTime = input.startTime ?? '2026-12-07T08:00:00+07:00';
  const seed = Math.abs(Math.floor(Number(input.seed ?? 20261207))) || 1;
  const orderCount = Math.max(1, Math.min(5000, Math.floor(Number(input.orderCount ?? 500))));
  const durationHours = Math.max(1, Math.min(48, Number(input.durationHours ?? 12)));
  const fleetSize = Math.max(1, Math.min(8, Math.floor(Number(input.fleetSize ?? 8))));
  const motherCapacity = Math.max(1, Math.min(8, Math.floor(Number(input.motherCapacity ?? 8))));
  const emergencyHubs = Math.max(0, Math.min(4, Math.floor(Number(input.emergencyHubs ?? 4))));
  const simulationSpeed = Math.max(1, Math.min(100, Number(input.simulationSpeed ?? 1)));
  const reservePct = Math.max(10, Math.min(40, Number(input.reservePct ?? 20)));
  const childPayloadKg = Math.max(0.5, Math.min(6, Number(input.childPayloadKg ?? 4)));
  const reserveChildCount = Math.max(0, Math.min(8, Math.floor(Number(input.reserveChildCount ?? 8))));
  return {
    seed,
    orderCount,
    durationHours,
    startTime,
    demandLevel: input.demandLevel ?? 'MEDIUM',
    weatherProfile: input.weatherProfile ?? 'NORMAL',
    fleetSize,
    motherCapacity,
    emergencyHubs,
    simulationSpeed,
    reservePct,
    childPayloadKg,
    reserveChildCount,
  };
}

export function generateScenario(
  rawConfig: Partial<ScenarioConfig>,
  world: GeoWorld = getGeoWorld()
): ScenarioBundle {
  const config = normalizeConfig(rawConfig);
  // Order ids must be unique across scenarios that share a seed but differ in
  // configuration (e.g. seed comparison runs). The config tag is deterministic.
  const configTag = checksumOf(config).slice(0, 8);
  const rng = new Rng(config.seed, 'scenario-v1');
  const durationSec = config.durationHours * 3600;
  const startMs = new Date(config.startTime).getTime();
  if (!Number.isFinite(startMs)) throw new Error('Invalid startTime');

  const demandScale =
    config.demandLevel === 'LOW' ? 0.75 : config.demandLevel === 'HIGH' ? 1.35 : 1;
  const wards = world.wards.filter((w) => WARD_DEMAND_WEIGHTS[w.name] !== undefined);
  if (!wards.length) throw new Error('No Quy Nhon ward polygons loaded');

  const pickupNodes: { id: string; lat: number; lon: number; zone: string }[] = [];
  const pickupCount = Math.max(24, Math.min(80, Math.round(24 + config.orderCount / 18)));
  for (let i = 0; i < pickupCount; i++) {
    const ward = rng.weighted(
      wards.map((w) => ({ value: w, weight: WARD_DEMAND_WEIGHTS[w.name] ?? 10 }))
    );
    const p = world.samplePublicNode(ward, rng);
    pickupNodes.push({
      id: `PU-${String(i + 1).padStart(2, '0')}`,
      lat: p.lat,
      lon: p.lon,
      zone: ward.name,
    });
  }

  const orders: DeliveryOrder[] = [];
  const wardCounters = new Map<string, number>();
  for (let i = 0; i < config.orderCount; i++) {
    const category = rng.weighted(CATEGORY_WEIGHTS);
    const pkg = categoryPackage(category, rng);
    const pickup = pickupNodes[rng.int(0, pickupNodes.length - 1)];
    let deliveryWard = rng.weighted(
      wards.map((w) => ({ value: w, weight: WARD_DEMAND_WEIGHTS[w.name] ?? 10 }))
    );
    let delivery = world.samplePublicNode(deliveryWard, rng);
    for (let attempt = 0; attempt < 8; attempt++) {
      if (haversineM(pickup, delivery) > 350) break;
      deliveryWard = rng.weighted(
        wards.map((w) => ({ value: w, weight: WARD_DEMAND_WEIGHTS[w.name] ?? 10 }))
      );
      delivery = world.samplePublicNode(deliveryWard, rng);
    }
    const wardCode = deliveryWard.name.replace(/[^A-Za-z]/g, '').slice(-3).toUpperCase() || 'QN';
    const counter = (wardCounters.get(wardCode) ?? 0) + 1;
    wardCounters.set(wardCode, counter);
    const deliveryId = `DN-${wardCode}-${String(counter).padStart(4, '0')}`;

    let priority: Priority = 'STANDARD';
    const pr = rng.next();
    if (pr > 0.94) priority = 'CRITICAL';
    else if (pr > 0.72) priority = 'EXPRESS';
    if (config.demandLevel === 'HIGH' && pr > 0.6) priority = pr > 0.9 ? 'CRITICAL' : 'EXPRESS';

    const offsetSec =
      i < Math.min(40, config.orderCount)
        ? Math.round(rng.float(0, 240))
        : Math.round(demandOffsetSec(rng, durationSec) / demandScale);

    const deadlineMinutes =
      priority === 'CRITICAL'
        ? rng.float(25, 55)
        : priority === 'EXPRESS'
          ? rng.float(45, 100)
          : rng.float(90, 240);

    const createdAt = new Date(startMs + offsetSec * 1000).toISOString();
    const deadline = new Date(startMs + offsetSec * 1000 + deadlineMinutes * 60_000).toISOString();

    const order: DeliveryOrder = {
      orderId: `ORD-${config.seed}-${configTag}-${String(i + 1).padStart(4, '0')}`,
      scenarioId: '',
      seed: config.seed,
      pickupId: pickup.id,
      deliveryId,
      pickupLat: pickup.lat,
      pickupLon: pickup.lon,
      deliveryLat: delivery.lat,
      deliveryLon: delivery.lon,
      pickupZone: pickup.zone,
      deliveryZone: deliveryWard.name,
      packageWeightKg: Math.round(pkg.kg * 100) / 100,
      packageDimensionsCm: pkg.dims,
      category,
      createdAt,
      deadline,
      priority,
      status: 'NEW',
      assignedDroneId: null,
      estimatedDeliveryTime: null,
      actualDeliveryTime: null,
      energyEstimateWh: null,
      deliveryMethod: 'WINCH',
      attempts: 0,
      failureReason: null,
      history: [
        {
          status: 'NEW',
          at: createdAt,
          simTimeSec: offsetSec,
          note: 'Synthetic order generated from seed. Not a real customer order.',
        },
      ],
    };
    orders.push(order);
  }
  orders.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  const weather = makeWeather(config.weatherProfile, new Rng(config.seed, 'weather-v1'));
  weather.updatedAt = new Date(startMs).toISOString();
  const incidentRng = new Rng(config.seed, 'incidents-v1');
  const incidents: ScenarioIncident[] = [];
  const incidentCount = Math.max(2, Math.min(18, Math.round(config.orderCount / 60) + 3));
  const types: ScenarioIncident['type'][] = [
    'COMM_LOSS',
    'HUB_OUTAGE',
    'WIND_GUST',
    'PERSON_INTRUSION',
    'BATTERY_DEGRADATION',
    'URGENT_ORDER',
  ];
  for (let i = 0; i < incidentCount; i++) {
    const type = incidentRng.pick(types);
    const atSec = Math.round(incidentRng.float(900, Math.max(1200, durationSec * 0.82)));
    const targetId =
      type === 'HUB_OUTAGE'
        ? RECOVERY_HUB_CANDIDATES[incidentRng.int(0, RECOVERY_HUB_CANDIDATES.length - 1)].id
        : type === 'URGENT_ORDER'
          ? null
          : `UAV-${String(incidentRng.int(1, 8 + config.reserveChildCount)).padStart(2, '0')}`;
    incidents.push({
      id: `INC-${String(i + 1).padStart(3, '0')}`,
      atSec,
      type,
      targetId,
      durationSec: type === 'COMM_LOSS' ? incidentRng.int(90, 420) : type === 'HUB_OUTAGE' ? incidentRng.int(600, 2400) : 120,
      note:
        type === 'HUB_OUTAGE'
          ? 'Simulated recovery-hub outage. All real-world status remains unverified.'
          : type === 'PERSON_INTRUSION'
            ? 'Simulated person enters a delivery exclusion zone; cargo release must be inhibited.'
            : type === 'WIND_GUST'
              ? 'Simulated wind gust; active missions must be re-evaluated.'
              : type === 'URGENT_ORDER'
                ? 'Simulated urgent demand injection.'
                : type === 'BATTERY_DEGRADATION'
                  ? 'Simulated battery state-of-health degradation.'
                  : 'Simulated communication loss; aircraft must enter a safe state.',
    });
  }

  const childCount = config.fleetSize + config.reserveChildCount;
  const children: InitialChild[] = [];
  for (let i = 0; i < childCount; i++) {
    const reserve = i >= config.fleetSize;
    children.push({
      id: `UAV-${String(i + 1).padStart(2, '0')}`,
      slot: (i % config.fleetSize) + 1,
      reserve,
      socPct: Math.round((reserve ? rng.float(78, 98) : rng.float(86, 100)) * 10) / 10,
      sohPct: Math.round(rng.float(93, 100) * 10) / 10,
      healthPct: Math.round(rng.float(94, 100) * 10) / 10,
      tempC: Math.round(rng.float(28, 35) * 10) / 10,
      cycles: rng.int(18, 120),
    });
  }
  const mother: InitialMother = {
    socPct: Math.round(rng.float(92, 100) * 10) / 10,
    sohPct: Math.round(rng.float(95, 100) * 10) / 10,
    healthPct: Math.round(rng.float(96, 100) * 10) / 10,
    tempC: Math.round(rng.float(30, 37) * 10) / 10,
    cycles: rng.int(30, 90),
  };

  const hubs = makeHubs(world).slice(0, config.emergencyHubs);
  // Always include the primary base as a simulated recovery option.
  const primaryHub: HubState = {
    id: PRIMARY_BASE.id,
    name: PRIMARY_BASE.name,
    nameEn: PRIMARY_BASE.nameEn,
    direction: 'PRIMARY',
    lat: PRIMARY_BASE.lat,
    lon: PRIMARY_BASE.lon,
    groundElevM: world.elevationAt(PRIMARY_BASE.lat, PRIMARY_BASE.lon),
    verificationStatus: 'SIMULATION_ONLY_OPERATIONAL',
    landingZoneStatus: 'SIMULATION BASE — NOT APPROVED FOR REAL FLIGHT',
    charging: true,
    capacity: 12,
    occupied: 0,
    powerAvailabilityPct: 100,
    maintenanceStatus: 'SIMULATED_AVAILABLE',
    weatherExposure: 'PARTIALLY_SHELTERED',
    available: true,
    simulationUsable: true,
    source: PRIMARY_BASE.source,
    notes: [PRIMARY_BASE.note],
    recoveryEvents: 0,
  };
  const allHubs = [primaryHub, ...hubs];

  const checksumPayload = {
    config,
    orders: orders.map((o) => ({ ...o, scenarioId: '' })),
    weather,
    incidents,
    fleet: { children, mother },
    hubs: allHubs.map((h) => ({ id: h.id, lat: h.lat, lon: h.lon, available: h.available })),
    generatorVersion: GENERATOR_VERSION,
    scenarioVersion: SCENARIO_VERSION,
  };
  const checksum = checksumOf(checksumPayload);
  const scenarioId = `SCN-${config.seed}-${checksum.slice(0, 10)}`;
  for (const o of orders) o.scenarioId = scenarioId;

  const warnings = [
    AIRSPACE_DISCLAIMER.note,
    'Synthetic delivery nodes are seed-generated public-area points near OSM roads. They are not real customers or private addresses.',
    'All four recovery hubs are SIMULATION CANDIDATES — NOT APPROVED FOR REAL FLIGHT.',
    'Battery, mass, power and performance values are engineering assumptions for simulation, not manufacturer data.',
    'Terrain and building heights are planning-grade and must not be used for obstacle clearance.',
  ];

  return {
    scenarioId,
    checksum,
    config,
    orders,
    weather,
    incidents,
    fleet: { children, mother },
    hubs: allHubs,
    generatedAt: new Date().toISOString(),
    generatorVersion: GENERATOR_VERSION,
    scenarioVersion: SCENARIO_VERSION,
    warnings,
  };
}

export function scenarioSummary(bundle: ScenarioBundle): ScenarioSummary {
  return {
    id: bundle.scenarioId,
    seed: bundle.config.seed,
    config: bundle.config,
    checksum: bundle.checksum,
    generatorVersion: bundle.generatorVersion,
    scenarioVersion: bundle.scenarioVersion,
    createdAt: bundle.generatedAt,
    orderCount: bundle.orders.length,
    weather: bundle.weather,
    status: 'IDLE',
    simTimeSec: 0,
  };
}

export function makeInitialBattery(
  socPct: number,
  sohPct: number,
  tempC: number,
  capacityWh: number,
  cycles: number
) {
  const remainingWh = Math.round(capacityWh * (socPct / 100) * 10) / 10;
  return {
    capacityWh,
    remainingWh,
    socPct,
    sohPct,
    voltageV: batteryVoltage(socPct),
    currentA: 0,
    tempC,
    cycles,
  };
}

export { CHILD_SPEC, MOTHER_SPEC };
