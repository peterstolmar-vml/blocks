/*
 * CSC Globe: dependency-free 3D Earth that plots Structured Content markets.
 * Arcs show content flowing from the authoring hub, pulses show live markets,
 * and selecting a market opens its fragment next to the globe.
 *
 * Authoring (one row per setting, key in the first cell):
 *   title  | optional heading
 *   market | link to a csc-market Structured Content document (one row each)
 * Listens to csc:stage: when the pipeline passes "Activate" markets go live.
 */
import {
  askAgent,
  btn,
  el,
  fact,
  fetchSC,
  isActivated,
  openApproval,
  readConfig,
  toast,
} from '../csc-console/csc-console.js';
import { loadFragment } from '../fragment/fragment.js';

const RAD = Math.PI / 180;
const STEP = 3;
const HUB = '#4cc9f0';
const COLORS = {
  live: '#2ee6a6',
  scheduled: '#ffb547',
  review: '#a78bfa',
  draft: '#7c8aa5',
};
const LABELS = {
  live: 'Live',
  scheduled: 'Scheduled',
  review: 'In review',
  draft: 'Draft',
};
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const LAND = [
  '50.50.50.1v0a2v.190c010m2s.1808030q2r.1906040p1o0410.1p0j1k0a0y.0r040h030b0h12010a0p0r.0',
  'b020i0803010408080f120107170d.080m060303030606060d0m090h1k.000303170406040a0n2c.00050214',
  '0407060707050d040226.08110a0109050o05022601.071107040b020o06032403.0a05060m08061006041m0',
  '80308.0a030a0m07070s0205010102031n080309.08010g0o02090q030501051m0a020a.0q0n010b0o020103',
  '021w07010b.0q0z0r02011x01010i.0s0s0x1z01010i.0s0g040b0u1y0l.0s0j03090u070108010102050216',
  '03010i.0s0i01080u07030202050604011603020i.0s0q0w0407010203010b02120p.0s0o0x050a01020b030',
  'y020106010j.0t0n0y03050102010301020b010z020105020j.0u0m0z080d16030102040k.0v0j100a0b1705',
  '020n.0w0h100e0104011a0t.0w0a07010z0l010701100t.0x0808010x0o0107020x0u.0y07150p0207010105',
  '0q0v.110408010w0q010b050n02010t.1104040105010t0s01090608030810.1204020207030q0r010808060',
  '50611.1406100r02060a04060706010t.18040x0t01040c03090506020s.1a020y0t01010e03090101040z.1',
  'b0105010s0u01030c020901010310.1c0c0n0w0d010a01020109010r.1f0a0n0v0f010k020r.1f0d0l04040l',
  '0o01010107010v.1f0d0v0i0p02010105020v.1e0f0u0h0r02040401020s.1e0g0t0g0t02030307020n.1e0k',
  '0p0f0v020203020105050j.1d0m0p0d0x010g040h.1e0m0o0e0x030d050g.1e0m0p0d1h010g.1f0l0p0d1y.1',
  'g0j0p0e0401140303010i.1h0h0q0e0302120503020h.1i0g0q0d0303110701030h.1j0f0q0c04030z0d0h.1',
  'j0f0r0b04020y0g0g.1j0d0t0b04020x0i0f.1j0c0u0a05010y0j0e.1j0b0w08150k0d.1i0b0x08150k0d.1i',
  '0a0z06160j0e.1i0a0z05170505090e.1i072q060f.1h082r050c0102.1h063a0201.1h062v020c0202.1h05',
  '2x010b0203.1h04390105.1g053f.1g043g.1h023h.1h033g.50.50.50.50.50.1n023b.1l031y0v0j.1j041',
  'a1q0d.1i050r2e08.0z0p0l2m05.0q0y0j2n06.0j1a0b2p07.0c4o.074t.024y.0050.0050.0050',
].join('').split('.');

const decodeRow = (row) => {
  const cells = [];
  (row.match(/../g) || []).forEach((token, i) => {
    cells.push(...new Array(parseInt(token, 36)).fill(i % 2));
  });
  return cells;
};

const GRID = LAND.map(decodeRow);

const landAt = (lat, lng) => {
  const row = Math.min(89, Math.max(0, Math.round((89 - lat) / 2)));
  const col = ((Math.round((lng + 179) / 2) % 180) + 180) % 180;
  return GRID[row][col];
};

const toVec = (lat, lng) => {
  const la = lat * RAD;
  const lo = lng * RAD;
  return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
};

