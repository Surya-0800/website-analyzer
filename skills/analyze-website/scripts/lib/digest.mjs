// Condense every capture file into one readable digest.md for Claude to analyse.
import fs from 'node:fs';
import path from 'node:path';
import { readJson, parseTransform } from './util.mjs';

// How many more elements a loop line stands for.
const loopExtra = (l) => `${l.count > 1 ? ` · ×${l.count} identical elements` : ''}${l.carries ? ` · +${l.carries} child element(s) move with it` : ''}${l.alsoMoving ? ` · +${l.alsoMoving} more element(s) moving the same way at this speed` : ''}`;
const fmtBytes = (n) => (n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.round(n / 1e3) + ' KB');
const list = (arr, fn, max = 12) => (arr && arr.length ? arr.slice(0, max).map(fn).join('\n') : '- none found');
const tf = (t) => {
  if (!t || t === 'none') return 'none';
  const p = parseTransform(t);
  const parts = [];
  if (Math.abs(p.tx) > 0.5 || Math.abs(p.ty) > 0.5) parts.push(`translate(${Math.round(p.tx)}px, ${Math.round(p.ty)}px)`);
  if (Math.abs(p.sx - 1) > 0.01) parts.push(`scale(${p.sx.toFixed(2)})`);
  if (Math.abs(p.rot) > 0.5) parts.push(`rotate(${Math.round(p.rot)}deg)`);
  return parts.join(' ') || 'none';
};
const fromTo = (x) => `opacity ${x.from.opacity} → ${x.to.opacity}, transform ${tf(x.from.transform)} → ${tf(x.to.transform)}${x.from.clip || x.to.clip ? `, clip ${x.from.clip || 'none'} → ${x.to.clip || 'none'}` : ''}`;
const ms = (v) => (typeof v === 'number' ? Math.round(v) + 'ms' : v);

