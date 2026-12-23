/*
 * Variant studio: turn persona variants into an allocation plan you can defend.
 *  - load the variants from Persona summaries (hand-off), a JSON file or a sample
 *  - set weights and the expected conversion rate of each variant
 *  - replay a visitor stream through fixed weights, an even split and Thompson sampling
 *  - size the test, then export a runtime config plus a tiny consumer snippet
 */
import {
  button,
  connect,
  copyText,
  download,
  field,
  h,
  hrow,
  mulberry32,
  muted,
  read,
  received,
  settings,
  shell,
  toast,
  write,
} from '../csc-kit/csc-kit.js';
import {
  STRATEGIES,
  normalize,
  run,
  sampleSize,
} from './sim.js';

const HEAD = ['Strategy', 'Wins', 'Rate', 'Regret', 'Traffic'];
const COLORS = { weighted: '#4c9bff', even: '#9aa5c4', thompson: '#2ee6a6' };
const HUES = [212, 262, 152, 32, 340, 186, 52, 290, 110, 8];
const SNIPPET = [
  'const bucket = (id) => {',
  '  let hash = 2166136261;',
  '  [...id].forEach((c) => { hash = Math.imul(hash ^ c.charCodeAt(0), 16777619); });',
  '  return (hash >>> 0) / 2 ** 32;',
  '};',
  '',
  'export const pick = (config, segment, visitorId) => {',
  '  const entry = config.segments[segment] || config.segments.default;',
  '  let t = bucket(segment + visitorId);',
  '  const hit = entry.variants.find((v) => { t -= v.weight; return t < 0; });',
  '  return config.variants[(hit || entry.variants[0]).id];',
  '};',
].join('\n');

const state = {
  conn: null,
  data: null,
  segment: '',
  rates: {},
  weights: {},
  visitors: 50000,
  seed: 11,
  result: null,
  strategy: 'thompson',
  plan: {
    baseline: 3,
    lift: 15,
    alpha: 0.05,
    power: 0.8,
    traffic: 5000,
  },
  ...read('vs:settings', {}),
};
const ui = {};
const views = {};

const hue = (i) => `hsl(${HUES[i % HUES.length]} 70% 55%)`;
const segments = () => [...new Set((state.data ? state.data.variants : [])
  .map((v) => v.segment || 'default'))];
const variants = () => (state.data ? state.data.variants : [])
  .filter((v) => (v.segment || 'default') === state.segment);

/* ---------- data ---------- */

const sample = () => ({
  page: '/sample',
  variants: ['Marketer', 'Developer', 'Executive', 'Procurement'].map((name, i) => ({
    id: `v-${i + 1}`,
    persona: name,
    segment: '',
    weight: [3, 2, 1, 1][i],
    headline: `Built for ${name.toLowerCase()}s`,
    summary: `A summary written for ${name.toLowerCase()}s.`,
    cta: 'Learn more',
  })),
});

const seedRates = () => {
  const rnd = mulberry32(state.seed);
  state.rates = {};
  state.weights = {};
  (state.data ? state.data.variants : []).forEach((v) => {
    state.rates[v.id] = Number((3 + (rnd() * 3)).toFixed(1));
    state.weights[v.id] = Number(v.weight) || 1;
  });
};

const accept = (data) => {
  if (!data || !Array.isArray(data.variants) || !data.variants.length) {
    throw new Error('The JSON needs a "variants" array');
  }
  state.data = data;
  state.result = null;
  const count = (s) => data.variants.filter((v) => (v.segment || 'default') === s).length;
  state.segment = segments().find((s) => count(s) > 1) || segments()[0];
  seedRates();
  views.all();
};

const copy = (text) => copyText(text).then((ok) => toast(ok ? 'Copied' : 'Copy is blocked here'));

const guard = (fn) => {
  try {
    fn();
  } catch (e) {
    toast(e.message);
  }
};

/* ---------- views ---------- */

views.data = () => {
  const n = state.data ? state.data.variants.length : 0;
  ui.dataInfo.textContent = n
    ? `${n} variants for ${state.data.page || 'a page'}, ${segments().length} segment(s)`
    : 'No variants loaded yet.';
  ui.segment.replaceChildren(...segments().map((s) => h('option', {
    value: s,
    text: s,
    selected: s === state.segment,
  })));
  ui.workspace.hidden = !n;
};

