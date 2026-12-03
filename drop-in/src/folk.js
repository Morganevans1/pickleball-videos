// Flat illustrated people for "Drop In": 2D cut-out puppets drawn with canvas paths and posed every frame.
// Units are metres with the origin between the feet and y up. drawPerson() expects the canvas transform to
// already map metres to pixels with y flipped (see stage()).

export const INK = '#16233A';
export const SKIN = ['#F6D3B5', '#ECBF98', '#D49D72', '#A9714B', '#7C4F33', '#55372A'];
const D2R = Math.PI / 180;

export function shade(hex, k) {             // k < 0 darker, k > 0 lighter
  const n = parseInt(hex.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255];
  const f = v => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k);
  return `rgb(${f(c[0])},${f(c[1])},${f(c[2])})`;
}

// ------------------------------------------------------------------ body + pose
function measure(s) {
  const H = s.h ?? 1.7, kid = !!s.kid, b = s.build ?? 1, rb = Math.sqrt(b);
  const R = kid ? { hh: 0.205, hw: 0.174, sh: 0.765, hip: 0.49, up: 0.152, fo: 0.142, shW: 0.124, hipW: 0.104, waW: 0.1 }
                : { hh: 0.158, hw: 0.13, sh: 0.815, hip: 0.525, up: 0.168, fo: 0.152, shW: 0.124, hipW: 0.1, waW: 0.09 };
  return {
    H, kid, hh: R.hh * H, hw: R.hw * H, shY: R.sh * H, hipY: R.hip * H, up: R.up * H, fo: R.fo * H,
    shW: R.shW * H * b, hipW: R.hipW * H * b, waW: R.waW * H * b, ankY: 0.045 * H,
    armT: 0.05 * H * rb, foT: 0.043 * H * rb, legT: 0.074 * H * rb, shinT: 0.06 * H * rb, handR: 0.029 * H,
    hipX: 0.052 * H * b, stance: 0.068 * H * b, neckW: 0.042 * H * rb,
  };
}

const rot = (v, a) => ({ x: v.x * Math.cos(a) - v.y * Math.sin(a), y: v.x * Math.sin(a) + v.y * Math.cos(a) });
const add = (a, b, k = 1) => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const dirOf = (sgn, deg, lean) => rot({ x: sgn * Math.sin(deg * D2R), y: -Math.cos(deg * D2R) }, -lean);

function solve(M, P) {
  const lift = P.jump || 0, lean = (P.lean || 0) * D2R;
  const hip = { x: P.shift || 0, y: M.hipY - (P.crouch || 0) + lift };
  const T = v => add(hip, rot(v, -lean));
  const sh = M.shY - M.hipY;
  const neck = T({ x: 0, y: sh });
  const headA = -(lean * 0.6 + (P.head || 0) * D2R);
  const head = add(neck, rot({ x: 0, y: M.H - M.hh / 2 - M.shY + 0.004 * M.H }, headA));
  const J = { hip, lean, neck, head, headA, arm: {}, leg: {} };
  for (const sgn of [-1, 1]) {
    const A = (P.arms && P.arms[sgn]) || { s: 8, e: -6 };
    const S = T({ x: sgn * (M.shW - M.armT * 0.6), y: sh - 0.034 * M.H });
    const du = dirOf(sgn, A.s, lean), df = dirOf(sgn, A.s + A.e, lean);
    const E = add(S, du, M.up), W = add(E, df, M.fo);
    J.arm[sgn] = { S, E, W, du, df };
    // legs: two-bone IK, knees bend outward
    const Hj = T({ x: sgn * M.hipX, y: -0.012 * M.H });
    const foot = { x: (P.plant || 0) + sgn * M.stance + ((P.feet && P.feet[sgn]) || 0), y: M.ankY + lift + (P.tuck || 0) };
    // bone length = half the standing hip-to-ankle span, so a standing leg is straight and only a crouch bends it
    const L = Math.hypot(M.stance - M.hipX, M.hipY - 0.012 * M.H - M.ankY) / 2, dx = foot.x - Hj.x, dy = foot.y - Hj.y, d = Math.hypot(dx, dy);
    let K;
    if (d >= 2 * L) K = { x: Hj.x + dx / 2, y: Hj.y + dy / 2 };
    else {
      const h = 0.65 * Math.sqrt(L * L - (d / 2) ** 2); let nx = -dy / d, ny = dx / d;
      if (nx * sgn < 0) { nx = -nx; ny = -ny; }
      K = { x: Hj.x + dx / 2 + nx * h, y: Hj.y + dy / 2 + ny * h };
    }
    J.leg[sgn] = { H: Hj, K, A: foot };
  }
  return J;
}

// ------------------------------------------------------------------ drawing helpers
let LW = 0.0085;
function line(g, pts, w, col, cap = 'round') {
  g.lineCap = cap; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
  g.strokeStyle = INK; g.lineWidth = w + 2 * LW; g.stroke();
  g.strokeStyle = col; g.lineWidth = w; g.stroke();
}
function shape(g, build, col, ink = true) {
  g.beginPath(); build(g); g.fillStyle = col; g.fill();
  if (ink) { g.strokeStyle = INK; g.lineWidth = 2 * LW; g.lineJoin = 'round'; g.stroke(); }
}
function blob(g, circles, col) {           // several circles read as one outlined mass
  g.fillStyle = INK; for (const [x, y, r] of circles) { g.beginPath(); g.arc(x, y, r + LW, 0, 7); g.fill(); }
  g.fillStyle = col; for (const [x, y, r] of circles) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
}
function ell(g, x, y, rx, ry, col, ink = false, a = 0) {
  g.beginPath(); g.ellipse(x, y, rx, ry, a, 0, Math.PI * 2); g.fillStyle = col; g.fill();
  if (ink) { g.strokeStyle = INK; g.lineWidth = 2 * LW; g.stroke(); }
}
function withXf(g, at, ang, fn) { g.save(); g.translate(at.x, at.y); g.rotate(ang); fn(); g.restore(); }

// ------------------------------------------------------------------ parts
function legs(g, s, M, J) {
  const skin = s.skin, legCol = s.legs === 'leggings' ? s.bottom : skin;
  for (const sgn of [-1, 1]) {
    const { H, K, A } = J.leg[sgn];
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = INK; g.lineWidth = M.legT + 2 * LW; g.beginPath(); g.moveTo(H.x, H.y); g.lineTo(K.x, K.y); g.stroke();
    g.lineWidth = M.shinT + 2 * LW; g.beginPath(); g.moveTo(K.x, K.y); g.lineTo(A.x, A.y); g.stroke();
    g.strokeStyle = legCol; g.lineWidth = M.legT; g.beginPath(); g.moveTo(H.x, H.y); g.lineTo(K.x, K.y); g.stroke();
    g.lineWidth = M.shinT; g.beginPath(); g.moveTo(K.x, K.y); g.lineTo(A.x, A.y); g.stroke();
    // inner-leg shade
    g.strokeStyle = 'rgba(40,20,10,0.10)'; g.lineWidth = M.shinT * 0.35;
    g.beginPath(); g.moveTo(K.x - sgn * M.shinT * 0.25, K.y); g.lineTo(A.x - sgn * M.shinT * 0.25, A.y + 0.02 * M.H); g.stroke();
    // socks
    const sock = s.sock ?? '#FFFFFF', up = { x: K.x - A.x, y: K.y - A.y }, n = Math.hypot(up.x, up.y);
    const top = add(A, { x: up.x / n, y: up.y / n }, 0.055 * M.H);
    if (s.legs !== 'leggings' || s.sock) line(g, [A, top], M.shinT * 1.04, sock, 'butt');
    if (s.sockStripe) line(g, [add(A, { x: up.x / n, y: up.y / n }, 0.04 * M.H), top], M.shinT * 1.04, s.sockStripe, 'butt');
  }
}

