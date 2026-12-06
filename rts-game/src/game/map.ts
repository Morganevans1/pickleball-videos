// The battlefield: a 64×64 tile grid with a river, two fords, a mine on a sandbar in the middle,
// forests and two bases. The layout is point-symmetric, so both sides start equal.

import { ECON, MAP } from "./data";
import { hash3 } from "../art/math";

export const enum T { Grass = 0, Dirt = 1, Water = 2, Shallow = 3 }

export const N = MAP * MAP;
export const idx = (x: number, y: number) => y * MAP + x;
export const inMap = (x: number, y: number) => x >= 0 && y >= 0 && x < MAP && y < MAP;
export const mirror = (x: number, y: number): [number, number] => [MAP - 1 - x, MAP - 1 - y];

export interface StartSpot { hall: [number, number]; mine: [number, number]; farm: [number, number]; workers: [number, number][]; camera: [number, number] }

export class GameMap {
  terrain = new Uint8Array(N);
  wood = new Uint16Array(N); // lumber left in a tree tile (0 = no tree)
  tree = new Uint8Array(N); // which tree sprite (1-based; 0 = none)
  stump = new Uint8Array(N); // 1 where a tree was felled
  block = new Int32Array(N); // building or mine id on the tile
  occ = new Int32Array(N); // unit id standing on the tile
  region = new Int32Array(N); // connected area of static ground (0 = blocked)
  regionsDirty = true;
  starts: StartSpot[] = [];
  mines: { x: number; y: number; gold: number }[] = [];
  fords: [number, number][] = [];

  /** Static ground a unit could ever stand on: no water, tree, building or mine. */
  passable(i: number): boolean {
    return this.terrain[i] !== T.Water && this.wood[i] === 0 && this.block[i] === 0;
  }
  passableXY(x: number, y: number): boolean {
    return inMap(x, y) && this.passable(idx(x, y));
  }
  /** Ground a building can stand on. */
  buildable(i: number): boolean {
    const t = this.terrain[i];
    return (t === T.Grass || t === T.Dirt) && this.wood[i] === 0 && this.block[i] === 0;
  }

  /** Label connected areas (8-way, no corner cutting) so unreachable goals fail fast. */
  updateRegions() {
    if (!this.regionsDirty) return;
    this.regionsDirty = false;
    const R = this.region;
    R.fill(0);
    let label = 0;
    const stack: number[] = [];
    for (let s = 0; s < N; s++) {
      if (R[s] || !this.passable(s)) continue;
      label++;
      R[s] = label;
      stack.push(s);
      while (stack.length) {
        const i = stack.pop()!;
        const x = i % MAP, y = (i / MAP) | 0;
        for (let k = 0; k < 8; k++) {
          const nx = x + DX[k], ny = y + DY[k];
          if (!inMap(nx, ny)) continue;
          const j = idx(nx, ny);
          if (R[j] || !this.passable(j)) continue;
          if (k >= 4 && (!this.passable(idx(x + DX[k], y)) || !this.passable(idx(x, y + DY[k])))) continue;
          R[j] = label;
          stack.push(j);
        }
      }
    }
  }

  /** Remove a tree: it becomes a passable stump. */
  fell(i: number) {
    this.wood[i] = 0;
    this.tree[i] = 0;
    this.stump[i] = 1;
    this.regionsDirty = true;
  }
}

export const DX = [1, 0, -1, 0, 1, -1, -1, 1];
export const DY = [0, 1, 0, -1, 1, 1, -1, -1];

// ---------- generation ----------

function noise(x: number, y: number, scale: number, seed: number): number {
  const fx = x / scale, fy = y / scale;
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const u = fx - x0, v = fy - y0;
  const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
  const a = hash3(x0, y0, 0, seed), b = hash3(x0 + 1, y0, 0, seed), c = hash3(x0, y0 + 1, 0, seed), d = hash3(x0 + 1, y0 + 1, 0, seed);
  return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
}

