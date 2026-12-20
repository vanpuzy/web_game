// Jabfish.io store: get ★ (real money), premium (no ads, VIP, season pass), cosmetics, season pass track.
// Everything except star packs is paid with ★; the server checks and applies every purchase.
import {
  STAR_PACKS, PREMIUM_PRICE, VIP_DAYS, VIP_STAR_BONUS, COSMETICS, COS, COS_SLOT_NAME, SEASON_TIERS, SEASON_XP_PER_TIER,
  seasonReward, sanitizeName,
} from './shared.js';
import { nameColor } from './cosmetics.js';
import { onCG } from './crazygames.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = n => Math.round(n).toLocaleString('en-US');
const SLOTS = ['hat', 'trail', 'spear', 'kill', 'name', 'emote'];
const SRC_LABEL = { vip: '👑 VIP gift', pass: '🏆 Season pass', starter: '🎁 Starter pack' };
const ERR = {
  'not-enough-stars': 'Not enough ★. Get more in the ★ Stars tab or keep playing!', owned: 'You already own this.',
  'not-for-sale': 'This item is not sold for ★.', 'not-owned': 'Buy it first.', locked: 'Reach that tier first.',
  'need-pass': 'Unlock the premium pass first.', claimed: 'Already claimed.', nothing: 'Nothing to claim.',
  'payments-off': 'Buying ★ with money is not switched on for this server yet.', once: 'The starter pack can only be bought once.',
  provider: 'The payment page could not be opened. Please try again.', 'no-origin': 'Payment setup error (PUBLIC_URL).',
};

export class Store {
  constructor(game) {
    this.g = game; this.tab = 'style'; this.slot = 'hat'; this.tryId = null; this.raf = 0;
    const el = this.el = document.createElement('div');
    el.id = 'store'; el.className = 'overlay hidden';
    el.innerHTML = `<div class="panel stp">
      <button class="stx" data-close="1" aria-label="Close">✕</button>
      <div class="sth"><b>🛒 Store</b> <span id="stBal"></span></div>
      <div class="sttabs">
        <button data-tab="style">🎨 Style</button><button data-tab="season">🏆 Season</button>
        <button data-tab="premium">👑 Premium</button><button data-tab="stars">★ Get stars</button>
      </div>
      <div id="stBody"></div>
      <div id="stMsg"></div>
    </div>`;
    document.body.appendChild(el);
    el.addEventListener('click', e => this.onClick(e));
    el.addEventListener('pointerdown', e => { if (e.target === el) this.close(); });
  }
  get p() { return this.g.prof; }
  isOpen() { return !this.el.classList.contains('hidden'); }
  open(tab) {
    if (tab) this.tab = tab;
    this.el.classList.remove('hidden'); this.msg('');
    this.render();
  }
  close() { this.el.classList.add('hidden'); cancelAnimationFrame(this.raf); this.raf = 0; this.tryId = null; }
  msg(t, good) { const m = this.el.querySelector('#stMsg'); m.textContent = t || ''; m.className = good ? 'good' : 'bad'; }
  onResult(m) {
    if (m.ok) {
      this.g.sfx('evolve');
      this.msg(m.op === 'buy' ? 'Unlocked! 🎉' : m.op === 'equip' ? 'Equipped ✔' : 'Claimed! 🎉', true);
    } else { this.g.sfx('deny'); this.msg(ERR[m.err] || 'Something went wrong.'); }
  }
  onCheckout(m) {
    if (m.url) { this.msg('Opening the secure payment page…', true); location.href = m.url; }
    else { this.g.sfx('deny'); this.msg(ERR[m.err] || 'Payment could not start.'); }
  }
  send(o) { this.g.sendJSON(o); }

