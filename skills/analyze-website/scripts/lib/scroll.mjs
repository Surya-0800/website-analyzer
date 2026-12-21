// Scroll-linked motion: parallax, pinning, reveals, scrubbing, horizontal scroll, smooth scroll,
// plus animations that start or loop when each section comes into view.
import fs from 'node:fs';
import path from 'node:path';
import { newContext, load, dismissCookies, sleep, writeJson, parseTransform, WIDTHS, HEIGHTS } from './util.mjs';
import { sampleIdle, analyzeIdle, findStaggers, uniqueAnims, infiniteSet, textKind, mergeText } from './animations.mjs';

const MAX_STEPS = 160;
const MAX_HOLDS = 40;
const MAX_SECTION_IDLES = 8;

const motionChanged = (a, b) => {
  const A = parseTransform(a[6]);
  const B = parseTransform(b[6]);
  return (
    Math.abs(a[5] - b[5]) > 0.02 ||
    Math.abs(A.tx - B.tx) > 1 ||
    Math.abs(A.ty - B.ty) > 1 ||
    Math.abs(A.sx - B.sx) > 0.01 ||
    Math.abs(A.rot - B.rot) > 0.5 ||
    a[7] !== b[7] ||
    (a[10] || '') !== (b[10] || '')
  );
};

