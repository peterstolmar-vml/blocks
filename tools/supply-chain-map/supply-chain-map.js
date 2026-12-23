/*
 * Supply chain map: see what a page depends on and what still has to be previewed or
 * published, in the right order. Works in the DA sidebar or a Sidekick palette.
 *  - the dependency graph is the page, its fragments and its Structured Content
 *  - the state of each document comes from the source, preview and live timestamps
 *  - a folder scan answers "where is this fragment used?"
 * The tool is read-only: it lists what to do and never publishes anything.
 */
import {
  button,
  cleanPath,
  connect,
  copyText,
  crawlDeps,
  field,
  h,
  hrefPath,
  hrow,
  hsplit,
  listFolder,
  muted,
  parseDoc,
  readDoc,
  settings,
  shell,
  statusOf,
  toast,
} from '../csc-kit/csc-kit.js';
import {
  BOX,
  STATE_COLOR,
  assess,
  checklist,
  layout,
  order,
} from './graph.js';

const NS = 'http://www.w3.org/2000/svg';
const MAX_SCAN = 60;
const KIND_COLOR = { page: '#4c9bff', fragment: '#7c5cff', data: '#2ee6a6' };

const state = {
  conn: null,
  path: '/',
  nodes: [],
  edges: [],
  status: new Map(),
  modified: new Map(),
  verdict: new Map(),
  selected: '',
  refs: new Map(),
};
const ui = {};
const views = {};

const svg = (tag, attrs = {}, ...kids) => {
  const node = document.createElementNS(NS, tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  node.append(...kids.flat().filter(Boolean));
  return node;
};

const badge = (kind) => h('span', { class: `ck-badge ${kind}`, text: kind });
const when = (t) => (t ? new Date(t).toLocaleString() : 'never');
const parentOf = (path) => path.replace(/\/[^/]*$/, '') || '/';
const short = (text, n) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);
const nodeOf = (path) => state.nodes.find((n) => n.path === path);

const editUrl = (node) => {
  const { org, repo } = state.conn;
  const kind = node.form ? 'form' : 'edit';
  return `https://da.live/${kind}#/${org}/${repo}${node.path === '/' ? '/index' : node.path}`;
};

/* ---------- data ---------- */

const loadModified = async () => {
  const folders = [...new Set(state.nodes.map((n) => parentOf(n.path)))];
  const lists = await Promise.all(folders.map((f) => listFolder(state.conn, f).catch(() => [])));
  state.modified = new Map(lists.flat().map((i) => [i.path, i.modified]));
};

const modifiedOf = (path) => state.modified.get(path) || state.modified.get(`${path}/index`) || 0;

const loadStatus = async () => {
  await loadModified();
  const all = await Promise.all(state.nodes
    .map((n) => statusOf(state.conn, n.path).catch(() => null)));
  state.status = new Map(state.nodes.map((n, i) => [n.path, all[i]]));
  state.verdict = new Map(state.nodes.map((n) => [
    n.path,
    assess(state.status.get(n.path), modifiedOf(n.path)),
  ]));
};

const loadMap = async () => {
  state.path = cleanPath(ui.path.value, state.conn.org, state.conn.repo);
  ui.path.value = state.path;
  ui.info.textContent = 'Reading the page and everything it depends on…';
  try {
    const found = await crawlDeps(state.conn, state.path, { depth: 3, max: 40 });
    state.nodes = found.nodes;
    state.edges = found.edges;
    state.selected = state.path;
    views.all();
    ui.info.textContent = 'Checking source, preview and live state…';
    await loadStatus();
    ui.info.textContent = '';
    views.all();
  } catch (e) {
    ui.info.textContent = e.message;
  }
};

const scan = async (folder, input) => {
  const trigger = input;
  trigger.disabled = true;
  try {
    const files = (await listFolder(state.conn, cleanPath(folder))).filter((i) => !i.folder);
    const docs = await Promise.all(files.slice(0, MAX_SCAN).map((i) => readDoc(state.conn, i.path)
      .then(parseDoc)
      .then((d) => ({
        path: i.path,
        targets: [...new Set(d.links.map((l) => hrefPath(l.href, state.conn)).filter(Boolean))],
      }))
      .catch(() => null)));
    state.refs = new Map();
    docs.filter(Boolean).forEach((d) => d.targets.forEach((t) => {
      state.refs.set(t, [...(state.refs.get(t) || []), d.path]);
    }));
    toast(`Scanned ${docs.filter(Boolean).length} documents`);
    views.details();
  } catch (e) {
    toast(e.message);
  } finally {
    trigger.disabled = false;
  }
};

