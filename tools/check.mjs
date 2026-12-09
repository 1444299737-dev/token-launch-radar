import assert from 'node:assert/strict';
import { lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { buildDossier, PLAIN_NAME } from '../vendor/makefun-board.ts';
import { inspectPng } from './png.mjs';
import { parseSnapshot } from '../lib/model.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const [snapshotPath, outputPath] = args.filter((arg) => arg !== '--require-captures');
const input = resolve(snapshotPath ?? '/input/snapshot.json');
const out = resolve(outputPath ?? join(root, 'out'));
const snapshot = parseSnapshot(readFileSync(input, 'utf8'));
const protocols = new Map(snapshot.protocols.map((row) => [row.slug, row]));
const boardPath = join(out, 'board.json');
const { rows } = JSON.parse(readFileSync(boardPath, 'utf8'));
const dossierPath = join(out, 'dossier.json');
const dashboardDir = join(out, 'dashboard');
const screenshotDir = join(out, 'screenshots');
let failures = 0;

function check(name, callback) {
  try {
    console.log('PASS ' + name + ' · ' + callback());
  } catch (error) {
    console.error('FAIL ' + name + ' · ' + error.message);
    failures++;
  }
}

function plainFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    const info = lstatSync(path);
    assert(PLAIN_NAME.test(name), path + ' has an invalid name');
    if (info.isDirectory()) return plainFiles(path);
    assert(info.isFile(), path + ' is not a regular file');
    return [path];
  });
}

