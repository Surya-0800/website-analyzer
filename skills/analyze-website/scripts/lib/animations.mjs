// Animations that run on their own over time: intro/load sequences, loops, timed text, media and canvas.
import fs from 'node:fs';
import path from 'node:path';
import { newContext, sleep, writeJson, parseTransform, WIDTHS, HEIGHTS } from './util.mjs';

// Sample tracked elements in view every `interval` ms for `ms` ms, without scrolling.
export async function sampleIdle(page, ms, { interval = 100, track = true, anims = true } = {}) {
  const samples = [];
  const animLog = [];
  const end = Date.now() + ms;
  let n = 0;
  while (Date.now() < end) {
    const s = await page
      .evaluate(
        ([doTrack]) => {
          if (!window.__wa) return null;
          if (doTrack) window.__wa.track();
          return window.__wa.sample(true);
        },
        [track && n % 5 === 0]
      )
      .catch(() => null);
    if (s) samples.push(s);
    if (anims && n % 5 === 0) {
      const a = await page.evaluate(() => (window.__wa ? window.__wa.anims() : [])).catch(() => []);
      for (const x of a) animLog.push({ ...x, t: s ? s.t : 0 });
    }
    n++;
    await sleep(interval);
  }
  return { samples, animLog };
}

const changed = (a, b) => {
  if (!a || !b) return [];
  const out = [];
  const A = parseTransform(a[6]);
  const B = parseTransform(b[6]);
  if (Math.abs(A.tx - B.tx) > 1 || Math.abs(A.ty - B.ty) > 1) out.push('translate');
  if (Math.abs(A.sx - B.sx) > 0.01 || Math.abs(A.sy - B.sy) > 0.01) out.push('scale');
  if (Math.abs(A.rot - B.rot) > 0.5) out.push('rotate');
  if (Math.abs(a[5] - b[5]) > 0.02) out.push('opacity');
  if (a[7] !== b[7]) out.push('clip-path');
  if (a[8] !== b[8]) out.push('text');
  if (a[9] !== b[9]) out.push('visibility');
  if ((a[10] || '') !== (b[10] || '')) out.push('translate');
  if (!out.includes('translate') && (Math.abs(a[1] - b[1]) > 1 || Math.abs(a[2] - b[2]) > 1)) out.push('position');
  if (Math.abs(a[3] - b[3]) > 2 || Math.abs(a[4] - b[4]) > 2) out.push('size');
  return out;
};

// Combine text effects from sampling with those from the text watcher; one entry per element.
export const mergeText = (sampled = [], watched = []) => {
  const m = new Map();
  for (const w of watched) {
    const kind = textKind(w.values);
    // Typewriter: the full words are the longest strings before the text shrinks again.
    let words = kind === 'typewriter' ? [...new Set(w.values.filter((v, i) => i === w.values.length - 1 || w.values[i + 1].length < v.length))] : undefined;
    if (words) words = words.filter((x) => !words.some((y) => y !== x && y.startsWith(x))); // drop half-typed words
    const vals = w.values.length > 12 ? [...w.values.slice(0, 6), '…', ...w.values.slice(-5)] : w.values;
    m.set(w.el, { el: w.el, kind, values: vals, words, start: w.first, lastChange: w.last, changes: w.count, msPerChange: w.count > 1 ? Math.round((w.last - w.first) / (w.count - 1)) : undefined });
  }
  for (const t of sampled) if (![...m.keys()].some((k) => k === t.el || k.endsWith(t.el) || t.el.endsWith(k))) m.set(t.el, t);
  // Wrappers repeat their child's text: keep the innermost element.
  const list = [...m.values()];
  return list.filter((t) => !list.some((o) => o !== t && o.el.startsWith(t.el + ' > ')));
};

export const textKind = (values) => {
  const nums = values.map((v) => parseFloat(String(v).replace(/[^\d.]/g, ''))).filter((x) => !isNaN(x));
  if (nums.length >= 3 && nums.length >= values.length - 1 && nums.every((x, j) => j === 0 || x >= nums[j - 1])) return 'number counter';
  if (values.length >= 3 && values.some((v, j) => j > 0 && v && values[j - 1] && (v.startsWith(values[j - 1]) || values[j - 1].startsWith(v)))) return 'typewriter';
  if (values.length >= 2) return 'rotating words';
  return 'text changes';
};