  onClick(e) {
    const b = e.target.closest('[data-close],[data-tab],[data-pack],[data-buy],[data-slot],[data-item],[data-equip],[data-unequip],[data-claimvip],[data-tier]');
    if (!b) return;
    const d = b.dataset;
    if (d.close) return this.close();
    if (d.tab) { this.tab = d.tab; this.msg(''); return this.render(); }
    if (d.slot) { this.slot = d.slot; this.tryId = null; return this.render(); }
    if (d.item) { this.tryId = d.item; this.g.sfx('click'); return this.render(); }
    if (d.pack) { this.msg('…'); return this.send({ t: 'checkout', pack: d.pack }); }
    if (d.buy) {
      const price = d.buy.startsWith('cos:') ? COS[d.buy.slice(4)].price : PREMIUM_PRICE[d.buy];
      if (!this.p || this.p.stars < price) { this.g.sfx('deny'); this.msg(`You need ${fmt(price)} ★ (you have ${fmt(this.p ? this.p.stars : 0)} ★).`); return; }
      return this.send({ t: 'store', op: 'buy', item: d.buy });
    }
    if (d.equip) return this.send({ t: 'store', op: 'equip', slot: COS[d.equip].slot, id: d.equip });
    if (d.unequip) return this.send({ t: 'store', op: 'equip', slot: d.unequip, id: '' });
    if (d.claimvip) return this.send({ t: 'store', op: 'claimVip' });
    if (d.tier) return this.send({ t: 'store', op: 'claimPass', tier: +d.tier, prem: d.prem === '1' });
  }

