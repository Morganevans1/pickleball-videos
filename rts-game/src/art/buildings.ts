// Buildings, the gold mine, construction sites, rubble, stumps and the in-game trees.
// They go through the same shapes-on-a-skeleton renderer as the units, from one fixed facing.
//
// The camera looks down at 42°, so ground depth shrinks to sin(42°) on screen. To make a
// building's base fill its square of tiles, its footprint is modelled deeper than it is wide
// (TD per tile instead of TS). Side walls are never visible from this camera, so nothing looks
// stretched: you see the front walls and more of the roofs, like a classic top-down RTS.

import { DEG, Rot, V3, rng } from "./math";
import { Flags, Part, Pose } from "./rig";
import { AnimDef, UnitArt, box, cyl, ell, flag, line } from "./units";

const TS = 32 / 1.7; // model units per tile, across
const TD = TS / Math.sin(42 * DEG); // model units per tile, in depth
const B = "b";

type When = (f: Flags) => boolean;
const bx = (mat: string, c: V3, s: V3, r?: Rot, when?: When) => box(B, mat, c, s, r, when);
const el = (mat: string, c: V3, s: V3, r?: Rot, when?: When) => ell(B, mat, c, s, r, when);
const cy = (mat: string, c: V3, rad: number, half: number, r?: Rot, when?: When) => cyl(B, mat, c, rad, half, r, when);
const ALONG_X: Rot = [0, 90, 0]; // cylinder axis east-west
const FACING: Rot = [90, 0, 0]; // cylinder axis toward the camera

/** Gable roof with the ridge running east-west. (cx, cy) centre, z eave height. */
function roofX(mat: string, cx: number, cyy: number, z: number, halfW: number, halfD: number, rise: number, ridge = "woodDark", courses = mat !== "thatch"): Part[] {
  const ang = Math.atan2(rise, halfD) / DEG, len = Math.hypot(halfD, rise) / 2;
  const p = [
    bx(mat, [cx, cyy - halfD / 2, z + rise / 2], [halfW, len, 1.1], [ang, 0, 0]),
    bx(mat, [cx, cyy + halfD / 2, z + rise / 2], [halfW, len, 1.1], [-ang, 0, 0]),
    bx(ridge, [cx, cyy, z + rise + 0.3], [halfW + 0.4, 1.1, 0.9]),
  ];
  if (courses) {
    // rows of slates or shingles: thin lines a little above the front slope
    const n = Math.max(3, Math.round(Math.hypot(halfD, rise) / 3.2));
    const nl = Math.hypot(halfD, rise), oy = (-rise / nl) * 1.2, oz = (halfD / nl) * 1.2;
    for (let k = 1; k < n; k++) {
      const f = k / n, y = cyy - halfD + halfD * f + oy, zz = z + rise * f + oz;
      p.push(line(mat, [cx - halfW + 0.5, y, zz], [cx + halfW - 0.5, y, zz]));
    }
  }
  return p;
}

/** Gable roof with the ridge running north-south, gable end facing the camera (45° pitch). */
function roofY(mat: string, wall: string, cx: number, cyy: number, z: number, halfW: number, halfD: number, wallFront: number): Part[] {
  const rise = halfW, ang = 45, len = Math.hypot(halfW, rise) / 2, d = rise / Math.SQRT2 - 0.6;
  return [
    bx(mat, [cx - halfW / 2, cyy, z + rise / 2], [len, halfD, 1.1], [0, -ang, 0]),
    bx(mat, [cx + halfW / 2, cyy, z + rise / 2], [len, halfD, 1.1], [0, ang, 0]),
    bx(wall, [cx, wallFront + 1.2, z], [d, 1, d], [0, 45, 0]),
  ];
}

function banner(x: number, y: number, z: number, w = 2.3, h = 5.5): Part[] {
  return [
    bx("team", [x, y, z], [w, 0.4, h]),
    bx("teamDark", [x, y - 0.1, z + h + 0.4], [w + 0.5, 0.5, 0.7]),
    bx("teamLight", [x, y - 0.15, z + h * 0.35], [w * 0.45, 0.4, w * 0.45], [0, 45, 0]),
  ];
}

