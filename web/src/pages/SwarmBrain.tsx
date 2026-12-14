import { useMemo } from 'react';
import { Brain, Cpu, GitBranch, Route } from 'lucide-react';
import { useSimStore } from '../store/useSimStore';
import { Badge, Card, EmptyState, KeyValue, ProgressBar, SectionHeader, Stat } from '../components/ui';
import { formatNumber, formatSimTime, relativeSimTime } from '../lib/format';

const POLICY = [
  { label: 'Priority base', detail: 'CRITICAL +120 · EXPRESS +60 · STANDARD +20' },
  { label: 'Deadline urgency', detail: 'clamped slack term, ±80 points' },
  { label: 'Proximity', detail: 'up to +60 based on distance to pickup' },
  { label: 'Energy penalty', detail: '−35 × (mission energy ÷ usable energy)' },
  { label: 'Consolidation bonus', detail: '+12 when two compatible orders are grouped' },
  { label: 'Hard feasibility', detail: 'payload, wind, recovery reserve and hub availability' },
];

export default function SwarmBrain() {
  const state = useSimStore((s) => s.state);
  const activeMissions = useMemo(
    () => state?.missions.filter((m) => m.stage !== 'COMPLETE' && m.stage !== 'ABORTED') ?? [],
    [state?.missions]
  );
  const decisions = state?.decisions ?? [];
  const scored = decisions.filter((d) => typeof d.score === 'number');
  const avgScore = scored.length ? scored.reduce((s, d) => s + (d.score ?? 0), 0) / scored.length : null;
  const assignedChildren = state?.children.filter((c) => c.missionId) ?? [];
  const batches = state?.batches ?? [];

  if (!state) return <EmptyState title="No scenario loaded" icon={<Brain size={26} />}>Generate a scenario to inspect swarm decisions.</EmptyState>;

  return (
    <div className="page">
      <SectionHeader
        title="AI Swarm Brain"
        subtitle="Deterministic assignment policy. Every decision is logged with its rationale; no hidden optimizer and no live command channel."
        right={<Badge value="DETERMINISTIC" label="DETERMINISTIC POLICY" tone="active" />}
      />

      <div className="stat-grid stat-grid-6">
        <Stat label="Tracked decisions" value={decisions.length} hint="Latest 80 retained in state" />
        <Stat label="Active missions" value={activeMissions.length} hint={`${assignedChildren.length} drones assigned`} tone="active" />
        <Stat label="Average score" value={avgScore === null ? '—' : formatNumber(avgScore, 1)} hint="Scored assignment decisions" />
        <Stat label="Fleet utilisation" value={`${formatNumber(state.kpis.utilizationPct, 1)}%`} hint="Simulated busy time" />
        <Stat label="Batches" value={batches.length} hint={`${batches.filter((b) => b.status !== 'COMPLETE').length} active`} />
        <Stat label="Mother trips" value={state.mother.batchTrips} hint="Each trip carries ≤ 8 children" />
      </div>

      <div className="grid-2-1">
        <Card
          title="Decision log"
          subtitle="Why the swarm assigned, recovered, aborted or regrouped"
          actions={<Badge value={`${decisions.length} entries`} tone="neutral" />}
        >
          {decisions.length === 0 ? (
            <EmptyState title="No decisions yet" icon={<GitBranch size={22} />}>Start the simulation; assignments appear as orders activate.</EmptyState>
          ) : (
            <ul className="decision-list">
              {[...decisions].reverse().slice(0, 30).map((d, i) => (
                <li key={`${d.simTimeSec}-${d.droneId}-${i}`} className="decision">
                  <div className="decision-head">
                    <Badge value={d.action} tone={d.action === 'RECOVER' ? 'warn' : d.action === 'ASSIGN' ? 'active' : 'neutral'} />
                    <strong className="mono">{d.droneId}</strong>
                    <span className="mono muted">{formatSimTime(d.simTimeSec)}</span>
                    {typeof d.score === 'number' && <span className="score-pill">score {formatNumber(d.score, 1)}</span>}
                  </div>
                  <p>{d.reason}</p>
                  {d.orderIds.length > 0 && (
                    <div className="order-chip-row">
                      {d.orderIds.map((id) => <span key={id} className="order-chip mono">{id}</span>)}
                    </div>
                  )}
                  <span className="muted tiny">{relativeSimTime(state.simTimeSec, d.simTimeSec)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="stack">
          <Card title="Scoring policy" subtitle="Applied to every candidate order">
            <ul className="policy-list">
              {POLICY.map((p) => (
                <li key={p.label}>
                  <strong>{p.label}</strong>
                  <span>{p.detail}</span>
                </li>
              ))}
            </ul>
            <p className="small-note">
              Hard constraints run first: the engine rejects assignments that exceed payload, wind limits or the energy needed to reach a verified recovery option with reserve intact.
            </p>
          </Card>

          <Card title="Battery reserve policy" subtitle="Early recovery is mandatory">
            <div className="kv-list">
              <KeyValue label="Child reserve" value="20% + 300 s hover" />
              <KeyValue label="Recovery margin" value="15% above hard reserve" />
              <KeyValue label="Mother reserve" value="18% + 300 s hover" />
              <KeyValue label="Wind limit" value={`${state.weather.childWindLimitMps} m/s child · ${state.weather.motherWindLimitMps} m/s mother`} />
            </div>
            <div className="mini-bars">
              <div>
                <span>Mother charge</span>
                <ProgressBar value={state.mother.battery.socPct} tone={state.mother.battery.socPct < 25 ? 'warn' : 'good'} />
              </div>
            </div>
          </Card>
        </div>
      </div>

      <Card
        title="Active mission plans"
        subtitle="Route, energy estimate and risk for each live child mission"
        actions={<Badge value={`${activeMissions.length} active`} tone="active" />}
      >
        {activeMissions.length === 0 ? (
          <EmptyState title="No active mission" icon={<Route size={22} />}>The fleet is idle or recovering.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Mission</th>
                  <th>Drone</th>
                  <th>Stage</th>
                  <th>Orders</th>
                  <th>Pickup</th>
                  <th>Delivery</th>
                  <th>Distance</th>
                  <th>Energy</th>
                  <th>Risk</th>
                  <th>Route</th>
                </tr>
              </thead>
              <tbody>
                {activeMissions.map((m) => (
                  <tr key={m.id}>
                    <td className="mono">{m.id}</td>
                    <td className="mono">{m.droneId}</td>
                    <td><Badge value={m.stage} /></td>
                    <td>{m.orderIds.length}</td>
                    <td className="mono">{m.pickup.lat.toFixed(4)}, {m.pickup.lon.toFixed(4)}</td>
                    <td className="mono">{m.delivery.lat.toFixed(4)}, {m.delivery.lon.toFixed(4)}</td>
                    <td>{formatNumber(m.distanceM / 1000, 2)} km</td>
                    <td>{formatNumber(m.energyEstimateWh, 0)} Wh</td>
                    <td><Badge value={m.risk} /></td>
                    <td>{m.route ? `${m.route.waypoints.length} wp · ${m.route.legalStatus === 'SIMULATION_ONLY_AIRSPACE_UNVERIFIED' ? 'SIM ONLY' : m.route.legalStatus}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title="Batch composition"
        subtitle="Mother capacity is hard-limited to eight children per batch"
        actions={<Badge value={`${batches.length} batches`} tone="neutral" />}
      >
        {batches.length === 0 ? (
          <EmptyState title="No batches yet" icon={<Cpu size={22} />}>Batches form when the mother drone loads at the primary base.</EmptyState>
        ) : (
          <div className="batch-grid">
            {[...batches].reverse().slice(0, 12).map((b) => (
              <div key={b.id} className="batch-card">
                <div className="batch-head">
                  <strong className="mono">{b.id}</strong>
                  <Badge value={b.status} />
                </div>
                <div className="batch-meta">
                  <span>Trip {b.motherTrip}</span>
                  <span>{b.stagingId}</span>
                  <span>{b.childIds.length}/8 children</span>
                </div>
                <div className="child-chip-row">
                  {b.childIds.map((id) => {
                    const c = state.children.find((x) => x.id === id);
                    return <span key={id} className="child-chip" title={c?.status}><span className={`status-dot dot-${c ? 'active' : 'neutral'}`} />{id}</span>;
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="Child mission state" subtitle="Independent state per aircraft; no shared global position">
        <div className="table-wrap compact">
          <table>
            <thead>
              <tr>
                <th>Drone</th>
                <th>Status</th>
                <th>Mission</th>
                <th>Order</th>
                <th>Battery</th>
                <th>Payload</th>
                <th>Comm</th>
                <th>Delivered</th>
                <th>Last event</th>
              </tr>
            </thead>
            <tbody>
              {state.children.map((c) => (
                <tr key={c.id}>
                  <td className="mono">{c.id}</td>
                  <td><Badge value={c.status} /></td>
                  <td className="mono">{c.missionId ?? '—'}</td>
                  <td className="mono">{c.assignedOrderId ?? '—'}</td>
                  <td>{formatNumber(c.battery.socPct, 0)}%</td>
                  <td>{formatNumber(c.payloadKg, 2)} kg</td>
                  <td>{formatNumber(c.commQualityPct, 0)}%</td>
                  <td>{c.deliveredCount}</td>
                  <td className="muted">{c.lastEvent}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
