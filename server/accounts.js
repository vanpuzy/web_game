// Player accounts: stars ★, owned species, score history and social logins, kept by the server in SQLite
// (DATA_DIR/game.db, Node's built-in node:sqlite: one file, no database server to run or pay for).
// The client can never grant itself anything.
//
// A browser gets a secret token on its first visit (localStorage) and sends it back on every connect.
// Logging in with Facebook / TikTok (or a CrazyGames account, in the CrazyGames build) links that identity to the account,
// so it can be recovered on any device.
// Guest accounts are only written to the database once they earn or own something.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  STYLES, SPECIES_PRICE, FREE_SPECIES, COS, COS_SLOTS, FREE_COSMETICS, PREMIUM_PRICE, VIP_DAYS, STAR_PACKS,
  monthIndex, vipItemFor, seasonNumber, seasonEnds, seasonReward, SEASON_TIERS, SEASON_XP_PER_TIER, DAILY_REWARDS, dayIndex, DAY_TZ_H,
  playBonus, PLAY_BONUS_MIN_SECS,
} from '../public/shared.js';

const DATA_DIR = process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'game.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, stars INTEGER NOT NULL DEFAULT 0, earned INTEGER NOT NULL DEFAULT 0,
    owned TEXT NOT NULL, name TEXT, fb_id TEXT UNIQUE, tt_id TEXT UNIQUE, created INTEGER NOT NULL, seen INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS runs (
    rid TEXT PRIMARY KEY, account_id TEXT NOT NULL, at INTEGER NOT NULL, name TEXT, style INTEGER, peak INTEGER, kills INTEGER,
    secs INTEGER, stars INTEGER, how TEXT, by_name TEXT);
  CREATE INDEX IF NOT EXISTS runs_by_account ON runs (account_id, at DESC);
`);
// columns added after the first release
const cols = new Set(db.prepare('PRAGMA table_info(accounts)').all().map(c => c.name));
if (!cols.has('extra')) db.exec('ALTER TABLE accounts ADD COLUMN extra TEXT');   // JSON: cosmetics, loadout, VIP, season pass...
if (!cols.has('cg_id')) db.exec('ALTER TABLE accounts ADD COLUMN cg_id TEXT');    // CrazyGames user id (server/crazygames.js)
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS accounts_cg ON accounts (cg_id)');
db.exec(`CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL, pack TEXT NOT NULL, usd_cents INTEGER NOT NULL, stars INTEGER NOT NULL,
  status TEXT NOT NULL, provider TEXT NOT NULL, ref TEXT, created INTEGER NOT NULL, paid INTEGER)`);
const RUNS_KEPT = 50;      // per account

const q = {
  byToken: db.prepare('SELECT * FROM accounts WHERE token = ?'),
  byId: db.prepare('SELECT * FROM accounts WHERE id = ?'),
  byFb: db.prepare('SELECT * FROM accounts WHERE fb_id = ?'),
  byTt: db.prepare('SELECT * FROM accounts WHERE tt_id = ?'),
  byCg: db.prepare('SELECT * FROM accounts WHERE cg_id = ?'),
  upsert: db.prepare(`INSERT INTO accounts (id, token, stars, earned, owned, name, fb_id, tt_id, cg_id, created, seen, extra)
    VALUES (:id, :token, :stars, :earned, :owned, :name, :fb, :tt, :cg, :created, :seen, :extra)
    ON CONFLICT(id) DO UPDATE SET token = :token, stars = :stars, earned = :earned, owned = :owned, name = :name,
      fb_id = :fb, tt_id = :tt, cg_id = :cg, seen = :seen, extra = :extra`),
  addOrder: db.prepare('INSERT INTO orders (id, account_id, pack, usd_cents, stars, status, provider, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
  order: db.prepare('SELECT * FROM orders WHERE id = ?'),
  payOrder: db.prepare("UPDATE orders SET status = 'paid', paid = ?, ref = ? WHERE id = ? AND status = 'pending'"),
  setOrderRef: db.prepare('UPDATE orders SET ref = ? WHERE id = ?'),
  del: db.prepare('DELETE FROM accounts WHERE id = ?'),
  moveRuns: db.prepare('UPDATE runs SET account_id = ? WHERE account_id = ?'),
  addRun: db.prepare(`INSERT INTO runs (rid, account_id, at, name, style, peak, kills, secs, stars, how, by_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  trimRuns: db.prepare(`DELETE FROM runs WHERE account_id = ? AND rid NOT IN
    (SELECT rid FROM runs WHERE account_id = ? ORDER BY at DESC LIMIT ${RUNS_KEPT})`),
  recent: db.prepare('SELECT rid, at, style, peak, kills, secs, stars, how, by_name FROM runs WHERE account_id = ? ORDER BY at DESC LIMIT 10'),
  best: db.prepare('SELECT rid, at, style, peak, kills, secs, stars FROM runs WHERE account_id = ? ORDER BY peak DESC, kills DESC LIMIT 1'),
  stats: db.prepare('SELECT COUNT(*) AS games, COALESCE(SUM(kills), 0) AS kills FROM runs WHERE account_id = ?'),
  run: db.prepare('SELECT r.*, a.name AS acct_name FROM runs r LEFT JOIN accounts a ON a.id = r.account_id WHERE r.rid = ?'),
  count: db.prepare('SELECT COUNT(*) AS n FROM accounts'),
};

