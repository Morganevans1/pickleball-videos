// The five units and their animations, built from simple shapes on skeletons.
// Sizes are in model units (about one pixel each before the 1.15× bake scale).

import { Rot, V3, lerp3 } from "./math";
import { Bone, Flags, Key, Model, Part, Pose, at, keyed, prefixed, stack } from "./rig";

export interface AnimDef {
  name: string; label: string; frames: number; fps: number; loop: boolean;
  pose: (t: number) => Pose;
  /** Frame on which the blow lands or the shot leaves. */
  hit?: number;
}
export interface UnitArt {
  id: string; name: string; role: string;
  cell: [number, number]; anchor: [number, number]; shadowR: number;
  model: Model; anims: AnimDef[]; dirs?: number;
}

// ---------- shape helpers ----------

export type When = (f: Flags) => boolean;
export const ell = (bone: string, mat: string, c: V3, s: V3, r?: Rot, when?: When): Part => ({ bone, mat, shape: { k: "ell", c, s, r }, when });
export const box = (bone: string, mat: string, c: V3, s: V3, r?: Rot, when?: When): Part => ({ bone, mat, shape: { k: "box", c, s, r }, when });
export const cyl = (bone: string, mat: string, c: V3, rad: number, half: number, r?: Rot, when?: When): Part => ({ bone, mat, shape: { k: "cyl", c, rad, half, r }, when });
export const cap = (bone: string, mat: string, a: V3, b: V3, rad: number, when?: When): Part => ({ bone, mat, shape: { k: "cap", a, b, rad }, when });
export const line = (mat: string, a: V3, b: V3): Part => ({ bone: "@world", mat, shape: { k: "line", a, b } });
export const flag = (name: string, value = 1): When => (f) => (f[name] ?? 0) === value;

const TAU = Math.PI * 2;

// ---------- humanoid ----------

function humanBones(pre = "", parent: string | null = null, rootAt: V3 = [0, 0, 12], hipW = 2.4): Bone[] {
  const n = (s: string) => pre + s;
  return [
    { name: n("root"), parent, at: rootAt },
    { name: n("chest"), parent: n("root"), at: [0, 0, 1] },
    { name: n("head"), parent: n("chest"), at: [0, 0, 10.4] },
    { name: n("armL"), parent: n("chest"), at: [-5.1, 0, 8.4] },
    { name: n("foreL"), parent: n("armL"), at: [0, 0, -4.6] },
    { name: n("handL"), parent: n("foreL"), at: [0, 0, -4.3] },
    { name: n("armR"), parent: n("chest"), at: [5.1, 0, 8.4] },
    { name: n("foreR"), parent: n("armR"), at: [0, 0, -4.6] },
    { name: n("handR"), parent: n("foreR"), at: [0, 0, -4.3] },
    { name: n("legL"), parent: n("root"), at: [-hipW, 0, -0.4] },
    { name: n("shinL"), parent: n("legL"), at: [0, 0, -5.4] },
    { name: n("legR"), parent: n("root"), at: [hipW, 0, -0.4] },
    { name: n("shinR"), parent: n("legR"), at: [0, 0, -5.4] },
  ];
}

interface Outfit { top: string; hips: string; sleeve: string; fore: string; hand: string; thigh: string; boot: string }

function humanBody(pre: string, o: Outfit): Part[] {
  const b = (s: string) => pre + s;
  const parts: Part[] = [
    ell(b("root"), o.hips, [0, 0, 0.4], [3.7, 2.7, 2.6]),
    ell(b("chest"), o.top, [0, 0, 5.2], [4.5, 3.1, 5.6]),
    cap(b("head"), "skin", [0, 0, -0.8], [0, 0, 1.4], 1.6),
    ell(b("head"), "skin", [0, 0.3, 3.3], [3.5, 3.5, 3.6]),
    ell(b("head"), "eye", [-1.3, 3.45, 3.4], [0.55, 0.45, 0.65]),
    ell(b("head"), "eye", [1.3, 3.45, 3.4], [0.55, 0.45, 0.65]),
  ];
  for (const s of ["L", "R"]) {
    parts.push(
      cap(b("arm" + s), o.sleeve, [0, 0, 0], [0, 0, -4.4], 1.55),
      cap(b("fore" + s), o.fore, [0, 0, 0], [0, 0, -3.9], 1.35),
      ell(b("hand" + s), o.hand, [0, 0, -0.5], [1.3, 1.3, 1.4]),
      cap(b("leg" + s), o.thigh, [0, 0, 0], [0, 0, -5.2], 1.75),
      cap(b("shin" + s), o.boot, [0, 0, 0], [0, 0, -4.8], 1.5),
      box(b("shin" + s), o.boot, [0, 0.8, -5.4], [1.35, 2.1, 0.8]),
    );
  }
  return parts;
}

/** Sword in the right hand; the blade runs along the hand's +y axis. */
function sword(hand: string): Part[] {
  return [
    cap(hand, "leatherDark", [0, -1.4, -0.5], [0, 1.4, -0.5], 0.5),
    ell(hand, "gold", [0, -1.9, -0.5], [0.75, 0.75, 0.75]),
    box(hand, "gold", [0, 1.7, -0.5], [2.1, 0.4, 0.5]),
    box(hand, "steel", [0, 7.3, -0.5], [0.75, 5.4, 0.42]),
    ell(hand, "steel", [0, 12.8, -0.5], [0.75, 1.1, 0.42]),
  ];
}