function flagPole(x: number, y: number, z: number, h = 8): Part[] {
  return [
    cy("woodDark", [x, y, z + h / 2], 0.55, h / 2),
    bx("team", [x + 3.4, y, z + h - 1.9], [3, 0.3, 1.9]),
    el("gold", [x, y, z + h + 0.4], [0.8, 0.8, 0.8]),
  ];
}

function door(x: number, y: number, w: number, h: number, frame = "stone"): Part[] {
  return [
    bx("woodDark", [x, y - 0.3, h / 2 + 1], [w, 0.6, h / 2]),
    el("woodDark", [x, y - 0.3, h + 1], [w, 0.6, w * 0.7]),
    bx(frame, [x, y, h / 2 + 1], [w + 1.2, 0.5, h / 2 + 0.3]),
    el(frame, [x, y, h + 1], [w + 1.2, 0.5, w * 0.7 + 1.1]),
  ];
}

function windowAt(x: number, y: number, z: number, w = 2.3, h = 2.6): Part[] {
  return [bx("glass", [x, y - 0.2, z], [w, 0.5, h]), bx("woodDark", [x, y - 0.4, z - h - 0.4], [w + 0.7, 0.7, 0.5])];
}

function merlons(x0: number, x1: number, y0: number, y1: number, z: number, step: number, mat = "stone"): Part[] {
  const out: Part[] = [];
  const nx = Math.max(1, Math.round((x1 - x0) / step)), ny = Math.max(1, Math.round((y1 - y0) / step));
  for (let i = 0; i <= nx; i++) {
    const x = x0 + ((x1 - x0) * i) / nx;
    out.push(bx(mat, [x, y0, z], [1.6, 1.1, 2]), bx(mat, [x, y1, z], [1.6, 1.1, 2]));
  }
  for (let j = 1; j < ny; j++) {
    const y = y0 + ((y1 - y0) * j) / ny;
    out.push(bx(mat, [x0, y, z], [1.1, 1.6, 2]), bx(mat, [x1, y, z], [1.1, 1.6, 2]));
  }
  return out;
}

const plinth = (s: number, mat = "yard"): Part => bx(mat, [0, 0, 0.3], [(s * TS) / 2 - 1.6, (s * TD) / 2 - 2.6, 0.3]);

// ---------- buildings ----------

function townhall(): Part[] {
  const p: Part[] = [plinth(4)];
  // the keep at the back
  p.push(bx("stone", [0, 24, 22], [15, 16, 22]));
  p.push(...merlons(-13.5, 13.5, 9.2, 38.8, 45.5, 6.5));
  p.push(bx("glass", [-7, 7.7, 31], [0.9, 0.5, 3]), bx("glass", [7, 7.7, 31], [0.9, 0.5, 3]));
  p.push(...banner(0, 7.6, 30, 3.4, 7));
  p.push(...flagPole(0, 24, 44, 12));
  // the hall in front
  p.push(bx("plaster", [0, -22, 15], [33, 22, 10.5]));
  p.push(bx("stone", [0, -22, 6.6], [33.6, 22.6, 4.8]));
  for (const x of [-33, -22, -11, 11, 22, 33]) p.push(bx("woodDark", [x, -44.4, 18.4], [0.9, 0.6, 7]));
  p.push(bx("woodDark", [0, -44.5, 11.8], [33.6, 0.6, 0.7]), bx("woodDark", [0, -44.5, 25], [33.6, 0.6, 0.7]));
  for (const x of [-27.5, -16.5, 16.5, 27.5]) p.push(...windowAt(x, -44.2, 18.6));
  p.push(...door(0, -44.6, 4.6, 7.5));
  p.push(bx("stone", [0, -47.4, 1.3], [7.5, 2.6, 1.3]));
  p.push(...banner(-6.8, -44.9, 14, 1.6, 5), ...banner(6.8, -44.9, 14, 1.6, 5));
  p.push(...roofX("slate", 0, -22, 25.5, 35, 25.5, 14.5));
  p.push(...roofY("slate", "plaster", 0, -34, 25.5, 9.5, 11.5, -44));
  p.push(bx("woodDark", [0, -43.4, 29.5], [0.6, 0.5, 3.8]), bx("woodDark", [0, -43.4, 26.4], [6.5, 0.5, 0.5]), ...windowAt(0, -43.5, 30.5, 1.6, 1.8));
  p.push(bx("stone", [21, -13, 39], [2.6, 2.6, 6]), bx("char", [21, -13, 45.2], [2, 2, 0.4]));
  // a well and a cart in the yard
  p.push(cy("stone", [-28, -52, 2.2], 2.6, 2.2), cy("water", [-28, -52, 4.45], 1.8, 0.1));
  p.push(bx("wood", [26, -51.5, 3.2], [5, 2.6, 1.6]), cy("woodDark", [23, -54.3, 2.4], 2.4, 0.4, ALONG_X), cy("woodDark", [29, -54.3, 2.4], 2.4, 0.4, ALONG_X));
  return p;
}

