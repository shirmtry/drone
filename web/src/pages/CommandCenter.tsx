import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ClipboardCopy,
  FastForward,
  Pause,
  Play,
  RotateCcw,
  Save,
  Square,
  Upload,
  Zap,
} from 'lucide-react';
import { useSimStore } from '../store/useSimStore';
import { Badge, Card, EmptyState, KeyValue, ProgressBar, SectionHeader, Stat } from '../components/ui';
import { Map2D } from '../components/Map2D';
import { formatDuration, formatInt, formatNumber, formatSimTime, shortChecksum } from '../lib/format';
import type { IncidentType } from '../lib/api';

const INCIDENTS: { value: IncidentType; label: string; needs: 'child' | 'hub' | 'none' }[] = [
  { value: 'COMM_LOSS', label: 'Communication loss', needs: 'child' },
  { value: 'HUB_OUTAGE', label: 'Recovery hub outage', needs: 'hub' },
  { value: 'WIND_GUST', label: 'Wind gust', needs: 'none' },
  { value: 'PERSON_INTRUSION', label: 'Person intrusion', needs: 'none' },
  { value: 'BATTERY_DEGRADATION', label: 'Battery degradation', needs: 'child' },
  { value: 'URGENT_ORDER', label: 'Urgent order surge', needs: 'none' },
];