/** Heater shield gripped in the left fist: it faces forward and a little to the left, the arm behind it. */
function shield(hand: string, big = 1): Part[] {
  const k = big, r: Rot = [0, 20, 0], z = -1.7;
  return [
    box(hand, "steel", [0, 0.6, z + 0.3], [3.9 * k, 3.9 * k, 0.3], r),
    ell(hand, "steel", [0, 0.6 - 3.7 * k, z + 0.3], [3.9 * k, 2.9 * k, 0.3], r),
    box(hand, "team", [0, 0.7, z], [3.2 * k, 3.4 * k, 0.32], r),
    ell(hand, "team", [0, 0.6 - 3.5 * k, z], [3.2 * k, 2.3 * k, 0.32], r),
    box(hand, "feather", [0, 0.2, z - 0.3], [0.7 * k, 4.0 * k, 0.12], r),
    box(hand, "feather", [0, 1.5, z - 0.3], [2.9 * k, 0.7 * k, 0.12], r),
  ];
}

const RELAX: Pose = { r: { armL: [4, 7, 0], armR: [4, -7, 0], foreL: [18, 0, 0], foreR: [18, 0, 0] } };

function idle(t: number): Pose {
  const s = Math.sin(t * TAU);
  return { r: { chest: [-1.5 * s, 0, 0], head: [1.5 * s, 0, 0], armL: [0, 1.5 * s, 0], armR: [0, -1.5 * s, 0] }, o: { root: [0, 0, 0.35 * s] } };
}

function walk(t: number, o: { arms?: number; armsR?: number; stride?: number } = {}): Pose {
  const p = t * TAU, s = Math.sin(p), c = Math.cos(p);
  const stride = o.stride ?? 28, arms = o.arms ?? 22;
  return {
    r: {
      legL: [stride * s, 0, 0], legR: [-stride * s, 0, 0],
      shinL: [-8 - 38 * Math.max(0, c), 0, 0], shinR: [-8 - 38 * Math.max(0, -c), 0, 0],
      armL: [-arms * s, 0, 0], armR: [(o.armsR ?? arms) * s, 0, 0],
      chest: [-3, 0, 5 * s], root: [0, 0, -4 * s],
    },
    o: { root: [0, 0, 0.7 * Math.cos(2 * p) - 0.2] },
  };
}

/** Falling backward, ending flat on the ground. */
const DEATH: Key[] = [
  { t: 0, p: {} },
  { t: 0.2, p: { r: { chest: [18, 0, 6], head: [14, 0, 0], armL: [50, 30, 0], armR: [60, -30, 0] }, o: { root: [0, -0.4, -0.3] } } },
  { t: 0.5, p: { r: { root: [40, 0, 0], chest: [10, 0, 0], legL: [10, 0, 0], legR: [-5, 0, 0], shinL: [-30, 0, 0], shinR: [-20, 0, 0], armL: [100, 40, 0], armR: [110, -40, 0] }, o: { root: [0, -1.2, -3.6] } } },
  { t: 0.8, p: { r: { root: [86, 0, 0], chest: [4, 0, 0], head: [-10, 0, 0], legL: [18, 0, 0], legR: [4, 0, 0], shinL: [-20, 0, 0], shinR: [-6, 0, 0], armL: [150, 50, 0], armR: [140, -55, 0] }, o: { root: [0, -2, -9.1] } } },
  { t: 1, p: { r: { root: [88, 0, 0], chest: [2, 0, 0], head: [-14, 0, 0], legL: [14, 0, 0], legR: [2, 0, 0], shinL: [-16, 0, 0], shinR: [-4, 0, 0], armL: [160, 55, 0], armR: [150, -60, 0] }, o: { root: [0, -2, -9.4] } } },
];

const HUMAN_CELL: [number, number] = [94, 102];
const HUMAN_ANCHOR: [number, number] = [47, 68];

// ---------- worker ----------

