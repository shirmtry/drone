import type { LatLon, RouteWaypoint } from '@qn/shared';
import { haversineM } from './geo.ts';

export interface ChildSpec {
  emptyMassKg: number;
  maxPayloadKg: number;
  batteryCapacityWh: number;
  cruiseSpeedMps: number;
  climbSpeedMps: number;
  descentSpeedMps: number;
  hoverPowerW: number;
  cruisePowerW: number;
  avionicsPowerW: number;
  maxWindMps: number;
  reservePct: number;
  serviceCeilingAglM: number;
}

export interface MotherSpec {
  emptyMassKg: number;
  maxTakeoffMassKg: number;
  maxPayloadKg: number;
  batteryCapacityWh: number;
  cruiseSpeedMps: number;
  climbSpeedMps: number;
  descentSpeedMps: number;
  hoverPowerW: number;
  cruisePowerW: number;
  maxWindMps: number;
  reservePct: number;
  serviceCeilingAglM: number;
}

/**
 * Simulation assumptions only. These are NOT manufacturer specifications and
 * must not be used for real aircraft design, certification or flight planning.
 */
export const CHILD_SPEC: ChildSpec = {
  emptyMassKg: 6.5,
  maxPayloadKg: 4.0,
  batteryCapacityWh: 900,
  cruiseSpeedMps: 15,
  climbSpeedMps: 3,
  descentSpeedMps: 2.5,
  hoverPowerW: 320,
  cruisePowerW: 235,
  avionicsPowerW: 22,
  maxWindMps: 12,
  reservePct: 20,
  serviceCeilingAglM: 120,
};

export const MOTHER_SPEC: MotherSpec = {
  emptyMassKg: 130,
  maxTakeoffMassKg: 220,
  maxPayloadKg: 70,
  batteryCapacityWh: 14000,
  cruiseSpeedMps: 22,
  climbSpeedMps: 3.5,
  descentSpeedMps: 3,
  hoverPowerW: 3800,
  cruisePowerW: 2950,
  maxWindMps: 15,
  reservePct: 18,
  serviceCeilingAglM: 300,
};

export const CHILD_EMPTY_MASS_KG = CHILD_SPEC.emptyMassKg;

export function childCruisePowerW(payloadKg: number, windMps: number): number {
  const windPenalty = 1 + 0.012 * windMps * windMps;
  return (
    (CHILD_SPEC.cruisePowerW + CHILD_SPEC.avionicsPowerW + payloadKg * 11) * windPenalty
  );
}

export function childHoverPowerW(payloadKg: number, windMps: number): number {
  const windPenalty = 1 + 0.02 * windMps * windMps;
  return (CHILD_SPEC.hoverPowerW + payloadKg * 18) * windPenalty;
}

export function motherCruisePowerW(payloadKg: number, windMps: number): number {
  const windPenalty = 1 + 0.008 * windMps * windMps;
  return (MOTHER_SPEC.cruisePowerW + payloadKg * 6) * windPenalty;
}

export function motherHoverPowerW(payloadKg: number, windMps: number): number {
  const windPenalty = 1 + 0.012 * windMps * windMps;
  return (MOTHER_SPEC.hoverPowerW + payloadKg * 9) * windPenalty;
}

export interface LegEnergyInput {
  distanceM: number;
  climbM: number;
  descentM: number;
  payloadKg: number;
  windMps: number;
  hoverSec: number;
  sohPct: number;
  kind: 'CHILD' | 'MOTHER';
}

