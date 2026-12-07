import { fetchSCDoc, buildAddressTypeahead } from '../nexus-storefront/nexus-storefront.js';

// Re-export shared utilities from the storefront block so you only maintain
// address data and the SC fetcher in one place. If you prefer no shared
// import, copy fetchSCDoc and ADDRESS_FALLBACK directly into this file.

export default async function decorate(block) {
  const [starter, professional, enterprise] = await Promise.all([
    fetchSCDoc('/demo/data/product-starter'),
    fetchSCDoc('/demo/data/product-professional'),
    fetchSCDoc('/demo/data/product-enterprise'),
  ]);
  const products = [starter, professional, enterprise];

  block.innerHTML = '';
  block.classList.add('nexus-personalized');

  // ── Location gate ────────────────────────────────────────────────────────
  const gate = document.createElement('section');
  gate.className = 'nexus-location-gate';
  gate.innerHTML = `
    <h2>Personalize your experience</h2>
    <p>Nexus uses your location (with permission) to show you:</p>
    <ul>
      <li>🗺️ Local pricing and applicable taxes</li>
      <li>📋 Regional compliance features pre-activated</li>
      <li>🏪 Market-specific product descriptions</li>
      <li>📦 Shipping and fulfillment options for your area</li>
    </ul>`;

  const allowBtn = document.createElement('button');
  allowBtn.className = 'nexus-allow-location';
  allowBtn.textContent = 'Allow location access';
  allowBtn.setAttribute('aria-label', 'Allow location access for personalized experience');

  const enterBtn = document.createElement('button');
  enterBtn.className = 'nexus-enter-address';
  enterBtn.textContent = 'Enter address manually';
  enterBtn.setAttribute('aria-label', 'Enter address manually');

  const btnRow = document.createElement('p');
  btnRow.append(allowBtn, ' ', enterBtn);
  gate.appendChild(btnRow);

  const manualWrap = document.createElement('div');
  manualWrap.className = 'nexus-manual-address-wrap';
  manualWrap.hidden = true;
  gate.appendChild(manualWrap);

  const locationStatus = document.createElement('p');
  locationStatus.className = 'nexus-location-status';
  locationStatus.setAttribute('aria-live', 'polite');
  gate.appendChild(locationStatus);

  block.appendChild(gate);

  // ── Personalization apply ────────────────────────────────────────────────
  function applyPersonalization(city, state) {
    locationStatus.textContent = `✅ Showing results for ${city}, ${state}.`;
    locationStatus.className = 'nexus-location-status confirmed';

    block.querySelectorAll('.nexus-tier-description').forEach((el) => {
      const tmpl = el.dataset.personalized;
      if (tmpl) el.textContent = tmpl.replace(/\{\{city\}\}/g, city).replace(/\{\{state\}\}/g, state);
    });

    const badge = document.getElementById('nexus-rec-badge');
    if (badge) badge.textContent = `★ Recommended for ${city}, ${state}`;

    const sub = document.getElementById('nexus-rec-subhead');
    if (sub) sub.textContent = `Plans below are pre-configured for ${city}, ${state}. Pricing, shipping, and compliance settings are automatically applied.`;

    window.nexusLocation = { city, state };
  }

  // ── Address typeahead (manual path) ─────────────────────────────────────
  buildAddressTypeahead(manualWrap);

  // ── Personalized tier cards ──────────────────────────────────────────────
  const productsSection = document.createElement('section');
  productsSection.id = 'personalized-products';
  productsSection.className = 'nexus-personalized-products';

  const h2 = document.createElement('h2');
  h2.textContent = 'Recommended for your market';

  const subhead = document.createElement('p');
  subhead.id = 'nexus-rec-subhead';
  subhead.textContent = 'Plans below are pre-configured for your location. Grant access or enter your address above to personalize.';

  productsSection.append(h2, subhead);

  const grid = document.createElement('div');
  grid.className = 'nexus-tiers-grid';

  products.forEach((p) => {
    const card = document.createElement('div');
    card.className = `nexus-tier-card${p.is_recommended === 'true' ? ' recommended' : ''}`;

    if (p.is_recommended === 'true') {
      const badge = document.createElement('span');
      badge.className = 'nexus-recommended-badge';
      badge.id = 'nexus-rec-badge';
      badge.textContent = '★ Recommended for your market';
      card.appendChild(badge);
    }

    card.innerHTML += `
      <h3>${p.product_name}</h3>
      <p class="nexus-tier-tagline">${p.tagline}</p>
      <div class="nexus-tier-price">
        <span class="nexus-price-amount">$${p.price_monthly}</span>
        <span class="nexus-price-period">/mo</span>
      </div>
      <p class="nexus-tier-description"
         data-default="${p.description_default}"
         data-personalized="${p.description_personalized}">
        ${p.description_default}
      </p>
      <ul class="nexus-tier-features">
        ${[1, 2, 3, 4, 5].map((i) => (p[`feature_${i}`] ? `<li>✓ ${p[`feature_${i}`]}</li>` : '')).join('')}
      </ul>
      <a href="/demo/store" class="nexus-tier-cta-link">${p.cta_label} →</a>`;

    grid.appendChild(card);
  });

  productsSection.appendChild(grid);
  block.appendChild(productsSection);

  // ── Browsing signal teaser ───────────────────────────────────────────────
  const signalTeaser = document.createElement('div');
  signalTeaser.className = 'nexus-browsing-teaser';
  signalTeaser.innerHTML = `
    <h2>Based on what you've explored</h2>
    <p>We noticed you've been looking at high-volume catalog features. Nexus Professional's unlimited SKU support and A/B testing engine were built for exactly this.
      <a href="/demo/bundle">See your personalized bundle →</a></p>
    <p><small>🔌 In production, this section reads Adobe Analytics or any behavior signal (page views, search queries, cart events) and passes them to your commerce engine to surface the right product.</small></p>`;
  block.appendChild(signalTeaser);

  // ── GPS allow handler ────────────────────────────────────────────────────
  allowBtn.addEventListener('click', () => {
    if (!navigator.geolocation) {
      locationStatus.textContent = 'Geolocation not supported — please enter your address.';
      return;
    }
    locationStatus.textContent = '⏳ Requesting location…';
    navigator.geolocation.getCurrentPosition(
      () => {
        // Production: reverse-geocode coords with Google Maps / Adobe Commerce API
        // Demo: plausible default
        applyPersonalization('San Francisco', 'CA', 'gps');
      },
      () => {
        locationStatus.textContent = '⚠️ Location access denied — enter your address below.';
        manualWrap.hidden = false;
      },
    );
  });

  enterBtn.addEventListener('click', () => {
    manualWrap.hidden = false;
    manualWrap.querySelector('input')?.focus();
  });

  document.addEventListener('nexus:address-confirmed', (e) => {
    applyPersonalization(e.detail.city, e.detail.state);
  });
}
