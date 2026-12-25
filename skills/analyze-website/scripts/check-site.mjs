#!/usr/bin/env node
// Check a replica site made with scaffold-site.mjs: every page at desktop, tablet and phone width.
// Reports script errors, sideways scrolling, broken links between pages, sections still marked
// data-todo or missing, and writes reference-vs-built comparison sheets for each section.
//
//   node check-site.mjs <site-dir> [--no-compare]
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { readJson, writeJson, sleep } from './lib/util.mjs';
import { loadChromium, launch } from './lib/env.mjs';

const args = process.argv.slice(2);
const compare = !args.includes('--no-compare');
const siteArg = args.find((a) => !a.startsWith('--'));
if (!siteArg) {
  console.error('usage: node check-site.mjs <site-dir> [--no-compare]');
  process.exit(1);
}
const site = path.resolve(siteArg);
const meta = readJson(path.join(site, 'site.json'));
if (!meta) {
  console.error(`check-site: no site.json in ${site}. Make the site with scaffold-site.mjs first.`);
  process.exit(1);
}
const outDir = path.join(site, '_check');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

// Serve the site over http so pages behave as they will once published.
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json' };
const missing = new Set();
const srv = http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const f = path.join(site, u === '/' ? 'index.html' : u);
  if (!f.startsWith(site) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    missing.add(u);
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}/`;

const chromium = await loadChromium();
const browser = await launch(chromium);
const WIDTHS = [[1440, 900, 'desktop'], [768, 1024, 'tablet'], [390, 844, 'mobile']];
const files = new Set(meta.pages.map((p) => p.file));
const report = { ok: true, site, pages: [], compareSheets: [], phoneSheets: [] };

for (const pg of meta.pages) {
  const entry = { file: pg.file, widths: {}, todo: 0, missingSections: [], brokenLinks: [], notLinked: [], brokenCompare: [] };
  for (const [w, h, name] of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: 'no-preference' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
    page.on('console', (m) => m.type() === 'error' && !/favicon/.test(m.text()) && errors.push(m.text().slice(0, 200)));
    await page.goto(base + pg.file, { waitUntil: 'networkidle', timeout: 30000 }).catch((e) => errors.push('load: ' + e.message.slice(0, 120)));
    await sleep(700);
    const info = await page.evaluate((ids) => {
      const W = innerWidth;
      const wide = [...document.querySelectorAll('body *')]
        .filter((e) => {
          const r = e.getBoundingClientRect();
          if (r.right <= W + 1 || getComputedStyle(e).position === 'fixed') return false;
          for (let n = e.parentElement; n && n !== document.body; n = n.parentElement) {
            const o = getComputedStyle(n);
            if (/hidden|clip|auto|scroll/.test(o.overflowX) && n.getBoundingClientRect().right <= W + 1) return false;
          }
          return true;
        })
        .slice(0, 5)
        .map((e) => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : ''} reaches ${Math.round(e.getBoundingClientRect().right)}px`);
      return {
        scrollWidth: document.documentElement.scrollWidth,
        overflowing: document.documentElement.scrollWidth > W + 1 ? wide : [],
        todo: document.querySelectorAll('[data-todo]').length,
        missing: ids.filter((id) => !document.getElementById(id)),
        links: [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')),
        title: document.title,
        textLength: document.body.innerText.trim().length,
      };
    }, pg.sections.map((s) => s.id));
    entry.widths[name] = { errors: [...new Set(errors)], horizontalScroll: info.overflowing.length > 0, tooWide: info.overflowing };
    if (name === 'desktop') {
      entry.todo = info.todo;
      entry.missingSections = info.missing;
      entry.title = info.title;
      for (const href of info.links) {
        if (/^(https?:|mailto:|tel:|#|javascript:)/i.test(href)) {
          if (href.startsWith('#') && href.length > 1 && !(await page.$(href).catch(() => null))) entry.brokenLinks.push(href);
          continue;
        }
        const target = href.split('#')[0].split('?')[0].replace(/^\.\//, '');
        if (target && !files.has(target) && !fs.existsSync(path.join(site, target))) entry.brokenLinks.push(href);
      }
      const linked = new Set(info.links.map((l) => l.split('#')[0].replace(/^\.\//, '')));
      entry.notLinked = [...files].filter((f) => f !== pg.file && !linked.has(f));
    }
    await page.screenshot({ path: path.join(outDir, `${pg.file.replace(/\.html$/, '')}-${name}.jpg`), fullPage: true, type: 'jpeg', quality: 60 }).catch(() => {});

    // Phone pages are too tall to read as one picture: cut them into screens, eight to a sheet.
    if (compare && name === 'mobile') {
      const H = await page.evaluate(() => document.documentElement.scrollHeight);
      const shots = [];
      for (let y = 0; y < H && shots.length < 64; y += h) {
        await page.evaluate((y) => scrollTo(0, y), y);
        await sleep(250);
        const b = await page.screenshot({ type: 'jpeg', quality: 55 }).catch(() => null);
        if (b) shots.push(b.toString('base64'));
      }
      for (let i = 0; i < shots.length; i += 8) {
        const n = Math.min(8, shots.length - i);
        const sp = await browser.newPage({ viewport: { width: n * (w + 10) + 6, height: h + 16 } });
        await sp.setContent(`<body style="margin:0;background:#333;display:flex;gap:10px;padding:8px">${shots.slice(i, i + 8).map((d) => `<img src="data:image/jpeg;base64,${d}" width="${w}" height="${h}">`).join('')}</body>`, { waitUntil: 'load' });
        const sheet = path.join(outDir, `phone-${pg.file.replace(/\.html$/, '')}-${i / 8 + 1}.jpg`);
        await sp.screenshot({ path: sheet, type: 'jpeg', quality: 60 }).catch(() => {});
        await sp.close();
        report.phoneSheets.push(path.relative(site, sheet).split(path.sep).join('/'));
      }
    }

    // Reference vs built, section by section, at desktop width.
    if (compare && name === 'desktop') {
      for (const s of pg.sections) {
        if (!s.ref) continue;
        const refFile = path.resolve(site, s.ref);
        if (!fs.existsSync(refFile)) continue;
        const el = await page.$('#' + s.id);
        if (!el) continue;
        await el.scrollIntoViewIfNeeded().catch(() => {});
        await sleep(250);
        const box = await el.boundingBox();
        if (!box || box.height < 2) continue;
        const shot = await page.screenshot({ type: 'jpeg', quality: 60, fullPage: true, clip: { x: 0, y: box.y + (await page.evaluate(() => scrollY)), width: w, height: Math.min(box.height, 2400) } }).catch(() => null);
        if (!shot) continue;
        // Both pictures go in as data URLs: a page made with setContent may not load file:// images.
        const ext = path.extname(refFile).slice(1).toLowerCase();
        const refUrl = `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${fs.readFileSync(refFile).toString('base64')}`;
        const builtUrl = `data:image/jpeg;base64,${shot.toString('base64')}`;
        const sheet = path.join(outDir, `compare-${pg.file.replace(/\.html$/, '')}-${s.id}.jpg`);
        const cp = await browser.newPage({ viewport: { width: 1800, height: 900 } });
        await cp.setContent(`<body style="margin:0;background:#222;color:#eee;font:14px ui-monospace,monospace;display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:12px;align-items:start">
          <div><div style="padding:0 0 6px">REFERENCE · ${s.id}</div><img src="${refUrl}" style="width:100%;display:block"></div>
          <div><div style="padding:0 0 6px">BUILT · ${pg.file} #${s.id}</div><img src="${builtUrl}" style="width:100%;display:block"></div></body>`, { waitUntil: 'load' });
        const broken = await cp.evaluate(() => [...document.images].filter((i) => !i.complete || !i.naturalWidth).length);
        await cp.screenshot({ path: sheet, fullPage: true, type: 'jpeg', quality: 60 }).catch(() => {});
        await cp.close();
        if (broken) entry.brokenCompare.push(s.id);
        report.compareSheets.push(path.relative(site, sheet).split(path.sep).join('/'));
      }
    }
    await ctx.close();
  }
  const bad = entry.todo || entry.missingSections.length || entry.brokenLinks.length || entry.notLinked.length || entry.brokenCompare.length || Object.values(entry.widths).some((x) => x.errors.length || x.horizontalScroll);
  entry.ok = !bad;
  if (bad) report.ok = false;
  report.pages.push(entry);
}
report.missingFiles = [...missing].filter((u) => !/favicon/.test(u));
if (report.missingFiles.length) report.ok = false;
await browser.close();
srv.close();
writeJson(path.join(outDir, 'check.json'), report);

// One readable summary line per problem.
const lines = [];
for (const p of report.pages) {
  if (p.todo) lines.push(`${p.file}: ${p.todo} placeholder(s) still marked data-todo`);
  if (p.missingSections.length) lines.push(`${p.file}: sections removed or renamed: ${p.missingSections.join(', ')}`);
  if (p.brokenLinks.length) lines.push(`${p.file}: broken links: ${p.brokenLinks.join(', ')}`);
  if (p.notLinked.length) lines.push(`${p.file}: does not link to ${p.notLinked.join(', ')}`);
  if (p.brokenCompare.length) lines.push(`${p.file}: compare sheets with a picture that did not load: ${p.brokenCompare.join(', ')}`);
  for (const [w, x] of Object.entries(p.widths)) {
    if (x.errors.length) lines.push(`${p.file} @${w}: ${x.errors.length} script error(s): ${x.errors[0]}`);
    if (x.horizontalScroll) lines.push(`${p.file} @${w}: scrolls sideways: ${x.tooWide.join('; ')}`);
  }
}
for (const u of report.missingFiles) lines.push(`missing file requested: ${u}`);
console.log(JSON.stringify({ ok: report.ok, pages: report.pages.length, problems: lines, screenshots: path.relative(process.cwd(), outDir), compareSheets: report.compareSheets.length, phoneSheets: report.phoneSheets.length }, null, 1));
process.exit(report.ok ? 0 : 1);