const cache = new Map();   // token -> account (accounts seen since the server started)
const newId = () => crypto.randomBytes(5).toString('hex').toUpperCase();          // public, shown to the player (for support)
const newToken = () => crypto.randomBytes(24).toString('base64url');              // secret, kept in the browser

function fromRow(r) {
  if (!r) return null;
  const cached = cache.get(r.token); if (cached) return cached;
  const a = { id: r.id, token: r.token, stars: r.stars, earned: r.earned, owned: new Set(JSON.parse(r.owned)), name: r.name || '',
    fb: r.fb_id || null, tt: r.tt_id || null, cg: r.cg_id || null, created: r.created, seen: r.seen, saved: true };
  readExtra(a, r.extra);
  cache.set(a.token, a);
  return a;
}
// cosmetics, loadout, VIP, season pass, starter pack: one JSON column
function readExtra(a, json) {
  let x = {}; try { x = json ? JSON.parse(json) : {}; } catch { x = {}; }
  a.cos = new Set([...FREE_COSMETICS, ...(x.cos || [])].filter(id => COS[id]));
  a.load = {}; for (const k of COS_SLOTS) if (x.load && COS[x.load[k]] && a.cos.has(x.load[k])) a.load[k] = x.load[k];
  a.noAds = !!x.noAds; a.vipUntil = x.vipUntil || 0; a.vipClaimed = x.vipClaimed || 0; a.starter = !!x.starter;
  a.season = x.season && x.season.m ? x.season : null;
  a.daily = x.daily && Number.isInteger(x.daily.d) ? x.daily : { d: -1, n: 0 };   // last check-in day + streak length
  a.plays = x.plays && Number.isInteger(x.plays.d) ? x.plays : null;               // games counted today, for playBonus
}
const writeExtra = a => JSON.stringify({ cos: [...a.cos].filter(id => !FREE_COSMETICS.includes(id)), load: a.load, noAds: a.noAds,
  vipUntil: a.vipUntil, vipClaimed: a.vipClaimed, starter: a.starter, season: a.season, daily: a.daily, plays: a.plays });
function worthSaving(a) { return a.saved || a.stars > 0 || a.earned > 0 || a.owned.size > FREE_SPECIES.length || a.fb || a.tt || a.cg || a.cos.size > FREE_COSMETICS.length; }
function save(a) {
  if (!worthSaving(a)) return;
  q.upsert.run({ id: a.id, token: a.token, stars: a.stars, earned: a.earned, owned: JSON.stringify([...a.owned]), name: a.name || null,
    fb: a.fb, tt: a.tt, cg: a.cg || null, created: a.created, seen: a.seen, extra: writeExtra(a) });
  a.saved = true;
}
export function flush() { /* every change is written right away; kept for callers */ }

// one-time import of the old JSON store (server versions before SQLite)
(function migrate() {
  const old = path.join(DATA_DIR, 'accounts.json');
  if (!fs.existsSync(old) || q.count.get().n > 0) return;
  try {
    const list = JSON.parse(fs.readFileSync(old, 'utf8'));
    for (const a of list) { const b = { ...a, owned: new Set(a.owned), name: '', fb: null, tt: null, cg: null, saved: true }; readExtra(b, null); save(b); }
    fs.renameSync(old, old + '.imported');
    console.log(`accounts: imported ${list.length} from accounts.json`);
  } catch (e) { console.error('accounts: import failed', e.message); }
})();
console.log(`accounts: ${q.count.get().n} in ${path.join(DATA_DIR, 'game.db')}`);

