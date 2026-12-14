import { useEffect, useMemo, useState } from 'react';
import { BatteryCharging, Radio, Waypoints, Zap } from 'lucide-react';
import { useSimStore } from '../store/useSimStore';
import { api, type TelemetrySample } from '../lib/api';
import { Badge, Card, EmptyState, KeyValue, ProgressBar, SectionHeader, Stat } from '../components/ui';
import { LineChart, Sparkline } from '../components/charts';
import { formatDuration, formatInt, formatNumber, formatSimTime } from '../lib/format';

export default function Fleet() {
  const state = useSimStore((s) => s.state);
  const activeId = useSimStore((s) => s.activeId);
  const forceBattery = useSimStore((s) => s.forceBattery);
  const notify = useSimStore((s) => s.notify);
  const [selectedId, setSelectedId] = useState<string>('UAV-01');
  const [telemetry, setTelemetry] = useState<TelemetrySample[]>([]);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);
  const [socInput, setSocInput] = useState(20);

  useEffect(() => {
    if (!activeId) return;
    let live = true;
    const load = () => {
      api
        .telemetry(selectedId)
        .then((res) => {
          if (live) {
            setTelemetry(res.samples);
            setTelemetryError(null);
          }
        })
        .catch((err: unknown) => {
          if (live) setTelemetryError(err instanceof Error ? err.message : String(err));
        });
    };
    load();
    const timer = window.setInterval(load, 5000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [activeId, selectedId]);

  const child = state?.children.find((c) => c.id === selectedId) ?? state?.children[0];
  const mother = state?.mother;
  const activeMissions = useMemo(
    () => state?.missions.filter((m) => m.stage !== 'COMPLETE' && m.stage !== 'ABORTED') ?? [],
    [state?.missions]
  );

  if (!state || !mother) {
    return <EmptyState title="No fleet state" icon={<Waypoints size={26} />}>Generate and start a scenario to inspect the fleet.</EmptyState>;
  }

  const socSeries = telemetry.map((s) => ({ x: s.simTimeSec, y: s.socPct }));
  const altSeries = telemetry.map((s) => ({ x: s.simTimeSec, y: s.altAglM }));
  const socSpark = telemetry.slice(-40).map((s) => s.socPct);
  const altSpark = telemetry.slice(-40).map((s) => s.altAglM);
  const childMission = child?.missionId ? state.missions.find((m) => m.id === child.missionId) : null;

  return (
    <div className="page">
      <SectionHeader
        title="Fleet"
        subtitle="One mother drone and sixteen child slots (eight primary + eight reserve). Never more than eight children per batch."
        right={
          <div className="header-badges">
            <Badge value={`${state.kpis.fleetActive} active`} tone="active" />
            <Badge value={`${state.kpis.fleetAvailable} available`} tone="good" />
            <Badge value={state.weather.profile} label={`${state.weather.windSpeedMps.toFixed(1)} m/s`} tone="neutral" />
          </div>
        }
      />

      <div className="stat-grid stat-grid-6">
        <Stat label="Mother battery" value={`${formatNumber(mother.battery.socPct, 1)}%`} hint={`${formatNumber(mother.battery.remainingWh, 0)} / ${formatNumber(mother.battery.capacityWh, 0)} Wh`} tone={mother.battery.socPct < 25 ? 'warn' : 'good'} />
        <Stat label="Mother status" value={<Badge value={mother.status} />} hint={`${mother.carriedChildIds.length}/${mother.capacity} children carried`} />
        <Stat label="Child missions" value={activeMissions.length} hint={`${state.children.filter((c) => c.missionId).length} assigned`} tone="active" />
        <Stat label="Delivered" value={formatInt(state.kpis.ordersCompleted)} hint="Fleet-wide simulated deliveries" tone="good" />
        <Stat label="Recovery events" value={formatInt(state.kpis.recoveryEvents)} hint="Hub dockings and reserve returns" />
        <Stat label="Mother trips" value={mother.batchTrips} hint={`${state.batches.length} batches formed`} />
      </div>

      <Card
        title="Mother drone"
        subtitle="Carrier, charger and deployment platform. Capacity and battery are finite."
        actions={<Badge value={mother.status} />}
      >
        <div className="mother-grid">
          <div className="kv-list">
            <KeyValue label="Vehicle" value={<span className="mono">{mother.id}</span>} />
            <KeyValue label="Position" value={<span className="mono">{mother.position.lat.toFixed(5)}, {mother.position.lon.toFixed(5)}</span>} />
            <KeyValue label="Altitude AGL" value={`${formatNumber(mother.position.altAglM, 1)} m`} />
            <KeyValue label="Current batch" value={mother.currentBatchId ?? '—'} />
            <KeyValue label="Carried children" value={`${mother.carriedChildIds.length} / ${mother.capacity}`} />
            <KeyValue label="Route" value={mother.route ? `${mother.route.waypoints.length} waypoints · ${formatNumber(mother.route.distanceM / 1000, 2)} km` : '—'} />
            <KeyValue label="Flight time" value={formatDuration(mother.flightTimeSec)} />
            <KeyValue label="Health" value={`${formatNumber(mother.healthPct, 1)}%`} />
          </div>
          <div className="battery-panel">
            <div className="battery-head">
              <BatteryCharging size={18} />
              <span>Battery state</span>
              <strong>{formatNumber(mother.battery.socPct, 1)}%</strong>
            </div>
            <ProgressBar value={mother.battery.socPct} tone={mother.battery.socPct < 25 ? 'warn' : 'good'} />
            <div className="kv-list">
              <KeyValue label="Remaining" value={`${formatNumber(mother.battery.remainingWh, 0)} Wh`} />
              <KeyValue label="Voltage" value={`${formatNumber(mother.battery.voltageV, 1)} V`} />
              <KeyValue label="Temperature" value={`${formatNumber(mother.battery.tempC, 1)} °C`} />
              <KeyValue label="Cycles" value={mother.battery.cycles} />
            </div>
            <div className="mini-bars">
              <div>
                <span>Carried child capacity</span>
                <ProgressBar value={mother.carriedChildIds.length} max={mother.capacity} tone="active" />
              </div>
            </div>
            <p className="small-note">Mother reserves are enforced before every trip. A low battery forces charging before loading.</p>
          </div>
        </div>
      </Card>

      <div className="grid-2-1">
        <Card
          title="Child fleet"
          subtitle="Select a drone to inspect telemetry and route"
          actions={<Badge value={`${state.children.length} aircraft`} tone="neutral" />}
        >
          <div className="table-wrap compact">
            <table className="clickable-rows">
              <thead>
                <tr>
                  <th>Drone</th>
                  <th>Status</th>
                  <th>SoC</th>
                  <th>Payload</th>
                  <th>Mission</th>
                  <th>Delivered</th>
                  <th>Comm</th>
                  <th>Health</th>
                </tr>
              </thead>
              <tbody>
                {state.children.map((c) => (
                  <tr key={c.id} className={c.id === child?.id ? 'row-selected' : ''} onClick={() => setSelectedId(c.id)}>
                    <td className="mono">{c.id}</td>
                    <td><Badge value={c.status} /></td>
                    <td>
                      <div className="cell-progress">
                        <ProgressBar value={c.battery.socPct} tone={c.battery.socPct < 25 ? 'warn' : 'good'} />
                        <span>{formatNumber(c.battery.socPct, 0)}%</span>
                      </div>
                    </td>
                    <td>{formatNumber(c.payloadKg, 2)} kg</td>
                    <td className="mono">{c.missionId ?? '—'}</td>
                    <td>{c.deliveredCount}</td>
                    <td>{formatNumber(c.commQualityPct, 0)}%</td>
                    <td>{formatNumber(c.healthPct, 0)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="stack">
          {child && (
            <>
              <Card title={`${child.id} inspector`} subtitle={child.lastEvent} actions={<Badge value={child.status} />}>
                <div className="kv-list">
                  <KeyValue label="Position" value={<span className="mono">{child.position.lat.toFixed(5)}, {child.position.lon.toFixed(5)}</span>} />
                  <KeyValue label="Altitude AGL" value={`${formatNumber(child.position.altAglM, 1)} m`} />
                  <KeyValue label="Ground elevation" value={`${formatNumber(child.position.groundElevM, 1)} m`} />
                  <KeyValue label="Speed" value={`${formatNumber(child.position.speedMps, 1)} m/s`} />
                  <KeyValue label="Payload" value={`${formatNumber(child.payloadKg, 2)} / ${child.maxPayloadKg} kg`} />
                  <KeyValue label="Mission" value={child.missionId ?? '—'} />
                  <KeyValue label="Assigned order" value={child.assignedOrderId ?? '—'} />
                  <KeyValue label="Winch state" value={<Badge value={child.winch.state} />} />
                  <KeyValue label="Comms" value={`${formatNumber(child.commQualityPct, 0)}%`} />
                  <KeyValue label="Flight time" value={formatDuration(child.flightTimeSec)} />
                </div>
                {childMission && (
                  <div className="detail-block">
                    <h4>Active route</h4>
                    <div className="kv-list two-col">
                      <KeyValue label="Stage" value={<Badge value={childMission.stage} />} />
                      <KeyValue label="Risk" value={<Badge value={childMission.risk} />} />
                      <KeyValue label="Distance" value={`${formatNumber(childMission.distanceM / 1000, 2)} km`} />
                      <KeyValue label="Energy" value={`${formatNumber(childMission.energyEstimateWh, 0)} Wh`} />
                      <KeyValue label="Waypoints" value={childMission.route?.waypoints.length ?? '—'} />
                      <KeyValue label="Airspace" value={childMission.route?.legalStatus ?? '—'} />
                    </div>
                  </div>
                )}
              </Card>

              <Card title="Battery telemetry" subtitle="Recorded every 10 simulated seconds">
                <div className="spark-row">
                  <div>
                    <span className="stat-label">SoC trend</span>
                    <Sparkline data={socSpark} color="#34d399" />
                  </div>
                  <div>
                    <span className="stat-label">Altitude trend</span>
                    <Sparkline data={altSpark} color="#38bdf8" />
                  </div>
                </div>
                <LineChart
                  series={[{ name: 'State of charge (%)', color: '#34d399', points: socSeries }]}
                  height={190}
                  yMin={0}
                  yMax={100}
                  formatX={(v) => formatSimTime(v)}
                  formatY={(v) => `${Math.round(v)}%`}
                />
                <LineChart
                  series={[{ name: 'Altitude AGL (m)', color: '#38bdf8', points: altSeries }]}
                  height={170}
                  formatX={(v) => formatSimTime(v)}
                  formatY={(v) => `${Math.round(v)}m`}
                />
                {telemetryError && <p className="small-note warn-text">{telemetryError}</p>}
              </Card>

              <Card title="Test control: force state of charge" subtitle="Simulation-only control; affects no real hardware">
                <div className="inline-form">
                  <label className="stack-field">
                    <span>SoC %</span>
                    <input type="number" min={0} max={100} value={socInput} onChange={(e) => setSocInput(Number(e.target.value))} />
                  </label>
                  <button type="button" className="btn btn-warning" onClick={() => void forceBattery(child.id, socInput)}>
                    <Zap size={15} /> Force SoC
                  </button>
                </div>
                <p className="small-note">Forcing a low SoC should trigger the reserve check, early recovery or an emergency hold — never an impossible continuation.</p>
              </Card>
            </>
          )}
        </div>
      </div>

      <Card title="Communication and maintenance" subtitle="Health degrades with thermal stress; maintenance is simulated">
        <div className="table-wrap compact">
          <table>
            <thead>
              <tr>
                <th>Drone</th>
                <th>Comm quality</th>
                <th>Comm loss until</th>
                <th>Health</th>
                <th>Maintenance required</th>
                <th>Missions completed</th>
                <th>Last event</th>
              </tr>
            </thead>
            <tbody>
              {state.children.map((c) => (
                <tr key={c.id}>
                  <td className="mono">{c.id}</td>
                  <td>
                    <div className="cell-progress">
                      <ProgressBar value={c.commQualityPct} tone={c.commQualityPct < 20 ? 'bad' : 'good'} />
                      <span>{formatNumber(c.commQualityPct, 0)}%</span>
                    </div>
                  </td>
                  <td className="mono">{c.commLossUntilSec === null ? '—' : formatSimTime(c.commLossUntilSec)}</td>
                  <td>{formatNumber(c.healthPct, 0)}%</td>
                  <td>{c.maintenanceRequired ? <Badge value="YES" tone="warn" /> : 'No'}</td>
                  <td>{c.missionsCompleted}</td>
                  <td className="muted">{c.lastEvent}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="fleet-footnote">
          <span><Radio size={14} /> Communication-loss behavior is simulated only.</span>
          <span><BatteryCharging size={14} /> Charging is modelled as a finite-rate process.</span>
          <button type="button" className="btn btn-ghost" onClick={() => notify('All performance figures are simulation assumptions, not manufacturer specifications.', 'info')}>
            Show data caveat
          </button>
        </div>
      </Card>
    </div>
  );
}