function worker(): UnitArt {
  const parts: Part[] = [
    ...humanBody("", { top: "team", hips: "team", sleeve: "linen", fore: "skin", hand: "skin", thigh: "wool", boot: "leatherDark" }),
    ell("root", "team", [0, 0, -0.6], [4.0, 3.0, 2.2]),
    ell("chest", "leather", [0, 0, 1.3], [3.5, 3.3, 0.65]),
    ell("head", "hair", [0, -0.6, 3.9], [3.65, 3.4, 3.5]),
    ell("head", "hair", [0, 2.9, 1.5], [2.5, 1.5, 1.7]),
    ell("head", "skin", [0, 3.95, 2.9], [0.7, 0.6, 0.8]),
    // axe
    cap("handR", "wood", [0, -2.2, -0.5], [0, 8.4, -0.5], 0.5, flag("tool", 1)),
    box("handR", "iron", [0, 7.5, -2.1], [0.45, 1.5, 1.6], undefined, flag("tool", 1)),
    box("handR", "iron", [0, 7.5, 0.6], [0.45, 0.7, 0.8], undefined, flag("tool", 1)),
    // hammer
    cap("handR", "wood", [0, -1.5, -0.5], [0, 5.8, -0.5], 0.5, flag("tool", 2)),
    box("handR", "iron", [0, 6.0, -0.5], [0.85, 0.95, 2.0], undefined, flag("tool", 2)),
    // sack of gold on the back
    ell("chest", "burlap", [0, -4.0, 7.2], [3.0, 2.6, 3.3], undefined, flag("gold")),
    ell("chest", "gold", [0, -3.8, 10.3], [1.9, 1.7, 0.95], undefined, flag("gold")),
    // lumber on the right shoulder
    cyl("chest", "log", [3.3, 0.4, 10.6], 1.15, 5.6, [90, 0, 0], flag("wood")),
    cyl("chest", "log", [5.5, 0.1, 10.4], 1.15, 5.2, [90, 0, 4], flag("wood")),
    cyl("chest", "log", [4.4, -0.3, 12.4], 1.15, 5.4, [90, 0, -3], flag("wood")),
  ];
  const base: Pose = stack(RELAX, { r: { armR: [6, -1, 0], foreR: [47, 0, 0], handR: [-10, 0, 0] }, f: { tool: 1 } });
  const carryGold: Pose = { r: { armR: [146, -8, 0], foreR: [41, 0, 0] }, f: { tool: 0, gold: 1 } };
  const carryWood: Pose = { r: { armR: [138, -20, 0], foreR: [17, 0, 0] }, f: { tool: 0, wood: 1 } };
  const crouch: Pose = { r: { legL: [40, 0, 0], legR: [34, 0, 0], shinL: [-70, 0, 0], shinR: [-64, 0, 0], chest: [-18, 0, 0], head: [-8, 0, 0], armL: [40, 10, 0], foreL: [50, 0, 0] }, o: { root: [0, 0, -2.1] }, f: { tool: 2 } };
  return {
    id: "worker", name: "Worker", role: "Gathers gold and lumber, builds and repairs",
    cell: HUMAN_CELL, anchor: HUMAN_ANCHOR, shadowR: 22,
    model: { bones: humanBones(), parts },
    anims: [
      { name: "idle", label: "Idle", frames: 4, fps: 3, loop: true, pose: (t) => stack(base, idle(t)) },
      { name: "walk", label: "Walk", frames: 8, fps: 10, loop: true, pose: (t) => stack(base, walk(t, { armsR: 6 })) },
      {
        name: "chop", label: "Chop wood", frames: 6, fps: 9, loop: true, hit: 3,
        pose: keyed(base, [
          { t: 0, p: { r: { armR: [30, -6, 0], foreR: [40, 0, 0], armL: [30, 6, 0], foreL: [40, 0, 0] } } },
          { t: 0.4, p: { r: { armR: [165, -10, 0], foreR: [30, 0, 0], handR: [0, 0, 0], armL: [150, 10, 0], foreL: [40, 0, 0], chest: [8, 0, 0], head: [5, 0, 0] } } },
          { t: 0.6, p: { r: { armR: [65, -4, 0], foreR: [10, 0, 0], handR: [-30, 0, 0], armL: [60, 4, 0], foreL: [20, 0, 0], chest: [-14, 0, 0], head: [-8, 0, 0], legL: [14, 0, 0], shinL: [-10, 0, 0] } } },
          { t: 0.78, p: { r: { armR: [60, -4, 0], foreR: [12, 0, 0], handR: [-32, 0, 0], armL: [56, 4, 0], foreL: [22, 0, 0], chest: [-15, 0, 0], head: [-8, 0, 0], legL: [14, 0, 0], shinL: [-10, 0, 0] } } },
          { t: 1, p: { r: { armR: [30, -6, 0], foreR: [40, 0, 0], armL: [30, 6, 0], foreL: [40, 0, 0] } } },
        ]),
      },
      {
        name: "build", label: "Build", frames: 6, fps: 11, loop: true, hit: 3,
        pose: keyed(stack(base, crouch), [
          { t: 0, p: { r: { armR: [115, -10, 0], foreR: [45, 0, 0], handR: [0, 0, 0] } } },
          { t: 0.45, p: { r: { armR: [150, -10, 0], foreR: [60, 0, 0], handR: [10, 0, 0] } } },
          { t: 0.62, p: { r: { armR: [55, -6, 0], foreR: [10, 0, 0], handR: [-35, 0, 0] } } },
          { t: 1, p: { r: { armR: [115, -10, 0], foreR: [45, 0, 0], handR: [0, 0, 0] } } },
        ]),
      },
      { name: "carryGold", label: "Carry gold", frames: 8, fps: 10, loop: true, pose: (t) => stack(base, carryGold, walk(t, { armsR: 0, arms: 18 })) },
      { name: "carryWood", label: "Carry lumber", frames: 8, fps: 10, loop: true, pose: (t) => stack(base, carryWood, walk(t, { armsR: 0, arms: 18 })) },
      { name: "death", label: "Death", frames: 6, fps: 8, loop: false, pose: keyed(base, DEATH) },
    ],
  };
}

// ---------- swordsman ----------