const buildDots = () => {
  const dots = [];
  for (let lat = -90 + (STEP / 2); lat < 90; lat += STEP) {
    const count = Math.max(1, Math.round((360 * Math.cos(lat * RAD)) / STEP));
    for (let i = 0; i < count; i += 1) {
      const lng = -180 + ((i * 360) / count);
      if (landAt(lat, lng)) dots.push(toVec(lat, lng));
    }
  }
  return dots;
};

const rotate = ([x, y, z], v) => {
  const t = (z * v.cl) + (x * v.sl);
  return [(x * v.cl) - (z * v.sl), (y * v.cp) - (t * v.sp), (y * v.sp) + (t * v.cp)];
};

const visible = (p) => p[2] > 0 || ((p[0] * p[0]) + (p[1] * p[1])) > 1;

const arcPoints = (a, b, steps = 32) => {
  const dot = (a[0] * b[0]) + (a[1] * b[1]) + (a[2] * b[2]);
  const omega = Math.acos(Math.min(1, Math.max(-1, dot)));
  const sin = Math.sin(omega) || 1;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const k1 = Math.sin((1 - t) * omega) / sin;
    const k2 = Math.sin(t * omega) / sin;
    const lift = 1 + (0.45 * (omega / Math.PI) * Math.sin(Math.PI * t));
    return a.map((n, j) => ((k1 * n) + (k2 * b[j])) * lift);
  });
};

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

