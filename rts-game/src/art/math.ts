// Small 3D math kit for the sprite baker. Model space: x = right, y = forward (north), z = up.

export type V3 = [number, number, number];
/** Euler angles in degrees, applied as Rz · Ry · Rx (x first). */
export type Rot = [number, number, number];
/** Rigid transform, row-major 3×4: rotation columns 0–2, translation column 3. */
export type Mat = Float64Array;

export const DEG = Math.PI / 180;

export function ident(): Mat {
  const m = new Float64Array(12);
  m[0] = 1; m[5] = 1; m[10] = 1;
  return m;
}

export function mul(a: Mat, b: Mat): Mat {
  const o = new Float64Array(12);
  for (let r = 0; r < 3; r++) {
    const i = r * 4, a0 = a[i], a1 = a[i + 1], a2 = a[i + 2];
    o[i] = a0 * b[0] + a1 * b[4] + a2 * b[8];
    o[i + 1] = a0 * b[1] + a1 * b[5] + a2 * b[9];
    o[i + 2] = a0 * b[2] + a1 * b[6] + a2 * b[10];
    o[i + 3] = a0 * b[3] + a1 * b[7] + a2 * b[11] + a[i + 3];
  }
  return o;
}

/** Rotation + translation: T(t) · Rz · Ry · Rx. */
export function xf(t: V3 = [0, 0, 0], r: Rot = [0, 0, 0]): Mat {
  const cx = Math.cos(r[0] * DEG), sx = Math.sin(r[0] * DEG);
  const cy = Math.cos(r[1] * DEG), sy = Math.sin(r[1] * DEG);
  const cz = Math.cos(r[2] * DEG), sz = Math.sin(r[2] * DEG);
  const m = new Float64Array(12);
  m[0] = cz * cy; m[1] = cz * sy * sx - sz * cx; m[2] = cz * sy * cx + sz * sx; m[3] = t[0];
  m[4] = sz * cy; m[5] = sz * sy * sx + cz * cx; m[6] = sz * sy * cx - cz * sx; m[7] = t[1];
  m[8] = -sy; m[9] = cy * sx; m[10] = cy * cx; m[11] = t[2];
  return m;
}

export function pt(m: Mat, p: V3): V3 {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ];
}

export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export function norm(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

export const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
export const smooth = (t: number) => t * t * (3 - 2 * t);

/** Deterministic hash → [0, 1). */
export function hash3(x: number, y: number, z: number, seed = 0): number {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 144665) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Seeded random generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
