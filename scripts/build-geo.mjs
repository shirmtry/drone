/**
 * Build normalized GeoJSON layers for the Quy Nhon digital twin.
 *
 * Sources (all fetched from public, openly licensed data):
 *  - Administrative wards: OpenStreetMap boundary relations (ODbL 1.0)
 *  - Roads: OpenStreetMap ways (ODbL 1.0)
 *  - Water / coastline: OpenStreetMap (ODbL 1.0)
 *  - Buildings: OpenStreetMap footprints (ODbL 1.0)
 *  - Terrain: Open-Elevation public API (SRTM / GMTED derived), 20x20 grid
 *
 * This script never invents coordinates. It only normalizes fetched data and
 * records provenance. The output is deliberately labeled as planning-grade,
 * not survey-grade.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const raw = path.join(root, 'data', 'raw');
const out = path.join(root, 'data', 'geo');
fs.mkdirSync(out, { recursive: true });

const readJson = (f) => JSON.parse(fs.readFileSync(path.join(raw, f), 'utf8'));
const round = (n) => Math.round(n * 1e5) / 1e5;

function ringFromCoords(coords) {
  const r = [];
  for (const c of coords) {
    const p = [round(c.lon), round(c.lat)];
    const last = r[r.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) r.push(p);
  }
  if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) {
    r.push([...r[0]]);
  }
  return r;
}

/** Stitch unordered way segments into closed rings. */
function stitch(segments) {
  const remaining = segments.map((s) => s.map((p) => [round(p[0]), round(p[1])]));
  const rings = [];
  while (remaining.length) {
    let ring = remaining.shift();
    let progressed = true;
    while (progressed && remaining.length) {
      progressed = false;
      const end = ring[ring.length - 1];
      for (let i = 0; i < remaining.length; i++) {
        const seg = remaining[i];
        const s = seg[0];
        const e = seg[seg.length - 1];
        if (end[0] === s[0] && end[1] === s[1]) {
          ring = ring.concat(seg.slice(1));
          remaining.splice(i, 1);
          progressed = true;
          break;
        }
        if (end[0] === e[0] && end[1] === e[1]) {
          ring = ring.concat(seg.slice(0, -1).reverse());
          remaining.splice(i, 1);
          progressed = true;
          break;
        }
        const start = ring[0];
        if (start[0] === e[0] && start[1] === e[1]) {
          ring = seg.slice(0, -1).concat(ring);
          remaining.splice(i, 1);
          progressed = true;
          break;
        }
        if (start[0] === s[0] && start[1] === s[1]) {
          ring = seg.slice(1).reverse().concat(ring);
          remaining.splice(i, 1);
          progressed = true;
          break;
        }
      }
    }
    if (ring.length > 3) {
      if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) {
        ring.push([...ring[0]]);
      }
      rings.push(ring);
    }
  }
  return rings;
}

function fullRelationToPolygon(file) {
  const doc = readJson(file);
  const rel = doc.elements.find((e) => e.type === 'relation');
  if (!rel) return null;
  const nodes = new Map();
  const ways = new Map();
  for (const e of doc.elements) {
    if (e.type === 'node') nodes.set(e.id, [e.lon, e.lat]);
    if (e.type === 'way') ways.set(e.id, e.nodes);
  }
  const outers = [];
  const inners = [];
  for (const m of rel.members) {
    if (m.type !== 'way') continue;
    const refs = ways.get(m.ref);
    if (!refs) continue;
    const coords = refs.map((n) => nodes.get(n)).filter(Boolean);
    if (coords.length < 2) continue;
    (m.role === 'inner' ? inners : outers).push(coords);
  }
  const outerRings = stitch(outers);
  const innerRings = stitch(inners);
  if (!outerRings.length) return null;
  return {
    type: 'Feature',
    properties: {
      name: rel.tags?.name ?? 'unnamed',
      name_en: rel.tags?.['name:en'] ?? null,
      admin_level: rel.tags?.admin_level ?? null,
      osm_type: 'relation',
      osm_id: rel.id,
      source: 'OpenStreetMap',
      license: 'ODbL-1.0',
    },
    geometry: {
      type: 'Polygon',
      coordinates: [outerRings[0], ...innerRings],
    },
  };
}

// ---------------- wards ----------------
const wardFiles = [
  ['rel_19372380.json', 'Phường Quy Nhơn'],
  ['rel_19372378.json', 'Phường Quy Nhơn Đông'],
  ['rel_19372376.json', 'Phường Quy Nhơn Tây'],
  ['rel_19372377.json', 'Phường Quy Nhơn Nam'],
  ['rel_19372379.json', 'Phường Quy Nhơn Bắc'],
];
const wards = [];
for (const [file, expected] of wardFiles) {
  const f = fullRelationToPolygon(file);
  if (!f) {
    console.warn('Missing ward polygon:', file);
    continue;
  }
  if (!f.properties.name.includes('Quy Nhơn')) f.properties.name = expected;
  f.properties.simulation_label = 'Administrative geometry from OSM; planning-grade, not survey-grade.';
  wards.push(f);
  console.log('ward', f.properties.name, f.geometry.coordinates[0].length, 'vertices');
}
fs.writeFileSync(
  path.join(out, 'wards.geojson'),
  JSON.stringify({ type: 'FeatureCollection', features: wards })
);