function shoes(g, s, M, J) {
  const col = s.shoe ?? '#FFFFFF', sole = s.sole ?? (col === '#FFFFFF' ? '#D9DDE3' : '#FFFFFF');
  const w = 0.058 * M.H * (M.kid ? 1.12 : 1), h = 0.05 * M.H;
  for (const sgn of [-1, 1]) {
    const A = J.leg[sgn].A, x = A.x + sgn * 0.008 * M.H, y = A.y - M.ankY;
    shape(g, c => {
      c.moveTo(x - w * 0.62, y + h * 0.22); c.quadraticCurveTo(x - w * 0.6, y + h * 1.05, x, y + h * 1.12);
      c.quadraticCurveTo(x + w * 0.6, y + h * 1.05, x + w * 0.62, y + h * 0.22);
      c.quadraticCurveTo(x + w * 0.66, y - h * 0.02, x, y - h * 0.02); c.quadraticCurveTo(x - w * 0.66, y - h * 0.02, x - w * 0.62, y + h * 0.22);
    }, col);
    g.fillStyle = sole; g.beginPath(); g.moveTo(x - w * 0.6, y + h * 0.26); g.quadraticCurveTo(x, y + h * 0.16, x + w * 0.6, y + h * 0.26);
    g.quadraticCurveTo(x + w * 0.64, y + h * 0.02, x, y + h * 0.02); g.quadraticCurveTo(x - w * 0.64, y + h * 0.02, x - w * 0.6, y + h * 0.26); g.fill();
    if (s.shoeAccent) { g.strokeStyle = s.shoeAccent; g.lineWidth = h * 0.16; g.beginPath(); g.moveTo(x - w * 0.45, y + h * 0.5); g.quadraticCurveTo(x, y + h * 0.75, x + w * 0.45, y + h * 0.5); g.stroke(); }
  }
}

function bottoms(g, s, M, J) {
  const col = s.bottom, hip = J.hip, lean = J.lean, H = M.H;
  if (s.legs === 'leggings') {
    withXf(g, hip, -lean, () => shape(g, c => { c.rect(-M.hipW * 1.02, -0.035 * H, M.hipW * 2.04, 0.07 * H); }, col));
    return;
  }
  const hem = sgn => {                         // hem centre on each thigh and its sideways normal
    const { H: Hj, K } = J.leg[sgn], t = s.legs === 'skirt' ? 0.42 : 0.5;
    const c = { x: Hj.x + (K.x - Hj.x) * t, y: Hj.y + (K.y - Hj.y) * t }, dx = K.x - Hj.x, dy = K.y - Hj.y, n = Math.hypot(dx, dy);
    return { c, n: { x: -dy / n, y: dx / n } };
  };
  const L = hem(-1), R = hem(1), wid = s.legs === 'skirt' ? M.legT * 1.05 : M.legT * 0.78;
  const Lo = add(L.c, L.n, L.n.x < 0 ? wid : -wid), Li = add(L.c, L.n, L.n.x < 0 ? -wid * 0.9 : wid * 0.9);
  const Ro = add(R.c, R.n, R.n.x > 0 ? wid : -wid), Ri = add(R.c, R.n, R.n.x > 0 ? -wid * 0.9 : wid * 0.9);
  const wl = add(hip, rot({ x: -M.hipW * 1.04, y: 0.03 * H }, -lean)), wr = add(hip, rot({ x: M.hipW * 1.04, y: 0.03 * H }, -lean));
  const crotch = add(hip, rot({ x: 0, y: -0.075 * H }, -lean));
  if (s.legs === 'skirt') {
    shape(g, c => {
      c.moveTo(wl.x, wl.y); c.lineTo(Lo.x - 0.02 * H, Lo.y); c.quadraticCurveTo(hip.x, Math.min(Lo.y, Ro.y) - 0.03 * H, Ro.x + 0.02 * H, Ro.y); c.lineTo(wr.x, wr.y); c.closePath();
    }, col);
    g.strokeStyle = 'rgba(0,0,0,0.12)'; g.lineWidth = 0.006 * H;
    for (const k of [-0.5, 0, 0.5]) { g.beginPath(); g.moveTo(hip.x + k * M.hipW, hip.y - 0.0 * H); g.lineTo(hip.x + k * M.hipW * 1.5, Math.min(Lo.y, Ro.y) - 0.01 * H); g.stroke(); }
    return;
  }
  shape(g, c => {
    c.moveTo(wl.x, wl.y); c.lineTo(Lo.x, Lo.y); c.lineTo(Li.x, Li.y); c.quadraticCurveTo(crotch.x, crotch.y - 0.01 * H, crotch.x, crotch.y);
    c.quadraticCurveTo(crotch.x, crotch.y - 0.01 * H, Ri.x, Ri.y); c.lineTo(Ro.x, Ro.y); c.lineTo(wr.x, wr.y); c.closePath();
  }, col);
  if (s.stripe) { line(g, [add(wl, { x: 0.012 * H, y: -0.02 * H }), add(Lo, { x: 0.01 * H, y: 0.004 * H })], 0.012 * H, s.stripe, 'butt'); line(g, [add(wr, { x: -0.012 * H, y: -0.02 * H }), add(Ro, { x: -0.01 * H, y: 0.004 * H })], 0.012 * H, s.stripe, 'butt'); }
}

function torsoPath(c, M, neck) {
  const H = M.H, sh = M.shY - M.hipY, top = sh + 0.012 * H, a = M.shW, w = M.waW, h = M.hipW * 1.06, hem = -0.06 * H;
  const nw = M.neckW * 1.25, nd = neck === 'v' ? 0.07 * H : 0.022 * H;
  c.moveTo(-nw, top);
  if (neck === 'v') c.lineTo(0, top - nd); else c.quadraticCurveTo(0, top - nd * 2, 0, top - nd), c.quadraticCurveTo(0, top - nd, 0, top - nd);
  if (neck === 'v') c.lineTo(nw, top); else c.quadraticCurveTo(nw * 0.9, top - nd * 0.9, nw, top);
  c.quadraticCurveTo(a * 0.86, top + 0.004 * H, a, sh - 0.036 * H);
  c.quadraticCurveTo(a * 1.03, sh - 0.09 * H, a * 0.94, sh - 0.15 * H);
  c.quadraticCurveTo(w * 0.96, sh * 0.42, h, hem + 0.012 * H);
  c.quadraticCurveTo(0, hem - 0.01 * H, -h, hem + 0.012 * H);
  c.quadraticCurveTo(-w * 0.96, sh * 0.42, -a * 0.94, sh - 0.15 * H);
  c.quadraticCurveTo(-a * 1.03, sh - 0.09 * H, -a, sh - 0.036 * H);
  c.quadraticCurveTo(-a * 0.86, top + 0.004 * H, -nw, top);
  if (neck !== 'v') { /* close through the scoop drawn above */ }
  c.closePath();
}
// the crew scoop above is built as two curves meeting at the bottom of the neckline
function crewPath(c, M) {
  const H = M.H, sh = M.shY - M.hipY, top = sh + 0.012 * H, nw = M.neckW * 1.25, nd = 0.022 * H, a = M.shW, w = M.waW, h = M.hipW * 1.06, hem = -0.06 * H;
  c.moveTo(-nw, top); c.quadraticCurveTo(-nw * 0.8, top - nd, 0, top - nd); c.quadraticCurveTo(nw * 0.8, top - nd, nw, top);
  c.quadraticCurveTo(a * 0.86, top + 0.004 * H, a, sh - 0.036 * H);
  c.quadraticCurveTo(a * 1.03, sh - 0.09 * H, a * 0.94, sh - 0.15 * H);
  c.quadraticCurveTo(w * 0.96, sh * 0.42, h, hem + 0.012 * H);
  c.quadraticCurveTo(0, hem - 0.01 * H, -h, hem + 0.012 * H);
  c.quadraticCurveTo(-w * 0.96, sh * 0.42, -a * 0.94, sh - 0.15 * H);
  c.quadraticCurveTo(-a * 1.03, sh - 0.09 * H, -a, sh - 0.036 * H);
  c.quadraticCurveTo(-a * 0.86, top + 0.004 * H, -nw, top); c.closePath();
}

