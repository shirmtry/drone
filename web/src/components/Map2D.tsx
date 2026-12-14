import { useMemo } from 'react';
import type { SimState } from '@qn/shared';
import { useJson, type GeoFeatureCollection } from '../lib/geoData';
import { project2D } from '../lib/geo';

const MAP_BOUNDS = { minLat: 13.66, maxLat: 13.88, minLon: 109.1, maxLon: 109.3 };
const W = 1000;
const H = 1000;

const hubColor = (id: string): string => {
  if (id === 'BASE-PRIMARY') return '#fbbf24';
  if (id === 'HUB-NORTH') return '#60a5fa';
  if (id === 'HUB-SOUTH') return '#34d399';
  if (id === 'HUB-EAST') return '#f472b6';
  return '#a78bfa';
};

const childColor = (status: string): string => {
  if (status === 'EMERGENCY' || status === 'COMM_LOSS') return '#f87171';
  if (status === 'RETURNING' || status === 'RECOVERING') return '#fbbf24';
  if (['TO_PICKUP', 'PICKUP_CONFIRMED', 'TO_DELIVERY', 'DELIVERING', 'ASSIGNED'].includes(status)) return '#38bdf8';
  if (status === 'CHARGING' || status === 'DOCKED') return '#34d399';
  return '#94a3b8';
};

