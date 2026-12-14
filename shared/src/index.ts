/**
 * Shared domain types and constants for the Quy Nhon aerial logistics simulator.
 *
 * IMPORTANT: Every coordinate in this application is either (a) a real public
 * landmark / administrative geometry retrieved from OpenStreetMap, or (b) a
 * synthetic point inside a ward polygon generated deterministically from a seed.
 * Nothing here is an approved real-world operating location, route, hub or
 * airspace clearance. Simulation only.
 */

export const APP_VERSION = '1.0.0';
export const GENERATOR_VERSION = 'qn-ordergen-1.0.0';
export const SCENARIO_VERSION = 'qn-scenario-1.0.0';

export const SIMULATION_MODE = true;
export const LIVE_FLIGHT_MODE = false;

export type Priority = 'STANDARD' | 'EXPRESS' | 'CRITICAL';
export type DemandLevel = 'LOW' | 'MEDIUM' | 'HIGH';
export type WeatherProfile = 'NORMAL' | 'WINDY' | 'RAIN' | 'HEATWAVE';
export type SimulationStatus = 'IDLE' | 'RUNNING' | 'PAUSED' | 'STOPPED' | 'COMPLETED';

export type OrderStatus =
  | 'NEW'
  | 'WAITING'
  | 'VALIDATING'
  | 'READY_FOR_ASSIGNMENT'
  | 'ASSIGNED'
  | 'PICKUP_PENDING'
  | 'PICKED_UP'
  | 'IN_TRANSIT'
  | 'DELIVERY_PENDING'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'FAILED'
  | 'RETURNED';

export type DroneStatus =
  | 'AVAILABLE'
  | 'LOADED'
  | 'STAGING'
  | 'DEPLOYED'
  | 'ASSIGNED'
  | 'TO_PICKUP'
  | 'PICKUP_CONFIRMED'
  | 'TO_DELIVERY'
  | 'DELIVERING'
  | 'DELIVERED'
  | 'RETURNING'
  | 'RECOVERING'
  | 'CHARGING'
  | 'MAINTENANCE'
  | 'EMERGENCY'
  | 'OFFLINE'
  | 'DOCKED'
  | 'READY_FOR_MISSION'
  | 'COMM_LOSS';

export type MotherStatus =
  | 'AT_BASE'
  | 'LOADING'
  | 'LOADED'
  | 'TRANSPORTING'
  | 'STAGING'
  | 'DEPLOYING'
  | 'RETURNING'
  | 'LANDED'
  | 'CHARGING'
  | 'MAINTENANCE'
  | 'EMERGENCY'
  | 'OFFLINE';

export type OrderCategory =
  | 'FOOD'
  | 'DRINKS'
  | 'RETAIL'
  | 'DOCUMENTS'
  | 'ELECTRONICS'
  | 'PHARMACY_SIM'
  | 'EMERGENCY_SUPPLIES';

export type DeliveryMethod = 'WINCH' | 'PARACHUTE_EXPERIMENT';

export interface LatLon {
  lat: number;
  lon: number;
}

export interface GeoPoint extends LatLon {
  elevationM: number;
}

export interface DimensionsCm {
  length: number;
  width: number;
  height: number;
}

export interface OrderEvent {
  status: OrderStatus;
  at: string;
  simTimeSec: number;
  note: string;
}

export interface DeliveryOrder {
  orderId: string;
  scenarioId: string;
  seed: number;
  pickupId: string;
  deliveryId: string;
  pickupLat: number;
  pickupLon: number;
  deliveryLat: number;
  deliveryLon: number;
  pickupZone: string;
  deliveryZone: string;
  packageWeightKg: number;
  packageDimensionsCm: DimensionsCm;
  category: OrderCategory;
  createdAt: string;
  deadline: string;
  priority: Priority;
  status: OrderStatus;
  assignedDroneId: string | null;
  estimatedDeliveryTime: string | null;
  actualDeliveryTime: string | null;
  energyEstimateWh: number | null;
  deliveryMethod: DeliveryMethod;
  attempts: number;
  failureReason: string | null;
  history: OrderEvent[];
}

export interface BatteryState {
  capacityWh: number;
  remainingWh: number;
  socPct: number;
  sohPct: number;
  voltageV: number;
  currentA: number;
  tempC: number;
  cycles: number;
}

export interface DronePosition {
  lat: number;
  lon: number;
  groundElevM: number;
  altAglM: number;
  altitudeMslM: number;
  headingDeg: number;
  speedMps: number;
}

export interface RouteWaypoint extends LatLon {
  altAglM: number;
  kind: 'TAKEOFF' | 'CRUISE' | 'PICKUP' | 'DELIVERY' | 'RECOVERY' | 'LANDING' | 'STAGING';
  label: string;
}

