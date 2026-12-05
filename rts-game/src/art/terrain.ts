// Procedural ground textures. The grass texture tiles seamlessly, so it can fill any area as a pattern.

import { rng } from "./math";

const GRASS = ["#3d7a2e", "#4a8c34", "#5a9e3b", "#6cae44", "#86c052"];

/** A seamless size×size grass texture: soft patches, tufts and the odd flower. */
export function grassTexture(size = 128, seed = 7): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = size; c.height = size;
  const ctx = c.getContext("2d")!;
  const rand = rng(seed);
  // periodic value noise at two scales
  const grid = (cells: number) => {
    const g: number[] = [];
    for (let i = 0; i < cells * cells; i++) g.push(rand());
    return (x: number, y: number) => {
      const fx = (x / size) * cells, fy = (y / size) * cells;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const u = fx - x0, v = fy - y0;
      const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
      const at = (i: number, j: number) => g[(((j % cells) + cells) % cells) * cells + (((i % cells) + cells) % cells)];
      const a = at(x0, y0), b = at(x0 + 1, y0), cc = at(x0, y0 + 1), d = at(x0 + 1, y0 + 1);
      return a + (b - a) * su + (cc - a) * sv + (a - b - cc + d) * su * sv;
    };
  };
  const big = grid(4), small = grid(16);
  const img = ctx.createImageData(size, size);
  const shade = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = big(x, y) * 0.65 + small(x, y) * 0.35 + (rand() - 0.5) * 0.18;
      shade[y * size + x] = n < 0.36 ? 0 : n < 0.5 ? 1 : n < 0.66 ? 2 : 3;
    }
  }
  // tufts: a light blade with a dark root
  for (let k = 0; k < size * size * 0.03; k++) {
    const x = Math.floor(rand() * size), y = Math.floor(rand() * size);
    const up = (y - 1 + size) % size, dn = (y + 1) % size;
    shade[up * size + x] = 4;
    shade[y * size + x] = Math.max(3, shade[y * size + x]);
    shade[dn * size + x] = 0;
  }
  const rgb = GRASS.map((h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
  for (let i = 0; i < size * size; i++) {
    const [r, g, b] = rgb[shade[i]];
    img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // a few flowers
  const petals = ["#f4e27a", "#f2f0e6", "#d99ad6"];
  for (let k = 0; k < size / 10; k++) {
    const x = Math.floor(rand() * size), y = Math.floor(rand() * size);
    ctx.fillStyle = "#2f5f25";
    ctx.fillRect(x, (y + 1) % size, 1, 1);
    ctx.fillStyle = petals[k % petals.length];
    ctx.fillRect(x, y, 1, 1);
  }
  return c;
}
