/*
 * CSC Kit: shared helpers for the micro-frontends in /tools.
 * Each app is a plain HTML page that DA (or Sidekick) opens in a side panel or a palette:
 *   - the DA app SDK supplies the context (org, repo, path), an IMS token and actions
 *   - without the SDK the apps run standalone: ?org=&repo=&path= plus a token in Settings
 * Nothing here is specific to one app; the apps import what they need.
 */
const SDK_URL = 'https://da.live/nx/utils/sdk.js';
const DA = 'https://admin.da.live';
const HLX = 'https://admin.hlx.page';
const PREFIX = 'csc-tools:';

/* ---------- DOM ---------- */

export const h = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  Object.entries(props || {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === false) return;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  });
  node.append(...kids.flat().filter((kid) => kid !== null && kid !== undefined && kid !== false));
  return node;
};

export const hrow = (...kids) => h('div', { class: 'ck-row' }, ...kids);
export const hsplit = (...kids) => h('div', { class: 'ck-row between' }, ...kids);
export const muted = (text, cls = 'ck-muted') => h('span', { class: cls, text });

export const button = (label, cls, onClick, extra = {}) => h('button', {
  class: `ck-btn ${cls || ''}`.trim(),
  type: 'button',
  onclick: onClick,
  text: label,
  ...extra,
});

export const field = (label, control, hint = '') => h(
  'label',
  { class: 'ck-field' },
  h('span', { class: 'ck-label', text: label }),
  control,
  hint ? h('span', { class: 'ck-muted', text: hint }) : null,
);

export const toast = (message) => {
  let node = document.querySelector('.ck-toast');
  if (!node) {
    node = h('div', { class: 'ck-toast', role: 'status' });
    document.body.append(node);
  }
  node.textContent = message;
  node.classList.add('is-visible');
  window.clearTimeout(node.timer);
  node.timer = window.setTimeout(() => node.classList.remove('is-visible'), 3200);
};

/* ---------- storage and files ---------- */

