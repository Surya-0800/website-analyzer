#!/usr/bin/env node
// One-time setup for the Website Analyzer, on macOS, Linux or Windows.
//
//   node setup.mjs          install what is missing, then check that a page can be opened
//   node setup.mjs --check  only report what is installed
//
// Installs Playwright into a per-user data folder (see lib/env.mjs) so plugin updates
// do not wipe it, then downloads Playwright's Chromium. Needs Node 18+ and npm.
// Prints one JSON line at the end: { ok, node, playwright, browser, dataDir, problems, warnings }.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { SCRIPTS, MIN_NODE, dataDir, findPlaywright, nodeOk } from './lib/env.mjs';

const checkOnly = process.argv.includes('--check');
const say = (m) => console.error('[website-analyzer setup] ' + m);
const problems = [];
const warnings = [];
const status = { ok: false, node: process.versions.node, playwright: null, browser: false, dataDir: dataDir(), problems, warnings };

const finish = () => {
  status.ok = !problems.length && !!status.playwright && status.browser;
  console.log(JSON.stringify(status));
  process.exit(status.ok ? 0 : 1);
};

const run = (cmd, args, opts = {}) => {
  // npm is a .cmd file on Windows, which needs a shell.
  const r = spawnSync(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'], shell: process.platform === 'win32' && cmd === 'npm', ...opts });
  return r.status === 0;
};

if (!nodeOk()) {
  problems.push(`Node.js ${MIN_NODE}+ is needed, found ${process.versions.node}. Install it from nodejs.org.`);
  finish();
}

// 1. Playwright.
let pw = findPlaywright();
if (!pw && !checkOnly) {
  const want = JSON.parse(fs.readFileSync(path.join(SCRIPTS, 'package.json'), 'utf8')).dependencies.playwright;
  const dir = dataDir();
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(dir, 'package.json'))) fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'website-analyzer-deps', private: true }, null, 2));
  say(`installing playwright@${want} into ${dir} …`);
  // On Windows npm runs through cmd.exe, where ^ is an escape character: quote the version range.
  const spec = process.platform === 'win32' ? `"playwright@${want}"` : `playwright@${want}`;
  if (!run('npm', ['install', spec, '--no-audit', '--no-fund', '--loglevel=error'], { cwd: dir })) problems.push('npm install of Playwright failed (see the npm output above). Check the network or proxy, then run setup again.');
  pw = findPlaywright();
}
if (pw) status.playwright = { version: pw.version, from: pw.root };
else if (!problems.length) problems.push('Playwright is not installed.');
if (!pw) finish();

// 2. Chromium for this Playwright version.
const require = createRequire(path.join(pw.root, 'package.json'));
const { chromium } = require('playwright');
const hasBrowser = () => {
  try {
    return fs.existsSync(chromium.executablePath());
  } catch {
    return false;
  }
};
if (!hasBrowser() && !checkOnly) {
  say('downloading Chromium for Playwright (about 150 MB, once) …');
  if (!run(process.execPath, [pw.cli, 'install', 'chromium'])) problems.push('Chromium download failed (see the output above). Check the network or proxy, then run setup again.');
}

// 3. Prove a page can be opened and a video decoded (the frames stage needs both).
if (hasBrowser()) {
  try {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await page.setContent('<p>ok</p>');
    const vp9 = await page.evaluate(() => document.createElement('video').canPlayType('video/webm; codecs="vp9"'));
    await browser.close();
    status.browser = true;
    if (!vp9) warnings.push('This Chromium cannot decode WebM video, so motion frames and contact sheets will be skipped. Everything else works.');
  } catch (e) {
    const msg = String(e.message || e);
    problems.push(
      /shared libraries|missing dependencies/i.test(msg)
        ? 'Chromium is installed but cannot start: system libraries are missing. On Linux run: npx playwright install-deps chromium (needs sudo).'
        : 'Chromium is installed but did not start: ' + msg.split('\n')[0].slice(0, 200)
    );
  }
} else if (!problems.length) problems.push('Chromium for Playwright is not installed.');

if (!problems.length) say('ready.');
finish();