const dirWord = (dx, dy) => {
  if (Math.abs(dy) >= Math.abs(dx)) return dy < 0 ? 'up' : 'down';
  return dx < 0 ? 'left' : 'right';
};

// Turn idle samples into entrances, loops, text effects, removals and preloaders.
export const infiniteSet = (animLog) => new Set(animLog.filter((a) => a.iterations === null || a.iterations === Infinity || a.iterations > 50).map((a) => a.el));

export function analyzeIdle(samples, described, { vw = 1440, vh = 900, infinite = new Set() } = {}) {
  const series = new Map();
  samples.forEach((s, i) => {
    for (const r of s.rows) {
      if (!series.has(r[0])) series.set(r[0], []);
      series.get(r[0]).push({ i, t: s.t, r });
    }
  });
  const last = samples.length - 1;
  const entrances = [], loops = [], text = [], removed = [], preloaders = [];
  for (const [id, pts] of series) {
    const d = described[id] || {};
    // Preloader: a large overlay present early that goes away.
    const first = pts[0].r;
    const big = first[3] * first[4] >= 0.75 * vw * vh;
    if (big && (d.position === 'fixed' || d.position === 'absolute') && pts[0].i < samples.length / 2) {
      const lastPt = pts[pts.length - 1];
      const gone = lastPt.i < last - 2 || lastPt.r[5] < 0.05 || lastPt.r[9] === 0 || lastPt.r[1] - samples[lastPt.i].sy > vh - 5 || lastPt.r[1] + lastPt.r[4] - samples[lastPt.i].sy < 5;
      if (gone) {
        const goneAt = pts.find((p) => p.r[5] < 0.05 || p.r[9] === 0) || lastPt;
        // Something that vanishes the moment it is seen is a swap, not a preloader.
        if (goneAt.t - pts[0].t < 200) continue;
        preloaders.push({ id, el: d.el, visibleFrom: pts[0].t, goneAt: goneAt.t, how: lastPt.i < last - 2 ? 'removed from page' : lastPt.r[5] < 0.05 ? 'fades out' : 'slides away' });
        continue;
      }
    }
    if (pts[pts.length - 1].i < last - 2 && pts.length > 3) removed.push({ id, el: d.el, at: pts[pts.length - 1].t });

    const ch = [];
    for (let k = 1; k < pts.length; k++) {
      const c = changed(pts[k - 1].r, pts[k].r);
      if (c.length) ch.push({ k, t: pts[k].t, props: c });
    }
    if (!ch.length) continue;
    const props = [...new Set(ch.flatMap((c) => c.props))];

    if (props.includes('text')) {
      const values = [...new Set(pts.map((p) => p.r[8]).filter((v) => v !== undefined))].slice(0, 12);
      text.push({ id, el: d.el, kind: textKind(values), values, start: ch[0].t, lastChange: ch[ch.length - 1].t, changes: ch.length });
      if (props.length === 1) continue;
    }

    const span = pts[pts.length - 1].t - pts[0].t || 1;
    const stillMoving = ch[ch.length - 1].k >= pts.length - 3;
    const busy = ch.length >= Math.max(6, (pts.length - 1) * 0.35);
    const A = parseTransform(pts[0].r[6]);
    const Z = parseTransform(pts[pts.length - 1].r[6]);
    const cssLoop = infinite.has(d.el);
    if ((stillMoving && busy) || cssLoop) {
      // Loop: describe its kind from the transform series.
      const txs = pts.map((p) => parseTransform(p.r[6]).tx + p.r[2]);
      const tys = pts.map((p) => parseTransform(p.r[6]).ty);
      const rots = pts.map((p) => parseTransform(p.r[6]).rot);
      const ops = pts.map((p) => p.r[5]);
      const turns = (arr) => arr.slice(2).filter((v, j) => Math.sign(arr[j + 1] - arr[j]) !== Math.sign(v - arr[j + 1]) && Math.abs(v - arr[j + 1]) > 0.01).length;
      const range = (arr) => Math.max(...arr) - Math.min(...arr);
      let kind = 'continuous motion';
      let detail = {};
      if (range(txs) > 40 && turns(txs) <= 2) {
        kind = 'marquee / horizontal loop';
        detail = { pxPerSecond: Math.round((Math.abs(txs[txs.length - 1] - txs[0]) / span) * 1000), direction: txs[txs.length - 1] < txs[0] ? 'left' : 'right' };
      } else if (range(rots) > 5 && turns(rots) <= 2) {
        kind = 'rotation loop';
        detail = { degPerSecond: Math.round((Math.abs(rots[rots.length - 1] - rots[0]) / span) * 1000) };
      } else if (range(tys) > 3 && turns(tys) >= 1) {
        kind = 'floating / bobbing';
        detail = { amplitudePx: Math.round(range(tys)), approxPeriodMs: Math.round((span * 2) / Math.max(1, turns(tys))) };
      } else if (range(ops) > 0.1) {
        kind = 'pulse / fade loop';
        detail = { opacityRange: [Math.min(...ops), Math.max(...ops)] };
      }
      loops.push({ id, el: d.el, kind, props, ...detail, ...(cssLoop ? { definedAs: 'infinite CSS / Web Animation (exact timing in the animation list)' } : {}) });
    } else {
      const a = pts[Math.max(0, ch[0].k - 1)].r;
      const z = pts[pts.length - 1].r;
      const dx = Z.tx - A.tx + (z[2] - a[2]);
      const dy = Z.ty - A.ty;
      const parts = [];
      if (props.includes('opacity')) parts.push(a[5] < z[5] ? 'fade in' : 'fade out');
      if (props.includes('translate') || props.includes('position')) parts.push('slide ' + dirWord(dx, dy));
      if (props.includes('scale')) parts.push(A.sx < Z.sx ? 'scale up' : 'scale down');
      if (props.includes('rotate')) parts.push('rotate');
      if (props.includes('clip-path')) parts.push('mask / clip reveal');
      if (props.includes('visibility')) parts.push('appears');
      entrances.push({
        id,
        el: d.el,
        parent: d.parent,
        text: d.text,
        what: parts.join(' + ') || props.join(', '),
        props,
        start: Math.max(0, ch[0].t - 100),
        end: ch[ch.length - 1].t,
        from: { opacity: a[5], transform: a[6] || 'none', clip: a[7] || undefined },
        to: { opacity: z[5], transform: z[6] || 'none', clip: z[7] || undefined },
        distancePx: Math.round(Math.hypot(dx, dy)) || undefined,
      });
    }
  }
  entrances.sort((a, b) => a.start - b.start);
  const kept = dropCarried(entrances, described);
  return { entrances: kept, staggers: findStaggers(kept), loops: foldLoops(loops, described), text: foldText(text, described), removed: removed.slice(0, 30), preloaders };
}

