// Bakes every unit, animation, facing and frame into one packed sprite sheet of palette codes,
// then paints that sheet in any team's colours.

import { flatten } from "./rig";
import { Buffers, buffers, compose, debugImage, raster } from "./render";
import { paletteFor } from "./palette";
import type { AnimDef, UnitArt } from "./units";

export const SCALE = 1.7; // pixels per model unit
export const DIRS = 16;
export const DIR_NAMES = ["E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW", "N", "NNE", "NE", "ENE"];
/** Facing index (0 = east, clockwise on screen) → model yaw in degrees. */
export const yawFor = (dir: number) => -(dir * (360 / DIRS) + 90);

/** Where one frame sits in the packed sheet, and where its trimmed box sits inside the unit's cell. */
export interface FrameRect { sx: number; sy: number; w: number; h: number; dx: number; dy: number }

export interface Sheet {
  art: UnitArt;
  dirs: number; cols: number; w: number; h: number;
  rows: Record<string, number>;
  anims: Record<string, AnimDef>;
  /** Indexed by (rows[anim] + dir) * cols + frame. */
  rects: FrameRect[];
  codes: Uint16Array;
  clipped: string[];
  frames: number;
  canvases: Map<string, HTMLCanvasElement>;
}

const SHEET_W = 1024, PAD = 1;
const frameT = (a: AnimDef, f: number) => (a.loop ? f / a.frames : a.frames > 1 ? f / (a.frames - 1) : 0);

/** Bake one unit; yields after each row so callers can keep the page responsive. */
export function* bakeSheet(art: UnitArt): Generator<number, Sheet> {
  const [cw, ch] = art.cell;
  const dirs = art.dirs ?? DIRS;
  const cols = Math.max(...art.anims.map((a) => a.frames));
  const rows: Record<string, number> = {};
  const anims: Record<string, AnimDef> = {};
  let r = 0;
  for (const a of art.anims) { rows[a.name] = r; anims[a.name] = a; r += dirs; }
  const B = buffers(cw, ch);
  const cell = new Uint16Array(cw * ch);
  const clipped: string[] = [];
  const trimmed: { idx: number; w: number; h: number; dx: number; dy: number; data: Uint16Array }[] = [];
  let frames = 0;
  for (const a of art.anims) {
    for (let d = 0; d < dirs; d++) {
      for (let f = 0; f < a.frames; f++) {
        renderInto(art, a, d, f, B);
        compose(B, cell, cw, 0, 0);
        if (touchesEdge(cell, cw, ch)) clipped.push(`${a.name} ${DIR_NAMES[d * (DIRS / dirs)]} #${f}`);
        trimmed.push({ idx: (rows[a.name] + d) * cols + f, ...trim(cell, cw, ch) });
        frames++;
      }
      yield frames;
    }
  }
  // shelf-pack the trimmed frames, tallest first
  const rects: FrameRect[] = new Array(r * cols).fill(null).map(() => ({ sx: 0, sy: 0, w: 0, h: 0, dx: 0, dy: 0 }));
  const order = trimmed.filter((t) => t.w > 0).sort((p, q) => q.h - p.h || q.w - p.w);
  let x = 0, y = 0, shelf = 0, w = 0;
  for (const t of order) {
    if (x + t.w > SHEET_W) { x = 0; y += shelf + PAD; shelf = 0; }
    rects[t.idx] = { sx: x, sy: y, w: t.w, h: t.h, dx: t.dx, dy: t.dy };
    x += t.w + PAD; shelf = Math.max(shelf, t.h); w = Math.max(w, x);
  }
  const h = y + shelf;
  const codes = new Uint16Array(w * h);
  for (const t of order) {
    const q = rects[t.idx];
    for (let j = 0; j < t.h; j++) codes.set(t.data.subarray(j * t.w, (j + 1) * t.w), (q.sy + j) * w + q.sx);
  }
  return { art, dirs, cols, w, h, rows, anims, rects, codes, clipped, frames, canvases: new Map() };
}

function renderInto(art: UnitArt, a: AnimDef, dir: number, f: number, B: Buffers) {
  const dirs = art.dirs ?? DIRS;
  const { prims, lines } = flatten(art.model, a.pose(frameT(a, f)), dirs === 1 ? 0 : yawFor(dir * (DIRS / dirs)));
  raster(prims, lines, { w: art.cell[0], h: art.cell[1], ax: art.anchor[0], ay: art.anchor[1], scale: SCALE }, art.shadowR, B);
}

