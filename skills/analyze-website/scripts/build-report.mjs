#!/usr/bin/env node
// Build the reference report from the capture folder and Claude's analysis.json.
//
//   node build-report.mjs <capture-dir> [--analysis <file>] [--embed]
//
// Writes <capture-dir>/report/index.html and copies the images it uses into report/assets/.
// --embed puts every image inside the HTML as base64 (one self-contained file).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const dir = path.resolve(args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--analysis') || '.');
const ai = args.indexOf('--analysis');
const analysisFile = ai >= 0 ? path.resolve(args[ai + 1]) : path.join(dir, 'analysis.json');
const embed = args.includes('--embed');

const readJson = (f, d = null) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return d;
  }
};
const run = readJson(path.join(dir, 'run.json'));
if (!run) {
  console.error(`No run.json in ${dir}: run the capture first.`);
  process.exit(1);
}
const A = readJson(analysisFile, {});
if (!Object.keys(A).length) console.error(`Warning: ${analysisFile} missing or empty; the report will hold measured data only.`);

const reportDir = path.join(dir, 'report');
const assetDir = path.join(reportDir, 'assets');
fs.rmSync(reportDir, { recursive: true, force: true });
fs.mkdirSync(assetDir, { recursive: true });

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const used = new Map();
// Copy an image from the capture folder into the report and return its src.
const img = (rel) => {
  if (!rel) return '';
  const src = path.join(dir, rel);
  if (!fs.existsSync(src) || !fs.statSync(src).isFile()) return '';
  if (used.has(rel)) return used.get(rel);
  if (embed) {
    const data = 'data:image/jpeg;base64,' + fs.readFileSync(src).toString('base64');
    used.set(rel, data);
    return data;
  }
  const name = rel.replace(/^pages\//, '').replace(/[\\/]/g, '-');
  fs.copyFileSync(src, path.join(assetDir, name));
  used.set(rel, 'assets/' + name);
  return 'assets/' + name;
};
const pic = (rel, alt, cls = '') => {
  const s = img(rel);
  return s ? `<img class="${cls}" src="${s}" alt="${esc(alt)}" loading="lazy">` : '';
};
const list = (arr) => (arr && arr.length ? `<ul>${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
const para = (t) => (t ? `<p>${esc(t)}</p>` : '');

// Measured data from the home page.
const home = run.pages[0];
const hdir = home ? path.join(dir, home.dir) : dir;
const cap = readJson(path.join(hdir, 'capture.json'), {});
const st = readJson(path.join(hdir, 'styles.json'), {});
const d = st.desktop || {};
const rgb = (s) => (String(s).match(/[\d.]+/g) || []).map(Number);
const hex = (s) => {
  if (!s || /rgba\(0, 0, 0, 0\)|transparent/.test(s)) return null;
  if (!/^rgba?\(/.test(String(s).trim())) return null; // other formats cannot be turned into hex here
  const v = rgb(s);
  if (v.length < 3) return null;
  return '#' + v.slice(0, 3).map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');
};

// ---------- Tokens: Claude's named tokens if given, measured values otherwise ----------
const T = A.tokens || {};
const palette =
  T.palette && T.palette.length
    ? T.palette
    : [...new Map([...(d.colors?.background || []), ...(d.colors?.text || [])].map((c) => [hex(c.value), { hex: hex(c.value), name: '', role: '' }])).values()].filter((c) => c.hex).slice(0, 12);
const typeRows =
  T.type && T.type.length
    ? T.type
    : Object.entries(d.type || {}).map(([role, arr]) => ({ role, family: arr[0].fontFamily.split(',')[0].replace(/["']/g, ''), size: arr[0].fontSize, weight: arr[0].fontWeight, lineHeight: arr[0].lineHeight, letterSpacing: arr[0].letterSpacing, transform: arr[0].textTransform, sample: arr[0].sample }));
const spacing = T.spacing || (d.spacing || []).slice(0, 12).map((s) => s.value).sort((a, b) => parseFloat(a) - parseFloat(b));
const radius = T.radius || (d.radius || []).slice(0, 6).map((r) => r.value);
const shadows = T.shadows || (d.shadows || []).slice(0, 4).map((s) => s.value);
const breakpoints = T.breakpoints || (st.css?.breakpoints || []).map((b) => b.px + 'px');
const motionTokens = T.motion || {};

const swatches = palette
  .map((c) => `<figure class="sw"><div class="chip" style="background:${esc(c.hex)}"></div><figcaption><b>${esc(c.name || c.hex)}</b><span>${esc(c.hex)}</span>${c.role ? `<span>${esc(c.role)}</span>` : ''}</figcaption></figure>`)
  .join('');
const typeTable = typeRows
  .map(
    (t) =>
      `<tr><td>${esc(t.role)}</td><td><span class="spec" style="font-family:${esc(t.family)},${/serif/i.test(t.family) && !/sans/i.test(t.family) ? 'serif' : 'sans-serif'};font-size:${esc(Math.min(parseFloat(t.size) || 16, 64))}px;font-weight:${esc(t.weight)};letter-spacing:${esc(t.letterSpacing || 'normal')};text-transform:${esc(t.transform || 'none')}">${esc(t.sample || 'The quick brown fox')}</span></td><td>${esc(t.family)}</td><td>${esc(t.size)}</td><td>${esc(t.weight)}</td><td>${esc(t.lineHeight)}</td><td>${esc(t.letterSpacing)}</td>${t.note !== undefined ? `<td>${esc(t.note)}</td>` : ''}</tr>`
  )
  .join('');

// ---------- Sections ----------
const out = [];
const nav = [];
const section = (id, title, body) => {
  if (!body || !body.trim()) return;
  nav.push(`<a href="#${id}">${esc(title)}</a>`);
  out.push(`<section id="${id}"><h2>${esc(title)}</h2>${body}</section>`);
};

const S = A.summary || {};
const stack = [...(cap.stack || []), ...(cap.libs || [])];
section(
  'summary',
  'Summary',
  `<div class="lead">${esc(S.one_liner || '')}</div>
   <div class="kv"><div><span>Design style</span><b>${esc(S.style_name || 'not named yet')}</b></div><div><span>Detected stack</span><b>${esc(stack.join(', ') || 'not detected')}</b></div><div><span>Pages analysed</span><b>${run.pages.length}</b></div><div><span>Mode</span><b>${esc(A.mode === 'replicate' ? 'Replicate for a project' : 'Reference')}</b></div></div>
   ${S.style_reasons ? `<h3>Why this style</h3>${list(S.style_reasons)}` : ''}
   ${S.key_traits ? `<h3>What defines it</h3>${list(S.key_traits)}` : ''}
   ${cap.screenshots?.firstScreen ? `<figure class="hero">${pic(path.join(home.dir, cap.screenshots.firstScreen), 'First screen')}<figcaption>First screen, desktop 1440 px</figcaption></figure>` : ''}`
);

if (A.mode === 'replicate' && (A.for_your_project || []).length) {
  const P = A.project || {};
  section(
    'project',
    'For your project',
    `${P.name || P.stack ? `<div class="kv"><div><span>Project</span><b>${esc(P.name || '')}</b></div><div><span>Your stack</span><b>${esc(P.stack || 'not stated')}</b></div></div>` : ''}${para(P.notes)}
    <table><thead><tr><th>Area</th><th>Keep</th><th>Adapt</th><th>In your stack</th></tr></thead><tbody>${A.for_your_project.map((r) => `<tr><td><b>${esc(r.area)}</b></td><td>${esc(r.keep)}</td><td>${esc(r.adapt)}</td><td>${esc(r.in_your_stack)}</td></tr>`).join('')}</tbody></table>`
  );
}

section(
  'tokens',
  'Design tokens',
  `${para(A.tokens_notes)}
  <h3>Color</h3><div class="swatches">${swatches}</div>
  <h3>Type</h3><div class="scroll-x"><table class="type"><thead><tr><th>Role</th><th>Sample</th><th>Family</th><th>Size</th><th>Weight</th><th>Line height</th><th>Tracking</th>${typeRows.some((t) => t.note !== undefined) ? '<th>Note</th>' : ''}</tr></thead><tbody>${typeTable}</tbody></table></div>
  ${A.fonts ? `<h3>Fonts</h3>${list(A.fonts)}` : ''}
  <div class="grid3">
    <div><h3>Spacing</h3><div class="spacing">${spacing.map((s) => `<div class="sp"><i style="width:${Math.min(parseFloat(s) || 0, 160)}px"></i><span>${esc(s)}</span></div>`).join('')}</div></div>
    <div><h3>Corner radius</h3><div class="radii">${radius.map((r) => `<div class="rad" style="border-radius:${esc(r)}"><span>${esc(r)}</span></div>`).join('') || '<p>Square corners</p>'}</div></div>
    <div><h3>Shadows</h3><div class="shadows">${shadows.map((s) => `<div class="shd" style="box-shadow:${esc(s)}"></div><code>${esc(s)}</code>`).join('') || '<p>No shadows</p>'}</div></div>
  </div>
  <h3>Layout</h3><div class="kv"><div><span>Container</span><b>${esc(T.container || (d.layout?.maxWidths || d.layout?.contentWidths || [])[0]?.value || '?')}</b></div><div><span>Grid</span><b>${esc(T.grid || (d.layout?.grids || [])[0]?.value || 'flex layouts')}</b></div><div><span>Breakpoints</span><b>${esc(breakpoints.join(', ') || 'none found')}</b></div></div>
  ${motionTokens.durations || motionTokens.easings ? `<h3>Motion</h3><div class="kv">${motionTokens.durations ? `<div><span>Durations</span><b>${esc(motionTokens.durations.join(', '))}</b></div>` : ''}</div>${(motionTokens.easings || []).length ? `<table><thead><tr><th>Easing</th><th>Value</th><th>Used for</th></tr></thead><tbody>${motionTokens.easings.map((e) => `<tr><td>${esc(e.name)}</td><td><code>${esc(e.value)}</code></td><td>${esc(e.use)}</td></tr>`).join('')}</tbody></table>` : ''}` : ''}`
);

// Pages and sections.
const pageNotes = new Map((A.pages || []).map((p) => [p.slug, p]));
let pagesHtml = '';
for (const p of run.pages) {
  const c = readJson(path.join(dir, p.dir, 'capture.json'), {});
  const notes = pageNotes.get(p.slug) || {};
  const secNotes = new Map((notes.sections || []).map((s) => [s.index, s]));
  pagesHtml += `<article class="page"><h3>${esc(notes.title || p.slug)} <small>${esc(p.url)}</small></h3>${para(notes.notes)}`;
  for (const s of c.sections || []) {
    if (s.isHeader) continue;
    const n = secNotes.get(s.index) || {};
    const shots = s.screenshot || {};
    const more = (shots.desktopParts || []).map((f, k) => pic(path.join(p.dir, f), `Section ${s.index} desktop, part ${k + 2}`, 'desk')).join('');
    pagesHtml += `<div class="sec"><div class="shots">${pic(path.join(p.dir, shots.desktop || ''), `Section ${s.index} desktop`, 'desk')}${more}<div class="small-shots">${pic(path.join(p.dir, shots.tablet || ''), 'tablet', 'tab')}${pic(path.join(p.dir, shots.mobile || ''), 'mobile', 'mob')}</div></div>
      <div class="sec-notes"><h4>${s.index}. ${esc(n.name || s.heading || 'Section')}</h4>
      ${n.layout ? `<p><b>Layout</b> ${esc(n.layout)}</p>` : ''}${n.components ? `<p><b>Components</b> ${esc([].concat(n.components).join(', '))}</p>` : ''}${n.motion ? `<p><b>Motion</b> ${esc(n.motion)}</p>` : ''}${n.responsive ? `<p><b>Responsive</b> ${esc(n.responsive)}</p>` : ''}${n.notes ? `<p>${esc(n.notes)}</p>` : ''}</div></div>`;
  }
  const menu = c.responsive?.mobile?.menu;
  if (menu?.screenshot) pagesHtml += `<div class="sec"><div class="shots">${pic(path.join(p.dir, menu.screenshot), 'Mobile menu open', 'mob')}</div><div class="sec-notes"><h4>Mobile menu</h4>${para(notes.mobile_menu)}</div></div>`;
  pagesHtml += `</article>`;
}
section('pages', 'Pages and sections', pagesHtml);

// Animation timeline grouped by trigger.
const ORDER = ['load', 'loop', 'in-view', 'scroll', 'hover', 'cursor', 'click'];
const LABEL = { load: 'On page load', loop: 'Loops', 'in-view': 'When it comes into view', scroll: 'Linked to scroll', hover: 'On hover', cursor: 'Follows the cursor', click: 'On click' };
const anims = A.animations || [];
let animHtml = '';
for (const trig of [...ORDER, ...new Set(anims.map((a) => a.trigger).filter((t) => !ORDER.includes(t)))]) {
  const group = anims.filter((a) => a.trigger === trig);
  if (!group.length) continue;
  animHtml += `<h3>${esc(LABEL[trig] || trig)} <small>${group.length}</small></h3><div class="anims">`;
  for (const a of group) {
    animHtml += `<div class="anim"><div class="anim-head"><b>${esc(a.where)}</b>${a.loop ? '<span class="tag">loop</span>' : ''}</div>
      <dl><dt>What</dt><dd>${esc(a.what)}</dd><dt>Timing</dt><dd>${esc(a.timing)}</dd>${a.built_with ? `<dt>Built with</dt><dd>${esc(a.built_with)}</dd>` : ''}<dt>Rebuild</dt><dd>${esc(a.rebuild)}</dd></dl>
      ${(a.frames || []).length ? `<div class="frames">${a.frames.slice(0, 8).map((f) => pic(f, a.where)).join('')}</div>` : ''}</div>`;
  }
  animHtml += `</div>`;
}
section('motion', 'Animation timeline', `${para(A.motion_summary)}${animHtml}`);

const respHtml = `${list(A.responsive)}${(() => {
  const c = cap.screenshots?.full || {};
  return c.desktop ? `<div class="full-row">${['desktop', 'tablet', 'mobile'].map((k) => (c[k] ? `<figure>${pic(path.join(home.dir, c[k]), k)}<figcaption>${k}</figcaption></figure>` : '')).join('')}</div>` : '';
})()}`;
section('responsive', 'Responsive behaviour', respHtml);

section(
  'look',
  'Imagery, icons and copy',
  `${A.imagery ? `<h3>Imagery</h3>${para(A.imagery)}` : ''}${A.icons ? `<h3>Icons</h3>${para(A.icons)}` : ''}${A.copy_tone ? `<h3>Copy tone</h3>${para(A.copy_tone)}` : ''}`
);
section('quality', 'Quality checks', list(A.quality));
section(
  'assets',
  'Assets to replace',
  (A.assets_to_replace || []).length ? `<table><thead><tr><th>Item</th><th>Why it must be replaced</th></tr></thead><tbody>${A.assets_to_replace.map((r) => `<tr><td>${esc(r.item)}</td><td>${esc(r.why)}</td></tr>`).join('')}</tbody></table>` : ''
);

const css = fs.readFileSync(path.join(HERE, '..', 'templates', 'report.css'), 'utf8');
const title = `${A.site_name || run.host}: design reference`;
const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${css}</style></head>
<body><header class="top"><div class="eyebrow">Website Analyzer · design reference</div><h1>${esc(A.site_name || run.host)}</h1><p class="meta">${esc(run.start)} · captured ${esc(run.startedAt.slice(0, 10))} · ${run.pages.length} page(s)</p></header>
<nav class="toc">${nav.join('')}</nav>
<main>${out.join('\n')}</main>
<footer><p>Reference only. This report describes how the site is designed and how it moves; it contains no code from the site. Logos, copy, images, video, animation files and paid fonts belong to their owners and must be replaced with your own.</p></footer>
</body></html>`;
fs.writeFileSync(path.join(reportDir, 'index.html'), html);
const files = embed ? 1 : 1 + used.size;
console.log(JSON.stringify({ report: path.join(reportDir, 'index.html'), files, images: used.size, embedded: embed }, null, 2));
