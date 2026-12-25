// Choose 3 to 5 key pages from the site's navigation and footer.
import { load, dismissCookies } from './util.mjs';

const SKIP = /(login|log-in|signin|sign-in|signup|sign-up|register|account|cart|checkout|basket|privacy|terms|legal|cookie|imprint|impressum|gdpr|sitemap|wp-admin|feed|rss|search|tag\/|category\/|page\/\d|unsubscribe)/i;
const FILES = /\.(pdf|zip|jpg|jpeg|png|gif|svg|webp|mp4|mov|docx?|xlsx?)$/i;
const GOOD = /(about|work|projects?|portfolio|case|services?|product|features?|solutions?|pricing|blog|journal|news|stories|shop|collections?|store|team|studio|careers|contact)/i;

export async function pickPages(ctx, startUrl, max = 5) {
  const page = await ctx.newPage();
  await load(page, startUrl);
  await dismissCookies(page);
  const base = new URL(page.url());
  const links = await page.evaluate(() => {
    const out = [];
    const zone = (a) => (a.closest('header, nav, [role=navigation]') ? 'nav' : a.closest('footer') ? 'footer' : 'body');
    for (const a of document.querySelectorAll('a[href]')) {
      out.push({ href: a.href, text: (a.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40), zone: zone(a) });
    }
    return out;
  });
  await page.close();

  // The home page may live under a prefix after a redirect (stripe.com → /in, site.com → /en-us).
  // Treat that path as home, and group pages by the segment after the prefix.
  const homePath = base.pathname.replace(/\/+$/, '') || '/';
  const prefix = homePath === '/' ? [] : homePath.split('/').filter(Boolean);
  const rest = (p) => {
    const segs = p.split('/').filter(Boolean);
    return prefix.length && prefix.every((x, i) => segs[i] === x) ? segs.slice(prefix.length) : segs;
  };
  const seen = new Map();
  for (const l of links) {
    let u;
    try {
      u = new URL(l.href);
    } catch {
      continue;
    }
    if (u.origin !== base.origin) continue;
    if (!/^https?:$/.test(u.protocol)) continue;
    u.hash = '';
    u.search = '';
    const p = u.pathname.replace(/\/+$/, '') || '/';
    if (p === '/' || p === homePath || SKIP.test(p) || FILES.test(p)) continue;
    const segs = rest(p);
    if (!segs.length) continue;
    const depth = segs.length;
    let score = 0;
    if (l.zone === 'nav') score += 4;
    if (l.zone === 'footer') score += 1;
    if (depth === 1) score += 2;
    if (depth > 2) score -= 2;
    if (GOOD.test(p) || GOOD.test(l.text)) score += 2;
    const prev = seen.get(p);
    if (!prev || prev.score < score) seen.set(p, { url: u.origin + p, path: p, text: l.text, zone: l.zone, score, section: segs[0] });
  }
  const candidates = [...seen.values()].sort((a, b) => b.score - a.score);

  // Prefer pages from different top-level sections: they are more likely to use different layouts.
  const chosen = [{ url: base.origin + (homePath === '/' ? '/' : homePath), path: homePath, text: 'Home', zone: 'start', score: 99 }];
  const used = new Set();
  for (const c of candidates) {
    if (chosen.length >= max) break;
    if (used.has(c.section)) continue;
    used.add(c.section);
    chosen.push(c);
  }
  for (const c of candidates) {
    if (chosen.length >= Math.min(max, 3)) break;
    if (!chosen.find((x) => x.path === c.path)) chosen.push(c);
  }
  return { start: startUrl, chosen, candidates: candidates.slice(0, 25) };
}
