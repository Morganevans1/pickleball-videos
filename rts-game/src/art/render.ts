// A tiny software renderer that turns posed primitives into pixel-art frames.
// The camera looks down from the south at a fixed angle (a classic three-quarter RTS view),
// casts one ray per pixel, then quantises the lighting into a five-shade ramp, darkens the
// edges where one part passes in front of another, and adds a coloured outline and a ground shadow.

import { DEG, V3, add, hash3, norm } from "./math";
import { Line, Prim } from "./rig";
import { MATERIALS, MATERIAL_NAMES } from "./palette";

export const ELEVATION = 42; // camera angle above the horizon, degrees
const CE = Math.cos(ELEVATION * DEG), SE = Math.sin(ELEVATION * DEG);
/** Direction the camera looks (into the scene), screen-up, and toward the light. */
export const VIEW: V3 = [0, CE, -SE];
export const UP: V3 = [0, SE, CE];
export const LIGHT: V3 = norm([-0.45, -0.42, 0.8]);
const HALF: V3 = norm(add(LIGHT, [0, -CE, SE]));
const FAR = 400;

export interface Frame { w: number; h: number; ax: number; ay: number; scale: number }

export interface Buffers {
  w: number; h: number;
  depth: Float32Array; mat: Int16Array; part: Int16Array; line: Uint8Array;
  nx: Float32Array; ny: Float32Array; nz: Float32Array;
  light: Float32Array; spec: Float32Array; shadow: Uint8Array;
}

export function buffers(w: number, h: number): Buffers {
  const n = w * h;
  return {
    w, h,
    depth: new Float32Array(n), mat: new Int16Array(n), part: new Int16Array(n), line: new Uint8Array(n),
    nx: new Float32Array(n), ny: new Float32Array(n), nz: new Float32Array(n),
    light: new Float32Array(n), spec: new Float32Array(n), shadow: new Uint8Array(n),
  };
}

// ---------- ray / primitive intersection (allocation-free; normal written to N) ----------

let Nx = 0, Ny = 0, Nz = 0;

function toLocal(p: Prim, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, out: Float64Array) {
  const v = p.inv;
  out[0] = v[0] * ox + v[1] * oy + v[2] * oz + v[3];
  out[1] = v[4] * ox + v[5] * oy + v[6] * oz + v[7];
  out[2] = v[8] * ox + v[9] * oy + v[10] * oz + v[11];
  out[3] = v[0] * dx + v[1] * dy + v[2] * dz;
  out[4] = v[4] * dx + v[5] * dy + v[6] * dz;
  out[5] = v[8] * dx + v[9] * dy + v[10] * dz;
}

function setWorldNormal(p: Prim, x: number, y: number, z: number) {
  const m = p.m;
  const wx = m[0] * x + m[1] * y + m[2] * z, wy = m[4] * x + m[5] * y + m[6] * z, wz = m[8] * x + m[9] * y + m[10] * z;
  const l = Math.hypot(wx, wy, wz) || 1;
  Nx = wx / l; Ny = wy / l; Nz = wz / l;
}

const L = new Float64Array(6);

