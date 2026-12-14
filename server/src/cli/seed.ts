/**
 * Deterministic scenario seed CLI.
 *
 * Usage:
 *   npm run seed -w server -- 20261207 500 12
 *   tsx server/src/cli/seed.ts 20261207 500 12
 *
 * Generates a scenario from the given seed, stores it in the local SQLite
 * database, and prints the stable checksum. Running this command twice with the
 * same arguments must produce the same scenario id and checksum.
 */
import { Db } from '../db.ts';
import { getGeoWorld } from '../sim/geo.ts';
import { generateScenario } from '../sim/scenario.ts';

const seed = Number(process.argv[2] ?? 20261207);
const orderCount = Number(process.argv[3] ?? 500);
const durationHours = Number(process.argv[4] ?? 12);

if (!Number.isFinite(seed) || !Number.isInteger(seed) || seed < 0) {
  console.error('seed must be a non-negative integer');
  process.exit(1);
}
if (!Number.isFinite(orderCount) || orderCount <= 0 || orderCount > 5000) {
  console.error('orderCount must be between 1 and 5000');
  process.exit(1);
}
if (!Number.isFinite(durationHours) || durationHours <= 0 || durationHours > 72) {
  console.error('durationHours must be between 1 and 72');
  process.exit(1);
}

const db = new Db();
const world = getGeoWorld();
const bundle = generateScenario({ seed, orderCount, durationHours }, world);
db.saveScenario(bundle);

console.log('scenario      ', bundle.scenarioId);
console.log('seed          ', bundle.config.seed);
console.log('orders        ', bundle.orders.length);
console.log('durationHours ', bundle.config.durationHours);
console.log('checksum      ', bundle.checksum);
console.log('generator     ', bundle.generatorVersion, '/', bundle.scenarioVersion);
console.log('warnings');
for (const w of bundle.warnings) console.log('  -', w);
console.log('');
console.log('Re-run the same command to verify the checksum is identical.');
console.log('Start it in the UI or with: POST /api/scenarios/' + bundle.scenarioId + '/start');

db.close();