// Relative luminance contrast between two rgb() strings. Other color formats are returned as written
// (captures from 0.2.0 on are already converted to rgb in the browser).
const isRgb = (s) => /^rgba?\(/.test(String(s || '').trim());
const rgb = (s) => (String(s).match(/[\d.]+/g) || []).slice(0, 3).map(Number);
const lum = ([r, g, b]) => {
  const f = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a, b) => {
  if (!isRgb(a) || !isRgb(b)) return '?';
  try {
    const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((m, n) => n - m);
    return ((x + 0.05) / (y + 0.05)).toFixed(1);
  } catch {
    return '?';
  }
};
const toHex = (s) => {
  if (!s || /rgba\(0, 0, 0, 0\)|transparent/.test(s)) return 'transparent';
  if (!isRgb(s)) return s;
  const v = rgb(s);
  if (v.length < 3) return s;
  const a = (s.match(/[\d.]+/g) || [])[3];
  const hex = '#' + v.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');
  return a !== undefined && +a < 1 ? `${hex} @ ${Math.round(a * 100)}%` : hex;
};

const textLine = (t) => `- ${t.kind} · ${t.el}${t.words ? ` · words: ${t.words.map((w) => JSON.stringify(w)).join(', ')}` : ''} · ${t.values.slice(0, 12).map((v) => JSON.stringify(v)).join(' → ')}${t.msPerChange ? ` · about ${t.msPerChange}ms per change` : ''}`;

// One readable line per GSAP call; skips GSAP's own internal tweens on plain objects.
const gsapLines = (calls) =>
  calls
    .filter((g) => !(g.targets && /^object/.test(g.targets.selector) && g.to && 'totalProgress' in g.to))
    .map((g) => {
      if (g.method === 'timeline') return `- ${g.t}ms timeline${g.defaults ? ` · defaults ${JSON.stringify(g.defaults)}` : ''}${g.repeat !== undefined ? ` · repeat ${g.repeat}` : ''}${g.scrollTrigger ? ` · scrollTrigger ${JSON.stringify(g.scrollTrigger)}` : ''}`;
      const isFrom = /(^|\.)from$/.test(g.method);
      const vals = isFrom ? `from ${JSON.stringify(g.to)} to its normal state` : `${g.from ? `from ${JSON.stringify(g.from)} ` : ''}to ${JSON.stringify(g.to)}`;
      const st = g.scrollTrigger || g.timelineScrollTrigger;
      return `- ${g.t}ms ${g.method} ${g.targets ? `${g.targets.selector} (${g.targets.count})` : ''} · duration ${g.duration ?? 'default'} delay ${g.delay ?? 0} ease ${g.ease ?? 'default'}${g.stagger ? ` stagger ${JSON.stringify(g.stagger)}` : ''}${g.position !== undefined ? ` at ${JSON.stringify(g.position)}` : ''}${g.repeat ? ` repeat ${g.repeat}${g.yoyo ? ' yoyo' : ''}` : ''} · ${vals}${st ? ` · scrollTrigger ${JSON.stringify(st)}` : ''}`;
    });

export function writeDigest(out, meta) {
  const L = [];
  L.push(`# Website Analyzer digest: ${meta.host}`, '');
  L.push(`Captured ${meta.startedAt} · ${meta.pages.length} page(s) · mode ${meta.quick ? 'quick' : 'full'}`, '');
  L.push('All paths below are relative to this folder. Look at the screenshots and contact sheets before writing the report.', '');
  if (meta.errors.length) L.push('## Capture problems', '', ...meta.errors.map((e) => `- ${e.page} / ${e.stage}: ${e.error}`), '');

  const home = meta.pages[0];
  const hdir = home ? path.join(out, home.dir) : null;
  const cap = hdir ? readJson(path.join(hdir, 'capture.json'), {}) : {};
  const st = hdir ? readJson(path.join(hdir, 'styles.json'), {}) : {};
  const d = st.desktop || {};

  // Site-wide: stack, fonts, tokens (from the home page).
  L.push('## Stack and libraries', '');
  L.push(`- Platform / framework: ${cap.stack?.length ? cap.stack.join(', ') : 'not detected'}${cap.generator ? ` (generator: ${cap.generator})` : ''}`);
  L.push(`- Motion and UI libraries: ${cap.libs?.length ? cap.libs.join(', ') : 'none detected (animations may be plain CSS or custom JS)'}`);
  const css = st.css || {};
  L.push(`- CSS features: scroll-driven animations ${css.scrollDrivenCss ? 'yes' : 'no'} · scroll-snap ${css.scrollSnap ? 'yes' : 'no'} · container queries ${css.containerQueries ? 'yes' : 'no'} · view transitions ${css.viewTransitions ? 'yes' : 'no'} · prefers-reduced-motion rules: ${css.reducedMotionRules || 0}`);
  L.push(`- Page weight (home): ${fmtBytes(cap.network?.totalBytes || 0)} over ${cap.network?.requests || 0} requests · ${Object.entries(cap.network?.bytesByType || {}).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k} ${fmtBytes(v)}`).join(', ')}`, '');

  L.push('## Fonts', '');
  L.push(`- Families used for text (by element count): ${(d.fontFamiliesUsed || []).map((f) => `${f.value} (${f.weight})`).join(', ') || '?'}`);
  L.push(`- Source: ${st.fontSources?.googleFonts ? 'Google Fonts' : ''}${st.fontSources?.adobeFonts ? ' Adobe Fonts' : ''}${!st.fontSources?.googleFonts && !st.fontSources?.adobeFonts ? 'self-hosted or system' : ''}`);
  const faces = [...new Map([...(css.fontFaces || []), ...(d.fontFaces || [])].map((f) => [f.family + (f.weight || ''), f])).values()];
  L.push(`- @font-face entries: ${faces.slice(0, 20).map((f) => `${f.family} ${f.weight || ''}${f.src ? ` [${f.src.split('/').pop().slice(0, 50)}]` : ''}`).join('; ') || 'none'}`);
  L.push(`- Font files loaded: ${(cap.network?.fonts || []).slice(0, 12).map((f) => f.url.split('/').pop().split('?')[0]).join(', ') || 'none seen'}`, '');

  L.push('## Type scale (desktop, most common style per role)', '', '| Role | Family | Size | Weight | Line height | Letter spacing | Case | Sample |', '|---|---|---|---|---|---|---|---|');
  for (const [role, arr] of Object.entries(d.type || {})) {
    const t = arr[0];
    L.push(`| ${role} | ${t.fontFamily.split(',')[0].replace(/["']/g, '')} | ${t.fontSize} | ${t.fontWeight} | ${t.lineHeight} | ${t.letterSpacing} | ${t.textTransform} | ${t.sample.replace(/\|/g, '/')} |`);
  }
  for (const bp of ['tablet', 'mobile']) {
    const ty = st[bp]?.type;
    if (ty) L.push('', `${bp}: ` + Object.entries(ty).filter(([r]) => /^h[1-3]$|body/.test(r)).map(([r, a]) => `${r} ${a[0].fontSize}/${a[0].lineHeight}`).join(' · '));
  }
  L.push('');

  L.push('## Color', '');
  L.push('Text colors (weighted by amount of text):', list(d.colors?.text, (c) => `- ${toHex(c.value)} (${c.weight})`, 10));
  L.push('', 'Background colors (weighted by area):', list(d.colors?.background, (c) => `- ${toHex(c.value)} (${c.weight})`, 10));
  L.push('', 'Gradients:', list(d.colors?.gradients, (c) => `- ${c.value}`, 6));
  L.push('', 'Borders:', list(d.colors?.border, (c) => `- ${c.value} (${c.weight})`, 6));
  if (d.a11y) {
    const pairs = d.a11y.textPairs?.length ? d.a11y.textPairs : [{ color: d.a11y.bodyColor, background: d.a11y.bodyBackground, over: d.a11y.bodyBackgroundSource }];
    L.push('', 'Body text contrast (paragraphs, against the first solid background behind them):');
    for (const t of pairs)
      L.push(
        t.background
          ? `- ${toHex(t.color)} on ${toHex(t.background)}: ${contrast(t.color, t.background)}:1${t.sample ? ` · "${t.sample.slice(0, 40)}"` : ''} (4.5 needed)`
          : `- ${toHex(t.color)} over an ${t.over || 'image or gradient'}: contrast not measurable, check the screenshot${t.sample ? ` · "${t.sample.slice(0, 40)}"` : ''}`
      );
  }
  const vars = Object.entries(d.cssVariables || {});
  if (vars.length) L.push('', `CSS variables on :root (${vars.length}, first 40):`, ...vars.slice(0, 40).map(([k, v]) => `- ${k}: ${v}`));
  L.push('');

  L.push('## Spacing, shape, layout', '');
  L.push(`- Spacing values (most used): ${(d.spacing || []).slice(0, 16).map((s) => s.value).join(', ')}`);
  L.push(`- Gaps: ${(d.gaps || []).map((s) => s.value).join(', ') || 'none'}`);
  L.push(`- Corner radius: ${(d.radius || []).map((s) => `${s.value} (${s.weight})`).join(', ') || 'square corners'}`);
  L.push(`- Shadows: ${(d.shadows || []).map((s) => s.value).join(' | ') || 'none'}`);
  L.push(`- Container max-widths: ${(d.layout?.maxWidths || []).map((s) => s.value).join(', ') || 'none found'} · centred content widths: ${(d.layout?.contentWidths || []).map((s) => s.value).join(', ') || '?'}`);
  L.push(`- Grids: ${(d.layout?.grids || []).map((s) => `${s.value} ×${s.weight}`).join('; ') || 'none'} · flex containers: ${d.layout?.flexCount || 0}`);
  L.push(`- Sticky: ${(d.layout?.sticky || []).join(', ') || 'none'} · fixed: ${(d.layout?.fixed || []).map((f) => `${f.el} ${f.w}×${f.h}`).join(', ') || 'none'}`);
  L.push(`- Effects: filters ${(d.effects?.filters || []).map((f) => f.value).join(', ') || 'none'} · blend modes ${(d.effects?.blendModes || []).map((f) => f.value).join(', ') || 'none'}`);
  L.push(`- Breakpoints in CSS: ${(css.breakpoints || []).map((b) => `${b.px}px (${b.rules})`).join(', ') || 'none found'}`, '');

  L.push('## CSS motion definitions', '');
  L.push('Transitions (property duration easing delay):', list(d.transitions, (t) => `- ${t.value} ×${t.weight}`, 12));
  L.push('', 'Easing curves in CSS:', list(css.easings, (e) => `- ${e.value} ×${e.count}`, 8));
  L.push('', '@keyframes:', list(css.keyframes, (k) => `- ${k.name}: ${k.body.slice(0, 160)}`, 20), '');

  // Per page.
  for (const p of meta.pages) {
    const dir = path.join(out, p.dir);
    const c = readJson(path.join(dir, 'capture.json'), {});
    const la = readJson(path.join(dir, 'animations-load.json'), {});
    const sc = readJson(path.join(dir, 'scroll.json'), {});
    const mo = readJson(path.join(dir, 'mouse.json'), null);
    const fr = readJson(path.join(dir, 'frames.json'), {});
    const P = (f) => (f ? path.join(p.dir, f) : '');
    L.push(`---`, '', `# Page: ${p.slug} (${p.url})`, '');
    L.push(`Title: ${c.title || ''} · height ${c.pageHeight || '?'}px · first screen: ${P(c.screenshots?.firstScreen)}`);
    L.push(`Full page: desktop ${P(c.screenshots?.full?.desktop)} · tablet ${P(c.screenshots?.full?.tablet)} · mobile ${P(c.screenshots?.full?.mobile)}`);
    if (c.sections?.some((s) => s.slice)) L.push('No vertical sections found (horizontal, canvas or app-like layout): the page is split into screen-height slices instead.');
    if (c.responsive?.mobile) L.push(`Mobile: ${c.responsive.mobile.sectionsMatched ?? c.responsive.mobile.sectionCount} of ${(c.sections || []).filter((s) => !s.isHeader).length} sections found at this width, horizontal overflow ${c.responsive.mobile.horizontalOverflow ? 'YES' : 'no'}, menu ${c.responsive.mobile.menu?.found ? `opens (${P(c.responsive.mobile.menu.screenshot)})` : 'toggle not found'}`);
    L.push('', '## Sections', '');
    for (const s of c.sections || []) {
      if (s.isHeader) {
        L.push(`- Header: ${s.el} · position ${s.position}, ${s.height}px tall${s.inHero ? ' · this is the nav row inside a hero that is wrapped in <header>; the hero itself is listed as a section below' : ''}`);
        continue;
      }
      L.push(`- ${s.index}. ${s.heading ? `"${s.heading}"` : '(no heading)'} · ${s.el} · top ${s.top}px, ${s.height}px tall · bg ${toHex(s.background || '')} · shots: ${Object.entries(s.screenshot || {}).filter(([, v]) => v).map(([k, v]) => `${k.replace('Parts', ' continued')} ${[].concat(v).map(P).join(' + ')}`).join(', ')}`);
    }

    L.push('', '## On load (no scrolling)', '');
    L.push(`Video: ${P(la.video)} · contact sheets: ${(fr.load || []).map(P).join(', ') || 'none'} · ${fr.loadInfo?.frames ? `${fr.loadInfo.frames} frames every 100ms in ${P('frames/')}load-NNN.jpg (frame N ≈ (N-1)×100ms of page time; the raw video starts ${fr.loadInfo.startMs}ms earlier)` : 'no frames extracted'}`);
    if (la.preloaders?.length) L.push('', 'Preloader:', ...la.preloaders.map((x) => `- ${x.el}: visible from ${x.visibleFrom}ms, gone at ${x.goneAt}ms (${x.how})`));
    L.push('', 'Entrances (start → end ms, measured every 100ms):', list(la.entrances, (e) => `- ${e.start}→${e.end}ms · ${e.what} · ${e.el}${e.text ? ` "${e.text.slice(0, 40)}"` : ''} · ${fromTo(e)}${e.carries ? ` · +${e.carries} child element(s) move with it` : ''}`, 30));
    if (la.staggers?.length) L.push('', 'Staggered groups:', ...la.staggers.map((s) => `- ${s.count}× ${s.what} in ${s.parent}, about ${s.approxStepMs}ms apart, from ${s.firstStart}ms`));
    L.push('', 'Loops:', list(la.loops, (l) => `- ${l.kind} · ${l.el}${l.pxPerSecond ? ` · ${l.pxPerSecond}px/s ${l.direction}` : ''}${l.degPerSecond ? ` · ${l.degPerSecond}°/s` : ''}${l.amplitudePx ? ` · ±${l.amplitudePx}px, period ≈${l.approxPeriodMs}ms` : ''}${loopExtra(l)}`, 15));
    L.push('', 'Text effects:', list(la.text, textLine, 10));
    L.push('', 'CSS / Web Animations seen during load (exact timing):', list(la.cssAndWebAnimations, (a) => `- ${a.kind} ${a.name} on ${a.el}: ${ms(a.duration)} delay ${ms(a.delay)} ${a.easing} ×${a.iterations} · ${a.props.join(', ')}`, 25));
    if (la.gsapCalls?.length) L.push('', 'GSAP calls recorded (for .from() the values are where it starts):', ...gsapLines(la.gsapCalls).slice(0, 30));
    const m = la.media || {};
    L.push('', 'Media and canvas:');
    L.push(`- video: ${(m.videos || []).map((v) => `${v.el} ${v.w}×${v.h} autoplay=${v.autoplay} loop=${v.loop}`).join('; ') || 'none'}`);
    L.push(`- canvas: ${(m.canvases || []).map((v) => `${v.el} ${v.w}×${v.h} context=${v.context}`).join('; ') || 'none'}`);
    L.push(`- Lottie: ${(m.lottie || []).length} · Spline: ${(m.spline || []).length} · iframes: ${(m.iframes || []).map((f) => f.src.split('/')[2]).join(', ') || 'none'} · GIFs: ${(m.gifs || []).length} · SVG SMIL: ${m.svgAnimations || 0}`);
    L.push(`- animation files over the network: ${(c.network?.media || []).map((x) => x.url.split('/').pop().split('?')[0]).slice(0, 10).join(', ') || 'none'}`);

    L.push('', '## While scrolling', '');
    L.push(`Video: ${P(sc.video)} · contact sheets (1 frame per second): ${(fr.scroll || []).map(P).join(', ') || 'none'}`);
    if (sc.smoothScroll) L.push(`Smooth scroll: ${sc.smoothScroll.inertial ? `YES, keeps moving after a wheel event (${sc.smoothScroll.afterWheel60ms}px at 60ms, ${sc.smoothScroll.after760ms}px at 760ms)` : 'no, native scrolling'}`);
    L.push('', 'Pinned / sticky:', list(sc.pinned, (x) => `- ${x.el} · ${x.css} · held for ${x.pinnedForPx}px of scroll (scrollY ${x.scrollFrom}→${x.scrollTo})`, 10));
    L.push('', 'Parallax:', list(sc.parallax, (x) => `- ${x.el} · ${x.meaning}`, 12));
    L.push('', 'Horizontal movement on vertical scroll:', list(sc.horizontal, (x) => `- ${x.el} · moved ${x.movedPx}px ${x.direction}`, 8));
    L.push('', 'Reveals (triggered when in view):', list(sc.reveals, (r) => `- ${r.what} · ${r.el}${r.text ? ` "${r.text.slice(0, 30)}"` : ''} · starts when top is at ${r.triggerViewportPct}% of viewport${r.timeBased ? ' · time-based' : ''}${r.timing ? ` · ${r.timing.source} ${ms(r.timing.duration)} ${r.timing.easing} delay ${ms(r.timing.delay)}` : ''} · ${fromTo(r)}`, 30));
    if (sc.staggers?.length) L.push('', 'Reveal groups (siblings together):', ...sc.staggers.map((s) => `- ${s.count}× ${s.what} in ${s.parent}`));
    L.push('', 'Scrubbed (tied to scroll position):', list(sc.scrubbed, (r) => `- ${r.what} · ${r.el} · over ${r.overScrollPx}px of scroll${r.smoothed ? ' · smoothed (keeps easing after scrolling stops)' : ''} · ${fromTo(r)}`, 15));
    L.push('', 'Fixed elements tied to scroll (progress bars, header changes):', list(sc.fixedLinked, (x) => `- ${x.el} · changes on ${x.changesOn} · transform ${tf(x.from.transform)} → ${tf(x.to.transform)} · opacity ${x.from.opacity} → ${x.to.opacity}`, 6));
    L.push('', 'Text effects while scrolling:', list(sc.text, textLine, 8));
    L.push('', 'In view, after scrolling stops (per section):');
    for (const v of sc.inView || []) {
      L.push(`- Section ${v.section} "${v.heading || ''}" (scroll video ≈${v.videoSecond}s): ${[...v.loops.map((l) => `${l.kind} ${l.el}${l.pxPerSecond ? ` ${l.pxPerSecond}px/s` : ''}${loopExtra(l)}`), ...v.text.map((t) => `${t.kind} ${t.el} [${t.values.slice(0, 4).join(' → ')}]`), ...v.entrances.slice(0, 5).map((e) => `${e.what} ${e.el} ${e.end - e.start}ms`)].join('; ')}`);
    }
    if (!(sc.inView || []).length) L.push('- nothing extra');
    L.push('', 'ScrollTrigger instances:', list(sc.scrollTriggers, (s) => `- trigger ${s.trigger} start ${s.start} end ${s.end}${s.pin ? ` pin ${s.pin}` : ''}${s.scrub !== undefined ? ` scrub ${s.scrub}` : ''}${s.animationTargets?.length ? ` animates ${s.animationTargets.join(', ')}` : ''}`, 20));
    const extraGsap = (sc.gsapCalls || []).filter((g) => g.scrollTrigger || g.timelineScrollTrigger);
    if (extraGsap.length) L.push('', 'GSAP calls with scrollTrigger:', ...gsapLines(extraGsap).slice(0, 20));
    L.push('', 'CSS / Web Animations seen while scrolling:', list(sc.cssAndWebAnimations, (a) => `- ${a.kind} ${a.name} on ${a.el}: ${ms(a.duration)} delay ${ms(a.delay)} ${a.easing} · ${a.props.join(', ')}`, 25));

    if (mo) {
      L.push('', '## Mouse and hover', '');
      L.push(`Custom cursor: ${mo.customCursor?.cssCursorNone ? 'system cursor hidden; ' : ''}${mo.customCursor?.followers?.length ? mo.customCursor.followers.map((f) => `${f.el} ${f.size.join('×')} follows the pointer`).join('; ') : 'none'}`);
      L.push('', 'Reacts to pointer position:', list(mo.mouseReactive, (r) => `- ${r.kind} · ${r.el} · ${r.direction}${r.maxShiftPx ? `, up to ${r.maxShiftPx}px` : ''}${r.values ? ` · ${r.values.join(' / ')}` : ''}`, 10));
      L.push('', 'Hover effects:', list(mo.hovers, (h) => `- ${h.tag} "${h.text}" (${h.el}): ${Object.entries(h.changes || {}).map(([k, v]) => `${k} ${v[0]} → ${v[1]}`).join('; ')}${h.child ? ` · child ${h.child.el}: ${Object.entries(h.child.changes).map(([k, v]) => `${k} ${v[0]} → ${v[1]}`).join('; ')}` : ''}${h.pseudo ? ` · pseudo ${JSON.stringify(h.pseudo)}` : ''}${h.magnetic ? ` · MAGNETIC ${h.magnetic.shiftPx}px` : ''} · transition ${h.transition}`, 25));
      const animSummary = (arr) => {
        const m = new Map();
        for (const a of arr) {
          if (a.duration === 'auto') continue; // scroll-driven animations that are always running
          const k = `${a.name || a.props?.join(',') || 'transition'} ${ms(a.duration)} ${a.easing && a.easing.length > 60 ? 'custom linear() curve' : a.easing}`;
          m.set(k, (m.get(k) || 0) + 1);
        }
        return [...m].map(([k, n]) => (n > 1 ? `${k} ×${n}` : k)).join(', ');
      };
      L.push('', 'Click toggles (menus, accordions, tabs):', list(mo.clicks, (k) => { const a = animSummary(k.animations || []); return `- ${k.kind} "${k.text}" · ${P(k.screenshot)}${a ? ` · ${a}` : ''}`; }, 8));
    }
    L.push('');
  }

  // Quality notes.
  L.push('---', '', '# Quality checks (home)', '');
  const hs = d.a11y?.headings || [];
  const skips = hs.filter((h, i) => i && h - hs[i - 1] > 1).length;
  L.push(`- Headings: ${hs.filter((h) => h === 1).length} h1, order ${hs.slice(0, 20).join(' ')}${skips ? ` · ${skips} skipped level(s)` : ''}`);
  L.push(`- Images without alt: ${d.a11y?.imagesWithoutAlt ?? '?'} of ${d.a11y?.images ?? '?'}`);
  L.push(`- Reduced-motion support: ${css.reducedMotionRules ? `${css.reducedMotionRules} prefers-reduced-motion rule(s) in CSS` : 'no prefers-reduced-motion rules found in CSS'}`);
  const file = path.join(out, 'digest.md');
  fs.writeFileSync(file, L.join('\n'));
  return file;
}