export interface DroneRoute {
  missionId: string | null;
  waypoints: RouteWaypoint[];
  currentIndex: number;
  distanceM: number;
  estimatedDurationSec: number;
  estimatedEnergyWh: number;
  risk: 'LOW' | 'MEDIUM' | 'HIGH';
  legalStatus: 'SIMULATION_ONLY_AIRSPACE_UNVERIFIED';
  updatedAt: string;
}

export interface WinchState {
  state:
    | 'IDLE'
    | 'PRECHECK'
    | 'LOWERING'
    | 'GROUND_CONTACT'
    | 'RELEASING'
    | 'RETRACTING'
    | 'COMPLETE'
    | 'ABORTED';
  cableLengthM: number;
  packageAltAglM: number;
  loadKg: number;
  contact: boolean;
  abortReason: string | null;
  startedAtSec: number;
  elapsedSec: number;
  deliveryPoint: LatLon | null;
  windMps: number;
  exclusionZoneClear: boolean;
  attachmentConfirmed: boolean;
}

export interface ChildDrone {
  id: string;
  kind: 'CHILD';
  slot: number;
  batchId: string | null;
  status: DroneStatus;
  battery: BatteryState;
  position: DronePosition;
  homeBaseId: string;
  currentHubId: string | null;
  assignedOrderId: string | null;
  missionId: string | null;
  payloadKg: number;
  maxPayloadKg: number;
  emptyMassKg: number;
  cruiseSpeedMps: number;
  healthPct: number;
  commQualityPct: number;
  commLossUntilSec: number | null;
  route: DroneRoute | null;
  winch: WinchState;
  flightTimeSec: number;
  missionsCompleted: number;
  deliveredCount: number;
  lastEvent: string;
  maintenanceRequired: boolean;
  createdAt: string;
}

export interface MotherDrone {
  id: string;
  kind: 'MOTHER';
  status: MotherStatus;
  battery: BatteryState;
  position: DronePosition;
  homeBaseId: string;
  carriedChildIds: string[];
  capacity: number;
  currentBatchId: string | null;
  batchTrips: number;
  emptyMassKg: number;
  maxTakeoffMassKg: number;
  maxPayloadKg: number;
  cruiseSpeedMps: number;
  healthPct: number;
  route: DroneRoute | null;
  flightTimeSec: number;
  lastEvent: string;
  createdAt: string;
}

export interface MissionDecision {
  at: string;
  simTimeSec: number;
  droneId: string;
  action: string;
  reason: string;
  orderIds: string[];
  score?: number;
}

export interface Mission {
  id: string;
  droneId: string;
  batchId: string | null;
  orderIds: string[];
  stage:
    | 'QUEUED'
    | 'TO_PICKUP'
    | 'PICKUP'
    | 'TO_DELIVERY'
    | 'DELIVERY'
    | 'RETURNING'
    | 'COMPLETE'
    | 'ABORTED';
  pickup: LatLon;
  delivery: LatLon;
  route: DroneRoute | null;
  distanceM: number;
  energyEstimateWh: number;
  risk: 'LOW' | 'MEDIUM' | 'HIGH';
  createdAt: string;
  startedAtSec: number;
  completedAtSec: number | null;
  notes: string[];
}

export interface HubState {
  id: string;
  name: string;
  nameEn: string;
  direction: 'NORTH' | 'SOUTH' | 'EAST' | 'WEST' | 'PRIMARY';
  lat: number;
  lon: number;
  groundElevM: number;
  verificationStatus: 'SIMULATION_CANDIDATE_NOT_APPROVED' | 'SIMULATION_ONLY_OPERATIONAL';
  landingZoneStatus: string;
  charging: boolean;
  capacity: number;
  occupied: number;
  powerAvailabilityPct: number;
  maintenanceStatus: string;
  weatherExposure: string;
  available: boolean;
  simulationUsable: boolean;
  source: string;
  notes: string[];
  recoveryEvents: number;
}

export interface WeatherState {
  profile: WeatherProfile;
  condition: string;
  windSpeedMps: number;
  windDirectionDeg: number;
  gustMps: number;
  visibilityKm: number;
  temperatureC: number;
  rainMmH: number;
  updatedAt: string;
  childWindLimitMps: number;
  motherWindLimitMps: number;
  winchWindLimitMps: number;
}

export interface Alert {
  id: string;
  at: string;
  simTimeSec: number;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  source: string;
  code: string;
  message: string;
  acknowledged: boolean;
  data?: Record<string, unknown>;
}