// the account for this token, or a fresh guest (with the free starters)
export function getOrCreate(token) {
  if (typeof token === 'string' && token.length < 100) {
    const a = cache.get(token) || fromRow(q.byToken.get(token));
    if (a) { a.seen = Date.now(); return a; }
  }
  const a = { id: newId(), token: newToken(), stars: 0, earned: 0, owned: new Set(FREE_SPECIES), name: '', fb: null, tt: null, cg: null,
    created: Date.now(), seen: Date.now(), saved: false };
  readExtra(a, null);
  while (q.byId.get(a.id)) a.id = newId();
  cache.set(a.token, a);
  return a;
}
// The cache used to keep every account seen since the server started, guests included (every new visitor),
// so memory grew for as long as the server ran. Drop accounts no socket uses that weren't seen for a while:
// saved ones are already in the database (every change is written right away), unsaved guests own nothing.
const CACHE_IDLE_MS = 30 * 60 * 1000;
export function pruneCache(inUse) {
  const old = Date.now() - CACHE_IDLE_MS; let n = 0;
  for (const [token, a] of cache) if (!inUse.has(a) && a.seen < old) { cache.delete(token); n++; }
  return n;
}
export const cacheSize = () => cache.size;
export function findById(id) {
  id = String(id || '').toUpperCase();
  for (const a of cache.values()) if (a.id === id) return a;
  return fromRow(q.byId.get(id));
}
export function owns(a, style) { return FREE_SPECIES.includes(style) || !!(a && a.owned.has(style)); }
export function profile(a) {
  const best = a.saved ? q.best.get(a.id) : null, st = a.saved ? q.stats.get(a.id) : { games: 0, kills: 0 };
  return {
    t: 'profile', id: a.id, token: a.token, stars: a.stars, owned: [...a.owned], name: a.name,
    links: { facebook: !!a.fb, tiktok: !!a.tt, crazygames: !!a.cg },
    best: best ? { rid: best.rid, peak: best.peak, kills: best.kills, secs: best.secs, at: best.at } : null,
    games: st.games, kills: st.kills,
    runs: a.saved ? q.recent.all(a.id).map(r => ({ rid: r.rid, at: r.at, style: r.style, peak: r.peak, kills: r.kills, secs: r.secs, stars: r.stars, how: r.how, by: r.by_name })) : [],
    cos: [...a.cos], load: a.load, noAds: a.noAds || vipActive(a), vipUntil: a.vipUntil, vipGift: vipGift(a), starter: a.starter,
    season: seasonState(a), daily: dailyState(a), now: Date.now(),
  };
}

export function addStars(a, n) {
  n = Math.floor(n);
  if (!a || !(n > 0)) return 0;
  a.stars += n; a.earned += n; save(a);
  return n;
}
// one finished life: kept in the score history (and shareable by its rid)
export function recordRun(a, r) {
  if (!a) return null;
  if (!a.saved && !(r.peak > 3)) return null;            // don't create a database row for a 3-second guest
  save(Object.assign(a, { saved: true }));
  const rid = crypto.randomBytes(6).toString('base64url');
  q.addRun.run(rid, a.id, Date.now(), r.name || a.name || '', r.style | 0, r.peak | 0, r.kills | 0, Math.round(r.secs || 0), r.stars | 0, r.how || '', r.by || '');
  q.trimRuns.run(a.id, a.id);
  return rid;
}
export function getRun(rid) {
  if (typeof rid !== 'string' || rid.length > 20) return null;
  return q.run.get(rid) || null;
}
// spend stars on a species; returns an error code or null
export function buy(a, style) {
  if (!a) return 'no-account';
  if (!Number.isInteger(style) || style < 0 || style >= STYLES.length) return 'bad-species';
  if (a.owned.has(style)) return 'owned';
  const price = SPECIES_PRICE[style];
  if (a.stars < price) return 'not-enough-stars';
  a.stars -= price; a.owned.add(style); save(a);
  return null;
}
// for the admin endpoint / a payment webhook later: give stars and/or a species without charging stars
export function grant(a, { stars = 0, style } = {}) {
  if (!a) return 'no-account';
  if (stars) { a.stars = Math.max(0, a.stars + Math.floor(stars)); if (stars > 0) a.earned += Math.floor(stars); }
  if (style !== undefined) {
    if (!Number.isInteger(style) || style < 0 || style >= STYLES.length) return 'bad-species';
    a.owned.add(style);
  }
  a.saved = true; save(a);
  return null;
}
export function setName(a, name) { if (a && name && name !== a.name) { a.name = name; if (a.saved) save(a); } }