function swordsman(): UnitArt {
  const parts: Part[] = [
    ...humanBody("", { top: "mail", hips: "team", sleeve: "mail", fore: "leather", hand: "leatherDark", thigh: "felt", boot: "leather" }),
    ell("chest", "team", [0, 0, 4.7], [4.25, 3.45, 5.2]),
    ell("chest", "leatherDark", [0, 0, 1.3], [4.3, 3.6, 0.6]),
    ell("root", "team", [0, 0, -0.8], [4.0, 3.0, 2.5]),
    ell("head", "steel", [0, -0.2, 5.4], [3.95, 4.0, 3.0]),
    cyl("head", "iron", [0, -0.1, 4.7], 4.0, 0.42),
    box("head", "steel", [0, 3.85, 4.0], [0.4, 0.3, 1.1]),
    ...shield("handL"),
    ...sword("handR"),
  ];
  const base: Pose = { r: { armR: [22, -30, 0], foreR: [62, 0, 0], handR: [-15, 0, 0], armL: [45, 8, 0], foreL: [55, 0, 0] } };
  return {
    id: "swordsman", name: "Swordsman", role: "Armoured infantry with sword and shield",
    cell: HUMAN_CELL, anchor: HUMAN_ANCHOR, shadowR: 22,
    model: { bones: humanBones(), parts },
    anims: [
      { name: "idle", label: "Idle", frames: 4, fps: 3, loop: true, pose: (t) => stack(base, idle(t)) },
      { name: "walk", label: "Walk", frames: 8, fps: 10, loop: true, pose: (t) => stack(base, walk(t, { arms: 8, armsR: 6 })) },
      {
        name: "attack", label: "Attack", frames: 6, fps: 10, loop: true, hit: 3,
        pose: keyed(base, [
          { t: 0, p: {} },
          { t: 0.35, p: { r: { chest: [6, 0, -18], armR: [170, -14, 0], foreR: [45, 0, 0], handR: [10, 0, 0], legL: [8, 0, 0], legR: [-6, 0, 0] } } },
          { t: 0.55, p: { r: { chest: [-12, 0, 20], head: [-6, 0, 0], armR: [80, -6, 0], foreR: [8, 0, 0], handR: [-25, 0, 0], legL: [18, 0, 0], shinL: [-14, 0, 0], legR: [-14, 0, 0] }, o: { root: [0, 1, -0.6] } } },
          { t: 0.72, p: { r: { chest: [-14, 0, 24], armR: [45, 0, 0], foreR: [0, 0, 0], handR: [-35, 0, 0], legL: [18, 0, 0], shinL: [-14, 0, 0], legR: [-14, 0, 0] }, o: { root: [0, 1.2, -0.6] } } },
          { t: 1, p: {} },
        ]),
      },
      { name: "death", label: "Death", frames: 6, fps: 8, loop: false, pose: keyed(base, DEATH) },
    ],
  };
}

// ---------- archer ----------

function archer(): UnitArt {
  const parts: Part[] = [
    ...humanBody("", { top: "leather", hips: "olive", sleeve: "olive", fore: "leather", hand: "skin", thigh: "olive", boot: "leatherDark" }),
    ell("head", "team", [0, -0.7, 3.9], [3.95, 3.95, 3.95]),
    ell("chest", "team", [0, -0.2, 8.7], [5.0, 3.6, 2.3]),
    box("chest", "teamDark", [0, -3.3, 4.0], [3.6, 0.45, 4.4], [-6, 0, 0]),
    ell("chest", "leatherDark", [0, 0, 1.3], [3.9, 3.3, 0.6]),
    cyl("chest", "leatherDark", [2.2, -3.9, 6.4], 1.2, 4.2, [0, 25, 0]),
    box("chest", "feather", [3.9, -3.9, 10.6], [0.45, 0.45, 0.9]),
    box("chest", "feather", [4.5, -4.4, 10.2], [0.45, 0.45, 0.9]),
    box("chest", "feather", [3.4, -4.4, 10.4], [0.45, 0.45, 0.9]),
    // longbow in the left hand: grip, then two limbs curving back toward the archer
    cap("handL", "leather", [0, -1.2, -0.6], [0, 1.2, -0.6], 0.65),
    cap("handL", "wood", [0, 0, -0.6], [0, 4.6, 0.1], 0.5),
    cap("handL", "wood", [0, 4.6, 0.1], [0, 8.4, 1.8], 0.45),
    cap("handL", "wood", [0, 0, -0.6], [0, -4.6, 0.1], 0.5),
    cap("handL", "wood", [0, -4.6, 0.1], [0, -8.4, 1.8], 0.45),
  ];
  const model: Model = {
    bones: humanBones(), parts,
    dyn: (W, f, out) => {
      const top = at(W, "handL", [0, 8.4, 1.8]), bot = at(W, "handL", [0, -8.4, 1.8]);
      const rest = at(W, "handL", [0, 0, 1.8]), hand = at(W, "handR", [0, 0, -0.5]);
      const nock = lerp3(rest, hand, f.draw ?? 0);
      out.push(line("string", top, nock), line("string", nock, bot));
      if ((f.arrow ?? 0) >= 1) {
        const grip = at(W, "handL", [0, 0, -0.6]);
        const d = [grip[0] - nock[0], grip[1] - nock[1], grip[2] - nock[2]] as V3;
        const len = Math.hypot(d[0], d[1], d[2]) || 1;
        const u = (k: number): V3 => [nock[0] + (d[0] / len) * k, nock[1] + (d[1] / len) * k, nock[2] + (d[2] / len) * k];
        out.push(line("feather", u(0), u(1.6)), line("woodPale", u(1.6), u(9.8)), line("steel", u(9.8), u(11.2)));
      }
    },
  };
  const base: Pose = { r: { armL: [22, 8, 0], foreL: [34, 0, 0], armR: [10, -8, 0], foreR: [24, 0, 0] }, f: { draw: 0, arrow: 1 } };
  const aim = (draw: number, armR: Rot, foreR: number, arrow = 1): Pose => ({
    r: { chest: [0, 0, -55], head: [0, 0, 42], armL: [90, 0, 55], foreL: [0, 0, 0], handL: [0, 0, 0], armR, foreR: [foreR, 0, 0] },
    f: { draw, arrow },
  });
  return {
    id: "archer", name: "Archer", role: "Ranged infantry with a longbow",
    cell: HUMAN_CELL, anchor: HUMAN_ANCHOR, shadowR: 22,
    model,
    anims: [
      { name: "idle", label: "Idle", frames: 4, fps: 3, loop: true, pose: (t) => stack(base, idle(t)) },
      { name: "walk", label: "Walk", frames: 8, fps: 10, loop: true, pose: (t) => stack(base, walk(t, { arms: 14, armsR: 22 })) },
      {
        name: "shoot", label: "Shoot", frames: 8, fps: 10, loop: true, hit: 5,
        pose: keyed(base, [
          { t: 0, p: {} },
          { t: 0.22, p: { r: { chest: [0, 0, -40], head: [0, 0, 30], armL: [80, 0, 40], foreL: [6, 0, 0], armR: [84, 0, -70], foreR: [100, 0, 0] }, f: { draw: 0.2, arrow: 1 } } },
          { t: 0.42, p: aim(1, [88, 0, -100], 150) },
          { t: 0.56, p: aim(1, [88, 0, -102], 152) },
          { t: 0.62, p: aim(0, [86, 0, -118], 118, 0) },
          { t: 0.86, p: { r: { chest: [0, 0, -22], head: [0, 0, 14], armL: [55, 0, 25], foreL: [10, 0, 0], armR: [40, 0, -30], foreR: [60, 0, 0] }, f: { draw: 0, arrow: 0 } } },
          { t: 1, p: { f: { draw: 0, arrow: 1 } } },
        ]),
      },
      { name: "death", label: "Death", frames: 6, fps: 8, loop: false, pose: keyed(base, DEATH) },
    ],
  };
}

