#!/usr/bin/env node
/**
 * Headless UI smoke test for the Quy Nhon digital twin.
 *
 * Requires a running API/web server (default http://127.0.0.1:8787) and a local
 * Chrome/Edge binary. Drives the real UI through the Chrome DevTools Protocol:
 * pauses/resumes the simulation, opens an order detail modal, runs the
 * parachute analysis, verifies scenario reproducibility and loads replay data.
 *
 * It never enables live flight; the app has no such endpoint.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.UI_BASE ?? 'http://127.0.0.1:8787';
const PORT = Number(process.env.CDP_PORT ?? 9333);
const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chrome = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!chrome) {
  console.error('No Chrome/Edge binary found.');
  process.exit(2);
}

const profile = join(process.env.TEMP ?? '.', 'qn-ui-smoke-profile');
rmSync(profile, { recursive: true, force: true });
mkdirSync(profile, { recursive: true });

const child = spawn(
  chrome,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--window-size=1600,1100',
    'about:blank',
  ],
  { stdio: 'ignore', detached: false }
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForTarget() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      // Chrome is still starting.
    }
    await sleep(250);
  }
  throw new Error('Chrome DevTools endpoint did not become ready.');
}

const failures = [];
const exceptions = [];
const consoleErrors = [];
let nextId = 1;
const pending = new Map();

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => resolve(ws));
    ws.addEventListener('error', (e) => reject(new Error(`CDP socket error: ${e.message ?? 'unknown'}`)));
  });
}

function attach(ws) {
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(String(event.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
      else resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(msg.params.exceptionDetails?.exception?.description ?? JSON.stringify(msg.params));
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      consoleErrors.push(msg.params.entry.text);
    }
  });
  return {
    send(method, params = {}) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
  };
}

const cdp = (session) => {
  const send = session.send;
  const evaluate = async (expression, awaitPromise = true) => {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? 'evaluate failed');
    }
    return result.result?.value;
  };
  return { send, evaluate };
};

function assert(name, condition, detail = '') {
  if (condition) {
    console.log(`PASS  ${name}`);
    return true;
  }
  console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  failures.push(`${name}${detail ? `: ${detail}` : ''}`);
  return false;
}

async function main() {
  const wsUrl = await waitForTarget();
  const ws = await connect(wsUrl);
  const { send, evaluate } = cdp(attach(ws));

  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: `${BASE}/` });

  const waitFor = async (expression, label, timeoutMs = 20000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const ok = await evaluate(`Boolean(${expression})`).catch(() => false);
      if (ok) return true;
      await sleep(300);
    }
    throw new Error(`Timed out waiting for ${label}`);
  };

  await waitFor(`document.querySelector('.app-shell')`, 'app shell');
  await waitFor(`document.body.innerText.includes('Command Center')`, 'command center');
  await sleep(1200);

  assert(
    'Safety banner states live flight disabled',
    await evaluate(`document.body.innerText.includes('LIVE FLIGHT DISABLED') && document.body.innerText.includes('DIGITAL SIMULATION ONLY')`)
  );
  assert(
    'Airspace is rendered as unverified',
    await evaluate(`document.body.innerText.includes('UNKNOWN_UNVERIFIED') || document.body.innerText.includes('AIRSPACE: UNKNOWN')`)
  );
  assert(
    'No live-flight enable control exists',
    !(await evaluate(`/enable live flight|go live|arm aircraft/i.test(document.body.innerText)`))
  );

  const clickText = (text, selector = 'button') =>
    evaluate(`(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find((n) => (n.textContent || '').trim().toLowerCase().includes(${JSON.stringify(text.toLowerCase())}));
      if (!el) return false;
      el.click();
      return true;
    })()`);

  const nav = async (label) => {
    const ok = await evaluate(`(() => {
      const el = [...document.querySelectorAll('.nav-link')]
        .find((n) => (n.textContent || '').trim().toLowerCase().includes(${JSON.stringify(label.toLowerCase())}));
      if (!el) return false;
      el.click();
      return true;
    })()`);
    assert(`Navigate to ${label}`, ok === true);
    await sleep(1600);
  };

  // Simulation controls: pause then resume.
  assert('Pause control is available', (await clickText('pause')) === true);
  await sleep(1300);
  assert(
    'Simulation shows paused state after pause',
    await evaluate(`document.body.innerText.includes('PAUSED')`)
  );
  assert('Resume control is available', (await clickText('resume')) === true);
  await sleep(1300);

  // Speed chips.
  assert('100x speed chip exists', (await evaluate(`[...document.querySelectorAll('.chip')].some((c) => c.textContent.trim() === '100×')`)) === true);
  assert('Set 25x speed', (await evaluate(`(() => {
    const el = [...document.querySelectorAll('.chip')].find((c) => c.textContent.trim() === '25×');
    if (!el) return false; el.click(); return true;
  })()`)) === true);
  await sleep(900);

  // Order detail.
  await nav('Orders');
  await waitFor(`document.querySelectorAll('table tbody tr').length > 0`, 'orders table');
  assert('Orders table populated', (await evaluate(`document.querySelectorAll('table tbody tr').length`)) > 0);
  assert('Open first order detail', (await evaluate(`(() => {
    const row = document.querySelector('table tbody tr');
    if (!row) return false; row.click(); return true;
  })()`)) === true);
  await waitFor(`document.querySelector('.modal')`, 'order modal');
  await waitFor(`/lifecycle history/i.test(document.querySelector('.modal')?.innerText || '')`, 'order lifecycle', 15000).catch(() => false);
  assert(
    'Order detail modal contains lifecycle history',
    await evaluate(`/lifecycle history/i.test(document.querySelector('.modal')?.innerText || '')`)
  );
  if (!(await evaluate(`/lifecycle history/i.test(document.querySelector('.modal')?.innerText || '')`))) {
    console.log('MODAL DEBUG:', await evaluate(`document.querySelector('.modal')?.innerText.slice(0, 1500)`));
  }
  assert('Close order modal', (await evaluate(`(() => {
    const btn = document.querySelector('.modal .icon-btn');
    if (!btn) return false; btn.click(); return true;
  })()`)) === true);

  // Winch / parachute.
  await nav('Winch / Parachute');
  assert('Parachute analysis runs', (await clickText('run parachute analysis')) === true);
  const parachuteReady = await waitFor(
    `/descent time/i.test(document.body.innerText) || Boolean(document.querySelector('.parachute-form .warn-text'))`,
    'parachute result',
    25000
  ).catch(() => false);
  if (!parachuteReady) {
    console.log('PARACHUTE DEBUG:', await evaluate(`document.querySelector('.parachute-layout')?.innerText.slice(0, 1200)`));
  }
  assert('Parachute result reports hardware disabled', await evaluate(`document.querySelector('.parachute-result')?.innerText.includes('HARDWARE DISABLED')`));
  assert('Parachute result reports landing velocity', await evaluate(`/landing velocity/i.test(document.querySelector('.parachute-result')?.innerText || '')`));

  // Scenario reproducibility.
  await nav('Scenario / Seed');
  assert('Reproducibility check runs', (await clickText('verify reproducibility')) === true);
  await waitFor(`document.body.innerText.includes('REPRODUCIBLE') || document.body.innerText.includes('MISMATCH')`, 'reproducibility result', 30000);
  assert('Same seed produces identical checksum', await evaluate(`document.body.innerText.includes('REPRODUCIBLE')`));

  // Replay.
  assert('Replay loads', (await clickText('load replay')) === true);
  await waitFor(`document.body.innerText.includes('Jump to start')`, 'replay controls', 30000);
  assert('Replay frame slider rendered', await evaluate(`Boolean(document.querySelector('.replay-controls input[type=range]'))`));

  // 3D twin.
  await nav('3D Digital Twin');
  await waitFor(`Boolean(document.querySelector('.twin-canvas canvas'))`, '3D canvas', 30000);
  assert('3D canvas is rendered', true);
  assert('3D twin shows safety attribution', await evaluate(`document.body.innerText.includes('no obstacle-clearance data') || document.body.innerText.includes('Airspace remains UNKNOWN')`));

  // Analytics.
  await nav('Analytics');
  await waitFor(`document.body.innerText.includes('Demand by ward')`, 'analytics');
  assert('Analytics renders ward demand', await evaluate(`document.body.innerText.includes('Demand by ward')`));
  assert('Analytics exposes scenario comparison', await evaluate(`document.body.innerText.includes('Scenario comparison')`));

  console.log('');
  console.log(`Console errors captured: ${consoleErrors.length}`);
  for (const e of consoleErrors.slice(0, 10)) console.log(`  console: ${e.slice(0, 300)}`);
  console.log(`Runtime exceptions: ${exceptions.length}`);
  for (const f of exceptions.slice(0, 10)) console.log(`  exception: ${String(f).slice(0, 300)}`);

  ws.close();
  child.kill();
  await sleep(300);
  if (failures.length || consoleErrors.length || exceptions.length) {
    console.log('\nUI SMOKE: FAIL');
    process.exitCode = 1;
  } else {
    console.log('\nUI SMOKE: PASS');
  }
}

main().catch(async (error) => {
  console.error('UI SMOKE: ERROR', error);
  console.log(`Console errors captured: ${consoleErrors.length}`);
  for (const e of consoleErrors.slice(0, 10)) console.log(`  console: ${e.slice(0, 300)}`);
  child.kill();
  process.exitCode = 1;
});
