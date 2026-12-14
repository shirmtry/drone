import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Database, Film, Play, RefreshCw, Save, Settings2, Upload } from 'lucide-react';
import type { ScenarioConfig } from '@qn/shared';
import { useSimStore } from '../store/useSimStore';
import { api, type ReplayFrame } from '../lib/api';
import { Badge, Card, EmptyState, KeyValue, SectionHeader, Spinner } from '../components/ui';
import { formatDateTime, formatInt, formatSimTime, shortChecksum } from '../lib/format';
import { project2D, GEO_BOUNDS } from '../lib/geo';

type FormState = {
  seed: number;
  orderCount: number;
  durationHours: number;
  demandLevel: ScenarioConfig['demandLevel'];
  weatherProfile: ScenarioConfig['weatherProfile'];
  fleetSize: number;
  motherCapacity: number;
  emergencyHubs: number;
  simulationSpeed: number;
  reservePct: number;
  childPayloadKg: number;
  reserveChildCount: number;
};

const DEFAULT_FORM: FormState = {
  seed: 20261207,
  orderCount: 500,
  durationHours: 12,
  demandLevel: 'MEDIUM',
  weatherProfile: 'NORMAL',
  fleetSize: 8,
  motherCapacity: 8,
  emergencyHubs: 4,
  simulationSpeed: 1,
  reservePct: 20,
  childPayloadKg: 4,
  reserveChildCount: 8,
};

const REPLAY_W = 600;
const REPLAY_H = 420;

