/*
 * CSC Console: control plane for the agentic content supply chain demo.
 * Renders the pipeline rail, the side panel and the approval dialog, and
 * exposes the helpers shared by the other csc-* blocks (fetchSC, askAgent...).
 *
 * Authoring (one row per setting, key in the first cell):
 *   campaign | link to a csc-campaign Structured Content document
 * Variants: (none) pipeline | layer (authoring tools only) | card (in-chat app)
 *
 * Related modules (loaded from here):
 *   csc-copilot.js  hover toolbar, selection bubble, dock, prompt links
 *   csc-chat.js     simulated Coworker chat, used when no real chat answers csc:agent
 *   csc-guard.js    pre-publish checks (contrast, alt text, headings, links)
 */
import initCopilot from './csc-copilot.js';
import initChat from './csc-chat.js';
import initGuard from './csc-guard.js';

const STORE = 'csc:state';
const REF = /^self:\/\/#(.+)$/;
const MARK = { done: '✓', active: '●', pending: '○' };
const WORD = { done: 'Done', active: 'In progress', pending: 'Queued' };
const TABS = {
  stage: 'Stage',
  meta: 'Metadata',
  activity: 'Activity',
  checks: 'Checks',
};
const ACK_MS = 700;

const state = {
  campaign: {},
  stages: [],
  base: 0,
  idx: 0,
  sel: 0,
  tab: 'stage',
  log: [],
  confirmed: [],
};
const ui = {};
const cache = new Map();
const waiting = new Map();
let seq = 0;
let toastEl;
let toastTimer;

/* ---------- small DOM helpers ---------- */

export const el = (tag, cls = '', text = '') => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};

export const btn = (label, cls, onClick) => {
  const node = el('button', `csc-btn ${cls}`.trim(), label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
};

const list = (value) => (Array.isArray(value) ? value : []);

/* session storage can throw when it is blocked (for example in embedded frames) */
export const store = {
  get: (key) => {
    try {
      return window.sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key, value) => {
    try {
      window.sessionStorage.setItem(key, value);
    } catch {
      // storage unavailable: state simply is not persisted
    }
  },
};

export const copy = (text) => {
  if (!navigator.clipboard) return Promise.resolve(false);
  return navigator.clipboard.writeText(text).then(() => true, () => false);
};

export const cellPath = (cell) => {
  const link = cell.querySelector('a');
  if (!link) return cell.textContent.trim();
  try {
    return new URL(link.href, window.location.href).pathname;
  } catch {
    return link.textContent.trim();
  }
};

export const readConfig = (block) => {
  const cfg = {};
  [...block.children].forEach((row) => {
    const [key, value] = row.children;
    if (!key || !value) return;
    const name = key.textContent.trim().toLowerCase();
    cfg[name] = [...(cfg[name] || []), cellPath(value)];
  });
  return cfg;
};

export const daLink = (kind, path) => {
  const parts = window.location.hostname.split('.')[0].split('--');
  if (parts.length !== 3) return '';
  const [, site, org] = parts;
  const page = path.endsWith('/') ? `${path}index` : path;
  return `https://da.live/${kind}#/${org}/${site}${page}`;
};

/* ---------- Structured Content (da-form wire format) ---------- */

const build = (node, byId) => {
  const out = {};
  [...node.children].forEach((row) => {
    const [head, cell] = row.children;
    const label = head ? head.querySelector('h3') : null;
    if (!label || !cell) return;
    const resolve = (text) => {
      const ref = REF.exec(text);
      return ref && byId[ref[1]] ? build(byId[ref[1]], byId) : text;
    };
    const items = cell.querySelector('ul');
    out[label.textContent.trim()] = items
      ? [...items.children].map((li) => resolve(li.textContent.trim()))
      : resolve(cell.textContent.trim());
  });
  return out;
};

export const parseSC = (html) => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const blocks = [...doc.querySelectorAll('div[class]')];
  const byId = {};
  blocks.forEach((b) => {
    if (b.classList.length > 1) byId[b.classList[b.classList.length - 1]] = b;
  });
  const root = blocks.find((b) => b.classList.length === 1 && !b.classList.contains('da-form'));
  return root ? build(root, byId) : {};
};

export const fetchSC = (path) => {
  if (!cache.has(path)) {
    cache.set(path, fetch(`${path}.plain.html`)
      .then((res) => (res.ok ? res.text() : ''))
      .then(parseSC)
      .catch(() => ({})));
  }
  return cache.get(path);
};

/* ---------- state, events, persistence ---------- */

/* read-only view for the chat simulation */
export const snapshot = () => ({
  campaign: state.campaign,
  stages: state.stages,
  idx: state.idx,
  base: state.base,
});

export const readStage = () => {
  try {
    return JSON.parse(store.get(STORE)) || {};
  } catch {
    return {};
  }
};

export const isActivated = (saved = readStage()) => {
  const at = list(saved.names).findIndex((name) => /activate/i.test(name));
  return at >= 0 && saved.idx > at;
};

const save = () => {
  store.set(STORE, JSON.stringify({
    idx: state.idx,
    names: state.stages.map((s) => s.name),
    log: state.log,
    confirmed: state.confirmed,
  }));
};

const emit = () => {
  save();
  window.dispatchEvent(new CustomEvent('csc:stage', {
    detail: { idx: state.idx, activated: isActivated() },
  }));
};

const statusOf = (i) => {
  if (i < state.idx) return 'done';
  return i === state.idx ? 'active' : 'pending';
};

const timeOf = (i) => {
  if (i < state.base) return state.stages[i].time;
  return i < state.idx ? 'Just now' : WORD[statusOf(i)];
};

/* ---------- toast + agent bridge ---------- */

export const toast = (message, detail = '') => {
  if (!toastEl) {
    toastEl = el('div', 'csc-ui csc-toast');
    toastEl.setAttribute('role', 'status');
    document.body.append(toastEl);
  }
  toastEl.replaceChildren(el('strong', '', message));
  if (detail) toastEl.append(el('span', '', detail.slice(0, 120)));
  toastEl.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('is-visible'), 4200);
};

