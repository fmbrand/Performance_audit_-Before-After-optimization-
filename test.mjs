import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { percentile, stats, normalize, compare, loadCollection } from './perf.mjs';

const s = Array.from({ length: 100 }, (_, i) => i + 1);
assert.equal(percentile(s, 90), 90);
assert.equal(percentile(s, 99), 99);
assert.equal(percentile([5], 99), 5);
assert.deepEqual(stats([30, 10, 20]), { avg: 20, p90: 30, p95: 30, p99: 30, min: 10, max: 30 });

assert.equal(normalize('https://a.com/x/?q=1#h', 'https://a.com'), 'https://a.com/x');
assert.equal(normalize('https://b.com/x', 'https://a.com'), null);
assert.equal(normalize('https://a.com/f.pdf', 'https://a.com'), null);

const c = compare(
  [{ type: 'Page', key: '/', performance: 80, loadMs: 2000 }, { type: 'Page', key: '/old' }],
  [{ type: 'Page', key: '/', performance: 90, loadMs: 2500 }, { type: 'Page', key: '/new' }],
);
assert.equal(c[0].performance.value, 10);
assert.equal(c[0].loadMs.value, 500);
assert.match(c[0].notes, /Mixed/);
assert.match(c[1].notes, /Removed/);
assert.match(c[2].notes, /New/);

const f = path.join(os.tmpdir(), 'col.json');
fs.writeFileSync(f, JSON.stringify({
  variable: [{ key: 'base', value: 'https://api.x.com' }],
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{tok}}' }] },
  item: [{ name: 'Folder', item: [{ name: 'List', request: { method: 'get', url: { raw: '{{base}}/items' } } }] }],
}));
const { requests } = loadCollection(f, null, ['tok=abc']);
assert.deepEqual(requests[0], { name: 'Folder / List', method: 'GET', url: 'https://api.x.com/items', headers: { Authorization: 'Bearer abc' }, body: undefined });
console.log('all tests passed');
