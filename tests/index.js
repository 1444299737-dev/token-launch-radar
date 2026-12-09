import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildRadar, parseSnapshot } from '../lib/model.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const input = resolve(root, process.env.SNAPSHOT ?? '../kit/token-radar-01-kit/input/snapshot.json');
const snapshot = parseSnapshot(readFileSync(input, 'utf8'));
let temp, first, rows;

function build(output) {
  execFileSync(process.execPath, ['main.ts', '--input', input], {
    cwd: root, env: { ...process.env, MAKEFUN_OUTPUT_DIR: output }, stdio: ['ignore', 'ignore', 'inherit'],
  });
}

function filesBelow(dir) {
  return readdirSync(dir, { recursive: true }).filter(name => statSync(join(dir, name)).isFile()).sort();
}

before(() => {
  temp = mkdtempSync(join(tmpdir(), 'token-radar-'));
  first = join(temp, 'first');
  build(first);
  rows = JSON.parse(readFileSync(join(first, 'board.json'), 'utf8')).rows;
});
after(() => { if (temp) rmSync(temp, { recursive: true, force: true }); });

test('board covers the sealed watchlist with unique snapshot slugs and descending values by rank', () => {
  assert.ok(statSync(join(first, 'board.json')).size <= 8_388_608);
  assert.ok(Array.isArray(rows) && rows.length >= 100 && rows.length <= 4000);
  const slugs = new Set(rows.map(row => row.slug));
  const protocols = new Map(snapshot.protocols.map(p => [p.slug, p]));
  assert.equal(slugs.size, rows.length);
  assert.equal(new Set(snapshot.watchlist).size, 40);
  for (const slug of snapshot.watchlist) assert.ok(slugs.has(slug), slug);
  for (const [i, row] of rows.entries()) {
    assert.match(row.slug, /^\S{1,128}$/u);
    assert.ok(row.name.trim());
    assert.equal(row.name, protocols.get(row.slug)?.name, row.slug);
    assert.equal(row.rank, i + 1);
    assert.ok(Number.isSafeInteger(row.implied_value_usd) && row.implied_value_usd > 0 && row.implied_value_usd <= 1e14, row.slug);
    if (i) assert.ok(rows[i - 1].implied_value_usd >= row.implied_value_usd, row.slug);
  }
  assert.ok(rows[0].implied_value_usd > rows.at(-1).implied_value_usd);
});

test('each farm plan has 3–12 costed, timed steps of 20–600 characters', () => {
  for (const { slug, farm_steps } of rows) {
    assert.ok(Array.isArray(farm_steps) && farm_steps.length >= 3 && farm_steps.length <= 12, slug);
    for (const step of farm_steps) {
      assert.equal(typeof step, 'string', slug);
      assert.ok(step.trim().length >= 20 && step.trim().length <= 600, slug);
      assert.match(step, / Cost: .+\. Time: .+\.$/, slug);
    }
  }
});

test('FDV bands are ordered and respect the largest traded category cap / TVL', () => {
  const maxima = new Map();
  for (const p of snapshot.protocols.filter(p => p.mcap_usd > 0 && p.tvl_usd > 0)) {
    maxima.set(p.category, Math.max(maxima.get(p.category) ?? 0, p.mcap_usd / p.tvl_usd));
  }
  for (const { slug, category, tvl_usd, implied_value_low_usd: low, implied_value_usd: base, implied_value_high_usd: high } of rows) {
    assert.ok([low, base, high].every(Number.isSafeInteger), slug);
    assert.ok(0 < low && low <= base && base <= high, slug);
    if (maxima.has(category)) assert.ok(high <= Math.max(1, Math.round(tvl_usd * maxima.get(category))), slug);
  }
});

test('permuting protocol identities preserves selected valuations', () => {
  const protocols = snapshot.protocols;
  const renamedSlugs = new Map();
  const renamed = protocols.map((p, i) => {
    const { name, slug } = protocols[(i + 1) % protocols.length];
    renamedSlugs.set(p.slug, slug);
    return { ...p, name, slug };
  });
  const { board } = buildRadar({ ...snapshot, protocols: renamed, watchlist: snapshot.watchlist.map(slug => renamedSlugs.get(slug)) });
  const bands = row => [row.implied_value_low_usd, row.implied_value_usd, row.implied_value_high_usd];
  const bySlug = new Map(board.map(row => [row.slug, row]));
  assert.equal(board.length, rows.length);
  for (const row of rows) {
    const match = bySlug.get(renamedSlugs.get(row.slug));
    assert.ok(match, row.slug);
    assert.deepEqual(bands(match), bands(row), row.slug);
  }
});

test('two clean CLI builds produce byte-identical deliverables', () => {
  const second = join(temp, 'second');
  build(second);
  const files = filesBelow(first);
  assert.deepEqual(filesBelow(second), files);
  for (const name of files) {
    assert.ok(readFileSync(join(first, name)).equals(readFileSync(join(second, name))), name);
  }
});

test('offline dashboard source fits the byte budget and contains no remote URLs', () => {
  const dir = join(root, 'dashboard');
  let bytes = 0;
  for (const name of filesBelow(dir)) {
    const source = readFileSync(join(dir, name));
    bytes += source.length;
    if (/\.(?:html?|css|[cm]?js)$/i.test(name)) assert.doesNotMatch(source.toString(), /https?:\/\//i, name);
  }
  assert.ok(bytes < 58_000, bytes + ' dashboard bytes');
});
