import type { ReactNode } from 'react';

export interface SeriesPoint {
  x: number;
  y: number;
}

export function Sparkline({
  data,
  width = 160,
  height = 44,
  color = '#38bdf8',
  fill = true,
}: {
  data: number[];
  width?: number;
  height?: number;
  color?: string;
  fill?: boolean;
}) {
  if (!data.length) return <div className="spark-empty">No data</div>;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const step = data.length > 1 ? width / (data.length - 1) : width;
  const points = data.map((v, i) => `${(i * step).toFixed(1)},${(height - ((v - min) / span) * (height - 6) - 3).toFixed(1)}`);
  const path = `M ${points.join(' L ')}`;
  const area = `${path} L ${width},${height} L 0,${height} Z`;
  return (
    <svg className="sparkline" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="trend">
      {fill && <path d={area} fill={color} opacity={0.12} />}
      <path d={path} fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function BarList({
  items,
  max,
  formatValue,
}: {
  items: { label: string; value: number; tone?: string; hint?: string }[];
  max?: number;
  formatValue?: (value: number) => ReactNode;
}) {
  const peak = max ?? Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="bar-list">
      {items.map((item) => (
        <div className="bar-row" key={item.label}>
          <span className="bar-label" title={item.label}>
            {item.label}
          </span>
          <div className="bar-track">
            <span className={`bar-fill bar-${item.tone ?? 'active'}`} style={{ width: `${(item.value / peak) * 100}%` }} />
          </div>
          <span className="bar-value">{formatValue ? formatValue(item.value) : item.value}</span>
        </div>
      ))}
      {!items.length && <div className="muted">No data yet.</div>}
    </div>
  );
}

export function Donut({
  segments,
  size = 150,
  thickness = 18,
  centerLabel,
  centerValue,
}: {
  segments: { label: string; value: number; color: string }[];
  size?: number;
  thickness?: number;
  centerLabel?: string;
  centerValue?: string;
}) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return (
    <div className="donut-wrap">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="distribution">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="rgba(148,163,184,0.12)" strokeWidth={thickness} />
        {total > 0 &&
          segments.map((seg) => {
            const length = (seg.value / total) * circumference;
            const el = (
              <circle
                key={seg.label}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={thickness}
                strokeDasharray={`${length} ${circumference - length}`}
                strokeDashoffset={-offset}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
                strokeLinecap="butt"
              />
            );
            offset += length;
            return el;
          })}
        {(centerLabel || centerValue) && (
          <>
            <text x="50%" y="47%" textAnchor="middle" className="donut-value">
              {centerValue}
            </text>
            <text x="50%" y="58%" textAnchor="middle" className="donut-label">
              {centerLabel}
            </text>
          </>
        )}
      </svg>
      <ul className="donut-legend">
        {segments.map((seg) => (
          <li key={seg.label}>
            <span className="legend-swatch" style={{ background: seg.color }} />
            <span className="legend-label">{seg.label}</span>
            <span className="legend-value">{seg.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LineChart({
  series,
  width = 640,
  height = 220,
  yMin,
  yMax,
  xLabel,
  yLabel,
  formatX,
  formatY,
}: {
  series: { name: string; color: string; points: SeriesPoint[] }[];
  width?: number;
  height?: number;
  yMin?: number;
  yMax?: number;
  xLabel?: string;
  yLabel?: string;
  formatX?: (v: number) => string;
  formatY?: (v: number) => string;
}) {
  const all = series.flatMap((s) => s.points);
  if (!all.length) return <div className="spark-empty">No telemetry recorded yet.</div>;
  const padding = { left: 48, right: 14, top: 16, bottom: 28 };
  const innerW = width - padding.left - padding.right;
  const innerH = height - padding.top - padding.bottom;
  const xs = all.map((p) => p.x);
  const ys = all.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const lo = yMin ?? Math.min(...ys);
  const hi = yMax ?? Math.max(...ys);
  const spanX = maxX - minX || 1;
  const spanY = hi - lo || 1;
  const px = (x: number) => padding.left + ((x - minX) / spanX) * innerW;
  const py = (y: number) => padding.top + innerH - ((y - lo) / spanY) * innerH;
  const grid = [0, 0.25, 0.5, 0.75, 1];
  return (
    <div className="line-chart">
      <svg width="100%" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="telemetry chart">
        {grid.map((g) => {
          const y = padding.top + innerH - g * innerH;
          return (
            <g key={g}>
              <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke="rgba(148,163,184,0.12)" strokeWidth={1} />
              <text x={padding.left - 8} y={y + 4} textAnchor="end" className="axis-text">
                {formatY ? formatY(lo + g * spanY) : Math.round(lo + g * spanY)}
              </text>
            </g>
          );
        })}
        {series.map((s) => {
          const d = s.points
            .slice()
            .sort((a, b) => a.x - b.x)
            .map((p, i) => `${i === 0 ? 'M' : 'L'} ${px(p.x).toFixed(1)} ${py(p.y).toFixed(1)}`)
            .join(' ');
          return <path key={s.name} d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />;
        })}
        <text x={padding.left} y={height - 6} className="axis-text">
          {formatX ? formatX(minX) : minX}
        </text>
        <text x={width - padding.right} y={height - 6} textAnchor="end" className="axis-text">
          {formatX ? formatX(maxX) : maxX}
        </text>
        {yLabel && (
          <text x={12} y={padding.top + innerH / 2} transform={`rotate(-90 12 ${padding.top + innerH / 2})`} className="axis-text" textAnchor="middle">
            {yLabel}
          </text>
        )}
        {xLabel && (
          <text x={padding.left + innerW / 2} y={height - 6} className="axis-text" textAnchor="middle">
            {xLabel}
          </text>
        )}
      </svg>
      <div className="chart-legend">
        {series.map((s) => (
          <span key={s.name}>
            <span className="legend-swatch" style={{ background: s.color }} /> {s.name}
          </span>
        ))}
      </div>
    </div>
  );
}