export const read = (key, fallback) => {
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

export const write = (key, value) => {
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
};

export const download = (name, text, type = 'application/json') => {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = h('a', { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const copyText = (text) => {
  if (!navigator.clipboard) return Promise.resolve(false);
  return navigator.clipboard.writeText(text).then(() => true, () => false);
};

const quote = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
export const toCSV = (rows, columns) => [
  columns.join(','),
  ...rows.map((row) => columns.map((c) => quote(row[c])).join(',')),
].join('\n');

/* ---------- text helpers ---------- */

const STOP = new Set(('the and for with that this from your you our are was were will can has have '
  + 'its into onto than then them they their about more most other some such only also just over '
  + 'been being each both any all out one two how why what when who whom which while where not but '
  + 'per via use used using get got new').split(' '));

export const words = (text) => (String(text).match(/\S+/g) || []).length;

export const sentences = (text) => (String(text).replace(/\s+/g, ' ')
  .match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g) || []).map((s) => s.trim()).filter(Boolean);

export const tokens = (text) => (String(text).toLowerCase().match(/[a-z][a-z'-]{2,}/g) || [])
  .filter((w) => !STOP.has(w));

const syllableCount = (word) => Math.max(1, (word.match(/[aeiouy]+/gi) || []).length);

/* Flesch-Kincaid grade level */
export const grade = (text) => {
  const list = text.match(/[\w’'-]+/g) || [];
  const perSentence = list.length / Math.max(sentences(text).length, 1);
  const perWord = list.reduce((n, w) => n + syllableCount(w), 0) / Math.max(list.length, 1);
  return Math.max(0, Math.round(((0.39 * perSentence) + (11.8 * perWord) - 15.59) * 10) / 10);
};

/* eslint-disable no-bitwise */
export const mulberry32 = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
/* eslint-enable no-bitwise */

export const loose = (text) => {
  const clean = String(text).replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '');
  const from = clean.indexOf('{');
  const to = clean.lastIndexOf('}');
  return JSON.parse(from >= 0 ? clean.slice(from, to + 1) : clean);
};

/* ---------- documents ---------- */

const REF = /^self:\/\/#(.+)$/;

const build = (node, byId) => {
  const out = {};
  [...node.children].forEach((row) => {
    const [head, cell] = row.children;
    const label = head ? head.querySelector('h3') : null;
    if (!label || !cell) return;
    const resolve = (t) => {
      const ref = REF.exec(t);
      return ref && byId[ref[1]] ? build(byId[ref[1]], byId) : t;
    };
    const items = cell.querySelector('ul');
    out[label.textContent.trim()] = items
      ? [...items.children].map((li) => resolve(li.textContent.trim()))
      : resolve(cell.textContent.trim());
  });
  return out;
};

const flatten = (value, prefix = '') => {
  if (Array.isArray(value)) return value.flatMap((v) => flatten(v, prefix));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => flatten(v, k));
  }
  return value ? [`${prefix}: ${value}`] : [];
};

/* Structured Content documents (da-form wire format) become "label: value" lines */
const structured = (doc) => {
  const blocks = [...doc.querySelectorAll('div[class]')];
  const byId = {};
  blocks.forEach((b) => {
    if (b.classList.length > 1) byId[b.classList[b.classList.length - 1]] = b;
  });
  const top = blocks.find((b) => b.classList.length === 1 && !b.classList.contains('da-form'));
  return top ? build(top, byId) : {};
};

/* a paragraph that is nothing but a link or button */
const onlyLink = (node) => {
  const [first] = node.children;
  const text = node.textContent.trim();
  return Boolean(first) && node.children.length === 1 && text === first.textContent.trim()
    && (first.tagName === 'A' || first.querySelector('a'));
};

export const parseDoc = (html) => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const root = doc.querySelector('main') || doc.body;
  const form = Boolean(doc.querySelector('.da-form'));
  const data = form ? structured(doc) : null;
  const lines = form
    ? flatten(data)
    : [...root.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li, td, th, blockquote')]
      .filter((n) => !n.querySelector('h1, h2, h3, h4, h5, h6, p, li, td, th, blockquote'))
      .filter((n) => !onlyLink(n))
      .map((n) => n.textContent.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
  const heading = root.querySelector('h1, h2');
  const links = [...root.querySelectorAll('a[href]')].map((a) => {
    const block = a.closest('div[class]:not(.da-form)');
    return {
      href: a.getAttribute('href'),
      text: a.textContent.trim(),
      block: block ? block.classList[0] : '',
    };
  });
  return {
    form,
    data,
    title: heading ? heading.textContent.trim() : '',
    lines,
    text: lines.join('\n'),
    links,
    buttons: [...root.querySelectorAll('a.button, strong > a, em > a')]
      .map((a) => a.textContent.trim()),
  };
};

/* ---------- connection: DA SDK first, query string and Settings as fallback ---------- */

export const cleanPath = (value, org = '', repo = '') => {
  let path = String(value || '').trim();
  const hash = path.indexOf('#');
  if (hash >= 0) path = path.slice(hash + 1);
  path = path.replace(/^https?:\/\/[^/]+/, '').replace(/\.(plain\.)?html$/, '');
  const prefix = `/${org}/${repo}`;
  if (org && repo && path.startsWith(prefix)) path = path.slice(prefix.length);
  path = `/${path.replace(/^\/+/, '').replace(/\/+$/, '')}`;
  return path.replace(/\/index$/, '') || '/';
};

export const connect = async () => {
  const query = new URLSearchParams(window.location.search);
  let sdk = null;
  try {
    const mod = await import(SDK_URL);
    sdk = await mod.default;
  } catch {
    sdk = null;
  }
  const ctx = (sdk && sdk.context) || {};
  const saved = read('connection', {});
  const org = query.get('org') || ctx.org || saved.org || '';
  const repo = query.get('repo') || ctx.repo || saved.repo || '';
  return {
    org,
    repo,
    ref: ctx.ref || saved.ref || 'main',
    path: cleanPath(query.get('path') || ctx.path || saved.path || '/', org, repo),
    token: (sdk && sdk.token) || saved.token || '',
    actions: (sdk && sdk.actions) || null,
    embedded: Boolean(sdk),
  };
};

const auth = (conn) => (conn.token ? { headers: { Authorization: `Bearer ${conn.token}` } } : {});

const plainUrl = (conn, path) => `https://${conn.ref}--${conn.repo}--${conn.org}.aem.page${path}`;

export const readDoc = async (conn, path) => {
  const url = `${DA}/source/${conn.org}/${conn.repo}${path}.html`;
  const res = await fetch(url, auth(conn)).catch(() => null);
  if (res && res.ok) return res.text();
  const plain = await fetch(`${plainUrl(conn, path)}.plain.html`).catch(() => null);
  if (plain && plain.ok) return plain.text();
  throw new Error(`Could not read ${path}`);
};

export const listFolder = async (conn, folder) => {
  const base = folder === '/' ? '' : folder;
  const url = `${DA}/list/${conn.org}/${conn.repo}${base}`;
  const res = await fetch(url, auth(conn)).catch(() => null);
  if (!res || !res.ok) throw new Error(`Could not list ${folder}`);
  const items = await res.json();
  return items.map((item) => ({
    ...item,
    path: cleanPath(item.path.replace(/\.html$/, ''), conn.org, conn.repo),
    folder: !item.ext,
    modified: item.lastModified ? new Date(item.lastModified).getTime() : 0,
  }));
};

const stamp = (part) => (part && part.lastModified ? new Date(part.lastModified).getTime() : 0);

/* preview and live state: the admin status API, then a plain request to the public hosts */
export const statusOf = async (conn, path) => {
  const url = `${HLX}/status/${conn.org}/${conn.repo}/${conn.ref}${path}`;
  const res = await fetch(url, auth(conn)).catch(() => null);
  if (res && res.ok) {
    const data = await res.json();
    return {
      preview: stamp(data.preview),
      live: stamp(data.live),
      previewed: data.preview && data.preview.status === 200,
      published: data.live && data.live.status === 200,
      via: 'status',
    };
  }
  const head = async (host) => {
    const found = await fetch(`https://${conn.ref}--${conn.repo}--${conn.org}.${host}${path}.plain.html`, { method: 'HEAD' })
      .catch(() => null);
    const date = found ? found.headers.get('last-modified') : '';
    return {
      ok: Boolean(found && found.ok),
      at: date ? new Date(date).getTime() : 0,
    };
  };
  const [preview, live] = await Promise.all([head('aem.page'), head('aem.live')]);
  return {
    preview: preview.at,
    live: live.at,
    previewed: preview.ok,
    published: live.ok,
    via: 'head',
  };
};

/* ---------- dependency crawl: a page, its fragments and its Structured Content ---------- */

export const hrefPath = (href, conn) => {
  if (!href || /^(#|mailto:|tel:|javascript:)/.test(href)) return '';
  let url;
  try {
    url = new URL(href, 'https://base.invalid');
  } catch {
    return '';
  }
  const host = url.hostname;
  const ours = host === 'base.invalid' || host === 'da.live'
    || host.includes(`--${conn.repo}--${conn.org}.`);
  if (!ours) return '';
  return cleanPath(host === 'da.live' ? url.hash : url.pathname, conn.org, conn.repo);
};

const kindOf = (link, path) => {
  if (/\/fragments\//.test(path) || link.block === 'fragment') return 'fragment';
  if (/\/data\//.test(path) || link.block.startsWith('csc-')) return 'data';
  return '';
};

const depsOf = (doc, from, conn) => doc.links
  .map((link) => {
    const path = hrefPath(link.href, conn);
    return { path, kind: kindOf(link, path), from };
  })
  .filter((dep) => dep.path && dep.kind && dep.path !== from);

const unique = (n, i, all) => all.findIndex((m) => m.path === n.path) === i;

/* breadth first: { nodes, edges } with every edge between two loaded documents */
export const crawlDeps = (conn, start, { depth = 2, max = 40 } = {}) => {
  const seen = new Map();
  const edges = [];
  let frontier = [{ path: start, kind: 'page', from: '' }];
  const step = () => {
    const batch = frontier
      .filter((n, i, all) => !seen.has(n.path) && unique(n, i, all))
      .slice(0, Math.max(0, max - seen.size));
    batch.forEach((n) => seen.set(n.path, {
      ...n, words: 0, text: '', title: n.path,
    }));
    const reads = batch.map((n) => readDoc(conn, n.path).then(parseDoc).catch(() => null));
    return Promise.all(reads).then((docs) => {
      frontier = docs.flatMap((doc, i) => {
        const node = seen.get(batch[i].path);
        if (!doc) {
          node.error = true;
          return [];
        }
        const label = doc.title || (doc.data && doc.data.name) || node.path;
        Object.assign(node, {
          title: label,
          text: doc.text,
          words: doc.text.split(/\s+/).filter(Boolean).length,
          buttons: doc.buttons,
          form: doc.form,
        });
        const deps = depsOf(doc, node.path, conn);
        edges.push(...deps.map((d) => ({ from: node.path, to: d.path })));
        return deps;
      });
    });
  };
  return Array.from({ length: depth + 1 })
    .reduce((chain) => chain.then(step), Promise.resolve())
    .then(() => ({
      nodes: [...seen.values()],
      edges: edges.filter((e, i) => seen.has(e.to)
        && edges.findIndex((x) => x.from === e.from && x.to === e.to) === i),
    }));
};

/* ---------- LLM client: any OpenAI-compatible chat endpoint ---------- */

export const llmConfig = () => ({
  endpoint: '',
  model: 'gpt-4o-mini',
  key: '',
  useToken: false,
  ...read('llm', {}),
});

export const complete = async (conn, { system, user, signal }) => {
  const cfg = llmConfig();
  if (!cfg.endpoint) throw new Error('No LLM endpoint is configured');
  const headers = { 'Content-Type': 'application/json' };
  const bearer = cfg.key || (cfg.useToken ? conn.token : '');
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  const res = await fetch(cfg.endpoint, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      model: cfg.model,
      temperature: 0.4,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }),
  });
  if (!res.ok) throw new Error(`The LLM endpoint answered ${res.status}`);
  const data = await res.json();
  const choice = data.choices && data.choices[0];
  return loose((choice && choice.message && choice.message.content) || data.content || '');
};

/* ---------- settings dialog ---------- */

export const settings = (conn, onSave) => {
  const cfg = llmConfig();
  const saved = read('connection', {});
  const input = (value, props = {}) => h('input', { value, ...props });
  const fields = {
    org: input(conn.org),
    repo: input(conn.repo),
    token: input(saved.token || '', {
      type: 'password',
      placeholder: conn.embedded ? 'provided by DA' : 'IMS access token',
    }),
    endpoint: input(cfg.endpoint, { placeholder: 'https://proxy.example.com/v1/chat/completions' }),
    model: input(cfg.model),
    key: input(cfg.key, { type: 'password', placeholder: 'optional, prefer a proxy' }),
  };
  const useToken = h('input', { type: 'checkbox', checked: cfg.useToken });
  const dialog = h('dialog', { class: 'ck-dialog' });
  const form = h(
    'form',
    { method: 'dialog' },
    h('h2', { text: 'Settings' }),
    h('p', { class: 'ck-muted', text: 'Stored in this browser only.' }),
    field('Org', fields.org),
    field('Site (repo)', fields.repo),
    field('Access token', fields.token, 'Needed outside DA. Inside DA the token is provided.'),
    h('h3', { text: 'LLM endpoint (OpenAI-compatible)' }),
    field('Endpoint', fields.endpoint, 'Leave empty to use the offline demo generator.'),
    field('Model', fields.model),
    field('API key', fields.key),
    h(
      'label',
      { class: 'ck-check' },
      useToken,
      h('span', { text: 'Send my DA token as the bearer (for a proxy that validates it)' }),
    ),
    h(
      'div',
      { class: 'ck-row end' },
      button('Cancel', 'ghost', () => dialog.close()),
      h('button', { class: 'ck-btn primary', value: 'save', text: 'Save' }),
    ),
  );
  dialog.append(form);
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'save') {
      write('connection', {
        org: fields.org.value.trim(),
        repo: fields.repo.value.trim(),
        token: fields.token.value.trim(),
      });
      write('llm', {
        endpoint: fields.endpoint.value.trim(),
        model: fields.model.value.trim() || 'gpt-4o-mini',
        key: fields.key.value.trim(),
        useToken: useToken.checked,
      });
      onSave();
    }
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
};

/* ---------- app shell ---------- */

export const shell = (title, subtitle, conn, onSettings) => h(
  'header',
  { class: 'ck-head' },
  h(
    'div',
    {},
    h('span', { class: 'ck-eyebrow', text: 'Content supply chain' }),
    h('h1', { text: title }),
    h('p', { class: 'ck-muted', text: subtitle }),
  ),
  h(
    'div',
    { class: 'ck-row' },
    h('span', {
      class: 'ck-chip',
      text: conn.org && conn.repo ? `${conn.org}/${conn.repo}` : 'not connected',
      title: conn.embedded ? 'Running inside DA' : 'Standalone',
    }),
    button('Settings', 'ghost small', onSettings),
  ),
);

export const share = (key, value) => write(`share:${key}`, value);
export const received = (key) => read(`share:${key}`, null);
