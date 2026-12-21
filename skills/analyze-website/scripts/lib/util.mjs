import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const LISTENERS = fs.readFileSync(path.join(HERE, 'listeners.js'), 'utf8');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const writeJson = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
};

export const readJson = (file, fallback = null) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

export const slugify = (url) => {
  const u = new URL(url);
  const p = u.pathname.replace(/\/+$/, '');
  if (!p) return 'home';
  return p.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 60) || 'page';
};

export const log = (...a) => console.error('[website-analyzer]', ...a);

export const WIDTHS = { desktop: 1440, tablet: 768, mobile: 390 };
export const HEIGHTS = { desktop: 900, tablet: 1024, mobile: 844 };

export const UA_NOTE = 'Website Analyzer (design reference)';

// Parse a CSS transform matrix into readable parts.
export const parseTransform = (t) => {
  if (!t) return { tx: 0, ty: 0, sx: 1, sy: 1, rot: 0 };
  let m = t.match(/^matrix\(([^)]+)\)$/);
  if (m) {
    const [a, b, c, d, e, f] = m[1].split(',').map(Number);
    return { tx: e, ty: f, sx: Math.hypot(a, b), sy: Math.hypot(c, d), rot: (Math.atan2(b, a) * 180) / Math.PI };
  }
  m = t.match(/^matrix3d\(([^)]+)\)$/);
  if (m) {
    const v = m[1].split(',').map(Number);
    return { tx: v[12], ty: v[13], sx: Math.hypot(v[0], v[1], v[2]), sy: Math.hypot(v[4], v[5], v[6]), rot: (Math.atan2(v[1], v[0]) * 180) / Math.PI, is3d: true };
  }
  return { tx: 0, ty: 0, sx: 1, sy: 1, rot: 0 };
};

// New browser context with the listener script and an optional video recording.
export const newContext = async (browser, { width = 1440, height = 900, video = null, mobile = false } = {}) => {
  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    isMobile: mobile,
    hasTouch: mobile,
    recordVideo: video ? { dir: video, size: { width: Math.min(width, 1280), height: Math.round((Math.min(width, 1280) / width) * height) } } : undefined,
    reducedMotion: 'no-preference',
  });
  await ctx.addInitScript({ content: LISTENERS });
  return ctx;
};

// Load a page and wait for it to settle, without failing on slow trackers.
export const load = async (page, url, { waitUntil = 'load', settle = 1500 } = {}) => {
  const res = await page.goto(url, { waitUntil, timeout: 60000 });
  await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
  await sleep(settle);
  return res;
};

// Decline cookie banners when a clear "reject" / "necessary only" button exists.
export const dismissCookies = async (page) => {
  const labels = /^(reject all|reject|decline|decline all|only necessary|necessary only|use necessary cookies only|refuse|deny)$/i;
  try {
    const buttons = page.locator('button, [role=button], a');
    const n = Math.min(await buttons.count(), 300);
    for (let i = 0; i < n; i++) {
      const b = buttons.nth(i);
      const txt = ((await b.textContent({ timeout: 300 }).catch(() => '')) || '').trim();
      if (labels.test(txt) && (await b.isVisible().catch(() => false))) {
        await b.click({ timeout: 2000 }).catch(() => {});
        await sleep(600);
        return txt;
      }
    }
  } catch {}
  return null;
};

// Step through the whole page so lazy content loads, then return to the top.
export const warmScroll = async (page) => {
  const h = await page.evaluate(() => document.documentElement.scrollHeight);
  const vh = await page.evaluate(() => innerHeight);
  for (let y = 0; y < Math.min(h, 40000); y += Math.round(vh * 0.8)) {
    await page.evaluate((yy) => window.scrollTo(0, yy), y);
    await sleep(220);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(600);
};
