// Films Spearfish.io trailers from a DEMO=1 server: vertical 1080x1920, logo + captions + "play" call to action.
// usage: node film.js <scene> [outDir]     scenes: t1 t2 t3 v1 v2 v3
const puppeteer = require('puppeteer-core');
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const K = 4;                                  // slow-motion factor: server SLOW must match
const sleep = ms => new Promise(r => setTimeout(r, ms * K));   // all waits are in game time
const SCENE = process.argv[2] || 'v1', OUT = process.argv[3] || path.join(__dirname, 'videos');
const URL = 'http://localhost:3123/?promo';
const SITE = 'spearfish.io';

// ---------- in-page recorder: game canvas + logo + captions + call to action ----------
function installRecorder(SITE) {
  const W = 1080, H = 1920;
  const rr = (g, x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  const logo = (g, cx, cy, size, a = 1) => {
    g.save(); g.globalAlpha = a; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `900 ${size}px "Segoe UI",sans-serif`;
    const w1 = g.measureText('Spearfish').width, w2 = g.measureText('.io').width, x0 = cx - (w1 + w2) / 2;
    g.shadowColor = 'rgba(0,200,255,0.8)'; g.shadowBlur = size * 0.35;
    g.lineWidth = size * 0.12; g.strokeStyle = 'rgba(0,15,35,0.9)'; g.textAlign = 'left';
    g.strokeText('Spearfish', x0, cy); g.strokeText('.io', x0 + w1, cy);
    const gr = g.createLinearGradient(0, cy - size / 2, 0, cy + size / 2); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#bdf4ff');
    g.fillStyle = gr; g.fillText('Spearfish', x0, cy); g.fillStyle = '#4fe3ff'; g.fillText('.io', x0 + w1, cy);
    // a little spear under the word
    g.shadowBlur = 0; g.strokeStyle = '#ffd35c'; g.lineWidth = size * 0.07; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x0 + size * 0.1, cy + size * 0.62); g.lineTo(x0 + w1 + w2 - size * 0.25, cy + size * 0.62); g.stroke();
    g.fillStyle = '#ffd35c'; g.beginPath(); g.moveTo(x0 + w1 + w2 + size * 0.05, cy + size * 0.62); g.lineTo(x0 + w1 + w2 - size * 0.3, cy + size * 0.48); g.lineTo(x0 + w1 + w2 - size * 0.3, cy + size * 0.76); g.closePath(); g.fill();
    g.restore();
  };
  const textBox = (g, lines, cy, a, accent) => {   // lines: [[text, size, color]]
    g.save(); g.globalAlpha = a; g.textAlign = 'center'; g.textBaseline = 'middle';
    let w = 0, h = 40; for (const [t, s] of lines) { g.font = `900 ${s}px "Segoe UI",sans-serif`; w = Math.max(w, g.measureText(t).width); h += s * 1.25; }
    w = Math.min(W - 60, w + 90);
    rr(g, W / 2 - w / 2, cy - h / 2, w, h, 36); g.fillStyle = 'rgba(2,16,34,0.82)'; g.fill();
    g.lineWidth = 5; g.strokeStyle = accent || 'rgba(79,227,255,0.85)'; g.stroke();
    let y = cy - h / 2 + 20;
    for (const [t, s, col] of lines) { y += s * 0.625; g.font = `900 ${s}px "Segoe UI",sans-serif`; g.lineWidth = s * 0.14; g.strokeStyle = 'rgba(0,10,25,0.9)'; g.strokeText(t, W / 2, y); g.fillStyle = col || '#fff'; g.fillText(t, W / 2, y); y += s * 0.625; }
    g.restore();
  };
  window.REC = {
    caps: [], endAt: 0,
    start() {
      const g = game.ctx; this.on = true; this.t0 = performance.now(); this.next = 0; this.nf = 0;
      const draw = () => {
        if (!this.on) return;
        const now = (performance.now() - this.t0) / 1000;
        g.save(); g.setTransform(game.canvas.width / W, 0, 0, game.canvas.height / H, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.shadowBlur = 0;
        // top: logo on a soft dark band
        const tg = g.createLinearGradient(0, 0, 0, 330); tg.addColorStop(0, 'rgba(0,8,22,0.8)'); tg.addColorStop(1, 'rgba(0,8,22,0)');
        g.fillStyle = tg; g.fillRect(0, 0, W, 330);
        logo(g, W / 2, 130, 104);
        // captions
        for (const c of this.caps) {
          const t = now - c.at; if (t < 0 || t > c.dur) continue;
          const a = Math.min(1, t / 0.25, (c.dur - t) / 0.3), pop = c.top ? 1 + Math.max(0, 0.3 - t) * 0.6 : 1;
          g.save(); g.translate(W / 2, c.y); g.scale(pop, pop); g.translate(-W / 2, -c.y);
          textBox(g, c.lines, c.y, a, c.accent); g.restore();
        }
        // bottom: call to action
        const bg = g.createLinearGradient(0, H - 360, 0, H); bg.addColorStop(0, 'rgba(0,8,22,0)'); bg.addColorStop(1, 'rgba(0,8,22,0.85)');
        g.fillStyle = bg; g.fillRect(0, H - 360, W, 360);
        const ps = 1 + 0.035 * Math.sin(now * 5);
        g.save(); g.translate(W / 2, H - 170); g.scale(ps, ps);
        rr(g, -390, -62, 780, 124, 62); const cg = g.createLinearGradient(0, -62, 0, 62); cg.addColorStop(0, '#ffe27a'); cg.addColorStop(1, '#ffab2e'); g.fillStyle = cg; g.fill();
        g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#1a1000'; g.font = '900 54px "Segoe UI",sans-serif';
        g.fillText(`▶  PLAY FREE  ·  ${SITE}`, 0, 3); g.restore();
        // end card
        if (this.endAt && now > this.endAt) {
          const a = Math.min(1, (now - this.endAt) / 0.5);
          g.fillStyle = `rgba(0,8,22,${0.82 * a})`; g.fillRect(0, 0, W, H);
          logo(g, W / 2, 760, 150, a);
          g.save(); g.globalAlpha = a; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.font = '800 60px "Segoe UI",sans-serif'; g.fillStyle = '#e8fbff'; g.fillText('Play free in your browser', W / 2, 980);
          g.font = '900 112px "Segoe UI",sans-serif'; g.fillStyle = '#4fe3ff'; g.shadowColor = 'rgba(0,200,255,0.7)'; g.shadowBlur = 30; g.fillText(SITE, W / 2, 1130);
          g.shadowBlur = 0; g.font = '700 44px "Segoe UI",sans-serif'; g.fillStyle = '#9fd8ea'; g.fillText('No download  ·  PC & mobile', W / 2, 1265);
          g.restore();
        }
        g.restore();
        // grab exactly 30 frames per second of (slowed) game time
        if (now >= this.next) {
          let reps = 0; while (now >= this.next) { this.next += 1 / 30; reps++; }
          this.nf += reps; window.pushFrame(game.canvas.toDataURL('image/jpeg', 0.93), reps);
        }
      };
      const orig = game.frame.bind(game); game.frame = now => { orig(now); draw(); };
    },
    now() { return (performance.now() - this.t0) / 1000; },
    cap(lines, dur, opts = {}) { this.caps.push({ lines, dur, at: this.now(), y: opts.y || (opts.top ? 480 : 1420), top: !!opts.top, accent: opts.accent }); },
    end() { this.endAt = this.now(); },
    async stop() {
      this.on = false; return this.nf;
    },
  };
  // steering helpers (screen-space cursor: direction = heading, distance = throttle)
  window.aimAng = (a, d = 420) => { game.input.mx = game.w / 2 + Math.cos(a) * d; game.input.my = game.h / 2 + Math.sin(a) * d; };
  window.aimAt = (x, y, d = 420) => { const P = game.player; if (P) aimAng(Math.atan2(y - P.y, x - P.x), d); };
  window.others = () => game.fish.filter(f => f !== game.player && f.alive);
  // the belly of fish f, from the outside (a point just off the belly side)
  window.bellyOf = (f, out = 0.5) => { const nx = -Math.sin(f.angle), ny = Math.cos(f.angle); return { x: f.x + nx * f.R * (0.32 + out), y: f.y + ny * f.R * (0.32 + out) }; };
  window.demo = o => game.sendJSON({ t: 'demo', ...o });
}

// ---------- scenes ----------
const SCENES = {
  // Tutorial 1: move, eat, boost, belly kill
  async t1(p) {
    await p.evaluate(() => { demo({ op: 'me', n: 25, god: true }); demo({ op: 'clear', r: 2600 }); });
    await sleep(400);
    await p.evaluate(() => { demo({ op: 'food', n: 14, dist: 160, step: 55 }); REC.start(); REC.cap([['HOW TO PLAY', 96, '#ffd35c']], 2.2, { top: true, accent: '#ffd35c' }); });
    await steer(p, 2200, t => `aimAng(game.player.angle + Math.sin(${t} * 2) * 0.15, 330)`);
    await p.evaluate(() => REC.cap([['Move your mouse to swim', 62], ['Eat glowing food to grow', 46, '#7fe7ff']], 3.6));
    await steer(p, 3600, t => `aimAng(game.player.angle + Math.sin(${t} * 1.6) * 0.35, 330)`);
    await p.evaluate(() => { REC.cap([['Hold click to BOOST', 66], ['It burns a little of your size', 44, '#7fe7ff']], 3.2); game.input.dashMouse = true; });
    await steer(p, 2600, t => `aimAng(game.player.angle + Math.sin(${t} * 1.2) * 0.25, 420)`);
    await p.evaluate(() => { game.input.dashMouse = false; demo({ op: 'clear', r: 2600 }); demo({ op: 'spawn', n: 1, lo: 9, hi: 9, dist: 520, th: 0.12 }); });
    await sleep(300);
    await p.evaluate(() => REC.cap([['Stab the ORANGE BELLY', 66, '#ffb26b'], ['of smaller fish = instant kill', 46, '#ffe0c0']], 4.2, { accent: '#ff9a4d' }));
    await hunt(p, 4200, { dash: true });
    await p.evaluate(() => { demo({ op: 'clear', r: 2600 }); demo({ op: 'me', n: 20, god: true }); demo({ op: 'spawn', n: 1, lo: 260, hi: 260, dist: 620, th: 0.1 }); });
    await sleep(300);
    await p.evaluate(() => REC.cap([['Red names are BIGGER', 64, '#ff9c8c'], ['Nibble their belly to steal scales!', 46, '#ffe0c0']], 5, { accent: '#ff6b5c' }));
    await nibble(p, 5200);
    await p.evaluate(() => REC.end()); await sleep(3000);
  },
  // Tutorial 2: small fish vs big fish
  async t2(p) {
    await p.evaluate(() => { demo({ op: 'me', n: 15, god: true }); demo({ op: 'clear', r: 2800 }); demo({ op: 'spawn', n: 1, lo: 320, hi: 320, dist: 700, th: 0.1 }); });
    await sleep(500);
    await p.evaluate(() => { REC.start(); REC.cap([['SMALL? STILL DANGEROUS', 80, '#ffd35c']], 2.4, { top: true, accent: '#ffd35c' }); });
    await steer(p, 1200, () => `const f = others()[0]; if (f) { const b = bellyOf(f, 1.6); aimAt(b.x, b.y, 300); }`);
    await p.evaluate(() => REC.cap([['Get to the belly side', 62], ['the orange patch', 46, '#ffb26b']], 2.6));
    await steer(p, 2400, () => `const f = others()[0]; if (f) { const b = bellyOf(f, 1.2); aimAt(b.x, b.y, 380); }`);
    await p.evaluate(() => REC.cap([['Stab it again and again', 62], ['each hit knocks off 12% of the giant', 44, '#7fe7ff']], 5.5));
    await nibble(p, 7000);
    await p.evaluate(() => REC.cap([['Grab the scales it drops', 62, '#9fffc8']], 3));
    await steer(p, 3000, () => `const it = game.items.filter(i => i.kind === 'orb').sort((a, b) => Math.hypot(a.x - game.player.x, a.y - game.player.y) - Math.hypot(b.x - game.player.x, b.y - game.player.y))[0]; if (it) aimAt(it.x, it.y, 380);`);
    await p.evaluate(() => REC.end()); await sleep(3000);
  },
  // Tutorial 3: torpedoes
  async t3(p) {
    await p.evaluate(() => { demo({ op: 'me', n: 40, god: true }); demo({ op: 'clear', r: 2800 }); demo({ op: 'torp', v: 15 }); demo({ op: 'spawn', n: 1, lo: 14, hi: 14, dist: 560, th: 0.05, face: 'along' }); });
    await sleep(700);
    await p.evaluate(() => { REC.start(); REC.cap([['TORPEDOES 🚀', 92, '#ffd35c']], 2.2, { top: true, accent: '#ffd35c' }); });
    await steer(p, 1800, t => `aimAng(game.player.angle + Math.sin(${t} * 2) * 0.2, 300)`);
    await p.evaluate(() => REC.cap([['Swim into a torpedo to tow it', 58], ['it needs as many scales as its number', 42, '#7fe7ff']], 3.4));
    await steer(p, 3400, () => `const f = others()[0]; if (f) aimAt(f.x, f.y, 250);`);
    await p.evaluate(() => REC.cap([['Right-click or SPACE to fire', 60, '#ffb26b'], ['a hit knocks off that many scales', 42, '#ffe0c0']], 4, { accent: '#ff9a4d' }));
    await steer(p, 700, () => `const f = others()[0]; if (f) aimAt(f.x, f.y, 250);`);
    await p.evaluate(() => { game.input.firePressed = true; });
    await steer(p, 3300, () => `const f = others()[0]; if (f) aimAt(f.x, f.y, 250); else aimAng(game.player.angle, 250);`);
    await p.evaluate(() => REC.end()); await sleep(3000);
  },
  // Viral 1: a giant charges through a school: multi kill
  async v1(p) {
    await p.evaluate(() => { game.zoomK = 1.45; demo({ op: 'me', n: 200, god: true }); demo({ op: 'clear', r: 3200 }); });
    await sleep(600);
    await p.evaluate(() => { window.H0 = game.player.angle; demo({ op: 'spawn', n: 8, lo: 8, hi: 30, dist: 380, step: 270, arc: 0, th: 0 }); });
    await sleep(400);
    await p.evaluate(() => { REC.start(); REC.cap([['1 GIANT vs A WHOLE SCHOOL', 74, '#ffd35c'], ['watch this 😳', 52, '#fff']], 2.8, { top: true, accent: '#ffd35c' }); });
    await steer(p, 900, () => `aimAng(game.player.angle, 250)`);
    await steer(p, 8000, () => `const P = game.player; game.input.dashMouse = true; const ahead = others().filter(f => f.scales < P.scales && Math.cos(Math.atan2(f.y - P.y, f.x - P.x) - H0) > 0.3).sort((a, b) => Math.hypot(a.x - P.x, a.y - P.y) - Math.hypot(b.x - P.x, b.y - P.y))[0]; if (ahead) aimAt(ahead.x, ahead.y, 420); else aimAng(H0, 420); window.SP = (window.SP || []).concat([Math.round(Math.hypot(P.x - (window.LX ?? P.x), P.y - (window.LY ?? P.y)) * 25)]); window.LX = P.x; window.LY = P.y;`);
    await p.evaluate(() => { game.input.dashMouse = false; }); await p.evaluate(() => REC.cap([[game.myKills + ' KILLS IN A ROW 🔥', 84, '#ffd35c']], 3, { top: true, accent: '#ffd35c' }));
    console.log('kills', await p.evaluate(() => game.myKills));
    await steer(p, 2000, () => `const it = game.items.filter(i => i.kind === 'orb')[0]; if (it) aimAt(it.x, it.y, 300);`);
    await p.evaluate(() => REC.end()); await sleep(3000);
  },
  // Viral 2: a tiny fish brings down a 700-scale boss
  async v2(p) {
    await p.evaluate(() => { demo({ op: 'me', n: 12, god: true }); demo({ op: 'clear', r: 3400 }); demo({ op: 'spawn', n: 1, lo: 700, hi: 700, dist: 820, th: 0.08, boss: true, name: 'MEGALODON' }); });
    await sleep(600);
    await p.evaluate(() => { REC.start(); REC.cap([['12 scales vs 700 😱', 90, '#ffd35c'], ['can a tiny fish win?', 52, '#fff']], 3, { top: true, accent: '#ffd35c' }); });
    await steer(p, 1600, () => `const f = others().sort((a, b) => b.R - a.R)[0]; if (f) { const b = bellyOf(f, 1.4); aimAt(b.x, b.y, 380); }`);
    await nibble(p, 17000, { eatBetween: true });
    await p.evaluate(() => REC.cap([['GIANT SLAYER 🏆', 90, '#ffd35c']], 2.6, { top: true, accent: '#ffd35c' }));
    await steer(p, 2600, () => `const it = game.items.filter(i => i.kind === 'orb')[0]; if (it) aimAt(it.x, it.y, 300);`);
    await p.evaluate(() => REC.end()); await sleep(3000);
  },
  // Viral 3: torpedo snipes
  async v3(p) {
    await p.evaluate(() => { demo({ op: 'me', n: 60, god: true }); demo({ op: 'clear', r: 3200 }); demo({ op: 'torp', v: 15 }); demo({ op: 'spawn', n: 3, lo: 10, hi: 15, dist: 600, arc: 1.4, th: 0.05, face: 'along' }); });
    await sleep(700);
    await p.evaluate(() => { REC.start(); REC.cap([['TORPEDO SNIPER 🎯', 90, '#ffd35c']], 2.4, { top: true, accent: '#ffd35c' }); });
    for (let k = 0; k < 3; k++) {
      await steer(p, 1300, () => `const f = others().sort((a, b) => Math.hypot(a.x - game.player.x, a.y - game.player.y) - Math.hypot(b.x - game.player.x, b.y - game.player.y))[0]; if (f) aimAt(f.x, f.y, 260);`);
      await p.evaluate(() => { game.input.firePressed = true; });
      await steer(p, 1300, () => `aimAng(game.player.angle, 260)`);
      await p.evaluate(k => { if (k < 2) demo({ op: 'torp', v: 15 }); }, k);
    }
    await steer(p, 1500, () => `const it = game.items.filter(i => i.kind === 'orb')[0]; if (it) aimAt(it.x, it.y, 300);`);
    await p.evaluate(() => REC.end()); await sleep(3000);
  },
};

// run a steering expression every 40 ms for ms milliseconds (t = seconds since start)
async function steer(p, ms, expr) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms * K) { const t = (Date.now() - t0) / 1000 / K; await p.evaluate("{" + expr(t) + "}"); await new Promise(r => setTimeout(r, 40 * K)); }
}
// go for the nearest smaller fish's belly (approach from its belly side, then straight in)
async function hunt(p, ms, opts = {}) {
  await steer(p, ms, () => `(() => {
    const P = game.player; if (!P) return; game.input.dashMouse = ${!!opts.dash};
    const fs = others().filter(f => f.scales < P.scales).sort((a, b) => Math.hypot(a.x - P.x, a.y - P.y) - Math.hypot(b.x - P.x, b.y - P.y));
    const f = fs[0]; if (!f) { game.input.dashMouse = false; aimAng(P.angle, 300); return; }
    const nx = -Math.sin(f.angle), ny = Math.cos(f.angle), side = (P.x - f.x) * nx + (P.y - f.y) * ny;
    const b = side > f.R * 0.4 ? { x: f.x + nx * f.R * 0.3, y: f.y + ny * f.R * 0.3 } : bellyOf(f, 2.2);
    aimAt(b.x, b.y, 420);
  })()`);
  await p.evaluate(() => { game.input.dashMouse = false; });
}
// a small fish nibbling the biggest fish's belly: line up off the belly, dart in, back off
async function nibble(p, ms, opts = {}) {
  await steer(p, ms, t => `(() => {
    const P = game.player; if (!P) return;
    const f = others().filter(o => o.scales > P.scales).sort((a, b) => b.R - a.R)[0];
    if (!f) { const o = others().sort((a, b) => Math.hypot(a.x - P.x, a.y - P.y) - Math.hypot(b.x - P.x, b.y - P.y))[0]; if (o) { const b = bellyOf(o, 0.2); aimAt(b.x, b.y, 420); game.input.dashMouse = true; } return; }
    const nx = -Math.sin(f.angle), ny = Math.cos(f.angle), side = (P.x - f.x) * nx + (P.y - f.y) * ny;
    const phase = (${t} % 1.1);
    if (side < f.R * 0.9) { const b = bellyOf(f, 1.6); aimAt(b.x, b.y, 420); game.input.dashMouse = true; }      // get round to the belly side
    else if (phase < 0.75) { const b = bellyOf(f, 0.05); aimAt(b.x, b.y, 420); game.input.dashMouse = phase < 0.4; }   // dart in
    else { const b = bellyOf(f, 1.8); aimAt(b.x, b.y, 300); game.input.dashMouse = false; }                    // back off
  })()`);
  await p.evaluate(() => { game.input.dashMouse = false; });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, userDataDir: __dirname + '/prof_film_' + SCENE + Date.now(),
    args: ['--no-first-run', '--autoplay-policy=no-user-gesture-required', '--use-angle=d3d11', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'],
  });
  const p = await b.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.evaluateOnNewDocument(K => {
    const pn = performance.now.bind(performance), t0 = pn();
    performance.now = () => t0 + (pn() - t0) / K;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = cb => raf(ts => cb(t0 + (ts - t0) / K));
  }, K);
  // frames go straight into ffmpeg
  const mp4 = path.join(OUT, SCENE + '.mp4');
  const { spawn } = require('child_process');
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', '30', '-c:v', 'mjpeg', '-i', '-', '-vf', 'scale=1080:1920', '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4], { stdio: ['pipe', 'inherit', 'inherit'] });
  let frames = 0, dupes = 0;
  await p.exposeFunction('pushFrame', (url, reps) => { const buf = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'); for (let i = 0; i < reps; i++) { ff.stdin.write(buf); frames++; } if (reps > 1) dupes += reps - 1; });
  await p.setViewport({ width: 1080, height: 1920, deviceScaleFactor: 1 });
  await p.goto(URL); await sleep(1500);
  await p.evaluate(() => { try { localStorage.setItem('spearfish_tips', JSON.stringify(['eat', 'boost', 'belly', 'size', 'torp', 'fire', 'players'])); } catch (e) {} });
  await p.$eval('#nameInput', el => { el.value = 'YOU'; });
  await p.click('#playBtn'); await sleep(2600);    // spawn protection over
  await p.evaluate(installRecorder, SITE);
  await SCENES[SCENE](p);
  console.log('comp fps', await p.evaluate(() => (REC.nf / REC.now()).toFixed(1) + ' (30 = perfect)'));
  await p.evaluate(() => REC.stop()); await new Promise(r => setTimeout(r, 1500));
  ff.stdin.end(); await new Promise(r => ff.on('close', r));
  console.log(SCENE, '->', mp4, frames + ' frames, ' + dupes + ' dup', (fs.statSync(mp4).size / 1e6).toFixed(1) + ' MB', 'errors', errs);
  await b.close();
})();
