/*
 * CSC Channels: one Structured Content message, every channel, per audience.
 * Simulates AEP decisioning (segment, next-best offer, fragment) and renders
 * the result as email, push, SMS, in-app, an LLM chat app card and the web.
 *
 * Authoring (one row per setting, key in the first cell):
 *   message  | link to a csc-message Structured Content document
 *   audience | link to a csc-audience document (one row per audience)
 */
import {
  askAgent,
  btn,
  daLink,
  el,
  fact,
  fetchSC,
  readConfig,
} from '../csc-console/csc-console.js';
import { loadFragment } from '../fragment/fragment.js';

const CHANNELS = [
  ['email', 'Email'],
  ['push', 'Push'],
  ['sms', 'SMS'],
  ['in-app', 'In-app'],
  ['chat', 'Chat app'],
  ['web', 'Web'],
];
const LATENCY = [14, 9, 11, 7];
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

const fill = (text, values) => (text || '')
  .replace(/\{\{\s*(\w+)\s*\}\}/g, (token, key) => values[key] || token);

const link = (label, href) => {
  const anchor = el('a', 'csc-cta', label);
  anchor.href = /^(https?:\/\/|\/)/.test(href || '') ? href : '#';
  return anchor;
};

/* ----- device renderers: (say, msg, aud) => element ----- */

const emailView = (say, msg) => {
  const mail = el('div', 'csc-device csc-mail');
  const head = el('div', 'csc-mail-head');
  head.append(
    el('strong', '', say('subject')),
    el('span', '', say('preheader')),
    el('small', '', 'From: Nexus <hello@nexus.example>'),
  );
  const body = el('div', 'csc-mail-body');
  body.append(
    el('h3', '', say('headline')),
    el('p', '', say('body')),
    link(say('cta-label'), msg['cta-url']),
  );
  mail.append(el('div', 'csc-device-bar', 'Inbox'), head, body);
  return mail;
};

const pushView = (say) => {
  const phone = el('div', 'csc-device csc-phone');
  const lock = el('div', 'csc-lock');
  lock.append(el('time', '', '9:41'), el('span', '', 'Tuesday, February 3'));
  const text = el('div');
  text.append(
    el('small', '', 'NEXUS · now'),
    el('strong', '', say('push-title')),
    el('span', '', say('push-body')),
  );
  const note = el('div', 'csc-notif');
  note.append(el('span', 'csc-notif-icon', 'N'), text);
  phone.append(lock, note);
  return phone;
};

const smsView = (say) => {
  const phone = el('div', 'csc-device csc-phone');
  phone.append(
    el('div', 'csc-device-bar', 'Nexus'),
    el('p', 'csc-sms', say('sms-body')),
    el('small', 'csc-sms-time', 'Today 9:41 AM'),
  );
  return phone;
};

const inappView = (say, msg) => {
  const phone = el('div', 'csc-device csc-phone');
  const sheet = el('div', 'csc-sheet');
  const actions = el('div', 'csc-actions');
  actions.append(btn('Not now', 'ghost', () => {}), link(say('cta-label'), msg['cta-url']));
  sheet.append(el('strong', '', say('inapp-title')), el('p', '', say('inapp-body')), actions);
  phone.append(el('div', 'csc-skeleton'), sheet);
  return phone;
};

const chatView = (say, msg, aud) => {
  const chat = el('div', 'csc-device csc-chat');
  const card = el('div', 'csc-appcard');
  const result = {
    tool: 'get_offer',
    structuredContent: { segment: aud['segment-id'], offer: aud.offer, headline: say('headline') },
  };
  const raw = el('details');
  raw.append(el('summary', '', 'Tool result'), el('pre', '', JSON.stringify(result, null, 2)));
  card.append(
    el('span', 'csc-eyebrow', 'Nexus · app'),
    el('h3', '', say('headline')),
    el('p', '', aud.offer),
    link(say('cta-label'), msg['cta-url']),
    raw,
  );
  chat.append(
    el('p', 'csc-msg csc-msg-user', say('chat-question')),
    el('p', 'csc-msg csc-msg-bot', say('chat-answer')),
    card,
  );
  return chat;
};

const webView = (aud) => {
  const browser = el('div', 'csc-device csc-browser');
  const page = el('div', 'csc-browser-page');
  browser.append(
    el('div', 'csc-device-bar', 'nexus.example/aurora'),
    page,
    el('small', 'csc-muted', `Fragment: ${aud.fragment}`),
  );
  loadFragment(aud.fragment)
    .then((fragment) => page.replaceChildren(...fragment.childNodes))
    .catch(() => {
      page.textContent = 'Fragment unavailable.';
    });
  return browser;
};

