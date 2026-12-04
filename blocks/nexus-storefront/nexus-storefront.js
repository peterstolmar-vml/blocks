/* eslint-disable no-plusplus, max-len, no-continue, no-use-before-define, no-underscore-dangle */
/**
 * Nexus Storefront Block
 * Reads tier/addon/config data from SC JSON endpoints,
 * builds the full interactive checkout UI.
 *
 * SC endpoints (EDS auto-generates ?sheet=data JSON for SC docs):
 *   /demo/data/storefront-config.json
 *   /demo/data/product-starter.json
 *   /demo/data/product-professional.json
 *   /demo/data/product-enterprise.json
 *   /demo/data/addon-analytics.json
 *   /demo/data/addon-support.json
 *   /demo/data/addon-cdn.json
 *   /demo/data/addon-commerce-sync.json
 *   /demo/data/addresses-{1-9}.json
 */

// ─── Address data (loaded from SC or fallback) ───────────────────────────────

const ADDRESS_FALLBACK = {
  1: [['100 Main Street', 'San Francisco', 'CA'], ['1250 Innovation Drive', 'Austin', 'TX'], ['175 Market Plaza', 'Chicago', 'IL'], ['1 Civic Center Way', 'Denver', 'CO'], ['1800 Pacific Avenue', 'Seattle', 'WA']],
  2: [['200 Broad Street', 'New York', 'NY'], ['2401 Riverside Boulevard', 'Portland', 'OR'], ['29 Commerce Lane', 'Nashville', 'TN'], ['2100 Harbor Way', 'Miami', 'FL'], ['250 University Ave', 'Palo Alto', 'CA']],
  3: [['300 Fifth Avenue', 'New York', 'NY'], ['3500 Peachtree Rd NE', 'Atlanta', 'GA'], ['321 Digital Court', 'Raleigh', 'NC'], ['3800 Lakeside Drive', 'Minneapolis', 'MN'], ['35 Gateway Center', 'Pittsburgh', 'PA']],
  4: [['400 Technology Park', 'Boston', 'MA'], ['4120 Wilshire Blvd', 'Los Angeles', 'CA'], ['44 Wall Street', 'New York', 'NY'], ['4250 Executive Drive', 'San Diego', 'CA'], ['400 Spectrum Center', 'Irvine', 'CA']],
  5: [['500 Oracle Parkway', 'Redwood City', 'CA'], ['555 Mission Street', 'San Francisco', 'CA'], ['5200 Lankershim Blvd', 'North Hollywood', 'CA'], ['51 Commerce Square', 'Philadelphia', 'PA'], ['5000 Riverside Drive', 'Irving', 'TX']],
  6: [['600 N Michigan Avenue', 'Chicago', 'IL'], ['6400 Heritage Drive', 'Plano', 'TX'], ['64 Spear Street', 'San Francisco', 'CA'], ['6300 Democracy Blvd', 'Bethesda', 'MD'], ['675 Ponce De Leon Ave', 'Atlanta', 'GA']],
  7: [['7 World Trade Center', 'New York', 'NY'], ['700 Universe Blvd', 'Juno Beach', 'FL'], ['7555 Colshire Drive', 'McLean', 'VA'], ['7900 Westpark Drive', 'McLean', 'VA'], ['711 Fifth Avenue', 'New York', 'NY']],
  8: [['8 Spruce Street', 'New York', 'NY'], ['800 N Brand Blvd', 'Glendale', 'CA'], ['8020 Towers Crescent Dr', 'Vienna', 'VA'], ['830 N Michigan Ave', 'Chicago', 'IL'], ['8560 King George Drive', 'Dallas', 'TX']],
  9: [['9 West 57th Street', 'New York', 'NY'], ['900 Corporate Drive', 'Troy', 'MI'], ['9800 Mount Pyramid Ct', 'Englewood', 'CO'], ['99 High Street', 'Boston', 'MA'], ['9400 Prototype Court', 'San Diego', 'CA']],
};

// ─── SC data fetcher ──────────────────────────────────────────────────────────

/**
 * Fetch a Structured Content document as a plain key→value object.
 * EDS exposes SC docs at /{path}.json with a {data:[{name,value}]} shape
 * when the doc uses the da-form / SC block serialization.
 * Falls back gracefully to {} on any error.
 */
async function fetchSCDoc(path) {
  try {
    const res = await fetch(`${path}.json`);
    if (!res.ok) return {};
    const json = await res.json();
    // SC docs serialized by da-sc come back as { data: [{name, value}, ...] }
    // Handle both that shape and a flat object (future-proofing)
    if (Array.isArray(json?.data)) {
      return Object.fromEntries(json.data.map(({ name, value }) => [name, value]));
    }
    return json;
  } catch {
    return {};
  }
}

