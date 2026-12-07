// ─── SC data fetcher ──────────────────────────────────────────────────────────

/**
 * Fetch a DA Structured Content document as a plain key→value object.
 * DA SC docs are serialized as da-form blocks, not EDS spreadsheets, so the
 * .json endpoint does not work. We fetch the HTML and parse the two-column
 * div rows: left col = field name (h3), right col = value (p).
 *
 * @param {string} path  e.g. '/demo/data/product-professional'
 * @returns {Promise<Record<string, string>>}
 */
export async function fetchSCDoc(path) {
  try {
    const res = await fetch(path);
    if (!res.ok) return {};
    const html = await res.text();
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const result = {};
    doc.querySelectorAll('div > div').forEach((row) => {
      const cols = row.children;
      if (cols.length !== 2) return;
      const keyEl = cols[0].querySelector('h3');
      const valEl = cols[1].querySelector('p') || cols[1];
      if (!keyEl) return;
      const key = keyEl.textContent.trim();
      const val = valEl.textContent.trim();
      if (key && key !== 'x-schema-name' && key !== 'title') result[key] = val;
    });
    return result;
  } catch {
    return {};
  }
}

// ─── Address seed data ────────────────────────────────────────────────────────

export const ADDRESS_FALLBACK = {
  1: [
    ['100 Main Street', 'San Francisco', 'CA'],
    ['1250 Innovation Drive', 'Austin', 'TX'],
    ['175 Market Plaza', 'Chicago', 'IL'],
    ['1 Civic Center Way', 'Denver', 'CO'],
    ['1800 Pacific Avenue', 'Seattle', 'WA'],
  ],
  2: [
    ['200 Broad Street', 'New York', 'NY'],
    ['2401 Riverside Boulevard', 'Portland', 'OR'],
    ['29 Commerce Lane', 'Nashville', 'TN'],
    ['2100 Harbor Way', 'Miami', 'FL'],
    ['250 University Ave', 'Palo Alto', 'CA'],
  ],
  3: [
    ['300 Fifth Avenue', 'New York', 'NY'],
    ['3500 Peachtree Rd NE', 'Atlanta', 'GA'],
    ['321 Digital Court', 'Raleigh', 'NC'],
    ['3800 Lakeside Drive', 'Minneapolis', 'MN'],
    ['35 Gateway Center', 'Pittsburgh', 'PA'],
  ],
  4: [
    ['400 Technology Park', 'Boston', 'MA'],
    ['4120 Wilshire Blvd', 'Los Angeles', 'CA'],
    ['44 Wall Street', 'New York', 'NY'],
    ['4250 Executive Drive', 'San Diego', 'CA'],
    ['400 Spectrum Center', 'Irvine', 'CA'],
  ],
  5: [
    ['500 Oracle Parkway', 'Redwood City', 'CA'],
    ['555 Mission Street', 'San Francisco', 'CA'],
    ['5200 Lankershim Blvd', 'North Hollywood', 'CA'],
    ['51 Commerce Square', 'Philadelphia', 'PA'],
    ['5000 Riverside Drive', 'Irving', 'TX'],
  ],
  6: [
    ['600 N Michigan Avenue', 'Chicago', 'IL'],
    ['6400 Heritage Drive', 'Plano', 'TX'],
    ['64 Spear Street', 'San Francisco', 'CA'],
    ['6300 Democracy Blvd', 'Bethesda', 'MD'],
    ['675 Ponce De Leon Ave', 'Atlanta', 'GA'],
  ],
  7: [
    ['7 World Trade Center', 'New York', 'NY'],
    ['700 Universe Blvd', 'Juno Beach', 'FL'],
    ['7555 Colshire Drive', 'McLean', 'VA'],
    ['7900 Westpark Drive', 'McLean', 'VA'],
    ['711 Fifth Avenue', 'New York', 'NY'],
  ],
  8: [
    ['8 Spruce Street', 'New York', 'NY'],
    ['800 N Brand Blvd', 'Glendale', 'CA'],
    ['8020 Towers Crescent Dr', 'Vienna', 'VA'],
    ['830 N Michigan Ave', 'Chicago', 'IL'],
    ['8560 King George Drive', 'Dallas', 'TX'],
  ],
  9: [
    ['9 West 57th Street', 'New York', 'NY'],
    ['900 Corporate Drive', 'Troy', 'MI'],
    ['9800 Mount Pyramid Ct', 'Englewood', 'CO'],
    ['99 High Street', 'Boston', 'MA'],
    ['9400 Prototype Court', 'San Diego', 'CA'],
  ],
};

