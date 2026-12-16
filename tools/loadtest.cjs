// usage: node tools/loadtest.cjs [players=150] [ws://host:port/ws] [seconds=60]   (point it at a TEST server: it creates accounts)
// N fake players: connect, join, swim randomly (30 inputs/s), rejoin after death; reports bytes received
const WebSocket = require('ws');
const N = +process.argv[2] || 150, URL = process.argv[3] || 'ws://localhost:3123/ws', SECS = +process.argv[4] || 60;
const WS_URL = URL + (URL.includes('?') ? '&' : '?') + 'v=2';   // like the current web client: JSON merged into the snapshot frame
let bytes = 0, msgs = 0, open = 0, deaths = 0, closed = 0;
const bots = [];
for (let i = 0; i < N; i++) setTimeout(() => {
  const ws = new WebSocket(WS_URL); const b = { ws, a: Math.random() * 6.28, t: 0 }; bots.push(b);
  ws.on('open', () => { open++; ws.send(JSON.stringify({ t: 'hello', token: 'loadtest' + i + 'x'.repeat(20) })); ws.send(JSON.stringify({ t: 'join', name: 'LT' + i, hue: 190, style: 0 })); });
  ws.on('message', (d, bin) => { bytes += bin ? d.byteLength : d.length; msgs++;
    if (!bin) { const s = d.toString(); if (s.includes('"t":"died"')) { deaths++; setTimeout(() => ws.readyState === 1 && ws.send(JSON.stringify({ t: 'join', name: 'LT' + i, hue: 190, style: 0 })), 2000); } } });
  ws.on('close', () => closed++);
}, i * 20);
setInterval(() => { for (const b of bots) if (b.ws.readyState === 1) {
  b.a += (Math.random() - 0.5) * 0.3;
  b.ws.send(JSON.stringify({ t: 'in', a: +b.a.toFixed(3), th: 0.8, d: Math.random() < 0.05 ? 1 : 0, f: Math.random() < 0.01 ? 1 : 0, aim: +b.a.toFixed(3), hw: 1100, hh: 700 }));
} }, 33);
let last = 0;
setInterval(async () => {
  const kbs = (bytes - last) / 1024 / 5; last = bytes;
  let h = ''; try { h = JSON.stringify((await (await fetch(URL.replace('ws', 'http').replace('/ws', '/health'))).json()).rooms); } catch (e) {}
  console.log(`open ${open} closed ${closed} deaths ${deaths} | in ${kbs.toFixed(0)} KB/s total, ${(kbs / Math.max(1, open - closed)).toFixed(1)} KB/s per player | ${h}`);
}, 5000);
setTimeout(() => process.exit(0), SECS * 1000);