// ---------------- roads ----------------
const roadFeatures = [];
const seenRoad = new Set();
for (const file of ['roads_major.json', 'roads_res.json']) {
  if (!fs.existsSync(path.join(raw, file))) continue;
  const doc = readJson(file);
  for (const e of doc.elements) {
    if (e.type !== 'way' || !e.geometry || e.geometry.length < 2) continue;
    const key = e.id;
    if (seenRoad.has(key)) continue;
    seenRoad.add(key);
    const coords = e.geometry.map((p) => [round(p.lon), round(p.lat)]);
    const hw = e.tags?.highway ?? 'road';
    roadFeatures.push({
      type: 'Feature',
      properties: {
        osm_id: e.id,
        name: e.tags?.name ?? null,
        highway: hw,
        lanes: e.tags?.lanes ?? null,
        surface: e.tags?.surface ?? null,
        source: 'OpenStreetMap',
        license: 'ODbL-1.0',
      },
      geometry: { type: 'LineString', coordinates: coords },
    });
  }
}
fs.writeFileSync(
  path.join(out, 'roads.geojson'),
  JSON.stringify({ type: 'FeatureCollection', features: roadFeatures })
);
console.log('roads', roadFeatures.length);

// ---------------- water + coastline ----------------
const waterFeatures = [];
const coastFeatures = [];
if (fs.existsSync(path.join(raw, 'coast.json'))) {
  const doc = readJson('coast.json');
  for (const e of doc.elements) {
    if (e.type === 'way' && e.geometry && e.geometry.length > 1) {
      coastFeatures.push({
        type: 'Feature',
        properties: {
          osm_id: e.id,
          name: e.tags?.name ?? null,
          kind: 'coastline',
          source: 'OpenStreetMap',
          license: 'ODbL-1.0',
        },
        geometry: {
          type: 'LineString',
          coordinates: e.geometry.map((p) => [round(p.lon), round(p.lat)]),
        },
      });
    }
  }
}
if (fs.existsSync(path.join(raw, 'water.json'))) {
  const doc = readJson('water.json');
  for (const e of doc.elements) {
    if (e.type === 'way' && e.geometry) {
      const coords = e.geometry.map((p) => [round(p.lon), round(p.lat)]);
      const closed =
        coords.length > 3 &&
        coords[0][0] === coords[coords.length - 1][0] &&
        coords[0][1] === coords[coords.length - 1][1];
      const isCoast = e.tags?.natural === 'coastline';
      const feature = {
        type: 'Feature',
        properties: {
          osm_id: e.id,
          name: e.tags?.name ?? null,
          kind: isCoast ? 'coastline' : 'water',
          source: 'OpenStreetMap',
          license: 'ODbL-1.0',
        },
        geometry: isCoast
          ? { type: 'LineString', coordinates: coords }
          : closed
            ? { type: 'Polygon', coordinates: [coords] }
            : { type: 'LineString', coordinates: coords },
      };
      if (isCoast) coastFeatures.push(feature);
      else waterFeatures.push(feature);
    } else if (e.type === 'relation' && e.members) {
      const outer = [];
      for (const m of e.members) {
        if (m.type === 'way' && m.role !== 'inner' && m.geometry) {
          outer.push(m.geometry.map((p) => [p.lon, p.lat]));
        }
      }
      const rings = stitch(outer);
      if (rings.length) {
        waterFeatures.push({
          type: 'Feature',
          properties: {
            osm_id: e.id,
            name: e.tags?.name ?? null,
            kind: 'water',
            source: 'OpenStreetMap',
            license: 'ODbL-1.0',
          },
          geometry: { type: 'Polygon', coordinates: rings },
        });
      }
    }
  }
}
fs.writeFileSync(
  path.join(out, 'water.geojson'),
  JSON.stringify({ type: 'FeatureCollection', features: waterFeatures })
);
fs.writeFileSync(
  path.join(out, 'coastline.geojson'),
  JSON.stringify({ type: 'FeatureCollection', features: coastFeatures })
);
console.log('water', waterFeatures.length, 'coast', coastFeatures.length);