export interface SimEvent {
  id: string;
  at: string;
  simTimeSec: number;
  type: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  message: string;
  droneId?: string;
  orderId?: string;
  data?: Record<string, unknown>;
}

export interface Kpis {
  ordersTotal: number;
  ordersCompleted: number;
  ordersFailed: number;
  ordersPending: number;
  ordersActive: number;
  ordersAssigned: number;
  fleetAvailable: number;
  fleetActive: number;
  avgDeliveryMinutes: number | null;
  totalEnergyWh: number;
  utilizationPct: number;
  recoveryEvents: number;
  motherTrips: number;
  costPerDeliveryUsd: number | null;
  onTimePct: number | null;
}

export interface ScenarioConfig {
  seed: number;
  orderCount: number;
  durationHours: number;
  startTime: string;
  demandLevel: DemandLevel;
  weatherProfile: WeatherProfile;
  fleetSize: number;
  motherCapacity: number;
  emergencyHubs: number;
  simulationSpeed: number;
  reservePct: number;
  childPayloadKg: number;
  reserveChildCount: number;
}

export interface ScenarioSummary {
  id: string;
  seed: number;
  config: ScenarioConfig;
  checksum: string;
  generatorVersion: string;
  scenarioVersion: string;
  createdAt: string;
  orderCount: number;
  weather: WeatherState;
  status: SimulationStatus;
  simTimeSec: number;
}

export interface BatchState {
  id: string;
  index: number;
  childIds: string[];
  status: 'PLANNED' | 'LOADING' | 'LOADED' | 'TRANSPORTING' | 'DEPLOYING' | 'DEPLOYED' | 'RETURNING' | 'COMPLETE';
  createdAtSec: number;
  stagingId: string;
  motherTrip: number;
}

export interface SimState {
  scenarioId: string;
  seed: number;
  checksum: string;
  status: SimulationStatus;
  simTimeSec: number;
  simClockIso: string;
  speed: number;
  config: ScenarioConfig;
  mother: MotherDrone;
  children: ChildDrone[];
  hubs: HubState[];
  missions: Mission[];
  batches: BatchState[];
  kpis: Kpis;
  alerts: Alert[];
  events: SimEvent[];
  decisions: MissionDecision[];
  weather: WeatherState;
  airspace: {
    status: 'UNKNOWN_UNVERIFIED';
    label: string;
    legalClearance: false;
    note: string;
  };
  safety: {
    simulationMode: true;
    liveFlightMode: false;
    message: string;
  };
  startedAt: string | null;
  lastUpdated: string;
}

export interface ScenarioGenerationResult {
  scenario: ScenarioSummary;
  orders: DeliveryOrder[];
  warnings: string[];
}

export interface ParachuteRequest {
  mode: 'CARGO' | 'EMERGENCY_DRONE';
  triggerAltitudeAglM: number;
  windSpeedMps: number;
  windDirectionDeg: number;
  packageMassKg: number;
  canopyAreaM2?: number;
  dragCoefficient?: number;
  localGroundElevM?: number;
  originLat?: number;
  originLon?: number;
}

export interface ParachuteResult {
  mode: 'CARGO' | 'EMERGENCY_DRONE';
  hardwareDeploymentEnabled: false;
  triggerAltitudeAglM: number;
  localGroundElevM: number;
  descentTimeSec: number;
  landingVelocityMps: number;
  horizontalDriftM: number;
  predictedLanding: LatLon;
  landingAccuracyRadiusM: number;
  deploymentEnvelope: 'ADEQUATE_FOR_EXPERIMENT' | 'MARGINAL' | 'INADEQUATE';
  warnings: string[];
  assumptions: string[];
  safetyNote: string;
}

export const CHILD_DRONE_IDS = [
  'UAV-01',
  'UAV-02',
  'UAV-03',
  'UAV-04',
  'UAV-05',
  'UAV-06',
  'UAV-07',
  'UAV-08',
];

export const ORDER_STATUSES: OrderStatus[] = [
  'NEW',
  'WAITING',
  'VALIDATING',
  'READY_FOR_ASSIGNMENT',
  'ASSIGNED',
  'PICKUP_PENDING',
  'PICKED_UP',
  'IN_TRANSIT',
  'DELIVERY_PENDING',
  'DELIVERED',
  'CANCELLED',
  'FAILED',
  'RETURNED',
];

export const DRONE_STATUSES: DroneStatus[] = [
  'AVAILABLE',
  'LOADED',
  'STAGING',
  'DEPLOYED',
  'ASSIGNED',
  'TO_PICKUP',
  'PICKUP_CONFIRMED',
  'TO_DELIVERY',
  'DELIVERING',
  'DELIVERED',
  'RETURNING',
  'RECOVERING',
  'CHARGING',
  'MAINTENANCE',
  'EMERGENCY',
  'OFFLINE',
  'DOCKED',
  'READY_FOR_MISSION',
  'COMM_LOSS',
];

