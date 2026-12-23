/*
 * Persona summaries: the logic behind the tool (no DOM here).
 *  - crawl: the page, its fragments and its Structured Content become a knowledge pack
 *  - personas: from segments, a role x industry x intent matrix, an LLM or pasted text
 *  - generation: an OpenAI-compatible LLM, or an offline generator that selects and
 *    reorders sentences from the pack; every result is checked against the sources
 *  - allocation: map variants to segments as a preferred variant or a weighted rotation
 */
import {
  cleanPath,
  complete,
  crawlDeps,
  listFolder,
  llmConfig,
  mulberry32,
  parseDoc,
  read,
  readDoc,
  sentences,
  tokens,
  words,
} from '../csc-kit/csc-kit.js';

export const MAX_PERSONAS = 100;
export const BATCH = 10;
const MAX_PACK = 14000;
// eslint-disable-next-line prefer-regex-literals
const CLAIMS = new RegExp(
  '\\b(guarantee[ds]?|best|risk-free|free|unlimited|always|never|revolutionary|proven)\\b',
  'gi',
);

export const TONES = ['neutral', 'friendly', 'formal', 'bold'];

const INTRO = {
  neutral: () => '',
  friendly: (p) => `Good news for ${p.name}: `,
  formal: (p) => `For ${p.name}: `,
  bold: (p) => `${p.name}, `,
};

const CTA = [
  [/buy|purchase|cart|order|checkout/i, 'Complete your order'],
  [/evaluate|compare|enterprise|procure/i, 'Talk to our team'],
  [/renew|loyal|advocate|refer/i, 'See your benefits'],
  [/learn|new|discover|explore/i, 'See how it works'],
];

export const state = {
  conn: null,
  path: '/',
  sources: [],
  segments: [],
  personas: [],
  variants: [],
  mode: 'preferred',
  options: {
    words: 60, tone: 'neutral', count: 12, ...read('ps:options', {}),
  },
  controller: null,
};

export const chunk = (list, size) => Array.from(
  { length: Math.ceil(list.length / size) },
  (_, i) => list.slice(i * size, (i + 1) * size),
);

export const clip = (text, limit) => {
  const list = text.split(/\s+/);
  if (list.length <= limit) return text;
  const cut = list.slice(0, limit).join(' ');
  const end = cut.lastIndexOf('.');
  return end > cut.length * 0.5 ? cut.slice(0, end + 1) : `${cut.replace(/[,;:]$/, '')}.`;
};

export const engineName = () => {
  const cfg = llmConfig();
  return cfg.endpoint ? `LLM (${cfg.model})` : 'Demo generator';
};

/* ---------- knowledge ---------- */

export const crawl = (conn, start) => crawlDeps(conn, start)
  .then(({ nodes }) => nodes.map((n) => ({ ...n, on: !n.error })));

export const pack = () => {
  const active = state.sources.filter((s) => s.on && s.text);
  const total = active.reduce((n, s) => n + s.text.length, 0) || 1;
  const keep = Math.min(1, MAX_PACK / total);
  return active.map((s) => ({ ...s, text: s.text.slice(0, Math.floor(s.text.length * keep)) }));
};

export const packText = (items) => items
  .map((s) => `### ${s.kind}: ${s.title} (${s.path})\n${s.text}`)
  .join('\n\n');

/* ---------- personas ---------- */

export const makePersona = (seed, i) => ({
  id: `p${i + 1}`,
  name: seed.name,
  role: seed.role || '',
  industry: seed.industry || '',
  intent: seed.intent || '',
  description: seed.description || '',
  segment: seed.segment || '',
});

export const lines = (text) => text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);

export const clampCount = (value) => Math.min(MAX_PERSONAS, Math.max(1, Number(value) || 12));

export const matrix = (roles, industries, intents, count) => {
  const all = roles.flatMap((role) => industries.flatMap((industry) => intents.map((intent) => ({
    name: `${role} · ${industry} · ${intent}`,
    role,
    industry,
    intent,
    description: `${role} in ${industry} who wants to ${intent.toLowerCase()}`,
  }))));
  const rnd = mulberry32(7);
  return all.map((p) => ({ p, k: rnd() })).sort((a, b) => a.k - b.k).map((x) => x.p)
    .slice(0, Math.min(count, all.length));
};

export const proposePersonas = async (count) => {
  const items = pack();
  const asks = chunk(Array.from({ length: count }), 25).map((c) => c.length);
  const results = await Promise.all(asks.map((n, i) => complete(state.conn, {
    system: 'You define realistic audience personas for a website. Return strict JSON: '
      + '{"personas":[{"name":"","role":"","industry":"","intent":"","description":""}]}. '
      + 'Base them on the content and make them distinct from each other.',
    user: `Create ${n} personas (batch ${i + 1} of ${asks.length}).\n\n${packText(items)}`,
  })));
  return results.flatMap((r) => r.personas || []).filter((p) => p.name);
};

