/*
 * CSC Chat: a simulated Coworker chat for pages that are not embedded in the workspace.
 * When nothing answers csc:agent (no host chat, no workspace frame), askAgent opens this
 * drawer and plays a scripted reply, so every control on the page can be tried end to end.
 * Replies are intentionally simple: they read the page and the campaign data, run the same
 * checks as the Checks tab, and never change content.
 *
 * initChat(api) needs: el, btn, copy, toast, snapshot, advance, logActivity, openPanel,
 * closePanel, guard
 * It returns: receive(prompt, ctx), open({ quote, text }), close
 */
import { insights } from './csc-copilot.js';
import { SKIP } from './csc-guard.js';

const SUGGESTIONS = [
  'Run a brand and legal check on this page',
  'Run the readability and accessibility checks on this page',
  'Who would need to approve publishing this page?',
  'What is the next stage in the pipeline?',
];

const FILLER = /\b(really|very|just|quite|simply|actually|basically|extremely|truly)\s+/gi;
const HEDGES = /\b(might|may|could|perhaps|maybe)\s+/gi;

const FIXES = {
  contrast: 'Use light text on dark backgrounds, or add a dark scrim behind the text. '
    + 'The automatic fix does exactly that for this section.',
  alt: 'Describe what the image shows in one short sentence, or leave the alt empty '
    + 'only when the image is purely decorative.',
  headings: 'Keep one H1 for the main message and step down one level at a time.',
  message: 'Move the main message into the first screen and make it the largest heading.',
  links: 'Say where the link goes, for example "Read the launch plan" instead of "Read more".',
};

const list = (value) => (Array.isArray(value) ? value : []);
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const pause = (ms) => new Promise((resolve) => {
  window.setTimeout(resolve, reduced() ? 40 : ms);
});
const count = (text) => (text.match(/\S+/g) || []).length;

const pageOf = (prompt) => {
  const found = /(\/[\w/-]*\w(?:\.\w+)*)/.exec(prompt);
  return found ? found[1] : window.location.pathname;
};

const quoted = (prompt, ctx) => {
  if (ctx.quote) return ctx.quote;
  const found = /"([\s\S]{4,})"/.exec(prompt);
  return found ? found[1] : '';
};

const tighten = (text) => text
  .replace(/\s*\([^)]*\)/g, '')
  .replace(FILLER, '')
  .replace(/\s{2,}/g, ' ')
  .trim();

const shorten = (text) => {
  const base = tighten(text);
  const target = Math.max(6, Math.round(count(base) * 0.67));
  const kept = [];
  (base.match(/[^.!?]+[.!?]*\s*/g) || [base]).reduce((used, sentence) => {
    if (used < target) kept.push(sentence.trim());
    return used + count(sentence);
  }, 0);
  const out = kept.join(' ');
  if (count(out) <= target * 1.25) return out;
  const cut = out.split(/\s+/).slice(0, target).join(' ');
  return `${cut.replace(/[,;:]$/, '').replace(/\s+(and|or|but|with|for|to|of|the|a)$/i, '')}.`;
};

