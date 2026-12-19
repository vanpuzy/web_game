// One game room = one worker thread (so every room gets its own CPU core).
// It runs the authoritative 60 Hz simulation and builds each client's snapshot; the main thread
// (server/index.js) owns the sockets and only forwards bytes.
//
// main -> worker   ['join', cid] · ['msg', cid, obj] · ['leave', cid] · ['slow', cid, bool]
// worker -> main   { t: 'out', l: [cid, data, cid, data, ...] }   data = JSON string or ArrayBuffer (transferred)
//                  { t: 'award', cid, peak, kills, secs, name, style, how, by }   a life ended (death or disconnect): stars + history
//                  { t: 'stats', ... }                             once a second
import { parentPort, workerData } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import v8 from 'node:v8';
import {
  World, WORLD, STYLES, TAU, clamp, sanitizeName,
  NET, MSG_SNAP, MSG_SNAP_J, FISH_BYTES, TORP_BYTES, ADD_BYTES, MOVE_BYTES, GONE_BYTES, SNAP_HEADER,
  qAng16, qAng8, qHue, qPos, qStamina, COS, COS_SLOTS, EMOTES, FRENZY_DUR, BOUNTY_MIN, bountyStars, levelOf, Torpedo, Plankton, BOT_NAMES,
} from '../public/shared.js';

const STEP = 1 / NET.TICK_HZ;
// optional view extras from the client: camera look-ahead shift (ox, oy) and a radar margin (rd) for off-screen arrows.
// Capped, so a client can't ask for the whole sea.
const RADAR_MAX = 800;
function readView(c, m) {
  const n = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  c.ox = clamp(n(m.ox, c.ox || 0), -3600, 3600); c.oy = clamp(n(m.oy, c.oy || 0), -2400, 2400);
  c.rd = clamp(n(m.rd, c.rd || 0), 0, RADAR_MAX);
}
// Downlink pacing. The client echoes (k) the server time of the newest snapshot it has received; now - k is the round trip
// plus whatever is queued on the way down (TCP buffers here, in Caddy, in the cell network). On a link slower than our
// ~8.5 KB/s that queue only grows: ping rose from 1.5 s to 26 s within 2 minutes at 5 KB/s, while bufferedAmount (behind
// Caddy and megabytes of kernel buffers) never showed it. So: queue = lag - its recent floor (the plain round trip);
// over PACE_UP s, send only every 2nd, 3rd, 4th snapshot; back down one step once it drained below PACE_DOWN s.
// While a queue builds, the link is saturated, so the bytes it delivered per second (from the acks: every sent snapshot's
// time + running byte count is remembered) are its capacity: pick at once the rate that fills PACE_FILL of it (half while
// draining a queue over PACE_JUMP s). One step faster only after PACE_HOLD s with a drained queue (probing too soon refilled
// it: ping waves). PACE_MAX 8 = ~4 Hz; the client widens its interpolation to the snapshot spacing it sees.
const PACE_UP = 0.3, PACE_DOWN = 0.1, PACE_JUMP = 1, PACE_HOLD = 3, PACE_MAX = 8, PACE_FILL = 0.75;
function readAck(c, m, now) {
  const k = m.k; if (typeof k !== 'number' || !(k > 0) || k > now + 1) return;
  const lag = now - k - (c.every - 1) * NET.SNAP_EVERY / NET.TICK_HZ;   // minus the spacing of paced snapshots (k is that stale)
  // floor: follows a lower lag at once, a higher one only by 5 ms per second (a lasting queue must not become the floor)
  c.lagMin = c.lagMin < 0 ? lag : Math.min(lag, c.lagMin + Math.max(0, now - c.ackT) * 0.005);
  c.ackT = now; c.queue = lag - c.lagMin;
  // delivered bytes: the running count at the newest sent snapshot not newer than k
  const sl = c.sentLog; let del = -1;
  while (sl.length >= 4 && sl[2] <= k) sl.splice(0, 2);                   // [t0, bytes0, t1, bytes1, ...]: drop what is acked
  if (sl.length >= 2 && sl[0] <= k) del = sl[1];
  if (del >= 0) {
    if (c.delT <= 0) { c.delT = now; c.delB = del; }
    else if (now - c.delT >= 0.5) { const r = (del - c.delB) / (now - c.delT); c.cap = c.cap > 0 ? c.cap * 0.6 + r * 0.4 : r; c.delT = now; c.delB = del; }
  }
  if (c.queue >= PACE_DOWN) c.okT = now;                                  // last time the queue was not drained
  if (now - c.paceT < 0.5) return;
  if (c.queue > PACE_UP && c.every < PACE_MAX) {
    const fill = c.queue > PACE_JUMP ? PACE_FILL * 0.5 : PACE_FILL;      // a long queue: leave room to drain it
    const need = c.cap > 0 ? Math.ceil(c.snapB * NET.TICK_HZ / NET.SNAP_EVERY / (fill * c.cap)) : c.every + 1;
    c.every = clamp(Math.max(c.every + 1, need), 1, PACE_MAX); c.paceT = now;
  }
  else if (c.every > 1 && now - c.okT > PACE_HOLD && now - c.paceT > PACE_HOLD) { c.every--; c.paceT = now; }
}
const ROOM_ID = workerData.id;

