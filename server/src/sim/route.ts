import type { DroneRoute, LatLon, RouteWaypoint } from '@qn/shared';
import { estimateRouteEnergy, routeDistanceM } from './physics.ts';
import { GeoWorld, bearingDeg, destinationPoint, haversineM } from './geo.ts';

export interface RouteOptions {
  cruiseAltAglM?: number;
  endAltAglM?: number;
  payloadKg?: number;
  windMps?: number;
  sohPct?: number;
  kind?: 'CHILD' | 'MOTHER';
  startAltAglM?: number;
  endKind?: RouteWaypoint['kind'];
  startKind?: RouteWaypoint['kind'];
  label?: string;
  risk?: DroneRoute['risk'];
}

const MAX_SEGMENT_M = 900;

/** Build a terrain-aware, deterministic flight route. Simulation only. */
export function buildRoute(
  world: GeoWorld,
  from: LatLon,
  to: LatLon,
  opts: RouteOptions = {}
): DroneRoute {
  const cruiseAlt = Math.max(30, Math.min(280, opts.cruiseAltAglM ?? 70));
  const endAlt = Math.max(0, opts.endAltAglM ?? 25);
  const startAlt = Math.max(0, opts.startAltAglM ?? 0);
  const distance = haversineM(from, to);
  const waypoints: RouteWaypoint[] = [];

  const groundFrom = world.elevationAt(from.lat, from.lon);
  const groundTo = world.elevationAt(to.lat, to.lon);
  const safeFromAlt = Math.max(cruiseAlt, Math.min(280, groundFrom + 60));
  const safeToAlt = Math.max(cruiseAlt, Math.min(280, groundTo + 60));

  waypoints.push({
    lat: from.lat,
    lon: from.lon,
    altAglM: startAlt,
    kind: opts.startKind ?? 'TAKEOFF',
    label: opts.label ? `${opts.label} start` : 'Start',
  });
  waypoints.push({
    lat: from.lat,
    lon: from.lon,
    altAglM: safeFromAlt,
    kind: 'CRUISE',
    label: 'Climb',
  });

  const segments = Math.max(1, Math.ceil(distance / MAX_SEGMENT_M));
  const brg = bearingDeg(from, to);
  for (let i = 1; i < segments; i++) {
    const p = destinationPoint(from, brg, (distance * i) / segments);
    const ground = world.elevationAt(p.lat, p.lon);
    waypoints.push({
      lat: p.lat,
      lon: p.lon,
      altAglM: Math.max(cruiseAlt, Math.min(280, ground + 60)),
      kind: 'CRUISE',
      label: `Waypoint ${i}`,
    });
  }

  waypoints.push({
    lat: to.lat,
    lon: to.lon,
    altAglM: safeToAlt,
    kind: 'CRUISE',
    label: 'Approach',
  });
  waypoints.push({
    lat: to.lat,
    lon: to.lon,
    altAglM: endAlt,
    kind: opts.endKind ?? 'DELIVERY',
    label: opts.label ? `${opts.label} end` : 'End',
  });

  const routeDistance = routeDistanceM(waypoints);
  const energy = estimateRouteEnergy(
    waypoints,
    opts.payloadKg ?? 0,
    opts.windMps ?? 4,
    opts.sohPct ?? 100,
    opts.kind ?? 'CHILD'
  );
  const estimatedDurationSec =
    (routeDistance / (opts.kind === 'MOTHER' ? 22 : 15)) + 30;

  return {
    missionId: null,
    waypoints,
    currentIndex: 1,
    distanceM: routeDistance,
    estimatedDurationSec: Math.round(estimatedDurationSec),
    estimatedEnergyWh: energy,
    risk: opts.risk ?? 'LOW',
    legalStatus: 'SIMULATION_ONLY_AIRSPACE_UNVERIFIED',
    updatedAt: new Date().toISOString(),
  };
}

export function routeToHub(
  world: GeoWorld,
  from: LatLon,
  hub: LatLon,
  opts: Omit<RouteOptions, 'endAltAglM' | 'endKind'> = {}
): DroneRoute {
  return buildRoute(world, from, hub, {
    ...opts,
    endAltAglM: 0,
    endKind: 'LANDING',
    label: 'Recovery',
  });
}