export async function captureScroll(browser, url, dir, sections = []) {
  const videoDir = path.join(dir, 'video', 'tmp-scroll');
  fs.mkdirSync(videoDir, { recursive: true });
  const vw = WIDTHS.desktop;
  const vh = HEIGHTS.desktop;
  const ctx = await newContext(browser, { width: vw, height: vh, video: videoDir });
  const page = await ctx.newPage();
  const t0 = Date.now();
  await load(page, url, { settle: 2500 });
  await dismissCookies(page);
  await page.mouse.move(vw / 2, vh / 2);
  await page.evaluate(() => window.__wa && window.__wa.track(900));

  // Elements that move on their own (loops, marquees) are not scroll effects: note them first.
  const selfMoving = new Set();
  // Only loops count (still moving at the end of the window); finished entrances do not.
  const noteSelfMoving = async (idleSamples, anims = []) => {
    const desc = await page.evaluate(() => window.__wa.describeTracked()).catch(() => ({}));
    for (const l of analyzeIdle(idleSamples, desc, { vw, vh, infinite: infiniteSet(anims) }).loops) selfMoving.add(l.id);
  };
  {
    const base = await sampleIdle(page, 2000, { interval: 100, track: false, anims: true });
    await noteSelfMoving(base.samples, base.animLog);
  }

  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  const maxY = Math.max(0, height - vh);
  const step = Math.max(110, Math.ceil(maxY / MAX_STEPS));
  const samples = [];
  const animLog = [];
  const timeBased = new Set();
  const idle = [];
  const sectionTops = sections.filter((s) => !s.isHeader).map((s) => ({ index: s.index, top: s.top, heading: s.heading }));
  let holds = 0;
  let prev = await page.evaluate(() => window.__wa.sample(true));
  prev.wall = Date.now() - t0;
  samples.push(prev);
  let stuck = 0;
  let lastSy = prev.sy;
  for (let n = 0; n < MAX_STEPS + 40; n++) {
    await page.mouse.wheel(0, step);
    await sleep(140);
    if (n % 3 === 0) await page.evaluate(() => window.__wa.track(900));
    const s = await page.evaluate(() => window.__wa.sample(true));
    s.wall = Date.now() - t0;
    samples.push(s);
    const a = await page.evaluate(() => window.__wa.anims()).catch(() => []);
    for (const x of a) animLog.push({ ...x, t: s.t, sy: s.sy });

    // Did anything change? Hold still and check whether it keeps going on its own (time-based).
    const prevMap = new Map(prev.rows.map((r) => [r[0], r]));
    const movers = s.rows.filter((r) => !r[11] && !selfMoving.has(r[0]) && prevMap.has(r[0]) && motionChanged(prevMap.get(r[0]), r)).map((r) => r[0]);
    if (movers.length && holds < MAX_HOLDS) {
      holds++;
      await sleep(700);
      const h = await page.evaluate(() => window.__wa.sample(true));
      const now = new Map(s.rows.map((r) => [r[0], r]));
      for (const r of h.rows) if (!selfMoving.has(r[0]) && now.has(r[0]) && motionChanged(now.get(r[0]), r)) timeBased.add(r[0]);
      h.wall = Date.now() - t0;
      h.hold = true;
      samples.push(h);
      prev = h;
    } else prev = s;

    // When a section reaches the top area, stay a moment to catch in-view loops and text effects.
    const sec = sectionTops.find((x) => !x.done && x.top <= s.sy + vh * 0.35);
    if (sec && idle.length < MAX_SECTION_IDLES) {
      sec.done = true;
      const { samples: idleS, animLog: idleA } = await sampleIdle(page, 2200, { interval: 100, track: false });
      for (const x of idleA) animLog.push({ ...x, sy: s.sy });
      await noteSelfMoving(idleS, idleA);
      idle.push({ section: sec.index, heading: sec.heading, sy: s.sy, wallStart: Date.now() - t0 - 2200, samples: idleS, anims: idleA });
    } else if (sec) sec.done = true;

    if (s.sy >= maxY - 2) break;
    if (Math.abs(s.sy - lastSy) < 2) {
      if (++stuck > 6) break;
    } else stuck = 0;
    lastSy = s.sy;
  }
  // Smooth-scroll test, done last so it cannot trigger reveals early: does the page keep moving after one wheel event?
  await page.evaluate(() => window.scrollTo(0, Math.max(0, document.documentElement.scrollHeight / 2)));
  await sleep(800);
  const y0 = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 400);
  await sleep(60);
  const y1 = await page.evaluate(() => scrollY);
  await sleep(700);
  const y2 = await page.evaluate(() => scrollY);
  const smooth = { afterWheel60ms: y1 - y0, after760ms: y2 - y0, inertial: y2 - y1 > 30 && y1 - y0 < 360 };

  const described = await page.evaluate(() => window.__wa.describeTracked());
  const gsap = await page.evaluate(() => window.__wa.gsap.slice(0, 800)).catch(() => []);
  const scrollTriggers = await page.evaluate(() => window.__wa.scrollTriggers()).catch(() => []);
  const textChanges = await page.evaluate(() => window.__wa.textChanges()).catch(() => []);
  const video = page.video();
  await ctx.close();
  let videoFile = null;
  if (video) {
    const src = await video.path().catch(() => null);
    if (src && fs.existsSync(src)) {
      videoFile = path.join('video', 'scroll.webm');
      fs.renameSync(src, path.join(dir, videoFile));
    }
  }
  fs.rmSync(videoDir, { recursive: true, force: true });

  if (process.env.WA_DEBUG) writeJson(path.join(dir, 'debug-scroll-samples.json'), { samples, described, timeBased: [...timeBased], selfMoving: [...selfMoving] });
  const result = classify(samples.filter((s) => !s.hold), described, timeBased, vh, selfMoving);
  const inView = idle.map((x) => {
    const a = analyzeIdle(x.samples, described, { vw, vh, infinite: infiniteSet(x.anims) });
    return { section: x.section, heading: x.heading, videoSecond: Math.round(x.wallStart / 100) / 10, loops: a.loops, text: a.text, entrances: a.entrances.slice(0, 15), staggers: a.staggers };
  }).filter((x) => x.loops.length || x.text.length || x.entrances.length);

  result.text = mergeText(result.text, textChanges).slice(0, 12);
  // Attach exact timing from CSS/Web Animations and GSAP where the element matches.
  const anims = uniqueAnims(animLog);
  for (const r of result.reveals) {
    const m = anims.find((a) => a.el === r.el) || anims.find((a) => r.el && a.el && r.el.endsWith(a.el.split(' > ').pop()));
    if (m) r.timing = { source: m.kind, duration: m.duration, delay: m.delay, easing: m.easing, props: m.props };
  }
  const out = {
    url,
    selfMovingElements: [...selfMoving].slice(0, 30).map((id) => described[id]?.el),
    scrollHeight: height,
    stepPx: step,
    steps: samples.length,
    smoothScroll: smooth,
    ...result,
    inView,
    cssAndWebAnimations: anims.slice(0, 150),
    gsapCalls: gsap,
    scrollTriggers,
    video: videoFile,
    note: 'Reveal trigger = where the element top sat in the viewport (0% top, 100% bottom) when it began to change. "timeBased" means it kept animating when scrolling stopped (a triggered animation, not a scrubbed one).',
  };
  writeJson(path.join(dir, 'scroll.json'), out);
  return out;
}