/* ---------------- outbox: everything for the main thread, flushed once per loop ---------------- */
let out = [], transfer = [];
function sendRaw(c, str) { out.push(c.id, str); }
function send(c, obj) { out.push(c.id, JSON.stringify(obj)); }
function sendBin(c, buf) { out.push(c.id, buf); transfer.push(buf); }
function flush() {
  if (!out.length) return;
  parentPort.postMessage({ t: 'out', l: out }, transfer);
  out = []; transfer = [];
}

// radar: every living fish as 3 bytes (x, y on a 256 grid over the world; size bucket = round(log2(scales+1) x 18)),
// base64 in the lb message (~2 KB for 500 fish, twice a second). The client colours each dot by size relative to you.
function radarBytes(list) {
  const b = Buffer.allocUnsafe(list.length * 3);
  list.forEach((f, i) => {
    b[i * 3] = clamp(Math.round(f.x / WORLD.w * 255), 0, 255);
    b[i * 3 + 1] = clamp(Math.round(f.y / WORLD.h * 255), 0, 255);
    b[i * 3 + 2] = Math.min(255, Math.round(Math.log2(f.scales + 1) * 18));
  });
  return b.toString('base64');
}
// per-client ring of item-grid cells (see Room.snapshot): big enough for the widest view the server allows
// (hw 3600 / hh 2400 + 60 px margin), so two cells of one view never share a slot
function newRing(g) {
  const rc = Math.ceil(2 * (3600 + 60) / g.cell) + 2, rr = Math.ceil(2 * (2400 + 60) / g.cell) + 2;
  return { rc, rr, rect: [-1, -1, -1, -1], ci: new Int32Array(rc * rr).fill(-1), ver: new Float64Array(rc * rr), ids: new Array(rc * rr).fill(null) };
}
class Room {
  constructor(id) {
    this.id = id;
    this.world = new World();
    if (process.env.DEMO === '1') this.world.noFrenzy = true;
    this.clients = new Map();          // cid -> client state
    this.tick = 0;
    this.stepMs = 0; this.snapMs = 0; this.ticks = 0;
    this.welcome = JSON.stringify({
      t: 'welcome', room: this.id, world: WORLD, whirl: { x: this.world.whirl.x, y: this.world.whirl.y, r: this.world.whirl.r },
      rocks: this.world.rocks.map(r => [Math.round(r.x), Math.round(r.y), Math.round(r.r), r.seed]), tick: NET.TICK_HZ, snapEvery: NET.SNAP_EVERY,
    });
  }
  addClient(cid, v2) {
    const c = {
      id: cid, v2: !!v2, fish: null, lastFishId: 0, spectate: null, attract: null, joinedOnce: false, slow: false,
      hw: 1400, hh: 800, camX: undefined, camY: undefined,
      ring: null, mark: 0, parts: [], names: new Map(), tmpFish: [], fishList: [], torps: [], evs: [], adds: [], moves: [], gone: [],
      every: 1, lagMin: -1, ackT: 0, paceT: 0, okT: 0, queue: 0, evq: [], sentB: 0, sentLog: [], snapB: 0, cap: 0, delT: 0, delB: 0,   // downlink pacing (see readAck)
    };
    this.clients.set(cid, c);
    sendRaw(c, this.welcome);
  }
  // a life is over (killed, or left while alive): the main thread turns it into stars for the account
  award(c, f, how, by) {
    parentPort.postMessage({ t: 'award', cid: c.id, peak: f.peak, kills: f.kills, secs: Math.max(0, this.world.time - f.born), bounty: f.bounty || 0, name: f.name, style: f.style, how, by });
  }
  removeClient(cid) {
    const c = this.clients.get(cid); if (!c) return;
    if (c.fish && c.fish.alive) { this.award(c, c.fish, 'left', ''); this.world.removeHuman(c.fish); }
    if (c.fish) c.fish.client = null;
    this.clients.delete(cid);
  }
  // the fish a client's camera follows: its own, its killer while spectating, otherwise (menu) one of the biggest
  focus(c) {
    const w = this.world;
    if (c.fish && c.fish.alive) return c.fish;
    if (c.spectate && c.spectate.alive) return c.spectate;
    if (!c.joinedOnce) {
      if (!c.attract || !c.attract.alive || Math.random() < 0.0005) {
        const big = w.fish.filter(f => f.alive).sort((a, b) => b.scales - a.scales);
        c.attract = big[Math.floor(Math.random() * Math.min(4, big.length))] || null;
      }
      return c.attract;
    }
    return null;
  }
  step() {
    const t0 = performance.now(), w = this.world;
    // cameras with no living fish of their own (spectating, menu backdrop): fish they watch must not drop to 15 Hz
    const vw = w.viewers || (w.viewers = []); vw.length = 0;
    for (const c of this.clients.values()) {
      if ((c.fish && c.fish.alive) || c.camX === undefined) continue;
      const p = c.vpt || (c.vpt = { x: 0, y: 0 }); p.x = c.camX; p.y = c.camY; vw.push(p);
    }
    // every camera's view rectangle (+ its radar margin): new bots are born outside all of them (World.freeSpot),
    // so no player ever sees a bot pop into the sea out of nowhere
    const views = w.views || (w.views = []); let nv = 0;
    for (const c of this.clients.values()) {
      const foc = this.focus(c), cx = foc ? foc.x : c.camX, cy = foc ? foc.y : c.camY;
      if (cx === undefined || cy === undefined) continue;
      const hw = clamp(c.hw || 1400, 300, 3600), hh = clamp(c.hh || 800, 300, 2400), rd = c.rd || 0;
      const vx = cx + clamp(c.ox || 0, -hw, hw), vy = cy + clamp(c.oy || 0, -hh, hh);
      const v = views[nv] || (views[nv] = { x0: 0, y0: 0, x1: 0, y1: 0 }); nv++;
      v.x0 = vx - hw - rd; v.x1 = vx + hw + rd; v.y0 = vy - hh - rd; v.y1 = vy + hh + rd;
    }
    views.length = nv;
    w.update(STEP);
    this.tick++; this.ticks++;
    // humans that died this tick: death screen + spectate the killer
    for (const d of w.deaths) {
      const c = d.fish.client; if (!c) continue;
      this.award(c, d.fish, d.how, d.killer ? d.killer.name : '');
      c.fish = null; c.spectate = d.killer && d.killer.alive ? d.killer : null;
      c.camX = d.fish.x; c.camY = d.fish.y;
      send(c, { t: 'died', how: d.how, by: d.killer ? d.killer.name : '', bys: d.killer ? d.killer.scales : 0,
        peak: d.fish.peak, kills: d.fish.kills, ext: d.fish.extracted, k: d.killer ? d.killer.id : 0, why: d.why || undefined, bounty: d.fish.bounty || 0 });
    }
    w.deaths.length = 0;
    const t1 = performance.now();
    if (this.tick % NET.SNAP_EVERY === 0) {
      // all JSON for one client this frame goes out as a single message (fewer socket writes): see snapshot()
      w.feed.length = 0;   // the kill feed is no longer shown, so it isn't sent
      const lb = this.tick % 30 === 0 ? this.leaderboard() : null;
      // stringified once for the room (radar ~2 KB); each client only gets its own rank spliced onto the end
      const lbHead = lb ? JSON.stringify({ ...lb, _rank: undefined }).slice(0, -1) + ',"me":' : '';
      for (const c of this.clients.values()) {
        const parts = c.parts; parts.length = 0;
        if (lb) parts.push(lbHead + (c.fish && c.fish.alive ? lb._rank.get(c.fish) || 0 : 0) + '}');
        this.snapshot(c, parts);
      }
      w.events.length = 0;
    }
    const t2 = performance.now();
    this.stepMs += (t1 - t0); this.snapMs += (t2 - t1);
  }
  leaderboard() {   // sent to every client twice a second; built once per room
    const w = this.world;
    const sorted = w.fish.filter(f => f.alive).sort((a, b) => b.scales - a.scales || b.progress - a.progress);
    const _rank = new Map(); sorted.forEach((f, i) => _rank.set(f, i + 1));
    // a player just took #1 of the whole room
    const top = sorted[0];
    if (top && top !== this.king && top.isPlayer && !top.wasKing) { top.wasKing = true; w.tell(top, 'streak', { k: 'king' }); }
    this.king = top; w.king = top || null;   // the world pays the bounty when a player takes it down
    const fz = w.frenzy, Z = w.zone;
    return {
      t: 'lb', n: sorted.length, h: w.humanCount(), _rank,
      top: sorted.slice(0, 10).map(f => [f.id, f.name, f.scales, f.level, f.isPlayer ? 1 : 0]),
      mm: { f: sorted.slice(0, 5).map(f => [Math.round(f.x), Math.round(f.y)]), a: this.tick % 60 === 0 ? radarBytes(sorted) : undefined },   // minimap: top 5 (2/s) + radar of every fish (1/s)
      z: Math.round(Z.side),                                                       // playable zone side (centered on the whirlpool)
      fz: fz ? [fz.x, fz.y, fz.r, Math.round(fz.t * 10) / 10, FRENZY_DUR] : undefined,   // food rain: t < 0 = starts in -t s
      bty: top && top.scales >= BOUNTY_MIN ? [top.id, bountyStars(top.scales)] : undefined,
      hp: sorted.filter(f => f.isPlayer).slice(0, 60).map(f => [f.id, Math.round(f.x), Math.round(f.y)]),   // players on the radar

    };
  }
  // build one client's view of the world (binary), preceded by one JSON message holding its
  // kill feed / leaderboard (parts), new fish names and visible events; several are batched as {t:'b', l:[...]}
  snapshot(c, parts) {
    if (c.slow) return;                 // its socket is backed up: skip this frame, deltas stay consistent
    if (c.every > 1 && (this.tick / NET.SNAP_EVERY) % c.every !== 0) {   // paced (slow link): skip, keep its events for the next
      const cx = c.camX ?? WORLD.w / 2, cy = c.camY ?? WORLD.h / 2, ex = clamp(c.hw || 1400, 300, 3600) + 400, ey = clamp(c.hh || 800, 300, 2400) + 400;
      for (const e of this.world.events) {
        if (e.to !== undefined) { if (e.to !== c.lastFishId) continue; }
        else if (!(Math.abs(e.x - cx) < ex && Math.abs(e.y - cy) < ey)) continue;
        if (c.evq.length < 60) c.evq.push(e._j || (e._j = JSON.stringify(e)));
      }
      return;
    }
    const w = this.world, me = c.fish && c.fish.alive ? c.fish : null;
    const foc = this.focus(c);
    if (foc) { c.camX = foc.x; c.camY = foc.y; }
    const cx = c.camX ?? WORLD.w / 2, cy = c.camY ?? WORLD.h / 2;
    const hw = clamp(c.hw || 1400, 300, 3600), hh = clamp(c.hh || 800, 300, 2400);
    // the view: centred where the client's camera looks (its look-ahead shift), food only for the screen itself;
    // fish and torpedoes also in a radar margin past the screen (phones show them as edge arrows; they are few, so cheap)
    const vx = cx + clamp(c.ox || 0, -hw, hw), vy = cy + clamp(c.oy || 0, -hh, hh), rd = c.rd || 0;
    const fishList = c.fishList; fishList.length = 0;
    // small fish from the grid (query widened by the biggest small radius), then the few big ones from w.bigFish
    w.fishGrid.query(vx, vy, Math.max(hw, hh) + rd + (w.maxRSmall ?? w.maxR) * 4 + 50, c.tmpFish);
    let meIn = false;
    for (const f of c.tmpFish) if (f.alive && !f._big && Math.abs(f.x - vx) < hw + rd + f.R * 4 && Math.abs(f.y - vy) < hh + rd + f.R * 4) { fishList.push(f); if (f === me) meIn = true; }
    for (const f of w.bigFish || []) if (f.alive && Math.abs(f.x - vx) < hw + rd + f.R * 4 && Math.abs(f.y - vy) < hh + rd + f.R * 4) { fishList.push(f); if (f === me) meIn = true; }
    if (me && !meIn) fishList.push(me);
    // names of fish this client hasn't seen yet
    const names = [];
    // forget dead fish now and then: ids are reused, and the map would otherwise keep up to 65k dead fish alive per client
    if (this.tick % 600 === 0) for (const [id, f] of c.names) if (!f.alive) c.names.delete(id);
    for (const f of fishList) if (c.names.get(f.id) !== f) { c.names.set(f.id, f); names.push(f.cos ? [f.id, f.name, f.isPlayer ? 1 : 0, f.cos] : [f.id, f.name, f.isPlayer ? 1 : 0]); }
    if (names.length) parts.push(JSON.stringify({ t: 'names', l: names }));
    // torpedoes in view
    const torps = c.torps; torps.length = 0;
    for (const t of w.torpedoes) if (!t.dead && Math.abs(t.x - vx) < hw + rd + 200 && Math.abs(t.y - vy) < hh + rd + 200) torps.push(t);
    // items: delta against what this client already has, one grid cell at a time.
    // A cell whose change counter (itemGrid.ver) matches what the client last saw is skipped without
    // touching its items, so the mostly resting food costs ~nothing per snapshot.
    // The cells a client holds are exactly the cells of its last view rectangle, kept in a small ring buffer indexed by
    // (gx mod RING_C, gy mod RING_R): no Map lookup per cell, and no pass over every held cell to find the ones that
    // scrolled out (only when the rectangle actually changed, about once a second).
    const adds = c.adds, moves = c.moves, gone = c.gone; adds.length = moves.length = gone.length = 0;
    const g = w.itemGrid, ix = hw + 60, iy = hh + 60;
    const x0 = Math.max(0, Math.floor((vx - ix) * g.inv)), x1 = Math.min(g.cols - 1, Math.floor((vx + ix) * g.inv));
    const y0 = Math.max(0, Math.floor((vy - iy) * g.inv)), y1 = Math.min(g.rows - 1, Math.floor((vy + iy) * g.inv));
    const ring = c.ring || (c.ring = newRing(g)), RC = ring.rc, RR = ring.rr, r0 = ring.rect;
    if (r0[0] !== x0 || r0[1] !== x1 || r0[2] !== y0 || r0[3] !== y1) {
      if (r0[0] >= 0) for (let gx = r0[0]; gx <= r0[1]; gx++) for (let gy = r0[2]; gy <= r0[3]; gy++) {
        if (gx >= x0 && gx <= x1 && gy >= y0 && gy <= y1) continue;     // still in view
        const sl = (gx % RC) * RR + gy % RR;
        if (ring.ci[sl] === gx * g.rows + gy) { for (const id of ring.ids[sl].keys()) gone.push(id); ring.ids[sl].clear(); ring.ci[sl] = -1; }
      }
      r0[0] = x0; r0[1] = x1; r0[2] = y0; r0[3] = y1;
    }
    for (let gx = x0; gx <= x1; gx++) {
      const sx = (gx % RC) * RR;
      for (let gy = y0; gy <= y1; gy++) {
        const ci = gx * g.rows + gy, ver = g.ver[ci], sl = sx + gy % RR;
        if (ring.ci[sl] === ci) { if (ring.ver[sl] === ver) continue; }
        else { ring.ci[sl] = ci; ring.ver[sl] = -1; if (ring.ids[sl]) ring.ids[sl].clear(); else ring.ids[sl] = new Map(); }
        const ids = ring.ids[sl], mark = ++c.mark; let full = true;
        const a = g.cells[ci];
        for (let i = 0; i < a.length; i++) {
          const it = a[i], k = ids.get(it.id);
          if (!k) {
            if (adds.length < NET.MAX_ADDS) { adds.push(it); ids.set(it.id, { x: it.x, y: it.y, m: mark }); } else full = false;
          } else {
            k.m = mark;
            if (Math.abs(it.x - k.x) > NET.ITEM_MOVE_EPS || Math.abs(it.y - k.y) > NET.ITEM_MOVE_EPS) { moves.push(it); k.x = it.x; k.y = it.y; }
          }
        }
        if (!full || ids.size > a.length) for (const [id, k] of ids) if (k.m !== mark) { gone.push(id); ids.delete(id); }
        ring.ver[sl] = full ? ver : -1;          // too many new items this frame: look at this cell again next time
      }
    }
    // an item that crossed into another cell shows up as gone (old cell) + add (new cell): send it as a move instead
    if (gone.length && adds.length) {
      const goneSet = new Set(gone);
      for (let i = adds.length - 1; i >= 0; i--) if (goneSet.has(adds[i].id)) { goneSet.delete(adds[i].id); moves.push(adds[i]); adds.splice(i, 1); }
      if (goneSet.size !== gone.length) { gone.length = 0; for (const id of goneSet) gone.push(id); }
    }
    // events this client can see (or that are addressed to it); each is stringified once per snapshot (e._j)
    const myId = c.lastFishId, ex = hw + 400, ey = hh + 400, evs = c.evs; evs.length = 0;
    if (c.evq.length) { for (const j of c.evq) evs.push(j); c.evq.length = 0; }   // held back while paced
    for (const e of w.events) {
      if (e.to !== undefined) { if (e.to !== myId) continue; }
      else if (!(Math.abs(e.x - cx) < ex && Math.abs(e.y - cy) < ey)) continue;
      evs.push(e._j || (e._j = JSON.stringify(e)));
    }
    if (evs.length) parts.push('{"t":"ev","e":[' + evs.join(',') + ']}');
    const json = parts.length ? (parts.length === 1 ? parts[0] : '{"t":"b","l":[' + parts.join(',') + ']}') : null;
    if (json && !c.v2) sendRaw(c, json);
    const jl = json && c.v2 ? Buffer.byteLength(json) : 0, base = jl ? 5 + jl : 0;
    // encode
    const size = base + SNAP_HEADER + 2 + fishList.length * FISH_BYTES + 2 + torps.length * TORP_BYTES +
      2 + adds.length * ADD_BYTES + 2 + moves.length * MOVE_BYTES + 2 + gone.length * GONE_BYTES + 8;
    const buf = new ArrayBuffer(size), v = new DataView(buf);
    if (jl) { v.setUint8(0, MSG_SNAP_J); v.setUint32(1, jl, true); Buffer.from(buf, 5, jl).write(json, 'utf8'); }
    let o = base;
    v.setUint8(o, MSG_SNAP); o += 1;
    v.setFloat64(o, w.time, true); o += 8;
    v.setUint16(o, me ? me.id : 0, true); o += 2;
    v.setFloat32(o, cx, true); o += 4; v.setFloat32(o, cy, true); o += 4;
    v.setUint32(o, me ? me.scales : 0, true); o += 4;
    v.setFloat32(o, me ? me.progress : 0, true); o += 4;
    v.setUint8(o, me && me.towed ? me.towed.value : 0); o += 1;
    v.setUint8(o, me ? qStamina(me) : 127); o += 1;
    v.setUint16(o, fishList.length, true); o += 2;
    for (const f of fishList) {
      v.setUint16(o, f.id, true); v.setUint16(o + 2, qPos(f.x), true); v.setUint16(o + 4, qPos(f.y), true);
      v.setUint16(o + 6, qAng16(f.angle), true); v.setUint16(o + 8, Math.min(65535, Math.round(f.R * NET.RQ)), true);
      v.setUint16(o + 10, Math.min(65535, f.scales), true);
      v.setUint8(o + 12, qHue(f.hue)); v.setUint8(o + 13, f.style);
      v.setUint8(o + 14, (f.dashing ? 1 : 0) | (f.iframes > 0 ? 2 : 0) | (f.isPlayer ? 4 : 0));
      v.setUint8(o + 15, clamp(Math.round(f.flash / 0.3 * 255), 0, 255));
      o += FISH_BYTES;
    }
    v.setUint16(o, torps.length, true); o += 2;
    for (const t of torps) {
      v.setUint16(o, t.id, true); v.setUint16(o + 2, qPos(t.x), true); v.setUint16(o + 4, qPos(t.y), true);
      v.setUint8(o + 6, qAng8(t.angle)); v.setUint8(o + 7, t.state === 'IDLE' ? 0 : t.state === 'TOWED' ? 1 : 2);
      v.setUint8(o + 8, t.value); v.setUint16(o + 9, t.owner ? t.owner.id : 0, true);
      o += TORP_BYTES;
    }
    v.setUint16(o, adds.length, true); o += 2;
    for (const it of adds) {
      v.setUint32(o, it.id, true); v.setUint16(o + 4, qPos(it.x), true); v.setUint16(o + 6, qPos(it.y), true);
      const orb = it.kind === 'orb';
      v.setUint8(o + 8, orb ? 2 : it.rich ? 1 : 0);   // food never dissolves now, so dropped pellets look like any other
      v.setUint8(o + 9, qHue(it.h)); v.setUint8(o + 10, clamp(Math.round(it.size * 10), 0, 255));
      v.setUint8(o + 11, 255);                       // seconds left: 255 = until eaten (kept so the layout doesn't change)
      o += ADD_BYTES;
    }
    v.setUint16(o, moves.length, true); o += 2;
    for (const it of moves) { v.setUint32(o, it.id, true); v.setUint16(o + 4, qPos(it.x), true); v.setUint16(o + 6, qPos(it.y), true); o += MOVE_BYTES; }
    v.setUint16(o, gone.length, true); o += 2;
    for (const id of gone) { v.setUint32(o, id, true); o += GONE_BYTES; }
    // trailer (older clients stop reading before it): my fish's knock drift, px/s, so its prediction glides like the server
    v.setInt16(o, me ? clamp(Math.round(me.kvx), -32000, 32000) : 0, true); v.setInt16(o + 2, me ? clamp(Math.round(me.kvy), -32000, 32000) : 0, true); o += 4;
    // + its exact swim velocity: the prediction no longer has to guess it from two snapshots (up to 80% smaller corrections)
    v.setInt16(o, me ? clamp(Math.round(me.vx), -32000, 32000) : 0, true); v.setInt16(o + 2, me ? clamp(Math.round(me.vy), -32000, 32000) : 0, true); o += 4;
    sendBin(c, buf);
    c.sentB += size; c.snapB = c.snapB ? c.snapB * 0.9 + size * 0.1 : size;   // for pacing (readAck)
    c.sentLog.push(w.time, c.sentB); if (c.sentLog.length > 400) c.sentLog.splice(0, 2);
  }
  // a parsed JSON message from one client (already size- and rate-limited by the main thread)
  // demo director for filming trailers: only on a server started with DEMO=1 (never in production)
  demo(c, m) {
    const w = this.world, me = c.fish && c.fish.alive ? c.fish : null, num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    if (!me) return;
    const setSize = (f, n) => { f.scales = Math.max(0, Math.round(n)); f.progress = 0; f.level = levelOf(f.scales); f.peak = Math.max(f.peak || 0, f.scales); f.R = f.targetR(); f.computeHB(); };
    const at = (dist, ang) => ({ x: me.x + Math.cos(me.angle + ang) * dist, y: me.y + Math.sin(me.angle + ang) * dist });
    switch (m.op) {
      case 'me': setSize(me, num(m.n, me.scales)); me.god = !!m.god; me.iframes = 0; break;
      case 'clear': {   // clear the stage: bots near me leave (they come back elsewhere)
        const r = num(m.r, 1500);
        for (const b of w.bots) if (b.f.alive && Math.hypot(b.f.x - me.x, b.f.y - me.y) < r) { if (b.f.towed) w.detachTorpedo(b.f, false); b.f.alive = false; w.respawns.push({ t: 3 }); }
        for (const t of w.torpedoes) if (t.state === 'IDLE' && Math.hypot(t.x - me.x, t.y - me.y) < r) t.dead = true;
        break;
      }
      case 'spawn': {   // n bots on an arc in front of me: belly (or back / head) turned to me, held in place
        const n = Math.min(20, num(m.n, 5)), lo = num(m.lo, 5), hi = num(m.hi, lo), dist = num(m.dist, 400), arc = num(m.arc, 1.2), off = num(m.off, 0);
        for (let i = 0; i < n; i++) {
          const ang = off + (n === 1 ? 0 : (i / (n - 1) - 0.5) * arc), d = dist + num(m.step, 0) * i, p = at(d, ang);
          const f = w.spawnBot(lo + Math.random() * (hi - lo), m.name || BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)], !!m.boss);
          f.x = p.x; f.y = p.y; f.iframes = 0;
          const toMe = Math.atan2(me.y - f.y, me.x - f.x);
          f.angle = m.face === 'away' ? toMe + Math.PI : m.face === 'head' ? toMe : m.face === 'along' ? me.angle : toMe - Math.PI / 2;   // default: belly to me
          f.computeHB(); f.cos = m.boss ? f.cos : null;
          f.bot.hold = { a: f.angle, th: num(m.th, 0.05) };
          if (m.boss) { f.boss = true; f.bossSize = f.scales; }
        }
        break;
      }
      case 'release': for (const b of w.bots) b.hold = null; break;
      case 'torp': {    // a torpedo in tow
        if (me.towed) break;
        const v = num(m.v, 10), t = new Torpedo(w.newTorpedoId(), me.x, me.y, v);
        t.state = 'TOWED'; t.owner = me; me.towed = t; w.torpedoes.push(t);
        break;
      }
      case 'food': {    // a trail of food clumps ahead
        const n = Math.min(30, num(m.n, 8));
        for (let i = 0; i < n; i++) { const p = at(num(m.dist, 150) + i * num(m.step, 60), (Math.random() - 0.5) * 0.3); w.addItem(new Plankton(p.x, p.y, !!m.rich)); }
        break;
      }
    }
  }
  onMessage(c, m) {
    const w = this.world;
    const num = (v, def) => (typeof v === 'number' && Number.isFinite(v) ? v : def);
    if (m.t === 'demo') { if (process.env.DEMO === '1') this.demo(c, m); return; }
    switch (m.t) {
      case 'join': {
        if (c.fish && c.fish.alive) return;
        const name = sanitizeName(m.name);
        const hue = clamp(num(m.hue, 190), 0, 360), style = clamp(Math.floor(num(m.style, 0)), 0, STYLES.length - 1);
        const f = w.addHuman(name, hue, style);
        // equipped cosmetics, already checked against the account by the main thread
        if (m.cos && typeof m.cos === 'object') {
          const cos = {};
          for (const slot of COS_SLOTS) { const id = m.cos[slot]; if (typeof id === 'string' && COS[id] && COS[id].slot === slot) cos[slot] = id; }
          if (Object.keys(cos).length) f.cos = cos;
        }
        f.client = c; c.fish = f; c.lastFishId = f.id; c.spectate = null; c.joinedOnce = true;
        c.camX = f.x; c.camY = f.y;
        send(c, { t: 'joined', id: f.id });
        break;
      }
      case 'in': {
        c.hw = clamp(num(m.hw, c.hw), 300, 3600); c.hh = clamp(num(m.hh, c.hh), 300, 2400); readView(c, m); readAck(c, m, this.world.time);
        const f = c.fish; if (!f || !f.alive) return;
        f.ctrl.angle = num(m.a, f.ctrl.angle) % TAU;
        f.ctrl.throttle = clamp(num(m.th, 1), 0, 1);
        f.ctrl.dash = !!m.d;
        f.ctrl.aim = num(m.aim, f.ctrl.angle) % TAU;
        if (m.f) f.ctrl.fire = true;
        break;
      }
      case 'view': c.hw = clamp(num(m.hw, c.hw), 300, 3600); c.hh = clamp(num(m.hh, c.hh), 300, 2400); readView(c, m); readAck(c, m, this.world.time); break;
      case 'ping': send(c, { t: 'pong', c: num(m.c, 0) }); break;
      case 'emote': {       // already checked against the account; at most one every 1.5 s
        const f = c.fish, i = Math.floor(num(m.i, -1));
        if (!f || !f.alive || !(i >= 0 && i < EMOTES.length) || w.time - (f.emoteT ?? -9) < 1.5) break;
        f.emoteT = w.time;
        w.fx('emote', f.x, f.y, { id: f.id, i });
        break;
      }
    }
  }
  stats() {
    const ticks = Math.max(1, this.ticks), s = {
      t: 'stats', clients: this.clients.size, players: this.world.humanCount(), fish: this.world.fish.length,
      items: this.world.itemCount, sim: +(this.stepMs / ticks).toFixed(2), send: +(this.snapMs / ticks).toFixed(2),
      heap: Math.round(v8.getHeapStatistics().used_heap_size / 1048576),   // this room's JS heap, MB (memory watch)
    };
    this.stepMs = this.snapMs = 0; this.ticks = 0;
    return s;
  }
}