// Social login: link provider identity `ext` to the guest account `a`, or, if that identity already has an
// account, merge the guest's progress into it and return that one (the browser then switches to its token).
export function linkIdentity(a, provider, ext, displayName) {
  const col = provider === 'facebook' ? 'fb' : provider === 'crazygames' ? 'cg' : 'tt';
  const byExt = provider === 'facebook' ? q.byFb : provider === 'crazygames' ? q.byCg : q.byTt;
  const owner = [...cache.values()].find(x => x[col] === ext) || fromRow(byExt.get(ext));
  if (owner && owner !== a) {
    if (a) {
      owner.stars += a.stars; owner.earned += a.earned;
      for (const s of a.owned) owner.owned.add(s);
      for (const c of a.cos) owner.cos.add(c);
      owner.noAds = owner.noAds || a.noAds; owner.starter = owner.starter || a.starter;
      owner.vipUntil = Math.max(owner.vipUntil, a.vipUntil);
      if (a.daily && a.daily.d > owner.daily.d) owner.daily = a.daily;
      if (a.plays && (!owner.plays || a.plays.d > owner.plays.d || (a.plays.d === owner.plays.d && a.plays.n > owner.plays.n))) owner.plays = a.plays;
      if (a.season && (!owner.season || owner.season.m < a.season.m)) owner.season = a.season;
      else if (a.season && owner.season.m === a.season.m) { owner.season.xp += a.season.xp; owner.season.prem = owner.season.prem || a.season.prem; }
      if (a.saved) { q.moveRuns.run(owner.id, a.id); q.del.run(a.id); }
      cache.delete(a.token);
      a.stars = 0; a.earned = 0; a.saved = false;
      a.merged = owner;                                  // sockets still holding the guest object follow it
    }
    if (!owner.name && displayName) owner.name = displayName;
    owner.seen = Date.now(); save(owner);
    return owner;
  }
  a[col] = ext;
  if (!a.name && displayName) a.name = displayName;
  a.saved = true; save(a);
  return a;
}

/* ---------------- daily check-in: ★ every day, more for a longer streak (DAILY_REWARDS, 7-day loop) ---------------- */
export function dailyState(a) {
  const today = dayIndex(), d = a.daily || { d: -1, n: 0 };
  const done = d.d === today, alive = done || d.d === today - 1;       // streak still going?
  const streak = alive ? d.n : 0;
  const slot = done ? (streak - 1) % DAILY_REWARDS.length : streak % DAILY_REWARDS.length;   // 0..6: today's day in the loop
  return { done, streak, slot, rewards: DAILY_REWARDS, next: (today + 1) * 86400000 - DAY_TZ_H * 3600000 };   // when tomorrow's check-in opens
}
// returns { err } or { stars, slot }
export function claimDaily(a) {
  if (!a) return { err: 'no-account' };
  const st = dailyState(a); if (st.done) return { err: 'claimed' };
  const stars = DAILY_REWARDS[st.slot];
  a.daily = { d: dayIndex(), n: st.streak + 1 };
  a.stars += stars; a.earned += stars; a.saved = true; save(a);
  return { stars, slot: st.slot };
}