const rateRow = (v, i) => hrow(
  h('span', { class: 'vs-dot' }, h('i', { style: `background:${hue(i)}` })),
  h('span', { class: 'ck-grow' }, v.persona || v.id, h('small', { text: v.headline || '' })),
  h('label', { class: 'ck-inline' }, 'Weight', h('input', {
    type: 'number',
    min: 0,
    value: state.weights[v.id],
    onchange: (e) => {
      state.weights[v.id] = Number(e.target.value) || 0;
      views.share();
    },
  })),
  h('label', { class: 'ck-inline' }, 'Conv. %', h('input', {
    type: 'number',
    min: 0.1,
    max: 100,
    step: 0.1,
    value: state.rates[v.id],
    onchange: (e) => {
      state.rates[v.id] = Number(e.target.value) || 0.1;
    },
  })),
);

views.variants = () => {
  ui.rows.replaceChildren(...variants().map(rateRow));
  views.share();
};

views.share = () => {
  const list = variants();
  const shares = normalize(list.map((v) => state.weights[v.id]));
  ui.share.replaceChildren(...list.map((v, i) => {
    const part = h('span', { title: `${v.persona}: ${Math.round(shares[i] * 100)}%` });
    part.style.setProperty('flex-grow', String(shares[i]));
    part.style.setProperty('background', hue(i));
    part.textContent = shares[i] >= 0.12 ? `${Math.round(shares[i] * 100)}%` : '';
    return part;
  }));
  views.export();
};

const draw = () => {
  const { canvas } = ui;
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = 220;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const g = canvas.getContext('2d');
  g.scale(ratio, ratio);
  g.clearRect(0, 0, width, height);
  if (!state.result) return;
  const pad = {
    l: 46,
    r: 10,
    t: 10,
    b: 24,
  };
  const all = Object.values(state.result);
  const top = Math.max(...all.map((r) => r.regret), 1);
  const last = all[0].series[all[0].series.length - 1].n;
  const x = (n) => pad.l + ((n / last) * (width - pad.l - pad.r));
  const y = (v) => height - pad.b - ((v / top) * (height - pad.t - pad.b));
  g.strokeStyle = 'rgba(255,255,255,0.12)';
  g.fillStyle = '#9aa5c4';
  g.font = '11px system-ui';
  [0, 0.5, 1].forEach((f) => {
    g.beginPath();
    g.moveTo(pad.l, y(top * f));
    g.lineTo(width - pad.r, y(top * f));
    g.stroke();
    g.fillText(Math.round(top * f).toLocaleString(), 4, y(top * f) + 4);
  });
  g.fillText(`${last.toLocaleString()} visitors`, width - 100, height - 6);
  STRATEGIES.forEach(([key]) => {
    g.strokeStyle = COLORS[key];
    g.lineWidth = 2;
    g.beginPath();
    state.result[key].series.forEach((p, i) => {
      if (i) g.lineTo(x(p.n), y(p.regret));
      else g.moveTo(x(p.n), y(p.regret));
    });
    g.stroke();
  });
};

views.result = () => {
  ui.results.hidden = !state.result;
  if (!state.result) return;
  const list = variants();
  draw();
  const rows = STRATEGIES.map(([key, label]) => {
    const r = state.result[key];
    const bar = h('div', { class: 'ck-stack' });
    r.shares.forEach((share, i) => {
      const part = h('span', {
        title: `${list[i].persona}: ${Math.round(share * 100)}%`,
        text: share >= 0.12 ? `${Math.round(share * 100)}%` : '',
      });
      part.style.setProperty('flex-grow', String(share));
      part.style.setProperty('background', hue(i));
      bar.append(part);
    });
    return h(
      'tr',
      {},
      h('td', {}, h('i', { class: 'vs-key', style: `background:${COLORS[key]}` }), label),
      h('td', { text: r.wins.toLocaleString() }),
      h('td', { text: `${(r.cvr * 100).toFixed(2)}%` }),
      h('td', { text: Math.round(r.regret).toLocaleString() }),
      h('td', {}, bar),
    );
  });
  ui.table.replaceChildren(
    h('thead', {}, h('tr', {}, ...HEAD.map((t) => h('th', { text: t })))),
    h('tbody', {}, ...rows),
  );
  const best = state.result.thompson;
  const { even } = state.result;
  const gain = even.regret ? Math.round((1 - (best.regret / even.regret)) * 100) : 0;
  const extra = (best.wins - even.wins).toLocaleString();
  ui.verdict.textContent = [
    `Thompson sampling gave away ${gain}% less to weaker variants than an even split`,
    `and won ${extra} more conversions.`,
  ].join(' ');
};

