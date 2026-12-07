import { fetchSCDoc } from '../nexus-storefront/nexus-storefront.js';

const BUNDLES = [
  {
    id: 'growth',
    name: 'Nexus Growth Stack',
    subtitle: 'Multi-channel ready · Commerce sync included',
    tier: 'professional',
    addonKeys: ['addon-analytics', 'addon-commerce-sync'],
    signal: 'multi-channel catalog features',
    recommended: true,
  },
  {
    id: 'launch',
    name: 'Launch Stack',
    subtitle: 'Perfect for getting started fast',
    tier: 'starter',
    addonKeys: ['addon-support'],
    recommended: false,
  },
  {
    id: 'speed',
    name: 'Speed Stack',
    subtitle: 'For high-traffic storefronts',
    tier: 'professional',
    addonKeys: ['addon-cdn'],
    recommended: false,
  },
  {
    id: 'enterprise-complete',
    name: 'Enterprise Complete',
    subtitle: 'Everything, fully loaded',
    tier: 'enterprise',
    addonKeys: ['addon-commerce-sync', 'addon-cdn'],
    recommended: false,
  },
];

// Defined before decorate to satisfy no-use-before-define
function buildBundleCard(bundle, productMap, addonMap, large) {
  const product = productMap[bundle.tier];
  const addons = bundle.addonKeys.map((k) => addonMap[k]).filter(Boolean);

  const baseMonthly = parseFloat(product?.price_monthly || 0);
  const baseAnnual = parseFloat(product?.price_annual || 0);
  const addonMonthly = addons.reduce((s, a) => s + parseFloat(a.addon_price_monthly || 0), 0);
  const addonAnnual = addons.reduce((s, a) => s + parseFloat(a.addon_price_annual || 0), 0);
  const totalMonthly = baseMonthly + addonMonthly;
  const totalAnnual = baseAnnual + addonAnnual;

  const card = document.createElement('div');
  card.className = `nexus-bundle-card${large ? ' large' : ''}`;

  const header = document.createElement('div');
  header.className = 'nexus-bundle-header';
  const bundleLabel = document.createElement('span');
  bundleLabel.className = 'nexus-bundle-label';
  bundleLabel.textContent = 'Bundle';
  const bundleH3 = document.createElement('h3');
  bundleH3.textContent = bundle.name;
  const bundleSub = document.createElement('p');
  bundleSub.textContent = bundle.subtitle;
  header.append(bundleLabel, bundleH3, bundleSub);
  card.appendChild(header);

  const items = document.createElement('ul');
  items.className = 'nexus-bundle-items';

  const tierLi = document.createElement('li');
  const tierBadge = document.createElement('span');
  tierBadge.className = `nexus-tier-badge ${bundle.tier}`;
  tierBadge.textContent = bundle.tier.charAt(0).toUpperCase() + bundle.tier.slice(1);
  const tierStrong = document.createElement('strong');
  tierStrong.textContent = product?.product_name || bundle.tier;
  const tierPrice = document.createElement('span');
  tierPrice.className = 'nexus-bundle-item-price';
  tierPrice.textContent = `$${baseMonthly}/mo`;
  tierLi.append(tierBadge, tierStrong, tierPrice);
  items.appendChild(tierLi);

  addons.forEach((a) => {
    const li = document.createElement('li');
    const addonBadge = document.createElement('span');
    addonBadge.className = 'nexus-addon-badge';
    addonBadge.textContent = `${a.addon_icon} Add-on`;
    const addonStrong = document.createElement('strong');
    addonStrong.textContent = a.addon_name;
    const addonPrice = document.createElement('span');
    addonPrice.className = 'nexus-bundle-item-price';
    addonPrice.textContent = `$${a.addon_price_monthly}/mo`;
    li.append(addonBadge, addonStrong, addonPrice);
    items.appendChild(li);
  });

  card.appendChild(items);

  const footer = document.createElement('div');
  footer.className = 'nexus-bundle-footer';
  const totalWrap = document.createElement('div');
  totalWrap.className = 'nexus-bundle-total';
  const totalStrong = document.createElement('strong');
  totalStrong.textContent = `$${totalMonthly}/mo`;
  const totalSmall = document.createElement('small');
  totalSmall.textContent = `or $${totalAnnual}/mo billed annually`;
  totalWrap.append(totalStrong, totalSmall);
  const ctaLink = document.createElement('a');
  ctaLink.href = '/demo/store';
  ctaLink.className = 'nexus-bundle-cta';
  ctaLink.textContent = 'Add to cart →';
  footer.append(totalWrap, ctaLink);
  card.appendChild(footer);

  return card;
}

