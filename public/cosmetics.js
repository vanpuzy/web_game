// Spearsea.io cosmetics: how each store item looks. Cosmetic only: none of this changes the game.
// Everything is drawn in the fish's local frame (x = forward, nose at +x, R = body radius).
import { TAU, rand } from './shared.js';

/* ---------- hats: a small item floating above the fish, always upright (never over the head or belly) ---------- */
export function drawHat(ctx, id, s, time) {
  if (!id) return;
  // seen from the side, always upright on screen: the base sits at y = 0, the hat rises to about y = -1.1 s
  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const lw = Math.max(1, s * 0.07);
  const outline = () => { ctx.strokeStyle = 'rgba(0,10,20,.6)'; ctx.lineWidth = lw; ctx.stroke(); };
  switch (id) {
    case 'hat_crown': {
      const w = s * 0.62;
      ctx.beginPath(); ctx.moveTo(-w, 0); ctx.lineTo(-w, -s * 0.85); ctx.lineTo(-w * 0.5, -s * 0.45); ctx.lineTo(0, -s * 1.05);
      ctx.lineTo(w * 0.5, -s * 0.45); ctx.lineTo(w, -s * 0.85); ctx.lineTo(w, 0); ctx.closePath();
      ctx.fillStyle = '#ffd23f'; ctx.fill(); outline();
      ctx.fillStyle = '#e0a800'; ctx.fillRect(-w, -s * 0.22, w * 2, s * 0.22);
      [['#ff3b5c', 0], ['#3bc9ff', -w * 0.6], ['#5dff7a', w * 0.6]].forEach(([c, x]) => { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, -s * 0.11, s * 0.08, 0, TAU); ctx.fill(); });
      for (const x of [-w, 0, w]) { ctx.fillStyle = '#fff6c2'; ctx.beginPath(); ctx.arc(x, x ? -s * 0.88 : -s * 1.08, s * 0.07, 0, TAU); ctx.fill(); }
      break;
    }
    case 'hat_tophat': {
      ctx.fillStyle = '#20202a';
      ctx.beginPath(); ctx.ellipse(0, -s * 0.05, s * 0.72, s * 0.13, 0, 0, TAU); ctx.fill(); outline();
      ctx.beginPath(); ctx.rect(-s * 0.42, -s * 1.05, s * 0.84, s * 1.0); ctx.fill(); outline();
      ctx.fillStyle = '#c0283a'; ctx.fillRect(-s * 0.42, -s * 0.32, s * 0.84, s * 0.18);
      break;
    }
    case 'hat_pirate': {
      ctx.beginPath(); ctx.moveTo(-s * 0.8, -s * 0.05); ctx.quadraticCurveTo(-s * 0.7, -s * 0.75, -s * 0.15, -s * 0.85);
      ctx.quadraticCurveTo(0, -s * 1.05, s * 0.15, -s * 0.85); ctx.quadraticCurveTo(s * 0.7, -s * 0.75, s * 0.8, -s * 0.05);
      ctx.quadraticCurveTo(0, -s * 0.3, -s * 0.8, -s * 0.05); ctx.closePath();
      ctx.fillStyle = '#1b1b22'; ctx.fill(); outline();
      ctx.strokeStyle = '#d9b44a'; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(-s * 0.75, -s * 0.1); ctx.quadraticCurveTo(0, -s * 0.36, s * 0.75, -s * 0.1); ctx.stroke();
      ctx.fillStyle = '#f1f1f1'; ctx.beginPath(); ctx.arc(0, -s * 0.55, s * 0.16, 0, TAU); ctx.fill();
      ctx.fillStyle = '#1b1b22'; ctx.beginPath(); ctx.arc(-s * 0.06, -s * 0.57, s * 0.04, 0, TAU); ctx.arc(s * 0.06, -s * 0.57, s * 0.04, 0, TAU); ctx.fill();
      break;
    }
    case 'hat_horns': {
      for (const sx of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(sx * s * 0.05, 0); ctx.quadraticCurveTo(sx * s * 0.95, -s * 0.1, sx * s * 0.6, -s * 1.0);
        ctx.quadraticCurveTo(sx * s * 0.6, -s * 0.3, sx * s * 0.5, 0); ctx.closePath();
        ctx.fillStyle = '#d3242c'; ctx.fill(); outline();
      }
      break;
    }
    case 'hat_halo': {
      const y = -s * 0.45 + Math.sin(time * 3) * s * 0.08;
      ctx.beginPath(); ctx.ellipse(0, y, s * 0.62, s * 0.2, 0, 0, TAU);
      ctx.strokeStyle = 'rgba(255,240,150,.45)'; ctx.lineWidth = s * 0.28; ctx.stroke();
      ctx.strokeStyle = '#fff4a8'; ctx.lineWidth = s * 0.1; ctx.stroke();
      break;
    }
    case 'hat_captain': {
      ctx.fillStyle = '#111c2b'; ctx.beginPath(); ctx.ellipse(s * 0.15, -s * 0.06, s * 0.62, s * 0.12, 0, 0, TAU); ctx.fill();   // visor
      ctx.beginPath(); ctx.moveTo(-s * 0.55, -s * 0.15); ctx.quadraticCurveTo(-s * 0.7, -s * 0.85, 0, -s * 0.85); ctx.quadraticCurveTo(s * 0.7, -s * 0.85, s * 0.55, -s * 0.15); ctx.closePath();
      ctx.fillStyle = '#f4f7fb'; ctx.fill(); outline();
      ctx.fillStyle = '#111c2b'; ctx.fillRect(-s * 0.55, -s * 0.32, s * 1.1, s * 0.17);
      ctx.fillStyle = '#ffcc33'; ctx.font = `900 ${s * 0.42}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('⚓', 0, -s * 0.58);
      break;
    }
    case 'hat_viking': {
      for (const sx of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(sx * s * 0.45, -s * 0.3); ctx.quadraticCurveTo(sx * s * 1.0, -s * 0.4, sx * s * 0.95, -s * 1.05);
        ctx.quadraticCurveTo(sx * s * 0.75, -s * 0.6, sx * s * 0.4, -s * 0.55); ctx.closePath(); ctx.fillStyle = '#f2ead6'; ctx.fill(); outline();
      }
      ctx.beginPath(); ctx.arc(0, -s * 0.12, s * 0.55, Math.PI, 0); ctx.closePath(); ctx.fillStyle = '#8d97a3'; ctx.fill(); outline();
      ctx.fillStyle = '#5d6672'; ctx.fillRect(-s * 0.58, -s * 0.2, s * 1.16, s * 0.16); ctx.fillRect(-s * 0.06, -s * 0.66, s * 0.12, s * 0.5);
      break;
    }
    case 'hat_wizard': {
      ctx.beginPath(); ctx.ellipse(0, -s * 0.05, s * 0.75, s * 0.14, 0, 0, TAU); ctx.fillStyle = '#2b2a7a'; ctx.fill(); outline();
      ctx.beginPath(); ctx.moveTo(-s * 0.45, -s * 0.1); ctx.quadraticCurveTo(-s * 0.1, -s * 0.7, s * 0.3, -s * 1.3); ctx.quadraticCurveTo(s * 0.1, -s * 0.6, s * 0.45, -s * 0.1); ctx.closePath();
      ctx.fillStyle = '#3a37a8'; ctx.fill(); outline();
      ctx.fillStyle = '#ffe36b'; ctx.font = `${s * 0.36}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('★', -s * 0.02, -s * 0.45); ctx.fillText('✦', s * 0.12, -s * 0.85);
      break;
    }
    case 'hat_samurai': {
      ctx.beginPath(); ctx.moveTo(-s * 0.2, -s * 0.5); ctx.quadraticCurveTo(-s * 0.7, -s * 1.0, -s * 0.85, -s * 1.15); ctx.quadraticCurveTo(-s * 0.3, -s * 0.85, 0, -s * 0.6);
      ctx.quadraticCurveTo(s * 0.3, -s * 0.85, s * 0.85, -s * 1.15); ctx.quadraticCurveTo(s * 0.7, -s * 1.0, s * 0.2, -s * 0.5); ctx.closePath();
      ctx.fillStyle = '#e8b528'; ctx.fill(); outline();   // crescent crest
      ctx.beginPath(); ctx.arc(0, -s * 0.05, s * 0.55, Math.PI, 0); ctx.closePath(); ctx.fillStyle = '#8e1b1b'; ctx.fill(); outline();
      ctx.beginPath(); ctx.moveTo(-s * 0.8, 0); ctx.lineTo(-s * 0.5, -s * 0.18); ctx.lineTo(s * 0.5, -s * 0.18); ctx.lineTo(s * 0.8, 0); ctx.closePath(); ctx.fillStyle = '#5a0f0f'; ctx.fill(); outline();
      break;
    }
    case 'hat_jester': {
      const cols = ['#e63946', '#ffd23f', '#2a9df4'];
      [[-1, -0.75], [0, -1.15], [1, -0.75]].forEach(([dx, ty], i) => {
        const tx = dx * s * 0.75, wob = Math.sin(time * 3 + i) * s * 0.05;
        ctx.beginPath(); ctx.moveTo(-s * 0.4, -s * 0.12); ctx.quadraticCurveTo(tx * 0.6, ty * s * 0.6, tx + wob, ty * s); ctx.quadraticCurveTo(tx * 0.3, ty * s * 0.4, s * 0.4, -s * 0.12); ctx.closePath();
        ctx.fillStyle = cols[i]; ctx.fill(); outline();
        ctx.fillStyle = '#ffe36b'; ctx.beginPath(); ctx.arc(tx + wob, ty * s, s * 0.11, 0, TAU); ctx.fill(); outline();
      });
      ctx.fillStyle = '#6a2c91'; ctx.beginPath(); ctx.rect(-s * 0.45, -s * 0.18, s * 0.9, s * 0.18); ctx.fill(); outline();
      break;
    }
  }
  ctx.restore();
}
// where the floating hat sits above a fish of radius R heading `angle` (world units): base y, size, and the
// sideways shift that keeps it clear of the spear when the fish points up or down
// worn on the fish's back (the side away from the belly target, -y in the fish's own frame), just behind the eyes.
// drawn inside the fish's rotated frame, so it turns with the fish; its up is -y, leaning a little toward the tail.
export const hatPlace = R => ({ x: R * 0.5, y: -R * 0.4, s: Math.max(4, R * 0.5), tilt: -0.18 });

