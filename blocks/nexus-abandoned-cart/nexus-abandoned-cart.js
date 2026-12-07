import { fetchSCDoc } from '../nexus-storefront/nexus-storefront.js';

export default async function decorate(block) {
  const [cart, starter, professional, enterprise, analytics, support, cdn, commerceSync] = await
  Promise.all([
    fetchSCDoc('/demo/data/cart-session-alex'),
    fetchSCDoc('/demo/data/product-starter'),
    fetchSCDoc('/demo/data/product-professional'),
    fetchSCDoc('/demo/data/product-enterprise'),
    fetchSCDoc('/demo/data/addon-analytics'),
    fetchSCDoc('/demo/data/addon-support'),
    fetchSCDoc('/demo/data/addon-cdn'),
    fetchSCDoc('/demo/data/addon-commerce-sync'),
  ]);

  const products = { starter, professional, enterprise };
  const product = products[cart.cart_tier] || professional;

  // Build addon price map from live SC data instead of hardcoded values
  const addonPrices = {
    [analytics.addon_name]: parseFloat(analytics.addon_price_monthly || 0),
    [support.addon_name]: parseFloat(support.addon_price_monthly || 0),
    [cdn.addon_name]: parseFloat(cdn.addon_price_monthly || 0),
    [commerceSync.addon_name]: parseFloat(commerceSync.addon_price_monthly || 0),
  };

  block.innerHTML = '';
  block.classList.add('nexus-abandoned-cart');

  // ── Cart snapshot ──────────────────────────────────────────────────────────
  const snapshot = document.createElement('section');
  snapshot.className = 'nexus-cart-snapshot';

  const idleBadge = document.createElement('div');
  idleBadge.className = 'nexus-idle-badge';
  idleBadge.textContent = '🛒 You left something behind';

  const snapshotIntro = document.createElement('p');
  snapshotIntro.textContent = 'We noticed you started building a Nexus setup but didn\'t complete your purchase. Your cart is saved and your personalised configuration is still intact.';

  const snapshotCard = document.createElement('div');
  snapshotCard.className = 'nexus-snapshot-card';

  const snapshotH3 = document.createElement('h3');
  snapshotH3.textContent = 'Your saved cart';

  const itemsList = document.createElement('ul');
  itemsList.className = 'nexus-snapshot-items';

  const tierLi = document.createElement('li');
  const tierBadge = document.createElement('span');
  tierBadge.className = `nexus-tier-badge ${cart.cart_tier}`;
  tierBadge.textContent = cart.cart_tier.charAt(0).toUpperCase() + cart.cart_tier.slice(1);
  const tierStrong = document.createElement('strong');
  tierStrong.textContent = cart.cart_product_name;
  const tierPrice = document.createElement('span');
  tierPrice.className = 'nexus-snapshot-price';
  tierPrice.textContent = `$${product.price_monthly}/mo`;
  tierLi.append(tierBadge, tierStrong, tierPrice);
  itemsList.appendChild(tierLi);

  (cart.cart_addons || '').split(',').filter(Boolean).forEach((a) => {
    const li = document.createElement('li');
    const badge = document.createElement('span');
    badge.className = 'nexus-addon-badge';
    badge.textContent = 'Add-on';
    li.append(badge, ` ${a.trim()}`);
    itemsList.appendChild(li);
  });

  const snapshotTotal = document.createElement('div');
  snapshotTotal.className = 'nexus-snapshot-total';
  snapshotTotal.innerHTML = `<span>Cart total</span><strong>${cart.cart_total}</strong>`;

  const snapshotAddress = document.createElement('div');
  snapshotAddress.className = 'nexus-snapshot-address';
  snapshotAddress.innerHTML = `<span>📍 Shipping to:</span>
    <span>${cart.cart_saved_address}, ${cart.cart_saved_city}, ${cart.cart_saved_state}</span>`;

  snapshotCard.append(snapshotH3, itemsList, snapshotTotal, snapshotAddress);
  snapshot.append(idleBadge, snapshotIntro, snapshotCard);
  block.appendChild(snapshot);

  // ── Recovery offer ─────────────────────────────────────────────────────────
  const offer = document.createElement('section');
  offer.className = 'nexus-recovery-offer';
  offer.id = 'recovery-offer';

  const discountPct = parseFloat(cart.recovery_discount);
  const discountMult = 1 - discountPct / 100;
  const baseMonthly = parseFloat(product.price_monthly);
  const addons = (cart.cart_addons || '').split(',').filter(Boolean);
  const addonTotal = addons.reduce((sum, a) => sum + (addonPrices[a.trim()] || 0), 0);
  const fullTotal = baseMonthly + addonTotal;
  const discTotal = (fullTotal * discountMult).toFixed(2);
  const savings = (fullTotal - parseFloat(discTotal)).toFixed(2);

  const discountBadge = document.createElement('div');
  discountBadge.className = 'nexus-discount-badge-large';
  discountBadge.textContent = `${cart.recovery_discount}% OFF`;

  const offerH2 = document.createElement('h2');
  offerH2.textContent = 'Your exclusive recovery offer';

  const offerBody = document.createElement('p');
  offerBody.textContent = cart.recovery_body;

  // Breakdown list
  const breakdownEl = document.createElement('div');
  breakdownEl.className = 'nexus-recovery-breakdown';
  const breakdownH3 = document.createElement('h3');
  breakdownH3.textContent = 'Your discounted total';
  const breakdownUl = document.createElement('ul');

  const baseDiscLi = document.createElement('li');
  baseDiscLi.innerHTML = `<span>${cart.cart_product_name}</span>
    <span><s>$${baseMonthly}/mo</s> → <strong>$${(baseMonthly * discountMult).toFixed(2)}/mo</strong></span>`;
  breakdownUl.appendChild(baseDiscLi);

  addons.forEach((a) => {
    const p = addonPrices[a.trim()] || 0;
    const li = document.createElement('li');
    li.innerHTML = `<span>${a.trim()}</span>
      <span><s>$${p}/mo</s> → <strong>$${(p * discountMult).toFixed(2)}/mo</strong></span>`;
    breakdownUl.appendChild(li);
  });

  const totalRow = document.createElement('div');
  totalRow.className = 'nexus-recovery-total';
  totalRow.innerHTML = `<span><strong>Your total (first ${discountPct}% period)</strong></span>
    <span><strong>$${discTotal}/mo</strong></span>`;

  const savingsRow = document.createElement('div');
  savingsRow.className = 'nexus-recovery-savings';
  savingsRow.innerHTML = `<span>💰 You save</span><strong>$${savings}/mo</strong>`;

  breakdownEl.append(breakdownH3, breakdownUl, totalRow, savingsRow);

  // Countdown
  const countdownWrap = document.createElement('div');
  countdownWrap.className = 'nexus-countdown';
  countdownWrap.setAttribute('aria-live', 'polite');
  const countdownDisplay = document.createElement('strong');
  countdownDisplay.id = 'nexus-countdown-display';
  countdownWrap.append('⏰ Offer expires in: ', countdownDisplay);

  const ctaLink = document.createElement('a');
  ctaLink.href = '/demo/store';
  ctaLink.className = 'nexus-recovery-cta';
  ctaLink.textContent = cart.recovery_cta_label;

  const ctaSecondary = document.createElement('a');
  ctaSecondary.href = '/demo/store';
  ctaSecondary.className = 'nexus-cta-secondary';
  ctaSecondary.textContent = 'Review my cart first';

  offer.append(discountBadge, offerH2, offerBody, breakdownEl, countdownWrap, ctaLink, ' ', ctaSecondary);
  block.appendChild(offer);

  // ── Features ───────────────────────────────────────────────────────────────
  const featuresSection = document.createElement('section');
  featuresSection.className = 'nexus-abandoned-features';
  const featH2 = document.createElement('h2');
  featH2.textContent = `What's included in ${product.product_name}`;
  const featUl = document.createElement('ul');
  featUl.className = 'nexus-features-grid';
  for (let i = 1; i <= 5; i += 1) {
    if (!product[`feature_${i}`]) break;
    const li = document.createElement('li');
    li.innerHTML = `<strong>✓ ${product[`feature_${i}`]}</strong>`;
    featUl.appendChild(li);
  }
  featuresSection.append(featH2, featUl);
  block.appendChild(featuresSection);

  // ── Social proof ───────────────────────────────────────────────────────────
  const proof = document.createElement('section');
  proof.className = 'nexus-social-proof';
  const statGrid = document.createElement('div');
  statGrid.className = 'nexus-stat-grid';
  [
    ['14,200+', 'businesses trust Nexus'],
    ['99.99%', 'uptime SLA'],
    ['$0', 'setup fees'],
    ['40+', 'countries supported'],
  ].forEach(([num, label]) => {
    const stat = document.createElement('div');
    stat.className = 'nexus-stat';
    stat.innerHTML = `<span class="nexus-stat-number">${num}</span>
      <span class="nexus-stat-label">${label}</span>`;
    statGrid.appendChild(stat);
  });
  proof.appendChild(statGrid);
  block.appendChild(proof);

  // ── Countdown ticker ───────────────────────────────────────────────────────
  const end = Date.now() + (23 * 3600 + 59 * 60 + 47) * 1000;
  (function tick() {
    const diff = Math.max(0, end - Date.now());
    const h = Math.floor(diff / 3_600_000);
    const m = Math.floor((diff % 3_600_000) / 60_000);
    const s = Math.floor((diff % 60_000) / 1_000);
    countdownDisplay.textContent = [h, m, s]
      .map((n) => String(n).padStart(2, '0'))
      .join(':');
    if (diff > 0) requestAnimationFrame(tick);
    else countdownDisplay.textContent = 'EXPIRED';
  }());
}
