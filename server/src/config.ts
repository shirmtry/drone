import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const GEO_DIR = path.join(DATA_DIR, 'geo');
export const DB_PATH = process.env.DATABASE_FILE
  ? path.resolve(process.env.DATABASE_FILE)
  : path.join(DATA_DIR, 'simulation.db');
export const PORT = Number(process.env.PORT ?? 8787);
export const HOST = process.env.HOST ?? '0.0.0.0';
export const NODE_ENV = process.env.NODE_ENV ?? 'development';
export const WEB_DIST = path.join(ROOT_DIR, 'web', 'dist');

export const SIM = {
  /** Fixed simulation integration step, seconds. */
  tickSeconds: 1,
  /** Wall-clock interval between engine steps. */
  wallIntervalMs: 50,
  /** Broadcast state to WebSocket clients at this interval. */
  broadcastMs: 200,
  /** Max simulation speed multiplier. */
  maxSpeed: 100,
  /** Telemetry retention per drone (simulation seconds). */
  telemetryRetentionSec: 3600,
  /** Replay sample interval (simulation seconds). */
  replaySampleSec: 15,
  /** Hard safety: never allow live flight mode. */
  liveFlightMode: false,
} as const;

export const GEO_BOUNDS = {
  minLat: 13.6,
  maxLat: 13.95,
  minLon: 109.05,
  maxLon: 109.35,
};
