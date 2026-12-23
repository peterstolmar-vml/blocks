/*
 * CSC Guard: checks that run on the rendered page before anything is published.
 *  - text contrast against whatever really sits behind the text: colors,
 *    gradients, images, scrims (an unreadable hero is the typical catch)
 *  - alt text, heading structure, main message and link text
 * Contrast problems inside a section can be fixed automatically: the section gets
 * the "csc-readable" class (light text on a dark scrim, see csc-console.css).
 * The checks are estimates from the rendered page; they complement, not replace,
 * an audit with axe or Lighthouse in CI.
 *
 * initGuard(api) needs: el, btn, store, toast, copy, askAgent
 * It returns: run, view, summary, fix, fixAll, locate
 */
export const SKIP = '.csc-ui, .csc-console, .csc-globe, .csc-channels';

const FIX = 'csc-readable';
const AUTO = 'csc:autofix';
const NEEDS = { normal: 4.5, large: 3 };
const MAX_NODES = 250;
const SKIP_TEXT = 'script, style, noscript, textarea, select, option, svg, canvas, [hidden]';
const VAGUE = /^(click here|here|read more|more|learn more|link|this)$/i;
const LEVEL = /^H([1-6])$/;
const HERO_CSS = [
  'main .hero.dark {',
  '  position: relative;',
  '  isolation: isolate;',
  '  color: #fff;',
  '}',
  '',
  'main .hero.dark :is(h1, h2, h3, p) {',
  '  color: inherit;',
  '}',
  '',
  'main .hero.dark::after {',
  "  content: '';",
  '  position: absolute;',
  '  z-index: -1;',
  '  inset: 0;',
  '  background: rgb(0 0 0 / 55%);',
  '}',
].join('\n');

const WHITE = {
  r: 255,
  g: 255,
  b: 255,
  a: 1,
};

/* an unreadable image could be anything: test the text against both extremes */
const EXTREMES = [{
  r: 0,
  g: 0,
  b: 0,
  a: 1,
}, WHITE];

/* ---------- color math (WCAG 2.x relative luminance) ---------- */

/* lazy: only touch the DOM when actually needed, not at module parse time */
let probeCtx = null;
const getProbe = () => {
  if (!probeCtx) {
    probeCtx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  }
  return probeCtx;
};

let pixelsEl = null;
let pixelsCtx = null;
const getPctx = () => {
  if (!pixelsCtx) {
    pixelsEl = document.createElement('canvas');
    pixelsEl.width = 8;
    pixelsEl.height = 8;
    pixelsCtx = pixelsEl.getContext('2d', { willReadFrequently: true });
  }
  return pixelsCtx;
};

const parseColor = (css) => {
  const rgb = /^rgba?\(([^)]+)\)$/.exec(css || '');
  if (rgb) {
    const parts = rgb[1].split(/[\s,/]+/).filter(Boolean);
    const [r, g, b] = parts.map(parseFloat);
    const alpha = parts[3];
    let a = 1;
    if (alpha !== undefined) a = alpha.endsWith('%') ? parseFloat(alpha) / 100 : parseFloat(alpha);
    return {
      r,
      g,
      b,
      a,
    };
  }
  const probe = getProbe();
  if (!probe || !css) return null;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = '#000';
  probe.fillStyle = css;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return {
    r,
    g,
    b,
    a: a / 255,
  };
};

const over = (top, bottom) => {
  const a = top.a === undefined ? 1 : top.a;
  return {
    r: (top.r * a) + (bottom.r * (1 - a)),
    g: (top.g * a) + (bottom.g * (1 - a)),
    b: (top.b * a) + (bottom.b * (1 - a)),
    a: 1,
  };
};

