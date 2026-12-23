/*
 * CSC Copilot: floating authoring controls for Experience Workspace.
 *  - hover toolbar (AEM-style outline + actions) on text, lists and images
 *  - selection bubble (RTE-adjacent micro-apps: tone, insights, tokens)
 *  - floating dock: Coworker chat, checks (with issue count), publish, panel, author mode
 *  - prompt links: <a href="#ask=..."> in page content sends a prompt to the chat
 * Every action routes to the chat through the askAgent adapter of csc-console.
 * Loaded by csc-console; it has no styles of its own (see csc-console.css).
 */
import { SKIP } from './csc-guard.js';

const TARGETS = 'h1,h2,h3,h4,h5,h6,p,li,picture,blockquote';
const TONES = ['Friendly', 'Bold', 'Formal', 'Concise'];
const TOKENS = ['first_name', 'city', 'offer', 'segment'];
const RISKY = /\b(best|guarantee[ds]?|revolutionary|unlimited|risk-free|always|never)\b/gi;
const KEY = 'csc:author';

const ACTIONS = [
  ['✎', 'Rewrite', 'text', 'Rewrite', 'so it is clearer and on brand'],
  ['✂', 'Shorten', 'text', 'Shorten', 'by about a third'],
  ['文', 'Translate', 'text', 'Translate', 'for our active markets'],
  ['◎', 'Personalize', 'text', 'Create personalized variants of', 'for each audience'],
  ['▣', 'Alt text', 'image', 'Write concise alt text for', 'and apply it'],
  ['✓', 'Brand check', 'any', 'Run a brand and legal check on', 'and list issues'],
];

let ready = false;

const kindOf = (node) => {
  const tag = node.tagName.toLowerCase();
  if (/^h[1-6]$/.test(tag)) return `heading ${tag[1]}`;
  return { picture: 'image', li: 'list item', blockquote: 'quote' }[tag] || 'paragraph';
};

const textOf = (node) => {
  const img = node.querySelector('img');
  const text = node.matches('picture') ? (img && img.alt) || '' : node.textContent;
  return text.replace(/\s+/g, ' ').trim().slice(0, 280);
};

const place = (node, rect) => {
  /* position flush against the element — no gap so there is no dead zone to escape through */
  const top = rect.top - node.offsetHeight;
  const left = Math.min(Math.max(8, rect.left), window.innerWidth - node.offsetWidth - 8);
  node.style.top = `${top < 8 ? rect.bottom : top}px`;
  node.style.left = `${left}px`;
};

export const insights = (text) => {
  const words = text.match(/[\w''-]+/g) || [];
  const sentences = Math.max(1, (text.match(/[.!?]+(\s|$)/g) || []).length);
  const vowels = (w) => Math.max(1, (w.match(/[aeiouy]+/gi) || []).length);
  const syllables = words.reduce((n, w) => n + vowels(w), 0);
  const perWord = syllables / Math.max(words.length, 1);
  const grade = (0.39 * (words.length / sentences)) + (11.8 * perWord) - 15.59;
  return {
    words: words.length,
    sentences,
    grade: Math.max(0, Math.round(grade * 10) / 10),
    flags: [...new Set((text.match(RISKY) || []).map((w) => w.toLowerCase()))],
  };
};

const initDock = (api, flags) => {
  const { el, btn } = api;
  const dock = el('div', 'csc-ui csc-dock');
  dock.setAttribute('role', 'toolbar');
  dock.setAttribute('aria-label', 'Experience Workspace tools');
  const author = btn('✎ Author', 'dock-btn', () => {
    flags.on = !flags.on;
    api.store.set(KEY, flags.on ? '1' : '0');
    document.body.classList.toggle('csc-authoring', flags.on);
    author.setAttribute('aria-pressed', String(flags.on));
    api.toast(flags.on ? 'Author mode on' : 'Author mode off', 'Hover any content or select text');
  });
  author.setAttribute('aria-pressed', String(flags.on));
  document.body.classList.toggle('csc-authoring', flags.on);
  const badge = el('span', 'csc-badge');
  badge.hidden = true;
  const checks = btn('✓ Checks', 'dock-btn', () => api.openPanel('checks'));
  checks.append(badge);
  window.addEventListener('csc:checks', (e) => {
    const { count, errors } = e.detail;
    badge.hidden = !count;
    badge.textContent = String(count);
    badge.classList.toggle('is-error', errors > 0);
    checks.setAttribute('aria-label', count ? `Checks, ${count} to review` : 'Checks, all clear');
  });
  dock.append(
    btn('✦ Coworker', 'dock-btn', () => api.openChat()),
    checks,
    btn('⇪ Publish', 'dock-btn', () => api.openApproval()),
    btn('☰ Panel', 'dock-btn', () => api.openPanel()),
    author,
  );
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      api.openChat();
    }
  });
  document.body.append(dock);
};

