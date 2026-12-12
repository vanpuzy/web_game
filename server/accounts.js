// Player accounts: stars ★, owned species, score history and social logins, kept by the server in SQLite
// (DATA_DIR/game.db, Node's built-in node:sqlite: one file, no database server to run or pay for).
// The client can never grant itself anything.
//
// A browser gets a secret token on its first visit (localStorage) and sends it back on every connect.
// Logging in with Facebook / TikTok links that identity to the account, so it can be recovered on any device.
// Guest accounts are only written to the database once they earn or own something.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { STYLES, SPECIES_PRICE, FREE_SPECIES } from '../public/shared.js';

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
const RUNS_KEPT = 50;      // per account

const q = {
  byToken: db.prepare('SELECT * FROM accounts WHERE token = ?'),
  byId: db.prepare('SELECT * FROM accounts WHERE id = ?'),
  byFb: db.prepare('SELECT * FROM accounts WHERE fb_id = ?'),
  byTt: db.prepare('SELECT * FROM accounts WHERE tt_id = ?'),
  upsert: db.prepare(`INSERT INTO accounts (id, token, stars, earned, owned, name, fb_id, tt_id, created, seen)
    VALUES (:id, :token, :stars, :earned, :owned, :name, :fb, :tt, :created, :seen)
    ON CONFLICT(id) DO UPDATE SET token = :token, stars = :stars, earned = :earned, owned = :owned, name = :name,
      fb_id = :fb, tt_id = :tt, seen = :seen`),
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
    fb: r.fb_id || null, tt: r.tt_id || null, created: r.created, seen: r.seen, saved: true };
  cache.set(a.token, a);
  return a;
}
function worthSaving(a) { return a.saved || a.stars > 0 || a.earned > 0 || a.owned.size > FREE_SPECIES.length || a.fb || a.tt; }
function save(a) {
  if (!worthSaving(a)) return;
  q.upsert.run({ id: a.id, token: a.token, stars: a.stars, earned: a.earned, owned: JSON.stringify([...a.owned]), name: a.name || null,
    fb: a.fb, tt: a.tt, created: a.created, seen: a.seen });
  a.saved = true;
}
export function flush() { /* every change is written right away; kept for callers */ }

// one-time import of the old JSON store (server versions before SQLite)
(function migrate() {
  const old = path.join(DATA_DIR, 'accounts.json');
  if (!fs.existsSync(old) || q.count.get().n > 0) return;
  try {
    const list = JSON.parse(fs.readFileSync(old, 'utf8'));
    for (const a of list) save({ ...a, owned: new Set(a.owned), name: '', fb: null, tt: null, saved: true });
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
  const a = { id: newId(), token: newToken(), stars: 0, earned: 0, owned: new Set(FREE_SPECIES), name: '', fb: null, tt: null,
    created: Date.now(), seen: Date.now(), saved: false };
  while (q.byId.get(a.id)) a.id = newId();
  cache.set(a.token, a);
  return a;
}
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
    links: { facebook: !!a.fb, tiktok: !!a.tt },
    best: best ? { rid: best.rid, peak: best.peak, kills: best.kills, secs: best.secs, at: best.at } : null,
    games: st.games, kills: st.kills,
    runs: a.saved ? q.recent.all(a.id).map(r => ({ rid: r.rid, at: r.at, style: r.style, peak: r.peak, kills: r.kills, secs: r.secs, stars: r.stars, how: r.how, by: r.by_name })) : [],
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
  const col = provider === 'facebook' ? 'fb' : 'tt';
  const owner = [...cache.values()].find(x => x[col] === ext) || fromRow((provider === 'facebook' ? q.byFb : q.byTt).get(ext));
  if (owner && owner !== a) {
    if (a) {
      owner.stars += a.stars; owner.earned += a.earned;
      for (const s of a.owned) owner.owned.add(s);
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
