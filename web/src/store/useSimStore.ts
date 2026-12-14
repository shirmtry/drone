import { create } from 'zustand';
import type { ScenarioConfig, SimState } from '@qn/shared';
import { api, type IncidentType, type ScenarioRow } from '../lib/api';

type ToastKind = 'info' | 'success' | 'warning' | 'error';

interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
}

interface SimStore {
  state: SimState | null;
  scenarios: ScenarioRow[];
  activeId: string | null;
  bootStatus: 'BOOTING' | 'READY' | 'ERROR';
  error: string | null;
  connected: boolean;
  busy: boolean;
  toast: Toast | null;
  bootstrapping: boolean;
  bootstrap: () => Promise<void>;
  refreshScenarios: () => Promise<void>;
  activate: (id: string) => Promise<void>;
  run: (action: 'start' | 'pause' | 'resume' | 'stop' | 'reset') => Promise<void>;
  restart: () => Promise<void>;
  step: (seconds?: number) => Promise<void>;
  setSpeed: (speed: number) => Promise<void>;
  saveSnapshot: () => Promise<void>;
  loadSnapshot: () => Promise<void>;
  createScenario: (config: Partial<ScenarioConfig> & { seed: number }) => Promise<{ id: string; checksum: string; orderCount: number } | null>;
  injectIncident: (type: IncidentType, targetId: string | null, durationSec: number) => Promise<void>;
  setHubAvailability: (hubId: string, available: boolean) => Promise<void>;
  setWeather: (profile: ScenarioConfig['weatherProfile'], windSpeedMps: number) => Promise<void>;
  forceBattery: (droneId: string, socPct: number) => Promise<void>;
  notify: (message: string, kind?: ToastKind) => void;
  clearToast: () => void;
}

let socket: WebSocket | null = null;
let socketScenario: string | null = null;
let reconnectTimer: number | null = null;
let toastTimer: number | null = null;
let toastCounter = 0;
const STORAGE_KEY = 'qn.activeScenarioId';

