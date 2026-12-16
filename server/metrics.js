// Player metrics: retention (D1 / D7), play time, runs per day and paying rate, kept in the same SQLite file as the accounts.
// A player is counted by an anonymous device id the browser / app makes once and keeps (localStorage), so visitors who
// never earn anything (and so never get a saved account) are counted too. Nothing personal is stored.
//   GET /admin/stats?key=<ADMIN_TOKEN>            -> HTML table (last 30 days)
//   GET /admin/stats?key=<ADMIN_TOKEN>&format=json
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { dayIndex, DAY_TZ_H } from '../public/shared.js';

const DATA_DIR = process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const db = new DatabaseSync(path.join(DATA_DIR, 'game.db'));   // accounts.js creates the folder and the file
// synchronous is per connection: without NORMAL here, every metrics write waited for an fsync (it was ~65% of the
// main thread's time under load: the thread that runs every socket)
db.exec(`
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 2000;
  CREATE TABLE IF NOT EXISTS m_first (did TEXT PRIMARY KEY, day INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS m_day (
    day INTEGER NOT NULL, did TEXT NOT NULL, acct TEXT, sessions INTEGER NOT NULL DEFAULT 0, runs INTEGER NOT NULL DEFAULT 0,
    play_secs INTEGER NOT NULL DEFAULT 0, online_secs INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, did));
  CREATE INDEX IF NOT EXISTS m_first_day ON m_first (day);
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, account_id TEXT NOT NULL, pack TEXT NOT NULL, usd_cents INTEGER NOT NULL, stars INTEGER NOT NULL,
    status TEXT NOT NULL, provider TEXT NOT NULL, ref TEXT, created INTEGER NOT NULL, paid INTEGER);
`);
const q = {
  first: db.prepare('INSERT OR IGNORE INTO m_first (did, day) VALUES (?, ?)'),
  touch: db.prepare(`INSERT INTO m_day (day, did, acct, sessions, runs, play_secs, online_secs) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(day, did) DO UPDATE SET acct = COALESCE(excluded.acct, acct), sessions = sessions + excluded.sessions,
      runs = runs + excluded.runs, play_secs = play_secs + excluded.play_secs, online_secs = online_secs + excluded.online_secs`),
};

export const cleanDid = (did, acctId) => (typeof did === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(did) ? did : acctId ? 'a_' + acctId : null);
// counts are summed in memory and written in one transaction every FLUSH_MS (and on exit, see flush):
// a busy room ends hundreds of lives a minute, and each used to be its own pair of writes on the main thread
const FLUSH_MS = 15000;
let pending = new Map();   // "day|did" -> [day, did, acct, sessions, runs, play, online]
const add = (did, acct, s, r, play, online) => {
  if (!did) return;
  const d = dayIndex(), k = d + '|' + did;
  let e = pending.get(k);
  if (!e) pending.set(k, e = [d, did, null, 0, 0, 0, 0]);
  if (acct) e[2] = acct;
  e[3] += s; e[4] += r; e[5] += play; e[6] += online;
};
export function flush() {
  if (!pending.size) return;
  const list = pending; pending = new Map();
  try {
    db.exec('BEGIN');
    for (const [d, did, acct, s, r, play, online] of list.values()) { q.first.run(did, d); q.touch.run(d, did, acct, s, r, Math.round(play), Math.round(online)); }
    db.exec('COMMIT');
  } catch (e) {
    console.error('metrics:', e.message);
    try { db.exec('ROLLBACK'); } catch { /* not in a transaction */ }
  }
}
setInterval(flush, FLUSH_MS).unref();
export const session = (did, acct) => add(did, acct, 1, 0, 0, 0);                        // a socket said hello
export const online = (did, acct, secs) => add(did, acct, 0, 0, 0, Math.min(secs, 86400)); // ...and closed after secs
export const run = (did, acct, secs) => add(did, acct, 0, 1, Math.min(+secs || 0, 86400), 0);   // one finished life

