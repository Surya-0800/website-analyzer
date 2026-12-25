// Where the analyzer keeps its dependencies, and how it loads Playwright.
//
// Plugin folders are replaced on every update, so Playwright is installed into a
// per-user data folder that survives updates. A node_modules next to the scripts
// (from a manual `npm install`) is used first when it exists.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MIN_NODE = 18;

export function dataDir() {
  if (process.env.WEBSITE_ANALYZER_HOME) return path.resolve(process.env.WEBSITE_ANALYZER_HOME);
  if (process.env.CLAUDE_PLUGIN_DATA) return path.join(process.env.CLAUDE_PLUGIN_DATA, 'website-analyzer');
  const home = os.homedir();
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'website-analyzer');
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Caches', 'website-analyzer');
  return path.join(process.env.XDG_CACHE_HOME || path.join(home, '.cache'), 'website-analyzer');
}

// Folders that may hold node_modules/playwright, in the order they are tried.
export const searchRoots = () => [SCRIPTS, dataDir()];

export function findPlaywright() {
  for (const root of searchRoots()) {
    const pkg = path.join(root, 'node_modules', 'playwright', 'package.json');
    if (fs.existsSync(pkg)) return { root, version: JSON.parse(fs.readFileSync(pkg, 'utf8')).version, cli: path.join(root, 'node_modules', 'playwright', 'cli.js') };
  }
  return null;
}

export function nodeOk() {
  return +process.versions.node.split('.')[0] >= MIN_NODE;
}

// Load Playwright's chromium, or exit with one clear instruction.
export function loadChromium() {
  if (!nodeOk()) fail(`Node.js ${MIN_NODE} or newer is needed (found ${process.versions.node}).`);
  const found = findPlaywright();
  if (!found) fail('Playwright is not installed yet.');
  const require = createRequire(path.join(found.root, 'package.json'));
  return require('playwright').chromium;
}

// Launch Chromium, turning the common failures into an instruction.
export async function launch(chromium, options = {}) {
  try {
    return await chromium.launch(options);
  } catch (e) {
    const msg = String(e && e.message ? e.message : e);
    if (/Executable doesn't exist|browserType\.launch: .*install/i.test(msg)) fail('Chromium for Playwright is not installed yet.');
    if (/error while loading shared libraries|Host system is missing dependencies/i.test(msg)) fail('Chromium cannot start: system libraries are missing. On Linux run: npx playwright install-deps chromium (needs sudo).', 3);
    throw e;
  }
}

function fail(why, code = 2) {
  console.error(`[website-analyzer] ${why}\nRun the one-time setup:  node "${path.join(SCRIPTS, 'setup.mjs')}"`);
  process.exit(code);
}