/**
 * Fetch address suggestions for a starting digit from SC.
 * Returns array of [street, city, state] tuples.
 */
async function fetchAddresses(digit) {
  const doc = await fetchSCDoc(`/demo/data/addresses-${digit}`);
  if (!doc.digit) return ADDRESS_FALLBACK[digit] || [];
  const result = [];
  for (let i = 1; i <= 5; i++) {
    const street = doc[`suggestion_${i}`];
    const city = doc[`city_${i}`];
    const state = doc[`state_${i}`];
    if (street && city && state) result.push([street, city, state]);
  }
  return result.length ? result : ADDRESS_FALLBACK[digit] || [];
}

// ─── Price API hook ───────────────────────────────────────────────────────────

/**
 * Fetch a live price for a product.
 * When price_lookup_enabled = "true" in storefront-config and
 * commerce_api_endpoint is set, calls the endpoint.
 * Returns null to signal "use authored price".
 *
 * To wire Adobe Commerce Optimizer:
 *   endpoint: https://your-acm-endpoint/graphql
 *   Add ACO GraphQL price query here, map commerceProductId → ACO SKU.
 *
 * To wire Shopify Storefront API:
 *   endpoint: https://your-store.myshopify.com/api/2024-01/graphql.json
 *   Add Shopify storefront price query here.
 *
 * To wire a custom API:
 *   endpoint: /api/prices (or any URL)
 *   It should accept ?id=<commerceProductId>&billing=<monthly|annual>
 *   and return { price: "99", currency: "$" }
 */
