// Is this IP in Viet Nam? Looks it up in server/vn-ip.json (APNIC allocations, rebuild with tools/update-vn-ip.js).
// Only used to pick the guide language, so an occasional miss (VPN, roaming) just shows English.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

let V4 = [], V6 = [];
try {
  const d = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'vn-ip.json'), 'utf8'));
  V4 = d.v4;
  V6 = d.v6.map(s => { const [a, len] = s.split('/'); return [v6Big(a), BigInt(+len)]; });
} catch (e) { console.warn('geo: server/vn-ip.json missing or broken, everyone gets the English guide'); }

function v6Big(a) {
  let [head, tail = ''] = a.split('::');
  const h = head ? head.split(':') : [], t = a.includes('::') ? (tail ? tail.split(':') : []) : [];
  const parts = [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  return parts.reduce((n, p) => (n << 16n) | BigInt(parseInt(p, 16) || 0), 0n);
}
function inV4(ip) {
  const x = ip.split('.').reduce((a, b) => a * 256 + +b, 0);
  let lo = 0, hi = V4.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (x < V4[m][0]) hi = m - 1; else if (x > V4[m][1]) lo = m + 1; else return true;
  }
  return false;
}
function inV6(ip) {
  const x = v6Big(ip);
  for (const [base, len] of V6) if ((x >> (128n - len)) === (base >> (128n - len))) return true;
  return false;
}

// the player's IP: behind Caddy (a local proxy) it is the last X-Forwarded-For entry, which Caddy itself wrote
export function clientIp(req) {
  let ip = req.socket.remoteAddress || '';
  const local = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  if (local && xff.length) ip = xff[xff.length - 1];
  return ip.replace(/^::ffff:(?=\d+\.)/, '');
}

export function isVN(ip) {
  const v = net.isIP(ip);
  return v === 4 ? inV4(ip) : v === 6 ? inV6(ip) : false;
}
