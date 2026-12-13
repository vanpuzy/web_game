// Copies the web client (../public) into www/ for the app, and writes www/config.js with the game server's address.
//   SPEARFISH_SERVER=https://play.example.com npm run sync
// Without it, the address in server.txt is used (one line, e.g. http://192.168.1.10:3000 to test on your Wi-Fi).
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '..', 'public'), out = join(here, 'www');
const fileUrl = join(here, 'server.txt');
let server = (process.env.SPEARFISH_SERVER || (existsSync(fileUrl) ? readFileSync(fileUrl, 'utf8') : '')).trim().replace(/\/+$/, '');
if (!/^https?:\/\/[^\s/]+$/.test(server)) {
  console.error('Set the game server address: SPEARFISH_SERVER=https://your-server or put it in mobile/server.txt');
  process.exit(1);
}
if (server.startsWith('http://')) console.warn('Note: http:// is for testing only. Use https:// (wss) for the store release.');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(src, out, { recursive: true });
writeFileSync(join(out, 'config.js'), `window.SPEARFISH_SERVER = ${JSON.stringify(server)};\n`);
// load config.js before the game, and make paths relative to the app bundle
const idx = join(out, 'index.html');
let html = readFileSync(idx, 'utf8');
html = html.replace('<script type="module" src="/client.js"></script>', '<script src="config.js"></script>\n<script type="module" src="client.js"></script>');
if (!html.includes('config.js')) { console.error('index.html: could not find the client.js script tag'); process.exit(1); }
writeFileSync(idx, html);
console.log(`www/ ready · server ${server}`);