/* ---------------- store: cosmetics, VIP, season pass (all paid with ★) ---------------- */
export const vipActive = a => !!a && a.vipUntil > Date.now();
// this month's VIP item, if the account is VIP and hasn't taken it yet
function vipGift(a) {
  const m = monthIndex(), id = vipItemFor(m);
  return vipActive(a) && a.vipClaimed !== m && !a.cos.has(id) ? id : null;
}
function season(a) {
  const m = monthIndex();
  if (!a.season || a.season.m !== m) a.season = { m, xp: 0, prem: false, cf: [], cp: [] };
  return a.season;
}
function seasonState(a) {
  const s = season(a), tier = Math.min(SEASON_TIERS, Math.floor(s.xp / SEASON_XP_PER_TIER));
  return { m: s.m, n: seasonNumber(s.m), ends: seasonEnds(s.m), xp: s.xp, tier, prem: s.prem, cf: s.cf, cp: s.cp };
}
// ★ for one finished life: VIP adds 50%; season XP counts the ★ before the bonuses.
// play: the games-today bonus (playBonus), for a life of PLAY_BONUS_MIN_SECS s or more; game: that life's number today
export function rewardRun(a, base, vipBonus, secs = 0) {
  if (!a || !(base > 0)) return { stars: 0, bonus: 0, play: 0, game: 0 };
  const bonus = vipActive(a) ? Math.floor(base * vipBonus) : 0;
  let play = 0, game = 0;
  if (secs >= PLAY_BONUS_MIN_SECS) {
    const today = dayIndex();
    if (!a.plays || a.plays.d !== today) a.plays = { d: today, n: 0 };
    game = ++a.plays.n; play = playBonus(game);
  }
  season(a).xp += base;
  a.stars += base + bonus + play; a.earned += base + bonus + play; save(a);
  return { stars: base + bonus + play, bonus, play, game };
}
// buy with ★: 'cos:<id>' | 'noAds' | 'vip' | 'pass'. Returns an error code or null.
export function storeBuy(a, item) {
  if (!a) return 'no-account';
  item = String(item || '');
  let price, apply;
  if (item.startsWith('cos:')) {
    const c = COS[item.slice(4)];
    if (!c || c.src || !(c.price > 0)) return 'not-for-sale';
    if (a.cos.has(c.id)) return 'owned';
    price = c.price; apply = () => a.cos.add(c.id);
  } else if (item === 'noAds') {
    if (a.noAds) return 'owned';
    price = PREMIUM_PRICE.noAds; apply = () => { a.noAds = true; };
  } else if (item === 'vip') {
    price = PREMIUM_PRICE.vip; apply = () => { a.vipUntil = Math.max(Date.now(), a.vipUntil) + VIP_DAYS * 86400000; };
  } else if (item === 'pass') {
    if (season(a).prem) return 'owned';
    price = PREMIUM_PRICE.pass; apply = () => { season(a).prem = true; };
  } else return 'not-for-sale';
  if (a.stars < price) return 'not-enough-stars';
  a.stars -= price; apply(); a.saved = true; save(a);
  return null;
}
export function equip(a, slot, id) {
  if (!a || !COS_SLOTS.includes(slot)) return 'bad-slot';
  if (!id) { delete a.load[slot]; save(a); return null; }
  const c = COS[id];
  if (!c || c.slot !== slot) return 'bad-item';
  if (!a.cos.has(id)) return 'not-owned';
  a.load[slot] = id; save(a);
  return null;
}
export function claimVip(a) {
  const id = a && vipGift(a); if (!id) return 'nothing';
  a.cos.add(id); a.vipClaimed = monthIndex(); save(a);
  return null;
}
// claim one season tier on the free or premium track
export function claimPass(a, tier, premium) {
  if (!a) return 'no-account';
  const s = season(a); tier = Math.floor(Number(tier));
  if (!(tier >= 1 && tier <= SEASON_TIERS)) return 'bad-tier';
  if (Math.floor(s.xp / SEASON_XP_PER_TIER) < tier) return 'locked';
  if (premium && !s.prem) return 'need-pass';
  const list = premium ? s.cp : s.cf;
  if (list.includes(tier)) return 'claimed';
  const r = seasonReward(s.m, tier, premium); if (!r) return 'nothing';
  if (r.stars) { a.stars += r.stars; a.earned += r.stars; }
  if (r.cos) a.cos.add(r.cos);
  list.push(tier); a.saved = true; save(a);
  return null;
}
// the parts of an account a room needs: its equipped cosmetics (only what it owns)
export function loadout(a) {
  const l = {}; if (!a) return l;
  for (const k of COS_SLOTS) if (a.load[k] && a.cos.has(a.load[k])) l[k] = a.load[k];
  return l;
}
export const ownsEmote = (a, i) => !!a && a.cos.has('emote_' + i);

/* ---------------- orders: real money -> ★ (see payments.js) ---------------- */
export function createOrder(a, packId, provider) {
  const pack = STAR_PACKS.find(p => p.id === packId);
  if (!a || !pack) return { err: 'bad-pack' };
  if (pack.once && a.starter) return { err: 'once' };
  a.saved = true; save(a);
  const id = 'o_' + crypto.randomBytes(9).toString('base64url');
  q.addOrder.run(id, a.id, pack.id, Math.round(pack.usd * 100), pack.stars, 'pending', provider, Date.now());
  return { id, pack };
}
export const getOrder = id => (typeof id === 'string' && id.length < 40 ? q.order.get(id) || null : null);
export const setOrderRef = (id, ref) => q.setOrderRef.run(String(ref), id);
// mark an order paid and give its contents; safe to call twice (only the first call gives anything)
export function fulfilOrder(id, ref) {
  const o = getOrder(id); if (!o) return null;
  if (q.payOrder.run(Date.now(), String(ref || ''), id).changes !== 1) return null;   // already paid
  const a = findById(o.account_id); if (!a) return null;
  const pack = STAR_PACKS.find(p => p.id === o.pack) || { stars: o.stars };
  a.stars += o.stars; a.earned += o.stars;
  if (pack.once) a.starter = true;
  if (pack.vipDays) a.vipUntil = Math.max(Date.now(), a.vipUntil) + pack.vipDays * 86400000;
  if (pack.cos) a.cos.add(pack.cos);
  a.saved = true; save(a);
  return a;
}
