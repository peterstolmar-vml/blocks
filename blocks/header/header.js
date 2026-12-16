// Desktop layout starts where the source site switches (1024px).
const isDesktop = window.matchMedia('(width >= 1024px)');

/**
 * Path of the nav document from page metadata `nav` (e.g. /drafts/ema/m/nav).
 * @returns {string|null} root-relative path without extension, or null when not authored
 */
function metaNavPath() {
  const meta = document.head.querySelector('meta[name="nav"]');
  const value = meta && meta.content.trim();
  if (!value) return null;
  try {
    return new URL(value, window.location).pathname.replace(/(\.plain)?\.html$/, '');
  } catch (e) {
    return null;
  }
}

/**
 * Fetches the nav fragment. Dual fetch: /content<path>.plain.html (local preview) first,
 * then <path>.plain.html (DA/EDS).
 * @param {string} path root-relative nav document path
 * @returns {Promise<{html: string, base: string}|null>}
 */
async function fetchNav(path) {
  let resp = path.startsWith('/content/') ? null : await fetch(`/content${path}.plain.html`);
  if (!resp || !resp.ok) resp = await fetch(`${path}.plain.html`);
  if (!resp.ok) return null;
  return { html: await resp.text(), base: resp.url };
}

/**
 * Resolves relative image sources against the fragment URL (the fragment is
 * rendered on pages at other paths, so `images/x.png` must not resolve
 * against the page URL).
 * @param {Element} root fragment root
 * @param {string} base fragment URL
 */
function resolveMedia(root, base) {
  root.querySelectorAll('img[src], source[srcset]').forEach((el) => {
    if (el.tagName === 'IMG') {
      const src = el.getAttribute('src');
      if (src && !/^(https?:|data:|\/)/.test(src)) el.src = new URL(src, base).href;
    } else {
      const srcset = el.getAttribute('srcset');
      if (srcset && !/^(https?:|data:|\/)/.test(srcset)) el.srcset = new URL(srcset, base).href;
    }
  });
}

/**
 * Closes every open dropdown in the nav.
 * @param {Element} nav nav element
 * @param {Element} [except] trigger to leave untouched
 */
function closeAllDrops(nav, except) {
  nav.querySelectorAll('.nav-drop-trigger[aria-expanded="true"]').forEach((btn) => {
    if (btn === except) return;
    btn.setAttribute('aria-expanded', 'false');
    btn.closest('.nav-item')?.classList.remove('is-open');
  });
  if (!nav.querySelector('.nav-drop-trigger[aria-expanded="true"]')) nav.classList.remove('has-open-drop');
}

/**
 * Opens or closes one dropdown.
 * @param {Element} nav nav element
 * @param {Element} btn trigger
 * @param {boolean} open target state
 */
function setDrop(nav, btn, open) {
  if (open) closeAllDrops(nav, btn);
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  btn.closest('.nav-item')?.classList.toggle('is-open', open);
  nav.classList.toggle('has-open-drop', !!nav.querySelector('.nav-drop-trigger[aria-expanded="true"]'));
}

/**
 * Opens or closes the mobile menu.
 * @param {Element} nav nav element
 * @param {boolean} open target state
 */
function setMenu(nav, open) {
  const hamburger = nav.querySelector('.nav-hamburger');
  nav.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (hamburger) {
    hamburger.setAttribute('aria-expanded', open ? 'true' : 'false');
    hamburger.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  }
  document.body.classList.toggle('nav-menu-open', open && !isDesktop.matches);
  if (!open) closeAllDrops(nav);
}

/**
 * Builds the brand (logo) section from the first fragment section.
 * @param {Element} section fragment section
 * @returns {Element}
 */
function buildBrand(section) {
  const brand = document.createElement('div');
  brand.className = 'nav-brand';
  const link = section?.querySelector('a');
  if (link) {
    link.className = 'nav-brand-link';
    if (!link.getAttribute('aria-label')) {
      const alt = link.querySelector('img')?.getAttribute('alt');
      if (alt) link.setAttribute('aria-label', alt);
    }
    brand.append(link);
  } else if (section) {
    brand.append(...section.childNodes);
  }
  return brand;
}

/**
 * Builds the primary nav (triggers + dropdown panels) from a fragment list:
 * <ul><li><p>Label</p><ul><li><a>…</a></li></ul></li></ul>.
 * Items without a nested list render as plain links.
 * @param {Element} nav nav element
 * @param {Element} section fragment section
 * @returns {Element}
 */
