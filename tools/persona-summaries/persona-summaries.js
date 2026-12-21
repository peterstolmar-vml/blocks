/*
 * Persona summaries (UI). The logic lives in engine.js.
 * Runs in the DA sidebar (library plugin) or a Sidekick palette, or standalone with
 * ?org=&repo=&path= and a token in Settings.
 */
import {
  button,
  cleanPath,
  connect,
  copyText,
  download,
  field,
  grade,
  h,
  hrow,
  hsplit,
  llmConfig,
  muted,
  read,
  settings,
  share,
  shell,
  toast,
  toCSV,
  words,
  write,
} from '../csc-kit/csc-kit.js';
import {
  MAX_PERSONAS,
  BATCH,
  TONES,
  autoMap,
  chunk,
  clampCount,
  crawl,
  engineName,
  ensurePreferred,
  groups,
  lines,
  loadSegments,
  matrix,
  makePersona,
  pack,
  payload,
  proposePersonas,
  runBatch,
  shares,
  state,
} from './engine.js';

const HUES = [212, 262, 152, 32, 340, 186, 52, 290, 110, 8];
const ui = {};
const views = {};

const hue = (i) => `hsl(${HUES[i % HUES.length]} 70% 55%)`;
const saveOptions = () => write('ps:options', state.options);

/* ---------- 1 · knowledge ---------- */

views.summary = () => {
  const items = pack();
  const total = state.sources.filter((s) => s.on).reduce((n, s) => n + s.words, 0);
  if (!state.sources.length) {
    ui.knowledge.textContent = 'Load the page to build the knowledge pack.';
  } else {
    const trimmed = total > 2500 ? ', trimmed to fit the model' : '';
    const tokens = Math.round(total * 1.4);
    const sizes = `${total} words (about ${tokens} tokens)`;
    ui.knowledge.textContent = `${items.length} sources, ${sizes}${trimmed}`;
  }
  const n = state.personas.length;
  ui.run.disabled = !n || !items.length;
  ui.run.textContent = `Generate ${n} summar${n === 1 ? 'y' : 'ies'}`;
};

const sourceRow = (s) => h(
  'label',
  { class: 'ck-source' },
  h('input', {
    type: 'checkbox',
    checked: Boolean(s.on),
    disabled: Boolean(s.error),
    onchange: (e) => {
      s.on = e.target.checked;
      views.summary();
    },
  }),
  h('span', { class: `ck-badge ${s.kind}`, text: s.kind }),
  h(
    'span',
    { class: 'ck-grow' },
    s.error ? `${s.path} (could not read)` : s.title,
    h('small', { text: s.path }),
  ),
  h('span', { class: 'ck-muted', text: `${s.words} words` }),
);

views.sources = () => {
  ui.sources.replaceChildren(...state.sources.map(sourceRow));
  views.summary();
};

const loadPage = async () => {
  state.path = cleanPath(ui.path.value, state.conn.org, state.conn.repo);
  ui.path.value = state.path;
  ui.knowledge.textContent = 'Reading the page and everything it depends on…';
  try {
    state.sources = await crawl(state.conn, state.path);
    views.sources();
  } catch (e) {
    ui.knowledge.textContent = e.message;
  }
};

/* ---------- 2 · personas ---------- */

views.personas = () => {
  const list = state.personas;
  ui.personaCount.textContent = `${list.length} of ${MAX_PERSONAS}`;
  ui.personas.replaceChildren(...list.slice(0, 8).map((p) => h(
    'li',
    {},
    h('strong', { text: p.name }),
    h('span', { class: 'ck-muted', text: p.description }),
  )));
  if (list.length > 8) {
    ui.personas.append(h('li', { class: 'ck-muted', text: `and ${list.length - 8} more` }));
  }
  views.summary();
};

const setPersonas = (seeds) => {
  state.personas = seeds.slice(0, MAX_PERSONAS).map(makePersona);
  state.variants = [];
  views.personas();
  views.results();
  if (seeds.length > MAX_PERSONAS) toast(`Limited to ${MAX_PERSONAS} personas`);
};

const countInput = () => h('input', {
  type: 'number',
  min: 1,
  max: MAX_PERSONAS,
  value: state.options.count,
  'aria-label': 'Number of personas',
  onchange: (e) => {
    state.options.count = clampCount(e.target.value);
    saveOptions();
  },
});