const channel = (value) => {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

const luminance = (c) => (0.2126 * channel(c.r)) + (0.7152 * channel(c.g))
  + (0.0722 * channel(c.b));

export const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const tone = (c) => (luminance(c) < 0.3 ? 'dark' : 'light');
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const thin = (arr) => {
  const step = Math.ceil(arr.length / 96);
  return step > 1 ? arr.filter((_, i) => i % step === 0) : arr;
};

const splitTop = (text) => {
  const parts = [];
  let depth = 0;
  let cur = '';
  [...text].forEach((ch) => {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  });
  if (cur.trim()) parts.push(cur.trim());
  return parts;
};

/* ---------- gradients ---------- */

const DIRECTIONS = {
  'to top': 0,
  'to top right': 45,
  'to right': 90,
  'to bottom right': 135,
  'to bottom': 180,
  'to bottom left': 225,
  'to left': 270,
  'to top left': 315,
};

const mixColors = (c1, c2, f) => {
  const a = c1.a + ((c2.a - c1.a) * f);
  if (a <= 0) return { ...c1, a: 0 };
  const part = (k) => (((c1[k] * c1.a * (1 - f)) + (c2[k] * c2.a * f)) / a);
  return {
    r: part('r'),
    g: part('g'),
    b: part('b'),
    a,
  };
};

const readStops = (args, length) => {
  const stops = args.map((arg) => {
    const found = /^(.*?)((?:\s+-?[\d.]+(?:%|px))+)?$/.exec(arg);
    const color = parseColor(found[1].trim());
    const at = found[2] ? found[2].trim().split(/\s+/)[0] : '';
    let pos = null;
    if (at.endsWith('%')) pos = parseFloat(at) / 100;
    if (at.endsWith('px')) pos = parseFloat(at) / Math.max(length, 1);
    return { color, pos };
  }).filter((s) => s.color);
  if (!stops.length) return stops;
  if (stops[0].pos === null) stops[0].pos = 0;
  if (stops[stops.length - 1].pos === null) stops[stops.length - 1].pos = 1;
  stops.forEach((stop, i) => {
    if (stop.pos !== null) return;
    const prev = stops[i - 1].pos;
    const nextAt = stops.findIndex((s, j) => j > i && s.pos !== null);
    stop.pos = prev + ((stops[nextAt].pos - prev) / (nextAt - i + 1));
  });
  return stops;
};

const colorAt = (stops, t) => {
  const after = stops.findIndex((s) => s.pos >= t);
  if (after <= 0) return stops[Math.max(after, 0)].color;
  const lo = stops[after - 1];
  const hi = stops[after];
  const span = hi.pos - lo.pos;
  return mixColors(lo.color, hi.color, span > 0 ? (t - lo.pos) / span : 1);
};

/* sample the gradient at the top, middle and bottom of the text */
const gradientSamples = (kind, args, box, text) => {
  let rest = args;
  let angle = 180;
  if (kind === 'linear-gradient') {
    if (/^-?[\d.]+deg$/.test(args[0])) {
      angle = parseFloat(args[0]);
      rest = args.slice(1);
    } else if (/^to /.test(args[0])) {
      angle = DIRECTIONS[args[0]] ?? 180;
      rest = args.slice(1);
    }
  } else {
    rest = args.filter((a) => /(rgb|hsl|#|color|oklch|oklab|lab|lch)/i.test(a));
  }
  const rad = (angle * Math.PI) / 180;
  const dx = Math.sin(rad);
  const dy = -Math.cos(rad);
  const length = Math.abs(box.w * dx) + Math.abs(box.h * dy);
  const stops = readStops(rest, length);
  if (!stops.length) return null;
  if (kind !== 'linear-gradient') {
    const mid = stops.reduce((acc, s, i) => mixColors(acc, s.color, 1 / (i + 1)), stops[0].color);
    return [mid];
  }
  const cx = box.x + (box.w / 2);
  const cy = box.y + (box.h / 2);
  return [0.1, 0.5, 0.9].map((k) => {
    const x = text.x + (text.w / 2);
    const y = text.y + (text.h * k);
    const t = clamp(0.5 + ((((x - cx) * dx) + ((y - cy) * dy)) / Math.max(length, 1)), 0, 1);
    return colorAt(stops, t);
  });
};

/* ---------- images ---------- */

const pending = new Map();

const readPixels = (img, crop) => {
  const pctx = getPctx();
  try {
    pctx.clearRect(0, 0, 8, 8);
    pctx.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, 8, 8);
    const { data } = pctx.getImageData(0, 0, 8, 8);
    return Array.from({ length: 64 }, (_, i) => ({
      r: data[i * 4],
      g: data[(i * 4) + 1],
      b: data[(i * 4) + 2],
      a: data[(i * 4) + 3] / 255,
    }));
  } catch {
    return null;
  }
};

const loadImage = (url) => {
  if (!pending.has(url)) {
    pending.set(url, new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    }));
  }
  return pending.get(url);
};

