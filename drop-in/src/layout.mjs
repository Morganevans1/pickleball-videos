// The pegboard, in ball diameters (1 unit = one 74 mm pickleball). Shared by the physics bake
// (sim/bake.mjs, Node) and the renderer (src/main.js, browser), so both see the same board.
// Board plane is z = 0; +y is up; the bin floor is y = 0; the board's inner width runs x = -24..24.

export const UNIT_M = 0.074;           // metres per unit
export const BALL_R = 0.5;
export const HALF_W = 24;              // inner half-width of the board
export const BIN_TOP = 16;             // top of the bin dividers
export const DIVIDERS = [-16, -8, 0, 8, 16];
export const DIVIDER_R = 0.18;
export const BINS = ['JUNIORS', 'CLINICS', 'OPEN PLAY', 'LEAGUES', 'LESSONS', 'EVENTS']; // programs on bouncepb.com
export const binOf = x => Math.max(0, Math.min(5, Math.floor((x + HALF_W) / 8)));
export const binCenter = i => -HALF_W + 4 + 8 * i;
export const OPEN_PLAY = 2;

export const PEG_R = 0.3;
export const ROW0 = 18.6, ROW_DY = 2.5, NROWS = 21, PITCH = 3.2;
export const TOP = 71.4;               // inner top edge of the board (under the fascia)
export const SPAWN_Y = 73;             // balls appear behind the fascia and fall in

// Music: "Cat Walk" section, 130 BPM, downbeat at t = 0 of the spot.
export const BEAT = 60 / 130;
export const beat = n => n * BEAT;
export const T_KICK = beat(16);        // drums enter: the ten balls drop
export const T_FLOOD = beat(32);       // the flood
export const T_DROP = beat(48);        // the music lifts: the last ball lands in the logo
export const DUR = 30;
export const FPS = 30;

// Bullet time just before the drop: the simulation eases to a stop, holds while the camera circles the sign, and eases
// back in. The bake and everything it drives run on the content clock; the music, captions and camera run on video time.
export const FREEZE = { a: 20.05, b: 20.35, c: 21.35, d: 21.6 };
export const LAG = (FREEZE.b - FREEZE.a) / 2 + (FREEZE.c - FREEZE.b) + (FREEZE.d - FREEZE.c) / 2;
export const T_HERO = T_DROP - LAG;            // content time at which the hero must land so it lands on the beat
// content time at video time t: the integral of a speed that smoothsteps 1 -> 0 over [a,b] and 0 -> 1 over [c,d]
export function content(t) {
  const { a, b, c, d } = FREEZE;
  if (t <= a) return t;
  if (t < b) { const X = (t - a) / (b - a); return a + (b - a) * (X - X ** 3 + X ** 4 / 2); }
  if (t <= c) return a + (b - a) / 2;
  if (t < d) { const X = (t - c) / (d - c); return a + (b - a) / 2 + (d - c) * (X ** 3 - X ** 4 / 2); }
  return t - LAG;
}
// video time at which content time u happens (content() is monotonic; the hold maps to its first instant)
export function video(u) {
  if (u <= FREEZE.a) return u;
  if (u >= FREEZE.d - LAG) return u + LAG;
  let lo = FREEZE.a, hi = FREEZE.d;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (content(m) < u) lo = m; else hi = m; }
  return hi;
}

// The BOUNCE sign hangs in front of the board (z = SIGN.z). Its "B" has the ball cut right through it.
// Logo art: bounce-logo.png, opaque bbox [42,38]-[1921,613] px; the ball in the B is centred at (305,124), r ~ 56 px.
export const LOGO = { bbox: [42, 38, 1921, 613], ball: [305, 124], holePx: 57, size: [1962, 661] };
export const HOLE_R = 0.56;                                    // a 1-unit ball with a thin ring around it, like the logo
export const LOGO_K = HOLE_R / LOGO.holePx;                    // units per logo pixel
export const LOGO_W = (LOGO.bbox[2] - LOGO.bbox[0]) * LOGO_K;  // ~18.4
export const LOGO_H = (LOGO.bbox[3] - LOGO.bbox[1]) * LOGO_K;  // ~5.6
export const SIGN = { cx: 0, cy: 29.2, w: 21.4, h: 8.2, z: 1.05, depth: 0.25, padTop: 1.2 };
SIGN.top = SIGN.cy + SIGN.h / 2;
SIGN.bottom = SIGN.cy - SIGN.h / 2;
SIGN.logoX = SIGN.cx - LOGO_W / 2;                             // logo bbox left edge (world)
SIGN.logoTop = SIGN.top - SIGN.padTop;                         // logo bbox top edge (world)
export const HOLE = {
  x: SIGN.logoX + (LOGO.ball[0] - LOGO.bbox[0]) * LOGO_K,
  y: SIGN.logoTop - (LOGO.ball[1] - LOGO.bbox[1]) * LOGO_K,
};

// Hidden behind the sign: a little funnel and cup that only the hero ball collides with.
export const CUP = (() => {
  const mouthY = SIGN.top - 0.12, holeTop = HOLE.y + HOLE_R, inner = 0.52;
  return { mouthY, holeTop, inner, mouthHalf: 1.7, floorY: HOLE.y - BALL_R };
})();

export function pegs() {
  const out = [];
  for (let r = 0; r < NROWS; r++) {
    const y = ROW0 + r * ROW_DY, odd = r % 2 === 1;
    const xs = [];
    for (let x = odd ? -HALF_W + 3.2 : -HALF_W + 1.6; x < HALF_W - 0.5; x += PITCH) xs.push(+x.toFixed(3));
    if (odd) xs.push(-HALF_W + 0.25, HALF_W - 0.25);           // half-pegs against the walls
    for (const x of xs) {
      const behindSign = Math.abs(x - SIGN.cx) < SIGN.w / 2 + 0.6 && y > SIGN.bottom - 0.8 && y < SIGN.top + 2.2;
      if (!behindSign) out.push({ x, y, row: r });
    }
  }
  return out;
}
