// A* on the tile grid: 8 directions, no cutting corners past blocked tiles.

import { MAP } from "./data";
import { DX, DY, GameMap, N, idx, inMap } from "./map";

/** A goal is any tile within `range` of a rectangle of tiles. */
export interface Goal { x0: number; y0: number; x1: number; y1: number; range: number; melee: boolean }

export const pointGoal = (x: number, y: number): Goal => ({ x0: x, y0: y, x1: x, y1: y, range: 0, melee: true });
export const rectGoal = (x: number, y: number, size: number, range: number, melee: boolean): Goal =>
  ({ x0: x, y0: y, x1: x + size - 1, y1: y + size - 1, range, melee });

/** Distance from a tile to a goal rectangle: Chebyshev steps for melee, straight line for ranged. */
export function goalDist(x: number, y: number, g: Goal): number {
  const dx = Math.max(g.x0 - x, 0, x - g.x1), dy = Math.max(g.y0 - y, 0, y - g.y1);
  return g.melee ? Math.max(dx, dy) : Math.hypot(dx, dy);
}
export function inGoal(x: number, y: number, g: Goal): boolean {
  if (g.range === 0) return x >= g.x0 && x <= g.x1 && y >= g.y0 && y <= g.y1;
  return goalDist(x, y, g) <= g.range;
}

const g = new Float32Array(N);
const came = new Int32Array(N);
const seen = new Uint32Array(N);
const shut = new Uint32Array(N);
let stamp = 0;
const heap: number[] = [];
const hf: number[] = [];

function push(i: number, f: number) {
  heap.push(i); hf.push(f);
  let c = heap.length - 1;
  while (c > 0) {
    const p = (c - 1) >> 1;
    if (hf[p] <= hf[c]) break;
    [heap[p], heap[c]] = [heap[c], heap[p]];
    [hf[p], hf[c]] = [hf[c], hf[p]];
    c = p;
  }
}
function pop(): number {
  const top = heap[0];
  const li = heap.pop()!, lf = hf.pop()!;
  if (heap.length) {
    heap[0] = li; hf[0] = lf;
    let c = 0;
    for (;;) {
      const l = 2 * c + 1, r = l + 1;
      let m = c;
      if (l < heap.length && hf[l] < hf[m]) m = l;
      if (r < heap.length && hf[r] < hf[m]) m = r;
      if (m === c) break;
      [heap[m], heap[c]] = [heap[c], heap[m]];
      [hf[m], hf[c]] = [hf[c], hf[m]];
      c = m;
    }
  }
  return top;
}

export interface PathOpts {
  /** Tiles to treat as blocked besides the map's static ones (e.g. standing units). */
  blocked?: (i: number) => boolean;
  maxNodes?: number;
  slow?: (i: number) => number; // extra cost per tile
}

/**
 * Find a path from (sx, sy) to any tile of goal. Returns the tiles to step through (excluding the start),
 * or null if none was found. When `partial` is set and the goal is unreachable, returns a path to the
 * explored tile closest to it.
 */
export function findPath(map: GameMap, sx: number, sy: number, goal: Goal, opts: PathOpts = {}, partial = false): number[] | null {
  if (inGoal(sx, sy, goal)) return [];
  stamp++;
  heap.length = 0; hf.length = 0;
  const start = idx(sx, sy);
  const maxNodes = opts.maxNodes ?? 4200;
  const h = (x: number, y: number) => {
    const dx = Math.max(goal.x0 - x, 0, x - goal.x1), dy = Math.max(goal.y0 - y, 0, y - goal.y1);
    const oct = Math.max(dx, dy) + 0.414 * Math.min(dx, dy);
    return Math.max(0, oct - goal.range);
  };
  g[start] = 0; seen[start] = stamp; came[start] = -1;
  push(start, h(sx, sy));
  let best = start, bestH = h(sx, sy), nodes = 0;
  const free = (i: number) => map.passable(i) && !(opts.blocked && opts.blocked(i));
  while (heap.length) {
    const i = pop();
    if (shut[i] === stamp) continue;
    shut[i] = stamp;
    const x = i % MAP, y = (i / MAP) | 0;
    if (inGoal(x, y, goal)) return unwind(i);
    const hh = h(x, y);
    if (hh < bestH) { bestH = hh; best = i; }
    if (++nodes > maxNodes) break;
    for (let k = 0; k < 8; k++) {
      const nx = x + DX[k], ny = y + DY[k];
      if (!inMap(nx, ny)) continue;
      const j = idx(nx, ny);
      if (shut[j] === stamp || !free(j)) continue;
      if (k >= 4 && (!free(idx(x + DX[k], y)) || !free(idx(x, y + DY[k])))) continue;
      const cost = g[i] + (k >= 4 ? 1.414 : 1) + (opts.slow ? opts.slow(j) : 0);
      if (seen[j] === stamp && cost >= g[j]) continue;
      seen[j] = stamp; g[j] = cost; came[j] = i;
      push(j, cost + h(nx, ny) * 1.001);
    }
  }
  return partial && best !== start ? unwind(best) : null;
}

function unwind(i: number): number[] {
  const out: number[] = [];
  while (came[i] !== -1) { out.push(i); i = came[i]; }
  return out.reverse();
}

/** Breadth-first search outwards from a tile for the nearest tile that satisfies `want`. */
export function nearestTile(_map: GameMap, sx: number, sy: number, want: (i: number) => boolean, through: (i: number) => boolean, maxNodes = 2500): number {
  stamp++;
  const q = [idx(sx, sy)];
  seen[q[0]] = stamp;
  for (let h = 0; h < q.length && h < maxNodes; h++) {
    const i = q[h];
    if (want(i)) return i;
    const x = i % MAP, y = (i / MAP) | 0;
    for (let k = 0; k < 8; k++) {
      const nx = x + DX[k], ny = y + DY[k];
      if (!inMap(nx, ny)) continue;
      const j = idx(nx, ny);
      if (seen[j] === stamp) continue;
      seen[j] = stamp;
      if (want(j)) return j;
      if (through(j)) q.push(j);
    }
  }
  return -1;
}
