// Jabfish.io game server: serves the client (public/) and routes players to game rooms.
// Every room runs in its own worker thread (server/room.js), so a machine with N cores can run ~N busy rooms;
// this main thread only owns the HTTP / WebSocket sockets and forwards bytes.
//   npm install && npm start          ->  http://localhost:3000
// Env: PORT (default 3000), MAX_PLAYERS_PER_ROOM (default 150), MAX_ROOMS (default: CPU cores), LOG_EVERY (seconds, default 30),
//      DATA_DIR (game.db, default ./data), ADMIN_TOKEN (enables POST /admin/grant; unset = disabled),
//      PUBLIC_URL + FACEBOOK_APP_ID/SECRET and/or TIKTOK_CLIENT_KEY/SECRET (social login, see server/social.js),
//      ADSENSE_CLIENT / ADS_TEST (web ads, see public/ads.js), CRAZYGAMES_GAME_ID (CrazyGames accounts, see server/crazygames.js)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { STYLES, SPECIES_PRICE, starsForRun, sanitizeName, VIP_STAR_BONUS } from '../public/shared.js';
import * as accounts from './accounts.js';
import * as metrics from './metrics.js';
import * as social from './social.js';
import * as payments from './payments.js';
import * as geo from './geo.js';
import * as crazy from './crazygames.js';

const PORT = +process.env.PORT || 3000;
const DEV_STARS = +process.env.DEV_STARS || 0;      // testing only: every account gets topped up to this many ★
if (DEV_STARS) console.warn(`DEV_STARS=${DEV_STARS}: every player gets free stars. Remove it before going public!`);
const MAX_PLAYERS_PER_ROOM = +process.env.MAX_PLAYERS_PER_ROOM || 150;   // connected clients per room (fish cap stays MAX_FISH)
const CORES = (os.availableParallelism ? os.availableParallelism() : os.cpus().length) || 1;
const MAX_ROOMS = +process.env.MAX_ROOMS || CORES;                       // one busy room needs about one core
const LOG_EVERY = +process.env.LOG_EVERY || 30;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const MSG_BURST = 400, MSG_RATE = 60, MSG_KICK = 600;                     // flood protection (see ws 'message')
const HEARTBEAT_MS = 15000;                                               // dead sockets are cut after 15-30 s of silence
const SLOW_BYTES = 512 * 1024;                                            // a socket with this much unsent data skips snapshots
// Web ads (Google H5 Games Ads, see public/ads.js). ADSENSE_CLIENT=ca-pub-… turns them on; ADS_TEST=1 asks Google for test
// ads; ADS_TEST=fake shows a local stand-in "ad" with no Google account (for trying the flow). Unset: no ads anywhere.
const ADSENSE_CLIENT = /^ca-pub-\d{10,20}$/.test(process.env.ADSENSE_CLIENT || '') ? process.env.ADSENSE_CLIENT : '';
const ADS_TEST = process.env.ADS_TEST === 'fake' ? 'fake' : process.env.ADS_TEST === '1';
const ADS = ADSENSE_CLIENT || ADS_TEST === 'fake' ? { client: ADSENSE_CLIENT, test: ADS_TEST } : null;
if (process.env.ADSENSE_CLIENT && !ADSENSE_CLIENT) console.warn('ADSENSE_CLIENT should look like ca-pub-1234567890123456: ads are off');
const AD_DOUBLE_MS = 10 * 60 * 1000, AD_DOUBLES_PER_DAY = 30;            // rewarded ad: double the last life's ★ within 10 min
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, '..', 'public');