const initHover = (api, flags) => {
  const { el, btn } = api;
  const main = document.querySelector('main');
  const bar = el('div', 'csc-ui csc-hover');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Content actions');
  const frame = el('div', 'csc-ui csc-frame');
  const kind = el('span', 'csc-hover-kind');
  const edit = el('a', 'csc-btn tool', '↗');
  edit.title = 'Open in the editor';
  edit.target = '_blank';
  edit.rel = 'noopener';
  let target = null;
  const tools = ACTIONS.map(([icon, label, scope, verb, tail]) => {
    const tool = btn(icon, 'tool', () => {
      const type = kindOf(target);
      const where = `this ${type} on ${window.location.pathname}`;
      api.askAgent(`${verb} ${where} ${tail}: "${textOf(target)}"`, { action: label, kind: type });
    });
    tool.title = label;
    tool.setAttribute('aria-label', label);
    return { scope, tool };
  });
  bar.append(kind, ...tools.map((t) => t.tool), edit);
  bar.hidden = true;
  frame.hidden = true;
  const hide = () => {
    bar.hidden = true;
    frame.hidden = true;
    target = null;
  };
  const show = (node) => {
    target = node;
    const type = kindOf(node);
    kind.textContent = type;
    const group = type === 'image' ? 'image' : 'text';
    tools.forEach(({ scope, tool }) => {
      tool.hidden = scope !== 'any' && scope !== group;
    });
    const link = api.daLink('edit', window.location.pathname);
    edit.hidden = !link;
    edit.href = link || '#';
    const rect = node.getBoundingClientRect();
    Object.assign(frame.style, {
      top: `${rect.top}px`,
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
    frame.hidden = false;
    bar.hidden = false;
    place(bar, rect);
  };
  /* use mouseenter/mouseleave on the bar itself and on the frame overlay so moving
     between the target element, the frame and the bar never hides the toolbar */
  let overBar = false;
  let overFrame = false;
  const tryHide = () => {
    if (!overBar && !overFrame) hide();
  };
  bar.addEventListener('mouseenter', () => { overBar = true; });
  bar.addEventListener('mouseleave', () => { overBar = false; tryHide(); });
  frame.addEventListener('mouseenter', () => { overFrame = true; });
  frame.addEventListener('mouseleave', () => { overFrame = false; tryHide(); });
  main.addEventListener('mouseover', (e) => {
    const node = e.target.closest(TARGETS);
    if (!flags.on || !node || node.closest(SKIP)) return;
    overFrame = true;
    show(node);
  });
  main.addEventListener('mouseleave', () => { overFrame = false; tryHide(); });
  window.addEventListener('scroll', hide, { passive: true });
  document.body.append(frame, bar);
};

const insightsView = (api, text) => {
  const { el } = api;
  const data = insights(text);
  const view = el('div', 'csc-insights');
  const stats = el('dl', 'csc-facts');
  const rows = [
    ['Reading grade', data.grade],
    ['Words', data.words],
    ['Sentences', data.sentences],
  ];
  rows.forEach(([k, v]) => {
    const item = el('div', 'csc-fact');
    item.append(el('dt', '', k), el('dd', '', String(v)));
    stats.append(item);
  });
  view.append(stats);
  view.append(el('p', data.flags.length ? 'csc-warn' : 'csc-ok', data.flags.length
    ? `Needs substantiation: ${data.flags.join(', ')}`
    : 'No unsubstantiated claims found'));
  return view;
};

const initBubble = (api, flags) => {
  const { el, btn } = api;
  const bubble = el('div', 'csc-ui csc-bubble');
  const row = el('div', 'csc-bubble-bar');
  const pop = el('div', 'csc-bubble-pop');
  bubble.hidden = true;
  pop.hidden = true;
  bubble.append(row, pop);
  let text = '';
  let activePop = null;
  const closePop = () => {
    pop.hidden = true;
    activePop = null;
  };
  const showPop = (node, trigger) => {
    /* toggle: clicking the same button again closes the panel */
    if (activePop === trigger) {
      closePop();
      return;
    }
    activePop = trigger;
    pop.replaceChildren(node);
    pop.hidden = false;
  };
  const chips = (items, onPick) => {
    const wrap = el('div', 'csc-chips');
    items.forEach((item) => wrap.append(btn(item, 'chip', () => {
      onPick(item);
      closePop();
    })));
    return wrap;
  };
  const rewrite = (tone) => {
    api.askAgent(
      `Rewrite this text on ${window.location.pathname} in a ${tone.toLowerCase()} tone: "${text}"`,
      { action: 'tone', tone },
    );
  };
  const copyToken = (token) => {
    api.copy(token).then((copied) => {
      api.toast(copied ? `Copied ${token}` : token, 'Paste it where the token belongs');
    });
  };
  const toneBtn = btn('Tone ▾', 'tool wide', () => showPop(chips(TONES, rewrite), toneBtn));
  const insBtn = btn('Insights', 'tool wide', () => showPop(insightsView(api, text), insBtn));
  const tokBtn = btn('{ } Token', 'tool wide', () => showPop(
    chips(TOKENS.map((t) => `{{${t}}}`), copyToken),
    tokBtn,
  ));
  row.append(
    btn('✦ Ask', 'tool wide', () => api.openChat({ quote: text })),
    toneBtn,
    insBtn,
    tokBtn,
  );
  /* prevent mousedown from collapsing the selection before the button click fires */
  bubble.addEventListener('mousedown', (e) => e.preventDefault());
  /* close pop when clicking outside the bubble */
  document.addEventListener('pointerdown', (e) => {
    if (!bubble.contains(e.target)) closePop();
  });
  const hideBubble = () => {
    bubble.hidden = true;
    closePop();
  };
  const update = () => {
    const sel = window.getSelection();
    const value = sel ? sel.toString().trim() : '';
    const anchor = sel && sel.anchorNode ? sel.anchorNode.parentElement : null;
    const inside = anchor && anchor.closest('main') && !anchor.closest(SKIP);
    if (!flags.on || value.length < 4 || !inside) {
      hideBubble();
      return;
    }
    text = value.replace(/\s+/g, ' ').slice(0, 400);
    closePop();
    bubble.hidden = false;
    place(bubble, sel.getRangeAt(0).getBoundingClientRect());
  };
  document.addEventListener('mouseup', () => window.setTimeout(update, 0));
  document.addEventListener('selectionchange', () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) hideBubble();
  });
  document.body.append(bubble);
};

/* Links such as <a href="#ask=Rewrite%20the%20hero"> become prompts for the chat. */
const initPromptLinks = (api) => {
  document.addEventListener('click', (e) => {
    const anchor = e.target.closest('a[href^="#ask="]');
    if (!anchor) return;
    e.preventDefault();
    const raw = anchor.getAttribute('href').slice(5);
    let prompt = raw;
    try {
      prompt = decodeURIComponent(raw);
    } catch {
      // keep the raw text when it is not valid percent-encoding
    }
    api.askAgent(prompt, { source: 'prompt-link' });
  });
};

export default function initCopilot(api) {
  if (ready) return;
  ready = true;
  const stored = api.store.get(KEY);
  const preview = /\.aem\.page$|^localhost$/.test(window.location.hostname);
  const flags = { on: stored ? stored === '1' : preview || window.parent !== window };
  initDock(api, flags);
  initHover(api, flags);
  initBubble(api, flags);
  initPromptLinks(api);
}