export const loadSegments = async (folder, prefix) => {
  const all = await listFolder(state.conn, cleanPath(folder));
  const files = all.filter((i) => !i.folder && i.path.split('/').pop().startsWith(prefix));
  const docs = await Promise.all(files.map((file) => readDoc(state.conn, file.path)
    .then(parseDoc)
    .then((doc) => ({
      id: file.path.split('/').pop().replace(prefix, ''),
      name: (doc.data && doc.data.name) || doc.title || file.name,
      description: (doc.data && doc.data.description) || '',
      text: doc.text,
      path: file.path,
    }))
    .catch(() => null)));
  return docs.filter(Boolean);
};

/* ---------- checks against the sources ---------- */

const numbers = (text) => (text.match(/\$?\d[\d,.]*\s?%?/g) || [])
  .map((n) => n.replace(/[\s,]/g, '').replace(/\.$/, ''))
  .filter((n) => n.replace(/\D/g, '').length >= 2 || /[%$]/.test(n));

export const groundingFlags = (variant, source) => {
  const known = source.toLowerCase().replace(/[\s,]/g, '');
  const text = `${variant.headline} ${variant.summary} ${variant.cta}`;
  const unseen = [...new Set(numbers(text))].filter((n) => !known.includes(n.toLowerCase()))
    .map((n) => `Number not in the source: ${n}`);
  const claims = [...new Set((text.match(CLAIMS) || []).map((c) => c.toLowerCase()))]
    .filter((c) => !new RegExp(`\\b${c}\\b`, 'i').test(source))
    .map((c) => `Claim not in the source: ${c}`);
  return [...unseen, ...claims];
};

const finish = (persona, raw, items, engine) => {
  const variant = {
    id: `v-${persona.id}`,
    personaId: persona.id,
    persona: persona.name,
    description: persona.description,
    segment: persona.segment,
    weight: 1,
    preferred: false,
    headline: String(raw.headline || '').trim(),
    summary: clip(String(raw.summary || '').trim(), Math.ceil(state.options.words * 1.2)),
    cta: String(raw.cta || '').trim(),
    sources: items.map((s) => s.path),
    engine,
  };
  return { ...variant, flags: groundingFlags(variant, packText(items)) };
};

/* ---------- offline generator ---------- */

const ctaFor = (persona, items) => {
  const hit = CTA.find(([re]) => re.test(`${persona.intent} ${persona.description}`));
  const own = items.flatMap((s) => s.buttons || [])[0];
  return hit ? hit[1] : own || 'Learn more';
};

/* sentences of a source; Structured Content lines lose their "label:" and personalization tokens */
const prose = (src, s) => {
  const seen = new Set();
  return src.text.split('\n').flatMap((line) => {
    const found = src.kind === 'data' ? /^[\w -]+: (.+)$/.exec(line) : null;
    const value = (found ? found[1] : line).replace(/\{\{[^}]+\}\}[,:]?\s*/g, '').trim();
    return sentences(value);
  }).filter((t) => {
    const fresh = !seen.has(t);
    seen.add(t);
    return fresh && words(t) >= 5 && / /.test(t);
  }).map((t, i) => ({ text: t, s, i }));
};

const rank = (persona, items) => {
  const text = `${persona.name} ${persona.role} ${persona.industry} ${persona.intent}`;
  const query = new Set(tokens(`${text} ${persona.description}`));
  return items.flatMap((src, s) => prose(src, s)).map((p) => {
    const hits = tokens(p.text).filter((t) => query.has(t)).length;
    const lead = p.s === 0 && p.i < 2 ? 0.5 : 0;
    const long = words(p.text) > 40 ? 0.5 : 0;
    return { ...p, score: hits + lead - long };
  }).sort((a, b) => b.score - a.score || a.s - b.s || a.i - b.i);
};

export const demo = (persona, items) => {
  const scored = rank(persona, items);
  const budget = state.options.words * 1.1;
  const picked = scored.reduce((acc, p) => (acc.total + words(p.text) <= budget
    ? { list: [...acc.list, p], total: acc.total + words(p.text) }
    : acc), { list: [], total: 0 }).list;
  const body = picked.sort((a, b) => a.s - b.s || a.i - b.i).map((p) => p.text).join(' ')
    || (scored[0] ? scored[0].text : '');
  const intro = INTRO[state.options.tone](persona);
  const lead = (scored[0] ? scored[0].text : body).split(/[,:;.]/)[0];
  const head = lead.split(/\s+/).slice(0, 9).join(' ');
  return {
    headline: head.replace(/^./, (c) => c.toUpperCase()),
    summary: intro ? `${intro}${body.charAt(0).toLowerCase()}${body.slice(1)}` : body,
    cta: ctaFor(persona, items),
  };
};

/* ---------- LLM batches ---------- */