/* ---------- views ---------- */

const edgePath = (a, b) => {
  const x1 = a.x + BOX.w;
  const y1 = a.y + (BOX.h / 2);
  const mid = (b.x - x1) / 2;
  const y2 = b.y + (BOX.h / 2);
  return `M${x1},${y1} C${x1 + mid},${y1} ${b.x - mid},${y2} ${b.x},${y2}`;
};

const nodeView = (n, lay) => {
  const at = lay.pos.get(n.path);
  const verdict = state.verdict.get(n.path);
  const color = verdict ? STATE_COLOR[verdict.state] : STATE_COLOR.unknown;
  const pick = () => {
    state.selected = n.path;
    views.graph();
    views.details();
  };
  const g = svg(
    'g',
    {
      class: `sm-node${n.path === state.selected ? ' is-selected' : ''}`,
      transform: `translate(${at.x} ${at.y})`,
      tabindex: 0,
      role: 'button',
      'aria-label': `${n.title}, ${verdict ? verdict.note : 'checking'}`,
    },
    svg('rect', {
      width: BOX.w,
      height: BOX.h,
      rx: 10,
      stroke: KIND_COLOR[n.kind],
    }),
    svg('text', { x: 14, y: 20 }, short(n.title, 24)),
    svg('text', { x: 14, y: 37, class: 'sm-sub' }, `${n.kind} · ${n.words} words`),
    svg('circle', {
      cx: BOX.w - 16,
      cy: BOX.h / 2,
      r: 6,
      fill: color,
    }),
  );
  g.addEventListener('click', pick);
  g.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick();
    }
  });
  return g;
};

views.graph = () => {
  ui.graph.replaceChildren();
  if (!state.nodes.length) return;
  const lay = layout(state.nodes, state.edges);
  const pad = 14;
  const root = svg('svg', {
    class: 'sm-svg',
    viewBox: `${-pad} ${-pad} ${lay.width + (pad * 2)} ${lay.height + (pad * 2)}`,
    role: 'group',
    'aria-label': 'Dependency graph',
  });
  state.edges.forEach((e) => {
    const hot = e.from === state.selected || e.to === state.selected;
    root.append(svg('path', {
      d: edgePath(lay.pos.get(e.from), lay.pos.get(e.to)),
      class: `sm-edge${hot ? ' is-hot' : ''}`,
    }));
  });
  state.nodes.forEach((n) => root.append(nodeView(n, lay)));
  ui.graph.append(root);
};

const countStates = () => {
  const counts = {};
  state.verdict.forEach((v) => {
    counts[v.state] = (counts[v.state] || 0) + 1;
  });
  return Object.entries(counts).map(([key, n]) => h('span', {
    class: 'ck-chip',
    style: `border-color:${STATE_COLOR[key]};color:${STATE_COLOR[key]}`,
    text: `${n} ${key}`,
  }));
};

const links = (paths, empty) => (paths.length
  ? h('ul', { class: 'ck-plain' }, ...paths.map((p) => h('li', {}, button(
    (nodeOf(p) && nodeOf(p).title) || p,
    'ghost small',
    () => {
      state.selected = p;
      views.graph();
      views.details();
    },
    { title: p },
  ))))
  : muted(empty));

const timeline = (path) => {
  const status = state.status.get(path);
  const rows = [
    ['Source edited', modifiedOf(path)],
    ['Preview', status ? status.preview : 0],
    ['Live', status ? status.live : 0],
  ];
  return h('dl', { class: 'sm-times' }, ...rows.flatMap(([label, t]) => [
    h('dt', { text: label }),
    h('dd', { text: when(t) }),
  ]));
};