const payloadOf = (id, say, msg, aud) => {
  const message = {
    email: { subject: say('subject'), preheader: say('preheader'), cta: msg['cta-url'] },
    push: { title: say('push-title'), body: say('push-body') },
    sms: { body: say('sms-body') },
    'in-app': { title: say('inapp-title'), body: say('inapp-body') },
    chat: { tool: 'get_offer', offer: aud.offer, headline: say('headline') },
    web: { fragment: aud.fragment, headline: say('headline') },
  }[id];
  return JSON.stringify({ channel: id, segment: aud['segment-id'], message }, null, 2);
};

export default async function decorate(block) {
  const cfg = readConfig(block);
  const [msg, ...audiences] = await Promise.all([
    fetchSC((cfg.message || [''])[0]),
    ...(cfg.audience || []).map(fetchSC),
  ]);
  const people = audiences.filter((a) => a.name);
  const cur = { a: 0, ch: 'email' };
  const nav = { render: () => {} };
  const side = el('aside', 'csc-ch-side');
  const main = el('section', 'csc-ch-main');
  block.replaceChildren(side, main);

  const renderSide = (aud, trace) => {
    const pills = el('div', 'csc-chips');
    people.forEach((p, i) => {
      const pill = btn(p.name, 'chip', () => {
        cur.a = i;
        cur.ch = p.channel || cur.ch;
        nav.render();
      });
      pill.setAttribute('aria-pressed', String(i === cur.a));
      pills.append(pill);
    });
    const profile = el('dl', 'csc-facts');
    profile.append(
      fact('Segment', aud['segment-id']),
      fact('Profiles', compact.format(Number(aud.size) || 0)),
      fact('Sample profile', `${aud['first-name']}, ${aud.city}`),
      fact('Next-best offer', aud.offer),
    );
    const traits = el('div', 'csc-chips');
    const list = Array.isArray(aud.traits) ? aud.traits : [];
    list.forEach((t) => traits.append(el('span', 'csc-chip', t)));
    const steps = el('ol', 'csc-trace');
    trace.forEach(([title, detail], i) => {
      const step = el('li');
      step.append(el('strong', '', title), el('span', '', detail));
      step.append(el('small', '', `${LATENCY[i]} ms`));
      steps.append(step);
    });
    const total = LATENCY.reduce((sum, ms) => sum + ms, 0);
    side.replaceChildren(
      el('span', 'csc-eyebrow', 'AEP audience'),
      pills,
      profile,
      traits,
      el('h3', '', `Edge decision · ${total} ms (simulated)`),
      steps,
      el('p', 'csc-muted', aud.decision),
    );
  };

  const render = () => {
    const aud = people[cur.a];
    if (!aud) return;
    const values = {
      first_name: aud['first-name'],
      city: aud.city,
      offer: aud.offer,
      segment: aud.name,
    };
    const say = (key) => fill(msg[key], values);
    renderSide(aud, [
      ['Profile resolved', 'ECID matched on the AEP Edge Network'],
      ['Segment qualified', `${aud['segment-id']}`],
      ['Offer selected', aud.offer],
      ['Channel and fragment', `${aud.channel} · ${aud.fragment}`],
    ]);
    const tabs = el('div', 'csc-ch-tabs');
    tabs.setAttribute('role', 'tablist');
    CHANNELS.forEach(([id, label]) => {
      const tab = btn(label, 'tab', () => {
        cur.ch = id;
        render();
      });
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(id === cur.ch));
      tabs.append(tab);
    });
    const views = {
      email: () => emailView(say, msg),
      push: () => pushView(say),
      sms: () => smsView(say),
      'in-app': () => inappView(say, msg),
      chat: () => chatView(say, msg, aud),
      web: () => webView(aud),
    };
    const label = CHANNELS.find(([id]) => id === cur.ch)[1];
    const actions = el('div', 'csc-actions');
    actions.append(
      btn('Send test with Coworker', 'primary', () => {
        const prompt = `Send me a test ${label} of the Aurora message for "${aud.name}".`;
        askAgent(prompt, { channel: cur.ch });
      }),
      btn('Replay', 'ghost', render),
    );
    const edit = daLink('form', (cfg.message || [''])[0]);
    if (edit) {
      const anchor = el('a', 'csc-btn ghost', 'Edit message');
      anchor.href = edit;
      anchor.target = '_blank';
      anchor.rel = 'noopener';
      actions.append(anchor);
    }
    const payload = el('details', 'csc-payload');
    payload.append(
      el('summary', '', 'Payload sent to the channel provider'),
      el('pre', '', payloadOf(cur.ch, say, msg, aud)),
    );
    const stage = el('div', 'csc-ch-stage');
    stage.append(views[cur.ch]());
    main.replaceChildren(tabs, stage, actions, payload);
  };

  nav.render = render;
  cur.ch = (people[0] && people[0].channel) || cur.ch;
  render();
}
