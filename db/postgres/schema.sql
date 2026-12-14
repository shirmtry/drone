-- ============================================================================
-- Production PostgreSQL + PostGIS schema (reference path).
--
-- This file is NOT executed by the local development server. The local server
-- uses `server/src/db/schema.sql` with node:sqlite so the project runs with zero
-- native dependencies. This PostGIS schema documents the intended production
-- storage model: real geometry types, spatial indexes, and the same domain
-- tables. It is deliberately conservative and does not grant any operational
-- aviation authority.
--
-- Usage (reference):
--   createdb quynhon_digital_twin
--   psql -d quynhon_digital_twin -c 'CREATE EXTENSION IF NOT EXISTS postgis;'
--   psql -d quynhon_digital_twin -f db/postgres/schema.sql
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS postgis;

BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version     INTEGER PRIMARY KEY,
  applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS roles (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id           SERIAL PRIMARY KEY,
  username     TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role_id      INTEGER REFERENCES roles(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Scenario + generator lineage
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS simulation_seeds (
  seed              BIGINT PRIMARY KEY,
  checksum          TEXT NOT NULL,
  order_count       INTEGER NOT NULL,
  generator_version TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS simulation_scenarios (
  id                TEXT PRIMARY KEY,
  seed              BIGINT NOT NULL REFERENCES simulation_seeds(seed),
  config            JSONB NOT NULL,
  checksum          TEXT NOT NULL,
  generator_version TEXT NOT NULL,
  scenario_version  TEXT NOT NULL,
  order_count       INTEGER NOT NULL,
  weather           JSONB NOT NULL,
  bundle            JSONB NOT NULL,
  status            TEXT NOT NULL DEFAULT 'IDLE',
  sim_time_sec      DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_scenarios_seed ON simulation_scenarios(seed);

-- ---------------------------------------------------------------------------
-- Geography (EPSG:4326 everywhere)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS geographic_zones (
  id          TEXT PRIMARY KEY,
  scenario_id TEXT REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  admin_level TEXT,
  source      TEXT NOT NULL,
  license     TEXT NOT NULL,
  geom        geometry(MultiPolygon, 4326) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_zones_geom ON geographic_zones USING GIST (geom);

CREATE TABLE IF NOT EXISTS geographic_features (
  id        BIGSERIAL PRIMARY KEY,
  layer     TEXT NOT NULL,
  osm_id    TEXT,
  name      TEXT,
  source    TEXT NOT NULL,
  license   TEXT NOT NULL,
  geom      geometry(Geometry, 4326) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_features_layer ON geographic_features(layer);
CREATE INDEX IF NOT EXISTS idx_features_geom ON geographic_features USING GIST (geom);

CREATE TABLE IF NOT EXISTS airspace_zones (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'UNKNOWN_UNVERIFIED',
  legal_clearance BOOLEAN NOT NULL DEFAULT FALSE,
  source          TEXT,
  notes           TEXT,
  geom            geometry(Geometry, 4326)
);
CREATE INDEX IF NOT EXISTS idx_airspace_geom ON airspace_zones USING GIST (geom);

-- ---------------------------------------------------------------------------
-- Operating nodes. All rows are simulation candidates unless proven otherwise.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS logistics_bases (
  id                  TEXT PRIMARY KEY,
  name                TEXT NOT NULL,
  location            geometry(Point, 4326) NOT NULL,
  ground_elev_m       DOUBLE PRECISION,
  verification_status TEXT NOT NULL,
  source              TEXT,
  notes               TEXT
);
CREATE INDEX IF NOT EXISTS idx_bases_geom ON logistics_bases USING GIST (location);

CREATE TABLE IF NOT EXISTS recovery_hubs (
  id                  TEXT PRIMARY KEY,
  scenario_id         TEXT REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  name                TEXT NOT NULL,
  direction           TEXT NOT NULL,
  location            geometry(Point, 4326) NOT NULL,
  ground_elev_m       DOUBLE PRECISION,
  verification_status TEXT NOT NULL,
  available           BOOLEAN NOT NULL DEFAULT TRUE,
  capacity            INTEGER NOT NULL DEFAULT 4,
  occupied            INTEGER NOT NULL DEFAULT 0,
  charging            BOOLEAN NOT NULL DEFAULT TRUE,
  power_pct           DOUBLE PRECISION,
  source              TEXT,
  notes               JSONB
);
CREATE INDEX IF NOT EXISTS idx_hubs_geom ON recovery_hubs USING GIST (location);

-- ---------------------------------------------------------------------------
-- Fleet
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS mother_drones (
  id          TEXT PRIMARY KEY,
  scenario_id TEXT REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  status      TEXT NOT NULL,
  battery     JSONB NOT NULL,
  position    geometry(PointZ, 4326) NOT NULL,
  capacity    INTEGER NOT NULL,
  carried     JSONB NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS child_drones (
  id          TEXT PRIMARY KEY,
  scenario_id TEXT REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  slot        INTEGER NOT NULL,
  status      TEXT NOT NULL,
  battery     JSONB NOT NULL,
  position    geometry(PointZ, 4326) NOT NULL,
  payload_kg  DOUBLE PRECISION NOT NULL DEFAULT 0,
  health_pct  DOUBLE PRECISION NOT NULL DEFAULT 100,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_children_geom ON child_drones USING GIST (position);

CREATE TABLE IF NOT EXISTS drone_batteries (
  id          BIGSERIAL PRIMARY KEY,
  drone_id    TEXT NOT NULL,
  scenario_id TEXT REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  soc_pct     DOUBLE PRECISION NOT NULL,
  soh_pct     DOUBLE PRECISION NOT NULL,
  voltage_v   DOUBLE PRECISION,
  temp_c      DOUBLE PRECISION,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS drone_telemetry (
  id          BIGSERIAL PRIMARY KEY,
  scenario_id TEXT NOT NULL REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  drone_id    TEXT NOT NULL,
  sim_time_sec DOUBLE PRECISION NOT NULL,
  position    geometry(PointZ, 4326) NOT NULL,
  soc_pct     DOUBLE PRECISION NOT NULL,
  speed_mps   DOUBLE PRECISION NOT NULL,
  status      TEXT NOT NULL,
  remaining_wh DOUBLE PRECISION,
  UNIQUE (scenario_id, drone_id, sim_time_sec)
);
CREATE INDEX IF NOT EXISTS idx_telemetry_scenario_drone_time
  ON drone_telemetry (scenario_id, drone_id, sim_time_sec);
CREATE INDEX IF NOT EXISTS idx_telemetry_geom ON drone_telemetry USING GIST (position);

-- ---------------------------------------------------------------------------
-- Missions, routes, orders
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS drone_missions (
  id                TEXT PRIMARY KEY,
  scenario_id       TEXT REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  drone_id          TEXT NOT NULL,
  stage             TEXT NOT NULL,
  order_ids         JSONB NOT NULL,
  distance_m        DOUBLE PRECISION,
  energy_estimate_wh DOUBLE PRECISION,
  risk              TEXT,
  started_at_sec    DOUBLE PRECISION,
  completed_at_sec  DOUBLE PRECISION,
  notes             JSONB
);

CREATE TABLE IF NOT EXISTS drone_routes (
  id          BIGSERIAL PRIMARY KEY,
  mission_id  TEXT REFERENCES drone_missions(id) ON DELETE CASCADE,
  scenario_id TEXT REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  path        geometry(LineStringZ, 4326) NOT NULL,
  distance_m  DOUBLE PRECISION,
  legal_status TEXT NOT NULL DEFAULT 'UNKNOWN_UNVERIFIED'
);
CREATE INDEX IF NOT EXISTS idx_routes_geom ON drone_routes USING GIST (path);

CREATE TABLE IF NOT EXISTS delivery_orders (
  order_id                TEXT PRIMARY KEY,
  scenario_id             TEXT NOT NULL REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  seed                    BIGINT NOT NULL,
  pickup_id               TEXT NOT NULL,
  delivery_id             TEXT NOT NULL,
  pickup_point            geometry(Point, 4326) NOT NULL,
  delivery_point          geometry(Point, 4326) NOT NULL,
  pickup_zone             TEXT,
  delivery_zone           TEXT,
  weight_kg               DOUBLE PRECISION NOT NULL,
  dimensions              JSONB NOT NULL,
  category                TEXT NOT NULL,
  priority                TEXT NOT NULL,
  status                  TEXT NOT NULL,
  assigned_drone_id       TEXT,
  created_at              TIMESTAMPTZ NOT NULL,
  deadline                TIMESTAMPTZ NOT NULL,
  estimated_delivery_time TIMESTAMPTZ,
  actual_delivery_time    TIMESTAMPTZ,
  energy_estimate_wh      DOUBLE PRECISION,
  delivery_method         TEXT NOT NULL,
  attempts                INTEGER NOT NULL DEFAULT 0,
  failure_reason          TEXT,
  history                 JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_scenario_status ON delivery_orders (scenario_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_pickup_geom ON delivery_orders USING GIST (pickup_point);
CREATE INDEX IF NOT EXISTS idx_orders_delivery_geom ON delivery_orders USING GIST (delivery_point);

CREATE TABLE IF NOT EXISTS delivery_packages (
  package_id      TEXT PRIMARY KEY,
  order_id        TEXT NOT NULL REFERENCES delivery_orders(order_id) ON DELETE CASCADE,
  scenario_id     TEXT NOT NULL,
  weight_kg       DOUBLE PRECISION NOT NULL,
  dimensions      JSONB NOT NULL,
  category        TEXT NOT NULL,
  delivery_method TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS delivery_events (
  id           BIGSERIAL PRIMARY KEY,
  scenario_id  TEXT NOT NULL,
  order_id     TEXT NOT NULL,
  status       TEXT NOT NULL,
  at           TIMESTAMPTZ NOT NULL,
  sim_time_sec DOUBLE PRECISION NOT NULL,
  note         TEXT,
  UNIQUE (order_id, status, sim_time_sec)
);
CREATE INDEX IF NOT EXISTS idx_delivery_events_order ON delivery_events (order_id, sim_time_sec);

CREATE TABLE IF NOT EXISTS mission_assignments (
  id             BIGSERIAL PRIMARY KEY,
  scenario_id    TEXT NOT NULL,
  mission_id     TEXT NOT NULL,
  drone_id       TEXT NOT NULL,
  order_id       TEXT NOT NULL,
  assigned_at_sec DOUBLE PRECISION NOT NULL,
  score          DOUBLE PRECISION,
  reason         TEXT
);

CREATE TABLE IF NOT EXISTS recovery_events (
  id           BIGSERIAL PRIMARY KEY,
  scenario_id  TEXT NOT NULL,
  drone_id     TEXT NOT NULL,
  hub_id       TEXT NOT NULL,
  sim_time_sec DOUBLE PRECISION NOT NULL,
  energy_wh    DOUBLE PRECISION,
  reason       TEXT
);

CREATE TABLE IF NOT EXISTS charging_sessions (
  id           BIGSERIAL PRIMARY KEY,
  scenario_id  TEXT NOT NULL,
  drone_id     TEXT NOT NULL,
  hub_id       TEXT NOT NULL,
  start_sec    DOUBLE PRECISION NOT NULL,
  end_sec      DOUBLE PRECISION,
  start_soc_pct DOUBLE PRECISION,
  end_soc_pct  DOUBLE PRECISION
);

CREATE TABLE IF NOT EXISTS maintenance_records (
  id           BIGSERIAL PRIMARY KEY,
  scenario_id  TEXT NOT NULL,
  drone_id     TEXT NOT NULL,
  reason       TEXT NOT NULL,
  start_sec    DOUBLE PRECISION NOT NULL,
  end_sec      DOUBLE PRECISION,
  status       TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Weather, events, alerts, snapshots, audit
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS weather_scenarios (
  id           TEXT PRIMARY KEY,
  scenario_id  TEXT NOT NULL,
  profile      TEXT NOT NULL,
  wind_mps     DOUBLE PRECISION NOT NULL,
  wind_dir_deg DOUBLE PRECISION NOT NULL,
  visibility_km DOUBLE PRECISION NOT NULL,
  temperature_c DOUBLE PRECISION NOT NULL,
  rain_mmh     DOUBLE PRECISION NOT NULL,
  source       TEXT NOT NULL DEFAULT 'synthetic-scenario-generator'
);

CREATE TABLE IF NOT EXISTS simulation_events (
  id           BIGSERIAL PRIMARY KEY,
  scenario_id  TEXT NOT NULL,
  event_id     TEXT NOT NULL,
  sim_time_sec DOUBLE PRECISION NOT NULL,
  at           TIMESTAMPTZ NOT NULL,
  type         TEXT NOT NULL,
  severity     TEXT NOT NULL,
  message      TEXT NOT NULL,
  drone_id     TEXT,
  order_id     TEXT,
  data         JSONB,
  UNIQUE (scenario_id, event_id)
);
CREATE INDEX IF NOT EXISTS idx_sim_events_scenario_time
  ON simulation_events (scenario_id, sim_time_sec);

CREATE TABLE IF NOT EXISTS system_alerts (
  id           BIGSERIAL PRIMARY KEY,
  scenario_id  TEXT NOT NULL,
  alert_id     TEXT NOT NULL,
  sim_time_sec DOUBLE PRECISION NOT NULL,
  at           TIMESTAMPTZ NOT NULL,
  severity     TEXT NOT NULL,
  source       TEXT NOT NULL,
  code         TEXT NOT NULL,
  message      TEXT NOT NULL,
  acknowledged BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS snapshots (
  id           BIGSERIAL PRIMARY KEY,
  scenario_id  TEXT NOT NULL REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  sim_time_sec DOUBLE PRECISION NOT NULL,
  state        JSONB NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_snapshots_scenario ON snapshots (scenario_id, sim_time_sec);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          BIGSERIAL PRIMARY KEY,
  scenario_id TEXT,
  actor       TEXT NOT NULL,
  action      TEXT NOT NULL,
  detail      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS system_state (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Baseline rows
-- ---------------------------------------------------------------------------

INSERT INTO roles (name, description) VALUES
  ('OPERATOR', 'Simulation operator'),
  ('PLANNER', 'Mission planner'),
  ('VIEWER', 'Read-only observer')
ON CONFLICT (name) DO NOTHING;

-- Airspace is unknown by default. Never insert legal_clearance = TRUE without an
-- authoritative source and a human approval workflow.
INSERT INTO airspace_zones (id, name, status, legal_clearance, source, notes)
VALUES (
  'AIRSPACE-QN',
  'Quy Nhon operating area',
  'UNKNOWN_UNVERIFIED',
  FALSE,
  NULL,
  'No official UAS airspace/geofence dataset bundled. Not legally cleared. Simulation only.'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO schema_migrations (version) VALUES (1) ON CONFLICT DO NOTHING;

COMMIT;
