import type {
  Alert,
  DeliveryOrder,
  Mission,
  ParachuteRequest,
  ParachuteResult,
  ScenarioConfig,
  ScenarioSummary,
  SimEvent,
  SimState,
  WeatherProfile,
} from '@qn/shared';

export interface ScenarioRow {
  id: string;
  seed: number;
  config: ScenarioConfig;
  checksum: string;
  generatorVersion: string;
  scenarioVersion: string;
  createdAt: string;
  orderCount: number;
  status: string;
  simTimeSec: number;
  active?: boolean;
  liveStatus?: string;
  liveSimTimeSec?: number;
}

export interface OrdersResponse {
  items: DeliveryOrder[];
  total: number;
  page: number;
  pageSize: number;
  statusCounts: Record<string, number>;
  zones: string[];
}

export interface OrderDetailResponse {
  order: DeliveryOrder;
  mission: Mission | null;
}

export interface TelemetrySample {
  droneId: string;
  simTimeSec: number;
  lat: number;
  lon: number;
  altAglM: number;
  socPct: number;
  speedMps: number;
  status: string;
  remainingWh: number;
}

export interface ReplayFrame {
  t: number;
  drones: { id: string; lat: number; lon: number; alt: number; status: string }[];
  mother: { lat: number; lon: number; alt: number; status: string };
  delivered: number;
}

export interface AnalyticsResponse {
  kpis: SimState['kpis'];
  byWard: { zone: string; total: number; delivered: number; failed: number }[];
  byPriority: { priority: string; total: number; delivered: number }[];
  failureReasons: { reason: string; count: number }[];
  energyPerDrone: { id: string; energyWh: number; socPct: number; delivered: number }[];
  hubUsage: { id: string; recoveryEvents: number; occupied: number; capacity: number; available: boolean }[];
  motherTrips: number;
  totalEnergyWh: number;
  simTimeSec: number;
  safety: SimState['safety'];
  airspace: SimState['airspace'];
  note: string;
}

export interface CompareResponse {
  seedA: number;
  seedB: number;
  a: {
    checksum: string;
    orderCount: number;
    avgWeightKg: number;
    maxWeightKg: number;
    zones: { zone: string; count: number }[];
    firstOrder: DeliveryOrder;
    weather: SimState['weather'];
  };
  b: CompareResponse['a'];
  different: boolean;
  note: string;
}

export interface RecoveryHubsResponse {
  hubs: SimState['hubs'];
  candidates: { id: string; name: string; nameEn: string; direction: string; lat: number; lon: number; source: string; note: string }[];
  primaryBase: { id: string; name: string; nameEn: string; lat: number; lon: number; source: string; note: string };
  disclaimer: string;
  airspace: SimState['airspace'];
}

export interface GeoLayersResponse {
  manifest: Record<string, unknown>;
  bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number };
  wards: { id: string; name: string; nameEn: string | null; centroid: { lat: number; lon: number }; vertices: number }[];
  counts: Record<string, number>;
  layers: Record<string, string>;
  airspace: SimState['airspace'];
  attribution: string;
}

export interface SafetyGateResponse {
  appVersion: string;
  simulationMode: true;
  liveFlightMode: false;
  airspace: SimState['airspace'];
  gate: { item: string; status: string; note?: string }[];
  conclusion: string;
}

export interface HealthResponse {
  status: string;
  appVersion: string;
  simulationMode: boolean;
  liveFlightMode: boolean;
  database: { ok: boolean; scenarios: number };
  activeScenarioId: string | null;
  engines: { id: string; status: string; simTimeSec: number; speed: number }[];
  airspace: string;
  time: string;
}

export interface EventsResponse {
  events: SimEvent[];
  alerts: Alert[];
  decisions: SimState['decisions'];
}

export type IncidentType =
  | 'COMM_LOSS'
  | 'HUB_OUTAGE'
  | 'WIND_GUST'
  | 'PERSON_INTRUSION'
  | 'BATTERY_DEGRADATION'
  | 'URGENT_ORDER';

const BASE = '/api';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const error = body as { error?: string; details?: unknown } | null;
    throw new Error(error?.error ?? `Request failed with HTTP ${res.status}`);
  }
  return body as T;
}