const pct = (a, b) => (b ? Math.round(1000 * a / b) / 10 : null);
export function report(days = 30) {
  flush();   // include what is still in memory
  const today = dayIndex(), from = today - days + 1;
  const act = db.prepare(`SELECT day, COUNT(*) AS dau, SUM(sessions) AS sessions, SUM(runs) AS runs, SUM(play_secs) AS play,
    SUM(online_secs) AS online FROM m_day WHERE day >= ? GROUP BY day`).all(from);
  const byDay = new Map(act.map(r => [r.day, r]));
  const newBy = new Map(db.prepare('SELECT day, COUNT(*) AS n FROM m_first WHERE day >= ? GROUP BY day').all(from - 7).map(r => [r.day, r.n]));
  const ret = k => new Map(db.prepare(`SELECT f.day AS day, COUNT(*) AS n FROM m_first f JOIN m_day d ON d.did = f.did AND d.day = f.day + ?
    WHERE f.day >= ? GROUP BY f.day`).all(k, from - 7).map(r => [r.day, r.n]));
  const r1 = ret(1), r7 = ret(7);
  // payments: orders are stamped in ms; a day is midnight-to-midnight at UTC+DAY_TZ_H
  const tz = DAY_TZ_H * 3600000;
  const pay = new Map(db.prepare(`SELECT CAST((paid + ?) / 86400000 AS INTEGER) AS day, COUNT(DISTINCT account_id) AS payers,
    COUNT(*) AS orders, SUM(usd_cents) AS cents FROM orders WHERE status = 'paid' AND paid IS NOT NULL GROUP BY day`).all(tz).map(r => [r.day, r]));
  const rows = [];
  for (let d = today; d >= from; d--) {
    const a = byDay.get(d) || { dau: 0, sessions: 0, runs: 0, play: 0, online: 0 }, n = newBy.get(d) || 0, p = pay.get(d);
    rows.push({
      date: new Date(d * 86400000).toISOString().slice(0, 10), dau: a.dau, new: n,
      d1: d + 1 <= today ? pct(r1.get(d) || 0, n) : null,                 // of the players first seen that day, % back the next day
      d7: d + 7 <= today ? pct(r7.get(d) || 0, n) : null,                 // ... back exactly 7 days later
      sessions: a.sessions, runs: a.runs,
      runsPerUser: a.dau ? +(a.runs / a.dau).toFixed(1) : 0,
      minPerUser: a.dau ? +(a.online / a.dau / 60).toFixed(1) : 0,         // time in the game (menu included) per player
      runSecs: a.runs ? Math.round(a.play / a.runs) : 0,                   // average life length
      payers: p ? p.payers : 0, revenueUsd: p ? p.cents / 100 : 0,
      payRate: p && a.dau ? pct(p.payers, a.dau) : 0,
    });
  }
  // all time: share of players (with an account) who ever paid
  const tot = db.prepare(`SELECT (SELECT COUNT(*) FROM m_first) AS players,
    (SELECT COUNT(DISTINCT acct) FROM m_day WHERE acct IS NOT NULL) AS accounts,
    (SELECT COUNT(DISTINCT account_id) FROM orders WHERE status = 'paid') AS payers,
    (SELECT COALESCE(SUM(usd_cents), 0) FROM orders WHERE status = 'paid') AS cents`).get();
  // average D1 / D7 over the cohorts that have had the time to come back (weighted by cohort size)
  const avg = k => { let b = 0, n = 0; for (let d = from; d <= today - k; d++) { n += newBy.get(d) || 0; b += (k === 1 ? r1 : r7).get(d) || 0; } return pct(b, n); };
  return {
    rows, d1: avg(1), d7: avg(7),
    total: { players: tot.players, accounts: tot.accounts, payers: tot.payers, revenueUsd: tot.cents / 100, payRate: pct(tot.payers, tot.accounts) },
  };
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export function reportHTML(r) {
  const f = v => (v === null ? '–' : v);
  const cols = [['date', 'Ngày'], ['dau', 'Người chơi'], ['new', 'Mới'], ['d1', 'D1 %'], ['d7', 'D7 %'], ['sessions', 'Lượt vào'],
    ['runs', 'Ván chơi'], ['runsPerUser', 'Ván/người'], ['minPerUser', 'Phút/người'], ['runSecs', 'Giây/ván'], ['payers', 'Người trả'],
    ['payRate', 'Trả tiền %'], ['revenueUsd', 'Doanh thu $']];
  const t = r.total;
  return `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Jabfish stats</title><style>body{font-family:system-ui,sans-serif;background:#071a28;color:#e6f4fb;margin:20px}
table{border-collapse:collapse;font-size:14px}th,td{padding:6px 10px;border-bottom:1px solid #1d3a4e;text-align:right}th{color:#8fd3f0;position:sticky;top:0;background:#071a28}
td:first-child,th:first-child{text-align:left}.k{display:inline-block;margin:0 18px 14px 0}.k b{display:block;font-size:26px;color:#ffd76a}
p{color:#9fc3d6;font-size:13px;max-width:900px}</style></head><body><h2>Jabfish · số liệu người chơi</h2>
<div class="k"><b>${f(r.d1)}%</b>D1 trung bình (30 ngày)</div><div class="k"><b>${f(r.d7)}%</b>D7 trung bình</div>
<div class="k"><b>${t.players}</b>người chơi (thiết bị)</div><div class="k"><b>${t.payers}</b>người đã trả tiền</div>
<div class="k"><b>${f(t.payRate)}%</b>tỉ lệ trả tiền / tài khoản</div><div class="k"><b>$${t.revenueUsd}</b>tổng doanh thu</div>
<table><tr>${cols.map(c => `<th>${c[1]}</th>`).join('')}</tr>
${r.rows.map(x => `<tr>${cols.map(c => `<td>${esc(f(x[c[0]]))}</td>`).join('')}</tr>`).join('\n')}</table>
<p>Ngày tính theo giờ Việt Nam. D1 % / D7 % = trong số người chơi <i>lần đầu</i> vào ngày đó, bao nhiêu % quay lại sau đúng 1 / 7 ngày
(trống = chưa đủ ngày). Phút/người = thời gian mở game (cả menu). Giây/ván = thời gian sống trung bình một ván.
Trả tiền % = số người trả tiền trong ngày / người chơi trong ngày.</p></body></html>`;
}