/** Distance along the ray to the primitive's surface, or -1. Sets Nx/Ny/Nz. */
function hit(p: Prim, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
  if (p.k === 3) return hitCapsule(p, ox, oy, oz, dx, dy, dz);
  toLocal(p, ox, oy, oz, dx, dy, dz, L);
  const lx = L[0], ly = L[1], lz = L[2], ex = L[3], ey = L[4], ez = L[5];
  if (p.k === 0) {
    const sx = p.s[0], sy = p.s[1], sz = p.s[2];
    const ux = lx / sx, uy = ly / sy, uz = lz / sz, vx = ex / sx, vy = ey / sy, vz = ez / sz;
    const a = vx * vx + vy * vy + vz * vz, b = ux * vx + uy * vy + uz * vz, c = ux * ux + uy * uy + uz * uz - 1;
    const disc = b * b - a * c;
    if (disc < 0) return -1;
    const t = (-b - Math.sqrt(disc)) / a;
    if (t <= 0) return -1;
    setWorldNormal(p, (lx + ex * t) / (sx * sx), (ly + ey * t) / (sy * sy), (lz + ez * t) / (sz * sz));
    return t;
  }
  if (p.k === 1) {
    let tmin = -Infinity, tmax = Infinity, axis = -1, sign = 0;
    const o = [lx, ly, lz], d = [ex, ey, ez];
    for (let i = 0; i < 3; i++) {
      const h = p.s[i];
      if (Math.abs(d[i]) < 1e-9) {
        if (Math.abs(o[i]) > h) return -1;
        continue;
      }
      let t1 = (-h - o[i]) / d[i], t2 = (h - o[i]) / d[i], s = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
      if (t1 > tmin) { tmin = t1; axis = i; sign = s; }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return -1;
    }
    if (tmin <= 0 || axis < 0) return -1;
    setWorldNormal(p, axis === 0 ? sign : 0, axis === 1 ? sign : 0, axis === 2 ? sign : 0);
    return tmin;
  }
  // cylinder around local z
  const r = p.s[0], h = p.s[2];
  let best = Infinity, nx = 0, ny = 0, nz = 0;
  const a = ex * ex + ey * ey;
  if (a > 1e-12) {
    const b = lx * ex + ly * ey, c = lx * lx + ly * ly - r * r;
    const disc = b * b - a * c;
    if (disc >= 0) {
      const t = (-b - Math.sqrt(disc)) / a;
      const z = lz + ez * t;
      if (t > 0 && Math.abs(z) <= h) { best = t; nx = (lx + ex * t) / r; ny = (ly + ey * t) / r; nz = 0; }
    }
  }
  if (Math.abs(ez) > 1e-12) {
    for (const s of [-1, 1]) {
      const t = (s * h - lz) / ez;
      if (t > 0 && t < best) {
        const x = lx + ex * t, y = ly + ey * t;
        if (x * x + y * y <= r * r) { best = t; nx = 0; ny = 0; nz = s; }
      }
    }
  }
  if (best === Infinity) return -1;
  setWorldNormal(p, nx, ny, nz);
  return best;
}

function hitCapsule(p: Prim, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
  const ax = p.a[0], ay = p.a[1], az = p.a[2];
  const bax = p.b[0] - ax, bay = p.b[1] - ay, baz = p.b[2] - az;
  const oax = ox - ax, oay = oy - ay, oaz = oz - az;
  const r = p.rad;
  const baba = bax * bax + bay * bay + baz * baz;
  const bard = bax * dx + bay * dy + baz * dz;
  const baoa = bax * oax + bay * oay + baz * oaz;
  const rdoa = dx * oax + dy * oay + dz * oaz;
  const oaoa = oax * oax + oay * oay + oaz * oaz;
  let t = -1;
  const A = baba - bard * bard, B = baba * rdoa - baoa * bard, C = baba * oaoa - baoa * baoa - r * r * baba;
  const h = B * B - A * C;
  if (h >= 0 && A > 1e-12) {
    const tt = (-B - Math.sqrt(h)) / A;
    const y = baoa + tt * bard;
    if (y > 0 && y < baba) t = tt;
    else {
      // end caps
      const cx = y <= 0 ? oax : ox - p.b[0], cy = y <= 0 ? oay : oy - p.b[1], cz = y <= 0 ? oaz : oz - p.b[2];
      const b2 = dx * cx + dy * cy + dz * cz, c2 = cx * cx + cy * cy + cz * cz - r * r, h2 = b2 * b2 - c2;
      if (h2 > 0) t = -b2 - Math.sqrt(h2);
    }
  } else {
    // ray parallel to the axis: test the nearer sphere
    const b2 = dx * oax + dy * oay + dz * oaz, c2 = oaoa - r * r, h2 = b2 * b2 - c2;
    if (h2 > 0) t = -b2 - Math.sqrt(h2);
  }
  if (t <= 0) return -1;
  const px = ox + dx * t - ax, py = oy + dy * t - ay, pz = oz + dz * t - az;
  let k = baba > 0 ? (px * bax + py * bay + pz * baz) / baba : 0;
  k = k < 0 ? 0 : k > 1 ? 1 : k;
  const nx = px - bax * k, ny = py - bay * k, nz = pz - baz * k;
  const l = Math.hypot(nx, ny, nz) || 1;
  Nx = nx / l; Ny = ny / l; Nz = nz / l;
  return t;
}

// ---------- rasterising ----------