export function Map2D({
  state,
  showRoutes = true,
  showOrders = true,
  height = 430,
  onSelectDrone,
}: {
  state: SimState | null;
  showRoutes?: boolean;
  showOrders?: boolean;
  height?: number;
  onSelectDrone?: (id: string) => void;
}) {
  const wards = useJson<GeoFeatureCollection>('/geo/wards.geojson');
  const roads = useJson<GeoFeatureCollection>('/geo/roads.geojson');

  const wardPaths = useMemo(() => {
    if (!wards.data) return [];
    return wards.data.features
      .map((f) => {
        if (f.geometry.type !== 'Polygon') return null;
        const rings = f.geometry.coordinates as number[][][];
        const d = rings
          .map((ring) =>
            ring
              .map(([lon, lat], i) => {
                const p = project2D(lat, lon, W, H, MAP_BOUNDS);
                return `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
              })
              .join(' ')
          )
          .join(' ');
        return { d, name: String(f.properties.name ?? 'Ward') };
      })
      .filter(Boolean) as { d: string; name: string }[];
  }, [wards.data]);

  const roadPaths = useMemo(() => {
    if (!roads.data) return [];
    const paths: string[] = [];
    for (const f of roads.data.features) {
      const coords =
        f.geometry.type === 'LineString'
          ? [f.geometry.coordinates as number[][]]
          : f.geometry.type === 'MultiLineString'
            ? (f.geometry.coordinates as number[][][])
            : [];
      for (const line of coords) {
        if (line.length < 2) continue;
        const d = line
          .map(([lon, lat], i) => {
            const p = project2D(lat, lon, W, H, MAP_BOUNDS);
            return `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          })
          .join(' ');
        paths.push(d);
      }
    }
    return paths;
  }, [roads.data]);

  const activeMissions = state?.missions.filter((m) => m.stage !== 'COMPLETE' && m.stage !== 'ABORTED') ?? [];
  const mother = state?.mother;
  const children = state?.children ?? [];

  return (
    <div className="map2d" style={{ height }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label="Quy Nhon simulation map">
        <defs>
          <radialGradient id="mapGlow" cx="50%" cy="50%" r="70%">
            <stop offset="0%" stopColor="#0e2a3a" />
            <stop offset="100%" stopColor="#050d15" />
          </radialGradient>
        </defs>
        <rect width={W} height={H} fill="url(#mapGlow)" />
        {Array.from({ length: 11 }).map((_, i) => (
          <line key={`h${i}`} x1={0} x2={W} y1={(i * H) / 10} y2={(i * H) / 10} stroke="rgba(56,189,248,0.06)" strokeWidth={1} />
        ))}
        {Array.from({ length: 11 }).map((_, i) => (
          <line key={`v${i}`} x1={(i * W) / 10} x2={(i * W) / 10} y1={0} y2={H} stroke="rgba(56,189,248,0.06)" strokeWidth={1} />
        ))}

        {wardPaths.map((w) => (
          <path key={w.name} d={w.d} fill="rgba(56,189,248,0.035)" stroke="rgba(56,189,248,0.28)" strokeWidth={1.4} />
        ))}
        {roadPaths.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="rgba(148,163,184,0.18)" strokeWidth={0.7} />
        ))}

        {showRoutes &&
          activeMissions.map((m) =>
            m.route?.waypoints?.length ? (
              <polyline
                key={m.id}
                points={m.route.waypoints
                  .map((wp) => {
                    const p = project2D(wp.lat, wp.lon, W, H, MAP_BOUNDS);
                    return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                  })
                  .join(' ')}
                fill="none"
                stroke="rgba(56,189,248,0.55)"
                strokeWidth={1.6}
                strokeDasharray="5 4"
              />
            ) : null
          )}

        {showOrders &&
          activeMissions.map((m) => {
            const p = project2D(m.delivery.lat, m.delivery.lon, W, H, MAP_BOUNDS);
            return <circle key={`d-${m.id}`} cx={p.x} cy={p.y} r={3.2} fill="#facc15" opacity={0.75} />;
          })}

        {state?.hubs.map((hub) => {
          const p = project2D(hub.lat, hub.lon, W, H, MAP_BOUNDS);
          return (
            <g key={hub.id} className="map-hub">
              <circle cx={p.x} cy={p.y} r={14} fill="none" stroke={hubColor(hub.id)} strokeWidth={2} opacity={hub.available ? 0.9 : 0.3} />
              <circle cx={p.x} cy={p.y} r={5} fill={hubColor(hub.id)} opacity={hub.available ? 1 : 0.35} />
              <text x={p.x + 18} y={p.y + 4} fill="#cbd5e1" fontSize={17} fontWeight={600}>
                {hub.id.replace('HUB-', '').replace('BASE-PRIMARY', 'BASE')}
              </text>
              <title>{`${hub.name} — ${hub.available ? 'available (simulation)' : 'unavailable'} — ${hub.verificationStatus}`}</title>
            </g>
          );
        })}

        {mother && (
          <g>
            {(() => {
              const p = project2D(mother.position.lat, mother.position.lon, W, H, MAP_BOUNDS);
              return (
                <>
                  <circle cx={p.x} cy={p.y} r={11} fill="#fbbf24" opacity={0.2} />
                  <rect x={p.x - 7} y={p.y - 7} width={14} height={14} rx={3} fill="#fbbf24" stroke="#fef3c7" strokeWidth={1.5} />
                  <text x={p.x + 14} y={p.y - 10} fill="#fde68a" fontSize={15} fontWeight={700}>
                    MOTHER
                  </text>
                  <title>{`Mother drone — ${mother.status} — ${mother.battery.socPct.toFixed(0)}%`}</title>
                </>
              );
            })()}
          </g>
        )}

        {children.map((c) => {
          const p = project2D(c.position.lat, c.position.lon, W, H, MAP_BOUNDS);
          return (
            <g
              key={c.id}
              className={onSelectDrone ? 'map-drone clickable' : 'map-drone'}
              onClick={() => onSelectDrone?.(c.id)}
              role={onSelectDrone ? 'button' : undefined}
              tabIndex={onSelectDrone ? 0 : undefined}
            >
              <circle cx={p.x} cy={p.y} r={6} fill={childColor(c.status)} stroke="#0b1220" strokeWidth={1} />
              <title>{`${c.id} — ${c.status} — SoC ${c.battery.socPct.toFixed(0)}% — ${c.lastEvent}`}</title>
            </g>
          );
        })}
      </svg>
      <div className="map-legend">
        <span><i style={{ background: '#fbbf24' }} /> Mother / base</span>
        <span><i style={{ background: '#38bdf8' }} /> Child active</span>
        <span><i style={{ background: '#f87171' }} /> Emergency</span>
        <span><i style={{ background: '#34d399' }} /> Charging</span>
        <span><i style={{ background: '#facc15' }} /> Delivery point</span>
      </div>
      <div className="map-attribution">© OpenStreetMap contributors (ODbL 1.0) · planning-grade · not for navigation</div>
    </div>
  );
}
