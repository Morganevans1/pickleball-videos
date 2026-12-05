// Skeletons, poses and the parts that hang on them. A model is a list of bones (each pivoting
// in its parent's space) plus simple solid shapes attached to bones. Posing the skeleton and
// flattening it gives world-space primitives for the renderer.

import { Mat, Rot, V3, ident, mul, pt, xf, sub, dot } from "./math";
import { MATERIAL_INDEX, MATERIALS } from "./palette";

export interface Bone { name: string; parent: string | null; at: V3 }

/** r: bone rotations (deg), o: extra bone offsets, f: free parameters (visibility flags, blends). */
export interface Pose { r?: Record<string, Rot>; o?: Record<string, V3>; f?: Record<string, number> }

export type Shape =
  | { k: "ell"; c: V3; s: V3; r?: Rot }
  | { k: "box"; c: V3; s: V3; r?: Rot }
  | { k: "cyl"; c: V3; rad: number; half: number; r?: Rot }
  | { k: "cap"; a: V3; b: V3; rad: number }
  | { k: "line"; a: V3; b: V3 };

export type Flags = Record<string, number>;
export interface Part { bone: string; shape: Shape; mat: string; when?: (f: Flags) => boolean }

export interface Model {
  bones: Bone[];
  parts: Part[];
  /** Geometry that depends on the posed skeleton, e.g. a bow string pulled to the hand. Use bone "@world". */
  dyn?: (W: (bone: string) => Mat, f: Flags, out: Part[]) => void;
}

/** World-space solid. k: 0 ellipsoid, 1 box, 2 cylinder (local z axis), 3 capsule. */
export interface Prim {
  k: 0 | 1 | 2 | 3;
  m: Mat; inv: Mat;
  s: V3;
  a: V3; b: V3; rad: number;
  mat: number; part: number; rough: number; metal: boolean;
  c: V3; br: number;
}
export interface Line { a: V3; b: V3; mat: number; part: number }

const WORLD = ident();

function invRigid(m: Mat): Mat {
  const o = new Float64Array(12);
  // transpose rotation
  o[0] = m[0]; o[1] = m[4]; o[2] = m[8];
  o[4] = m[1]; o[5] = m[5]; o[6] = m[9];
  o[8] = m[2]; o[9] = m[6]; o[10] = m[10];
  o[3] = -(o[0] * m[3] + o[1] * m[7] + o[2] * m[11]);
  o[7] = -(o[4] * m[3] + o[5] * m[7] + o[6] * m[11]);
  o[11] = -(o[8] * m[3] + o[9] * m[7] + o[10] * m[11]);
  return o;
}

export function solve(model: Model, pose: Pose, root: Mat): Map<string, Mat> {
  const W = new Map<string, Mat>();
  W.set("@world", WORLD);
  for (const b of model.bones) {
    const parent = b.parent ? W.get(b.parent) : root;
    if (!parent) throw new Error(`bone ${b.name}: parent ${b.parent} must come first`);
    const o = pose.o?.[b.name];
    const at: V3 = o ? [b.at[0] + o[0], b.at[1] + o[1], b.at[2] + o[2]] : b.at;
    W.set(b.name, mul(parent, xf(at, pose.r?.[b.name] ?? [0, 0, 0])));
  }
  return W;
}