check('dashboard_files', () => {
  const files = plainFiles(dashboardDir);
  assert(files.length <= 400 && files.includes(join(dashboardDir, 'index.html')));
  const bytes = files.reduce((sum, path) => sum + statSync(path).size, 0);
  assert(bytes <= 4_194_304 && files.some((p) => p.endsWith('.js')) && files.some((p) => p.endsWith('.css')));
  for (const path of files) {
    const source = readFileSync(path, 'utf8');
    // This entry uses no source URLs, so use a stricter check than the published gate.
    assert(!/https?:\/\//i.test(source), path + ' contains a remote URL');
  }
  assert(bytes < 55_000);
  return files.length + ' files, ' + bytes + ' bytes';
});

check('board_rows', () => {
  assert(rows.length >= 100 && rows.length <= 4000 && statSync(boardPath).size <= 8_388_608);
  assert.equal(new Set(rows.map((row) => row.slug)).size, rows.length);
  const watch = new Set(snapshot.watchlist);
  for (const row of rows) {
    assert(/^[^\s]{1,128}$/u.test(row.slug) && row.name.trim());
    const p = protocols.get(row.slug);
    assert(p && p.name === row.name && p.mcap_usd === null && p.gecko_id === null && p.symbol === null);
    assert(watch.has(row.slug) || p.tvl_usd < snapshot.floor_usd);
    assert.equal(row.watchlist, watch.has(row.slug));
  }
  return rows.length + ' unique snapshot slugs';
});

check('sorted_by_value', () => {
  assert(new Set(rows.map((row) => row.implied_value_usd)).size > 1);
  for (const [index, row] of rows.entries()) {
    assert.equal(row.rank, index + 1);
    assert(Number.isSafeInteger(row.implied_value_usd) && row.implied_value_usd > 0 && row.implied_value_usd <= 1e14);
    if (index) assert(rows[index - 1].implied_value_usd >= row.implied_value_usd);
  }
  return 'contiguous ranks and descending whole-dollar valuations';
});

check('coverage', () => {
  const included = new Set(rows.map((row) => row.slug));
  for (const slug of snapshot.watchlist) assert(included.has(slug), slug + ' is missing');
  return snapshot.watchlist.length + '/' + snapshot.watchlist.length + ' watchlist slugs';
});

check('farm_steps', () => {
  for (const row of rows) {
    assert(row.farm_steps.length >= 4 && row.farm_steps.length <= 8, row.slug);
    for (const step of row.farm_steps) {
      assert(typeof step === 'string' && step.trim().length >= 20 && step.trim().length <= 600, row.slug);
      assert(step.includes(' Cost: ') && step.includes(' Time: '), row.slug);
    }
  }
  return 'all plans include cost and time on every step';
});

const screenshotNames = readdirSync(screenshotDir).filter((name) => !name.startsWith('.')).sort();
check('screenshots', () => {
  assert.deepEqual(screenshotNames, ['1-board.png', '2-detail.png', '3-filtered.png']);
  const paths = screenshotNames.map((name) => join(screenshotDir, name));
  for (const path of paths) {
    const info = lstatSync(path);
    assert(PLAIN_NAME.test(path.split('/').at(-1)) && info.isFile() && info.size <= 524_288, path);
  }
  const dimensions = paths.map((path) => {
    const { width, height } = inspectPng(readFileSync(path));
    assert(width === 1440 && height === 900, path);
    return width + '×' + height;
  });
  return paths.length + ' complete PNGs within the official cap (' + dimensions.join(', ') + ')';
});

check('dossier_matches', () => {
  const dossier = readFileSync(dossierPath);
  assert(dossier.length <= 1_572_864);
  const expected = buildDossier(out, { text_max_bytes: 65_536 });
  assert(dossier.equals(Buffer.from(expected)));
  const { text } = JSON.parse(dossier);
  assert(!text.includes('[Cut at '));
  return dossier.length + ' bytes, all dashboard source included';
});

check('dashboard_data', () => {
  const window = {};
  for (const path of [join(dirname(dashboardDir), 'data.js'), join(dashboardDir, 'model.js'), join(dashboardDir, 'plans.js')]) {
    runInNewContext(readFileSync(path, 'utf8'), { window }, { filename: path });
  }
  const { RADAR: radar, RadarModel: model, RadarPlans: plans } = window;
  assert(radar && model && plans);
  assert.equal(JSON.stringify(radar.rows), JSON.stringify(rows));
  assert.equal(radar.live.length, snapshot.protocols.filter(model.eligiblePeer).length);
  assert.equal(JSON.stringify(radar.calibration), JSON.stringify(model.calibrate(snapshot.protocols)));
  // A single extreme comparable must not dominate a category. No peers means
  // an exact global fallback. Check both without relying on protocol names.
  const sample = [1, 1, 1, 400].map((mcap_usd, i) => ({ mcap_usd, tvl_usd: 1, category: i < 3 ? 'A' : 'B' }));
  const calibration = model.calibrate(sample);
  const candidate = { category: 'B', tvl_usd: 1_000_000, change_7d: null, chains: [] };
  const sparse = model.estimate(candidate, null, calibration);
  assert(sparse.peers.weight > 0 && sparse.peers.weight <= 1 / 9);
  assert(sparse.multiple > calibration.global && sparse.multiple < 2 * calibration.global);
  const unseen = model.estimate({ ...candidate, category: 'C' }, null, calibration);
  assert.equal(unseen.multiple, calibration.global);
  assert.equal(unseen.lowMultiple, 1);
  assert.equal(unseen.highMultiple, 100.75); // Interpolated Q3 of [1, 1, 1, 400].
  assert(sparse.high > sparse.value && sparse.highMultiple < 400);
  const collapsed = model.calibrate(sample.slice(0, 3));
  const flat = model.estimate(candidate, null, collapsed);
  assert(flat.low === flat.value && flat.value === flat.high);
  for (const row of rows) {
    const { low, value, high } = model.estimate(row, row.age_days, radar.calibration);
    assert.deepEqual([low, value, high], [row.implied_value_low_usd, row.implied_value_usd, row.implied_value_high_usd], row.slug);
    assert(Number.isSafeInteger(low) && Number.isSafeInteger(high) && low > 0 && low <= value && value <= high, row.slug);
    const plan = plans.farmPlan(row, row.age_days);
    assert.equal(plan.summary, row.farm_summary, row.slug);
    assert.equal(JSON.stringify(plan.steps.map(plans.stepText)), JSON.stringify(row.farm_steps), row.slug);
  }
  return 'browser and board agree on every FDV band, plan summary and farm step';
});

const sizes = screenshotNames.map((name) => statSync(join(screenshotDir, name)).size);
const sizeReport = sizes.join(', ') + ' bytes';
const deliveryReady = sizes.every((size) => size >= 300_000 && size <= 350_000);
if (deliveryReady || args.includes('--require-captures')) {
  check('screenshot_delivery', () => {
    assert(deliveryReady, '300–350 KB target unmet (' + sizeReport + '). Run tools/screenshot.mjs.');
    return sizeReport;
  });
} else {
  console.log('PENDING screenshot_delivery · 300–350 KB target unmet (' + sizeReport + '). Run tools/screenshot.mjs.');
}

process.exitCode = failures ? 1 : 0;
