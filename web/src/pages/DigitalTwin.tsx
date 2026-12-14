import { useState } from 'react';
import { Boxes, Eye, EyeOff, RotateCcw } from 'lucide-react';
import { useSimStore } from '../store/useSimStore';
import { Badge, Card, EmptyState, KeyValue, SectionHeader } from '../components/ui';
import { Scene3D, type LayerToggles } from '../components/Scene3D';
import { useJson, type GeoFeatureCollection, type TerrainGrid } from '../lib/geoData';
import { formatNumber, formatSimTime } from '../lib/format';

const LAYERS: { key: keyof LayerToggles; label: string }[] = [
  { key: 'terrain', label: 'Terrain DEM' },
  { key: 'wards', label: 'Ward boundaries' },
  { key: 'roads', label: 'Road network' },
  { key: 'water', label: 'Water bodies' },
  { key: 'buildings', label: 'Building footprints' },
  { key: 'routes', label: 'Active routes' },
  { key: 'drones', label: 'Aircraft' },
  { key: 'labels', label: '3D labels' },
];

export default function DigitalTwin() {
  const state = useSimStore((s) => s.state);
  const [layers, setLayers] = useState<LayerToggles>({
    terrain: true,
    wards: true,
    roads: true,
    water: true,
    buildings: true,
    routes: true,
    drones: true,
    labels: true,
  });
  const [cameraKey, setCameraKey] = useState(0);
  const [selectedChild, setSelectedChild] = useState<string>('');

  const terrain = useJson<TerrainGrid>('/geo/terrain.json');
  const wards = useJson<GeoFeatureCollection>('/geo/wards.geojson');
  const roads = useJson<GeoFeatureCollection>('/geo/roads.geojson');
  const water = useJson<GeoFeatureCollection>('/geo/water.geojson');
  const buildings = useJson<GeoFeatureCollection>('/geo/buildings.geojson');

  if (!state) {
    return <EmptyState title="No scenario loaded" icon={<Boxes size={26} />}>Generate a scenario to open the digital twin.</EmptyState>;
  }

  const child = state.children.find((c) => c.id === selectedChild) ?? state.children[0];
  const activeMissions = state.missions.filter((m) => m.stage !== 'COMPLETE' && m.stage !== 'ABORTED');
  const geoErrors = [terrain.error, wards.error, roads.error, water.error, buildings.error].filter(Boolean);

  return (
    <div className="page page-twin">
      <SectionHeader
        title="3D Digital Twin"
        subtitle="Planning-grade OSM + open-elevation geometry. Airspace remains UNKNOWN / UNVERIFIED; nothing here is an approved flight corridor."
        right={
          <div className="header-badges">
            <Badge value={`${state.children.length} aircraft`} tone="active" />
            <Badge value={`${activeMissions.length} routes`} tone="active" />
            <button type="button" className="btn btn-ghost" onClick={() => setCameraKey((k) => k + 1)}>
              <RotateCcw size={15} /> Reset camera
            </button>
          </div>
        }
      />

      <div className="twin-layout">
        <Card className="twin-canvas-card">
          <div className="twin-canvas">
            <Scene3D
              key={cameraKey}
              state={state}
              layers={layers}
              terrain={terrain.data}
              wards={wards.data}
              roads={roads.data}
              water={water.data}
              buildings={buildings.data}
            />
          </div>
          <div className="twin-overlay">
            <div className="twin-legend">
              <span><i style={{ background: '#fbbf24' }} /> Mother</span>
              <span><i style={{ background: '#38bdf8' }} /> Child active</span>
              <span><i style={{ background: '#34d399' }} /> Charging</span>
              <span><i style={{ background: '#f87171' }} /> Emergency</span>
              <span><i style={{ background: '#facc15' }} /> Delivery point</span>
            </div>
            <div className="twin-attribution">
              © OpenStreetMap contributors (ODbL 1.0) · Open-Elevation · planning-grade, not survey-grade · no obstacle-clearance data
            </div>
          </div>
        </Card>

        <div className="twin-side">
          <Card title="Layers" subtitle="Toggle real GIS layers in the scene">
            <div className="layer-list">
              {LAYERS.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  className={`layer-toggle ${layers[key] ? 'on' : ''}`}
                  onClick={() => setLayers((prev) => ({ ...prev, [key]: !prev[key] }))}
                >
                  {layers[key] ? <Eye size={15} /> : <EyeOff size={15} />}
                  <span>{label}</span>
                </button>
              ))}
            </div>
            {geoErrors.length > 0 && <p className="small-note warn-text">Some layers failed to load: {geoErrors.join('; ')}</p>}
          </Card>

          <Card title="Geometry inventory" subtitle="Counts from the loaded datasets">
            <div className="kv-list">
              <KeyValue label="Wards" value={wards.data ? wards.data.features.length : '—'} />
              <KeyValue label="Road ways" value={roads.data ? roads.data.features.length : '—'} />
              <KeyValue label="Water bodies" value={water.data ? water.data.features.length : '—'} />
              <KeyValue label="Buildings" value={buildings.data ? buildings.data.features.length : '—'} />
              <KeyValue label="Terrain samples" value={terrain.data ? `${terrain.data.grid.n} × ${terrain.data.grid.m}` : '—'} />
            </div>
            <p className="small-note">{terrain.data?.note}</p>
          </Card>

          <Card title="Aircraft inspector" subtitle="Select a child drone to inspect its live state">
            <label className="stack-field">
              <span>Child drone</span>
              <select value={child?.id ?? ''} onChange={(e) => setSelectedChild(e.target.value)}>
                {state.children.map((c) => (
                  <option key={c.id} value={c.id}>{c.id} · {c.status}</option>
                ))}
              </select>
            </label>
            {child && (
              <div className="kv-list">
                <KeyValue label="Status" value={<Badge value={child.status} />} />
                <KeyValue label="Position" value={<span className="mono">{child.position.lat.toFixed(5)}, {child.position.lon.toFixed(5)}</span>} />
                <KeyValue label="Altitude AGL" value={`${formatNumber(child.position.altAglM, 1)} m`} />
                <KeyValue label="State of charge" value={`${formatNumber(child.battery.socPct, 1)}%`} />
                <KeyValue label="Payload" value={`${formatNumber(child.payloadKg, 2)} / ${child.maxPayloadKg} kg`} />
                <KeyValue label="Mission" value={child.missionId ?? '—'} />
                <KeyValue label="Last event" value={child.lastEvent} />
              </div>
            )}
          </Card>

          <Card title="Mother drone" subtitle={`Batch ${state.mother.currentBatchId ?? 'none'} · ${state.mother.carriedChildIds.length}/${state.mother.capacity} carried`}>
            <div className="kv-list">
              <KeyValue label="Status" value={<Badge value={state.mother.status} />} />
              <KeyValue label="Sim time" value={<span className="mono">{formatSimTime(state.simTimeSec)}</span>} />
              <KeyValue label="Altitude AGL" value={`${formatNumber(state.mother.position.altAglM, 1)} m`} />
              <KeyValue label="Battery" value={`${formatNumber(state.mother.battery.socPct, 1)}%`} />
              <KeyValue label="Trips" value={state.mother.batchTrips} />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