function torso(g, s, M, J, art) {
  const H = M.H, sh = M.shY - M.hipY, col = s.shirt, top = sh + 0.012 * H;
  withXf(g, J.hip, -J.lean, () => {
    const build = c => (s.top === 'vneck' ? torsoPath(c, M, 'v') : crewPath(c, M));
    shape(g, build, col);
    // side shade + hem shade, clipped to the shirt
    g.save(); g.beginPath(); build(g); g.clip();
    g.fillStyle = 'rgba(10,20,40,0.13)'; g.fillRect(-M.shW * 1.2, -0.1 * H, M.shW * 0.42, sh + 0.2 * H);
    g.fillStyle = 'rgba(10,20,40,0.07)'; g.fillRect(-M.shW * 1.2, -0.1 * H, M.shW * 2.4, 0.07 * H);
    if (s.top === 'jersey') {                   // side panels
      g.fillStyle = s.trim; g.fillRect(-M.shW * 1.1, -0.1 * H, M.shW * 0.28, sh + 0.2 * H); g.fillRect(M.shW * 0.82, -0.1 * H, M.shW * 0.28, sh + 0.2 * H);
    }
    if (s.stripeTee) { g.fillStyle = s.stripeTee; g.fillRect(-M.shW * 1.2, sh * 0.5, M.shW * 2.4, 0.03 * H); }
    g.restore();
    shape(g, build, 'rgba(0,0,0,0)');             // re-ink the outline over the shading
    // collar details
    if (s.top === 'polo') {
      const nw = M.neckW * 1.25;
      for (const sgn of [-1, 1]) shape(g, c => { c.moveTo(sgn * nw * 1.05, top + 0.004 * H); c.lineTo(sgn * nw * 0.15, top - 0.05 * H); c.lineTo(sgn * nw * 0.2, top - 0.008 * H); c.closePath(); }, shade(col, 0.18));
      g.strokeStyle = 'rgba(10,20,40,0.35)'; g.lineWidth = 0.005 * H; g.beginPath(); g.moveTo(0, top - 0.05 * H); g.lineTo(0, top - 0.095 * H); g.stroke();
      g.fillStyle = '#FFFFFF'; for (const k of [0.062, 0.084]) { g.beginPath(); g.arc(0.006 * H, top - k * H, 0.0042 * H, 0, 7); g.fill(); }
    } else if (s.top === 'jersey' || s.top === 'tee') {
      g.strokeStyle = s.trim ?? shade(col, -0.25); g.lineWidth = 0.009 * H; const nw = M.neckW * 1.25, nd = 0.022 * H;
      g.beginPath(); g.moveTo(-nw * 0.98, top - 0.004 * H); g.quadraticCurveTo(-nw * 0.8, top - nd - 0.004 * H, 0, top - nd - 0.004 * H); g.quadraticCurveTo(nw * 0.8, top - nd - 0.004 * H, nw * 0.98, top - 0.004 * H); g.stroke();
    }
    // chest graphic
    if (s.number) {
      g.save(); g.translate(0, sh * 0.48); g.scale(1, -1);
      g.font = `700 ${0.105 * H}px Jost`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineWidth = 0.012 * H; g.strokeStyle = s.trim; g.strokeText(s.number, 0, 0); g.fillStyle = '#FFFFFF'; g.fillText(s.number, 0, 0); g.restore();
    }
    if (s.logo && art && art.mark) {
      const m = s.logo === 'white' ? art.markWhite : art.mark, sz = 0.06 * H;
      g.save(); g.translate(-M.shW * 0.5, sh - 0.12 * H); g.scale(1, -1); g.drawImage(m, -sz / 2, -sz / 2, sz, sz * 0.95); g.restore();
    }
    if (s.medal) {
      g.strokeStyle = '#11ACDB'; g.lineWidth = 0.012 * H; g.beginPath(); g.moveTo(-M.neckW, top); g.lineTo(0, sh - 0.14 * H); g.lineTo(M.neckW, top); g.stroke();
      ell(g, 0, sh - 0.16 * H, 0.03 * H, 0.03 * H, '#E3C15A', true); ell(g, 0, sh - 0.16 * H, 0.017 * H, 0.017 * H, '#F5DC85');
    }
    if (s.whistle) {
      g.strokeStyle = '#F7F6F2'; g.lineWidth = 0.006 * H; g.beginPath(); g.moveTo(-M.neckW * 0.9, top); g.quadraticCurveTo(-0.01 * H, sh - 0.1 * H, 0.012 * H, sh - 0.12 * H); g.stroke();
      shape(g, c => c.rect(0.004 * H, sh - 0.14 * H, 0.032 * H, 0.02 * H), '#C9CED6');
    }
  });
}

function neck(g, s, M, J) {
  const top = J.head, base = J.neck, w = M.neckW;
  line(g, [base, add(top, { x: base.x - top.x, y: base.y - top.y }, 0.35)], w * 2, s.skin, 'butt');
  line(g, [base, add(top, { x: base.x - top.x, y: base.y - top.y }, 0.55)], w * 1.7, shade(s.skin, -0.16), 'butt');
}