// ─── Address fetcher ──────────────────────────────────────────────────────────

/**
 * Fetch address suggestions for a starting digit from SC.
 * Returns array of [street, city, state] tuples.
 * @param {number|string} digit
 * @returns {Promise<string[][]>}
 */
export const fetchAddresses = async (digit) => {
  const doc = await fetchSCDoc(`/demo/data/addresses-${digit}`);
  if (!doc.digit) return ADDRESS_FALLBACK[digit] || [];
  const result = [];
  for (let i = 1; i <= 5; i += 1) {
    const street = doc[`suggestion_${i}`];
    const city = doc[`city_${i}`];
    const state = doc[`state_${i}`];
    if (street && city && state) result.push([street, city, state]);
  }
  return result.length ? result : ADDRESS_FALLBACK[digit] || [];
};

// ─── Live price lookup hook ───────────────────────────────────────────────────

/**
 * Fetch a live price from the configured commerce API endpoint.
 * Returns null when disabled or on any error — caller uses authored price.
 * Endpoint should accept ?id=<id>&billing=<monthly|annual>
 * and return { price: "79", currency: "$" }.
 * @param {string} commerceProductId
 * @param {string} billing  'monthly' | 'annual'
 * @param {Record<string,string>} config
 * @returns {Promise<{price:string,currency:string}|null>}
 */
export const fetchLivePrice = async (commerceProductId, billing, config) => {
  if (config.price_lookup_enabled !== 'true') return null;
  const endpoint = config.commerce_api_endpoint;
  if (!endpoint) return null;
  try {
    const id = encodeURIComponent(commerceProductId);
    const res = await fetch(
      `${endpoint}?id=${id}&billing=${billing}`,
      { headers: { Accept: 'application/json' } },
    );
    if (!res.ok) return null;
    const json = await res.json();
    return json.price ? json : null;
  } catch {
    return null;
  }
};

// ─── Session storage ──────────────────────────────────────────────────────────

const SESSION_KEY = 'nexus-cart';

/**
 * Persist the current cart selection to sessionStorage.
 * @param {string} tier
 * @param {string[]} addonIds
 * @param {string} billing  'monthly' | 'annual'
 */
export const saveCartSession = (tier, addonIds, billing) => {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ tier, addonIds, billing }));
  } catch { /* private browsing — silently ignore */ }
};

/**
 * Load a previously saved cart session.
 * @returns {{ tier: string, addonIds: string[], billing: string }|null}
 */
export const loadCartSession = () => {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
  } catch {
    return null;
  }
};

// ─── Address typeahead ────────────────────────────────────────────────────────

/**
 * Inject a typeahead address input into container.
 * Dispatches 'nexus:address-confirmed' on the document on selection.
 * @param {HTMLElement} container
 */
export const buildAddressTypeahead = (container) => {
  const wrap = document.createElement('div');
  wrap.className = 'nexus-address-wrap';

  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Start typing your address…';
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('aria-label', 'Address search');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-haspopup', 'listbox');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-controls', 'nexus-suggestions-list');

  const list = document.createElement('ul');
  list.id = 'nexus-suggestions-list';
  list.setAttribute('role', 'listbox');
  list.hidden = true;

  const confirmed = document.createElement('p');
  confirmed.className = 'nexus-address-confirmed';
  confirmed.setAttribute('aria-live', 'polite');

  wrap.append(input, list, confirmed);
  container.append(wrap);

  const cache = {};

  const closeSuggestions = () => {
    list.innerHTML = '';
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
  };

  const selectAddress = ([street, city, state]) => {
    input.value = `${street}, ${city}, ${state}`;
    closeSuggestions();
    confirmed.textContent = `✅ Address confirmed: ${street}, ${city}, ${state}`;
    confirmed.classList.add('active');
    window.nexusSession = {
      ...(window.nexusSession || {}), address: street, city, state,
    };
    document.dispatchEvent(new CustomEvent('nexus:address-confirmed', {
      detail: { address: street, city, state },
      bubbles: true,
    }));
  };

  input.addEventListener('input', async () => {
    const val = input.value.trim();
    list.innerHTML = '';
    list.hidden = true;
    if (!val) return;
    const digit = val[0];
    if (!/[1-9]/.test(digit)) return;
    if (!cache[digit]) cache[digit] = await fetchAddresses(digit);
    const suggestions = cache[digit];
    const filtered = suggestions.filter(([s]) => s.toLowerCase().startsWith(val.toLowerCase()));
    const display = filtered.length ? filtered : suggestions;
    display.forEach((s) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.setAttribute('tabindex', '0');
      li.textContent = `${s[0]}, ${s[1]}, ${s[2]}`;
      li.addEventListener('mousedown', (e) => { e.preventDefault(); selectAddress(s); });
      li.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') selectAddress(s);
      });
      list.appendChild(li);
    });
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  });

  document.addEventListener('click', (e) => {
    if (!wrap.contains(e.target)) closeSuggestions();
  });
};