export const logActivity = (kind, actor, text) => {
  const clock = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  state.log = [{
    time: `Today · ${clock}`,
    actor,
    kind,
    text,
  }, ...state.log].slice(0, 20);
  save();
  if (ui.refresh) ui.refresh();
};

const parentOrigin = () => {
  if (window.parent === window) return '';
  const [ancestor] = window.location.ancestorOrigins || [];
  if (ancestor) return ancestor;
  try {
    return new URL(document.referrer).origin;
  } catch {
    return '';
  }
};

/**
 * One adapter between on-page controls and the Coworker chat.
 * 1. window event "csc:agent" (cancelable): a host script on the page can answer it and
 *    call event.preventDefault() to say "handled".
 * 2. when embedded in the workspace, postMessage to its real origin
 *      out: { type: 'csc:agent-prompt', id, prompt, ctx }
 *      in:  { type: 'csc:agent-ack', id } within ACK_MS, otherwise step 3
 * 3. the simulated chat (csc-chat.js) answers, so every control works standalone too.
 * Re-point this single function to wire a different chat contract.
 */
export const askAgent = (prompt, ctx = {}) => {
  const detail = { prompt, ctx: { path: window.location.pathname, ...ctx } };
  logActivity('human', 'You', `Asked Coworker: ${prompt.slice(0, 140)}`);
  const event = new CustomEvent('csc:agent', { detail, cancelable: true });
  if (!window.dispatchEvent(event)) return;
  ui.ensure();
  const origin = parentOrigin();
  if (!origin) {
    ui.chat.receive(prompt, detail.ctx);
    return;
  }
  seq += 1;
  const id = `csc-${seq}`;
  waiting.set(id, window.setTimeout(() => {
    waiting.delete(id);
    ui.chat.receive(prompt, detail.ctx);
  }, ACK_MS));
  window.parent.postMessage({ type: 'csc:agent-prompt', id, ...detail }, origin);
};

export const openChat = (options) => {
  ui.ensure();
  ui.chat.open(options);
};

/* ---------- pipeline actions ---------- */

