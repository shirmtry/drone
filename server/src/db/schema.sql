-- SQLite fallback schema for local development.
-- Production schema with PostGIS geometry columns is in db/postgres/schema.sql.
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role_id INTEGER REFERENCES roles(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS simulation_seeds (
  seed INTEGER PRIMARY KEY,
  checksum TEXT NOT NULL,
  order_count INTEGER NOT NULL,
  generator_version TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS simulation_scenarios (
  id TEXT PRIMARY KEY,
  seed INTEGER NOT NULL REFERENCES simulation_seeds(seed),
  config_json TEXT NOT NULL,
  checksum TEXT NOT NULL,
  generator_version TEXT NOT NULL,
  scenario_version TEXT NOT NULL,
  created_at TEXT NOT NULL,
  order_count INTEGER NOT NULL,
  weather_json TEXT NOT NULL,
  bundle_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'IDLE',
  sim_time_sec REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scenarios_seed ON simulation_scenarios(seed);

CREATE TABLE IF NOT EXISTS geographic_zones (
  id TEXT PRIMARY KEY,
  scenario_id TEXT REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  admin_level TEXT,
  source TEXT NOT NULL,
  license TEXT NOT NULL,
  geojson TEXT NOT NULL,
  min_lat REAL,
  min_lon REAL,
  max_lat REAL,
  max_lon REAL
);

CREATE TABLE IF NOT EXISTS geographic_features (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  layer TEXT NOT NULL,
  osm_id TEXT,
  name TEXT,
  source TEXT NOT NULL,
  license TEXT NOT NULL,
  geojson TEXT NOT NULL,
  min_lat REAL,
  min_lon REAL,
  max_lat REAL,
  max_lon REAL
);
CREATE INDEX IF NOT EXISTS idx_features_layer ON geographic_features(layer);

CREATE TABLE IF NOT EXISTS airspace_zones (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  legal_clearance INTEGER NOT NULL DEFAULT 0,
  source TEXT,
  notes TEXT,
  geojson TEXT,
  min_lat REAL,
  min_lon REAL,
  max_lat REAL,
  max_lon REAL
);

CREATE TABLE IF NOT EXISTS logistics_bases (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  ground_elev_m REAL,
  verification_status TEXT NOT NULL,
  source TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS recovery_hubs (
  id TEXT PRIMARY KEY,
  scenario_id TEXT REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  direction TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  ground_elev_m REAL,
  verification_status TEXT NOT NULL,
  available INTEGER NOT NULL DEFAULT 1,
  capacity INTEGER NOT NULL DEFAULT 4,
  occupied INTEGER NOT NULL DEFAULT 0,
  charging INTEGER NOT NULL DEFAULT 1,
  power_pct REAL,
  source TEXT,
  notes_json TEXT
);

CREATE TABLE IF NOT EXISTS mother_drones (
  id TEXT PRIMARY KEY,
  scenario_id TEXT REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  battery_json TEXT NOT NULL,
  position_json TEXT NOT NULL,
  capacity INTEGER NOT NULL,
  carried_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS child_drones (
  id TEXT PRIMARY KEY,
  scenario_id TEXT REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL,
  status TEXT NOT NULL,
  battery_json TEXT NOT NULL,
  position_json TEXT NOT NULL,
  payload_kg REAL NOT NULL DEFAULT 0,
  health_pct REAL NOT NULL DEFAULT 100,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS drone_batteries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  drone_id TEXT NOT NULL,
  scenario_id TEXT REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  soc_pct REAL NOT NULL,
  soh_pct REAL NOT NULL,
  voltage_v REAL,
  temp_c REAL,
  recorded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS drone_telemetry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scenario_id TEXT NOT NULL REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  drone_id TEXT NOT NULL,
  sim_time_sec REAL NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  alt_agl_m REAL NOT NULL,
  soc_pct REAL NOT NULL,
  speed_mps REAL NOT NULL,
  status TEXT NOT NULL,
  remaining_wh REAL
);
CREATE INDEX IF NOT EXISTS idx_telemetry_scenario_drone_time
  ON drone_telemetry(scenario_id, drone_id, sim_time_sec);
CREATE UNIQUE INDEX IF NOT EXISTS idx_telemetry_unique
  ON drone_telemetry(scenario_id, drone_id, sim_time_sec);

CREATE TABLE IF NOT EXISTS drone_missions (
  id TEXT PRIMARY KEY,
  scenario_id TEXT REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  drone_id TEXT NOT NULL,
  stage TEXT NOT NULL,
  order_ids_json TEXT NOT NULL,
  distance_m REAL,
  energy_estimate_wh REAL,
  risk TEXT,
  started_at_sec REAL,
  completed_at_sec REAL,
  notes_json TEXT
);

CREATE TABLE IF NOT EXISTS drone_routes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mission_id TEXT REFERENCES drone_missions(id) ON DELETE CASCADE,
  scenario_id TEXT REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  waypoints_json TEXT NOT NULL,
  distance_m REAL,
  legal_status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS delivery_orders (
  order_id TEXT PRIMARY KEY,
  scenario_id TEXT NOT NULL REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  seed INTEGER NOT NULL,
  pickup_id TEXT NOT NULL,
  delivery_id TEXT NOT NULL,
  pickup_lat REAL NOT NULL,
  pickup_lon REAL NOT NULL,
  delivery_lat REAL NOT NULL,
  delivery_lon REAL NOT NULL,
  pickup_zone TEXT,
  delivery_zone TEXT,
  weight_kg REAL NOT NULL,
  dimensions_json TEXT NOT NULL,
  category TEXT NOT NULL,
  created_at TEXT NOT NULL,
  deadline TEXT NOT NULL,
  priority TEXT NOT NULL,
  status TEXT NOT NULL,
  assigned_drone_id TEXT,
  estimated_delivery_time TEXT,
  actual_delivery_time TEXT,
  energy_estimate_wh REAL,
  delivery_method TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  failure_reason TEXT,
  history_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_scenario_status ON delivery_orders(scenario_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_scenario_created ON delivery_orders(scenario_id, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_pickup_bbox ON delivery_orders(pickup_lat, pickup_lon);
CREATE INDEX IF NOT EXISTS idx_orders_delivery_bbox ON delivery_orders(delivery_lat, delivery_lon);

CREATE TABLE IF NOT EXISTS delivery_packages (
  package_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES delivery_orders(order_id) ON DELETE CASCADE,
  scenario_id TEXT NOT NULL,
  weight_kg REAL NOT NULL,
  dimensions_json TEXT NOT NULL,
  category TEXT NOT NULL,
  delivery_method TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS delivery_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scenario_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  status TEXT NOT NULL,
  at TEXT NOT NULL,
  sim_time_sec REAL NOT NULL,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_delivery_events_order ON delivery_events(order_id, sim_time_sec);
CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_events_unique
  ON delivery_events(order_id, status, sim_time_sec);

CREATE TABLE IF NOT EXISTS mission_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scenario_id TEXT NOT NULL,
  mission_id TEXT NOT NULL,
  drone_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  assigned_at_sec REAL NOT NULL,
  score REAL,
  reason TEXT
);

CREATE TABLE IF NOT EXISTS recovery_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scenario_id TEXT NOT NULL,
  drone_id TEXT NOT NULL,
  hub_id TEXT NOT NULL,
  sim_time_sec REAL NOT NULL,
  energy_wh REAL,
  reason TEXT
);

CREATE TABLE IF NOT EXISTS charging_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scenario_id TEXT NOT NULL,
  drone_id TEXT NOT NULL,
  hub_id TEXT NOT NULL,
  start_sec REAL NOT NULL,
  end_sec REAL,
  start_soc_pct REAL,
  end_soc_pct REAL
);

CREATE TABLE IF NOT EXISTS maintenance_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scenario_id TEXT NOT NULL,
  drone_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  start_sec REAL NOT NULL,
  end_sec REAL,
  status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS weather_scenarios (
  id TEXT PRIMARY KEY,
  scenario_id TEXT NOT NULL,
  profile TEXT NOT NULL,
  wind_mps REAL NOT NULL,
  wind_dir_deg REAL NOT NULL,
  visibility_km REAL NOT NULL,
  temperature_c REAL NOT NULL,
  rain_mmh REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'synthetic-scenario-generator'
);

CREATE TABLE IF NOT EXISTS simulation_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scenario_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  sim_time_sec REAL NOT NULL,
  at TEXT NOT NULL,
  type TEXT NOT NULL,
  severity TEXT NOT NULL,
  message TEXT NOT NULL,
  drone_id TEXT,
  order_id TEXT,
  data_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_sim_events_scenario_time ON simulation_events(scenario_id, sim_time_sec);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sim_events_unique ON simulation_events(scenario_id, event_id);

CREATE TABLE IF NOT EXISTS system_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scenario_id TEXT NOT NULL,
  alert_id TEXT NOT NULL,
  sim_time_sec REAL NOT NULL,
  at TEXT NOT NULL,
  severity TEXT NOT NULL,
  source TEXT NOT NULL,
  code TEXT NOT NULL,
  message TEXT NOT NULL,
  acknowledged INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scenario_id TEXT NOT NULL REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
  sim_time_sec REAL NOT NULL,
  state_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_snapshots_scenario ON snapshots(scenario_id, sim_time_sec);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scenario_id TEXT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO roles (id, name, description) VALUES
  (1, 'OPERATOR', 'Simulation operator'),
  (2, 'PLANNER', 'Mission planner'),
  (3, 'VIEWER', 'Read-only observer');
INSERT OR IGNORE INTO users (id, username, display_name, role_id, created_at)
  VALUES (1, 'sim-operator', 'Simulation Operator', 1, '2026-01-01T00:00:00Z');
INSERT OR IGNORE INTO airspace_zones (id, name, status, legal_clearance, source, notes)
  VALUES ('AIRSPACE-QN', 'Quy Nhon operating area', 'UNKNOWN_UNVERIFIED', 0, NULL,
    'No official UAS airspace/geofence dataset bundled. Not legally cleared. Simulation only.');