// ─── Tier card builder ────────────────────────────────────────────────────────

/**
 * Build a tier card DOM element.
 * @param {Record<string,string>} product  product-catalog SC doc
 * @param {string} billing  'monthly' | 'annual'
 * @param {function} onSelect  called with (cardEl, product) when CTA clicked
 * @returns {HTMLElement}
 */
export const buildTierCard = (product, billing, onSelect) => {
  const card = document.createElement('div');
  const isRec = product.is_recommended === 'true';
  card.className = `nexus-tier-card${isRec ? ' recommended' : ''}`;
  card.dataset.tier = product.tier;
  card.dataset.priceMonthly = product.price_monthly;
  card.dataset.priceAnnual = product.price_annual;
  card.dataset.commerceId = product.commerce_product_id;
  card.dataset.sku = product.sku;

  if (isRec) {
    const badge = document.createElement('span');
    badge.className = 'nexus-recommended-badge';
    badge.textContent = '★ Most Popular';
    card.appendChild(badge);
  }

  const h3 = document.createElement('h3');
  h3.textContent = product.product_name;

  const tagline = document.createElement('p');
  tagline.className = 'nexus-tier-tagline';
  tagline.textContent = product.tagline;

  const priceWrap = document.createElement('div');
  priceWrap.className = 'nexus-tier-price';

  const priceAmt = document.createElement('span');
  priceAmt.className = 'nexus-price-amount';
  priceAmt.dataset.monthly = `$${product.price_monthly}`;
  priceAmt.dataset.annual = `$${product.price_annual}`;
  priceAmt.textContent = billing === 'annual'
    ? `$${product.price_annual}`
    : `$${product.price_monthly}`;

  const pricePeriod = document.createElement('span');
  pricePeriod.className = 'nexus-price-period';
  pricePeriod.textContent = '/mo';
  priceWrap.append(priceAmt, pricePeriod);

  const desc = document.createElement('p');
  desc.className = 'nexus-tier-description';
  desc.dataset.default = product.description_default;
  desc.dataset.personalized = product.description_personalized;
  desc.textContent = product.description_default;

  const features = document.createElement('ul');
  features.className = 'nexus-tier-features';
  for (let i = 1; i <= 5; i += 1) {
    const feat = product[`feature_${i}`];
    if (!feat) break;
    const li = document.createElement('li');
    li.textContent = `✓ ${feat}`;
    features.appendChild(li);
  }

  const cta = document.createElement('button');
  cta.className = 'nexus-tier-cta';
  cta.textContent = product.cta_label;
  cta.setAttribute('aria-label', `Select ${product.product_name}`);
  cta.addEventListener('click', () => onSelect(card, product));

  card.append(h3, tagline, priceWrap, desc, features, cta);
  return card;
};

// ─── Checkout slide-in panel ──────────────────────────────────────────────────

/**
 * Build and attach the checkout slide-in panel to document.body.
 * @param {string} ctaLabel
 * @returns {{ open: function, close: function, showSuccess: function,
 *   submitBtn: HTMLButtonElement }}
 */