export const advance = () => {
  const done = state.stages[state.idx];
  if (!done) return;
  state.idx += 1;
  logActivity(done.kind, done.actor, done.result || `${done.name} complete`);
  emit();
  toast(`${done.name} complete`, done.result);
};

export const reset = () => {
  state.idx = state.base;
  state.log = [];
  state.confirmed = [];
  emit();
  toast('Pipeline reset to the authored baseline');
};

/* ---------- approval dialog ---------- */

const field = (label, control) => {
  const wrap = el('label', 'csc-field');
  wrap.append(el('span', 'csc-field-label', label), control);
  return wrap;
};

const radio = (value, label, checked) => {
  const wrap = el('label', 'csc-radio');
  const input = el('input');
  input.type = 'radio';
  input.name = 'csc-mode';
  input.value = value;
  input.checked = checked;
  wrap.append(input, el('span', '', label));
  return wrap;
};

const pagePath = () => {
  const { pathname } = window.location;
  return pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname;
};

const buildApproval = () => {
  const dialog = el('dialog', 'csc-ui csc-dialog');
  const form = el('form');
  form.method = 'dialog';
  const select = el('select');
  const when = el('input');
  when.type = 'datetime-local';
  const note = el('textarea');
  note.rows = 3;
  note.placeholder = 'Optional note for approvers';
  const modes = el('div', 'csc-modes');
  modes.append(
    radio('approval', 'Request approval', true),
    radio('schedule', 'Schedule publish', false),
  );
  const mode = () => form.elements['csc-mode'].value;
  const sync = () => {
    when.disabled = mode() !== 'schedule';
    when.required = !when.disabled;
  };
  const chips = el('div', 'csc-chips');
  const gate = el('div', 'csc-gate');
  const override = el('input');
  override.type = 'checkbox';
  const anyway = el('label', 'csc-radio');
  anyway.append(override, el('span', '', 'Send anyway'));
  const who = btn('Who approves this?', 'ghost', () => {
    askAgent(`Who would need to approve publishing ${select.value}?`, { action: 'approvers' });
  });
  const cancel = el('button', 'csc-btn ghost', 'Cancel');
  cancel.value = 'cancel';
  const send = el('button', 'csc-btn primary', 'Send to Coworker');
  send.value = 'send';
  const actions = el('div', 'csc-actions');
  actions.append(cancel, send);
  let blocked = false;
  const lock = () => {
    send.disabled = blocked && !override.checked;
  };
  const paint = () => {
    const info = ui.guard.summary();
    blocked = info.errors > 0;
    override.checked = false;
    anyway.hidden = !blocked;
    let text = 'Pre-publish checks passed.';
    if (info.warnings) text = `Pre-publish checks passed with ${info.warnings} to review.`;
    const many = info.errors > 1 ? 's' : '';
    if (blocked) text = `${info.errors} issue${many} to fix before publishing.`;
    gate.replaceChildren(el('p', blocked ? 'csc-warn' : 'csc-ok', text));
    if (info.count) {
      gate.append(btn('View checks', 'ghost', () => {
        dialog.close();
        ui.openPanel('checks');
      }));
    }
    if (blocked) gate.append(anyway);
    if (select.value !== pagePath()) {
      gate.append(el('p', 'csc-muted', 'Checks cover the open page only.'));
    }
    lock();
  };
  form.append(
    el('h2', '', 'Publish with approval'),
    el('p', 'csc-muted', 'Approvers are resolved from the site publish workflow and notified.'),
    field('Page', select),
    modes,
    field('Publish time', when),
    field('Comment', note),
    chips,
    who,
    gate,
    actions,
  );
  form.addEventListener('change', sync);
  select.addEventListener('change', paint);
  override.addEventListener('change', lock);
  dialog.append(form);
  dialog.addEventListener('close', () => {
    if (dialog.returnValue !== 'send') return;
    const text = note.value.trim() ? ` Comment: ${note.value.trim()}` : '';
    if (mode() === 'schedule') {
      const at = new Date(when.value).toISOString();
      askAgent(`Schedule ${select.value} to publish at ${at}.${text}`, { action: 'schedule' });
    } else {
      askAgent(`Request publish approval for ${select.value}.${text}`, { action: 'approval' });
    }
    dialog.returnValue = '';
  });
  const open = (page, kind = 'approval') => {
    const pages = [...new Set([page || pagePath(), pagePath(), ...list(state.campaign.pages)])];
    select.replaceChildren(...pages.map((p) => new Option(p, p)));
    [select.value] = pages;
    chips.replaceChildren(...list(state.campaign.approvers).map((a) => el('span', 'csc-chip', a)));
    const soon = new Date(Date.now() + 600000);
    soon.setMinutes(soon.getMinutes() - soon.getTimezoneOffset());
    when.min = soon.toISOString().slice(0, 16);
    const launch = state.campaign['launch-date'];
    when.value = launch ? `${launch}T09:00` : '';
    form.elements['csc-mode'].value = kind;
    sync();
    gate.replaceChildren(el('p', 'csc-muted', 'Running pre-publish checks…'));
    send.disabled = true;
    ui.guard.run().then(paint, () => {
      gate.replaceChildren(el('p', 'csc-muted', 'Pre-publish checks are unavailable.'));
      blocked = false;
      lock();
    });
    dialog.showModal();
  };
  sync();
  return { dialog, open };
};

