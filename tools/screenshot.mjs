import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inspectPng, tunePng } from './png.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const input = resolve(args.find((arg) => arg !== '--dry-run') ?? '/input/snapshot.json');
const out = join(root, 'out');
const captureDir = join(out, 'capture');
const chrome = 'google-chrome';
const defaultPort = 9341;
const width = 1440;
const height = 900;
// Compare watchlist and below-floor basis strategies on a common chain.
const filteredRoute = new URLSearchParams({ category: 'Basis Trading', chain: 'Ethereum', sort: 'change_7d' }).toString();

function chromeArgs(port) {
  return [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    '--disable-background-networking', '--no-first-run',
    '--user-data-dir=' + join(captureDir, 'profile'),
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + port,
    'about:blank',
  ];
}

function build() {
  execFileSync(process.execPath, ['main.ts', '--input', input], {
    cwd: root, env: { ...process.env, MAKEFUN_OUTPUT_DIR: out }, stdio: 'inherit',
  });
}

async function availablePort(preferred) {
  const probe = createServer();
  probe.listen(preferred, '127.0.0.1');
  try {
    await once(probe, 'listening');
  } catch (error) {
    if (error.code === 'EADDRINUSE' && preferred) return availablePort(0);
    throw error;
  }
  const { port } = probe.address();
  await new Promise((done, reject) => probe.close((error) => error ? reject(error) : done()));
  return port;
}

async function waitForBrowser(port, child, stopped, signal) {
  const endpoint = 'http://127.0.0.1:' + port + '/json/version';
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    if (stopped() || child.exitCode !== null || child.signalCode) {
      throw new Error('Chrome exited before its debugging endpoint was ready');
    }
    try {
      const response = await fetch(endpoint, { signal: AbortSignal.any([signal, AbortSignal.timeout(750)]) });
      if (response.ok) {
        const version = await response.json();
        if (version.webSocketDebuggerUrl) return version.webSocketDebuggerUrl;
      }
    } catch {
      // Chrome may still be starting.
    }
    await delay(100, undefined, { signal });
  }
  throw new Error('Timed out waiting for ' + endpoint);
}

async function connect(url, signal) {
  const socket = new WebSocket(url);
  const pending = new Map();
  const loaded = new Set();
  let nextId = 0;

  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Page.lifecycleEvent' && message.params.name === 'load') {
      loaded.add(message.sessionId + ':' + message.params.loaderId);
    }
    const request = pending.get(message.id);
    if (request) {
      if (message.error) request.reject(new Error(request.method + ': ' + message.error.message));
      else request.resolve(message.result);
    }
  });

  function close() {
    signal.removeEventListener('abort', close);
    socket.close();
  }

  signal.addEventListener('abort', close, { once: true });
  try {
    signal.throwIfAborted();
    await once(socket, 'open', { signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]) });
  } catch (error) {
    close();
    throw new Error('Could not connect to Chrome DevTools', { cause: error });
  }

  socket.addEventListener('close', () => {
    for (const request of pending.values()) request.reject(new Error('Chrome DevTools disconnected'));
  });

  async function send(method, params = {}, sessionId) {
    signal.throwIfAborted();
    if (socket.readyState !== WebSocket.OPEN) throw new Error('Chrome DevTools disconnected');
    const id = ++nextId;
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        pending.set(id, { method, resolve, reject });
        timer = setTimeout(() => reject(new Error(method + ' timed out')), 15_000);
        socket.send(JSON.stringify({ id, method, params, sessionId }));
      });
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  }

  return { send, close, loaded };
}