const buildCheckoutPanel = (ctaLabel) => {
  const overlay = document.createElement('div');
  overlay.className = 'nexus-checkout-overlay';
  overlay.setAttribute('aria-hidden', 'true');

  const panel = document.createElement('div');
  panel.className = 'nexus-checkout-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', 'Checkout');

  const header = document.createElement('div');
  header.className = 'nexus-checkout-panel-header';

  const panelH2 = document.createElement('h2');
  panelH2.textContent = 'Your order summary';

  const closeBtn = document.createElement('button');
  closeBtn.className = 'nexus-checkout-close';
  closeBtn.textContent = '✕';
  closeBtn.setAttribute('aria-label', 'Close checkout');
  header.append(panelH2, closeBtn);

  const body = document.createElement('div');
  body.className = 'nexus-checkout-panel-body';

  const panelFooter = document.createElement('div');
  panelFooter.className = 'nexus-checkout-panel-footer';

  const submitBtn = document.createElement('button');
  submitBtn.className = 'nexus-checkout-submit';
  submitBtn.textContent = ctaLabel || 'Complete Purchase';

  const submitNote = document.createElement('p');
  submitNote.className = 'nexus-checkout-submit-note';
  submitNote.textContent = '🔒 Secured · Cancel anytime · No hidden fees';
  panelFooter.append(submitBtn, submitNote);

  panel.append(header, body, panelFooter);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);

  const close = () => {
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    panel.classList.remove('open');
  };

  const open = (lineItems, total, billing, address) => {
    body.innerHTML = '';
    panelFooter.hidden = false;
    submitBtn.disabled = false;
    submitBtn.textContent = ctaLabel || 'Complete Purchase';

    if (address?.city) {
      const addrBlock = document.createElement('div');
      addrBlock.className = 'nexus-checkout-address-block';
      const addrLabel = document.createElement('p');
      addrLabel.className = 'nexus-checkout-address-label';
      addrLabel.textContent = '📍 Delivering to';
      const addrVal = document.createElement('p');
      addrVal.textContent = address.address
        ? `${address.address}, ${address.city}, ${address.state}`
        : `${address.city}, ${address.state}`;
      addrBlock.append(addrLabel, addrVal);
      body.appendChild(addrBlock);
    }

    const ul = document.createElement('ul');
    ul.className = 'nexus-checkout-line-items';
    lineItems.forEach(({ name, desc, price }) => {
      const li = document.createElement('li');
      const info = document.createElement('div');
      const nameEl = document.createElement('div');
      nameEl.className = 'nexus-checkout-item-name';
      nameEl.textContent = name;
      info.appendChild(nameEl);
      if (desc) {
        const descEl = document.createElement('div');
        descEl.className = 'nexus-checkout-item-desc';
        descEl.textContent = desc;
        info.appendChild(descEl);
      }
      const priceEl = document.createElement('div');
      priceEl.className = 'nexus-checkout-item-price';
      priceEl.textContent = `$${price}/mo`;
      li.append(info, priceEl);
      ul.appendChild(li);
    });
    body.appendChild(ul);

    const billingNote = document.createElement('p');
    billingNote.className = 'nexus-checkout-billing-note';
    billingNote.textContent = billing === 'annual'
      ? '📅 Billed annually — you save ~20% vs monthly'
      : '📅 Billed monthly — switch to annual anytime to save 20%';
    body.appendChild(billingNote);

    const totalRow = document.createElement('div');
    totalRow.className = 'nexus-checkout-total-row';
    const totalLabelEl = document.createElement('span');
    totalLabelEl.textContent = 'Total';
    const totalAmtEl = document.createElement('span');
    totalAmtEl.textContent = `$${total}/mo`;
    totalRow.append(totalLabelEl, totalAmtEl);
    body.appendChild(totalRow);

    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    panel.classList.add('open');
    closeBtn.focus();
  };

  const showSuccess = (tierName) => {
    body.innerHTML = '';
    panelFooter.hidden = true;
    const city = window.nexusSession?.city;
    const success = document.createElement('div');
    success.className = 'nexus-checkout-success';
    const icon = document.createElement('span');
    icon.className = 'nexus-checkout-success-icon';
    icon.textContent = '✅';
    const successH3 = document.createElement('h3');
    successH3.textContent = city ? `You're all set, ${city}!` : 'You\'re all set!';
    const successP1 = document.createElement('p');
    successP1.textContent = `Your ${tierName} plan is being activated.`;
    const successP2 = document.createElement('p');
    successP2.textContent = 'Connect commerce_api_endpoint in the storefront-config'
      + ' SC doc to process real orders.';
    success.append(icon, successH3, successP1, successP2);
    body.appendChild(success);
  };

  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

  return {
    open, close, showSuccess, submitBtn,
  };
};