/* ---------------- static files ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, cores: CORES, rooms: rooms.map(r => ({ id: r.id, clients: r.clients.size, players: r.stats.players || 0, fish: r.stats.fish || 0, sim: r.stats.sim, send: r.stats.send })) }));
    return;
  }
  if (url.pathname === '/api/geo') {     // picks the guide language: Vietnamese for players in Viet Nam (see geo.js)
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify({ vn: geo.isVN(geo.clientIp(req)) }));
    return;
  }
  if (url.pathname === '/favicon.ico') { res.writeHead(204); res.end(); return; }
  if (url.pathname === '/ads.txt') {     // AdSense checks this file to confirm the site is yours
    if (!ADSENSE_CLIENT) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': 'text/plain' }); res.end(`google.com, ${ADSENSE_CLIENT.replace('ca-', '')}, DIRECT, f08c47fec0942fa0\n`); return;
  }
  if (url.pathname === '/admin/grant') { adminGrant(req, res); return; }
  if (url.pathname === '/admin/stats') { adminStats(req, res, url); return; }
  const cb = url.pathname.match(/^\/auth\/(facebook|tiktok)\/callback$/);
  if (cb) { social.handleCallback(cb[1], url, res, accounts); return; }
  const sh = url.pathname.match(/^\/s\/([A-Za-z0-9_-]{4,20})$/);
  if (sh) { sharePage(sh[1], req, res); return; }
  if (url.pathname.startsWith('/pay/') && payments.handle(req, res, url, accounts, a => pushProfile(a, { paid: true }))) return;
  let p; try { p = decodeURIComponent(url.pathname); } catch { res.writeHead(400); res.end(); return; }   // malformed %-escape
  if (p === '/' || /^\/r\/[A-Za-z0-9]{3,12}$/.test(p)) p = '/index.html';     // /r/<room code>: invite link, same game page
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); res.end(); return; }   // no path traversal
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  });
});

/* ---------------- admin: give stars / species (manual sales now, a payment webhook later) ----------------
   curl -X POST http://localhost:3000/admin/grant -H "Authorization: Bearer $ADMIN_TOKEN" \
        -H "content-type: application/json" -d '{"id":"A1B2C3D4E5","stars":1000,"species":"Dragon"}'      */
function adminGrant(req, res) {
  const reply = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  const auth = String(req.headers.authorization || '').replace(/^Bearer /, '');
  const ok = ADMIN_TOKEN && auth.length === ADMIN_TOKEN.length && crypto.timingSafeEqual(Buffer.from(auth), Buffer.from(ADMIN_TOKEN));
  if (!ok) { reply(ADMIN_TOKEN ? 401 : 404, { ok: false }); return; }
  if (req.method !== 'POST') { reply(405, { ok: false }); return; }
  let body = '';
  req.on('data', d => { body += d; if (body.length > 4096) req.destroy(); });
  req.on('end', () => {
    let m; try { m = JSON.parse(body); } catch { reply(400, { ok: false, err: 'bad json' }); return; }
    const a = accounts.findById(m.id); if (!a) { reply(404, { ok: false, err: 'no such player id' }); return; }
    let style;
    if (m.species !== undefined) {
      style = typeof m.species === 'number' ? m.species : STYLES.findIndex(n => n.toLowerCase() === String(m.species).toLowerCase());
      if (!(style >= 0)) { reply(400, { ok: false, err: 'unknown species', species: STYLES }); return; }
    }
    const err = accounts.grant(a, { stars: Number(m.stars) || 0, style });
    if (err) { reply(400, { ok: false, err }); return; }
    pushProfile(a);
    console.log(`admin: granted ${m.stars || 0} stars${style !== undefined ? ' + ' + STYLES[style] : ''} to ${a.id}`);
    reply(200, { ok: true, id: a.id, stars: a.stars, owned: [...a.owned].map(i => STYLES[i]) });
  });
}
/* ---------------- admin: player metrics (retention, play time, paying rate), see metrics.js ----------------
   open http://<server>/admin/stats?key=<ADMIN_TOKEN> in a browser (add &format=json for JSON)      */