/** Real public landmarks used as *simulation candidates*, not approved facilities. */
export const PRIMARY_BASE = {
  id: 'BASE-PRIMARY',
  name: 'Căn cứ logistics mô phỏng Phú Tài',
  nameEn: 'Phu Tai Simulation Logistics Base',
  lat: 13.7734434,
  lon: 109.1469506,
  source: 'OpenStreetMap / Nominatim: Khu công nghiệp Phú Tài',
  verificationStatus: 'SIMULATION_ONLY_OPERATIONAL' as const,
  note:
    'Real industrial-park coordinates. No operating permission, land-use agreement or airspace clearance has been obtained. Simulation only.',
};

export const RECOVERY_HUB_CANDIDATES = [
  {
    id: 'HUB-NORTH',
    name: 'Trạm phục hồi Bắc (ứng viên mô phỏng)',
    nameEn: 'North Recovery Hub (simulation candidate)',
    direction: 'NORTH' as const,
    lat: 13.8140439,
    lon: 109.2411581,
    source: 'OpenStreetMap / Nominatim: Cầu Thị Nại vicinity',
    note:
      'Coordinates are a real public landmark vicinity, NOT a surveyed landing zone. Ground access, ownership, obstacle clearance, people density, power and legal permission are UNVERIFIED.',
  },
  {
    id: 'HUB-SOUTH',
    name: 'Trạm phục hồi Nam (ứng viên mô phỏng)',
    nameEn: 'South Recovery Hub (simulation candidate)',
    direction: 'SOUTH' as const,
    lat: 13.7176346,
    lon: 109.2133722,
    source: 'OpenStreetMap / Nominatim: Đại học Quy Nhơn',
    note:
      'Coordinates are a real public landmark, NOT a surveyed landing zone. All real-world approvals are UNVERIFIED.',
  },
  {
    id: 'HUB-EAST',
    name: 'Trạm phục hồi Đông (ứng viên mô phỏng)',
    nameEn: 'East Recovery Hub (simulation candidate)',
    direction: 'EAST' as const,
    lat: 13.7787437,
    lon: 109.2424598,
    source: 'OpenStreetMap / Nominatim: Cảng Quy Nhơn vicinity',
    note:
      'Port vicinity is operationally sensitive. Coordinates are real, but landing, access, ownership and legal permission are UNVERIFIED.',
  },
  {
    id: 'HUB-WEST',
    name: 'Trạm phục hồi Tây (ứng viên mô phỏng)',
    nameEn: 'West Recovery Hub (simulation candidate)',
    direction: 'WEST' as const,
    lat: 13.7533396,
    lon: 109.2089074,
    source: 'OpenStreetMap / Nominatim: Bến xe Quy Nhơn',
    note:
      'Coordinates are a real public landmark, NOT a surveyed landing zone. All real-world approvals are UNVERIFIED.',
  },
];

export const STAGING_CANDIDATES = [
  {
    id: 'STG-CENTRAL',
    name: 'Điểm triển khai trung tâm (mô phỏng)',
    lat: 13.7744235,
    lon: 109.2285764,
    source: 'OpenStreetMap / Nominatim: Sân vận động Quy Nhơn',
  },
  {
    id: 'STG-SOUTH',
    name: 'Điểm triển khai phía Nam (mô phỏng)',
    lat: 13.7176346,
    lon: 109.2133722,
    source: 'OpenStreetMap / Nominatim: Đại học Quy Nhơn',
  },
  {
    id: 'STG-EAST',
    name: 'Điểm triển khai phía Đông (mô phỏng)',
    lat: 13.7787437,
    lon: 109.2424598,
    source: 'OpenStreetMap / Nominatim: Cảng Quy Nhơn vicinity',
  },
];

export const AIRSPACE_DISCLAIMER = {
  status: 'UNKNOWN_UNVERIFIED' as const,
  label: 'UNKNOWN / UNVERIFIED — NOT LEGALLY CLEARED',
  legalClearance: false as const,
  note:
    'No official Vietnamese UAS airspace, geofence or flight-permission dataset is bundled. Every corridor in this simulator is simulation-only. UNKNOWN is never displayed as cleared for flight.',
};

export const SAFETY_MESSAGE =
  'DIGITAL SIMULATION ONLY. Live flight control is disabled. No synthetic order, route, hub or landing point is an approved real-world operation.';