export default async function decorate(block) {
  const cfg = readConfig(block);
  const loaded = await Promise.all((cfg.market || []).map(fetchSC));
  const markets = loaded
    .filter((m) => m.name)
    .map((m) => ({
      ...m,
      lat: Number(m.lat),
      lng: Number(m.lng),
      reach: Number(m.reach) || 0,
      vec: toVec(Number(m.lat), Number(m.lng)),
      waveAt: -1,
    }));
  const hub = Math.max(0, markets.findIndex((m) => m.hub === 'true'));
  const maxReach = Math.max(1, ...markets.map((m) => m.reach));
  const arcs = markets.map((m) => arcPoints(markets[hub].vec, m.vec));
  const dots = buildDots();
  let activated = isActivated();
  let selected = -1;
  let hover = -1;
  let focus = null;
  let drag = null;
  let idleAt = 0;
  let running = false;
  let last = 0;
  const nav = { open: () => {} };
  const hits = [];
  const view = { lat: 24, lng: -30 };
  const cam = {
    cl: 1,
    sl: 0,
    cp: 1,
    sp: 0,
  };
  const size = { w: 0, h: 0, r: 0 };

  const effective = (m) => {
    const upgrade = activated && (m.status === 'scheduled' || m.status === 'review');
    return upgrade ? 'live' : m.status;
  };

  /* ----- DOM ----- */
  const stage = el('div', 'csc-globe-stage');
  const canvas = el('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `Globe with ${markets.length} markets. Use the list below.`);
  const hud = el('div', 'csc-globe-hud');
  const tip = el('div', 'csc-globe-tip');
  tip.hidden = true;
  const legend = el('ul', 'csc-globe-legend');
  Object.keys(LABELS).forEach((key) => {
    const item = el('li', '', LABELS[key]);
    item.style.setProperty('--csc-dot', COLORS[key]);
    legend.append(item);
  });
  stage.append(canvas, hud, legend, tip);
  const panel = el('aside', 'csc-globe-panel');
  panel.setAttribute('aria-live', 'polite');
  const listing = el('ul', 'csc-globe-list');
  block.replaceChildren(stage, panel, listing);

  const syncHud = () => {
    const live = markets.filter((m) => effective(m) === 'live');
    const reach = live.reduce((sum, m) => sum + m.reach, 0);
    const title = (cfg.title || ['Global activation'])[0];
    hud.replaceChildren(
      el('strong', '', title),
      el('span', '', `${live.length} of ${markets.length} markets live`),
      el('span', '', `${compact.format(reach)} reach`),
    );
  };

  const syncList = () => {
    listing.replaceChildren(...markets.map((m, i) => {
      const item = el('li');
      const pick = btn(m.name, 'chip', () => nav.open(i));
      pick.style.setProperty('--csc-dot', COLORS[effective(m)]);
      pick.setAttribute('aria-pressed', String(i === selected));
      item.append(pick);
      return item;
    }));
  };

  /* ----- selected market panel ----- */
  const openMarket = async (i, refocus = true) => {
    const m = markets[i];
    selected = i;
    if (refocus) {
      focus = { lat: m.lat, lng: m.lng };
      idleAt = performance.now() + 6000;
    }
    syncList();
    const status = effective(m);
    const facts = el('dl', 'csc-facts');
    facts.append(
      fact('Locale', m.locale),
      fact('Reach', compact.format(m.reach)),
      fact('Channels', (Array.isArray(m.channels) ? m.channels : []).join(', ')),
      fact('Owner', m.owner),
      fact('Window', m['publish-at']),
    );
    const holder = el('div', 'csc-globe-fragment');
    const actions = el('div', 'csc-actions');
    actions.append(
      btn('Localize with Coworker', 'primary', () => {
        askAgent(
          `Localize the Aurora launch copy for ${m.name} (${m.locale}) in ${m.fragment}.`,
          { market: m.name },
        );
      }),
      btn('Approve…', '', () => openApproval(m.fragment)),
      btn('Schedule…', '', () => openApproval(m.fragment, 'schedule')),
    );
    const chip = el('span', `csc-chip is-${status === 'live' ? 'done' : 'review'}`, LABELS[status]);
    panel.replaceChildren(chip, el('h3', '', m.name), el('p', '', m.country));
    panel.append(facts, holder, actions);
    if (!m.fragment) return;
    try {
      const fragment = await loadFragment(m.fragment);
      if (selected === i) holder.replaceChildren(...fragment.childNodes);
    } catch {
      holder.textContent = 'Fragment unavailable.';
    }
  };

  nav.open = openMarket;

  /* ----- rendering ----- */
  const ctx = canvas.getContext('2d');

  const resize = () => {
    const ratio = window.devicePixelRatio || 1;
    const { clientWidth: w, clientHeight: h } = stage;
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    Object.assign(size, { w, h, r: Math.min(w, h) * 0.4 });
  };

  const drawGlobe = (cx, cy, r) => {
    const glow = ctx.createRadialGradient(cx, cy, r * 0.95, cx, cy, r * 1.4);
    glow.addColorStop(0, 'rgba(76,155,255,0.32)');
    glow.addColorStop(1, 'rgba(76,155,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, size.w, size.h);
    const body = ctx.createRadialGradient(cx - (r * 0.3), cy - (r * 0.35), r * 0.1, cx, cy, r);
    body.addColorStop(0, '#1f3169');
    body.addColorStop(1, '#0a1029');
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    const d = Math.max(1.6, r / 125);
    ctx.fillStyle = '#7fd4ff';
    dots.forEach((dot) => {
      const p = rotate(dot, cam);
      if (p[2] > 0) {
        ctx.globalAlpha = 0.3 + (0.7 * p[2]);
        ctx.fillRect(cx + (p[0] * r) - (d / 2), cy - (p[1] * r) - (d / 2), d, d);
      }
    });
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(140,190,255,0.4)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  };

  const drawArcs = (now, cx, cy, r) => {
    arcs.forEach((points, i) => {
      if (i === hub) return;
      const status = effective(markets[i]);
      const head = ((now / 2600) + (i * 0.137)) % 1;
      const proj = points.map((p) => rotate(p, cam));
      ctx.strokeStyle = COLORS[status];
      for (let j = 1; j < proj.length; j += 1) {
        const [a, b] = [proj[j - 1], proj[j]];
        if (visible(a) && visible(b)) {
          const lag = (head - (j / proj.length) + 1) % 1;
          const glow = status === 'draft' ? 0 : Math.max(0, 1 - (lag / 0.28));
          ctx.globalAlpha = 0.14 + (0.86 * glow);
          ctx.lineWidth = 1 + (1.8 * glow);
          ctx.beginPath();
          ctx.moveTo(cx + (a[0] * r), cy - (a[1] * r));
          ctx.lineTo(cx + (b[0] * r), cy - (b[1] * r));
          ctx.stroke();
        }
      }
    });
    ctx.globalAlpha = 1;
  };

  const ring = (x, y, radius, color, alpha, width) => {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  };

  const drawMarkets = (now, cx, cy, r) => {
    hits.length = 0;
    ctx.font = '600 12px system-ui, sans-serif';
    markets.forEach((m, i) => {
      const p = rotate(m.vec, cam);
      if (p[2] <= 0.02) return;
      const x = cx + (p[0] * r);
      const y = cy - (p[1] * r);
      const status = effective(m);
      const color = i === hub ? HUB : COLORS[status];
      const rad = (3 + (6 * Math.sqrt(m.reach / maxReach))) * Math.max(0.8, r / 260);
      const wave = (now - m.waveAt) / 1600;
      if (status === 'live' && !REDUCED) {
        const phase = ((now / 1800) + (i * 0.23)) % 1;
        ring(x, y, rad + (phase * 24), color, 0.55 * (1 - phase) * p[2], 1.5);
      }
      if (m.waveAt > 0 && wave >= 0 && wave < 1) {
        ring(x, y, rad + (wave * 70), COLORS.live, 1 - wave, 3);
      }
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
      if (i === selected || i === hover) ring(x, y, rad + 5, '#ffffff', 0.9, 2);
      ctx.fillStyle = '#eef1fb';
      ctx.globalAlpha = Math.min(1, p[2] * 1.4);
      ctx.fillText(m.name, x + rad + 6, y + 4);
      ctx.globalAlpha = 1;
      hits.push([i, x, y, rad]);
    });
  };

  const tick = (now) => {
    const dt = Math.min(64, now - last);
    last = now;
    if (focus) {
      const delta = ((focus.lng - view.lng + 540) % 360) - 180;
      view.lng += delta * 0.08;
      view.lat += (focus.lat - view.lat) * 0.08;
      if (Math.abs(delta) < 0.1 && Math.abs(focus.lat - view.lat) < 0.1) focus = null;
    } else if (!drag && !REDUCED && now > idleAt && hover < 0) {
      view.lng += dt * 0.006;
    }
    view.lng = ((view.lng + 540) % 360) - 180;
    Object.assign(cam, {
      cl: Math.cos(view.lng * RAD),
      sl: Math.sin(view.lng * RAD),
      cp: Math.cos(view.lat * RAD),
      sp: Math.sin(view.lat * RAD),
    });
    const { w, h, r } = size;
    ctx.clearRect(0, 0, w, h);
    drawGlobe(w / 2, h / 2, r);
    drawArcs(REDUCED ? 0 : now, w / 2, h / 2, r);
    drawMarkets(now, w / 2, h / 2, r);
    if (running) window.requestAnimationFrame(tick);
  };

  /* ----- interaction ----- */
  const pickAt = (e) => {
    const box = canvas.getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    let best = -1;
    let bestDist = Infinity;
    hits.forEach(([i, hx, hy, rad]) => {
      const dist = Math.hypot(hx - x, hy - y);
      if (dist <= rad + 10 && dist < bestDist) {
        best = i;
        bestDist = dist;
      }
    });
    return [best, x, y];
  };

  canvas.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, y: e.clientY, dist: 0 };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (drag) {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag = { x: e.clientX, y: e.clientY, dist: drag.dist + Math.abs(dx) + Math.abs(dy) };
      view.lng -= dx * 0.35;
      view.lat = Math.min(70, Math.max(-70, view.lat + (dy * 0.35)));
      focus = null;
      idleAt = performance.now() + 4000;
      return;
    }
    const [found, x, y] = pickAt(e);
    hover = found;
    tip.hidden = hover < 0;
    canvas.style.cursor = hover < 0 ? 'grab' : 'pointer';
    if (hover >= 0) {
      tip.textContent = `${markets[hover].name} · ${LABELS[effective(markets[hover])]}`;
      tip.style.left = `${x + 14}px`;
      tip.style.top = `${y + 14}px`;
    }
  });
  canvas.addEventListener('pointerup', (e) => {
    const moved = drag && drag.dist > 4;
    drag = null;
    const [found] = pickAt(e);
    if (!moved && found >= 0) openMarket(found);
  });
  canvas.addEventListener('pointerleave', () => {
    hover = -1;
    tip.hidden = true;
  });

  window.addEventListener('csc:stage', (e) => {
    const was = activated;
    activated = e.detail.activated;
    if (activated && !was) {
      const now = performance.now();
      const changing = markets.filter((m) => m.status === 'scheduled' || m.status === 'review');
      changing.forEach((m, n) => {
        m.waveAt = now + (n * 160);
      });
      toast('Go-live wave', `${changing.length} markets switched to live`);
    }
    syncHud();
    syncList();
    if (selected >= 0) openMarket(selected, false);
  });

  new ResizeObserver(resize).observe(stage);
  new IntersectionObserver(([entry]) => {
    const show = entry.isIntersecting;
    if (show && !running) {
      running = true;
      window.requestAnimationFrame(tick);
    }
    running = show;
  }).observe(stage);
  resize();
  syncHud();
  syncList();
  window.requestAnimationFrame(tick);
  panel.append(el('p', 'csc-muted', 'Select a market on the globe or in the list.'));
}