function buildSections(nav, section) {
  const sections = document.createElement('div');
  sections.className = 'nav-sections';
  const list = document.createElement('ul');
  list.className = 'nav-list';
  const items = section ? [...section.querySelectorAll(':scope > ul > li')] : [];
  items.forEach((li, i) => {
    const item = document.createElement('li');
    item.className = 'nav-item';
    const subList = li.querySelector(':scope > ul');
    // label: the content before the nested list (<p>, <a>, <strong> or bare text)
    const label = [...li.childNodes]
      .filter((n) => n !== subList)
      .map((n) => n.textContent)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!subList) {
      const link = li.querySelector('a');
      if (link) {
        link.className = 'nav-link';
        item.append(link);
        list.append(item);
      }
      return;
    }
    const panelId = `nav-drop-${i}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nav-drop-trigger';
    btn.textContent = label;
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', panelId);
    const panel = document.createElement('div');
    panel.className = 'nav-drop-panel';
    panel.id = panelId;
    subList.className = 'nav-drop-list';
    subList.querySelectorAll('a').forEach((a) => { a.className = 'nav-drop-link'; });
    // mobile sub-panel back row (hidden on desktop): chevron + section name
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'nav-drop-back';
    back.textContent = label;
    back.setAttribute('aria-label', `Back to menu from ${label}`);
    back.addEventListener('click', () => {
      setDrop(nav, btn, false);
      btn.focus();
    });
    panel.append(back, subList);
    btn.addEventListener('click', () => {
      setDrop(nav, btn, btn.getAttribute('aria-expanded') !== 'true');
    });
    item.classList.add('nav-drop');
    item.append(btn, panel);
    list.append(item);
  });
  sections.append(list);
  return sections;
}

/**
 * Builds the tools section (e.g. Sign in) from the last fragment section.
 * @param {Element} section fragment section
 * @returns {Element}
 */
function buildTools(section) {
  const tools = document.createElement('div');
  tools.className = 'nav-tools';
  const list = document.createElement('ul');
  list.className = 'nav-tool-list';
  if (section) {
    section.querySelectorAll('a').forEach((a) => {
      a.className = 'nav-tool-link';
      const li = document.createElement('li');
      // icon-only link (image, no text, e.g. search / cart): the image alt is its name
      const img = a.querySelector('img');
      if (img && !a.textContent.trim()) {
        a.classList.add('nav-tool-icon');
        li.className = 'nav-tool-icon-item';
        if (!a.getAttribute('aria-label') && img.getAttribute('alt')) {
          a.setAttribute('aria-label', img.getAttribute('alt'));
        }
        img.alt = '';
      }
      li.append(a);
      list.append(li);
    });
  }
  tools.append(list);
  return tools;
}

/**
 * loads and decorates the header, mainly the nav
 * @param {Element} block The header block element
 */
export default async function decorate(block) {
  const metaPath = metaNavPath();
  // a nav chosen by page metadata gets the complete header styling (tokens, icons,
  // bar height, icon tools); the legacy site-wide /nav keeps its current rendering
  if (metaPath) block.dataset.nav = metaPath;
  const fetched = await fetchNav(metaPath || '/nav');
  block.textContent = '';
  if (!fetched) return;

  // parse in an inert document so no image is requested before its URL is resolved
  const parsed = new DOMParser().parseFromString(fetched.html, 'text/html');
  resolveMedia(parsed.body, fetched.base);
  const fragment = document.createElement('div');
  fragment.append(...document.adoptNode(parsed.body).childNodes);
  const parts = [...fragment.children].filter((c) => c.tagName === 'DIV');
  // brand = first section, tools = last section (when 3+), sections = the one with a list
  const brandSection = parts[0];
  const listSection = parts.find((p) => p.querySelector(':scope > ul')) || parts[1];
  const toolsSection = parts.length > 2 ? parts[parts.length - 1] : null;

  const nav = document.createElement('nav');
  nav.id = 'nav';
  nav.setAttribute('aria-label', 'Main');

  const hamburger = document.createElement('button');
  hamburger.type = 'button';
  hamburger.className = 'nav-hamburger';
  hamburger.setAttribute('aria-controls', 'nav-menu');
  hamburger.setAttribute('aria-expanded', 'false');
  hamburger.setAttribute('aria-label', 'Open navigation');
  hamburger.innerHTML = '<span class="nav-hamburger-icon" aria-hidden="true"></span>';

  const menu = document.createElement('div');
  menu.className = 'nav-menu';
  menu.id = 'nav-menu';
  const tools = buildTools(toolsSection);
  menu.append(buildSections(nav, listSection), tools);

  // mobile bar: text tool links (e.g. Sign in) next to the hamburger,
  // icon tool links (e.g. search, cart) after the logo
  const barTools = document.createElement('div');
  barTools.className = 'nav-bar-tools';
  const barIcons = document.createElement('div');
  barIcons.className = 'nav-bar-icons';
  tools.querySelectorAll('a').forEach((a) => {
    (a.classList.contains('nav-tool-icon') ? barIcons : barTools).append(a.cloneNode(true));
  });

  nav.append(hamburger, barTools, buildBrand(brandSection));
  if (barIcons.children.length) nav.append(barIcons);
  nav.append(menu);

  hamburger.addEventListener('click', () => {
    setMenu(nav, nav.getAttribute('aria-expanded') !== 'true');
  });

  // close dropdowns on outside click; Escape closes the open dropdown / menu
  document.addEventListener('click', (e) => {
    if (!nav.contains(e.target)) {
      closeAllDrops(nav);
      if (!isDesktop.matches && nav.getAttribute('aria-expanded') === 'true') setMenu(nav, false);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = nav.querySelector('.nav-drop-trigger[aria-expanded="true"]');
    if (open) {
      setDrop(nav, open, false);
      open.focus();
    } else if (!isDesktop.matches && nav.getAttribute('aria-expanded') === 'true') {
      setMenu(nav, false);
      hamburger.focus();
    }
  });

  // desktop: keyboard focus leaving an open dropdown (trigger + panel) closes it
  nav.addEventListener('focusout', (e) => {
    if (!isDesktop.matches) return;
    const item = e.target.closest('.nav-item.is-open');
    if (item && e.relatedTarget && !item.contains(e.relatedTarget)) {
      const btn = item.querySelector('.nav-drop-trigger');
      if (btn) setDrop(nav, btn, false);
    }
  });

  // reset state when crossing the desktop breakpoint
  setMenu(nav, false);
  isDesktop.addEventListener('change', () => setMenu(nav, false));

  const navWrapper = document.createElement('div');
  navWrapper.className = 'nav-wrapper';
  navWrapper.append(nav);
  block.append(navWrapper);
}