views.plan = () => {
  const n = variants().length || 2;
  const need = sampleSize({
    baseline: state.plan.baseline / 100,
    lift: state.plan.lift / 100,
    alpha: state.plan.alpha,
    power: state.plan.power,
    variants: n,
  });
  const days = Math.ceil((need * n) / Math.max(1, state.plan.traffic));
  const total = (need * n).toLocaleString();
  const daily = state.plan.traffic.toLocaleString();
  const unit = days === 1 ? 'day' : 'days';
  ui.plan.textContent = [
    `${need.toLocaleString()} visitors per variant, ${total} in total:`,
    `about ${days} ${unit} at ${daily} visitors a day (${n} variants).`,
  ].join(' ');
};

const configFor = () => {
  const out = {};
  segments().forEach((seg) => {
    const list = (state.data.variants).filter((v) => (v.segment || 'default') === seg);
    const even = state.strategy === 'even' || state.strategy === 'thompson';
    const shares = normalize(list.map((v) => (even ? 1 : state.weights[v.id])));
    out[seg] = {
      fallback: list[0].id,
      variants: list.map((v, i) => ({ id: v.id, weight: Math.round(shares[i] * 1000) / 1000 })),
    };
  });
  const content = {};
  state.data.variants.forEach((v) => {
    content[v.id] = { headline: v.headline, summary: v.summary, cta: v.cta };
  });
  return {
    version: 1,
    page: state.data.page,
    strategy: state.strategy,
    generatedAt: new Date().toISOString(),
    sticky: { cookie: 'csc-variant', days: 30 },
    prior: state.strategy === 'thompson' ? { alpha: 1, beta: 1 } : undefined,
    segments: out,
    variants: content,
  };
};

views.export = () => {
  if (!state.data) return;
  ui.config.textContent = JSON.stringify(configFor(), null, 2);
};

views.all = () => {
  views.data();
  views.variants();
  views.result();
  views.plan();
};

/* ---------- actions ---------- */

const simulate = () => {
  const list = variants();
  if (list.length < 2) {
    toast('Pick a segment with at least two variants');
    return;
  }
  state.result = run({
    rates: list.map((v) => (state.rates[v.id] || 1) / 100),
    weights: list.map((v) => state.weights[v.id]),
    visitors: state.visitors,
    seed: state.seed,
  });
  write('vs:settings', { visitors: state.visitors, seed: state.seed, plan: state.plan });
  views.result();
};

const upload = () => {
  const input = h('input', { type: 'file', accept: 'application/json,.json' });
  input.addEventListener('change', async () => {
    const [file] = input.files;
    if (file) {
      const text = await file.text();
      guard(() => accept(JSON.parse(text)));
    }
  });
  input.click();
};

const numberInput = (value, onChange, props = {}) => h('input', {
  type: 'number',
  value,
  onchange: (e) => onChange(Number(e.target.value)),
  ...props,
});

const useHandoff = () => guard(() => accept(received('variants')));

