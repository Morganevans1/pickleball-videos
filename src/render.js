// Canvas drawing for the top-down court and the side view.
// The court is drawn sideways: the student plays from the left, the net runs
// down the middle, and the student's left (−x) is towards the top.

import { COURT, netHeight } from './engine/physics.js';

export function readTheme() {
  const cs = getComputedStyle(document.documentElement);
  const g = (n) => cs.getPropertyValue(n).trim();
  return {
    surround: g('--surround'), court: g('--court'), kitchen: g('--kitchen'), line: g('--court-line'),
    net: g('--net'), ball: g('--ball'), you: g('--you'), opp: g('--opp'), onCourt: g('--on-court'), partner: g('--partner'),
    sideBg: g('--side-bg'), sideGround: g('--side-ground'), sideInk: g('--side-ink'), ink: g('--ink'),
    accent: g('--accent'), warn: g('--warn'), display: g('--font-display'), body: g('--font-body'),
  };
}

/**
 * Area of the court to show: the court itself with a small margin, widened
 * only as far as needed to keep every player and the target in view.
 * Symmetric about the net so the court does not jump sideways.
 */
export function courtBounds(points = []) {
  let Y = COURT.halfL + 2.2, X = COURT.halfW + 2.4;
  for (const p of points) {
    if (!p) continue;
    Y = Math.max(Y, Math.abs(p.y) + 2.2);
    X = Math.max(X, Math.abs(p.x) + 2.6);
  }
  return { X, Y };
}

export function courtView(w, h, bounds = courtBounds()) {
  const scale = Math.min(w / (2 * bounds.Y), h / (2 * bounds.X));
  const ox = w / 2, oy = h / 2;
  return {
    w, h, scale, ox, oy,
    // On-court text grows with the court (12–16 px).
    fs: Math.round(Math.max(12, Math.min(16, scale * 0.72))),
    sx: (y) => ox + y * scale,
    sy: (x) => oy + x * scale,
    toCourt: (px, py) => ({ x: (py - oy) / scale, y: (px - ox) / scale }),
  };
}

export function sideView(w, h, cv, zMax) {
  const base = h - 20;
  const zs = (base - 16) / zMax;
  return { w, h, base, zs, zMax, sx: cv.sx, sz: (z) => base - z * zs, toZ: (py) => (base - py) / zs, scale: cv.scale };
}