  render() {
    if (!this.isOpen()) return;
    const p = this.p;
    const vip = p && p.vipUntil > Date.now();
    this.el.querySelector('#stBal').innerHTML = p ? `★ <b>${fmt(p.stars)}</b>${vip ? ' <span class="vipb">VIP</span>' : ''}` : '';
    this.el.querySelectorAll('.sttabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === this.tab));
    const body = this.el.querySelector('#stBody');
    if (!p) { body.innerHTML = '<p>Connecting…</p>'; return; }
    body.innerHTML = this.tab === 'stars' ? this.starsTab(p) : this.tab === 'premium' ? this.premiumTab(p, vip) : this.tab === 'season' ? this.seasonTab(p) : this.styleTab(p);
    cancelAnimationFrame(this.raf); this.raf = 0;
    if (this.tab === 'style') this.previewLoop();
  }

  starsTab(p) {
    // CrazyGames: payments outside CrazyGames' own (Xsolla, invite-only) aren't allowed, so no star packs there
    if (onCG) return `<p class="stnote">Stars ★ buy everything in the game: fish, styles, VIP and the season pass.</p>
      <p class="stnote">Earn ★ every game you play, with the 🎁 daily reward, and by watching an ad on the score screen to double a game's ★.</p>`;
    const packs = STAR_PACKS.filter(k => !(k.once && p.starter));
    // inside the iOS / Android app, money purchases must go through App Store / Google Play billing (not wired yet)
    const inApp = !!window.SPEARFISH_SERVER, off = !p.pay || inApp;
    return `<p class="stnote">Stars ★ buy everything in the game: fish, styles, VIP and the season pass. 1 USD ≈ 1,000 ★.</p>
      ${inApp ? '<p class="stwarn">Buying ★ inside the app is coming soon. You can still earn ★ by playing.</p>' : off ? '<p class="stwarn">Payments are not switched on for this server yet.</p>' : ''}
      ${p.pay === 'test' ? '<p class="stwarn">TEST MODE: no real money is charged.</p>' : ''}
      <div class="packs">${packs.map(k => `
        <div class="pack${k.once ? ' starter' : ''}">
          ${k.once ? '<div class="tag">ONE TIME · BEST VALUE</div>' : k.bonus ? `<div class="tag">+${k.bonus}% BONUS</div>` : ''}
          <div class="pk-name">${esc(k.name)}</div>
          <div class="pk-st">★ ${fmt(k.stars)}</div>
          ${k.note ? `<div class="pk-note">${esc(k.note)}</div>` : ''}
          <button class="lbtn buyb" data-pack="${k.id}" ${off ? 'disabled' : ''}>$${k.usd.toFixed(2)}</button>
        </div>`).join('')}</div>
      <p class="stfine">Secure card payment (Visa, Mastercard…). Stars are added to your account as soon as the payment is confirmed. Log in with Facebook to keep them on every device.</p>`;
  }

  premiumTab(p, vip) {
    const until = vip ? new Date(p.vipUntil).toLocaleDateString() : '';
    const gift = p.vipGift && COS[p.vipGift];
    // "Remove ads" is only sold while the server shows ads (p.ads); before that it would be paying for nothing
    return `<div class="prem">
      ${p.ads ? `<div class="pcard"><div class="pc-i">🚫</div><div class="pc-t"><b>Remove ads</b><br><small>No ads between games, forever.</small></div>
        ${p.noAds ? '<span class="own">✔ Active</span>' : `<button class="lbtn buyb" data-buy="noAds">★ ${fmt(PREMIUM_PRICE.noAds)}</button>`}</div>` : ''}
      <div class="pcard vip"><div class="pc-i">👑</div><div class="pc-t"><b>VIP · ${VIP_DAYS} days</b><br>
        <small>${p.ads ? 'No ads · ' : ''}+${VIP_STAR_BONUS * 100}% ★ every game · a VIP-only item every month · VIP badge</small>
        ${vip ? `<br><small class="good">Active until ${esc(until)}</small>` : ''}</div>
        <button class="lbtn buyb" data-buy="vip">${vip ? 'Extend' : 'Get'} · ★ ${fmt(PREMIUM_PRICE.vip)}</button></div>
      ${gift ? `<div class="pcard gift"><div class="pc-i">${gift.icon}</div><div class="pc-t"><b>This month's VIP gift</b><br><small>${esc(gift.name)}</small></div>
        <button class="lbtn buyb" data-claimvip="1">Claim</button></div>` : ''}
      <div class="pcard"><div class="pc-i">🏆</div><div class="pc-t"><b>Season pass · premium track</b><br><small>3 exclusive items + ★ rewards this season</small></div>
        ${p.season.prem ? '<span class="own">✔ Unlocked</span>' : `<button class="lbtn buyb" data-buy="pass">★ ${fmt(PREMIUM_PRICE.pass)}</button>`}</div>
      ${!p.starter ? `<div class="pcard starter"><div class="pc-i">🎁</div><div class="pc-t"><b>Starter pack · $1.99</b><br><small>5,000 ★ + Captain hat + 3 days VIP · one time only</small></div>
        <button class="lbtn buyb" data-tab="stars">See</button></div>` : ''}
    </div>`;
  }

  seasonTab(p) {
    const s = p.season, days = Math.max(0, Math.ceil((s.ends - Date.now()) / 86400000));
    const inTier = s.tier >= SEASON_TIERS ? SEASON_XP_PER_TIER : s.xp - s.tier * SEASON_XP_PER_TIER;
    const cell = (tier, prem) => {
      const r = seasonReward(s.m, tier, prem);
      if (!r) return '<div class="sc empty"></div>';
      const label = r.cos ? `${COS[r.cos].icon}<small>${esc(COS[r.cos].name)}</small>` : `★<small>${fmt(r.stars)}</small>`;
      const got = (prem ? s.cp : s.cf).includes(tier), open = s.tier >= tier, canPrem = !prem || s.prem;
      const state = got ? 'got' : !open ? 'lock' : !canPrem ? 'need' : 'ready';
      return `<div class="sc ${state}${r.cos ? ' item' : ''}" ${state === 'ready' ? `data-tier="${tier}" data-prem="${prem ? 1 : 0}"` : ''}>${label}${state === 'got' ? '<i>✔</i>' : state === 'ready' ? '<i>Claim</i>' : state === 'lock' || state === 'need' ? '<i>🔒</i>' : ''}</div>`;
    };
    let cols = '';
    for (let t = 1; t <= SEASON_TIERS; t++) cols += `<div class="scol${s.tier >= t ? ' done' : ''}"><div class="sn">${t}</div>${cell(t, false)}${cell(t, true)}</div>`;
    return `<div class="sshead"><b>Season ${s.n}</b> · ends in ${days} day${days === 1 ? '' : 's'} · tier <b>${s.tier}</b>/${SEASON_TIERS}
        <div class="sxp"><div style="width:${(inTier / SEASON_XP_PER_TIER * 100).toFixed(1)}%"></div></div>
        <small>Every ★ you earn by playing = 1 season XP · ${SEASON_XP_PER_TIER} XP per tier</small></div>
      ${s.prem ? '' : `<div class="passbuy"><span>Unlock the premium track: exclusive items + more ★</span><button class="lbtn buyb" data-buy="pass">★ ${fmt(PREMIUM_PRICE.pass)}</button></div>`}
      <div class="strack"><div class="slabels"><div class="sn">&nbsp;</div><div class="sl">Free</div><div class="sl prem">Premium</div></div><div class="scols">${cols}</div></div>`;
  }

  styleTab(p) {
    const owned = new Set(p.cos), load = p.load || {};
    const items = COSMETICS.filter(c => c.slot === this.slot);
    const sel = this.tryId && COS[this.tryId];
    let action = '';
    if (sel) {
      if (owned.has(sel.id)) {
        if (sel.slot === 'emote') action = '<span class="own">✔ Owned · press its number key (1–9) in game</span>';
        else action = load[sel.slot] === sel.id ? `<button class="lbtn ghost" data-unequip="${sel.slot}">Take off</button>` : `<button class="lbtn buyb" data-equip="${sel.id}">Equip</button>`;
      } else if (sel.src) action = `<span class="src">${SRC_LABEL[sel.src]}</span>`;
      else action = `<button class="lbtn buyb" data-buy="cos:${sel.id}">Buy · ★ ${fmt(sel.price)}</button>`;
    }
    return `<div class="sty">
      <div class="stprev"><canvas id="stPrev"></canvas>
        <div class="stsel">${sel ? `<b>${sel.icon} ${esc(sel.name)}</b>${sel.slot === 'trail' ? '<small>Shows while you boost</small>' : sel.slot === 'kill' ? '<small>Plays where your victim explodes</small>' : ''}` : '<small>Tap an item to try it on</small>'}</div>
        <div class="stact">${action}</div></div>
      <div class="stright"><div class="stslots">${SLOTS.map(s => `<button data-slot="${s}" class="${s === this.slot ? 'on' : ''}">${esc(COS_SLOT_NAME[s])}</button>`).join('')}</div>
      <div class="stgrid">${items.map(c => {
        const mine = owned.has(c.id), on = load[c.slot] === c.id;
        const tag = on ? '<em class="eq">Equipped</em>' : mine ? '<em class="ok">Owned</em>' : c.src ? `<em class="sp">${SRC_LABEL[c.src]}</em>` : `<em>★ ${fmt(c.price)}</em>`;
        return `<div class="ci${this.tryId === c.id ? ' sel' : ''}${on ? ' on' : ''}" data-item="${c.id}"><div class="cic">${c.icon}</div><div class="cin">${esc(c.name)}</div>${tag}</div>`;
      }).join('')}</div></div></div>`;
  }

  // live preview of the player's fish wearing the selected items
  previewLoop() {
    const cv = this.el.querySelector('#stPrev'); if (!cv) return;
    const g = this.g, p = this.p;
    const fish = { id: 3, style: g.selectedStyle, hue: g.selectedHue, R: 30, x: 0, y: 0, angle: -0.15, swim: 0, boostGlow: 0, dashing: false, iframes: 0, flash: 0 };
    let last = performance.now();
    const step = now => {
      if (!this.isOpen() || this.tab !== 'style') return;
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      const w = cv.clientWidth || 260, h = cv.clientHeight || 130, d = Math.min(2, devicePixelRatio || 1);
      if (cv.width !== Math.round(w * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
      const ctx = cv.getContext('2d');
      const cos = { ...(p.load || {}) };
      const sel = this.tryId && COS[this.tryId]; if (sel && sel.slot !== 'emote') cos[sel.slot] = sel.id;
      fish.cos = cos; fish.swim += dt * 7; fish.R = Math.min(w / 6.5, h / 3.2);
      fish.boostGlow = cos.trail && sel && sel.slot === 'trail' ? 0.6 : 0;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.setTransform(d, 0, 0, d, w * 0.42, h * 0.58);
      g.drawFish(ctx, fish, false);
      // name tag in the chosen colour
      ctx.setTransform(d, 0, 0, d, 0, 0);
      ctx.font = '700 15px "Segoe UI",sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,10,25,.8)';
      const name = sanitizeName(document.getElementById('nameInput').value);
      const ny = h * 0.17;
      ctx.strokeText(name, w * 0.5, ny); ctx.fillStyle = nameColor(cos.name, g.time) || '#fff'; ctx.fillText(name, w * 0.5, ny);
      if (sel && sel.slot === 'emote') { ctx.font = '34px "Segoe UI Emoji",sans-serif'; ctx.fillStyle = '#fff'; ctx.fillText(sel.icon, w * 0.82, h * 0.3); }
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
}
