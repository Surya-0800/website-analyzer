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
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { HERE, writeJson, readJson, slugify, log, newContext } from './lib/util.mjs';
import { pickPages } from './lib/pick-pages.mjs';
import { capturePage } from './lib/capture.mjs';
import { extractStyles } from './lib/styles.mjs';
import { captureLoad } from './lib/animations.mjs';
import { captureScroll } from './lib/scroll.mjs';
import { captureMouse } from './lib/mouse.mjs';
import { writeDigest } from './lib/digest.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes('--' + n);
const opt = (n, d) => {
  const i = args.indexOf('--' + n);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
let start = args.find((a) => !a.startsWith('--') && !args[args.indexOf(a) - 1]?.startsWith('--'));
if (!start) {
  console.error('Usage: node run.mjs <url> [--out DIR] [--pick-only] [--pages URL,URL] [--max-pages 5] [--quick]');
  process.exit(1);
}
if (!/^https?:\/\//.test(start)) start = 'https://' + start;
const host = new URL(start).hostname.replace(/^www\./, '');
const out = path.resolve(opt('out', path.join('website-analysis', host)));
const quick = flag('quick');
const maxPages = Math.min(5, Math.max(1, +opt('max-pages', 5)));
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const meta = { tool: 'website-analyzer', version: '0.1.0', start, host, quick, startedAt: new Date().toISOString(), pages: [], errors: [] };

try {
  // 1. Pages.
  let pages;
  if (opt('pages')) {
    pages = opt('pages').split(',').map((u) => ({ url: u.trim().startsWith('http') ? u.trim() : new URL(u.trim(), start).href }));
  } else if (quick) {
    pages = [{ url: start }];
  } else {
    log('choosing key pages…');
    const ctx = await newContext(browser);
    const picked = await pickPages(ctx, start, maxPages);
    await ctx.close();
    writeJson(path.join(out, 'pages.json'), picked);
    pages = picked.chosen;
    if (flag('pick-only')) {
      console.log(JSON.stringify({ out, chosen: picked.chosen.map((p) => p.url), otherCandidates: picked.candidates.filter((c) => !picked.chosen.some((x) => x.url === c.url)).slice(0, 12).map((c) => c.url) }, null, 2));
      await browser.close();
      process.exit(0);
    }
  }

  // 2. Each page.
  for (const [i, p] of pages.entries()) {
    const slug = i === 0 ? 'home' : slugify(p.url);
    const dir = path.join(out, 'pages', slug);
    fs.mkdirSync(dir, { recursive: true });
    const entry = { slug, url: p.url, dir: path.relative(out, dir), stages: {} };
    meta.pages.push(entry);
    const isHome = i === 0;
    const stage = async (name, fn) => {
      const t = Date.now();
      log(`${slug}: ${name}…`);
      try {
        const r = await fn();
        entry.stages[name] = { ok: true, seconds: Math.round((Date.now() - t) / 1000) };
        return r;
      } catch (e) {
        entry.stages[name] = { ok: false, error: String(e && e.message ? e.message : e).slice(0, 300) };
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
    await stage('styles', () => extractStyles(browser, p.url, dir, { quick: quick || !isHome }));
    await stage('load-animations', () => captureLoad(browser, p.url, dir, { ms: isHome ? 8000 : 6000 }));
    await stage('scroll', () => captureScroll(browser, p.url, dir, cap.sections));
    if (!quick) await stage('mouse', () => captureMouse(browser, p.url, dir));

    // 3. Frames and contact sheets from the videos.
    await stage('frames', async () => {
      const sh = path.join(HERE, '..', 'frames.sh');
      const res = {};
      for (const [name, fps, sfps] of [['load', 10, 2], ['scroll', 0, 1]]) {
        const v = path.join(dir, 'video', name + '.webm');
        if (!fs.existsSync(v)) continue;
        if (fps) execFileSync('bash', [sh, v, path.join(dir, 'frames'), name, String(fps), String(sfps)], { stdio: 'pipe' });
        else execFileSync('bash', [sh, v, path.join(dir, 'frames', 'tmp'), name, '1', String(sfps)], { stdio: 'pipe' });
        if (!fps) {
          // Scroll: keep only the contact sheets.
          const tmp = path.join(dir, 'frames', 'tmp');
          for (const f of fs.readdirSync(tmp)) if (f.includes('-sheet-')) fs.renameSync(path.join(tmp, f), path.join(dir, 'frames', f));
          fs.rmSync(tmp, { recursive: true, force: true });
        }
        res[name] = fs.readdirSync(path.join(dir, 'frames')).filter((f) => f.startsWith(name + '-sheet')).map((f) => 'frames/' + f);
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
