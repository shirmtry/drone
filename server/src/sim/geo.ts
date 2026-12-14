import fs from 'node:fs';
import path from 'node:path';
import { GEO_DIR, GEO_BOUNDS } from '../config.ts';
import type { LatLon } from '@qn/shared';
import { Rng } from './prng.ts';

export interface Ward {
  id: string;
  name: string;
  nameEn: string;
  rings: number[][][];
  bbox: { minLon: number; minLat: number; maxLon: number; maxLat: number };
  centroid: LatLon;
  roadPoints: RoadPoint[];
}

export interface RoadPoint {
  lat: number;
  lon: number;
  highway: string;
  name: string | null;
  ward: string | null;
}

export interface TerrainGrid {
  lat0: number;
  lat1: number;
  lon0: number;
  lon1: number;
  n: number;
  m: number;
  elevations: number[];
}

const EARTH_RADIUS_M = 6371008.8;

export function haversineM(a: LatLon, b: LatLon): number {
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLon = (b.lon - a.lon) * toRad;
  const lat1 = a.lat * toRad;
  const lat2 = b.lat * toRad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearingDeg(a: LatLon, b: LatLon): number {
  const toRad = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * toRad) * Math.cos(b.lat * toRad);
  const x =
    Math.cos(a.lat * toRad) * Math.sin(b.lat * toRad) -
    Math.sin(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.cos((b.lon - a.lon) * toRad);
  return (Math.atan2(y, x) * 180) / Math.PI;
}

export function destinationPoint(a: LatLon, bearing: number, distanceM: number): LatLon {
  const toRad = Math.PI / 180;
  const toDeg = 180 / Math.PI;
  const d = distanceM / EARTH_RADIUS_M;
  const br = bearing * toRad;
  const lat1 = a.lat * toRad;
  const lon1 = a.lon * toRad;
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br)
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(br) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2)
    );
  return { lat: lat2 * toDeg, lon: lon2 * toDeg };
}

export function interpolate(a: LatLon, b: LatLon, t: number): LatLon {
  return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
}

export function pointInRing(lat: number, lon: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + Number.EPSILON) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(lat: number, lon: number, rings: number[][][]): boolean {
  if (!rings.length) return false;
  if (!pointInRing(lat, lon, rings[0])) return false;
  for (let i = 1; i < rings.length; i++) {
    if (pointInRing(lat, lon, rings[i])) return false;
  }
  return true;
}

function bboxOf(ring: number[][]) {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of ring) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return { minLon, minLat, maxLon, maxLat };
}

function centroidOf(ring: number[][]): LatLon {
  let lat = 0;
  let lon = 0;
  for (const p of ring) {
    lon += p[0];
    lat += p[1];
  }
  return { lat: lat / ring.length, lon: lon / ring.length };
}

export class GeoWorld {
  wards: Ward[] = [];
  terrain!: TerrainGrid;
  waterRings: { rings: number[][][]; bbox: ReturnType<typeof bboxOf> }[] = [];
  coastline: number[][][] = [];
  roads: { name: string | null; highway: string; coords: number[][] }[] = [];
  buildings: {
    id: number;
    cx: number;
    cy: number;
    widthM: number;
    depthM: number;
    heightM: number;
    rotation: number;
  }[] = [];
  private roadBucket = new Map<string, RoadPoint[]>();
  private readonly bucketSize = 0.004;
  manifest: Record<string, unknown> = {};

  constructor() {
    this.load();
  }

