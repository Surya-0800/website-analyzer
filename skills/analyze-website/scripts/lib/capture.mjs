// Code, assets, stack detection, sections and screenshots for one page.
import fs from 'node:fs';
import path from 'node:path';
import { newContext, load, dismissCookies, warmScroll, writeJson, sleep, WIDTHS, HEIGHTS } from './util.mjs';

const detectInPage = () => {
  const has = (s) => !!document.querySelector(s);
  const scripts = [...document.scripts].map((s) => s.src).filter(Boolean);
  const anyScript = (re) => scripts.some((s) => re.test(s));
  const gen = (document.querySelector('meta[name=generator]') || {}).content || '';
  const html = document.documentElement;
  const stack = [];
  const add = (cond, name) => cond && stack.push(name);
  add(window.__NEXT_DATA__ || has('#__next') || anyScript(/\/_next\//), 'Next.js');
  add(window.__NUXT__ || has('#__nuxt'), 'Nuxt');
  add(has('[data-wf-site]') || /webflow/i.test(gen), 'Webflow');
  add(/framer/i.test(gen) || anyScript(/framerusercontent|framer\.com/), 'Framer');
  add(window.Shopify || anyScript(/cdn\.shopify/), 'Shopify');
  add(/wordpress/i.test(gen) || anyScript(/wp-content|wp-includes/), 'WordPress');
  add(/squarespace/i.test(gen) || anyScript(/squarespace/), 'Squarespace');
  add(/wix/i.test(gen) || anyScript(/wixstatic|parastorage/), 'Wix');
  add(has('astro-island') || /astro/i.test(gen), 'Astro');
  add(window.___gatsby || has('#___gatsby'), 'Gatsby');
  add(has('[data-reactroot]') || !!document.querySelector('#root, #app')?._reactRootContainer || window.React, 'React');
  add(!!document.querySelector('[data-v-app]') || window.Vue, 'Vue');
  add(has('[data-svelte-h]') || anyScript(/svelte/), 'Svelte');

  const libs = [];
  const lib = (cond, name) => cond && libs.push(name);
  lib(window.gsap || anyScript(/gsap/), 'GSAP');
  lib(window.ScrollTrigger || anyScript(/ScrollTrigger/i), 'GSAP ScrollTrigger');
  lib(window.SplitText || anyScript(/SplitText/i), 'GSAP SplitText');
  lib(window.lenis || window.Lenis || html.classList.contains('lenis') || anyScript(/lenis/i), 'Lenis smooth scroll');
  lib(window.LocomotiveScroll || html.classList.contains('has-scroll-smooth') || has('[data-scroll-container]'), 'Locomotive Scroll');
  lib(has('[data-aos]') || window.AOS, 'AOS');
  lib(window.anime || anyScript(/anime(\.min)?\.js/), 'anime.js');
  lib(has('.swiper, .swiper-container') || window.Swiper, 'Swiper');
  lib(has('.splide') || window.Splide, 'Splide');
  lib(window.lottie || window.bodymovin || has('lottie-player, dotlottie-player, dotlottie-wc') || anyScript(/lottie/i), 'Lottie');
  lib(window.THREE || anyScript(/three(\.module)?(\.min)?\.js/), 'Three.js');
  lib(has('spline-viewer') || anyScript(/splinetool/), 'Spline');
  lib(anyScript(/rive/i) || has('canvas[data-rive]'), 'Rive');
  lib(has('[data-barba]') || window.barba, 'Barba.js page transitions');
  lib(has('[data-swup]') || window.Swup, 'Swup page transitions');
  lib(has('.char, .word, .line') && has('[data-splitting], .splitting, [aria-label] > .word, [aria-label] > .char') || window.Splitting, 'Split text');
  lib(window.Flip || anyScript(/Flip/), 'GSAP Flip');
  lib(window.Motion || anyScript(/framer-motion|motion\.dev/), 'Framer Motion / Motion');
  lib(has('[data-framer-appear-id], [data-framer-name]'), 'Framer appear effects');
  lib(has('[data-w-id]'), 'Webflow Interactions');
  lib(window.Alpine || has('[x-data]'), 'Alpine.js');
  lib(window.jQuery, 'jQuery');
  lib(window.Splide, 'Splide');
  lib(window.Flickity || has('.flickity-enabled'), 'Flickity');
  lib(window.Rellax || has('.rellax'), 'Rellax parallax');
  lib(window.simpleParallax, 'simpleParallax');
  lib(window.ScrollReveal, 'ScrollReveal');
  lib(window.Typed || anyScript(/typed(\.min)?\.js/), 'Typed.js');
  lib(window.CountUp || anyScript(/countup/i), 'CountUp');
  return { stack: [...new Set(stack)], libs: [...new Set(libs)], generator: gen, title: document.title, lang: html.lang, scripts: scripts.slice(0, 80) };
};

const findSections = () => {
  const vw = innerWidth;
  const sy = scrollY;
  const pick = [];
  const ok = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.height >= 120 && r.width >= vw * 0.6 && cs.display !== 'none' && cs.visibility !== 'hidden' && cs.position !== 'fixed';
  };
  // Descend through single wrappers to the level where the page splits into blocks.
  let level = document.body;
  for (let i = 0; i < 6; i++) {
    const kids = [...level.children].filter(ok);
    if (kids.length === 1) level = kids[0];
    else break;
  }
  let blocks = [...level.children].filter(ok);
  const main = level.querySelector(':scope > main') || (level.tagName === 'MAIN' ? level : null);
  if (main && main !== level) {
    const inner = [...main.children].filter(ok);
    if (inner.length > 1) blocks = blocks.flatMap((b) => (b === main ? inner : [b]));
  }
  for (const el of blocks.slice(0, 30)) {
    const r = el.getBoundingClientRect();
    const h = el.querySelector('h1, h2, h3');
    const wa = window.__wa;
    pick.push({
      el: wa ? wa.desc(el) : el.tagName.toLowerCase(),
      tag: el.tagName.toLowerCase(),
      top: Math.round(r.top + sy),
      height: Math.round(r.height),
      heading: h ? h.textContent.trim().replace(/\s+/g, ' ').slice(0, 90) : '',
      background: getComputedStyle(el).backgroundColor,
    });
  }
  // Sticky / fixed header as its own item.
  const header = document.querySelector('header, [role=banner]');
  if (header) {
    const cs = getComputedStyle(header);
    pick.unshift({ el: 'header', tag: 'header', top: 0, height: Math.round(header.getBoundingClientRect().height), heading: 'Header / navigation', position: cs.position, isHeader: true });
  }
  return pick;
};

export async function capturePage(browser, url, dir, { quick = false } = {}) {
  fs.mkdirSync(path.join(dir, 'screens'), { recursive: true });
  const ctx = await newContext(browser, { width: WIDTHS.desktop, height: HEIGHTS.desktop });
  const page = await ctx.newPage();
  const network = [];
  const cssTexts = [];
  page.on('response', async (res) => {
    try {
      const req = res.request();
      const type = req.resourceType();
      const headers = res.headers();
      const item = { url: res.url().slice(0, 300), type, status: res.status(), mime: headers['content-type'] || '', size: +(headers['content-length'] || 0) };
      network.push(item);
      if (type === 'stylesheet' && res.status() < 400) {
        const body = await res.text().catch(() => '');
        if (!item.size) item.size = body.length;
        cssTexts.push({ url: item.url, text: body });
      }
    } catch {}
  });

  const res = await load(page, url);
  const cookie = await dismissCookies(page);
  await warmScroll(page);
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});

  const info = await page.evaluate(detectInPage);
  // Inline <style> blocks count as CSS too.
  const inline = await page.evaluate(() => [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n'));
  cssTexts.push({ url: 'inline', text: inline });
  fs.writeFileSync(path.join(dir, 'dom.html'), await page.content());
  fs.writeFileSync(path.join(dir, 'styles.css'), cssTexts.map((c) => `/* ==== ${c.url} ==== */\n${c.text}`).join('\n\n'));

  const sections = await page.evaluate(findSections);
  const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);

  // Full-page and per-section screenshots at desktop width.
  const shots = { full: {}, sections: [] };
  shots.full.desktop = 'screens/full-desktop.jpg';
  await page.screenshot({ path: path.join(dir, shots.full.desktop), fullPage: true, type: 'jpeg', quality: 70 }).catch(() => (shots.full.desktop = null));
  let i = 0;
  for (const s of sections) {
    if (s.isHeader) continue;
    const file = `screens/section-${String(++i).padStart(2, '0')}-desktop.jpg`;
    const clipH = Math.min(s.height, 2400);
    await page.screenshot({ path: path.join(dir, file), fullPage: true, type: 'jpeg', quality: 72, clip: { x: 0, y: s.top, width: WIDTHS.desktop, height: Math.max(clipH, 1) } }).catch(() => {});
    s.screenshot = { desktop: file };
    s.index = i;
  }
  // First screen exactly as a visitor sees it.
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(500);
  shots.firstScreen = 'screens/first-screen-desktop.jpg';
  await page.screenshot({ path: path.join(dir, shots.firstScreen), type: 'jpeg', quality: 80 });
  await ctx.close();

  // Tablet and mobile.
  const responsive = {};
  for (const [name, mobile] of quick ? [] : [['tablet', false], ['mobile', true]]) {
    const c2 = await newContext(browser, { width: WIDTHS[name], height: HEIGHTS[name], mobile });
    const p2 = await c2.newPage();
    await load(p2, url);
    await dismissCookies(p2);
    await warmScroll(p2);
    shots.full[name] = `screens/full-${name}.jpg`;
    await p2.screenshot({ path: path.join(dir, shots.full[name]), fullPage: true, type: 'jpeg', quality: 65 }).catch(() => (shots.full[name] = null));
    const secs = await p2.evaluate(findSections);
    let j = 0;
    for (const s of secs) {
      if (s.isHeader) continue;
      j++;
      const match = sections.find((d) => d.index === j);
      if (!match) continue;
      const file = `screens/section-${String(j).padStart(2, '0')}-${name}.jpg`;
      await p2.screenshot({ path: path.join(dir, file), fullPage: true, type: 'jpeg', quality: 70, clip: { x: 0, y: s.top, width: WIDTHS[name], height: Math.max(Math.min(s.height, 3000), 1) } }).catch(() => {});
      match.screenshot[name] = file;
    }
    responsive[name] = {
      sectionCount: secs.filter((s) => !s.isHeader).length,
      pageHeight: await p2.evaluate(() => document.documentElement.scrollHeight),
      horizontalOverflow: await p2.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2),
    };
    // Mobile navigation: open the menu toggle if there is one, and screenshot it.
    if (name === 'mobile') responsive.mobile.menu = await openMobileMenu(p2, dir);
    await c2.close();
  }

  const bytesBy = {};
  for (const n of network) bytesBy[n.type] = (bytesBy[n.type] || 0) + (n.size || 0);
  const media = network.filter((n) => /\.(json|lottie|riv|splinecode|glb|gltf|mp4|webm|m3u8)(\?|$)/i.test(n.url) || /video\//.test(n.mime));
  const fonts = network.filter((n) => n.type === 'font' || /\.(woff2?|ttf|otf)(\?|$)/i.test(n.url));
  const out = {
    url,
    finalUrl: res ? res.url() : url,
    status: res ? res.status() : null,
    cookieBanner: cookie,
    pageHeight,
    ...info,
    sections,
    screenshots: shots,
    responsive,
    network: { requests: network.length, bytesByType: bytesBy, totalBytes: Object.values(bytesBy).reduce((a, b) => a + b, 0), media, fonts, images: network.filter((n) => n.type === 'image').slice(0, 120).map((n) => n.url) },
  };
  writeJson(path.join(dir, 'capture.json'), out);
  return out;
}

async function openMobileMenu(page, dir) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(300);
  const handle = await page.evaluateHandle(() => {
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.top < 200;
    };
    const cands = [...document.querySelectorAll('button, [role=button], [aria-controls], [aria-expanded], .hamburger, .menu-toggle, .burger, .nav-toggle, [class*=burger], [class*=menu-btn], [class*=menu-button]')];
    return cands.find((el) => vis(el) && !el.closest('form') && !(el.tagName === 'A' && el.getAttribute('href') && !el.getAttribute('href').startsWith('#')) && /(menu|nav|burger|toggle)/i.test(el.outerHTML.slice(0, 400))) || null;
  });
  const el = handle.asElement();
  if (!el) return { found: false };
  const before = await page.evaluate(() => document.querySelectorAll('a:not([data-wa-hidden])').length);
  await el.click({ timeout: 2000 }).catch(() => {});
  await sleep(1200);
  const file = 'screens/mobile-menu-open.jpg';
  await page.screenshot({ path: path.join(dir, file), type: 'jpeg', quality: 75 });
  const anims = await page.evaluate(() => (window.__wa ? window.__wa.anims().slice(0, 20) : []));
  return { found: true, screenshot: file, animationsWhileOpening: anims, linksBefore: before };
}
