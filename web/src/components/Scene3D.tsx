import { useEffect, useMemo } from 'react';
import { Canvas } from '@react-three/fiber';
import { Line, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { ChildDrone, HubState, Mission, MotherDrone, SimState } from '@qn/shared';
import { project3D } from '../lib/geo';
import { sampleTerrain, type GeoFeatureCollection, type TerrainGrid } from '../lib/geoData';

export interface LayerToggles {
  terrain: boolean;
  wards: boolean;
  roads: boolean;
  water: boolean;
  buildings: boolean;
  routes: boolean;
  drones: boolean;
  labels: boolean;
}

const childColor = (status: string): string => {
  if (status === 'EMERGENCY' || status === 'COMM_LOSS') return '#f87171';
  if (status === 'RETURNING' || status === 'RECOVERING') return '#fbbf24';
  if (['TO_PICKUP', 'PICKUP_CONFIRMED', 'TO_DELIVERY', 'DELIVERING', 'ASSIGNED'].includes(status)) return '#38bdf8';
  if (status === 'CHARGING' || status === 'DOCKED') return '#34d399';
  return '#94a3b8';
};

const hubColor = (id: string): string => {
  if (id === 'BASE-PRIMARY') return '#fbbf24';
  if (id === 'HUB-NORTH') return '#60a5fa';
  if (id === 'HUB-SOUTH') return '#34d399';
  if (id === 'HUB-EAST') return '#f472b6';
  return '#a78bfa';
};

function TerrainMesh({ terrain }: { terrain: TerrainGrid }) {
  const geometry = useMemo(() => {
    const { n, m, lat0, lat1, lon0, lon1 } = terrain.grid;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const low = new THREE.Color('#0f3b3a');
    const mid = new THREE.Color('#3f5f3a');
    const high = new THREE.Color('#7a6a55');
    for (let i = 0; i < n; i += 1) {
      const lat = lat1 - (i / (n - 1)) * (lat1 - lat0);
      for (let j = 0; j < m; j += 1) {
        const lon = lon0 + (j / (m - 1)) * (lon1 - lon0);
        const elev = terrain.elevations[i * m + j] ?? 0;
        const [x, y, z] = project3D(lat, lon, elev);
        positions.push(x, y, z);
        const t = Math.min(1, elev / 350);
        const c = t < 0.5 ? low.clone().lerp(mid, t * 2) : mid.clone().lerp(high, (t - 0.5) * 2);
        colors.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < n - 1; i += 1) {
      for (let j = 0; j < m - 1; j += 1) {
        const a = i * m + j;
        const b = a + 1;
        const c = a + m;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }, [terrain]);
  return (
    <mesh geometry={geometry} receiveShadow>
      <meshStandardMaterial vertexColors flatShading roughness={0.95} metalness={0.02} />
    </mesh>
  );
}

function WardLines({ wards, terrain }: { wards: GeoFeatureCollection; terrain: TerrainGrid | null }) {
  const lines = useMemo(() => {
    const out: { points: [number, number, number][]; name: string }[] = [];
    for (const f of wards.features) {
      if (f.geometry.type !== 'Polygon') continue;
      const rings = f.geometry.coordinates as number[][][];
      for (const ring of rings) {
        const points = ring.map(([lon, lat]) => {
          const elev = sampleTerrain(terrain, lat, lon);
          const [x, y, z] = project3D(lat, lon, elev);
          return [x, y + 0.6, z] as [number, number, number];
        });
        out.push({ points, name: String(f.properties.name ?? 'ward') });
      }
    }
    return out;
  }, [wards, terrain]);
  return (
    <group>
      {lines.map((line, i) => (
        <Line key={`${line.name}-${i}`} points={line.points} color="#38bdf8" lineWidth={1.1} transparent opacity={0.55} />
      ))}
    </group>
  );
}

function RoadLines({ roads, terrain }: { roads: GeoFeatureCollection; terrain: TerrainGrid | null }) {
  const geometry = useMemo(() => {
    const positions: number[] = [];
    for (const f of roads.features) {
      const coords =
        f.geometry.type === 'LineString'
          ? [f.geometry.coordinates as number[][]]
          : f.geometry.type === 'MultiLineString'
            ? (f.geometry.coordinates as number[][][])
            : [];
      for (const line of coords) {
        for (let i = 1; i < line.length; i += 1) {
          const [lon1, lat1] = line[i - 1];
          const [lon2, lat2] = line[i];
          const e1 = sampleTerrain(terrain, lat1, lon1);
          const e2 = sampleTerrain(terrain, lat2, lon2);
          const a = project3D(lat1, lon1, e1);
          const b = project3D(lat2, lon2, e2);
          positions.push(a[0], a[1] + 0.45, a[2], b[0], b[1] + 0.45, b[2]);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    return geo;
  }, [roads, terrain]);
  return (
    <lineSegments geometry={geometry}>
      <lineBasicMaterial color="#94a3b8" transparent opacity={0.22} />
    </lineSegments>
  );
}

function WaterMeshes({ water, terrain }: { water: GeoFeatureCollection; terrain: TerrainGrid | null }) {
  const meshes = useMemo(() => {
    const out: { geometry: THREE.ShapeGeometry; position: [number, number, number] }[] = [];
    for (const f of water.features) {
      if (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon') continue;
      const polygons =
        f.geometry.type === 'Polygon' ? [f.geometry.coordinates as number[][][]] : (f.geometry.coordinates as number[][][][]);
      for (const rings of polygons) {
        const outer = rings[0];
        if (!outer || outer.length < 3) continue;
        const shape = new THREE.Shape();
        outer.forEach(([lon, lat], i) => {
          const [x, , z] = project3D(lat, lon, 0);
          if (i === 0) shape.moveTo(x, -z);
          else shape.lineTo(x, -z);
        });
        const geo = new THREE.ShapeGeometry(shape);
        geo.rotateX(-Math.PI / 2);
        const [cx, , cz] = project3D(outer[0][1], outer[0][0], 0);
        out.push({ geometry: geo, position: [0, 0.35, 0] });
        void cx;
        void cz;
      }
    }
    return out;
  }, [water, terrain]);
  return (
    <group>
      {meshes.map((m, i) => (
        <mesh key={i} geometry={m.geometry} position={m.position}>
          <meshStandardMaterial color="#1d4ed8" transparent opacity={0.45} roughness={0.2} metalness={0.1} />
        </mesh>
      ))}
    </group>
  );
}

function BuildingMeshes({ buildings, terrain }: { buildings: GeoFeatureCollection; terrain: TerrainGrid | null }) {
  const meshes = useMemo(() => {
    const out: { geometry: THREE.ExtrudeGeometry; position: [number, number, number] }[] = [];
    for (const f of buildings.features) {
      if (f.geometry.type !== 'Polygon') continue;
      const rings = f.geometry.coordinates as number[][][];
      const outer = rings[0];
      if (!outer || outer.length < 3) continue;
      const shape = new THREE.Shape();
      outer.forEach(([lon, lat], i) => {
        const [x, , z] = project3D(lat, lon, 0);
        if (i === 0) shape.moveTo(x, -z);
        else shape.lineTo(x, -z);
      });
      const [lon, lat] = outer[0];
      const ground = sampleTerrain(terrain, lat, lon);
      const height = 1.2 + Math.min(3.6, outer.length / 22);
      const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      out.push({ geometry: geo, position: [0, ground / 20, 0] });
    }
    return out;
  }, [buildings, terrain]);
  return (
    <group>
      {meshes.map((m, i) => (
        <mesh key={i} geometry={m.geometry} position={m.position} castShadow>
          <meshStandardMaterial color="#334155" roughness={0.85} metalness={0.05} />
        </mesh>
      ))}
    </group>
  );
}

const canvasAspect = 144 / 384;

function LabelSprite({
  title,
  subtitle,
  color = '#d5f1ff',
  width = 14,
  position,
}: {
  title: string;
  subtitle: string;
  color?: string;
  width?: number;
  position: [number, number, number];
}) {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 384;
    canvas.height = 144;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const pad = 8;
      const radius = 14;
      ctx.beginPath();
      ctx.moveTo(pad + radius, pad);
      ctx.arcTo(canvas.width - pad, pad, canvas.width - pad, canvas.height - pad, radius);
      ctx.arcTo(canvas.width - pad, canvas.height - pad, pad, canvas.height - pad, radius);
      ctx.arcTo(pad, canvas.height - pad, pad, pad, radius);
      ctx.arcTo(pad, pad, canvas.width - pad, pad, radius);
      ctx.closePath();
      ctx.fillStyle = 'rgba(3, 10, 17, 0.86)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.7;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = color;
      ctx.font = 'bold 38px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(title, canvas.width / 2, 54);
      ctx.fillStyle = 'rgba(178, 210, 230, 0.92)';
      ctx.font = '28px "Cascadia Code", Consolas, monospace';
      ctx.fillText(subtitle, canvas.width / 2, 104);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }, [title, subtitle, color]);

  useEffect(() => () => texture.dispose(), [texture]);

  return (
    <sprite position={position} scale={[width, (width * canvasAspect), 1]} renderOrder={20}>
      <spriteMaterial map={texture} transparent depthTest={false} depthWrite={false} toneMapped={false} fog={false} />
    </sprite>
  );
}

function DroneModel({ color, scale = 1 }: { color: string; scale?: number }) {
  return (
    <group scale={scale}>
      <mesh castShadow>
        <boxGeometry args={[1.4, 0.45, 1.4]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.35} roughness={0.4} metalness={0.4} />
      </mesh>
      {[
        [1.1, 0, 1.1],
        [-1.1, 0, 1.1],
        [1.1, 0, -1.1],
        [-1.1, 0, -1.1],
      ].map(([x, y, z], i) => (
        <group key={i} position={[x, y, z]}>
          <mesh>
            <cylinderGeometry args={[0.04, 0.04, 2.1, 5]} />
            <meshStandardMaterial color="#64748b" />
          </mesh>
          <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.12, 0]}>
            <cylinderGeometry args={[0.72, 0.72, 0.04, 18]} />
            <meshStandardMaterial color={color} transparent opacity={0.28} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function HubMarker({ hub }: { hub: HubState }) {
  const y = hub.groundElevM / 20;
  const color = hubColor(hub.id);
  return (
    <group position={[project3D(hub.lat, hub.lon, 0)[0], y, project3D(hub.lat, hub.lon, 0)[2]]}>
      <mesh position={[0, 0.5, 0]}>
        <cylinderGeometry args={[2.4, 2.8, 1, 24]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.25} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.8, 0]}>
        <ringGeometry args={[3.4, 4.1, 32]} />
        <meshBasicMaterial color={color} transparent opacity={hub.available ? 0.85 : 0.25} side={THREE.DoubleSide} />
      </mesh>
      <LabelSprite
        title={hub.id.replace('HUB-', '').replace('BASE-PRIMARY', 'BASE')}
        subtitle={hub.available ? `${hub.occupied}/${hub.capacity}` : 'UNAVAILABLE'}
        color={hub.available ? color : '#f87171'}
        width={24}
        position={[0, 6.2, 0]}
      />
    </group>
  );
}

function ChildDroneMesh({ child, labels }: { child: ChildDrone; labels: boolean }) {
  const pos = project3D(child.position.lat, child.position.lon, child.position.altitudeMslM);
  const color = childColor(child.status);
  return (
    <group position={pos}>
      <DroneModel color={color} scale={0.75} />
      {labels && !['AVAILABLE', 'READY_FOR_MISSION', 'CHARGING', 'DOCKED', 'MAINTENANCE', 'OFFLINE'].includes(child.status) && (
        <LabelSprite
          title={child.id}
          subtitle={child.status.replace(/_/g, ' ')}
          color={color}
          width={12}
          position={[0, 2.6, 0]}
        />
      )}
    </group>
  );
}

function MotherMesh({ mother, labels }: { mother: MotherDrone; labels: boolean }) {
  const pos = project3D(mother.position.lat, mother.position.lon, mother.position.altitudeMslM);
  return (
    <group position={pos}>
      <DroneModel color="#fbbf24" scale={1.5} />
      {labels && (
        <LabelSprite
          title="MOTHER"
          subtitle={`${mother.status.replace(/_/g, ' ')} · ${mother.battery.socPct.toFixed(0)}%`}
          color="#fde68a"
          width={20}
          position={[0, 4.6, 0]}
        />
      )}
    </group>
  );
}

function MissionRoutes({ missions, terrain }: { missions: Mission[]; terrain: TerrainGrid | null }) {
  return (
    <group>
      {missions
        .filter((m) => m.stage !== 'COMPLETE' && m.stage !== 'ABORTED' && m.route?.waypoints?.length)
        .map((m) => {
          const points = m.route!.waypoints.map((wp) => {
            const elev = sampleTerrain(terrain, wp.lat, wp.lon);
            return project3D(wp.lat, wp.lon, elev + wp.altAglM);
          });
          return <Line key={m.id} points={points} color="#38bdf8" lineWidth={1.2} dashed dashSize={2.5} gapSize={1.6} transparent opacity={0.75} />;
        })}
    </group>
  );
}

function DeliveryMarkers({ missions, terrain }: { missions: Mission[]; terrain: TerrainGrid | null }) {
  return (
    <group>
      {missions
        .filter((m) => m.stage !== 'COMPLETE' && m.stage !== 'ABORTED')
        .map((m) => {
          const elev = sampleTerrain(terrain, m.delivery.lat, m.delivery.lon);
          const [x, , z] = project3D(m.delivery.lat, m.delivery.lon, elev);
          return (
            <mesh key={m.id} position={[x, elev / 20 + 0.5, z]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[1.2, 1.8, 20]} />
              <meshBasicMaterial color="#facc15" transparent opacity={0.8} side={THREE.DoubleSide} />
            </mesh>
          );
        })}
    </group>
  );
}

export function Scene3D({
  state,
  layers,
  terrain,
  wards,
  roads,
  water,
  buildings,
}: {
  state: SimState | null;
  layers: LayerToggles;
  terrain: TerrainGrid | null;
  wards: GeoFeatureCollection | null;
  roads: GeoFeatureCollection | null;
  water: GeoFeatureCollection | null;
  buildings: GeoFeatureCollection | null;
}) {
  const activeMissions = state?.missions.filter((m) => m.stage !== 'COMPLETE' && m.stage !== 'ABORTED') ?? [];
  return (
    <Canvas shadows dpr={[1, 1.75]} camera={{ position: [0, 150, 235], fov: 50, near: 0.5, far: 2500 }}>
      <color attach="background" args={['#040b12']} />
      <fog attach="fog" args={['#040b12', 280, 820]} />
      <ambientLight intensity={0.75} />
      <hemisphereLight args={['#93c5fd', '#0f172a', 0.5]} />
      <directionalLight position={[140, 220, 90]} intensity={1.35} castShadow shadow-mapSize-width={2048} shadow-mapSize-height={2048} />
      <gridHelper args={[440, 44, '#0e2a3a', '#0a1a24']} position={[0, -0.2, 0]} />

      {layers.terrain && terrain && <TerrainMesh terrain={terrain} />}
      {layers.wards && wards && <WardLines wards={wards} terrain={terrain} />}
      {layers.roads && roads && <RoadLines roads={roads} terrain={terrain} />}
      {layers.water && water && <WaterMeshes water={water} terrain={terrain} />}
      {layers.buildings && buildings && <BuildingMeshes buildings={buildings} terrain={terrain} />}

      {state?.hubs.map((hub) => <HubMarker key={hub.id} hub={hub} />)}
      {layers.routes && <MissionRoutes missions={activeMissions} terrain={terrain} />}
      {layers.routes && <DeliveryMarkers missions={activeMissions} terrain={terrain} />}

      {layers.drones && state && <MotherMesh mother={state.mother} labels={layers.labels} />}
      {layers.drones &&
        state?.children.map((child) => <ChildDroneMesh key={child.id} child={child} labels={layers.labels} />)}

      <OrbitControls
        enableDamping
        dampingFactor={0.08}
        minDistance={25}
        maxDistance={700}
        maxPolarAngle={Math.PI / 2.02}
        target={[0, 6, 0]}
      />
    </Canvas>
  );
}