function farm(): Part[] {
  const p: Part[] = [];
  // the field
  p.push(bx("soil", [0, -12.5, 0.6], [16.5, 13.5, 0.6]));
  [-23, -18, -13, -8, -3].forEach((y, i) => p.push(el(i === 2 ? "wheat" : "crop", [-1.5, y, 1.9], [14, 1.7, 1.5])));
  for (const x of [-17.5, -8.5, 0.5, 9.5, 17.5]) p.push(bx("wood", [x, -26.8, 2.2], [0.5, 0.5, 2.2]));
  p.push(bx("wood", [0, -26.8, 3.4], [17.8, 0.35, 0.35]), bx("wood", [0, -26.8, 1.7], [17.8, 0.35, 0.35]));
  // a scarecrow in team colours
  p.push(bx("woodDark", [11, -14, 5], [0.45, 0.45, 5]), bx("woodDark", [11, -14, 8.4], [3.6, 0.4, 0.4]));
  p.push(el("team", [11, -14, 7.8], [2.1, 1.2, 2.4]), el("straw", [11, -14, 11.1], [1.3, 1.1, 1.3]), el("felt", [11, -14, 12.4], [2.2, 2, 0.6]));
  // the cottage
  p.push(bx("plaster", [-5, 14, 7.2], [11, 9.5, 6]));
  for (const x of [-16, 6]) p.push(bx("woodDark", [x, 4.3, 7.2], [0.7, 0.6, 6]));
  p.push(bx("woodDark", [-5, 4.3, 12.8], [11.2, 0.6, 0.6]));
  p.push(bx("woodDark", [-1, 4.1, 4.6], [2, 0.5, 3.4]), ...windowAt(-11, 4.4, 8.4, 1.6, 1.6));
  p.push(...roofX("thatch", -5, 14, 13, 12.6, 12.5, 8, "thatch"));
  p.push(bx("stone", [-12, 17, 20], [1.6, 1.6, 4]));
  // haystacks
  p.push(el("straw", [12, 15, 5.2], [5, 6, 6.2]), el("straw", [13.5, 5.5, 2.6], [3, 3, 2.6]));
  return p;
}

function barracks(): Part[] {
  const p: Part[] = [plinth(3)];
  p.push(bx("stone", [0, 9, 11], [25.5, 25, 10]));
  p.push(...door(0, -16.2, 4.2, 7));
  p.push(...windowAt(-16, -16.1, 13.2), ...windowAt(16, -16.1, 13.2));
  p.push(...banner(-8, -16.5, 11.5, 2, 6), ...banner(8, -16.5, 11.5, 2, 6));
  p.push(...roofX("shingle", 0, 9, 21, 27, 28, 13));
  // corner turrets
  for (const x of [-23.5, 23.5]) {
    p.push(cy("stone", [x, -15, 13], 4.6, 13));
    [5.6, 4.3, 3, 1.6].forEach((r, i) => p.push(cy("slate", [x, -15, 26.8 + i * 2], r, 1)));
    p.push(...flagPole(x, -15, 33.5, 4));
  }
  // the yard: weapon rack and training dummy
  p.push(el("soil", [0, -29, 0.25], [22, 11, 0.35]));
  p.push(bx("woodDark", [-17, -29, 3.6], [0.6, 0.6, 3.6]), bx("woodDark", [-8, -29, 3.6], [0.6, 0.6, 3.6]), bx("woodDark", [-12.5, -29, 6.4], [5, 0.5, 0.5]));
  for (const x of [-15.5, -13.5, -11.5, -9.5]) p.push(line("woodPale", [x, -29.5, 0.5], [x, -29.5, 11]), line("steel", [x, -29.5, 11], [x, -29.5, 12.6]));
  p.push(el("team", [-12.5, -30, 3.5], [1.9, 0.5, 2.1]));
  p.push(bx("woodDark", [12, -31, 4.5], [0.6, 0.6, 4.5]), el("straw", [12, -31, 8.8], [2.3, 1.8, 3]), bx("woodDark", [12, -31, 9.5], [4, 0.5, 0.5]), el("straw", [12, -31, 13], [1.6, 1.4, 1.6]));
  return p;
}