// ─── Main decorate ────────────────────────────────────────────────────────────

export default async function decorate(block) {
  const [
    config, starter, professional, enterprise,
    analytics, support, cdn, commerceSync,
  ] = await Promise.all([
    fetchSCDoc('/demo/data/storefront-config'),
    fetchSCDoc('/demo/data/product-starter'),
    fetchSCDoc('/demo/data/product-professional'),
    fetchSCDoc('/demo/data/product-enterprise'),
    fetchSCDoc('/demo/data/addon-analytics'),
    fetchSCDoc('/demo/data/addon-support'),
    fetchSCDoc('/demo/data/addon-cdn'),
    fetchSCDoc('/demo/data/addon-commerce-sync'),
  ]);

  const products = [starter, professional, enterprise];
  const addons = [analytics, support, cdn, commerceSync];

  block.innerHTML = '';
  block.classList.add('nexus-storefront');

  let billing = 'monthly';
  let selectedCard = null;
  const addonCbRefs = [];

  // ── Address section ────────────────────────────────────────────────────────
  const addressSection = document.createElement('section');
  addressSection.className = 'nexus-address-section';
  const addressLabel = document.createElement('p');
  const promptLabel = config.address_prompt_label || 'Confirm your delivery address';
  addressLabel.innerHTML = `📍 <strong>${promptLabel}</strong>`;
  const addressPermission = document.createElement('p');
  addressPermission.className = 'nexus-address-permission';
  addressPermission.textContent = config.address_permission_text
    || 'We use your location to personalize recommendations.';
  addressSection.append(addressLabel, addressPermission);
  buildAddressTypeahead(addressSection);
  block.appendChild(addressSection);

  // ── Billing toggle ─────────────────────────────────────────────────────────
  const toggleSection = document.createElement('section');
  toggleSection.className = 'nexus-billing-toggle-section';
  const monthlyBtn = document.createElement('button');
  monthlyBtn.textContent = 'Monthly';
  monthlyBtn.className = 'nexus-billing-btn active';
  monthlyBtn.setAttribute('aria-pressed', 'true');
  const annualBtn = document.createElement('button');
  annualBtn.innerHTML = 'Annual <em>Save 20%</em>';
  annualBtn.className = 'nexus-billing-btn';
  annualBtn.setAttribute('aria-pressed', 'false');
  toggleSection.append(monthlyBtn, annualBtn);
  block.appendChild(toggleSection);

  // ── Tier heading ───────────────────────────────────────────────────────────
  const tierHeading = document.createElement('div');
  tierHeading.className = 'nexus-tier-heading';
  const tierH2 = document.createElement('h2');
  tierH2.textContent = config.tier_section_heading || 'Choose your plan';
  const tierSub = document.createElement('p');
  tierSub.textContent = config.tier_section_subheading
    || 'All plans include a 14-day free trial.';
  tierHeading.append(tierH2, tierSub);
  block.appendChild(tierHeading);

  // ── Tier cards ─────────────────────────────────────────────────────────────
  const tiersGrid = document.createElement('div');
  tiersGrid.className = 'nexus-tiers-grid';
  tiersGrid.id = 'nexus-plans';
  block.appendChild(tiersGrid);

  // ── Add-ons DOM ────────────────────────────────────────────────────────────
  const addonsSection = document.createElement('section');
  addonsSection.className = 'nexus-addons-section';
  addonsSection.id = 'nexus-addons';
  const addonsH2 = document.createElement('h2');
  addonsH2.textContent = config.addons_section_heading || 'Enhance your plan with add-ons';
  addonsSection.appendChild(addonsH2);
  const addonsGrid = document.createElement('div');
  addonsGrid.className = 'nexus-addons-grid';
  addonsSection.appendChild(addonsGrid);
  block.appendChild(addonsSection);

  // ── Cart summary DOM ───────────────────────────────────────────────────────
  const summarySection = document.createElement('section');
  summarySection.className = 'nexus-summary-section';
  const summaryH2 = document.createElement('h2');
  summaryH2.textContent = config.checkout_summary_heading || 'Your order summary';
  summarySection.appendChild(summaryH2);
  const cartEl = document.createElement('div');
  cartEl.className = 'nexus-cart-summary';
  const emptyMsg = document.createElement('p');
  emptyMsg.className = 'nexus-cart-empty';
  emptyMsg.textContent = 'Select a plan above to begin checkout.';
  cartEl.appendChild(emptyMsg);
  summarySection.appendChild(cartEl);
  block.appendChild(summarySection);

  // ── Trust badges ───────────────────────────────────────────────────────────
  const badges = document.createElement('div');
  badges.className = 'nexus-trust-badges';
  [config.trust_badge_1, config.trust_badge_2, config.trust_badge_3]
    .filter(Boolean)
    .forEach((text) => {
      const span = document.createElement('span');
      span.className = 'nexus-trust-badge';
      span.textContent = text;
      badges.appendChild(span);
    });
  block.appendChild(badges);

  if (config.footer_legal) {
    const legal = document.createElement('p');
    legal.className = 'nexus-footer-legal';
    legal.textContent = config.footer_legal;
    block.appendChild(legal);
  }

  // ── Checkout panel ─────────────────────────────────────────────────────────
  const checkout = buildCheckoutPanel(config.checkout_cta_label);

  // ── Cart updater — declared as const before first use ─────────────────────
  const updateCartSummary = () => {
    cartEl.innerHTML = '';
    if (!selectedCard) {
      cartEl.appendChild(emptyMsg);
      return;
    }

    const tierName = selectedCard.querySelector('h3').textContent;
    const tierDesc = selectedCard.querySelector('.nexus-tier-description')?.textContent || '';
    const base = parseInt(
      billing === 'annual'
        ? selectedCard.dataset.priceAnnual
        : selectedCard.dataset.priceMonthly,
      10,
    );

    const checkedAddons = addonCbRefs
      .filter((c) => c.checked)
      .map((c) => ({
        name: c.dataset.name,
        price: parseInt(
          billing === 'annual' ? c.dataset.priceAnnual : c.dataset.priceMonthly,
          10,
        ),
        commerceId: c.dataset.commerceId,
      }));

    const total = base + checkedAddons.reduce((a, b) => a + b.price, 0);

    const ul = document.createElement('ul');
    ul.className = 'nexus-cart-line-items';
    const baseLi = document.createElement('li');
    baseLi.innerHTML = `<span>${tierName}</span><span>$${base}/mo</span>`;
    ul.appendChild(baseLi);
    checkedAddons.forEach(({ name, price }) => {
      const li = document.createElement('li');
      li.innerHTML = `<span>+ ${name}</span><span>$${price}/mo</span>`;
      ul.appendChild(li);
    });

    const totalRow = document.createElement('div');
    totalRow.className = 'nexus-cart-total';
    const totalLabel = document.createElement('strong');
    totalLabel.textContent = 'Total';
    const totalAmt = document.createElement('strong');
    totalAmt.textContent = `$${total}/mo`;
    totalRow.append(totalLabel, totalAmt);

    const ctaBtn = document.createElement('button');
    ctaBtn.className = 'nexus-checkout-cta';
    ctaBtn.textContent = config.checkout_cta_label || 'Complete Purchase';
    ctaBtn.addEventListener('click', () => {
      saveCartSession(
        selectedCard.dataset.tier,
        addonCbRefs.filter((c) => c.checked).map((c) => c.dataset.addonId),
        billing,
      );
      const lineItems = [
        { name: tierName, desc: tierDesc, price: base },
        ...checkedAddons.map(({ name, price }) => ({ name, desc: null, price })),
      ];
      checkout.open(lineItems, total, billing, window.nexusSession || {});
    });

    cartEl.append(ul, totalRow, ctaBtn);

    // Reassigned each update so the closure captures current tierName and total
    checkout.submitBtn.onclick = () => {
      checkout.submitBtn.disabled = true;
      checkout.submitBtn.textContent = 'Processing…';
      // ── Commerce integration hook ──────────────────────────────────────
      // Replace setTimeout with a real fetch when your endpoint is ready:
      //   fetch(config.commerce_api_endpoint + '/checkout', {
      //     method: 'POST',
      //     body: JSON.stringify({
      //       tier: selectedCard.dataset.sku,
      //       addons: checkedAddons.map((a) => a.commerceId),
      //       billing,
      //       address: window.nexusSession,
      //       total,
      //     }),
      //   }).then(() => checkout.showSuccess(tierName));
      // ──────────────────────────────────────────────────────────────────
      setTimeout(() => checkout.showSuccess(tierName), 1200);
    };
  };

  // ── Populate tier cards ────────────────────────────────────────────────────
  products.forEach((product) => {
    const card = buildTierCard(product, billing, (c) => {
      tiersGrid.querySelectorAll('.nexus-tier-card').forEach((x) => x.classList.remove('selected'));
      c.classList.add('selected');
      selectedCard = c;
      updateCartSummary();
      document.getElementById('nexus-addons')?.scrollIntoView({ behavior: 'smooth' });
    });

    if (config.price_lookup_enabled === 'true' && config.commerce_api_endpoint) {
      fetchLivePrice(product.commerce_product_id, billing, config).then((live) => {
        if (!live) return;
        const amt = card.querySelector('.nexus-price-amount');
        if (amt) {
          amt.dataset.monthly = `$${live.price}`;
          amt.textContent = `$${live.price}`;
        }
      });
    }

    tiersGrid.appendChild(card);
  });

  // ── Populate add-on cards ──────────────────────────────────────────────────
  addons.forEach((addon) => {
    const label = document.createElement('label');
    label.className = 'nexus-addon-card';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'nexus-addon-check';
    cb.dataset.addonId = addon.addon_id;
    cb.dataset.name = addon.addon_name;
    cb.dataset.priceMonthly = addon.addon_price_monthly;
    cb.dataset.priceAnnual = addon.addon_price_annual;
    cb.dataset.commerceId = addon.commerce_addon_id;
    cb.setAttribute('aria-label', `Add ${addon.addon_name}`);

    const icon = document.createElement('span');
    icon.className = 'nexus-addon-icon';
    icon.textContent = addon.addon_icon;

    const name = document.createElement('strong');
    name.textContent = addon.addon_name;

    const desc = document.createElement('p');
    desc.textContent = addon.addon_description;

    const price = document.createElement('span');
    price.className = 'nexus-addon-price';
    price.dataset.monthly = `+$${addon.addon_price_monthly}/mo`;
    price.dataset.annual = `+$${addon.addon_price_annual}/mo`;
    price.textContent = `+$${addon.addon_price_monthly}/mo`;

    cb.addEventListener('change', () => updateCartSummary());
    cb.priceEl = price;

    label.append(cb, icon, name, desc, price);
    addonCbRefs.push(cb);
    addonsGrid.appendChild(label);
  });

  // ── Billing toggle logic ───────────────────────────────────────────────────
  [monthlyBtn, annualBtn].forEach((btn) => {
    btn.addEventListener('click', () => {
      billing = btn === annualBtn ? 'annual' : 'monthly';
      monthlyBtn.classList.toggle('active', billing === 'monthly');
      annualBtn.classList.toggle('active', billing === 'annual');
      monthlyBtn.setAttribute('aria-pressed', String(billing === 'monthly'));
      annualBtn.setAttribute('aria-pressed', String(billing === 'annual'));
      tiersGrid.querySelectorAll('.nexus-price-amount').forEach((el) => {
        el.textContent = el.dataset[billing];
      });
      addonCbRefs.forEach((cb) => {
        if (cb.priceEl) cb.priceEl.textContent = cb.priceEl.dataset[billing];
      });
      updateCartSummary();
    });
  });

  // ── Address personalization ────────────────────────────────────────────────
  document.addEventListener('nexus:address-confirmed', (e) => {
    const { city, state } = e.detail;
    tiersGrid.querySelectorAll('.nexus-tier-description').forEach((el) => {
      const tmpl = el.dataset.personalized;
      if (tmpl) {
        el.textContent = tmpl
          .replace(/\{\{city\}\}/g, city)
          .replace(/\{\{state\}\}/g, state);
      }
    });
  });

  // ── Restore session ────────────────────────────────────────────────────────
  const saved = loadCartSession();
  if (saved) {
    const cardToRestore = tiersGrid.querySelector(
      `.nexus-tier-card[data-tier="${saved.tier}"]`,
    );
    if (cardToRestore) {
      cardToRestore.querySelector('.nexus-tier-cta')?.click();
      if (saved.billing === 'annual') annualBtn.click();
      saved.addonIds?.forEach((id) => {
        const cb = addonCbRefs.find((c) => c.dataset.addonId === id);
        if (cb) {
          cb.checked = true;
          cb.dispatchEvent(new Event('change'));
        }
      });
    }
  }
}