function adminStats(req, res, url) {
  const key = url.searchParams.get('key') || String(req.headers.authorization || '').replace(/^Bearer /, '');
  const ok = ADMIN_TOKEN && key.length === ADMIN_TOKEN.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(ADMIN_TOKEN));
  if (!ok) { res.writeHead(ADMIN_TOKEN ? 401 : 404, { 'content-type': 'text/plain' }); res.end(ADMIN_TOKEN ? 'unauthorized' : 'not found'); return; }
  const r = metrics.report(Math.max(1, Math.min(120, +url.searchParams.get('days') || 30)));
  if (url.searchParams.get('format') === 'json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r)); return; }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(metrics.reportHTML(r));
}
/* ---------------- share page: /s/<rid> shows one run, with Open Graph tags for Facebook / Messenger / Zalo previews ---------------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function sharePage(rid, req, res) {
  const r = accounts.getRun(rid);
  if (!r) { res.writeHead(302, { location: '/' }); res.end(); return; }
  const who = r.name || r.acct_name || 'A Spearfish', mins = Math.floor(r.secs / 60), secs = r.secs % 60;
  const title = `${who} reached ${r.peak} scales in Jabfish.io`;
  const desc = `${STYLES[r.style] || 'Fish'} · ${r.kills} fish eliminated · survived ${mins}m ${secs}s. Can you beat it?`;
  const base = process.env.PUBLIC_URL ? process.env.PUBLIC_URL.replace(/\/+$/, '') : `http://${req.headers.host}`;
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' });
  res.end(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta property="og:type" content="website"><meta property="og:site_name" content="Jabfish.io">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(base + '/s/' + rid)}"><meta name="twitter:card" content="summary">
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#021422;color:#e8f7ff;font-family:"Segoe UI",system-ui,sans-serif;text-align:center}
.c{padding:32px 28px;border-radius:22px;background:linear-gradient(160deg,#0a3250,#041428);border:1px solid rgba(120,220,255,.25);max-width:420px}
h1{margin:0 0 4px;font-size:30px;color:#5fd6ff}.n{font-size:56px;font-weight:900;color:#ffd76a;margin:10px 0 0}.l{color:#9fc3d6;font-size:13px;letter-spacing:2px;text-transform:uppercase}
p{color:#cfe6f2}a{display:inline-block;margin-top:14px;padding:14px 30px;border-radius:14px;background:linear-gradient(180deg,#8cf5ff,#29c4ff);color:#03223a;font-weight:900;font-size:20px;text-decoration:none}</style>
</head><body><div class="c"><h1>Jabfish.io</h1><p>${esc(who)}</p><div class="n">${r.peak}</div><div class="l">peak scales</div>
<p>${esc(desc)}</p><a href="/">PLAY NOW</a></div></body></html>`);
}

// send the latest stars / owned list / history to every open connection of this account
function pushProfile(a, extra) {
  const msg = JSON.stringify({ ...accounts.profile(a), providers: social.enabledProviders(), pay: payments.provider(), ads: ADS, ...extra });
  for (const c of clients.values()) if (c.acct === a && c.ws.readyState === 1) c.ws.send(msg);
}

/* ---------------- rooms (one worker thread each) ---------------- */
const rooms = [];
const clients = new Map();          // cid -> { id, ws, room, acct, slow, bytes, tok, dropped, alive, ... }
const lastDid = new Map();          // cid -> device id for metrics, kept as long as lastAcct
const lastAcct = new Map();         // cid -> account, kept a little after a socket closes (its final award arrives later)
let roomSeq = 0, clientSeq = 0;
// invite code of a room, e.g. "K7QM2": short, no look-alike characters
function newRoomCode() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  for (;;) { const c = Array.from(crypto.randomBytes(5), b => A[b % A.length]).join(''); if (!rooms.some(r => r.code === c)) return c; }
}
function openRoom() {
  const r = { id: ++roomSeq, code: newRoomCode(), clients: new Set(), emptySince: performance.now(), stats: {}, bytes: 0, closing: false, inbox: [], inboxQueued: false };
  r.worker = new Worker(new URL('./room.js', import.meta.url), { workerData: { id: r.id, code: r.code } });
  r.worker.on('message', m => {
    if (m.t === 'out') {
      const l = m.l;
      for (let i = 0; i < l.length; i += 2) {
        const c = clients.get(l[i]); if (!c || c.ws.readyState !== 1) continue;
        const data = l[i + 1];
        c.ws.send(data); const n = typeof data === 'string' ? data.length : data.byteLength; c.bytes += n; r.bytes += n;
      }
      // tell the room which sockets are backed up, so it skips their snapshots (keeps the item deltas consistent)
      for (const cid of r.clients) {
        const c = clients.get(cid); if (!c) continue;
        const slow = c.ws.bufferedAmount > SLOW_BYTES;
        if (slow !== c.slow) { c.slow = slow; r.worker.postMessage(['slow', cid, slow]); }
      }
    } else if (m.t === 'stats') r.stats = m;
    else if (m.t === 'award') {
      let a = lastAcct.get(m.cid); if (!a) return;
      while (a.merged) a = a.merged;
      const { stars: n, bonus, play, game } = accounts.rewardRun(a, starsForRun(m), VIP_STAR_BONUS, m.secs);
      const rid = accounts.recordRun(a, { ...m, stars: n });
      metrics.run(lastDid.get(m.cid), a.id, m.secs);
      a.adRun = n > 0 ? { at: Date.now(), stars: n - play } : null;   // the life a rewarded ad may double (memory only; not the games-today bonus)
      pushProfile(a, { gained: n, vipBonus: bonus, playBonus: play, gameNo: game, rid });
    }
  });
  r.worker.on('error', err => {
    console.error(`room ${r.id} crashed:`, err);
    closeRoom(r, 1011, 'room crashed');
  });
  r.worker.on('exit', () => { if (!r.closing) closeRoom(r, 1011, 'room stopped'); });
  rooms.push(r);
  console.log(`room ${r.id} opened (${rooms.length} rooms, ${CORES} cores)`);
  return r;
}
function closeRoom(r, code, reason) {
  if (r.closing) return;
  r.closing = true;
  for (const cid of r.clients) { const c = clients.get(cid); if (c) c.ws.close(code, reason); }
  const i = rooms.indexOf(r); if (i >= 0) rooms.splice(i, 1);
  r.worker.terminate();
  if (!rooms.length) openRoom();                   // always keep one room warm
}
// the fullest room that still has space (players meet each other), else a new one if the machine has cores left
function pickRoom() {
  let best = null;
  for (const r of rooms) if (!r.closing && r.clients.size < MAX_PLAYERS_PER_ROOM && (!best || r.clients.size > best.clients.size)) best = r;
  if (!best && rooms.length < MAX_ROOMS) best = openRoom();
  return best;
}