const TONES = {
  Friendly: (t) => t.replace(/\bdo not\b/gi, "don't").replace(/\bcannot\b/gi, "can't")
    .replace(/\bwe will\b/gi, "we'll"),
  Formal: (t) => t.replace(/\bdon't\b/gi, 'do not').replace(/\bcan't\b/gi, 'cannot')
    .replace(/\bwe'll\b/gi, 'we will').replace(/!/g, '.'),
  Bold: (t) => tighten(t).replace(HEDGES, '').replace(/\.$/, '!'),
  Concise: shorten,
};

const outline = () => [...document.querySelectorAll('main h1, main h2, main h3')]
  .filter((h) => !h.closest(SKIP))
  .map((h) => ({ level: Number(h.tagName[1]), text: h.textContent.trim() }));

const pageText = () => {
  const main = document.querySelector('main');
  const nodes = main ? [...main.querySelectorAll('h1, h2, h3, p, li')] : [];
  return nodes.filter((n) => !n.closest(SKIP)).map((n) => n.textContent.trim()).join(' ');
};

export default function initChat(api) {
  const { el, btn } = api;
  const root = el('aside', 'csc-ui csc-cowork');
  root.setAttribute('aria-label', 'Coworker chat (simulated)');
  root.setAttribute('inert', '');
  let opener = null;
  let quote = '';
  let queue = Promise.resolve();

  /* ---------- shell ---------- */

  const head = el('div', 'csc-cowork-head');
  const chip = el('span', 'csc-chip is-review', 'Simulated');
  chip.title = 'Replies are scripted for this demo. In the workspace the real chat answers.';
  const body = el('div', 'csc-cowork-body');
  const empty = el('div', 'csc-cowork-empty');
  const thread = el('ol', 'csc-thread');
  thread.setAttribute('role', 'log');
  thread.setAttribute('aria-live', 'polite');
  const form = el('form', 'csc-composer');
  const quoteRow = el('div', 'csc-quote-chip');
  const quoteText = el('span');
  const input = el('textarea');
  input.rows = 2;
  input.placeholder = 'Ask Coworker about this page…';
  input.setAttribute('aria-label', 'Message to Coworker');
  const send = el('button', 'csc-btn primary', 'Send');
  send.type = 'submit';

  const hide = () => {
    if (!root.classList.contains('is-open')) return;
    root.classList.remove('is-open');
    root.setAttribute('inert', '');
    if (opener && opener.focus) opener.focus();
  };
  const show = () => {
    api.closePanel();
    if (!root.classList.contains('is-open')) opener = document.activeElement;
    root.classList.add('is-open');
    root.removeAttribute('inert');
  };
  const setQuote = (text) => {
    quote = text;
    quoteText.textContent = text.length > 120 ? `${text.slice(0, 117)}…` : text;
    quoteRow.hidden = !text;
  };
  const scroll = () => {
    body.scrollTop = body.scrollHeight;
  };

  const closer = btn('×', 'icon', hide);
  closer.setAttribute('aria-label', 'Close chat');
  head.append(el('h2', '', 'Coworker'), chip, closer);
  quoteRow.hidden = true;
  const unquote = btn('×', 'icon small', () => setQuote(''));
  quoteRow.append(el('strong', '', 'Selection'), quoteText, unquote);
  form.append(quoteRow, input, send);
  const note = 'Simulated: replies are scripted and the site is never changed.';
  const foot = el('p', 'csc-cowork-foot', note);
  body.append(empty, thread);
  root.append(head, body, form, foot);

  /* ---------- messages ---------- */

  const addMessage = (role) => {
    empty.hidden = true;
    const item = el('li', `csc-turn is-${role}`);
    const out = el('div', 'csc-turn-body');
    item.append(out);
    thread.append(item);
    scroll();
    return out;
  };

  const say = (text, ...nodes) => {
    const out = addMessage('agent');
    out.append(el('p', '', text), ...nodes);
    scroll();
  };

  const chips = (items) => {
    const wrap = el('div', 'csc-chips');
    wrap.append(...items.map((item) => el('span', 'csc-chip', item)));
    return wrap;
  };

  const facts = (rows) => {
    const dl = el('dl', 'csc-facts');
    rows.forEach(([k, v]) => {
      const row = el('div', 'csc-fact');
      row.append(el('dt', '', k), el('dd', '', String(v)));
      dl.append(row);
    });
    return dl;
  };

  const card = (...nodes) => {
    const wrap = el('div', 'csc-sim-card');
    wrap.append(...nodes);
    return wrap;
  };

  const copyButton = (label, text) => btn(label, 'ghost small', () => {
    api.copy(text).then((ok) => api.toast(ok ? 'Copied' : 'Copy is blocked in this frame', text));
  });

  const userMessage = (prompt, ctx) => {
    const out = addMessage('user');
    out.append(el('p', '', ctx.display || prompt));
    if (ctx.quote) out.append(el('blockquote', 'csc-quote', ctx.quote.slice(0, 220)));
    const tools = el('div', 'csc-turn-tools');
    tools.append(copyButton('Copy prompt', prompt));
    out.append(tools);
  };

  /* ---------- scripted replies: each returns { steps, work?, render } ---------- */

  const simulateApproval = (page, approver) => {
    const who = (approver || 'An approver').split(' — ')[0];
    pause(900).then(() => {
      api.logActivity('human', who, `Approved publishing ${page}`);
      const before = api.snapshot();
      const gate = before.stages[before.idx];
      const isGate = Boolean(gate) && gate.gate === 'true';
      if (isGate) api.advance();
      const after = api.snapshot();
      const next = after.stages[after.idx];
      let text = `${who} approved ${page}.`;
      if (isGate) {
        const then = next ? ` and ${next.name} is next` : '';
        text += ` ${gate.name} is complete${then}.`;
      }
      say(text);
    });
  };

  const approvalReply = (prompt) => {
    const page = pageOf(prompt);
    const approvers = list(api.snapshot().campaign.approvers);
    return {
      steps: [
        'Resolving approvers from the publish workflow',
        'Recording the pending request',
        'Notifying approvers by email',
      ],
      render: (out) => {
        const approve = btn('Simulate approval', 'primary', () => {
          approve.disabled = true;
          simulateApproval(page, approvers[0]);
        });
        out.append(el('p', '', `The publish request for ${page} is waiting for approval.`));
        out.append(approvers.length
          ? chips(approvers)
          : el('p', 'csc-muted', 'No approvers on the campaign, so the site default applies.'));
        out.append(card(
          el('strong', '', 'Waiting for an approver'),
          el('p', 'csc-muted', 'Simulate the approver to see the pipeline move.'),
          approve,
        ));
      },
    };
  };

  const scheduleReply = (prompt) => {
    const page = pageOf(prompt);
    const iso = (/(\d{4}-\d\d-\d\dT[\d:.]+Z?)/.exec(prompt) || [])[1];
    const when = iso ? new Date(iso) : null;
    const valid = Boolean(when) && !Number.isNaN(when.getTime());
    return {
      steps: [
        'Checking the time zone and lead time',
        'Checking the page has approvers',
        'Adding it to the publish schedule',
      ],
      render: (out) => {
        if (!valid) {
          out.append(el('p', '', 'I could not read that time. Use one at least 5 minutes ahead.'));
          return;
        }
        if (when.getTime() - Date.now() < 300000) {
          out.append(el('p', '', 'Scheduled publishing needs a time at least 5 minutes ahead.'));
          return;
        }
        const nice = when.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
        const cancel = btn('Cancel schedule', 'ghost', () => {
          cancel.disabled = true;
          api.logActivity('human', 'You', `Cancelled the scheduled publish of ${page}`);
          say(`The scheduled publish of ${page} is cancelled.`);
        });
        api.logActivity('agent', 'Coworker', `Scheduled ${page} to publish on ${nice}`);
        out.append(el('p', '', `Scheduled ${page} to publish on ${nice}.`));
        out.append(card(el('strong', '', nice), el('p', 'csc-muted', page), cancel));
      },
    };
  };

  const approversReply = (prompt) => {
    const approvers = list(api.snapshot().campaign.approvers);
    return {
      steps: ['Reading the publish workflow'],
      render: (out) => {
        out.append(el('p', '', `These people are notified and can approve ${pageOf(prompt)}:`));
        out.append(approvers.length
          ? chips(approvers)
          : el('p', 'csc-muted', 'No approvers are set on the campaign.'));
      },
    };
  };

  const stageReply = (prompt, ctx) => {
    const snap = api.snapshot();
    const named = snap.stages.findIndex((s) => s.name === ctx.stage);
    const at = named < 0 ? snap.idx : named;
    const stage = snap.stages[at];
    if (!stage) {
      return {
        steps: ['Reading the pipeline'],
        render: (out) => out.append(el('p', '', 'Every stage is complete.')),
      };
    }
    return {
      steps: [
        `Loading the skill: ${stage.skill}`,
        `Working on ${stage.name}`,
        'Writing the result to the activity log',
      ],
      render: (out) => {
        out.append(el('p', '', stage.result || `${stage.name} is ready for review.`));
        const current = snap.stages[snap.idx];
        let status = 'In progress';
        if (at < snap.idx) status = 'Already complete';
        if (at > snap.idx) status = `Queued behind ${current ? current.name : 'the current stage'}`;
        const finish = btn('Mark complete', 'primary', () => {
          finish.disabled = true;
          api.advance();
          say(`${stage.name} is complete.`);
        });
        out.append(card(
          el('strong', '', `${stage.name} · ${stage.actor}`),
          el('p', 'csc-muted', status),
          ...(at === snap.idx ? [finish] : []),
        ));
      },
    };
  };

  const checksReply = (prompt, ctx) => ({
    steps: [
      'Scanning text and the backgrounds behind it',
      'Measuring contrast',
      'Checking alt text, headings and links',
    ],
    work: api.guard.run(),
    render: (out) => {
      const info = api.guard.summary();
      const issue = info.issues.find((i) => i.id === ctx.issueId);
      if (issue) {
        out.append(el('p', '', FIXES[issue.kind] || 'Review this item in the editor.'));
        if (issue.fixable) {
          const apply = btn('Apply automatic fix', 'primary', () => {
            apply.disabled = true;
            api.guard.fix(issue.id).then(() => say('Done: dark scrim and light text added.'));
          });
          out.append(apply);
        }
        return;
      }
      out.append(el('p', '', info.issues.length
        ? `I found ${info.errors} to fix and ${info.warnings} to review.`
        : 'No blocking issues: contrast, alt text, headings and links look fine.'));
      if (info.issues.length) {
        const items = el('ul', 'csc-simple');
        items.append(...info.issues.slice(0, 4).map((i) => el('li', '', i.title)));
        out.append(items);
      }
      if (info.fixed) {
        const plural = info.fixed > 1 ? 's' : '';
        out.append(el('p', 'csc-ok', `Fixed automatically: ${info.fixed} section${plural}.`));
      }
      out.append(btn('Open checks', 'primary', () => api.openPanel('checks')));
    },
  });

  const brandReply = (prompt, ctx) => {
    const text = quoted(prompt, ctx) || pageText().slice(0, 1800);
    const data = insights(text);
    return {
      steps: ['Reading the text', 'Scanning for claims that need proof', 'Scoring readability'],
      render: (out) => {
        out.append(facts([
          ['Reading grade', data.grade],
          ['Words', data.words],
          ['Sentences', data.sentences],
        ]));
        out.append(el('p', data.flags.length ? 'csc-warn' : 'csc-ok', data.flags.length
          ? `Needs substantiation or softer wording: ${data.flags.join(', ')}.`
          : 'No unsubstantiated claims found.'));
        out.append(el('p', 'csc-muted', quoted(prompt, ctx)
          ? 'Checked the quoted text.'
          : 'Checked the text of the whole page.'));
      },
    };
  };

  const rewriteReply = (prompt, ctx) => {
    const source = quoted(prompt, ctx);
    const style = ctx.tone || (/in an? (\w+) tone/i.exec(prompt) || [])[1] || 'Concise';
    const name = Object.keys(TONES).find((k) => k.toLowerCase() === style.toLowerCase());
    const shortOnly = ctx.action === 'Shorten' || /short|trim/i.test(prompt);
    const make = shortOnly ? shorten : TONES[name] || tighten;
    return {
      steps: ['Reading the text', 'Drafting a rewrite'],
      render: (out) => {
        if (!source) {
          out.append(el('p', '', 'Select some text first, then ask again.'));
          return;
        }
        const next = make(source);
        out.append(el('p', '', `Draft (${count(source)} → ${count(next)} words):`));
        out.append(el('blockquote', 'csc-quote', next));
        out.append(copyButton('Copy text', next));
        out.append(el('p', 'csc-muted', 'Simulated: it only trims filler and adjusts wording.'));
      },
    };
  };

  const metaReply = () => {
    const all = list(api.snapshot().campaign.metadata);
    const low = all.filter((m) => Number(m.confidence) < 85);
    return {
      steps: ['Reading the metadata', 'Comparing confidence with the brief'],
      render: (out) => {
        const plural = low.length > 1 ? 's need' : ' needs';
        out.append(el('p', '', low.length
          ? `${low.length} value${plural} a human check:`
          : 'All metadata is high confidence.'));
        out.append(chips(low.map((m) => `${m.key} · ${m.confidence}%`)));
        out.append(btn('Open metadata', 'primary', () => api.openPanel('meta')));
      },
    };
  };

  const summaryReply = () => ({
    steps: ['Reading the page', 'Building the outline'],
    render: (out) => {
      const items = el('ul', 'csc-simple');
      items.append(...outline().map((h) => el('li', '', `${h.level === 1 ? '' : '– '}${h.text}`)));
      out.append(el('p', '', `This page has ${count(pageText())} words. Outline:`), items);
    },
  });

  const fallbackReply = (prompt) => ({
    steps: ['Reading the page context'],
    render: (out) => {
      out.append(el('p', '', 'The simulation cannot act on that. The real chat would receive:'));
      out.append(el('blockquote', 'csc-quote', prompt.slice(0, 400)));
      out.append(copyButton('Copy prompt', prompt));
      out.append(el('p', 'csc-muted', 'Try: brand check, readability, approvers, next stage.'));
    },
  });

  const route = (prompt, ctx) => {
    const act = String(ctx.action || '');
    const rules = [
      [Boolean(ctx.stage), stageReply],
      [act === 'approval' || /request publish approval/i.test(prompt), approvalReply],
      [act === 'schedule' || /schedule .* publish/i.test(prompt), scheduleReply],
      [act === 'approvers' || /who .*approv/i.test(prompt), approversReply],
      [act === 'checks' || /contrast|readab|accessib|legib/i.test(prompt), checksReply],
      [ctx.tab === 'meta', metaReply],
      [act === 'Brand check' || /brand|legal|claim|insight/i.test(prompt), brandReply],
      [['Shorten', 'tone', 'Rewrite'].includes(act) || /short|rewrite|tone|trim/i.test(prompt),
        rewriteReply],
      [/next stage|which stage|pipeline stage/i.test(prompt), stageReply],
      [/summar|outline|overview/i.test(prompt), summaryReply],
    ];
    const hit = rules.find(([ok]) => ok);
    return (hit ? hit[1] : fallbackReply)(prompt, ctx);
  };

  /* ---------- running a reply ---------- */

  const play = (spec, out) => {
    const todos = el('ol', 'csc-todos');
    const typing = el('span', 'csc-typing');
    typing.append(el('i'), el('i'), el('i'));
    out.append(todos, typing);
    scroll();
    const steps = spec.steps.reduce((chain, text) => chain.then(() => {
      const item = el('li', 'is-run', text);
      todos.append(item);
      scroll();
      return pause(520).then(() => item.classList.replace('is-run', 'is-done'));
    }), pause(300));
    return Promise.all([steps, spec.work]).then(() => {
      typing.remove();
      spec.render(out);
      scroll();
    });
  };

  const reply = (prompt, ctx) => {
    const out = addMessage('agent');
    return play(route(prompt, ctx), out).catch(() => {
      out.append(el('p', 'csc-warn', 'The simulation hit a problem. Try again.'));
    });
  };

  const receive = (prompt, ctx = {}) => {
    show();
    userMessage(prompt, ctx);
    queue = queue.then(() => reply(prompt, ctx));
    return queue;
  };

  const open = ({ quote: selected = '', text = '' } = {}) => {
    show();
    if (selected) setQuote(selected);
    if (text) input.value = text;
    input.focus();
  };

  /* ---------- wiring ---------- */

  empty.append(
    el('h3', '', 'Ask Coworker'),
    el('p', 'csc-muted', 'A simulated chat for trying the page controls. Start with:'),
  );
  const starters = el('div', 'csc-chips');
  starters.append(...SUGGESTIONS.map((text) => btn(text, 'chip', () => {
    receive(text, { source: 'starter' });
  })));
  empty.append(starters);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const question = input.value.trim();
    if (!question) return;
    const tail = quote ? ` Selected text: "${quote}"` : '';
    const prompt = `${question}\n\nContext: page ${window.location.pathname}.${tail}`;
    const ctx = { source: 'chat', display: question, quote };
    input.value = '';
    setQuote('');
    receive(prompt, ctx);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hide();
  });
  document.body.append(root);

  return {
    receive,
    open,
    close: hide,
    root,
  };
}