function touchesEdge(c: Uint16Array, cw: number, ch: number): boolean {
  for (let i = 0; i < cw; i++) if (c[i] > 1 || c[(ch - 1) * cw + i] > 1) return true;
  for (let j = 0; j < ch; j++) if (c[j * cw] > 1 || c[j * cw + cw - 1] > 1) return true;
  return false;
}

/** The smallest box holding every non-empty pixel (shadow included), copied out. */
function trim(c: Uint16Array, cw: number, ch: number) {
  let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
  for (let j = 0; j < ch; j++) {
    for (let i = 0; i < cw; i++) {
      if (!c[j * cw + i]) continue;
      if (i < x0) x0 = i;
      if (i > x1) x1 = i;
      if (j < y0) y0 = j;
      y1 = j;
    }
  }
  if (x1 < 0) return { w: 0, h: 0, dx: 0, dy: 0, data: new Uint16Array(0) };
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const data = new Uint16Array(w * h);
  for (let j = 0; j < h; j++) data.set(c.subarray((y0 + j) * cw + x0, (y0 + j) * cw + x0 + w), j * w);
  return { w, h, dx: x0, dy: y0, data };
}

export type Layer = "all" | "body" | "shadow";

/** The sheet painted in one team colour (cached). "body" leaves out the ground shadow; "shadow" is only the shadow, opaque black. */
export function sheetCanvas(s: Sheet, teamColor: string, layer: Layer = "all"): HTMLCanvasElement {
  const key = teamColor + layer;
  const hit = s.canvases.get(key);
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = Math.max(1, s.w); c.height = Math.max(1, s.h);
  if (s.w && s.h) {
    const img = new ImageData(s.w, s.h);
    const d = new Uint32Array(img.data.buffer);
    const lut = paletteFor(teamColor);
    if (layer === "shadow") for (let i = 0; i < s.codes.length; i++) d[i] = s.codes[i] === 1 ? 0xff000000 : 0;
    else if (layer === "body") for (let i = 0; i < s.codes.length; i++) d[i] = s.codes[i] > 1 ? lut[s.codes[i]] : 0;
    else for (let i = 0; i < s.codes.length; i++) d[i] = lut[s.codes[i]];
    c.getContext("2d")!.putImageData(img, 0, 0);
  }
  s.canvases.set(key, c);
  return c;
}

/** Draw one frame with its feet at (x, y). */
export function drawSprite(ctx: CanvasRenderingContext2D, s: Sheet, teamColor: string, anim: string, dir: number, frame: number, x: number, y: number) {
  const q = s.rects[(s.rows[anim] + (s.dirs === 1 ? 0 : dir)) * s.cols + frame];
  if (!q || !q.w) return;
  const ox = Math.round(x - s.art.anchor[0]), oy = Math.round(y - s.art.anchor[1]);
  ctx.drawImage(sheetCanvas(s, teamColor), q.sx, q.sy, q.w, q.h, ox + q.dx, oy + q.dy, q.w, q.h);
}

/** Which frame of an animation is showing `t` seconds after it started. */
export function frameAt(a: AnimDef, t: number, hold = 1.2): number {
  const n = Math.floor(t * a.fps);
  if (a.loop) return ((n % a.frames) + a.frames) % a.frames;
  const cycle = a.frames + Math.round(hold * a.fps);
  return Math.min(a.frames - 1, n % cycle);
}

/** Intermediate stages of the pipeline for the explainer figure. */
export function stageImage(art: UnitArt, anim: string, dir: number, f: number, stage: "parts" | "smooth" | "final", teamColor: string): ImageData {
  const a = art.anims.find((x) => x.name === anim) ?? art.anims[0];
  const B = buffers(art.cell[0], art.cell[1]);
  renderInto(art, a, dir, f, B);
  if (stage !== "final") return debugImage(B, stage);
  const codes = new Uint16Array(B.w * B.h);
  compose(B, codes, B.w, 0, 0);
  const img = new ImageData(B.w, B.h);
  const d = new Uint32Array(img.data.buffer);
  const lut = paletteFor(teamColor);
  for (let i = 0; i < codes.length; i++) d[i] = lut[codes[i]];
  return img;
}