const room = new Room(ROOM_ID);

parentPort.on('message', msg => {
  const [type, cid] = msg;
  if (type === 'join') room.addClient(cid, msg[2]);
  else if (type === 'leave') room.removeClient(cid);
  else if (type === 'batch') {          // [cid, msg, cid, msg, ...] from the main thread
    const l = msg[2];
    for (let i = 0; i < l.length; i += 2) { const c = room.clients.get(l[i]); if (c) room.onMessage(c, l[i + 1]); }
  } else {
    const c = room.clients.get(cid); if (!c) return;
    if (type === 'msg') room.onMessage(c, msg[2]);
    else if (type === 'slow') c.slow = msg[2];
  }
  if (type === 'join') flush();          // welcome right away
});

/* ---------------- fixed 60 Hz steps ---------------- */
// DEMO=1 SLOW=k runs the sim k times slower (frame-perfect promo filming; never set in production)
const SLOW = process.env.DEMO === '1' ? Math.max(1, +process.env.SLOW || 1) : 1;
let last = performance.now(), acc = 0, statT = performance.now();
setInterval(() => {
  const now = performance.now();
  acc += (now - last) / 1000 / SLOW; last = now;
  let n = 0;
  // flush after every step: when the room catches up on 2-4 steps, the first snapshot leaves right away
  // instead of waiting for the whole batch (fewer bunched / late snapshots on the client)
  while (acc >= STEP && n < 4) { acc -= STEP; n++; room.step(); flush(); }
  if (n === 4 && acc > STEP) acc = 0;              // overloaded: drop time rather than spiral
  flush();                                         // replies sent between steps (joined, pong...)
  if (now - statT > 1000) { statT = now; parentPort.postMessage(room.stats()); }
}, 4);
parentPort.postMessage(room.stats());
