#!/usr/bin/env node
// Website + API performance audit -> Excel (Before / After / Comparison).
// Usage: see README.md
import { parseArgs } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import lighthouse from 'lighthouse';
import desktopConfig from 'lighthouse/core/config/desktop-config.js';
import * as chromeLauncher from 'chrome-launcher';
import ExcelJS from 'exceljs';

const SKIP_EXT = /\.(pdf|jpe?g|png|gif|svg|webp|ico|zip|rar|mp4|mp3|css|js|json|xml|txt|docx?|xlsx?|csv)$/i;
const round = (v, dp = 0) => (v == null || Number.isNaN(v) ? null : Number(v.toFixed(dp)));

// better: which direction is an improvement (used on the Comparison sheet)
const COLS = [
  { key: 'url', group: 'Endpoint / Page URL', width: 60 },
  { key: 'name', group: 'Name', width: 28 },
  { key: 'type', group: 'Type', width: 7 },
  { key: 'performance', group: 'Lighthouse Report', sub: 'Performance', better: 'high' },
  { key: 'accessibility', group: 'Lighthouse Report', sub: 'Accessibility', better: 'high' },
  { key: 'bestPractices', group: 'Lighthouse Report', sub: 'Best Practices', better: 'high' },
  { key: 'seo', group: 'Lighthouse Report', sub: 'SEO', better: 'high' },
  { key: 'loadMs', group: 'Page Load Time (ms)', better: 'low' },
  { key: 'sizeKB', group: 'Page Size (KB)', better: 'low' },
  { key: 'requests', group: 'Requests', better: 'low' },
  { key: 'fcp', group: 'Web Vitals', sub: 'FCP (ms)', better: 'low' },
  { key: 'lcp', group: 'Web Vitals', sub: 'LCP (ms)', better: 'low' },
  { key: 'tbt', group: 'Web Vitals', sub: 'TBT (ms)', better: 'low' },
  { key: 'cls', group: 'Web Vitals', sub: 'CLS', better: 'low', dp: 3 },
  { key: 'avg', group: 'API Response Time (ms)', sub: 'Average', better: 'low' },
  { key: 'p90', group: 'API Response Time (ms)', sub: 'P90', better: 'low' },
  { key: 'p95', group: 'API Response Time (ms)', sub: 'P95', better: 'low' },
  { key: 'p99', group: 'API Response Time (ms)', sub: 'P99', better: 'low' },
  { key: 'min', group: 'API Response Time (ms)', sub: 'Min', better: 'low' },
  { key: 'max', group: 'API Response Time (ms)', sub: 'Max', better: 'low' },
  { key: 'successPct', group: 'API Success %', better: 'high' },
  { key: 'notes', group: 'Notes / Verdict', width: 40 },
];

// ---------- stats ----------
export function percentile(sorted, p) { // nearest-rank method
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length))) - 1];
}

export function stats(times) {
  const s = [...times].sort((a, b) => a - b);
  if (!s.length) return {};
  return {
    avg: round(s.reduce((a, b) => a + b, 0) / s.length),
    p90: round(percentile(s, 90)), p95: round(percentile(s, 95)), p99: round(percentile(s, 99)),
    min: round(s[0]), max: round(s.at(-1)),
  };
}

// ---------- website (Lighthouse, crawls the rendered DOM so SPAs work) ----------
export function normalize(href, origin) {
  try {
    const u = new URL(href);
    if (u.origin !== origin || SKIP_EXT.test(u.pathname)) return null;
    // shortcut: query strings and #hash are dropped so ?page=2 / filters don't explode the crawl; use --urls to test them
    return u.origin + (u.pathname.replace(/\/+$/, '') || '/');
  } catch { return null; }
}