// game messages for a room are batched: one postMessage per event-loop turn instead of one per player input
// (~30-60 inputs a second per player: thousands of structured-clone messages a second on a full room)
function toRoom(r, cid, m) {
  r.inbox.push(cid, m);
  if (!r.inboxQueued) { r.inboxQueued = true; setImmediate(flushInbox, r); }
}
function flushInbox(r) {
  r.inboxQueued = false;
  if (r.inbox.length && !r.closing) r.worker.postMessage(['batch', 0, r.inbox]);
  r.inbox = [];
}

/* ---------------- connections ---------------- */
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2048, perMessageDeflate: false });
wss.on('connection', (ws, req) => {
  const want = (String(req.url).match(/[?&]r=([A-Za-z0-9]{3,12})/) || [])[1];
  const invited = want && rooms.find(r => !r.closing && r.code === want.toUpperCase() && r.clients.size < MAX_PLAYERS_PER_ROOM);
  const room = invited || pickRoom();
  if (!room) { ws.close(1013, 'server full'); return; }
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || (req.socket.encrypted ? 'https' : 'http');
  const origin = /^[\w.:\[\]-]+$/.test(req.headers.host || '') ? `${proto === 'https' ? 'https' : 'http'}://${req.headers.host}` : null;
  const c = { id: ++clientSeq, ws, room, origin, acct: null, slow: false, bytes: 0, tok: MSG_BURST, tokT: performance.now(), dropped: 0, dropT: performance.now(), alive: true, kicked: false };
  clients.set(c.id, c); room.clients.add(c.id);
  ws.binaryType = 'arraybuffer';
  // v=2: the client reads JSON + snapshot merged into one binary frame (MSG_SNAP_J); older app builds get two frames
  room.worker.postMessage(['join', c.id, /[?&]v=2(&|$)/.test(String(req.url))]);
  ws.send(JSON.stringify({ t: 'room', code: room.code, want: want || null, ok: !want || !!invited, players: room.clients.size }));
  ws.on('message', (data, isBinary) => {
    // flood protection: a token bucket (MSG_BURST messages at once, refilled at MSG_RATE/s). A weak 4G link that stalls
    // for a few seconds delivers the queued inputs all at once: those must pass (a fixed 120/s window kicked such players).
    // Past the bucket, messages are dropped; only sustained flooding (MSG_KICK dropped within 10 s) closes the socket.
    if (c.kicked) return;
    const now = performance.now();
    c.alive = true;   // any message proves the client is there (see the heartbeat)
    c.tok = Math.min(MSG_BURST, c.tok + (now - c.tokT) / 1000 * MSG_RATE); c.tokT = now;
    if (c.tok < 1) {
      if (now - c.dropT > 10000) { c.dropT = now; c.dropped = 0; }
      if (++c.dropped > MSG_KICK && !c.kicked) { c.kicked = true; console.log(`ws c${c.id} closed: flooding`); ws.close(1008, 'too many messages'); }
      return;
    }
    c.tok -= 1;
    if (isBinary) return;
    let m; try { m = JSON.parse(data.toString()); } catch { return; }
    if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.t !== 'string') return;
    // ping: answered right here, so it measures the network (not the room worker's next step)
    if (m.t === 'ping') { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'pong', c: Number(m.c) || 0 })); return; }
    // perf: a client's frame-time readout (every 10 s), logged as one line for diagnosing slow devices; never sent to the room
    if (m.t === 'perf') {
      if (now - (c.perfT || 0) < 8000) return; c.perfT = now;
      const keys = ['fps', 'avg', 'work', 'q', 'raf', 'cap', 'dpr', 'w', 'h', 'cw', 'ch', 'st', 'net', 'upd', 'bg', 'items', 'misc', 'fish', 'fx', 'ui', 'hud', 'pk', 'pw', 'nf', 'nd', 'np', 'ni', 'touch', 'ping', 'jit', 'itp', 'sg', 'sg100', 'sl', 'und', 'ec', 'em', 'ea'];
      if (!c.ua) c.ua = String(req.headers['user-agent'] || '').replace(/[^\x20-\x7e]/g, '').slice(0, 140);
      console.log(`perf c${c.id} ` + keys.map(k => `${k}=${Math.round((Number(m[k]) || 0) * 10) / 10}`).join(' ') + ` | ${c.ua}`);
      return;
    }
    // account messages are handled here; game messages go to the room
    if (m.t === 'hello') {
      if (c.acct) return;
      c.acct = accounts.getOrCreate(m.token); lastAcct.set(c.id, c.acct);
      c.pf = m.pf === 'crazygames' ? 'crazygames' : 'web';   // which build: CrazyGames has its own ads, and no outside payments
      c.did = metrics.cleanDid(m.did, c.acct.id); c.t0 = Date.now(); lastDid.set(c.id, c.did);
      metrics.session(c.did, c.acct.saved ? c.acct.id : null);
      // testing only: DEV_STARS=100000 tops every account up to that many ★ when it connects
      if (DEV_STARS > 0 && c.acct.stars < DEV_STARS) accounts.grant(c.acct, { stars: DEV_STARS - c.acct.stars });
      ws.send(JSON.stringify({ ...accounts.profile(c.acct), providers: social.enabledProviders(), pay: payments.provider(), ads: ADS }));
      return;
    }
    while (c.acct && c.acct.merged) { c.acct = c.acct.merged; lastAcct.set(c.id, c.acct); }   // logged in from another tab
    // CrazyGames build: a CrazyGames user token -> link that CrazyGames account to this player (or switch to its account)
    if (m.t === 'cgAuth') {
      if (c.cgBusy || !c.acct || c.pf !== 'crazygames') return;
      c.cgBusy = true;
      crazy.verify(m.jwt).then(who => {
        if (!who) { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'cgAuthRes', ok: false })); return; }
        let guest = c.acct;
        while (guest.merged) guest = guest.merged;
        if (guest.cg && guest.cg !== who.id) guest = accounts.getOrCreate(null);   // this device's account belongs to another CrazyGames user
        const a = accounts.linkIdentity(guest, 'crazygames', who.id, sanitizeName(who.name).slice(0, 16));
        if (a !== guest) console.log(`login: crazygames -> account ${a.id} (merged guest ${guest.id})`);
        c.acct = a; lastAcct.set(c.id, a);
        pushProfile(a);
      }).catch(e => console.error('cgAuth', e.message)).finally(() => { c.cgBusy = false; });
      return;
    }
    if (m.t === 'login') {
      if (c.pf === 'crazygames') return;           // no outside logins in the CrazyGames build
      const url = social.loginUrl(String(m.provider), c.acct && c.acct.token, c.origin);
      ws.send(JSON.stringify({ t: 'loginUrl', provider: m.provider, url }));
      return;
    }
    if (m.t === 'buy') {
      const style = Number(m.style), err = accounts.buy(c.acct, style);
      ws.send(JSON.stringify({ t: 'shop', ok: !err, style, err, price: SPECIES_PRICE[style] }));
      if (!err) pushProfile(c.acct);
      return;
    }
    if (m.t === 'store') {       // spend ★: buy / equip / claim
      let err;
      if (m.op === 'buy') err = m.item === 'noAds' && !ADS ? 'no-ads-yet' : accounts.storeBuy(c.acct, m.item);
      else if (m.op === 'equip') err = accounts.equip(c.acct, String(m.slot), m.id ? String(m.id) : '');
      else if (m.op === 'claimVip') err = accounts.claimVip(c.acct);
      else if (m.op === 'claimPass') err = accounts.claimPass(c.acct, m.tier, !!m.prem);
      else err = 'bad-op';
      ws.send(JSON.stringify({ t: 'storeRes', op: m.op, item: m.item, ok: !err, err }));
      if (!err) pushProfile(c.acct);
      return;
    }
    if (m.t === 'daily') {      // daily check-in
      const r = accounts.claimDaily(c.acct);
      ws.send(JSON.stringify({ t: 'dailyRes', ok: !r.err, ...r }));
      if (!r.err) pushProfile(c.acct);
      return;
    }
    if (m.t === 'adDouble') {   // watched a rewarded ad: the last life's ★ again, once per life
      // H5 Games Ads has no server-side proof that the ad was watched, so the limits are here: once per life, within
      // 10 minutes of it ending, at most AD_DOUBLES_PER_DAY a day, never more than that life earned (≤ 500 ★)
      const a = c.acct, r = a && a.adRun, day = Math.floor(Date.now() / 86400000);
      if (a && a.adDay !== day) { a.adDay = day; a.adN = 0; }
      const err = !ADS && c.pf !== 'crazygames' ? 'off' : !r || Date.now() - r.at > AD_DOUBLE_MS ? 'none' : a.adN >= AD_DOUBLES_PER_DAY ? 'limit' : null;
      let stars = 0;
      if (!err) { a.adRun = null; a.adN++; stars = accounts.addStars(a, r.stars); pushProfile(a); }
      ws.send(JSON.stringify({ t: 'adRes', ok: !err, err, stars }));
      return;
    }
    if (m.t === 'checkout') {    // real money -> ★
      if (c.pf === 'crazygames') { ws.send(JSON.stringify({ t: 'checkoutRes', pack: m.pack, err: 'payments-off' })); return; }
      const acct = c.acct;
      payments.checkout(accounts, acct, m.pack, c.origin).then(r => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'checkoutRes', pack: m.pack, ...r })); });
      return;
    }
    if (m.t === 'emote' && !accounts.ownsEmote(c.acct, Math.floor(Number(m.i)))) return;
    if (m.t === 'join') {
      if (!accounts.owns(c.acct, Math.floor(Number(m.style)))) m.style = 0;   // locked species: play a Normal fish
      accounts.setName(c.acct, sanitizeName(m.name));
      m.cos = accounts.loadout(c.acct);                                       // only what the account owns
    }
    toRoom(room, c.id, m);
  });
  ws.on('close', () => {
    clients.delete(c.id);
    if (c.did) metrics.online(c.did, c.acct && c.acct.saved ? c.acct.id : null, (Date.now() - c.t0) / 1000);
    setTimeout(() => { lastAcct.delete(c.id); lastDid.delete(c.id); }, 15000);
    if (room.clients.delete(c.id) && !room.closing) room.worker.postMessage(['leave', c.id]);
    if (!room.clients.size) room.emptySince = performance.now();
  });
  ws.on('pong', () => { c.alive = true; });
  ws.on('error', () => {});
});
// heartbeat: a socket whose other end vanished without closing (phone lost signal, laptop slept, process killed) stays
// "open" on our side for up to ~2 h, holding a room slot and up to SLOW_BYTES of unsent snapshots. Every HEARTBEAT_MS each
// socket gets a WebSocket ping (browsers answer it themselves, even in a background tab); one that sent nothing and
// answered no ping since the last round is cut off. Caddy only tunnels the frames, so the ping reaches the real client.
setInterval(() => {
  let cut = 0;
  for (const c of clients.values()) {
    if (!c.alive) { cut++; c.ws.terminate(); continue; }   // fires 'close': the room slot is freed there
    c.alive = false;
    try { c.ws.ping(); } catch { }
  }
  if (cut) console.log(`heartbeat: closed ${cut} dead socket${cut > 1 ? 's' : ''}`);
}, HEARTBEAT_MS);

