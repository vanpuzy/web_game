// Jabfish.io browser client: renders the server's world, sends controls, plays sounds. No game rules here.

import * as SH from './shared.js';
import { drawHat, hatPlace, spearLook, nameColor, trailParticle, killBurst, drawShapeParticle } from './cosmetics.js';
import { Store } from './store.js';
import { Ads } from './ads.js';
import { onCG, CG } from './crazygames.js';
const { EMOTES, TAUNTS, COS,
  ITEM_ID, TAU, rand, randi, clamp, lerp, pick, angDiff, dist2, segPointDist2, segSegDist2, WORLD, AREA_K, SCALE_PER, NIBBLE_PCT, SPECIES_PRICE, SPECIES_TIER, FREE_SPECIES, BOOST_FLOOR, BOOST_MULT, boostBurn, boostScaleRate, boostSizeK, swimSizeK, scaleCost, PLANKTON_TARGET, RICH_CHANCE, FOOD_MULT, DROP_PIECES, QUALITY, TORPEDO_TARGET, MAX_FISH, GENIUS_BOT_CHANCE, DUMB_BOT_CHANCE, BOT_COUNT, TORPEDO_SPEED, TORPEDO_RANGE, TORPEDO_LIFE, TORPEDO_VALUES, PLANKTON_HUES, STYLES, TAILS, PALETTES, SNOUT, levelOf, levelMin, levelHue, BASE_SPEED, fishTurn, fishKB, compact, SKIN_HUES, BOT_NAMES, SpatialHash, Plankton, ScaleOrb, Rock, Torpedo, BODY_CIRCLES, makeHB, computeHB, fishRadius, torpedoRadius, Fish, BotController, World, NET, MSG_SNAP, MSG_SNAP_J, FISH_BYTES, TORP_BYTES, ADD_BYTES, MOVE_BYTES, GONE_BYTES, SNAP_HEADER, qAng16, dqAng16, qAng8, dqAng8, qHue, dqHue, qPos, sanitizeName,
} = SH;
// The game server. The website is served by the server itself (same origin); the iOS / Android app
// loads these files from inside the app, so mobile/www/config.js sets window.SPEARFISH_SERVER to the server's address.
const APP_SERVER = String(window.SPEARFISH_SERVER || '').replace(/\/+$/, '');
const SERVER_ORIGIN = APP_SERVER || location.origin;
// Guide texts in English or Vietnamese (players in Viet Nam by IP, see server/geo.js; the menu has a switch too).
// The new-player tutorial itself runs inside the first game (tutSteps), on the website only.
const GUIDE = {
  en: {
    other: 'Tiếng Việt', howto: '❓ How to play',
    howtoBody: `🐟 Eat <b>plankton</b> to grow. ~5 plankton = <b>+1 Scale</b> (more as you grow). Gold plankton swirl in the whirlpool.<br>
      🗡️ Spear the <b>glowing belly</b> of other fish. Bigger fish: you steal your scales' worth. Smaller fish: they're done.<br>
      ⭐ Every life earns <b>stars</b> (size, kills, time survived). Spend them on new fish, styles, VIP and the season pass.<br>
      😀 Keys <b>1–9</b> send emotes. Chain kills for <b>Double kill, Rampage, Boss slayer</b>: your best moments are clipped automatically.<br>
      🚀 Swim over a <b>torpedo</b> with value ≤ your scales to tow it. <b>Right-click / Space</b> fires it.<br>
      💨 <b>Hold left mouse / Shift</b> to boost: it burns your own scales, so eat first. Keep your own belly away from spears.`,
  },
  vi: {
    other: 'English', howto: '❓ Hướng dẫn chơi',
    howtoBody: `🐟 Ăn <b>phù du</b> để lớn. ~5 hạt = <b>+1 Vảy</b> (càng lớn càng cần nhiều). Phù du vàng xoay quanh vùng xoáy nước.<br>
      🗡️ Đâm vào <b>bụng phát sáng</b> của cá khác. Cá to hơn: bạn cướp được số vảy bằng số vảy của mình. Cá nhỏ hơn: hạ gục luôn.<br>
      ⭐ Mỗi lượt chơi đều nhận <b>sao</b> (theo kích thước, số cá hạ, thời gian sống). Dùng sao mua cá mới, kiểu dáng, VIP và vé mùa.<br>
      😀 Phím <b>1–9</b> gửi biểu cảm. Hạ liên tiếp để có <b>Double kill, Rampage, Boss slayer</b>: khoảnh khắc đẹp nhất được tự động quay lại.<br>
      🚀 Bơi qua <b>ngư lôi</b> có giá trị ≤ số vảy của bạn để kéo theo. <b>Chuột phải / Space</b> để bắn.<br>
      💨 <b>Giữ chuột trái / Shift</b> để lao nhanh: tốn vảy của chính bạn, nên ăn trước đã. Giữ bụng mình tránh xa mũi giáo.`,
  },
};
// already full screen: the native app, a home-screen install, or the Fullscreen API
const isStandalone = () => !!APP_SERVER || !!navigator.standalone || matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
// anonymous id for this browser / app install, made once: lets the server count returning players (D1 / D7 retention)
// even before they have a saved account. Nothing personal in it.
function deviceId() {
  try {
    let d = localStorage.getItem('jabfish_did');
    if (!d || !/^[A-Za-z0-9_-]{8,40}$/.test(d)) {
      const b = new Uint8Array(12); crypto.getRandomValues(b);
      d = Array.from(b, x => x.toString(36).padStart(2, '0')).join('').slice(0, 20);
      localStorage.setItem('jabfish_did', d);
    }
    return d;
  } catch (e) { return null; }
}
function goFullscreen() {
  const d = document, el = d.documentElement;
  if (isStandalone() || d.fullscreenElement || d.webkitFullscreenElement) return;
  const rq = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!rq) return;   // iPhone Safari has no full screen for pages
  try { const r = rq.call(el, { navigationUI: 'hide' }); if (r && r.catch) r.catch(() => {}); } catch (e) { /* ignore */ }
}
const isIPhoneBrowser = () => /iPhone|iPod/.test(navigator.userAgent) && !isStandalone();

/* =====================================================================
   Sprite cache (pre-rendered radial glows: much faster than shadowBlur)
   ===================================================================== */
// All sprites live in shared atlas canvases: every glow / plankton / scale is drawn from the SAME texture,
// so the GPU can batch them. With hundreds of separate little canvases each drawImage switched texture,
// which was the main cost on weak / integrated GPUs (measured: ~40 ms frames when zoomed out).
const ATLAS_SIZE = 2048, ATLAS_CELL = 66;                    // 64 px sprite + 1 px padding each side (no colour bleed)
const atlasPages = []; let atlasFree = Infinity;
// drop every pre-rendered sprite: they are re-drawn on demand (after the browser lost the GPU canvases)
function purgeSprites() {
  atlasPages.length = 0; atlasFree = Infinity;
  glowCache.clear(); planktonCache.clear(); scaleCache.clear();
}
// did the browser drop our sprite canvases? (GPU reset, driver hiccup, out of video memory)
const spritesLost = () => atlasPages.some(p => p.g.isContextLost && p.g.isContextLost());
function atlasStore(src) {
  const per = Math.floor(ATLAS_SIZE / ATLAS_CELL);
  if (atlasFree >= per * per) {
    const c = document.createElement('canvas'); c.width = c.height = ATLAS_SIZE;
    atlasPages.push({ c, g: c.getContext('2d') }); atlasFree = 0;
  }
  const pg = atlasPages[atlasPages.length - 1], i = atlasFree++;
  const x = (i % per) * ATLAS_CELL + 1, y = Math.floor(i / per) * ATLAS_CELL + 1;
  pg.g.drawImage(src, x, y);
  return { c: pg.c, x, y, w: src.width };
}
// draw an atlas sprite into the given rectangle
function blit(ctx, sp, dx, dy, dw, dh) { ctx.drawImage(sp.c, sp.x, sp.y, sp.w, sp.w, dx, dy, dw, dh); }
const normHue = (h, step) => (((Math.round(h / step) * step) % 360) + 360) % 360;

const glowCache = new Map();
function glowSprite(h, s, l) {
  h = normHue(h, 5);
  const key = h + '|' + s + '|' + l;
  let c = glowCache.get(key);
  if (c) return c;
  c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, `hsla(${h},${s}%,${Math.min(100, l + 20)}%,1)`);
  grad.addColorStop(0.25, `hsla(${h},${s}%,${l}%,0.55)`);
  grad.addColorStop(1, `hsla(${h},${s}%,${l}%,0)`);
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const sp = atlasStore(c);
  glowCache.set(key, sp);
  return sp;
}

// Plankton sprite: glow + 4 tendrils + bright core, pre-rendered in 8 rotation frames (1 drawImage per plankton)
const PLK_FRAMES = 8, planktonCache = new Map();
function planktonSprite(h, rich, frame) {
  h = normHue(h, 10);
  const key = h + '|' + (rich ? 1 : 0) + '|' + frame;
  let c = planktonCache.get(key);
  if (c) return c;
  c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), u = 32 / 3.4;            // 1 unit = plankton.size
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  // bright enough on its own: pellets are drawn normally now, without the additive bloom halos (2026-12-16)
  grad.addColorStop(0, `hsla(${h},100%,78%,1)`); grad.addColorStop(0.3, `hsla(${h},100%,66%,0.6)`); grad.addColorStop(0.65, `hsla(${h},100%,60%,0.16)`); grad.addColorStop(1, `hsla(${h},100%,55%,0)`);
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const r = 0.6 * u, rot = frame / PLK_FRAMES * (TAU / 4);
  g.strokeStyle = `hsla(${h},100%,84%,1)`; g.lineWidth = Math.max(1.5, r * 0.4); g.lineCap = 'round';
  g.beginPath();
  for (let k = 0; k < 4; k++) {
    const a = rot + k * TAU / 4, l = r * (k % 2 ? 2.4 : 2.0);
    g.moveTo(32 + Math.cos(a) * r * 0.8, 32 + Math.sin(a) * r * 0.8); g.lineTo(32 + Math.cos(a) * l, 32 + Math.sin(a) * l);
  }
  g.stroke();
  g.fillStyle = rich ? '#fff4c4' : `hsl(${h},100%,90%)`;
  g.beginPath(); g.arc(32, 32, r, 0, TAU); g.fill();
  const sp = atlasStore(c);
  planktonCache.set(key, sp);
  return sp;
}

// Dropped scale: a real cycloid fish-scale (rounded free edge, growth rings, ridges, iridescent sheen)
const scaleCache = new Map();
function scaleSprite(h) {
  h = normHue(h, 10);
  let c = scaleCache.get(h);
  if (c) return c;
  c = document.createElement('canvas'); c.width = c.height = 48;
  const g = c.getContext('2d'), S = 20;
  g.translate(24, 24);
  const shape = () => {
    g.beginPath(); g.moveTo(0, S);
    g.bezierCurveTo(-S * 0.55, S * 0.75, -S * 0.95, S * 0.05, -S * 0.82, -S * 0.45);
    g.quadraticCurveTo(0, -S * 1.15, S * 0.82, -S * 0.45);
    g.bezierCurveTo(S * 0.95, S * 0.05, S * 0.55, S * 0.75, 0, S);
    g.closePath();
  };
  const gr = g.createLinearGradient(-S, -S, S, S);
  gr.addColorStop(0, `hsl(${h + 50},95%,88%)`); gr.addColorStop(0.35, `hsl(${h + 15},90%,68%)`);
  gr.addColorStop(0.7, `hsl(${h},85%,52%)`); gr.addColorStop(1, `hsl(${h - 25},80%,34%)`);
  shape(); g.fillStyle = gr; g.fill();
  g.save(); shape(); g.clip();
  g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,0.3)';
  for (let k = 1; k <= 3; k++) { g.beginPath(); g.arc(0, S * 0.95, S * (0.5 + k * 0.42), -Math.PI * 0.9, -Math.PI * 0.1); g.stroke(); }
  g.strokeStyle = 'rgba(255,255,255,0.16)';
  for (const a of [-0.55, -0.2, 0.2, 0.55]) { g.beginPath(); g.moveTo(0, S * 0.85); g.lineTo(Math.sin(a) * S * 1.1, S * 0.85 - Math.cos(a) * S * 1.9); g.stroke(); }
  const hl = g.createRadialGradient(-S * 0.3, -S * 0.45, 0, -S * 0.3, -S * 0.45, S * 0.7);
  hl.addColorStop(0, 'rgba(255,255,255,0.65)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = hl; g.fillRect(-S, -S, S * 2, S * 2);
  g.restore();
  shape(); g.lineWidth = 1.3; g.strokeStyle = 'rgba(255,255,255,0.8)'; g.stroke();
  const sp = atlasStore(c);
  scaleCache.set(h, sp);
  return sp;
}


/* =====================================================================
   Particles & floating text
   ===================================================================== */
// colour strings shared by all particles (was a new hsl() string per particle per frame, parsed again by the canvas)
const colCache = new Map();
function hslCol(h, s, l) {
  const k = (((Math.round(h) % 360) + 360) % 360) * 1e6 + Math.round(s) * 1e3 + Math.round(l);
  let c = colCache.get(k); if (!c) { c = `hsl(${Math.round(h)},${Math.round(s)}%,${Math.round(l)}%)`; colCache.set(k, c); }
  return c;
}
class Particle {
  constructor(x, y, vx, vy, life, size, h, s, l, type, drag, grow) { this.init(x, y, vx, vy, life, size, h, s, l, type, drag, grow); }
  init(x, y, vx, vy, life, size, h, s, l, type, drag, grow) {   // reused from a pool: boosting made hundreds a second = GC hitches
    this.a = 0; this.spr = null; this.col = null;
    this.x = x; this.y = y; this.vx = vx; this.vy = vy; this.life = life; this.max = life; this.size = size;
    this.h = h; this.s = s; this.l = l; this.type = type; this.drag = drag; this.grow = grow;
    // looked up once here, not every frame
    if (type === 'glow') this.spr = glowSprite(h, s, l); else this.col = hslCol(h, s, l);
    return this;
  }
  update(dt) {
    this.life -= dt;
    const k = Math.exp(-this.drag * dt);
    this.vx *= k; this.vy *= k;
    this.x += this.vx * dt; this.y += this.vy * dt;
    this.size += this.grow * dt;
  }
  draw(ctx) {
    const a = clamp(this.life / this.max, 0, 1);
    if (this.type === 'glow') {
      ctx.globalAlpha = a;
      const s = this.size * (0.6 + a * 0.4);
      blit(ctx, this.spr, this.x - s, this.y - s, s * 2, s * 2);
    } else if (this.type === 'wake') {      // short water-wake line spreading sideways
      const ca = Math.cos(this.a), sa = Math.sin(this.a);
      ctx.globalAlpha = a * a * 0.4;
      ctx.strokeStyle = this.col;
      ctx.lineWidth = Math.max(0.8, this.size * 0.12 * a);
      ctx.beginPath(); ctx.moveTo(this.x - ca * this.size, this.y - sa * this.size); ctx.lineTo(this.x + ca * this.size, this.y + sa * this.size); ctx.stroke();
    } else if (this.type === 'spark') {
      ctx.globalAlpha = a;
      ctx.strokeStyle = this.col;
      ctx.lineWidth = this.size;
      ctx.beginPath(); ctx.moveTo(this.x, this.y); ctx.lineTo(this.x - this.vx * 0.035, this.y - this.vy * 0.035); ctx.stroke();
    } else if (this.type === 'ring') {
      ctx.globalAlpha = a * 0.9;
      ctx.strokeStyle = this.col;
      ctx.lineWidth = Math.max(0.5, 6 * a);
      ctx.beginPath(); ctx.arc(this.x, this.y, Math.max(0.1, this.size), 0, TAU); ctx.stroke();
    } else if (this.type === 'heart' || this.type === 'star' || this.type === 'coin') {
      ctx.globalAlpha = a;
      drawShapeParticle(ctx, this.type, this.x, this.y, this.size, this.col);
    } else { // bubble
      ctx.globalAlpha = a * 0.55;
      ctx.strokeStyle = this.col;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(this.x, this.y, Math.max(0.1, this.size), 0, TAU); ctx.stroke();
    }
  }
}

class FloatText {
  constructor(x, y, text, color, size = 18, life = 1.1) {
    this.x = x; this.y = y; this.text = text; this.color = color; this.size = size; this.life = life; this.max = life; this.vy = -46; this.age = 0;
  }
  update(dt) { this.life -= dt; this.age += dt; this.y += this.vy * dt; this.vy *= Math.exp(-1.5 * dt); }
}


/* =====================================================================
   Input (mouse / keyboard / touch)
   ===================================================================== */
class Input {
  constructor(game) {
    this.g = game;
    this.mx = innerWidth / 2; this.my = innerHeight / 2;
    this.dashKey = false; this.dashMouse = false; this.dashTouch = false; this.firePressed = false;
    // touch layout: two hands (stick left, BOOST / FIRE right) or one hand (a stick wherever the thumb lands,
    // push past its ring to boost, torpedoes fire on their own)
    try { this.oneHand = localStorage.getItem('spearfish_hands') === '1'; } catch (e) { this.oneHand = false; }
    // start in touch mode only when the primary pointer is a finger; switch live on whichever device is used
    const mq = q => !!(window.matchMedia && window.matchMedia(q).matches);
    this.touchMode = mq('(pointer: coarse)') || (!mq('(any-pointer: fine)') && navigator.maxTouchPoints > 0);
    this.joy = { active: false, id: null, bx: 0, by: 0, x: 0, y: 0 };
    this.aim = { id: null, sx: 0, sy: 0, active: false, angle: 0 };   // drag-to-aim on the FIRE button
    this.fireAim = null;                                               // aim angle captured when FIRE is released
    const cv = game.canvas;
    // a real mouse / trackpad (iPad Magic Keyboard, touchscreen laptop) switches back to mouse steering
    const toMouse = e => { if (e.pointerType === 'mouse') this.setTouchMode(false); };
    cv.addEventListener('pointermove', toMouse); cv.addEventListener('pointerdown', toMouse);
    cv.addEventListener('mousemove', e => { this.mx = e.clientX; this.my = e.clientY; });
    cv.addEventListener('mousedown', e => {
      this.mx = e.clientX; this.my = e.clientY;
      if (e.button === 0) this.dashMouse = true;      // hold left mouse to boost (slither-style)
      if (e.button === 2) this.firePressed = true;    // right click fires the towed torpedo
    });
    window.addEventListener('mouseup', e => { if (e.button === 0) this.dashMouse = false; });
    cv.addEventListener('contextmenu', e => e.preventDefault());
    window.addEventListener('keydown', e => {
      if (document.activeElement && document.activeElement.tagName === 'INPUT') {
        if (e.code === 'Enter') game.start();
        return;
      }
      if (e.code === 'Space') { this.firePressed = true; e.preventDefault(); }
      if (e.key === 'Shift') this.dashKey = true;
      if (e.code === 'KeyF' && (e.ctrlKey || e.metaKey)) { game.perf.showFps = !game.perf.showFps; e.preventDefault(); }   // Ctrl+F: FPS / quality readout (not the browser's find box)
      if (e.code === 'KeyM') game.toggleMute();
      if (/^Digit[1-9]$/.test(e.code) && game.state === 'playing') game.sendEmote(+e.code.slice(5) - 1);
      if (e.code === 'Enter' && game.state !== 'playing') game.start();
    });
    window.addEventListener('keyup', e => { if (e.key === 'Shift') this.dashKey = false; });
    window.addEventListener('blur', () => { this.dashKey = this.dashMouse = this.dashTouch = false; });

    // touch (the mouse keeps working as before on computers)
    //   left half of the screen = MOVE stick, fixed in the bottom-left corner: direction from its centre = heading, further = faster
    //   right side = two buttons: BOOST (hold; any touch on the right half that misses FIRE counts as boost)
    //   and FIRE, shown only while a torpedo is in tow: tap = fire ahead · drag + release = fire that way ·
    //   drag back onto the button + release = cancel
    const bt = this.bt = { id: null };
    const ft = this.ft = { id: null, bx: 0, by: 0, x: 0, y: 0, moved: false };
    cv.addEventListener('touchstart', e => {
      e.preventDefault(); this.setTouchMode(true);
      const fb = this.buttons().fire;
      for (const t of e.changedTouches) {
        if (this.oneHand) {
          if (!this.joy.active) Object.assign(this.joy, { active: true, id: t.identifier, bx: t.clientX, by: t.clientY, x: t.clientX, y: t.clientY });
          continue;
        }
        if (fb.show && ft.id === null && Math.hypot(t.clientX - fb.x, t.clientY - fb.y) < fb.r * 1.3) {
          Object.assign(ft, { id: t.identifier, bx: fb.x, by: fb.y, x: t.clientX, y: t.clientY, moved: false });
          this.aim.active = false;
        } else if (t.clientX < innerWidth / 2) {
          if (!this.joy.active) { const m = this.buttons().move; Object.assign(this.joy, { active: true, id: t.identifier, bx: m.x, by: m.y, x: t.clientX, y: t.clientY }); }
        } else if (bt.id === null) { bt.id = t.identifier; this.dashTouch = true; }
      }
    }, { passive: false });
    cv.addEventListener('touchmove', e => {
      e.preventDefault();
      const max = this.stickR;
      for (const t of e.changedTouches) {
        if (t.identifier === this.joy.id) {
          const j = this.joy; j.x = t.clientX; j.y = t.clientY;   // the base stays put; the knob is clamped when drawn
          if (this.oneHand) this.dashTouch = Math.hypot(j.x - j.bx, j.y - j.by) > max * ONE_HAND_BOOST;   // pushed past the ring: boost
        } else if (t.identifier === ft.id) {
          ft.x = t.clientX; ft.y = t.clientY;
          const dx = ft.x - ft.bx, dy = ft.y - ft.by, d = Math.hypot(dx, dy);
          if (d > max * 0.55) { this.aim.active = true; this.aim.angle = Math.atan2(dy, dx); ft.moved = true; }   // aiming
          else if (this.aim.active && d < max * 0.35) this.aim.active = false;                                   // back onto the button: cancel
        }
      }
    }, { passive: false });
    const end = (e, ok) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this.joy.id) { this.joy.active = false; this.joy.id = null; if (this.oneHand) this.dashTouch = false; }
        else if (t.identifier === bt.id) { bt.id = null; this.dashTouch = false; }
        else if (t.identifier === ft.id) {
          if (ok && this.aim.active) { this.fireAim = this.aim.angle; this.firePressed = true; }
          else if (ok && !ft.moved) this.firePressed = true;   // tap: fire straight ahead
          this.aim.active = false; ft.id = null; ft.moved = false;
        }
      }
    };
    cv.addEventListener('touchend', e => end(e, true)); cv.addEventListener('touchcancel', e => end(e, false));
  }
  // where the right-hand buttons sit (CSS px): BOOST in the corner, FIRE right above it (nudged toward the edge)
  buttons() {
    const r = this.stickR, W = innerWidth, H = innerHeight, pad = r * 0.45 + 20;
    const boost = { x: W - pad - r, y: H - pad - r, r }, move = { x: pad + r, y: H - pad - r, r };
    const p = this.g.player, show = !this.oneHand && (!!(p && p.alive && p.towed) || this.ft.id !== null);
    const fire = { x: boost.x + r * 0.3, y: boost.y - r * 1.95, r: r * 0.68, show };
    return { boost, fire, move };
  }
  // thumb-stick radius in CSS px (bigger on tablets)
  get stickR() { return clamp(Math.min(innerWidth, innerHeight) * 0.11, 46, 80); }
  setTouchMode(on) {
    if (this.touchMode === on) return;
    this.touchMode = on;
    this.joy.active = false; this.joy.id = null;
    this.aim.active = false; this.aim.id = null;
    if (this.bt) this.bt.id = null;
    if (this.ft) { this.ft.id = null; this.ft.moved = false; }
    this.dashTouch = false;
    this.g.showTouchUI(on);
  }
  get dash() { return this.dashKey || this.dashMouse || this.dashTouch; }
  setHands(one) {
    this.oneHand = !!one;
    try { localStorage.setItem('spearfish_hands', one ? '1' : '0'); } catch (e) { /* ignore */ }
    this.joy.active = false; this.joy.id = null; this.dashTouch = false;
    if (this.bt) this.bt.id = null;
    if (this.ft) { this.ft.id = null; this.ft.moved = false; }
    for (const b of document.querySelectorAll('#hands button')) b.classList.toggle('sel', (b.dataset.h === '1') === this.oneHand);
  }
}
const ONE_HAND_BOOST = 1.3;   // one-hand stick: drag this many stick radii from where you touched to boost

/* =====================================================================
   Sound: everything synthesized with Web Audio (no audio files)
   Style: underwater and organic: bubble "bloops", marimba / kalimba plucks,
   muffled thumps, all through a soft lowpass and a generated reverb.
   ===================================================================== */
const PENTA = [0, 2, 4, 7, 9];                     // major pentatonic steps: every pluck combo sounds musical
const noteHz = n => 261.63 * Math.pow(2, n / 12);  // semitones from middle C
const pentaHz = (i, base = 0) => noteHz(base + Math.floor(i / 5) * 12 + PENTA[((i % 5) + 5) % 5]);
class Sound {
  constructor() {
    this.ctx = null; this.master = null; this.last = {}; this.combo = 0; this.comboT = 0;
    this.ambT = 3; this.whaleT = rand(12, 25);
    this.muted = false;
    try { this.muted = localStorage.getItem('spearfish_muted') === '1'; } catch (e) { /* ignore */ }
    this.hush = { ad: false, cg: false };   // silenced from outside: an ad playing, CrazyGames' "mute audio" setting
  }
  get silent() { return this.muted || this.hush.ad || this.hush.cg; }
  get on() { return !!this.ctx && !this.silent && this.ctx.state === 'running'; }
  setHush(k, v) { this.hush[k] = !!v; if (this.master) this.master.gain.setTargetAtTime(this.silent ? 0 : 0.85, this.ctx.currentTime, 0.05); }
  // browsers only allow audio after a user gesture: call from click / touchend / keydown
  unlock() {
    if (!this.ctx) {
      // iPhone: Web Audio is "ambient" by default, so the ring/silent switch mutes the game. "playback" plays
      // like a video does (iOS 17+); older iOS gets the same effect from a looping silent <audio> started here.
      if (navigator.audioSession) { try { navigator.audioSession.type = 'playback'; } catch (e) { /* ignore */ } }
      else if (/iPhone|iPad|iPod/.test(navigator.userAgent)) this.silentKick();
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { this.ctx = new AC(); } catch (e) { return; }
      const c = this.ctx;
      // graph: voices -> bus -> (dry + reverb) -> underwater lowpass -> compressor -> master
      this.master = c.createGain(); this.master.gain.value = this.silent ? 0 : 0.85;
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -18; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.25;
      const water = c.createBiquadFilter(); water.type = 'lowpass'; water.frequency.value = 5200; water.Q.value = 0.5;
      this.bus = c.createGain();
      const verb = c.createConvolver(); verb.buffer = this.makeImpulse(2.6);
      const wet = c.createGain(); wet.gain.value = 0.32;
      this.bus.connect(water); this.bus.connect(verb); verb.connect(wet); wet.connect(water);
      water.connect(comp); comp.connect(this.master); this.master.connect(c.destination);
      const len = Math.floor(c.sampleRate * 2), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
      this.startLoops();
    }
    // 'suspended' before the first gesture, 'interrupted' on iOS after a call / app switch
    if (this.ctx.state !== 'running' && !document.hidden) {
      this.ctx.resume().catch(() => {});
      // iOS only really unlocks once a sound starts inside the gesture: play one silent sample
      try { const s = this.ctx.createBufferSource(); s.buffer = this.ctx.createBuffer(1, 1, 22050); s.connect(this.ctx.destination); s.start(0); } catch (e) { /* ignore */ }
    }
  }
  // old iOS: a looping silent <audio> element switches the page to the "playback" audio category
  silentKick() {
    if (this.kick) return;
    try {
      const n = 4410, b = new ArrayBuffer(44 + n * 2), v = new DataView(b), w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, 44100, true); v.setUint32(28, 88200, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
      const a = this.kick = new Audio(URL.createObjectURL(new Blob([b], { type: 'audio/wav' })));
      a.loop = true; a.setAttribute('playsinline', ''); a.play().catch(() => { this.kick = null; });
    } catch (e) { this.kick = null; }
  }
  // stereo impulse: decaying noise that gets darker over time (big soft "ocean" space)
  makeImpulse(sec) {
    const c = this.ctx, len = Math.floor(c.sampleRate * sec), buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch); let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len, k = 0.25 + 0.7 * t;                 // more smoothing later = darker tail
        lp += (Math.random() * 2 - 1 - lp) * (1 - k);
        d[i] = lp * Math.pow(1 - t, 2.4);
      }
    }
    return buf;
  }
  setMuted(m) {
    this.muted = m;
    try { localStorage.setItem('spearfish_muted', m ? '1' : '0'); } catch (e) { /* ignore */ }
    if (this.master) this.master.gain.setTargetAtTime(this.silent ? 0 : 0.85, this.ctx.currentTime, 0.05);
  }
  // looping layers: deep ocean rumble, and a rushing-water layer that swells while the player boosts
  startLoops() {
    const c = this.ctx;
    const loop = () => { const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true; return s; };
    const amb = loop(), af = c.createBiquadFilter(), ag = c.createGain();
    af.type = 'lowpass'; af.frequency.value = 180; af.Q.value = 0.6; ag.gain.value = 0.16;
    const lfo = c.createOscillator(), lg = c.createGain();
    lfo.frequency.value = 0.06; lg.gain.value = 90; lfo.connect(lg); lg.connect(af.frequency); lfo.start();
    amb.connect(af); af.connect(ag); ag.connect(this.master); amb.start();
    const bst = loop(), bf = c.createBiquadFilter(), bg = c.createGain();
    bf.type = 'lowpass'; bf.frequency.value = 600; bf.Q.value = 2.5; bg.gain.value = 0;
    bst.connect(bf); bf.connect(bg); bg.connect(this.master); bst.start(c.currentTime, 0.7);
    this.boostGain = bg; this.boostFilter = bf;
  }
  setBoost(level, speed) {
    if (!this.ctx || !this.boostGain) return;
    if (!Number.isFinite(speed)) speed = 0;   // a NaN here used to throw every frame, before the picture was drawn
    if (level === this._bl && Math.abs(speed - this._bs) < 25) return;   // don't queue automation every frame
    this._bl = level; this._bs = speed;
    const t = this.ctx.currentTime;
    this.boostGain.gain.setTargetAtTime(level * 0.22, t, 0.1);
    this.boostFilter.frequency.setTargetAtTime(380 + speed * 1.4, t, 0.2);
  }
  // called every frame: distant bubble streams and the odd far-off whale call
  ambient(dt, active) {
    if (!this.on) return;
    this.ambT -= dt; this.whaleT -= dt;
    if (this.ambT <= 0) {
      this.ambT = rand(1.5, 5);
      const pan = rand(-0.9, 0.9), n = randi(3, 8), base = rand(500, 900);
      for (let i = 0; i < n; i++) this.bubble(base * rand(0.7, 1.5), rand(0.05, 0.1), 0.025, pan, i * rand(0.05, 0.14));
    }
    if (this.whaleT <= 0 && active) { this.whaleT = rand(28, 55); this.whale(); }
  }
  ok(name, gap) {   // per-sound rate limit so swarms of events don't pile up voices
    const now = this.ctx.currentTime;
    if (this.last[name] !== undefined && now - this.last[name] < gap) return false;
    this.last[name] = now; return true;
  }
  out(pan) {
    const c = this.ctx, g = c.createGain();
    if (pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); g.connect(p); p.connect(this.bus); }
    else g.connect(this.bus);
    return g;
  }
  env(g, t, vol, dur, attack = 0.006) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }
  tone(f0, f1, dur, type, vol, pan = 0, delay = 0, attack) {
    const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = this.out(pan);
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    this.env(g, t, vol, dur, attack); o.connect(g); o.start(t); o.stop(t + dur + 0.05);
  }
  noise(dur, type, f0, f1, vol, pan = 0, q = 1, delay = 0, attack = 0.005) {
    const c = this.ctx, t = c.currentTime + delay, s = c.createBufferSource(), f = c.createBiquadFilter(), g = this.out(pan);
    s.buffer = this.noiseBuf; f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    this.env(g, t, vol, dur, attack); s.connect(f); f.connect(g);
    s.start(t, Math.random() * 1.2); s.stop(t + dur + 0.05);
  }
  // a single bubble: a sine whose pitch shoots up as it pops ("bloop")
  bubble(f, dur, vol, pan = 0, delay = 0) {
    const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = this.out(pan);
    o.type = 'sine'; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 2.6, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.15); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); o.start(t); o.stop(t + dur + 0.03);
  }
  bubbles(n, fLo, fHi, vol, pan = 0, spread = 0.25, delay = 0) {
    for (let i = 0; i < n; i++) this.bubble(rand(fLo, fHi), rand(0.04, 0.11), vol * rand(0.5, 1), pan + rand(-0.15, 0.15), delay + Math.random() * spread);
  }
  // marimba / kalimba pluck: soft fundamental + a quick bright overtone
  pluck(f, dur, vol, pan = 0, delay = 0) {
    this.tone(f, 0, dur, 'sine', vol, pan, delay, 0.003);
    this.tone(f * 4.01, 0, dur * 0.18, 'sine', vol * 0.35, pan, delay, 0.002);
  }
  // far-off whale: slow sliding moan with vibrato, mostly reverb
  whale() {
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), vib = c.createOscillator(), vg = c.createGain(), g = this.out(rand(-0.7, 0.7));
    const f = rand(140, 220);
    o.type = 'sine'; o.frequency.setValueAtTime(f, t);
    o.frequency.linearRampToValueAtTime(f * 1.5, t + 1.3); o.frequency.linearRampToValueAtTime(f * 0.8, t + 3.2);
    vib.frequency.value = 5; vg.gain.value = 4; vib.connect(vg); vg.connect(o.frequency);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.045, t + 0.9); g.gain.exponentialRampToValueAtTime(0.0001, t + 3.4);
    o.connect(g); o.start(t); vib.start(t); o.stop(t + 3.5); vib.stop(t + 3.5);
  }
  play(name, v = 1, pan = 0) {
    if (!this.on) return;
    const now = this.ctx.currentTime;
    switch (name) {
      case 'eat': {        // bubble bloop, pitch climbs a pentatonic scale while you keep eating
        if (!this.ok(name, 0.05)) return;
        this.combo = now - this.comboT < 0.6 ? Math.min(this.combo + 1, 12) : 0; this.comboT = now;
        this.bubble(pentaHz(this.combo, 0) * 1.2, 0.075, 0.11 * v, pan); break;
      }
      case 'orb': if (!this.ok(name, 0.05)) return; this.pluck(pentaHz(randi(10, 14), 12), 0.35, 0.07 * v, pan); break;   // glassy kalimba sparkle
      case 'scale': {       // a two-note marimba "ding" that rises with the combo
        if (!this.ok(name, 0.1)) return;
        const i = 5 + Math.min(this.combo, 9);
        this.pluck(pentaHz(i), 0.45, 0.12 * v, pan); this.pluck(pentaHz(i + 2), 0.55, 0.1 * v, pan, 0.07); break;
      }
      case 'boost': if (!this.ok(name, 0.3)) return; this.noise(0.45, 'lowpass', 300, 1400, 0.3 * v, pan, 3, 0, 0.04); this.bubbles(8, 300, 700, 0.08 * v, pan, 0.3); break;
      case 'hook': this.noise(0.06, 'bandpass', 900, 0, 0.25 * v, pan, 4); this.pluck(noteHz(-5), 0.3, 0.14 * v, pan, 0.02); this.pluck(noteHz(2), 0.35, 0.1 * v, pan, 0.1); break;   // wooden "tok" + clunk
      case 'fire': this.noise(0.55, 'bandpass', 400, 2600, 0.35 * v, pan, 1.4, 0, 0.02); this.tone(140, 60, 0.25, 'sine', 0.3 * v, pan); this.bubbles(10, 250, 650, 0.09 * v, pan, 0.4, 0.05); break;
      case 'explode': {     // muffled deep thump, then the bubble column rising after it
        if (!this.ok(name, 0.06)) return;
        this.tone(80, 28, 0.9, 'sine', 0.7 * v, pan, 0, 0.004);
        this.noise(1.3, 'lowpass', 600, 50, 0.55 * v, pan, 0.8, 0, 0.004);
        this.bubbles(16, 150, 500, 0.12 * v, pan, 0.9, 0.12); break;
      }
      case 'belly': if (!this.ok(name, 0.07)) return; this.noise(0.16, 'bandpass', 1100, 400, 0.4 * v, pan, 2); this.tone(230, 85, 0.22, 'sine', 0.3 * v, pan); this.bubbles(4, 400, 900, 0.08 * v, pan, 0.15, 0.04); break;   // squishy thwack
      case 'clash': if (!this.ok(name, 0.12)) return; [1046, 1567, 2489].forEach((f, i) => this.tone(f, f * 0.995, 0.6 - i * 0.12, 'sine', (0.09 - i * 0.02) * v, pan)); break;   // bell-like clang
      case 'bump': if (!this.ok(name, 0.09)) return; this.tone(150, 80, 0.14, 'sine', 0.18 * v, pan); this.noise(0.06, 'lowpass', 700, 0, 0.1 * v, pan); break;
      case 'kill': [0, 2, 4, 7, 9, 12].forEach((s, i) => this.pluck(noteHz(s + 7), 0.4, 0.12 * v, pan, i * 0.065)); break;   // marimba run up
      case 'pop': if (!this.ok(name, 0.09)) return; this.tone(110, 40, 0.35, 'sine', 0.35 * v, pan); this.bubbles(8, 250, 600, 0.1 * v, pan, 0.45, 0.05); break;
      case 'death': this.tone(300, 55, 1.6, 'sine', 0.3 * v, pan, 0, 0.02); [12, 7, 3, 0].forEach((s, i) => this.pluck(noteHz(s - 5), 0.6, 0.09 * v, pan, 0.15 + i * 0.16)); this.bubbles(20, 200, 500, 0.08 * v, pan, 1.4, 0.1); break;
      case 'evolve': [0, 4, 7, 12, 16, 19].forEach((s, i) => this.pluck(noteHz(s), 0.6, 0.12 * v, pan, i * 0.06)); this.bubbles(10, 600, 1200, 0.06 * v, pan, 0.5, 0.3); break;
      case 'devolve': [7, 3, 0, -5].forEach((s, i) => this.pluck(noteHz(s), 0.5, 0.11 * v, pan, i * 0.1)); break;   // minor, falling
      case 'deny': if (!this.ok(name, 0.35)) return; this.pluck(noteHz(-17), 0.18, 0.13 * v, pan); this.pluck(noteHz(-18), 0.2, 0.11 * v, pan, 0.09); break;   // dull double knock
      case 'blocked': if (!this.ok(name, 0.12)) return; this.tone(1318, 1300, 0.4, 'sine', 0.09 * v, pan); this.tone(1975, 0, 0.25, 'sine', 0.05 * v, pan); break;
      case 'click': this.bubble(600, 0.07, 0.1 * v, pan); break;
      case 'streak': [0, 4, 7, 12, 16].forEach((s, i) => this.pluck(noteHz(s + 5), 0.5, 0.13 * v, pan, i * 0.05)); this.tone(110, 55, 0.5, 'sine', 0.35 * v, pan); break;
      case 'streak2': [0, 4, 7, 12, 16, 19, 24].forEach((s, i) => this.pluck(noteHz(s + 7), 0.6, 0.14 * v, pan, i * 0.045)); this.tone(90, 45, 0.7, 'sine', 0.45 * v, pan); this.bubbles(12, 500, 1100, 0.07 * v, pan, 0.6, 0.2); break;
      case 'boss':
        this.tone(70, 30, 1.2, 'sine', 0.6 * v, pan, 0, 0.005); this.noise(1.2, 'lowpass', 500, 60, 0.4 * v, pan, 0.8);
        [0, 7, 12, 16, 19, 24, 28].forEach((s, i) => this.pluck(noteHz(s), 0.8, 0.15 * v, pan, 0.25 + i * 0.07)); this.bubbles(24, 300, 1200, 0.09 * v, pan, 1.2, 0.3); break;
      case 'feast': this.tone(160, 60, 0.6, 'sine', 0.3 * v, pan); this.bubbles(30, 200, 900, 0.1 * v, pan, 1.2, 0.05); break;
    }
  }
}


/* =====================================================================
   Client-side fish: what the server tells us + purely visual state
   ===================================================================== */
const INTERP = 0.1;   // render other entities this many seconds in the past (smooth between 30 Hz snapshots): the start value
// game.interp adapts it to the connection: one snapshot gap + how late snapshots arrive (their jitter) + a margin,
// INTERP_MIN..INTERP_MAX. A steady connection sees the others ~35 ms sooner; a jittery one gets a bigger cushion.
// The max was 0.12: on Wi-Fi / 4G a ~100 ms hiccup outran it and the other fish stopped, then hopped. A steady
// connection still sits near the min; only a jittery one grows the cushion.
// ?oldnet: the smoothing as it was before 2026-12-16 (max cushion 0.12 s, ~17 ms guess-ahead, no hop fading, inputs
// every 15 ms), to compare on a real device when fish look shaky
const OLDNET = typeof location !== 'undefined' && /[?&]oldnet\b/.test(location.search);
const INTERP_MIN = 0.06, INTERP_MAX = OLDNET ? 0.12 : 0.2;
const EXTRAP = OLDNET ? 0.5 / 30 : 0.15;  // s: when snapshots are late, keep moving the others along their last heading this long, not stop
class CFish {
  constructor(id) {
    this.id = id; this.buf = []; this.name = '…'; this.human = false; this.isPlayer = false; this.alive = true;
    this.x = 0; this.y = 0; this.angle = 0; this.R = 12; this.hue = 190; this.style = 0; this.scales = 0; this.level = 1;
    this.progress = 0; this.towed = null; this.dashing = false; this.iframes = 0; this.flash = 0;
    this.swim = Math.random() * TAU; this.boostGlow = 0; this.trail = []; this.wake = []; this.trailT = 0; this.ghostT = 0; this.wakeT = 0;
    this.lastSpeed = 0; this.px = null; this.py = null; this.wasDashing = false;
  }
  get mass() { return this.scales + this.progress / scaleCost(this.scales); }
  get massOK() { return this.mass > BOOST_FLOOR + (this.dashing ? 0.02 : 0.15); }
  canBoost() { return this.massOK && !this.tired && this.stamina > 0; }
  // boost bar: the lower of stamina (always full while boost has no time limit) and the mass reserve above BOOST_FLOOR
  get fuel() { return Math.min(this.stamina ?? 1, clamp((this.mass - BOOST_FLOOR) / 12, 0, 1)); }
  // why boost is off, for the HUD
  boostWhy() { return !this.massOK ? `needs ${BOOST_FLOOR}+ scales` : 'tired · recharging'; }
}
const TORP_STATES = ['IDLE', 'TOWED', 'FIRED'];
const UTF8 = new TextDecoder();   // JSON part of a merged snapshot frame (MSG_SNAP_J)
// interpolate a snapshot buffer [{t, x, y, a, ...}] at render time rt
function sampleBuf(buf, rt, out) {
  while (buf.length > 2 && buf[1].t <= rt) buf.shift();
  const a = buf[0], b = buf[1];
  if (!a) return false;
  if (!b || rt <= a.t) { out.x = a.x; out.y = a.y; out.a = a.a; out.R = a.R; return true; }
  const span = Math.max(1e-4, b.t - a.t), k = Math.min(1 + EXTRAP / span, (rt - a.t) / span);   // late snapshot: guess ahead up to EXTRAP s
  out.x = a.x + (b.x - a.x) * k; out.y = a.y + (b.y - a.y) * k;
  out.a = a.a + angDiff(a.a, b.a) * Math.min(k, 1);
  out.R = a.R + (b.R - a.R) * Math.min(k, 1);
  return true;
}
// where the buffer puts a fish at time t (no buffer trimming): interpolated, or extrapolated from the last two
// snapshots up to 0.25 s past the newest one. Used to draw fish near you on YOUR time line (see updateEntities).
function sampleAhead(buf, t, out, drop = 0, cap = 0.25) {   // drop = 1: as if the newest snapshot hadn't arrived yet
  const n = buf.length - drop; if (n <= 0) return false;
  const z = buf[n - 1];
  if (t >= z.t || n === 1) {
    const y = n > 1 ? buf[n - 2] : z, span = z.t - y.t, k = span > 1e-4 ? Math.min(cap, t - z.t) / span : 0;
    out.x = z.x + (z.x - y.x) * k; out.y = z.y + (z.y - y.y) * k; out.a = z.a; out.R = z.R; return true;
  }
  let i = n - 2; while (i > 0 && buf[i].t > t) i--;
  const a = buf[i], b = buf[i + 1], k = Math.max(0, Math.min(1, (t - a.t) / Math.max(1e-4, b.t - a.t)));
  out.x = a.x + (b.x - a.x) * k; out.y = a.y + (b.y - a.y) * k; out.a = a.a + angDiff(a.a, b.a) * k; out.R = a.R + (b.R - a.R) * k;
  return true;
}
// seeded RNG so every client draws the same coral rock from the server's seed
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/* =====================================================================
   Death replay: keeps the last few seconds of play as a small video
   Two recorders run 4 s apart and each restarts every 8 s, so at any moment one
   of them holds 4-8 s of the latest footage. On death we keep that one.
   ===================================================================== */
const REC_SEG = 8000, REC_W = 960, REC_FPS = 30;
// the badge stamped top-left on every exported clip, so people who see it on TikTok / Facebook know where to play:
// fish icon + JABFISH.IO + the address. The address is the site the game is served from (www. dropped), else
// playjabfish.com (localhost, an IP, the app). The CrazyGames copy points to CrazyGames instead of the website.
const REC_SITE = (() => {
  if (onCG) return 'Play free on CrazyGames';
  const h = location.hostname.replace(/^www\./, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(h) && !/crazygames/i.test(h) ? h : 'playjabfish.com';
})();
const REC_LOGO = new Image();
REC_LOGO.src = new URL('./icon-192.png', import.meta.url).href;   // relative to client.js: works on the site and in the CrazyGames build
function drawRecBadge(c, x, y, u) {
  const ic = 46 * u, pad = 8 * u, gap = 9 * u;
  c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  const f1 = `900 ${24 * u}px "Segoe UI",system-ui,sans-serif`, f2 = `800 ${15 * u}px "Segoe UI",system-ui,sans-serif`;
  c.font = f1; const w1 = c.measureText('JABFISH.IO').width;
  c.font = f2; const w2 = c.measureText(REC_SITE).width;
  const logo = REC_LOGO.complete && REC_LOGO.naturalWidth > 0;
  const bw = pad * 2 + (logo ? ic + gap : 0) + Math.max(w1, w2), bh = ic + pad * 2;
  c.fillStyle = 'rgba(1,10,24,.62)';
  c.beginPath(); if (c.roundRect) c.roundRect(x, y, bw, bh, 12 * u); else c.rect(x, y, bw, bh); c.fill();
  let tx = x + pad;
  if (logo) {
    c.save(); c.beginPath(); if (c.roundRect) c.roundRect(tx, y + pad, ic, ic, 10 * u); else c.rect(tx, y + pad, ic, ic); c.clip();
    c.drawImage(REC_LOGO, tx, y + pad, ic, ic); c.restore();
    tx += ic + gap;
  }
  c.font = f1; c.lineWidth = 4 * u; c.strokeStyle = 'rgba(0,10,25,.7)';
  c.strokeText('JABFISH.IO', tx, y + pad + 23 * u); c.fillStyle = '#7fe7ff'; c.fillText('JABFISH.IO', tx, y + pad + 23 * u);
  c.font = f2; c.fillStyle = '#ffd76a'; c.fillText(REC_SITE, tx, y + pad + 42 * u);
  c.textBaseline = 'middle';
}
class ReplayRecorder {
  static supported() {
    return typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream;
  }
  static mime() {
    for (const m of ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
      try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) { /* ignore */ }
    }
    return '';
  }
  constructor() {
    this.cv = document.createElement('canvas'); this.cx = this.cv.getContext('2d');
    this.mime = ReplayRecorder.mime(); this.recs = []; this.on = false; this.lastFrame = 0;
  }
  // fmt: 'wide' (the screen's shape, 960 px wide) or 'tall' (720 x 1280, 9:16 for TikTok / Reels / Shorts)
  start(src, fmt = 'wide') {
    this.stop();
    this.fmt = fmt;
    if (fmt === 'tall') { this.cv.width = 720; this.cv.height = 1280; }
    else {
      const k = Math.min(1, REC_W / Math.max(1, src.width));
      this.cv.width = Math.max(2, Math.round(src.width * k / 2) * 2); this.cv.height = Math.max(2, Math.round(src.height * k / 2) * 2);
    }
    this.on = true; this.frame(src, performance.now(), true);
    try {
      this.stream = this.cv.captureStream(REC_FPS);
      this.recs = [this.seg(), null];
    } catch (e) { this.on = false; return; }
    this.stagger = setTimeout(() => { if (this.on) this.recs[1] = this.seg(); }, REC_SEG / 2);
  }
  seg() {
    const opt = { videoBitsPerSecond: 2500000 }; if (this.mime) opt.mimeType = this.mime;
    const r = { mr: new MediaRecorder(this.stream, opt), chunks: [], t0: performance.now(), keep: null };
    r.mr.ondataavailable = e => { if (e.data && e.data.size) r.chunks.push(e.data); };
    r.mr.onstop = () => { if (r.keep) r.keep(r.chunks.length ? new Blob(r.chunks, { type: r.mr.mimeType || this.mime || 'video/webm' }) : null); };
    r.mr.start();
    r.timer = setTimeout(() => this.roll(r), REC_SEG);
    return r;
  }
  roll(r) {
    if (!this.on) return;
    try { r.mr.stop(); } catch (e) { /* ignore */ }
    const i = this.recs.indexOf(r); if (i >= 0) this.recs[i] = this.seg();
  }
  // copy the game canvas (throttled to REC_FPS), then the overlay: logo, player name, scales, kills, rank
  frame(src, now, force, info) {
    if (!this.on || (!force && now - this.lastFrame < 1000 / REC_FPS - 2)) return;
    this.lastFrame = now;
    if (info) this.info = info;
    const c = this.cx, w = this.cv.width, h = this.cv.height;
    if (this.fmt === 'tall') {     // centre crop to 9:16 (the camera keeps the player in the middle)
      let sw = Math.min(src.width, src.height * 9 / 16), sh = sw * 16 / 9;
      if (sh > src.height) { sh = src.height; sw = sh * 9 / 16; }
      c.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 0, 0, w, h);
    } else c.drawImage(src, 0, 0, w, h);
    const tall = this.fmt === 'tall', u = tall ? w / 720 : h / 540, ii = this.info || {};
    c.textBaseline = 'middle';
    if (tall) {
      let g = c.createLinearGradient(0, 0, 0, 150 * u); g.addColorStop(0, 'rgba(1,10,24,.85)'); g.addColorStop(1, 'rgba(1,10,24,0)');
      c.fillStyle = g; c.fillRect(0, 0, w, 150 * u);
      g = c.createLinearGradient(0, h - 230 * u, 0, h); g.addColorStop(0, 'rgba(1,10,24,0)'); g.addColorStop(1, 'rgba(1,10,24,.9)');
      c.fillStyle = g; c.fillRect(0, h - 230 * u, w, 230 * u);
      drawRecBadge(c, 24 * u, 24 * u, 1.7 * u);   // big enough to read on a phone
      c.textAlign = 'center';
      if (ii.name) {
        c.font = `900 ${46 * u}px "Segoe UI",system-ui,sans-serif`; c.fillStyle = '#ffffff'; c.fillText(ii.name, w / 2, h - 140 * u);
        c.font = `800 ${32 * u}px "Segoe UI",system-ui,sans-serif`; c.fillStyle = '#ffd76a';
        c.fillText(`⚖ ${ii.scales || 0} scales   ⚔ ${ii.kills || 0} kills${ii.rank ? `   #${ii.rank}` : ''}`, w / 2, h - 82 * u);
      }
    } else {
      if (ii.name) {
        c.textAlign = 'left'; c.font = `800 ${16 * u}px "Segoe UI",system-ui,sans-serif`;
        const t = `${ii.name} · ⚖ ${ii.scales || 0} · ⚔ ${ii.kills || 0}${ii.rank ? ` · #${ii.rank}` : ''}`;
        const tw = c.measureText(t).width;
        c.fillStyle = 'rgba(1,10,24,.65)'; c.fillRect(10 * u, h - 40 * u, tw + 20 * u, 30 * u);
        c.fillStyle = '#ffffff'; c.fillText(t, 20 * u, h - 25 * u);
      }
      drawRecBadge(c, 12 * u, 12 * u, u);
    }
  }
  // a highlight: hand back the longest running segment and keep recording (that slot restarts)
  grab() {
    if (!this.on) return Promise.resolve(null);
    const best = this.recs.filter(Boolean).sort((a, b) => a.t0 - b.t0)[0];
    if (!best || performance.now() - best.t0 < 1500) return Promise.resolve(null);
    return new Promise(res => { best.keep = res; clearTimeout(best.timer); this.roll(best); });
  }
  // stop and hand back the longest recent segment (resolves null if there is none)
  finish() {
    if (!this.on) return Promise.resolve(null);
    const live = this.recs.filter(Boolean).sort((a, b) => a.t0 - b.t0), best = live[0];
    this.on = false; clearTimeout(this.stagger); this.recs = [];
    return new Promise(res => {
      if (!best) { res(null); return; }
      // stop every segment; keep the longest one that actually holds video (an encoder can come back empty)
      const out = new Array(live.length); let left = live.length;
      const done = () => { if (--left === 0) res(out.find(Boolean) || null); };
      live.forEach((r, i) => {
        clearTimeout(r.timer);
        r.keep = b => { out[i] = b && b.size > 1000 ? b : null; done(); };
        try { r.mr.stop(); } catch (e) { r.keep = null; done(); }
      });
      this.endStream();
    });
  }
  stop() {
    this.on = false; clearTimeout(this.stagger);
    for (const r of this.recs) if (r) { clearTimeout(r.timer); try { r.mr.stop(); } catch (e) { /* ignore */ } }
    this.recs = []; this.endStream();
  }
  endStream() {
    const s = this.stream; this.stream = null;
    if (s) setTimeout(() => s.getTracks().forEach(t => t.stop()), 1000);   // let the recorders flush first
  }
}
const PROVIDER_NAME = { facebook: 'Facebook', tiktok: 'TikTok' };
// pellets and scale orbs are drawn 12% bigger than their size on the wire (looks only: eating is decided by the server)
const PELLET_DRAW_K = 1.12;
// kill-streak announcements: [title, subtitle(e), hue, highlight rank (bigger = better clip), sound]
const STREAKS = {
  double: ['DOUBLE KILL!', () => 'Two in a row', 45, 1, 'streak'],
  triple: ['TRIPLE KILL!', () => 'Three in a row', 30, 2, 'streak2'],
  rampage: ['RAMPAGE!', () => 'Four in a row', 12, 3, 'streak2'],
  unstoppable: ['UNSTOPPABLE!', e => `${e.n} kills in a row`, 330, 4, 'streak2'],
  spree: ['KILLING SPREE!', () => '5 kills this life', 50, 1, 'streak'],
  dominating: ['DOMINATING!', () => '10 kills this life', 280, 2, 'streak2'],
  godlike: ['GODLIKE!', () => '20 kills this life', 300, 3, 'streak2'],
  legendary: ['LEGENDARY!', () => '30 kills this life', 320, 4, 'streak2'],
  giant: ['GIANT SLAYER!', e => `${e.v} was twice your size`, 20, 2, 'streak2'],
  boss: ['BOSS SLAYER!', e => `You took down ${e.v}`, 48, 5, 'boss'],
  king: ['KING OF THE SEA!', () => 'You are #1 in this ocean', 48, 4, 'streak2'],
};
// species (by style index) whose own fins replace the default fin on that side
// body flex: the spine stays straight in front of SPINE_PIVOT (× R) and curves behind it, up to the tail root
const BEND_MAX = 0.4, SPINE_PIVOT = 0.8, SPINE_LEN = 2.1, BODY_STRIPS = 12;   // flex starts just behind the eye
// swim wave: phase lag head → tail (rad over the flexible part), so the undulation visibly travels down the body
// the swim wave only bends the rear half (from WAVE_PIVOT × R back): a real fish's front half stays almost still and
// the push comes from the tail stalk + tail fin. Turns still curl the whole body from just behind the eye (SPINE_PIVOT).
const WAVE_K = 2.8, WAVE_PIVOT = 0.1, WAVE_LEN = 1.4;
// sideways offset of the spine at local x (fish frame, x forward): turn bend + a swim wave running head → tail
// whose amplitude grows toward the tail (like a real fish) and with how hard the fish is swimming (f.swimAmp)
function swimWave(f, x) {   // the swim-wave part alone; reaches past the body so the tail fin can ride the same wave
  const R = f.R, w = clamp((WAVE_PIVOT * R - x) / (WAVE_LEN * R), 0, 1.7);
  return R * (f.swimAmp ?? 1) * 0.09 * w * w * w * Math.sin(f.swim + 0.4 - WAVE_K * w);   // w³: mid-body barely moves, the tail stalk swings
}
const bendY = (f, x) => { const u = clamp((SPINE_PIVOT * f.R - x) / (SPINE_LEN * f.R), 0, 1.15); return f.R * u * u * (f.bend || 0); };
function spineY(f, x) { return bendY(f, x) + swimWave(f, x); }
// camera zoom-out per unit of radius: PC ZOOM_GROW, touch TOUCH_ZOOM_GROW. Since 2026-12-19 it zooms out less (was 0.012 / 0.019):
// a 700-scale fish zoomed out to 0.28 and swam across the screen at a third of a fresh fish's speed (it felt slower and
// slower the longer you played); now 0.40 on a PC (0.30 on touch). Touch camera: look-ahead share of the way to the screen edge,
// and how far past the screen (world px) the server sends fish so off-screen threats can be shown as edge arrows
const ZOOM_GROW = 0.0068, TOUCH_ZOOM_GROW = 0.0108, LOOK_AHEAD = 0.4, RADAR_MARGIN = 250;
const OWN_FIN_TOP = new Set([1, 6, 10, 12, 18, 19, 20]), OWN_FIN_BOTTOM = new Set([6, 12, 19, 20]);
const escHTML = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/* =====================================================================
   Client game: networking, interpolation, effects, rendering, HUD
   ===================================================================== */
class Game {
  constructor() {
    this.canvas = document.getElementById('c');
    // opaque: every frame paints the whole background, so the browser needn't blend the canvas with the page behind it
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    // the browser can drop the GPU canvas (driver reset, alt-tab, low video memory): rebuild the sprites when it comes back
    this.bindCanvas();
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    // starting quality: weak hardware (4 GB Chromebooks, low-end laptops) starts a step or two down, so the first seconds
    // don't stutter while trackPerf measures; a level this device settled on last visit wins (trackPerf still moves it)
    const mem = navigator.deviceMemory || 0, cores = navigator.hardwareConcurrency || 0;
    let q = coarse ? 1 : 0;
    if ((mem && mem <= 4) || (cores && cores <= 4)) q = Math.max(q, 1);
    if ((mem && mem <= 2) || (cores && cores <= 2)) q = Math.max(q, 2);
    try { const s = localStorage.getItem('spearfish_q'); if (s !== null && QUALITY[+s]) q = +s; } catch (e) { /* ignore */ }
    this.quality = q; this.qual = QUALITY[q];
    this.perf = { avg: 16.7, check: 0, good: 0, fails: QUALITY.map(() => 0), fps: 60, showFps: /[?&]fps\b/.test(location.search) };   // hidden until Ctrl+F (or ?fps in the address)
    this.promo = /[?&]promo\b/.test(location.search);   // trailer filming: no HUD (see drawHUD)
    if (this.promo) document.body.classList.add('promo');
    this.detailSet = new Set(); this.drawList = [];
    this.resize(); addEventListener('resize', () => this.resize());
    this.time = 0; this.state = 'menu';
    this.fish = []; this.fishMap = new Map(); this.items = []; this.itemMap = new Map();   // items: the same objects as itemMap, each knows its index (it._i)
    this.torpedoes = []; this.torpMap = new Map(); this.particles = []; this.texts = [];
    this.rocks = []; this.names = new Map();
    this.cam = { x: WORLD.w / 2, y: WORLD.h / 2, zoom: 0.6, shake: 0, ox: 0, oy: 0 };
    this.camTarget = null; this.player = null; this.myId = 0; this.banner = null; this.gainText = null;
    this.whirl = { x: WORLD.w / 2, y: WORLD.h / 2, r: 1300, rot: 0 };
    this.lb = { top: [], n: 0, h: 0, me: 0, mm: { f: [], t: [] } };
    this.zoneS = this.zoneT = WORLD.w; this.frenzy = null; this.tip = null; this.tipGap = 1; this.aliveT = 0;
    try { this.tipsSeen = new Set(JSON.parse(localStorage.getItem('spearfish_tips') || '[]')); } catch (e) { this.tipsSeen = new Set(); }
    try { this.vn = localStorage.getItem('spearfish_lang') === 'vi'; } catch (e) { this.vn = false; }   // refreshed from the server's IP check in initLang()
    this.deathTimer = -1; this.death = null;
    this.selectedHue = SKIN_HUES[0];
    this.aimAngle = 0; this.lastSend = 0; this.ping = 0; this.toff = undefined; this.roomId = 0; this.interp = INTERP;
    this.motes = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), z: rand(0.2, 1), s: rand(0.6, 2) }));
    this.sound = new Sound();
    this.ads = new Ads(on => this.sound.setHush('ad', on));
    if (onCG) this.ads.setupCG();
    this.input = new Input(this);
    this.rec = ReplayRecorder.supported() ? new ReplayRecorder() : null;
    try { this.recOn = !!this.rec && localStorage.getItem('spearfish_rec') !== '0'; } catch (e) { this.recOn = !!this.rec; }
    try { this.recFmt = localStorage.getItem('spearfish_recfmt') === 'tall' ? 'tall' : 'wide'; } catch (e) { this.recFmt = 'wide'; }
    this.clips = []; this.clipSel = -1; this.myKills = 0;
    // invite link /r/<code>: join that room (the address bar goes back to / so a refresh doesn't stick to it)
    const inv = location.pathname.match(/^\/r\/([A-Za-z0-9]{3,12})$/);
    this.roomCode = inv ? inv[1].toUpperCase() : null; this.invited = !!inv;
    if (inv) try { history.replaceState(null, '', '/' + location.search + location.hash); } catch (e) { /* ignore */ }
    this.readLoginReturn();
    this.store = new Store(this);
    this.setupUI();
    if (onCG) this.setupCG(); else this.connect();
    this.last = performance.now();
    this.fpsCap = !/[?&]uncapped\b/.test(location.search);
    requestAnimationFrame(t => this.loop(t));
  }

  // CrazyGames "disable chat" setting (e.g. younger players): other players' typed names are shown as "Player"
  hideName(id, human) { return onCG && !!human && id !== this.myId && CG.disableChat; }

  /* ---------- CrazyGames build (public/crazygames.js); the website never gets here ---------- */
  setupCG() {
    const pn = document.getElementById('privNote'); if (pn) pn.classList.remove('hidden');   // CrazyGames: data notice in the menu
    CG.ready.then(ok => {
      // invite links come from the SDK (CrazyGames' own link, ?room=): without it the buttons would do nothing, so hide them
      if (!ok) for (const id of ['inviteBtn', 'inviteBtn2']) { const b = document.getElementById(id); if (b) b.style.display = 'none'; }
      if (ok) {
        CG.loading(true);
        // opened from a CrazyGames invite link / the "join" button: that room
        const r = CG.inviteParam('room');
        if (r && /^[A-Za-z0-9]{3,12}$/.test(r)) { this.roomCode = r.toUpperCase(); this.invited = true; }
        CG.onJoinRoom(code => {   // a friend's room picked in the CrazyGames UI while the game is open: reconnect into it
          if (!code || !/^[A-Za-z0-9]{3,12}$/.test(code) || code.toUpperCase() === this.roomCode) return;
          this.roomCode = code.toUpperCase(); this.invited = true;
          if (this.ws) this.ws.close();
        });
        // CrazyGames' own device type decides the controls (its docs: not touch detection); a real mouse still switches
        const dev = CG.deviceType;
        if (dev === 'desktop') this.input.setTouchMode(false);
        else if (dev === 'mobile' || dev === 'tablet') this.input.setTouchMode(true);
        this.initLang();   // now from CrazyGames' locale
        this.sound.setHush('cg', CG.muteAudio);
        CG.onSettings(st => this.sound.setHush('cg', !!(st && st.muteAudio)));
        CG.onLogin(() => { this.cgAuthed = false; this.cgAuth(); });
      }
      this.connect();
    });
  }
  // CrazyGames account: the server checks the token and links it to this player's account (server/crazygames.js)
  async cgAuth() {
    if (!CG.ok || this.cgAuthed || !this.profile) return;
    this.cgAuthed = true;
    const u = this.cgUser = await CG.user();
    if (!u) {
      // logged out on CrazyGames (that reloads the page): don't keep showing the last CrazyGames account on this device
      if (this.profile.links.crazygames) { try { localStorage.removeItem('spearfish_token'); } catch (e) { /* ignore */ } if (this.ws) this.ws.close(); }
      this.updateAcctUI(); return;
    }
    // logged in on CrazyGames: play under the CrazyGames username, so friends recognise each other (CrazyGames requirement)
    const ni = document.getElementById('nameInput');
    if (ni && u.username) ni.value = sanitizeName(u.username);
    this.updateAcctUI();
    // every start, even when this device's account is already linked: it may be linked to a different CrazyGames user
    // (shared computer). The server checks the token and switches to the right account (server/index.js 'cgAuth').
    const jwt = await CG.token();
    if (jwt) this.sendJSON({ t: 'cgAuth', jwt });
  }

  /* ---------- networking ---------- */
  connect() {
    const base = SERVER_ORIGIN.replace(/^http/, 'ws');   // http → ws, https → wss
    // v=2: the server sends each snapshot with its JSON (names, events, leaderboard) in front, as one binary frame
    const ws = this.ws = new WebSocket(`${base}/ws?v=2${this.roomCode ? '&r=' + this.roomCode : ''}`);
    ws.binaryType = 'arraybuffer';
    this.setNet('Connecting…');
    ws.onopen = () => {
      this.retry = 0; this.setNet('');
      // our account (stars + unlocked species) is kept by the server; this browser only remembers the secret token
      let token = null; try { token = localStorage.getItem('spearfish_token'); } catch (e) { /* ignore */ }
      this.cgAuthed = false;
      this.sendJSON({ t: 'hello', token, did: deviceId(), pf: onCG ? 'crazygames' : undefined }); this.pingTimer = setInterval(() => this.sendJSON({ t: 'ping', c: performance.now() }), 2000); };
    ws.onmessage = e => {
      // when the message reached the page (not when this busy main thread got to it): keeps a slow frame out of the ping
      const now = performance.now(), ts = e.timeStamp; this._rxT = ts > now - 1000 && ts <= now ? ts : now;
      const d = e.data;
      if (typeof d === 'string') this.onJSON(JSON.parse(d));
      else if (new Uint8Array(d, 0, 1)[0] === MSG_SNAP_J) {   // JSON first (as it used to arrive just before), then the snapshot
        const n = new DataView(d).getUint32(1, true);
        this.onJSON(JSON.parse(UTF8.decode(new Uint8Array(d, 5, n)))); this.onSnapshot(d, 5 + n);
      } else this.onSnapshot(d, 0);
      this._netMs = (this._netMs || 0) + performance.now() - now;   // decoding network messages (shown on the F readout)
    };
    ws.onclose = () => {
      clearInterval(this.pingTimer); CG.gameplay(false); CG.leftRoom();
      this.resetWorld();
      if (this.state === 'playing' || this.state === 'dying' || this.state === 'joining') this.backToMenu();
      const wait = Math.min(5000, 600 * 1.6 ** (this.retry = (this.retry || 0) + 1)) * (0.75 + Math.random() * 0.5);
      this.setNet(`Disconnected from server · reconnecting in ${Math.round(wait / 1000)} s…`);
      setTimeout(() => this.connect(), wait);
    };
  }
  setNet(msg) { const el = document.getElementById('net'); if (el) { el.textContent = msg; el.style.display = msg ? 'block' : 'none'; } }
  sendJSON(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  resetWorld() {
    this.fish = []; this.fishMap.clear(); this.items = []; this.itemMap.clear(); this.torpedoes = []; this.torpMap.clear();
    this.player = null; this.myId = 0; this.toff = undefined; this.toffS = undefined;
  }
  onJSON(m) {
    if (m.t === 'b') { for (const x of m.l) this.onJSON(x); return; }   // several messages batched into one
    switch (m.t) {
      case 'welcome':
        this.roomId = m.room; this.whirl.x = m.whirl.x; this.whirl.y = m.whirl.y; this.whirl.r = m.whirl.r;
        this.rocks = m.rocks.map(([x, y, r, seed]) => { const o = { x, y, r, seed }; o.sprite = this.rockSprite(o); return o; });
        break;
      case 'joined':
        this.myId = m.id; this.state = 'playing'; this.deathTimer = -1; this.death = null; this.aliveT = 0; this.tip = null; this.tipGap = 1;
        this.startTut(); if (this.tut) Object.assign(this.tut, { t: 0, ok: 0, s0: -1 });   // a death mid-tutorial: carry on at the same step
        this.input.firePressed = false;
        this.resetClips(); this.lastRid = null; this.myKills = 0; this.lastKillT = 0; this.updateShareUI();
        if (this.rec && this.recOn) this.rec.start(this.canvas, this.recFmt);
        this.showBanner('DIVE IN!', 'Spear bellies, tow torpedoes, grow huge', 195);
        CG.gameplay(true);
        this.showTouchUI(this.input.touchMode);
        break;
      case 'names':
        for (let [id, name, human, cos] of m.l) {
          if (this.hideName(id, human)) name = 'Player';
          this.names.set(id, { name, human: !!human, cos: cos || null });
          const f = this.fishMap.get(id); if (f) { f.name = name; f.human = !!human; f.cos = cos || null; }
        }
        break;
      case 'room':
        this.roomCode = m.code;
        if (m.want && !m.ok && this.invited) this.shopMsg('That room is full or closed, so you are in a new one. Invite your friends again!', false);
        else if (m.want && m.ok && this.invited) this.shopMsg('You joined your friend\'s room 🎉', true);
        this.invited = false;
        this.updateRoomInfo(m.players);
        CG.room(m.code);
        break;
      case 'storeRes': this.store.onResult(m); break;
      case 'checkoutRes': this.store.onCheckout(m); break;
      // events and our death happen on the server at "now"; the world is drawn INTERP s in the past, so hold them
      // back by INTERP: a kill then shows when the spear tip actually reaches the belly on screen
      case 'ev': setTimeout(() => { for (const e of m.e) this.onEvent(e); }, this.interp * 1000); break;
      case 'lb': this.lb = m; if (m.mm && m.mm.a) { this.radar = Uint8Array.from(atob(m.mm.a), ch => ch.charCodeAt(0)); this.radarV = (this.radarV || 0) + 1; } this.onLbExtras(m); break;   // radar comes every other lb: keep the last one
      // our death: while it is held back, slide the picture from "your time line" (predicted you, extrapolated
      // neighbours) back to the server's own past view, so it shows the spear point really in the belly
      case 'died': if (this.state === 'playing') this._dieT0 = performance.now() / 1000; setTimeout(() => { this._dieT0 = 0; this.onDied(m); }, this.interp * 1000); break;
      case 'pong': {   // median of the last 5 readings: one slow frame on the phone doesn't show up as a ping spike
        const pg = this._pings || (this._pings = []); pg.push(Math.max(0, (this._rxT || performance.now()) - m.c)); if (pg.length > 5) pg.shift();
        this.ping = Math.round([...pg].sort((x, y) => x - y)[pg.length >> 1]);
        break;
      }
      case 'profile':
        try { localStorage.setItem('spearfish_token', m.token); } catch (e) { /* ignore */ }
        this.profile = {
          id: m.id, stars: m.stars, owned: new Set(m.owned), name: m.name, links: m.links || {}, providers: m.providers || [],
          best: m.best, games: m.games || 0, kills: m.kills || 0, runs: m.runs || [],
        };
        if (m.gained !== undefined) { this.lastGain = m.gained; this.lastPlay = m.playBonus || 0; this.lastGameNo = m.gameNo || 0; this.updateDeathStars(); }
        if (m.rid) { this.lastRid = m.rid; this.updateShareUI(); }
        this.prof = { ...m, stars: m.stars };
        this.ads.setup(m.ads);
        if (!this.ads.cfg) this.prof.ads = null;      // the app, CrazyGames (its own ads) or a server without ads: don't sell "Remove ads" here
        if (m.vipBonus) this.lastGainVip = m.vipBonus;
        if (m.paid) { this.sfx('evolve'); this.shopMsg(`Payment received: you now have ${m.stars.toLocaleString()} ★`, true); this.store.msg('Payment received, thank you! ★ added.', true); }
        this.updateShopUI(); this.updateAcctUI(); this.store.render(); this.updateEmoteBar();
        if (this.loginNote) { this.shopMsg(...this.loginNote); this.loginNote = null; }
        if (!this._firstProfile) {   // first profile of this visit: a brand-new player skips the menu (and any pop-up)
          this._firstProfile = true;
          if (this.state === 'menu' && !this.guideSeen() && !(APP_SERVER && !onCG)) this._newPlayer = true;
        }
        this.updateDaily();
        if (onCG) {
          const first = !this._cgLoaded;
          if (first) { this._cgLoaded = true; CG.loading(false); }   // the game is ready to play
          // after cgAuth: a logged-in CrazyGames player starts under their CrazyGames username
          this.cgAuth().finally(() => {
            if (first && this.state === 'menu' && (this._newPlayer || CG.instantMultiplayer)) this.start();   // straight in
          });
        } else if (this._newPlayer && !this._autoStarted && this.state === 'menu') { this._autoStarted = true; this.start(); }
        break;
      case 'adRes':
        if (m.ok) { this.sfx('evolve'); this.adBonus = m.stars; this.updateDeathStars(); }
        else this.shopMsg(m.err === 'limit' ? 'That\'s all the ad bonuses for today. Come back tomorrow!' : 'Could not add the bonus', false);
        break;
      case 'dailyRes':
        if (m.ok) { this.sfx('evolve'); this.dailyMsg(`+${m.stars} ★ collected! Come back tomorrow for more.`, true); setTimeout(() => this.openDaily(false), 1600); }
        else this.dailyMsg(m.err === 'claimed' ? 'Already collected today. Come back tomorrow!' : 'Could not collect', false);
        break;
      case 'loginUrl':
        if (m.url) location.href = m.url;
        else this.shopMsg(`${PROVIDER_NAME[m.provider] || 'That'} login is not set up on this server yet (needs FACEBOOK_APP_ID / SECRET, see README)`, false);
        break;
      case 'shop':
        if (m.ok) { this.sfx('evolve'); this.shopMsg(`${STYLES[m.style]} unlocked!`, true); }
        else this.shopMsg(m.err === 'not-enough-stars' ? `Not enough ★ for ${STYLES[m.style]}` : 'Could not unlock', false);
        break;
    }
  }
  onSnapshot(buf, base) {
    const v = new DataView(buf); let o = base;
    if (v.getUint8(o) !== MSG_SNAP) return; o += 1;
    const st = v.getFloat64(o, true); o += 8;
    this._lastSt = st;   // echoed to the server (k) in every input: it paces snapshots to what this link can carry
    const nowS = performance.now() / 1000, off = nowS - st;
    if (this.toff === undefined || off < this.toff) this.toff = off; else this.toff += (off - this.toff) * 0.02;   // track the fastest delivery
    // how late this one came compared with the fastest (jitter): an envelope that rises at once and sinks slowly
    const late = off - this.toff, j = this._jit ?? 0.02;
    // spacing of the snapshots (1/30 s, wider when the server paces a slow link): the interpolation must cover it
    if (this._stPrev !== undefined && st > this._stPrev) { const g = Math.min(0.5, st - this._stPrev); this._gapS = this._gapS === undefined ? g : this._gapS + (g - this._gapS) * (g > this._gapS ? 0.3 : 0.05); }
    this._stPrev = st;
    this._jit = late > j ? j + (late - j) * 0.5 : j + (late - j) * 0.01;
    { const N = this._netT || (this._netT = { gap: 0, g100: 0, late: 0, newest: 0 });   // for the 'perf' report: snapshot gaps
      if (this._snapAt) { const g = (nowS - this._snapAt) * 1000; if (g > N.gap) N.gap = g; if (g > 100) N.g100++; }
      if (late * 1000 > N.late) N.late = late * 1000; this._snapAt = nowS; if (st > N.newest) N.newest = st; }
    const myId = v.getUint16(o, true); o += 2;
    const camX = v.getFloat32(o, true); o += 4; const camY = v.getFloat32(o, true); o += 4;
    const myScales = v.getUint32(o, true); o += 4; const myProg = v.getFloat32(o, true); o += 4; const myTow = v.getUint8(o); o += 1; const mySta = v.getUint8(o); o += 1;
    this.camTarget = { x: camX, y: camY };
    if (myId && this.state === 'playing') this.myId = myId;
    // fish
    const nF = v.getUint16(o, true); o += 2;
    const seen = this._seen || (this._seen = new Set()); seen.clear();
    for (let i = 0; i < nF; i++, o += FISH_BYTES) {
      const id = v.getUint16(o, true);
      let f = this.fishMap.get(id);
      if (!f) {
        f = new CFish(id); this.fishMap.set(id, f); this.fish.push(f);
        const nm = this.names.get(id); if (nm) { f.name = nm.name; f.human = nm.human; f.cos = nm.cos; }
      }
      seen.add(id);
      if (f.goneAt) { f.goneAt = 0; f.buf.length = 0; }   // came back into view: start a fresh track
      const x = v.getUint16(o + 2, true) / NET.POSQ, y = v.getUint16(o + 4, true) / NET.POSQ;
      const a = dqAng16(v.getUint16(o + 6, true)), R = v.getUint16(o + 8, true) / NET.RQ;
      f.buf.push({ t: st, x, y, a, R, arr: performance.now() / 1000 });   // arr: when it reached us (own-fish prediction)
      if (f.buf.length > 12) f.buf.shift();
      f.scales = v.getUint16(o + 10, true); f.level = levelOf(f.scales);
      f.hue = dqHue(v.getUint8(o + 12)); f.style = v.getUint8(o + 13);
      const fl = v.getUint8(o + 14);
      f.dashing = !!(fl & 1); f.iframes = fl & 2 ? 1 : 0; f.human = !!(fl & 4);
      const flash = v.getUint8(o + 15) / 255 * 0.3; if (flash > f.flash) { if (flash > 0.28) f.bellyHitT = 0.9; f.flash = flash; }   // 0.3 = belly strike (0.25 = a bump)
      f.isPlayer = id === this.myId && id !== 0;
    }
    // a fish missing from the snapshot (killed, or out of view) stays until the delayed picture reaches this
    // moment (see updateEntities), so it doesn't vanish INTERP s before its death is drawn
    for (const f of this.fish) if (!seen.has(f.id) && !f.goneAt) f.goneAt = st;
    this.player = this.myId ? this.fishMap.get(this.myId) || null : null;
    if (this.player) { this.player.scales = myScales; this.player.progress = myProg; this.player.towed = myTow ? { value: myTow } : null; this.player.stamina = (mySta & 127) / 127; this.player.level = levelOf(myScales);
      // stamina alerts: ran dry -> "OUT OF BREATH!" + buzz (+ a short vibration on Android); refilled enough -> "BOOST READY"
      const p = this.player, tired = mySta >= 128;
      if (tired && !p.tired && this.state === 'playing') {
        this.text(p.x, p.y - p.R * 2.3, 'OUT OF BREATH!', '#ff8a5c', 18, 1.3); this.sfx('deny'); this.tiredAt = this.time;
        try { if (this.input.touchMode && navigator.vibrate) navigator.vibrate(80); } catch {}
      } else if (!tired && p.tired && this.state === 'playing') this.text(p.x, p.y - p.R * 2.3, 'BOOST READY', '#7fe3ff', 14, 0.9);
      p.tired = tired;
    }
    // torpedoes
    const nT = v.getUint16(o, true); o += 2;
    const tseen = this._tseen || (this._tseen = new Set()); tseen.clear();
    for (let i = 0; i < nT; i++, o += TORP_BYTES) {
      const id = v.getUint16(o, true);
      let t = this.torpMap.get(id);
      if (!t) { t = { id, buf: [], x: 0, y: 0, angle: 0, bob: rand(0, TAU), state: 'IDLE', value: 5, r: 10, ownerId: 0, owner: null }; this.torpMap.set(id, t); this.torpedoes.push(t); }
      tseen.add(id);
      const x = v.getUint16(o + 2, true) / NET.POSQ, y = v.getUint16(o + 4, true) / NET.POSQ, a = dqAng8(v.getUint8(o + 6));
      const state = TORP_STATES[v.getUint8(o + 7)] || 'IDLE';
      if (state !== t.state) t.buf.length = 0;                       // a state change is a jump (hooked, fired): don't smear it
      t.state = state; t.value = v.getUint8(o + 8); t.r = torpedoRadius(t.value); t.ownerId = v.getUint16(o + 9, true);
      t.buf.push({ t: st, x, y, a, R: 0 }); if (t.buf.length > 12) t.buf.shift();
    }
    if (this.torpedoes.some(t => !tseen.has(t.id))) this.torpedoes = this.torpedoes.filter(t => { if (tseen.has(t.id)) return true; this.torpMap.delete(t.id); return false; });
    // items (delta)
    const nA = v.getUint16(o, true); o += 2;
    for (let i = 0; i < nA; i++, o += ADD_BYTES) {
      const id = v.getUint32(o, true), x = v.getUint16(o + 4, true) / NET.POSQ, y = v.getUint16(o + 6, true) / NET.POSQ;
      const kind = v.getUint8(o + 8), h = dqHue(v.getUint8(o + 9)), size = v.getUint8(o + 10) / 10 * PELLET_DRAW_K, left = v.getUint8(o + 11);
      const it = { id, x, y, tx: x, ty: y, h, size, phase: rand(0, TAU), kind: kind === 2 ? 'orb' : 'plankton', rich: kind === 1,
        ttl: kind === 3 ? Math.max(0.5, left) : 0, life: left >= 255 ? Infinity : Math.max(1, left), age: 0, rot: rand(0, TAU), spin: rand(-1.6, 1.6) };   // left 255 = stays until eaten
      // kept in place (no new array per snapshot = no GC hitches): a new item goes on the end, see the removal below
      const old = this.itemMap.get(id);
      if (old) { it._i = old._i; this.items[it._i] = it; } else { it._i = this.items.length; this.items.push(it); }
      this.itemMap.set(id, it);
    }
    const nM = v.getUint16(o, true); o += 2;
    for (let i = 0; i < nM; i++, o += MOVE_BYTES) {
      const it = this.itemMap.get(v.getUint32(o, true));
      if (it) { it.tx = v.getUint16(o + 4, true) / NET.POSQ; it.ty = v.getUint16(o + 6, true) / NET.POSQ; }
    }
    const nG = v.getUint16(o, true); o += 2;
    for (let i = 0; i < nG; i++, o += GONE_BYTES) {   // removed by moving the last item into its slot
      const id = v.getUint32(o, true), it = this.itemMap.get(id); if (!it) continue;
      this.itemMap.delete(id);
      const last = this.items.pop();
      if (last !== it) { this.items[it._i] = last; last._i = it._i; }
    }
    // trailer (newer servers): my fish's knock drift, for predictSelf
    if (o + 4 <= buf.byteLength && this.player && this.player.buf.length) {
      const e = this.player.buf[this.player.buf.length - 1];
      if (e.t === st) {
        e.kx = v.getInt16(o, true); e.ky = v.getInt16(o + 2, true);
        if (o + 8 <= buf.byteLength) { e.svx = v.getInt16(o + 4, true); e.svy = v.getInt16(o + 6, true); }   // exact swim velocity
      }
    }
  }
  // send controls (~60 Hz, and at once when firing)
  sendInput(force) {
    const now = performance.now();
    // food: just the screen (centred on the camera via ox/oy); fish + torpedoes also rd further out (server side)
    const hw = Math.round(this.w / 2 / this.cam.zoom + 120), hh = Math.round(this.h / 2 / this.cam.zoom + 120);
    const ox = Math.round(this.cam.lx || 0), oy = Math.round(this.cam.ly || 0), rd = this.input.touchMode ? RADAR_MARGIN : 0;
    if (this.state !== 'playing' || !this.player) {
      if (now - this.lastSend > 500) { this.lastSend = now; this.sendJSON({ t: 'view', hw, hh, ox, oy, rd, k: +(this._lastSt || 0).toFixed(3) }); }
      return;
    }
    const c = this.ctrl, ls = this._sent || (this._sent = { a: 9, th: -1, d: -1, aim: 9 });
    const changed = Math.abs(angDiff(ls.a, c.angle)) > 0.004 || Math.abs(ls.th - c.throttle) > 0.02 || ls.d !== (c.dash ? 1 : 0) || Math.abs(angDiff(ls.aim, c.aim)) > 0.01;
    // at most ~33 inputs/s (was every 15 ms, ~60-66/s: twice what the server needs with 30 Hz snapshots; every input is
    // a socket read on the main thread plus a message to the room). The newest input is always the one applied.
    // a slow link (high ping): fewer, so the inputs don't queue on a weak 4G uplink either (the newest one wins anyway)
    const gap = OLDNET ? 15 : this.ping > 300 ? 66 : this.ping > 150 ? 45 : 30;
    if (!force && (now - this.lastSend < gap || (!changed && now - this.lastSend < 100))) return;
    this.lastSend = now; ls.a = c.angle; ls.th = +c.throttle.toFixed(2); ls.d = c.dash ? 1 : 0; ls.aim = c.aim;
    this.sendJSON({ t: 'in', a: +c.angle.toFixed(3), th: +c.throttle.toFixed(2), d: c.dash ? 1 : 0, f: c.fire ? 1 : 0, aim: +c.aim.toFixed(3), hw, hh, ox, oy, rd, k: +(this._lastSt || 0).toFixed(3) });
    c.fire = false;
  }
  // one-hand mode: fire the towed torpedo by itself once a fish is in range ahead (within ~35 deg of the heading),
  // aimed where that fish will be when the torpedo gets there. Returns the aim angle, or null (hold fire).
  autoAim(p) {
    const range = SH.TORPEDO_RANGE - 60, cone = 0.6;
    let best = null, bestScore = Infinity;
    for (const f of this.fish) {
      if (f === p || !f.alive || f.goneAt) continue;
      const dx = f.x - p.x, dy = f.y - p.y, d = Math.hypot(dx, dy) - f.R * 0.5;
      if (d > range || d < p.R * 1.4) continue;
      const off = Math.abs(angDiff(p.angle, Math.atan2(dy, dx)));
      if (off > cone) continue;
      const score = d * (1 + off * 2);
      if (score < bestScore) { bestScore = score; best = f; }
    }
    if (!best) { this._autoT = 0; return null; }
    if (!this._autoT || this._autoId !== best.id) { this._autoT = this.time; this._autoId = best.id; return null; }
    if (this.time - this._autoT < 0.15) return null;          // the target must stay lined up for a moment
    this._autoT = 0;
    let vx = 0, vy = 0; const b = best.buf;                    // its velocity from the last two snapshots
    if (b && b.length > 1) { const z = b[b.length - 1], y = b[b.length - 2], dt = z.t - y.t; if (dt > 1e-3) { vx = (z.x - y.x) / dt; vy = (z.y - y.y) / dt; } }
    const lead = Math.hypot(best.x - p.x, best.y - p.y) / SH.TORPEDO_SPEED;
    return Math.atan2(best.y + vy * lead - p.y, best.x + vx * lead - p.x);
  }
  // mouse / touch -> desired heading, throttle, boost, fire (same feel as the single-player version)
  updatePlayerControl() {
    const p = this.player, inp = this.input, c = this.ctrl || (this.ctrl = { angle: 0, throttle: 1, dash: false, fire: false, aim: 0 });
    if (inp.touchMode) {
      if (inp.joy.active) {
        const dx = inp.joy.x - inp.joy.bx, dy = inp.joy.y - inp.joy.by, d = Math.hypot(dx, dy);
        if (d > 6) c.angle = Math.atan2(dy, dx);
        c.throttle = clamp(d / (inp.stickR * 0.8), 0.25, 1);
      } else c.throttle = 0.55;
      c.aim = inp.aim.active ? inp.aim.angle : p.angle;
    } else {
      const sx = (p.x - this.cam.x) * this.cam.zoom + this.w / 2, sy = (p.y - this.cam.y) * this.cam.zoom + this.h / 2;
      const dx = inp.mx - sx, dy = inp.my - sy, d = Math.hypot(dx, dy);
      if (d > 4) { c.angle = Math.atan2(dy, dx); c.aim = c.angle; }
      c.throttle = clamp((d - 8) / 150, 0.18, 1);
    }
    c.dash = inp.dash;
    let fire = false;
    if (inp.touchMode && inp.oneHand && p.towed && !inp.firePressed) { const a = this.autoAim(p); if (a !== null) { inp.firePressed = true; inp.fireAim = a; } }
    if (inp.firePressed) { if (inp.touchMode && inp.fireAim !== null) c.aim = inp.fireAim; c.fire = true; fire = true; }
    inp.firePressed = false; inp.fireAim = null;
    this.aimAngle = c.aim;
    this.sendInput(fire);
    this.predictSelf(p, this._dt || 0);
  }
  // Client-side prediction for your own fish (slither.io style): the server is authoritative, but waiting for it
  // (input -> server -> snapshot -> 0.1 s interpolation) made the head trail the mouse by ~150-200 ms.
  // So we start from the newest server snapshot and replay our own inputs that it can't include yet (sent within
  // the last ping + time since it arrived): turning at the same fishTurn rate and moving at the speed the server
  // last showed. A new snapshot that disagrees (knockback, aim assist...) is blended in over ~0.15 s, never snapped.
  predictSelf(p, dt) {
    const now = performance.now() / 1000, hist = this.inHist || (this.inHist = []);
    // replay the heading the SERVER has been sent (inputs go out at most every 30 ms, see sendInput), not the one
    // steered this frame: else every turn drifted from the server's answer and was pulled back each snapshot (shake)
    const ls = this._sent, sa = ls && ls.a !== 9 ? ls.a : this.ctrl.angle, sth = ls && ls.th >= 0 ? ls.th : this.ctrl.throttle;
    hist.push({ t: now, dt, a: sa, th: sth });   // + the throttle the server got: its turn rate depends on it
    while (hist.length && hist[0].t < now - 1) hist.shift();
    const buf = p.buf, last = buf && buf[buf.length - 1];
    if (!last || last.arr === undefined || dt <= 0) return;
    const prev = buf.length > 1 ? buf[buf.length - 2] : null;
    // velocity (a vector, not just a speed): the server's fish drifts sideways for a while after a turn (its sideways
    // speed fades at ~3/s), so moving the prediction straight along the heading was wrong on every turn and each new
    // snapshot pulled it back = the own fish shook while steering
    const vel = { x: 0, y: 0 };
    if (last.svx !== undefined) { vel.x = last.svx + (last.kx || 0); vel.y = last.svy + (last.ky || 0); }   // the server's own (newer servers)
    else if (prev && last.t > prev.t) {
      vel.x = (last.x - prev.x) / (last.t - prev.t); vel.y = (last.y - prev.y) / (last.t - prev.t);
      const m = Math.hypot(vel.x, vel.y); if (m > 900) { vel.x *= 900 / m; vel.y *= 900 / m; }
    }
    // timing: use the snapshot's server time mapped through the smoothed clock offset (toffS), NOT its raw arrival
    // time - arrivals jitter by ~+-8 ms on Windows timers, which made the replay window (and the camera) shake 30x/s.
    // The ping is smoothed too, so a new ping reading doesn't jolt the fish.
    const rawLat = Math.min(0.35, (this.ping || 60) / 1000);
    this._latS = this._latS === undefined ? rawLat : this._latS + (rawLat - this._latS) * Math.min(1, dt * 0.5);
    const dash = p.dashing, turnK = dash ? 0.9 : 1, lat = this._latS, toff = this.toffS ?? this.toff ?? 0;
    const kf = dash ? 7 : 5, kl = dash ? 7 : 3.2;   // the server's forward-speed ease and sideways damping (Fish.update)
    // the server moves a fish by its swim velocity plus a knock drift that fades at KNOCK_DECAY (sent for my fish in the
    // snapshot trailer): split it off, so a knock glides back here too instead of being turned into forward swimming
    const sim = (snap, v) => {
      let a = snap.a, x = snap.x, y = snap.y, kx = snap.kx || 0, ky = snap.ky || 0, vx = v.x - kx, vy = v.y - ky;
      const tgt = Math.hypot(vx, vy), from = snap.t + toff - lat;
      for (const h of hist) {
        if (h.t <= from) continue;
        // the server's turn rate, computed the same way: from the speed the fish swims for (SH.swimTarget) and its size
        const turn = SH.turnRate(p.R, SH.swimTarget(p.R, h.th, dash ? 1 : 0, true, p.towed ? p.towed.value : 0, p.scales)) * turnK;
        a += clamp(angDiff(a, h.a), -turn * h.dt, turn * h.dt);
        const hx = Math.cos(a), hy = Math.sin(a);
        let vf = vx * hx + vy * hy, vl = -vx * hy + vy * hx;
        vf += (tgt - vf) * Math.min(1, h.dt * kf); vl -= vl * Math.min(1, h.dt * kl);
        vx = hx * vf - hy * vl; vy = hy * vf + hx * vl;
        x += (vx + kx) * h.dt; y += (vy + ky) * h.dt;
        if (kx || ky) { const kd = Math.exp(-h.dt * SH.KNOCK_DECAY); kx *= kd; ky *= kd; }
      }
      return { x, y, a };
    };
    const r = sim(last, vel), e = p._err || (p._err = { x: 0, y: 0, a: 0 });
    if (p._predSnap && p._predSnap !== last) {           // a new snapshot: keep the picture continuous, fade the correction
      const o = sim(p._predSnap, p._predSpd);
      e.x += o.x - r.x; e.y += o.y - r.y; e.a += angDiff(r.a, o.a);
      const E = this._corrT || (this._corrT = { n: 0, sum: 0, max: 0, amax: 0 }), d = Math.hypot(o.x - r.x, o.y - r.y), da = Math.abs(angDiff(r.a, o.a));
      if (d < 300) { E.n++; E.sum += d; if (d > E.max) E.max = d; if (da > E.amax) E.amax = da; }   // for the 'perf' report
    }
    p._predSnap = last; p._predSpd = vel;
    if (Math.hypot(e.x, e.y) > 300) { e.x = 0; e.y = 0; e.a = 0; }   // respawn / teleport: jump
    const k = Math.exp(-dt * 7); e.x *= k; e.y *= k; e.a *= k;
    const ox = p.x, oy = p.y;
    p.x = r.x + e.x; p.y = r.y + e.y; p.angle = r.a + e.a;
    // the prediction knows nothing about other fish: keep it out of their bodies as drawn, like the server does
    // (else your spear visibly slides through a fish for a moment while you wiggle, until the server's answer arrives)
    // a fast swing can carry the spear right across a small fish between two frames: then stay where we were last frame
    // (the spear rests against the fish until the server pushes it aside)
    const sp = this._solidPrev;
    // push budget, as on the server (World.separate): per frame, at most PUSH_MAX px/s beyond how fast the fish really close in
    this._pushLeft = (SH.PUSH_MAX + (p.lastSpeed || 0) + this.nearSpeed(p)) * dt;
    if (sp && Math.abs(sp.x - p.x) + Math.abs(sp.y - p.y) < 150 && this.sweptThrough(p)) {   // (not across a respawn / teleport)
      const da = angDiff(p.angle, sp.a), dx = sp.x - p.x, dy = sp.y - p.y;
      e.a += da; e.x += dx; e.y += dy; p.angle += da; p.x += dx; p.y += dy;
    }
    if (sp && Math.abs(sp.x - p.x) + Math.abs(sp.y - p.y) < 150) { const push = this.sweptByOthers(p); if (push) { e.x += push.x; e.y += push.y; } }
    for (let i = 0; i < 2; i++) { const push = this.solidSelf(p); if (!push) break; e.x += push.x; e.y += push.y; }   // 2 rounds: one push can lead into another fish
    this.saveSolid(p);
    if (this._dieB > 0 && p._past) {   // dying: slide onto the server's past position (same time line as the killer now)
      const b = this._dieB; p.x += (p._past.x - p.x) * b; p.y += (p._past.y - p.y) * b; p.angle += angDiff(p.angle, p._past.a) * b;
    }
    p.lastSpeed += (Math.hypot(p.x - ox, p.y - oy) / dt - p.lastSpeed) * Math.min(1, dt * 10);
    p.px = p.x; p.py = p.y;
  }

  // the spear, in world space, and the other fish's body circles (x, y, r) as drawn
  spearOf(p) {
    const R = p.R, c = Math.cos(p.angle), sn = Math.sin(p.angle), sk = SH.snoutK(R);
    return { bx: p.x + c * R * 1.1, by: p.y + sn * R * 1.1, tx: p.x + c * R * sk, ty: p.y + sn * R * sk, c, sn };
  }
  circlesOf(f, out) {
    const fc = Math.cos(f.angle), fs = Math.sin(f.angle);
    for (let i = 0; i < BODY_CIRCLES.length; i++) {
      const [ox, oy, orr] = BODY_CIRCLES[i];
      out[3 * i] = f.x + fc * ox * f.R - fs * oy * f.R; out[3 * i + 1] = f.y + fs * ox * f.R + fc * oy * f.R; out[3 * i + 2] = orr * f.R;
    }
    return out;
  }
  // may my spear tip enter f's belly? (the server's spearMayEnter, without the cooldowns we don't know)
  mayEnterBelly(S, f) {
    const fc = Math.cos(f.angle), fs = Math.sin(f.angle);
    const lx = (S.tx - f.x) * fc + (S.ty - f.y) * fs, ly = -(S.tx - f.x) * fs + (S.ty - f.y) * fc;
    return S.c * -fs + S.sn * fc < SH.BELLY_DOT && ly > 0 && Math.abs(lx) < (SH.BELLY_ZONE.rx + 0.05) * f.R;
  }
  // did a body circle of a fish on screen cross my spear's shaft since last frame? (same test as the server's spearVsBody)
  sweptThrough(p) {
    const P = this._solidPrev, S = this.spearOf(p), tmp = this._circTmp || (this._circTmp = new Float64Array(BODY_CIRCLES.length * 3));
    const ex = S.tx - S.bx, ey = S.ty - S.by, L2 = ex * ex + ey * ey || 1, L = Math.sqrt(L2);
    const pex = P.tx - P.bx, pey = P.ty - P.by, pL2 = pex * pex + pey * pey || 1, pL = Math.sqrt(pL2);
    for (const f of this.drawList) {
      if (f === p || !f.alive || !f._sc || f._scN !== P.n) continue;
      if (f.R < p.R * 0.6) continue;   // a much smaller fish: the server's push budget lets a swinging spear slide over it, don't stall the turn
      const reach = (p.R + f.R) * SNOUT + 40;
      if (Math.abs(f.x - p.x) > reach || Math.abs(f.y - p.y) > reach) continue;
      if (this.mayEnterBelly(S, f)) continue;
      const cur = this.circlesOf(f, tmp), prv = f._sc;
      for (let i = 0; i < cur.length; i += 3) {
        const cx = cur[i], cy = cur[i + 1], r = cur[i + 2], px = prv[i], py = prv[i + 1];
        const sNow = (ex * (cy - S.by) - ey * (cx - S.bx)) / L, sPrev = (pex * (py - P.by) - pey * (px - P.bx)) / pL;
        if (sNow * sPrev >= 0 || Math.abs(sPrev) < r * 0.5) continue;
        const tNow = ((cx - S.bx) * ex + (cy - S.by) * ey) / L2, tPrev = ((px - P.bx) * pex + (py - P.by) * pey) / pL2;
        const tX = tPrev + (tNow - tPrev) * (sPrev / (sPrev - sNow)), slack = r / L;
        if (tX >= -slack && tX <= 1 + slack) return true;
      }
    }
    return false;
  }
  // is f's spear (base bx,by -> tip tx,ty) legitimately going into p's belly? (the server's spearMayEnter, no cooldowns)
  enteringBelly(f, tx, ty, p) {
    const pc = Math.cos(p.angle), ps = Math.sin(p.angle);
    const lx = (tx - p.x) * pc + (ty - p.y) * ps, ly = -(tx - p.x) * ps + (ty - p.y) * pc;
    return Math.cos(f.angle) * -ps + Math.sin(f.angle) * pc < SH.BELLY_DOT && ly > 0 && Math.abs(lx) < (SH.BELLY_ZONE.rx + 0.05) * p.R;
  }
  // did another fish's spear shaft pass across one of my body circles since last frame (it swung, or I moved fast)?
  // Then push me back to the side I came from, like the server does, instead of out through the far side.
  sweptByOthers(p) {
    const P = this._solidPrev; if (!P || !P.c) return null;
    const cur = this.circlesOf(p, this._myCirc || (this._myCirc = new Float64Array(BODY_CIRCLES.length * 3)));
    // where the SERVER has my body (newest snapshot): the prediction keeps easing toward it. If the server already put a
    // circle on the far side of a spear, crossing to it is the server's answer, not a tunnel: pushing it back made the
    // fish shake from side to side against a big fish's spear (eased across, pushed back, eased across...).
    const sn = p._predSnap, srv = sn ? this.circlesOf({ x: sn.x, y: sn.y, angle: sn.a, R: p.R }, this._srvCirc || (this._srvCirc = new Float64Array(BODY_CIRCLES.length * 3))) : null;
    let best = 0, bx = 0, by = 0;
    for (const f of this.drawList) {
      if (f === p || !f.alive || !f._spr || f._scN !== P.n) continue;
      const reach = (p.R + f.R) * SNOUT + 40;
      if (Math.abs(f.x - p.x) > reach || Math.abs(f.y - p.y) > reach) continue;
      const S = this.spearOf(f);
      if (this.enteringBelly(f, S.tx, S.ty, p)) continue;
      const q = f._spr, ex = S.tx - S.bx, ey = S.ty - S.by, L2 = ex * ex + ey * ey || 1, L = Math.sqrt(L2);
      const pex = q[2] - q[0], pey = q[3] - q[1], pL2 = pex * pex + pey * pey || 1, pL = Math.sqrt(pL2);
      for (let i = 0; i < cur.length; i += 3) {
        const cx = cur[i], cy = cur[i + 1], r = cur[i + 2], px = P.c[i], py = P.c[i + 1];
        const sNow = (ex * (cy - S.by) - ey * (cx - S.bx)) / L, sPrev = (pex * (py - q[1]) - pey * (px - q[0])) / pL;
        if (sNow * sPrev >= 0 || Math.abs(sPrev) < r * 0.5) continue;
        const tNow = ((cx - S.bx) * ex + (cy - S.by) * ey) / L2, tPrev = ((px - q[0]) * pex + (py - q[1]) * pey) / pL2;
        const tX = tPrev + (tNow - tPrev) * (sPrev / (sPrev - sNow)), slack = r / L;
        if (tX < -slack || tX > 1 + slack) continue;
        if (srv && (ex * (srv[i + 1] - S.by) - ey * (srv[i] - S.bx)) * sNow > 0) continue;   // the server has it on this side too
        const depth = Math.abs(sNow) + r + 1.5;
        if (depth > best) { best = depth; const sg = sPrev > 0 ? 1 : -1; bx = -ey / L * sg * depth; by = ex / L * sg * depth; }
      }
    }
    if (!best) return null;
    // never undo a push made less than 0.3 s ago (the other way): that is the ping-pong, not a tunnel
    const H = this._swH;
    if (H && this.time - H.t < 0.3 && bx * H.x + by * H.y < 0) return null;
    this._swH = { x: bx, y: by, t: this.time };
    const m = Math.hypot(bx, by), cap = Math.min(Math.max(p.R * 2, 60), this.usePush(m));
    if (m > cap) { bx *= cap / m; by *= cap / m; }
    p.x += bx; p.y += by; p.px = p.x; p.py = p.y;
    return { x: bx, y: by };
  }
  saveSolid(p) {
    const n = (this._solidPrev ? this._solidPrev.n : 0) + 1, S = this.spearOf(p);
    this._solidPrev = { n, a: p.angle, x: p.x, y: p.y, bx: S.bx, by: S.by, tx: S.tx, ty: S.ty,
      c: this.circlesOf(p, (this._solidPrev && this._solidPrev.c) || new Float64Array(BODY_CIRCLES.length * 3)) };
    for (const f of this.drawList) if (f !== p) {
      f._sc = this.circlesOf(f, f._sc || new Float64Array(BODY_CIRCLES.length * 3)); f._scN = n;
      const T = this.spearOf(f), q = f._spr || (f._spr = new Float64Array(4)); q[0] = T.bx; q[1] = T.by; q[2] = T.tx; q[3] = T.ty;
    }
  }
  // push your (predicted) fish out of the other fish on screen: your spear vs their bodies, your body vs their bodies and
  // spears. Only your fish moves (the others are drawn where the server had them). A spear going into a belly may enter.
  // the fastest other fish near p (px/s), for the push budget
  nearSpeed(p) {
    let v = 0;
    for (const f of this.drawList) {
      if (f === p || !f.alive) continue;
      const reach = (p.R + f.R) * SNOUT + 40;
      if (Math.abs(f.x - p.x) > reach || Math.abs(f.y - p.y) > reach) continue;
      if (f.lastSpeed > v) v = f.lastSpeed;
    }
    return v;
  }
  // take up to `want` px from this frame's push budget; returns how much may be used
  usePush(want) {
    const left = this._pushLeft ?? Infinity, use = Math.min(want, Math.max(0, left));
    this._pushLeft = left - use;
    return use;
  }
  solidSelf(p) {
    const R = p.R, c = Math.cos(p.angle), sn = Math.sin(p.angle), sk = SH.snoutK(R);
    const bx = p.x + c * R * 1.1, by = p.y + sn * R * 1.1, tx = p.x + c * R * sk, ty = p.y + sn * R * sk;
    let px = 0, py = 0;
    const segPush = (ax, ay, ex, ey, cx, cy, cr, sign) => {   // circle (cx, cy, cr) vs segment a->e: push the segment's owner
      const lx = ex - ax, ly = ey - ay, L2 = lx * lx + ly * ly || 1, t = clamp(((cx - ax) * lx + (cy - ay) * ly) / L2, 0, 1);
      const qx = ax + lx * t, qy = ay + ly * t, dx = qx - cx, dy = qy - cy, d = Math.hypot(dx, dy), pen = cr + 1.5 - d;
      if (pen <= 0) return;
      const nx = d > 0.001 ? dx / d : -ly / Math.sqrt(L2), ny = d > 0.001 ? dy / d : lx / Math.sqrt(L2);
      px += nx * pen * sign; py += ny * pen * sign;
    };
    for (const f of this.drawList) {
      if (f === p || !f.alive) continue;
      const reach = (R + f.R) * SNOUT + 20;
      if (Math.abs(f.x - p.x) > reach || Math.abs(f.y - p.y) > reach) continue;
      const fc = Math.cos(f.angle), fs = Math.sin(f.angle);
      // may my spear enter its belly? (same test as the server's spearMayEnter, without the cooldowns we don't know)
      const nx = -fs, ny = fc, lx = (tx - f.x) * fc + (ty - f.y) * fs, ly = -(tx - f.x) * fs + (ty - f.y) * fc;
      const intoBelly = c * nx + sn * ny < SH.BELLY_DOT && ly > 0 && Math.abs(lx) < (SH.BELLY_ZONE.rx + 0.05) * f.R;
      const fsk = SH.snoutK(f.R), fbx = f.x + fc * f.R * 1.1, fby = f.y + fs * f.R * 1.1, ftx = f.x + fc * f.R * fsk, fty = f.y + fs * f.R * fsk;
      const keep = (sk - 1.1) * R - SH.BELLY_FLESH * f.R;   // my spear's part that must stay outside its body when stabbing its belly
      // 5: its spear going into MY belly may enter my body (the server lets it): only its part behind BELLY_FLESH x my R pushes me
      const theirs = this.enteringBelly(f, ftx, fty, p), fkeep = theirs ? (fsk - 1.1) * f.R - SH.BELLY_FLESH * R : (fsk - 1.1) * f.R;
      const fex = fbx + fc * Math.max(0, fkeep), fey = fby + fs * Math.max(0, fkeep);
      for (const [ox, oy, orr] of BODY_CIRCLES) {
        const cx = f.x + fc * ox * f.R - fs * oy * f.R, cy = f.y + fs * ox * f.R + fc * oy * f.R, cr = orr * f.R;
        if (!intoBelly) segPush(bx, by, tx, ty, cx, cy, cr, 1);                       // my spear vs its body
        else if (keep > 0) segPush(bx, by, bx + c * keep, by + sn * keep, cx, cy, cr, 1);   // ...going into its belly: only the tip part may be inside
        for (const [mx, my, mr] of BODY_CIRCLES) {                                      // my body vs its body
          const ax = p.x + c * mx * R - sn * my * R, ay = p.y + sn * mx * R + c * my * R;
          const dx = ax - cx, dy = ay - cy, d = Math.hypot(dx, dy), pen = mr * R + cr - d;
          if (pen > 0 && d > 0.001) { px += dx / d * pen * 0.5; py += dy / d * pen * 0.5; }
        }
      }
      for (const [mx, my, mr] of BODY_CIRCLES) {                                        // its spear vs my body
        const ax = p.x + c * mx * R - sn * my * R, ay = p.y + sn * mx * R + c * my * R;
        if (fkeep > 0) segPush(fbx, fby, fex, fey, ax, ay, mr * R, -1);
      }
    }
    if (!px && !py) return null;
    const m = Math.hypot(px, py), cap = Math.min(Math.max(R, 40), this.usePush(m));   // about one body radius per frame at most, within the push budget
    if (m > cap) { px *= cap / m; py *= cap / m; }
    p.x += px; p.y += py; p.px = p.x; p.py = p.y;
    return { x: px, y: py };
  }

  /* ---------- per-frame client state ---------- */
  updateEntities(dt) {
    this._dt = dt;
    { // adaptive interpolation delay, changed slowly (a few % of real time) so nothing visibly speeds up or slows down
      const gap = Math.max(1 / 30, this._gapS || 0);
      const want = clamp(gap + (this._jit ?? 0.02) + 0.012, INTERP_MIN, Math.max(INTERP_MAX, gap + 0.08)), cur = this.interp;
      this.interp = want > cur ? Math.min(want, cur + dt * 0.05) : Math.max(want, cur - dt * 0.02);
    }
    // toff follows the fastest snapshot at once (a fast one snaps it down by up to the jitter, 10-40 ms on Wi-Fi / 4G).
    // Used raw, every snap moved the whole time line: the own fish's replay window and every other fish hopped.
    // toffS follows it at most 5% of real time (invisible), and jumps only when far off (first snapshot, new room).
    if (this.toff !== undefined) {
      const d = this.toff - (this.toffS ?? this.toff);
      this.toffS = this.toffS === undefined || Math.abs(d) > 0.25 ? this.toff : this.toffS + clamp(d, -dt * 0.05, dt * 0.05);
    }
    const rt = performance.now() / 1000 - (this.toffS ?? this.toff ?? 0) - this.interp, s = this._s || (this._s = {});
    if (this._netT && this._netT.newest && rt > this._netT.newest) this._netT.under = (this._netT.under || 0) + 1;   // drawn past the newest snapshot: others stall
    if (this.fish.some(f => f.goneAt && rt >= f.goneAt)) {
      this.fish = this.fish.filter(f => { if (!f.goneAt || rt < f.goneAt) return true; if (this.fishMap.get(f.id) === f) this.fishMap.delete(f.id); return false; });
      if (this.player && !this.fishMap.has(this.player.id)) this.player = null;
    }
    // Your fish is predicted to "now", the others are drawn INTERP + ping in the past: a fish you chase at 360 px/s is
    // drawn ~50 px behind where it really is, i.e. on your spear. Fish near you are drawn on your time line instead
    // (extrapolated from their last snapshots), blending back to the smooth past view with distance.
    const me = this.player && this.player._predSnap && this.state === 'playing' && !this.noLead ? this.player : null;   // (noLead: for tests)
    const dieB = this._dieT0 ? clamp((performance.now() / 1000 - this._dieT0) / (this.interp * 0.8), 0, 1) : 0;   // death slide 0 -> 1
    this._dieB = dieB;
    const lead = this.interp + (this._latS || 0.06), s2 = this._s2 || (this._s2 = {});
    const s4 = this._s4 || (this._s4 = {});
    for (const f of this.fish) {
      // late snapshots: we were guessing ahead (EXTRAP) and now the real ones came (often several at once after a
      // hiccup). Moving straight to the real position was the visible hop: keep the jump as an offset that fades (le).
      const last = f.buf[f.buf.length - 1];
      let jx = 0, jy = 0, ja = 0;
      if (f._exSnap && f._exSnap !== last) {
        const i = f.buf.lastIndexOf(f._exSnap);
        if (i >= 0 && sampleAhead(f.buf, rt, s4, f.buf.length - 1 - i, EXTRAP)) { jx = s4.x; jy = s4.y; ja = s4.a; } else f._exSnap = null;
      }
      if (!sampleBuf(f.buf, rt, s)) continue;
      if (f._exSnap && f._exSnap !== last) { jx -= s.x; jy -= s.y; ja = angDiff(s.a, ja); }
      f._exSnap = last && rt > last.t ? last : null;
      if (f === this.player && f._predSnap && this.state === 'playing') {   // own fish: predictSelf places it
        f.R = s.R; const pa = f._past || (f._past = {}); pa.x = s.x; pa.y = s.y; pa.a = s.a;   // (its server past, for the death slide)
        this.fishVisuals(f, dt); continue;
      }
      // the extrapolation guesses ahead from the last two snapshots; a new snapshot of a fish that turned / sped up / was
      // knocked moves the guess at once, 30x a second = the fish hopped. The jump is kept as an offset (le) that fades out
      // in ~0.1 s, as for your own fish.
      const le = f._le || (f._le = { x: 0, y: 0, a: 0 }), newest = f.buf[f.buf.length - 1];
      let w = 0;   // how much this fish is drawn on your time line (near you)
      if (me) {
        const near = (me.R + s.R) * SNOUT + 60, d = Math.hypot(s.x - me.x, s.y - me.y);
        w = clamp(2 - d / near, 0, 1) * (1 - dieB);
        if (w > 0 && sampleAhead(f.buf, rt + lead, s2)) {
          if (f._leSnap && f._leSnap !== newest && f.buf.length > 2) {   // a new snapshot changed the guess: keep the old one for now
            const o = this._s3 || (this._s3 = {});
            if (sampleAhead(f.buf, rt + lead, o, 1)) {
              const jx = (o.x - s2.x) * w, jy = (o.y - s2.y) * w;
              if (Math.abs(jx) + Math.abs(jy) < 150) { le.x += jx; le.y += jy; le.a += angDiff(s2.a, o.a) * w; }   // (not a teleport)
            }
          }
          s.x += (s2.x - s.x) * w; s.y += (s2.y - s.y) * w; s.a += angDiff(s.a, s2.a) * w;
        }
      }
      f._leSnap = newest;
      if (!OLDNET && (jx || jy) && Math.abs(jx) + Math.abs(jy) < 150) { le.x += jx * (1 - w); le.y += jy * (1 - w); le.a += ja * (1 - w); }   // (not a teleport)
      if (le.x || le.y || le.a) {
        const k = Math.exp(-dt * 12); le.x *= k; le.y *= k; le.a *= k;
        if (Math.abs(le.x) + Math.abs(le.y) < 0.05 && Math.abs(le.a) < 1e-3) le.x = le.y = le.a = 0;
        s.x += le.x; s.y += le.y; s.a += le.a;
      }
      const ox = f.x, oy = f.y, first = f.px === null;
      f.x = s.x; f.y = s.y; f.angle = s.a; f.R = s.R;
      if (first) { f.px = f.x; f.py = f.y; f.lastSpeed = 0; }
      else if (dt > 0) f.lastSpeed += (Math.hypot(f.x - ox, f.y - oy) / dt - f.lastSpeed) * Math.min(1, dt * 10);
      f.px = f.x; f.py = f.y;
      this.fishVisuals(f, dt);
    }
    for (const t of this.torpedoes) {
      if (sampleBuf(t.buf, rt, s)) { t.x = s.x; t.y = s.y; t.angle = s.a; }
      t.owner = t.ownerId ? this.fishMap.get(t.ownerId) || null : null;
      t.bob += dt * 2.5;
      if (t.state === 'FIRED' && Math.random() < 0.9) {   // exhaust
        this.emit(t.x - Math.cos(t.angle) * t.r * 1.3, t.y - Math.sin(t.angle) * t.r * 1.3, rand(-30, 30), rand(-30, 30), 0.45, t.r * 0.9, 25, 100, 60, 'glow', 3, 0);
        this.emit(t.x - Math.cos(t.angle) * t.r * 1.3, t.y - Math.sin(t.angle) * t.r * 1.3, rand(-20, 20), rand(-20, 20), 0.9, rand(2, 4), 195, 60, 85, 'bubble', 1, 3);
      }
    }
    const k = Math.min(1, dt * 12);
    for (const it of this.items) {
      it.x += (it.tx - it.x) * k; it.y += (it.ty - it.y) * k;
      if (it.kind === 'orb') { it.age += dt; it.rot += it.spin * dt; }
      else if (it.ttl) it.ttl = Math.max(0.05, it.ttl - dt);
    }
  }
  // swim beat, boost glow, kick-off burst, bubble trail, afterimages and wake (was in Fish.update)
  fishVisuals(f, dt) {
    f.flash -= dt; if (f.bellyHitT > 0) f.bellyHitT -= dt;
    f.swim += dt * (5 + f.lastSpeed / 30) * (f.dashing ? 1.5 : 1);
    // body bend: follows how fast the fish is turning (rad/s), eased so the body flexes into the turn and relaxes after it
    const turn = f._bendA === undefined || dt <= 0 ? 0 : angDiff(f._bendA, f.angle) / dt;
    f._bendA = f.angle;
    // a slightly under-damped spring: the body flexes into the turn, then swings back past straight a touch and settles
    if (dt > 0) {
      const h = Math.min(dt, 0.05), target = clamp(turn * 0.13, -BEND_MAX, BEND_MAX);
      f.bendV = (f.bendV || 0) + ((target - (f.bend || 0)) * 70 - (f.bendV || 0) * 11) * h;
      f.bend = clamp((f.bend || 0) + f.bendV * h, -BEND_MAX * 1.15, BEND_MAX * 1.15);
      // beat harder when swimming fast or turning, gentler when drifting
      // in a tight turn the fish mostly glides on its C-curl, so the swim wave fades while the body is bent
      const ampT = (clamp(0.4 + 0.6 * f.lastSpeed / BASE_SPEED, 0.4, 1.2) + (f.dashing ? 0.2 : 0)) * (1 - 0.6 * Math.min(1, Math.abs(f.bend) / BEND_MAX));
      f.swimAmp = lerp(f.swimAmp ?? 1, ampT, Math.min(1, dt * 4));
    }
    f.boostGlow = lerp(f.boostGlow, f.dashing ? 1 : 0, Math.min(1, dt * (f.dashing ? 8 : 2.5)));   // quick in, slow fade out (matches the server-side boost fade)
    const vis = this.onScreen(f.x, f.y, 200);
    if (f.dashing && !f.wasDashing && vis) {
      if (f.isPlayer) this.sfx('boost');
      const c0 = Math.cos(f.angle), s0 = Math.sin(f.angle);
      this.emit(f.x - c0 * f.R * 1.3, f.y - s0 * f.R * 1.3, 0, 0, 0.5, f.R * 0.5, 195, 50, 90, 'ring', 0, f.R * 3.5);
      for (let i = 0; i < 18; i++) this.emit(f.x - c0 * f.R * 1.3, f.y - s0 * f.R * 1.3, -c0 * rand(80, 220) + rand(-60, 60), -s0 * rand(80, 220) + rand(-60, 60), rand(0.5, 1), rand(2, 4) * f.R / 16, 195, 70, 85, 'bubble', 1.5, 3);
    }
    f.wasDashing = f.dashing;
    f.trailT -= dt;
    // bubbles only behind fish drawn in full detail (and you): a silhouette's or a few-px fish's bubbles wouldn't show
    if (f.trailT <= 0 && vis && f.R * this.cam.zoom > 5 && (f === this.player || this.detailSet.has(f))) {
      f.trailT = f.dashing ? 0.045 : 0.09;
      const c = Math.cos(f.angle), s = Math.sin(f.angle);
      const tx = f.x - c * f.R * 1.6, ty = f.y - s * f.R * 1.6;
      this.emit(tx + rand(-3, 3), ty + rand(-3, 3), -c * 30 + rand(-15, 15), -s * 30 + rand(-15, 15), rand(0.6, 1.1), rand(1.5, 3.5) * (f.R / 16), 195, 70, 85, 'bubble', 1.5, 2);
      const busy = this.particles.length > this.qual.particles * 0.5;   // many on screen already: half the trail particles
      if (f.dashing && f.cos && f.cos.trail) {
        const emit = this._emitFn || (this._emitFn = (...a) => this.emit(...a));
        for (let i = 0; i < (busy ? 1 : 2); i++) trailParticle(emit, f.cos.trail, tx + rand(-0.3, 0.3) * f.R, ty + rand(-0.3, 0.3) * f.R, -c * rand(40, 130) + rand(-45, 45), -s * rand(40, 130) + rand(-45, 45), f.R, this.time);
      } else if (f.dashing) for (let i = 0; i < (busy ? 1 : 3); i++) this.emit(tx + rand(-0.3, 0.3) * f.R, ty + rand(-0.3, 0.3) * f.R, -c * rand(40, 130) + rand(-45, 45), -s * rand(40, 130) + rand(-45, 45), rand(0.5, 1.2), 0.6 + rand(1, 3.5) * f.R / 16, 195, 35, 92, 'bubble', 2.4, rand(1, 4));
    }
    f.ghostT -= dt;
    if (f.boostGlow > 0.05 && f.ghostT <= 0) { f.ghostT = 0.04; f.trail.push({ x: f.x, y: f.y, a: f.angle, w: Math.sin(f.swim) }); if (f.trail.length > 4) f.trail.shift(); }
    else if (f.boostGlow <= 0.05 && f.trail.length) f.trail.length = 0;
    f.wakeT -= dt;
    if (f.dashing && f.wakeT <= 0) { f.wakeT = 0.03; f.wake.push({ x: f.x - Math.cos(f.angle) * f.R * 1.2, y: f.y - Math.sin(f.angle) * f.R * 1.2, a: f.angle, t: this.time }); }
    while (f.wake.length && this.time - f.wake[0].t > 1.1) f.wake.shift();
  }

  /* ---------- server events -> particles, texts, sounds ---------- */
  onEvent(e) {
    const me = this.myId, p = this.player;
    switch (e.t) {
      case 'lvl':
        if (!this.onScreen(e.x, e.y, e.R * 3)) break;
        this.emit(e.x, e.y, 0, 0, 0.7, e.R, 50, 100, 70, 'ring', 0, 260);
        break;
      case 'lvlup': if (p) { this.showBanner('LEVEL UP!', `Level ${e.L}`, levelHue(e.L)); this.sfx('evolve'); this.shake(5); } break;
      case 'lvldown': if (p) this.text(p.x, p.y - p.R * 2.2, `Level ${e.L}`, '#ff9d7a', 15, 1.0); break;
      case 'kill':
        // no fading glow dots here: they looked like food that faded away (real pellets only vanish when eaten)
        this.emit(e.x, e.y, 0, 0, 0.6, e.R * 0.5, e.h, 100, 75, 'ring', 0, 320);
        // jackpot: the fish bursts open, a golden flash and sparkles that grow with the number of scales inside
        if (e.n > 0 && this.onScreen(e.x, e.y, 500)) {
          const big = Math.min(3, 0.7 + Math.sqrt(e.n) * 0.12);
          this.emit(e.x, e.y, 0, 0, 0.7, e.R * 0.6, 48, 100, 70, 'ring', 0, 520 * big);
          this.emit(e.x, e.y, 0, 0, 0.3, e.R * 1.6 * big, 48, 100, 80, 'glow', 0, 160);
          // (no sparkle dots: the real scales flying out are the show, and they stay until eaten)
        }
        this.shake(14, e.x, e.y);
        { const kf = e.k && this.fishMap.get(e.k); if (kf && kf.cos && kf.cos.kill && this.onScreen(e.x, e.y, 300)) killBurst((...a) => this.emit(...a), kf.cos.kill, e.x, e.y, e.R); }
        if (e.v === me || (this.state === 'dying' && this.death && !this._deathSfx)) { this.sfx('death'); this._deathSfx = true; }
        else if (me && e.k === me) { this.sfx('pop'); this.sfx('kill'); }
        else this.sfx('pop', e.x, e.y);
        break;
      case 'vanish': this.emit(e.x, e.y, 0, 0, 0.6, e.R * 0.5, e.h, 60, 80, 'ring', 0, 200); break;
      case 'elim': this.myKills++; this.lastKillT = performance.now(); this.text(e.x, e.y - 30, 'ELIMINATED!', '#ffd35c', 26, 1.4); this.showTaunts(); this.highlight('Kill', 0, true); break;
      case 'bounty':
        this.showBanner('BOUNTY CLAIMED!', `+${e.n} ★ for taking down ${e.v}`, 48, true);
        this.sfx('streak2'); this.shake(12); this.buzz(100); this.highlight('Bounty', 4, true);
        break;
      case 'streak': {
        const st = STREAKS[e.k]; if (!st || !p) break;
        this.showBanner(st[0], st[1](e), st[2], true);
        this.sfx(st[4]); this.shake(st[3] >= 4 ? 16 : 9); this.buzz(st[3] >= 4 ? 120 : 60);
        for (let i = 0; i < 15; i++) { const a = rand(0, TAU), sp = rand(120, 420); this.emit(p.x, p.y, Math.cos(a) * sp, Math.sin(a) * sp, rand(0.6, 1.2), rand(4, 9), st[2], 100, 65, 'star', 2); }
        this.highlight(st[0].replace('!', ''), st[3]);
        if (e.k === 'boss' || e.k === 'king') CG.happytime();   // CrazyGames: only for the rare big moments
        break;
      }
      case 'feast': {     // a big fish burst: feeding frenzy
        if (!this.onScreen(e.x, e.y, e.R * 6 + 600)) break;
        this.emit(e.x, e.y, 0, 0, 1.2, e.R, 48, 100, 70, 'ring', 0, 700);
        this.emit(e.x, e.y, 0, 0, 0.9, e.R * 0.6, 30, 100, 70, 'ring', 0, 500);
        for (let i = 0; i < 16; i++) { const a = rand(0, TAU), sp = rand(200, 700); this.emit(e.x, e.y, Math.cos(a) * sp, Math.sin(a) * sp, rand(0.8, 1.6), rand(5, 12), rand(30, 60), 100, 65, 'star', 1.6); }
        this.text(e.x, e.y - e.R * 2, 'FEEDING FRENZY!', '#ffd35c', 30, 2);
        this.sfx('feast', e.x, e.y); this.shake(10, e.x, e.y);
        break;
      }
      case 'emote': { const f = this.fishMap.get(e.id); if (f) f.emote = { i: e.i, t: this.time }; if (f && f === p) this.sfx('click'); break; }
      case 'slip': this.text(e.x, e.y - 20, 'Torpedo slipped!', '#ff9f80', 16, 1.2); break;
      case 'notorp': if (p) { this.text(p.x, p.y - p.R * 2, 'No torpedo in tow', '#9fd8ff', 14, 0.9); this.sfx('deny'); } break;
      case 'fire': {
        const c = Math.cos(e.a), s = Math.sin(e.a);
        this.sfx('fire', e.x, e.y);
        for (let i = 0; i < 12; i++) this.emit(e.x, e.y, c * rand(100, 300) + rand(-80, 80), s * rand(100, 300) + rand(-80, 80), 0.3, rand(1.5, 3), 35, 100, 70, 'spark', 4);
        this.emit(e.x, e.y, 0, 0, 0.3, 6, 40, 100, 75, 'ring', 0, 160);
        if (e.id === me) { this.shake(4); this.buzz(15); }
        break;
      }
      case 'boom': {
        const big = 0.6 + Math.sqrt(e.v) * 0.25;
        for (let i = 0; i < 24; i++) { const a = rand(0, TAU), sp = rand(100, 520) * big; this.emit(e.x, e.y, Math.cos(a) * sp, Math.sin(a) * sp, rand(0.3, 0.8), rand(2, 4) * big, rand(15, 45), 100, 65, 'spark', 3.5); }
        for (let i = 0; i < 14; i++) this.emit(e.x + rand(-20, 20), e.y + rand(-20, 20), rand(-60, 60), rand(-60, 60), rand(0.8, 1.6), rand(3, 7), 195, 60, 85, 'bubble', 1, 4);
        this.emit(e.x, e.y, 0, 0, 0.55, 10, 30, 100, 70, 'ring', 0, 420 * big);
        this.emit(e.x, e.y, 0, 0, 0.8, 10, 190, 100, 80, 'ring', 0, 240 * big);
        this.emit(e.x, e.y, 0, 0, 0.25, 60 * big, 40, 100, 80, 'glow', 0, 120);
        this.shake(10 + e.v * 0.4, e.x, e.y);
        this.sfx('explode', e.x, e.y);
        if (e.tx !== undefined) {
          if (e.blocked) { this.text(e.tx, e.ty, 'BLOCKED', '#cfe9ff', 16, 0.9); this.sfx('blocked', e.tx, e.ty); }
          else this.text(e.tx, e.ty, `-${e.v}`, '#ff6a5a', 22 + Math.min(14, e.v * 0.4), 1.2);
        }
        break;
      }
      case 'bump':
        if (!this.onScreen(e.x, e.y, 50)) break;
        this.sfx('bump', e.x, e.y);
        for (let i = 0; i < 10; i++) { const a = rand(0, TAU), sp = rand(120, 360); this.emit(e.x, e.y, Math.cos(a) * sp, Math.sin(a) * sp, rand(0.15, 0.35), rand(1.2, 2.2), 50, 100, 80, 'spark', 4); }
        this.emit(e.x, e.y, 0, 0, 0.45, 4, 195, 90, 80, 'ring', 0, 110);
        break;
      case 'clash': case 'strike': {
        for (let i = 0; i < 18; i++) { const a = rand(0, TAU), sp = rand(150, 420); this.emit(e.x, e.y, Math.cos(a) * sp, Math.sin(a) * sp, rand(0.2, 0.5), rand(1.5, 3), 10, 100, 70, 'spark', 4); }
        this.emit(e.x, e.y, 0, 0, 0.4, 6, 0, 100, 70, 'ring', 0, 200);
        const mine = me && (e.a === me || e.b === me);
        if (e.t === 'clash') {
          this.sfx('clash', e.x, e.y);
          if (mine) { this.text(e.x, e.y - 20, e.small ? 'Too small!' : 'CLASH!', '#bfe6ff', 20, 0.9); this.shake(6); }
          break;
        }
        this.sfx('belly', e.x, e.y);
        if (e.loss > 0) {
          this.text(e.tx, e.ty, `-${e.loss}`, '#ff6a5a', 22 + Math.min(16, e.loss * 0.5), 1.2);
          if (mine) { this.shake(9); this.buzz(30); }
          if (e.a === me && p) this.text(p.x, p.y - p.R * 2.6, 'BELLY STRIKE!', '#ffb35c', 22, 1.1);
        } else if (mine) this.shake(12);
        break;
      }
      case 'hook': this.emit(e.x, e.y, 0, 0, 0.5, e.r, 180, 100, 70, 'ring', 0, 120); break;
      case 'hooked':
        this.text(e.x, e.y, `Torpedo ${e.v} hooked!`, '#7fe7ff', 17, 1.2); this.sfx('hook');
        if (this.input.touchMode && !this.input.oneHand && !this.aimHintShown && p) { this.aimHintShown = true; this.text(p.x, p.y + p.R * 2.4, this.tr('Tap FIRE to shoot · drag it to aim', 'Chạm FIRE để bắn · kéo nút để ngắm'), '#ffd9a8', 15, 2.6); }
        break;
      case 'need': this.text(e.x, e.y, `Need ${e.v} Scales`, '#ff9d7a', 16, 1.1); this.sfx('deny'); break;
      case 'gain': this.playerGain(e.n); break;
      case 'ate':
        this.sfx(e.o ? 'orb' : 'eat');
        if (p) { const mx = p.x + Math.cos(p.angle) * p.R, my = p.y + Math.sin(p.angle) * p.R; this.emit(mx, my, 0, 0, 0.3, 6, p.hue, 100, 80, 'ring', 0, 60); }
        break;
    }
  }

  /* ---------- flow ---------- */
  owns(style) { return FREE_SPECIES.includes(style) || !!(this.profile && this.profile.owned.has(style)); }
  start() {
    if (this.state === 'playing' || this.state === 'joining') return;
    if (!this.ws || this.ws.readyState !== 1) { this.setNet('Not connected to the server yet…'); return; }
    if (!this.owns(this.selectedStyle)) { this.buySelected(); return; }      // PLAY button reads "UNLOCK" for a locked species
    this.lastGain = undefined; this.lastGainVip = 0; this.lastPlay = 0; this.lastGameNo = 0; this.adBonus = 0; this.adOffered = false; this.adReady(false);
    const ni = document.getElementById('nameInput');
    ni.blur();
    const name = sanitizeName(ni.value);
    try { localStorage.setItem('spearfish_name', name); } catch (e) { /* ignore */ }
    document.getElementById('menu').classList.add('hidden');
    document.getElementById('death').classList.add('hidden');
    this.state = 'joining'; this._deathSfx = false;
    this.sendJSON({ t: 'join', name, hue: this.selectedHue, style: this.selectedStyle });
  }
  backToMenu() {
    if (this.rec) this.rec.stop();
    CG.gameplay(false);
    this.state = 'menu'; this.myId = 0; this.player = null; this.deathTimer = -1;
    document.getElementById('death').classList.add('hidden');
    document.getElementById('menu').classList.remove('hidden');
    this.showTouchUI(false);
  }
  showDeath() {
    const d = this.death || {};
    this.state = 'dead';
    document.getElementById('stPeak').textContent = d.peak || 0;
    document.getElementById('stKills').textContent = d.kills || 0;
    document.getElementById('stExtract').textContent = d.ext || 0;
    const why = this.deathWhy(d);
    document.getElementById('deathBy').textContent = why[0];
    document.getElementById('deathWhy').textContent = why[1];
    document.getElementById('deathTitle').textContent = d.how === 'torpedoed' ? 'YOU WERE TORPEDOED' : 'YOU WERE SPEARED';
    this.updateDeathStars();
    if (this.clips.length && this.clipSel < 0) this.selectClip(this.bestClip());
    document.getElementById('death').classList.remove('hidden');
  }
  // [what happened, a tip]: "X speared your belly from behind (240 scales, 12× your size)"
  deathWhy(d) {
    if (!d.by) return ['', ''];
    const w = d.why || {}, ratio = w.vs ? w.ks / Math.max(1, w.vs) : 0;
    const x = ratio >= 10 ? String(Math.round(ratio)) : ratio.toFixed(1).replace(/\.0$/, '');
    const size = !w.vs ? `${d.bys} scales` : ratio >= 1.5 ? `${d.bys} scales, ${x}× your size`
      : ratio <= 0.67 ? `${d.bys} scales, smaller than you` : `${d.bys} scales, about your size`;
    const from = { behind: ' from behind', side: ' from the side', front: ' head-on' }[w.dir] || '';
    if (d.how === 'torpedoed') return [`${d.by} hit you with a torpedo${w.tv ? ' (' + w.tv + ')' : ''}${from} · ${size}`,
      'Tip: a fish towing a torpedo can fire it at you. Swim sideways out of its line.'];
    if (w.vs && ratio < 1) return [`${d.by} stabbed your belly${from} and took your last scales · ${size}`,
      'Tip: smaller fish can\'t kill you in one hit, but every belly stab costs scales. Point your spear at them.'];
    return [`${d.by} speared your belly${from} · ${size}`,
      w.dir === 'behind' ? 'Tip: red dots on the radar are bigger fish. Check behind you before you stop to eat.'
        : w.dir === 'front' ? 'Tip: one hit from a bigger fish is deadly. Turn away or boost before its spear reaches you.'
        : 'Tip: your orange belly is your weak spot. Keep it turned away from fish with red names.'];
  }
  /* ---------- accounts: social login, history ---------- */
  // back from Facebook / TikTok: the server put our account token in the URL fragment (never sent to any server)
  readLoginReturn() {
    if (location.hash.startsWith('#paid=')) {
      const v = location.hash.slice(6);
      this.loginNote = v === 'cancel' ? ['Payment cancelled, nothing was charged.', false] : ['Thank you! Your ★ arrive as soon as the payment is confirmed.', true];
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
      return;
    }
    if (!location.hash.startsWith('#login=')) return;
    const h = new URLSearchParams(location.hash.slice(1)), who = h.get('login'), tk = h.get('tk');
    if (tk) try { localStorage.setItem('spearfish_token', tk); } catch (e) { /* ignore */ }
    this.loginNote = who === 'error' ? [`Login failed (${h.get('why') || 'unknown'}). Please try again.`, false]
      : who === 'cancelled' ? ['Login cancelled', false]
      : [`Logged in with ${PROVIDER_NAME[who] || who}. Your ★ and fish are saved to it.`, true];
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
  }
  updateAcctUI() {
    const p = this.profile, el = document.getElementById('acct'); if (!p || !el) return;
    if (onCG) {   // CrazyGames: its own accounts only (no Facebook / TikTok there)
      let h = this.cgUser ? `<span>✔ ${escHTML(this.cgUser.username || 'CrazyGames')}</span>`
        : CG.accounts && !this.cgUser ? '<button class="lbtn ghost" data-cglogin="1">Log in to save your ★</button>' : '';
      if (p.games) h += '<button class="lbtn ghost" data-hist="1">📜 My scores</button>';
      el.innerHTML = h; this.renderHist(); return;
    }
    const linked = Object.keys(p.links).filter(k => p.links[k]);
    const offer = [...new Set(['facebook', ...p.providers])];
    let h = linked.length ? `<span>✔ ${linked.map(k => PROVIDER_NAME[k] || k).join(' + ')}</span>`
      : '<span>Log in to keep your ★ on every device:</span>';
    for (const pr of offer) if (!p.links[pr]) h += `<button class="lbtn ${escHTML(pr)}" data-login="${escHTML(pr)}">${linked.length ? 'Link ' : ''}${escHTML(PROVIDER_NAME[pr] || pr)}</button>`;
    if (p.games) h += '<button class="lbtn ghost" data-hist="1">📜 My scores</button>';
    el.innerHTML = h;
    this.renderHist();
  }
  renderHist() {
    const p = this.profile, el = document.getElementById('hist'); if (!p || !el) return;
    const mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    const ago = ms => { const d = (Date.now() - ms) / 1000; return d < 3600 ? `${Math.max(1, Math.round(d / 60))}m ago` : d < 86400 ? `${Math.round(d / 3600)}h ago` : `${Math.round(d / 86400)}d ago`; };
    el.innerHTML = `<div class="sum">🏆 Best ${p.best ? p.best.peak.toLocaleString() : 0} scales · ${p.games} games · ${p.kills} kills</div><table>`
      + p.runs.map(r => `<tr><td>${ago(r.at)}</td><td>${escHTML(STYLES[r.style] || '')}</td><td class="n">${r.peak}</td><td class="n">${r.kills} ⚔</td><td class="n">${mmss(r.secs)}</td>`
        + (onCG ? '' : `<td><a href="${SERVER_ORIGIN}/s/${encodeURIComponent(r.rid)}" target="_blank" rel="noopener">share</a></td>`) + '</tr>').join('') + '</table>';
    if (!p.games) el.classList.add('hidden');
  }
  // our fish died (called INTERP s after the message, when the delayed picture reaches the kill)
  onDied(m) {
    if (this.state !== 'playing') return;
    this.death = m; this.deathTimer = 1.3; this.state = 'dying';
    CG.gameplay(false);
    this.myId = 0; this.player = null;
    this.buzz(90); this.showTouchUI(false); this.hideTaunts();
    this._hl = null;   // a pending highlight is in the death clip anyway
    if (this.rec && this.rec.on) {   // keep filming ~1 s of the death itself, then keep the clip
      const rec = this.rec;
      setTimeout(() => {
        if (this.state !== 'dying' && this.state !== 'dead') return;
        const killIn = this.lastKillT && performance.now() - this.lastKillT < 7000;   // the kill is in this clip too
        rec.finish().then(b => { if (this.state === 'dead' || this.state === 'dying') this.addClip(killIn ? '⚔ Last kill + 💀' : '💀 Last moments', b, 'best', killIn, true); });
      }, 1000);
    }
  }
  /* ---------- clips: highlights during the life + the death replay ---------- */
  // a highlight moment: wait ~1.8 s so the clip shows what happened next, merge moments that come close together
  highlight(label, rank, kill = false) {
    if (!this.rec || !this.rec.on) return;
    if (this._hl) { if (rank > this._hl.rank) Object.assign(this._hl, { label, rank }); this._hl.kill ||= kill; return; }
    const h = this._hl = { label, rank, kill };
    setTimeout(() => {
      if (this._hl !== h) return;   // dropped: we died and the death clip covers it
      this._hl = null;
      if (!this.rec.on) return;
      this.rec.grab().then(b => {
        if (!b) return;
        this.addClip(h.rank > 0 ? `🏆 ${h.label}` : '⚔ Kill', b, false, h.kill);
        if (this.player) this.text(this.player.x, this.player.y - this.player.R * 3, '🎬 Clip saved', '#8cf5ff', 16, 1.4);
      });
    }, 1800);
  }
  // select: true = show this clip, 'best' = show bestClip(); kill = the clip shows one of our kills
  addClip(label, blob, select, kill = false, death = false) {
    if (!blob || blob.size < 1000) { if (select && this.clips.length) this.selectClip(this.bestClip()); return; }
    const drop = c => { URL.revokeObjectURL(c.url); this.clips.splice(this.clips.indexOf(c), 1); };
    if (!death) {
      if (label === '⚔ Kill') for (const c of this.clips.filter(c => c.label === '⚔ Kill')) drop(c);   // plain kills: keep only the latest
      const highs = this.clips.filter(c => !c.death);
      if (highs.length >= 4) drop(highs[0]);
    }
    this.clips.push({ label, blob, url: URL.createObjectURL(blob), death, kill });
    if (select || this.state === 'dead') this.selectClip(select === 'best' ? this.bestClip() : select ? this.clips.length - 1 : Math.max(0, this.clipSel));
    else this.renderClipTabs();
  }
  // the replay to open on the death screen: the latest kill, or the last moments if we killed nobody
  bestClip() {
    for (let i = this.clips.length - 1; i >= 0; i--) if (this.clips[i].kill) return i;
    return this.clips.length - 1;
  }
  resetClips() {
    for (const c of this.clips) URL.revokeObjectURL(c.url);
    this.clips = []; this.clipSel = -1; this.setReplay(null);
  }
  selectClip(i) {
    const c = this.clips[i]; if (!c) return;
    this.clipSel = i; this.setReplay(c);
  }
  renderClipTabs() {
    const el = document.getElementById('clipTabs'); if (!el) return;
    el.innerHTML = this.clips.length > 1 ? this.clips.map((c, i) => `<button class="lbtn ${i === this.clipSel ? '' : 'ghost'}" data-clip="${i}">${escHTML(c.label)}</button>`).join('') : '';
  }
  setReplay(clip) {
    const vid = document.getElementById('replayVid'), box = document.getElementById('replay');
    this.replay = clip ? clip.blob : null; this.replayURL = clip ? clip.url : null; this.replayLabel = clip ? clip.label : '';
    if (vid) {
      if (this.replay) { vid.src = this.replayURL; vid.play().catch(() => {}); }
      else { vid.removeAttribute('src'); vid.load(); }
    }
    if (box) box.classList.toggle('hidden', !this.replay);
    this.renderClipTabs(); this.updateShareUI();
  }
  /* ---------- invite friends: /r/<room code> ---------- */
  inviteURL() { return onCG ? CG.inviteLink({ room: this.roomCode || '' }) || '' : `${SERVER_ORIGIN}/r/${this.roomCode || ''}`; }
  updateRoomInfo(players) {
    const el = document.getElementById('roomInfo');
    if (el && this.roomCode) el.textContent = `Room ${this.roomCode}${players !== undefined ? ` · ${players + 1} online` : ''}`;
  }
  async invite() {
    if (!this.roomCode || !this.inviteURL()) return;
    const url = this.inviteURL(), text = 'Join me in Jabfish.io! Same ocean, let\'s hunt together 🐟🗡️';
    try {
      if (navigator.share) { await navigator.share({ title: 'Jabfish.io', text, url }); return; }
      await navigator.clipboard.writeText(`${text} ${url}`);
      this.shopMsg('Invite link copied! Friends who open it join your room.', true); this.shareMsg('Invite link copied!');
    } catch (e) { if (e && e.name !== 'AbortError') window.prompt('Send this link to your friends:', url); }
  }
  /* ---------- emotes ---------- */
  ownedEmotes() { return this.prof ? EMOTES.map((e, i) => i).filter(i => this.prof.cos.includes('emote_' + i)) : [0, 1]; }
  sendEmote(n) { this.sendEmoteId(this.ownedEmotes()[n]); }
  sendEmoteId(i) {
    if (i === undefined || this.time - (this._emoteT || -9) < 1.5) return;
    this._emoteT = this.time; this.sendJSON({ t: 'emote', i });
    this.hideTaunts();
  }
  // right after a kill: a big picker of taunts (HAHA, 😂, EZ, GG...), gone after 4 s
  showTaunts() {
    if (this.input.touchMode) {   // touch: no picker over the sea, the emote button glows for a few seconds instead
      const b = document.getElementById('emoteBtn'); if (!b || this.state !== 'playing') return;
      b.classList.add('nudge'); clearTimeout(this._nudgeT); this._nudgeT = setTimeout(() => b.classList.remove('nudge'), 4000);
      return;
    }
    const el = document.getElementById('tauntPop'); if (!el || this.state !== 'playing') return;
    const owned = this.ownedEmotes(), keyOf = i => owned.indexOf(i) + 1;
    const list = [...TAUNTS.filter(i => owned.includes(i)), ...owned.filter(i => !TAUNTS.includes(i))].slice(0, 6);
    el.innerHTML = '<div class="tp-t">Taunt them! 😈</div>' + list.map(i => `<button data-emoteid="${i}">${escHTML(EMOTES[i])}${keyOf(i) <= 9 ? `<small>${keyOf(i)}</small>` : ''}</button>`).join('');
    el.classList.add('on');
    clearTimeout(this._tauntT); this._tauntT = setTimeout(() => this.hideTaunts(), 4000);
  }
  hideTaunts() { const el = document.getElementById('tauntPop'); if (el) el.classList.remove('on'); clearTimeout(this._tauntT); this.openEmotes(false); }
  // touch: the emote panel opens from its button and closes after a pick, a second tap, or 5 s
  openEmotes(open) {
    if (!!this._emoteOpen === !!open) return;
    this._emoteOpen = !!open; clearTimeout(this._emoteOpenT);
    if (open) this._emoteOpenT = setTimeout(() => this.openEmotes(false), 5000);
    const b = document.getElementById('emoteBtn');
    if (b) { b.classList.toggle('open', !!open); if (open) b.classList.remove('nudge'); }
    this.updateEmoteBar();
  }
  updateEmoteBar(show) {
    const el = document.getElementById('emoteBar'); if (!el) return;
    if (show !== undefined) this._emoteShow = show;
    const on = this._emoteShow && this.state === 'playing', touch = this.input.touchMode;
    el.style.display = on && (!touch || this._emoteOpen) ? 'flex' : 'none';   // touch: only while opened from its button
    const btn = document.getElementById('emoteBtn'); if (btn) btn.style.display = on && touch ? 'flex' : 'none';
    const list = this.ownedEmotes(), key = list.join();
    if (key !== this._emoteKey) {
      this._emoteKey = key;
      el.innerHTML = list.slice(0, 9).map((i, n) => `<button data-emote="${n}" title="Key ${n + 1}">${EMOTES[i]}<small>${n + 1}</small></button>`).join('');
    }
  }
  // CrazyGames: no links out of the site, so a run is shared as an invite link into this room
  shareURL() { return onCG ? this.inviteURL() : this.lastRid ? `${SERVER_ORIGIN}/s/${this.lastRid}` : SERVER_ORIGIN + '/'; }
  shareText() {
    const d = this.death || {};
    if (this.replayLabel && this.replayLabel.startsWith('🏆')) return `${this.replayLabel.slice(2).trim()}! ${d.peak || 0} scales, ${d.kills || 0} kills in Jabfish.io. Can you beat me?`;
    return `I reached ${d.peak || 0} scales and took down ${d.kills || 0} fish in Jabfish.io! Can you beat me?`;
  }
  replayName() { return `jabfish-${(this.death && this.death.peak) || 0}-scales${this.recFmt === 'tall' ? '-vertical' : ''}-${(this.clipSel + 1) || 1}.${this.replay && /mp4/.test(this.replay.type) ? 'mp4' : 'webm'}`; }
  updateShareUI() {
    const show = (id, on) => { const el = document.getElementById(id); if (el) el.style.display = on ? '' : 'none'; };
    show('shareBtn', !!navigator.share && (!!this.replay || !!this.lastRid));
    show('saveBtn', !!this.replay);
    show('linkBtn', !!this.lastRid && !!this.shareURL());
    show('fbBtn', !!this.lastRid && !onCG);
    const sm = document.getElementById('shareMsg'); if (sm) sm.textContent = '';
  }
  shareMsg(t) { const el = document.getElementById('shareMsg'); if (el) el.textContent = t; }
  async shareRun() {
    const url = this.shareURL(), text = this.shareText();
    const file = this.replay ? new File([this.replay], this.replayName(), { type: this.replay.type }) : null;
    try {
      // phones: the system share sheet can post the clip straight to TikTok, Facebook, Messenger, Zalo...
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: 'Jabfish.io', text: `${text} ${url}` });
      else if (navigator.share) await navigator.share({ title: 'Jabfish.io', text, url });
      else await this.copyLink();
    } catch (e) { if (e && e.name !== 'AbortError') this.shareMsg('Could not share from this browser. Try Save video or Copy link.'); }
  }
  saveVideo() {
    if (!this.replay) return;
    const a = document.createElement('a'); a.href = this.replayURL; a.download = this.replayName();
    document.body.appendChild(a); a.click(); a.remove();
    this.shareMsg('Video saved. Upload it to TikTok, Reels or Shorts!');
  }
  async copyLink() {
    const url = this.shareURL();
    try { await navigator.clipboard.writeText(`${this.shareText()} ${url}`); this.shareMsg('Link copied!'); }
    catch (e) { window.prompt('Copy this link:', url); }
  }
  shareFacebook() {
    window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(this.shareURL())}`, '_blank', 'noopener,width=640,height=560');
  }
  /* ---------- daily check-in: 7-day streak of ★ (the server decides, see accounts.claimDaily) ---------- */
  updateDaily() {
    const d = this.prof && this.prof.daily, btn = document.getElementById('dailyBtn');
    if (!d || !btn) return;
    btn.classList.remove('hidden'); btn.classList.toggle('ready', !d.done);
    btn.innerHTML = d.done ? `🎁 Daily · day ${d.streak}` : `🎁 Daily reward <b>+${d.rewards[d.slot]} ★</b>`;
    this.renderDaily();
    // first profile of the visit with an uncollected reward: open the check-in by itself (once)
    // CrazyGames: no pop-up before PLAY (players must reach gameplay in at most 1 click); the daily button stays in the menu
    // nor on a new player's first visit: they came to play, the check-in waits for the next visit (the button is there)
    if (!d.done && !this._dailyShown && this.state === 'menu' && !onCG && !this._newPlayer) { this._dailyShown = true; setTimeout(() => this.openDaily(true), 500); }
  }
  renderDaily() {
    const d = this.prof && this.prof.daily, el = document.getElementById('dailyDays'); if (!d || !el) return;
    const got = d.done ? d.slot + 1 : d.slot;          // days of this loop already collected
    el.innerHTML = d.rewards.map((r, i) => `<div class="dd${i < got ? ' got' : ''}${i === d.slot && !d.done ? ' now' : ''}${i === 6 ? ' big' : ''}">
      <small>Day ${i + 1}</small><b>${i < got ? '✓' : (i === 6 ? '💎' : '★')}</b><span>${r} ★</span></div>`).join('');
    document.getElementById('dailyStreak').textContent = d.streak > 0
      ? `🔥 ${d.streak}-day streak${d.done ? '' : ' · collect today to keep it'}` : 'Play every day: the rewards grow to 400 ★ on day 7!';
    const c = document.getElementById('dailyClaim');
    if (d.done) {
      const ms = Math.max(0, d.next - Date.now()), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60;
      c.textContent = `Next reward in ${h}h ${m}m`; c.disabled = true;
    } else { c.textContent = `COLLECT +${d.rewards[d.slot]} ★`; c.disabled = false; }
  }
  openDaily(open) {
    const el = document.getElementById('daily'); if (!el) return;
    el.classList.toggle('hidden', !open);
    if (open) { this.renderDaily(); this.dailyMsg('', true); }
  }
  dailyMsg(text, good) { const el = document.getElementById('dailyMsg'); if (el) { el.textContent = text; el.className = good ? 'good' : 'bad'; } }
  /* ---------- shop: stars ★ and locked species ---------- */
  buySelected() {
    const i = this.selectedStyle, price = SPECIES_PRICE[i], have = this.profile ? this.profile.stars : 0;
    if (have < price) { this.sfx('deny'); this.shopMsg(`${STYLES[i]} needs ${price.toLocaleString()} ★ · you have ${have.toLocaleString()} ★. Play to earn more!`, false); return; }
    this.sendJSON({ t: 'buy', style: i });
  }
  shopMsg(text, good) {
    const el = document.getElementById('shopMsg'); if (!el) return;
    el.textContent = text; el.className = good ? 'good' : 'bad';
    clearTimeout(this._shopMsgT); this._shopMsgT = setTimeout(() => { el.textContent = ''; }, 4000);
  }
  updateDeathStars() {
    const el = document.getElementById('deathStars'); if (!el) return;
    // games-today bonus: shown from the 2nd counted game of the day (playBonus in shared.js)
    const bonus = [this.lastPlay ? `🔥 game ${this.lastGameNo} today +${this.lastPlay}` : '', this.lastGainVip ? `VIP +${this.lastGainVip}` : '', this.adBonus ? `ad +${this.adBonus}` : ''].filter(Boolean).join(', ');
    el.textContent = this.lastGain > 0 ? `+${this.lastGain + (this.adBonus || 0)} ★ earned${bonus ? ` (${bonus})` : ''} · ${(this.profile ? this.profile.stars : 0).toLocaleString()} ★ total` : '';
    // from the 2nd game of the day: what the next game adds, while it still grows
    const nxt = this.lastPlay ? SH.playBonus(this.lastGameNo + 1) : 0;
    if (this.lastGain > 0 && nxt > this.lastPlay) el.textContent += ` · next game +${nxt} ★`;
    // this life's ★ are in: offer the rewarded ad that doubles them (once per life)
    if (this.lastGain > 0 && !this.adOffered && this.ads.ready) {
      this.adOffered = true;
      this.ads.offerReward(ok => this.adReady(ok), () => this.sendJSON({ t: 'adDouble' }),
        () => this.adUnavailable());
    }
  }
  adReady(ok) {
    const b = document.getElementById('adDoubleBtn'); if (!b) return;
    clearTimeout(this._adNoT); b.disabled = false;
    if (ok) b.innerHTML = `📺 Watch an ad · <b>+${this.lastGain - (this.lastPlay || 0)} ★</b> (×2)`;   // the ad doubles the life's ★, not the games-today bonus
    b.classList.toggle('hidden', !ok);
  }
  // the rewarded ad was asked for but none came: say so on the button for a moment (no reward), then hide it
  adUnavailable() {
    const b = document.getElementById('adDoubleBtn'); if (!b) return;
    b.textContent = 'No ad available right now'; b.disabled = true; b.classList.remove('hidden');
    clearTimeout(this._adNoT); this._adNoT = setTimeout(() => this.adReady(false), 3000);
  }
  updateShopUI() {
    const p = this.profile;
    const bal = document.getElementById('starBal');
    const vip = this.prof && this.prof.vipUntil > Date.now();
    if (bal) bal.innerHTML = p ? `★ <b>${p.stars.toLocaleString()}</b> <button class="plus" data-store="stars" title="Get more stars">＋</button>${vip ? ' <span class="vipb">VIP</span>' : ''} <span title="Your player ID (for support)">· ID ${p.id}</span>` : '';
    const cards = document.querySelectorAll('#styles .stc');
    cards.forEach(b => {
      const i = +b.dataset.i, locked = !this.owns(i);
      b.classList.toggle('locked', locked);
      b.querySelector('.price').textContent = locked ? `🔒 ${SPECIES_PRICE[i] >= 1000 ? SPECIES_PRICE[i] / 1000 + 'k' : SPECIES_PRICE[i]} ★` : '';
      b.title = locked ? `${STYLES[i]} · ${SPECIES_TIER(SPECIES_PRICE[i])} · ${SPECIES_PRICE[i].toLocaleString()} ★` : STYLES[i];
    });
    const btn = document.getElementById('playBtn'), i = this.selectedStyle;
    if (btn) {
      const locked = !this.owns(i), afford = p && p.stars >= SPECIES_PRICE[i];
      btn.textContent = locked ? `UNLOCK ${STYLES[i].toUpperCase()} · ${SPECIES_PRICE[i].toLocaleString()} ★` : 'PLAY';
      btn.classList.toggle('buy', locked && afford); btn.classList.toggle('cant', locked && !afford);
    }
  }
  loop(now) {
    requestAnimationFrame(t => this.loop(t));      // first: an error in this frame must not stop the game
    // 120/144 Hz+ screens: draw every other refresh or so (~60-72 FPS). Drawing at the full rate doubled the work, so
    // phones / laptops heated up, throttled and only then started to stutter. ?uncapped draws every refresh.
    const ri = now - (this._rafT ?? now); this._rafT = now;
    if (ri > 0 && ri < 50) this._rafAvg = this._rafAvg ? this._rafAvg + (ri - this._rafAvg) * 0.05 : ri;
    // draw every n-th refresh (n = refreshes per 60 Hz frame); the cut-off sits half a refresh before the n-th, so ~1 ms
    // timestamp jitter can't flip a frame between drawn and skipped (was 1000/60 - avg/2: only 0.7 ms margin at 144 Hz,
    // so frames alternated 14 / 21 ms = visible judder)
    if (this.fpsCap && this._rafAvg < 10) {
      const n = Math.max(1, Math.round(1000 / 60 / this._rafAvg));
      if (n > 1 && now - this.last < (n - 0.5) * this._rafAvg) return;
    }
    const w0 = performance.now();
    try { this.frame(now); }
    catch (err) {
      this.errN = (this.errN || 0) + 1; this.lastErr = String(err && err.message || err);
      if (this.errN <= 5) console.error('frame error', err);
      try { this.ctx.setTransform(1, 0, 0, 1, 0, 0); this.ctx.globalAlpha = 1; this.ctx.globalCompositeOperation = 'source-over'; } catch (e) { /* ignore */ }
    }
    const pf = this.perf, wk = performance.now() - w0;   // this frame's own work (update + draw), not the wait for vsync
    { const P = this.prof || (this.prof = {}), W = P.win || (P.win = {}), gap = now - (this._lastNow || now); this._lastNow = now;
      if (!(W.work >= wk)) W.work = wk; if (!(W.gap >= gap)) W.gap = gap;
      if (now - (P.winT || 0) > 2000) { P.winT = now; P.peak = W; P.win = {}; } }
    if (wk < 250) pf.work = pf.work === undefined ? wk : pf.work + (wk - pf.work) * 0.05;
    // every 10 s, the F readout's numbers go to the server log ('perf' lines), so slow devices can be diagnosed there
    if (now - (this._perfSent || 0) > 10000 && this.ws && this.ws.readyState === 1) {
      this._perfSent = now;
      const P = this.prof || {}, K = P.peak || {}, r1 = v => Math.round((v || 0) * 10) / 10;
      this.sendJSON({ t: 'perf', fps: r1(pf.fps), avg: r1(pf.avg), work: r1(pf.work), q: this.quality, raf: r1(this._rafAvg), cap: this.fpsCap ? 1 : 0,
        dpr: r1(window.devicePixelRatio), w: this.w, h: this.h, cw: this.canvas.width, ch: this.canvas.height, st: this.state === 'playing' ? 1 : 0,
        net: r1(P.net), upd: r1(P.upd), bg: r1(P.bg), items: r1(P.items), misc: r1(P.misc), fish: r1(P.fish), fx: r1(P.fx), ui: r1(P.ui), hud: r1(P.hud),
        pk: r1(K.gap), pw: r1(K.work), nf: this.drawList.length, nd: this._nDetail || 0, np: this.particles.length, ni: this.items.length, touch: this.input.touchMode ? 1 : 0,
        ...this.netReport() });
    }
  }
  // network / prediction numbers for the 'perf' report, reset after each report (10 s windows)
  netReport() {
    const N = this._netT || {}, E = this._corrT || { n: 0 }, r1 = v => Math.round((v || 0) * 10) / 10;
    const o = { ping: Math.round(this.ping || 0), jit: Math.round((this._jit || 0) * 1000), itp: Math.round(this.interp * 1000), sg: Math.round(N.gap || 0),
      sg100: N.g100 || 0, sl: Math.round(N.late || 0), und: N.under || 0, ec: r1(E.n ? E.sum / E.n : 0), em: r1(E.max), ea: r1((E.amax || 0) * 180 / Math.PI) };
    if (this._netT) { N.gap = 0; N.g100 = 0; N.late = 0; N.under = 0; }
    this._corrT = null;
    return o;
  }
  // keep the picture alive: lost canvases are rebuilt, a broken camera / position is reset
  bindCanvas() {
    this.canvas.addEventListener('contextlost', e => { e.preventDefault && e.preventDefault(); this.lastErr = 'canvas lost'; });
    this.canvas.addEventListener('contextrestored', () => this.rebuildSprites('restored'));
  }
  // The main canvas stays lost: after a GPU / audio device reset (sleep, driver hiccup) Chrome sometimes never restores it,
  // and every draw call does nothing: a blank screen while the game and its sounds go on (seen 2026-12-19, hundreds of
  // "sprites rebuilt: lost" in the console). Swap in a fresh <canvas>: it gets a new context. (Input listens on window.)
  replaceCanvas() {
    const old = this.canvas, c = document.createElement('canvas');
    c.id = old.id; c.className = old.className; c.style.cssText = old.style.cssText;
    old.replaceWith(c);
    this.canvas = c; this.ctx = c.getContext('2d', { alpha: false });
    this.bindCanvas(); this.resize();
    if (this.rec && this.rec.on && this.recOn) try { this.rec.start(this.canvas, this.recFmt); } catch (e) { /* ignore */ }   // the clip recorder filmed the old one
    this.rebuildSprites('canvas replaced');
  }
  healthCheck() {
    const ctx = this.ctx, now = performance.now();
    if (ctx.isContextLost && ctx.isContextLost()) {   // give the browser 2 s to restore it by itself, then replace it
      if (!this._lostT) this._lostT = now;
      else if (now - this._lostT > 2000) { this._lostT = 0; this.replaceCanvas(); }
      return;
    }
    this._lostT = 0;
    if (spritesLost()) { this.rebuildSprites('lost'); return; }
    const c = this.cam, p = this.player;
    if (p && ![p.x, p.y, p.angle, p.R].every(Number.isFinite)) {
      const z = p.buf && p.buf[p.buf.length - 1];
      if (z) { p.x = z.x; p.y = z.y; p.angle = z.a; p.R = z.R; } else { p.x = this.whirl.x; p.y = this.whirl.y; p.angle = 0; p.R = 18; }
      p._err = { x: 0, y: 0, a: 0 }; this.inHist = []; this.lastErr = 'player position reset';
    }
    for (const f of this.fish) if (!Number.isFinite(f.lastSpeed)) f.lastSpeed = 0;
    if (![c.x, c.y, c.zoom].every(Number.isFinite)) { c.x = p ? p.x : this.whirl.x; c.y = p ? p.y : this.whirl.y; c.zoom = 0.6; this.lastErr = 'camera reset'; }
  }
  rebuildSprites(why) {
    purgeSprites(); this.dotPat = null;
    for (const f of this.fish) { f._body = null; f._lbl = null; }   // body and name-tag bitmaps may be gone too
    for (const r of this.rocks) r.sprite = this.rockSprite(r);
    this.lastErr = 'canvas restored (' + why + ')'; this.rebuilds = (this.rebuilds || 0) + 1;
    if (this.rebuilds <= 5) console.warn('sprites rebuilt:', why);
  }
  // profiler for the F readout: ms per part of the frame (smoothed), so a slow device shows where its time goes
  pm(k) {
    const t = performance.now(), P = this.prof, v = P[k] || 0, raw = t - this._pt; P[k] = v + (raw - v) * 0.05; this._pt = t;
    const W = P.win || (P.win = {}); if (!(W[k] >= raw)) W[k] = raw;   // worst frame of the current 2 s window
  }
  frame(now) {
    this._pt = performance.now(); const P = this.prof || (this.prof = {});
    P.net = (P.net || 0) + ((this._netMs || 0) - (P.net || 0)) * 0.05; { const W = P.win || (P.win = {}); if (!(W.net >= this._netMs)) W.net = this._netMs || 0; } this._netMs = 0;
    if (now - (this._hcT || 0) > 1000 || !Number.isFinite(this.cam.x)) { this._hcT = now; this.healthCheck(); }
    this.trackPerf(now - this.last);
    let dt = (now - this.last) / 1000; this.last = now;
    dt = clamp(dt, 0, 0.1);
    this.time += dt;
    this.whirl.rot += dt * 0.55;
    this.updateEntities(dt);
    if (this.state === 'playing' && this.player) this.updatePlayerControl();
    else this.sendInput(false);
    for (const p of this.particles) p.update(dt);
    { const ps = this.particles, pool = this.pPool || (this.pPool = []); let j = 0;   // dead ones go back to the pool
      for (let i = 0; i < ps.length; i++) { const q = ps[i]; if (q.life > 0) ps[j++] = q; else if (pool.length < 2000) pool.push(q); }
      ps.length = j; }
    for (const t of this.texts) t.update(dt);
    compact(this.texts, t => t.life > 0);
    if (this.banner) { this.banner.t -= dt; if (this.banner.t <= 0) this.banner = null; }
    this.zoneS += (this.zoneT - this.zoneS) * Math.min(1, dt * 3);
    if (this.state === 'playing' && this.player) { this.aliveT += dt; this.updateTips(dt); }
    this.frenzyFx(dt);
    if (this.deathTimer > 0) { this.deathTimer -= dt; if (this.deathTimer <= 0) this.showDeath(); }
    const pl = this.player, boosting = this.state === 'playing' && pl && pl.dashing;
    try { this.sound.setBoost(boosting ? 1 : 0, pl ? pl.lastSpeed : 0); this.sound.ambient(dt, this.state === 'playing'); }
    catch (e) { this.lastErr = 'sound: ' + e.message; }   // sound must never cost us the picture
    this.updateCamera(dt);
    this.pm('upd');
    this.render();
    if (this.rec && this.rec.on) {
      const pl = this.player;
      this.rec.frame(this.canvas, now, false, pl ? { name: pl.name, scales: pl.scales, kills: this.myKills, rank: this.lb.me } : null);
    }
    if (this.state === 'menu') this.drawPreviews(dt);
  }
  updateCamera(dt) {
    const cam = this.cam, p = this.player;
    // touch screens use the screen's area (not its short side), so a phone held sideways zooms in and fish stay readable
    const base = this.input.touchMode ? clamp(Math.sqrt(this.w * this.h) / 660, 0.7, 1.3) : clamp(Math.min(this.w, this.h) / 820, 0.55, 1.35);
    let zt = base, tx = null, ty = null, follow = 6;
    const touch = this.input.touchMode;
    if (p) {
      // touch: same close-up for a fresh fish, but zoom out faster as it grows, so a mid-size fish sees about as much as on a PC
      tx = p.x; ty = p.y; zt = base / (1 + (p.R - 12) * (touch ? TOUCH_ZOOM_GROW : ZOOM_GROW)) * (1 - 0.07 * p.boostGlow);
      // touch: look-ahead, the camera slides toward where the fish is heading (more sea in front, less behind)
      let lx = 0, ly = 0;
      if (touch && p.alive) {
        const ex = this.w / 2 / cam.zoom, ey = this.h / 2 / cam.zoom, c = Math.cos(p.angle), sn = Math.sin(p.angle);
        const reach = ex * ey / Math.hypot(ey * c, ex * sn);   // distance to the screen edge in the heading direction
        const go = clamp(p.lastSpeed / (BASE_SPEED * swimSizeK(p.R)), 0, 1);
        lx = c * reach * LOOK_AHEAD * go; ly = sn * reach * LOOK_AHEAD * go;
      }
      const k = Math.min(1, dt * 1.6);   // slow ease: turning doesn't whip the camera around
      cam.lx = lerp(cam.lx || 0, lx, k); cam.ly = lerp(cam.ly || 0, ly, k);
      tx += cam.lx; ty += cam.ly;
    } else { cam.lx = cam.ly = 0; }
    if (!p && this.camTarget) { tx = this.camTarget.x; ty = this.camTarget.y; follow = this.state === 'menu' ? 1.5 : 3; zt = base * (this.state === 'menu' ? 0.8 : 0.9); }
    if (tx !== null) {
      if (Math.hypot(tx - cam.x, ty - cam.y) > 4000) { cam.x = tx; cam.y = ty; }   // first frame / respawn far away: jump
      cam.x = lerp(cam.x, tx, Math.min(1, dt * follow)); cam.y = lerp(cam.y, ty, Math.min(1, dt * follow));
    }
    if (this.promo && this.zoomK) zt *= this.zoomK;   // ?promo filming: closer camera
    cam.zoom = lerp(cam.zoom, zt, Math.min(1, dt * 1.8));
    cam.shake *= Math.exp(-dt * 9);
    cam.ox = (Math.random() * 2 - 1) * cam.shake; cam.oy = (Math.random() * 2 - 1) * cam.shake;
  }

  /* ---------- coral rock sprite (deterministic from the server seed) ---------- */
  rockSprite(rock) {
    const R = mulberry32(rock.seed), sr = (a, b) => a + R() * (b - a), sri = (a, b) => Math.floor(sr(a, b + 1)), spk = arr => arr[Math.floor(R() * arr.length)];
    const pad = 40, size = Math.ceil(rock.r * 2 + pad * 2);
    const c = document.createElement('canvas'); c.width = c.height = size;
    const g = c.getContext('2d'), cx = size / 2, cy = size / 2, r = rock.r;
    const pts = [], n = 22;
    for (let i = 0; i < n; i++) { const a = i / n * TAU; const rr = r * sr(0.9, 1.08); pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]); }
    const blob = () => {
      g.beginPath();
      for (let i = 0; i < n; i++) {
        const p = pts[i], q = pts[(i + 1) % n];
        const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
        if (i === 0) g.moveTo(mx, my); else g.quadraticCurveTo(p[0], p[1], mx, my);
      }
      g.quadraticCurveTo(pts[0][0], pts[0][1], (pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2);
      g.closePath();
    };
    g.save(); g.translate(10, 14); blob(); g.fillStyle = 'rgba(0,0,0,0.35)'; g.fill(); g.restore();
    blob();
    const grad = g.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.1, cx, cy, r * 1.1);
    grad.addColorStop(0, '#5b6f86'); grad.addColorStop(0.6, '#33465e'); grad.addColorStop(1, '#1b2638');
    g.fillStyle = grad; g.fill();
    g.lineWidth = 3; g.strokeStyle = 'rgba(140,190,230,0.25)'; g.stroke();
    g.save(); blob(); g.clip();
    for (let i = 0; i < 14; i++) {
      g.fillStyle = `rgba(${sri(10, 40)},${sri(20, 50)},${sri(40, 70)},0.35)`;
      g.beginPath(); g.arc(cx + sr(-r, r) * 0.8, cy + sr(-r, r) * 0.8, sr(r * 0.08, r * 0.22), 0, TAU); g.fill();
    }
    g.restore();
    const coralHues = [330, 15, 280, 45, 175];
    for (let k = 0; k < 7; k++) {
      const a = sr(0, TAU), d = sr(0.1, 0.75) * r;
      const bx = cx + Math.cos(a) * d, by = cy + Math.sin(a) * d, hue = spk(coralHues);
      g.strokeStyle = `hsl(${hue},75%,58%)`; g.lineCap = 'round';
      const branch = (x, y, ang, len, w, depth) => {
        const x2 = x + Math.cos(ang) * len, y2 = y + Math.sin(ang) * len;
        g.lineWidth = w; g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke();
        if (depth > 0) { branch(x2, y2, ang - sr(0.3, 0.7), len * 0.7, w * 0.7, depth - 1); branch(x2, y2, ang + sr(0.3, 0.7), len * 0.7, w * 0.7, depth - 1); }
        else { g.fillStyle = `hsl(${hue},90%,75%)`; g.beginPath(); g.arc(x2, y2, w * 1.1, 0, TAU); g.fill(); }
      };
      branch(bx, by, sr(0, TAU), r * sr(0.12, 0.2), r * 0.05, 2);
    }
    for (let i = 0; i < 18; i++) {
      const a = sr(0, TAU), d = sr(0.2, 0.9) * r;
      g.fillStyle = `hsla(${spk([190, 300, 50])},100%,70%,0.8)`;
      g.beginPath(); g.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, sr(2, 4), 0, TAU); g.fill();
    }
    return c;
  }

  /* ---------- HUD parts that read server summaries ---------- */
  // HUD pieces (leaderboard, radar, F readout) are painted into their own small canvas and only repainted when what
  // they show changes (key); every other frame is one drawImage. Drawing their text / ~450 radar dots each frame cost more.
  hudLayer(name, key, w, h, paint) {
    const L = this._hud || (this._hud = {}), dpr = this.dpr, P = 2;   // P: room for the panels' 1 px outline
    const c = L[name] || (L[name] = { cv: document.createElement('canvas'), key: null });
    key += '|' + w + '|' + h + '|' + dpr;
    if (c.key !== key) {
      c.key = key;
      c.cv.width = Math.ceil((w + P * 2) * dpr); c.cv.height = Math.ceil((h + P * 2) * dpr);   // (also clears it)
      const g = c.cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, P * dpr, P * dpr); paint(g);
    }
    return c;
  }
  blitHud(ctx, c, x, y, w, h) { ctx.drawImage(c.cv, x - 2, y - 2, w + 4, h + 4); }
  drawLeaderboard(ctx, x, y, w, n) {
    const lb = this.lb, top = lb.top.slice(0, n), pRank = lb.me || 0, extra = pRank > n && this.player ? 1 : 0;
    const h = 36 + (top.length + extra) * 21 + 6;
    let key = n + '|' + this.myId + '|' + pRank + '|' + (lb.bty ? lb.bty.join(',') : '');
    for (const r of top) key += '|' + r.join(',');
    if (extra) { const p = this.player; key += '|' + p.id + ',' + p.name + ',' + p.scales + ',' + p.level; }
    this.blitHud(ctx, this.hudLayer('lb', key, w, h, g => this.paintLeaderboard(g, 0, 0, w, n)), x, y, w, h);
  }
  paintLeaderboard(ctx, x, y, w, n) {
    const lb = this.lb, top = lb.top.slice(0, n), me = this.myId;
    const pRank = lb.me || 0, extra = pRank > n && this.player ? 1 : 0;
    const lh = 21, h = 36 + (top.length + extra) * lh + 6;
    this.panel(ctx, x, y, w, h);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    ctx.font = '800 13px "Segoe UI",sans-serif'; ctx.fillStyle = '#7fe7ff';
    ctx.fillText('LEADERBOARD', x + w / 2, y + 18);
    const row = (id, name, scales, level, human, rank, ry) => {
      const mine = id === me && me !== 0;
      if (mine) { ctx.fillStyle = 'rgba(127,231,255,0.16)'; ctx.fillRect(x + 4, ry - lh / 2 + 1, w - 8, lh - 2); }
      ctx.textAlign = 'left'; ctx.font = `${mine ? 800 : 600} 13px "Segoe UI",sans-serif`;
      ctx.fillStyle = rank === 1 ? '#ffd35c' : mine ? '#fff' : human ? '#e8fbff' : '#cfe6f2';
      if (!mine && this.hideName(id, human)) name = 'Player';
      if (name.length > 12) name = name.slice(0, 11) + '…';
      ctx.fillText(`${rank}. ${name}`, x + 12, ry);
      ctx.textAlign = 'right'; ctx.fillStyle = `hsl(${levelHue(level)},90%,72%)`;
      ctx.fillText(scales, x + w - 12, ry);
    };
    top.forEach((r, i) => row(r[0], r[1], r[2], r[3], r[4], i + 1, y + 36 + i * lh + lh / 2 - 4));
    if (top.length && lb.bty && lb.bty[0] === top[0][0]) {   // bounty on #1
      ctx.font = '600 13px "Segoe UI",sans-serif'; const sw = ctx.measureText(String(top[0][2])).width;
      ctx.font = '800 11px "Segoe UI",sans-serif'; ctx.textAlign = 'right'; ctx.fillStyle = '#ffd35c';
      ctx.fillText(`★${lb.bty[1]}`, x + w - 18 - sw, y + 36 + lh / 2 - 4);
    }
    if (extra) { const p = this.player; row(p.id, p.name, p.scales, p.level, 1, pRank, y + 36 + top.length * lh + lh / 2 - 4); }
  }
  drawMinimap(ctx, x, y, size) {
    this.panel(ctx, x, y, size, size);
    const Z = this.zoneBox(), s = (size - 12) / Z.s, ox = x + 6 - Z.x0 * s, oy = y + 6 - Z.y0 * s, bx = x + 6, by = y + 6;
    ctx.save();
    this.roundRect(ctx, bx, by, size - 12, size - 12, 8); ctx.clip();
    ctx.fillStyle = 'rgba(10,60,100,0.35)'; ctx.fillRect(bx, by, size - 12, size - 12);
    const w = this.whirl;
    ctx.strokeStyle = 'rgba(120,230,255,0.45)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(ox + w.x * s, oy + w.y * s, w.r * s, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.arc(ox + w.x * s, oy + w.y * s, w.r * s * 0.5, w.rot, w.rot + 4); ctx.stroke();
    const p = this.player, mm = this.lb.mm || { f: [] };
    // radar: every fish as a dot, coloured by size relative to you: red = bigger (danger), green = smaller (prey), pale = about your size
    const rd = this.radar;
    if (rd) {   // repainted when a new radar arrives (1/s), your size changes or the zone moves (see hudLayer)
      const iw = size - 12, mb = p ? Math.log2(p.scales + 1) * 18 : 60;
      const key = this.radarV + '|' + Math.round(mb * 4) + '|' + Math.round(Z.x0) + '|' + Math.round(Z.y0) + '|' + Math.round(Z.s);
      this.blitHud(ctx, this.hudLayer('radar', key, iw, iw, g => {
        const k = WORLD.w / 256 * s, dot = size < 120 ? 1.3 : 2, lx = -Z.x0 * s, ly = -Z.y0 * s;   // layer origin = (bx, by)
        const cols = ['rgba(120,255,170,0.75)', 'rgba(230,240,255,0.6)', 'rgba(255,95,95,0.8)'];
        for (let c = 0; c < 3; c++) {
          g.fillStyle = cols[c];
          for (let i = 0; i < rd.length; i += 3) {
            const d = rd[i + 2] - mb, cls = d > 5 ? 2 : d < -5 ? 0 : 1;
            if (cls !== c) continue;
            const r = dot * (0.45 + rd[i + 2] / 160);   // bigger fish = bigger dot
            g.fillRect(lx + (rd[i] + 0.5) * k - r / 2, ly + (rd[i + 1] + 0.5) * k - r / 2, r, r);
          }
        }
      }), bx, by, iw, iw);
    }
    // food rain: a pulsing gold circle
    const fz = this.frenzy;
    if (fz) {
      const live = fz.t + (this.time - fz.at) >= 0, pr = Math.max(4, fz.r * s) * (1 + 0.25 * Math.sin(this.time * 6));
      ctx.fillStyle = live ? 'rgba(255,200,60,0.45)' : 'rgba(255,200,60,0.2)'; ctx.strokeStyle = '#ffd35c'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(ox + fz.x * s, oy + fz.y * s, pr, 0, TAU); ctx.fill(); ctx.stroke();
    }
    // other players: cyan diamonds
    if (this.lb.hp) {
      ctx.fillStyle = '#5ff2ff'; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.lineWidth = 1;
      for (const [id, hx, hy] of this.lb.hp) {
        if (id === this.myId) continue;
        const qx = ox + hx * s, qy = oy + hy * s, d = 3.6;
        ctx.beginPath(); ctx.moveTo(qx, qy - d); ctx.lineTo(qx + d, qy); ctx.lineTo(qx, qy + d); ctx.lineTo(qx - d, qy); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    }
    // the top 5 on top of the radar
    mm.f.forEach(([fx, fy], i) => {
      ctx.fillStyle = i === 0 ? '#ffd35c' : '#ffb25c'; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(ox + fx * s, oy + fy * s, i === 0 ? 3.8 : 3, 0, TAU); ctx.fill(); ctx.stroke();
    });
    if (p) {
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1;
      ctx.save(); ctx.translate(ox + p.x * s, oy + p.y * s); ctx.rotate(p.angle);
      ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-4, -4); ctx.lineTo(-4, 4); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
      const z = this.cam.zoom;
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.strokeRect(ox + (this.cam.x - this.w / 2 / z) * s, oy + (this.cam.y - this.h / 2 / z) * s, this.w / z * s, this.h / z * s);
    }
    ctx.restore();
  }


  /* ---------- setup / helpers ---------- */
  resize() {
    // and at most ~4.2 million canvas pixels: a 4K / retina screen at dpr 2 was 8+ MP a frame (4x a 1080p one) for detail
    // hard to see in motion; 1080p, 1440p and phones are below the cap and unchanged
    this.dpr = Math.min(this.qual.dpr, window.devicePixelRatio || 1, Math.sqrt(4.2e6 / Math.max(1, innerWidth * innerHeight)));
    this.w = innerWidth; this.h = innerHeight;
    this.canvas.width = Math.floor(this.w * this.dpr); this.canvas.height = Math.floor(this.h * this.dpr);
  }

  setupUI() {
    const sk = document.getElementById('skins');
    SKIN_HUES.forEach((h, i) => {
      const d = document.createElement('div');
      d.className = 'sw' + (i === 0 ? ' sel' : '');
      d.style.background = `radial-gradient(circle at 35% 35%, hsl(${h},90%,75%), hsl(${h},80%,45%))`;
      d.style.color = `hsl(${h},90%,60%)`;
      d.onclick = () => { this.selectedHue = h; this.drawPreviews(); sk.querySelectorAll('.sw').forEach(x => x.classList.remove('sel')); d.classList.add('sel'); };
      sk.appendChild(d);
    });
    // species picker (cosmetic, like a slither.io skin): one card per species with a live swimming preview
    const st = document.getElementById('styles');
    try { this.selectedStyle = clamp(+localStorage.getItem('spearfish_style') || 0, 0, STYLES.length - 1); } catch (e) { this.selectedStyle = 0; }
    this.previews = [];
    SH.STYLE_ORDER.forEach(i => {   // plainest first, flashiest (and dearest) last
      const name = STYLES[i], b = document.createElement('div');
      b.className = 'stc tier-' + SPECIES_TIER(SPECIES_PRICE[i]).toLowerCase() + (i === this.selectedStyle ? ' sel' : '');
      b.dataset.i = i;
      const cv = document.createElement('canvas'), lab = document.createElement('div');
      const price = document.createElement('div'); price.className = 'price';
      lab.textContent = name; b.appendChild(cv); b.appendChild(lab); b.appendChild(price);
      b.onclick = () => {
        this.sfx('click'); this.selectedStyle = i;
        try { localStorage.setItem('spearfish_style', i); } catch (e) { /* ignore */ }
        st.querySelectorAll('.stc').forEach(x => x.classList.remove('sel')); b.classList.add('sel');
        this.updateShopUI();
      };
      st.appendChild(b);
      this.previews.push({ cv, fish: { id: i * 7.3, style: i, hue: this.selectedHue, R: 12, x: 0, y: 0, angle: 0, swim: i, boostGlow: 0, dashing: false, iframes: 0, flash: 0 } });
    });
    this.drawPreviews();
    this.updateShopUI();
    const ni = document.getElementById('nameInput');
    try { ni.value = localStorage.getItem('spearfish_name') || ''; } catch (e) { /* ignore */ }
    // phones / tablets in the browser: PLAY also switches to full screen (Android, iPad). An iPhone can't,
    // so it gets a one-line tip to add the game to the home screen, which opens it full screen.
    // an ad between games may come first (public/ads.js); not before the UNLOCK prompt of a locked species
    const play = () => {
      if (this.input.touchMode && !onCG) goFullscreen();   // CrazyGames has its own full-screen button
      if (this.state === 'playing' || this.state === 'joining' || !this.ws || this.ws.readyState !== 1 || !this.owns(this.selectedStyle)) { this.start(); return; }
      this.ads.beforeLife(!!(this.prof && this.prof.noAds), () => this.start());
    };
    document.getElementById('playBtn').onclick = play;
    document.getElementById('langBtn').onclick = () => {
      this.sfx('click'); this.vn = !this.vn;
      try { localStorage.setItem('spearfish_lang', this.vn ? 'vi' : 'en'); localStorage.setItem('spearfish_lang_set', '1'); } catch (e) { /* ignore */ }
      this.applyLang();
    };
    this.initLang();
    document.getElementById('adDoubleBtn').onclick = () => { this.sfx('click'); this.adReady(false); this.ads.watchReward(); };
    document.getElementById('dailyBtn').onclick = () => { this.sfx('click'); this.openDaily(true); };
    document.getElementById('dailyX').onclick = () => this.openDaily(false);
    document.getElementById('dailyClaim').onclick = () => { this.sfx('click'); this.sendJSON({ t: 'daily' }); };
    document.getElementById('daily').onclick = e => { if (e.target.id === 'daily') this.openDaily(false); };
    document.getElementById('againBtn').onclick = play;
    const tip = document.getElementById('homeTip');
    let tipOff = false; try { tipOff = localStorage.getItem('spearfish_hometip') === '0'; } catch (e) { /* ignore */ }
    if (tip && !tipOff && isIPhoneBrowser()) tip.classList.remove('hidden');
    document.getElementById('homeTipX').onclick = () => { tip.classList.add('hidden'); try { localStorage.setItem('spearfish_hometip', '0'); } catch (e) { /* ignore */ } };
    // accounts + sharing
    document.getElementById('acct').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.cglogin) { b.disabled = true; CG.login().then(() => { b.disabled = false; }); }
      else if (b.dataset.login) { this.sendJSON({ t: 'login', provider: b.dataset.login }); b.disabled = true; setTimeout(() => { b.disabled = false; }, 3000); }
      else if (b.dataset.hist) document.getElementById('hist').classList.toggle('hidden');
    };
    document.getElementById('shareBtn').onclick = () => this.shareRun();
    for (const id of ['inviteBtn', 'inviteBtn2']) document.getElementById(id).onclick = () => this.invite();
    document.getElementById('storeBtn').onclick = () => this.store.open();
    document.getElementById('starBal').onclick = e => { const b = e.target.closest('[data-store]'); if (b) this.store.open(b.dataset.store); };
    document.getElementById('clipTabs').onclick = e => { const b = e.target.closest('[data-clip]'); if (b) this.selectClip(+b.dataset.clip); };
    const tp = document.getElementById('tauntPop');
    tp.addEventListener('pointerdown', e => { const b = e.target.closest('[data-emoteid]'); if (b) { e.preventDefault(); e.stopPropagation(); this.sendEmoteId(+b.dataset.emoteid); } });
    tp.addEventListener('touchstart', e => e.stopPropagation(), { passive: true });
    const eb = document.getElementById('emoteBar');
    eb.addEventListener('pointerdown', e => { const b = e.target.closest('[data-emote]'); if (b) { e.preventDefault(); e.stopPropagation(); this.sendEmote(+b.dataset.emote); } });
    eb.addEventListener('touchstart', e => e.stopPropagation(), { passive: true });
    const ebt = document.getElementById('emoteBtn');
    ebt.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); this.openEmotes(!this._emoteOpen); });
    ebt.addEventListener('touchstart', e => e.stopPropagation(), { passive: true });
    const rf = document.getElementById('recFmt');
    rf.value = this.recFmt; rf.disabled = !this.rec;
    rf.onchange = () => { this.recFmt = rf.value === 'tall' ? 'tall' : 'wide'; try { localStorage.setItem('spearfish_recfmt', this.recFmt); } catch (e) { /* ignore */ } };
    document.getElementById('saveBtn').onclick = () => this.saveVideo();
    document.getElementById('linkBtn').onclick = () => this.copyLink();
    document.getElementById('fbBtn').onclick = () => this.shareFacebook();
    for (const b of document.querySelectorAll('#hands button')) b.onclick = () => this.input.setHands(b.dataset.h === '1');
    this.input.setHands(this.input.oneHand);
    const rt = document.getElementById('recToggle');
    rt.checked = this.recOn; rt.disabled = !this.rec;
    if (!this.rec) rt.parentElement.title = 'This browser cannot record video';
    rt.onchange = () => { this.recOn = rt.checked; try { localStorage.setItem('spearfish_rec', rt.checked ? '1' : '0'); } catch (e) { /* ignore */ } };
    this.updateShareUI();
    document.getElementById('menuBtn').onclick = () => {
      document.getElementById('death').classList.add('hidden');
      document.getElementById('menu').classList.remove('hidden');
      this.state = 'menu';
    };
    if (this.input.touchMode) this.showTouchUI(false);
    // sound: unlock on the first gesture (iOS needs touchend/click), mute button, pause when the tab is hidden
    const unlock = () => this.sound.unlock();
    for (const ev of ['pointerdown', 'touchend', 'click', 'keydown']) window.addEventListener(ev, unlock, { capture: true, passive: true });
    const toggle = e => { e.preventDefault(); e.stopPropagation(); this.toggleMute(); };
    for (const mb of document.querySelectorAll('.sndBtn')) {
      mb.addEventListener('click', toggle);
      mb.addEventListener('touchend', toggle, { passive: false });
      mb.addEventListener('touchstart', e => e.stopPropagation(), { passive: true });
    }
    this.updateMuteBtn();
    document.addEventListener('visibilitychange', () => {
      const c = this.sound.ctx; if (!c) return;
      if (document.hidden) c.suspend().catch(() => {}); else c.resume().catch(() => {});
    });
  }
  // touch layout: thumb sticks are drawn on the canvas; the body class moves the DOM buttons out of their way
  showTouchUI(show = true) { document.body.classList.toggle('touch', !!this.input.touchMode); this.updateEmoteBar(this.state === 'playing'); void show; }
  // play a sound; with a world position it fades with on-screen distance and pans left/right
  sfx(name, x, y) {
    const s = this.sound; if (!s.on) return;
    let v = 1, pan = 0;
    if (x !== undefined) {
      const sx = (x - this.cam.x) * this.cam.zoom, sy = (y - this.cam.y) * this.cam.zoom;
      v = 1 - Math.hypot(sx, sy) / (Math.max(this.w, this.h) * 0.8);
      if (v <= 0.05) return;
      pan = clamp(sx / (this.w / 2), -1, 1) * 0.6;
    }
    s.play(name, v, pan);
  }
  toggleMute() {
    this.sound.unlock();
    this.sound.setMuted(!this.sound.muted);
    this.updateMuteBtn();
  }
  updateMuteBtn() {
    const off = this.sound.muted;
    for (const b of document.querySelectorAll('.sndBtn')) {
      b.classList.toggle('off', off);
      b.title = off ? 'Sound off · click or press M to turn on' : 'Sound on · click or press M to mute';
      b.setAttribute('aria-pressed', off ? 'false' : 'true');
    }
  }
  // short haptic tick on phones that support it (Android; iOS Safari ignores vibrate)
  buzz(ms) { if (this.input.touchMode && navigator.vibrate) { try { navigator.vibrate(ms); } catch (e) { /* ignore */ } } }

  emit(x, y, vx, vy, life, size, h, s, l, type, drag = 2, grow = 0) {
    if (this.particles.length > this.qual.particles) return null;
    const pool = this.pPool || (this.pPool = []);
    const p = pool.length ? pool.pop().init(x, y, vx, vy, life, size, h, s, l, type, drag, grow) : new Particle(x, y, vx, vy, life, size, h, s, l, type, drag, grow);
    this.particles.push(p);
    return p;
  }
  text(x, y, str, color, size, life) { this.texts.push(new FloatText(x, y, str, color, size, life)); }
  showBanner(text, sub, hue, big) { this.banner = { text, sub, hue, big: !!big, t: 2.6 }; }
  onScreen(x, y, m) {
    const z = this.cam.zoom, hw = this.w / 2 / z + m, hh = this.h / 2 / z + m;
    return Math.abs(x - this.cam.x) < hw && Math.abs(y - this.cam.y) < hh;
  }
  shake(amount, x, y) {
    if (x !== undefined) { const d = Math.hypot(x - this.cam.x, y - this.cam.y); amount *= clamp(1 - d / 1400, 0, 1); }
    this.cam.shake = Math.max(this.cam.shake, amount);
  }

  playerGain(n) {
    const p = this.player; if (!p) return;
    this.sfx('scale');
    if (this.gainText && this.gainText.life > 0.6 && this.texts.includes(this.gainText)) {
      this.gainText.amount += n; this.gainText.text = `+${this.gainText.amount} Scale${this.gainText.amount > 1 ? 's' : ''}`;
      this.gainText.life = this.gainText.max; this.gainText.x = p.x; this.gainText.y = p.y - p.R * 1.8;
    } else {
      const t = new FloatText(p.x, p.y - p.R * 1.8, `+${n} Scale${n > 1 ? 's' : ''}`, '#7dffb0', 19, 1.1);
      t.amount = n; this.texts.push(t); this.gainText = t;
    }
  }

  // watch real frame times and step quality down/up; levels that keep failing are not retried
  trackPerf(rawMs) {
    const pf = this.perf;
    if (!(rawMs > 0) || rawMs > 250) return;            // tab hidden / first frame: ignore
    if (this.promo) return;                             // ?promo filming: keep full quality
    // a lone hitch (loading sprites on join, a GC, a lost frame) counts as one 50 ms frame: before, a single 200 ms frame
    // lifted the average past 22 ms and dropped a 60 FPS phone to the lowest quality at the start of every game for a minute+
    pf.avg += (Math.min(rawMs, 50) - pf.avg) * 0.05;
    pf.fps = 1000 / pf.avg;
    pf.check += rawMs / 1000;
    if (pf.check < 1.5) return;
    pf.check = 0;
    if (pf.lastDown) {   // a step down that didn't help, while frames are mostly idle: the display is refresh-capped (e.g. 30 Hz low-power mode)
      // A busy frame (work near the 16.7 ms budget: 14+ ms) is NOT capped: 25 -> 19 ms still shows 30 FPS (vsync rounds it), so keep
      // stepping down instead of going back up, or a slow machine stays stuck at 30 FPS on high quality forever.
      const before = pf.lastDown; pf.lastDown = 0;
      if (pf.avg > before * 0.9 && pf.avg < 36 && (pf.work || 0) < 14) { pf.fails[this.quality - 1]--; this.setQuality(this.quality - 1); pf.cappedUntil = this.time + 20; return; }   // looks refresh-capped: pause, retry later
    }
    if (pf.avg > 22 && !(this.time < (pf.cappedUntil || 0)) && this.quality < QUALITY.length - 1) {   // under ~45 FPS
      pf.fails[this.quality]++; pf.lastDown = pf.avg; this.setQuality(this.quality + 1); pf.good = 0;
    } else if (pf.avg < 17.6 && this.quality > 0) {                   // holding ~60 FPS
      pf.good += 1.5;
      const up = this.quality - 1;
      if (pf.good >= 10 + pf.fails[up] * 15 && pf.fails[up] < 3) { this.setQuality(up); pf.good = 0; }
    } else pf.good = 0;
  }
  setQuality(q) {
    this.quality = q; this.qual = QUALITY[q];
    try { localStorage.setItem('spearfish_q', String(q)); } catch (e) { /* ignore */ }   // next visit starts here
    if (!this.perf.lastDown) this.perf.avg = 16.7;   // keep the measured average when judging a step down
    this.resize();
  }
  // species cards in the menu: redraw the little swimming fish (only while the menu is open)
  drawPreviews(dt = 0) {
    if (!this.previews) return;
    const menu = document.getElementById('menu');
    if (menu && menu.classList.contains('hidden')) return;
    for (const pv of this.previews) {
      const cv = pv.cv, w = cv.clientWidth || 110, hgt = cv.clientHeight || 46, d = Math.min(this.dpr, 2);
      if (cv.width !== Math.round(w * d)) { cv.width = Math.round(w * d); cv.height = Math.round(hgt * d); }
      const f = pv.fish, ctx = cv.getContext('2d');
      f.hue = this.selectedHue; f.swim += dt * 7; f.R = Math.min(w / 5, hgt / 2.7);
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.setTransform(d, 0, 0, d, w * 0.45, hgt * 0.56);
      this.drawFish(ctx, f, false);
    }
  }

  /* =====================================================================
     Rendering
     ===================================================================== */
  w2s(x, y) { return [(x - this.cam.x) * this.cam.zoom + this.w / 2, (y - this.cam.y) * this.cam.zoom + this.h / 2]; }
  render() {
    const ctx = this.ctx, cam = this.cam, z = cam.zoom, dpr = this.dpr;
    this._bsBudget = 3;   // body sprite re-renders allowed this frame (see bodySprite)
    // background (screen space)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    if (!this._bg || this._bgH !== this.h) {   // built once per window height, not every frame
      this._bgH = this.h; this._bg = ctx.createLinearGradient(0, 0, 0, this.h);
      this._bg.addColorStop(0, '#06345a'); this._bg.addColorStop(1, '#021326');
      this._rayG = ctx.createLinearGradient(0, 0, 0, this.h);   // light rays: one gradient, each ray's brightness via globalAlpha
      this._rayG.addColorStop(0, 'rgb(140,220,255)'); this._rayG.addColorStop(1, 'rgba(140,220,255,0)');
    }
    ctx.fillStyle = this._bg; ctx.fillRect(0, 0, this.w, this.h);
    // world transform
    const wk = dpr * z, wox = dpr * (this.w / 2 - cam.x * z + cam.ox), woy = dpr * (this.h / 2 - cam.y * z + cam.oy);
    this.wt = { k: wk, ox: wox, oy: woy };
    ctx.setTransform(wk, 0, 0, wk, wox, woy);
    const hw = this.w / 2 / z, hh = this.h / 2 / z;
    const vx0 = cam.x - hw, vx1 = cam.x + hw, vy0 = cam.y - hh, vy1 = cam.y + hh;
    this.drawSeafloor(ctx, vx0, vy0, vx1, vy1);
    this.drawWhirlpool(ctx);
    this.pm('bg');
    this.drawItems(ctx, vx0, vy0, vx1, vy1);
    this.pm('items');
    for (const r of this.rocks) {
      if (r.x + r.r + 50 < vx0 || r.x - r.r - 50 > vx1 || r.y + r.r + 50 < vy0 || r.y - r.r - 50 > vy1) continue;
      ctx.drawImage(r.sprite, r.x - r.sprite.width / 2, r.y - r.sprite.height / 2);
    }
    for (const t of this.torpedoes) if (t.state === 'IDLE' && this.onScreen(t.x, t.y, 80)) this.drawTorpedo(ctx, t);
    // tethers & towed torpedoes
    for (const t of this.torpedoes) if (t.state === 'TOWED' && this.onScreen(t.x, t.y, 200)) { this.drawTether(ctx, t); this.drawTorpedo(ctx, t); }
    // aim guide for the player
    const p = this.player;
    if (p && p.alive && p.towed) {
      const a = this.aimAngle, c = Math.cos(a), s = Math.sin(a);
      ctx.save(); ctx.setLineDash([10, 12]); ctx.lineDashOffset = -this.time * 60;
      const aiming = this.input.aim.active;   // brighter while the player drags FIRE to aim
      ctx.strokeStyle = aiming ? 'rgba(255,200,130,0.8)' : 'rgba(255,190,120,0.35)'; ctx.lineWidth = (aiming ? 3.5 : 2) / z;
      ctx.beginPath(); ctx.moveTo(p.x + c * p.R * 1.2, p.y + s * p.R * 1.2); ctx.lineTo(p.x + c * (p.R * 1.2 + TORPEDO_RANGE), p.y + s * (p.R * 1.2 + TORPEDO_RANGE)); ctx.stroke();
      ctx.restore();
    }
    // fish: every fish on screen in full detail (the server does the simulation, the client only draws what it sees)
    this.pm('misc');
    const list = this.drawList; list.length = 0;
    for (const f of this.fish) if (f.alive && this.onScreen(f.x, f.y, f.R * 4)) { f._camD = dist2(f.x, f.y, cam.x, cam.y); list.push(f); }
    list.sort((a, b) => a._camD - b._camD);
    const detail = this.detailSet; detail.clear();
    // full detail for every fish on screen at top quality; lower levels (picked by trackPerf on a slow device) keep it for
    // the nearest qual.fish plus any fish big on screen, the rest are drawn as cheap silhouettes
    const cap = this.qual.fish;
    for (let i = 0, n = 0; i < list.length; i++) {
      const f = list[i], px = f.R * z;
      if (px < 7 && !f.isPlayer) continue;   // a few pixels on screen: the silhouette looks the same and costs a fraction
      if (n < cap || px > 40) { detail.add(f); n++; }
    }
    if (p && p.alive) detail.add(p);
    this.drawWakes(ctx);
    this.drawBoostTrails(ctx);
    for (let i = list.length - 1; i >= 0; i--) this.drawFish(ctx, list[i], !detail.has(list[i]));   // far ones first, near ones on top
    this.pm('fish'); this._nDetail = detail.size;
    // (belly cue outline removed: a belly only lights up / blinks when it is actually struck and loses scales)
    for (const t of this.torpedoes) if (t.state === 'FIRED' && this.onScreen(t.x, t.y, 80)) this.drawTorpedo(ctx, t);
    // particles (additive)
    ctx.globalCompositeOperation = 'lighter';
    // bubbles (most particles) are batched: one path per colour and alpha band instead of a stroke each
    const bb = this._bubB || (this._bubB = new Map()), BA = 6; for (const v of bb.values()) v.length = 0;
    const minS = 0.4 / z;   // smaller than ~half a pixel on screen: not drawn
    for (const pt of this.particles) {
      if (!(pt.x > vx0 - 60 && pt.x < vx1 + 60 && pt.y > vy0 - 60 && pt.y < vy1 + 60)) continue;
      if (pt.type === 'bubble') {
        if (pt.size < minS || pt.life <= 0) continue;
        const band = Math.min(BA - 1, Math.floor(clamp(pt.life / pt.max, 0, 1) * BA)), key = pt.col + band;
        let arr = bb.get(key); if (!arr) { arr = []; arr.col = pt.col; arr.band = band; bb.set(key, arr); }
        arr.push(pt);
      } else pt.draw(ctx);
    }
    ctx.lineWidth = 1;
    for (const arr of bb.values()) {
      if (!arr.length) continue;
      ctx.globalAlpha = (arr.band + 0.5) / BA * 0.55; ctx.strokeStyle = arr.col; ctx.beginPath();
      for (const pt of arr) { const r = Math.max(0.1, pt.size); ctx.moveTo(pt.x + r, pt.y); ctx.arc(pt.x, pt.y, r, 0, TAU); }
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    // arena boundary, food rain circle
    this.drawBounds(ctx); this.drawFrenzy(ctx);
    this.pm('fx');
    // screen-space layers
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawLightRays(ctx);
    this.drawLabels(ctx);
    this.drawTexts(ctx);
    if (this.input.touchMode && !this.promo) this.drawEdgeArrows(ctx);
    this.pm('ui');
    this.drawHUD(ctx);
    this.pm('hud');
  }
  // touch: arrows on the screen edge for what is just off screen: bigger fish (red), other fish of a size to matter (white),
  // torpedoes coming at you (orange). The closer it is, the bigger and brighter the arrow.
  drawEdgeArrows(ctx) {
    const p = this.player;
    if (this.state !== 'playing' || !p || !p.alive) return;
    const W = this.w, H = this.h, z = this.cam.zoom, pad = 22, [px, py] = this.w2s(p.x, p.y);
    const range = Math.hypot(W, H) / 2 / z + RADAR_MARGIN, marks = this._edgeMarks || (this._edgeMarks = []);
    marks.length = 0;
    const add = (x, y, r, d, kind) => {
      const [sx, sy] = this.w2s(x, y), m = r * z;
      if (sx > -m && sx < W + m && sy > -m && sy < H + m) return;   // on screen: nothing to show
      if (d < range) marks.push({ sx, sy, d, kind });
    };
    for (const f of this.fish) {
      if (!f.alive || f === p || f.R < p.R * 0.6) continue;           // much smaller fish are no threat: skip
      add(f.x, f.y, f.R * 1.4, Math.hypot(f.x - p.x, f.y - p.y), f.R > p.R * 1.15 ? 'big' : 'fish');
    }
    for (const t of this.torpedoes) {
      if (t.state !== 'FIRED' || t.ownerId === p.id) continue;
      const dx = p.x - t.x, dy = p.y - t.y, d = Math.hypot(dx, dy);
      if ((Math.cos(t.angle) * dx + Math.sin(t.angle) * dy) / (d || 1) > 0.5) add(t.x, t.y, t.r, d, 'torp');   // heading my way
    }
    if (!marks.length) return;
    marks.sort((a, b) => a.d - b.d);
    ctx.save();
    for (let i = 0; i < Math.min(6, marks.length); i++) {
      const m = marks[i], dx = m.sx - px, dy = m.sy - py, a = Math.atan2(dy, dx);
      // where the line player -> target leaves the screen (inset by pad)
      let k = Infinity;
      if (dx > 0) k = Math.min(k, (W - pad - px) / dx); else if (dx < 0) k = Math.min(k, (pad - px) / dx);
      if (dy > 0) k = Math.min(k, (H - pad - py) / dy); else if (dy < 0) k = Math.min(k, (pad - py) / dy);
      if (!Number.isFinite(k) || k <= 0) continue;
      const ax = px + dx * k, ay = py + dy * k;
      const near = clamp(1 - m.d / range, 0, 1), s = 7 + 7 * near;
      const pulse = m.kind === 'torp' ? 0.75 + 0.25 * Math.sin(this.time * 14) : 1;
      ctx.globalAlpha = (0.55 + 0.45 * near) * pulse;
      ctx.fillStyle = m.kind === 'big' ? '#ff4d4d' : m.kind === 'torp' ? '#ffa630' : '#e8f4ff';
      ctx.strokeStyle = 'rgba(0,10,25,0.7)'; ctx.lineWidth = 2;
      ctx.save(); ctx.translate(ax, ay); ctx.rotate(a);
      ctx.beginPath(); ctx.moveTo(s, 0); ctx.lineTo(-s * 0.8, -s * 0.75); ctx.lineTo(-s * 0.4, 0); ctx.lineTo(-s * 0.8, s * 0.75); ctx.closePath();
      ctx.stroke(); ctx.fill(); ctx.restore();
    }
    ctx.restore();
  }
  // Kelvin-style wake: two arms leave the tail and spread wider the older they get
  drawWakes(ctx) {
    ctx.save(); ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
    // only your own fish and at most 3 others: big on screen (R 22+ px) and nearest the camera first (drawList is sorted
    // by distance). Every fish drawn in detail used to get one: 3 strokes x 6 bands each, many while a crowd boosts
    const z = this.cam.zoom; let others = 0;
    for (const f of this.drawList) {
      const wk = f.wake, n = wk.length;
      if (n < 2) continue;
      if (f !== this.player) { if (others >= 3 || f.R * z < 22 || !this.detailSet.has(f)) continue; others++; }
      const R = f.R, spread = 70 + R * 0.6;
      // segments are grouped into WAKE_BUCKETS age bands, each band is one stroke (was one stroke per segment)
      const NB = 6;
      ctx.strokeStyle = '#d8f4ff';
      for (const side of [-1, 1]) {
        let bucket = -1;
        for (let i = n - 1; i > 0; i--) {
          const p0 = wk[i], p1 = wk[i - 1];
          const a0 = this.time - p0.t, a1 = this.time - p1.t;
          if (a0 > 1.05) break;
          const b = Math.min(NB - 1, Math.floor(a1 / 1.1 * NB));
          const o0 = R * 0.35 + a0 * spread, o1 = R * 0.35 + a1 * spread;
          const x0 = p0.x - Math.sin(p0.a) * o0 * side, y0 = p0.y + Math.cos(p0.a) * o0 * side;
          if (b !== bucket) {
            if (bucket >= 0) ctx.stroke();
            bucket = b;
            const k = 1 - (b + 0.5) / NB;
            ctx.globalAlpha = 0.45 * k * k;
            ctx.lineWidth = Math.max(1, R * 0.11 * (0.4 + k));
            ctx.beginPath(); ctx.moveTo(x0, y0);
          }
          ctx.lineTo(p1.x - Math.sin(p1.a) * o1 * side, p1.y + Math.cos(p1.a) * o1 * side);
        }
        if (bucket >= 0) ctx.stroke();
      }
      // churned water along the centre line
      ctx.strokeStyle = '#bfeaff';
      let bucket = -1;
      for (let i = n - 1; i > 0; i--) {
        const p0 = wk[i], p1 = wk[i - 1], age = this.time - p1.t;
        if (age > 0.6) break;
        const b = Math.min(3, Math.floor(age / 0.6 * 4));
        if (b !== bucket) {
          if (bucket >= 0) ctx.stroke();
          bucket = b;
          const am = (b + 0.5) / 4 * 0.6;
          ctx.globalAlpha = 0.14 * (1 - am / 0.6); ctx.lineWidth = R * (0.5 + am * 1.2);
          ctx.beginPath(); ctx.moveTo(p0.x, p0.y);
        }
        ctx.lineTo(p1.x, p1.y);
      }
      if (bucket >= 0) ctx.stroke();
    }
    ctx.restore(); ctx.globalAlpha = 1;
  }
  // faint silhouettes of where the fish just was: reads as motion blur at speed
  drawBoostTrails(ctx) {
    for (const f of this.fish) {
      const tr = f.trail, n = tr.length;
      if (!n || !f.alive || !this.detailSet.has(f)) continue;
      const R = f.R, W = this.wt;
      if (f._trH !== f.hue) { f._trH = f.hue; f._trC = `hsl(${f.hue},45%,62%)`; }
      ctx.fillStyle = f._trC;
      for (let i = 0; i < n; i++) {
        const g = tr[i];
        ctx.globalAlpha = 0.16 * ((i + 1) / n) * f.boostGlow;
        const c = Math.cos(g.a) * W.k, sn = Math.sin(g.a) * W.k;   // translate + rotate in one call (no save / restore)
        ctx.setTransform(c, sn, -sn, c, W.ox + g.x * W.k, W.oy + g.y * W.k);
        ctx.beginPath();
        ctx.moveTo(1.25 * R, 0);
        ctx.bezierCurveTo(1.05 * R, -0.66 * R, -0.55 * R, -0.7 * R, -1.32 * R, -0.08 * R);
        ctx.lineTo(-2.1 * R, -0.7 * R + g.w * 0.3 * R); ctx.lineTo(-1.9 * R, g.w * 0.25 * R); ctx.lineTo(-2.1 * R, 0.7 * R + g.w * 0.3 * R);
        ctx.lineTo(-1.32 * R, 0.08 * R);
        ctx.bezierCurveTo(-0.55 * R, 0.7 * R, 1.05 * R, 0.66 * R, 1.25 * R, 0);
        ctx.fill();
      }
    }
    ctx.setTransform(this.wt.k, 0, 0, this.wt.k, this.wt.ox, this.wt.oy);
    ctx.globalAlpha = 1;
  }
  drawSeafloor(ctx, x0, y0, x1, y1) {
    // dotted sand grid
    // one pattern fill instead of hundreds of fillRects (half as many dots when zoomed far out)
    const z = this.cam.zoom, far = z < 0.5;
    if (!this.dotPat) this.dotPat = [90, 180].map(step => {
      const c = document.createElement('canvas'); c.width = c.height = step;
      const g = c.getContext('2d'); g.fillStyle = 'rgba(120,200,255,0.10)';
      const ds = step === 90 ? 3 : 4.8; g.fillRect(step / 2 - ds / 2 - 15, step / 2 - ds / 2 + 9, ds, ds);
      return ctx.createPattern(c, 'repeat');
    });
    const pat = this.dotPat[far ? 1 : 0];
    if (pat) {
      const Z = this.zoneBox(), ex0 = Math.max(Z.x0, x0), ey0 = Math.max(Z.y0, y0), ex1 = Math.min(Z.x1, x1), ey1 = Math.min(Z.y1, y1);
      if (ex1 > ex0 && ey1 > ey0) { ctx.fillStyle = pat; ctx.fillRect(ex0, ey0, ex1 - ex0, ey1 - ey0); }
    }
    // soft caustic blobs
    ctx.globalCompositeOperation = 'lighter';
    const t = this.time;
    if (this.qual.caustics) for (let i = 0; i < 6; i++) {
      const cx = this.cam.x + Math.sin(t * 0.13 + i * 1.7) * 700, cy = this.cam.y + Math.cos(t * 0.11 + i * 2.3) * 500;
      const r = 380 + i * 40;
      ctx.globalAlpha = 0.05;
      blit(ctx, glowSprite(195, 80, 55), cx - r, cy - r, r * 2, r * 2);
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }
  drawWhirlpool(ctx) {
    const w = this.whirl;
    if (!this.onScreen(w.x, w.y, w.r)) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.28;
    blit(ctx, glowSprite(185, 90, 45), w.x - w.r, w.y - w.r, w.r * 2, w.r * 2);
    ctx.globalAlpha = 0.5;
    blit(ctx, glowSprite(200, 100, 70), w.x - 140, w.y - 140, 280, 280);
    ctx.lineCap = 'round';
    for (let k = 0; k < 7; k++) {
      ctx.beginPath();
      const base = w.rot + k / 7 * TAU;
      for (let i = 0; i <= 34; i++) {
        const f = i / 34, r = 30 + f * (w.r - 30), a = base + f * 3.6;
        const x = w.x + Math.cos(a) * r, y = w.y + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = `hsla(${185 + k * 4},90%,70%,0.09)`;
      ctx.lineWidth = 26 - k * 2; ctx.stroke();
      ctx.strokeStyle = 'hsla(190,100%,85%,0.12)'; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.restore();
  }
  drawItems(ctx, x0, y0, x1, y1) {
    const t = this.time;
    // pellets are drawn normally (no additive blending, no bloom halos): the halos were ~4x a pellet's area each and
    // stacked by the hundred in boost trails and jackpots; the plankton sprite itself is brighter instead (2026-12-16)
    // one pass picks the pellets on screen (the 3 loops below used to test all of them each); their sprites are looked up
    // once per pellet and kept on it (was 2-3 string keys + map lookups per pellet per frame)
    const vis = this._itVis || (this._itVis = []); vis.length = 0;
    for (const it of this.items) if (!(it.x < x0 - 70 || it.x > x1 + 70 || it.y < y0 - 70 || it.y > y1 + 70)) vis.push(it);
    for (const it of vis) {
      if (it.x < x0 - 45 || it.x > x1 + 45 || it.y < y0 - 45 || it.y > y1 + 45) continue;   // margin covers the glow, so pellets don't pop at screen edges
      if (it.kind === 'plankton') {
        const pulse = 1 + Math.sin(t * 3 + it.phase) * 0.18;
        const s = it.size * 3.4 * pulse;
        const fr = ((Math.floor((t * (it.rich ? 1.2 : 0.7) + it.phase) / (TAU / 4) * PLK_FRAMES) % PLK_FRAMES) + PLK_FRAMES) % PLK_FRAMES;
        ctx.globalAlpha = it.ttl && it.ttl < 5 ? it.ttl / 5 : 1;   // dropped food fades out; also resets alpha left over by orb glows
        const pk = it._pk && it._pkH === it.h ? it._pk : (it._pkH = it.h, it._pk = new Array(PLK_FRAMES));
        blit(ctx, pk[fr] || (pk[fr] = planktonSprite(it.h, it.rich, fr)), it.x - s, it.y - s, s * 2, s * 2);
      } else {
        const fade = it.life - it.age < 3 ? (it.life - it.age) / 3 : 1;
        const s = it.size * 2.1;
        ctx.globalAlpha = 0.55 * fade;   // a little stronger than the old additive 0.4: drawn normally now
        if (it._gh !== it.h) { it._gh = it.h; it._gs = glowSprite(it.h, 100, 60); it._gs2 = glowSprite(it.h, 30, 95); }
        blit(ctx, it._gs, it.x - s, it.y - s, s * 2, s * 2);
        const glint = Math.max(0, (Math.abs(Math.cos(t * 3.2 + it.phase)) - 0.9) / 0.1);   // flash when the scale faces us
        if (glint > 0) { const gs = it.size * 1.6; ctx.globalAlpha = glint * 0.9 * fade; blit(ctx, it._gs2, it.x - gs, it.y - gs, gs * 2, gs * 2); }
      }
    }
    // dropped scales: tumble and flip like sequins sinking through water
    for (const it of vis) {
      if (it.kind !== 'orb' || it.x < x0 - 20 || it.x > x1 + 20 || it.y < y0 - 20 || it.y > y1 + 20) continue;
      const fade = it.life - it.age < 3 ? (it.life - it.age) / 3 : 1;
      const flip = Math.cos(t * 3.2 + it.phase);
      const s = it.size * 1.45;
      ctx.globalAlpha = fade;
      const W = this.wt, c = Math.cos(it.rot) * W.k, sn = Math.sin(it.rot) * W.k, sy = 0.22 + 0.78 * Math.abs(flip);
      ctx.setTransform(c, sn, -sn * sy, c * sy, W.ox + it.x * W.k, W.oy + it.y * W.k);   // translate+rotate+squash in one call
      blit(ctx, scaleSprite(it.h), -s, -s, s * 2, s * 2);
    }
    ctx.setTransform(this.wt.k, 0, 0, this.wt.k, this.wt.ox, this.wt.oy);
    ctx.globalAlpha = 1;
  }
  // the playable zone: grows / shrinks with the number of players (server: ZONE_MIN), centered on the whirlpool
  zoneBox() {
    const s = this.zoneS, h = s / 2, cx = this.whirl.x, cy = this.whirl.y;
    return { x0: cx - h, y0: cy - h, x1: cx + h, y1: cy + h, s };
  }
  drawBounds(ctx) {
    const Z = this.zoneBox();
    ctx.strokeStyle = 'rgba(255,90,90,0.5)'; ctx.lineWidth = 6;
    ctx.strokeRect(Z.x0, Z.y0, Z.s, Z.s);
    ctx.fillStyle = 'rgba(0,5,15,0.55)';
    const B = 40000;   // darkened outside, wide enough for the most zoomed-out camera
    ctx.fillRect(Z.x0 - B, Z.y0 - B, Z.s + B * 2, B); ctx.fillRect(Z.x0 - B, Z.y1, Z.s + B * 2, B);
    ctx.fillRect(Z.x0 - B, Z.y0, B, Z.s); ctx.fillRect(Z.x1, Z.y0, B, Z.s);
  }
  // food rain: a gold circle on the sea floor (dashed while it is announced, glowing while gold food falls)
  drawFrenzy(ctx) {
    const fz = this.frenzy; if (!fz || !this.onScreen(fz.x, fz.y, fz.r + 200)) return;
    const t = fz.t + (this.time - fz.at), live = t >= 0, pulse = 0.5 + 0.5 * Math.sin(this.time * 4);
    ctx.save();
    if (live) {
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(fz.x, fz.y, 0, fz.x, fz.y, fz.r);
      g.addColorStop(0, 'rgba(255,200,80,0.16)'); g.addColorStop(1, 'rgba(255,170,40,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(fz.x, fz.y, fz.r, 0, TAU); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.strokeStyle = `rgba(255,211,92,${live ? 0.55 + 0.3 * pulse : 0.35 + 0.35 * pulse})`; ctx.lineWidth = 8;
    ctx.setLineDash(live ? [] : [40, 28]); ctx.lineDashOffset = -this.time * 40;
    ctx.beginPath(); ctx.arc(fz.x, fz.y, fz.r, 0, TAU); ctx.stroke();
    ctx.restore();
  }
  // gold sparkles where the food rain is falling (client only, just for the look)
  frenzyFx(dt) {
    const fz = this.frenzy; if (!fz || fz.t + (this.time - fz.at) < 0 || !this.onScreen(fz.x, fz.y, fz.r)) return;
    this._fzAcc = (this._fzAcc || 0) + dt * (this.quality >= 3 ? 10 : 25);
    for (; this._fzAcc >= 1; this._fzAcc--) {
      const a = rand(0, TAU), d = Math.sqrt(Math.random()) * fz.r;
      this.emit(fz.x + Math.cos(a) * d, fz.y + Math.sin(a) * d, 0, 0, rand(0.4, 0.8), rand(3, 6), rand(38, 52), 100, 70, 'ring', 0, 40);
    }
  }
  // extras that come with the leaderboard: zone size, food rain, bounty
  onLbExtras(m) {
    if (m.z) { this.zoneT = m.z; if (!this._zInit) { this._zInit = true; this.zoneS = m.z; } }
    const fz = m.fz;
    if (!fz) { this.frenzy = null; return; }
    this.frenzy = { x: fz[0], y: fz[1], r: fz[2], t: fz[3], dur: fz[4], at: this.time };
    if (this.state !== 'playing') return;
    const key = fz[0] + ',' + fz[1];
    if (fz[3] < 0 && this._fzWarn !== key) {
      this._fzWarn = key;
      this.showBanner('FOOD RAIN SOON', `Gold food falls in ${Math.ceil(-fz[3])} s · follow the gold arrow`, 45, false); this.sfx('streak');
    } else if (fz[3] >= 0 && this._fzGo !== key) {
      this._fzGo = key; this._fzWarn = key;
      this.showBanner('FOOD RAIN!', 'Gold food is falling · go grab it', 45, true); this.sfx('streak2');
    }
  }
  tr(en, vi) { return this.vn ? vi : en; }
  // guide language: Vietnamese for players in Viet Nam (server checks the IP), English elsewhere.
  // A choice made with the menu's language button wins over the IP check.
  initLang() {
    this.applyLang();
    let manual = false; try { manual = localStorage.getItem('spearfish_lang_set') === '1'; } catch (e) { /* ignore */ }
    if (manual) return;
    // CrazyGames: English unless CrazyGames says the player's language is Vietnamese (no IP check there)
    if (onCG) {
      this.vn = /^vi\b/i.test(CG.locale);
      try { localStorage.setItem('spearfish_lang', this.vn ? 'vi' : 'en'); } catch (e) { /* ignore */ }
      this.applyLang(); return;
    }
    fetch(SERVER_ORIGIN + '/api/geo', { cache: 'no-store' }).then(r => r.json()).then(d => {
      this.vn = !!d.vn; try { localStorage.setItem('spearfish_lang', this.vn ? 'vi' : 'en'); } catch (e) { /* ignore */ }
      this.applyLang();
    }).catch(() => { /* offline / old server: keep the last language */ });
  }
  applyLang() {
    const G = GUIDE[this.vn ? 'vi' : 'en'];
    document.documentElement.lang = this.vn ? 'vi' : 'en';
    document.getElementById('howtoSum').textContent = G.howto;
    document.getElementById('howtoBody').innerHTML = G.howtoBody;
    document.getElementById('langBtn').textContent = '🌐 ' + G.other;
  }
  // shown once: remembered in localStorage + a cookie (some in-app browsers drop one of them) + this page's memory,
  // and never for a player whose account already has games on it
  guideSeen() {
    if (this.guided || (this.profile && this.profile.games > 0)) return true;
    try { if (localStorage.getItem('spearfish_guided') === '1') return true; } catch (e) { /* ignore */ }
    return /(?:^|;\s*)spearfish_guided=1/.test(document.cookie);
  }
  markGuideSeen() {
    this.guided = true;
    try { localStorage.setItem('spearfish_guided', '1'); } catch (e) { /* ignore */ }
    try { document.cookie = 'spearfish_guided=1; max-age=63072000; path=/; SameSite=Lax'; } catch (e) { /* ignore */ }
  }
  /* ---------- new-player tutorial, inside the first game (website only; the app keeps the short tips below) ----------
     one step at a time: the hint stays up until the player has done it (or a time limit passes), then a ✓ and the next.
     Shown once: marked as seen when it starts, and it carries on over a death within the same visit. */
  tutSteps() {
    const touch = this.input.touchMode, one = this.input.oneHand, T = (en, vi) => this.tr(en, vi);
    return [
      { k: 'move', max: 8, hl: touch && !one ? 'move' : null,
        text: !touch ? T('Move the mouse: your fish swims toward it', 'Di chuột: cá sẽ bơi theo con trỏ')
          : one ? T('Put your thumb anywhere and drag to swim', 'Đặt ngón tay bất kỳ đâu rồi kéo để bơi')
          : T('Drag the stick with your left thumb to swim', 'Kéo cần điều khiển bằng ngón cái trái để bơi') },
      { k: 'eat', max: 25, text: T('Eat the glowing food to grow · follow the arrow', 'Ăn thức ăn phát sáng để lớn · bơi theo mũi tên') },
      { k: 'boost', max: 15, hl: touch && !one ? 'boost' : null, sub: T('it burns a little of your size', 'tốn một ít kích thước của bạn'),
        text: !touch ? T('Hold the left mouse button to sprint', 'Giữ chuột trái để lao nhanh')
          : one ? T('Drag past the ring to sprint', 'Kéo ra ngoài vòng tròn để lao nhanh')
          : T('Hold BOOST with your right thumb to sprint', 'Giữ nút BOOST bằng ngón cái phải để lao nhanh') },
      { k: 'belly', max: 7, text: T('Stab the BLINKING BELLY of other fish with your spear!', 'Dùng giáo đâm vào BỤNG ĐANG NHẤP NHÁY của cá khác!') },
      { k: 'size', max: 6, text: T('Red names are bigger: keep your belly away · green names are prey', 'Tên đỏ là cá to hơn: giữ bụng tránh xa · tên xanh lá là con mồi') },
    ];
  }
  startTut() {
    if ((APP_SERVER && !onCG) || this.tut || this.guideSeen()) return;   // CrazyGames: new players, so the tutorial too
    this.markGuideSeen();
    this.tut = { i: 0, t: 0, ok: 0, s0: -1 };
  }
  updateTut(dt) {
    const tu = this.tut, p = this.player; if (!p || !p.alive) return;
    const steps = this.tutSteps();
    if (tu.ok > 0) {   // the ✓ moment between two steps
      if ((tu.ok -= dt) <= 0) { tu.i++; tu.t = 0; tu.s0 = -1; if (tu.i >= steps.length) this.endTut(); }
      return;
    }
    const st = steps[tu.i];
    if (tu.s0 < 0) Object.assign(tu, { s0: p.scales, x: p.x, y: p.y, dash: 0, food: null, foodT: 0, belly: false });
    tu.t += dt;
    let done = false;
    if (st.k === 'move') done = Math.hypot(p.x - tu.x, p.y - tu.y) > 450;
    else if (st.k === 'eat') {
      done = p.scales > tu.s0;
      if ((tu.foodT -= dt) <= 0) {   // the arrow points at the nearest food, picked 4 times a second
        tu.foodT = 0.25; let bd = Infinity; tu.food = null;
        for (const it of this.items) { if (it.kind !== 'plankton') continue; const d = dist2(it.x, it.y, p.x, p.y); if (d < bd) { bd = d; tu.food = it; } }
      }
    } else if (st.k === 'boost') { if (p.dashing) tu.dash += dt; done = tu.dash > 0.6; }
    else if (st.k === 'belly') {
      if (!tu.belly) {   // waits (up to 20 s) for another fish on screen, then makes its belly blink
        const f = this.findBellyTarget();
        if (f) { this.bellyGuide = { id: f.id, t: 4 }; tu.belly = true; tu.t = 0; }
        else if (tu.t < 20) return; else tu.belly = true;
      }
    }
    if (done) { this.sfx('click'); this.text(p.x, p.y - p.R * 2.2, '✓', '#5dff9a', 26, 0.9); tu.ok = 0.7; }
    else if (tu.t > st.max) tu.ok = 0.01;
  }
  endTut() {
    this.tut = null;
    for (const k of ['eat', 'boost', 'belly', 'size']) this.tipsSeen.add(k);   // the short tips below don't repeat these
    try { localStorage.setItem('spearfish_tips', JSON.stringify([...this.tipsSeen])); } catch (e) { /* ignore */ }
    this.showBanner(this.tr("YOU'RE READY!", 'SẴN SÀNG RỒI!'), this.tr('Grow big and spear the biggest fish', 'Lớn thật nhanh và hạ những con cá lớn nhất'), 140, true);
    this.tipGap = 4;
  }
  drawTut(ctx) {
    const tu = this.tut, p = this.player; if (!tu || !p || this.state !== 'playing') return;
    const steps = this.tutSteps(), st = steps[Math.min(tu.i, steps.length - 1)];
    if (st.k === 'belly' && !tu.belly) return;
    const W = this.w, H = this.h, ok = tu.ok > 0, a = clamp(tu.t / 0.3, 0, 1), y = this.input.touchMode ? H * 0.3 : 78;
    ctx.save(); ctx.globalAlpha = ok ? 1 : a; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    // the hint: "2/5" + text, a smaller second line, and a dot per step
    const head = ok ? '✓ ' + st.text : `${tu.i + 1}/${steps.length} · ${st.text}`;
    let fs = Math.min(19, W / 24); ctx.font = `800 ${fs}px "Segoe UI",sans-serif`;
    const tw = ctx.measureText(head).width;
    if (tw + 40 > W * 0.96) { fs = Math.max(10, fs * (W * 0.96 - 40) / tw); ctx.font = `800 ${fs}px "Segoe UI",sans-serif`; }
    const bw = Math.min(W * 0.96, ctx.measureText(head).width + 40), bh = st.sub ? 62 : 48;
    this.roundRect(ctx, W / 2 - bw / 2, y - 24, bw, bh, 16);
    ctx.fillStyle = ok ? 'rgba(10,60,35,0.85)' : 'rgba(3,20,38,0.82)'; ctx.fill();
    ctx.strokeStyle = ok ? 'rgba(93,255,154,0.8)' : `rgba(255,211,92,${0.5 + 0.3 * Math.sin(this.time * 5)})`; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = ok ? '#b9ffd2' : '#fff6d8'; ctx.fillText(head, W / 2, y - 6);
    if (st.sub) { ctx.font = `600 ${Math.min(13, fs * 0.75)}px "Segoe UI",sans-serif`; ctx.fillStyle = '#9fc3d6'; ctx.fillText(st.sub, W / 2, y + 12); }
    for (let i = 0; i < steps.length; i++) {
      ctx.beginPath(); ctx.arc(W / 2 + (i - (steps.length - 1) / 2) * 12, y + bh - 31, 3, 0, TAU);
      ctx.fillStyle = i < tu.i || (i === tu.i && ok) ? '#5dff9a' : i === tu.i ? '#ffd35c' : 'rgba(255,255,255,0.25)'; ctx.fill();
    }
    // a pulsing ring on the touch control to use
    if (st.hl && !ok) {
      const b = this.input.buttons()[st.hl], k = 1 + 0.12 * Math.sin(this.time * 6);
      if (b) { ctx.beginPath(); ctx.arc(b.x, b.y, b.r * 1.25 * k, 0, TAU); ctx.strokeStyle = 'rgba(255,211,92,0.9)'; ctx.lineWidth = 4; ctx.stroke(); }
    }
    // an arrow from your fish to the nearest food
    if (st.k === 'eat' && !ok && tu.food) {
      const [px, py] = this.w2s(p.x, p.y), [fx, fy] = this.w2s(tu.food.x, tu.food.y), d = Math.hypot(fx - px, fy - py);
      const r0 = p.R * 1.6 * this.cam.zoom + 26;
      if (d > r0 + 20) {
        const ang = Math.atan2(fy - py, fx - px), pulse = 1 + 0.15 * Math.sin(this.time * 7);
        ctx.translate(px + Math.cos(ang) * r0, py + Math.sin(ang) * r0); ctx.rotate(ang); ctx.scale(pulse, pulse);
        ctx.fillStyle = '#ffd35c'; ctx.strokeStyle = 'rgba(60,30,0,0.8)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-10, -12); ctx.lineTo(-4, 0); ctx.lineTo(-10, 12); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    }
    ctx.restore();
  }
  // the nearest other fish on screen, smaller ones first: the "stab here" example
  findBellyTarget() {
    const p = this.player, near = 700 * 700 / Math.max(0.3, this.cam.zoom) ** 2;
    let best = null, bd = near, bigger = false;
    for (const f of this.fish) {
      if (f === p || !f.alive || f.goneAt || !this.onScreen(f.x, f.y, -20)) continue;
      const d = dist2(f.x, f.y, p.x, p.y), big = f.scales > p.scales;
      if (d < bd || (bigger && !big && d < near)) { if (!best || !big || bigger) { best = f; bd = d; bigger = big; } }   // prefer prey (smaller) fish
    }
    return best;
  }
  // short hints for new players, each shown once per device
  updateTips(dt) {
    // first look at another fish: its belly blinks for 3 s with an arrow ("stab here"). Client only, once per device.
    const g = this.bellyGuide;
    if (g) { g.t -= dt; const f = this.fishMap.get(g.id); if (g.t <= 0 || !f || !f.alive || f.goneAt) this.bellyGuide = null; }
    if (this.tut) { if (this.aliveT > 0.6) this.updateTut(dt); return; }
    if (!g && !this.tipsSeen.has('belly') && this.aliveT > 1.5 && this.player && this.player.alive) {
      const best = this.findBellyTarget();
      if (best) {
        this.bellyGuide = { id: best.id, t: 3 };
        this.tipsSeen.add('belly'); this.tip = { text: this.tr('Stab the BLINKING BELLY with your spear!', 'Dùng giáo đâm vào CÁI BỤNG ĐANG NHẤP NHÁY!'), t: 5 };
        try { localStorage.setItem('spearfish_tips', JSON.stringify([...this.tipsSeen])); } catch (e) { /* ignore */ }
        return;
      }
    }
    if (this.tip) { this.tip.t -= dt; if (this.tip.t <= 0) { this.tip = null; this.tipGap = 1.5; } return; }
    if ((this.tipGap -= dt) > 0) return;
    const p = this.player, touch = this.input.touchMode, T = this.aliveT, others = (this.lb.hp || []).length > 1;
    const list = [
      ['eat', T > 0.8, this.tr('Eat the glowing food to grow', 'Ăn thức ăn phát sáng để lớn')],
      ['boost', p.massOK && T > 3, touch ? (this.input.oneHand ? this.tr('Drag past the ring to sprint · it burns a little of your size', 'Kéo ra ngoài vòng tròn để lao nhanh · tốn một ít kích thước') : this.tr('Hold BOOST to sprint · it burns a little of your size', 'Giữ BOOST để lao nhanh · tốn một ít kích thước')) : this.tr('Hold the left mouse button to sprint · it burns a little of your size', 'Giữ chuột trái để lao nhanh · tốn một ít kích thước')],
      ['belly', T > 12, this.tr('Stab the ORANGE BELLY of other fish with your spear', 'Dùng giáo đâm vào BỤNG CAM của cá khác')],
      ['size', T > 22, this.tr('Red names are bigger: one belly hit kills you · green names are your prey', 'Tên đỏ là cá to hơn: bị đâm bụng là thua · tên xanh lá là con mồi')],
      ['torp', p.scales >= 5 && T > 30, this.tr('Swim into a torpedo with a GREEN ring to tow it', 'Bơi vào ngư lôi có vòng XANH LÁ để kéo theo')],
      ['fire', !!p.towed, touch ? (this.input.oneHand ? this.tr('Swim at a fish: your torpedo fires by itself', 'Bơi về phía cá khác: ngư lôi tự bắn') : this.tr('Tap FIRE to launch your torpedo', 'Chạm FIRE để phóng ngư lôi')) : this.tr('Right-click or Space fires your torpedo', 'Bấm chuột phải hoặc Space để bắn ngư lôi')],
      ['players', others && T > 40, this.tr('Cyan diamonds on the radar are other players', 'Hình thoi xanh lơ trên radar là người chơi khác')],
    ];
    for (const [k, ok, text] of list) {
      if (!ok || this.tipsSeen.has(k)) continue;
      this.tipsSeen.add(k); this.tip = { text, t: 5 };
      try { localStorage.setItem('spearfish_tips', JSON.stringify([...this.tipsSeen])); } catch (e) { /* ignore */ }
      return;
    }
  }
  drawTip(ctx) {
    const tp = this.tip; if (!tp || this.state !== 'playing') return;
    const W = this.w, H = this.h, a = clamp(tp.t / 0.4, 0, 1) * clamp((5 - tp.t) / 0.3, 0, 1);
    const y = this.input.touchMode ? H * 0.36 : 70;
    ctx.globalAlpha = a; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    let fs = Math.min(17, W / 26); ctx.font = `700 ${fs}px "Segoe UI",sans-serif`;
    const txt = '💡 ' + tp.text, tw = ctx.measureText(txt).width;
    if (tw + 32 > W * 0.96) { fs = Math.max(10, fs * (W * 0.96 - 32) / tw); ctx.font = `700 ${fs}px "Segoe UI",sans-serif`; }
    const bw = Math.min(W * 0.96, ctx.measureText(txt).width + 32);
    this.roundRect(ctx, W / 2 - bw / 2, y - 18, bw, 36, 18);
    ctx.fillStyle = 'rgba(3,20,38,0.78)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,211,92,0.55)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = '#fff6d8'; ctx.fillText(txt, W / 2, y + 1);
    ctx.globalAlpha = 1;
  }
  // an arrow at the screen edge pointing to the food rain while it is off screen
  drawFrenzyArrow(ctx) {
    const fz = this.frenzy, p = this.player;
    if (!fz || !p || this.state !== 'playing' || this.onScreen(fz.x, fz.y, -fz.r * 0.5)) return;
    const t = fz.t + (this.time - fz.at), [sx, sy] = this.w2s(fz.x, fz.y), W = this.w, H = this.h;
    // a compass around your fish (clear of the HUD in the corners)
    const a = Math.atan2(sy - H / 2, sx - W / 2), k = Math.min(W, H) * 0.34;
    const x = W / 2 + Math.cos(a) * k, y = H / 2 + Math.sin(a) * k, pulse = 1 + 0.12 * Math.sin(this.time * 6);
    ctx.save(); ctx.translate(x, y);
    ctx.save(); ctx.rotate(a); ctx.scale(pulse, pulse);
    ctx.fillStyle = '#ffd35c'; ctx.strokeStyle = 'rgba(60,30,0,0.8)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-10, -12); ctx.lineTo(-4, 0); ctx.lineTo(-10, 12); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
    ctx.font = '800 12px "Segoe UI",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const lbl = t < 0 ? `FOOD RAIN · ${Math.ceil(-t)}s` : `FOOD RAIN · ${Math.max(0, Math.ceil(fz.dur - t))}s left`;
    const ly = Math.sin(a) > 0 ? 24 : -24;
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,10,25,0.8)'; ctx.strokeText(lbl, 0, ly); ctx.fillStyle = '#ffe9a8'; ctx.fillText(lbl, 0, ly);
    ctx.restore();
  }
  drawLightRays(ctx) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const t = this.time;
    if (this.qual.rays) for (let i = 0; i < 5; i++) {
      const x = ((i * 0.23 + Math.sin(t * 0.05 + i) * 0.1) % 1) * this.w * 1.4 - this.w * 0.2;
      const wdt = 80 + i * 30;
      ctx.globalAlpha = 0.05 + 0.02 * Math.sin(t * 0.7 + i); ctx.fillStyle = this._rayG;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + wdt, 0); ctx.lineTo(x + wdt + 260, this.h); ctx.lineTo(x + 200, this.h); ctx.closePath(); ctx.fill();
    }
    // drifting motes (parallax)
    ctx.fillStyle = 'rgba(200,240,255,0.35)';
    for (const m of this.motes) {
      const px = ((m.x * this.w - this.cam.x * m.z * 0.3 + t * 6 * m.z) % this.w + this.w) % this.w;
      const py = ((m.y * this.h - this.cam.y * m.z * 0.3 - t * 10 * m.z) % this.h + this.h) % this.h;
      ctx.globalAlpha = 0.25 + m.z * 0.4;
      ctx.fillRect(px, py, m.s, m.s);
    }
    ctx.restore();
  }
  drawTether(ctx, t) {
    const f = t.owner; if (!f) return; const c = Math.cos(f.angle), s = Math.sin(f.angle);
    const ax = f.x - c * f.R * 1.45, ay = f.y - s * f.R * 1.45;
    const bx = t.x + Math.cos(t.angle) * t.r * 1.2, by = t.y + Math.sin(t.angle) * t.r * 1.2;
    const mx = (ax + bx) / 2 + Math.sin(this.time * 4) * 6, my = (ay + by) / 2 + Math.cos(this.time * 4) * 6;
    ctx.save(); ctx.lineCap = 'round';
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = 'rgba(90,230,255,0.25)'; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(mx, my, bx, by); ctx.stroke();
    ctx.strokeStyle = 'rgba(190,250,255,0.9)'; ctx.lineWidth = 1.8; ctx.stroke();
    ctx.restore();
  }
  drawTorpedo(ctx, t) {
    const r = t.r, len = r * 2.5, p = this.player;
    const bob = t.state === 'IDLE' ? Math.sin(t.bob) * 3 : 0;
    ctx.save();
    ctx.translate(t.x, t.y + bob);
    if (t.state === 'IDLE') {
      // pulsing ring: green if the player can tow it, red otherwise
      const can = p && p.alive && p.scales >= t.value;
      const pr = r * 1.9 + Math.sin(t.bob * 1.6) * 4;
      ctx.strokeStyle = can ? 'rgba(110,255,170,0.55)' : 'rgba(255,110,100,0.45)';
      ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, 0, pr, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 0.25; ctx.beginPath(); ctx.arc(0, 0, pr + 7, 0, TAU); ctx.stroke(); ctx.globalAlpha = 1;
    }
    ctx.rotate(t.angle);
    if (t.state === 'FIRED') {
      ctx.globalCompositeOperation = 'lighter';
      blit(ctx, glowSprite(30, 100, 60), -len * 1.1 - r * 2, -r * 2, r * 4, r * 4);
      ctx.globalCompositeOperation = 'source-over';
    }
    // fins
    ctx.fillStyle = '#7d2a20';
    ctx.beginPath(); ctx.moveTo(-len / 2 + r * 0.4, 0); ctx.lineTo(-len / 2 - r * 0.35, -r * 0.95); ctx.lineTo(-len / 2 - r * 0.1, 0); ctx.lineTo(-len / 2 - r * 0.35, r * 0.95); ctx.closePath(); ctx.fill();
    // body capsule
    const g = ctx.createLinearGradient(0, -r * 0.55, 0, r * 0.55);
    g.addColorStop(0, '#d9e4ee'); g.addColorStop(0.45, '#8496a8'); g.addColorStop(1, '#3c4b5c');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-len / 2, -r * 0.5); ctx.lineTo(len / 2 - r * 0.5, -r * 0.5);
    ctx.quadraticCurveTo(len / 2 + r * 0.3, 0, len / 2 - r * 0.5, r * 0.5);
    ctx.lineTo(-len / 2, r * 0.5); ctx.closePath(); ctx.fill();
    // warhead
    ctx.fillStyle = '#ff6a3d';
    ctx.beginPath(); ctx.moveTo(len / 2 - r * 0.7, -r * 0.5); ctx.lineTo(len / 2 - r * 0.5, -r * 0.5); ctx.quadraticCurveTo(len / 2 + r * 0.3, 0, len / 2 - r * 0.5, r * 0.5); ctx.lineTo(len / 2 - r * 0.7, r * 0.5); ctx.closePath(); ctx.fill();
    // stripe
    ctx.fillStyle = '#ffd15c'; ctx.fillRect(-len / 2 + r * 0.5, -r * 0.5, r * 0.25, r);
    // prop
    ctx.fillStyle = '#2a3440'; ctx.fillRect(-len / 2 - r * 0.15, -r * 0.3, r * 0.15, r * 0.6);
    ctx.restore();
    // number label
    const fs = Math.max(10, r * 0.95);
    ctx.font = `900 ${fs}px "Segoe UI",sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    ctx.strokeText(t.value, t.x, t.y + bob); ctx.fillStyle = '#fff'; ctx.fillText(t.value, t.x, t.y + bob);
  }

  // lite = cheap silhouette for far/extra fish: same shape, belly and spear, no gradients, glows or texture
  // Pre-rendered body (gradient, outline, bars/stripe, overlapping scale texture) for one fish.
  // Re-drawn only when the fish's on-screen size changes by >12% or its tier / colour changes.
  bodySprite(f, body, back, belly) {
    const k = Math.min(clamp(this.cam.zoom * this.dpr, 0.08, 2.5), 1024 / (2.75 * Math.max(1, f.R))), R = f.R, px = R * k;   // (at most ~1024 px wide: video memory)
    let b = f._body;
    if (b && b.style === f.style && b.hue === f.hue && Math.abs(b.px - px) / b.px < 0.12) return b;
    // at most a few re-renders a frame: a zoom change (boosting zooms out, burning shrinks you) used to re-render every
    // fish's sprite in the same frame (up to 1024 px each) = a visible hitch. The others keep their old sprite (drawn
    // scaled to the right size) for a frame or two.
    if (b && b.style === f.style && b.hue === f.hue && (this._bsBudget = (this._bsBudget ?? 3) - 1) < 0) return b;
    const pad = 3, pw = Math.ceil(2.75 * px) + pad * 2, ph = Math.ceil(1.5 * px) + pad * 2;
    if (!b) b = f._body = { c: document.createElement('canvas') };
    const c = b.c;
    if (c.width < pw || c.height < ph) { c.width = Math.max(c.width, pw); c.height = Math.max(c.height, ph); }
    const g = c.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
    g.setTransform(k, 0, 0, k, pad + 1.4 * px, pad + 0.75 * px);
    const path = () => {
      g.beginPath(); g.moveTo(1.25 * R, 0);
      g.bezierCurveTo(1.05 * R, -0.66 * R, -0.55 * R, -0.7 * R, -1.32 * R, -0.08 * R);
      g.lineTo(-1.32 * R, 0.08 * R);
      g.bezierCurveTo(-0.55 * R, 0.7 * R, 1.05 * R, 0.66 * R, 1.25 * R, 0);
      g.closePath();
    };
    const bg = g.createLinearGradient(0, -0.7 * R, 0, 0.7 * R); bg.addColorStop(0, back); bg.addColorStop(0.5, body); bg.addColorStop(1, belly);
    path(); g.fillStyle = bg; g.fill();
    g.lineWidth = Math.max(1 / k, R * 0.05); g.strokeStyle = 'rgba(0,10,25,0.45)'; g.stroke();
    g.save(); path(); g.clip();
    const h = f.hue, tier = f.style;
    if (tier === 1) { g.fillStyle = `hsla(${h + 200},60%,20%,0.35)`; for (let i = 0; i < 4; i++) g.fillRect((0.55 - i * 0.42) * R, -0.8 * R, 0.13 * R, 0.8 * R); }
    if (tier === 2 || tier === 3) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(-1.4 * R, -0.08 * R, 2.6 * R, 0.16 * R); }
    if (tier === 4) { g.fillStyle = 'hsla(50,95%,58%,0.55)'; g.fillRect(-1.3 * R, -0.06 * R, 2.3 * R, 0.09 * R); }   // tuna: yellow side stripe
    if (tier === 5) {   // tiger: slanted black stripes from the back
      g.fillStyle = 'rgba(15,8,25,0.6)'; g.beginPath();
      for (let i = 0; i < 6; i++) { const x = 0.75 * R - i * 0.38 * R; g.moveTo(x, -0.8 * R); g.lineTo(x + 0.15 * R, -0.8 * R); g.lineTo(x - 0.03 * R, 0.2 * R); g.lineTo(x - 0.15 * R, 0.2 * R); g.closePath(); }
      g.fill();
    }
    if (tier === 6) { g.fillStyle = 'rgba(255,255,255,0.42)'; for (let i = 0; i < 7; i++) g.fillRect(0.85 * R - i * 0.34 * R, -0.8 * R, 0.1 * R, 1.6 * R); }   // lionfish bands
    if (tier === 7) {   // koi: big coloured patches on a white body, a few black dots
      g.fillStyle = `hsla(${h},90%,55%,0.92)`; g.beginPath();
      g.ellipse(0.55 * R, -0.28 * R, 0.36 * R, 0.24 * R, 0.3, 0, TAU); g.moveTo(0.15 * R, -0.1 * R);
      g.ellipse(-0.3 * R, -0.12 * R, 0.45 * R, 0.3 * R, -0.2, 0, TAU); g.moveTo(-0.75 * R, 0.1 * R);
      g.ellipse(-0.95 * R, 0.08 * R, 0.22 * R, 0.15 * R, 0, 0, TAU); g.fill();
      g.fillStyle = 'rgba(10,10,20,0.75)'; g.beginPath();
      g.arc(0.05 * R, -0.45 * R, 0.09 * R, 0, TAU); g.moveTo(-0.62 * R, -0.3 * R); g.arc(-0.7 * R, -0.3 * R, 0.07 * R, 0, TAU); g.fill();
    }
    if (tier === 9) {   // clownfish: white bands with black edges
      for (const x of [0.62, -0.08, -0.88]) {
        g.fillStyle = 'rgba(10,10,20,0.75)'; g.fillRect((x - 0.15) * R, -0.8 * R, 0.3 * R, 1.6 * R);
        g.fillStyle = '#ffffff'; g.fillRect((x - 0.1) * R, -0.8 * R, 0.2 * R, 1.6 * R);
      }
    }
    if (tier === 10) {   // shark: gill slits
      g.strokeStyle = 'rgba(0,10,20,0.4)'; g.lineWidth = Math.max(0.8 / k, R * 0.035); g.beginPath();
      for (let i = 0; i < 3; i++) { const x = (0.55 - i * 0.12) * R; g.moveTo(x, -0.45 * R); g.quadraticCurveTo(x - 0.06 * R, -0.25 * R, x, -0.08 * R); }
      g.stroke();
    }
    if (tier === 11 || tier === 14) {   // puffer: dark spots on the back / piranha: silver glitter
      g.fillStyle = tier === 11 ? 'rgba(20,15,10,0.55)' : 'rgba(255,255,255,0.45)'; g.beginPath();
      for (let i = 0; i < 18; i++) { const x = ((i * 41) % 29 / 29 * 2.2 - 1.15) * R, y = -((i * 23) % 13 / 13 * 0.55 + 0.05) * R, r = (tier === 11 ? 0.07 : 0.035) * R; g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU); }
      g.fill();
      if (tier === 14) { g.fillStyle = 'hsla(5,85%,50%,0.55)'; g.fillRect(-1.4 * R, 0.12 * R, 2.8 * R, 0.7 * R); }   // red belly
    }
    if (tier === 12) {   // betta: iridescent streaks
      g.strokeStyle = `hsla(${h + 40},100%,72%,0.35)`; g.lineWidth = Math.max(0.8 / k, R * 0.03); g.beginPath();
      for (let i = -3; i <= 3; i++) { g.moveTo(1.0 * R, i * 0.13 * R); g.quadraticCurveTo(0, i * 0.2 * R, -1.3 * R, i * 0.1 * R); }
      g.stroke();
    }
    if (tier === 13) {   // mackerel: wavy dark lines over the back
      g.strokeStyle = 'rgba(8,18,30,0.6)'; g.lineWidth = Math.max(0.8 / k, R * 0.04); g.beginPath();
      for (let i = 0; i < 9; i++) { const x = 0.85 * R - i * 0.26 * R; g.moveTo(x, -0.8 * R); g.quadraticCurveTo(x + 0.1 * R, -0.55 * R, x, -0.4 * R); g.quadraticCurveTo(x - 0.1 * R, -0.25 * R, x, -0.08 * R); }
      g.stroke();
    }
    if (tier === 15) {   // volt eel: glowing zigzag along the side
      g.strokeStyle = 'hsla(55,100%,62%,0.95)'; g.lineWidth = Math.max(1 / k, R * 0.06); g.beginPath(); g.moveTo(1.0 * R, -0.15 * R);
      for (let i = 1; i <= 9; i++) g.lineTo(1.0 * R - i * 0.25 * R, -0.15 * R + (i & 1 ? 0.14 : -0.14) * R);
      g.stroke();
    }
    if (tier === 16) {   // ghost: see-through skeleton
      g.strokeStyle = 'rgba(30,50,80,0.55)'; g.lineWidth = Math.max(0.8 / k, R * 0.045); g.beginPath();
      g.moveTo(1.0 * R, 0); g.lineTo(-1.3 * R, 0);
      for (let i = 0; i < 8; i++) { const x = 0.75 * R - i * 0.26 * R, hh = (0.5 - Math.abs(i - 2) * 0.05) * R; g.moveTo(x, 0); g.quadraticCurveTo(x - 0.12 * R, -hh * 0.6, x - 0.2 * R, -hh); g.moveTo(x, 0); g.quadraticCurveTo(x - 0.12 * R, hh * 0.6, x - 0.2 * R, hh); }
      g.stroke();
    }
    if (tier === 17) {   // parrotfish: bright colour blocks
      g.fillStyle = `hsla(${h + 70},90%,55%,0.65)`; g.beginPath(); g.ellipse(-0.75 * R, 0, 0.6 * R, 0.55 * R, 0, 0, TAU); g.fill();
      g.fillStyle = `hsla(${h + 150},90%,62%,0.6)`; g.beginPath(); g.ellipse(0.9 * R, -0.1 * R, 0.35 * R, 0.5 * R, 0, 0, TAU); g.fill();
    }
    if (tier === 18) {   // dragon: golden dots along the back
      g.fillStyle = 'hsla(45,100%,62%,0.85)'; g.beginPath();
      for (let i = 0; i < 9; i++) { const x = 0.85 * R - i * 0.25 * R, r = 0.05 * R; g.moveTo(x + r, -0.5 * R); g.arc(x, -0.5 * R, r, 0, TAU); }
      g.fill();
    }
    if (tier === 19) {   // butterfly: black eye bar and a false eye-spot near the tail
      g.fillStyle = 'rgba(10,10,20,0.78)'; g.fillRect(0.68 * R, -0.8 * R, 0.2 * R, 1.6 * R);
      g.beginPath(); g.arc(-0.85 * R, -0.25 * R, 0.17 * R, 0, TAU); g.fill();
      g.fillStyle = '#ffffff'; g.beginPath(); g.arc(-0.85 * R, -0.25 * R, 0.07 * R, 0, TAU); g.fill();
    }
    if (tier === 20) {   // arowana: big, shiny, rimmed scales in neat rows
      const st = R * 0.36, rr = st * 0.6;
      g.beginPath();
      for (let row = -2; row <= 2; row++) {
        const y = row * st * 0.8, off = (row & 1) ? st * 0.5 : 0;
        for (let x = 0.85 * R - off; x > -1.25 * R; x -= st) { g.moveTo(x, y + rr); g.arc(x, y, rr, Math.PI / 2, Math.PI * 1.5); }
      }
      g.lineWidth = Math.max(1 / k, R * 0.04); g.strokeStyle = `hsla(${h + 20},90%,80%,0.7)`; g.stroke();
      g.lineWidth = Math.max(0.6 / k, R * 0.018); g.strokeStyle = 'rgba(20,20,40,0.35)'; g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(-1.3 * R, -0.42 * R, 2.4 * R, 0.14 * R);   // metallic shine band
    }
    if (tier === 8) {   // angler: faint glowing speckles
      g.fillStyle = `hsla(${h + 180},80%,70%,0.4)`; g.beginPath();
      for (let i = 0; i < 16; i++) { const x = ((i * 37) % 23 / 23 * 2.2 - 1.15) * R, y = ((i * 53) % 17 / 17 - 0.5) * R; g.moveTo(x + 0.045 * R, y); g.arc(x, y, 0.045 * R, 0, TAU); }
      g.fill();
    }
    if (px > 9) {   // overlapping scales, free edge toward the tail
      const st = R * 0.24, rr = st * 0.62;
      g.beginPath();
      for (let row = -3; row <= 3; row++) {
        const y = row * st * 0.78, off = (row & 1) ? st * 0.5 : 0;
        for (let x = 0.9 * R - off; x > -1.2 * R; x -= st) { g.moveTo(x, y + rr); g.arc(x, y, rr, Math.PI / 2, Math.PI * 1.5); }
      }
      g.lineWidth = Math.max(0.7 / k, R * 0.022);
      g.strokeStyle = 'rgba(0,15,35,0.22)'; g.stroke();
      g.translate(R * 0.025, -R * 0.025);
      g.strokeStyle = 'rgba(255,255,255,0.14)'; g.stroke();
    }
    g.restore();
    Object.assign(b, { px, R, style: f.style, hue: f.hue, pw, ph, ox: (pad + 1.4 * px) / k, oy: (pad + 0.75 * px) / k, w: pw / k, h: ph / k });
    return b;
  }
  drawBoostLights(ctx, f, R, h, lite) {
    if (f !== this.player) lite = true;   // other fish: half the lights, no cores (11 big additive glows each was a lot)
    const time = this.time, n = lite ? 4 : 7, lh = f.style === 3 ? h + 160 : h;   // Leviathan keeps its own light colour
    const spr = glowSprite(lh, 100, 75), core = hslCol(lh, 100, 94);
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const prev = ctx.globalAlpha;
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1), x = (0.85 - u * 1.95) * R;                     // head → tail
      const half = 0.55 * R * Math.sqrt(Math.max(0, 1 - (x / (1.35 * R)) ** 2));   // body half-height there
      // a pulse runs down the body; each light flickers a little on its own
      const run = 0.5 + 0.5 * Math.sin(time * 16 - i * 0.9 + f.id), tw = 0.35 + 0.65 * run * run;
      const s = R * (0.3 + 0.12 * run) * (1 - u * 0.3);
      for (const sy of lite ? [-1] : [-1, 1]) {
        if (sy > 0 && i % 2) continue;                                       // fewer lights low on the flank
        const y = sy * half * (sy < 0 ? 0.62 : 0.9) + spineY(f, x);
        ctx.globalAlpha = prev * f.boostGlow * tw;
        blit(ctx, spr, x - s, y - s, s * 2, s * 2);
        if (!lite) { ctx.globalAlpha = prev * f.boostGlow * tw; ctx.fillStyle = core; ctx.beginPath(); ctx.arc(x, y, Math.max(1.2, s * 0.26), 0, TAU); ctx.fill(); }
      }
    }
    ctx.globalAlpha = prev; ctx.restore();
  }
  drawFish(ctx, f, lite = false) {
    const R = f.R, h = f.hue, tier = f.style, time = this.time;   // 'tier' here = body style (cosmetic)
    ctx.save();
    ctx.translate(f.x, f.y); ctx.rotate(f.angle);
    if (f.iframes > 0 && Math.floor(time * 18) % 2 === 0) ctx.globalAlpha = 0.4;
    const amp = f.swimAmp ?? 1;
    // tail fin angle = the body's swim wave carried on through the fin (chord from fin root to fin tip), scaled down because the wave grows fast past the body;
    // plus a small trailing flex. Being the same wave, fin and body never kink apart.
    const wv = (x0, x1) => Math.atan2(swimWave(f, x0) - swimWave(f, x1), x0 - x1);
    const wag = wv(-1.2 * R, -2.05 * R) * (0.7 + f.boostGlow * 0.3) + Math.sin(f.swim + 0.4 - WAVE_K * 1.3 - 0.5) * 0.06 * amp;
    const bendA = Math.atan2(bendY(f, -1.2 * R) - bendY(f, -1.25 * R), 0.05 * R);   // tail-root tangent of the turn curl
    // turning: the body curls into a C toward the inside of the turn (spineY), while the tail fin flicks the other way,
    // out of the turn, harder while the bend is still growing (the push that swings the fish round)
    const tailKick = clamp(1.2 * (f.bend || 0) + 0.05 * (f.bendV || 0), -0.9, 0.9);
    ctx.rotate(-0.025 * amp * Math.sin(f.swim + 0.4));   // head recoil: the head yaws a little against each tail stroke
    if (f.boostGlow > 0.02) ctx.scale(1 + 0.06 * f.boostGlow, 1 - 0.06 * f.boostGlow);   // streamlined stretch
    // palettes per tier
    let body, back, fin, belly;
    const pal = f._pal;   // palette strings are built once per fish (style + hue), not 4 new strings per fish per frame
    if (pal && pal.t === tier && pal.h === h) ({ body, back, fin, belly } = pal);
    else if (tier === 0) { body = `hsl(${h},80%,62%)`; back = `hsl(${h},70%,42%)`; fin = `hsl(${h},90%,72%)`; belly = `hsl(${h},70%,82%)`; }
    else if (tier === 1) { body = `hsl(${h},75%,55%)`; back = `hsl(${h + 15},70%,32%)`; fin = `hsl(${h + 25},90%,60%)`; belly = `hsl(${h},60%,82%)`; }
    else if (tier === 2) { body = `hsl(${h},40%,48%)`; back = `hsl(${h},45%,24%)`; fin = `hsl(${h},35%,38%)`; belly = `hsl(${h},25%,85%)`; }
    else if (tier === 3) { body = `hsl(${h},55%,24%)`; back = `hsl(${h},60%,12%)`; fin = `hsl(${h},50%,20%)`; belly = `hsl(${h},40%,40%)`; }
    else if (tier === 4) { body = `hsl(${h},30%,55%)`; back = `hsl(${h},60%,24%)`; fin = 'hsl(50,95%,56%)'; belly = `hsl(${h},15%,88%)`; }
    else if (tier === 5) { body = `hsl(${h},85%,58%)`; back = `hsl(${h},80%,36%)`; fin = `hsl(${h},90%,66%)`; belly = `hsl(${h},60%,86%)`; }
    else if (tier === 6) { body = `hsl(${h},70%,58%)`; back = `hsl(${h},70%,36%)`; fin = `hsl(${h},75%,62%)`; belly = `hsl(${h},50%,85%)`; }
    else if (tier === 7) { body = 'hsl(40,30%,94%)'; back = 'hsl(40,15%,80%)'; fin = `hsla(${h},85%,72%,0.85)`; belly = '#ffffff'; }
    else if (tier === 8) { body = `hsl(${h},35%,24%)`; back = `hsl(${h},40%,12%)`; fin = `hsl(${h},35%,20%)`; belly = `hsl(${h},30%,36%)`; }
    else [body, back, fin, belly] = PALETTES[tier](h);
    if (!pal || pal.t !== tier || pal.h !== h) f._pal = { t: tier, h, body, back, fin, belly };
    // leviathan aura
    if (tier === 3 && !lite) {
      ctx.globalCompositeOperation = 'lighter';
      const pa = 0.25 + Math.sin(time * 2 + f.id) * 0.08;
      const prev = ctx.globalAlpha; ctx.globalAlpha = prev * pa;
      blit(ctx, glowSprite(h + 160, 100, 55), -R * 2.6, -R * 1.8, R * 5.2, R * 3.6);
      ctx.globalAlpha = prev; ctx.globalCompositeOperation = 'source-over';
    }
    // spine: offset + tangent angle at local x (the body bends into turns and ripples with the swim beat)
    const sp = x => spineY(f, x);
    // tail
    ctx.save(); ctx.translate(-1.2 * R, sp(-1.2 * R)); ctx.rotate(wag + tailKick + bendA);
    ctx.fillStyle = fin;
    ctx.beginPath();
    const tail = TAILS[tier];
    if (tail === 'c') { // crescent tail
      ctx.moveTo(0, 0); ctx.quadraticCurveTo(-0.4 * R, -0.3 * R, -0.95 * R, -0.95 * R); ctx.quadraticCurveTo(-0.6 * R, 0, -0.95 * R, 0.95 * R); ctx.quadraticCurveTo(-0.4 * R, 0.3 * R, 0, 0);
    } else if (tail === 'r') { // round fan
      ctx.moveTo(0, 0); ctx.quadraticCurveTo(-0.3 * R, -0.75 * R, -0.85 * R, -0.55 * R); ctx.quadraticCurveTo(-1.05 * R, 0, -0.85 * R, 0.55 * R); ctx.quadraticCurveTo(-0.3 * R, 0.75 * R, 0, 0);
    } else if (tail === 'v') { // long flowing veil, trailing a little behind the wag
      const fl = Math.sin(f.swim - 1.2) * 0.25 * R;
      ctx.moveTo(0, 0); ctx.bezierCurveTo(-0.5 * R, -0.9 * R, -1.3 * R, -0.95 * R + fl, -1.75 * R, -0.55 * R + fl); ctx.quadraticCurveTo(-1.05 * R, -0.1 * R + fl, -1.2 * R, fl);
      ctx.quadraticCurveTo(-1.05 * R, 0.1 * R + fl, -1.75 * R, 0.55 * R + fl); ctx.bezierCurveTo(-1.3 * R, 0.95 * R + fl, -0.5 * R, 0.9 * R, 0, 0);
    } else {
      ctx.moveTo(0, 0); ctx.lineTo(-0.85 * R, -0.7 * R); ctx.quadraticCurveTo(-0.55 * R, 0, -0.85 * R, 0.7 * R); ctx.closePath();
    }
    ctx.fill();
    ctx.restore();
    // default fins, left out on a side where the species has its own (marlin sail, lionfish spines, shark dorsal,
    // betta / butterfly / arowana fins, dragon crest)
    const fw = Math.sin(f.swim * 0.5) * 0.15;
    { const x1 = SPINE_PIVOT * R, x2 = -1.3 * R, k = (sp(x2) - sp(x1)) / (x2 - x1);
      ctx.save(); ctx.transform(1, k, 0, 1, 0, sp(x1) - k * x1); }
    ctx.fillStyle = fin;
    if (!OWN_FIN_TOP.has(tier)) { ctx.beginPath(); ctx.moveTo(0.35 * R, -0.5 * R); ctx.lineTo(-0.25 * R, (-1.05 - fw) * R); ctx.lineTo(-0.1 * R, -0.45 * R); ctx.closePath(); ctx.fill(); }
    if (!OWN_FIN_BOTTOM.has(tier)) { ctx.beginPath(); ctx.moveTo(0.35 * R, 0.5 * R); ctx.lineTo(-0.25 * R, (1.05 + fw) * R); ctx.lineTo(-0.1 * R, 0.45 * R); ctx.closePath(); ctx.fill(); }
    // lionfish: fan of venomous spines with a thin membrane, top and bottom
    if (tier === 6 && !lite) {
      for (const sy of [-1, 1]) {
        const n = sy < 0 ? 8 : 4, x0 = sy < 0 ? 0.6 : 0.1;
        const bx = i => (x0 - i * 0.24) * R, tx = i => (x0 - i * 0.24 - 0.25) * R;
        const ty = i => sy * (sy < 0 ? 1.3 - Math.abs(i - 2.5) * 0.08 : 0.95) * R + Math.sin(f.swim * 0.5 + i) * 0.05 * R;
        ctx.fillStyle = `hsla(${h},70%,60%,0.35)`; ctx.beginPath(); ctx.moveTo(bx(0), sy * 0.42 * R);
        for (let i = 0; i < n; i++) ctx.lineTo(tx(i), ty(i));
        ctx.lineTo(bx(n - 1), sy * 0.42 * R); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = fin; ctx.lineWidth = Math.max(1, R * 0.045); ctx.beginPath();
        for (let i = 0; i < n; i++) { ctx.moveTo(bx(i), sy * 0.4 * R); ctx.lineTo(tx(i), ty(i)); }
        ctx.stroke();
      }
    }
    // shark: tall dorsal fin
    if (tier === 10) { ctx.fillStyle = fin; ctx.beginPath(); ctx.moveTo(0.25 * R, -0.45 * R); ctx.quadraticCurveTo(-0.05 * R, -0.8 * R, -0.35 * R, -1.2 * R); ctx.quadraticCurveTo(-0.3 * R, -0.75 * R, -0.55 * R, -0.4 * R); ctx.closePath(); ctx.fill(); }
    // puffer: short spines all around
    if (tier === 11 && !lite) {
      const puff = 1 + Math.sin(time * 2 + f.id) * 0.04;
      ctx.strokeStyle = back; ctx.lineWidth = Math.max(1, R * 0.05); ctx.beginPath();
      for (let i = 0; i < 18; i++) { const a = i / 18 * TAU, cx = Math.cos(a), cy = Math.sin(a); ctx.moveTo(cx * 1.0 * R, cy * 0.55 * R); ctx.lineTo(cx * (1.0 + 0.22 * puff) * R, cy * (0.55 + 0.22 * puff) * R); }
      ctx.stroke();
    }
    // betta / butterfly: flowing dorsal and anal fins
    if (tier === 12 || tier === 19) {
      const big = tier === 12, fl = Math.sin(f.swim * 0.7) * 0.1 * R;
      ctx.fillStyle = big ? fin : `hsla(${h},85%,58%,0.75)`; ctx.beginPath();
      for (const sy of [-1, 1]) {
        ctx.moveTo(0.45 * R, sy * 0.45 * R);
        if (big) ctx.bezierCurveTo(0.1 * R, sy * 1.3 * R, -1.0 * R, sy * 1.35 * R + fl, -1.3 * R, sy * 0.95 * R + fl);
        else ctx.bezierCurveTo(0.2 * R, sy * 1.0 * R, -0.6 * R, sy * 1.05 * R + fl, -1.0 * R, sy * 0.6 * R + fl);
        ctx.lineTo(-1.15 * R, sy * 0.15 * R); ctx.closePath();
      }
      ctx.fill();
    }
    // arowana: long low dorsal and anal fins set far back, almost joining the tail
    if (tier === 20) {
      const fl = Math.sin(f.swim * 0.8) * 0.06 * R;
      ctx.fillStyle = fin; ctx.beginPath();
      for (const sy of [-1, 1]) { ctx.moveTo(-0.3 * R, sy * 0.48 * R); ctx.quadraticCurveTo(-0.9 * R, sy * 0.85 * R + fl, -1.38 * R, sy * 0.62 * R + fl); ctx.lineTo(-1.3 * R, sy * 0.12 * R); ctx.closePath(); }
      ctx.fill();
    }
    // dragon: crest of spikes along the back
    if (tier === 18) {
      ctx.fillStyle = fin; ctx.beginPath();
      for (let i = 0; i < 7; i++) { const x = 0.7 * R - i * 0.28 * R, hh = (0.85 - Math.abs(i - 2) * 0.06) * R; ctx.moveTo(x, -0.45 * R); ctx.lineTo(x - 0.12 * R, -hh - Math.sin(f.swim * 0.5 + i) * 0.04 * R); ctx.lineTo(x - 0.22 * R, -0.42 * R); ctx.closePath(); }
      ctx.fill();
    }
    // tuna: little yellow finlets along the back and belly toward the tail
    if (tier === 4) {
      ctx.fillStyle = fin; ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const x = -0.5 * R - i * 0.2 * R, e = (0.48 - (i * 0.2 + 0.05) * 0.5) * R;
        for (const sy of [-1, 1]) { ctx.moveTo(x + 0.08 * R, sy * (e - 0.04 * R)); ctx.lineTo(x - 0.08 * R, sy * (e - 0.04 * R)); ctx.lineTo(x - 0.11 * R, sy * (e + 0.13 * R)); ctx.closePath(); }
      }
      ctx.fill();
    }
    // marlin sail
    if (tier === 1) {
      ctx.fillStyle = `hsla(${h + 25},90%,55%,0.75)`;
      const sail = f.dashing ? 1.15 : 0.85;
      ctx.beginPath(); ctx.moveTo(0.75 * R, -0.2 * R); ctx.quadraticCurveTo(0.1 * R, -(0.9 + sail * 0.5) * R, -0.85 * R, -0.25 * R); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = `hsla(${h + 25},90%,30%,0.6)`; ctx.lineWidth = 1;
      if (!lite) for (let i = 0; i < 5; i++) { const x = 0.6 * R - i * 0.3 * R; ctx.beginPath(); ctx.moveTo(x, -0.25 * R); ctx.lineTo(x - 0.1 * R, -(0.55 + sail * 0.35) * R + i * 0.06 * R); ctx.stroke(); }
    }
    ctx.restore();   // end of the fin shear
    // body (outline points pushed sideways by the spine)
    const bodyPath = () => {
      const m = sp(-0.55 * R), t = sp(-1.32 * R);
      ctx.beginPath();
      ctx.moveTo(1.25 * R, 0);
      ctx.bezierCurveTo(1.05 * R, -0.66 * R, -0.55 * R, -0.7 * R + m, -1.32 * R, -0.08 * R + t);
      ctx.lineTo(-1.32 * R, 0.08 * R + t);
      ctx.bezierCurveTo(-0.55 * R, 0.7 * R + m, 1.05 * R, 0.66 * R, 1.25 * R, 0);
      ctx.closePath();
    };
    if (lite) { bodyPath(); ctx.fillStyle = body; ctx.fill(); ctx.lineWidth = Math.max(1, R * 0.05); ctx.strokeStyle = 'rgba(0,10,25,0.45)'; ctx.stroke(); }
    else {
      // body + texture come from a cached per-fish sprite (re-rendered only when size / zoom changes > 12%)
      const bs = this.bodySprite(f, body, back, belly), k = R / bs.R, ga = ctx.globalAlpha;
      if (tier === 16) ctx.globalAlpha = ga * 0.5;   // ghost: see-through body
      const dx0 = -bs.ox * k, dw = bs.w * k, sx = bs.pw / dw, dy = -bs.oy * k, dh = bs.h * k;
      // strips by on-screen size: a small fish can't show 12 kinks, and each strip is one more drawImage
      const spx = R * this.cam.zoom, ns = spx < 14 ? 4 : spx < 32 ? 8 : BODY_STRIPS;
      // per strip: set the skewed transform directly (fish matrix x shear) instead of save / transform / restore
      const M = ctx.getTransform(), ma = M.a, mb = M.b, mc = M.c, md = M.d, me = M.e, mf = M.f;
      for (let i = 0; i < ns; i++) {
        const a = dx0 + dw * i / ns, b = dx0 + dw * (i + 1) / ns, ya = sp(a), sl = (sp(b) - ya) / (b - a);
        const ov = i < ns - 1 ? Math.min(b - a, 0.8 / this.cam.zoom) : 0;   // tiny overlap hides seams
        const ty = ya - sl * a;
        ctx.setTransform(ma + mc * sl, mb + md * sl, mc, md, me + mc * ty, mf + md * ty);
        ctx.drawImage(bs.c, (a - dx0) * sx, 0, (b - a + ov) * sx, bs.ph, a, dy, b - a + ov, dh);
      }
      ctx.setTransform(ma, mb, mc, md, me, mf);
      ctx.globalAlpha = ga;
      // iridescent sheen sweeping along the body: a moving soft glow (no clip needed)
      const shx = ((time * 0.45 + f.id * 0.37) % 2.2) * 3.4 * R - 2.2 * R;
      if (shx > -1.3 * R && shx < 1.2 * R) {
        const pa = ctx.globalAlpha; ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = pa * 0.2;
        blit(ctx, glowSprite(h + 60, 100, 85), shx - 0.4 * R, -0.5 * R, 0.8 * R, 1.0 * R);
        ctx.globalAlpha = pa; ctx.globalCompositeOperation = 'source-over';
      }
    }
    // belly weakspot: a steady glow; it only blinks (red / white, fast) for ~0.9 s after it is struck
    const hitBlink = f.bellyHitT > 0 ? (Math.sin(time * 30) > 0 ? 1 : 0) : -1;
    const pulse = hitBlink < 0 ? 0.75 : 0.4 + hitBlink * 0.6;
    if (!lite) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const bh = f.iframes > 0 ? 200 : 8;
    const prevA = ctx.globalAlpha;
    ctx.globalAlpha = prevA * pulse;
    blit(ctx, glowSprite(bh, 100, 60), -0.6 * R, -0.12 * R, 1.2 * R, 0.84 * R);
    ctx.globalAlpha = prevA;
    ctx.restore();
    }
    ctx.beginPath(); ctx.ellipse(0, 0.32 * R, 0.5 * R, 0.2 * R, 0, 0, TAU);   // belly patch: 20% longer and flatter than before (0.42 x 0.24); hit zone = SH.BELLY_ZONE
    ctx.fillStyle = hitBlink === 1 ? 'rgba(255,255,255,0.95)' : hitBlink === 0 ? 'hsla(0,100%,55%,0.95)' : f.iframes > 0 ? 'rgba(200,230,255,0.5)' : 'hsla(8,100%,62%,0.8)';
    ctx.fill();
    ctx.lineWidth = Math.max(1, R * 0.045); ctx.strokeStyle = f.iframes > 0 ? 'rgba(255,255,255,0.6)' : 'rgba(255,220,150,0.8)'; ctx.stroke();
    // leviathan bioluminescent spots
    if (tier === 3 && !lite) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 6; i++) {
        const x = (0.8 - i * 0.36) * R, tw = 0.6 + Math.sin(time * 4 + i + f.id) * 0.4;
        const s = R * 0.22 * tw;
        const o = sp(x);
        blit(ctx, glowSprite(h + 160, 100, 60), x - s, -0.42 * R - s + o, s * 2, s * 2);
        if (i % 2 === 0) blit(ctx, glowSprite(h + 160, 100, 60), x - s, 0.6 * R - s + o, s * 2, s * 2);
      }
      ctx.restore();
      ctx.strokeStyle = `hsla(${h + 160},100%,70%,0.55)`; ctx.lineWidth = Math.max(1, R * 0.04);
      ctx.beginPath(); ctx.moveTo(1.0 * R, -0.1 * R); ctx.quadraticCurveTo(0, -0.3 * R + sp(0), -1.2 * R, -0.05 * R + sp(-1.2 * R)); ctx.stroke();
    }
    // boost: a row of running lights along the flank, blinking head → tail like the Leviathan's spots
    // (instead of a big glow round the whole fish; fades in / out with boostGlow);
    // only big fish (BOOST_LIGHTS_SCALES+ scales) get them
    if (f.boostGlow > 0.02 && f.scales >= SH.BOOST_LIGHTS_SCALES) this.drawBoostLights(ctx, f, R, h, lite);
    if (tier === 18) {   // dragon: long waving whiskers
      ctx.strokeStyle = fin; ctx.lineWidth = Math.max(1, R * 0.04); ctx.beginPath();
      for (const sy of [-1, 1]) { const w = Math.sin(f.swim * 0.6 + sy) * 0.25 * R; ctx.moveTo(1.05 * R, sy * 0.22 * R); ctx.bezierCurveTo(0.9 * R, sy * 0.9 * R, 0.1 * R, sy * 0.7 * R + w, -0.4 * R, sy * 1.05 * R + w); }
      ctx.stroke();
    }
    if (tier === 20) {   // arowana: two barbels on the chin, pointing forward, plus the upturned mouth line
      const w = Math.sin(f.swim * 0.6) * 0.05 * R;
      ctx.strokeStyle = `hsl(${h},30%,80%)`; ctx.lineWidth = Math.max(1, R * 0.045); ctx.beginPath();
      for (const sy of [-1, 1]) { ctx.moveTo(1.12 * R, sy * 0.1 * R); ctx.quadraticCurveTo(1.35 * R, sy * 0.16 * R + w, 1.6 * R, sy * 0.24 * R + w); }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(20,20,40,0.5)'; ctx.lineWidth = Math.max(1, R * 0.035); ctx.beginPath();
      ctx.moveTo(1.22 * R, -0.04 * R); ctx.quadraticCurveTo(1.1 * R, -0.14 * R, 0.97 * R, -0.22 * R); ctx.stroke();
    }
    if (tier === 14) {   // piranha: a row of teeth at the mouth
      ctx.fillStyle = '#ffffff'; ctx.beginPath();
      for (let i = 0; i < 4; i++) { const x = 1.15 * R - i * 0.1 * R, y = 0.12 * R + i * 0.03 * R; ctx.moveTo(x, y); ctx.lineTo(x - 0.05 * R, y + 0.1 * R); ctx.lineTo(x - 0.1 * R, y); ctx.closePath(); }
      ctx.fill();
    }
    if (tier === 15 && !lite && ((time * 7 + f.id) % 1) < 0.35) {   // volt eel: crackling sparks
      const pa = ctx.globalAlpha; ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = pa * 0.8;
      const sx = (((time * 13 + f.id * 3) % 2.2) - 1.2) * R;
      blit(ctx, glowSprite(55, 100, 65), sx - 0.3 * R, -0.45 * R, 0.6 * R, 0.6 * R);
      ctx.globalAlpha = pa; ctx.globalCompositeOperation = 'source-over';
    }
    // angler: glowing lure on a stalk above the head, bobbing
    if (tier === 8) {
      const bob = Math.sin(time * 3 + f.id) * 0.08 * R, lx = 1.4 * R, ly = -1.08 * R + bob;
      ctx.strokeStyle = `hsl(${h},30%,45%)`; ctx.lineWidth = Math.max(1, R * 0.05);
      ctx.beginPath(); ctx.moveTo(0.5 * R, -0.45 * R); ctx.quadraticCurveTo(0.85 * R, -1.4 * R + bob, lx, ly); ctx.stroke();
      if (!lite) { const pa = ctx.globalAlpha; ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = pa * (0.7 + Math.sin(time * 5 + f.id) * 0.3); blit(ctx, glowSprite(h + 180, 100, 65), lx - 0.5 * R, ly - 0.5 * R, R, R); ctx.globalAlpha = pa; ctx.globalCompositeOperation = 'source-over'; }
      ctx.fillStyle = `hsl(${h + 180},100%,78%)`; ctx.beginPath(); ctx.arc(lx, ly, 0.11 * R, 0, TAU); ctx.fill();
    }
    // spear snout
    const sn = SH.snoutK(R) * R;   // big fish: relatively shorter spear (matches the server hitbox)
    const look = f.cos && f.cos.spear ? spearLook(f.cos.spear, time) : null;
    let sg = look ? look[1] : tier === 3 ? `hsl(${h + 160},70%,60%)` : '#e4ecf3';
    if (!lite) {
      const gk = look ? null : (tier === 3 ? h : -1) + '|' + Math.round(R * 2) + '|' + Math.round(sn * 2), gc = f._sgC;
      if (gk !== null && gc && gc.k === gk) sg = gc.g;   // same size: reuse the gradient (it lives in the fish's own frame)
      else {
        sg = ctx.createLinearGradient(1.1 * R, 0, sn, 0);
        sg.addColorStop(0, look ? look[0] : tier === 3 ? `hsl(${h},40%,35%)` : '#c9d6e2'); sg.addColorStop(1, look ? look[1] : tier === 3 ? `hsl(${h + 160},100%,75%)` : '#ffffff');
        if (gk !== null) f._sgC = { k: gk, g: sg };
      }
      if (look && look[2] !== null) { ctx.globalCompositeOperation = 'lighter'; const pa = ctx.globalAlpha; ctx.globalAlpha = pa * 0.55; blit(ctx, glowSprite(look[2], 100, 60), 1.05 * R, -R * 0.35, sn - 1.05 * R + R * 0.3, R * 0.7); ctx.globalAlpha = pa; ctx.globalCompositeOperation = 'source-over'; }
    }
    ctx.fillStyle = sg;
    const sw = tier === 2 ? 0.17 : 0.13;
    ctx.beginPath(); ctx.moveTo(1.05 * R, -sw * R); ctx.lineTo(sn, 0); ctx.lineTo(1.05 * R, sw * R); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(0,20,40,0.35)'; ctx.lineWidth = 1; ctx.stroke();
    if (tier === 3 && !lite) { ctx.globalCompositeOperation = 'lighter'; blit(ctx, glowSprite(h + 160, 100, 70), sn - R * 0.3, -R * 0.3, R * 0.6, R * 0.6); ctx.globalCompositeOperation = 'source-over'; }
    // eyes (lite: a single dark dot per side)
    if (lite) {
      ctx.fillStyle = '#06121f';
      ctx.beginPath(); ctx.arc(0.8 * R, -0.3 * R, 0.09 * R, 0, TAU); ctx.moveTo(0.89 * R, 0.3 * R); ctx.arc(0.8 * R, 0.3 * R, 0.09 * R, 0, TAU); ctx.fill();
    } else for (const sy of [-1, 1]) {
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0.78 * R, sy * 0.3 * R, 0.13 * R, 0, TAU); ctx.fill();
      ctx.fillStyle = tier === 3 ? `hsl(${h + 160},100%,60%)` : '#06121f'; ctx.beginPath(); ctx.arc(0.81 * R, sy * 0.31 * R, 0.075 * R, 0, TAU); ctx.fill();
    }
    // hit flash
    if (f.flash > 0) { bodyPath(); ctx.fillStyle = `rgba(255,255,255,${f.flash * 2.4})`; ctx.fill(); }
    // hat: worn on the back of the head (opposite the belly target), turning with the fish
    if (f.cos && f.cos.hat && !(lite && R * this.cam.zoom < 6)) {
      const hp = hatPlace(R);
      ctx.save(); ctx.translate(hp.x, hp.y); ctx.rotate(hp.tilt);
      drawHat(ctx, f.cos.hat, hp.s, time);
      ctx.restore();
    }
    ctx.restore();
  }

  drawLabels(ctx) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    // only the nearest fish get name tags (drawList is sorted by distance in render)
    // every fish on screen gets its name tag at top quality; lower levels (slow device) only the nearest qual.labels
    const list = this.drawList, n = this.quality ? Math.min(list.length, this.qual.labels) : list.length, dpr = this.dpr;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      const king = this.lb.bty && this.lb.bty[0] === f.id;
      if (i >= n && !f.isPlayer && !king) continue;
      if (!f.alive || !this.onScreen(f.x, f.y, 80)) continue;
      const [sx, sy] = this.w2s(f.x, f.y);
      const y = sy - f.R * 1.35 * this.cam.zoom - 14;   // above the hat if it has one
      const fs = f.isPlayer ? 14 : 12;
      ctx.font = `700 ${fs}px "Segoe UI",sans-serif`;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,10,25,0.75)';
      const sizeCol = f.isPlayer ? '#ffffff' : (this.player && this.player.alive ? (f.scales > this.player.scales ? '#ffb0a0' : f.scales < this.player.scales ? '#b8ffcf' : '#fff2a8') : '#d8f3ff');
      const nc = f.cos && f.cos.name ? nameColor(f.cos.name, this.time) : null;
      const label = `${f.name}  ${f.scales}`;
      if (!nc) {   // plain tag: rendered once into a small bitmap, then one drawImage a frame (text drawing is costly)
        const key = label + '|' + sizeCol + '|' + fs + '|' + dpr;
        let L = f._lbl;
        if (!L || L.key !== key) {
          L = f._lbl || (f._lbl = { c: document.createElement('canvas') });
          const w = Math.ceil(ctx.measureText(label).width) + 8, h = fs + 10, g = L.c.getContext('2d');
          L.c.width = Math.ceil(w * dpr); L.c.height = Math.ceil(h * dpr); L.w = w; L.h = h; L.key = key;
          g.setTransform(dpr, 0, 0, dpr, 0, 0); g.font = ctx.font; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.lineWidth = 3; g.strokeStyle = 'rgba(0,10,25,0.75)'; g.lineJoin = 'round';
          g.strokeText(label, w / 2, h / 2); g.fillStyle = sizeCol; g.fillText(label, w / 2, h / 2);
        }
        ctx.drawImage(L.c, sx - L.w / 2, y - L.h / 2, L.w, L.h);
      } else ctx.strokeText(label, sx, y);
      if (nc) {      // name in its colour, the size number keeps the bigger / smaller colour
        const full = ctx.measureText(label).width, nw = ctx.measureText(f.name).width;
        ctx.textAlign = 'left'; ctx.fillStyle = nc; ctx.fillText(f.name, sx - full / 2, y);
        ctx.fillStyle = sizeCol; ctx.fillText(`  ${f.scales}`, sx - full / 2 + nw, y); ctx.textAlign = 'center';
      }
      if (king) {     // the #1 fish carries a bounty in stars
        const bt = `👑 BOUNTY ★${this.lb.bty[1]}`, by = y - 19;
        ctx.font = '900 13px "Segoe UI",sans-serif'; ctx.strokeText(bt, sx, by);
        ctx.fillStyle = `hsl(45,100%,${62 + 10 * Math.sin(this.time * 5)}%)`; ctx.fillText(bt, sx, by);
        ctx.font = `700 ${f.isPlayer ? 14 : 12}px "Segoe UI",sans-serif`;
      }
      if (f.emote && this.time - f.emote.t < 2.6) {
        const age = this.time - f.emote.t, a = Math.min(1, (2.6 - age) / 0.4), pop = 1 + Math.max(0, 0.25 - age) * 2;
        ctx.globalAlpha = a; ctx.font = `${Math.round(30 * pop)}px "Segoe UI Emoji","Apple Color Emoji",sans-serif`;
        const ey = y - 34, et = EMOTES[f.emote.i] || '', txt = /^[A-Z]+$/.test(et);
        if (txt) ctx.font = `900 ${Math.round(24 * pop)}px "Segoe UI",sans-serif`;
        const bw = Math.max(60, ctx.measureText(et).width + 26);
        ctx.fillStyle = this.input.touchMode ? 'rgba(255,255,255,.22)' : 'rgba(255,255,255,.94)'; this.roundRect(ctx, sx - bw / 2, ey - 22, bw, 44, 16); ctx.fill();   // touch: see-through
        ctx.beginPath(); ctx.moveTo(sx - 7, ey + 21); ctx.lineTo(sx, ey + 30); ctx.lineTo(sx + 7, ey + 21); ctx.fill();   // speech-bubble tail
        ctx.fillStyle = txt ? '#e8364f' : '#10263a'; ctx.fillText(et, sx, ey + 1);
        ctx.globalAlpha = 1; ctx.font = `700 ${f.isPlayer ? 14 : 12}px "Segoe UI",sans-serif`;
      }
    }
  }
  drawTexts(ctx) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const t of this.texts) {
      if (!this.onScreen(t.x, t.y, 100)) continue;
      const [sx, sy] = this.w2s(t.x, t.y);
      const a = clamp(t.life / t.max * 1.6, 0, 1);
      const pop = t.age < 0.12 ? 0.6 + t.age / 0.12 * 0.6 : 1.2 - Math.min(0.2, (t.age - 0.12));
      ctx.globalAlpha = a;
      ctx.font = `900 ${Math.round(t.size * pop)}px "Segoe UI",sans-serif`;
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,10,25,0.8)'; ctx.strokeText(t.text, sx, sy);
      ctx.fillStyle = t.color; ctx.fillText(t.text, sx, sy);
    }
    ctx.globalAlpha = 1;
  }

  /* ---------- HUD ---------- */
  roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  panel(ctx, x, y, w, h) {
    this.roundRect(ctx, x, y, w, h, 12);
    ctx.fillStyle = 'rgba(3,20,38,0.62)'; ctx.fill();
    ctx.strokeStyle = 'rgba(120,220,255,0.18)'; ctx.lineWidth = 1; ctx.stroke();
  }
  drawHUD(ctx) {
    const touch = this.input.touchMode, W = this.w, H = this.h;
    const small = W < 700, phone = touch && Math.min(W, H) < 500;
    const p = this.player, showStam = this.state === 'playing' && p && p.alive && !touch;   // on touch the ACTION stick's ring shows it
    // HUD scale for smaller windows (CrazyGames' iframe is often 907×510 or 821×462): full size from ~1280×760 up, down to
    // 0.8 (13 px text -> ~10.5 px, still readable at devicePixelRatio 1). Fewer leaderboard rows on short screens.
    const hs = phone ? 1 : clamp(Math.min(W / 1280, H / 760), 0.8, 1);
    const rows = H < 600 ? 5 : H < 800 ? 6 : 8;
    const mm = phone ? 78 : Math.round((touch ? small ? 120 : 160 : 170) * hs);
    if (this.promo) { this.drawBanner(ctx); return; }   // ?promo: filming trailers, only the sea, the fish and the big texts
    if (phone) {
      // phones: small HUD in the corners so the sea and the fish get the screen
      ctx.save(); ctx.translate(W - 8, 8); ctx.scale(0.8, 0.8);
      this.drawLeaderboard(ctx, -160, 0, 160, 3);
      ctx.restore();
    } else {   // top-right corner, scaled from that corner
      const lw = small ? 170 : 216;
      ctx.save(); ctx.translate(W - 12, 12); ctx.scale(hs, hs);
      this.drawLeaderboard(ctx, -lw, 0, lw, small ? Math.min(5, rows) : rows);
      ctx.restore();
    }
    if (touch) this.drawMinimap(ctx, phone ? 8 : 12, phone ? 8 : 12, mm);
    else this.drawMinimap(ctx, W - mm - 12, H - mm - 12, mm);
    // boost panel: right above the minimap (below it on touch, where the minimap sits top-left)
    if (showStam) this.drawStamina(ctx, p, touch ? 12 : W - mm - 12, touch ? 12 + mm + 6 : H - mm - 12 - 36, mm);
    if (this.state === 'playing' && p && p.alive) {
      if (!touch && hs < 1) {   // desktop: the bottom bar shrinks toward the bottom centre
        ctx.save(); ctx.translate(W / 2, H); ctx.scale(hs, hs); ctx.translate(-W / 2, -H);
        this.drawBottomBar(ctx, p, touch);
        ctx.restore();
      } else this.drawBottomBar(ctx, p, touch);
    }
    if (this.perf.showFps) {   // 27 pieces of measured text: repainted 4x a second, not every frame
      const now = performance.now();
      if (!(now - this._pfT < 250)) { this._pfT = now; this._pfK = (this._pfK || 0) + 1; }
      this.blitHud(ctx, this.hudLayer('perf', String(this._pfK), W, 50, g => this.drawPerfReadout(g, W, 0)), 0, touch ? 112 : 6, W, 50);
    }
    if (touch && this.state === 'playing' && p && p.alive) this.drawSticks(ctx, p);
    this.drawFrenzyArrow(ctx); this.drawTip(ctx); this.drawTut(ctx);
    this.drawBanner(ctx);
  }
  // F readout: every value is coloured by how much of the frame it costs (budget 16.7 ms = 60 FPS):
  // green fine · yellow getting heavy · red overloaded (the culprit). Thresholds: [yellow, red] in ms (or FPS / ping).
  drawPerfReadout(ctx, W, y0) {
    const G = '#9fffc8', Y = '#ffd36b', R = '#ff6b6b', T = '#cfe8f5';
    const lvl = (v, warn, bad, low = false) => (low ? (v < bad ? R : v < warn ? Y : G) : (v >= bad ? R : v >= warn ? Y : G));
    const f1 = v => (v || 0).toFixed(1), f0 = v => (v || 0).toFixed(0);
    const line = (segs, y) => {   // segs: [text, colour]; centred, coloured piece by piece, on a dark band so it reads over the sea
      ctx.font = '700 12px "Segoe UI",sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      const sep = '  ·  ', sw = ctx.measureText(sep).width, ws = segs.map(sg => ctx.measureText(sg[0]).width);
      const tot = ws.reduce((a, b) => a + b, 0) + sw * (segs.length - 1);
      let x = Math.max(4, W / 2 - tot / 2);
      ctx.fillStyle = 'rgba(0,10,20,0.55)'; ctx.fillRect(x - 6, y - 2, tot + 12, 16);
      segs.forEach((sg, i) => {
        if (i) { ctx.fillStyle = 'rgba(200,225,240,0.45)'; ctx.fillText(sep, x, y); x += sw; }
        ctx.fillStyle = sg[1]; ctx.fillText(sg[0], x, y); x += ws[i];
      });
    };
    const pf = this.perf, P = this.prof || {}, K = P.peak || {};
    line([
      [`${Math.round(pf.fps)} FPS (${f1(pf.avg)} ms)`, lvl(pf.fps, 55, 40, true)],
      [`work ${f1(pf.work)} ms`, lvl(pf.work || 0, 10, 14)],
      [`ping ${this.ping} ms`, lvl(this.ping, 80, 150)],
      [`dem ${Math.round(this.interp * 1000)} ms`, lvl(this.interp * 1000, 90, 115)],
      [`${this.drawList.length} ca tren man / ${this.lb.n} trong phong`, T],
      [`${this.lb.h} nguoi choi · phong ${this.roomId}`, T],
      [`chat luong ${QUALITY.length - this.quality}/${QUALITY.length}`, lvl(QUALITY.length - this.quality, 3, 2, true)],
      ...(this.lastErr ? [[`⚠ ${this.lastErr}${this.errN ? ' (' + this.errN + ' loi)' : ''}`, R]] : []),
      ['F de an', T],
    ], y0);
    line([
      [`net ${f1(P.net)}`, lvl(P.net || 0, 1, 2.5)],
      [`update ${f1(P.upd)}`, lvl(P.upd || 0, 2, 4)],
      [`nen ${f1(P.bg)}`, lvl(P.bg || 0, 1.5, 3)],
      [`moi ${f1(P.items)} (${this.items.length})`, lvl(P.items || 0, 2.5, 5)],
      [`khac ${f1(P.misc)}`, lvl(P.misc || 0, 1, 2)],
      [`ca ${f1(P.fish)} (${this._nDetail || 0} chi tiet)`, lvl(P.fish || 0, 4, 8)],
      [`hieu ung ${f1(P.fx)} (${this.particles.length} hat)`, lvl(P.fx || 0, 2, 4)],
      [`chu ${f1(P.ui)}`, lvl(P.ui || 0, 1.5, 3)],
      [`HUD ${f1(P.hud)} ms`, lvl(P.hud || 0, 1.5, 3)],
    ], y0 + 17);
    line([   // the worst frame of the last 2 s: one bad frame is allowed ~3x the average budget of each part
      [`frame te nhat 2s: ${f0(K.gap)} ms`, lvl(K.gap || 0, 25, 40)],
      [`work ${f0(K.work)}`, lvl(K.work || 0, 16, 30)],
      [`net ${f0(K.net)}`, lvl(K.net || 0, 3, 8)],
      [`update ${f0(K.upd)}`, lvl(K.upd || 0, 6, 12)],
      [`moi ${f0(K.items)}`, lvl(K.items || 0, 8, 15)],
      [`ca ${f0(K.fish)}`, lvl(K.fish || 0, 12, 24)],
      [`hieu ung ${f0(K.fx)}`, lvl(K.fx || 0, 6, 12)],
      [`chu ${f0(K.ui)}`, lvl(K.ui || 0, 5, 9)],
      [`HUD ${f0(K.hud)} ms`, lvl(K.hud || 0, 5, 9)],
    ], y0 + 34);
  }
  drawBanner(ctx) {
    const W = this.w, H = this.h;
    if (this.banner && this.state === 'playing') {
      const b = this.banner, a = clamp(b.t / 0.5, 0, 1) * clamp((2.6 - b.t) / 0.2, 0, 1);
      ctx.globalAlpha = a; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const s = (b.big ? 1.35 : 1) * (1 + Math.max(0, (b.t - 2.3)) * (b.big ? 2.2 : 1.2));
      ctx.font = `900 ${Math.round(Math.min(54, W / 10) * s)}px "Segoe UI",sans-serif`;
      ctx.lineWidth = b.big ? 9 : 6; ctx.strokeStyle = b.big ? `hsla(${b.hue},100%,20%,0.9)` : 'rgba(0,10,25,0.8)';
      ctx.strokeText(b.text, W / 2, H * 0.24); ctx.fillStyle = `hsl(${b.hue},100%,70%)`; ctx.fillText(b.text, W / 2, H * 0.24);
      ctx.font = `700 ${Math.min(20, W / 26)}px "Segoe UI",sans-serif`; ctx.lineWidth = 4;
      ctx.strokeText(b.sub, W / 2, H * 0.24 + 42); ctx.fillStyle = '#e8f7ff'; ctx.fillText(b.sub, W / 2, H * 0.24 + 42);
      ctx.globalAlpha = 1;
    }
  }
  // height of the band the thumb sticks use at the bottom (CSS px); CSS gets it as --stickZone
  stickZone() {
    const r = this.input.stickR, z = Math.round(r * 0.45 + 20 + 3.63 * r + 10);   // up to the top of the FIRE button
    if (z !== this._stickZone) { this._stickZone = z; document.body.style.setProperty('--stickZone', z + 'px'); }
    return z;
  }
  // touch controls: MOVE stick (left), BOOST button and FIRE button (right, FIRE only with a torpedo in tow)
  drawSticks(ctx, p) {
    this.stickZone();
    const inp = this.input, r = inp.stickR, W = this.w, H = this.h, pad = r * 0.45 + 20;
    const knob = (bx, by, x, y) => { const dx = x - bx, dy = y - by, d = Math.hypot(dx, dy), k = d > r ? r / d : 1; return [bx + dx * k, by + dy * k]; };
    const label = (t, x, y, col) => {
      ctx.font = `800 ${Math.round(r * 0.2)}px "Segoe UI",sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,10,25,.7)'; ctx.strokeText(t, x, y); ctx.fillStyle = col; ctx.fillText(t, x, y);
    };
    ctx.save();
    if (inp.oneHand) { this.drawOneHand(ctx, p, r, label); ctx.restore(); return; }
    // ---- left: move
    const j = inp.joy, lb = [pad + r, H - pad - r];   // fixed in the corner
    const lk = j.active ? knob(j.bx, j.by, j.x, j.y) : lb;
    ctx.globalAlpha = j.active ? 0.38 : 0.2; ctx.fillStyle = '#9fe6ff';
    ctx.beginPath(); ctx.arc(lb[0], lb[1], r, 0, TAU); ctx.fill();
    ctx.globalAlpha = j.active ? 0.6 : 0.35; ctx.strokeStyle = '#d8f6ff'; ctx.lineWidth = 2; ctx.stroke();
    ctx.globalAlpha = j.active ? 0.85 : 0.5; ctx.fillStyle = '#e9fbff';
    ctx.beginPath(); ctx.arc(lk[0], lk[1], r * 0.42, 0, TAU); ctx.fill();
    if (!j.active) { ctx.globalAlpha = 0.75; label('MOVE', lb[0], lb[1] + r + 14, '#cfefff'); }
    // ---- right: BOOST button (hold) with the boost reserve ring
    const btn = inp.buttons(), B = btn.boost, F = btn.fire;
    const boosting = p.dashing, can = p.canBoost(), held = inp.bt.id !== null;
    ctx.globalAlpha = p.tired ? (held ? 0.5 : 0.3) * (0.6 + 0.4 * Math.sin(this.time * 12)) : held ? 0.45 : 0.22;
    ctx.fillStyle = p.tired ? '#ff6a5a' : boosting ? '#ffc58a' : '#9fe6ff';
    ctx.beginPath(); ctx.arc(B.x, B.y, r, 0, TAU); ctx.fill();
    ctx.globalAlpha = held ? 0.7 : 0.4; ctx.strokeStyle = '#d8f6ff'; ctx.lineWidth = 2; ctx.stroke();
    ctx.globalAlpha = 0.9; ctx.lineWidth = Math.max(4, r * 0.09); ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,.15)'; ctx.beginPath(); ctx.arc(B.x, B.y, r + 6, 0, TAU); ctx.stroke();
    ctx.strokeStyle = p.tired ? '#ff5a4a' : !can ? '#6b7f8c' : boosting ? (p.fuel < 0.25 ? '#ff8a4a' : '#ffb36b') : '#7fe3ff';
    ctx.beginPath(); ctx.arc(B.x, B.y, r + 6, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(p.fuel, 0, 1)); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.font = `900 ${Math.round(r * 0.26)}px "Segoe UI",sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,10,25,.6)'; ctx.strokeText('BOOST', B.x, B.y);
    ctx.fillStyle = !can ? '#9fb0bb' : boosting ? '#ffd28a' : '#e9fbff'; ctx.fillText('BOOST', B.x, B.y);
    label(!can ? p.boostWhy() : 'hold', B.x, B.y + r + 16, '#cfefff');
    // ---- FIRE button: only while a torpedo is in tow (pops in)
    const now = performance.now();
    if (!F.show) this._fireAt = 0;
    else {
      if (!this._fireAt) this._fireAt = now;
      const k = clamp((now - this._fireAt) / 220, 0, 1), pop = k < 1 ? 0.6 + 0.55 * Math.sin(k * Math.PI * 0.75) : 1;
      const fr = F.r * pop, ft = inp.ft, aiming = inp.aim.active, on = ft.id !== null;
      const tv = p.towed ? p.towed.value : 0;
      if (on) {   // while held: the button's home ring, and the aim line out of it
        ctx.globalAlpha = 0.35; ctx.strokeStyle = '#ffb08a'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(F.x, F.y, F.r, 0, TAU); ctx.stroke();
      }
      if (aiming) {
        const a = inp.aim.angle; ctx.globalAlpha = 0.9; ctx.strokeStyle = '#ff7a4a'; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.setLineDash([8, 7]);
        ctx.beginPath(); ctx.moveTo(F.x, F.y); ctx.lineTo(F.x + Math.cos(a) * r * 2.4, F.y + Math.sin(a) * r * 2.4); ctx.stroke(); ctx.setLineDash([]);
      }
      const kx = on ? knob(F.x, F.y, ft.x, ft.y) : [F.x, F.y];
      ctx.globalAlpha = on ? 0.95 : 0.8 + 0.15 * Math.sin(now / 180);
      ctx.fillStyle = aiming ? '#ff5a2a' : '#ff7a3c';
      ctx.beginPath(); ctx.arc(kx[0], kx[1], fr, 0, TAU); ctx.fill();
      ctx.strokeStyle = '#ffe0c8'; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.globalAlpha = 1; ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `900 ${Math.round(fr * 0.36)}px "Segoe UI",sans-serif`; ctx.fillText('FIRE', kx[0], kx[1] - fr * 0.14);
      ctx.font = `800 ${Math.round(fr * 0.3)}px "Segoe UI",sans-serif`; ctx.fillText(`🚀${tv}`, kx[0], kx[1] + fr * 0.32);
      label(aiming ? 'release to fire' : on ? 'drag to aim' : 'tap · drag to aim', F.x - F.r - r * 0.95, F.y, aiming ? '#ffcfb8' : '#ffe0c8');   // to its left
    }
    ctx.restore();
  }
  // one-hand stick: appears where the thumb lands; outer ring = boost (drag past it), with the boost reserve around it
  drawOneHand(ctx, p, r, label) {
    const inp = this.input, j = inp.joy, W = this.w, H = this.h;
    const R2 = r * ONE_HAND_BOOST, bx = j.active ? j.bx : W / 2, home = H - R2 - 58, by = j.active ? j.by : home;   // idle: in the stick band, above the sound button
    const say = (t, x, y, col) => {
      ctx.font = `800 ${Math.round(clamp(r * 0.27, 13, 17))}px "Segoe UI",sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,10,25,.75)'; ctx.strokeText(t, x, y); ctx.fillStyle = col; ctx.fillText(t, x, y);
    };
    const boosting = p.dashing, can = p.canBoost(), push = inp.dashTouch;
    // boost ring (dashed) with the reserve arc
    ctx.globalAlpha = j.active ? 0.55 : 0.25; ctx.strokeStyle = push ? '#ffb36b' : '#d8f6ff'; ctx.lineWidth = 2; ctx.setLineDash([6, 6]);
    ctx.beginPath(); ctx.arc(bx, by, R2, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
    ctx.globalAlpha = j.active ? 0.9 : 0.45; ctx.lineWidth = Math.max(4, r * 0.08); ctx.lineCap = 'round';
    ctx.strokeStyle = p.tired ? '#ff5a4a' : !can ? '#6b7f8c' : boosting ? '#ffb36b' : '#7fe3ff';
    ctx.beginPath(); ctx.arc(bx, by, R2 + 5, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(p.fuel, 0, 1)); ctx.stroke();
    // stick
    ctx.globalAlpha = j.active ? 0.38 : 0.16; ctx.fillStyle = push ? '#ffc58a' : '#9fe6ff';
    ctx.beginPath(); ctx.arc(bx, by, r, 0, TAU); ctx.fill();
    const dx = j.x - bx, dy = j.y - by, d = Math.hypot(dx, dy), k = d > R2 ? R2 / d : 1;
    const lk = j.active ? [bx + dx * k, by + dy * k] : [bx, by];
    ctx.globalAlpha = j.active ? 0.85 : 0.4; ctx.fillStyle = push ? '#ffd28a' : '#e9fbff';
    ctx.beginPath(); ctx.arc(lk[0], lk[1], r * 0.42, 0, TAU); ctx.fill();
    ctx.globalAlpha = 0.8;
    void label;
    const top = home - R2 - 18;   // one line of text above the idle stick (the bars sit above this band)
    if (p.towed) say(`🚀${p.towed.value} auto-fire · swim at a fish`, W / 2, top, '#ffd0b0');
    else if (!j.active) say('drag anywhere to swim · past the ring = boost', bx, top, '#cfefff');
    if (j.active && push && !can) say(p.boostWhy(), bx, by - R2 - 18, '#ffcfb8');
    ctx.globalAlpha = 1;
  }
  // boost panel: whether you can boost, what it costs, and the current scale's progress (what boosting eats)
  drawStamina(ctx, p, x, y, w) {
    const h = 30, can = p.canBoost();
    this.panel(ctx, x, y, w, h);
    const col = !can ? '#ff7a6a' : p.dashing ? '#ffc27a' : '#6fd3ff';
    const dark = !can ? '#a63a2e' : p.dashing ? '#d66a1e' : '#1d7fc4';
    ctx.textBaseline = 'middle'; ctx.font = '800 11px "Segoe UI",sans-serif';
    ctx.textAlign = 'left'; ctx.fillStyle = col;
    ctx.fillText(!can ? `BOOST · ${p.massOK ? 'tired' : 'needs ' + BOOST_FLOOR + '+'}` : p.dashing ? 'BOOSTING' : 'BOOST', x + 10, y + 11);
    ctx.textAlign = 'right'; ctx.fillStyle = '#e8f7ff';
    ctx.fillText(`−${boostScaleRate(p.scales).toFixed(1)}/s`, x + w - 10, y + 11);
    this.bar(ctx, x + 10, y + 19, w - 20, 6, p.fuel, col, dark);   // stamina
  }
  drawBottomBar(ctx, p, touch) {
    const W = this.w, H = this.h;
    if (touch && Math.min(W, H) < 500) return this.drawPhoneBar(ctx, p);
    const bw = Math.min(460, W - (touch ? 24 : 400));
    const w = Math.max(260, bw), h = 96;
    // touch: top of the screen; on a phone held upright the top is crowded (minimap, leaderboard), so it sits above the sticks
    const portrait = touch && W < 600 && H > W;
    const x = (W - w) / 2, y = portrait ? H - this.stickZone() - h - 6 : touch ? 10 : H - h - 14;
    const tx = touch && W < 700 ? x : x;
    this.panel(ctx, tx, y, w, h);
    const L = p.level, tierCol = `hsl(${levelHue(L)},90%,70%)`;
    ctx.textBaseline = 'middle';
    // level (unlimited) + scales
    ctx.textAlign = 'left'; ctx.font = '800 13px "Segoe UI",sans-serif'; ctx.fillStyle = tierCol;
    ctx.fillText(`LEVEL ${L} · ${STYLES[p.style].toUpperCase()}`, tx + 14, y + 16);
    ctx.textAlign = 'right'; ctx.font = '900 20px "Segoe UI",sans-serif'; ctx.fillStyle = '#fff';
    ctx.fillText(`${p.scales}`, tx + w - 62, y + 17);
    ctx.font = '700 11px "Segoe UI",sans-serif'; ctx.fillStyle = '#9fc3d6'; ctx.fillText('SCALES', tx + w - 12, y + 18);
    // progress to next scale
    const bx = tx + 14, bwid = w - 28;
    this.bar(ctx, bx, y + 30, bwid, 10, p.progress / scaleCost(p.scales), '#5cffb0', '#1fae74');
    // progress to the next level
    ctx.textAlign = 'left'; ctx.font = '600 11px "Segoe UI",sans-serif'; ctx.fillStyle = '#9fc3d6';
    ctx.fillText(`Level ${L + 1} at ${levelMin(L + 1)} scales`, bx, y + 52);
    this.bar(ctx, bx + bwid * 0.55, y + 48, bwid * 0.45, 7, (p.scales - levelMin(L)) / (levelMin(L + 1) - levelMin(L)), tierCol, tierCol);
    // boost reserve: boosting burns your own scales
    // boost: no time limit, it slowly eats plankton (bar = reserve before you hit the minimum size)
    const can = p.canBoost(), burn = boostScaleRate(p.scales).toFixed(1);   // scales per second
    ctx.fillStyle = can ? (p.dashing ? '#ffb36b' : '#9fc3d6') : '#ff8a7a';
    ctx.fillText(!can ? `BOOST · ${p.boostWhy()}` : p.dashing ? `BOOSTING · −${burn} scales/s` : (touch ? `BOOST · −${burn}/s` : `BOOST: hold click · −${burn}/s`), bx, y + 72);
    const sw = bwid * 0.45;
    this.bar(ctx, bx, y + 80, sw, 8, p.fuel, p.dashing ? '#ffc27a' : can ? '#6fd3ff' : '#ff7a6a', p.dashing ? '#d66a1e' : can ? '#1d7fc4' : '#a63a2e');
    // torpedo indicator
    const ix = bx + bwid * 0.52, iw = bwid * 0.48;
    this.roundRect(ctx, ix, y + 64, iw, 26, 8);
    if (p.towed) {
      const pulse = 0.5 + Math.sin(this.time * 6) * 0.2;
      ctx.fillStyle = `rgba(255,120,60,${0.25 + pulse * 0.3})`; ctx.fill();
      ctx.strokeStyle = 'rgba(255,190,120,0.8)'; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = '800 12px "Segoe UI",sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(`🚀 TORPEDO ${p.towed.value} · ${touch ? 'FIRE' : 'RMB / SPACE'}`, ix + iw / 2, y + 77);
    } else {
      ctx.fillStyle = 'rgba(0,10,20,0.5)'; ctx.fill();
      ctx.strokeStyle = 'rgba(120,220,255,0.18)'; ctx.stroke();
      ctx.fillStyle = '#8fb3c6'; ctx.font = '600 11.5px "Segoe UI",sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(`No torpedo · tow one ≤ ${p.scales}`, ix + iw / 2, y + 77);
    }
  }
  // phone version of the bottom bar: one slim strip (level, scales, progress). Boost and torpedo show on their buttons.
  drawPhoneBar(ctx, p) {
    const W = this.w;
    // top-left, right under the minimap (78 px at 8,8), so the middle of the screen stays free for the game
    const w = Math.min(190, W * 0.45), h = 34, x = 8, y = 8 + 78 + 6;
    this.panel(ctx, x, y, w, h);
    const L = p.level;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left'; ctx.font = '800 11px "Segoe UI",sans-serif'; ctx.fillStyle = `hsl(${levelHue(L)},90%,70%)`;
    ctx.fillText(`LV ${L} · ${STYLES[p.style].toUpperCase()}`, x + 10, y + 12);
    ctx.textAlign = 'right'; ctx.font = '900 15px "Segoe UI",sans-serif'; ctx.fillStyle = '#fff';
    ctx.fillText(`${p.scales}`, x + w - 48, y + 12);
    ctx.font = '700 9px "Segoe UI",sans-serif'; ctx.fillStyle = '#9fc3d6'; ctx.fillText('SCALES', x + w - 10, y + 13);
    this.bar(ctx, x + 10, y + 23, w - 20, 6, p.progress / scaleCost(p.scales), '#5cffb0', '#1fae74');
  }
  bar(ctx, x, y, w, h, v, c1, c2) {
    this.roundRect(ctx, x, y, w, h, h / 2); ctx.fillStyle = 'rgba(0,10,20,0.6)'; ctx.fill();
    v = clamp(v, 0, 1);
    if (v > 0.01) {
      this.roundRect(ctx, x, y, Math.max(h, w * v), h, h / 2);
      const g = ctx.createLinearGradient(x, y, x, y + h); g.addColorStop(0, c1); g.addColorStop(1, c2);
      ctx.fillStyle = g; ctx.fill();
    }
  }

}

window.game = new Game();