function rgba(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// Labels drawn this frame, so later labels can step out of their way.
let placed = [];
export function resetLabels() { placed = []; }
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function labelBox(ctx, th, text, x, y, size, weight, align) {
  ctx.font = `${weight} ${size}px ${th.display}`;
  const w = ctx.measureText(text.toUpperCase()).width + 10;
  const x0 = align === 'center' ? x - w / 2 : align === 'left' ? x - 5 : x - w + 5;
  return { x: x0, y: y - size * 0.72, w, h: size * 1.44 };
}

/** Reserve a label's space without drawing it (player names are drawn last). */
function reserveLabel(ctx, th, text, x, y, size = 12, weight = 700, align = 'center') {
  placed.push(labelBox(ctx, th, text, x, y, size, weight, align));
}

function label(ctx, th, text, x, y, { color = th.onCourt, size = 13, align = 'center', bg = null, weight = 700, avoid = true } = {}) {
  let box = labelBox(ctx, th, text, x, y, size, weight, align);
  // Keep it on the canvas.
  const H = ctx.canvas.clientHeight || 1e9;
  if (box.y < 2) { y += 2 - box.y; box = labelBox(ctx, th, text, x, y, size, weight, align); }
  else if (box.y + box.h > H - 2) { y -= box.y + box.h - (H - 2); box = labelBox(ctx, th, text, x, y, size, weight, align); }
  if (avoid) {
    // Nudge down, up, further down… until it is clear of earlier labels.
    for (let k = 1; k <= 6 && placed.some((b) => overlaps(box, b)); k++) {
      const dy = Math.ceil(k / 2) * (box.h + 3) * (k % 2 ? 1 : -1);
      box = labelBox(ctx, th, text, x, y + dy, size, weight, align);
    }
    y = box.y + size * 0.72;
  }
  placed.push(box);
  ctx.font = `${weight} ${size}px ${th.display}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  const t = text.toUpperCase();
  if (bg) {
    ctx.fillStyle = bg;
    roundRect(ctx, box.x, box.y, box.w, box.h, 4);
    ctx.fill();
  }
  ctx.fillStyle = color;
  ctx.fillText(t, x, y + 0.5);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function pathLine(ctx, v, path, i0, i1) {
  ctx.beginPath();
  for (let i = i0; i <= i1; i++) {
    const X = v.sx(path.y[i]), Y = v.sy(path.x[i]);
    if (i === i0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
  }
}

function arrowHead(ctx, x0, y0, x1, y1, size) {
  const a = Math.atan2(y1 - y0, x1 - x0);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - size * Math.cos(a - 0.45), y1 - size * Math.sin(a - 0.45));
  ctx.lineTo(x1 - size * Math.cos(a + 0.45), y1 - size * Math.sin(a + 0.45));
  ctx.closePath();
  ctx.fill();
}

/** Index of the last sample at or before time t. */
export function idxAt(path, t) {
  let i = 0;
  while (i + 1 < path.n && path.t[i + 1] <= t) i++;
  return i;
}

export function posAt(path, t) {
  const i = idxAt(path, t);
  if (i + 1 >= path.n) return { x: path.x[path.n - 1], y: path.y[path.n - 1], z: path.z[path.n - 1] };
  const f = Math.max(0, Math.min(1, (t - path.t[i]) / (path.t[i + 1] - path.t[i] || 1e-9)));
  return {
    x: path.x[i] + f * (path.x[i + 1] - path.x[i]),
    y: path.y[i] + f * (path.y[i + 1] - path.y[i]),
    z: path.z[i] + f * (path.z[i + 1] - path.z[i]),
  };
}

function drawSurface(ctx, v, th) {
  ctx.fillStyle = th.surround;
  ctx.fillRect(0, 0, v.w, v.h);
  const L = COURT.halfL, W = COURT.halfW, K = COURT.kitchen;
  ctx.fillStyle = th.court;
  ctx.fillRect(v.sx(-L), v.sy(-W), v.sx(L) - v.sx(-L), v.sy(W) - v.sy(-W));
  ctx.fillStyle = th.kitchen;
  ctx.fillRect(v.sx(-K), v.sy(-W), v.sx(K) - v.sx(-K), v.sy(W) - v.sy(-W));
}

function drawLines(ctx, v, th) {
  const L = COURT.halfL, W = COURT.halfW, K = COURT.kitchen;
  ctx.strokeStyle = th.line;
  ctx.lineWidth = Math.max(1.5, v.scale * 0.17);
  ctx.strokeRect(v.sx(-L), v.sy(-W), v.sx(L) - v.sx(-L), v.sy(W) - v.sy(-W));
  ctx.beginPath();
  for (const y of [-K, K]) { ctx.moveTo(v.sx(y), v.sy(-W)); ctx.lineTo(v.sx(y), v.sy(W)); }
  ctx.moveTo(v.sx(-L), v.sy(0)); ctx.lineTo(v.sx(-K), v.sy(0));
  ctx.moveTo(v.sx(K), v.sy(0)); ctx.lineTo(v.sx(L), v.sy(0));
  ctx.stroke();
  // Net
  ctx.strokeStyle = th.net;
  ctx.lineWidth = Math.max(3, v.scale * 0.35);
  ctx.beginPath(); ctx.moveTo(v.sx(0), v.sy(-COURT.postX)); ctx.lineTo(v.sx(0), v.sy(COURT.postX)); ctx.stroke();
  ctx.strokeStyle = th.line;
  ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(v.sx(0), v.sy(-COURT.postX)); ctx.lineTo(v.sx(0), v.sy(COURT.postX)); ctx.stroke();
  ctx.fillStyle = th.net;
  for (const x of [-COURT.postX, COURT.postX]) { ctx.beginPath(); ctx.arc(v.sx(0), v.sy(x), Math.max(3, v.scale * 0.3), 0, Math.PI * 2); ctx.fill(); }
}

function drawHeat(ctx, v, th, G, s, fade = 1) {
  let max = 0;
  for (let i = 0; i < s.length; i++) max = Math.max(max, s[i]);
  if (max <= 0) return;
  const cw = v.scale * G.step;
  for (let iy = 0; iy < G.ny; iy++) for (let ix = 0; ix < G.nx; ix++) {
    const rel = s[iy * G.nx + ix] / max;
    const a = Math.pow(Math.max(0, (rel - 0.55) / 0.45), 1.6) * 0.62 * fade;
    if (a < 0.02) continue;
    ctx.fillStyle = rgba(th.you, a);
    const x = G.x0 + ix * G.step, y = G.y0 + iy * G.step;
    ctx.fillRect(v.sx(y - G.step / 2), v.sy(x - G.step / 2), cw + 0.5, cw + 0.5);
  }
}

// Doubles: who covers which landing area. Cells are tinted by owner and each
// zone is labelled at its centre.
const ZONE_LABELS = ['You', 'Partner', 'Call it', 'Open'];
function drawZones(ctx, v, th, Z, avoid = []) {
  const cols = [th.you, th.partner, th.ball, th.opp];
  const sums = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let iy = 0; iy < Z.ny; iy++) for (let ix = 0; ix < Z.nx; ix++) {
    const c = iy * Z.nx + ix, o = Z.owner[c];
    if (o === -2) continue;
    if (Z.x0 + ix < -COURT.halfW || Z.x0 + ix + 1 > COURT.halfW || Z.y0 + iy < -COURT.halfL) continue; // inside the lines only
    const k = o === -1 ? 3 : o;
    const a = 0.16 + 0.3 * Z.strength[c];
    ctx.fillStyle = rgba(cols[k], a);
    const x = Z.x0 + ix, y = Z.y0 + iy;
    ctx.fillRect(v.sx(y), v.sy(x), v.scale + 0.5, v.scale + 0.5);
    const w = Z.strength[c];
    sums[k][0] += w; sums[k][1] += w * (x + 0.5); sums[k][2] += w * (y + 0.5);
  }
  // Outline where responsibility changes hands.
  ctx.save();
  ctx.strokeStyle = 'rgba(244,248,251,.75)'; ctx.lineWidth = 1.5;
  ctx.beginPath();
  const inCourt = (ix, iy) => Z.x0 + ix >= -COURT.halfW && Z.x0 + ix + 1 <= COURT.halfW && Z.y0 + iy >= -COURT.halfL;
  const own = (ix, iy) => (ix < 0 || iy < 0 || ix >= Z.nx || iy >= Z.ny || !inCourt(ix, iy) ? -2 : Z.owner[iy * Z.nx + ix]);
  for (let iy = 0; iy < Z.ny; iy++) for (let ix = 0; ix < Z.nx; ix++) {
    const o = own(ix, iy);
    if (o === -2) continue;
    const x = Z.x0 + ix, y = Z.y0 + iy;
    const r = own(ix + 1, iy), d = own(ix, iy + 1);
    if (r !== -2 && r !== o) { ctx.moveTo(v.sx(y), v.sy(x + 1)); ctx.lineTo(v.sx(y + 1), v.sy(x + 1)); }
    if (d !== -2 && d !== o) { ctx.moveTo(v.sx(y + 1), v.sy(x)); ctx.lineTo(v.sx(y + 1), v.sy(x + 1)); }
  }
  ctx.stroke();
  ctx.restore();
  // Label each zone on one of its own cells (nearest its centre), and keep
  // labels from landing on top of each other.
  // Players count as already-placed labels, so zone labels move off them.
  const placed = avoid.map((p) => [v.sx(p.y), v.sy(p.x)]);
  sums.forEach(([w, sx, sy], k) => {
    if (w < 2 || v.scale < 9) return;
    const cx = sx / w, cy = sy / w;
    let best = null, bd = Infinity;
    for (let iy = 0; iy < Z.ny; iy++) for (let ix = 0; ix < Z.nx; ix++) {
      const o = Z.owner[iy * Z.nx + ix];
      if ((o === -1 ? 3 : o) !== k || !inCourt(ix, iy) || Z.strength[iy * Z.nx + ix] < 0.3) continue;
      const d = (Z.x0 + ix + 0.5 - cx) ** 2 + (Z.y0 + iy + 0.5 - cy) ** 2;
      if (d < bd) { bd = d; best = [Z.x0 + ix + 0.5, Z.y0 + iy + 0.5]; }
    }
    if (!best) return;
    const X = v.sx(best[1]);
    let Y = v.sy(best[0]);
    // A "You"/"Partner" zone right next to that player is already labelled by their dot.
    const owner = k < 2 ? avoid[k] : null;
    if (owner && Math.hypot(v.sx(owner.y) - X, v.sy(owner.x) - Y) < 80) return;
    for (let tries = 0; tries < 4 && placed.some(([px, py]) => Math.abs(px - X) < 60 && Math.abs(py - Y) < 26); tries++) Y += 24;
    placed.push([X, Y]);
    label(ctx, th, ZONE_LABELS[k], X, Y, { size: v.fs, bg: rgba(k === 1 || k === 2 ? '#1d2a10' : '#08141c', 0.72), color: k === 2 ? th.ball : k === 3 ? th.opp : k === 1 ? th.partner : th.you });
  });
}

function drawDensity(ctx, v, th, density, fade = 1) {
  let max = 0;
  for (let i = 0; i < density.w.length; i++) max = Math.max(max, density.w[i]);
  if (max <= 0) return;
  const r = v.scale * 0.42;
  for (let gy = 0; gy < density.ny; gy++) for (let gx = 0; gx < density.nx; gx++) {
    const rel = density.w[gy * density.nx + gx] / max;
    if (rel < 0.12) continue;
    const x = density.x0 + (gx + 0.5) * density.cell, y = density.y0 + (gy + 0.5) * density.cell;
    ctx.fillStyle = rgba(th.opp, (0.15 + 0.6 * rel) * fade);
    ctx.beginPath();
    ctx.arc(v.sx(y), v.sy(x), r * (0.45 + 0.55 * Math.sqrt(rel)), 0, Math.PI * 2);
    ctx.fill();
  }
}

function playerDot(ctx, v, th, x, y, color, text, { ghost = false, r = 0.95, ring = null } = {}) {
  const X = v.sx(y), Y = v.sy(x), R = Math.max(9, v.scale * r);
  ctx.save();
  if (ghost) {
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = color; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(X, Y, R, 0, Math.PI * 2); ctx.stroke();
  } else {
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(8,20,28,.85)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(X, Y, R, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    if (ring) { ctx.strokeStyle = ring; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(X, Y, R - 2.5, 0, Math.PI * 2); ctx.stroke(); }
  }
  ctx.restore();
  if (text) label(ctx, th, text, X, Y + R + 11, { size: v.fs, color: th.onCourt, bg: 'rgba(8,20,28,.55)', avoid: false });
}

function crosshair(ctx, v, th, x, y) {
  const X = v.sx(y), Y = v.sy(x), R = Math.max(8, v.scale * 0.8);
  ctx.strokeStyle = th.ball; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(X, Y, R, 0, Math.PI * 2);
  ctx.moveTo(X - R - 5, Y); ctx.lineTo(X - R + 4, Y);
  ctx.moveTo(X + R - 4, Y); ctx.lineTo(X + R + 5, Y);
  ctx.moveTo(X, Y - R - 5); ctx.lineTo(X, Y - R + 4);
  ctx.moveTo(X, Y + R - 4); ctx.lineTo(X, Y + R + 5);
  ctx.stroke();
}

function ball(ctx, v, th, p) {
  const X = v.sx(p.y), Y = v.sy(p.x);
  const r = Math.max(4, v.scale * 0.32) * (1 + Math.min(p.z, 10) * 0.05);
  ctx.fillStyle = 'rgba(0,0,0,.28)';
  ctx.beginPath(); ctx.ellipse(X + p.z * v.scale * 0.12, Y + p.z * v.scale * 0.12, r * 0.9, r * 0.6, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = th.ball; ctx.strokeStyle = 'rgba(30,40,0,.7)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(X, Y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
}

// Split-step marker: a yellow ring with two feet, where the player should be
// (feet down) at the moment the opponent hits.
function splitMarker(ctx, v, th, X, Y, strong) {
  const R = Math.max(10, v.scale * 1.05) + (strong ? 3 : 1);
  ctx.save();
  ctx.strokeStyle = 'rgba(20,26,4,.8)'; ctx.lineWidth = strong ? 6 : 5;
  ctx.beginPath(); ctx.arc(X, Y, R, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = th.ball; ctx.lineWidth = strong ? 3.5 : 2.5;
  ctx.beginPath(); ctx.arc(X, Y, R, 0, Math.PI * 2); ctx.stroke();
  // two feet, shoulder-width apart, facing the net (+y is to the right on screen)
  ctx.fillStyle = th.ball;
  const fw = R * 0.62, fh = R * 0.26, gap = R * 0.34;
  for (const dy of [-gap, gap]) { roundRect(ctx, X - fw / 2, Y + dy - fh / 2, fw, fh, fh / 2); ctx.fill(); }
  ctx.restore();
  return R;
}

// The taught plan: run, land the split step as they hit, then the spot.
function drawPlan(ctx, v, th, plan, s) {
  const small = v.scale < 9;
  plan.players.forEach((p) => {
    const strong = p.who === (s.focus || 0);
    const color = p.who === 0 ? th.you : th.partner;
    const X0 = v.sx(p.start.y), Y0 = v.sy(p.start.x);
    const X1 = v.sx(p.split.y), Y1 = v.sy(p.split.x);
    const XH = v.sx(p.home.y), YH = v.sy(p.home.x);
    // After the split step: keep going to the spot.
    if (!p.made && p.short > 0.5) {
      ctx.save();
      ctx.strokeStyle = rgba(th.onCourt, 0.75); ctx.lineWidth = 2; ctx.setLineDash([5, 6]); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(X1, Y1); ctx.lineTo(XH, YH); ctx.stroke();
      ctx.restore();
      playerDot(ctx, v, th, p.home.x, p.home.y, color, null, { ghost: true, r: 0.8 });
      if (!small && strong && s.coach) {
        const text = plan.goal === 'back' ? 'Then: your spot' : 'Then: kitchen line';
        label(ctx, th, text, XH, YH + (p.home.x < p.start.x ? -1 : 1) * (v.scale + 14), { size: v.fs, bg: 'rgba(8,20,28,.75)' });
      }
    }
    // The run to the split step.
    if (p.covered > 0.8) {
      ctx.strokeStyle = 'rgba(8,20,28,.6)'; ctx.lineWidth = strong ? 7 : 5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(X0, Y0); ctx.lineTo(X1, Y1); ctx.stroke();
      ctx.strokeStyle = th.onCourt; ctx.lineWidth = strong ? 3.5 : 2.5;
      ctx.beginPath(); ctx.moveTo(X0, Y0); ctx.lineTo(X1, Y1); ctx.stroke();
      ctx.fillStyle = th.onCourt;
      const n = p.steps;
      for (let k = 1; k < n; k++) {
        const f = k / n;
        ctx.beginPath(); ctx.arc(X0 + (X1 - X0) * f, Y0 + (Y1 - Y0) * f, strong ? 3.2 : 2.6, 0, Math.PI * 2); ctx.fill();
      }
    }
    const R = splitMarker(ctx, v, th, X1, Y1, strong);
    if (!small && strong) {
      // Player names sit below their dots, so the split label goes above.
      label(ctx, th, 'Split step', X1, Y1 - R - 12, { size: v.fs, color: th.ball, bg: 'rgba(8,20,28,.8)' });
    }
  });
}

// Doubles: the middle lane between the partners, with who takes which balls.
function drawMiddle(ctx, v, th, rule, plan) {
  if (!rule || plan.players.length < 2) return;
  const Y = v.sy(rule.midX);
  const y0 = plan.goal === 'back' ? -COURT.halfL + 2 : -COURT.kitchen - 1;
  const y1 = plan.goal === 'back' ? -COURT.kitchen - 2 : -COURT.halfL + 1;
  ctx.save();
  ctx.strokeStyle = rgba(th.ball, 0.8); ctx.lineWidth = 2; ctx.setLineDash([2, 7]); ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(v.sx(y0), Y); ctx.lineTo(v.sx(y1), Y); ctx.stroke();
  ctx.restore();
  if (v.scale < 9) return;
  const who = (r) => (!r ? 'call it' : r.who === 0 ? 'you' : 'partner');
  const text = rule.fast && rule.slow && rule.fast.who === rule.slow.who
    ? `Middle: ${who(rule.fast)}`
    : `Middle · fast: ${who(rule.fast)} · slow: ${who(rule.slow)}`;
  // Label the far end of the lane, away from where the action is.
  const ly = plan.goal === 'back' ? -COURT.kitchen - 7 : -COURT.halfL + 4;
  label(ctx, th, text, v.sx(ly), Y, { size: v.fs, color: th.ball, bg: 'rgba(8,20,28,.85)' });
}

/**
 * Draw the court scene. `s` is assembled by main.js:
 * { state, step, layers, incoming, shot, analysis, view (coach maps), coach,
 *   showAnswer, guess, featured: {likely, danger}, anim, doubles, focus, middle }
 */
export function drawCourt(ctx, v, th, s) {
  const { state, step, layers, shot, analysis: an, coach } = s;
  resetLabels();
  {
    const a = s.anim;
    const names = [[a ? a.you : state.student, 'You']];
    if (s.doubles) names.push([a ? a.partner : state.partner, 'Partner'], [a ? a.opp : state.opponent, 'Opp A'], [a ? a.opp2 : state.opponent2, 'Opp B']);
    else names.push([a ? a.opp : state.opponent, 'Opp']);
    const R = Math.max(9, v.scale * 0.95);
    for (const [p, t] of names) {
      reserveLabel(ctx, th, t, v.sx(p.y), v.sy(p.x) + R + 11, v.fs);
      placed.push({ x: v.sx(p.y) - R, y: v.sy(p.x) - R, w: 2 * R, h: 2 * R }); // the dot itself
    }
  }
  drawSurface(ctx, v, th);
  const rally = an && an.outcome === 'rally';
  const plan = rally ? an.plan : null;
  const view = rally && coach ? s.view : null;
  const answer = step >= 4 && s.showAnswer;
  const zonesOn = answer && view && view.zones && layers.split;
  // The two coach layers would muddy each other, so "who covers what" wins.
  if (answer && view && layers.heat && !zonesOn) drawHeat(ctx, v, th, view.grid, view.heat);
  if (zonesOn) drawZones(ctx, v, th, view.zones, [state.student, state.partner, ...(plan ? plan.players.map((p) => p.split) : [])]);
  else if (coach && step >= 3 && rally && layers.zones) drawDensity(ctx, v, th, an.density, answer && layers.heat ? 0.45 : 1);
  drawLines(ctx, v, th);

  if (coach) {
    label(ctx, th, 'Your side', v.sx(-COURT.halfL) + 8, v.sy(-COURT.halfW) - 12, { align: 'left', size: v.fs, color: rgba(th.onCourt, 0.7) });
    label(ctx, th, 'Opponent', v.sx(COURT.halfL) - 8, v.sy(-COURT.halfW) - 12, { align: 'right', size: v.fs, color: rgba(th.onCourt, 0.7) });
  }

  if (answer && plan && s.middle) drawMiddle(ctx, v, th, s.middle, plan);

  // Incoming ball
  if (s.incoming && !s.hideIncoming) {
    const p = s.incoming.path;
    ctx.save();
    ctx.strokeStyle = rgba(th.onCourt, step === 1 ? 0.9 : 0.35); ctx.lineWidth = 2; ctx.setLineDash([6, 6]);
    pathLine(ctx, v, p, 0, p.n - 1); ctx.stroke();
    ctx.restore();
    if (p.bounceIdx >= 0 && p.bounceIdx < p.n) {
      ctx.strokeStyle = rgba(th.onCourt, 0.5); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(v.sx(p.y[p.bounceIdx]), v.sy(p.x[p.bounceIdx]), 5, 0, Math.PI * 2); ctx.stroke();
    }
  }

  // Ball speeds, tagged on the lines (drawn later so they move around other labels).
  const speedTags = [];
  const tagOnPath = (path, i0, i1, mph, color, dy, afterNet = false) => {
    if (i1 <= i0) return;
    // Where the ball crosses the net (or halfway between there and the bounce).
    let k = Math.round((i0 + i1) / 2);
    for (let i = i0 + 1; i <= i1; i++) {
      if (Math.sign(path.y[i]) !== Math.sign(path.y[i0])) { k = afterNet ? Math.round((i + i1) / 2) : i; break; }
    }
    speedTags.push({ text: `${Math.round(mph)} mph`, x: v.sx(path.y[k]), y: v.sy(path.x[k]) + dy, color });
  };

  // Our shot
  if (step >= 2 && shot && shot.ok) {
    const p = shot.path;
    const endT = rally ? an.main.t : p.t[p.n - 1];
    const iEnd = idxAt(p, endT);
    const b = p.bounceIdx >= 0 ? Math.min(p.bounceIdx, iEnd) : iEnd;
    ctx.strokeStyle = 'rgba(10,16,4,.55)'; ctx.lineWidth = 6; ctx.lineCap = 'round';
    pathLine(ctx, v, p, 0, b); ctx.stroke();
    ctx.strokeStyle = th.ball; ctx.lineWidth = 3.5;
    pathLine(ctx, v, p, 0, b); ctx.stroke();
    if (iEnd > b) {
      ctx.save(); ctx.setLineDash([5, 5]); ctx.lineWidth = 2.5;
      pathLine(ctx, v, p, b, iEnd); ctx.stroke(); ctx.restore();
    }
    if (p.bounceIdx >= 0) {
      ctx.strokeStyle = th.ball; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(v.sx(p.landY), v.sy(p.landX), 6, 0, Math.PI * 2); ctx.stroke();
    }
    tagOnPath(p, 0, b, shot.mph, th.ball, -(v.fs + 4));
  }

  // Their options
  if (step >= 3 && rally) {
    if (coach && layers.fan) {
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = rgba(th.opp, 0.2);
      for (const r of an.replies) {
        const end = r.path.bounceIdx >= 0 ? r.path.bounceIdx : r.path.n - 1;
        pathLine(ctx, v, r.path, 0, end); ctx.stroke();
      }
    }
    const feat = coach
      ? [[s.featured.likely, 'Most likely', []], [s.featured.danger, 'Most dangerous', [7, 5]]]
      : [[s.featured.likely, 'Their likely reply', []]];
    for (const [idx, text, dash] of feat) {
      if (idx == null || idx < 0) continue;
      const r = an.replies[idx];
      const bi = r.path.bounceIdx >= 0 ? r.path.bounceIdx : r.path.n - 1;
      ctx.save();
      ctx.strokeStyle = 'rgba(30,10,0,.5)'; ctx.lineWidth = 5; ctx.setLineDash(dash);
      pathLine(ctx, v, r.path, 0, bi); ctx.stroke();
      ctx.strokeStyle = th.opp; ctx.lineWidth = 2.8;
      pathLine(ctx, v, r.path, 0, bi); ctx.stroke();
      if (bi < r.path.n - 1) {
        ctx.setLineDash([2, 5]); ctx.lineWidth = 1.8;
        pathLine(ctx, v, r.path, bi, r.path.n - 1); ctx.stroke();
      }
      ctx.restore();
      if (r.path.bounceIdx >= 0) {
        const X = v.sx(r.path.landY), Y = v.sy(r.path.landX);
        ctx.fillStyle = th.opp; ctx.beginPath(); ctx.arc(X, Y, 5, 0, Math.PI * 2); ctx.fill();
        if (coach && v.scale >= 9 && !(answer && s.doubles)) label(ctx, th, text, X, Y + (r.path.landX > 0 ? 16 : -16), { size: v.fs, bg: 'rgba(8,20,28,.7)', color: th.onCourt });
      }
      tagOnPath(r.path, 0, bi, r.mph, th.opp, v.fs + 4, true);
    }
    for (const c of an.contacts) {
      if (!coach && c !== an.main) continue;
      const X = v.sx(c.y), Y = v.sy(c.x);
      ctx.strokeStyle = th.opp; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(X, Y, 7 + 6 * c.w, 0, Math.PI * 2); ctx.stroke();
      if (c === an.main) {
        // Opponent's run to the ball
        const rp = c.who === 1 ? state.opponent2 : state.opponent;
        const dx = rp.x - c.x, dy = rp.y - c.y, d = Math.hypot(dx, dy) || 1;
        const k = Math.min(1, s.oppReach / d);
        const bx = c.x + dx * k, by = c.y + dy * k;
        if (d > s.oppReach + 0.5) {
          ctx.save(); ctx.strokeStyle = rgba(th.opp, 0.8); ctx.lineWidth = 2; ctx.setLineDash([4, 4]);
          ctx.beginPath(); ctx.moveTo(v.sx(rp.y), v.sy(rp.x)); ctx.lineTo(v.sx(by), v.sy(bx)); ctx.stroke(); ctx.restore();
          playerDot(ctx, v, th, bx, by, th.opp, null, { ghost: true, r: 0.8 });
        }
        const txt = `They hit · ${c.t.toFixed(1)} s`;
        label(ctx, th, txt, X, Y + (c.x < 0 ? -22 : 22), { size: v.fs, bg: 'rgba(8,20,28,.7)' });
      }
    }
  }

  // Coach view: the best spot for this one ball, ignoring court position.
  if (answer && view && view.best && v.scale >= 9) {
    const b = view.best, X = v.sx(b.y), Y = v.sy(b.x);
    ctx.save();
    ctx.strokeStyle = th.onCourt; ctx.lineWidth = 2; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(X, Y - 8); ctx.lineTo(X + 8, Y); ctx.lineTo(X, Y + 8); ctx.lineTo(X - 8, Y); ctx.closePath(); ctx.stroke();
    ctx.restore();
    label(ctx, th, 'Best for this ball only', X, Y + (b.x < 0 ? -18 : 18), { size: v.fs - 1, bg: 'rgba(8,20,28,.75)', color: rgba(th.onCourt, 0.9) });
  }

  if (answer && plan) drawPlan(ctx, v, th, plan, s);

  for (const t of speedTags) label(ctx, th, t.text, t.x, t.y, { size: v.fs, color: t.color, bg: 'rgba(8,20,28,.85)' });

  // Quiz guess
  if (s.guess) {
    const X = v.sx(s.guess.y), Y = v.sy(s.guess.x), R = 9;
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.moveTo(X - R, Y - R); ctx.lineTo(X + R, Y + R); ctx.moveTo(X + R, Y - R); ctx.lineTo(X - R, Y + R); ctx.stroke();
    label(ctx, th, 'Your guess', X, Y - 20, { size: v.fs, bg: 'rgba(8,20,28,.75)' });
  }

  // Players and handles
  const anim = s.anim;
  const youPos = anim ? anim.you : state.student;
  const oppPos = anim ? anim.opp : state.opponent;
  const partnerPos = anim ? anim.partner : state.partner;
  if (s.doubles) {
    const opp2Pos = anim ? anim.opp2 : state.opponent2;
    playerDot(ctx, v, th, oppPos.x, oppPos.y, th.opp, 'Opp A');
    playerDot(ctx, v, th, opp2Pos.x, opp2Pos.y, th.opp, 'Opp B');
    playerDot(ctx, v, th, partnerPos.x, partnerPos.y, th.partner, 'Partner', { ring: th.you });
  } else {
    playerDot(ctx, v, th, oppPos.x, oppPos.y, th.opp, 'Opp');
  }
  playerDot(ctx, v, th, youPos.x, youPos.y, th.you, 'You');
  if (anim && anim.ring != null) {
    const rp = anim.ringAt || youPos;
    ctx.strokeStyle = th.onCourt; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(v.sx(rp.y), v.sy(rp.x), Math.max(9, v.scale * 0.95) + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * anim.ring);
    ctx.stroke();
  }
  // Split-step flash as the opponent hits.
  if (anim && anim.splitFlash > 0) {
    for (const pos of s.doubles ? [youPos, partnerPos] : [youPos]) {
      const X = v.sx(pos.y), Y = v.sy(pos.x);
      ctx.strokeStyle = rgba(th.ball, anim.splitFlash); ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(X, Y, Math.max(9, v.scale * 0.95) + 10 + (1 - anim.splitFlash) * 14, 0, Math.PI * 2); ctx.stroke();
    }
    if (anim.splitText) label(ctx, th, 'Split step lands', v.sx(youPos.y), v.sy(youPos.x) - v.scale - 26, { size: v.fs + 1, color: th.ball, bg: 'rgba(8,20,28,.85)' });
  }
  if (step >= 2 && !anim) crosshair(ctx, v, th, state.target.x, state.target.y);
  if (anim && anim.ball) ball(ctx, v, th, anim.ball);
}

export function drawSide(ctx, sv, th, s) {
  const { state, step, shot, analysis: an } = s;
  ctx.fillStyle = th.sideBg; ctx.fillRect(0, 0, sv.w, sv.h);
  // Height guides
  ctx.font = `600 11px ${th.body}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  for (let z = 3; z < sv.zMax; z += 3) {
    ctx.strokeStyle = rgba(th.sideInk, 0.18); ctx.lineWidth = 1; ctx.setLineDash([2, 4]);
    ctx.beginPath(); ctx.moveTo(0, sv.sz(z)); ctx.lineTo(sv.w, sv.sz(z)); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = th.sideInk; ctx.fillText(`${z} ft`, 6, sv.sz(z) - 7);
  }
  // Ground and court marks
  ctx.strokeStyle = th.sideGround; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(sv.sx(-COURT.halfL), sv.base); ctx.lineTo(sv.sx(COURT.halfL), sv.base); ctx.stroke();
  ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, sv.base); ctx.lineTo(sv.w, sv.base); ctx.stroke();
  ctx.fillStyle = th.sideInk; ctx.textAlign = 'center'; ctx.font = `700 10px ${th.display}`;
  for (const [y, t] of [[-COURT.halfL, 'BASELINE'], [-COURT.kitchen, 'KITCHEN'], [COURT.kitchen, 'KITCHEN'], [COURT.halfL, 'BASELINE']]) {
    ctx.fillRect(sv.sx(y) - 1, sv.base - 4, 2, 8);
    ctx.fillText(t, sv.sx(y), sv.base + 12);
  }
  // Net
  const xc = shot && shot.ok ? shot.xCross : 0;
  const nh = netHeight(xc);
  ctx.fillStyle = th.ink; ctx.fillRect(sv.sx(0) - 2, sv.sz(nh), 4, sv.base - sv.sz(nh));
  ctx.fillStyle = rgba(th.sideInk, 0.25); ctx.fillRect(sv.sx(0) - 1, sv.sz(nh), 2, sv.base - sv.sz(nh));

  const line2 = (path, n, color, width, dash = []) => {
    ctx.save(); ctx.setLineDash(dash);
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < n; i++) { const X = sv.sx(path.y[i]), Y = sv.sz(path.z[i]); if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); }
    ctx.stroke(); ctx.restore();
  };

  if (s.incoming && !s.hideIncoming) line2(s.incoming.path, s.incoming.path.n, rgba(th.sideInk, 0.7), 2, [5, 5]);

  const rally = an && an.outcome === 'rally';
  if (step >= 3 && rally && s.featured.likely >= 0) {
    const r = an.replies[s.featured.likely];
    line2(r.path, r.path.n, th.opp, 2.5);
  }
  if (step >= 2 && shot && shot.ok) {
    const p = shot.path;
    const n = rally ? idxAt(p, an.main.t) + 1 : p.n;
    line2(p, n, 'rgba(40,52,0,.75)', 5);
    line2(p, n, th.ball, 3);
    // Clearance handle at the net
    const X = sv.sx(0), Y = sv.sz(shot.zNet);
    ctx.fillStyle = th.ball; ctx.strokeStyle = 'rgba(40,52,0,.9)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(X, Y - 10); ctx.lineTo(X + 10, Y); ctx.lineTo(X, Y + 10); ctx.lineTo(X - 10, Y); ctx.closePath(); ctx.fill(); ctx.stroke();
    label(ctx, th, `Clears by ${shot.clearance.toFixed(1)} ft`, X + 16, Y, { align: 'left', size: 12, color: th.ink, weight: 700 });
    // Speed tag next to the contact
    const h = s.hitter || state.student;
    label(ctx, th, `${Math.round(shot.mph)} mph`, sv.sx(h.y) + 16, sv.sz(h.z) - 16, { align: 'left', size: 13, color: th.ink });
  }
  // Contact handle (whoever hits)
  const hit = s.hitter || state.student;
  const cx = sv.sx(hit.y), cz = sv.sz(hit.z);
  ctx.fillStyle = s.partnerHits ? th.partner : th.you; ctx.strokeStyle = th.accent; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(cx, cz, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  label(ctx, th, `Contact ${hit.z.toFixed(1)} ft`, cx - 14, cz, { align: 'right', size: 12, color: th.ink });
  // Animated ball
  if (s.anim && s.anim.ball) {
    const b = s.anim.ball;
    ctx.fillStyle = th.ball; ctx.strokeStyle = 'rgba(40,52,0,.9)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(sv.sx(b.y), sv.sz(b.z), 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
}

