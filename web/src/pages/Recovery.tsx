import { useMemo, useState } from 'react';
import { CloudRain, LifeBuoy, ShieldAlert, Wind } from 'lucide-react';
import type { WeatherProfile } from '@qn/shared';
import { useSimStore } from '../store/useSimStore';
import { Badge, Card, EmptyState, KeyValue, ProgressBar, SectionHeader, Stat } from '../components/ui';
import { formatInt, formatNumber, formatSimTime } from '../lib/format';

const WEATHER_PROFILES: WeatherProfile[] = ['NORMAL', 'WINDY', 'RAIN', 'HEATWAVE'];

export default function Recovery() {
  const state = useSimStore((s) => s.state);
  const setHubAvailability = useSimStore((s) => s.setHubAvailability);
  const setWeather = useSimStore((s) => s.setWeather);
  const [profile, setProfile] = useState<WeatherProfile>('NORMAL');
  const [wind, setWind] = useState(6);

  const recovering = useMemo(
    () => state?.children.filter((c) => ['RETURNING', 'RECOVERING', 'EMERGENCY', 'CHARGING', 'DOCKED'].includes(c.status)) ?? [],
    [state?.children]
  );
  const recoveryEvents = useMemo(
    () =>
      state?.events.filter((e) =>
        ['RECOVERY_SELECTED', 'RECOVERY_ARRIVED', 'DOCKED', 'EMERGENCY_HOLD', 'FULLY_CHARGED', 'HUB_OUTAGE', 'HUB_RESTORED'].includes(e.type)
      ) ?? [],
    [state?.events]
  );

  if (!state) return <EmptyState title="No recovery network" icon={<LifeBuoy size={26} />}>Generate a scenario to inspect recovery hubs.</EmptyState>;

  return (
    <div className="page">
      <SectionHeader
        title="Recovery Network"
        subtitle="Five simulation candidates (one primary base + four hubs). Real landmark vicinity coordinates, but no ground, ownership, obstacle, power or legal verification."
        right={<Badge value="SIMULATION CANDIDATES — NOT APPROVED" label="NOT APPROVED FOR REAL FLIGHT" tone="warn" />}
      />

      <div className="stat-grid stat-grid-6">
        <Stat label="Hubs available" value={`${state.hubs.filter((h) => h.available).length}/${state.hubs.length}`} hint="Unavailable hubs are excluded from ranking" />
        <Stat label="Docked / charging" value={state.children.filter((c) => ['CHARGING', 'DOCKED'].includes(c.status)).length} hint="Finite charging capacity" tone="good" />
        <Stat label="Returning" value={state.children.filter((c) => ['RETURNING', 'RECOVERING'].includes(c.status)).length} hint="Early reserve returns and planned recovery" tone="warn" />
        <Stat label="Emergency holds" value={state.children.filter((c) => c.status === 'EMERGENCY').length} hint="No landing site is invented" tone={state.children.some((c) => c.status === 'EMERGENCY') ? 'bad' : 'neutral'} />
        <Stat label="Recovery events" value={formatInt(state.kpis.recoveryEvents)} hint="Cumulative simulated dockings" />
        <Stat label="Reserve policy" value="20% + hover" hint="15% operational margin enforced" />
      </div>

      <div className="hub-grid">
        {state.hubs.map((hub) => {
          const used = hub.occupied / Math.max(1, hub.capacity);
          return (
            <Card
              key={hub.id}
              className={`hub-card ${hub.available ? '' : 'hub-off'}`}
              title={<span className="hub-title"><span className={`status-dot dot-${hub.available ? 'good' : 'bad'}`} />{hub.id}</span>}
              subtitle={hub.name}
              actions={<Badge value={hub.available ? 'AVAILABLE' : 'OUTAGE'} tone={hub.available ? 'good' : 'bad'} />}
            >
              <div className="kv-list">
                <KeyValue label="Verification" value={<span className="mono tiny">{hub.verificationStatus}</span>} />
                <KeyValue label="Direction" value={hub.direction} />
                <KeyValue label="Coordinates" value={<span className="mono">{hub.lat.toFixed(5)}, {hub.lon.toFixed(5)}</span>} />
                <KeyValue label="Ground elevation" value={`${formatNumber(hub.groundElevM, 1)} m`} />
                <KeyValue label="Power availability" value={`${formatNumber(hub.powerAvailabilityPct, 0)}%`} />
                <KeyValue label="Recovery events" value={hub.recoveryEvents} />
              </div>
              <div className="mini-bars">
                <div>
                  <span>Occupancy {hub.occupied}/{hub.capacity}</span>
                  <ProgressBar value={hub.occupied} max={hub.capacity} tone={used > 0.85 ? 'warn' : 'good'} />
                </div>
              </div>
              <button
                type="button"
                className={`btn ${hub.available ? 'btn-ghost' : 'btn-warning'}`}
                onClick={() => void setHubAvailability(hub.id, !hub.available)}
              >
                {hub.available ? 'Simulate outage' : 'Restore hub'}
              </button>
              <p className="small-note">{hub.notes[0] ?? 'Simulation candidate only.'}</p>
            </Card>
          );
        })}
      </div>

      <div className="grid-2-1">
        <Card title="Recovery event log" subtitle="Only the latest 120 events are retained in the live state" actions={<Badge value={`${recoveryEvents.length} shown`} tone="neutral" />}>
          {recoveryEvents.length === 0 ? (
            <EmptyState title="No recovery events yet" icon={<LifeBuoy size={22} />}>Recovery events appear when a drone returns, docks or enters emergency hold.</EmptyState>
          ) : (
            <ul className="event-list">
              {[...recoveryEvents].reverse().slice(0, 20).map((e) => (
                <li key={e.id}>
                  <span className={`event-dot event-${e.severity.toLowerCase()}`} />
                  <div>
                    <div className="event-head">
                      <strong className="mono">{e.type}</strong>
                      <span className="mono muted">{formatSimTime(e.simTimeSec)}</span>
                      {e.droneId && <span className="mono muted">{e.droneId}</span>}
                    </div>
                    <p>{e.message}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="stack">
          <Card title="Weather control" subtitle="Adverse weather re-evaluates missions and winch releases">
            <div className="form-grid">
              <label>
                <span>Profile</span>
                <select value={profile} onChange={(e) => setProfile(e.target.value as WeatherProfile)}>
                  {WEATHER_PROFILES.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </label>
              <label>
                <span>Wind speed (m/s)</span>
                <input type="number" min={0} max={25} step={0.5} value={wind} onChange={(e) => setWind(Number(e.target.value))} />
              </label>
            </div>
            <button type="button" className="btn btn-primary" onClick={() => void setWeather(profile, wind)}>
              <Wind size={15} /> Apply simulated weather
            </button>
            <div className="kv-list">
              <KeyValue label="Current profile" value={<Badge value={state.weather.profile} />} />
              <KeyValue label="Condition" value={state.weather.condition} />
              <KeyValue label="Wind" value={`${formatNumber(state.weather.windSpeedMps, 1)} m/s @ ${formatNumber(state.weather.windDirectionDeg, 0)}°`} />
              <KeyValue label="Gust" value={`${formatNumber(state.weather.gustMps, 1)} m/s`} />
              <KeyValue label="Visibility" value={`${formatNumber(state.weather.visibilityKm, 1)} km`} />
              <KeyValue label="Rain" value={`${formatNumber(state.weather.rainMmH, 1)} mm/h`} />
              <KeyValue label="Child limit" value={`${state.weather.childWindLimitMps} m/s`} />
              <KeyValue label="Winch limit" value={`${state.weather.winchWindLimitMps} m/s`} />
            </div>
            <p className="small-note"><CloudRain size={13} /> Weather is synthetic scenario data, not a live meteorological feed.</p>
          </Card>

          <Card title="Emergency holds" subtitle="The simulator never invents a safe landing site">
            {state.children.filter((c) => c.status === 'EMERGENCY').length === 0 ? (
              <p className="muted">No aircraft in emergency hold.</p>
            ) : (
              <ul className="simple-list">
                {state.children.filter((c) => c.status === 'EMERGENCY').map((c) => (
                  <li key={c.id}>
                    <strong className="mono">{c.id}</strong>
                    <span>{c.lastEvent}</span>
                    <span className="mono muted">{formatNumber(c.battery.socPct, 1)}% SoC</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="small-note"><ShieldAlert size={13} /> Emergency hold is a simulation state requiring operator review; no automatic real-world action exists.</p>
          </Card>
        </div>
      </div>

      <Card title="Aircraft in recovery" subtitle="Returning, recovering, charging or emergency">
        {recovering.length === 0 ? (
          <p className="muted">No aircraft currently in recovery.</p>
        ) : (
          <div className="table-wrap compact">
            <table>
              <thead>
                <tr>
                  <th>Drone</th>
                  <th>Status</th>
                  <th>Target hub</th>
                  <th>SoC</th>
                  <th>Payload</th>
                  <th>Last event</th>
                </tr>
              </thead>
              <tbody>
                {recovering.map((c) => (
                  <tr key={c.id}>
                    <td className="mono">{c.id}</td>
                    <td><Badge value={c.status} /></td>
                    <td className="mono">{c.currentHubId ?? '—'}</td>
                    <td>{formatNumber(c.battery.socPct, 1)}%</td>
                    <td>{formatNumber(c.payloadKg, 2)} kg</td>
                    <td className="muted">{c.lastEvent}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