const percent = (value, fallback) => {
  const found = /(-?[\d.]+)%/.exec(value || '');
  return found ? parseFloat(found[1]) / 100 : fallback;
};

/* which part of the image is visible under the text (object-fit / background-size) */
const cropFor = (nat, box, text, fit, position) => {
  const [px, py] = (position || '50% 50%').split(/\s+/).map((p) => percent(p, 0.5));
  const cover = Math.max(box.w / nat.w, box.h / nat.h);
  const contain = Math.min(box.w / nat.w, box.h / nat.h);
  const scale = {
    cover: [cover, cover],
    contain: [contain, contain],
    none: [1, 1],
    'scale-down': [Math.min(1, contain), Math.min(1, contain)],
  }[fit] || [box.w / nat.w, box.h / nat.h];
  const [sx, sy] = scale;
  const shown = {
    x: box.x + ((box.w - (nat.w * sx)) * px),
    y: box.y + ((box.h - (nat.h * sy)) * py),
    w: nat.w * sx,
    h: nat.h * sy,
  };
  const left = Math.max(text.x, shown.x);
  const top = Math.max(text.y, shown.y);
  const right = Math.min(text.x + text.w, shown.x + shown.w);
  const bottom = Math.min(text.y + text.h, shown.y + shown.h);
  if (right <= left || bottom <= top) return null;
  return {
    x: (left - shown.x) / sx,
    y: (top - shown.y) / sy,
    w: Math.max((right - left) / sx, 1),
    h: Math.max((bottom - top) / sy, 1),
  };
};

/* ---------- step 1: describe what is painted behind each piece of text ---------- */

const styleOf = (node, cache) => {
  if (!cache.has(node)) {
    const cs = window.getComputedStyle(node);
    const pseudo = ['::before', '::after'].map((which) => {
      const ps = window.getComputedStyle(node, which);
      const live = ps.content !== 'none' && ps.content !== 'normal' && ps.display !== 'none';
      if (!live || !/absolute|fixed/.test(ps.position)) return null;
      const color = parseColor(ps.backgroundColor);
      if ((!color || color.a === 0) && ps.backgroundImage === 'none') return null;
      return { color, image: ps.backgroundImage };
    }).filter(Boolean);
    cache.set(node, {
      off: cs.visibility === 'hidden' || cs.display === 'none',
      opacity: parseFloat(cs.opacity),
      color: parseColor(cs.backgroundColor),
      image: cs.backgroundImage,
      size: cs.backgroundSize,
      position: cs.backgroundPosition,
      fit: cs.objectFit,
      objectPosition: cs.objectPosition,
      pseudo,
    });
  }
  return cache.get(node);
};