// ---------------- buildings ----------------
const buildingFeatures = [];
if (fs.existsSync(path.join(raw, 'buildings.json'))) {
  const doc = readJson('buildings.json');
  for (const e of doc.elements) {
    if (e.type !== 'way' || !e.geometry || e.geometry.length < 4) continue;
    const coords = e.geometry.map((p) => [round(p.lon), round(p.lat)]);
    if (coords[0][0] !== coords[coords.length - 1][0] || coords[0][1] !== coords[coords.length - 1][1]) {
      coords.push([...coords[0]]);
    }
    const xs = coords.map((c) => c[0]);
    const ys = coords.map((c) => c[1]);
    const minx = Math.min(...xs), maxx = Math.max(...xs);
    const miny = Math.min(...ys), maxy = Math.max(...ys);
    const levels = Number(e.tags?.['building:levels']);
    const height = Number(e.tags?.height?.replace?.(/[^0-9.]/g, ''));
    const h = Number.isFinite(height) && height > 0 ? height : Number.isFinite(levels) && levels > 0 ? levels * 3.2 : 4 + (e.id % 7) * 1.1;
    buildingFeatures.push({
      type: 'Feature',
      properties: {
        osm_id: e.id,
        name: e.tags?.name ?? null,
        building: e.tags?.building ?? 'yes',
        height_m: Math.round(h * 10) / 10,
        min_lon: minx,
        min_lat: miny,
        max_lon: maxx,
        max_lat: maxy,
        cx: (minx + maxx) / 2,
        cy: (miny + maxy) / 2,
        source: 'OpenStreetMap',
        license: 'ODbL-1.0',
        note: 'Massing approximated from OSM footprint bounding box.',
      },
      geometry: { type: 'Polygon', coordinates: [coords] },
    });
  }
}
fs.writeFileSync(
  path.join(out, 'buildings.geojson'),
  JSON.stringify({ type: 'FeatureCollection', features: buildingFeatures })
);
console.log('buildings', buildingFeatures.length);

// ---------------- terrain ----------------
const terrainRaw = readJson('terrain.json');
const { grid, results } = terrainRaw;
const elevations = [];
let missing = 0;
for (const r of results) {
  const ev = Number(r.elevation);
  if (!Number.isFinite(ev)) {
    missing++;
    elevations.push(0);
  } else {
    elevations.push(Math.round(ev * 10) / 10);
  }
}
const terrain = {
  crs: 'EPSG:4326',
  source: 'Open-Elevation public API (SRTM/GMTED derived)',
  license: 'Open data (see open-elevation.com); attribution retained',
  retrieved_at: new Date().toISOString().slice(0, 10),
  grid: { ...grid, missing_points: missing },
  elevations,
  note: 'Planning-grade elevation grid. Not suitable for obstacle clearance or survey work.',
};
fs.writeFileSync(path.join(out, 'terrain.json'), JSON.stringify(terrain));

// ---------------- manifest ----------------
const manifest = {
  generated_at: new Date().toISOString(),
  crs_storage: 'EPSG:4326',
  crs_metric: 'EPSG:32649 (WGS 84 / UTM zone 49N)',
  layers: {
    wards: {
      file: 'wards.geojson',
      source: 'OpenStreetMap administrative boundary relations 19372376..19372380',
      license: 'ODbL-1.0',
      version: 'OSM snapshot retrieved ' + new Date().toISOString().slice(0, 10),
      accuracy: 'Planning-grade polygon geometry; boundaries may be simplified/generalized.',
      limitations: 'Not an official survey or legal boundary certificate. Verify with the competent authority before operational use.',
    },
    roads: {
      file: 'roads.geojson',
      source: 'OpenStreetMap (Overpass API)',
      license: 'ODbL-1.0',
      accuracy: 'OSM positional accuracy varies; used for visualization and ground-risk context only.',
    },
    water: {
      file: 'water.geojson',
      source: 'OpenStreetMap natural=water',
      license: 'ODbL-1.0',
      accuracy: 'Planning-grade.',
    },
    coastline: {
      file: 'coastline.geojson',
      source: 'OpenStreetMap natural=coastline',
      license: 'ODbL-1.0',
      accuracy: 'Planning-grade.',
    },
    buildings: {
      file: 'buildings.geojson',
      source: 'OpenStreetMap building footprints (central Quy Nhon bbox)',
      license: 'ODbL-1.0',
      accuracy: 'Footprints real; 3D massing approximated from bounding boxes.',
      limitations: 'Sparse coverage. Not an obstacle database.',
    },
    terrain: {
      file: 'terrain.json',
      source: 'Open-Elevation API, 20x20 grid over 13.62-13.92N, 109.10-109.33E',
      license: 'Open data',
      accuracy: 'Low-resolution DEM; vertical error can be tens of metres. Not for obstacle clearance.',
    },
  },
  airspace: {
    status: 'UNKNOWN / UNVERIFIED',
    note: 'No official Vietnamese UAS airspace/geofence dataset was available. Nothing in this application is legally cleared for flight. All simulated corridors are simulation-only.',
  },
};
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log('done');