/* ---------- spears: [base colour, tip colour, glow hue or null] ---------- */
export function spearLook(id, time) {
  switch (id) {
    case 'spear_bone': return ['#bfb28f', '#fff6e0', null];
    case 'spear_gold': return ['#a8730a', '#ffe680', 48];
    case 'spear_ice': return ['#5fb4f0', '#ffffff', 195];
    case 'spear_lava': return ['#4a0a00', '#ff6a00', 20];
    case 'spear_neon': { const h = (time * 120) % 360; return [`hsl(${h},100%,45%)`, `hsl(${(h + 60) % 360},100%,75%)`, h]; }
    case 'spear_crystal': return ['#8c6dff', '#ffffff', 265];
    case 'spear_obsidian': return ['#0d0b14', '#8b6cff', 260];
  }
  return null;
}

/* ---------- name colours ---------- */
export function nameColor(id, time) {
  switch (id) {
    case 'name_cyan': return '#6ff3ff';
    case 'name_pink': return '#ff9ad8';
    case 'name_gold': return '#ffd84a';
    case 'name_rainbow': return `hsl(${(time * 140) % 360},100%,70%)`;
    case 'name_aurora': return `hsl(${150 + Math.sin(time * 1.5) * 50},100%,68%)`;
    case 'name_fire': return `hsl(${20 + Math.sin(time * 6) * 18},100%,62%)`;
  }
  return null;
}

