import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import type { Alert, DeliveryOrder, ScenarioSummary, SimEvent } from '@qn/shared';
import { DB_PATH } from './config.ts';
import type { ScenarioBundle } from './sim/scenario.ts';

const here = path.dirname(fileURLToPath(import.meta.url));

export interface StoredScenarioRow {
  id: string;
  seed: number;
  config: Record<string, unknown>;
  checksum: string;
  generatorVersion: string;
  scenarioVersion: string;
  createdAt: string;
  orderCount: number;
  status: string;
  simTimeSec: number;
}

export class Db {
  private db: DatabaseSync;
  private orderEventSeen = new Map<string, Set<string>>();

  constructor(file = DB_PATH) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 8000;');
    const schema = fs.readFileSync(path.join(here, 'db', 'schema.sql'), 'utf8');
    this.db.exec(schema);
    this.db
      .prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run(1, new Date().toISOString());
  }

  saveScenario(bundle: ScenarioBundle): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR REPLACE INTO simulation_seeds
         (seed, checksum, order_count, generator_version, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(bundle.config.seed, bundle.checksum, bundle.orders.length, bundle.generatorVersion, now);
    this.db
      .prepare(
        `INSERT OR REPLACE INTO simulation_scenarios
         (id, seed, config_json, checksum, generator_version, scenario_version, created_at,
          order_count, weather_json, bundle_json, status, sim_time_sec, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'IDLE', 0, ?)`
      )
      .run(
        bundle.scenarioId,
        bundle.config.seed,
        JSON.stringify(bundle.config),
        bundle.checksum,
        bundle.generatorVersion,
        bundle.scenarioVersion,
        bundle.generatedAt,
        bundle.orders.length,
        JSON.stringify(bundle.weather),
        JSON.stringify(bundle),
        now
      );

    this.db.prepare('DELETE FROM delivery_orders WHERE scenario_id = ?').run(bundle.scenarioId);
    this.db.prepare('DELETE FROM delivery_packages WHERE scenario_id = ?').run(bundle.scenarioId);
    this.db.prepare('DELETE FROM recovery_hubs WHERE scenario_id = ?').run(bundle.scenarioId);
    this.db.prepare('DELETE FROM weather_scenarios WHERE scenario_id = ?').run(bundle.scenarioId);
    this.db.prepare('DELETE FROM delivery_events WHERE scenario_id = ?').run(bundle.scenarioId);

    const insertOrder = this.db.prepare(
      `INSERT INTO delivery_orders
       (order_id, scenario_id, seed, pickup_id, delivery_id, pickup_lat, pickup_lon,
        delivery_lat, delivery_lon, pickup_zone, delivery_zone, weight_kg, dimensions_json,
        category, created_at, deadline, priority, status, assigned_drone_id,
        estimated_delivery_time, actual_delivery_time, energy_estimate_wh, delivery_method,
        attempts, failure_reason, history_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertPackage = this.db.prepare(
      `INSERT OR REPLACE INTO delivery_packages
       (package_id, order_id, scenario_id, weight_kg, dimensions_json, category, delivery_method)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const o of bundle.orders) {
      insertOrder.run(
        o.orderId,
        bundle.scenarioId,
        o.seed,
        o.pickupId,
        o.deliveryId,
        o.pickupLat,
        o.pickupLon,
        o.deliveryLat,
        o.deliveryLon,
        o.pickupZone,
        o.deliveryZone,
        o.packageWeightKg,
        JSON.stringify(o.packageDimensionsCm),
        o.category,
        o.createdAt,
        o.deadline,
        o.priority,
        o.status,
        o.assignedDroneId,
        o.estimatedDeliveryTime,
        o.actualDeliveryTime,
        o.energyEstimateWh,
        o.deliveryMethod,
        o.attempts,
        o.failureReason,
        JSON.stringify(o.history)
      );
      insertPackage.run(
        `PKG-${o.orderId}`,
        o.orderId,
        bundle.scenarioId,
        o.packageWeightKg,
        JSON.stringify(o.packageDimensionsCm),
        o.category,
        o.deliveryMethod
      );
    }
    const insertHub = this.db.prepare(
      `INSERT OR REPLACE INTO recovery_hubs
       (id, scenario_id, name, direction, lat, lon, ground_elev_m, verification_status,
        available, capacity, occupied, charging, power_pct, source, notes_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const h of bundle.hubs) {
      insertHub.run(
        h.id,
        bundle.scenarioId,
        h.name,
        h.direction,
        h.lat,
        h.lon,
        h.groundElevM,
        h.verificationStatus,
        h.available ? 1 : 0,
        h.capacity,
        h.occupied,
        h.charging ? 1 : 0,
        h.powerAvailabilityPct,
        h.source,
        JSON.stringify(h.notes)
      );
    }
    this.db
      .prepare(
        `INSERT OR REPLACE INTO weather_scenarios
         (id, scenario_id, profile, wind_mps, wind_dir_deg, visibility_km, temperature_c, rain_mmh)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `WX-${bundle.scenarioId}`,
        bundle.scenarioId,
        bundle.weather.profile,
        bundle.weather.windSpeedMps,
        bundle.weather.windDirectionDeg,
        bundle.weather.visibilityKm,
        bundle.weather.temperatureC,
        bundle.weather.rainMmH
      );
    this.audit(bundle.scenarioId, 'system', 'SCENARIO_GENERATED', `seed=${bundle.config.seed} orders=${bundle.orders.length}`);
  }

  listScenarios(): StoredScenarioRow[] {
    const rows = this.db
      .prepare(
        `SELECT id, seed, config_json, checksum, generator_version, scenario_version,
                created_at, order_count, status, sim_time_sec
         FROM simulation_scenarios ORDER BY created_at DESC LIMIT 100`
      )
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      seed: Number(r.seed),
      config: JSON.parse(String(r.config_json)),
      checksum: String(r.checksum),
      generatorVersion: String(r.generator_version),
      scenarioVersion: String(r.scenario_version),
      createdAt: String(r.created_at),
      orderCount: Number(r.order_count),
      status: String(r.status),
      simTimeSec: Number(r.sim_time_sec),
    }));
  }

  getScenarioBundle(id: string): ScenarioBundle | null {
    const row = this.db
      .prepare('SELECT bundle_json FROM simulation_scenarios WHERE id = ?')
      .get(id) as { bundle_json?: string } | undefined;
    if (!row?.bundle_json) return null;
    return JSON.parse(row.bundle_json) as ScenarioBundle;
  }

  getScenarioSummary(id: string): ScenarioSummary | null {
    const row = this.db
      .prepare(
        `SELECT id, seed, config_json, checksum, generator_version, scenario_version,
                created_at, order_count, weather_json, status, sim_time_sec
         FROM simulation_scenarios WHERE id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      seed: Number(row.seed),
      config: JSON.parse(String(row.config_json)),
      checksum: String(row.checksum),
      generatorVersion: String(row.generator_version),
      scenarioVersion: String(row.scenario_version),
      createdAt: String(row.created_at),
      orderCount: Number(row.order_count),
      weather: JSON.parse(String(row.weather_json)),
      status: String(row.status) as ScenarioSummary['status'],
      simTimeSec: Number(row.sim_time_sec),
    };
  }

  updateScenarioState(id: string, status: string, simTimeSec: number): void {
    this.db
      .prepare('UPDATE simulation_scenarios SET status = ?, sim_time_sec = ?, updated_at = ? WHERE id = ?')
      .run(status, simTimeSec, new Date().toISOString(), id);
  }

  insertEvents(scenarioId: string, events: SimEvent[]): void {
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO simulation_events
       (scenario_id, event_id, sim_time_sec, at, type, severity, message, drone_id, order_id, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const e of events) {
      stmt.run(
        scenarioId,
        e.id,
        e.simTimeSec,
        e.at,
        e.type,
        e.severity,
        e.message,
        e.droneId ?? null,
        e.orderId ?? null,
        e.data ? JSON.stringify(e.data) : null
      );
    }
  }

  insertAlerts(scenarioId: string, alerts: Alert[]): void {
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO system_alerts
       (scenario_id, alert_id, sim_time_sec, at, severity, source, code, message, acknowledged)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const a of alerts) {
      stmt.run(
        scenarioId,
        a.id,
        a.simTimeSec,
        a.at,
        a.severity,
        a.source,
        a.code,
        a.message,
        a.acknowledged ? 1 : 0
      );
    }
  }

  syncOrders(scenarioId: string, orders: DeliveryOrder[]): void {
    const update = this.db.prepare(
      `UPDATE delivery_orders SET status = ?, assigned_drone_id = ?, actual_delivery_time = ?,
        estimated_delivery_time = ?, energy_estimate_wh = ?, attempts = ?, failure_reason = ?,
        history_json = ? WHERE order_id = ? AND scenario_id = ?`
    );
    const event = this.db.prepare(
      `INSERT OR IGNORE INTO delivery_events
       (scenario_id, order_id, status, at, sim_time_sec, note)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    const seen = this.orderEventSeen.get(scenarioId) ?? new Set<string>();
    this.orderEventSeen.set(scenarioId, seen);
    for (const o of orders) {
      update.run(
        o.status,
        o.assignedDroneId,
        o.actualDeliveryTime,
        o.estimatedDeliveryTime,
        o.energyEstimateWh,
        o.attempts,
        o.failureReason,
        JSON.stringify(o.history),
        o.orderId,
        scenarioId
      );
      for (const h of o.history) {
        const key = `${o.orderId}:${h.status}:${h.simTimeSec}`;
        if (seen.has(key)) continue;
        seen.add(key);
        event.run(scenarioId, o.orderId, h.status, h.at, h.simTimeSec, h.note);
      }
    }
    if (seen.size > 50000) seen.clear();
  }

  insertTelemetry(
    scenarioId: string,
    samples: {
      droneId: string;
      simTimeSec: number;
      lat: number;
      lon: number;
      altAglM: number;
      socPct: number;
      speedMps: number;
      status: string;
      remainingWh: number;
    }[]
  ): void {
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO drone_telemetry
       (scenario_id, drone_id, sim_time_sec, lat, lon, alt_agl_m, soc_pct, speed_mps, status, remaining_wh)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const s of samples) {
      stmt.run(
        scenarioId,
        s.droneId,
        s.simTimeSec,
        s.lat,
        s.lon,
        s.altAglM,
        s.socPct,
        s.speedMps,
        s.status,
        s.remainingWh
      );
    }
  }

  saveSnapshot(scenarioId: string, simTimeSec: number, state: unknown): void {
    this.db
      .prepare('INSERT INTO snapshots (scenario_id, sim_time_sec, state_json, created_at) VALUES (?, ?, ?, ?)')
      .run(scenarioId, simTimeSec, JSON.stringify(state), new Date().toISOString());
    this.db
      .prepare(
        `DELETE FROM snapshots WHERE scenario_id = ? AND id NOT IN
         (SELECT id FROM snapshots WHERE scenario_id = ? ORDER BY sim_time_sec DESC LIMIT 20)`
      )
      .run(scenarioId, scenarioId);
  }

  getLatestSnapshot(scenarioId: string): { simTimeSec: number; state: unknown; createdAt: string } | null {
    const row = this.db
      .prepare(
        `SELECT sim_time_sec, state_json, created_at FROM snapshots
         WHERE scenario_id = ? ORDER BY sim_time_sec DESC LIMIT 1`
      )
      .get(scenarioId) as { sim_time_sec?: number; state_json?: string; created_at?: string } | undefined;
    if (!row?.state_json) return null;
    return {
      simTimeSec: Number(row.sim_time_sec),
      state: JSON.parse(row.state_json),
      createdAt: String(row.created_at),
    };
  }

  countOrdersByStatus(scenarioId: string): { status: string; count: number }[] {
    return this.db
      .prepare('SELECT status, COUNT(*) as count FROM delivery_orders WHERE scenario_id = ? GROUP BY status')
      .all(scenarioId) as { status: string; count: number }[];
  }

  audit(scenarioId: string | null, actor: string, action: string, detail: string): void {
    this.db
      .prepare('INSERT INTO audit_logs (scenario_id, actor, action, detail, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(scenarioId, actor, action, detail, new Date().toISOString());
  }

  health(): { ok: boolean; scenarios: number } {
    const row = this.db.prepare('SELECT COUNT(*) as n FROM simulation_scenarios').get() as { n: number };
    return { ok: true, scenarios: Number(row.n) };
  }

  close(): void {
    this.db.close();
  }
}

let instance: Db | null = null;
export function getDb(): Db {
  if (!instance) instance = new Db();
  return instance;
}