function closeSocket(): void {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  socketScenario = null;
  if (socket) {
    socket.onclose = null;
    socket.onerror = null;
    socket.close();
    socket = null;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const useSimStore = create<SimStore>((set, get) => {
  const openSocket = (scenarioId: string) => {
    closeSocket();
    socketScenario = scenarioId;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws?scenarioId=${encodeURIComponent(scenarioId)}`);
    socket = ws;
    ws.onopen = () => {
      if (socketScenario === scenarioId) set({ connected: true });
    };
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as { type?: string; data?: SimState };
        if ((msg.type === 'state' || msg.type === 'hello') && msg.data) {
          if (get().activeId === msg.data.scenarioId) set({ state: msg.data, connected: true });
        }
      } catch {
        // Ignore malformed frames; REST remains authoritative.
      }
    };
    ws.onerror = () => {
      if (socketScenario === scenarioId) set({ connected: false });
    };
    ws.onclose = () => {
      if (socketScenario !== scenarioId) return;
      set({ connected: false });
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      reconnectTimer = window.setTimeout(() => {
        if (get().activeId === scenarioId && get().bootStatus !== 'ERROR') openSocket(scenarioId);
      }, 2500);
    };
  };

  return {
    state: null,
    scenarios: [],
    activeId: null,
    bootStatus: 'BOOTING',
    error: null,
    connected: false,
    busy: false,
    toast: null,
    bootstrapping: false,

    notify: (message, kind = 'info') => {
      toastCounter += 1;
      set({ toast: { id: toastCounter, kind, message } });
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => set({ toast: null }), 5000);
    },

    clearToast: () => set({ toast: null }),

    refreshScenarios: async () => {
      const list = await api.listScenarios();
      set({ scenarios: list.scenarios });
      const stored = window.localStorage.getItem(STORAGE_KEY);
      const active = get().activeId;
      if (!active && list.scenarios.length) {
        const candidate =
          (stored && list.scenarios.find((s) => s.id === stored)?.id) ??
          list.activeScenarioId ??
          list.scenarios[0].id;
        set({ activeId: candidate });
      }
    },

    bootstrap: async () => {
      if (get().bootstrapping) return;
      set({ bootstrapping: true, bootStatus: 'BOOTING', error: null });
      try {
        const list = await api.listScenarios();
        set({ scenarios: list.scenarios });
        const stored = window.localStorage.getItem(STORAGE_KEY);
        let id =
          (stored && list.scenarios.find((s) => s.id === stored)?.id) ??
          list.activeScenarioId ??
          list.scenarios[0]?.id ??
          null;
        if (!id) {
          get().notify('No scenario found. Generating the deterministic demo scenario (seed 20261207, 500 orders).', 'info');
          const created = await api.createScenario({ seed: 20261207, orderCount: 500, durationHours: 12 });
          id = created.scenario.id;
          const refreshed = await api.listScenarios();
          set({ scenarios: refreshed.scenarios });
        }
        await get().activate(id);
        set({ bootStatus: 'READY' });
      } catch (error) {
        set({ bootStatus: 'ERROR', error: errorMessage(error) });
      } finally {
        set({ bootstrapping: false });
      }
    },

    activate: async (id) => {
      try {
        const state = await api.getState(id);
        window.localStorage.setItem(STORAGE_KEY, id);
        set({ activeId: id, state, error: null });
        openSocket(id);
        void get().refreshScenarios();
      } catch (error) {
        set({ error: errorMessage(error) });
        get().notify(`Could not activate scenario: ${errorMessage(error)}`, 'error');
      }
    },

    run: async (action) => {
      const id = get().activeId;
      if (!id) return;
      set({ busy: true });
      try {
        const result = await api[action](id);
        set({ state: result.state, error: null });
        void get().refreshScenarios();
      } catch (error) {
        get().notify(errorMessage(error), 'error');
      } finally {
        set({ busy: false });
      }
    },

    restart: async () => {
      const id = get().activeId;
      if (!id) return;
      set({ busy: true });
      try {
        const reset = await api.reset(id);
        set({ state: reset.state });
        const started = await api.start(id);
        set({ state: started.state });
        get().notify('Scenario reset to its deterministic initial state and restarted.', 'success');
        void get().refreshScenarios();
      } catch (error) {
        get().notify(errorMessage(error), 'error');
      } finally {
        set({ busy: false });
      }
    },

    step: async (seconds = 60) => {
      const id = get().activeId;
      if (!id) return;
      set({ busy: true });
      try {
        const result = await api.step(id, seconds);
        set({ state: result.state });
      } catch (error) {
        get().notify(errorMessage(error), 'error');
      } finally {
        set({ busy: false });
      }
    },

    setSpeed: async (speed) => {
      const id = get().activeId;
      if (!id) return;
      try {
        const result = await api.setSpeed(id, speed);
        set({ state: result.state });
      } catch (error) {
        get().notify(errorMessage(error), 'error');
      }
    },

    saveSnapshot: async () => {
      const id = get().activeId;
      if (!id) return;
      try {
        const result = await api.saveSnapshot(id);
        get().notify(`Snapshot saved at ${result.simTimeSec.toFixed(0)} simulated seconds.`, 'success');
      } catch (error) {
        get().notify(errorMessage(error), 'error');
      }
    },

    loadSnapshot: async () => {
      const id = get().activeId;
      if (!id) return;
      try {
        const result = await api.loadSnapshot(id);
        set({ state: result.state });
        get().notify(`Snapshot restored to ${result.restoredSimTimeSec.toFixed(0)} simulated seconds.`, 'success');
      } catch (error) {
        get().notify(errorMessage(error), 'error');
      }
    },

    createScenario: async (config) => {
      set({ busy: true });
      try {
        const result = await api.createScenario(config);
        const refreshed = await api.listScenarios();
        set({ scenarios: refreshed.scenarios });
        await get().activate(result.scenario.id);
        get().notify(`Scenario ${result.scenario.id} generated. Checksum ${result.checksum.slice(0, 12)}…`, 'success');
        return {
          id: result.scenario.id,
          checksum: result.checksum,
          orderCount: result.scenario.orderCount,
        };
      } catch (error) {
        get().notify(errorMessage(error), 'error');
        return null;
      } finally {
        set({ busy: false });
      }
    },

    injectIncident: async (type, targetId, durationSec) => {
      const id = get().activeId;
      if (!id) return;
      try {
        const result = await api.injectIncident(id, { type, targetId, durationSec });
        set({ state: result.state });
        get().notify(`Injected ${type.replace(/_/g, ' ').toLowerCase()} incident.`, 'warning');
      } catch (error) {
        get().notify(errorMessage(error), 'error');
      }
    },

    setHubAvailability: async (hubId, available) => {
      const id = get().activeId;
      if (!id) return;
      try {
        const result = await api.setHubAvailability(id, hubId, available);
        set({ state: result.state });
        get().notify(`${hubId} ${available ? 'returned to service' : 'marked unavailable'} in simulation.`, available ? 'success' : 'warning');
      } catch (error) {
        get().notify(errorMessage(error), 'error');
      }
    },

    setWeather: async (profile, windSpeedMps) => {
      const id = get().activeId;
      if (!id) return;
      try {
        const result = await api.setWeather(id, profile, windSpeedMps);
        set({ state: result.state });
        get().notify(`Weather set to ${profile} (${windSpeedMps} m/s wind) in simulation.`, 'info');
      } catch (error) {
        get().notify(errorMessage(error), 'error');
      }
    },

    forceBattery: async (droneId, socPct) => {
      const id = get().activeId;
      if (!id) return;
      try {
        const result = await api.forceBattery(id, droneId, socPct);
        set({ state: result.state });
        get().notify(`${droneId} state of charge forced to ${socPct}% for simulation testing.`, 'warning');
      } catch (error) {
        get().notify(errorMessage(error), 'error');
      }
    },
  };
});