/* ---------- side panel ---------- */

export const fact = (label, value) => {
  const wrap = el('div', 'csc-fact');
  wrap.append(el('dt', '', label), el('dd', '', value));
  return wrap;
};

const stageTab = () => {
  const view = el('div', 'csc-view');
  const stage = state.stages[state.sel];
  if (!stage) {
    view.append(el('p', 'csc-muted', 'Add a campaign to the csc-console block to see stages.'));
    return view;
  }
  const status = statusOf(state.sel);
  const facts = el('dl', 'csc-facts');
  facts.append(
    fact('Owner', `${stage.actor} · ${stage.kind}`),
    fact('Skill', stage.skill),
    fact('Updated', timeOf(state.sel)),
  );
  if (status === 'done' && stage.result) facts.append(fact('Result', stage.result));
  const actions = el('div', 'csc-actions');
  actions.append(btn('Run with Coworker', 'primary', () => {
    askAgent(stage.prompt, { stage: stage.name });
  }));
  if (stage.gate === 'true') {
    actions.append(btn('Request approval…', '', () => ui.approval.open()));
    actions.append(btn('Schedule…', '', () => ui.approval.open('', 'schedule')));
  }
  if (status === 'active') actions.append(btn('Mark complete (demo)', 'ghost', advance));
  view.append(
    el('span', `csc-chip is-${status}`, `${MARK[status]} ${WORD[status]}`),
    el('h3', '', stage.name),
    el('p', '', stage.summary),
    facts,
    actions,
  );
  return view;
};

const metaItem = (m) => {
  const verified = state.confirmed.includes(m.key) || m.source === 'human';
  const item = el('li', 'csc-meta-item');
  const bar = el('span', 'csc-bar');
  bar.style.setProperty('--csc-w', `${Number(m.confidence) || 0}%`);
  const head = el('div', 'csc-meta-head');
  const label = `Agent · ${m.confidence}%`;
  head.append(
    el('strong', '', m.key),
    el('span', `csc-chip is-${verified ? 'done' : 'review'}`, verified ? 'Verified' : label),
  );
  item.append(head, el('span', '', m.value), bar);
  if (!verified) {
    item.append(btn('Confirm', 'ghost', () => {
      state.confirmed.push(m.key);
      logActivity('human', 'You', `Confirmed metadata: ${m.key} = ${m.value}`);
      emit();
    }));
  }
  return item;
};

const metaTab = () => {
  const view = el('div', 'csc-view');
  const items = el('ul', 'csc-meta');
  items.append(...list(state.campaign.metadata).map(metaItem));
  view.append(items, btn('Ask Coworker to enrich', 'primary', () => {
    askAgent(
      `Review and enrich the metadata for the ${state.campaign.name} pages. Raise low confidence.`,
      { tab: 'meta' },
    );
  }));
  return view;
};

