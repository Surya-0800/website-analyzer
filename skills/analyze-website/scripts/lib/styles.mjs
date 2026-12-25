// Fonts, type scale, colors, spacing, radius, shadows, layout and CSS-level motion.
import fs from 'node:fs';
import path from 'node:path';
import { newContext, load, dismissCookies, writeJson, WIDTHS, HEIGHTS } from './util.mjs';

const extractInPage = () => {
  const vw = innerWidth;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.05;
  };
  const count = (map, key, w = 1) => key && map.set(key, (map.get(key) || 0) + w);
  // Any CSS color (lch, oklch, color(), named…) → rgb()/rgba() in sRGB, read back from a 1×1 canvas.
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const memo = new Map();
  const rgb = (c) => {
    if (!c || /^rgba?\(/.test(c)) return c;
    if (memo.has(c)) return memo.get(c);
    let v = c;
    try {
      cx.clearRect(0, 0, 1, 1);
      cx.fillStyle = '#000';
      cx.fillStyle = c;
      cx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = cx.getImageData(0, 0, 1, 1).data;
      v = a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${+(a / 255).toFixed(2)})`;
    } catch {}
    memo.set(c, v);
    return v;
  };
  const alpha = (c) => {
    const m = /rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/.exec(c || '');
    return m ? +m[1] : c && c !== 'transparent' ? 1 : 0;
  };
  const decorative = (el) => !!el.closest('[aria-hidden="true"], [role="presentation"]');
  const top = (map, n = 20) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([value, weight]) => ({ value, weight: Math.round(weight) }));

  // Typography by role.
  const roles = { h1: 'h1', h2: 'h2', h3: 'h3', h4: 'h4', h5: 'h5', h6: 'h6', body: 'p', link: 'a', button: 'button, [role=button], .button, .btn', listItem: 'li', small: 'small, figcaption, .caption', label: 'label', nav: 'nav a, header a', eyebrow: '[class*=eyebrow], [class*=kicker], [class*=overline], [class*=tagline]' };
  const type = {};
  for (const [role, sel] of Object.entries(roles)) {
    const seen = new Map();
    for (const el of [...document.querySelectorAll(sel)].filter((e) => visible(e) && !decorative(e)).slice(0, 80)) {
      const txt = (el.textContent || '').trim();
      if (!txt) continue;
      const cs = getComputedStyle(el);
      const key = [cs.fontFamily, cs.fontSize, cs.fontWeight, cs.lineHeight, cs.letterSpacing, cs.textTransform, cs.fontStyle].join('|');
      const r = seen.get(key) || { fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, lineHeight: cs.lineHeight, letterSpacing: cs.letterSpacing, textTransform: cs.textTransform, fontStyle: cs.fontStyle, color: rgb(cs.color), count: 0, chars: 0, sample: txt.replace(/\s+/g, ' ').slice(0, 50) };
      r.count++;
      r.chars += Math.min(txt.length, 300);
      seen.set(key, r);
    }
    // Rank by amount of text so a giant one-word decoration does not outrank the real body style.
    const list = [...seen.values()].sort((a, b) => b.chars - a.chars || b.count - a.count).slice(0, 3);
    if (list.length) type[role] = list;
  }

  // Walk visible elements for colors, spacing, radius, shadows, transitions, layout.
  const colors = new Map(), bgs = new Map(), borders = new Map(), gradients = new Map();
  const spacing = new Map(), gaps = new Map(), radius = new Map(), shadows = new Map(), transitions = new Map(), families = new Map();
  const maxWidths = new Map(), grids = new Map(), filters = new Map(), blends = new Map();
  let flex = 0, grid = 0, sticky = [], fixed = [], cursorNone = false;
  const els = [...document.body.querySelectorAll('*')].slice(0, 6000);
  for (const el of els) {
    if (!visible(el)) continue;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const area = Math.min(r.width * r.height, vw * 2000);
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasText) {
      count(colors, rgb(cs.color), (el.textContent || '').trim().length);
      count(families, cs.fontFamily.split(',')[0].replace(/["']/g, '').trim(), 1);
    }
    if (alpha(rgb(cs.backgroundColor)) > 0) count(bgs, rgb(cs.backgroundColor), area / 1000);
    if (cs.backgroundImage.includes('gradient')) count(gradients, cs.backgroundImage.slice(0, 220), 1);
    if (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none') count(borders, `${cs.borderTopWidth} ${cs.borderTopStyle} ${rgb(cs.borderTopColor)}`, 1);
    for (const p of ['paddingTop', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginBottom']) {
      const v = parseFloat(cs[p]);
      if (v > 0) count(spacing, Math.round(v) + 'px', 1);
    }
    if (cs.rowGap && cs.rowGap !== 'normal' && parseFloat(cs.rowGap) > 0) count(gaps, cs.rowGap, 1);
    if (cs.columnGap && cs.columnGap !== 'normal' && parseFloat(cs.columnGap) > 0) count(gaps, cs.columnGap, 1);
    if (parseFloat(cs.borderTopLeftRadius) > 0) count(radius, cs.borderTopLeftRadius, 1);
    if (cs.boxShadow !== 'none') count(shadows, cs.boxShadow.slice(0, 200), 1);
    if (cs.transitionDuration && cs.transitionDuration !== '0s') count(transitions, `${cs.transitionProperty} ${cs.transitionDuration} ${cs.transitionTimingFunction} ${cs.transitionDelay}`.slice(0, 200), 1);
    if (cs.maxWidth !== 'none' && r.width > 300 && cs.marginLeft === cs.marginRight && parseFloat(cs.marginLeft) > 0) count(maxWidths, cs.maxWidth, 1);
    if (cs.display.includes('grid')) {
      grid++;
      count(grids, cs.gridTemplateColumns.split(' ').length + ' columns' + (cs.columnGap !== 'normal' ? ', gap ' + cs.columnGap : ''), 1);
    }
    if (cs.display.includes('flex')) flex++;
    if (cs.filter !== 'none') count(filters, cs.filter.slice(0, 100), 1);
    if (cs.backdropFilter && cs.backdropFilter !== 'none') count(filters, 'backdrop-filter: ' + cs.backdropFilter.slice(0, 100), 1);
    if (cs.mixBlendMode !== 'normal') count(blends, cs.mixBlendMode, 1);
    if (cs.position === 'sticky' && sticky.length < 10) sticky.push(window.__wa ? window.__wa.desc(el) : el.tagName);
    if (cs.position === 'fixed' && fixed.length < 10) fixed.push({ el: window.__wa ? window.__wa.desc(el) : el.tagName, w: Math.round(r.width), h: Math.round(r.height) });
  }
  const bodyCs = getComputedStyle(document.body);

  // Body text contrast: take real paragraphs, then the first solid background behind each one.
  const behind = (el) => {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== 'none' && alpha(rgb(cs.backgroundColor)) < 0.5) return { color: null, over: 'image or gradient' };
      const c = rgb(cs.backgroundColor);
      if (alpha(c) >= 0.5) return { color: c, over: n === document.body ? 'body' : n === document.documentElement ? 'html' : 'element' };
    }
    return { color: 'rgb(255, 255, 255)', over: 'browser default (white)' };
  };
  const pairs = new Map();
  const paras = [...document.querySelectorAll('main p, article p, section p, p')].filter((p) => visible(p) && !decorative(p) && (p.textContent || '').trim().length >= 40).slice(0, 40);
  for (const p of paras) {
    const bg = behind(p);
    const key = rgb(getComputedStyle(p).color) + '|' + (bg.color || bg.over);
    const e = pairs.get(key) || { color: rgb(getComputedStyle(p).color), background: bg.color, over: bg.over, chars: 0, sample: p.textContent.trim().replace(/\s+/g, ' ').slice(0, 50) };
    e.chars += p.textContent.trim().length;
    pairs.set(key, e);
  }
  const bodyText = [...pairs.values()].sort((a, b) => b.chars - a.chars);
  const bodyBg = behind(document.body);
  const mainPair = bodyText[0] || { color: rgb(bodyCs.color), background: bodyBg.color, over: bodyBg.over, sample: '' };
  if (bodyCs.cursor === 'none' || getComputedStyle(document.documentElement).cursor === 'none') cursorNone = true;

  // Contents of the main blocks: widest common content width.
  const contentWidths = new Map();
  for (const el of document.querySelectorAll('section *, main > * > *')) {
    const r = el.getBoundingClientRect();
    if (r.width > 400 && r.width < vw - 20 && Math.abs(r.left + r.width / 2 - vw / 2) < 4) count(contentWidths, Math.round(r.width) + 'px', 1);
    if (contentWidths.size > 200) break;
  }

  // CSS custom properties on :root.
  const vars = {};
  const rootCs = getComputedStyle(document.documentElement);
  for (const sheet of document.styleSheets) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of rules || []) {
      if (rule.selectorText && /(^|,)\s*(:root|html)\s*(,|$)/.test(rule.selectorText)) {
        for (const p of rule.style) if (p.startsWith('--') && Object.keys(vars).length < 250) vars[p] = rootCs.getPropertyValue(p).trim().slice(0, 120);
      }
    }
  }

  const fontFaces = [];
  try {
    for (const f of document.fonts) if (fontFaces.length < 80) fontFaces.push({ family: f.family.replace(/["']/g, ''), weight: f.weight, style: f.style, status: f.status, display: f.display });
  } catch {}

  return {
    viewport: vw,
    type,
    fontFamiliesUsed: top(families, 10),
    fontFaces,
    colors: { text: top(colors, 14), background: top(bgs, 14), border: top(borders, 8), gradients: top(gradients, 8) },
    spacing: top(spacing, 24),
    gaps: top(gaps, 12),
    radius: top(radius, 10),
    shadows: top(shadows, 8),
    transitions: top(transitions, 20),
    layout: { maxWidths: top(maxWidths, 6), contentWidths: top(contentWidths, 6), grids: top(grids, 8), gridCount: grid, flexCount: flex, sticky, fixed },
    effects: { filters: top(filters, 8), blendModes: top(blends, 5), customCursor: cursorNone },
    cssVariables: vars,
    a11y: {
      headings: [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].slice(0, 60).map((h) => +h.tagName[1]),
      imagesWithoutAlt: [...document.images].filter((i) => !i.hasAttribute('alt')).length,
      images: document.images.length,
      bodyColor: mainPair.color,
      bodyBackground: mainPair.background || null,
      bodyBackgroundSource: mainPair.over,
      bodyTextSample: mainPair.sample,
      textPairs: bodyText.slice(0, 4).map(({ color, background, over, sample }) => ({ color, background, over, sample })),
    },
  };
};

// CSS-text parsing: things computed styles cannot show.
const parseCss = (css) => {
  const media = new Map();
  for (const m of css.matchAll(/@media[^{]*\((?:min|max)-width:\s*([\d.]+)(px|em|rem)\)/g)) {
    const px = m[2] === 'px' ? +m[1] : +m[1] * 16;
    media.set(Math.round(px), (media.get(Math.round(px)) || 0) + 1);
  }
  const keyframes = [];
  for (const m of css.matchAll(/@(?:-webkit-)?keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)) {
    if (keyframes.length < 60 && !keyframes.find((k) => k.name === m[1])) keyframes.push({ name: m[1], body: m[2].replace(/\s+/g, ' ').slice(0, 400) });
  }
  const fontFaces = [];
  for (const m of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const body = m[1];
    const fam = (body.match(/font-family:\s*([^;]+)/) || [])[1];
    const src = (body.match(/url\(([^)]+)\)/) || [])[1];
    const weight = (body.match(/font-weight:\s*([^;]+)/) || [])[1];
    if (fam && fontFaces.length < 80) fontFaces.push({ family: fam.replace(/["']/g, '').trim(), weight: weight && weight.trim(), src: src && src.replace(/["']/g, '').slice(0, 200) });
  }
  const easings = new Map();
  for (const m of css.matchAll(/cubic-bezier\([^)]+\)/g)) easings.set(m[0].replace(/\s+/g, ''), (easings.get(m[0].replace(/\s+/g, '')) || 0) + 1);
  return {
    breakpoints: [...media.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([px, rules]) => ({ px, rules })).sort((a, b) => a.px - b.px),
    keyframes,
    fontFaces,
    easings: [...easings.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([value, count]) => ({ value, count })),
    scrollDrivenCss: /animation-timeline\s*:\s*(scroll|view)\(/.test(css),
    reducedMotionRules: (css.match(/prefers-reduced-motion/g) || []).length,
    containerQueries: /@container/.test(css),
    scrollSnap: /scroll-snap-type/.test(css),
    viewTransitions: /view-transition/.test(css),
    googleFonts: /fonts\.googleapis\.com/.test(css),
    adobeFonts: /use\.typekit\.net|p\.typekit\.net/.test(css),
  };
};

export async function extractStyles(browser, url, dir, { quick = false } = {}) {
  const css = fs.existsSync(path.join(dir, 'styles.css')) ? fs.readFileSync(path.join(dir, 'styles.css'), 'utf8') : '';
  const dom = fs.existsSync(path.join(dir, 'dom.html')) ? fs.readFileSync(path.join(dir, 'dom.html'), 'utf8') : '';
  const out = { css: parseCss(css), fontSources: { googleFonts: /fonts\.googleapis\.com|fonts\.gstatic\.com/.test(dom + css), adobeFonts: /typekit\.net/.test(dom + css) } };
  for (const name of quick ? ['desktop'] : ['desktop', 'tablet', 'mobile']) {
    const ctx = await newContext(browser, { width: WIDTHS[name], height: HEIGHTS[name], mobile: name === 'mobile' });
    const page = await ctx.newPage();
    await load(page, url);
    await dismissCookies(page);
    const data = await page.evaluate(extractInPage);
    out[name] = name === 'desktop' ? data : { type: data.type, layout: data.layout, spacing: data.spacing.slice(0, 12) };
    await ctx.close();
  }
  writeJson(path.join(dir, 'styles.json'), out);
  return out;
}
