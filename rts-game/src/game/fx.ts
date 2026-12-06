// Effects from pixelfx (MIT License, src/vendor/pixelfx), baked into sprite frames while the game runs.
//
// pixelfx simulates and paints each effect pixel by pixel, which is too slow to do live for every hit in a
// battle. So each effect is played through once, a frame at a time, in small slices of spare time; each frame is
// cropped to what it draws and packed into an atlas canvas. After that, showing one is a single drawImage. Until
// an effect is baked, the view keeps using its own simple particles for it.

import * as pfx from "../vendor/pixelfx/index.js";
import type { FxModule } from "../vendor/pixelfx/index.js";

export type FxName = "collapse" | "impact" | "spark" | "research" | "fireS" | "fireL";

interface Spec { mod: FxModule; opts: Record<string, unknown>; fps: number; dur: number; loop?: boolean }

const GOLD = ["#2a1a06", "#5a3a0c", "#8a5a12", "#c08a1c", "#e8b830", "#ffd76e", "#fff1b8", "#ffffff"];

const SPECS: Record<FxName, Spec> = {
  // a building falls: a white flash, fire that cools into a rolling smoke column, burning brands and rocks
  collapse: { mod: pfx.smallExplosion, opts: { size: 1.1, seed: 7 }, fps: 20, dur: 3.4 },
  // a catapult stone lands: a thump, a ring of dust and a few clods
  impact: { mod: pfx.bluntHit, opts: { height: 0, seed: 9 }, fps: 30, dur: 0.9 },
  // a blade or an arrow finds its mark
  spark: { mod: pfx.hitSpark, opts: { height: 14, aim: -0.55, seed: 4 }, fps: 30, dur: 0.5 },
  // research done: a gold burst over the building
  research: { mod: pfx.collectBurst, opts: { palette: GOLD, seed: 3 }, fps: 30, dur: 1.35 },
  // a burning roof, small and large
  fireS: { mod: pfx.roofFire, opts: { height: 7, seed: 5 }, fps: 15, dur: 3, loop: true },
  fireL: { mod: pfx.roofFire, opts: { height: 15, seed: 3 }, fps: 15, dur: 3, loop: true },
};
const ORDER: FxName[] = ["spark", "impact", "collapse", "fireS", "fireL", "research"];

interface Cel { atlas: number; sx: number; sy: number; w: number; h: number; dx: number; dy: number }
interface Baked { cels: (Cel | null)[]; fps: number; loop: boolean; dur: number }

const ATLAS = 1024;

export class FxBank {
  private baked = new Map<FxName, Baked>();
  private atlases: HTMLCanvasElement[] = [];
  private shelf = { x: 0, y: 0, h: 0 };
  private job: { name: FxName; spec: Spec; fx: ReturnType<typeof pfx.createFx>; frame: ReturnType<typeof pfx.createFrame>; img: ImageData; ox: number; oy: number; i: number; n: number; cels: (Cel | null)[] } | null = null;
  private next = 0;
  private failed = false;

  ready(name: FxName) { return this.baked.has(name); }
  get done() { return this.failed || this.next >= ORDER.length; }

  /** Bake for up to `ms` milliseconds. Call it every frame until done. */
  work(ms: number) {
    if (this.done) return;
    const until = performance.now() + ms;
    try {
      while (performance.now() < until && !this.done) this.step();
    } catch (err) {
      // a missing effect is no reason to stop the game: the view's own particles stay in place
      console.warn("pixelfx bake failed", err);
      this.failed = true;
    }
  }

  private step() {
    if (!this.job) {
      const name = ORDER[this.next], spec = SPECS[name];
      const [w, h] = spec.mod.meta.size, [ox, oy] = spec.mod.meta.origin;
      this.job = {
        name, spec, ox, oy, i: 0, n: Math.round(spec.dur * spec.fps), cels: [],
        fx: pfx.createFx(spec.mod, { ...spec.opts, x: ox, y: oy }),
        frame: pfx.createFrame(w, h),
        img: new ImageData(w, h),
      };
    }
    const j = this.job;
    if (j.i > 0) j.fx.update(1 / j.spec.fps);
    pfx.clearFrame(j.frame);
    j.fx.draw(j.frame);
    pfx.composite(j.frame, j.img.data as unknown as Uint8ClampedArray, null);
    j.cels.push(this.pack(j.img, j.ox, j.oy));
    if (++j.i >= j.n) {
      this.baked.set(j.name, { cels: j.cels, fps: j.spec.fps, loop: !!j.spec.loop, dur: j.spec.dur });
      this.job = null;
      this.next++;
    }
  }

  /** Crop a frame to what it draws and put it in an atlas. */
  private pack(img: ImageData, ox: number, oy: number): Cel | null {
    const { width: W, height: H, data } = img;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) {
      const row = y * W * 4;
      for (let x = 0; x < W; x++) {
        if (data[row + x * 4 + 3] > 6) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          y1 = y;
        }
      }
    }
    if (x1 < 0) return null;
    const w = x1 - x0 + 1, h = y1 - y0 + 1, s = this.shelf;
    if (s.x + w > ATLAS) { s.x = 0; s.y += s.h + 1; s.h = 0; }
    if (!this.atlases.length || s.y + h > ATLAS) {
      const c = document.createElement("canvas");
      c.width = ATLAS; c.height = ATLAS;
      this.atlases.push(c);
      s.x = 0; s.y = 0; s.h = 0;
    }
    const a = this.atlases.length - 1;
    this.atlases[a].getContext("2d")!.putImageData(img, s.x - x0, s.y - y0, x0, y0, w, h);
    const cel = { atlas: a, sx: s.x, sy: s.y, w, h, dx: x0 - ox, dy: y0 - oy };
    s.x += w + 1;
    s.h = Math.max(s.h, h);
    return cel;
  }

  /** How long a one-shot runs, in seconds. */
  duration(name: FxName) { return this.baked.get(name)?.dur ?? 0; }

  /**
   * Draw `name` as it is `t` seconds in, with its origin (the ground under it) at (x, y) on ctx.
   * Returns false once a one-shot is over.
   */
  draw(ctx: CanvasRenderingContext2D, name: FxName, t: number, x: number, y: number, flip = false): boolean {
    const b = this.baked.get(name);
    if (!b) return false;
    let i = Math.floor(t * b.fps);
    if (b.loop) i = ((i % b.cels.length) + b.cels.length) % b.cels.length;
    else if (i >= b.cels.length) return false;
    const c = b.cels[Math.max(0, i)];
    if (!c) return true;
    const src = this.atlases[c.atlas];
    if (!flip) { ctx.drawImage(src, c.sx, c.sy, c.w, c.h, Math.round(x + c.dx), Math.round(y + c.dy), c.w, c.h); return true; }
    ctx.save();
    ctx.translate(Math.round(x), 0);
    ctx.scale(-1, 1);
    ctx.drawImage(src, c.sx, c.sy, c.w, c.h, c.dx, Math.round(y + c.dy), c.w, c.h);
    ctx.restore();
    return true;
  }
}