const imageLayers = (css, info, box, owner) => splitTop(css === 'none' ? '' : css)
  .reverse()
  .map((image) => {
    const found = /^([\w-]+)\((.*)\)$/s.exec(image);
    if (!found) return null;
    const [, kind, inner] = found;
    if (kind === 'url') {
      const url = inner.trim().replace(/^["']|["']$/g, '');
      const fit = /cover|contain/.test(info.size) ? info.size : 'none';
      return {
        type: 'image',
        url,
        box,
        fit,
        position: info.position,
        owner,
      };
    }
    if (/gradient$/.test(kind)) {
      return {
        type: 'gradient',
        kind,
        args: splitTop(inner),
        box,
        owner,
      };
    }
    return {
      type: 'unknown',
      owner,
    };
  })
  .filter(Boolean);

const own = (entry, info, box) => {
  const layers = [];
  if (info.color && info.color.a > 0) {
    layers.push({
      type: 'color',
      color: { ...info.color, a: info.color.a * info.opacity },
      owner: entry,
    });
  }
  layers.push(...imageLayers(info.image, info, box, entry));
  if (entry.tagName === 'IMG') {
    layers.push({
      type: entry.complete && entry.naturalWidth ? 'image' : 'unknown',
      url: entry.currentSrc || entry.src,
      box,
      fit: info.fit,
      position: info.objectPosition,
      owner: entry,
    });
  }
  if (/^(VIDEO|CANVAS|IFRAME|OBJECT|EMBED)$/.test(entry.tagName) || entry.localName === 'svg') {
    layers.push({ type: 'unknown', owner: entry });
  }
  return layers;
};

const pseudoLayers = (entry, info, box) => info.pseudo.flatMap((p) => {
  const layers = [];
  if (p.color && p.color.a > 0) layers.push({ type: 'color', color: p.color, owner: entry });
  layers.push(...imageLayers(p.image, info, box, entry));
  return layers;
});

const textBox = (node) => {
  const range = document.createRange();
  const owned = [...node.childNodes].filter((n) => n.nodeType === 3 && n.nodeValue.trim());
  range.setStartBefore(owned[0]);
  range.setEndAfter(owned[owned.length - 1]);
  const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
  if (!rects.length) return null;
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  return {
    left,
    top,
    right: Math.max(...rects.map((r) => r.right)),
    bottom: Math.max(...rects.map((r) => r.bottom)),
  };
};

const toDoc = (r, sx, sy) => ({
  x: r.left + sx,
  y: r.top + sy,
  w: r.right - r.left,
  h: r.bottom - r.top,
});

const stackFor = (node, rect) => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const midY = clamp((rect.top + rect.bottom) / 2, 1, h - 1);
  const points = [
    [(rect.left + rect.right) / 2, midY],
    [rect.left + 3, midY],
    [rect.right - 3, midY],
  ];
  return points
    .map(([x, y]) => document.elementsFromPoint(clamp(x, 1, w - 1), y))
    .find((stack) => stack.includes(node));
};

/* the section to fix: the positioned element that holds the backdrop and the text */
const dominant = (layers, node) => {
  const top = [...layers].reverse().find((l) => l.owner !== node
    && (l.type !== 'color' || l.color.a >= 0.5));
  const main = document.querySelector('main');
  const chain = [];
  let box = top ? top.owner : null;
  while (box && box !== main && box !== document.body) {
    if (box.contains(node)) chain.push(box);
    box = box.parentElement;
  }
  const rel = (n) => window.getComputedStyle(n).position === 'relative';
  const flat = (n) => window.getComputedStyle(n).position === 'static';
  const pick = chain.find(rel) || chain.find(flat);
  return pick || node.closest('main > div') || node.parentElement;
};

/* the page background (html, or body when it propagates) sits under everything else */
const paintOrder = (bottomUp, cache) => {
  const root = document.documentElement;
  const info = styleOf(root, cache);
  const passes = (!info.color || info.color.a === 0) && info.image === 'none';
  const base = (n) => n === root || (passes && n === document.body);
  return [...bottomUp.filter(base), ...bottomUp.filter((n) => !base(n))];
};

const measure = (node, cache) => {
  const sy = window.scrollY;
  let rect = textBox(node);
  if (!rect) return null;
  if (rect.top < 0 || rect.bottom > window.innerHeight) {
    const mid = (rect.top + rect.bottom) / 2;
    window.scrollTo({ top: sy + mid - (window.innerHeight / 2), behavior: 'instant' });
    rect = textBox(node);
  }
  const stack = rect ? stackFor(node, rect) : null;
  const cs = window.getComputedStyle(node);
  const fill = parseColor(cs.webkitTextFillColor);
  const fg = fill && fill.a > 0 ? fill : parseColor(cs.color);
  if (!stack || !fg) return null;
  const [nx, ny] = [window.scrollX, window.scrollY];
  const below = paintOrder(stack.slice(stack.indexOf(node)).reverse(), cache);
  const entries = below.map((entry) => {
    const info = styleOf(entry, cache);
    if (info.off || info.opacity < 0.05) return { el: entry, layers: [], extra: [] };
    const box = toDoc(entry.getBoundingClientRect(), nx, ny);
    return {
      el: entry,
      layers: own(entry, info, box),
      extra: pseudoLayers(entry, info, box),
    };
  });
  const placed = entries.map(() => []);
  entries.forEach((e, i) => {
    if (!e.extra.length) return;
    const last = entries.reduce((at, o, j) => (
      e.el.contains(o.el) && o.el !== node && !node.contains(o.el) ? Math.max(at, j) : at
    ), i);
    placed[last].push(...e.extra);
  });
  const layers = entries.flatMap((e, i) => [...e.layers, ...placed[i]]);
  const size = parseFloat(cs.fontSize);
  const bold = Number(cs.fontWeight) >= 700;
  return {
    node,
    layers,
    fg: { ...fg, a: fg.a * (parseFloat(cs.opacity) || 1) },
    large: size >= 24 || (size >= 18.66 && bold),
    box: toDoc(rect, nx, ny),
    container: dominant(layers, node),
  };
};

/* the page is scrolled while measuring so every text can be hit-tested, then restored */
const capture = (node, cache) => {
  const [sx, sy] = [window.scrollX, window.scrollY];
  try {
    return measure(node, cache);
  } finally {
    if (window.scrollX !== sx || window.scrollY !== sy) {
      window.scrollTo({ left: sx, top: sy, behavior: 'instant' });
    }
  }
};

/* ---------- step 2: turn the layers into backdrop colors ---------- */

const apply = (cap, layer, state) => {
  const { colors, unknown } = state;
  if (layer.type === 'color') {
    return Promise.resolve({ colors: colors.map((b) => over(layer.color, b)), unknown });
  }
  if (layer.type === 'gradient') {
    const samples = gradientSamples(layer.kind, layer.args, layer.box, cap.box);
    if (!samples) return Promise.resolve(state);
    return Promise.resolve({
      colors: thin(colors.flatMap((b) => samples.map((s) => over(s, b)))),
      unknown,
    });
  }
  if (layer.type === 'image') {
    return loadImage(layer.url).then((img) => {
      if (!img) return { colors: EXTREMES, unknown: true };
      const nat = { w: img.naturalWidth, h: img.naturalHeight };
      const crop = nat.w && nat.h
        ? cropFor(nat, layer.box, cap.box, layer.fit, layer.position)
        : null;
      if (!crop) return state;
      const px = readPixels(img, crop);
      if (!px) return { colors: EXTREMES, unknown: true };
      return {
        colors: px.map((s, i) => over(s, colors[i % colors.length])),
        unknown,
      };
    });
  }
  return Promise.resolve({ colors: EXTREMES, unknown: true });
};

const evaluate = (cap) => cap.layers
  .reduce((chain, layer) => chain.then((state) => apply(cap, layer, state)), Promise.resolve({
    colors: [WHITE],
    unknown: false,
  }))
  .then(({ colors, unknown }) => {
    const ratios = colors.map((bg) => contrast(over(cap.fg, bg), bg)).sort((a, b) => a - b);
    const ratio = ratios[Math.floor((ratios.length - 1) * 0.1)];
    const avg = colors.reduce((acc, c) => ({
      r: acc.r + (c.r / colors.length),
      g: acc.g + (c.g / colors.length),
      b: acc.b + (c.b / colors.length),
      a: 1,
    }), {
      r: 0,
      g: 0,
      b: 0,
      a: 1,
    });
    return {
      ...cap,
      ratio,
      unknown,
      needs: cap.large ? NEEDS.large : NEEDS.normal,
      backdrop: avg,
    };
  });

const candidates = () => {
  const main = document.querySelector('main');
  if (!main) return [];
  const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  const found = new Set();
  let n = walker.nextNode();
  while (n && found.size < MAX_NODES) {
    const host = n.parentElement;
    if (n.nodeValue.trim() && host && !host.closest(SKIP) && !host.closest(SKIP_TEXT)) {
      found.add(host);
    }
    n = walker.nextNode();
  }
  return [...found].filter((h) => (h.checkVisibility ? h.checkVisibility({
    checkOpacity: true,
    checkVisibilityCSS: true,
  }) : h.getClientRects().length));
};

const rank = (issue) => (issue.severity === 'error' ? 0 : 1);

const label = (node) => {
  const tag = node.tagName.toLowerCase();
  const text = node.textContent.replace(/\s+/g, ' ').trim().slice(0, 48);
  const kind = LEVEL.test(node.tagName) ? `heading ${tag[1]}` : tag;
  return `${kind} "${text}"`;
};

const where = (node) => {
  const classes = [...node.classList].filter((c) => !c.startsWith('csc-')).slice(0, 2);
  return classes.length ? `.${classes.join('.')}` : node.tagName.toLowerCase();
};

/* ---------- other checks ---------- */

const visible = (selector) => [...document.querySelectorAll(selector)]
  .filter((n) => !n.closest(SKIP));

/* the same finding in several places is listed once */
const merge = (issues) => issues.reduce((out, issue) => {
  const same = out.find((o) => o.kind === issue.kind && o.title === issue.title);
  if (!same) return [...out, { ...issue, count: 1 }];
  same.count += 1;
  return out;
}, []).map((issue) => (issue.count > 1
  ? { ...issue, title: `${issue.title} (${issue.count} places)` }
  : issue));

const domChecks = () => {
  const issues = [];
  const add = (kind, severity, title, detail, node) => issues.push({
    kind,
    severity,
    title,
    detail,
    node,
  });
  const headings = visible('main h1, main h2, main h3, main h4, main h5, main h6');
  const h1s = headings.filter((h) => h.tagName === 'H1');
  if (!h1s.length) {
    add(
      'headings',
      'error',
      'The page has no main headline (H1)',
      'Search engines and screen readers rely on one H1 as the main message.',
      document.querySelector('main'),
    );
  }
  if (h1s.length > 1) {
    add(
      'headings',
      'warn',
      `The page has ${h1s.length} H1 headings`,
      'Use one H1 for the main message and H2 or lower for the rest.',
      h1s[1],
    );
  }
  headings.forEach((h, i) => {
    const level = Number(LEVEL.exec(h.tagName)[1]);
    const prev = i ? Number(LEVEL.exec(headings[i - 1].tagName)[1]) : level;
    if (level > prev + 1) {
      add(
        'headings',
        'warn',
        `Heading level skips from H${prev} to H${level}`,
        `"${h.textContent.trim().slice(0, 60)}" should be H${prev + 1}.`,
        h,
      );
    }
  });
  const [h1] = h1s;
  if (h1) {
    const top = h1.getBoundingClientRect().top + window.scrollY;
    if (top > window.innerHeight * 0.9) {
      add(
        'message',
        'warn',
        'The main headline is below the fold',
        'Visitors do not see the main message without scrolling.',
        h1,
      );
    }
    const size = (n) => parseFloat(window.getComputedStyle(n).fontSize);
    const bigger = headings.find((h) => size(h) > size(h1) + 1);
    if (bigger) {
      add(
        'message',
        'warn',
        'Another heading is larger than the H1',
        `"${bigger.textContent.trim().slice(0, 50)}" competes with the main message.`,
        bigger,
      );
    }
  }
  visible('main .hero').forEach((hero) => {
    if (!hero.querySelector('h1, h2, h3')) {
      add('message', 'warn', 'The hero has no headline', 'Add the main message to the hero.', hero);
    }
  });
  visible('main img').forEach((img) => {
    const wide = img.getBoundingClientRect().width >= 300;
    if (!img.hasAttribute('alt')) {
      add('alt', 'error', 'Image has no alt text', 'Describe it, or mark it decorative.', img);
    } else if (!img.alt.trim() && wide) {
      add(
        'alt',
        'warn',
        'Large image has empty alt text',
        'Fine only when the image is purely decorative.',
        img,
      );
    }
  });
  const links = visible('main a[href]');
  links.filter((a) => !a.getAttribute('href').startsWith('#ask=')).forEach((a) => {
    const text = (a.textContent || a.getAttribute('aria-label') || '').trim();
    const named = text || a.querySelector('img[alt]:not([alt=""])');
    if (!named) {
      add('links', 'error', 'Link has no text', `Link to ${a.getAttribute('href')} is empty.`, a);
    } else if (VAGUE.test(text)) {
      add('links', 'warn', `Vague link text "${text}"`, 'Say where the link goes.', a);
    }
  });
  return merge(issues);
};

/* ---------- guard ---------- */

export default function initGuard(api) {
  const { el, btn } = api;
  const fixed = new Map();
  const skipped = new Set();
  let issues = [];
  let ranAt = 0;
  let partial = false;
  let running = null;
  let timer = 0;

  const auto = () => api.store.get(AUTO) !== '0';

  const group = (results) => {
    const byBox = new Map();
    results.filter((r) => r.ratio < r.needs).forEach((r) => {
      const key = r.container;
      const known = byBox.get(key);
      if (!known || (!r.unknown && (known.unknown || r.ratio < known.ratio))) {
        byBox.set(key, { ...r, count: known ? known.count + 1 : 1 });
      } else {
        known.count += 1;
      }
    });
    return [...byBox.values()];
  };

  const toIssue = (g) => {
    const isH1 = g.node.tagName === 'H1';
    const needs = `needs ${g.needs}:1`;
    const base = isH1 ? 'The main message is hard to read' : 'Text is hard to read';
    const area = `${g.count} text element${g.count > 1 ? 's' : ''} in ${where(g.container)}`;
    if (g.unknown) {
      return {
        kind: 'contrast',
        severity: 'warn',
        title: `Could not verify contrast: ${label(g.node)}`,
        detail: 'The image behind this text cannot be read (blocked or still loading).',
        node: g.node,
        container: g.container,
        fixable: true,
        count: g.count,
      };
    }
    return {
      kind: 'contrast',
      severity: 'error',
      title: `${base}: ${label(g.node)}`,
      detail: [
        `Contrast ${g.ratio.toFixed(1)}:1, ${needs}.`,
        `${tone(g.fg)} text on a ${tone(g.backdrop)} backdrop; ${area}.`,
      ].join(' '),
      node: g.node,
      container: g.container,
      fixable: true,
      count: g.count,
    };
  };

  const contrastPass = () => {
    const cache = new Map();
    const caps = candidates().map((n) => capture(n, cache)).filter(Boolean);
    return Promise.all(caps.map(evaluate)).then(group);
  };

  const finish = (groups) => {
    const stillFixed = [...fixed.entries()].filter(([box]) => box.classList.contains(FIX));
    fixed.clear();
    stillFixed.forEach(([box, info]) => fixed.set(box, info));
    issues = [...domChecks(), ...groups.map(toIssue)]
      .sort((a, b) => rank(a) - rank(b))
      .map((issue, i) => ({ ...issue, id: `i${i}` }));
    issues.filter((i) => i.container && fixed.has(i.container)).forEach((i) => {
      i.container.classList.remove(FIX);
      skipped.add(i.container);
      fixed.delete(i.container);
      i.detail += ' The automatic fix did not resolve it, so it was reverted.';
      i.fixable = false;
    });
    ranAt = Date.now();
    partial = candidates().length >= MAX_NODES;
    const errors = issues.filter((i) => i.severity === 'error').length;
    window.dispatchEvent(new CustomEvent('csc:checks', {
      detail: {
        errors,
        warnings: issues.length - errors,
        fixed: fixed.size,
        count: issues.length,
      },
    }));
    return issues;
  };

  const runNow = () => contrastPass().then((groups) => {
    if (!auto()) return finish(groups);
    const todo = groups.filter((g) => !g.unknown && !skipped.has(g.container)
      && !g.container.classList.contains(FIX));
    if (!todo.length) return finish(groups);
    todo.forEach((g) => {
      fixed.set(g.container, { title: label(g.node), ratio: g.ratio, needs: g.needs });
      g.container.classList.add(FIX);
    });
    return contrastPass().then(finish);
  });

  const run = () => {
    if (!running) {
      running = runNow().finally(() => {
        running = null;
      });
    }
    return running;
  };

  const schedule = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(run, 500);
  };

  const summary = () => {
    const errors = issues.filter((i) => i.severity === 'error').length;
    return {
      errors,
      warnings: issues.length - errors,
      fixed: fixed.size,
      count: issues.length,
      ranAt,
      issues,
    };
  };

  const fix = (id) => {
    const issue = issues.find((i) => i.id === id);
    if (!issue || !issue.container) return Promise.resolve(issues);
    skipped.delete(issue.container);
    fixed.set(issue.container, { title: issue.title, ratio: 0, needs: 0 });
    issue.container.classList.add(FIX);
    return run();
  };

  const fixAll = () => {
    issues.filter((i) => i.fixable).forEach((i) => {
      skipped.delete(i.container);
      fixed.set(i.container, { title: i.title, ratio: 0, needs: 0 });
      i.container.classList.add(FIX);
    });
    return run();
  };

  const undo = (box) => {
    box.classList.remove(FIX);
    skipped.add(box);
    fixed.delete(box);
    return run();
  };

  const locate = (node) => {
    if (!node || !node.scrollIntoView) return;
    node.scrollIntoView({ block: 'center', behavior: 'smooth' });
    node.classList.add('csc-locate');
    window.setTimeout(() => node.classList.remove('csc-locate'), 2600);
  };

  /* ---------- Checks tab ---------- */

  const itemView = (issue) => {
    const item = el('li', `csc-check is-${issue.severity}`);
    const body = el('div');
    body.append(el('strong', '', issue.title), el('p', '', issue.detail));
    const actions = el('div', 'csc-actions');
    actions.append(btn('Locate', 'ghost', () => locate(issue.node)));
    if (issue.fixable) actions.append(btn('Fix', '', () => fix(issue.id)));
    actions.append(btn('Ask Coworker', 'ghost', () => {
      api.askAgent(
        `Fix this issue on ${window.location.pathname}: ${issue.title}. ${issue.detail}`,
        { action: 'checks', issueId: issue.id },
      );
    }));
    const mark = issue.severity === 'error' ? '!' : '•';
    item.append(el('span', 'csc-check-mark', mark), body, actions);
    return item;
  };

  const view = () => {
    const root = el('div', 'csc-view');
    const info = summary();
    const status = info.errors ? 'is-error' : 'is-done';
    let headline = 'No blocking issues';
    if (info.errors) headline = `${info.errors} to fix before publishing`;
    const head = el('div', 'csc-check-head');
    head.append(
      el('span', `csc-chip ${status}`, headline),
      btn('Re-run', 'ghost', () => run()),
    );
    const toggle = el('label', 'csc-radio');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = auto();
    box.addEventListener('change', () => {
      api.store.set(AUTO, box.checked ? '1' : '0');
      run();
    });
    toggle.append(box, el('span', '', 'Fix unreadable text automatically'));
    root.append(head, toggle);
    if (!ranAt) root.append(el('p', 'csc-muted', 'Checking the page…'));
    const list = el('ul', 'csc-checks');
    list.append(...issues.map(itemView));
    root.append(list);
    if (ranAt && !issues.length) {
      root.append(el('p', 'csc-ok', 'Contrast, alt text, headings and links look fine.'));
    }
    if (fixed.size) {
      const done = el('details', 'csc-fixed');
      done.append(el('summary', '', `Fixed automatically (${fixed.size})`));
      [...fixed.entries()].forEach(([target, what]) => {
        const row = el('div', 'csc-fixed-row');
        const text = what.ratio ? ` (was ${what.ratio.toFixed(1)}:1)` : '';
        row.append(el('span', '', `${where(target)}: light text on a dark scrim${text}`));
        row.append(btn('Undo', 'ghost', () => undo(target)));
        done.append(row);
      });
      root.append(done);
    }
    const prevent = el('details', 'csc-fixed');
    prevent.append(el('summary', '', 'Prevent it in the hero block'));
    const code = el('pre');
    code.append(el('code', '', HERO_CSS));
    prevent.append(
      el('p', 'csc-muted', 'Add this to hero.css so dark heroes never ship with dark text.'),
      code,
      btn('Copy CSS', 'ghost', () => api.copy(HERO_CSS).then(() => api.toast('CSS copied'))),
    );
    root.append(prevent);
    const note = partial ? ' Only the first 250 text elements were checked.' : '';
    const caveat = 'Estimated from the rendered page, so confirm with an accessibility audit.';
    root.append(el('p', 'csc-muted', `${caveat}${note}`));
    return root;
  };

  window.addEventListener('load', schedule);
  window.addEventListener('resize', schedule);
  document.addEventListener('load', (e) => {
    if (e.target && e.target.tagName === 'IMG') schedule();
  }, true);
  if (document.readyState === 'complete') schedule();

  return {
    run,
    view,
    summary,
    fix,
    fixAll,
    locate,
  };
}