const A: [number, number] = [8, 8], B: [number, number] = [55, 55];
/** River centre at parameter t (0 = north-west lake, 1 = south-east lake). Odd wobble keeps it symmetric. */
function riverAt(t: number): [number, number] {
  const w = 3.2 * Math.sin(3 * Math.PI * (t - 0.5)) + 1.2 * Math.sin(7 * Math.PI * (t - 0.5));
  const bx = A[0] + (B[0] - A[0]) * t, by = A[1] + (B[1] - A[1]) * t;
  return [bx + w * Math.SQRT1_2, by - w * Math.SQRT1_2];
}
const halfWidth = (t: number) => (t < 0.08 || t > 0.92 ? 4.2 : 1.9) + 1.5 * Math.exp(-(((t - 0.5) / 0.07) ** 2));

export function makeMap(seed = 3): GameMap {
  const m = new GameMap();
  // sample the river once
  const samples: [number, number, number][] = [];
  for (let k = 0; k <= 400; k++) { const t = k / 400; const [x, y] = riverAt(t); samples.push([x, y, t]); }
  const nearestRiver = (x: number, y: number) => {
    let best = Infinity, bt = 0;
    for (const [sx, sy, t] of samples) {
      const d = (sx - x) ** 2 + (sy - y) ** 2;
      if (d < best) { best = d; bt = t; }
    }
    return { d: Math.sqrt(best), t: bt };
  };

  // the player starts south-west of the river, the computer north-east
  const hall: [number, number] = [9, 51];
  const mine: [number, number] = [4, 45];
  const farm: [number, number] = [15, 56];
  const spot = (h: [number, number], mi: [number, number], f: [number, number], s: number): StartSpot => ({
    hall: h, mine: mi, farm: f,
    workers: s === 0 ? [[13, 50], [14, 51], [8, 50], [13, 52]] : [[50, 13], [49, 12], [55, 13], [50, 11]],
    camera: [h[0] + 2, h[1] + 2],
  });
  m.starts = [
    spot(hall, mine, farm, 0),
    spot([MAP - 4 - hall[0], MAP - 4 - hall[1]], [MAP - 3 - mine[0], MAP - 3 - mine[1]], [MAP - 2 - farm[0], MAP - 2 - farm[1]], 1),
  ];
  const ford1 = riverAt(0.27), ford2 = riverAt(0.73);
  m.fords = [ford1, ford2];
  const center = (MAP - 1) / 2;
  const routes: [number, number, number, number][] = [];
  for (const s of m.starts) {
    const hx = s.hall[0] + 2, hy = s.hall[1] + 2;
    for (const f of m.fords) routes.push([hx, hy, f[0], f[1]]);
    routes.push([hx, hy, center + (s === m.starts[0] ? -3 : 3), center + (s === m.starts[0] ? 3 : -3)]);
  }
  const segDist = (px: number, py: number, [ax, ay, bx, by]: [number, number, number, number]) => {
    const vx = bx - ax, vy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)));
    return Math.hypot(px - ax - vx * t, py - ay - vy * t);
  };

  // generate one half; the other half is its mirror image
  for (let y = 0; y < MAP; y++) {
    for (let x = 0; x < MAP; x++) {
      const i = idx(x, y);
      const [mx, my] = mirror(x, y);
      if (idx(mx, my) < i) continue;
      let terr: T = T.Grass;
      let wood = 0;
      const { d, t } = nearestRiver(x + 0.5, y + 0.5);
      const hw = halfWidth(t) + (noise(x, y, 3, seed) - 0.5) * 0.8;
      const fordD = Math.min(Math.hypot(x + 0.5 - ford1[0], y + 0.5 - ford1[1]), Math.hypot(x + 0.5 - ford2[0], y + 0.5 - ford2[1]));
      if (d < hw) terr = fordD < 2.6 ? T.Shallow : T.Water;
      else if (d < hw + 0.9 && noise(x, y, 2, seed + 5) > 0.55) terr = T.Dirt; // sandy banks
      // the sandbars that let both sides reach the middle mine without making a crossing
      const along = (x + y) - 2 * center, across = x - y;
      if (Math.abs(along) <= 3 && Math.abs(across) >= 2 && Math.abs(across) <= 5 && terr === T.Water) terr = T.Shallow;
      if (Math.abs(along) <= 1.5 && Math.abs(across) <= 2) terr = T.Shallow; // under the mine
      if (terr === T.Grass) {
        // forests
        const edge = Math.min(x, y, MAP - 1 - x, MAP - 1 - y);
        const n1 = noise(x, y, 5, seed + 1), n2 = noise(x, y, 2.5, seed + 2);
        let forest = edge < 2 + n1 * 3.2;
        // walls of trees closing the gap between each lake and its corner: chop through for a back route
        if (x + y < 15 + n2 * 2 || (x + y > 2 * MAP - 17 - n2 * 2)) forest = true;
        // groves in the open ground
        if (n1 * 0.6 + n2 * 0.4 > 0.66) forest = true;
        // riverside woods
        if (d < hw + 3.5 && noise(x, y, 3, seed + 9) > 0.72 && fordD > 6) forest = true;
        // keep bases, routes and fords open
        for (const s of m.starts) {
          const cx = s.hall[0] + 2, cy = s.hall[1] + 2;
          const r = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
          if (r < 10.5 + n2 * 1.5) forest = false;
          if (r < 18 && r > 13 && n1 > 0.6) forest = true; // a wood within reach of each base
        }
        for (const rt of routes) if (segDist(x + 0.5, y + 0.5, rt) < 2.2) forest = false;
        if (fordD < 6.5) forest = false;
        if (Math.hypot(x + 0.5 - center - 0.5, y + 0.5 - center - 0.5) < 8) forest = false;
        if (forest) wood = ECON.treeWood;
        else if (noise(x, y, 4, seed + 3) > 0.7) terr = T.Dirt;
      }
      for (const j of [i, idx(mx, my)]) {
        m.terrain[j] = terr;
        m.wood[j] = wood;
        m.tree[j] = wood ? 1 + Math.floor(hash3(j % MAP, (j / MAP) | 0, 7, seed) * 4) : 0;
      }
    }
  }
  // pines in the cold north-east and south-west corners, oaks elsewhere: just vary by noise
  for (let i = 0; i < N; i++) {
    if (!m.tree[i]) continue;
    const x = i % MAP, y = (i / MAP) | 0;
    const pine = noise(Math.min(x, MAP - 1 - x), Math.min(y, MAP - 1 - y), 9, seed + 4) > 0.5;
    m.tree[i] = (pine ? 3 : 1) + (hash3(x, y, 11, seed) > 0.5 ? 1 : 0);
  }
  // dirt yards around each hall and a worn path to the mine
  for (const s of m.starts) {
    const cx = s.hall[0] + 2, cy = s.hall[1] + 2, mx = s.mine[0] + 1.5, my = s.mine[1] + 1.5;
    for (let y = 0; y < MAP; y++) {
      for (let x = 0; x < MAP; x++) {
        const i = idx(x, y);
        if (m.terrain[i] !== T.Grass || m.wood[i]) continue;
        const r = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        const p = segDist(x + 0.5, y + 0.5, [cx, cy, mx, my]);
        if (r < 4.2 + noise(x, y, 2, seed + 6) * 1.6 || p < 1.1) m.terrain[i] = T.Dirt;
      }
    }
  }
  // gold mines: one per base, one rich mine in the river
  m.mines = [
    { x: m.starts[0].mine[0], y: m.starts[0].mine[1], gold: ECON.homeMine },
    { x: m.starts[1].mine[0], y: m.starts[1].mine[1], gold: ECON.homeMine },
    { x: 31, y: 31, gold: ECON.richMine },
  ];
  for (const mn of m.mines) {
    for (let y = mn.y - 1; y < mn.y + 4; y++) {
      for (let x = mn.x - 1; x < mn.x + 4; x++) {
        if (!inMap(x, y)) continue;
        const i = idx(x, y);
        m.wood[i] = 0; m.tree[i] = 0;
        if (m.terrain[i] === T.Grass && (x < mn.x || y < mn.y || x > mn.x + 2 || y > mn.y + 2)) m.terrain[i] = T.Dirt;
      }
    }
  }
  return m;
}