export function raster(prims: Prim[], lines: Line[], fr: Frame, shadowR: number, B: Buffers): Buffers {
  const { w, h, ax, ay, scale } = fr;
  B.depth.fill(Infinity); B.mat.fill(-1); B.part.fill(-1); B.line.fill(0); B.shadow.fill(0);
  const [Ux, Uy, Uz] = UP, [Vx, Vy, Vz] = VIEW;

  for (const p of prims) {
    // screen-space bounds from the bounding sphere
    const scx = p.c[0], scy = -(p.c[0] * UP[0] + p.c[1] * Uy + p.c[2] * Uz);
    const i0 = Math.max(0, Math.floor(ax + (scx - p.br) * scale)), i1 = Math.min(w - 1, Math.ceil(ax + (scx + p.br) * scale));
    const j0 = Math.max(0, Math.floor(ay + (scy - p.br) * scale)), j1 = Math.min(h - 1, Math.ceil(ay + (scy + p.br) * scale));
    for (let j = j0; j <= j1; j++) {
      const sy = (j + 0.5 - ay) / scale;
      for (let i = i0; i <= i1; i++) {
        const sx = (i + 0.5 - ax) / scale;
        const ox = sx - sy * Ux - FAR * Vx, oy = -sy * Uy - FAR * Vy, oz = -sy * Uz - FAR * Vz;
        const t = hit(p, ox, oy, oz, Vx, Vy, Vz);
        const idx = j * w + i;
        if (t > 0 && t < B.depth[idx]) {
          B.depth[idx] = t; B.mat[idx] = p.mat; B.part[idx] = p.part;
          let nx = Nx, ny = Ny, nz = Nz;
          if (p.rough > 0) {
            // jitter the normal per world-space cell so leaves, hair and mail break into clusters
            const qx = Math.floor(ox + Vx * t), qy = Math.floor(oy + Vy * t), qz = Math.floor(oz + Vz * t);
            nx += (hash3(qx, qy, qz, 1) - 0.5) * p.rough;
            ny += (hash3(qx, qy, qz, 2) - 0.5) * p.rough;
            nz += (hash3(qx, qy, qz, 3) - 0.5) * p.rough;
            const l = Math.hypot(nx, ny, nz) || 1;
            nx /= l; ny /= l; nz /= l;
          }
          B.nx[idx] = nx; B.ny[idx] = ny; B.nz[idx] = nz;
          const diff = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
          B.light[idx] = 0.3 + 0.8 * diff;
          B.spec[idx] = p.metal ? Math.pow(Math.max(0, nx * HALF[0] + ny * HALF[1] + nz * HALF[2]), 24) : 0;
        }
      }
    }
  }

  // one-pixel lines: strings, reins, arrow shafts
  for (const ln of lines) {
    const pi = (p: V3) => ax + p[0] * scale, pj = (p: V3) => ay - (p[0] * Ux + p[1] * Uy + p[2] * Uz) * scale;
    const pd = (p: V3) => p[0] * Vx + p[1] * Vy + p[2] * Vz + FAR;
    const x0 = pi(ln.a), y0 = pj(ln.a), x1 = pi(ln.b), y1 = pj(ln.b), d0 = pd(ln.a), d1 = pd(ln.b);
    const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))) + 1;
    for (let k = 0; k <= steps; k++) {
      const u = k / steps;
      const i = Math.floor(x0 + (x1 - x0) * u), j = Math.floor(y0 + (y1 - y0) * u);
      if (i < 0 || j < 0 || i >= w || j >= h) continue;
      const idx = j * w + i, d = d0 + (d1 - d0) * u - 0.3;
      if (d < B.depth[idx]) {
        B.depth[idx] = d; B.mat[idx] = ln.mat; B.part[idx] = 1000 + ln.part; B.line[idx] = 1;
        B.light[idx] = 0.92; B.spec[idx] = 0;
        B.nx[idx] = 0; B.ny[idx] = -CE; B.nz[idx] = SE;
      }
    }
  }

  // ground shadow: march from the ground toward the light and see if anything blocks it
  const [Lx, Ly, Lz] = LIGHT;
  for (let j = 0; j < h; j++) {
    const sy = (j + 0.5 - ay) / scale;
    for (let i = 0; i < w; i++) {
      const idx = j * w + i;
      if (B.mat[idx] >= 0) continue;
      const sx = (i + 0.5 - ax) / scale;
      const ox = sx - sy * Ux - FAR * Vx, oy = -sy * Uy - FAR * Vy, oz = -sy * Uz - FAR * Vz;
      const tg = -oz / Vz;
      const gx = ox + Vx * tg, gy = oy + Vy * tg;
      if (gx * gx + gy * gy > shadowR * shadowR) continue;
      const sx0 = gx + Lx * 0.05, sy0 = gy + Ly * 0.05, sz0 = Lz * 0.05;
      for (const p of prims) {
        const wx = p.c[0] - sx0, wy = p.c[1] - sy0, wz = p.c[2] - sz0;
        const proj = wx * Lx + wy * Ly + wz * Lz;
        if (proj < -p.br) continue;
        if (wx * wx + wy * wy + wz * wz - proj * proj > p.br * p.br) continue;
        if (hit(p, sx0, sy0, sz0, Lx, Ly, Lz) > 0) { B.shadow[idx] = 1; break; }
      }
    }
  }
  return B;
}

