// Bakes every unit, animation, facing and frame into one sprite sheet of palette codes,
// then paints that sheet in any team's colours.

import { flatten } from "./rig";
import { Buffers, buffers, compose, debugImage, raster } from "./render";
import { paletteFor } from "./palette";
import type { AnimDef, UnitArt } from "./units";

export const SCALE = 1.3; // pixels per model unit
export const DIR_NAMES = ["E", "SE", "S", "SW", "W", "NW", "N", "NE"];
/** Facing index (0 = east, clockwise on screen) → model yaw in degrees. */
export const yawFor = (dir: number) => -(dir * 45 + 90);

export interface Sheet {
  art: UnitArt;
  dirs: number; cols: number; w: number; h: number;
  rows: Record<string, number>;
  anims: Record<string, AnimDef>;
  codes: Uint16Array;
  clipped: string[];
  frames: number;
  canvases: Map<string, HTMLCanvasElement>;
}

const frameT = (a: AnimDef, f: number) => (a.loop ? f / a.frames : a.frames > 1 ? f / (a.frames - 1) : 0);

/** Bake one unit; yields after each row so callers can keep the page responsive. */
export function* bakeSheet(art: UnitArt): Generator<number, Sheet> {
  const [cw, ch] = art.cell;
  const dirs = art.dirs ?? 8;
  const cols = Math.max(...art.anims.map((a) => a.frames));
  const rows: Record<string, number> = {};
  const anims: Record<string, AnimDef> = {};
  let r = 0;
  for (const a of art.anims) { rows[a.name] = r; anims[a.name] = a; r += dirs; }
  const w = cols * cw, h = r * ch;
  const codes = new Uint16Array(w * h);
  const B = buffers(cw, ch);
  const clipped: string[] = [];
  let frames = 0;
  for (const a of art.anims) {
    for (let d = 0; d < dirs; d++) {
      for (let f = 0; f < a.frames; f++) {
        renderInto(art, a, d, f, B);
        const ox = f * cw, oy = (rows[a.name] + d) * ch;
        compose(B, codes, w, ox, oy);
        if (touchesEdge(codes, w, ox, oy, cw, ch)) clipped.push(`${a.name} ${DIR_NAMES[d]} #${f}`);
        frames++;
      }
      yield frames;
    }
  }
  return { art, dirs, cols, w, h, rows, anims, codes, clipped, frames, canvases: new Map() };
}

function renderInto(art: UnitArt, a: AnimDef, dir: number, f: number, B: Buffers) {
  const { prims, lines } = flatten(art.model, a.pose(frameT(a, f)), (art.dirs ?? 8) === 1 ? 0 : yawFor(dir));
  raster(prims, lines, { w: art.cell[0], h: art.cell[1], ax: art.anchor[0], ay: art.anchor[1], scale: SCALE }, art.shadowR, B);
}

function touchesEdge(codes: Uint16Array, w: number, ox: number, oy: number, cw: number, ch: number): boolean {
  for (let i = 0; i < cw; i++) if (codes[oy * w + ox + i] > 1 || codes[(oy + ch - 1) * w + ox + i] > 1) return true;
  for (let j = 0; j < ch; j++) if (codes[(oy + j) * w + ox] > 1 || codes[(oy + j) * w + ox + cw - 1] > 1) return true;
  return false;
}

/** The sheet painted in one team colour (cached). */
export function sheetCanvas(s: Sheet, teamColor: string): HTMLCanvasElement {
  const hit = s.canvases.get(teamColor);
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = s.w; c.height = s.h;
  const img = new ImageData(s.w, s.h);
  const d = new Uint32Array(img.data.buffer);
  const lut = paletteFor(teamColor);
  for (let i = 0; i < s.codes.length; i++) d[i] = lut[s.codes[i]];
  c.getContext("2d")!.putImageData(img, 0, 0);
  s.canvases.set(teamColor, c);
  return c;
}

/** Draw one frame with its feet at (x, y). */
export function drawSprite(ctx: CanvasRenderingContext2D, s: Sheet, teamColor: string, anim: string, dir: number, frame: number, x: number, y: number) {
  const [cw, ch] = s.art.cell;
  const row = s.rows[anim] + (s.dirs === 1 ? 0 : dir);
  ctx.drawImage(sheetCanvas(s, teamColor), frame * cw, row * ch, cw, ch, Math.round(x - s.art.anchor[0]), Math.round(y - s.art.anchor[1]), cw, ch);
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