function mill(): Part[] {
  const p: Part[] = [plinth(3)];
  p.push(bx("wood", [-4, 8, 10], [17, 24, 9]));
  for (const x of [-18, -12, -6, 0, 6, 11]) p.push(bx("woodDark", [x, -16.2, 10], [0.5, 0.4, 9]));
  p.push(bx("woodDark", [-4, -16.6, 7], [5.5, 0.6, 6]), bx("wood", [-4, -16.9, 7], [0.5, 0.5, 6]));
  p.push(...roofY("shingle", "wood", -4, 8, 19, 19.5, 27, -16));
  p.push(bx("woodPale", [-4, -15.3, 27], [2.4, 0.5, 2.4], [0, 45, 0]));
  p.push(...flagPole(-4, -12, 38, 6));
  // the saw bench
  p.push(bx("wood", [19, -6, 3], [7, 4, 3]), cy("steel", [19, -6.3, 6.5], 5.2, 0.35, FACING), cy("iron", [19, -6.8, 6.5], 1, 0.6, FACING));
  // log pile and planks
  for (const [y, z] of [[-24.5, 2.2], [-29, 2.2], [-33.5, 2.2], [-26.8, 6], [-31.2, 6], [-29, 9.8]]) p.push(cy("log", [-12, y, z], 2.2, 8.5, ALONG_X));
  for (let k = 0; k < 4; k++) p.push(bx("woodPale", [13, -29, 1 + k * 2.05], [7, 4, 0.95], [0, 0, k % 2 ? 4 : -3]));
  return p;
}

function forge(): Part[] {
  const p: Part[] = [plinth(3)];
  p.push(bx("stone", [0, 10, 10], [25, 22, 9]));
  // the open front with the glowing hearth
  p.push(bx("glass", [0, -12.2, 8], [8, 0.5, 6.5]), el("glass", [0, -12.2, 14.5], [8, 0.5, 3.5]));
  p.push(el("ember", [0, -12.5, 5], [5.5, 0.5, 2.6]), el("glow", [0, -12.7, 4.2], [3, 0.5, 1.3]));
  p.push(bx("stone", [-9.4, -12.5, 9], [1.4, 0.6, 8]), bx("stone", [9.4, -12.5, 9], [1.4, 0.6, 8]));
  p.push(...banner(-17, -12.5, 9, 2.2, 5.5), ...banner(17, -12.5, 9, 2.2, 5.5));
  p.push(...roofX("slate", 0, 10, 19, 26.5, 25, 12));
  p.push(bx("stone", [15, 18, 27], [4, 4, 13]), bx("char", [15, 18, 40.2], [3, 3, 0.4]), el("ember", [15, 18, 40.4], [2.2, 2.2, 0.3]));
  // anvil, quench barrel, a rack of blades
  p.push(el("soil", [0, -27, 0.25], [21, 12, 0.35]));
  p.push(bx("woodDark", [-9, -24, 1.2], [2, 1.5, 1.2]), bx("iron", [-9, -24, 3], [3, 1.4, 0.8]), el("iron", [-12.4, -24, 3.2], [1.5, 0.9, 0.6]));
  p.push(cy("wood", [10, -25, 3], 3, 3), cy("water", [10, -25, 6.05], 2.4, 0.08));
  for (const x of [-20, -18, -16]) p.push(line("steel", [x, -31, 0.5], [x + 1.5, -31, 8]));
  p.push(bx("woodDark", [-18, -31.5, 4], [3.5, 0.5, 0.5]));
  return p;
}

