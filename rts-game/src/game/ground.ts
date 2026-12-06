// Paints the whole battlefield floor once: grass, forest floor, dirt, sandy shores, deep water
// and the shallow fords. Every tile type is a smooth field sampled per pixel and roughened with
// noise, so edges come out as organic pixel-art blobs instead of square tiles.

import { MAP, TILE } from "./data";
import { GameMap, T, idx } from "./map";
import { hash3 } from "../art/math";

export const WORLD = MAP * TILE;

const hex = (h: string) => {
  const r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
  return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
};
const pal = (...h: string[]) => h.map(hex);

const GRASS = pal("#3d7a2e", "#468830", "#519636", "#5ea33c", "#79b84c");
const FOREST = pal("#2b5524", "#305e27", "#36682a", "#3d722e", "#4a8034");
const DIRT = pal("#6a4c31", "#77583a", "#866544", "#93714d", "#a68259");
const SAND = pal("#b69a62", "#c6ab72", "#d4bb84", "#e0c996");
const DEEP = pal("#1d4a7e", "#22548c", "#285f99", "#2f6ba6", "#3a7bb5");
const SHALLOW = pal("#3a7ea0", "#4489a8", "#5297b0", "#64a6b8", "#86bcc2");
const FOAM = hex("#cfe3e6");
const FLOWERS = pal("#f4e27a", "#f2f0e6", "#d99ad6");

/** Smooth value noise with a period of `cells` across the world (tiles seamlessly). */
function valueNoise(cells: number, seed: number) {
  const g = new Float32Array(cells * cells);
  for (let i = 0; i < g.length; i++) g[i] = hash3(i % cells, (i / cells) | 0, 0, seed);
  const k = cells / WORLD;
  return (x: number, y: number) => {
    const fx = x * k, fy = y * k;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const u = fx - x0, v = fy - y0;
    const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
    const xa = ((x0 % cells) + cells) % cells, ya = ((y0 % cells) + cells) % cells;
    const xb = (xa + 1) % cells, yb = (ya + 1) % cells;
    const a = g[ya * cells + xa], b = g[ya * cells + xb], c = g[yb * cells + xa], d = g[yb * cells + xb];
    return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
  };
}

/** Per-tile values sampled between tile centres. */
function field(f: (i: number) => number) {
  const v = new Float32Array((MAP + 2) * (MAP + 2));
  for (let y = -1; y <= MAP; y++) {
    for (let x = -1; x <= MAP; x++) {
      const cx = Math.max(0, Math.min(MAP - 1, x)), cy = Math.max(0, Math.min(MAP - 1, y));
      v[(y + 1) * (MAP + 2) + x + 1] = f(idx(cx, cy));
    }
  }
  return (px: number, py: number) => {
    const fx = px / TILE - 0.5, fy = py / TILE - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const u = fx - x0, w = fy - y0;
    const i = (y0 + 1) * (MAP + 2) + x0 + 1;
    const a = v[i], b = v[i + 1], c = v[i + MAP + 2], d = v[i + MAP + 3];
    return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w;
  };
}

export interface GroundInfo { pixels: Uint32Array; sparkles: number[] }

/** RGBA pixels (little-endian ABGR words) for the WORLD×WORLD floor. */
export function paintGround(map: GameMap, seed = 5): GroundInfo {
  const out = new Uint32Array(WORLD * WORLD);
  const forest = new Uint8Array(map.wood.length);
  for (let i = 0; i < forest.length; i++) forest[i] = map.wood[i] > 0 ? 1 : 0;
  const W = field((i) => (map.terrain[i] === T.Water || map.terrain[i] === T.Shallow ? 1 : 0));
  const S = field((i) => (map.terrain[i] === T.Shallow ? 1 : 0));
  const D = field((i) => (map.terrain[i] === T.Dirt ? 1 : 0));
  const F = field((i) => forest[i]);
  const big = valueNoise(48, seed), mid = valueNoise(160, seed + 1), fine = valueNoise(512, seed + 2);
  const sparkles: number[] = [];
  for (let y = 0; y < WORLD; y++) {
    for (let x = 0; x < WORLD; x++) {
      const nb = big(x, y), nm = mid(x, y), nf = fine(x, y);
      const rough = (nm - 0.5) * 0.3 + (nf - 0.5) * 0.14;
      const h = hash3(x, y, 3, seed);
      const w = W(x, y) + rough;
      let c: number;
      if (w > 0.5) {
        const sh = S(x, y) + rough;
        if (w < 0.56) c = FOAM;
        else if (sh > 0.5) {
          // sandy shallows: lighter where the sand rises
          let k = Math.floor((1 - sh) * 2 + nm * 2.6 + h * 0.8);
          if (nf > 0.72) k += 1;
          c = SHALLOW[Math.max(0, Math.min(4, 4 - k))];
          if (h > 0.996) c = SAND[3];
        } else {
          const depth = Math.min(1, (w - 0.5) * 1.5);
          let k = Math.floor(4.2 - depth * 3.2 + (nm - 0.5) * 1.6 + h * 0.6);
          // horizontal ripples
          if (fine(x * 3, y * 0.6) > 0.78) k += 1;
          c = DEEP[Math.max(0, Math.min(4, k))];
          if (h > 0.9975) sparkles.push(y * WORLD + x);
        }
      } else if (w > 0.36) {
        const k = Math.floor((0.5 - w) * 14 + h * 1.5 + (nm - 0.5));
        c = SAND[Math.max(0, Math.min(3, k))];
      } else {
        const d = D(x, y) + rough;
        if (d > 0.5) {
          let k = Math.floor(nb * 2.2 + nm * 1.6 + h * 1.4);
          if (d < 0.55) k = 0; // a darker rim
          c = DIRT[Math.max(0, Math.min(4, k))];
          if (h > 0.985 && d > 0.6) { c = DIRT[4]; if (y + 1 < WORLD) out[(y + 1) * WORLD + x] = DIRT[0]; }
        } else {
          const f = F(x, y) + rough * 0.8;
          const ramp = f > 0.42 ? FOREST : GRASS;
          let k = Math.floor(nb * 2 + nm * 1.6 + nf * 0.9 + h * 0.9 - 0.4);
          if (d > 0.42) k -= 1; // grass thins toward dirt
          c = ramp[Math.max(0, Math.min(4, k))];
          if (f <= 0.42) {
            if (h > 0.985) { c = GRASS[4]; if (y + 1 < WORLD) out[(y + 1) * WORLD + x] = GRASS[0]; } // a tuft
            else if (h < 0.0012) c = FLOWERS[Math.floor(hash3(x, y, 9, seed) * 3)];
          }
        }
      }
      if (out[y * WORLD + x] === 0) out[y * WORLD + x] = c;
    }
  }
  return { pixels: out, sparkles };
}

/** One colour per tile for the minimap. */
export function minimapColors(map: GameMap, i: number): [number, number, number] {
  if (map.wood[i]) return [38, 86, 40];
  switch (map.terrain[i]) {
    case T.Water: return [36, 84, 145];
    case T.Shallow: return [78, 140, 168];
    case T.Dirt: return [128, 98, 66];
    default: return [84, 148, 58];
  }
}