async function auditPages({ base, urls, maxPages, mobile }) {
  const origin = new URL(base ?? urls[0]).origin;
  const queue = urls ?? [normalize(base, origin)];
  const seen = new Set(queue);
  const chrome = await chromeLauncher.launch({ chromeFlags: ['--headless=new', '--no-sandbox'] });
  const rows = [];
  try {
    while (queue.length && rows.length < maxPages) {
      const url = queue.shift();
      console.log(`[page ${rows.length + 1}/${Math.min(maxPages, rows.length + queue.length + 1)}] ${url}`);
      const row = { type: 'Page', url, name: new URL(url).pathname, key: new URL(url).pathname + new URL(url).search };
      try {
        const { lhr, artifacts } = await lighthouse(url, { port: chrome.port, output: 'json', logLevel: 'error' }, mobile ? undefined : desktopConfig);
        const c = lhr.categories, a = lhr.audits;
        const score = (k) => (c[k]?.score == null ? null : Math.round(c[k].score * 100));
        Object.assign(row, {
          performance: score('performance'), accessibility: score('accessibility'),
          bestPractices: score('best-practices'), seo: score('seo'),
          loadMs: round(a.metrics?.details?.items?.[0]?.observedLoad), // real (unthrottled) load event
          sizeKB: round(a['total-byte-weight']?.numericValue / 1024),
          requests: a['network-requests']?.details?.items?.length ?? null,
          fcp: round(a['first-contentful-paint']?.numericValue),
          lcp: round(a['largest-contentful-paint']?.numericValue),
          tbt: round(a['total-blocking-time']?.numericValue),
          cls: round(a['cumulative-layout-shift']?.numericValue, 3),
          notes: lhr.runtimeError?.message ?? '',
        });
        if (!urls) for (const { href } of artifacts?.AnchorElements ?? []) {
          const n = normalize(href, origin);
          if (n && !seen.has(n)) { seen.add(n); queue.push(n); }
        }
      } catch (e) { row.notes = `ERROR: ${e.message}`; }
      rows.push(row);
    }
  } finally {
    try { await chrome.kill(); } catch { /* Windows temp-dir cleanup can fail harmlessly */ }
  }
  return rows;
}