async function capturePage(cdp, hash, signal, expectedRows) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  try {
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Page.setLifecycleEventsEnabled', { enabled: true }, sessionId);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: false,
    }, sessionId);

    const page = pathToFileURL(join(out, 'dashboard/index.html'));
    page.hash = hash;
    const { loaderId, errorText } = await cdp.send('Page.navigate', { url: page.href }, sessionId);
    if (errorText || !loaderId) throw new Error('Could not navigate to ' + page.href + ': ' + (errorText ?? 'no loader'));
    const deadline = Date.now() + 15_000;
    while (!cdp.loaded.has(sessionId + ':' + loaderId)) {
      if (Date.now() >= deadline) throw new Error('Timed out loading ' + page.href);
      await delay(50, undefined, { signal });
    }
    await delay(800, undefined, { signal });

    const ready = hash === filteredRoute
      ? `document.querySelectorAll('#results tbody tr').length === ${expectedRows} &&
         document.querySelectorAll('.subset .chips a').length === 2 &&
         !!document.querySelector('th[aria-sort="descending"] [data-sort="change_7d"]')`
      : new URLSearchParams(hash).has('p')
        ? "document.querySelectorAll('.scenarios .factor').length === 3 && !!document.querySelector('.plan-summary') && !!document.querySelector('.plan .step-meta')"
        : "!!document.querySelector('.calibration-tab') && !!document.querySelector('#results tbody .range')";
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
      expression: ready,
      returnByValue: true,
    }, sessionId);
    if (exceptionDetails || result.value !== true) throw new Error('Dashboard did not render at ' + page.href);

    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }, sessionId);
    return Buffer.from(data, 'base64');
  } finally {
    // Browser shutdown in the outer finally also closes any remaining target.
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
  }
}

async function capture() {
  mkdirSync(captureDir, { recursive: true });
  build();
  const { rows } = JSON.parse(readFileSync(join(out, 'board.json')));
  const filters = new URLSearchParams(filteredRoute);
  const subset = rows.filter(row => row.category === filters.get('category') && row.chains.includes(filters.get('chain')));
  if (subset.length < 3) throw new Error('Filtered capture requires at least three matching protocols');
  const detail = rows.slice(0, 5).sort((a, b) => b.farm_steps.length - a.farm_steps.length || a.rank - b.rank)[0];
  const views = [
    ['1-board.png', ''],
    ['2-detail.png', new URLSearchParams({ p: detail.slug }).toString()],
    ['3-filtered.png', filteredRoute],
  ];
  const port = await availablePort(defaultPort);
  const browser = spawn(chrome, chromeArgs(port), { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  let stopped = false;
  const exited = new Promise((done) => browser.once('close', () => { stopped = true; done(); }));
  const controller = new AbortController();
  const interrupt = (name) => controller.abort(new Error('Capture interrupted by ' + name));
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  browser.once('error', (error) => controller.abort(error));
  let cdp;
  try {
    const { signal } = controller;
    const endpoint = await waitForBrowser(port, browser, () => stopped, signal);
    cdp = await connect(endpoint, signal);
    for (const [name, hash] of views) {
      try {
        const png = await tunePng(await capturePage(cdp, hash, signal, subset.length));
        const dimensions = inspectPng(png);
        if (dimensions.width !== width || dimensions.height !== height) {
          throw new Error('Unexpected capture dimensions: ' + dimensions.width + '×' + dimensions.height);
        }
        writeFileSync(join(captureDir, name), png);
        console.log(name + ' · ' + png.length + ' bytes · ' + (hash || 'default board'));
      } catch (error) {
        throw new Error(name + ': ' + error.message, { cause: error });
      }
    }
  } finally {
    cdp?.close();
    if (!stopped && browser.pid) {
      browser.kill('SIGTERM');
      await Promise.race([exited, delay(2_000, undefined, { ref: false })]);
      if (!stopped) browser.kill('SIGKILL');
    }
    await exited;
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  }
  controller.signal.throwIfAborted();
  for (const [name] of views) copyFileSync(join(captureDir, name), join(root, 'screenshots', name));
  build();
}

if (args.includes('--dry-run')) {
  console.log('Build command:', JSON.stringify([process.execPath, 'main.ts', '--input', input]));
  console.log('Build output:', out);
  console.log('Chrome command (port 9341 preferred, ephemeral port if occupied):', JSON.stringify([chrome, ...chromeArgs(defaultPort)]));
  console.log('Poll /json/version on loopback and connect to the CDP WebSocket.');
  console.log('Capture the default board, the longest plan in the top five and #' + filteredRoute);
  console.log('Use separate page targets at 1440×900, wait for navigation load + 800 ms, and fit each PNG to 300–350 KB.');
  console.log('Shut down Chrome, replace screenshots/{1-board,2-detail,3-filtered}.png and rebuild out/ and its dossier.');
} else {
  await capture();
}