const build = () => {
  ui.dataInfo = muted('', 'ck-muted');
  ui.paste = h('textarea', { rows: 3, placeholder: 'Paste the JSON from Persona summaries' });
  ui.segment = h('select', {
    'aria-label': 'Segment',
    onchange: (e) => {
      state.segment = e.target.value;
      state.result = null;
      views.variants();
      views.result();
      views.plan();
    },
  });
  ui.rows = h('div', { class: 'vs-rows' });
  ui.share = h('div', { class: 'ck-stack' });
  ui.canvas = h('canvas', {
    class: 'vs-chart',
    role: 'img',
    'aria-label': 'Cumulative regret by strategy',
  });
  ui.table = h('table', { class: 'vs-table' });
  ui.verdict = h('p', { class: 'ck-muted' });
  ui.plan = h('p', {});
  ui.config = h('code', {});
  ui.results = h(
    'div',
    { hidden: true },
    h('h3', { text: 'Cumulative regret (lower is better)' }),
    ui.canvas,
    ui.table,
    ui.verdict,
  );
  ui.workspace = h(
    'div',
    { hidden: true },
    h(
      'section',
      { class: 'ck-section' },
      h('h2', { text: '2 · Variants and expected conversion' }),
      hrow(field('Segment', ui.segment)),
      ui.rows,
      muted('Weighted rotation share'),
      ui.share,
    ),
    h(
      'section',
      { class: 'ck-section' },
      h('h2', { text: '3 · Simulate' }),
      hrow(
        field('Visitors', h('select', {
          onchange: (e) => {
            state.visitors = Number(e.target.value);
          },
        }, ...[5000, 20000, 50000, 100000, 200000].map((n) => h('option', {
          value: n,
          text: n.toLocaleString(),
          selected: n === state.visitors,
        })))),
        field('Seed', numberInput(state.seed, (v) => {
          state.seed = v || 1;
        })),
        button('Shuffle rates', 'ghost', () => {
          state.seed += 1;
          seedRates();
          views.variants();
        }),
        button('Run simulation', 'primary', simulate),
      ),
      ui.results,
    ),
    h(
      'section',
      { class: 'ck-section' },
      h('h2', { text: '4 · Plan the test' }),
      hrow(
        field('Baseline conv. %', numberInput(state.plan.baseline, (v) => {
          state.plan.baseline = v || 1;
          views.plan();
        }, { step: 0.1, min: 0.1 })),
        field('Relative lift to detect %', numberInput(state.plan.lift, (v) => {
          state.plan.lift = v || 5;
          views.plan();
        }, { min: 1 })),
        field('Visitors per day', numberInput(state.plan.traffic, (v) => {
          state.plan.traffic = v || 1;
          views.plan();
        }, { min: 1 })),
      ),
      ui.plan,
      muted('Two-sided test, 95% confidence, 80% power, alpha split across the comparisons.'),
    ),
    h(
      'section',
      { class: 'ck-section' },
      h('h2', { text: '5 · Export' }),
      hrow(
        field('Allocation', h('select', {
          onchange: (e) => {
            state.strategy = e.target.value;
            views.export();
          },
        }, ...STRATEGIES.map(([key, label]) => h('option', {
          value: key,
          text: label,
          selected: key === state.strategy,
        })))),
        button('Download config', 'primary', () => {
          download('variant-config.json', ui.config.textContent);
        }),
        button('Copy config', '', () => copy(ui.config.textContent)),
        button('Copy snippet', '', () => copy(SNIPPET)),
      ),
      h('pre', { class: 'vs-config' }, ui.config),
      muted('Thompson sampling needs the runtime to update counts; the snippet is fixed weights.'),
    ),
  );
  const handoff = received('variants');
  document.querySelector('main').replaceChildren(
    shell(
      'Variant studio',
      'Weights, simulation and a runtime config for persona variants.',
      state.conn,
      () => settings(state.conn, () => window.location.reload()),
    ),
    h(
      'section',
      { class: 'ck-section' },
      h('h2', { text: '1 · Variants' }),
      hrow(
        handoff ? button('Use Persona summaries output', 'primary', useHandoff) : null,
        button('Load sample', '', () => accept(sample())),
        button('Upload JSON', '', upload),
      ),
      ui.paste,
      hrow(button('Parse pasted JSON', '', () => guard(() => accept(JSON.parse(ui.paste.value))))),
      ui.dataInfo,
    ),
    ui.workspace,
  );
  views.data();
  views.plan();
  if (handoff) accept(handoff);
};

const start = async () => {
  state.conn = await connect();
  build();
  window.addEventListener('resize', () => views.result());
};

start();
