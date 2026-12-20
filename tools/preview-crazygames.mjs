// Preview the CrazyGames build on your own machine, inside a frame of the sizes CrazyGames reviews games at.
//   1. npm start                      (the game server, http://localhost:3000)
//   2. npm run preview:crazygames     (builds dist/crazygames for localhost, serves it, http://localhost:8080)
// The SDK runs in its 'local' mode on localhost: ads show as a text overlay, the user calls return demo data.
// The page's buttons set the iframe size and the SDK's local test switches (?muteAudio, ?disableChat, demo users...).
//   --port=8080   another port for this preview page
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, normalize, extname, sep } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist', 'crazygames');
const port = +((process.argv.find(a => a.startsWith('--port=')) || '').slice(7)) || 8080;

const b = spawnSync(process.execPath, [join(root, 'tools', 'build-crazygames.mjs'), '--server=http://localhost:3000'], { stdio: 'inherit' });
if (b.status !== 0) process.exit(b.status || 1);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

// the frame page: sizes from https://docs.crazygames.com/requirements/gameplay/ (readable content)
const SIZES = [
  ['Desktop 907×510', 907, 510], ['Desktop 1216×684', 1216, 684], ['Desktop 1077×606', 1077, 606], ['Desktop 821×462', 821, 462],
  ['Fullscreen 1366×768', 1366, 768], ['Fullscreen 1280×720', 1280, 720], ['Fullscreen 1536×864', 1536, 864], ['Fullscreen 1920×1080', 1920, 1080],
  ['Mobile 800×450', 800, 450], ['Tablet 1080×607', 1080, 607], ['Phone portrait 390×844', 390, 844],
];
const OPTS = [
  ['muteAudio=true', 'Mute audio (CrazyGames setting)'], ['disableChat=true', 'Disable chat (CrazyGames setting)'],
  ['user_account_available=false', 'No CrazyGames accounts'], ['user_response=user1', 'Logged in as demo user1'],
  ['user_response=user2', 'Logged in as demo user2'], ['user_response=logged_out', 'Guest (logged out)'],
];
const page = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>CrazyGames preview · Jabfish</title>
<style>
  body{margin:0;background:#0c0d14;color:#ddd;font:14px system-ui,sans-serif}
  header{padding:10px 14px;background:#161827;display:flex;flex-wrap:wrap;gap:6px;align-items:center;position:sticky;top:0;z-index:1}
  header b{color:#a98cff;margin-right:8px} button{background:#262a40;color:#ddd;border:1px solid #3a3f5c;border-radius:6px;padding:5px 9px;cursor:pointer}
  button.on{background:#6c47ff;border-color:#6c47ff;color:#fff} label{margin-right:10px;white-space:nowrap}
  .row{width:100%;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
  main{padding:18px;display:flex;justify-content:center} #wrap{background:#000;box-shadow:0 0 0 1px #333,0 10px 40px #0008}
  iframe{display:block;border:0} #info{color:#888;font-size:12px}
</style></head><body>
<header>
  <div class="row"><b>CrazyGames preview</b>${SIZES.map(([n, w, h], i) => `<button data-s="${i}">${n}</button>`).join('')}</div>
  <div class="row">${OPTS.map(([q, n]) => `<label><input type="checkbox" data-q="${q}"> ${n}</label>`).join('')}
    <button id="reload">↻ Reload game</button><button id="clear">Clear saved data (new player)</button>
    <span id="info"></span></div>
</header>
<main><div id="wrap"><iframe id="g" allow="autoplay; fullscreen; gamepad"></iframe></div></main>
<script>
  const SIZES = ${JSON.stringify(SIZES)}, g = document.getElementById('g');
  let s = +(localStorage.getItem('cgp_size') || 0);
  const qs = () => [...document.querySelectorAll('[data-q]')].filter(c => c.checked).map(c => c.dataset.q);
  function load() {
    const [n, w, h] = SIZES[s]; g.width = w; g.height = h;
    document.querySelectorAll('[data-s]').forEach(b => b.classList.toggle('on', +b.dataset.s === s));
    const q = qs(); g.src = '/game/index.html' + (q.length ? '?' + q.join('&') : '');
    document.getElementById('info').textContent = n + ' · devicePixelRatio ' + devicePixelRatio + (devicePixelRatio !== 1 ? ' (CrazyGames checks at 1: set browser zoom so it reads 1)' : '');
  }
  document.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { s = +b.dataset.s; localStorage.setItem('cgp_size', s); load(); });
  document.querySelectorAll('[data-q]').forEach(c => c.onchange = () => {
    if (c.checked && c.dataset.q.startsWith('user_response')) document.querySelectorAll('[data-q^="user_response"]').forEach(o => { if (o !== c) o.checked = false; });
    load();
  });
  document.getElementById('reload').onclick = load;
  // the game keeps its player token, language, quality... in localStorage (same origin as this page): wipe = a first visit
  document.getElementById('clear').onclick = () => { const keep = localStorage.getItem('cgp_size'); localStorage.clear(); localStorage.setItem('cgp_size', keep || 0); document.cookie = 'spearfish_guided=; max-age=0; path=/'; load(); };
  load();
</script></body></html>`;

http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/' || url === '/index.html') { res.writeHead(200, { 'content-type': TYPES['.html'], 'cache-control': 'no-store' }); res.end(page); return; }
  if (!url.startsWith('/game/')) { res.writeHead(404); res.end('not found'); return; }
  const f = normalize(join(out, url.slice(6)));
  if (!(f + sep).startsWith(out + sep) && f !== out) { res.writeHead(403); res.end(); return; }
  const file = existsSync(f) && statSync(f).isDirectory() ? join(f, 'index.html') : f;
  if (!existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(readFileSync(file));
}).listen(port, '127.0.0.1', () => {
  console.log(`\nCrazyGames preview: http://localhost:${port}`);
  console.log('Needs the game server running too: npm start (http://localhost:3000)');
});
