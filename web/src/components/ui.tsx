import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert, X } from 'lucide-react';
import { useSimStore } from '../store/useSimStore';

export function Card({
  children,
  className = '',
  title,
  subtitle,
  actions,
}: {
  children: ReactNode;
  className?: string;
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-head">
          <div>
            {title && <h2 className="card-title">{title}</h2>}
            {subtitle && <p className="card-subtitle">{subtitle}</p>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}

const badgeTone = (value: string): string => {
  const v = value.toUpperCase();
  if (['DELIVERED', 'COMPLETE', 'COMPLETED', 'AVAILABLE', 'READY_FOR_MISSION', 'AT_BASE', 'OK', 'ADEQUATE_FOR_EXPERIMENT', 'RUNNING'].includes(v)) return 'good';
  if (['FAILED', 'EMERGENCY', 'CRITICAL', 'OFFLINE', 'INADEQUATE', 'STOPPED', 'ERROR', 'COMM_LOSS'].includes(v)) return 'bad';
  if (['WARNING', 'MARGINAL', 'MAINTENANCE', 'RETURNING', 'RECOVERING', 'EMERGENCY', 'LOADING', 'CHARGING', 'STAGING', 'DEPLOYING', 'PAUSED', 'UNKNOWN_UNVERIFIED', 'SIMULATION_CANDIDATE_NOT_APPROVED'].includes(v)) return 'warn';
  if (['ASSIGNED', 'TO_PICKUP', 'PICKUP_CONFIRMED', 'TO_DELIVERY', 'DELIVERING', 'IN_TRANSIT', 'PICKED_UP', 'DELIVERY_PENDING', 'TRANSPORTING', 'DEPLOYED'].includes(v)) return 'active';
  return 'neutral';
};

export function Badge({ value, label, tone }: { value?: string; label?: ReactNode; tone?: string }) {
  const text = label ?? value ?? '—';
  const t = tone ?? badgeTone(String(value ?? ''));
  return <span className={`badge badge-${t}`}>{text}</span>;
}

export function StatusDot({ value }: { value: string }) {
  const t = badgeTone(value);
  return <span className={`status-dot dot-${t}`} title={value} />;
}

export function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'good' | 'warn' | 'bad' | 'active' | 'neutral';
}) {
  return (
    <div className={`stat ${tone ? `stat-${tone}` : ''}`}>
      <span className="stat-label">{label}</span>
      <strong className="stat-value">{value}</strong>
      {hint && <span className="stat-hint">{hint}</span>}
    </div>
  );
}

export function ProgressBar({
  value,
  max = 100,
  tone = 'active',
  label,
}: {
  value: number;
  max?: number;
  tone?: 'good' | 'warn' | 'bad' | 'active' | 'neutral';
  label?: string;
}) {
  const pct = Math.max(0, Math.min(100, (value / Math.max(1, max)) * 100));
  return (
    <div className="progress-wrap" title={label ?? `${Math.round(pct)}%`}>
      <div className={`progress progress-${tone}`}>
        <span style={{ width: `${pct}%` }} />
      </div>
      {label && <span className="progress-label">{label}</span>}
    </div>
  );
}

export function SectionHeader({
  title,
  subtitle,
  right,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className="section-header">
      <div>
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {right && <div className="section-right">{right}</div>}
    </div>
  );
}

export function EmptyState({
  title,
  children,
  icon,
}: {
  title: string;
  children?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">{icon ?? <Info size={26} />}</div>
      <h3>{title}</h3>
      {children && <div className="empty-body">{children}</div>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="spinner-wrap">
      <span className="spinner" />
      {label && <span>{label}</span>}
    </div>
  );
}

export function SafetyBanner() {
  const state = useSimStore((s) => s.state);
  return (
    <div className="safety-banner">
      <ShieldAlert size={18} />
      <div>
        <strong>DIGITAL SIMULATION ONLY — LIVE FLIGHT DISABLED.</strong>{' '}
        Airspace: <span className="mono">{state?.airspace.status ?? 'UNKNOWN_UNVERIFIED'}</span> — not legally cleared.
        All hubs and landing points are simulation candidates, not approved facilities.
      </div>
    </div>
  );
}

export function ToastViewport() {
  const toast = useSimStore((s) => s.toast);
  const clear = useSimStore((s) => s.clearToast);
  if (!toast) return null;
  const Icon = toast.kind === 'error' || toast.kind === 'warning' ? AlertTriangle : toast.kind === 'success' ? CheckCircle2 : Info;
  return (
    <div className={`toast toast-${toast.kind}`} role="status">
      <Icon size={18} />
      <span>{toast.message}</span>
      <button type="button" className="toast-close" onClick={clear} aria-label="Dismiss notification">
        <X size={16} />
      </button>
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  if (!open) return null;
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <div
        className={`modal ${wide ? 'modal-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">
            <X size={18} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function KeyValue({ label, value, mono }: { label: ReactNode; value: ReactNode; mono?: boolean }) {
  return (
    <div className="kv">
      <span>{label}</span>
      <strong className={mono ? 'mono' : ''}>{value}</strong>
    </div>
  );
}