export default async function decorate(block) {
  const [
    starter, professional, enterprise,
    analytics, support, cdn, commerceSync,
  ] = await Promise.all([
    fetchSCDoc('/demo/data/product-starter'),
    fetchSCDoc('/demo/data/product-professional'),
    fetchSCDoc('/demo/data/product-enterprise'),
    fetchSCDoc('/demo/data/addon-analytics'),
    fetchSCDoc('/demo/data/addon-support'),
    fetchSCDoc('/demo/data/addon-cdn'),
    fetchSCDoc('/demo/data/addon-commerce-sync'),
  ]);

  const productMap = { starter, professional, enterprise };
  const addonMap = {
    'addon-analytics': analytics,
    'addon-support': support,
    'addon-cdn': cdn,
    'addon-commerce-sync': commerceSync,
  };

  block.innerHTML = '';
  block.classList.add('nexus-bundle');

  // ── Browsing signals bar ───────────────────────────────────────────────────
  const signals = document.createElement('section');
  signals.className = 'nexus-signals-bar';
  const signalsH2 = document.createElement('h2');
  signalsH2.textContent = 'Your browsing signals';
  const signalsIntro = document.createElement('p');
  signalsIntro.textContent = 'This experience is built from simulated browsing data.'
    + ' In production, these signals come from your CDP or analytics platform.';
  const signalsGrid = document.createElement('div');
  signalsGrid.className = 'nexus-signals-grid';
  [
    '📦 Viewed: Multi-channel sync',
    '📊 Viewed: Analytics dashboards',
    '🗺️ Location: Austin, TX (simulated)',
    '⏱️ Time on site: 4m 32s',
    '🔍 Searched: "unlimited SKUs"',
    '🛒 Cart: Professional tier',
  ].forEach((text) => {
    const pill = document.createElement('span');
    pill.className = 'nexus-signal-pill';
    pill.textContent = text;
    signalsGrid.appendChild(pill);
  });
  const signalsNote = document.createElement('p');
  const signalsSmall = document.createElement('small');
  signalsSmall.textContent = '🔌 Connect Adobe Analytics, Adobe Real-Time CDP,'
    + ' or any behavioral signal source to make these live.';
  signalsNote.appendChild(signalsSmall);
  signals.append(signalsH2, signalsIntro, signalsGrid, signalsNote);
  block.appendChild(signals);

  // ── Recommended bundle ─────────────────────────────────────────────────────
  const recBundle = BUNDLES.find((b) => b.recommended);
  const recSection = document.createElement('section');
  recSection.id = 'bundle-offer';
  recSection.className = 'nexus-bundle-recommended';
  const recH2 = document.createElement('h2');
  recH2.textContent = 'Your recommended bundle';
  const recSub = document.createElement('p');
  recSub.textContent = `Based on your interest in ${recBundle.signal},`
    + ' here\'s the stack that Austin-based teams with similar profiles are using.';
  recSection.append(recH2, recSub, buildBundleCard(recBundle, productMap, addonMap, true));
  block.appendChild(recSection);

  // ── Alternate bundles ──────────────────────────────────────────────────────
  const altSection = document.createElement('section');
  altSection.className = 'nexus-bundle-alternates';
  const altH2 = document.createElement('h2');
  altH2.textContent = 'Other bundles you might like';
  altSection.appendChild(altH2);
  const altGrid = document.createElement('div');
  altGrid.className = 'nexus-bundle-alt-grid';
  BUNDLES
    .filter((b) => !b.recommended)
    .forEach((bundle) => altGrid.appendChild(buildBundleCard(bundle, productMap, addonMap, false)));
  altSection.appendChild(altGrid);
  block.appendChild(altSection);

  // ── Integration note ───────────────────────────────────────────────────────
  const note = document.createElement('section');
  note.className = 'nexus-integration-note';
  const noteH3 = document.createElement('h3');
  noteH3.textContent = '🔌 How this connects to your commerce stack';
  const noteUl = document.createElement('ul');
  [
    '<strong>Adobe Commerce Optimizer:</strong> map <code>commerce_product_id</code>'
      + ' values to ACO SKUs for real-time pricing',
    '<strong>Shopify / Salesforce / SAP:</strong> use the Commerce Sync addon IDs'
      + ' as the integration anchor',
    '<strong>Custom price API:</strong> set <code>price_lookup_enabled = true</code>'
      + ' in <a href="/demo/data/storefront-config">storefront-config SC doc</a>'
      + ' and configure <code>commerce_api_endpoint</code>',
    '<strong>Bundle definitions are authorable:</strong> add new bundles as rows in a'
      + ' future <code>bundle-catalog</code> SC schema — no code changes needed',
  ].forEach((html) => {
    const li = document.createElement('li');
    li.innerHTML = html;
    noteUl.appendChild(li);
  });
  note.append(noteH3, noteUl);
  block.appendChild(note);
}
