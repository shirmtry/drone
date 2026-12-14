import { generateScenario } from '../sim/scenario.ts';
import { SimulationEngine } from '../sim/engine.ts';

const seed = Number(process.argv[2] ?? 20261207);
const count = Number(process.argv[3] ?? 500);
const t0 = Date.now();
const bundle = generateScenario({ seed, orderCount: count, durationHours: 12 });
console.log('generated', bundle.orders.length, 'checksum', bundle.checksum, 'in', Date.now() - t0, 'ms');
console.log('scenario', bundle.scenarioId);
console.log('sample', bundle.orders[0]);
console.log('zones', Object.fromEntries(Object.entries(bundle.orders.reduce((acc: Record<string, number>, o) => { acc[o.deliveryZone] = (acc[o.deliveryZone] ?? 0) + 1; return acc; }, {}))));

const engine = new SimulationEngine(bundle);
engine.start();
const simStart = Date.now();
let steps = 0;
while (engine.simTimeSec < 24 * 3600 && engine.status !== 'COMPLETED') {
  engine.tick(10);
  engine.maybeComplete();
  steps += 1;
  if (steps % 360 === 0) {
    const s = engine.getState();
    console.log(
      `t=${(engine.simTimeSec / 3600).toFixed(1)}h status=${engine.status} mother=${s.mother.status} completed=${s.kpis.ordersCompleted} failed=${s.kpis.ordersFailed} pending=${s.kpis.ordersPending} active=${s.kpis.ordersActive} energy=${s.kpis.totalEnergyWh.toFixed(0)}Wh`
    );
  }
}
const s = engine.getState();
console.log('END', engine.status, 'simTime', engine.simTimeSec, 'wall', Date.now() - simStart, 'ms');
console.log('KPIS', s.kpis);
console.log('MOTHER', s.mother.status, s.mother.battery.socPct, s.mother.batchTrips);
console.log('CHILDREN', s.children.map((c) => `${c.id}:${c.status}:${c.battery.socPct}`).join(' '));
console.log('BATCHES', s.batches.map((b) => `${b.id}:${b.status}:${b.childIds.length}`).join(' '));
console.log('EVENTS', s.events.slice(-10).map((e) => `${e.type} ${e.message}`).join('\n'));
console.log('ALERTS', s.alerts.slice(-5).map((a) => `${a.code} ${a.message}`).join('\n'));
