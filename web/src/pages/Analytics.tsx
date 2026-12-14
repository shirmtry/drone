import { useEffect, useState } from 'react';
import { BarChart3, GitCompareArrows, RefreshCw } from 'lucide-react';
import type { WeatherProfile } from '@qn/shared';
import { useSimStore } from '../store/useSimStore';
import { api, type AnalyticsResponse, type CompareResponse } from '../lib/api';
import { Badge, Card, EmptyState, KeyValue, SectionHeader, Spinner, Stat } from '../components/ui';
import { BarList, Donut } from '../components/charts';
import { formatInt, formatNumber, shortChecksum } from '../lib/format';

const COLORS = ['#34d399', '#f87171', '#fbbf24', '#38bdf8', '#a78bfa', '#f472b6'];

export default function Analytics() {
  const state = useSimStore((s) => s.state);
  const activeId = useSimStore((s) => s.activeId);
  const notify = useSimStore((s) => s.notify);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seedA, setSeedA] = useState(20261207);
  const [seedB, setSeedB] = useState(20261208);
  const [compareCount, setCompareCount] = useState(200);
  const [compareWeather, setCompareWeather] = useState<WeatherProfile>('NORMAL');
  const [comparison, setComparison] = useState<CompareResponse | null>(null);
  const [comparing, setComparing] = useState(false);

  const load = () => {
    if (!activeId) return;
    setLoading(true);
    api
      .analytics()
      .then((res) => {
        setAnalytics(res);
        setError(null);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 6000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  const runCompare = async () => {
    setComparing(true);
    try {
      const res = await api.compare({ seedA, seedB, orderCount: compareCount, weatherProfile: compareWeather });
      setComparison(res);
      notify(`Compared seeds ${seedA} and ${seedB}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setComparing(false);
    }
  };

  if (!state) return <EmptyState title="No analytics" icon={<BarChart3 size={26} />}>Generate a scenario to compute analytics.</EmptyState>;
  const k = analytics?.kpis ?? state.kpis;

  const statusSegments = [
    { label: 'Delivered', value: k.ordersCompleted, color: COLORS[0] },
    { label: 'Failed', value: k.ordersFailed, color: COLORS[1] },
    { label: 'Active', value: k.ordersActive, color: COLORS[2] },
    { label: 'Pending', value: k.ordersPending, color: COLORS[3] },
  ].filter((s) => s.value > 0);
  const accounted = statusSegments.reduce((sum, s) => sum + s.value, 0);
  const unaccounted = Math.max(0, k.ordersTotal - accounted);
  if (unaccounted > 0) statusSegments.push({ label: 'Other', value: unaccounted, color: COLORS[5] });

  return (
    <div className="page">
      <SectionHeader
        title="Analytics"
        subtitle="All metrics are simulated. Cost figures are illustrative and not commercial quotes."
        right={
          <div className="header-badges">
            {loading && <Spinner />}
            <button type="button" className="btn btn-ghost" onClick={load}>
              <RefreshCw size={15} /> Refresh
            </button>
          </div>
        }
      />

      {error && <p className="small-note warn-text">{error}</p>}

      <div className="stat-grid stat-grid-6">
        <Stat label="Completion" value={`${k.ordersTotal ? formatNumber((k.ordersCompleted / k.ordersTotal) * 100, 1) : '0.0'}%`} hint={`${formatInt(k.ordersCompleted)} delivered`} tone="good" />
        <Stat label="Failure rate" value={`${k.ordersTotal ? formatNumber((k.ordersFailed / k.ordersTotal) * 100, 1) : '0.0'}%`} hint={`${formatInt(k.ordersFailed)} failed`} tone={k.ordersFailed ? 'bad' : 'neutral'} />
        <Stat label="Avg delivery" value={k.avgDeliveryMinutes === null ? '—' : `${formatNumber(k.avgDeliveryMinutes, 1)} min`} hint="Order-to-door" />
        <Stat label="On-time" value={k.onTimePct === null ? '—' : `${formatNumber(k.onTimePct, 1)}%`} hint="Against synthetic deadlines" tone={(k.onTimePct ?? 0) >= 80 ? 'good' : 'warn'} />
        <Stat label="Utilisation" value={`${formatNumber(k.utilizationPct, 1)}%`} hint="Fleet busy time" />
        <Stat label="Cost / delivery" value={k.costPerDeliveryUsd === null ? '—' : `$${formatNumber(k.costPerDeliveryUsd, 2)}`} hint="Illustrative simulation cost" />
      </div>

      <div className="grid-2">
        <Card title="Order outcomes" subtitle="Live status distribution">
          {statusSegments.length ? (
            <Donut
              segments={statusSegments}
              centerLabel="orders"
              centerValue={formatInt(k.ordersTotal)}
            />
          ) : (
            <EmptyState title="No order outcomes yet" />
          )}
          <div className="kv-list two-col">
            <KeyValue label="Total energy" value={`${formatNumber((analytics?.totalEnergyWh ?? k.totalEnergyWh) / 1000, 2)} kWh`} />
            <KeyValue label="Mother trips" value={analytics?.motherTrips ?? k.motherTrips} />
            <KeyValue label="Recovery events" value={formatInt(k.recoveryEvents)} />
            <KeyValue label="Fleet active" value={`${k.fleetActive}/${state.children.length}`} />
          </div>
        </Card>

        <Card title="Demand by ward" subtitle="Synthetic delivery volume per current ward">
          <BarList
            items={(analytics?.byWard ?? []).map((w) => ({
              label: w.zone,
              value: w.total,
              tone: 'active',
              hint: `${w.delivered} delivered`,
            }))}
            formatValue={(v) => formatInt(v)}
          />
        </Card>
      </div>

      <div className="grid-3">
        <Card title="By priority" subtitle="Delivery success by priority class">
          <BarList
            items={(analytics?.byPriority ?? []).map((p) => ({ label: p.priority, value: p.delivered, tone: 'good' }))}
            formatValue={(v) => formatInt(v)}
          />
        </Card>
        <Card title="Energy by drone" subtitle="Simulated propulsion energy">
          <BarList
            items={(analytics?.energyPerDrone ?? []).map((d) => ({ label: d.id, value: d.energyWh, tone: 'active' }))}
            formatValue={(v) => `${formatNumber(v, 0)} Wh`}
          />
        </Card>
        <Card title="Hub usage" subtitle="Recovery dockings per hub">
          <BarList
            items={(analytics?.hubUsage ?? []).map((h) => ({ label: h.id, value: h.recoveryEvents, tone: h.available ? 'good' : 'bad' }))}
            formatValue={(v) => formatInt(v)}
          />
        </Card>
      </div>

      {analytics && analytics.failureReasons.length > 0 && (
        <Card title="Failure reasons" subtitle="Why simulated orders failed">
          <BarList
            items={analytics.failureReasons.map((f) => ({ label: f.reason, value: f.count, tone: 'bad' }))}
            formatValue={(v) => formatInt(v)}
          />
        </Card>
      )}

      <Card
        title="Scenario comparison"
        subtitle="Generate two deterministic scenarios with the same config and compare their checksums and demand profiles"
        actions={<Badge value="DETERMINISTIC" tone="active" />}
      >
        <div className="filter-row">
          <label className="inline-field">
            <span>Seed A</span>
            <input type="number" value={seedA} onChange={(e) => setSeedA(Number(e.target.value))} />
          </label>
          <label className="inline-field">
            <span>Seed B</span>
            <input type="number" value={seedB} onChange={(e) => setSeedB(Number(e.target.value))} />
          </label>
          <label className="inline-field">
            <span>Orders</span>
            <input type="number" min={10} max={2000} value={compareCount} onChange={(e) => setCompareCount(Number(e.target.value))} />
          </label>
          <label className="inline-field">
            <span>Weather</span>
            <select value={compareWeather} onChange={(e) => setCompareWeather(e.target.value as WeatherProfile)}>
              {['NORMAL', 'WINDY', 'RAIN', 'HEATWAVE'].map((w) => <option key={w} value={w}>{w}</option>)}
            </select>
          </label>
          <button type="button" className="btn btn-primary" disabled={comparing} onClick={() => void runCompare()}>
            <GitCompareArrows size={15} /> {comparing ? 'Comparing…' : 'Compare'}
          </button>
        </div>

        {comparison ? (
          <div className="compare-grid">
            {(['a', 'b'] as const).map((side) => {
              const item = comparison[side];
              const seed = side === 'a' ? comparison.seedA : comparison.seedB;
              return (
                <div key={side} className="compare-card">
                  <div className="compare-head">
                    <strong>Seed {seed}</strong>
                    <Badge value={side === 'a' ? 'A' : 'B'} tone={side === 'a' ? 'active' : 'warn'} />
                  </div>
                  <div className="kv-list">
                    <KeyValue label="Checksum" value={<span className="mono tiny" title={item.checksum}>{shortChecksum(item.checksum)}</span>} />
                    <KeyValue label="Orders" value={item.orderCount} />
                    <KeyValue label="Avg weight" value={`${formatNumber(item.avgWeightKg, 2)} kg`} />
                    <KeyValue label="Max weight" value={`${formatNumber(item.maxWeightKg, 2)} kg`} />
                    <KeyValue label="Weather" value={item.weather.profile} />
                    <KeyValue label="Wind" value={`${formatNumber(item.weather.windSpeedMps, 1)} m/s`} />
                  </div>
                  <div className="zone-list">
                    {item.zones.map((z) => (
                      <div key={z.zone} className="zone-row">
                        <span>{z.zone}</span>
                        <strong>{z.count}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="muted">Run a comparison to verify that different seeds produce different but reproducible scenarios.</p>
        )}
        {comparison && (
          <p className="small-note">
            Checksums differ: <strong>{comparison.different ? 'YES' : 'NO'}</strong>. {comparison.note}
          </p>
        )}
      </Card>
    </div>
  );
}