// A pickleball paddle at real proportions: 16.5" (0.42 m) overall, 7.5" (0.19 m) wide, a ~5.3" grip held near
// the butt so the throat and the top of the grip show above the fist. Local y runs along the paddle from the hand.
function paddle(g, s, M, arm, sgn, hc) {
  const k = M.kid ? 0.86 : 1, ax = rot(arm.df, sgn * 14 * D2R), ang = Math.atan2(ax.y, ax.x) - Math.PI / 2;
  const gw = 0.0168, butt = -0.056, gripTop = 0.098, fb = 0.124, ft = butt + 0.42, fw = 0.091, rt = 0.046, rb = 0.02;
  const dark = s.paddle === '#15181D' ? '#4A5260' : '#161A21', LW0 = LW;
  withXf(g, hc, ang, () => {
    g.scale(k, k); LW = LW0 / k;
    // grip + throat: the handle flares into a short neck under the face
    shape(g, c => {
      c.moveTo(-gw, butt + 0.004); c.lineTo(-gw, gripTop);
      c.bezierCurveTo(-gw, fb - 0.02, -0.03, fb - 0.004, -0.058, fb + 0.004); c.lineTo(0.058, fb + 0.004);
      c.bezierCurveTo(0.03, fb - 0.004, gw, fb - 0.02, gw, gripTop); c.lineTo(gw, butt + 0.004); c.closePath();
    }, '#1E232B');
    g.save(); g.beginPath(); g.rect(-gw, butt, gw * 2, gripTop - butt); g.clip();        // overgrip wrap
    g.strokeStyle = s.grip ?? 'rgba(255,255,255,0.22)'; g.lineWidth = 0.0035;
    for (let y = butt; y < gripTop; y += 0.014) { g.beginPath(); g.moveTo(-gw, y); g.lineTo(gw, y + 0.009); g.stroke(); }
    g.restore();
    shape(g, c => c.roundRect(-gw * 1.3, butt - 0.006, gw * 2.6, 0.017, 0.007), '#0F1318');   // butt cap
    // face, edge guard, graphics
    const face = c => c.roundRect(-fw, fb, fw * 2, ft - fb, [rb, rb, rt, rt]);
    shape(g, face, s.paddle);
    g.save(); g.beginPath(); face(g); g.clip();
    g.fillStyle = s.paddleArt ?? 'rgba(255,255,255,0.28)';
    g.beginPath(); g.moveTo(-fw, fb + 0.07); g.lineTo(fw, fb + 0.15); g.lineTo(fw, fb + 0.185); g.lineTo(-fw, fb + 0.105); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.14)'; g.fillRect(-fw, ft - 0.05, fw * 0.55, 0.05);           // soft sheen near the tip
    g.fillStyle = 'rgba(0,0,0,0.10)'; g.fillRect(-fw, fb, fw * 2, 0.035);                          // throat shadow
    g.restore();
    g.strokeStyle = dark; g.lineWidth = 0.011;
    g.beginPath(); g.roundRect(-fw + 0.0055, fb + 0.0055, fw * 2 - 0.011, ft - fb - 0.011, [rb - 0.005, rb - 0.005, rt - 0.005, rt - 0.005]); g.stroke();
    shape(g, c => c.roundRect(-0.03, fb + 0.012, 0.06, 0.018, 0.009), dark, false);              // throat badge
    LW = LW0;
  });
}

function trophy(g, M, arm) {
  withXf(g, arm.W, 0, () => {
    const s = 0.062;
    shape(g, c => c.rect(-s * 0.9, -0.01, s * 1.8, s * 0.6), '#7A5B2A');
    shape(g, c => c.rect(-s * 0.25, s * 0.5, s * 0.5, s * 1.1), '#D9B44A');
    for (const sg of [-1, 1]) { g.strokeStyle = INK; g.lineWidth = 0.016 + 2 * LW; g.beginPath(); g.arc(sg * s * 1.2, s * 2.6, s * 0.55, 0, 7); g.stroke(); g.strokeStyle = '#D9B44A'; g.lineWidth = 0.016; g.stroke(); }
    shape(g, c => { c.moveTo(-s * 1.3, s * 3.6); c.lineTo(s * 1.3, s * 3.6); c.quadraticCurveTo(s * 1.2, s * 1.4, 0, s * 1.5); c.quadraticCurveTo(-s * 1.2, s * 1.4, -s * 1.3, s * 3.6); }, '#E7C65A');
    g.fillStyle = 'rgba(255,255,255,0.45)'; g.beginPath(); g.ellipse(-s * 0.5, s * 2.7, s * 0.18, s * 0.6, 0.2, 0, 7); g.fill();
  });
}

function arms(g, s, M, J, P) {
  const hand = s.hand ?? 1, sleeve = s.top === 'tank' ? null : s.shirt;
  for (const sgn of [-1, 1]) {
    const a = J.arm[sgn];
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = INK; g.lineWidth = M.armT + 2 * LW; g.beginPath(); g.moveTo(a.S.x, a.S.y); g.lineTo(a.E.x, a.E.y); g.stroke();
    g.lineWidth = M.foT + 2 * LW; g.beginPath(); g.moveTo(a.E.x, a.E.y); g.lineTo(a.W.x, a.W.y); g.stroke();
    g.strokeStyle = s.skin; g.lineWidth = M.armT; g.beginPath(); g.moveTo(a.S.x, a.S.y); g.lineTo(a.E.x, a.E.y); g.stroke();
    g.lineWidth = M.foT; g.beginPath(); g.moveTo(a.E.x, a.E.y); g.lineTo(a.W.x, a.W.y); g.stroke();
    if (s.wristband) line(g, [add(a.W, a.df, -0.045 * M.H), add(a.W, a.df, -0.02 * M.H)], M.foT * 1.12, s.wristband, 'butt');
    if (sleeve) {
      const end = add(a.S, a.du, M.up * (s.top === 'polo' ? 0.5 : 0.46)), w = M.armT * 1.38;
      g.lineCap = 'butt';
      g.strokeStyle = INK; g.lineWidth = w + 2 * LW; g.beginPath(); g.moveTo(a.S.x - a.du.x * 0.03, a.S.y - a.du.y * 0.03); g.lineTo(end.x, end.y); g.stroke();
      g.strokeStyle = sleeve; g.lineWidth = w; g.beginPath(); g.moveTo(a.S.x - a.du.x * 0.03, a.S.y - a.du.y * 0.03); g.lineTo(end.x, end.y); g.stroke();
      ell(g, a.S.x, a.S.y, w * 0.5, w * 0.5, sleeve);
      if (s.top === 'jersey') line(g, [add(end, a.du, -0.012 * M.H), end], w, s.trim, 'butt');
      // cuff line
      const n = { x: -a.du.y, y: a.du.x };
      g.strokeStyle = INK; g.lineWidth = 2 * LW; g.beginPath(); g.moveTo(end.x - n.x * w / 2, end.y - n.y * w / 2); g.lineTo(end.x + n.x * w / 2, end.y + n.y * w / 2); g.stroke();
    }
    const hc = { x: a.W.x + a.df.x * M.handR * 0.4, y: a.W.y + a.df.y * M.handR * 0.4 };
    if (sgn === hand && s.paddle) paddle(g, s, M, a, sgn, hc);
    if (sgn === hand && s.prop === 'trophy') trophy(g, M, a);
    if (sgn === -hand && s.ball) ell(g, a.W.x + a.df.x * 0.03, a.W.y + a.df.y * 0.03, 0.037, 0.037, '#D9E64A', true);
    ell(g, hc.x, hc.y, M.handR * 0.92, M.handR * 1.04, s.skin, true, Math.atan2(a.df.y, a.df.x));
  }
}

