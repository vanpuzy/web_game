// Rebuilds server/vn-ip.json: the IP blocks APNIC has allocated to Viet Nam (used to show the Vietnamese guide).
//   node tools/update-vn-ip.js            (downloads the APNIC delegated list, ~4 MB)
//   node tools/update-vn-ip.js file.txt   (uses a local copy instead)
// Re-run a few times a year; restart the server afterwards.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = 'https://ftp.apnic.net/stats/apnic/delegated-apnic-latest';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', 'vn-ip.json');

const text = process.argv[2] ? fs.readFileSync(process.argv[2], 'utf8') : await (await fetch(SRC)).text();
const v4 = [], v6 = [];
for (const line of text.split('\n')) {
  const f = line.split('|');   // apnic|VN|ipv4|1.52.0.0|262144|20100212|allocated
  if (f[1] !== 'VN' || !/^(allocated|assigned)$/.test(f[6] || '')) continue;
  if (f[2] === 'ipv4') {
    const s = f[3].split('.').reduce((a, b) => a * 256 + +b, 0);
    v4.push([s, s + +f[4] - 1]);
  } else if (f[2] === 'ipv6') v6.push(f[3] + '/' + f[4]);
}
v4.sort((a, b) => a[0] - b[0]);
const merged = [];
for (const r of v4) {
  const last = merged[merged.length - 1];
  if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]); else merged.push(r);
}
if (merged.length < 100) throw new Error('too few VN blocks found, the download looks wrong');
fs.writeFileSync(OUT, JSON.stringify({ updated: new Date().toISOString().slice(0, 10), v4: merged, v6 }));
console.log(`wrote ${OUT}: ${merged.length} IPv4 ranges, ${v6.length} IPv6 prefixes`);