/* ---------- boost trail: one particle (emit(x, y, vx, vy, life, size, h, s, l, type, drag, grow)) ---------- */
export function trailParticle(emit, id, x, y, vx, vy, R, time) {
  const k = R / 16;
  switch (id) {
    case 'trail_rainbow': emit(x, y, vx, vy, rand(0.6, 1.1), rand(4, 8) * k, (time * 300 + rand(0, 60)) % 360, 100, 65, 'glow', 2, 2); return true;
    case 'trail_hearts': emit(x, y, vx * 0.6, vy * 0.6 - 20, rand(0.7, 1.2), rand(3, 5) * k, rand(330, 355), 95, 68, 'heart', 1.6, 1); return true;
    case 'trail_fire': emit(x, y, vx, vy, rand(0.35, 0.7), rand(5, 9) * k, rand(8, 40), 100, 55, 'glow', 2.5, -3); if (Math.random() < 0.4) emit(x, y, vx * 1.6, vy * 1.6, 0.4, 1.5, 40, 100, 70, 'spark', 2); return true;
    case 'trail_stars': emit(x, y, vx * 0.5, vy * 0.5, rand(0.6, 1.2), rand(2, 4) * k, rand(40, 60), 100, 85, 'star', 1.5, 0); return true;
    case 'trail_gold': emit(x, y, vx, vy, rand(0.5, 1), rand(4, 7) * k, 46, 100, 60, 'glow', 2, 1); if (Math.random() < 0.5) emit(x, y, vx * 0.4, vy * 0.4 + 30, 0.9, rand(2, 3.5) * k, 48, 100, 62, 'coin', 1.2); return true;
    case 'trail_aurora': emit(x, y, vx, vy, rand(0.8, 1.4), rand(6, 10) * k, 150 + Math.sin(time * 2 + rand(0, 2)) * 50, 100, 62, 'glow', 1.5, 4); return true;
    case 'trail_plasma': emit(x, y, vx, vy, rand(0.4, 0.8), rand(4, 7) * k, rand(270, 300), 100, 65, 'glow', 2.4, 1); if (Math.random() < 0.5) emit(x, y, vx * 2.2 + rand(-80, 80), vy * 2.2 + rand(-80, 80), 0.3, 1.6, 285, 100, 80, 'spark', 3); return true;
  }
  return false;
}