const activityTab = () => {
  const view = el('ol', 'csc-timeline');
  [...state.log, ...list(state.campaign.activity)].forEach((a) => {
    const item = el('li', `csc-event is-${a.kind}`);
    const body = el('div');
    body.append(el('strong', '', a.actor), el('time', '', a.time), el('p', '', a.text));
    item.append(el('span', 'csc-avatar', (a.actor || '?').slice(0, 1)), body);
    view.append(item);
  });
  return view;
};

const renderPanel = () => {
  ui.tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === state.tab)));
  const views = {
    stage: stageTab,
    meta: metaTab,
    activity: activityTab,
    checks: () => ui.guard.view(),
  };
  ui.title.textContent = state.campaign.name || 'Content supply chain';
  ui.body.replaceChildren(views[state.tab]());
};

export const closePanel = () => {
  if (!ui.root || !ui.root.classList.contains('is-open')) return;
  ui.root.classList.remove('is-open');
  ui.root.setAttribute('inert', '');
  if (ui.opener && ui.opener.focus) ui.opener.focus();
};

const ensureUi = () => {
  if (ui.root) return;
  ui.root = el('aside', 'csc-ui csc-panel');
  ui.root.setAttribute('aria-label', 'Content supply chain');
  ui.root.setAttribute('inert', '');
  ui.title = el('h2');
  ui.close = btn('×', 'icon', closePanel);
  ui.close.setAttribute('aria-label', 'Close panel');
  const head = el('div', 'csc-panel-head');
  head.append(el('span', 'csc-eyebrow', 'Supply chain'), ui.title, ui.close);
  const tabs = el('div', 'csc-tabs');
  tabs.setAttribute('role', 'tablist');
  ui.tabs = Object.entries(TABS).map(([id, label]) => {
    const tab = btn(label, 'tab', () => {
      state.tab = id;
      renderPanel();
    });
    tab.dataset.tab = id;
    tab.setAttribute('role', 'tab');
    return tab;
  });
  tabs.append(...ui.tabs);
  ui.body = el('div', 'csc-panel-body');
  const foot = el('p', 'csc-panel-foot', 'Demo mode: progress is simulated.');
  ui.root.append(head, tabs, ui.body, foot);
  ui.guard = initGuard({
    el,
    btn,
    store,
    toast,
    copy,
    askAgent,
  });
  ui.chat = initChat({
    el,
    btn,
    copy,
    toast,
    snapshot,
    advance,
    logActivity,
    guard: ui.guard,
    closePanel,
    openPanel: (...args) => ui.openPanel(...args),
  });
  ui.approval = buildApproval();
  document.body.append(ui.root, ui.approval.dialog);
  ui.refresh = renderPanel;
  window.addEventListener('message', (e) => {
    const { data } = e;
    if (!data || data.type !== 'csc:agent-ack' || e.origin !== parentOrigin()) return;
    window.clearTimeout(waiting.get(data.id));
    if (waiting.delete(data.id)) toast('Sent to the workspace chat');
  });
  window.addEventListener('csc:checks', () => {
    if (ui.root.classList.contains('is-open') && state.tab === 'checks') renderPanel();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ui.root.classList.contains('is-open')) closePanel();
  });
  window.addEventListener('csc:stage', renderPanel);
};
ui.ensure = ensureUi;

export const openPanel = (tab, idx) => {
  ensureUi();
  if (tab) state.tab = tab;
  if (Number.isInteger(idx)) state.sel = idx;
  ui.chat.close();
  ui.opener = document.activeElement;
  ui.root.classList.add('is-open');
  ui.root.removeAttribute('inert');
  renderPanel();
  ui.close.focus();
};
ui.openPanel = openPanel;

export const openApproval = (page, kind) => {
  ensureUi();
  ui.approval.open(page, kind);
};

/* ---------- pipeline rail and in-chat card ---------- */

const count = () => {
  const total = state.stages.length;
  return `${Math.min(state.idx, total)} of ${total} stages complete`;
};