function stable(): Part[] {
  const p: Part[] = [plinth(3)];
  p.push(bx("wood", [0, 7, 9], [26, 20, 8]));
  for (const x of [-25.5, -8, 8, 25.5]) p.push(bx("woodDark", [x, -13.3, 9], [0.8, 0.5, 8]));
  [-16, 0, 16].forEach((x, i) => {
    p.push(bx("glass", [x, -13.2, 11.5], [4.6, 0.5, 3]), bx("woodDark", [x, -13.4, 4.6], [4.6, 0.6, 3.6]));
    if (i !== 1) p.push(el(i ? "horseDark" : "horse", [x + 0.5, -15, 11.4], [1.5, 2.6, 1.7]), el(i ? "horseDark" : "horse", [x + 0.5, -17, 10.6], [1.1, 1.6, 1.1]));
  });
  p.push(...roofX("thatch", 0, 7, 17, 27.5, 23.5, 13, "thatch"));
  p.push(...flagPole(0, 7, 30, 6));
  // paddock fence, hay and a trough
  for (const x of [-26, -17, -8, 8, 17, 26]) p.push(bx("wood", [x, -38, 2.8], [0.6, 0.6, 2.8]));
  for (const z of [2, 4.4]) p.push(bx("wood", [-17, -38, z], [9, 0.35, 0.35]), bx("wood", [17, -38, z], [9, 0.35, 0.35]));
  for (const x of [-26, 26]) for (const z of [2, 4.4]) p.push(bx("wood", [x, -26, z], [0.35, 12, 0.35]));
  p.push(bx("straw", [-16, -26, 2], [3.8, 2.6, 2]), bx("straw", [-15, -26, 6], [3.6, 2.5, 2]), bx("straw", [-20, -30, 2], [2.6, 3.6, 2]));
  p.push(bx("wood", [12, -26, 1.8], [5.5, 2.2, 1.8]), bx("water", [12, -26, 3.65], [4.7, 1.5, 0.12]));
  return p;
}

function tower(): Part[] {
  const p: Part[] = [plinth(2)];
  const y0 = 3;
  p.push(cy("stone", [0, y0, 2.5], 12.5, 2.5), cy("stone", [0, y0, 25], 10.5, 21));
  for (const z of [13, 26, 39]) p.push(cy("rockDark", [0, y0, z], 10.7, 0.35));
  p.push(cy("stone", [0, y0, 48.5], 12.6, 2.6));
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    p.push(bx("stone", [Math.cos(a) * 11.6, y0 + Math.sin(a) * 11.6, 52.3], [1.7, 1.7, 1.5], [0, 0, (a / DEG) % 90]));
  }
  [13.5, 11.8, 10, 8.2, 6.4, 4.6, 2.9, 1.4].forEach((r, i) => p.push(cy("slate", [0, y0, 54.5 + i * 2.3], r, 1.15)));
  p.push(...flagPole(0, y0, 72, 7));
  p.push(...door(0, y0 - 10.4, 3, 4.6));
  p.push(bx("glass", [0, y0 - 10.4, 19.5], [0.8, 0.5, 2.6]), bx("glass", [0, y0 - 10.4, 33], [0.8, 0.5, 2.6]));
  p.push(...banner(0, y0 - 10.7, 40.5, 2.4, 3.6));
  return p;
}

// ---------- construction sites and rubble (one per footprint size) ----------

function site(s: number): Part[] {
  const hw = (s * TS) / 2 - 2.5, hd = (s * TD) / 2 - 3.5;
  const p: Part[] = [el("soil", [0, 0, 0.2], [hw, hd, 0.3])];
  const corners: V3[] = [[-hw, -hd, 0], [hw, -hd, 0], [hw, hd, 0], [-hw, hd, 0]];
  for (const [x, y] of corners) p.push(bx("woodPale", [x, y, 2.6], [0.55, 0.55, 2.6]));
  for (let k = 0; k < 4; k++) {
    const a = corners[k], b2 = corners[(k + 1) % 4];
    p.push(line("rope", [a[0], a[1], 4.4], [b2[0], b2[1], 4.4]));
  }
  for (let k = 0; k < 3; k++) p.push(bx("woodPale", [-hw * 0.35, -hd * 0.2, 0.9 + k * 1.75], [6, 2.4, 0.85], [0, 0, k * 7 - 6]));
  p.push(el("stone", [hw * 0.4, hd * 0.1, 1.4], [2.4, 2.4, 1.6]), el("stone", [hw * 0.4 + 3.6, hd * 0.1 + 2, 1.2], [2, 2, 1.3]), el("stone", [hw * 0.4 + 1.5, hd * 0.1 - 3, 1], [1.7, 1.7, 1.1]));
  return p;
}