// ------------------------------------------------------------------ head
function facePath(c, r, a, kid) {
  const j = kid ? 0.72 : 0.62;
  c.moveTo(0, a);
  c.bezierCurveTo(r * 0.8, a, r, a * 0.7, r, a * 0.18);
  c.bezierCurveTo(r, -a * 0.32, r * 0.92, -a * 0.6, r * j, -a * 0.8);
  c.bezierCurveTo(r * 0.42, -a * 0.98, r * 0.2, -a, 0, -a);
  c.bezierCurveTo(-r * 0.2, -a, -r * 0.42, -a * 0.98, -r * j, -a * 0.8);
  c.bezierCurveTo(-r * 0.92, -a * 0.6, -r, -a * 0.32, -r, a * 0.18);
  c.bezierCurveTo(-r, a * 0.7, -r * 0.8, a, 0, a);
  c.closePath();
}
// hair that covers the top of the head down to a hairline. hl(c) traces the hairline from right temple to left.
function cap(g, r, a, col, vol, hl, temple = 0.12) {
  shape(g, c => {
    c.moveTo(-r * 1.05, a * temple);
    c.bezierCurveTo(-r * 1.12, a * 0.8 + vol, -r * 0.62, a + vol, 0, a + vol);
    c.bezierCurveTo(r * 0.62, a + vol, r * 1.12, a * 0.8 + vol, r * 1.05, a * temple);
    hl(c);
    c.closePath();
  }, col);
}
const strands = (g, col, pts, w) => { g.strokeStyle = col; g.lineWidth = w; g.lineCap = 'round'; for (const p of pts) { g.beginPath(); g.moveTo(p[0], p[1]); g.quadraticCurveTo(p[2], p[3], p[4], p[5]); g.stroke(); } };

function hairBack(g, s, M, J, P, t) {
  const r = M.hw / 2, a = M.hh / 2, col = s.hair, sw = P.sway || 0;
  withXf(g, J.head, J.headA, () => {
    switch (s.hairStyle) {
      case 'afro': blob(g, Array.from({ length: 16 }, (_, i) => { const q = i / 16 * Math.PI * 2; return [Math.cos(q) * r * 1.25, a * 0.22 + Math.sin(q) * a * 1.0, r * 0.36]; }).concat([[0, a * 0.2, r * 1.2]]), col); break;
      case 'puff': blob(g, Array.from({ length: 10 }, (_, i) => { const q = i / 10 * Math.PI * 2; return [Math.cos(q) * r * 0.42, a * 1.2 + Math.sin(q) * r * 0.4, r * 0.24]; }).concat([[0, a * 1.2, r * 0.45]]), col); break;
      case 'bun': blob(g, [[0, a * 1.12, r * 0.36], [r * 0.12, a * 1.2, r * 0.26]], col); break;
      case 'bob': shape(g, c => { c.moveTo(-r * 1.2, -a * 0.55); c.bezierCurveTo(-r * 1.35, a * 0.9, -r * 0.7, a * 1.18, 0, a * 1.16); c.bezierCurveTo(r * 0.7, a * 1.18, r * 1.35, a * 0.9, r * 1.2, -a * 0.55); c.quadraticCurveTo(0, -a * 0.7, -r * 1.2, -a * 0.55); }, col); break;
      case 'long': shape(g, c => { c.moveTo(-r * 1.15, -a * 1.55); c.bezierCurveTo(-r * 1.5, a * 0.6, -r * 0.8, a * 1.18, 0, a * 1.16); c.bezierCurveTo(r * 0.8, a * 1.18, r * 1.5, a * 0.6, r * 1.15, -a * 1.55); c.quadraticCurveTo(0, -a * 1.7, -r * 1.15, -a * 1.55); }, col); break;
      case 'pony': {
        const q = (18 + sw * 22) * D2R;
        withXf(g, { x: r * 0.55, y: a * 0.75 }, -q, () => shape(g, c => { c.moveTo(-r * 0.18, 0); c.bezierCurveTo(r * 0.9, r * 0.1, r * 0.75, -a * 1.1, r * 0.22, -a * 1.45); c.bezierCurveTo(r * 0.3, -a * 0.9, r * 0.1, -a * 0.4, -r * 0.18, 0); }, col));
        break;
      }
      case 'pigtails': for (const sg of [-1, 1]) blob(g, [[sg * r * 1.3, a * 0.25 - sw * sg * 0.01, r * 0.3], [sg * r * 1.45, a * 0.0, r * 0.26], [sg * r * 1.38, -a * 0.22, r * 0.22]], col); break;
    }
  });
}

function head(g, s, M, J, P) {
  const r = M.hw / 2, a = M.hh / 2, skin = s.skin, col = s.hair, dark = shade(col, -0.35);
  const F = P.face || {}, open = F.open || 0, happy = F.happy || 0, look = F.look || 0;
  withXf(g, J.head, J.headA, () => {
    // ears
    for (const sg of [-1, 1]) { ell(g, sg * r * 0.97, -a * 0.04, r * 0.17, a * 0.2, skin, true); ell(g, sg * r * 0.98, -a * 0.05, r * 0.08, a * 0.1, shade(skin, -0.14)); }
    shape(g, c => facePath(c, r, a, M.kid), skin);
    // features
    const ey = (M.kid ? -0.08 : -0.02) * a + look * a * 0.05, ex = r * (M.kid ? 0.38 : 0.36), er = r * (M.kid ? 0.1 : 0.085);
    for (const sg of [-1, 1]) ell(g, sg * r * 0.58, -a * 0.32, r * 0.17, a * 0.09, 'rgba(236,108,108,0.26)');
    if (s.glasses) for (const sg of [-1, 1]) { g.strokeStyle = INK; g.lineWidth = r * 0.06; g.beginPath(); g.arc(sg * ex, ey, r * 0.24, 0, 7); g.stroke(); }
    if (s.glasses) { g.beginPath(); g.moveTo(-ex + r * 0.24, ey + a * 0.02); g.quadraticCurveTo(0, ey + a * 0.08, ex - r * 0.24, ey + a * 0.02); g.stroke(); }
    for (const sg of [-1, 1]) {
      if (happy > 0.5) { g.strokeStyle = '#2A1A14'; g.lineWidth = r * 0.075; g.lineCap = 'round'; g.beginPath(); g.arc(sg * ex, ey - er * 0.6, er * 1.25, Math.PI * 0.15, Math.PI * 0.85); g.stroke(); }
      else { ell(g, sg * ex, ey, er, er * 1.32, '#2A1A14'); ell(g, sg * ex - er * 0.3, ey + er * 0.45, er * 0.34, er * 0.34, '#FFFFFF'); }
      // brows
      const by = ey + a * (0.25 + (F.brow || 0) * 0.08 + happy * 0.04);
      g.strokeStyle = s.brow ?? (s.hairStyle === 'bald' || s.light ? shade(col, -0.45) : dark); g.lineWidth = r * 0.085; g.lineCap = 'round';
      g.beginPath(); g.moveTo(sg * (ex - r * 0.15), by); g.quadraticCurveTo(sg * ex, by + a * 0.06, sg * (ex + r * 0.16), by - a * 0.02); g.stroke();
    }
    // nose
    g.strokeStyle = shade(skin, -0.3); g.lineWidth = r * 0.06; g.lineCap = 'round';
    g.beginPath(); g.moveTo(r * 0.02, -a * 0.1); g.quadraticCurveTo(r * 0.12, -a * 0.24, -r * 0.02, -a * 0.27); g.stroke();
    if (s.beard) shape(g, c => { c.moveTo(-r * 0.98, a * 0.05); c.bezierCurveTo(-r * 0.95, -a * 0.6, -r * 0.5, -a * 1.06, 0, -a * 1.06); c.bezierCurveTo(r * 0.5, -a * 1.06, r * 0.95, -a * 0.6, r * 0.98, a * 0.05); c.bezierCurveTo(r * 0.8, -a * 0.35, r * 0.4, -a * 0.36, 0, -a * 0.34); c.bezierCurveTo(-r * 0.4, -a * 0.36, -r * 0.8, -a * 0.35, -r * 0.98, a * 0.05); }, col);
    if (s.mustache) shape(g, c => { c.moveTo(-r * 0.34, -a * 0.4); c.quadraticCurveTo(0, -a * 0.26, r * 0.34, -a * 0.4); c.quadraticCurveTo(0, -a * 0.36, -r * 0.34, -a * 0.4); }, col);
    // mouth
    const my = -a * 0.47;
    if (open < 0.15) {
      g.strokeStyle = '#5A2126'; g.lineWidth = r * 0.07; g.lineCap = 'round';
      g.beginPath(); g.moveTo(-r * 0.24, my + a * 0.04); g.quadraticCurveTo(0, my - a * 0.13, r * 0.24, my + a * 0.04); g.stroke();
    } else {
      const w = r * (0.26 + 0.08 * open), d = a * (0.12 + 0.2 * open);
      g.save();
      g.beginPath(); g.moveTo(-w, my + a * 0.05); g.quadraticCurveTo(0, my + a * 0.0, w, my + a * 0.05); g.quadraticCurveTo(w * 0.8, my - d, 0, my - d); g.quadraticCurveTo(-w * 0.8, my - d, -w, my + a * 0.05); g.closePath();
      g.fillStyle = '#5A1E24'; g.fill(); g.clip();
      g.fillStyle = '#FFFFFF'; g.fillRect(-w, my - a * 0.02, w * 2, a * 0.08);
      ell(g, 0, my - d * 0.95, w * 0.6, d * 0.42, '#E0707A');
      g.restore();
      g.strokeStyle = INK; g.lineWidth = r * 0.04; g.beginPath(); g.moveTo(-w, my + a * 0.05); g.quadraticCurveTo(0, my + a * 0.0, w, my + a * 0.05); g.quadraticCurveTo(w * 0.8, my - d, 0, my - d); g.quadraticCurveTo(-w * 0.8, my - d, -w, my + a * 0.05); g.stroke();
    }
    hairFront(g, s, r, a, col, dark, P);
    hat(g, s, r, a);
  });
}