  private load() {
    const wardsGeo = JSON.parse(fs.readFileSync(path.join(GEO_DIR, 'wards.geojson'), 'utf8'));
    this.terrain = this.loadTerrain();
    for (const feature of wardsGeo.features) {
      const rings = feature.geometry.type === 'Polygon' ? feature.geometry.coordinates : feature.geometry.coordinates[0];
      const outer = rings[0] as number[][];
      const bbox = bboxOf(outer);
      const centroid = centroidOf(outer);
      this.wards.push({
        id: String(feature.properties.osm_id),
        name: feature.properties.name,
        nameEn: feature.properties.name_en ?? feature.properties.name,
        rings,
        bbox,
        centroid,
        roadPoints: [],
      });
    }

    const roadsGeo = JSON.parse(fs.readFileSync(path.join(GEO_DIR, 'roads.geojson'), 'utf8'));
    for (const feature of roadsGeo.features) {
      const coords = feature.geometry.coordinates as number[][];
      this.roads.push({
        name: feature.properties.name,
        highway: feature.properties.highway,
        coords,
      });
      // Sample vertices to build a spatial index of public-area nodes.
      const stride = coords.length > 80 ? 3 : 1;
      for (let i = 0; i < coords.length; i += stride) {
        const [lon, lat] = coords[i];
        if (!this.inBounds(lat, lon)) continue;
        const ward = this.wardAt(lat, lon);
        if (!ward) continue;
        const rp: RoadPoint = {
          lat,
          lon,
          highway: feature.properties.highway,
          name: feature.properties.name,
          ward: ward.name,
        };
        ward.roadPoints.push(rp);
        const key = this.bucketKey(lat, lon);
        if (!this.roadBucket.has(key)) this.roadBucket.set(key, []);
        this.roadBucket.get(key)!.push(rp);
      }
    }

    const waterGeo = JSON.parse(fs.readFileSync(path.join(GEO_DIR, 'water.geojson'), 'utf8'));
    for (const feature of waterGeo.features) {
      if (feature.geometry.type !== 'Polygon') continue;
      const rings = feature.geometry.coordinates as number[][][];
      this.waterRings.push({ rings, bbox: bboxOf(rings[0]) });
    }

    const coastGeo = JSON.parse(fs.readFileSync(path.join(GEO_DIR, 'coastline.geojson'), 'utf8'));
    for (const feature of coastGeo.features) {
      this.coastline.push(feature.geometry.coordinates as number[][]);
    }

    const buildingsGeo = JSON.parse(fs.readFileSync(path.join(GEO_DIR, 'buildings.geojson'), 'utf8'));
    for (const feature of buildingsGeo.features) {
      const p = feature.properties;
      const latSpan = p.max_lat - p.min_lat;
      const lonSpan = p.max_lon - p.min_lon;
      const widthM = Math.max(4, lonSpan * 111320 * Math.cos((p.cy * Math.PI) / 180));
      const depthM = Math.max(4, latSpan * 110540);
      this.buildings.push({
        id: p.osm_id,
        cx: p.cx,
        cy: p.cy,
        widthM,
        depthM,
        heightM: p.height_m,
        rotation: 0,
      });
    }

    this.manifest = JSON.parse(fs.readFileSync(path.join(GEO_DIR, 'manifest.json'), 'utf8'));
  }

  private loadTerrain(): TerrainGrid {
    const raw = JSON.parse(fs.readFileSync(path.join(GEO_DIR, 'terrain.json'), 'utf8'));
    return { ...raw.grid, elevations: raw.elevations };
  }

  private bucketKey(lat: number, lon: number) {
    return `${Math.floor(lat / this.bucketSize)}:${Math.floor(lon / this.bucketSize)}`;
  }

  inBounds(lat: number, lon: number): boolean {
    return (
      lat >= GEO_BOUNDS.minLat &&
      lat <= GEO_BOUNDS.maxLat &&
      lon >= GEO_BOUNDS.minLon &&
      lon <= GEO_BOUNDS.maxLon
    );
  }

  wardAt(lat: number, lon: number): Ward | null {
    for (const w of this.wards) {
      if (
        lat < w.bbox.minLat ||
        lat > w.bbox.maxLat ||
        lon < w.bbox.minLon ||
        lon > w.bbox.maxLon
      )
        continue;
      if (pointInPolygon(lat, lon, w.rings)) return w;
    }
    return null;
  }

  isWater(lat: number, lon: number): boolean {
    for (const w of this.waterRings) {
      if (
        lat < w.bbox.minLat ||
        lat > w.bbox.maxLat ||
        lon < w.bbox.minLon ||
        lon > w.bbox.maxLon
      )
        continue;
      if (pointInPolygon(lat, lon, w.rings)) return true;
    }
    return false;
  }