function frame(s: number): Part[] {
  const hw = (s * TS) / 2 - 3.5, hd = (s * TD) / 2 - 5, h = 12 + s * 4;
  const p: Part[] = [el("soil", [0, 0, 0.2], [hw + 2, hd + 2.5, 0.3]), bx("stone", [0, 0, 1], [hw + 1, hd + 1, 1])];
  const xs = [-hw, -hw / 3, hw / 3, hw], ys = [-hd, 0, hd];
  for (const x of xs) for (const y of [-hd, hd]) p.push(bx("wood", [x, y, h / 2 + 2], [0.8, 0.8, h / 2]));
  for (const y of ys.slice(1, 2)) for (const x of [-hw, hw]) p.push(bx("wood", [x, y, h / 2 + 2], [0.8, 0.8, h / 2]));
  for (const y of [-hd, hd]) p.push(bx("wood", [0, y, h + 2.4], [hw + 0.6, 0.7, 0.7]), bx("wood", [0, y, h / 2 + 2], [hw + 0.6, 0.6, 0.5]));
  for (const x of [-hw, hw]) p.push(bx("wood", [x, 0, h + 2.4], [0.7, hd + 0.6, 0.7]));
  p.push(line("wood", [-hw, -hd - 0.7, 2], [-hw / 3, -hd - 0.7, h / 2 + 2]), line("wood", [hw, -hd - 0.7, 2], [hw / 3, -hd - 0.7, h / 2 + 2]));
  // a ladder and planks
  p.push(line("woodPale", [hw / 3 + 2, -hd - 1.5, 2], [hw / 3 + 3, -hd - 0.8, h + 2]), line("woodPale", [hw / 3 + 5, -hd - 1.5, 2], [hw / 3 + 6, -hd - 0.8, h + 2]));
  for (let k = 0; k < 2; k++) p.push(bx("woodPale", [-hw * 0.5, -hd - 4, 0.8 + k * 1.6], [5, 1.8, 0.75], [0, 0, k * 8 - 4]));
  return p;
}

function rubble(s: number): Part[] {
  const r = rng(40 + s);
  const hw = (s * TS) / 2 - 3, hd = (s * TD) / 2 - 4;
  const p: Part[] = [el("char", [0, 0, 0.2], [hw, hd, 0.35])];
  for (let k = 0; k < s * 7; k++) {
    const x = (r() * 2 - 1) * hw * 0.85, y = (r() * 2 - 1) * hd * 0.85, sz = 1.2 + r() * 2.2;
    p.push(bx(r() < 0.25 ? "rockDark" : "stone", [x, y, sz * 0.7], [sz, sz * (0.8 + r() * 0.5), sz * 0.7], [r() * 30 - 15, r() * 30 - 15, r() * 90]));
  }
  for (let k = 0; k < s * 3; k++) {
    const x = (r() * 2 - 1) * hw * 0.7, y = (r() * 2 - 1) * hd * 0.7, len = 4 + r() * 5;
    p.push(bx("char", [x, y, 1.2 + r() * 1.5], [len, 0.8, 0.8], [r() * 20 - 10, r() * 25 - 12, r() * 180]));
  }
  return p;
}

// ---------- the gold mine ----------

