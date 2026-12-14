import { generateScenario } from '../sim/scenario.ts';
import { SimulationEngine } from '../sim/engine.ts';
import { getGeoWorld } from '../sim/geo.ts';

const world = getGeoWorld();
const bundle = generateScenario({ seed: 20261207, orderCount: 120, durationHours: 12, startTime: '2026-12-07T08:00:00+07:00' }, world);
const engine = new SimulationEngine(bundle, world);
engine.start();
let elapsed = 0;
while (elapsed < 1800 && !engine.getState().children.some((c) => c.status === 'DEPLOYED')) {
  engine.tick(10);
  elapsed += 10;
}
const child = engine.getState().children.find((c) => c.status === 'DEPLOYED')!;
const order = engine.getOrders().find((o) => o.status === 'READY_FOR_ASSIGNMENT' && !o.assignedDroneId)!;
console.log('before', child.id, child.status, child.battery.socPct, child.position);
console.log('assign', engine.assignForTest(child.id, order.orderId));
engine.forceBattery(child.id, 20);
console.log('after force', engine.getChild(child.id));
console.log('options', engine.recoveryOptionsForTest(child.id));
for (let i = 0; i < 8; i++) {
  engine.tick(1);
  const c = engine.getChild(child.id)!;
  console.log(`t+${i + 1}`, c.status, c.battery.socPct, c.battery.remainingWh, c.currentHubId, c.lastEvent);
}
console.log('alerts', engine.getState().alerts.map((a) => `${a.code}:${a.message}`));
console.log('hubs', engine.getState().hubs.map((h) => `${h.id}:${h.available}:${h.occupied}/${h.capacity}`));