// ---------- API (Postman collection v2.x) ----------
export function loadCollection(file, envFile, cliVars = []) {
  const col = JSON.parse(fs.readFileSync(file, 'utf8'));
  const vars = {};
  for (const v of col.variable ?? []) vars[v.key] = v.value;
  if (envFile) for (const v of JSON.parse(fs.readFileSync(envFile, 'utf8')).values ?? []) if (v.enabled !== false) vars[v.key] = v.value;
  for (const kv of cliVars) { const i = kv.indexOf('='); vars[kv.slice(0, i)] = kv.slice(i + 1); }
  const sub = (s) => (typeof s === 'string' ? s.replace(/{{\s*([\w.-]+)\s*}}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);

  const out = [];
  const walk = (items, auth, prefix) => {
    for (const it of items) {
      if (it.item) { walk(it.item, it.auth ?? auth, `${prefix}${it.name} / `); continue; }
      if (!it.request) continue;
      const r = typeof it.request === 'string' ? { url: it.request, method: 'GET' } : it.request;
      const a = r.auth ?? auth;
      const headers = {};
      for (const h of r.header ?? []) if (!h.disabled) headers[h.key] = sub(h.value);
      // shortcut: only bearer auth is applied automatically; other auth types -> add the header in the collection
      if (a?.type === 'bearer') {
        const t = a.bearer?.find((x) => x.key === 'token')?.value;
        if (t) headers.Authorization = `Bearer ${sub(t)}`;
      }
      let body;
      const b = r.body;
      if (b?.mode === 'raw' && b.raw) {
        body = sub(b.raw);
        if (b.options?.raw?.language === 'json' && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
      } else if (b?.mode === 'urlencoded') {
        body = new URLSearchParams((b.urlencoded ?? []).filter((p) => !p.disabled).map((p) => [p.key, sub(p.value ?? '')]));
      } else if (b?.mode === 'formdata') { // shortcut: file fields are skipped
        body = new FormData();
        for (const p of b.formdata ?? []) if (!p.disabled && p.type !== 'file') body.append(p.key, sub(p.value ?? ''));
      }
      const method = (r.method ?? 'GET').toUpperCase();
      out.push({ name: prefix + it.name, method, url: sub(typeof r.url === 'string' ? r.url : r.url?.raw), headers, body });
    }
  };
  walk(col.item ?? [], col.auth, '');
  return { name: col.info?.name, requests: out };
}

async function auditApis(requests, runs) {
  const rows = [];
  for (const [i, req] of requests.entries()) {
    console.log(`[api ${i + 1}/${requests.length}] ${req.method} ${req.url}`);
    const times = []; let ok = 0; const errors = new Set();
    for (let n = 0; n < runs; n++) {
      const t0 = performance.now();
      try {
        const res = await fetch(req.url, {
          method: req.method, headers: req.headers,
          body: ['GET', 'HEAD'].includes(req.method) ? undefined : req.body,
          signal: AbortSignal.timeout(30000),
        });
        await res.arrayBuffer(); // time includes full body download
        times.push(performance.now() - t0);
        if (res.ok) ok++; else errors.add(`HTTP ${res.status}`);
      } catch (e) { errors.add(e.cause?.code ?? e.message); }
    }
    rows.push({
      type: 'API', key: `${req.method} ${req.name}`, name: req.name, url: `${req.method} ${req.url}`,
      ...stats(times), successPct: round((ok / runs) * 100, 1),
      notes: [`${runs} runs`, ...errors].join('; '),
    });
  }
  return rows;
}

// ---------- Excel ----------
const HEAD_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
const GOOD = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC6EFCE' } };
const BAD = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC7CE' } };
const BORDER = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };

function addSheet(wb, title, rows, meta) {
  const ws = wb.addWorksheet(title, { views: [{ state: 'frozen', xSplit: 1, ySplit: 2 }] });
  COLS.forEach((c, i) => {
    ws.getCell(1, i + 1).value = c.group;
    if (c.sub) ws.getCell(2, i + 1).value = c.sub;
    ws.getColumn(i + 1).width = c.width ?? 13;
  });
  for (let i = 0; i < COLS.length;) {
    let j = i;
    if (!COLS[i].sub) ws.mergeCells(1, i + 1, 2, i + 1);
    else { while (COLS[j + 1]?.group === COLS[i].group) j++; if (j > i) ws.mergeCells(1, i + 1, 1, j + 1); }
    i = j + 1;
  }
  for (const r of [1, 2]) ws.getRow(r).eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; cell.fill = HEAD_FILL; cell.border = BORDER;
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });
  for (const r of rows) {
    const row = ws.addRow(COLS.map((c) => r[c.key]?.value ?? r[c.key] ?? null));
    COLS.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      cell.border = BORDER;
      if (r[c.key]?.fill) cell.fill = r[c.key].fill;
      if (r[c.key]?.note) cell.note = r[c.key].note;
    });
  }
  if (meta) { ws.addRow([]); ws.addRow([meta]).font = { italic: true, color: { argb: 'FF666666' } }; }
}