// One moving strip is one loop. Children that only travel because a parent loops (their own
// transform and opacity never change) are folded into the outermost looping ancestor, and marquee
// entries left over that move the same way at the same speed (a strip whose track is not tracked)
// collapse into one line.
const MOVE_OWN = ['opacity', 'translate', 'scale', 'rotate', 'clip-path', 'visibility'];
export function foldLoops(loops, described) {
  const ownMove = (l) => (l.props || []).some((p) => MOVE_OWN.includes(p));
  const byId = new Map(loops.map((l) => [l.id, l]));
  const anc = (id) => (described[id] || {}).anc || 0;
  const kept = [];
  for (const l of loops) {
    if (!ownMove(l) && !l.definedAs) {
      let host = null;
      for (let a = anc(l.id), n = 0; a && n < 40; a = anc(a), n++) if (byId.has(a)) host = byId.get(a);
      if (host) {
        host.carries = (host.carries || 0) + 1;
        continue;
      }
    }
    kept.push(l);
  }
  const out = [];
  const same = new Map();
  for (const l of kept) {
    if (l.kind !== 'marquee / horizontal loop') {
      out.push(l);
      continue;
    }
    const key = `${l.direction}:${Math.round(l.pxPerSecond / 4)}`;
    const first = same.get(key);
    if (first) {
      first.alsoMoving = (first.alsoMoving || 0) + 1 + (l.carries || 0);
      continue;
    }
    same.set(key, l);
    out.push(l);
  }
  // Identical siblings (same element description doing the same motion) print once, with a count.
  const seen = new Map();
  return out.filter((l) => {
    const key = [l.kind, l.el, l.pxPerSecond, l.direction, l.degPerSecond, l.amplitudePx && Math.round(l.amplitudePx / 10)].join('|');
    const first = seen.get(key);
    if (first) {
      first.count = (first.count || 1) + 1;
      first.carries = (first.carries || 0) + (l.carries || 0) || undefined;
      return false;
    }
    seen.set(key, l);
    return true;
  });
}