export default function CommandCenter() {
  const state = useSimStore((s) => s.state);
  const run = useSimStore((s) => s.run);
  const restart = useSimStore((s) => s.restart);
  const step = useSimStore((s) => s.step);
  const setSpeed = useSimStore((s) => s.setSpeed);
  const saveSnapshot = useSimStore((s) => s.saveSnapshot);
  const loadSnapshot = useSimStore((s) => s.loadSnapshot);
  const injectIncident = useSimStore((s) => s.injectIncident);
  const notify = useSimStore((s) => s.notify);
  const busy = useSimStore((s) => s.busy);
  const [incident, setIncident] = useState<IncidentType>('COMM_LOSS');
  const [targetId, setTargetId] = useState('');
  const [durationSec, setDurationSec] = useState(180);

  const activeMissions = useMemo(
    () => state?.missions.filter((m) => m.stage !== 'COMPLETE' && m.stage !== 'ABORTED') ?? [],
    [state?.missions]
  );
  const needs = INCIDENTS.find((i) => i.value === incident)?.needs ?? 'none';
  const targets =
    needs === 'child'
      ? (state?.children.map((c) => ({ id: c.id, label: `${c.id} · ${c.status}` })) ?? [])
      : needs === 'hub'
        ? (state?.hubs.map((h) => ({ id: h.id, label: `${h.id} · ${h.available ? 'available' : 'outage'}` })) ?? [])
        : [];

  if (!state) {
    return <EmptyState title="No scenario loaded">Use Scenario / Seed to generate a deterministic scenario.</EmptyState>;
  }

  const k = state.kpis;
  const copyChecksum = async () => {
    try {
      await navigator.clipboard.writeText(state.checksum);
      notify('Scenario checksum copied to clipboard.', 'success');
    } catch {
      notify('Clipboard permission denied; select the checksum manually.', 'warning');
    }
  };

  return (
    <div className="page">
      <SectionHeader
        title="Command Center"
        subtitle={`${state.scenarioId} · seed ${state.seed} · ${state.config.orderCount} synthetic orders · ${state.config.durationHours}h demand window`}
        right={
          <div className="header-badges">
            <Badge value={state.status} />
            <Badge value={state.airspace.status} label="AIRSPACE: UNKNOWN" />
            <Badge value="SIMULATION_ONLY" label="SIMULATION ONLY" tone="warn" />
          </div>
        }
      />

      <Card className="control-card">
        <div className="control-row">
          <div className="control-group">
            <button type="button" className="btn btn-primary" disabled={busy || state.status === 'RUNNING'} onClick={() => void run('start')}>
              <Play size={16} /> Play
            </button>
            <button type="button" className="btn" disabled={busy || state.status !== 'RUNNING'} onClick={() => void run('pause')}>
              <Pause size={16} /> Pause
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void run('stop')}>
              <Square size={15} /> Stop
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void run('reset')}>
              <RotateCcw size={15} /> Reset
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void restart()}>
              <RotateCcw size={15} /> Restart
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void step(60)}>
              <FastForward size={15} /> Step 60s
            </button>
          </div>
          <div className="control-group">
            <span className="control-label">Speed</span>
            {[1, 2, 5, 10, 25, 100].map((s) => (
              <button
                key={s}
                type="button"
                className={`chip ${state.speed === s ? 'chip-active' : ''}`}
                onClick={() => void setSpeed(s)}
              >
                {s}×
              </button>
            ))}
          </div>
          <div className="control-group">
            <button type="button" className="btn btn-ghost" onClick={() => void saveSnapshot()}>
              <Save size={15} /> Save
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => void loadSnapshot()}>
              <Upload size={15} /> Load
            </button>
          </div>
        </div>
        <div className="control-meta">
          <span className="mono">SIM {formatSimTime(state.simTimeSec)}</span>
          <span>Clock {new Date(state.simClockIso).toLocaleString()}</span>
          <span>Checksum <button type="button" className="link-btn mono" onClick={() => void copyChecksum()} title={state.checksum}>{shortChecksum(state.checksum)} <ClipboardCopy size={12} /></button></span>
          <span>Generator {state.config.seed} · v{state.config.simulationSpeed}×</span>
        </div>
      </Card>

      <div className="stat-grid">
        <Stat label="Orders total" value={formatInt(k.ordersTotal)} hint={`${state.config.durationHours}h synthetic window`} />
        <Stat label="Delivered" value={formatInt(k.ordersCompleted)} hint={`${k.ordersTotal ? formatNumber((k.ordersCompleted / k.ordersTotal) * 100, 1) : '0.0'}% completion`} tone="good" />
        <Stat label="Failed" value={formatInt(k.ordersFailed)} hint="Includes reserve/weather aborts" tone={k.ordersFailed ? 'bad' : 'neutral'} />
        <Stat label="Active" value={formatInt(k.ordersActive)} hint={`${formatInt(k.ordersPending)} pending in queue`} tone="active" />
        <Stat label="Fleet active" value={`${k.fleetActive}/${state.children.length}`} hint={`${k.fleetAvailable} available · mother ${state.mother.status}`} />
        <Stat label="Avg delivery" value={formatDuration((k.avgDeliveryMinutes ?? 0) * 60)} hint="Simulated order-to-door" />
        <Stat label="Energy" value={`${formatNumber(k.totalEnergyWh / 1000, 2)} kWh`} hint="Sum of simulated propulsion energy" />
        <Stat label="On-time" value={k.onTimePct === null ? '—' : `${formatNumber(k.onTimePct, 1)}%`} hint="Against synthetic deadlines" tone={(k.onTimePct ?? 0) >= 80 ? 'good' : 'warn'} />
      </div>

      <div className="grid-2-1">
        <Card
          title="Operating area"
          subtitle="Real OSM ward/road geometry · hubs are simulation candidates · airspace UNKNOWN / UNVERIFIED"
          actions={<Badge value={state.weather.profile} label={`${state.weather.condition} · ${state.weather.windSpeedMps.toFixed(1)} m/s`} tone="neutral" />}
        >
          <Map2D state={state} height={430} />
        </Card>

        <div className="stack">
          <Card title="Fleet snapshot" subtitle="Physical capacity is never assumed unlimited">
            <div className="kv-list">
              <KeyValue label="Mother status" value={<Badge value={state.mother.status} />} />
              <KeyValue label="Mother battery" value={`${formatNumber(state.mother.battery.socPct, 1)}% · ${formatNumber(state.mother.battery.remainingWh, 0)} Wh`} />
              <KeyValue label="Children carried" value={`${state.mother.carriedChildIds.length}/${state.mother.capacity}`} />
              <KeyValue label="Batches" value={`${state.batches.length} · ${state.batches.filter((b) => b.status !== 'COMPLETE').length} active`} />
              <KeyValue label="Missions" value={`${activeMissions.length} active / ${state.missions.length} tracked`} />
              <KeyValue label="Recovery events" value={formatInt(k.recoveryEvents)} />
            </div>
            <div className="mini-bars">
              <div>
                <span>Mother charge</span>
                <ProgressBar value={state.mother.battery.socPct} tone={state.mother.battery.socPct < 25 ? 'warn' : 'good'} />
              </div>
              <div>
                <span>Fleet availability</span>
                <ProgressBar value={k.fleetAvailable} max={state.children.length} tone="active" />
              </div>
            </div>
          </Card>

          <Card title="Safety gate" subtitle="Live flight is disabled by design">
            <div className="kv-list">
              <KeyValue label="Simulation mode" value={<Badge value="TRUE" label="TRUE" tone="good" />} />
              <KeyValue label="Live flight" value={<Badge value="FALSE" label="FALSE / BLOCKED" tone="bad" />} />
              <KeyValue label="Airspace" value={<span className="mono warn-text">UNKNOWN_UNVERIFIED</span>} />
              <KeyValue label="Legal clearance" value={<span className="bad-text">NONE</span>} />
            </div>
            <p className="small-note">{state.airspace.note}</p>
          </Card>
        </div>
      </div>

      <div className="grid-2">
        <Card
          title="Live alerts"
          subtitle={`${state.alerts.filter((a) => a.severity !== 'INFO').length} warning/critical in the latest window`}
          actions={<Badge value={`${state.alerts.length} shown`} tone="neutral" />}
        >
          {state.alerts.length === 0 ? (
            <EmptyState title="No alerts" icon={<AlertTriangle size={22} />}>The simulation has not raised any alerts yet.</EmptyState>
          ) : (
            <ul className="alert-list">
              {[...state.alerts].reverse().slice(0, 8).map((a) => (
                <li key={a.id} className={`alert alert-${a.severity.toLowerCase()}`}>
                  <div className="alert-head">
                    <Badge value={a.severity} />
                    <span className="mono">{formatSimTime(a.simTimeSec)}</span>
                    <span className="mono muted">{a.code}</span>
                  </div>
                  <p>{a.message}</p>
                  <span className="muted">{a.source}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="Active missions"
          subtitle="Assignments are generated by the deterministic swarm scoring policy"
          actions={<Badge value={`${activeMissions.length} active`} tone="active" />}
        >
          {activeMissions.length === 0 ? (
            <EmptyState title="No active missions">Start the simulation; the swarm brain will assign ready orders.</EmptyState>
          ) : (
            <div className="table-wrap compact">
              <table>
                <thead>
                  <tr>
                    <th>Mission</th>
                    <th>Drone</th>
                    <th>Stage</th>
                    <th>Orders</th>
                    <th>Distance</th>
                    <th>Energy</th>
                    <th>Risk</th>
                  </tr>
                </thead>
                <tbody>
                  {activeMissions.slice(0, 10).map((m) => (
                    <tr key={m.id}>
                      <td className="mono">{m.id.slice(-8)}</td>
                      <td className="mono">{m.droneId}</td>
                      <td><Badge value={m.stage} /></td>
                      <td>{m.orderIds.length}</td>
                      <td>{formatNumber(m.distanceM / 1000, 2)} km</td>
                      <td>{formatNumber(m.energyEstimateWh, 0)} Wh</td>
                      <td><Badge value={m.risk} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <div className="grid-2">
        <Card title="Recent events" subtitle="Authoritative simulation event log (latest 12)">
          <ul className="event-list">
            {[...state.events].reverse().slice(0, 12).map((e) => (
              <li key={e.id}>
                <span className={`event-dot event-${e.severity.toLowerCase()}`} />
                <div>
                  <div className="event-head">
                    <strong className="mono">{e.type}</strong>
                    <span className="mono muted">{formatSimTime(e.simTimeSec)}</span>
                  </div>
                  <p>{e.message}</p>
                </div>
              </li>
            ))}
            {!state.events.length && <li className="muted">No events yet.</li>}
          </ul>
        </Card>

        <Card title="Inject simulation incident" subtitle="Changes only the digital twin; no real system is contacted">
          <div className="form-grid">
            <label>
              <span>Incident type</span>
              <select value={incident} onChange={(e) => { setIncident(e.target.value as IncidentType); setTargetId(''); }}>
                {INCIDENTS.map((i) => (
                  <option key={i.value} value={i.value}>{i.label}</option>
                ))}
              </select>
            </label>
            {needs !== 'none' && (
              <label>
                <span>Target {needs}</span>
                <select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                  <option value="">Auto / first eligible</option>
                  {targets.map((t) => (
                    <option key={t.id} value={t.id}>{t.label}</option>
                  ))}
                </select>
              </label>
            )}
            <label>
              <span>Duration (sim seconds)</span>
              <input type="number" min={10} max={7200} value={durationSec} onChange={(e) => setDurationSec(Number(e.target.value))} />
            </label>
          </div>
          <button
            type="button"
            className="btn btn-warning"
            onClick={() => void injectIncident(incident, targetId || null, durationSec)}
          >
            <Zap size={16} /> Inject {incident.replace(/_/g, ' ').toLowerCase()}
          </button>
          <p className="small-note">
            Incident injection is deterministic with respect to the current state and affects only the simulated fleet, hubs, weather and orders.
          </p>
        </Card>
      </div>
    </div>
  );
}