  elevationAt(lat: number, lon: number): number {
    const { lat0, lat1, lon0, lon1, n, m, elevations } = this.terrain;
    const fi = ((lat - lat0) / (lat1 - lat0)) * (n - 1);
    const fj = ((lon - lon0) / (lon1 - lon0)) * (m - 1);
    const i0 = Math.max(0, Math.min(n - 1, Math.floor(fi)));
    const j0 = Math.max(0, Math.min(m - 1, Math.floor(fj)));
    const i1 = Math.min(n - 1, i0 + 1);
    const j1 = Math.min(m - 1, j0 + 1);
    const ti = Math.max(0, Math.min(1, fi - i0));
    const tj = Math.max(0, Math.min(1, fj - j0));
    const e00 = elevations[i0 * m + j0] ?? 0;
    const e10 = elevations[i1 * m + j0] ?? e00;
    const e01 = elevations[i0 * m + j1] ?? e00;
    const e11 = elevations[i1 * m + j1] ?? e10;
    const a = e00 * (1 - ti) + e10 * ti;
    const b = e01 * (1 - ti) + e11 * ti;
    return Math.round((a * (1 - tj) + b * tj) * 10) / 10;
  }

  nearestRoadPoint(lat: number, lon: number, maxDistanceM = 400): RoadPoint | null {
    const cellLat = Math.floor(lat / this.bucketSize);
    const cellLon = Math.floor(lon / this.bucketSize);
    let best: RoadPoint | null = null;
    let bestDist = Infinity;
    for (let di = -2; di <= 2; di++) {
      for (let dj = -2; dj <= 2; dj++) {
        const list = this.roadBucket.get(`${cellLat + di}:${cellLon + dj}`);
        if (!list) continue;
        for (const rp of list) {
          const d = haversineM({ lat, lon }, rp);
          if (d < bestDist) {
            bestDist = d;
            best = rp;
          }
        }
      }
    }
    if (best && bestDist <= maxDistanceM) return best;
    return null;
  }

  /**
   * Sample a deterministic synthetic public-area node inside a ward.
   * Prefers vertices of real OSM roads (public space context), never a
   * fabricated private address. Labeled synthetic in the scenario.
   */
  samplePublicNode(ward: Ward, rng: Rng, avoidWater = true): LatLon {
    const weights: Record<string, number> = {
      primary: 5,
      secondary: 4,
      tertiary: 3,
      residential: 2,
      trunk: 4,
    };
    for (let attempt = 0; attempt < 60; attempt++) {
      const source =
        ward.roadPoints.length > 8
          ? rng.weighted(
              ward.roadPoints.map((p) => ({
                value: p,
                weight: weights[p.highway] ?? 1,
              }))
            )
          : null;
      let lat: number;
      let lon: number;
      if (source) {
        const jitterM = rng.float(-55, 55);
        const bearing = rng.float(0, 360);
        const p = destinationPoint({ lat: source.lat, lon: source.lon }, bearing, jitterM);
        lat = p.lat;
        lon = p.lon;
      } else {
        lat = rng.float(ward.bbox.minLat, ward.bbox.maxLat);
        lon = rng.float(ward.bbox.minLon, ward.bbox.maxLon);
      }
      if (!pointInPolygon(lat, lon, ward.rings)) continue;
      if (avoidWater && this.isWater(lat, lon)) continue;
      const elev = this.elevationAt(lat, lon);
      if (elev < 1.2) continue;
      const snapped = this.nearestRoadPoint(lat, lon, 500);
      if (snapped && pointInPolygon(snapped.lat, snapped.lon, ward.rings) && !this.isWater(snapped.lat, snapped.lon)) {
        return { lat: Math.round(snapped.lat * 1e6) / 1e6, lon: Math.round(snapped.lon * 1e6) / 1e6 };
      }
      return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
    }
    return {
      lat: Math.round(ward.centroid.lat * 1e6) / 1e6,
      lon: Math.round(ward.centroid.lon * 1e6) / 1e6,
    };
  }

  validateCoordinate(lat: number, lon: number): { ok: boolean; reason?: string } {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { ok: false, reason: 'non-finite coordinate' };
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return { ok: false, reason: 'outside WGS84 range' };
    if (!this.inBounds(lat, lon)) return { ok: false, reason: 'outside configured Quy Nhon operating bounds' };
    if (!this.wardAt(lat, lon)) return { ok: false, reason: 'outside the five supported ward polygons' };
    return { ok: true };
  }
}

let cached: GeoWorld | null = null;
export function getGeoWorld(): GeoWorld {
  if (!cached) cached = new GeoWorld();
  return cached;
}