views.details = () => {
  const node = nodeOf(state.selected);
  if (!node) {
    ui.details.replaceChildren(muted('Select a document in the map.'));
    return;
  }
  const verdict = state.verdict.get(node.path);
  const uses = state.edges.filter((e) => e.from === node.path).map((e) => e.to);
  const usedBy = [...new Set([
    ...state.edges.filter((e) => e.to === node.path).map((e) => e.from),
    ...(state.refs.get(node.path) || []),
  ])];
  const folder = h('input', { value: parentOf(state.path), 'aria-label': 'Folder to scan' });
  ui.details.replaceChildren(
    hsplit(h('h3', { text: node.title }), badge(node.kind)),
    muted(node.path),
    verdict ? h('p', {
      class: 'sm-verdict',
      style: `color:${STATE_COLOR[verdict.state]}`,
      text: verdict.note,
    }) : null,
    timeline(node.path),
    h('h4', { text: `Depends on (${uses.length})` }),
    links(uses, 'Nothing: this document is self-contained.'),
    h('h4', { text: `Used by (${usedBy.length})` }),
    links(usedBy, 'No other document in the map links here.'),
    hrow(
      h('a', {
        class: 'ck-btn small',
        href: editUrl(node),
        target: '_blank',
        rel: 'noopener',
        text: 'Open in editor',
      }),
      button('Copy path', 'ghost small', () => copyText(node.path).then(() => toast('Copied'))),
    ),
    h('h4', { text: 'Where else is it used?' }),
    hrow(folder, button('Scan folder', 'small', (e) => scan(folder.value, e.target))),
    muted(`Reads up to ${MAX_SCAN} documents in the folder.`),
  );
};

views.order = () => {
  const paths = order(state.edges, state.path).filter((p) => nodeOf(p));
  const todo = checklist(paths, state.verdict);
  ui.order.replaceChildren(
    ...paths.map((p) => {
      const v = state.verdict.get(p);
      const note = v ? v.note : 'checking';
      const todoText = v && v.actions.length ? v.actions.join(' + ') : 'ok';
      return h(
        'li',
        {},
        h('span', { class: 'sm-dot', style: `background:${STATE_COLOR[v ? v.state : 'unknown']}` }),
        h('span', { class: 'ck-grow' }, nodeOf(p).title, h('small', { text: note })),
        muted(todoText),
      );
    }),
  );
  ui.copyOrder.disabled = !todo;
  ui.copyOrder.onclick = () => copyText(todo)
    .then((ok) => toast(ok ? 'Checklist copied' : 'Copy is blocked here'));
};

views.summary = () => {
  ui.summary.replaceChildren(...countStates());
};

views.all = () => {
  ui.results.hidden = !state.nodes.length;
  views.summary();
  views.graph();
  views.details();
  views.order();
};

/* ---------- page ---------- */

const build = () => {
  ui.path = h('input', { value: state.path, 'aria-label': 'Page path' });
  ui.info = muted('');
  ui.summary = h('div', { class: 'ck-row' });
  ui.graph = h('div', { class: 'sm-graph' });
  ui.details = h('div', { class: 'sm-details' });
  ui.order = h('ol', { class: 'sm-order' });
  ui.copyOrder = button('Copy checklist', 'small', () => {});
  ui.results = h(
    'div',
    { hidden: true },
    h('section', { class: 'ck-section' }, h('h2', { text: 'Map' }), ui.summary, ui.graph),
    h(
      'div',
      { class: 'sm-cols' },
      h('section', { class: 'ck-section' }, h('h2', { text: 'Details' }), ui.details),
      h(
        'section',
        { class: 'ck-section' },
        hsplit(h('h2', { text: 'Preview and publish order' }), ui.copyOrder),
        muted('Dependencies come first, so a page never goes live before its fragments.'),
        ui.order,
      ),
    ),
  );
  document.querySelector('main').replaceChildren(
    shell(
      'Supply chain map',
      'Dependencies and publish state of this page.',
      state.conn,
      () => settings(state.conn, () => window.location.reload()),
    ),
    h(
      'section',
      { class: 'ck-section' },
      hrow(field('Page', ui.path), button('Map it', 'primary', loadMap)),
      ui.info,
    ),
    ui.results,
  );
};

const start = async () => {
  state.conn = await connect();
  state.path = state.conn.path;
  build();
  if (state.conn.org && state.conn.repo) loadMap();
  else ui.info.textContent = 'Open Settings and enter the org and site to connect.';
};

start();
