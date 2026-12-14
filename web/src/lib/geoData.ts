import { useEffect, useState } from 'react';

export interface GeoFeature {
  type: 'Feature';
  properties: Record<string, unknown>;
  geometry: {
    type: string;
    coordinates: unknown;
  };
}

export interface GeoFeatureCollection {
  type: 'FeatureCollection';
  features: GeoFeature[];
}

export interface TerrainGrid {
  crs: string;
  source: string;
  license: string;
  note: string;
  grid: { lat0: number; lat1: number; lon0: number; lon1: number; n: number; m: number; missing_points: number };
  elevations: number[];
}

const cache = new Map<string, Promise<unknown>>();

export function loadJson<T>(path: string): Promise<T> {
  if (!cache.has(path)) {
    cache.set(
      path,
      fetch(path).then(async (res) => {
        if (!res.ok) throw new Error(`Failed to load ${path} (HTTP ${res.status})`);
        return res.json() as Promise<T>;
      })
    );
  }
  return cache.get(path) as Promise<T>;
}

export function useJson<T>(path: string): { data: T | null; loading: boolean; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    loadJson<T>(path)
      .then((value) => {
        if (live) setData(value);
      })
      .catch((err: unknown) => {
        if (live) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [path]);
  return { data, loading, error };
}

/** Bilinear sample of the planning-grade terrain grid. */
export function sampleTerrain(terrain: TerrainGrid | null, lat: number, lon: number): number {
  if (!terrain) return 0;
  const { lat0, lat1, lon0, lon1, n, m } = terrain.grid;
  const fx = Math.max(0, Math.min(m - 1, ((lon - lon0) / (lon1 - lon0)) * (m - 1)));
  const fy = Math.max(0, Math.min(n - 1, ((lat1 - lat) / (lat1 - lat0)) * (n - 1)));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(m - 1, x0 + 1);
  const y1 = Math.min(n - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const at = (x: number, y: number) => terrain.elevations[y * m + x] ?? 0;
  const a = at(x0, y0) * (1 - tx) + at(x1, y0) * tx;
  const b = at(x0, y1) * (1 - tx) + at(x1, y1) * tx;
  return a * (1 - ty) + b * ty;
}
