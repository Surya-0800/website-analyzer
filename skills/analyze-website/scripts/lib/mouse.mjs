// Mouse-driven effects: custom cursor, mouse parallax / tilt, magnetic buttons, hover states, safe clicks.
import path from 'node:path';
import { newContext, load, dismissCookies, sleep, writeJson, parseTransform, WIDTHS, HEIGHTS } from './util.mjs';

const HOVER_PROPS = ['color', 'backgroundColor', 'borderColor', 'boxShadow', 'transform', 'opacity', 'textDecorationLine', 'filter', 'letterSpacing', 'scale', 'translate', 'width', 'backgroundSize', 'outlineColor'];

export async function captureMouse(browser, url, dir) {
  const vw = WIDTHS.desktop;
  const vh = HEIGHTS.desktop;
  const ctx = await newContext(browser, { width: vw, height: vh });
  const page = await ctx.newPage();
  await load(page, url, { settle: 2500 });
  await dismissCookies(page);
  await page.evaluate(() => window.__wa.track(900));
  const out = { url };

  // Elements that move on their own (loops) are ignored below.
  await page.mouse.move(vw / 2, vh / 2);
  const selfA = await page.evaluate(() => window.__wa.sample(true));
  await sleep(900);
  const selfB = await page.evaluate(() => window.__wa.sample(true));
  const selfMoving = new Set();
  const mapA = new Map(selfA.rows.map((r) => [r[0], r]));
  for (const r of selfB.rows) {
    const a = mapA.get(r[0]);
    if (a && (a[1] !== r[1] || a[2] !== r[2] || a[6] !== r[6] || a[5] !== r[5])) selfMoving.add(r[0]);
    // A loop that also reacts to the pointer through the separate translate/rotate/scale properties is still checked below.
  }

  // 1. Cursor path over the first screen: what follows the pointer, what reacts to it.
  const path1 = [[200, 200], [vw - 200, 200], [vw - 200, vh - 200], [200, vh - 200], [vw / 2, vh / 2]];
  const fixedBefore = await page.evaluate(() => [...document.querySelectorAll('[data-wa-id]')].filter((e) => getComputedStyle(e).position === 'fixed').map((e) => e.getAttribute('data-wa-id')));
  const snaps = [];
  for (const [x, y] of path1) {
    await page.mouse.move(x, y, { steps: 12 });
    await sleep(450);
    snaps.push({ x, y, s: await page.evaluate(() => window.__wa.sample(true)) });
  }
  const described = await page.evaluate(() => window.__wa.describeTracked());
  const followers = [], reactive = [];
  const ids = new Set(snaps.flatMap((s) => s.s.rows.map((r) => r[0])));
  for (const id of ids) {
    const pts = snaps.map((s) => ({ x: s.x, y: s.y, r: s.s.rows.find((r) => r[0] === id) })).filter((p) => p.r);
    if (pts.length < 4) continue;
    if (selfMoving.has(id)) {
      const ind = new Set(pts.map((p) => p.r[10] || ''));
      if (ind.size > 2) reactive.push({ id, el: described[id]?.el, kind: 'mouse parallax (on top of its own loop)', direction: 'see translate values', values: [...ind].slice(0, 5) });
      continue;
    }
    const cx = pts.map((p) => p.r[2] + p.r[3] / 2);
    const cy = pts.map((p) => p.r[1] - snaps[0].s.sy + p.r[4] / 2);
    const tfs = pts.map((p) => parseTransform(p.r[6]));
    const near = pts.every((p, i) => Math.hypot(cx[i] - p.x, cy[i] - p.y) < 60);
    const small = pts[0].r[3] < 160 && pts[0].r[4] < 160;
    if (near && small) {
      followers.push({ id, el: described[id]?.el, size: [pts[0].r[3], pts[0].r[4]], fixed: fixedBefore.includes(String(id)) });
      continue;
    }
    // Position from the bounding box catches the CSS `translate` property too, which `transform` does not show.
    const shifts = pts.map((p, i) => Math.hypot(cx[i] - cx[0], cy[i] - cy[0]));
    const moved = shifts.some((s) => s > 2) || tfs.some((t, i) => i && Math.abs(t.rot - tfs[0].rot) > 1) || pts.some((p) => p.r[6] && /matrix3d/.test(p.r[6]) && p.r[6] !== pts[0].r[6]);
    if (moved) {
      const dx = cx[1] - cx[0]; // pointer moved right between snap 0 and 1
      reactive.push({ id, el: described[id]?.el, kind: tfs.some((t) => t.is3d) ? 'tilt (3D)' : 'mouse parallax', direction: Math.abs(dx) < 1 ? 'unclear' : dx > 0 ? 'moves with the pointer' : 'moves against the pointer', maxShiftPx: Math.round(Math.max(...shifts)) });
    }
  }
  out.customCursor = { cssCursorNone: await page.evaluate(() => getComputedStyle(document.body).cursor === 'none' || getComputedStyle(document.documentElement).cursor === 'none'), followers };
  out.mouseReactive = reactive.slice(0, 25);

  // 2. Hover states on interactive elements, one per visual type.
  const targets = await page.evaluate(() => {
    const wa = window.__wa;
    const sig = new Set();
    const list = [];
    const cands = document.querySelectorAll('a, button, [role=button], [class*=card], [class*=Card], [class*=tile], [class*=item] > a, input[type=submit]');
    for (const el of cands) {
      const r = el.getBoundingClientRect();
      if (r.width < 20 || r.height < 14 || r.width > innerWidth * 0.95) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const key = el.tagName + '|' + (typeof el.className === 'string' ? el.className.split(/\s+/).slice(0, 2).join('.') : '') + '|' + Math.round(r.height / 10);
      if (sig.has(key)) continue;
      sig.add(key);
      el.setAttribute('data-wa-hover', String(list.length));
      list.push({ i: list.length, el: wa.desc(el), text: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40), tag: el.tagName.toLowerCase() });
      if (list.length >= 40) break;
    }
    return list;
  });
  const hovers = [];
  for (const t of targets) {
    const loc = page.locator(`[data-wa-hover="${t.i}"]`);
    try {
      await loc.scrollIntoViewIfNeeded({ timeout: 2000 });
      await page.mouse.move(5, 5);
      await sleep(1200); // let scroll reveals finish so they are not mistaken for hover changes
      const read = (props) => {
        const el = document.querySelector(`[data-wa-hover="${props.i}"]`);
        if (!el) return null;
        const pick = (e) => {
          const cs = getComputedStyle(e);
          return Object.fromEntries(props.keys.map((k) => [k, cs[k]]));
        };
        const child = el.querySelector('img, svg, video, [class*=arrow], [class*=icon], span');
        const cs = getComputedStyle(el);
        return { self: pick(el), child: child ? { el: window.__wa.desc(child), ...pick(child) } : null, before: getComputedStyle(el, '::before').transform + '|' + getComputedStyle(el, '::before').width + '|' + getComputedStyle(el, '::before').opacity, after: getComputedStyle(el, '::after').transform + '|' + getComputedStyle(el, '::after').width + '|' + getComputedStyle(el, '::after').opacity, transition: `${cs.transitionProperty} ${cs.transitionDuration} ${cs.transitionTimingFunction}`, cursor: cs.cursor };
      };
      const before = await page.evaluate(read, { i: t.i, keys: HOVER_PROPS });
      await loc.hover({ timeout: 2000 });
      await sleep(700);
      const after = await page.evaluate(read, { i: t.i, keys: HOVER_PROPS });
      if (!before || !after) continue;
      const diff = {};
      for (const k of HOVER_PROPS) if (before.self[k] !== after.self[k]) diff[k] = [before.self[k], after.self[k]];
      const childDiff = {};
      if (before.child && after.child) for (const k of HOVER_PROPS) if (before.child[k] !== after.child[k]) childDiff[k] = [before.child[k], after.child[k]];
      const pseudo = {};
      if (before.before !== after.before) pseudo['::before'] = [before.before, after.before];
      if (before.after !== after.after) pseudo['::after'] = [before.after, after.after];
      if (Object.keys(diff).length || Object.keys(childDiff).length || Object.keys(pseudo).length) {
        hovers.push({ ...t, changes: diff, child: Object.keys(childDiff).length ? { el: after.child.el, changes: childDiff } : undefined, pseudo: Object.keys(pseudo).length ? pseudo : undefined, transition: before.transition, cursor: before.cursor });
      }
      // Magnetic test: pointer just inside the edge vs centre.
      const box = await loc.boundingBox();
      if (box && box.width < 400 && hovers.length < 60) {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await sleep(300);
        const c = await loc.boundingBox();
        await page.mouse.move(box.x + box.width - 3, box.y + box.height - 3, { steps: 4 });
        await sleep(350);
        const e = await loc.boundingBox();
        if (c && e && Math.hypot(e.x - c.x, e.y - c.y) > 3) {
          const h = hovers.find((x) => x.i === t.i) || (hovers.push({ ...t, changes: {} }), hovers[hovers.length - 1]);
          h.magnetic = { shiftPx: Math.round(Math.hypot(e.x - c.x, e.y - c.y)) };
        }
      }
    } catch {}
  }
  out.hovers = hovers;

  // 3. Safe clicks: toggles that open things on the same page (menus, accordions, tabs). Never links, forms or buys.
  await page.mouse.move(5, 5);
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(400);
  const toggles = await page.evaluate(() => {
    const list = [];
    const els = document.querySelectorAll('button[aria-expanded], [role=button][aria-expanded], summary, [role=tab], button[aria-controls]');
    for (const el of els) {
      if (el.closest('form')) continue;
      if (/(buy|cart|checkout|subscribe|submit|pay|order|sign|log ?in|delete|remove)/i.test(el.textContent || '')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) continue;
      el.setAttribute('data-wa-toggle', String(list.length));
      list.push({ i: list.length, el: window.__wa.desc(el), text: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40), kind: el.tagName === 'SUMMARY' ? 'accordion' : el.getAttribute('role') === 'tab' ? 'tab' : 'toggle' });
      if (list.length >= 8) break;
    }
    return list;
  });
  const clicks = [];
  for (const t of toggles) {
    try {
      const loc = page.locator(`[data-wa-toggle="${t.i}"]`);
      await loc.scrollIntoViewIfNeeded({ timeout: 2000 });
      const urlBefore = page.url();
      await loc.click({ timeout: 2000, noWaitAfter: true });
      await sleep(250);
      const anims = await page.evaluate(() => window.__wa.anims().filter((a) => a.state === 'running' && a.iterations !== Infinity && a.iterations !== null).slice(0, 10));
      await sleep(800);
      if (page.url() !== urlBefore) {
        await page.goBack().catch(() => {});
        break;
      }
      const file = `screens/click-${t.i}.jpg`;
      await page.screenshot({ path: path.join(dir, file), type: 'jpeg', quality: 70 });
      clicks.push({ ...t, screenshot: file, animations: anims });
      await loc.click({ timeout: 2000, noWaitAfter: true }).catch(() => {});
      await sleep(500);
    } catch {}
  }
  out.clicks = clicks;
  await ctx.close();
  writeJson(path.join(dir, 'mouse.json'), out);
  return out;
}