// ---------- rider (horse + armoured rider) ----------

function rider(): UnitArt {
  const bones: Bone[] = [
    { name: "h.body", parent: null, at: [0, 0, 14.5] },
    { name: "h.neck", parent: "h.body", at: [0, 8.6, 2.6] },
    { name: "h.head", parent: "h.neck", at: [0, 4.6, 7.2] },
    { name: "h.tail", parent: "h.body", at: [0, -10, 2.4] },
  ];
  const legs: [string, number, number][] = [["fl", -2.6, 7], ["fr", 2.6, 7], ["bl", -2.6, -7.2], ["br", 2.6, -7.2]];
  for (const [n, x, y] of legs) {
    bones.push({ name: `h.${n}`, parent: "h.body", at: [x, y, -2.6] }, { name: `h.${n}c`, parent: `h.${n}`, at: [0, 0, -6] });
  }
  bones.push(...humanBones("r.", "h.body", [0, -0.8, 7.2], 3.6));

  const parts: Part[] = [
    ell("h.body", "horse", [0, 0, 0], [4.4, 8.6, 4.8]),
    ell("h.body", "horse", [0, 6.6, 0.4], [4.1, 4.0, 4.6]),
    ell("h.body", "horse", [0, -6.6, 0.7], [4.6, 4.4, 4.8]),
    ell("h.body", "team", [0, -0.8, 2.6], [5.0, 6.2, 3.4]),
    ell("h.body", "teamLight", [0, -0.8, 2.4], [5.1, 6.3, 0.5]),
    ell("h.body", "leatherDark", [0, -1, 5.2], [2.9, 3.6, 1.3]),
    cap("h.neck", "horse", [0, 0, 0], [0, 4.6, 7.2], 2.6),
    box("h.neck", "horseDark", [0, 0.3, 4.9], [0.7, 0.9, 4.4], [-33, 0, 0]),
    ell("h.head", "horse", [0, 0.6, 0.4], [2.2, 2.6, 2.3]),
    cap("h.head", "horse", [0, 1, 0], [0, 4.6, -3], 1.75),
    ell("h.head", "horseDark", [0, 4.9, -3.2], [1.5, 1.4, 1.3]),
    ell("h.head", "horse", [-1.1, -0.6, 2.6], [0.55, 0.55, 1.3]),
    ell("h.head", "horse", [1.1, -0.6, 2.6], [0.55, 0.55, 1.3]),
    ell("h.head", "eye", [-1.9, 1.4, 0.9], [0.45, 0.5, 0.5]),
    ell("h.head", "eye", [1.9, 1.4, 0.9], [0.45, 0.5, 0.5]),
    cap("h.tail", "horseDark", [0, 0, 0], [0, -2.4, -4], 1.2),
    ell("h.tail", "horseDark", [0, -2, -5.2], [1.3, 1.5, 3]),
    // rider
    ...humanBody("r.", { top: "steel", hips: "team", sleeve: "steel", fore: "steel", hand: "leatherDark", thigh: "steel", boot: "steel" }),
    ell("r.chest", "team", [0, 0, 4.6], [3.6, 3.4, 5.0]),
    ell("r.chest", "leatherDark", [0, 0, 1.3], [3.8, 3.55, 0.6]),
    cyl("r.head", "steel", [0, 0.2, 3.7], 3.75, 3.4),
    ell("r.head", "steel", [0, 0.2, 7], [3.75, 3.75, 1.0]),
    box("r.head", "eye", [0, 3.8, 3.9], [2.6, 0.25, 0.35]),
    ell("r.head", "team", [0, -0.6, 8.6], [1.0, 2.8, 1.8]),
    ell("r.head", "teamLight", [0, -2.4, 8.0], [0.9, 1.6, 1.4]),
    ...shield("r.handL", 1.05),
    ...sword("r.handR"),
  ];
  for (const [n] of legs) {
    const back = n[0] === "b";
    parts.push(
      back ? cap(`h.${n}`, "horse", [0, -0.5, 1.5], [0, 0.3, -6], 2.3) : cap(`h.${n}`, "horse", [0, 0, 1.5], [0, 0, -6], 1.9),
      cap(`h.${n}c`, "horse", [0, 0, 0], [0, 0, -5], 1.0),
      cyl(`h.${n}c`, "hoof", [0, 0.2, -5.4], 1.25, 0.5),
    );
  }
  const model: Model = {
    bones, parts,
    dyn: (W, _f, out) => {
      const hand = at(W, "r.handL", [0, 0, -0.5]);
      out.push(line("leatherDark", at(W, "h.head", [-1.5, 3.6, -2.2]), hand), line("leatherDark", at(W, "h.head", [1.5, 3.6, -2.2]), hand));
    },
  };
  const mount: Pose = prefixed({
    r: {
      legL: [45, 28, 0], legR: [45, -28, 0], shinL: [-55, 0, 0], shinR: [-55, 0, 0],
      armR: [30, -12, 0], foreR: [62, 0, 0], handR: [-15, 0, 0], armL: [45, 8, 0], foreL: [55, 0, 0],
    },
  }, "r.");
  const horseIdle = (t: number): Pose => {
    const s = Math.sin(t * TAU);
    return { r: { "h.neck": [2 * s, 0, 0], "h.tail": [0, 0, 8 * s], "r.chest": [-s, 0, 0] } };
  };
  const trot = (t: number): Pose => {
    const p = t * TAU, a = Math.sin(p), b = Math.sin(p + Math.PI);
    const lift = (x: number) => Math.max(0, Math.cos(x));
    return {
      r: {
        "h.fl": [26 * a, 0, 0], "h.br": [24 * a, 0, 0], "h.fr": [26 * b, 0, 0], "h.bl": [24 * b, 0, 0],
        "h.flc": [-55 * lift(p), 0, 0], "h.frc": [-55 * lift(p + Math.PI), 0, 0],
        "h.brc": [40 * lift(p), 0, 0], "h.blc": [40 * lift(p + Math.PI), 0, 0],
        "h.neck": [5 * Math.sin(2 * p), 0, 0], "h.tail": [-10 + 6 * Math.sin(2 * p), 0, 0],
        "r.chest": [-4 + 3 * Math.cos(2 * p), 0, 0],
      },
      o: { "h.body": [0, 0, 0.9 * Math.cos(2 * p) - 0.3] },
    };
  };
  const strike = prefixed({ r: { chest: [-12, 0, 20], armR: [80, -6, 0], foreR: [8, 0, 0], handR: [-25, 0, 0] } }, "r.");
  return {
    id: "rider", name: "Rider", role: "Fast armoured cavalry",
    cell: [130, 120], anchor: [65, 86], shadowR: 32,
    model,
    anims: [
      { name: "idle", label: "Idle", frames: 4, fps: 3, loop: true, pose: (t) => stack(mount, horseIdle(t)) },
      { name: "walk", label: "Ride", frames: 8, fps: 12, loop: true, pose: (t) => stack(mount, trot(t)) },
      {
        name: "attack", label: "Attack", frames: 6, fps: 10, loop: true, hit: 3,
        pose: keyed(mount, [
          { t: 0, p: {} },
          { t: 0.35, p: stack(prefixed({ r: { chest: [6, 0, -18], armR: [170, -14, 0], foreR: [45, 0, 0], handR: [10, 0, 0] } }, "r."), { r: { "h.body": [5, 0, 0], "h.fl": [30, 0, 0], "h.flc": [-60, 0, 0], "h.neck": [-6, 0, 0] } }) },
          { t: 0.55, p: stack(strike, { r: { "h.body": [-2, 0, 0], "h.neck": [6, 0, 0] } }) },
          { t: 0.72, p: stack(prefixed({ r: { chest: [-14, 0, 24], armR: [45, 0, 0], foreR: [0, 0, 0], handR: [-35, 0, 0] } }, "r.")) },
          { t: 1, p: {} },
        ]),
      },
      {
        name: "death", label: "Death", frames: 7, fps: 8, loop: false,
        pose: keyed(mount, [
          { t: 0, p: {} },
          { t: 0.3, p: stack({ r: { "h.body": [8, 0, 0], "h.neck": [-10, 0, 0], "h.fl": [40, 0, 0], "h.flc": [-80, 0, 0], "r.chest": [18, 0, 0], "r.armR": [100, -30, 0] } }) },
          { t: 0.65, p: stack({ r: { "h.body": [-10, 6, 0], "h.fl": [70, 0, 0], "h.fr": [60, 0, 0], "h.flc": [-140, 0, 0], "h.frc": [-130, 0, 0], "h.bl": [-30, 0, 0], "h.br": [-20, 0, 0], "h.blc": [60, 0, 0], "h.brc": [50, 0, 0], "h.neck": [30, 0, 0], "r.chest": [-30, 0, 0], "r.head": [-20, 0, 0], "r.armR": [40, -40, 0] }, o: { "h.body": [0, 0, -5] } }) },
          { t: 1, p: stack({ r: { "h.body": [-4, 12, 0], "h.fl": [78, 0, 0], "h.fr": [74, 0, 0], "h.flc": [-150, 0, 0], "h.frc": [-148, 0, 0], "h.bl": [-62, 10, 0], "h.br": [-58, -10, 0], "h.blc": [130, 0, 0], "h.brc": [126, 0, 0], "h.neck": [58, 0, 0], "h.head": [-30, 0, 0], "h.tail": [-30, 0, 0], "r.chest": [-48, 0, 8], "r.head": [-30, 0, 0], "r.armR": [10, -50, 0], "r.armL": [10, 40, 0] }, o: { "h.body": [0, 0, -9] } }) },
        ]),
      },
    ],
  };
}