function classify(samples, described, timeBased, vh, selfMoving = new Set()) {
  const series = new Map();
  for (const s of samples) for (const r of s.rows) {
    if (!series.has(r[0])) series.set(r[0], []);
    series.get(r[0]).push({ sy: s.sy, r });
  }
  const pinned = [], parallax = [], horizontal = [], reveals = [], scrubbed = [], fixedLinked = [], text = [];
  for (const [id, pts] of series) {
    const d = described[id] || {};
    if (pts.length < 3) continue;
    // Text that changes while scrolling: counters, typewriters, rotating words.
    const values = [...new Set(pts.map((p) => p.r[8]).filter((v) => v !== undefined))];
    if (values.length >= 3 && !selfMoving.has(id)) text.push({ id, el: d.el, kind: textKind(values.slice(0, 12)), values: values.slice(0, 8), startScrollY: pts.find((p) => p.r[8] !== pts[0].r[8])?.sy });
    if (d.position === 'fixed' || pts[0].r[11]) {
      // Fixed element that changes with scroll position: progress bars, header changes.
      const n = pts.slice(1).filter((p, k) => motionChanged(pts[k].r, p.r)).length;
      if (n >= Math.max(3, pts.length * 0.25)) fixedLinked.push({ id, el: d.el, changesOn: `${n} of ${pts.length} scroll steps`, from: { transform: pts[0].r[6] || pts[0].r[10] || 'none', opacity: pts[0].r[5] }, to: { transform: pts[pts.length - 1].r[6] || pts[pts.length - 1].r[10] || 'none', opacity: pts[pts.length - 1].r[5] } });
      continue;
    }
    if (selfMoving.has(id)) continue;
    const vt = (p) => p.r[1] - p.sy;
    const inView = (p) => vt(p) < vh && vt(p) + p.r[4] > 0;

    // Speed ratio per step: 1 = moves with the page, 0 = stays put, other = parallax.
    let pinRun = 0, pinStart = null, bestPin = null;
    const ratios = [];
    let leftMove = 0, leftDir = 0, leftMono = true;
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], b = pts[k];
      const ds = b.sy - a.sy;
      if (ds <= 0 || !inView(a) || !inView(b)) {
        pinRun = 0;
        continue;
      }
      const ratio = (vt(a) - vt(b)) / ds;
      if (Math.abs(ratio) < 0.05) {
        if (!pinRun) pinStart = a.sy;
        pinRun += ds;
        if (!bestPin || pinRun > bestPin.distance) bestPin = { from: pinStart, to: b.sy, distance: pinRun };
      } else {
        pinRun = 0;
        ratios.push(ratio);
      }
      const dl = b.r[2] - a.r[2];
      if (Math.abs(dl) > 1) {
        const sg = Math.sign(dl);
        if (leftDir && sg !== leftDir) leftMono = false;
        leftDir = sg;
        leftMove += Math.abs(dl);
      }
    }
    if (bestPin && bestPin.distance >= vh * 0.4 && pts[0].r[4] > 40) {
      pinned.push({ id, el: d.el, css: d.position === 'sticky' ? 'position: sticky' : 'pinned by script', scrollFrom: bestPin.from, scrollTo: bestPin.to, pinnedForPx: Math.round(bestPin.distance), height: pts[0].r[4] });
    }
    if (ratios.length >= 4) {
      const sorted = [...ratios].sort((a, b) => a - b);
      const med = sorted[Math.floor(sorted.length / 2)];
      if (Math.abs(med - 1) > 0.06 && med > 0.05 && med < 3) parallax.push({ id, el: d.el, tag: d.tag, speed: +med.toFixed(2), meaning: med < 1 ? `moves at ${Math.round(med * 100)}% of scroll speed (slower: background layer)` : `moves at ${Math.round(med * 100)}% of scroll speed (faster: foreground layer)` });
    }
    if (leftMove > 150 && leftMono) horizontal.push({ id, el: d.el, movedPx: Math.round(leftMove), direction: leftDir < 0 ? 'left' : 'right' });

    // Opacity / transform / clip changes while in view.
    const chSteps = [];
    for (let k = 1; k < pts.length; k++) if (motionChanged(pts[k - 1].r, pts[k].r) && (inView(pts[k]) || inView(pts[k - 1]))) chSteps.push(k);
    if (!chSteps.length) continue;
    const isParallax = parallax.length && parallax[parallax.length - 1].id === id;
    const a = pts[chSteps[0] - 1].r;
    const z = pts[chSteps[chSteps.length - 1]].r;
    const A = parseTransform(a[6]), Z = parseTransform(z[6]);
    const parts = [];
    if (Math.abs(a[5] - z[5]) > 0.1) parts.push(a[5] < z[5] ? 'fade in' : 'fade out');
    if (!isParallax && (Math.abs(A.ty - Z.ty) > 4 || Math.abs(A.tx - Z.tx) > 4)) parts.push('slide ' + (Math.abs(Z.ty - A.ty) >= Math.abs(Z.tx - A.tx) ? (Z.ty < A.ty ? 'up' : 'down') : Z.tx < A.tx ? 'left' : 'right'));
    if (Math.abs(A.sx - Z.sx) > 0.03) parts.push(A.sx < Z.sx ? 'scale up' : 'scale down');
    if (Math.abs(A.rot - Z.rot) > 2) parts.push('rotate');
    if (a[7] !== z[7]) parts.push('mask / clip reveal');
    if (!parts.length) continue;
    const triggerAt = Math.round(((pts[chSteps[0]].r[1] - pts[chSteps[0]].sy) / vh) * 100);
    const scrollSpan = pts[chSteps[chSteps.length - 1]].sy - pts[chSteps[0] - 1].sy;
    const entry = {
      id,
      el: d.el,
      parent: d.parent,
      text: d.text,
      what: parts.join(' + '),
      triggerViewportPct: triggerAt,
      startScrollY: pts[chSteps[0] - 1].sy,
      start: pts[chSteps[0] - 1].sy,
      from: { opacity: a[5], transform: a[6] || 'none', clip: a[7] || undefined },
      to: { opacity: z[5], transform: z[6] || 'none', clip: z[7] || undefined },
      timeBased: timeBased.has(id),
    };
    // Changes over many scroll steps = scrubbed; if it also coasts when scrolling stops, the scrub is smoothed.
    if (chSteps.length > 6) scrubbed.push({ ...entry, overScrollPx: scrollSpan, steps: chSteps.length, smoothed: timeBased.has(id) });
    else if (timeBased.has(id) || chSteps.length <= 3) reveals.push(entry);
    else scrubbed.push({ ...entry, overScrollPx: scrollSpan, steps: chSteps.length });
  }
  // Staggers among reveals: siblings revealed at the same scroll point.
  const staggerGroups = findStaggers(reveals.map((r) => ({ ...r, start: r.startScrollY }))).map((g) => ({ ...g, note: 'siblings revealed together; exact delay per item is in cssAndWebAnimations / gsapCalls when available' }));
  const keep = (arr, n) => arr.slice(0, n);
  // Drop children that only move because their parent moves, and duplicate text readings from wrappers.
  const hEls = new Set(horizontal.map((h) => h.el));
  const horizontalTop = horizontal.filter((h) => !hEls.has(described[h.id]?.parent));
  const textByEnd = new Map();
  for (const t of text) {
    const endDigits = String(t.values[t.values.length - 1]).replace(/\D/g, '').slice(-6);
    const k = t.kind + ':' + endDigits;
    const len = String(t.values[t.values.length - 1]).length;
    if (!textByEnd.has(k) || String(textByEnd.get(k).values.at(-1)).length > len) textByEnd.set(k, t);
  }
  return {
    pinned: keep(dedupeByRange(pinned), 20),
    parallax: keep(parallax.sort((a, b) => Math.abs(1 - b.speed) - Math.abs(1 - a.speed)), 25),
    horizontal: keep(horizontalTop.map((h) => ({ ...h, movesWithIt: horizontal.length - horizontalTop.length })), 10),
    reveals: keep(reveals, 80),
    staggers: staggerGroups,
    scrubbed: keep(scrubbed, 40),
    fixedLinked: keep(fixedLinked, 10),
    text: keep([...textByEnd.values()], 10),
    counts: { pinned: pinned.length, parallax: parallax.length, horizontal: horizontal.length, reveals: reveals.length, scrubbed: scrubbed.length },
  };
}

// Many children of one pinned section all look pinned: keep the tallest per scroll range.
function dedupeByRange(list) {
  const m = new Map();
  for (const p of list) {
    const k = Math.round(p.scrollFrom / 50) + ':' + Math.round(p.scrollTo / 50);
    if (!m.has(k) || m.get(k).height < p.height) m.set(k, { ...p, childrenPinned: (m.get(k)?.childrenPinned || 0) + 1 });
    else m.get(k).childrenPinned++;
  }
  return [...m.values()];
}
