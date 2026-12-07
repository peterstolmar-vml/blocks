import { fetchSCDoc } from '../nexus-storefront/nexus-storefront.js';

export default async function decorate(block) {
  const [email, cart, professional] = await Promise.all([
    fetchSCDoc('/demo/data/email-abandoned-cart'),
    fetchSCDoc('/demo/data/cart-session-alex'),
    fetchSCDoc('/demo/data/product-professional'),
  ]);

  function resolve(tmpl) {
    return (tmpl || '')
      .replace(/\{\{first_name\}\}/g, cart.customer_first_name || 'Alex')
      .replace(/\{\{city\}\}/g, cart.cart_saved_city || 'Austin')
      .replace(/\{\{state\}\}/g, cart.cart_saved_state || 'TX')
      .replace(/\{\{tier\}\}/g, cart.cart_tier || 'Professional');
  }

  block.innerHTML = '';
  block.classList.add('nexus-email-preview');

  // ── Email chrome ───────────────────────────────────────────────────────────
  const chrome = document.createElement('div');
  chrome.className = 'nexus-email-chrome';
  const chromeBar = document.createElement('div');
  chromeBar.className = 'nexus-chrome-bar';
  const chromeLabel = document.createElement('span');
  chromeLabel.className = 'nexus-chrome-label';
  chromeLabel.textContent = '📧 Email Preview';
  const chromeDl = document.createElement('dl');
  [
    ['Subject', resolve(email.email_subject)],
    ['To', cart.customer_email],
    ['Preheader', resolve(email.preheader_text)],
  ].forEach(([term, detail]) => {
    const dt = document.createElement('dt');
    dt.textContent = term;
    const dd = document.createElement('dd');
    dd.textContent = detail;
    chromeDl.append(dt, dd);
  });
  chromeBar.append(chromeLabel, chromeDl);
  chrome.appendChild(chromeBar);
  block.appendChild(chrome);

  // ── Email body ─────────────────────────────────────────────────────────────
  const body = document.createElement('div');
  body.className = 'nexus-email-body';

  // Brand
  const brand = document.createElement('div');
  brand.className = 'nexus-email-brand';
  brand.textContent = '✦ NEXUS';
  body.appendChild(brand);

  // Greeting
  const greeting = document.createElement('p');
  greeting.className = 'nexus-email-greeting';
  greeting.textContent = resolve(email.greeting_template);
  body.appendChild(greeting);

  // Hero
  const hero = document.createElement('div');
  hero.className = 'nexus-email-hero';
  const heroH1 = document.createElement('h1');
  heroH1.textContent = resolve(email.hero_headline);
  const heroP = document.createElement('p');
  heroP.textContent = resolve(email.hero_body);
  hero.append(heroH1, heroP);
  body.appendChild(hero);

  // Discount badge
  const discBadge = document.createElement('div');
  discBadge.className = 'nexus-email-discount-badge';
  discBadge.textContent = resolve(email.discount_badge_text);
  body.appendChild(discBadge);

  // Personalization block
  const personBlock = document.createElement('div');
  personBlock.className = 'nexus-email-personalization';
  const personP = document.createElement('p');
  personP.textContent = `🗺️ ${resolve(email.personalization_note)}`;
  personBlock.appendChild(personP);
  body.appendChild(personBlock);

  // Product highlight
  const highlight = document.createElement('div');
  highlight.className = 'nexus-email-product-highlight';
  const highlightH2 = document.createElement('h2');
  highlightH2.textContent = email.product_highlight_heading;
  const highlightP = document.createElement('p');
  highlightP.textContent = resolve(email.product_highlight_body);
  highlight.append(highlightH2, highlightP);

  // Cart items — built with DOM, no inline reduce
  const cartItems = document.createElement('div');
  cartItems.className = 'nexus-email-cart-items';

  const mainRow = document.createElement('div');
  mainRow.className = 'nexus-email-cart-row';
  const mainStrong = document.createElement('strong');
  mainStrong.textContent = cart.cart_product_name;
  const mainFeats = document.createElement('span');
  mainFeats.textContent = [
    professional.feature_1,
    professional.feature_2,
    professional.feature_5,
  ].filter(Boolean).join(' · ');
  mainRow.append(mainStrong, mainFeats);
  cartItems.appendChild(mainRow);

  (cart.cart_addons || '').split(',').filter(Boolean).forEach((addon) => {
    const row = document.createElement('div');
    row.className = 'nexus-email-cart-row';
    const strong = document.createElement('strong');
    strong.textContent = addon.trim();
    row.appendChild(strong);
    cartItems.appendChild(row);
  });

  highlight.appendChild(cartItems);
  body.appendChild(highlight);

  // CTAs
  const ctaBlock = document.createElement('div');
  ctaBlock.className = 'nexus-email-cta-block';
  const primaryCta = document.createElement('a');
  primaryCta.href = email.cta_primary_url || '/demo/abandoned-cart';
  primaryCta.className = 'nexus-email-cta-primary';
  primaryCta.textContent = email.cta_primary_label;
  const secondaryCta = document.createElement('a');
  secondaryCta.href = '/demo/store';
  secondaryCta.className = 'nexus-email-cta-secondary';
  secondaryCta.textContent = email.cta_secondary_label;
  ctaBlock.append(primaryCta, secondaryCta);
  body.appendChild(ctaBlock);

  // Social proof
  const proofSection = document.createElement('div');
  proofSection.className = 'nexus-email-social-proof';
  const statEl = document.createElement('div');
  statEl.className = 'nexus-email-stat';
  const statNum = document.createElement('span');
  statNum.className = 'nexus-email-stat-num';
  statNum.textContent = email.social_proof_stat;
  const statLabel = document.createElement('span');
  statLabel.className = 'nexus-email-stat-label';
  statLabel.textContent = email.social_proof_label;
  statEl.append(statNum, statLabel);
  proofSection.appendChild(statEl);
  body.appendChild(proofSection);

  // Footer
  const footer = document.createElement('div');
  footer.className = 'nexus-email-footer';
  const footerP1 = document.createElement('p');
  footerP1.textContent = resolve(email.footer_unsubscribe_text);
  const footerP2 = document.createElement('p');
  const footerSmall = document.createElement('small');
  footerSmall.textContent = resolve(email.footer_legal);
  footerP2.appendChild(footerSmall);
  footer.append(footerP1, footerP2);
  body.appendChild(footer);

  block.appendChild(body);
}