// ---------- catapult ----------

function catapult(): UnitArt {
  const bones: Bone[] = [
    { name: "c.frame", parent: null, at: [0, 0, 0] },
    { name: "c.wfl", parent: "c.frame", at: [-6, 6.8, 3.4] },
    { name: "c.wfr", parent: "c.frame", at: [6, 6.8, 3.4] },
    { name: "c.wbl", parent: "c.frame", at: [-6, -6.8, 3.4] },
    { name: "c.wbr", parent: "c.frame", at: [6, -6.8, 3.4] },
    { name: "c.arm", parent: "c.frame", at: [0, -1.5, 6.6] },
    { name: "c.posts", parent: "c.frame", at: [0, 0.6, 4.6] },
    { name: "c.flag", parent: "c.frame", at: [4.6, -9.4, 4.6] },
  ];
  const F = "c.frame";
  const parts: Part[] = [
    box(F, "wood", [-4.6, 0, 4.4], [0.95, 10.4, 1.0]),
    box(F, "wood", [4.6, 0, 4.4], [0.95, 10.4, 1.0]),
    box(F, "team", [0, 8.8, 4.6], [5.6, 0.9, 1.0]),
    box(F, "wood", [0, -9.6, 4.6], [5.6, 0.9, 1.0]),
    box(F, "woodDark", [0, -1.5, 4.0], [5.6, 0.8, 0.8]),
    box(F, "iron", [0, 6.8, 3.4], [6.6, 0.45, 0.45]),
    box(F, "iron", [0, -6.8, 3.4], [6.6, 0.45, 0.45]),
    box(F, "woodDark", [0, -5.8, 4.9], [3.7, 3.6, 0.35]),
    cyl(F, "rope", [0, -1.5, 6.6], 1.7, 3.6, [0, 90, 0]),
    cyl(F, "team", [-5.75, 1.6, 5.2], 1.9, 0.3, [0, 90, 0]),
    cyl(F, "team", [5.75, 1.6, 5.2], 1.9, 0.3, [0, 90, 0]),
    ell(F, "iron", [-6.1, 1.6, 5.2], [0.4, 0.7, 0.7]),
    ell(F, "iron", [6.1, 1.6, 5.2], [0.4, 0.7, 0.7]),
    cyl(F, "wood", [0, -8.6, 6.0], 0.9, 3.6, [0, 90, 0]),
    box(F, "iron", [-3.8, -8.6, 6.0], [0.3, 0.3, 1.4]),
    box(F, "iron", [3.8, -8.6, 6.0], [0.3, 0.3, 1.4]),
    // uprights and the padded stop beam the arm slams into
    box("c.posts", "wood", [-3.4, 0, 4.6], [0.8, 0.8, 4.8], [-8, 0, 0]),
    box("c.posts", "wood", [3.4, 0, 4.6], [0.8, 0.8, 4.8], [-8, 0, 0]),
    box("c.posts", "wood", [0, 0.7, 9.6], [4.4, 0.9, 0.9]),
    ell("c.posts", "rope", [0, 0.1, 9.6], [2.2, 0.7, 0.9]),
    // throwing arm, cup and stone
    box("c.arm", "wood", [0, -7.6, 0], [0.75, 7.4, 0.8]),
    ell("c.arm", "woodDark", [0, -15, 0.8], [2.1, 2.1, 1.1]),
    ell("c.arm", "stone", [0, -15, 2.1], [1.7, 1.7, 1.6], undefined, flag("loaded")),
    // pennant
    cyl("c.flag", "woodDark", [0, 0, 5], 0.35, 5),
    box("c.flag", "team", [0, -2.0, 8.6], [0.2, 2.0, 1.2]),
    box("c.flag", "teamDark", [0, -4.6, 8.8], [0.2, 0.8, 0.7]),
  ];
  for (const w of ["wfl", "wfr", "wbl", "wbr"]) {
    const out = w.endsWith("l") ? -1 : 1;
    const B = "c." + w;
    parts.push(
      cyl(B, "woodDark", [0, 0, 0], 3.3, 0.65, [0, 90, 0]),
      cyl(B, "iron", [0, 0, 0], 3.45, 0.4, [0, 90, 0]),
      box(B, "woodPale", [out * 0.7, 0, 0], [0.12, 2.9, 0.45]),
      box(B, "woodPale", [out * 0.7, 0, 0], [0.12, 0.45, 2.9]),
      cyl(B, "iron", [out * 0.75, 0, 0], 0.85, 0.35, [0, 90, 0]),
    );
  }
  const wheels = (a: number): Pose => ({ r: { "c.wfl": [a, 0, 0], "c.wfr": [a, 0, 0], "c.wbl": [a, 0, 0], "c.wbr": [a, 0, 0] } });
  const ARM = [4, -20, -75, -105, -98, -103, -80, -50, -20, 4];
  const SHAKE = [0, 0, -1, 1.5, 0.6, 0, 0, 0, 0, 0];
  const base: Pose = { r: { "c.arm": [4, 0, 0] }, f: { loaded: 1 } };
  return {
    id: "catapult", name: "Catapult", role: "Slow siege engine that hurls stones",
    cell: [120, 107], anchor: [60, 73], shadowR: 30,
    model: { bones, parts },
    anims: [
      { name: "idle", label: "Idle", frames: 2, fps: 3, loop: true, pose: (t) => stack(base, { r: { "c.flag": [0, 0, t < 0.5 ? -5 : 6] } }) },
      { name: "walk", label: "Roll", frames: 4, fps: 10, loop: true, pose: (t) => stack(base, wheels(-90 * t), { r: { "c.flag": [0, 0, 8 * Math.sin(t * TAU)] }, o: { "c.frame": [0, 0, 0.25 * Math.sin(t * TAU * 2)] } }) },
      {
        name: "attack", label: "Fire", frames: 10, fps: 12, loop: true, hit: 3,
        pose: (t) => {
          const i = Math.min(9, Math.round(t * 10));
          return { r: { "c.arm": [ARM[i], 0, 0], "c.frame": [SHAKE[i], 0, 0], "c.flag": [0, 0, SHAKE[i] * 4] }, f: { loaded: i < 3 || i === 9 ? 1 : 0 } };
        },
      },
      {
        name: "death", label: "Destroyed", frames: 6, fps: 8, loop: false,
        pose: keyed(base, [
          { t: 0, p: {} },
          { t: 0.35, p: { r: { "c.frame": [-4, 6, 0], "c.arm": [-30, 0, 0], "c.posts": [25, 0, 0], "c.wfl": [0, 30, 0], "c.wbr": [0, -25, 0], "c.flag": [20, 0, 0] }, o: { "c.frame": [0, 0, -0.8], "c.wfl": [-1, 0, -0.5], "c.wbr": [1, 0, -0.4] }, f: { loaded: 0 } } },
          { t: 1, p: { r: { "c.frame": [-6, 10, 0], "c.arm": [24, 0, 14], "c.posts": [80, 0, 10], "c.wfl": [0, 82, 0], "c.wfr": [0, -80, 0], "c.wbl": [0, 78, 0], "c.wbr": [0, -84, 0], "c.flag": [70, 0, 0] }, o: { "c.frame": [0, 0, -2.8], "c.wfl": [-3, 1, -2.4], "c.wfr": [3, 0, -2.6], "c.wbl": [-3, -1, -2.2], "c.wbr": [3, 1, -2.5], "c.arm": [0, 0, -1] }, f: { loaded: 0 } } },
        ]),
      },
    ],
  };
}

