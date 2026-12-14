import { useEffect } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Boxes,
  Command,
  Cpu,
  LifeBuoy,
  ListOrdered,
  PackageCheck,
  Play,
  Pause,
  Radio,
  Settings2,
  ShieldAlert,
  Waypoints,
} from 'lucide-react';
import { useSimStore } from './store/useSimStore';
import { Badge, SafetyBanner, Spinner, ToastViewport } from './components/ui';
import { formatSimTime } from './lib/format';
import CommandCenter from './pages/CommandCenter';
import DigitalTwin from './pages/DigitalTwin';
import SwarmBrain from './pages/SwarmBrain';
import Orders from './pages/Orders';
import Fleet from './pages/Fleet';
import Recovery from './pages/Recovery';
import WinchParachute from './pages/WinchParachute';
import Analytics from './pages/Analytics';
import ScenarioManager from './pages/ScenarioManager';

let bootStarted = false;

const NAV = [
  { to: '/', label: 'Command Center', icon: Command, end: true },
  { to: '/twin', label: '3D Digital Twin', icon: Boxes },
  { to: '/swarm', label: 'Swarm Brain', icon: Cpu },
  { to: '/orders', label: 'Orders', icon: ListOrdered },
  { to: '/fleet', label: 'Fleet', icon: Waypoints },
  { to: '/recovery', label: 'Recovery Network', icon: LifeBuoy },
  { to: '/winch', label: 'Winch / Parachute', icon: PackageCheck },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/scenarios', label: 'Scenario / Seed', icon: Settings2 },
];

function Header() {
  const state = useSimStore((s) => s.state);
  const scenarios = useSimStore((s) => s.scenarios);
  const activeId = useSimStore((s) => s.activeId);
  const activate = useSimStore((s) => s.activate);
  const run = useSimStore((s) => s.run);
  const setSpeed = useSimStore((s) => s.setSpeed);
  const connected = useSimStore((s) => s.connected);
  const busy = useSimStore((s) => s.busy);
  const location = useLocation();
  const title = NAV.find((n) => (n.end ? location.pathname === n.to : location.pathname.startsWith(n.to)))?.label ?? 'Command Center';

  return (
    <header className="topbar">
      <div className="topbar-title">
        <span className="crumb">QUY NHƠN · GIA LAI</span>
        <h2>{title}</h2>
      </div>
      <div className="topbar-controls">
        <label className="inline-field">
          <span>Scenario</span>
          <select
            value={activeId ?? ''}
            onChange={(e) => {
              if (e.target.value) void activate(e.target.value);
            }}
          >
            {scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} · seed {s.seed} · {s.orderCount} orders
              </option>
            ))}
          </select>
        </label>
        {state && (
          <>
            <div className="clock-block">
              <span className="clock-label">SIM CLOCK</span>
              <span className="clock-value mono">{formatSimTime(state.simTimeSec)}</span>
            </div>
            <Badge value={state.status} />
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void run(state.status === 'RUNNING' ? 'pause' : state.status === 'PAUSED' ? 'resume' : 'start')}
            >
              {state.status === 'RUNNING' ? <Pause size={16} /> : <Play size={16} />}
              {state.status === 'RUNNING' ? 'Pause' : state.status === 'PAUSED' ? 'Resume' : 'Play'}
            </button>
            <label className="inline-field speed-field">
              <span>Speed</span>
              <select value={state.speed} onChange={(e) => void setSpeed(Number(e.target.value))}>
                {[1, 2, 5, 10, 25, 100].map((v) => (
                  <option key={v} value={v}>
                    {v}×
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <span className={`ws-pill ${connected ? 'ws-on' : 'ws-off'}`} title={connected ? 'WebSocket live stream connected' : 'WebSocket reconnecting — REST polling still works'}>
          <Radio size={13} /> {connected ? 'LIVE' : 'SYNC'}
        </span>
        <a className="btn btn-ghost" href="/api/docs" target="_blank" rel="noreferrer">
          API Docs
        </a>
      </div>
    </header>
  );
}

function Sidebar() {
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">
          <Activity size={22} />
        </div>
        <div>
          <strong>QN AERIAL</strong>
          <span>LOGISTICS SIM</span>
        </div>
      </div>
      <nav className="nav">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}>
            <Icon size={17} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
      <div className="sidebar-footer">
        <div className="sim-mode">
          <ShieldAlert size={15} />
          <div>
            <strong>SIMULATION ONLY</strong>
            <span>Live flight disabled</span>
          </div>
        </div>
        <div className="sidebar-meta">
          <span>Airspace</span>
          <strong className="mono">UNKNOWN</strong>
        </div>
        <div className="sidebar-meta">
          <span>Build</span>
          <strong className="mono">v1.0.0</strong>
        </div>
      </div>
    </aside>
  );
}

export default function App() {
  const bootstrap = useSimStore((s) => s.bootstrap);
  const bootStatus = useSimStore((s) => s.bootStatus);
  const error = useSimStore((s) => s.error);
  const state = useSimStore((s) => s.state);

  useEffect(() => {
    if (bootStarted) return;
    bootStarted = true;
    void bootstrap();
  }, [bootstrap]);

  return (
    <div className="app-shell">
      <Sidebar />
      <div className="app-main">
        <Header />
        <SafetyBanner />
        <main className="content">
          {bootStatus === 'BOOTING' && !state ? (
            <div className="boot-screen">
              <Spinner label="Starting simulation backend and restoring the deterministic scenario…" />
            </div>
          ) : bootStatus === 'ERROR' ? (
            <div className="boot-screen boot-error">
              <h2>Backend unavailable</h2>
              <p>{error}</p>
              <p className="muted">Start the API with <code>npm run dev -w server</code> and reload. The UI never enables live flight.</p>
              <button type="button" className="btn btn-primary" onClick={() => void bootstrap()}>
                Retry connection
              </button>
            </div>
          ) : (
            <Routes>
              <Route path="/" element={<CommandCenter />} />
              <Route path="/twin" element={<DigitalTwin />} />
              <Route path="/swarm" element={<SwarmBrain />} />
              <Route path="/orders" element={<Orders />} />
              <Route path="/fleet" element={<Fleet />} />
              <Route path="/recovery" element={<Recovery />} />
              <Route path="/winch" element={<WinchParachute />} />
              <Route path="/analytics" element={<Analytics />} />
              <Route path="/scenarios" element={<ScenarioManager />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          )}
        </main>
      </div>
      <ToastViewport />
    </div>
  );
}