// ---------- turning buffers into pixels ----------

const T0 = 0.5, T1 = 0.72, T2 = 0.98; // light thresholds between ramp shades
const EDGE = 1.6; // depth jump (model units) that counts as one part passing in front of another
const NB = [-1, 1, 0, 0], NBJ = [0, 0, -1, 1];

/** Write palette codes for one frame into a sheet: 0 empty, 1 shadow, 2 + mat*8 + shade (0-4 lit, 5 outline). */
export function compose(B: Buffers, out: Uint16Array, outW: number, ox: number, oy: number) {
  const { w, h } = B;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const idx = j * w + i, m = B.mat[idx];
      let code = 0;
      if (m >= 0) {
        const lt = B.light[idx];
        let shade = lt < T0 ? 0 : lt < T1 ? 1 : lt < T2 ? 2 : 3;
        if (B.spec[idx] > 0.55) shade = 4;
        if (!B.line[idx]) {
          for (let k = 0; k < 4; k++) {
            const ni = i + NB[k], nj = j + NBJ[k];
            if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue;
            const n = nj * w + ni;
            if (B.mat[n] >= 0 && !B.line[n] && B.part[n] !== B.part[idx] && B.depth[idx] - B.depth[n] > EDGE) {
              shade = Math.max(0, Math.min(shade, 3) - 1);
              break;
            }
          }
        }
        code = 2 + m * 8 + shade;
      } else {
        let best = -1, bd = Infinity;
        for (let k = 0; k < 4; k++) {
          const ni = i + NB[k], nj = j + NBJ[k];
          if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue;
          const n = nj * w + ni;
          if (B.mat[n] >= 0 && !B.line[n] && B.depth[n] < bd) { bd = B.depth[n]; best = B.mat[n]; }
        }
        if (best >= 0) code = 2 + best * 8 + 5;
        else if (B.shadow[idx]) code = 1;
      }
      out[(oy + j) * outW + ox + i] = code;
    }
  }
}

/** Debug views for the "how it's made" figure: flat colour per part, or smooth unquantised shading. */
export function debugImage(B: Buffers, mode: "parts" | "smooth"): ImageData {
  const img = new ImageData(B.w, B.h);
  const d = new Uint32Array(img.data.buffer);
  const baseRGB = MATERIAL_NAMES.map((n) => {
    const m = MATERIALS[n];
    const hx = m.team ? "#2f6fe0" : m.base;
    return [parseInt(hx.slice(1, 3), 16), parseInt(hx.slice(3, 5), 16), parseInt(hx.slice(5, 7), 16)];
  });
  for (let idx = 0; idx < B.w * B.h; idx++) {
    const m = B.mat[idx];
    if (m < 0) {
      if (B.shadow[idx]) d[idx] = (70 << 24) | 0x1c0c14;
      continue;
    }
    let r: number, g: number, b: number;
    if (mode === "parts") {
      const hue = ((B.part[idx] % 1000) * 137.5) % 360;
      const [cr, cg, cb] = hsl(hue, 0.55, 0.32 + 0.38 * Math.min(1, B.light[idx] / 1.1));
      r = cr; g = cg; b = cb;
    } else {
      const k = Math.min(1.25, B.light[idx]) + B.spec[idx] * 0.6;
      [r, g, b] = baseRGB[m].map((v) => Math.min(255, v * k));
    }
    d[idx] = (255 << 24) | (Math.round(b) << 16) | (Math.round(g) << 8) | Math.round(r);
  }
  return img;
}

function hsl(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}