function mine(): Part[] {
  const p: Part[] = [];
  p.push(el("rock", [0, 12, 6], [26, 31, 15]));
  p.push(el("rockDark", [-14, 20, 9], [13, 17, 14]), el("rock", [14, 16, 8], [12.5, 15, 12.5]), el("rock", [2, 26, 16], [12, 13, 11]));
  p.push(el("rockDark", [-20, -10, 2.4], [4, 4, 3]), el("rock", [21, -12, 2], [3.4, 3.4, 2.4]), el("rock", [-24, 4, 3], [3.5, 4, 3.4]));
  // veins of gold showing through the rock
  for (const [x, y, z] of [[-12, -4, 10], [13, -1, 12], [-4, 6, 18], [18, 6, 7], [-20, 8, 15], [6, 14, 22]]) p.push(el("gold", [x, y, z], [2.8, 2, 2]));
  // the entrance
  p.push(bx("glass", [0, -17.4, 6.2], [5, 1, 6.2]), el("glass", [0, -17.4, 12], [5, 1, 2.5]));
  p.push(bx("woodDark", [-6, -18.5, 7], [1.2, 1.2, 7]), bx("woodDark", [6, -18.5, 7], [1.2, 1.2, 7]), bx("woodDark", [0, -18.5, 14.5], [8, 1.5, 1.2]));
  p.push(bx("woodPale", [-3, -27, 0.25], [0.6, 9, 0.25]), bx("woodPale", [3, -27, 0.25], [0.6, 9, 0.25]));
  for (let k = 0; k < 5; k++) p.push(bx("woodDark", [0, -20 - k * 3.6, 0.2], [4.2, 0.5, 0.3]));
  // lit lantern and a loaded cart while workers are inside
  p.push(el("glow", [7.5, -19.5, 12], [1, 1, 1.3], undefined, flag("active")), el("iron", [7.5, -19.5, 13.6], [0.9, 0.9, 0.4], undefined, flag("active")));
  p.push(bx("wood", [0, -30, 3.2], [3.6, 2.8, 1.8], undefined, flag("active")), el("gold", [0, -30, 5], [3, 2.2, 1.4], undefined, flag("active")));
  for (const x of [-3.4, 3.4]) p.push(cy("iron", [x, -30, 1.4], 1.4, 0.3, ALONG_X, flag("active")));
  // a heap of ore beside the door until the mine runs dry
  p.push(el("gold", [12, -21, 1.8], [3.2, 2.4, 1.8], undefined, flag("empty", 0)), el("gold", [-11, -20, 1.3], [2.2, 1.8, 1.3], undefined, flag("empty", 0)));
  // boarded up once empty
  p.push(bx("wood", [0, -19.4, 6], [6.2, 0.6, 0.9], [0, 18, 0], flag("empty")), bx("wood", [0, -19.6, 9], [6.2, 0.6, 0.9], [0, -16, 0], flag("empty")));
  return p;
}

// ---------- trees and stumps for the map ----------

function gameTree(kind: "oak" | "pine", seed: number): Part[] {
  const r = rng(seed * 97 + 13);
  const j = (a = 0.18) => 1 + (r() - 0.5) * 2 * a;
  if (kind === "oak") {
    const leaf = seed % 3 === 2 ? "leafDark" : "leaf";
    const p: Part[] = [
      cy("bark", [0, 0, 5], 1.9, 5),
      el("bark", [-1.8, 0.5, 0.7], [1.6, 1.1, 0.9]), el("bark", [1.6, -0.4, 0.7], [1.5, 1.1, 0.9]),
      el(leaf, [0, 0.5, 15.5], [9.6 * j(), 9.6 * j(), 7.4]),
    ];
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + r() * 1.2;
      p.push(el(k % 2 ? leaf : "leafDark", [Math.cos(a) * 5.5, Math.sin(a) * 5, 16 + r() * 5], [5.2 * j(), 5.2 * j(), 4.4 * j()]));
    }
    p.push(el(leaf, [r() * 3 - 1.5, r() * 2, 21.5 * j(0.06)], [5.6, 5.6, 4.4]));
    return p;
  }
  const p: Part[] = [cy("bark", [0, 0, 3.5], 1.5, 3.5)];
  const h = j(0.1);
  [[8.8, 9], [7.4, 13.5], [5.8, 17.8], [4.2, 21.8], [2.5, 25.4]].forEach(([rad, z], i) =>
    p.push(el(i % 2 ? "leafDark" : "leaf", [0, 0, z * h], [rad * j(0.08), rad * j(0.08), 3.6 + (i === 0 ? 0.8 : 0)])));
  p.push(el("leafDark", [0, 0, 28 * h], [1.2, 1.2, 2]));
  return p;
}