function hairFront(g, s, r, a, col, dark, P) {
  switch (s.hairStyle) {
    case 'short': case 'pony': case 'bun': case 'puff':
      cap(g, r, a, col, s.hairStyle === 'short' ? a * 0.12 : a * 0.06, c => {
        c.quadraticCurveTo(r * 0.92, a * 0.6, r * 0.42, a * 0.56); c.quadraticCurveTo(-r * 0.25, a * 0.5, -r * 0.62, a * 0.34); c.quadraticCurveTo(-r * 0.95, a * 0.3, -r * 1.05, a * 0.12);
      });
      strands(g, dark, [[r * 0.5, a * 0.9, r * 0.1, a * 0.75, -r * 0.4, a * 0.5], [r * 0.1, a * 1.0, -r * 0.3, a * 0.85, -r * 0.75, a * 0.48]], r * 0.04);
      if (s.hairStyle === 'puff') { g.fillStyle = s.tie ?? '#11ACDB'; g.beginPath(); g.ellipse(0, a * 1.02, r * 0.3, a * 0.06, 0, 0, 7); g.fill(); }
      if (s.hairStyle === 'pony') { g.fillStyle = s.tie ?? '#F0657A'; g.beginPath(); g.arc(r * 0.6, a * 0.78, r * 0.09, 0, 7); g.fill(); }
      break;
    case 'buzz': case 'fade':
      cap(g, r, a, s.hairStyle === 'fade' ? col : shade(col, 0.1), s.hairStyle === 'fade' ? a * 0.2 : a * 0.03, c => { c.quadraticCurveTo(r * 0.95, a * 0.52, r * 0.5, a * 0.54); c.quadraticCurveTo(0, a * 0.6, -r * 0.5, a * 0.54); c.quadraticCurveTo(-r * 0.95, a * 0.52, -r * 1.05, a * 0.12); }, 0.2);
      if (s.hairStyle === 'fade') strands(g, dark, [[-r * 0.5, a * 1.05, 0, a * 1.15, r * 0.5, a * 1.05]], r * 0.05);
      break;
    case 'curly': case 'afro': {
      const n = 9, pts = [];
      for (let i = 0; i <= n; i++) { const q = Math.PI * (0.02 + 0.96 * i / n); pts.push([Math.cos(q) * r * 0.98, a * 0.3 + Math.sin(q) * a * (s.hairStyle === 'afro' ? 0.82 : 0.78), r * (s.hairStyle === 'afro' ? 0.3 : 0.26)]); }
      blob(g, pts.concat([[0, a * 0.72, r * 0.6]]), col);
      break;
    }
    case 'bob': case 'long':
      shape(g, c => {
        c.moveTo(-r * 1.1, s.hairStyle === 'bob' ? -a * 0.5 : -a * 0.7);
        c.bezierCurveTo(-r * 1.22, a * 0.85, -r * 0.6, a * 1.12, 0, a * 1.1); c.bezierCurveTo(r * 0.6, a * 1.12, r * 1.22, a * 0.85, r * 1.1, s.hairStyle === 'bob' ? -a * 0.5 : -a * 0.7);
        if (s.hairStyle === 'bob') { c.quadraticCurveTo(r * 0.95, -a * 0.1, r * 0.9, a * 0.3); c.quadraticCurveTo(r * 0.3, a * 0.4, -r * 0.1, a * 0.45); c.quadraticCurveTo(-r * 0.6, a * 0.4, -r * 0.9, a * 0.3); c.quadraticCurveTo(-r * 0.95, -a * 0.1, -r * 1.1, -a * 0.5); }
        else { c.quadraticCurveTo(r * 0.92, a * 0.2, r * 0.75, a * 0.55); c.quadraticCurveTo(r * 0.3, a * 0.75, r * 0.04, a * 0.92); c.quadraticCurveTo(-r * 0.3, a * 0.75, -r * 0.75, a * 0.55); c.quadraticCurveTo(-r * 0.92, a * 0.2, -r * 1.1, -a * 0.7); }
      }, col);
      strands(g, dark, [[-r * 0.1, a * 0.95, -r * 0.6, a * 0.7, -r * 0.95, a * 0.0], [r * 0.15, a * 0.95, r * 0.65, a * 0.7, r * 0.95, a * 0.0]], r * 0.04);
      break;
    case 'pigtails':
      cap(g, r, a, col, a * 0.06, c => { c.quadraticCurveTo(r * 0.85, a * 0.55, r * 0.05, a * 0.62); c.quadraticCurveTo(-r * 0.85, a * 0.55, -r * 1.05, a * 0.12); });
      g.strokeStyle = dark; g.lineWidth = r * 0.04; g.beginPath(); g.moveTo(0, a * 1.05); g.lineTo(0, a * 0.64); g.stroke();
      for (const sg of [-1, 1]) { g.fillStyle = s.tie ?? '#FFD100'; g.beginPath(); g.arc(sg * r * 1.08, a * 0.32, r * 0.11, 0, 7); g.fill(); }
      break;
    case 'bald':
      for (const sg of [-1, 1]) blob(g, [[sg * r * 0.95, a * 0.25, r * 0.22], [sg * r * 0.88, a * 0.45, r * 0.18], [sg * r * 0.98, a * 0.05, r * 0.18]], col);
      g.fillStyle = 'rgba(255,255,255,0.35)'; g.beginPath(); g.ellipse(-r * 0.3, a * 0.78, r * 0.25, a * 0.08, -0.3, 0, 7); g.fill();
      break;
  }
}