export function compare(before, after) {
  const k = (r) => `${r.type}|${r.key}`;
  const bMap = new Map(before.map((r) => [k(r), r]));
  const aMap = new Map(after.map((r) => [k(r), r]));
  const out = [];
  for (const key of new Set([...bMap.keys(), ...aMap.keys()])) {
    const b = bMap.get(key), a = aMap.get(key), base = a ?? b;
    const row = { url: base.url, name: base.name, type: base.type };
    if (!b || !a) { row.notes = b ? 'Removed (only in Before)' : 'New (only in After)'; out.push(row); continue; }
    let up = 0, down = 0;
    for (const c of COLS.filter((c) => c.better)) {
      if (typeof b[c.key] !== 'number' || typeof a[c.key] !== 'number') continue;
      const d = round(a[c.key] - b[c.key], c.dp ?? 0);
      const improved = c.better === 'high' ? d > 0 : d < 0;
      const pct = b[c.key] ? ` (${d > 0 ? '+' : ''}${round((d / b[c.key]) * 100, 1)}%)` : '';
      row[c.key] = { value: d, fill: d === 0 ? undefined : improved ? GOOD : BAD, note: `Before: ${b[c.key]}\nAfter: ${a[c.key]}${pct}` };
      if (d !== 0) improved ? up++ : down++;
    }
    row.notes = up && down ? `Mixed (${up} better, ${down} worse)` : up ? `Improved (${up})` : down ? `Regressed (${down})` : 'No change';
    out.push(row);
  }
  return out;
}

async function writeReport(dir) {
  const load = (p) => (fs.existsSync(path.join(dir, `${p}.json`)) ? JSON.parse(fs.readFileSync(path.join(dir, `${p}.json`), 'utf8')) : null);
  const before = load('before'), after = load('after');
  const wb = new ExcelJS.Workbook();
  const info = (r) => r && `Target: ${r.target} | Run at: ${r.date} | Device: ${r.device} | API runs/endpoint: ${r.apiRuns}`;
  addSheet(wb, 'Before Optimization', before?.rows ?? [], info(before));
  addSheet(wb, 'After Optimization', after?.rows ?? [], info(after));
  addSheet(wb, 'Comparison Result', before && after ? compare(before.rows, after.rows) : [],
    'Each cell = After − Before. Green = improved, Red = regressed. Hover a cell to see Before/After values and % change.');
  const file = path.join(dir, 'report.xlsx');
  await wb.xlsx.writeFile(file);
  return file;
}

// ---------- CLI ----------
async function main() {
  const { values: o } = parseArgs({
    options: {
      phase: { type: 'string' }, url: { type: 'string' }, urls: { type: 'string' },
      collection: { type: 'string' }, env: { type: 'string' }, var: { type: 'string', multiple: true, default: [] },
      'max-pages': { type: 'string', default: '50' }, 'api-runs': { type: 'string', default: '30' },
      mobile: { type: 'boolean', default: false }, project: { type: 'string' },
    },
  });
  if (!['before', 'after'].includes(o.phase) || !(o.url || o.urls || o.collection)) {
    console.error('Usage: node perf.mjs --phase before|after --url https://site.com [--collection api.json] [--env env.json] [--var key=value] [--max-pages 50] [--api-runs 30] [--mobile] [--urls list.txt] [--project name]');
    process.exit(1);
  }
  const urls = o.urls && fs.readFileSync(o.urls, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const col = o.collection && loadCollection(o.collection, o.env, o.var);
  const project = o.project ?? (o.url || urls?.[0] ? new URL(o.url ?? urls[0]).hostname : col.name ?? 'api');
  const dir = path.join('reports', project.replace(/[^\w.-]+/g, '_'));
  fs.mkdirSync(dir, { recursive: true });

  const apiRuns = Number(o['api-runs']);
  const rows = [
    ...(o.url || urls ? await auditPages({ base: o.url, urls, maxPages: Number(o['max-pages']), mobile: o.mobile }) : []),
    ...(col ? await auditApis(col.requests, apiRuns) : []),
  ];
  const result = { target: o.url ?? urls?.[0] ?? col.name, date: new Date().toISOString(), device: o.mobile ? 'mobile' : 'desktop', apiRuns, rows };
  fs.writeFileSync(path.join(dir, `${o.phase}.json`), JSON.stringify(result, null, 2));
  console.log(`\nSaved ${rows.length} rows -> ${path.join(dir, `${o.phase}.json`)}`);
  console.log(`Excel report -> ${await writeReport(dir)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error(e); process.exit(1); });
