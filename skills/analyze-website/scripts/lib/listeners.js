// Injected into every page before the site's own scripts run (Playwright addInitScript).
// Records style/class changes, GSAP calls, canvas contexts, and exposes samplers
// that the Node side calls with page.evaluate(). Read-only: it never changes the page.
(() => {
  if (window.__wa) return;
  const t0 = performance.now();
  const wa = (window.__wa = { mut: new Map(), gsap: [], canvases: [], tracked: 0, descs: {}, t0 });
  wa.now = () => Math.round(performance.now() - t0);

  // Short, readable element description: up to 3 levels, first 2 classes.
  const cls = (n) => {
    const c = typeof n.className === 'string' ? n.className : n.getAttribute('class') || '';
    return c
      .trim()
      .split(/\s+/)
      .filter((x) => x && x.length < 40 && !x.startsWith('wa-'))
      .slice(0, 2);
  };
  const desc = (el) => {
    if (!el || el.nodeType !== 1) return '';
    const parts = [];
    let n = el;
    for (let d = 0; n && n.nodeType === 1 && d < 3; d++) {
      let s = n.tagName.toLowerCase();
      if (n.id && n.id.length < 40) {
        parts.unshift(s + '#' + n.id);
        break;
      }
      const c = cls(n);
      if (c.length) s += '.' + c.join('.');
      parts.unshift(s);
      if (n === document.body) break;
      n = n.parentElement;
    }
    return parts.join(' > ');
  };
  wa.desc = desc;

  // Canvas context hook: tells 2d from WebGL without creating contexts ourselves.
  try {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      try {
        if (!this.__waType) {
          this.__waType = type;
          wa.canvases.push({ type, t: wa.now() });
        }
      } catch (e) {}
      return orig.call(this, type, ...rest);
    };
  } catch (e) {}

  // Style/class mutations, aggregated per element + attribute to stay small.
  const startObs = () => {
    try {
      new MutationObserver((list) => {
        if (wa.mut.size > 3000) return;
        const t = wa.now();
        for (const m of list) {
          const key = desc(m.target) + '|' + m.attributeName;
          const v = (m.target.getAttribute(m.attributeName) || '').slice(0, 200);
          let r = wa.mut.get(key);
          if (!r) {
            r = { el: desc(m.target), attr: m.attributeName, first: t, last: t, count: 0, firstValue: v, lastValue: v, samples: [] };
            wa.mut.set(key, r);
          }
          r.count++;
          r.last = t;
          r.lastValue = v;
          if (r.samples.length < 6 && (r.count % 10 === 1)) r.samples.push({ t, v: v.slice(0, 120) });
        }
      }).observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'], subtree: true });
    } catch (e) {}
  };
  // Text that changes on its own (typewriters, counters, rotating words), recorded per element.
  wa.text = new Map();
  const startTextObs = () => {
    try {
      new MutationObserver((list) => {
        const t = wa.now();
        for (const m of list) {
          const el = m.type === 'characterData' ? m.target.parentElement : m.target;
          if (!el || el.nodeType !== 1 || el === document.body || el === document.documentElement) continue;
          if (['SCRIPT', 'STYLE', 'HEAD', 'TITLE'].includes(el.tagName)) continue;
          const v = (el.textContent || '').trim().replace(/\s+/g, ' ');
          if (v.length > 80) continue;
          const key = desc(el);
          let r = wa.text.get(key);
          if (!r) {
            if (wa.text.size > 300) continue;
            r = { el: key, first: t, last: t, count: 0, values: [] };
            wa.text.set(key, r);
          }
          if (r.values[r.values.length - 1] === v) continue;
          r.count++;
          r.last = t;
          if (r.values.length < 80) r.values.push(v);
        }
      }).observe(document.documentElement, { characterData: true, childList: true, subtree: true });
    } catch (e) {}
  };
  wa.textChanges = () => [...wa.text.values()].filter((r) => r.count >= 3);
  if (document.documentElement) {
    startObs();
    startTextObs();
  }
  else
    document.addEventListener(
      'readystatechange',
      () => {
        startObs();
        startTextObs();
      },
      { once: true }
    );
  wa.mutations = () => [...wa.mut.values()].sort((a, b) => a.first - b.first);

  // GSAP hook: records every tween as it is created, before it can finish and be removed.
  const targetsDesc = (tg) => {
    try {
      if (typeof tg === 'string') return { selector: tg, count: document.querySelectorAll(tg).length };
      const arr = tg && tg.length !== undefined && !(tg instanceof Element) ? Array.from(tg) : [tg];
      return { selector: arr.slice(0, 3).map((x) => (x && x.nodeType === 1 ? desc(x) : typeof x)).join(', '), count: arr.length };
    } catch (e) {
      return { selector: '?', count: 0 };
    }
  };
  const META = ['duration', 'delay', 'ease', 'stagger', 'repeat', 'yoyo', 'repeatDelay', 'scrollTrigger', 'onComplete', 'onStart', 'onUpdate', 'paused', 'overwrite', 'immediateRender', 'id', 'callbackScope'];
  const stDesc = (st) => {
    if (!st) return null;
    if (typeof st === 'string' || st.nodeType) return { trigger: typeof st === 'string' ? st : desc(st) };
    const trig = st.trigger;
    return {
      trigger: typeof trig === 'string' ? trig : trig && trig.nodeType ? desc(trig) : undefined,
      start: typeof st.start === 'function' ? 'fn' : st.start,
      end: typeof st.end === 'function' ? 'fn' : st.end,
      scrub: st.scrub,
      pin: st.pin ? (st.pin === true ? true : typeof st.pin === 'string' ? st.pin : desc(st.pin)) : undefined,
      toggleActions: st.toggleActions,
    };
  };
  const stagDesc = (s) => (s && typeof s === 'object' ? { each: s.each, amount: s.amount, from: s.from } : s);
  const rec = (method, targets, vars, fromVars, position) => {
    if (wa.gsap.length > 1500 || !vars) return;
    const props = Object.keys(vars).filter((k) => !META.includes(k));
    const fromProps = fromVars ? Object.fromEntries(Object.entries(fromVars).filter(([k]) => !META.includes(k)).slice(0, 8).map(([k, v]) => [k, typeof v === 'function' ? 'fn' : v])) : null;
    const toProps = Object.fromEntries(props.slice(0, 8).map((k) => [k, typeof vars[k] === 'function' ? 'fn' : vars[k]]));
    wa.gsap.push({
      t: wa.now(),
      method,
      targets: targetsDesc(targets),
      duration: vars.duration,
      delay: vars.delay,
      ease: typeof vars.ease === 'function' ? 'custom' : vars.ease,
      stagger: stagDesc(vars.stagger),
      repeat: vars.repeat,
      yoyo: vars.yoyo,
      position,
      from: fromProps,
      to: toProps,
      scrollTrigger: stDesc(vars.scrollTrigger),
    });
  };
  const wrapTl = (tl, tlVars) => {
    if (!tl || tl.__waWrapped) return tl;
    tl.__waWrapped = true;
    for (const m of ['to', 'from', 'fromTo']) {
      const o = tl[m];
      if (typeof o !== 'function') continue;
      tl[m] = function (targets, a, b, c) {
        try {
          if (m === 'fromTo') rec('timeline.' + m, targets, b, a, c);
          else rec('timeline.' + m, targets, a, null, b);
          if (tlVars && tlVars.scrollTrigger && wa.gsap.length) wa.gsap[wa.gsap.length - 1].timelineScrollTrigger = stDesc(tlVars.scrollTrigger);
        } catch (e) {}
        return o.apply(this, arguments);
      };
    }
    return tl;
  };
  const wrapGsap = (g) => {
    if (!g || g.__waWrapped) return;
    g.__waWrapped = true;
    for (const m of ['to', 'from', 'fromTo', 'set']) {
      const o = g[m];
      if (typeof o !== 'function') continue;
      g[m] = function (targets, a, b) {
        try {
          if (m === 'fromTo') rec(m, targets, b, a);
          else rec(m, targets, a);
        } catch (e) {}
        return o.apply(this, arguments);
      };
    }
    const tl = g.timeline;
    if (typeof tl === 'function')
      g.timeline = function (vars) {
        const t = tl.apply(this, arguments);
        try {
          wrapTl(t, vars);
          wa.gsap.push({ t: wa.now(), method: 'timeline', defaults: vars && vars.defaults, repeat: vars && vars.repeat, scrollTrigger: stDesc(vars && vars.scrollTrigger) });
        } catch (e) {}
        return t;
      };
  };
  try {
    let gsapRef;
    Object.defineProperty(window, 'gsap', {
      configurable: true,
      get: () => gsapRef,
      set: (v) => {
        gsapRef = v;
        wrapGsap(v);
      },
    });
  } catch (e) {}
  let polls = 0;
  const poll = setInterval(() => {
    try {
      if (window.gsap) wrapGsap(window.gsap);
    } catch (e) {}
    if (++polls > 60) clearInterval(poll);
  }, 150);

  wa.scrollTriggers = () => {
    try {
      const ST = window.ScrollTrigger;
      if (!ST || !ST.getAll) return [];
      return ST.getAll().slice(0, 200).map((s) => ({
        trigger: s.trigger ? desc(s.trigger) : null,
        start: s.start,
        end: s.end,
        pin: s.pin ? desc(s.pin) : null,
        scrub: s.vars && s.vars.scrub,
        toggleActions: s.vars && s.vars.toggleActions,
        animationTargets: s.animation && s.animation.targets ? s.animation.targets().slice(0, 3).map(desc) : [],
      }));
    } catch (e) {
      return [];
    }
  };

  // Running CSS animations, CSS transitions and Web Animations.
  wa.anims = () => {
    let list = [];
    try {
      list = document.getAnimations();
    } catch (e) {
      return [];
    }
    return list.slice(0, 300).map((a) => {
      const e = a.effect;
      let tm = {};
      let kf = [];
      try {
        tm = e.getTiming();
        kf = e.getKeyframes();
      } catch (err) {}
      const skip = ['offset', 'easing', 'composite', 'computedOffset'];
      const props = [...new Set(kf.flatMap((k) => Object.keys(k).filter((p) => !skip.includes(p))))];
      const pick = (k) => (k ? Object.fromEntries(props.map((p) => [p, k[p]])) : null);
      return {
        kind: a.constructor.name,
        name: a.animationName || a.transitionProperty || a.id || '',
        el: desc(e && e.target),
        duration: tm.duration,
        delay: tm.delay,
        easing: tm.easing,
        iterations: tm.iterations,
        direction: tm.direction,
        props,
        from: pick(kf[0]),
        to: pick(kf[kf.length - 1]),
        state: a.playState,
      };
    });
  };

  // Element tracking for motion sampling.
  const INTEREST = /scroll|aos|anim|parallax|speed|reveal|split|marquee|lag|motion|gsap|swiper|lottie|cursor|magnetic|tilt/i;
  wa.track = (limit = 700) => {
    if (!document.body) return 0;
    const vw = innerWidth;
    const all = document.body.querySelectorAll('*');
    for (const el of all) {
      if (wa.tracked >= limit) break;
      if (el.hasAttribute('data-wa-id')) continue;
      const tag = el.tagName;
      if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'LINK', 'META', 'BR', 'PATH', 'G', 'DEFS', 'TSPAN', 'SOURCE'].includes(tag)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const cs = getComputedStyle(el);
      // Thin fixed bars (scroll progress) are kept; other tiny elements are skipped.
      if ((r.width < 16 || r.height < 10) && !(cs.position === 'fixed' && r.width > vw * 0.3)) continue;
      const shortText = !el.children.length && /\d/.test(el.textContent || '') && (el.textContent || '').trim().length <= 40;
      const attrs = Array.from(el.attributes).map((a) => a.name + '=' + a.value).join(' ');
      const interesting =
        /^(IMG|SVG|VIDEO|CANVAS|H1|H2|H3|H4|P|A|BUTTON|LI|FIGURE|PICTURE|SECTION|HEADER|FOOTER|NAV|SPAN|LOTTIE-PLAYER|DOTLOTTIE-PLAYER|SPLINE-VIEWER|IFRAME)$/.test(tag) ||
        cs.transform !== 'none' ||
        cs.opacity !== '1' ||
        cs.willChange !== 'auto' ||
        cs.position === 'fixed' ||
        cs.position === 'sticky' ||
        cs.animationName !== 'none' ||
        INTEREST.test(attrs) ||
        shortText ||
        (tag === 'DIV' && r.width > vw * 0.5 && r.height > 150);
      if (!interesting) continue;
      el.setAttribute('data-wa-id', String(++wa.tracked));
      wa.descs[wa.tracked] = { el: desc(el), tag: tag.toLowerCase(), position: cs.position, parent: el.parentElement ? desc(el.parentElement) : '', text: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60) };
    }
    return wa.tracked;
  };
  const leafText = (el) => {
    if (el.children.length > 2) return undefined;
    const t = (el.textContent || '').trim();
    return t && t.length <= 60 ? t : undefined;
  };
  // One row per tracked element: [id, docTop, left, width, height, opacity, transform, clipPath, text, visible, individualTransforms, fixed]
  wa.sample = (onlyInView = false) => {
    const sy = scrollY;
    const vh = innerHeight;
    const out = [];
    for (const el of document.querySelectorAll('[data-wa-id]')) {
      const r = el.getBoundingClientRect();
      if (onlyInView && (r.bottom < -50 || r.top > vh + 50)) continue;
      const cs = getComputedStyle(el);
      out.push([
        +el.getAttribute('data-wa-id'),
        Math.round(r.top + sy),
        Math.round(r.left),
        Math.round(r.width),
        Math.round(r.height),
        +(+cs.opacity).toFixed(2),
        cs.transform === 'none' ? '' : cs.transform,
        cs.clipPath === 'none' ? '' : cs.clipPath,
        leafText(el),
        cs.visibility === 'hidden' || cs.display === 'none' ? 0 : 1,
        [cs.translate, cs.rotate, cs.scale].filter((v) => v && v !== 'none').join('|'),
        cs.position === 'fixed' ? 1 : 0,
      ]);
    }
    return { t: wa.now(), sy: Math.round(sy), vh, vw: innerWidth, rows: out };
  };
  // Descriptions from tracking time, updated for elements still on the page (removed ones keep theirs).
  // Nearest tracked ancestor: lets the analysis drop children that only ride along with an animated parent.
  const trackedAncestor = (el) => {
    for (let n = el.parentElement; n; n = n.parentElement) if (n.hasAttribute && n.hasAttribute('data-wa-id')) return +n.getAttribute('data-wa-id');
    return 0;
  };
  wa.describeTracked = () => {
    const o = { ...wa.descs };
    for (const el of document.querySelectorAll('[data-wa-id]')) {
      const cs = getComputedStyle(el);
      o[el.getAttribute('data-wa-id')] = {
        el: desc(el),
        tag: el.tagName.toLowerCase(),
        position: cs.position,
        parent: el.parentElement ? desc(el.parentElement) : '',
        anc: trackedAncestor(el),
        text: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60),
      };
    }
    return o;
  };
})();