/* ---------- kill effect at the victim ---------- */
export function killBurst(emit, id, x, y, R) {
  const k = Math.max(1, R / 18);
  switch (id) {
    case 'kill_hearts':
      for (let i = 0; i < 26; i++) { const a = rand(0, TAU), sp = rand(80, 300); emit(x, y, Math.cos(a) * sp, Math.sin(a) * sp - 40, rand(0.8, 1.5), rand(5, 9) * k, rand(330, 355), 95, 65, 'heart', 2); }
      break;
    case 'kill_firework':
      for (let j = 0; j < 3; j++) {
        const cx = x + rand(-60, 60) * k, cy = y + rand(-60, 60) * k, h = rand(0, 360);
        for (let i = 0; i < 22; i++) { const a = i / 22 * TAU, sp = rand(200, 320); emit(cx, cy, Math.cos(a) * sp, Math.sin(a) * sp, rand(0.6, 1), 2.2, h, 100, 70, 'spark', 2.2); }
        emit(cx, cy, 0, 0, 0.5, 4 * k, h, 100, 70, 'ring', 0, 260);
      }
      break;
    case 'kill_coins':
      for (let i = 0; i < 30; i++) { const a = rand(0, TAU), sp = rand(100, 360); emit(x, y, Math.cos(a) * sp, Math.sin(a) * sp, rand(0.8, 1.5), rand(4, 7) * k, 48, 100, 60, 'coin', 2); }
      emit(x, y, 0, 0, 0.6, 6 * k, 48, 100, 70, 'ring', 0, 300);
      break;
    case 'kill_lightning':
      for (let b = 0; b < 7; b++) {
        let px = x, py = y; const a0 = rand(0, TAU);
        for (let i = 0; i < 6; i++) { const a = a0 + rand(-0.6, 0.6), sp = 900; emit(px, py, Math.cos(a) * sp, Math.sin(a) * sp, 0.25, 3, 200, 100, 85, 'spark', 6); px += Math.cos(a) * 26 * k; py += Math.sin(a) * 26 * k; }
      }
      emit(x, y, 0, 0, 0.35, 10 * k, 200, 100, 90, 'glow', 0, 400);
      break;
    case 'kill_galaxy':
      for (let i = 0; i < 40; i++) { const a = rand(0, TAU), r = rand(5, 40) * k, sp = rand(60, 160); emit(x + Math.cos(a) * r, y + Math.sin(a) * r, -Math.sin(a) * sp, Math.cos(a) * sp, rand(0.8, 1.6), rand(2, 5) * k, rand(250, 320), 100, 70, i % 3 ? 'glow' : 'star', 1.2); }
      emit(x, y, 0, 0, 0.9, 8 * k, 280, 100, 70, 'ring', 0, 220);
      break;
    case 'kill_vortex':
      for (let i = 0; i < 36; i++) { const a = i / 36 * TAU, r = 90 * k, sp = 220; emit(x + Math.cos(a) * r, y + Math.sin(a) * r, -Math.cos(a) * sp * 0.4 - Math.sin(a) * sp, -Math.sin(a) * sp * 0.4 + Math.cos(a) * sp, 0.7, rand(3, 6) * k, 185, 100, 65, 'glow', 1.5); }
      break;
    default: return false;
  }
  return true;
}

/* ---------- extra particle shapes used by the trails / kill effects ---------- */
export function drawShapeParticle(ctx, type, x, y, size, color) {
  ctx.fillStyle = color;
  if (type === 'heart') {
    const s = size;
    ctx.beginPath(); ctx.moveTo(x, y + s * 0.35);
    ctx.bezierCurveTo(x - s * 1.1, y - s * 0.4, x - s * 0.5, y - s * 1.1, x, y - s * 0.45);
    ctx.bezierCurveTo(x + s * 0.5, y - s * 1.1, x + s * 1.1, y - s * 0.4, x, y + s * 0.35);
    ctx.fill();
  } else if (type === 'star') {
    const s = size;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU, r = i % 2 ? s * 0.35 : s; ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
    ctx.closePath(); ctx.fill();
  } else if (type === 'coin') {
    ctx.beginPath(); ctx.ellipse(x, y, size, size * 0.75, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(120,70,0,.7)'; ctx.lineWidth = Math.max(0.6, size * 0.2); ctx.stroke();
  }
}