const buildHead = () => {
  const { campaign, stages } = state;
  const head = el('div', 'csc-head');
  const meta = el('ul', 'csc-meta-line');
  [['Owner', campaign.owner], ['Launch', campaign['launch-date']], ['KPI', campaign.kpi]]
    .filter(([, value]) => value)
    .forEach(([label, value]) => meta.append(el('li', '', `${label}: ${value}`)));
  const actions = el('div', 'csc-actions');
  actions.append(
    btn('Advance ▸', 'primary', advance),
    btn('Reset', 'ghost', reset),
    btn('Open panel', 'ghost', () => openPanel('stage', Math.min(state.idx, stages.length - 1))),
  );
  const title = el('div');
  title.append(el('span', 'csc-eyebrow', 'Campaign'), el('h2', '', campaign.name), meta);
  head.append(title, el('p', 'csc-progress', count()), actions);
  return head;
};

const buildRail = () => {
  const rail = el('ol', 'csc-rail');
  const pct = (state.idx / Math.max(state.stages.length, 1)) * 100;
  rail.style.setProperty('--csc-done', `${pct}%`);
  state.stages.forEach((stage, i) => {
    const status = statusOf(i);
    const item = el('li', `csc-step is-${status}`);
    const card = el('button', 'csc-stage');
    card.type = 'button';
    if (status === 'active') card.setAttribute('aria-current', 'step');
    card.append(
      el('span', 'csc-stage-mark', MARK[status]),
      el('span', 'csc-stage-name', stage.name),
      el('span', 'csc-stage-actor', stage.actor),
      el('span', 'csc-stage-time', timeOf(i)),
    );
    card.addEventListener('click', () => openPanel('stage', i));
    item.append(card);
    rail.append(item);
  });
  return rail;
};

const buildCard = () => {
  const { campaign, stages } = state;
  const next = stages[Math.min(state.idx, stages.length - 1)];
  const card = el('div', 'csc-card');
  const bar = el('span', 'csc-bar');
  bar.style.setProperty('--csc-w', `${(state.idx / Math.max(stages.length, 1)) * 100}%`);
  const actions = el('div', 'csc-actions');
  actions.append(
    btn('Run next step', 'primary', () => askAgent(next.prompt, { stage: next.name })),
    btn('Advance ▸', 'ghost', advance),
  );
  card.append(
    el('span', 'csc-eyebrow', 'Nexus · Content supply chain'),
    el('h2', '', campaign.name),
    bar,
    el('p', 'csc-progress', count()),
    el('p', '', `Next: ${next.name} · ${next.actor}`),
    actions,
  );
  return card;
};

const loadCampaign = async (path) => {
  const data = await fetchSC(path);
  const objects = (value) => list(value).filter((item) => typeof item === 'object');
  state.campaign = { ...data, metadata: objects(data.metadata), activity: objects(data.activity) };
  state.stages = objects(data.stages);
  const first = state.stages.findIndex((s) => s.status !== 'done');
  state.base = first < 0 ? state.stages.length : first;
  state.idx = state.base;
  const saved = readStage();
  const same = list(saved.names).join() === state.stages.map((s) => s.name).join();
  if (same && Number.isInteger(saved.idx)) {
    state.idx = saved.idx;
    state.log = list(saved.log);
    state.confirmed = list(saved.confirmed);
  }
};

export default async function decorate(block) {
  const cfg = readConfig(block);
  if (cfg.campaign) await loadCampaign(cfg.campaign[0]);
  ensureUi();
  initCopilot({
    askAgent,
    toast,
    openPanel,
    openApproval,
    openChat,
    daLink,
    el,
    btn,
    copy,
    store,
  });
  if (block.classList.contains('layer')) {
    block.remove();
    return;
  }
  if (!state.stages.length) {
    block.textContent = 'csc-console: add a "campaign" row that links to a csc-campaign document.';
    return;
  }
  const isCard = block.classList.contains('card');
  if (isCard) document.body.classList.add('csc-embed');
  const draw = () => {
    block.replaceChildren(...(isCard ? [buildCard()] : [buildHead(), buildRail()]));
  };
  draw();
  window.addEventListener('csc:stage', draw);
}