function stump(seed: number): Part[] {
  const r = rng(seed);
  return [
    cy("bark", [0, 0, 1.3], 2.1, 1.3),
    cy("woodPale", [0, 0, 2.65], 1.7, 0.08),
    el("bark", [-2.2, 0.4, 0.5], [1.3, 0.8, 0.6]), el("bark", [2, -0.6 + r(), 0.5], [1.2, 0.8, 0.6]),
    el(r() < 0.5 ? "leaf" : "crop", [3, 2, 0.6], [1.6, 1.3, 0.7]),
  ];
}

// ---------- packaging as sprite sheets ----------

const still = (name: string, f: Flags = {}): AnimDef => ({ name, label: name, frames: 1, fps: 1, loop: true, pose: (): Pose => ({ f }) });

function prop(id: string, name: string, parts: Part[], cell: [number, number], anchor: [number, number], shadowR: number, anims: AnimDef[] = [still("still")]): UnitArt {
  return { id, name, role: "", cell, anchor, shadowR, dirs: 1, model: { bones: [{ name: B, parent: null, at: [0, 0, 0] }], parts }, anims };
}

/** Cell size for a footprint: room above for height, to the right and up for the shadow. */
function cellFor(s: number, top: number): { cell: [number, number]; anchor: [number, number] } {
  const half = s * 16, left = half + 8, right = half + 10 + top * 0.45, below = half + 10;
  return { cell: [Math.ceil(left + right), Math.ceil(top + below)], anchor: [left, top] };
}

export type BuildingArtKind = "townhall" | "farm" | "barracks" | "mill" | "forge" | "stable" | "tower";

const BUILDING_DEFS: Record<BuildingArtKind, { s: number; top: number; parts: () => Part[]; name: string }> = {
  townhall: { s: 4, top: 120, parts: townhall, name: "Town Hall" },
  farm: { s: 2, top: 66, parts: farm, name: "Farm" },
  barracks: { s: 3, top: 86, parts: barracks, name: "Barracks" },
  mill: { s: 3, top: 92, parts: mill, name: "Lumber Mill" },
  forge: { s: 3, top: 98, parts: forge, name: "Forge" },
  stable: { s: 3, top: 78, parts: stable, name: "Stable" },
  tower: { s: 2, top: 118, parts: tower, name: "Watch Tower" },
};

export const BUILDING_ART: Record<BuildingArtKind, UnitArt> = Object.fromEntries(
  (Object.keys(BUILDING_DEFS) as BuildingArtKind[]).map((k) => {
    const d = BUILDING_DEFS[k];
    const { cell, anchor } = cellFor(d.s, d.top);
    return [k, prop(k, d.name, d.parts(), cell, anchor, d.s * 26 + d.top * 0.35)];
  }),
) as Record<BuildingArtKind, UnitArt>;

/** Construction stages and rubble, one sheet per footprint size: anims "site", "frame", "rubble". */
export const SITE_ART: Record<number, UnitArt> = Object.fromEntries(
  [2, 3, 4].map((s) => {
    const { cell, anchor } = cellFor(s, 44 + s * 16);
    const parts = [...site(s).map((p) => ({ ...p, when: flag("stage", 0) })), ...frame(s).map((p) => ({ ...p, when: flag("stage", 1) })), ...rubble(s).map((p) => ({ ...p, when: flag("stage", 2) }))];
    return [s, prop(`site${s}`, "Construction", parts, cell, anchor, s * 22, [still("site", { stage: 0 }), still("frame", { stage: 1 }), still("rubble", { stage: 2 })])];
  }),
);

export const MINE_ART: UnitArt = (() => {
  const { cell, anchor } = cellFor(3, 72);
  return prop("mine", "Gold Mine", mine(), cell, anchor, 80, [still("idle"), still("active", { active: 1 }), still("empty", { empty: 1 })]);
})();

/** Map trees: 0-2 broadleaf, 3-5 pine. */
export const TREE_ART: UnitArt[] = [
  ...[1, 2, 3].map((k) => prop(`oak${k}`, "Oak", gameTree("oak", k), [64, 74], [26, 58], 20)),
  ...[4, 5, 6].map((k) => prop(`pine${k}`, "Pine", gameTree("pine", k), [64, 78], [26, 62], 18)),
];

export const STUMP_ART: UnitArt[] = [1, 2].map((k) => prop(`stump${k}`, "Stump", stump(k), [24, 18], [10, 11], 6));
