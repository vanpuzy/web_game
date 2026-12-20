// Builds the CrazyGames version of the game: dist/crazygames/ (the files) and dist/jabfish-crazygames.zip (to upload).
//   npm run build:crazygames                      (server address from CRAZYGAMES_SERVER, else PUBLIC_URL, in .env or the shell)
//   CRAZYGAMES_SERVER=https://play.example.com npm run build:crazygames
//   npm run build:crazygames:local                (test copy for http://localhost:3000, any shell)
// The website itself is unchanged: the server keeps serving public/ as it is. This copy differs only in that it
//   - loads the CrazyGames SDK and sets window.SPEARFISH_PLATFORM = 'crazygames' (public/crazygames.js switches on:
//     CrazyGames ads instead of AdSense, CrazyGames accounts instead of Facebook / TikTok, no card payments, no outside links)
//   - connects to the game server at its https address (window.SPEARFISH_SERVER), since CrazyGames hosts the files
//   - uses relative paths only (CrazyGames serves the game from a sub-folder)
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, sep } from 'node:path';
import zlib from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'public'), dist = join(root, 'dist'), out = join(dist, 'crazygames'), zipPath = join(dist, 'jabfish-crazygames.zip');
const SDK = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';

// --server=<address> (used by npm run build:crazygames:local) beats the env vars
const arg = (process.argv.find(a => a.startsWith('--server=')) || '').slice(9);
const server = String(arg || process.env.CRAZYGAMES_SERVER || process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
// http://localhost:3000 is allowed for trying the build on your own machine (the SDK runs in 'local' mode there)
const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(server);
if (local) console.warn('Local test build (http://localhost): rebuild with the https server address before uploading.');
if (!local && !/^https:\/\/[^\s/]+$/.test(server)) {
  console.error('Set the game server\'s https address: CRAZYGAMES_SERVER=https://your-server (or PUBLIC_URL in .env).\n' +
    'CrazyGames pages are https, so the game must reach the server over wss (https).');
  process.exit(1);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
// the PWA files are for the website (install to home screen); not needed inside CrazyGames' frame
const skip = new Set(['manifest.webmanifest']);
cpSync(src, out, { recursive: true, filter: f => !skip.has(relative(src, f)) });
writeFileSync(join(out, 'config.js'),
  `window.SPEARFISH_PLATFORM = 'crazygames';\nwindow.SPEARFISH_SERVER = ${JSON.stringify(server)};\n`);

const idx = join(out, 'index.html');
let html = readFileSync(idx, 'utf8');
const tag = '<script type="module" src="/client.js"></script>';
if (!html.includes(tag)) { console.error('index.html: could not find the client.js script tag'); process.exit(1); }
html = html.replace(tag, `<script src="${SDK}"></script>\n<script src="config.js"></script>\n<script type="module" src="client.js"></script>`);
html = html.replace(/<link rel="manifest"[^>]*>\n?/, '');
html = html.replace(/(href|src)="\/(?!\/)/g, '$1="');       // "/icon-192.png" -> "icon-192.png"
writeFileSync(idx, html);

// zip (stored paths with forward slashes, deflated); Node has no zip writer built in, so a small one
const files = [];
(function walk(d) { for (const n of readdirSync(d)) { const f = join(d, n); statSync(f).isDirectory() ? walk(f) : files.push(f); } })(out);
const parts = [], central = []; let off = 0;
for (const f of files) {
  const name = Buffer.from(relative(out, f).split(sep).join('/')), data = readFileSync(f), comp = zlib.deflateRawSync(data, { level: 9 });
  const crc = zlib.crc32(data), local = Buffer.alloc(30), cen = Buffer.alloc(46);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(0, 10); local.writeUInt32LE(crc, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
  cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(8, 10);
  cen.writeUInt32LE(0, 12); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(data.length, 24);
  cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(off, 42);
  parts.push(local, name, comp); central.push(cen, name);
  off += 30 + name.length + comp.length;
}
const cenBuf = Buffer.concat(central), end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(off, 16);
writeFileSync(zipPath, Buffer.concat([...parts, cenBuf, end]));

const kb = n => (n / 1024).toFixed(0) + ' KB';
console.log(`dist/crazygames/ ready · ${files.length} files · server ${server}`);
console.log(`upload: dist/jabfish-crazygames.zip (${kb(statSync(zipPath).size)})`);
