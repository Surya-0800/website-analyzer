#!/usr/bin/env node
// Lay out a multi-page replica site from a capture: one HTML file per captured page, a shared
// stylesheet of the measured design values, a nav that links every page, one placeholder per
// captured section, and plan.md saying what each section holds and how it moves.
// Claude fills the placeholders; check-site.mjs checks the result.
//
//   node scaffold-site.mjs <analysis-dir> [--brand "Name"] [--about "what they do"] [--out <dir>] [--force]
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson } from './lib/util.mjs';

const args = process.argv.slice(2);
const opt = { brand: '', about: '', out: '', force: false };
const pos = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  const m = a.match(/^--([a-z]+)(?:=(.*))?$/);
  if (!m) { pos.push(a); continue; }
  if (m[1] === 'force') { opt.force = true; continue; }
  if (!(m[1] in opt)) fail(`unknown option --${m[1]}`);
  opt[m[1]] = m[2] !== undefined ? m[2] : args[++i] ?? '';
}
function fail(msg) {
  console.error(`scaffold-site: ${msg}`);
  console.error('usage: node scaffold-site.mjs <analysis-dir> [--brand "Name"] [--about "what they do"] [--out <dir>] [--force]');
  process.exit(1);
}
const dir = pos[0] ? path.resolve(pos[0]) : fail('give the analysis folder (the --out folder of run.mjs)');
const run = readJson(path.join(dir, 'run.json'));
if (!run || !run.pages?.length) fail(`no run.json with pages in ${dir}: run run.mjs first`);
const out = path.resolve(opt.out || path.join(dir, 'site'));
if (fs.existsSync(path.join(out, 'site.json')) && !opt.force) fail(`${out} already has a scaffold. Pass --force to overwrite it (filled pages would be lost).`);
fs.mkdirSync(path.join(out, 'assets'), { recursive: true });

const brand = opt.brand || 'Your Brand';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const rel = (p) => path.relative(out, path.join(dir, p)).split(path.sep).join('/');
const pages = run.pages.filter((p) => p.dir && fs.existsSync(path.join(dir, p.dir, 'capture.json')));
if (!pages.length) fail('no captured pages found');

