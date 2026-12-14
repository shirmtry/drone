import type { ParachuteRequest, ParachuteResult } from '@qn/shared';
import { destinationPoint } from './geo.ts';

const RHO = 1.225; // kg/m3 at sea level
const G = 9.80665;

/**
 * Experimental cargo-parachute / emergency-airframe-parachute analysis.
 *
 * This is a point-mass kinematic estimate, NOT a qualified parachute design
 * tool. Hardware deployment is always disabled. It does not model canopy
 * opening shock, pendulum dynamics, turbulence, entanglement, repacking or
 * certification. A parachute provides no controlled horizontal flight and
 * cannot be retracted in mid-air.
 */
export function simulateParachute(req: ParachuteRequest): ParachuteResult {
  const mode = req.mode;
  const trigger = Math.max(5, Math.min(300, Number(req.triggerAltitudeAglM ?? 30)));
  const wind = Math.max(0, Math.min(30, Number(req.windSpeedMps ?? 4)));
  const windDir = ((Number(req.windDirectionDeg ?? 90) % 360) + 360) % 360;
  const mass = Math.max(0.5, Number(req.packageMassKg ?? (mode === 'CARGO' ? 4 : 12)));
  const area = Math.max(
    0.5,
    Number(req.canopyAreaM2 ?? (mode === 'CARGO' ? 6.5 : 14))
  );
  const cd = Math.max(0.4, Math.min(2.0, Number(req.dragCoefficient ?? 1.15)));
  const groundElev = Number(req.localGroundElevM ?? 5);

  const terminalVelocity = Math.sqrt((2 * mass * G) / (RHO * cd * area));
  const inflationSec = 2.2;
  const inflationDrop = 0.5 * (terminalVelocity + 2) * inflationSec;
  const effectiveDrop = Math.max(0, trigger - inflationDrop);
  const descentTime = inflationSec + effectiveDrop / Math.max(0.5, terminalVelocity);
  const driftFactor = 0.82;
  const drift = wind * descentTime * driftFactor;
  const landingVelocity = terminalVelocity * 1.06 + Math.max(0, wind - 6) * 0.08;
  const landingAccuracyRadius = Math.max(3, drift * 0.12 + 2.5 + (wind > 8 ? 4 : 0));

  const predictedLanding = destinationPoint(
    {
      lat: Number(req.originLat ?? 13.78),
      lon: Number(req.originLon ?? 109.23),
    },
    windDir,
    drift
  );

  let envelope: ParachuteResult['deploymentEnvelope'] = 'ADEQUATE_FOR_EXPERIMENT';
  const warnings: string[] = [];
  if (trigger < 25) {
    envelope = 'INADEQUATE';
    warnings.push('30 m AGL is a low experimental trigger; canopy inflation and landing energy margins are tight.');
  } else if (trigger < 35) {
    envelope = 'MARGINAL';
    warnings.push('Trigger altitude is below the 35 m planning margin used in this experiment.');
  }
  if (landingVelocity > 6) {
    envelope = 'INADEQUATE';
    warnings.push(`Predicted landing velocity ${landingVelocity.toFixed(1)} m/s exceeds the 6 m/s experimental limit.`);
  } else if (landingVelocity > 4.5) {
    if (envelope === 'ADEQUATE_FOR_EXPERIMENT') envelope = 'MARGINAL';
    warnings.push(`Landing velocity ${landingVelocity.toFixed(1)} m/s is above the 4.5 m/s preferred target.`);
  }
  if (drift > 60) {
    envelope = 'INADEQUATE';
    warnings.push(`Predicted horizontal drift ${drift.toFixed(0)} m exceeds the 60 m landing-zone limit.`);
  } else if (drift > 30) {
    if (envelope === 'ADEQUATE_FOR_EXPERIMENT') envelope = 'MARGINAL';
    warnings.push(`Predicted drift ${drift.toFixed(0)} m is large for an uncontrolled descent.`);
  }
  if (wind > 10) {
    envelope = 'INADEQUATE';
    warnings.push('Wind exceeds the experimental cargo-parachute limit.');
  }
  warnings.push('No live parachute deployment is enabled. This is a simulation-only analysis.');

  return {
    mode,
    hardwareDeploymentEnabled: false,
    triggerAltitudeAglM: Math.round(trigger * 10) / 10,
    localGroundElevM: groundElev,
    descentTimeSec: Math.round(descentTime * 10) / 10,
    landingVelocityMps: Math.round(landingVelocity * 10) / 10,
    horizontalDriftM: Math.round(drift * 10) / 10,
    predictedLanding,
    landingAccuracyRadiusM: Math.round(landingAccuracyRadius * 10) / 10,
    deploymentEnvelope: envelope,
    warnings,
    assumptions: [
      `Point-mass descent with mass ${mass.toFixed(1)} kg, canopy area ${area.toFixed(1)} m², Cd ${cd.toFixed(2)}.`,
      'Canopy inflation assumed 2.2 s; no opening-shock, pendulum or turbulence model.',
      'Horizontal drift uses a simplified 0.82 wind-coupling factor.',
      'Terrain elevation is a planning-grade DEM, not an obstacle-clearance surface.',
      'A parachute provides no controlled horizontal flight and cannot be retracted in mid-air.',
    ],
    safetyNote:
      'EXPERIMENTAL SIMULATION ONLY. The 30 m AGL value is a test configuration, not an operational rule. Real deployment would require validated hardware, independent safety review, repacking procedures and legal authorization.',
  };
}