/* ---------------- housekeeping ---------------- */
let logT = performance.now(), pruneT = performance.now();
setInterval(() => {
  const now = performance.now();
  // every 5 min: forget accounts nobody is connected with (see accounts.pruneCache)
  if (now - pruneT > 5 * 60 * 1000) {
    pruneT = now;
    const inUse = new Set();
    for (const c of clients.values()) if (c.acct) inUse.add(c.acct);
    for (const a of lastAcct.values()) inUse.add(a);
    accounts.pruneCache(inUse);
  }
  // close extra rooms that have been empty for a minute (always keep one warm)
  for (const r of [...rooms]) if (rooms.length > 1 && !r.clients.size && now - r.emptySince > 60000) { console.log(`room ${r.id} closed`); closeRoom(r); }
  if (now - logT > LOG_EVERY * 1000) {
    const secs = (now - logT) / 1000; logT = now;
    for (const r of rooms) {
      const s = r.stats, kb = r.bytes / 1024 / secs; r.bytes = 0;
      console.log(`room ${r.id}: ${r.clients.size} clients, ${s.players ?? 0} playing, ${s.fish ?? 0} fish, ${s.items ?? 0} items | ` +
        `sim ${s.sim ?? 0} ms/tick, send ${s.send ?? 0} ms/tick | out ${kb.toFixed(1)} KB/s | heap ${s.heap ?? '?'} MB`);
    }
    const mu = process.memoryUsage();   // whole process (all rooms) + the main thread's own heap: watch these for slow growth
    console.log(`memory: rss ${(mu.rss / 1048576).toFixed(0)} MB, main heap ${(mu.heapUsed / 1048576).toFixed(0)} MB, ` +
      `buffers ${(mu.arrayBuffers / 1048576).toFixed(0)} MB, cached accounts ${accounts.cacheSize()}, sockets ${clients.size}`);
  }
}, 1000);

// save accounts before exiting
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { accounts.flush(); metrics.flush(); process.exit(0); });
process.on('exit', () => { accounts.flush(); metrics.flush(); });

openRoom();
server.listen(PORT, () => console.log(`Jabfish.io server on http://localhost:${PORT}  (ws path /ws, up to ${MAX_ROOMS} rooms x ${MAX_PLAYERS_PER_ROOM} players)`));
