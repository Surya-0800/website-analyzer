#!/usr/bin/env node
// Website Analyzer: capture a reference website for design analysis.
//
//   node run.mjs <url> [--out DIR] [--pick-only] [--pages URL,URL] [--max-pages 5] [--quick]
//
//   --pick-only   choose the key pages, write pages.json and stop (show the list to the user first)
//   --pages       capture exactly these pages (comma separated, same site)
//   --quick       home page only, desktop only, no mouse simulation
//
// Writes everything into DIR (default ./website-analysis/<host>), ending with DIR/digest.md.
// First run: node setup.mjs (installs Playwright and its Chromium once per machine).
import fs from 'node:fs';
import path from 'node:path';
import { loadChromium, launch } from './lib/env.mjs';
import { writeJson, slugify, log, newContext } from './lib/util.mjs';
import { pickPages } from './lib/pick-pages.mjs';
import { capturePage } from './lib/capture.mjs';
import { extractStyles } from './lib/styles.mjs';
import { captureLoad } from './lib/animations.mjs';
import { captureScroll } from './lib/scroll.mjs';
import { captureMouse } from './lib/mouse.mjs';
import { extractFrames } from './lib/frames.mjs';
import { writeDigest } from './lib/digest.mjs';

const VERSION = '0.3.0';
const USAGE = 'Usage: node run.mjs <url> [--out DIR] [--pick-only] [--pages URL,URL] [--max-pages 5] [--quick]';

// Arguments: flags may come before or after the URL.
const BOOLEAN = new Set(['quick', 'pick-only', 'help']);
const VALUED = new Set(['out', 'pages', 'max-pages']);
const flags = {};
const opts = {};
const positional = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith('--')) {
    positional.push(a);
    continue;
  }
  const [name, inline] = a.slice(2).split(/=(.*)/s);
  if (BOOLEAN.has(name)) flags[name] = true;
  else if (VALUED.has(name)) {
    const v = inline ?? argv[++i];
    if (v === undefined || v.startsWith('--')) {
      console.error(`--${name} needs a value.\n${USAGE}`);
      process.exit(1);
    }
    opts[name] = v;
  } else {
    console.error(`Unknown option --${name}.\n${USAGE}`);
    process.exit(1);
  }
}
if (flags.help) {
  console.log(USAGE);
  process.exit(0);
}
let start = positional[0];
if (!start) {
  console.error(USAGE);
  process.exit(1);
}
if (!/^https?:\/\//i.test(start)) start = 'https://' + start;
let startUrl;
try {
  startUrl = new URL(start);
} catch {
  console.error(`Not a valid URL: ${positional[0]}`);
  process.exit(1);
}
const host = startUrl.hostname.replace(/^www\./, '');
const out = path.resolve(opts.out || path.join('website-analysis', host));
const quick = !!flags.quick;
const maxPages = Math.min(5, Math.max(1, +opts['max-pages'] || 5));
const posix = (p) => p.split(path.sep).join('/');

const chromium = loadChromium();
fs.mkdirSync(out, { recursive: true });
const browser = await launch(chromium, { args: ['--autoplay-policy=no-user-gesture-required'] });
const meta = { tool: 'website-analyzer', version: VERSION, start, host, quick, startedAt: new Date().toISOString(), pages: [], errors: [] };

// Readable one-line error, without long stack or command text.
const errText = (e) => String(e && e.message ? e.message : e).split('\n')[0].replace(/\s+/g, ' ').slice(0, 300);

try {
  // 1. Pages.
  let pages;
  if (opts.pages) {
    pages = opts.pages
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean)
      .map((u) => ({ url: /^https?:\/\//i.test(u) ? u : new URL(u, start).href }));
  } else if (quick) {
    pages = [{ url: start }];
  } else {
    log('choosing key pages…');
    const ctx = await newContext(browser);
    const picked = await pickPages(ctx, start, maxPages);
    await ctx.close();
    writeJson(path.join(out, 'pages.json'), picked);
    pages = picked.chosen;
    if (flags['pick-only']) {
      console.log(JSON.stringify({ out, chosen: picked.chosen.map((p) => p.url), otherCandidates: picked.candidates.filter((c) => !picked.chosen.some((x) => x.url === c.url)).slice(0, 12).map((c) => c.url) }, null, 2));
      await browser.close();
      process.exit(0);
    }
  }

  // 2. Each page. The first page is the "home" page for site-wide tokens.
  const usedSlugs = new Set();
  for (const [i, p] of pages.entries()) {
    let slug = i === 0 && new URL(p.url).pathname.replace(/\/+$/, '') === startUrl.pathname.replace(/\/+$/, '') ? 'home' : slugify(p.url);
    for (let n = 2; usedSlugs.has(slug); n++) slug = `${slugify(p.url)}-${n}`;
    usedSlugs.add(slug);
    const dir = path.join(out, 'pages', slug);
    fs.mkdirSync(dir, { recursive: true });
    const entry = { slug, url: p.url, dir: posix(path.relative(out, dir)), stages: {} };
    meta.pages.push(entry);
    const isFirst = i === 0;
    const stage = async (name, fn) => {
      const t = Date.now();
      log(`${slug}: ${name}…`);
      try {
        const r = await fn();
        entry.stages[name] = { ok: true, seconds: Math.round((Date.now() - t) / 1000) };
        return r;
      } catch (e) {
        entry.stages[name] = { ok: false, error: errText(e) };
        meta.errors.push({ page: slug, stage: name, error: entry.stages[name].error });
        log(`${slug}: ${name} failed: ${entry.stages[name].error}`);
        return null;
      }
    };
    const cap = await stage('capture', () => capturePage(browser, p.url, dir, { quick }));
    if (!cap) continue;
    if (cap.status && cap.status >= 400) {
      log(`${slug}: HTTP ${cap.status}, skipped`);
      meta.errors.push({ page: slug, stage: 'capture', error: `HTTP ${cap.status}: page skipped` });
      meta.pages.pop();
      fs.rmSync(dir, { recursive: true, force: true });
      continue;
    }
    await stage('styles', () => extractStyles(browser, p.url, dir, { quick: quick || !isFirst }));
    const load = await stage('load-animations', () => captureLoad(browser, p.url, dir, { ms: isFirst ? 8000 : 6000 }));
    await stage('scroll', () => captureScroll(browser, p.url, dir, cap.sections));
    if (!quick) await stage('mouse', () => captureMouse(browser, p.url, dir));

    // 3. Frames and contact sheets from the videos, decoded by Chromium itself.
    await stage('frames', async () => {
      const res = {};
      const framesDir = path.join(dir, 'frames');
      for (const [name, fps, sheetFps, startMs] of [
        ['load', 10, 2, load?.videoOffsetMs || 0],
        ['scroll', 0, 1, 0],
      ]) {
        const v = path.join(dir, 'video', name + '.webm');
        if (!fs.existsSync(v)) continue;
        const r = await extractFrames(browser, v, framesDir, name, { fps, sheetFps, frames: fps > 0, startMs });
        res[name] = r.sheets.map((f) => 'frames/' + f);
        res[name + 'Info'] = { frames: r.frames, startMs: r.startMs, videoSeconds: r.duration };
      }
      writeJson(path.join(dir, 'frames.json'), res);
      return res;
    });
  }
} finally {
  await browser.close();
}

meta.finishedAt = new Date().toISOString();
writeJson(path.join(out, 'run.json'), meta);
const digest = writeDigest(out, meta);
console.log(JSON.stringify({ out, digest, pages: meta.pages.map((p) => ({ slug: p.slug, url: p.url, stages: p.stages })), errors: meta.errors }, null, 2));
