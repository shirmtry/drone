export const GEO_BOUNDS = {
  minLat: 13.6,
  maxLat: 13.95,
  minLon: 109.05,
  maxLon: 109.35,
};

export const SCENE_CENTER = { lat: 13.775, lon: 109.23 };
export const HORIZONTAL_M_PER_UNIT = 100;
export const VERTICAL_M_PER_UNIT = 20;
export const M_PER_DEG_LAT = 111_320;
export const M_PER_DEG_LON = M_PER_DEG_LAT * Math.cos((SCENE_CENTER.lat * Math.PI) / 180);

/** Project WGS84 to a local 2D SVG viewport. */
export function project2D(
  lat: number,
  lon: number,
  width: number,
  height: number,
  bounds = GEO_BOUNDS
): { x: number; y: number } {
  const x = ((lon - bounds.minLon) / (bounds.maxLon - bounds.minLon)) * width;
  const y = ((bounds.maxLat - lat) / (bounds.maxLat - bounds.minLat)) * height;
  return { x, y };
}

/** Project WGS84 + altitude to scene units (1 unit = 100 m horizontal, 20 m vertical). */
export function project3D(
  lat: number,
  lon: number,
  altitudeMslM = 0
): [number, number, number] {
  const x = ((lon - SCENE_CENTER.lon) * M_PER_DEG_LON) / HORIZONTAL_M_PER_UNIT;
  const z = -((lat - SCENE_CENTER.lat) * M_PER_DEG_LAT) / HORIZONTAL_M_PER_UNIT;
  const y = altitudeMslM / VERTICAL_M_PER_UNIT;
  return [x, y, z];
}

export function groundPosition3D(lat: number, lon: number, groundElevM = 0): [number, number, number] {
  return project3D(lat, lon, groundElevM);
}

/** Scene plane extents in scene units for the GIS bounds. */
export function sceneExtents() {
  const width = ((GEO_BOUNDS.maxLon - GEO_BOUNDS.minLon) * M_PER_DEG_LON) / HORIZONTAL_M_PER_UNIT;
  const depth = ((GEO_BOUNDS.maxLat - GEO_BOUNDS.minLat) * M_PER_DEG_LAT) / HORIZONTAL_M_PER_UNIT;
  return { width, depth };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