/** Pose the model facing `yaw` degrees and flatten it to primitives and lines. */
export function flatten(model: Model, pose: Pose, yaw: number): { prims: Prim[]; lines: Line[] } {
  const W = solve(model, pose, xf([0, 0, 0], [0, 0, yaw]));
  const get = (n: string) => {
    const m = W.get(n);
    if (!m) throw new Error(`unknown bone ${n}`);
    return m;
  };
  const f = pose.f ?? {};
  const parts = model.parts.filter((p) => !p.when || p.when(f));
  if (model.dyn) model.dyn(get, f, parts);
  const prims: Prim[] = [];
  const lines: Line[] = [];
  parts.forEach((p, part) => {
    const mi = MATERIAL_INDEX[p.mat];
    if (mi === undefined) throw new Error(`unknown material ${p.mat}`);
    const mat = MATERIALS[p.mat];
    const B = get(p.bone);
    const sh = p.shape;
    if (sh.k === "line") {
      lines.push({ a: pt(B, sh.a), b: pt(B, sh.b), mat: mi, part });
      return;
    }
    const base = { mat: mi, part, rough: mat.rough ?? 0, metal: !!mat.metal };
    if (sh.k === "cap") {
      const a = pt(B, sh.a), b = pt(B, sh.b);
      const c: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      const half = Math.sqrt(dot(sub(b, a), sub(b, a))) / 2;
      prims.push({ ...base, k: 3, m: WORLD, inv: WORLD, s: [0, 0, 0], a, b, rad: sh.rad, c, br: half + sh.rad });
      return;
    }
    const m = mul(B, xf(sh.c, sh.r ?? [0, 0, 0]));
    const c: V3 = [m[3], m[7], m[11]];
    let s: V3, k: 0 | 1 | 2, br: number;
    if (sh.k === "ell") { s = sh.s; k = 0; br = Math.max(s[0], s[1], s[2]); }
    else if (sh.k === "box") { s = sh.s; k = 1; br = Math.hypot(s[0], s[1], s[2]); }
    else { s = [sh.rad, sh.rad, sh.half]; k = 2; br = Math.hypot(sh.rad, sh.half); }
    prims.push({ ...base, k, m, inv: invRigid(m), s, a: c, b: c, rad: 0, c, br });
  });
  return { prims, lines };
}

/** World position of a point given in a bone's space. */
export const at = (W: (bone: string) => Mat, bone: string, p: V3): V3 => pt(W(bone), p);

// ---------- pose helpers ----------

export interface Key { t: number; p: Pose }

function get3(p: Pose, kind: "r" | "o", bone: string, base: Pose): V3 | undefined {
  return (p[kind]?.[bone] ?? base[kind]?.[bone]) as V3 | undefined;
}

/** Interpolate between keyframes (times 0..1) with smoothstep easing; missing values fall back to `base`. */
export function keyed(base: Pose, keys: Key[], ease = true): (t: number) => Pose {
  return (t: number) => {
    let i = 0;
    while (i < keys.length - 2 && t >= keys[i + 1].t) i++;
    const A = keys[i], B = keys[i + 1] ?? keys[i];
    const span = B.t - A.t;
    let u = span > 0 ? Math.min(1, Math.max(0, (t - A.t) / span)) : 0;
    if (ease) u = u * u * (3 - 2 * u);
    const out: Pose = { r: {}, o: {}, f: {} };
    for (const kind of ["r", "o"] as const) {
      const names = new Set([...Object.keys(base[kind] ?? {}), ...Object.keys(A.p[kind] ?? {}), ...Object.keys(B.p[kind] ?? {})]);
      for (const n of names) {
        const a = get3(A.p, kind, n, base) ?? [0, 0, 0];
        const b = get3(B.p, kind, n, base) ?? [0, 0, 0];
        out[kind]![n] = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
      }
    }
    const fn = new Set([...Object.keys(base.f ?? {}), ...Object.keys(A.p.f ?? {}), ...Object.keys(B.p.f ?? {})]);
    for (const n of fn) {
      const a = A.p.f?.[n] ?? base.f?.[n] ?? 0;
      const b = B.p.f?.[n] ?? base.f?.[n] ?? 0;
      // flags switch at the midpoint instead of blending
      out.f![n] = Number.isInteger(a) && Number.isInteger(b) ? (u < 0.5 ? a : b) : a + (b - a) * u;
    }
    return out;
  };
}

/** Merge poses: later ones add their rotations/offsets on top of earlier ones. */
export function stack(...poses: Pose[]): Pose {
  const out: Pose = { r: {}, o: {}, f: {} };
  for (const p of poses) {
    for (const kind of ["r", "o"] as const) {
      for (const [n, v] of Object.entries(p[kind] ?? {})) {
        const cur = out[kind]![n] ?? [0, 0, 0];
        out[kind]![n] = [cur[0] + v[0], cur[1] + v[1], cur[2] + v[2]];
      }
    }
    Object.assign(out.f!, p.f ?? {});
  }
  return out;
}

/** Prefix every bone name in a pose (for a rider whose bones are named "r.chest" and so on). */
export function prefixed(p: Pose, pre: string): Pose {
  const ren = <T>(rec?: Record<string, T>) => (rec ? Object.fromEntries(Object.entries(rec).map(([k, v]) => [pre + k, v])) : undefined);
  return { r: ren(p.r), o: ren(p.o), f: p.f };
}