// A text effect is often seen twice: on the element and on a wrapper around it. Keep the outer one.
export function foldText(text, described) {
  const anc = (id) => (described[id] || {}).anc || 0;
  const end = (t) => t.values[t.values.length - 1];
  const byId = new Map(text.map((t) => [t.id, t]));
  return text.filter((t) => {
    for (let a = anc(t.id), n = 0; a && n < 40; a = anc(a), n++) {
      const o = byId.get(a);
      if (o && end(o) === end(t)) return false;
    }
    return true;
  });
}

// Children that only move because an ancestor animates (their own opacity and transform never
// change) are not separate animations. Drop them and count them on the ancestor instead.
const OWN = ['opacity', 'translate', 'scale', 'rotate', 'clip-path', 'visibility', 'text'];
export function dropCarried(list, described) {
  const own = (e) => (e.props || []).some((p) => OWN.includes(p));
  const byId = new Map(list.map((e) => [e.id, e]));
  const anc = (id) => (described[id] || {}).anc || 0;
  const kept = [];
  for (const e of list) {
    if (!own(e)) {
      let host = null;
      for (let a = anc(e.id), n = 0; a && n < 40; a = anc(a), n++) {
        const h = byId.get(a);
        if (h && own(h) && h.start <= e.start + 100 && h.end + 100 >= e.start) {
          host = h;
          break;
        }
      }
      if (host) {
        host.carries = (host.carries || 0) + 1;
        continue;
      }
    }
    kept.push(e);
  }
  return kept;
}

// Siblings that start one after another at a steady step.
export function findStaggers(items) {
  const byParent = new Map();
  for (const e of items) {
    if (!e.parent) continue;
    if (!byParent.has(e.parent)) byParent.set(e.parent, []);
    byParent.get(e.parent).push(e);
  }
  const out = [];
  for (const [parent, list] of byParent) {
    if (list.length < 3) continue;
    const starts = list.map((x) => x.start).sort((a, b) => a - b);
    const steps = starts.slice(1).map((s, i) => s - starts[i]).filter((s) => s > 0);
    if (steps.length < 2) continue;
    const avg = steps.reduce((a, b) => a + b, 0) / steps.length;
    out.push({ parent, count: list.length, what: list[0].what, approxStepMs: Math.round(avg), firstStart: starts[0], note: 'timing measured at 100 ms resolution' });
  }
  return out;
}

export const uniqueAnims = (log) => {
  const m = new Map();
  for (const a of log) {
    const k = a.el + '|' + a.name + '|' + a.kind + '|' + a.delay;
    if (!m.has(k)) m.set(k, { ...a, firstSeen: a.t });
  }
  return [...m.values()];
};