const promptFor = (batch, items) => {
  const rows = batch.map((p) => `- id: ${p.id} | ${p.name} | ${p.description}`).join('\n');
  return {
    system: 'You write short personalized summaries of a web page for specific audiences. '
      + 'Use only facts that appear in KNOWLEDGE. Never invent numbers, prices, dates, names '
      + 'or claims, and avoid superlatives the source does not use. '
      + `Each summary has at most ${state.options.words} words; tone: ${state.options.tone}. `
      + 'Return strict JSON: {"variants":[{"id":"","headline":"","summary":"","cta":""}]} '
      + 'with one entry per persona and the same ids. Headline at most 10 words, CTA at most 4.',
    user: `KNOWLEDGE\n${packText(items)}\n\nPERSONAS\n${rows}`,
  };
};

const valid = (batch, data) => {
  const list = (data && data.variants) || [];
  return batch.every((p) => list.some((v) => v.id === p.id && String(v.summary || '').trim()));
};

export const runBatch = async (batch, items, notify = () => {}) => {
  const offline = (label) => batch.map((p) => finish(p, demo(p, items), items, label));
  if (!llmConfig().endpoint) return offline('demo');
  const signal = state.controller ? state.controller.signal : undefined;
  const ask = () => complete(state.conn, { ...promptFor(batch, items), signal });
  let data = null;
  try {
    data = await ask();
    if (!valid(batch, data)) data = await ask();
  } catch (e) {
    if (signal && signal.aborted) throw e;
    data = null;
  }
  if (!valid(batch, data)) {
    notify('The model reply was not usable, so the demo generator filled in');
    return offline('demo (fallback)');
  }
  return batch.map((p) => finish(p, data.variants.find((v) => v.id === p.id), items, engineName()));
};

/* ---------- segments and allocation ---------- */

const stem = (w) => w.slice(0, 5);

const SYNONYMS = {
  buy: 'purchase cart checkout order abandoned',
  purchase: 'purchase cart checkout order abandoned',
  learn: 'new visitor discover explore first',
  renew: 'renew loyal advocate return repeat',
  evaluate: 'evaluate compare enterprise procurement',
  compare: 'evaluate compare enterprise procurement',
};

/* match personas to segments on shared word stems; the intent counts double */
export const autoMap = () => {
  const segs = state.segments.map((s) => ({
    s,
    t: new Set(tokens(`${s.name} ${s.description} ${s.text}`).map(stem)),
  }));
  state.variants.filter((v) => !v.segment).forEach((v) => {
    const persona = state.personas.find((p) => p.id === v.personaId) || {};
    const verb = (persona.intent || '').split(' ')[0].toLowerCase();
    const intent = tokens(`${persona.intent || ''} ${SYNONYMS[verb] || ''}`);
    const mine = new Set(tokens(`${v.persona} ${v.description}`).map(stem));
    const score = (t) => [...mine].filter((w) => t.has(w)).length
      + (intent.map(stem).filter((w) => t.has(w)).length ? 2 : 0);
    const best = segs.map(({ s, t }) => ({ s, hits: score(t) })).sort((a, b) => b.hits - a.hits)[0];
    if (best && best.hits >= 2) v.segment = best.s.id;
  });
};

export const groups = () => [...new Set(state.variants.map((v) => v.segment))].map((key) => {
  const seg = state.segments.find((s) => s.id === key);
  return {
    key,
    name: seg ? seg.name : key || 'Unmapped (default)',
    items: state.variants.filter((v) => v.segment === key),
  };
});

export const ensurePreferred = () => {
  groups().forEach((g) => {
    if (!g.items.some((v) => v.preferred)) g.items[0].preferred = true;
  });
};

export const shares = (group) => {
  if (state.mode === 'preferred') {
    return group.items.map((v) => ({ v, share: v.preferred ? 1 : 0 }));
  }
  const weight = (v) => Math.max(0, Number(v.weight) || 0);
  const total = group.items.reduce((n, v) => n + weight(v), 0) || 1;
  return group.items.map((v) => ({ v, share: weight(v) / total }));
};

export const payload = () => {
  const segments = {};
  groups().forEach((g) => {
    segments[g.key || 'default'] = shares(g).filter((x) => x.share > 0)
      .map((x) => ({ id: x.v.id, weight: Math.round(x.share * 1000) / 1000 }));
  });
  const pick = (v) => ({
    id: v.id,
    persona: v.persona,
    segment: v.segment,
    weight: v.weight,
    preferred: v.preferred,
    headline: v.headline,
    summary: v.summary,
    cta: v.cta,
    sources: v.sources,
    flags: v.flags,
  });
  return {
    page: state.path,
    generatedAt: new Date().toISOString(),
    engine: engineName(),
    options: state.options,
    variants: state.variants.map(pick),
    rotation: { mode: state.mode, fallback: 'default', segments },
  };
};