async function fetchLivePrice(commerceProductId, billing, config) {
  if (config.price_lookup_enabled !== 'true') return null;
  const endpoint = config.commerce_api_endpoint;
  if (!endpoint) return null;
  try {
    const url = `${endpoint}?id=${encodeURIComponent(commerceProductId)}&billing=${billing}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const json = await res.json();
    // Expected shape: { price: "79", currency: "$" }
    return json.price ? json : null;
  } catch {
    return null;
  }
}

// ─── Address typeahead ────────────────────────────────────────────────────────

function buildAddressTypeahead(container) {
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

  const confirmed = document.createElement('p');
  confirmed.className = 'nexus-address-confirmed';
  confirmed.setAttribute('aria-live', 'polite');

  wrap.append(input, list, confirmed);
  container.append(wrap);

  // Cache fetched digit buckets so we only fetch each once
  const cache = {};

  async function getSuggestions(digit) {
    if (!cache[digit]) cache[digit] = await fetchAddresses(digit);
    return cache[digit];
  }

  function closeSuggestions() {
    list.innerHTML = '';
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
  }

  function selectAddress([street, city, state]) {
    input.value = `${street}, ${city}, ${state}`;
    closeSuggestions();
    confirmed.textContent = `✅ Address confirmed: ${street}, ${city}, ${state}`;
    confirmed.classList.add('active');

    // Publish to page
    window.nexusSession = {
      ...(window.nexusSession || {}), address: street, city, state,
    };
    document.dispatchEvent(
      new CustomEvent('nexus:address-confirmed', { detail: { address: street, city, state }, bubbles: true }),
    );
  }

  input.addEventListener('input', async () => {
    const val = input.value.trim();
    list.innerHTML = '';
    list.hidden = true;
    if (!val) return;

    const digit = val[0];
    if (!/[1-9]/.test(digit)) return;

    const suggestions = await getSuggestions(digit);
    const filtered = suggestions.filter(([s]) => s.toLowerCase().startsWith(val.toLowerCase()));
    const display = filtered.length ? filtered : suggestions;

    display.forEach((s) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.setAttribute('tabindex', '0');
      li.textContent = `${s[0]}, ${s[1]}, ${s[2]}`;
      li.addEventListener('mousedown', (e) => { e.preventDefault(); selectAddress(s); });
      li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') selectAddress(s); });
      list.appendChild(li);
    });

    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  });

  document.addEventListener('click', (e) => {
    if (!wrap.contains(e.target)) closeSuggestions();
  });

  return { input, confirmed };
}

// ─── Tier cards ───────────────────────────────────────────────────────────────

function buildTierCard(product, billing, config, onSelect) {
  const card = document.createElement('div');
  card.className = `nexus-tier-card${product.is_recommended === 'true' ? ' recommended' : ''}`;
  card.dataset.tier = product.tier;
  card.dataset.priceMonthly = product.price_monthly;
  card.dataset.priceAnnual = product.price_annual;
  card.dataset.commerceId = product.commerce_product_id;
  card.dataset.sku = product.sku;

  if (product.is_recommended === 'true') {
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
  priceAmt.textContent = billing === 'annual' ? `$${product.price_annual}` : `$${product.price_monthly}`;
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
  for (let i = 1; i <= 5; i++) {
    const feat = product[`feature_${i}`];
    if (!feat) continue;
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
}

// ─── Add-on cards ─────────────────────────────────────────────────────────────

function buildAddonCard(addon, onChange) {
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
  cb.addEventListener('change', onChange);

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

  label.append(cb, icon, name, desc, price);
  return { label, cb, price };
}

// ─── Cart summary ─────────────────────────────────────────────────────────────

function buildCartSummary(container, config) {
  const wrap = document.createElement('div');
  wrap.className = 'nexus-cart-summary';

  const empty = document.createElement('p');
  empty.className = 'nexus-cart-empty';
  empty.textContent = 'Select a plan above to begin checkout.';
  wrap.appendChild(empty);

  container.appendChild(wrap);

  return {
    el: wrap,
    update(selectedCard, addonCbs, billing) {
      wrap.innerHTML = '';
      if (!selectedCard) {
        wrap.appendChild(empty);
        return;
      }

      const tierName = selectedCard.querySelector('h3').textContent;
      const base = parseInt(
        billing === 'annual'
          ? selectedCard.dataset.priceAnnual
          : selectedCard.dataset.priceMonthly,
        10,
      );

      const checkedAddons = [...addonCbs]
        .filter((c) => c.checked)
        .map((c) => ({
          name: c.dataset.name,
          price: parseInt(billing === 'annual' ? c.dataset.priceAnnual : c.dataset.priceMonthly, 10),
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
      totalRow.innerHTML = `<strong>Total</strong><strong>$${total}/mo</strong>`;

      const ctaBtn = document.createElement('button');
      ctaBtn.className = 'nexus-checkout-cta';
      ctaBtn.textContent = config.checkout_cta_label || 'Complete Purchase';
      ctaBtn.addEventListener('click', () => {
        // ── Commerce integration hook ──────────────────────────────────────
        // Replace this block to wire your commerce platform:
        //
        // Adobe Commerce Optimizer:
        //   Send selectedCard.dataset.commerceId as the ACO product SKU.
        //   POST to your ACO cart mutation endpoint.
        //
        // Shopify:
        //   POST /cart/add.js with { items: [{ id: variantId, quantity: 1 }] }
        //
        // Salesforce Commerce / SAP:
        //   Call your OMS order creation endpoint with line items below.
        //
        // Custom:
        //   fetch(config.commerce_api_endpoint + '/checkout', {
        //     method: 'POST',
        //     body: JSON.stringify({
        //       tier: selectedCard.dataset.sku,
        //       addons: checkedAddons.map(a => a.commerceId),
        //       billing,
        //       address: window.nexusSession,
        //     })
        //   });
        // ──────────────────────────────────────────────────────────────────
        const lineItems = [
          {
            id: selectedCard.dataset.commerceId, sku: selectedCard.dataset.sku, name: tierName, price: base,
          },
          ...checkedAddons.map((a) => ({ id: a.commerceId, name: a.name, price: a.price })),
        ];
        // eslint-disable-next-line no-console
        console.info('[nexus-storefront] Checkout payload:', {
          lineItems, billing, address: window.nexusSession, total,
        });
        // Demo feedback — replace with actual redirect / modal
        // eslint-disable-next-line no-alert
        alert(
          `Checkout ready!\n\nTier: ${tierName}\nAdd-ons: ${checkedAddons.map((a) => a.name).join(', ') || 'none'}\nTotal: $${total}/mo\nBilling: ${billing}\n\nSet commerce_api_endpoint in /demo/data/storefront-config to wire a live backend.`,
        );
      });

      wrap.append(ul, totalRow, ctaBtn);
    },
  };
}

// ─── Main decorate function ───────────────────────────────────────────────────

export default async function decorate(block) {
  // ── 1. Load all SC data in parallel ────────────────────────────────────────
  const [config, starter, professional, enterprise, analytics, support, cdn, commerceSync] = await Promise.all([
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

  // ── 2. Clear block placeholder content from DA ───────────────────────────
  block.innerHTML = '';
  block.classList.add('nexus-storefront');

  let billing = 'monthly';

  // ── 3. Address typeahead section ─────────────────────────────────────────
  const addressSection = document.createElement('section');
  addressSection.className = 'nexus-address-section';

  const addressLabel = document.createElement('p');
  addressLabel.innerHTML = `📍 <strong>${config.address_prompt_label || 'Confirm your delivery address'}</strong>`;
  const addressPermission = document.createElement('p');
  addressPermission.className = 'nexus-address-permission';
  addressPermission.textContent = config.address_permission_text || 'We use your location to personalize recommendations.';

  addressSection.append(addressLabel, addressPermission);
  buildAddressTypeahead(addressSection);
  block.appendChild(addressSection);

  // ── 4. Billing toggle ─────────────────────────────────────────────────────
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

  // ── 5. Tier heading ───────────────────────────────────────────────────────
  const tierHeading = document.createElement('div');
  tierHeading.className = 'nexus-tier-heading';
  tierHeading.innerHTML = `
    <h2>${config.tier_section_heading || 'Choose your plan'}</h2>
    <p>${config.tier_section_subheading || 'All plans include a 14-day free trial.'}</p>`;
  block.appendChild(tierHeading);

  // ── 6. Tier cards ─────────────────────────────────────────────────────────
  const tiersGrid = document.createElement('div');
  tiersGrid.className = 'nexus-tiers-grid';
  tiersGrid.setAttribute('id', 'nexus-plans');

  let selectedCard = null;
  const addonCbRefs = [];

  const tierCards = products.map((product) => {
    const card = buildTierCard(product, billing, config, (c) => {
      tiersGrid.querySelectorAll('.nexus-tier-card').forEach((x) => x.classList.remove('selected'));
      c.classList.add('selected');
      selectedCard = c;
      cart.update(selectedCard, addonCbRefs, billing);
      document.getElementById('nexus-addons')?.scrollIntoView({ behavior: 'smooth' });
    });

    // If a live price lookup is configured, fetch and replace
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

    return card;
  });

  tierCards.forEach((c) => tiersGrid.appendChild(c));
  block.appendChild(tiersGrid);

  // ── 7. Add-ons ────────────────────────────────────────────────────────────
  const addonsSection = document.createElement('section');
  addonsSection.className = 'nexus-addons-section';
  addonsSection.id = 'nexus-addons';

  const addonsHeading = document.createElement('h2');
  addonsHeading.textContent = config.addons_section_heading || 'Enhance your plan with add-ons';
  addonsSection.appendChild(addonsHeading);

  const addonsGrid = document.createElement('div');
  addonsGrid.className = 'nexus-addons-grid';

  addons.forEach((addon) => {
    const { label, cb, price } = buildAddonCard(addon, () => {
      cart.update(selectedCard, addonCbRefs, billing);
    });
    addonCbRefs.push(cb);
    // Store price ref for billing toggle
    cb._priceEl = price;
    addonsGrid.appendChild(label);
  });

  addonsSection.appendChild(addonsGrid);
  block.appendChild(addonsSection);

  // ── 8. Order summary ──────────────────────────────────────────────────────
  const summarySection = document.createElement('section');
  summarySection.className = 'nexus-summary-section';
  const summaryHeading = document.createElement('h2');
  summaryHeading.textContent = config.checkout_summary_heading || 'Your order summary';
  summarySection.appendChild(summaryHeading);

  const cart = buildCartSummary(summarySection, config);
  block.appendChild(summarySection);

  // ── 9. Trust badges ───────────────────────────────────────────────────────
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

  // ── 10. Footer legal ──────────────────────────────────────────────────────
  if (config.footer_legal) {
    const legal = document.createElement('p');
    legal.className = 'nexus-footer-legal';
    legal.textContent = config.footer_legal;
    block.appendChild(legal);
  }

  // ── 11. Billing toggle logic ──────────────────────────────────────────────
  [monthlyBtn, annualBtn].forEach((btn) => {
    btn.addEventListener('click', () => {
      billing = btn === annualBtn ? 'annual' : 'monthly';
      monthlyBtn.classList.toggle('active', billing === 'monthly');
      annualBtn.classList.toggle('active', billing === 'annual');
      monthlyBtn.setAttribute('aria-pressed', String(billing === 'monthly'));
      annualBtn.setAttribute('aria-pressed', String(billing === 'annual'));

      // Update all tier prices
      tiersGrid.querySelectorAll('.nexus-price-amount').forEach((el) => {
        el.textContent = el.dataset[billing];
      });

      // Update all addon prices
      addonCbRefs.forEach((cb) => {
        if (cb._priceEl) cb._priceEl.textContent = cb._priceEl.dataset[billing];
      });

      cart.update(selectedCard, addonCbRefs, billing);
    });
  });

  // ── 12. Address personalization ───────────────────────────────────────────
  document.addEventListener('nexus:address-confirmed', (e) => {
    const { city, state } = e.detail;
    tiersGrid.querySelectorAll('.nexus-tier-description').forEach((el) => {
      const tmpl = el.dataset.personalized;
      if (tmpl) el.textContent = tmpl.replace(/\{\{city\}\}/g, city).replace(/\{\{state\}\}/g, state);
    });
  });
}