const segmentsPane = () => {
  const folder = h('input', { value: read('ps:folder', '/demo/csc/data') });
  const prefix = h('input', { value: read('ps:prefix', 'audience-') });
  const load = async () => {
    try {
      write('ps:folder', folder.value);
      write('ps:prefix', prefix.value);
      state.segments = await loadSegments(folder.value, prefix.value.trim());
      ui.segmentList.textContent = state.segments.map((s) => s.name).join(' · ');
      toast(`${state.segments.length} segments loaded`);
    } catch (e) {
      toast(e.message);
    }
  };
  const use = () => {
    if (!state.segments.length) {
      toast('Load segments first');
      return;
    }
    setPersonas(state.segments.map((s) => ({
      name: s.name,
      description: s.description || s.text.slice(0, 160),
      segment: s.id,
    })));
  };
  return [
    field('Folder with segments', folder, 'Structured Content documents, one per segment.'),
    field('File name starts with', prefix),
    hrow(button('Load segments', '', load), button('Use as personas', 'primary', use)),
  ];
};

const matrixPane = () => {
  const area = (value) => h('textarea', { rows: 2, value });
  const roles = area('Marketer, Developer, Executive, Procurement lead');
  const industries = area('Retail, Financial services, Healthcare, Media');
  const intents = area('Evaluate, Buy now, Learn, Renew');
  const count = countInput();
  const build = () => setPersonas(matrix(
    lines(roles.value),
    lines(industries.value),
    lines(intents.value),
    clampCount(count.value),
  ));
  return [
    field('Roles', roles),
    field('Industries', industries),
    field('Intents', intents),
    field('How many (up to 100)', count),
    button('Build personas', 'primary', build),
  ];
};

const llmPane = () => {
  const count = countInput();
  const propose = async (e) => {
    const trigger = e.target;
    trigger.disabled = true;
    try {
      setPersonas(await proposePersonas(clampCount(count.value)));
    } catch (err) {
      toast(err.message);
    } finally {
      trigger.disabled = false;
    }
  };
  return [
    muted('The model proposes personas that fit the content (needs an LLM endpoint).'),
    field('How many (up to 100)', count),
    button('Propose with LLM', 'primary', propose),
  ];
};

const pastePane = () => {
  const area = h('textarea', { rows: 4, placeholder: 'One persona per line: Name: description' });
  const use = () => setPersonas(area.value.split('\n').map((l) => l.trim()).filter(Boolean)
    .map((l) => {
      const [name, ...rest] = l.split(':');
      return { name: name.trim(), description: rest.join(':').trim() };
    }));
  return [field('Personas', area), button('Use these', 'primary', use)];
};

const personaTabs = () => {
  const panes = {
    segments: segmentsPane,
    matrix: matrixPane,
    llm: llmPane,
    paste: pastePane,
  };
  const body = h('div', { class: 'ck-pane' });
  const tabs = h('div', { class: 'ck-tabs', role: 'tablist' });
  const show = (key) => {
    [...tabs.children].forEach((t) => {
      t.setAttribute('aria-selected', String(t.dataset.key === key));
    });
    body.replaceChildren(...panes[key]());
  };
  Object.keys(panes).forEach((key) => {
    const label = key[0].toUpperCase() + key.slice(1);
    const tab = button(label, 'tab', () => show(key), { role: 'tab' });
    tab.dataset.key = key;
    tabs.append(tab);
  });
  show('segments');
  return [tabs, body];
};

/* ---------- 4 · results ---------- */

views.allocation = () => {
  ui.allocation.replaceChildren(...groups().map((g) => {
    const bar = h('div', { class: 'ck-stack' });
    shares(g).filter((x) => x.share > 0).forEach(({ v, share: part }) => {
      const pct = Math.round(part * 100);
      const text = part >= 0.12 ? `${pct}%` : '';
      const seg = h('span', { title: `${v.persona}: ${pct}%`, text });
      seg.style.setProperty('flex-grow', String(part));
      seg.style.setProperty('background', hue(state.variants.indexOf(v)));
      bar.append(seg);
    });
    const label = h('span', { text: `${g.name} (${g.items.length})` });
    return h('div', { class: 'ck-alloc' }, label, bar);
  }));
};

const gradeText = (v) => `grade ${grade(v.summary)} · ${words(v.summary)} words`;

const textEdit = (v, key, node) => {
  node.addEventListener('input', () => {
    v[key] = node.value;
    if (key === 'summary') {
      const root = node.closest('.ps-variant');
      root.querySelector('.grade').textContent = gradeText(v);
    }
  });
  return node;
};