const mediaInPage = () => {
  const wa = window.__wa;
  const d = (el) => (wa ? wa.desc(el) : el.tagName);
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top + scrollY) };
  };
  return {
    videos: [...document.querySelectorAll('video')].slice(0, 20).map((v) => ({ el: d(v), src: (v.currentSrc || v.src || '').slice(0, 200), autoplay: v.autoplay, loop: v.loop, muted: v.muted, controls: v.controls, ...rect(v) })),
    canvases: [...document.querySelectorAll('canvas')].slice(0, 20).map((c) => ({ el: d(c), context: c.__waType || 'unknown', ...rect(c) })),
    lottie: [...document.querySelectorAll('lottie-player, dotlottie-player, dotlottie-wc, [data-animation-type=lottie], [data-lottie]')].slice(0, 20).map((l) => ({ el: d(l), src: (l.getAttribute('src') || l.getAttribute('data-src') || '').slice(0, 200), ...rect(l) })),
    spline: [...document.querySelectorAll('spline-viewer')].map((s) => ({ el: d(s), url: s.getAttribute('url') })),
    iframes: [...document.querySelectorAll('iframe')].slice(0, 15).map((f) => ({ el: d(f), src: (f.src || '').slice(0, 200), ...rect(f) })),
    gifs: [...document.images].filter((i) => /\.gif(\?|$)/i.test(i.currentSrc || i.src)).slice(0, 20).map((i) => ({ el: d(i), src: (i.currentSrc || i.src).slice(0, 200) })),
    svgAnimations: document.querySelectorAll('animate, animateTransform, animateMotion').length,
    canvasContexts: wa ? wa.canvases : [],
  };
};

// Load the page fresh, record video, and sample everything for `ms` milliseconds without scrolling.
export async function captureLoad(browser, url, dir, { ms = 8000 } = {}) {
  const videoDir = path.join(dir, 'video', 'tmp-load');
  fs.mkdirSync(videoDir, { recursive: true });
  const ctx = await newContext(browser, { width: WIDTHS.desktop, height: HEIGHTS.desktop, video: videoDir });
  const page = await ctx.newPage();
  const started = Date.now(); // the video starts about here
  await page.goto(url, { waitUntil: 'commit', timeout: 60000 });
  await page.waitForFunction(() => !!window.__wa && !!document.body, null, { timeout: 15000 }).catch(() => {});
  // Measured times count from the page's own start, which comes later than the video's first frame.
  const pageZero = await page.evaluate(() => performance.timeOrigin + (window.__wa ? window.__wa.t0 : 0)).catch(() => started);
  const videoOffsetMs = Math.max(0, Math.round(pageZero - started));
  const { samples, animLog } = await sampleIdle(page, ms, { interval: 100 });
  const described = await page.evaluate(() => window.__wa.describeTracked()).catch(() => ({}));
  const mutations = await page.evaluate(() => window.__wa.mutations().slice(0, 400)).catch(() => []);
  const gsap = await page.evaluate(() => window.__wa.gsap.slice(0, 600)).catch(() => []);
  const scrollTriggers = await page.evaluate(() => window.__wa.scrollTriggers()).catch(() => []);
  const media = await page.evaluate(mediaInPage).catch(() => ({}));
  const textChanges = await page.evaluate(() => window.__wa.textChanges()).catch(() => []);
  const video = page.video();
  await ctx.close();
  let videoFile = null;
  if (video) {
    const src = await video.path().catch(() => null);
    if (src && fs.existsSync(src)) {
      videoFile = path.join('video', 'load.webm');
      fs.renameSync(src, path.join(dir, videoFile));
    }
  }
  fs.rmSync(videoDir, { recursive: true, force: true });
  const analysis = analyzeIdle(samples, described, { vw: WIDTHS.desktop, vh: HEIGHTS.desktop, infinite: infiniteSet(animLog) });
  analysis.text = mergeText(analysis.text, textChanges);
  const out = {
    url,
    sampledMs: ms,
    samplesTaken: samples.length,
    videoOffsetMs,
    note: 'Times are milliseconds from page start. The raw video starts videoOffsetMs earlier; extracted frames and load contact sheets are already shifted to page time.',
    ...analysis,
    cssAndWebAnimations: uniqueAnims(animLog).slice(0, 120),
    gsapCalls: gsap,
    scrollTriggers,
    mutations: mutations.filter((m) => m.count > 1 || m.first < ms).slice(0, 200),
    media,
    video: videoFile,
    wallMs: Date.now() - started,
  };
  writeJson(path.join(dir, 'animations-load.json'), out);
  return out;
}