export default function ScenarioManager() {
  const state = useSimStore((s) => s.state);
  const scenarios = useSimStore((s) => s.scenarios);
  const activeId = useSimStore((s) => s.activeId);
  const activate = useSimStore((s) => s.activate);
  const createScenario = useSimStore((s) => s.createScenario);
  const run = useSimStore((s) => s.run);
  const saveSnapshot = useSimStore((s) => s.saveSnapshot);
  const loadSnapshot = useSimStore((s) => s.loadSnapshot);
  const notify = useSimStore((s) => s.notify);
  const busy = useSimStore((s) => s.busy);
  const [form, setForm] = useState<FormState>(DEFAULT_FORM);
  const [creating, setCreating] = useState(false);
  const [lastResult, setLastResult] = useState<{ id: string; checksum: string; orderCount: number } | null>(null);
  const [verify, setVerify] = useState<{ ok: boolean; checksumA: string; checksumB: string } | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [frames, setFrames] = useState<ReplayFrame[]>([]);
  const [frameIndex, setFrameIndex] = useState(0);
  const [replayLoading, setReplayLoading] = useState(false);

  const active = scenarios.find((s) => s.id === activeId);
  const frame = frames[frameIndex] ?? null;

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((prev) => ({ ...prev, [key]: value }));

  const generate = async () => {
    setCreating(true);
    setVerify(null);
    const result = await createScenario({ ...form });
    setLastResult(result);
    setCreating(false);
  };

  const checkReproducibility = async () => {
    setVerifying(true);
    try {
      const res = await api.compare({
        seedA: form.seed,
        seedB: form.seed,
        orderCount: form.orderCount,
        weatherProfile: form.weatherProfile,
      });
      setVerify({ ok: res.a.checksum === res.b.checksum, checksumA: res.a.checksum, checksumB: res.b.checksum });
      notify(res.a.checksum === res.b.checksum ? 'Reproducibility verified: identical checksums.' : 'Checksums differ — reproducibility check failed.', res.a.checksum === res.b.checksum ? 'success' : 'error');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setVerifying(false);
    }
  };

  const loadReplay = async () => {
    if (!activeId) return;
    setReplayLoading(true);
    try {
      const res = await api.getReplay(activeId);
      setFrames(res.frames);
      setFrameIndex(Math.max(0, res.frames.length - 1));
      if (!res.frames.length) notify('No replay frames yet. Start the simulation and let it run.', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setReplayLoading(false);
    }
  };

  useEffect(() => {
    setFrames([]);
    setFrameIndex(0);
    setVerify(null);
    setLastResult(null);
  }, [activeId]);

  const replayPoints = useMemo(() => {
    if (!frame) return [];
    return frame.drones.map((d) => {
      const p = project2D(d.lat, d.lon, REPLAY_W, REPLAY_H, GEO_BOUNDS);
      return { ...d, ...p };
    });
  }, [frame]);

  const motherPoint = frame ? project2D(frame.mother.lat, frame.mother.lon, REPLAY_W, REPLAY_H, GEO_BOUNDS) : null;

  return (
    <div className="page">
      <SectionHeader
        title="Scenario / Seed Manager"
        subtitle="Deterministic generation: the same seed and config must always produce the same checksum, orders and initial state."
        right={
          <div className="header-badges">
            <Badge value={`${scenarios.length} saved`} tone="neutral" />
            <Badge value="GENERATOR v1.0.0" tone="active" />
          </div>
        }
      />

      <div className="grid-2-1">
        <Card title="Generate scenario" subtitle="Synthetic orders only. No real demand, route, hub or airspace approval is implied.">
          <div className="form-grid form-grid-3">
            <label>
              <span>Seed</span>
              <input type="number" min={1} value={form.seed} onChange={(e) => set('seed', Number(e.target.value))} />
            </label>
            <label>
              <span>Order count</span>
              <input type="number" min={1} max={5000} value={form.orderCount} onChange={(e) => set('orderCount', Number(e.target.value))} />
            </label>
            <label>
              <span>Duration (hours)</span>
              <input type="number" min={1} max={48} value={form.durationHours} onChange={(e) => set('durationHours', Number(e.target.value))} />
            </label>
            <label>
              <span>Demand level</span>
              <select value={form.demandLevel} onChange={(e) => set('demandLevel', e.target.value as FormState['demandLevel'])}>
                {['LOW', 'MEDIUM', 'HIGH'].map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>
            <label>
              <span>Weather profile</span>
              <select value={form.weatherProfile} onChange={(e) => set('weatherProfile', e.target.value as FormState['weatherProfile'])}>
                {['NORMAL', 'WINDY', 'RAIN', 'HEATWAVE'].map((w) => <option key={w} value={w}>{w}</option>)}
              </select>
            </label>
            <label>
              <span>Initial speed</span>
              <select value={form.simulationSpeed} onChange={(e) => set('simulationSpeed', Number(e.target.value))}>
                {[1, 2, 5, 10, 25, 100].map((s) => <option key={s} value={s}>{s}×</option>)}
              </select>
            </label>
            <label>
              <span>Fleet size (max 8 primary)</span>
              <input type="number" min={1} max={8} value={form.fleetSize} onChange={(e) => set('fleetSize', Number(e.target.value))} />
            </label>
            <label>
              <span>Mother capacity (max 8)</span>
              <input type="number" min={1} max={8} value={form.motherCapacity} onChange={(e) => set('motherCapacity', Number(e.target.value))} />
            </label>
            <label>
              <span>Reserve children</span>
              <input type="number" min={0} max={8} value={form.reserveChildCount} onChange={(e) => set('reserveChildCount', Number(e.target.value))} />
            </label>
            <label>
              <span>Emergency hubs (max 4)</span>
              <input type="number" min={0} max={4} value={form.emergencyHubs} onChange={(e) => set('emergencyHubs', Number(e.target.value))} />
            </label>
            <label>
              <span>Child payload (kg)</span>
              <input type="number" min={0.5} max={6} step={0.1} value={form.childPayloadKg} onChange={(e) => set('childPayloadKg', Number(e.target.value))} />
            </label>
            <label>
              <span>Reserve (%)</span>
              <input type="number" min={10} max={40} value={form.reservePct} onChange={(e) => set('reservePct', Number(e.target.value))} />
            </label>
          </div>
          <div className="button-row">
            <button type="button" className="btn btn-primary" disabled={creating || busy} onClick={() => void generate()}>
              <Settings2 size={16} /> {creating ? 'Generating…' : 'Generate deterministic scenario'}
            </button>
            <button type="button" className="btn btn-ghost" disabled={verifying} onClick={() => void checkReproducibility()}>
              <RefreshCw size={15} /> {verifying ? 'Checking…' : 'Verify reproducibility'}
            </button>
          </div>
          {lastResult && (
            <div className="result-box result-good">
              <Badge value="GENERATED" tone="good" />
              <p>Scenario <span className="mono">{lastResult.id}</span> · {lastResult.orderCount} orders · checksum <span className="mono">{lastResult.checksum}</span></p>
            </div>
          )}
          {verify && (
            <div className={`result-box ${verify.ok ? 'result-good' : 'result-bad'}`}>
              <Badge value={verify.ok ? 'REPRODUCIBLE' : 'MISMATCH'} tone={verify.ok ? 'good' : 'bad'} />
              <p className="mono tiny">A: {verify.checksumA}</p>
              <p className="mono tiny">B: {verify.checksumB}</p>
            </div>
          )}
        </Card>

        <Card title="Active scenario" subtitle={active ? active.id : 'None'}>
          {!state || !active ? (
            <EmptyState title="No active scenario" icon={<Database size={22} />}>Generate or select a scenario.</EmptyState>
          ) : (
            <>
              <div className="kv-list">
                <KeyValue label="Status" value={<Badge value={state.status} />} />
                <KeyValue label="Seed" value={state.seed} />
                <KeyValue label="Orders" value={formatInt(state.config.orderCount)} />
                <KeyValue label="Checksum" value={<span className="mono tiny" title={state.checksum}>{shortChecksum(state.checksum)}</span>} />
                <KeyValue label="Generator" value={active.generatorVersion} />
                <KeyValue label="Scenario version" value={active.scenarioVersion} />
                <KeyValue label="Created" value={formatDateTime(active.createdAt)} />
                <KeyValue label="Sim time" value={<span className="mono">{formatSimTime(state.simTimeSec)}</span>} />
                <KeyValue label="Airspace" value={<span className="mono warn-text">UNKNOWN_UNVERIFIED</span>} />
              </div>
              <div className="button-row">
                <button type="button" className="btn" onClick={() => void run('start')}><Play size={15} /> Start</button>
                <button type="button" className="btn" onClick={() => void run('reset')}>Reset</button>
                <button type="button" className="btn btn-ghost" onClick={() => void saveSnapshot()}><Save size={15} /> Save snapshot</button>
                <button type="button" className="btn btn-ghost" onClick={() => void loadSnapshot()}><Upload size={15} /> Load snapshot</button>
              </div>
              <p className="small-note">Resetting restores the deterministic initial state. It does not delete saved scenarios or snapshots.</p>
            </>
          )}
        </Card>
      </div>

      <Card title="Saved scenarios" subtitle="Selecting a scenario activates its live engine (or restores it from persistence)">
        {!scenarios.length ? (
          <EmptyState title="No scenarios" icon={<Database size={22} />}>Generate the first scenario above.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="clickable-rows">
              <thead>
                <tr>
                  <th>Scenario</th>
                  <th>Seed</th>
                  <th>Orders</th>
                  <th>Status</th>
                  <th>Sim time</th>
                  <th>Checksum</th>
                  <th>Created</th>
                  <th>Active</th>
                </tr>
              </thead>
              <tbody>
                {scenarios.map((s) => (
                  <tr key={s.id} className={s.id === activeId ? 'row-selected' : ''} onClick={() => void activate(s.id)}>
                    <td className="mono">{s.id}</td>
                    <td>{s.seed}</td>
                    <td>{formatInt(s.orderCount)}</td>
                    <td><Badge value={s.liveStatus ?? s.status} /></td>
                    <td className="mono">{formatSimTime(s.liveSimTimeSec ?? s.simTimeSec)}</td>
                    <td className="mono tiny" title={s.checksum}>{shortChecksum(s.checksum)}</td>
                    <td className="muted">{formatDateTime(s.createdAt)}</td>
                    <td>{s.id === activeId ? <Badge value="ACTIVE" tone="good" /> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title="Replay"
        subtitle="Recorded position frames every 15 simulated seconds; the replay is read-only and cannot command aircraft"
        actions={
          <button type="button" className="btn btn-ghost" disabled={replayLoading} onClick={() => void loadReplay()}>
            <Film size={15} /> {replayLoading ? 'Loading…' : 'Load replay'}
          </button>
        }
      >
        {!frames.length ? (
          <EmptyState title="No replay loaded" icon={<Film size={22} />}>Load replay frames for the active scenario. Frames accumulate as the simulation runs.</EmptyState>
        ) : (
          <div className="replay-layout">
            <div className="replay-map">
              <svg viewBox={`0 0 ${REPLAY_W} ${REPLAY_H}`} role="img" aria-label="replay map">
                <rect width={REPLAY_W} height={REPLAY_H} fill="#050d15" />
                {Array.from({ length: 7 }).map((_, i) => (
                  <line key={i} x1={0} x2={REPLAY_W} y1={(i * REPLAY_H) / 6} y2={(i * REPLAY_H) / 6} stroke="rgba(56,189,248,0.07)" />
                ))}
                {state?.hubs.map((h) => {
                  const p = project2D(h.lat, h.lon, REPLAY_W, REPLAY_H, GEO_BOUNDS);
                  return <circle key={h.id} cx={p.x} cy={p.y} r={5} fill="#fbbf24" opacity={0.75} />;
                })}
                {motherPoint && <rect x={motherPoint.x - 5} y={motherPoint.y - 5} width={10} height={10} rx={2} fill="#fbbf24" />}
                {replayPoints.map((d) => (
                  <circle key={d.id} cx={d.x} cy={d.y} r={4} fill={d.status === 'EMERGENCY' ? '#f87171' : d.status === 'RETURNING' ? '#fbbf24' : '#38bdf8'} />
                ))}
              </svg>
              <div className="replay-meta">
                <span className="mono">SIM {formatSimTime(frame?.t ?? 0)}</span>
                <span>Delivered {frame?.delivered ?? 0}</span>
                <span>{replayPoints.length} drones</span>
                <span>Mother {frame?.mother.status}</span>
              </div>
            </div>
            <div className="replay-controls">
              <label className="stack-field">
                <span>Frame {frameIndex + 1} / {frames.length}</span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, frames.length - 1)}
                  value={frameIndex}
                  onChange={(e) => setFrameIndex(Number(e.target.value))}
                />
              </label>
              <div className="kv-list">
                <KeyValue label="Sim time" value={<span className="mono">{formatSimTime(frame?.t ?? 0)}</span>} />
                <KeyValue label="Delivered" value={frame?.delivered ?? 0} />
                <KeyValue label="Mother" value={<Badge value={frame?.mother.status ?? '—'} />} />
              </div>
              <button type="button" className="btn btn-ghost" onClick={() => setFrameIndex(0)}>Jump to start</button>
              <button type="button" className="btn btn-ghost" onClick={() => setFrameIndex(Math.max(0, frames.length - 1))}>Jump to end</button>
              <p className="small-note">Replay frames are recorded from the deterministic engine. They are not a recording of real aircraft.</p>
            </div>
          </div>
        )}
      </Card>

      <Card title="Determinism contract" subtitle="How reproducibility is guaranteed">
        <ul className="policy-list">
          <li><strong>Seeded PRNG</strong><span>Every generator stream derives from the scenario seed and a versioned stream name.</span></li>
          <li><strong>Stable ordering</strong><span>Orders are sorted deterministically before checksumming.</span></li>
          <li><strong>Checksum</strong><span>SHA-256 over the normalized config, order set and weather profile.</span></li>
          <li><strong>Versioned generator</strong><span>Changing generator logic requires a new generator version so old checksums are never silently reinterpreted.</span></li>
          <li><strong>No wall-clock dependency</strong><span>Scenario generation uses the scenario start time, not the machine clock.</span></li>
        </ul>
        <div className="fleet-footnote">
          <CheckCircle2 size={14} /> The server rejects any attempt to enable live flight mode with HTTP 403.
        </div>
      </Card>
    </div>
  );
}