const segmentSelect = (v) => {
  const options = [['', 'Unmapped (default)'], ...state.segments.map((s) => [s.id, s.name])];
  return h('select', {
    'aria-label': 'Segment',
    onchange: (e) => {
      v.segment = e.target.value;
      ensurePreferred();
      views.results();
    },
  }, ...options.map(([value, text]) => h('option', {
    value,
    text,
    selected: value === v.segment,
  })));
};

const weightInput = (v) => h('input', {
  type: 'number',
  min: 0,
  max: 100,
  value: v.weight,
  'aria-label': 'Weight',
  disabled: state.mode !== 'rotation',
  onchange: (e) => {
    v.weight = Number(e.target.value) || 0;
    views.allocation();
  },
});

const preferInput = (v) => h('input', {
  type: 'radio',
  name: `pref-${v.segment || 'default'}`,
  checked: v.preferred,
  disabled: state.mode !== 'preferred',
  onchange: () => {
    groups().find((g) => g.key === v.segment).items.forEach((x) => {
      x.preferred = x === v;
    });
    views.allocation();
  },
});

const flagBadge = (v) => (v.flags.length
  ? h('span', {
    class: 'ck-badge warn',
    title: v.flags.join('\n'),
    text: `${v.flags.length} to verify`,
  })
  : h('span', { class: 'ck-badge ok', text: 'Grounded' }));

const regenerate = async (i) => {
  const v = state.variants[i];
  const persona = state.personas.find((p) => p.id === v.personaId);
  if (!persona) return;
  const [next] = await runBatch([{ ...persona, segment: v.segment }], pack(), toast);
  state.variants[i] = { ...next, weight: v.weight, preferred: v.preferred };
  views.results();
};

const insert = (v) => state.conn.actions.sendText(`${v.headline}\n${v.summary}`);

const rowActions = (v, i) => h(
  'span',
  { class: 'ck-row' },
  state.conn.actions
    ? button('Insert', 'ghost small', () => insert(v))
    : null,
  button('Redo', 'ghost small', () => regenerate(i)),
  button('Remove', 'ghost small', () => {
    state.variants.splice(i, 1);
    if (state.variants.length) ensurePreferred();
    views.results();
  }),
);

const card = (v, i) => {
  const root = h(
    'article',
    { class: 'ck-card ps-variant', 'data-id': v.id },
    hsplit(h('strong', { text: v.persona }), muted(v.engine)),
    h(
      'div',
      { class: 'ck-row' },
      h('label', { class: 'ck-inline' }, 'Segment', segmentSelect(v)),
      h('label', { class: 'ck-inline' }, 'Weight', weightInput(v)),
      h('label', { class: 'ck-inline' }, preferInput(v), 'Preferred'),
    ),
    textEdit(v, 'headline', h('input', { value: v.headline, 'aria-label': 'Headline' })),
    textEdit(v, 'summary', h('textarea', { value: v.summary, rows: 4, 'aria-label': 'Summary' })),
    h(
      'div',
      { class: 'ck-row between' },
      textEdit(v, 'cta', h('input', { value: v.cta, 'aria-label': 'CTA', class: 'ck-narrow' })),
      flagBadge(v),
    ),
    hsplit(muted(gradeText(v), 'ck-muted grade'), rowActions(v, i)),
  );
  root.style.setProperty('border-left', `4px solid ${hue(i)}`);
  return root;
};

views.results = () => {
  ui.results.hidden = !state.variants.length;
  if (!state.variants.length) return;
  const verify = state.variants.filter((v) => v.flags.length).length;
  ui.cards.replaceChildren(...state.variants.map(card));
  ui.resultCount.textContent = `${state.variants.length} variants, ${verify} with items to verify`;
  views.allocation();
};

/* ---------- 3 · generate ---------- */

const run = async () => {
  const items = pack();
  const batches = chunk(state.personas, BATCH);
  state.controller = new AbortController();
  state.variants = [];
  ui.progress.hidden = false;
  ui.run.disabled = true;
  try {
    await batches.reduce((chain, batch, i) => chain.then(async () => {
      if (state.controller.signal.aborted) return;
      state.variants.push(...await runBatch(batch, items, toast));
      ui.bar.style.setProperty('--w', `${Math.round(((i + 1) / batches.length) * 100)}%`);
      ui.status.textContent = `${state.variants.length} of ${state.personas.length} done`;
    }), Promise.resolve());
  } catch (e) {
    if (!state.controller.signal.aborted) toast(e.message);
  }
  if (state.variants.length) {
    autoMap();
    ensurePreferred();
  }
  views.results();
  ui.progress.hidden = true;
  views.summary();
};