/** Watt-hour energy estimate for one route leg. */
export function legEnergyWh(input: LegEnergyInput): number {
  const sohFactor = Math.max(0.5, input.sohPct / 100);
  if (input.kind === 'MOTHER') {
    const cruiseSec = input.distanceM / MOTHER_SPEC.cruiseSpeedMps;
    const cruiseWh = (motherCruisePowerW(input.payloadKg, input.windMps) * cruiseSec) / 3600;
    const climbSec = input.climbM / MOTHER_SPEC.climbSpeedMps;
    const climbWh =
      ((motherHoverPowerW(input.payloadKg, input.windMps) + 260) * climbSec) / 3600;
    const descentSec = input.descentM / MOTHER_SPEC.descentSpeedMps;
    const descentWh =
      (motherHoverPowerW(input.payloadKg, input.windMps) * 0.42 * descentSec) / 3600;
    const hoverWh = (motherHoverPowerW(input.payloadKg, input.windMps) * input.hoverSec) / 3600;
    return Math.round(((cruiseWh + climbWh + descentWh + hoverWh) / sohFactor) * 10) / 10;
  }
  const cruiseSec = input.distanceM / CHILD_SPEC.cruiseSpeedMps;
  const cruiseWh = (childCruisePowerW(input.payloadKg, input.windMps) * cruiseSec) / 3600;
  const climbSec = input.climbM / CHILD_SPEC.climbSpeedMps;
  const climbWh = ((childHoverPowerW(input.payloadKg, input.windMps) + 70) * climbSec) / 3600;
  const descentSec = input.descentM / CHILD_SPEC.descentSpeedMps;
  const descentWh = (childHoverPowerW(input.payloadKg, input.windMps) * 0.4 * descentSec) / 3600;
  const hoverWh = (childHoverPowerW(input.payloadKg, input.windMps) * input.hoverSec) / 3600;
  return Math.round(((cruiseWh + climbWh + descentWh + hoverWh) / sohFactor) * 10) / 10;
}

export function reserveWh(kind: 'CHILD' | 'MOTHER', capacityWh: number): number {
  const pct = kind === 'CHILD' ? CHILD_SPEC.reservePct : MOTHER_SPEC.reservePct;
  const spec = kind === 'CHILD' ? CHILD_SPEC : MOTHER_SPEC;
  return Math.round((capacityWh * pct) / 100 + (spec.hoverPowerW * 300) / 3600);
}

export function routeDistanceM(waypoints: RouteWaypoint[]): number {
  let d = 0;
  for (let i = 1; i < waypoints.length; i++) {
    d += haversineM(waypoints[i - 1], waypoints[i]);
    d += Math.abs(waypoints[i].altAglM - waypoints[i - 1].altAglM) * 0.25;
  }
  return Math.round(d);
}

export function estimateRouteEnergy(
  waypoints: RouteWaypoint[],
  payloadKg: number,
  windMps: number,
  sohPct: number,
  kind: 'CHILD' | 'MOTHER'
): number {
  let total = 0;
  for (let i = 1; i < waypoints.length; i++) {
    const a = waypoints[i - 1];
    const b = waypoints[i];
    total += legEnergyWh({
      distanceM: haversineM(a, b),
      climbM: Math.max(0, b.altAglM - a.altAglM),
      descentM: Math.max(0, a.altAglM - b.altAglM),
      payloadKg,
      windMps,
      hoverSec: 0,
      sohPct,
      kind,
    });
  }
  return Math.round(total * 10) / 10;
}

export function batteryVoltage(socPct: number, cells = 6): number {
  // 6S Li-ion simulation curve, per cell 3.3V empty -> 4.15V full.
  const perCell = 3.3 + (Math.max(0, Math.min(100, socPct)) / 100) * 0.85;
  return Math.round(perCell * cells * 100) / 100;
}

export function currentFromPower(powerW: number, voltageV: number): number {
  return Math.round((powerW / Math.max(1, voltageV)) * 10) / 10;
}

export function thermalModel(tempC: number, powerW: number, dtSec: number): number {
  const heating = (powerW / 1000) * 0.012 * dtSec;
  const cooling = (tempC - 30) * 0.0008 * dtSec;
  return Math.round((tempC + heating - cooling) * 100) / 100;
}

export function distanceToRecovery(a: LatLon, b: LatLon, altitudeM = 60): number {
  return Math.round(haversineM(a, b) + altitudeM * 2);
}