function hat(g, s, r, a) {
  if (!s.hat) return;
  const col = s.hatColor ?? '#0B1728';
  if (s.hat === 'cap' || s.hat === 'capBack') {
    shape(g, c => { c.moveTo(-r * 1.08, a * 0.3); c.bezierCurveTo(-r * 1.1, a * 1.15, r * 1.1, a * 1.15, r * 1.08, a * 0.3); c.quadraticCurveTo(0, a * 0.42, -r * 1.08, a * 0.3); }, col);
    g.strokeStyle = shade(col, -0.25); g.lineWidth = r * 0.035; g.beginPath(); g.moveTo(0, a * 1.02); g.lineTo(0, a * 0.38); g.stroke();
    if (s.hat === 'cap') {
      shape(g, c => { c.moveTo(-r * 1.18, a * 0.3); c.quadraticCurveTo(0, a * 0.5, r * 1.18, a * 0.3); c.quadraticCurveTo(r * 1.1, a * 0.08, 0, a * 0.1); c.quadraticCurveTo(-r * 1.1, a * 0.08, -r * 1.18, a * 0.3); }, shade(col, -0.18));
      if (s.hatLogo) ell(g, 0, a * 0.68, r * 0.2, r * 0.2, s.hatLogo);
    } else {
      shape(g, c => { c.moveTo(-r * 0.3, a * 0.33); c.quadraticCurveTo(0, a * 0.62, r * 0.3, a * 0.33); c.closePath(); }, s.hair);
      line(g, [{ x: -r * 0.3, y: a * 0.36 }, { x: r * 0.3, y: a * 0.36 }], a * 0.05, shade(col, -0.2), 'butt');
    }
    ell(g, 0, a * 1.05, r * 0.08, r * 0.06, shade(col, -0.2));
  } else if (s.hat === 'visor') {
    shape(g, c => { c.moveTo(-r * 1.06, a * 0.32); c.quadraticCurveTo(0, a * 0.62, r * 1.06, a * 0.32); c.lineTo(r * 1.04, a * 0.52); c.quadraticCurveTo(0, a * 0.82, -r * 1.04, a * 0.52); c.closePath(); }, col);
    shape(g, c => { c.moveTo(-r * 1.2, a * 0.36); c.quadraticCurveTo(0, a * 0.62, r * 1.2, a * 0.36); c.quadraticCurveTo(r * 1.1, a * 0.12, 0, a * 0.14); c.quadraticCurveTo(-r * 1.1, a * 0.12, -r * 1.2, a * 0.36); }, shade(col, -0.18));
  } else if (s.hat === 'headband') {
    shape(g, c => { c.moveTo(-r * 1.04, a * 0.4); c.quadraticCurveTo(0, a * 0.66, r * 1.04, a * 0.4); c.lineTo(r * 1.02, a * 0.6); c.quadraticCurveTo(0, a * 0.86, -r * 1.02, a * 0.6); c.closePath(); }, col);
  }
}

// ------------------------------------------------------------------ public
export function drawPerson(g, s, P, art) {
  const M = measure(s), J = solve(M, P);
  LW = 0.0085 * (s.kid ? 0.9 : 1);
  hairBack(g, s, M, J, P);
  legs(g, s, M, J);
  bottoms(g, s, M, J);
  shoes(g, s, M, J);
  neck(g, s, M, J);
  torso(g, s, M, J, art);
  arms(g, s, M, J, P);
  head(g, s, M, J, P);
}

// poses -----------------------------------------------------------------------------------------
export const POSE = {
  stand: { arms: { [-1]: { s: 9, e: -8 }, [1]: { s: 12, e: -14 } }, face: { open: 0 } },
  ready: { crouch: 0.03, arms: { [-1]: { s: 28, e: -70 }, [1]: { s: 30, e: -62 } }, face: { open: 0, look: 1 } },
  cheer: { jump: 0.1, tuck: 0.015, arms: { [-1]: { s: 152, e: 12 }, [1]: { s: 150, e: 14 } }, face: { open: 1, happy: 1, brow: 1 } },
  pump: { crouch: 0.02, arms: { [-1]: { s: 20, e: -70 }, [1]: { s: 96, e: 92 } }, face: { open: 0.8, happy: 1, brow: 1 } },
  clap: { arms: { [-1]: { s: 32, e: -134 }, [1]: { s: 32, e: -134 } }, face: { open: 0.6, happy: 1 } },
  point: { arms: { [-1]: { s: 10, e: -8 }, [1]: { s: 166, e: 4 } }, face: { open: 0.4, look: 1, brow: 1 } },
};
export function blend(A, B, k) {
  const out = {}, keys = new Set([...Object.keys(A), ...Object.keys(B)]);
  for (const key of keys) {
    const a = A[key], b = B[key];
    if (key === 'arms') out.arms = { [-1]: mixArm(a?.[-1], b?.[-1], k), [1]: mixArm(a?.[1], b?.[1], k) };
    else if (key === 'face') { out.face = {}; for (const f of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) out.face[f] = (a?.[f] || 0) * (1 - k) + (b?.[f] || 0) * k; }
    else if (key === 'feet') out.feet = { [-1]: (a?.[-1] || 0) * (1 - k) + (b?.[-1] || 0) * k, [1]: (a?.[1] || 0) * (1 - k) + (b?.[1] || 0) * k };
    else out[key] = (a || 0) * (1 - k) + (b || 0) * k;
  }
  return out;
}
const mixArm = (a = { s: 10, e: -8 }, b = { s: 10, e: -8 }, k) => ({ s: a.s * (1 - k) + b.s * k, e: a.e * (1 - k) + b.e * k });
export const mirrorPose = P => ({ ...P, lean: -(P.lean || 0), arms: P.arms && { [-1]: P.arms[1], [1]: P.arms[-1] } });

// the art the shirts use (the Bounce mark, plus a white copy for sky-blue staff polos)
export async function loadArt(url) {
  const img = new Image(); img.src = url; await img.decode();
  const w = document.createElement('canvas'); w.width = img.width; w.height = img.height;
  const g = w.getContext('2d'); g.drawImage(img, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, w.width, w.height);
  return { mark: img, markWhite: w };
}