export const api = {
  health: () => request<HealthResponse>('/health'),
  safety: () => request<SafetyGateResponse>('/safety'),
  listScenarios: () => request<{ scenarios: ScenarioRow[]; activeScenarioId: string | null }>('/scenarios'),
  getScenario: (id: string) => request<ScenarioSummary & { active?: boolean }>(`/scenarios/${id}`),
  createScenario: (config: Partial<ScenarioConfig> & { seed: number }) =>
    request<{
      scenario: ScenarioSummary;
      orderCount: number;
      ordersSample: DeliveryOrder[];
      warnings: string[];
      checksum: string;
      reproducibility: { sameSeedSameConfigProducesSameChecksum: boolean; generatorVersion: string; scenarioVersion: string };
    }>('/scenarios', { method: 'POST', body: JSON.stringify(config) }),
  start: (id: string) => request<{ ok: boolean; state: SimState }>(`/scenarios/${id}/start`, { method: 'POST', body: '{}' }),
  pause: (id: string) => request<{ ok: boolean; state: SimState }>(`/scenarios/${id}/pause`, { method: 'POST', body: '{}' }),
  resume: (id: string) => request<{ ok: boolean; state: SimState }>(`/scenarios/${id}/resume`, { method: 'POST', body: '{}' }),
  stop: (id: string) => request<{ ok: boolean; state: SimState }>(`/scenarios/${id}/stop`, { method: 'POST', body: '{}' }),
  reset: (id: string) => request<{ ok: boolean; state: SimState }>(`/scenarios/${id}/reset`, { method: 'POST', body: '{}' }),
  step: (id: string, seconds: number) =>
    request<{ ok: boolean; steppedSeconds: number; state: SimState }>(`/scenarios/${id}/step`, {
      method: 'POST',
      body: JSON.stringify({ seconds }),
    }),
  setSpeed: (id: string, speed: number) =>
    request<{ ok: boolean; state: SimState }>(`/scenarios/${id}/speed`, { method: 'POST', body: JSON.stringify({ speed }) }),
  getState: (id: string) => request<SimState>(`/scenarios/${id}/state`),
  saveSnapshot: (id: string) =>
    request<{ ok: boolean; simTimeSec: number; savedAt: string }>(`/scenarios/${id}/save`, { method: 'POST', body: '{}' }),
  loadSnapshot: (id: string) =>
    request<{ ok: boolean; restoredSimTimeSec: number; state: SimState }>(`/scenarios/${id}/load`, { method: 'POST', body: '{}' }),
  getReplay: (id: string) => request<{ scenarioId: string; frames: ReplayFrame[] }>(`/scenarios/${id}/replay`),
  compare: (input: { seedA: number; seedB: number; orderCount: number; weatherProfile: WeatherProfile }) =>
    request<CompareResponse>('/scenarios/compare', { method: 'POST', body: JSON.stringify(input) }),
  fleet: () => request<{ mother: SimState['mother']; children: SimState['children']; kpis: SimState['kpis']; batches: SimState['batches']; airspace: SimState['airspace']; safety: SimState['safety'] }>('/fleet'),
  orders: (params: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v));
    return request<OrdersResponse>(`/orders?${q.toString()}`);
  },
  order: (orderId: string) => request<OrderDetailResponse>(`/orders/${orderId}`),
  missions: () => request<{ missions: Mission[]; decisions: SimState['decisions'] }>('/missions'),
  recoveryHubs: () => request<RecoveryHubsResponse>('/recovery-hubs'),
  telemetry: (droneId: string) => request<{ droneId: string; samples: TelemetrySample[] }>(`/telemetry?droneId=${encodeURIComponent(droneId)}`),
  analytics: () => request<AnalyticsResponse>('/analytics'),
  events: () => request<EventsResponse>('/events'),
  injectIncident: (scenarioId: string, input: { type: IncidentType; targetId?: string | null; durationSec?: number }) =>
    request<{ ok: boolean; state: SimState }>(`/scenarios/${scenarioId}/incidents`, { method: 'POST', body: JSON.stringify(input) }),
  obstruct: (scenarioId: string, orderId: string, durationSec: number) =>
    request<{ ok: boolean; orderId: string; durationSec: number; note: string }>(`/scenarios/${scenarioId}/obstruct`, {
      method: 'POST',
      body: JSON.stringify({ orderId, durationSec }),
    }),
  setHubAvailability: (scenarioId: string, hubId: string, available: boolean) =>
    request<{ ok: boolean; state: SimState }>(`/scenarios/${scenarioId}/hubs/${hubId}/availability`, {
      method: 'POST',
      body: JSON.stringify({ available }),
    }),
  setWeather: (scenarioId: string, profile: WeatherProfile, windSpeedMps: number) =>
    request<{ ok: boolean; state: SimState }>(`/scenarios/${scenarioId}/weather`, {
      method: 'POST',
      body: JSON.stringify({ profile, windSpeedMps }),
    }),
  forceBattery: (scenarioId: string, droneId: string, socPct: number) =>
    request<{ ok: boolean; state: SimState }>(`/scenarios/${scenarioId}/battery`, {
      method: 'POST',
      body: JSON.stringify({ droneId, socPct }),
    }),
  winchTest: (scenarioId: string, orderId: string) =>
    request<{ released: boolean; reason: string }>(`/scenarios/${scenarioId}/winch-test`, {
      method: 'POST',
      body: JSON.stringify({ orderId }),
    }),
  parachute: (input: ParachuteRequest) =>
    request<ParachuteResult>('/parachute/simulate', { method: 'POST', body: JSON.stringify(input) }),
  geoLayers: () => request<GeoLayersResponse>('/geo/layers'),
};