// ---------- trees (props: one facing) ----------

function tree(kind: "oak" | "pine", seed: number): UnitArt {
  const j = (k: number) => 1 + (((seed * 9301 + k * 49297) % 233280) / 233280 - 0.5) * 0.25;
  const parts: Part[] =
    kind === "oak"
      ? [
          cap("t", "bark", [0, 0, 0], [0, 0, 11], 1.7),
          ell("t", "bark", [-1.6, 0.5, 0.6], [1.4, 1.0, 0.8]),
          ell("t", "bark", [1.4, -0.4, 0.6], [1.3, 1.0, 0.8]),
          ell("t", "leaf", [0, 0, 16], [7.5 * j(1), 7.5 * j(2), 6.0]),
          ell("t", "leaf", [-3.5 * j(3), 2, 19.5], [5 * j(4), 5, 4.5]),
          ell("t", "leaf", [3.5, -1 * j(5), 20.5], [4.5, 4.5 * j(6), 4.2]),
          ell("t", "leaf", [1, 3.5, 13.5 * j(7)], [4.5, 4.2, 3.8]),
        ]
      : [
          cap("t", "bark", [0, 0, 0], [0, 0, 6], 1.3),
          ell("t", "leafDark", [0, 0, 8], [6.2 * j(1), 6.2 * j(2), 3.4]),
          ell("t", "leafDark", [0, 0, 11.5], [5.2 * j(3), 5.2, 3.1]),
          ell("t", "leafDark", [0, 0, 14.8], [4.1, 4.1 * j(4), 2.9]),
          ell("t", "leafDark", [0, 0, 17.8], [3.0, 3.0, 2.6]),
          ell("t", "leafDark", [0, 0, 20.4 * j(5)], [1.8, 1.8, 2.2]),
        ];
  return {
    id: `${kind}${seed}`, name: kind === "oak" ? "Oak" : "Pine", role: "Lumber",
    cell: [84, 94], anchor: [42, 76], shadowR: 22, dirs: 1,
    model: { bones: [{ name: "t", parent: null, at: [0, 0, 0] }], parts },
    anims: [{ name: "still", label: "Still", frames: 1, fps: 1, loop: true, pose: () => ({}) }],
  };
}

export const UNITS: UnitArt[] = [worker(), swordsman(), archer(), rider(), catapult()];
export const TREES: UnitArt[] = [tree("oak", 1), tree("oak", 2), tree("pine", 3), tree("pine", 4)];