// ------------------------------------------------------------------ the cast, by program bin
const S = SKIN;
export const CROWD = [
  // JUNIORS
  { name: 'Coach Ray', bin: 0, x: -1.6, row: 0, s: { skin: S[2], hair: '#3B2A1E', hairStyle: 'short', beard: true, top: 'polo', shirt: '#11ACDB', logo: 'white', bottom: '#1A2030', legs: 'shorts', shoe: '#FFFFFF', shoeAccent: '#11ACDB', paddle: '#0B1728', paddleArt: 'rgba(17,172,219,0.85)', whistle: true, h: 1.8, build: 1.05 } },
  { name: 'Mia', bin: 0, x: -3.4, row: 1, s: { kid: true, h: 1.2, skin: S[4], hair: '#1C1410', hairStyle: 'pigtails', tie: '#FFD100', top: 'tee', shirt: '#F0657A', bottom: '#7B5CD6', legs: 'skirt', shoe: '#FFFFFF', shoeAccent: '#F0657A', paddle: '#FFD100', paddleArt: 'rgba(240,101,122,0.8)', hand: -1 } },
  { name: 'Leo', bin: 0, x: 2.2, row: 1, s: { kid: true, h: 1.32, skin: S[0], hair: '#8A5A2E', hairStyle: 'short', hat: 'capBack', hatColor: '#D94A4A', top: 'tee', shirt: '#E8762D', bottom: '#1F3A5F', legs: 'shorts', shoe: '#1B1F26', sole: '#FFFFFF', paddle: '#11ACDB', sock: '#FFFFFF', sockStripe: '#D94A4A' } },
  // CLINICS
  { name: 'Coach Ana', bin: 1, x: -1.2, row: 0, s: { skin: S[1], hair: '#3A2418', hairStyle: 'pony', tie: '#11ACDB', hat: 'visor', hatColor: '#0B1728', top: 'polo', shirt: '#11ACDB', logo: 'white', bottom: '#14181F', legs: 'skirt', shoe: '#FFFFFF', shoeAccent: '#11ACDB', paddle: '#15181D', paddleArt: 'rgba(201,168,76,0.9)', h: 1.68, build: 0.94 } },
  { name: 'Sam', bin: 1, x: 3.2, row: 0, s: { skin: S[5], hair: '#121212', hairStyle: 'fade', glasses: true, top: 'tee', shirt: '#3E7D4E', bottom: '#3A3F47', legs: 'shorts', shoe: '#FFFFFF', shoeAccent: '#3E7D4E', paddle: '#E8762D', h: 1.78, ball: true, hand: -1 } },
  // OPEN PLAY
  { name: 'Dev', bin: 2, x: -3.4, row: 0, s: { skin: S[3], hair: '#15110E', hairStyle: 'curly', top: 'tee', shirt: '#14181F', trim: '#C9A84C', bottom: '#1F3A5F', legs: 'shorts', shoe: '#C9A84C', sole: '#FFFFFF', paddle: '#C9A84C', h: 1.8 } },
  { name: 'Kenji', bin: 2, x: 2.6, row: 0, s: { skin: S[1], hair: '#121212', hairStyle: 'buzz', hat: 'cap', hatColor: '#0B1728', hatLogo: '#11ACDB', top: 'tee', shirt: '#C9A84C', bottom: '#3A3F47', legs: 'shorts', shoe: '#1B1F26', sole: '#FFFFFF', paddle: '#15181D', paddleArt: 'rgba(17,172,219,0.85)', h: 1.74, hand: -1 } },
  { name: 'Tasha', bin: 2, x: -1.4, row: 1, s: { skin: S[4], hair: '#1C1410', hairStyle: 'puff', tie: '#11ACDB', top: 'vneck', shirt: '#F0657A', bottom: '#1A2030', legs: 'leggings', shoe: '#FFFFFF', shoeAccent: '#F0657A', paddle: '#11ACDB', h: 1.66, wristband: '#FFFFFF' } },
  { name: 'Jess', bin: 2, x: 3.4, row: 1, s: { skin: S[0], hair: '#E0B35C', hairStyle: 'pony', light: true, top: 'tee', shirt: '#14181F', trim: '#F7F6F2', bottom: '#F7F6F2', legs: 'skirt', shoe: '#FFFFFF', shoeAccent: '#11ACDB', paddle: '#F7F6F2', paddleArt: 'rgba(17,172,219,0.7)', h: 1.64, hand: -1 } },
  // LEAGUES (one team, matching jerseys)
  { name: 'Omar', bin: 3, x: -2.4, row: 0, s: { skin: S[4], hair: '#121212', hairStyle: 'buzz', beard: true, top: 'jersey', shirt: '#0B1728', trim: '#11ACDB', number: '7', bottom: '#0B1728', legs: 'shorts', stripe: '#11ACDB', shoe: '#FFFFFF', shoeAccent: '#11ACDB', paddle: '#11ACDB', h: 1.88, build: 1.06 } },
  { name: 'Priya', bin: 3, x: 2.8, row: 0, s: { skin: S[2], hair: '#17110D', hairStyle: 'long', top: 'jersey', shirt: '#0B1728', trim: '#11ACDB', number: '12', bottom: '#0B1728', legs: 'skirt', shoe: '#FFFFFF', shoeAccent: '#11ACDB', paddle: '#11ACDB', h: 1.62, hand: -1 } },
  { name: 'Ben', bin: 3, x: 0.6, row: 1, s: { skin: S[1], hair: '#6B4A2E', hairStyle: 'curly', top: 'jersey', shirt: '#0B1728', trim: '#11ACDB', number: '23', bottom: '#0B1728', legs: 'shorts', stripe: '#11ACDB', shoe: '#FFFFFF', shoeAccent: '#0B1728', paddle: '#11ACDB', h: 1.76, wristband: '#11ACDB' } },
  // LESSONS
  { name: 'Coach Chris', bin: 4, x: 2.0, row: 0, s: { skin: S[0], hair: '#8A3B22', hairStyle: 'short', light: true, top: 'polo', shirt: '#11ACDB', logo: 'white', bottom: '#CDB993', legs: 'shorts', shoe: '#FFFFFF', shoeAccent: '#11ACDB', paddle: '#11ACDB', h: 1.82 } },
  { name: 'Walt', bin: 4, x: -1.6, row: 1, s: { skin: S[0], hair: '#E9E5DD', hairStyle: 'bald', glasses: true, mustache: true, top: 'polo', shirt: '#2E6DB4', bottom: '#CDB993', legs: 'shorts', shoe: '#F2F2F0', paddle: '#15181D', h: 1.74, build: 1.12 } },
  // EVENTS
  { name: 'Gloria', bin: 5, x: 2.4, row: 0, s: { skin: S[3], hair: '#1C1410', hairStyle: 'afro', top: 'tee', shirt: '#FFD100', bottom: '#1A2030', legs: 'leggings', shoe: '#FFFFFF', shoeAccent: '#7B5CD6', prop: 'trophy', h: 1.7, medal: true } },
  { name: 'Theo', bin: 5, x: -2.6, row: 0, s: { skin: S[1], hair: '#D9B26A', hairStyle: 'short', light: true, top: 'tee', shirt: '#F7F6F2', stripeTee: '#11ACDB', bottom: '#1F3A5F', legs: 'shorts', shoe: '#1B1F26', sole: '#FFFFFF', paddle: '#7B5CD6', h: 1.78, medal: true, hand: -1 } },
  { name: 'Marge', bin: 5, x: 0.2, row: 1, s: { skin: S[1], hair: '#CFCBC4', hairStyle: 'bob', hat: 'visor', hatColor: '#2BB3A6', top: 'tee', shirt: '#2BB3A6', bottom: '#161B24', legs: 'leggings', shoe: '#FFFFFF', shoeAccent: '#7B5CD6', paddle: '#7B5CD6', h: 1.6 } },
];