const choice = (label, options, current, onPick) => field(label, h('select', {
  onchange: (e) => onPick(e.target.value),
}, ...options.map((o) => h('option', {
  value: o,
  text: String(o),
  selected: String(o) === String(current),
}))));

const modeToggle = (value, label) => h('label', { class: 'ck-inline' }, h('input', {
  type: 'radio',
  name: 'mode',
  checked: state.mode === value,
  onchange: () => {
    state.mode = value;
    ensurePreferred();
    views.results();
  },
}), label);

const exportRow = () => {
  const json = () => JSON.stringify(payload(), null, 2);
  const csvRows = () => state.variants.map((v) => ({ ...v, flags: v.flags.join('; ') }));
  const cols = ['id', 'persona', 'segment', 'weight', 'preferred', 'headline', 'summary', 'cta'];
  const csv = () => toCSV(csvRows(), [...cols, 'flags']);
  const copy = () => copyText(json()).then((ok) => toast(ok ? 'Copied' : 'Copy is blocked here'));
  const studio = () => {
    share('variants', payload());
    const url = new URL('../variant-studio/variant-studio.html', window.location.href);
    window.open(url, '_blank', 'noopener');
  };
  return h(
    'div',
    { class: 'ck-row' },
    button('Export JSON', '', () => download('persona-variants.json', json())),
    button('Export CSV', '', () => download('persona-variants.csv', csv(), 'text/csv')),
    button('Copy JSON', '', copy),
    button('Open in Variant Studio', 'primary', studio),
  );
};

/* ---------- page ---------- */

const build = () => {
  ui.path = h('input', { value: state.path, 'aria-label': 'Page path' });
  ui.knowledge = h('p', { class: 'ck-muted' });
  ui.sources = h('div', { class: 'ck-sources' });
  ui.personaCount = h('span', { class: 'ck-chip' });
  ui.personas = h('ul', { class: 'ck-plain' });
  ui.segmentList = h('p', { class: 'ck-muted' });
  ui.run = button('Generate', 'primary', run, { disabled: true });
  ui.bar = h('span', { class: 'ck-bar' });
  ui.status = h('span', { class: 'ck-muted' });
  ui.progress = h(
    'div',
    { class: 'ck-progress', hidden: true },
    ui.bar,
    ui.status,
    button('Stop', 'ghost small', () => state.controller && state.controller.abort()),
  );
  ui.cards = h('div', { class: 'ps-cards' });
  ui.allocation = h('div', { class: 'ck-allocs' });
  ui.resultCount = h('span', { class: 'ck-muted' });
  ui.results = h(
    'section',
    { class: 'ck-section', hidden: true },
    h('h2', { text: '4 · Map to segments' }),
    ui.resultCount,
    hrow(
      modeToggle('preferred', 'Preferred variant per segment'),
      modeToggle('rotation', 'Weighted rotation'),
    ),
    ui.allocation,
    exportRow(),
    ui.cards,
  );
  const note = llmConfig().endpoint
    ? ''
    : ' Offline: it reorders sentences from your page. Add an LLM endpoint for rewriting.';
  document.querySelector('main').replaceChildren(
    shell(
      'Persona summaries',
      'Up to 100 grounded summaries of this page, mapped to your segments.',
      state.conn,
      () => settings(state.conn, () => window.location.reload()),
    ),
    h(
      'section',
      { class: 'ck-section' },
      h('h2', { text: '1 · Knowledge' }),
      h('div', { class: 'ck-row' }, ui.path, button('Load', 'primary', loadPage)),
      ui.knowledge,
      ui.sources,
    ),
    h(
      'section',
      { class: 'ck-section' },
      h('h2', { text: '2 · Personas' }),
      ...personaTabs(),
      ui.segmentList,
      ui.personaCount,
      ui.personas,
    ),
    h(
      'section',
      { class: 'ck-section' },
      h('h2', { text: '3 · Generate' }),
      h(
        'div',
        { class: 'ck-row' },
        choice('Length', [30, 60, 100, 150], state.options.words, (v) => {
          state.options.words = Number(v);
          saveOptions();
        }),
        choice('Tone', TONES, state.options.tone, (v) => {
          state.options.tone = v;
          saveOptions();
        }),
      ),
      h('p', { class: 'ck-muted', text: `Engine: ${engineName()}.${note}` }),
      ui.run,
      ui.progress,
    ),
    ui.results,
  );
  views.personas();
  views.summary();
};

const start = async () => {
  state.conn = await connect();
  state.path = state.conn.path;
  build();
  if (state.conn.org && state.conn.repo) loadPage();
  else ui.knowledge.textContent = 'Open Settings and enter the org and site to connect.';
};

start();
