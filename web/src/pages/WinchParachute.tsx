import { useMemo, useState } from 'react';
import { AlertTriangle, Anchor, PackageCheck, Wind } from 'lucide-react';
import type { ParachuteRequest, ParachuteResult } from '@qn/shared';
import { useSimStore } from '../store/useSimStore';
import { api } from '../lib/api';
import { Badge, Card, EmptyState, KeyValue, ProgressBar, SectionHeader, Stat } from '../components/ui';
import { formatNumber, formatSimTime } from '../lib/format';

const DEFAULT_FORM: ParachuteRequest = {
  mode: 'CARGO',
  triggerAltitudeAglM: 30,
  windSpeedMps: 5,
  windDirectionDeg: 90,
  packageMassKg: 4,
  canopyAreaM2: 6.5,
  dragCoefficient: 1.15,
  localGroundElevM: 8,
  originLat: 13.7744,
  originLon: 109.2285,
};

export default function WinchParachute() {
  const state = useSimStore((s) => s.state);
  const activeId = useSimStore((s) => s.activeId);
  const notify = useSimStore((s) => s.notify);
  const [form, setForm] = useState<ParachuteRequest>(DEFAULT_FORM);
  const [result, setResult] = useState<ParachuteResult | null>(null);
  const [parachuteError, setParachuteError] = useState<string | null>(null);
  const [parachuteLoading, setParachuteLoading] = useState(false);
  const [winchOrderId, setWinchOrderId] = useState('');
  const [winchResult, setWinchResult] = useState<{ released: boolean; reason: string } | null>(null);
  const [obstructOrderId, setObstructOrderId] = useState('');
  const [obstructDuration, setObstructDuration] = useState(300);
  const [obstructNote, setObstructNote] = useState<string | null>(null);

  const winchChildren = state?.children.filter((c) =>
    ['PRECHECK', 'LOWERING', 'GROUND_CONTACT', 'RELEASING', 'RETRACTING', 'ABORTED'].includes(c.winch.state)
  ) ?? [];
  const activeWinch = winchChildren.find((c) => ['PRECHECK', 'LOWERING', 'GROUND_CONTACT', 'RELEASING', 'RETRACTING'].includes(c.winch.state));
  const winchEvents = useMemo(
    () => state?.events.filter((e) => e.type.startsWith('WINCH') || e.type === 'DELIVERY_OBSTRUCTED') ?? [],
    [state?.events]
  );
  const candidateOrders = state?.missions
    .filter((m) => m.stage !== 'COMPLETE' && m.stage !== 'ABORTED')
    .flatMap((m) => m.orderIds)
    .slice(0, 30) ?? [];

  const runParachute = async () => {
    setParachuteLoading(true);
    setParachuteError(null);
    try {
      const res = await api.parachute(form);
      setResult(res);
    } catch (err) {
      setParachuteError(err instanceof Error ? err.message : String(err));
    } finally {
      setParachuteLoading(false);
    }
  };

  const runWinchTest = async () => {
    if (!activeId || !winchOrderId) return;
    try {
      const res = await api.winchTest(activeId, winchOrderId);
      setWinchResult(res);
      notify(res.released ? 'Simulated winch release check passed.' : `Winch release blocked: ${res.reason}`, res.released ? 'success' : 'warning');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const obstruct = async () => {
    if (!activeId || !obstructOrderId) return;
    try {
      const res = await api.obstruct(activeId, obstructOrderId, obstructDuration);
      setObstructNote(`${res.note} (order ${res.orderId}, ${res.durationSec}s)`);
      notify('Delivery point marked obstructed in the simulation.', 'warning');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  if (!state) return <EmptyState title="No scenario loaded" icon={<PackageCheck size={26} />}>Generate a scenario to open the winch and parachute simulators.</EmptyState>;

  return (
    <div className="page">
      <SectionHeader
        title="Winch / Parachute Simulator"
        subtitle="Experimental analysis only. No live parachute deployment exists. Winch releases require ground contact, attachment confirmation and a clear exclusion zone."
        right={<Badge value="HARDWARE DISABLED" label="HARDWARE DEPLOYMENT DISABLED" tone="bad" />}
      />

      <div className="stat-grid stat-grid-6">
        <Stat label="Active winch cycles" value={winchChildren.filter((c) => ['PRECHECK', 'LOWERING', 'GROUND_CONTACT', 'RELEASING', 'RETRACTING'].includes(c.winch.state)).length} hint="Simulated cable operations" tone="active" />
        <Stat label="Ground contacts" value={winchEvents.filter((e) => e.type === 'WINCH_GROUND_CONTACT').length} hint="Confirmed before release" tone="good" />
        <Stat label="Completed cycles" value={winchEvents.filter((e) => e.type === 'WINCH_COMPLETE').length} hint="Lower → contact → release → retract" />
        <Stat label="Aborts" value={winchEvents.filter((e) => e.type === 'WINCH_ABORTED').length} hint="Wind, obstruction or energy" tone={winchEvents.some((e) => e.type === 'WINCH_ABORTED') ? 'warn' : 'neutral'} />
        <Stat label="Winch wind limit" value={`${state.weather.winchWindLimitMps} m/s`} hint={`Current ${state.weather.windSpeedMps.toFixed(1)} m/s`} />
        <Stat label="Parachute mode" value="ANALYSIS" hint="No deployment command path" />
      </div>

      <div className="grid-2">
        <Card title="Live winch state" subtitle="Per-aircraft cable and package state from the simulation">
          {winchChildren.length === 0 ? (
            <EmptyState title="No winch activity" icon={<Anchor size={22} />}>Winch cycles start when a child drone reaches a delivery point.</EmptyState>
          ) : (
            <div className="table-wrap compact">
              <table>
                <thead>
                  <tr>
                    <th>Drone</th>
                    <th>State</th>
                    <th>Cable</th>
                    <th>Package AGL</th>
                    <th>Contact</th>
                    <th>Load</th>
                    <th>Exclusion</th>
                  </tr>
                </thead>
                <tbody>
                  {winchChildren.map((c) => (
                    <tr key={c.id}>
                      <td className="mono">{c.id}</td>
                      <td><Badge value={c.winch.state} /></td>
                      <td>{formatNumber(c.winch.cableLengthM, 1)} m</td>
                      <td>{formatNumber(c.winch.packageAltAglM, 1)} m</td>
                      <td>{c.winch.contact ? <Badge value="CONFIRMED" tone="good" /> : 'No'}</td>
                      <td>{formatNumber(c.winch.loadKg, 2)} kg</td>
                      <td>{c.winch.exclusionZoneClear ? <Badge value="CLEAR" tone="good" /> : <Badge value="OBSTRUCTED" tone="bad" />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeWinch && (
            <div className="winch-visual">
              <div className="winch-aircraft">
                <PackageCheck size={22} />
                <span>{activeWinch.id} · {activeWinch.winch.state}</span>
              </div>
              <div className="winch-cable" style={{ height: `${Math.max(18, Math.min(180, activeWinch.winch.cableLengthM * 1.6))}px` }}>
                <span className="cable-line" />
                <span className="cable-package" />
              </div>
              <div className="winch-ground">
                <span>Ground contact: {activeWinch.winch.contact ? 'confirmed' : 'not yet'}</span>
                <span>Cable {formatNumber(activeWinch.winch.cableLengthM, 1)} m</span>
              </div>
            </div>
          )}

          <div className="detail-block">
            <h4>Winch sequence</h4>
            <ol className="sequence">
              <li><strong>PRECHECK</strong> — wind, exclusion zone and attachment verified.</li>
              <li><strong>LOWERING</strong> — cable pays out; package descends.</li>
              <li><strong>GROUND_CONTACT</strong> — contact sensor must confirm before release.</li>
              <li><strong>RELEASING</strong> — cargo released only when the point is clear.</li>
              <li><strong>RETRACTING</strong> — cable retracts; drone returns or recovers.</li>
            </ol>
          </div>
        </Card>

        <div className="stack">
          <Card title="Simulated release check" subtitle="Uses the live order and weather state">
            <div className="form-grid">
              <label>
                <span>Order in an active mission</span>
                <select value={winchOrderId} onChange={(e) => setWinchOrderId(e.target.value)}>
                  <option value="">Select order…</option>
                  {candidateOrders.map((id) => <option key={id} value={id}>{id}</option>)}
                </select>
              </label>
            </div>
            <button type="button" className="btn btn-primary" disabled={!winchOrderId} onClick={() => void runWinchTest()}>
              <PackageCheck size={15} /> Run simulated release check
            </button>
            {winchResult && (
              <div className={`result-box ${winchResult.released ? 'result-good' : 'result-bad'}`}>
                <Badge value={winchResult.released ? 'RELEASED' : 'BLOCKED'} tone={winchResult.released ? 'good' : 'bad'} />
                <p>{winchResult.reason}</p>
              </div>
            )}
            <p className="small-note">This endpoint only evaluates the simulated release gate. It cannot actuate hardware.</p>
          </Card>

          <Card title="Obstruct a delivery point" subtitle="No cargo release is permitted while obstructed">
            <div className="form-grid">
              <label>
                <span>Order</span>
                <select value={obstructOrderId} onChange={(e) => setObstructOrderId(e.target.value)}>
                  <option value="">Select order…</option>
                  {candidateOrders.map((id) => <option key={id} value={id}>{id}</option>)}
                </select>
              </label>
              <label>
                <span>Duration (sim seconds)</span>
                <input type="number" min={10} max={3600} value={obstructDuration} onChange={(e) => setObstructDuration(Number(e.target.value))} />
              </label>
            </div>
            <button type="button" className="btn btn-warning" disabled={!obstructOrderId} onClick={() => void obstruct()}>
              <AlertTriangle size={15} /> Mark obstructed
            </button>
            {obstructNote && <p className="small-note warn-text">{obstructNote}</p>}
          </Card>

          <Card title="Winch events" subtitle="Latest simulated winch lifecycle events">
            {winchEvents.length === 0 ? (
              <p className="muted">No winch events yet.</p>
            ) : (
              <ul className="event-list">
                {[...winchEvents].reverse().slice(0, 10).map((e) => (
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
              </ul>
            )}
          </Card>
        </div>
      </div>

      <Card
        title="Experimental parachute analysis"
        subtitle="Point-mass kinematic estimate only. Hardware deployment is permanently disabled."
        actions={<Badge value="NO LIVE DEPLOYMENT" tone="bad" />}
      >
        <div className="parachute-layout">
          <div className="parachute-form">
            <div className="form-grid">
              <label>
                <span>Mode</span>
                <select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as ParachuteRequest['mode'] })}>
                  <option value="CARGO">Cargo parachute</option>
                  <option value="EMERGENCY_DRONE">Emergency drone airframe</option>
                </select>
              </label>
              <label>
                <span>Trigger altitude AGL (m)</span>
                <input type="number" min={5} max={300} value={form.triggerAltitudeAglM} onChange={(e) => setForm({ ...form, triggerAltitudeAglM: Number(e.target.value) })} />
              </label>
              <label>
                <span>Wind speed (m/s)</span>
                <input type="number" min={0} max={30} step={0.5} value={form.windSpeedMps} onChange={(e) => setForm({ ...form, windSpeedMps: Number(e.target.value) })} />
              </label>
              <label>
                <span>Wind direction (°)</span>
                <input type="number" min={0} max={360} value={form.windDirectionDeg} onChange={(e) => setForm({ ...form, windDirectionDeg: Number(e.target.value) })} />
              </label>
              <label>
                <span>Package mass (kg)</span>
                <input type="number" min={0.5} max={80} step={0.1} value={form.packageMassKg} onChange={(e) => setForm({ ...form, packageMassKg: Number(e.target.value) })} />
              </label>
              <label>
                <span>Canopy area (m²)</span>
                <input type="number" min={0.5} max={100} step={0.1} value={form.canopyAreaM2 ?? 6.5} onChange={(e) => setForm({ ...form, canopyAreaM2: Number(e.target.value) })} />
              </label>
              <label>
                <span>Drag coefficient</span>
                <input type="number" min={0.4} max={2} step={0.05} value={form.dragCoefficient ?? 1.15} onChange={(e) => setForm({ ...form, dragCoefficient: Number(e.target.value) })} />
              </label>
              <label>
                <span>Ground elevation (m)</span>
                <input type="number" min={-10} max={1500} value={form.localGroundElevM ?? 8} onChange={(e) => setForm({ ...form, localGroundElevM: Number(e.target.value) })} />
              </label>
            </div>
            <button type="button" className="btn btn-primary" disabled={parachuteLoading} onClick={() => void runParachute()}>
              <Wind size={15} /> {parachuteLoading ? 'Analysing…' : 'Run parachute analysis'}
            </button>
            {parachuteError && <p className="small-note warn-text">{parachuteError}</p>}
            <p className="small-note">
              The 30 m AGL trigger is an experimental test configuration, not an operational rule. Real deployment would require validated hardware, independent safety review, repacking procedures and legal authorization.
            </p>
          </div>

          <div className="parachute-result">
            {!result ? (
              <EmptyState title="No analysis yet" icon={<Wind size={22} />}>Run the analysis to see descent, drift, landing velocity and envelope warnings.</EmptyState>
            ) : (
              <>
                <div className="parachute-head">
                  <Badge value={result.deploymentEnvelope} />
                  <Badge value={result.hardwareDeploymentEnabled ? 'ENABLED' : 'DISABLED'} label={result.hardwareDeploymentEnabled ? 'HARDWARE ENABLED' : 'HARDWARE DISABLED'} tone="bad" />
                </div>
                <div className="parachute-metrics">
                  <Stat label="Descent time" value={`${formatNumber(result.descentTimeSec, 1)} s`} />
                  <Stat label="Landing velocity" value={`${formatNumber(result.landingVelocityMps, 1)} m/s`} tone={result.landingVelocityMps > 6 ? 'bad' : result.landingVelocityMps > 4.5 ? 'warn' : 'good'} />
                  <Stat label="Horizontal drift" value={`${formatNumber(result.horizontalDriftM, 1)} m`} tone={result.horizontalDriftM > 60 ? 'bad' : result.horizontalDriftM > 30 ? 'warn' : 'good'} />
                  <Stat label="Accuracy radius" value={`${formatNumber(result.landingAccuracyRadiusM, 1)} m`} />
                  <Stat label="Trigger AGL" value={`${formatNumber(result.triggerAltitudeAglM, 1)} m`} />
                  <Stat label="Predicted landing" value={<span className="mono">{result.predictedLanding.lat.toFixed(5)}, {result.predictedLanding.lon.toFixed(5)}</span>} />
                </div>
                <div className="parachute-diagram">
                  <svg viewBox="0 0 400 220" role="img" aria-label="parachute descent diagram">
                    <line x1="20" y1="190" x2="380" y2="190" stroke="#334155" strokeWidth="2" />
                    <text x="24" y="208" className="axis-text">ground</text>
                    <line x1="80" y1="30" x2="80" y2="120" stroke="#38bdf8" strokeWidth="1.5" strokeDasharray="4 4" />
                    <circle cx="80" cy="30" r="18" fill="none" stroke="#38bdf8" strokeWidth="2" />
                    <path d="M62 30 Q80 -2 98 30" fill="none" stroke="#38bdf8" strokeWidth="2" />
                    <rect x="72" y="120" width="16" height="14" rx="2" fill="#fbbf24" />
                    <text x="108" y="34" className="axis-text">trigger {result.triggerAltitudeAglM.toFixed(0)} m</text>
                    <line x1="80" y1="137" x2={80 + Math.min(150, result.horizontalDriftM * 1.2)} y2="190" stroke="#facc15" strokeWidth="2" strokeDasharray="6 4" />
                    <circle cx={80 + Math.min(150, result.horizontalDriftM * 1.2)} cy="190" r="6" fill="#facc15" />
                    <text x={88 + Math.min(150, result.horizontalDriftM * 1.2)} y="184" className="axis-text">drift {result.horizontalDriftM.toFixed(0)} m</text>
                  </svg>
                </div>
                {result.warnings.length > 0 && (
                  <ul className="warning-list">
                    {result.warnings.map((w, i) => <li key={i}><AlertTriangle size={13} /> {w}</li>)}
                  </ul>
                )}
                <details className="assumptions">
                  <summary>Assumptions ({result.assumptions.length})</summary>
                  <ul>{result.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>
                </details>
                <p className="small-note warn-text">{result.safetyNote}</p>
              </>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}