// ---------- design values (home page, desktop) ----------
const home = pages[0];
const st = readJson(path.join(dir, home.dir, 'styles.json'), {});
const D = st.desktop || {};
const rgbHex = (v) => {
  const m = String(v).match(/rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?/);
  if (!m) return v;
  const a = m[4] !== undefined ? +m[4] : 1;
  const h = '#' + [m[1], m[2], m[3]].map((x) => Math.round(+x).toString(16).padStart(2, '0')).join('');
  return a < 1 ? `${v}` : h;
};
// Captured values can be cut short; a value with unbalanced brackets would break the stylesheet.
const whole = (v) => { let d = 0; for (const c of String(v)) { if (c === '(') d++; else if (c === ')' && --d < 0) return false; } return d === 0; };
const top = (list, n) => (list || []).filter((x) => whole(x.value)).slice(0, n).map((x) => x.value);
const families = top(D.fontFamiliesUsed, 5).filter((f) => !/^(serif|sans-serif|monospace|system-ui|cursive)$/i.test(f));
const weights = {};
for (const f of D.fontFaces || []) (weights[f.family] ||= new Set()).add(String(f.weight).split(' ')[0]);
for (const role of Object.values(D.type || {})) for (const t of role) {
  const fam = t.fontFamily.split(',')[0].replace(/["']/g, '').trim();
  (weights[fam] ||= new Set()).add(t.fontWeight);
}
const googleLink = st.fontSources?.googleFonts && families.length
  ? `https://fonts.googleapis.com/css2?${families.map((f) => `family=${encodeURIComponent(f).replace(/%20/g, '+')}${weights[f]?.size ? `:wght@${[...weights[f]].filter((w) => /^\d+$/.test(w)).sort((a, b) => a - b).join(';') || '400'}` : ''}`).join('&')}&display=swap`
  : '';
const textColors = top(D.colors?.text, 6).map(rgbHex);
const bgColors = top(D.colors?.background, 6).map(rgbHex);
const vars = Object.entries(D.cssVariables || {}).filter(([k, v]) => /^#|rgb|hsl|oklch|color-mix/.test(String(v).trim()) || /^-?[\d.]+(px|rem|em|s|ms)$/.test(String(v).trim()) || /cubic-bezier/.test(v));
const eases = [...new Set((D.transitions || []).flatMap((t) => String(t.value).match(/cubic-bezier\([^)]*\)/g) || []))].slice(0, 4);
const durations = [...new Set((D.transitions || []).flatMap((t) => (String(t.value).match(/\b\d*\.?\d+m?s\b/g) || []).filter((x) => !/^0m?s$/.test(x))))].slice(0, 4);
const contentW = top(D.layout?.contentWidths, 1)[0] || '1200px';
const roles = ['h1', 'h2', 'h3', 'body', 'eyebrow', 'nav', 'link', 'button'];
const typeCss = roles
  .map((r) => {
    const t = (D.type?.[r] || [])[0];
    if (!t) return '';
    return `.t-${r} { font-family: ${t.fontFamily}; font-size: ${t.fontSize}; font-weight: ${t.fontWeight}; line-height: ${t.lineHeight}; letter-spacing: ${t.letterSpacing}; text-transform: ${t.textTransform}; }`;
  })
  .filter(Boolean)
  .join('\n');
const mobileType = roles
  .map((r) => {
    const d = (D.type?.[r] || [])[0], m = (st.mobile?.type?.[r] || [])[0];
    if (!d || !m || (d.fontSize === m.fontSize && d.lineHeight === m.lineHeight)) return '';
    return `  .t-${r} { font-size: ${m.fontSize}; line-height: ${m.lineHeight}; }`;
  })
  .filter(Boolean)
  .join('\n');
const body = (D.type?.body || [])[0];
const breakpoints = (st.css?.breakpoints || []).map((b) => b.px);

const css = `/* Shared styles for the ${brand} site.
   Measured from the reference with Website Analyzer. These are design values (tokens), not the
   reference's code: build every section's own styles below them, in this file. */

/* ---- measured tokens ---- */
:root {
  color-scheme: light;
${textColors.map((c, i) => `  --text-${i + 1}: ${c};`).join('\n')}
${bgColors.map((c, i) => `  --bg-${i + 1}: ${c};`).join('\n')}
${families.map((f, i) => `  --font-${i + 1}: "${f}";`).join('\n')}
${top(D.radius, 4).map((v, i) => `  --radius-${i + 1}: ${v};`).join('\n')}
${top(D.shadows, 4).map((v, i) => `  --shadow-${i + 1}: ${v};`).join('\n')}
${eases.map((v, i) => `  --ease-${i + 1}: ${v};`).join('\n')}
${durations.map((v, i) => `  --dur-${i + 1}: ${v};`).join('\n')}
  --content: ${contentW};
${vars.length ? `  /* the reference's own design variables, as values */\n${vars.slice(0, 60).map(([k, v]) => `  --ref${k.replace(/^--/, '-')}: ${v};`).join('\n')}` : ''}
}

/* ---- type roles (desktop sizes; phone sizes below) ---- */
${typeCss}
${mobileType ? `@media (max-width: 600px) {\n${mobileType}\n}` : ''}

/* ---- base ---- */
* { box-sizing: border-box; min-width: 0; }
html { overflow-x: clip; scroll-behavior: smooth; }
body { margin: 0; color: var(--text-1, #222); background: var(--bg-1, #fff);${body ? ` font-family: ${body.fontFamily}; font-size: ${body.fontSize}; line-height: ${body.lineHeight}; font-weight: ${body.fontWeight};` : ''} }
img, svg, video { max-width: 100%; }
.wrap { max-width: var(--content); margin: 0 auto; padding: 0 max(16px, 4vw); }
:focus-visible { outline: 3px solid var(--text-1, #222); outline-offset: 3px; }

/* ---- site header (shared by every page) ---- */
.site-header { position: sticky; top: 0; z-index: 50; display: flex; align-items: center; gap: 24px; padding: 14px max(16px, 3vw); background: var(--bg-1, #fff); }
.site-header .brand { font-weight: 700; text-decoration: none; color: inherit; }
.site-nav { display: flex; gap: 24px; margin-left: auto; }
.site-nav a { text-decoration: none; color: inherit; }
.site-nav a[aria-current="page"] { text-decoration: underline; }
.menu-toggle { display: none; margin-left: auto; min-height: 44px; min-width: 44px; }
@media (max-width: 900px) {
  .menu-toggle { display: block; }
  .site-nav { display: none; position: absolute; left: 0; right: 0; top: 100%; flex-direction: column; padding: 16px; background: inherit; }
  .site-nav.open { display: flex; }
}

/* ---- placeholders: every [data-todo] must be gone before the site ships ---- */
[data-todo] { outline: 2px dashed #d33; outline-offset: -8px; display: grid; place-items: center; text-align: center; font: 14px/1.4 ui-monospace, monospace; color: #a22; background: repeating-linear-gradient(45deg, transparent 0 12px, rgba(221, 51, 51, .05) 12px 24px); }

/* ---- motion helper used by site.js: [data-reveal] fades up when it enters the screen ---- */
.js [data-reveal]:not(.in) { opacity: 0; transform: translateY(24px); }
.js [data-reveal] { transition: opacity .7s var(--ease-1, ease), transform .7s var(--ease-1, ease); }

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
  html { scroll-behavior: auto; }
}
${breakpoints.length ? `/* the reference changes layout at: ${breakpoints.map((b) => b + 'px').join(', ')} */` : ''}

/* ---- sections: build each page's sections from here down ---- */
`;

const js = `// Shared behaviour for every page of the ${brand} site.
(() => {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Mobile menu.
  const t = document.querySelector('.menu-toggle'), nav = document.querySelector('.site-nav');
  if (t && nav) t.addEventListener('click', () => { const o = nav.classList.toggle('open'); t.setAttribute('aria-expanded', o); });
  // Reveal on view. Content stays visible without JavaScript and under reduced motion.
  if (!calm && 'IntersectionObserver' in window) {
    document.documentElement.classList.add('js');
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll('[data-reveal]').forEach((el) => io.observe(el));
  }
})();
`;
fs.writeFileSync(path.join(out, 'assets', 'site.css'), css);
fs.writeFileSync(path.join(out, 'assets', 'site.js'), js);

// ---------- pages ----------
const label = (slug) => (slug === 'home' ? 'Home' : slug.replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase()));
const files = pages.map((p, i) => ({ ...p, file: i === 0 ? 'index.html' : `${p.slug.replace(/[^a-z0-9-]+/gi, '-').toLowerCase()}.html`, label: label(p.slug) }));
const navHtml = (current) =>
  `<header class="site-header">
  <a class="brand" href="index.html">${esc(brand)}</a>
  <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="site-nav">Menu</button>
  <nav class="site-nav" id="site-nav" aria-label="Main">
${files.map((f) => `    <a href="${f.file}"${f.file === current ? ' aria-current="page"' : ''}>${esc(f.label)}</a>`).join('\n')}
  </nav>
</header>`;

const near = (sections, y) => sections.find((s) => y >= s.top && y < s.top + s.height) || null;
const siteJson = { brand, about: opt.about, analysis: path.relative(out, dir).split(path.sep).join('/') || '.', pages: [] };
const plan = [];
plan.push(`# Build plan: ${brand} site`, '');
plan.push(`Reference: ${run.start} (captured ${run.startedAt || ''}, ${files.length} page(s)).`);
plan.push(`Brand: ${brand}${opt.about ? ` · ${opt.about}` : ''}`, '');
plan.push('Rules:', '');
plan.push('- Build every page listed here. The nav already links them all; keep each file name.');
plan.push('- Each `<section id="s-NN" data-todo>` stands for one captured section. Replace its contents with the real section, keep its `id`, and delete `data-todo` when it is built. check-site.mjs fails while any `data-todo` is left.');
plan.push('- Match the reference section in layout, proportion, type, colour and motion (open its screenshot), but write every word for the brand above. Never keep the reference\'s company name, logo, copy, photos, illustrations, phone numbers, addresses, client logos or testimonials. Do not invent testimonials, reviews, client logos or numbers presented as real.');
plan.push('- Use the tokens in assets/site.css (colours, fonts, type roles `.t-h1` and the rest, radii, shadows, easings). Put all section styles in assets/site.css and shared behaviour in assets/site.js, so every page stays consistent.');
plan.push('- Draw illustrations and icons yourself (inline SVG or CSS). Do not link to images on the reference site.');
plan.push('- Forms must not send anywhere unless the user gives an endpoint: handle submit in the page and say it is not connected.');
plan.push('- Motion: rebuild each listed effect from its measurements, keep content visible without JavaScript, and switch motion off under prefers-reduced-motion.');
plan.push('');

for (const f of files) {
  const cap = readJson(path.join(dir, f.dir, 'capture.json'), {});
  const sc = readJson(path.join(dir, f.dir, 'scroll.json'), {});
  const la = readJson(path.join(dir, f.dir, 'animations-load.json'), {});
  const header = (cap.sections || []).find((s) => s.isHeader);
  const sections = (cap.sections || []).filter((s) => !s.isHeader);
  const byIndex = new Map(sections.map((s) => [s.index, { s, motion: [] }]));
  const vh = 900;
  const add = (y, line) => { const s = near(sections, y); if (s) byIndex.get(s.index)?.motion.push(line); };
  for (const p of sc.pinned || []) add(p.scrollFrom + vh * 0.2, `pinned while scrolling ${p.pinnedForPx}px (${p.css}) · ${p.el}`);
  // Reveals of the same kind in one section are one effect with a stagger, not N effects.
  const revealGroups = new Map();
  for (const r of sc.reveals || []) {
    if (r.startScrollY === undefined) continue;
    const sec = near(sections, r.startScrollY + (vh * (r.triggerViewportPct ?? 80)) / 100);
    if (!sec) continue;
    const kind = r.what.replace(/slide \w+/g, 'slide').replace(/\s+/g, ' ');
    const key = `${sec.index}|${kind}|${r.timing?.duration || ''}`;
    const g = revealGroups.get(key) || { sec, kind, r, n: 0, pcts: [], texts: [] };
    g.n++;
    g.pcts.push(r.triggerViewportPct ?? 80);
    if (r.text) g.texts.push(String(r.text).slice(0, 20));
    revealGroups.set(key, g);
  }
  for (const g of revealGroups.values()) {
    const lo = Math.min(...g.pcts), hi = Math.max(...g.pcts);
    byIndex.get(g.sec.index)?.motion.push(`reveal${g.n > 1 ? ` ×${g.n} elements` : ''}: ${g.n > 1 ? g.kind : g.r.what} when the top reaches ${lo === hi ? lo : `${lo}–${hi}`}% of the screen${g.r.timing?.duration ? `, ${g.r.timing.duration}ms ${g.r.timing.easing || ''}` : ''}${g.texts.length ? ` · ${g.n > 1 ? 'e.g. ' : ''}"${g.texts.slice(0, 4).join('", "')}"` : ''}`);
  }
  const scrubGroups = new Map();
  for (const r of sc.scrubbed || []) {
    if (r.startScrollY === undefined) continue;
    const sec = near(sections, r.startScrollY + (vh * (r.triggerViewportPct ?? 50)) / 100);
    if (!sec) continue;
    const kind = r.what.replace(/slide \w+/g, 'slide');
    const key = `${sec.index}|${kind}`;
    const g = scrubGroups.get(key) || { sec, kind, n: 0, px: [] };
    g.n++;
    if (r.overScrollPx) g.px.push(r.overScrollPx);
    scrubGroups.set(key, g);
  }
  for (const g of scrubGroups.values()) {
    const lo = Math.min(...g.px), hi = Math.max(...g.px);
    byIndex.get(g.sec.index)?.motion.push(`tied to scroll${g.n > 1 ? ` ×${g.n} elements` : ''}: ${g.kind}${g.px.length ? ` over ${lo === hi ? lo : `${lo}–${hi}`}px of scrolling` : ''}`);
  }
  for (const v of sc.inView || []) {
    const e = byIndex.get(v.section);
    if (!e) continue;
    for (const l of v.loops || []) e.motion.push(`loop: ${l.kind}${l.pxPerSecond ? ` ${l.pxPerSecond}px/s ${l.direction}` : ''}${l.amplitudePx ? ` ±${l.amplitudePx}px` : ''} · ${l.el}`);
    for (const t of v.text || []) e.motion.push(`text effect: ${t.kind} · ${t.values.slice(0, 4).join(' → ')}`);
  }
  const first = sections[0] && byIndex.get(sections[0].index);
  if (first) {
    for (const s of la.staggers || []) first.motion.push(`on load: ${s.count}× ${s.what}, about ${s.approxStepMs}ms apart, from ${s.firstStart}ms`);
    for (const e of (la.entrances || []).slice(0, 6)) first.motion.push(`on load: ${e.start}→${e.end}ms ${e.what} · ${e.el}`);
  }

  const shots = cap.screenshots || {};
  plan.push(`---`, '', `## ${f.label} → ${f.file}`, '');
  plan.push(`Reference page: ${f.url} · title "${cap.title || ''}" · ${cap.pageHeight || '?'}px tall`);
  plan.push(`Screenshots: first screen ${rel(path.join(f.dir, shots.firstScreen || ''))} · full desktop ${rel(path.join(f.dir, shots.full?.desktop || ''))}${shots.full?.mobile ? ` · full mobile ${rel(path.join(f.dir, shots.full.mobile))}` : ''}`);
  if (header) plan.push(`Header: ${header.position}, ${header.height}px tall${header.inHero ? ' (sits inside the hero)' : ''}. The shared header in assets/site.css is a starting point: restyle it to match.`);
  plan.push(`Digest for this page: ${rel('digest.md')} → "# Page: ${f.slug}"`, '');

  const secHtml = [];
  const pageEntry = { file: f.file, slug: f.slug, label: f.label, url: f.url, sections: [] };
  for (const s of sections) {
    const id = `s-${String(s.index).padStart(2, '0')}`;
    const ref = s.screenshot?.desktop ? rel(path.join(f.dir, s.screenshot.desktop)) : '';
    const refParts = (s.screenshot?.desktopParts || []).map((p) => rel(path.join(f.dir, p)));
    const refMobile = s.screenshot?.mobile ? rel(path.join(f.dir, s.screenshot.mobile)) : '';
    const motion = [...new Set(byIndex.get(s.index)?.motion || [])].slice(0, 12);
    pageEntry.sections.push({ id, heading: s.heading || '', height: s.height, ref, refParts, refMobile });
    plan.push(`### ${id}${s.heading ? ` · "${s.heading}"` : ''}${s.gap ? ' (content between two sections)' : ''}`, '');
    plan.push(`- Reference: ${ref}${refParts.length ? ` + ${refParts.join(' + ')}` : ''}${refMobile ? ` · mobile ${refMobile}` : ''}`);
    plan.push(`- Size: ${s.height}px tall at 1440px wide · background ${rgbHex(s.background || '') || 'transparent'}`);
    plan.push(`- Motion: ${motion.length ? '' : 'none measured in this section'}`);
    for (const m of motion) plan.push(`  - ${m}`);
    plan.push('');
    secHtml.push(`  <section id="${id}" data-todo data-ref="${esc(ref)}" style="min-height:${Math.min(s.height, 1400)}px">
    <!-- TODO ${id}: rebuild "${esc(s.heading || 'untitled section')}" for ${esc(brand)}. Reference: ${esc(ref)}. See plan.md. -->
    <p>${id} · ${esc(s.heading || 'section')} · build me</p>
  </section>`);
  }
  siteJson.pages.push(pageEntry);

  const html = `<!DOCTYPE html>
<html lang="${esc(cap.lang || 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(f.slug === 'home' ? brand : `${f.label} · ${brand}`)}</title>
<meta name="description" content="TODO: one sentence about this page for ${esc(brand)}">
${googleLink ? `<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n<link href="${esc(googleLink)}" rel="stylesheet">\n` : ''}<link rel="stylesheet" href="assets/site.css">
</head>
<body>
${navHtml(f.file)}
<main>
${secHtml.join('\n')}
</main>
<footer class="site-footer" data-todo>
  <!-- TODO footer: match the reference footer for ${esc(brand)}; keep links to every page. -->
  <p>footer · build me</p>
</footer>
<script src="assets/site.js"></script>
</body>
</html>
`;
  fs.writeFileSync(path.join(out, f.file), html);
}

writeJson(path.join(out, 'site.json'), siteJson);
fs.writeFileSync(path.join(out, 'plan.md'), plan.join('\n') + '\n');
console.log(JSON.stringify({ ok: true, out, pages: files.map((f) => f.file), sections: siteJson.pages.reduce((a, p) => a + p.sections.length, 0), plan: path.join(out, 'plan.md') }));
