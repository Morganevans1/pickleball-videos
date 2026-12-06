// Draws the battlefield: ground, shadows, depth-sorted sprites, projectiles, effects, fog of war
// and the minimap. Everything is drawn at one world pixel per sprite pixel into a back buffer,
// which is then scaled up to the screen with crisp, unsmoothed pixels.

import { Layer, Sheet, frameAt, sheetCanvas } from "../art/bake";
import { hash3 } from "../art/math";
import { Assets } from "./assets";
import { BUILDINGS, BuildingKind, DT, MAP, TILE } from "./data";
import { FxBank, FxName } from "./fx";
import { WORLD, minimapColors, paintGround } from "./ground";
import { T, idx } from "./map";
import { Building, GEvent, Game, Mine, Projectile, Thing, Unit } from "./world";

export const ZOOMS = [1, 1.5, 2, 2.5, 3, 4];

interface Particle {
  k: "dust" | "spark" | "smoke" | "fire" | "chip" | "coin" | "leaf" | "ring" | "ping" | "glint" | "debris";
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  t0: number; life: number; color: string; size: number;
}
interface Floater { x: number; y: number; text: string; color: string; t0: number }
/** A baked pixelfx effect playing at a spot on the ground. */
interface Effect { name: FxName; x: number; y: number; t0: number; flip: boolean }

export interface Overlay {
  /** Entities to mark as selected. */
  selected: Set<number>;
  /** Unit or building under the mouse. */
  hover: number;
  /** A building being placed: kind, tile and whether each tile is fine. */
  place: { kind: BuildingKind; x: number; y: number; ok: boolean[]; whole: boolean } | null;
  /** Drag-selection rectangle in canvas pixels. */
  box: [number, number, number, number] | null;
  /** Show the whole map (attract mode, cheats). */
  reveal: boolean;
}

const FOG_DARK = [11, 10, 18];

export class View {
  ctx: CanvasRenderingContext2D;
  bb = document.createElement("canvas");
  b: CanvasRenderingContext2D;
  shade = document.createElement("canvas");
  sc: CanvasRenderingContext2D;
  ground = document.createElement("canvas");
  fog = document.createElement("canvas");
  fc: CanvasRenderingContext2D;
  fogImg: ImageData;
  mmImg: ImageData;
  mmTerrain = document.createElement("canvas");
  sparkles: number[] = [];
  camX = 0; camY = 0;
  zoom = 2;
  dpr = 1;
  vw = 0; vh = 0; // view size in world pixels
  particles: Particle[] = [];
  floaters: Floater[] = [];
  pings: { x: number; y: number; t0: number; color: string }[] = [];
  effects: Effect[] = [];
  fx = new FxBank();
  now = 0; // render clock (seconds of game time, interpolated)
  wall = 0; // real seconds, for effects that run while paused
  game!: Game;
  pid = 0;
  private ellipses = new Map<string, HTMLCanvasElement>();
  private groundDirty = false;

  constructor(public canvas: HTMLCanvasElement, public assets: Assets) {
    this.ctx = canvas.getContext("2d")!;
    this.b = this.bb.getContext("2d")!;
    this.sc = this.shade.getContext("2d")!;
    this.fog.width = MAP; this.fog.height = MAP;
    this.fc = this.fog.getContext("2d")!;
    this.fogImg = this.fc.createImageData(MAP, MAP);
    this.mmImg = new ImageData(MAP, MAP);
    this.mmTerrain.width = MAP; this.mmTerrain.height = MAP;
    this.ground.width = WORLD; this.ground.height = WORLD;
  }

  setGame(game: Game, pid: number) {
    this.game = game;
    this.pid = pid;
    this.particles = []; this.floaters = []; this.pings = []; this.effects = [];
    if (this.groundDirty) return; // every battle is fought on the same map
    const g = paintGround(game.map);
    const img = new ImageData(new Uint8ClampedArray(g.pixels.buffer as ArrayBuffer), WORLD, WORLD);
    this.ground.getContext("2d")!.putImageData(img, 0, 0);
    this.sparkles = g.sparkles;
    this.groundDirty = true;
  }

  resize() {
    this.dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(this.canvas.clientWidth * this.dpr)), h = Math.max(1, Math.round(this.canvas.clientHeight * this.dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.vw = Math.ceil(w / this.zoom); this.vh = Math.ceil(h / this.zoom);
    if (this.bb.width !== this.vw || this.bb.height !== this.vh) {
      this.bb.width = this.vw; this.bb.height = this.vh;
      this.shade.width = this.vw; this.shade.height = this.vh;
    }
    this.clampCamera();
  }

  /** A comfortable zoom for this screen: the largest that still shows about 26 tiles across. */
  defaultZoom(): number {
    const w = this.canvas.clientWidth * (window.devicePixelRatio || 1);
    let z = ZOOMS[0];
    for (const k of ZOOMS) if (w / k >= 26 * TILE) z = k;
    return z;
  }

  setZoom(z: number, ax?: number, ay?: number) {
    const [wx, wy] = ax !== undefined ? this.toWorld(ax, ay!) : [this.camX + this.vw / 2, this.camY + this.vh / 2];
    const fx = ax !== undefined ? (ax * this.dpr) / this.canvas.width : 0.5, fy = ay !== undefined ? (ay * this.dpr) / this.canvas.height : 0.5;
    this.zoom = z;
    this.resize();
    this.camX = wx - fx * this.vw; this.camY = wy - fy * this.vh;
    this.clampCamera();
  }

  clampCamera() {
    const m = 0;
    if (this.vw >= WORLD + 2 * m) this.camX = (WORLD - this.vw) / 2;
    else this.camX = Math.max(-m, Math.min(WORLD + m - this.vw, this.camX));
    if (this.vh >= WORLD + 2 * m) this.camY = (WORLD - this.vh) / 2;
    else this.camY = Math.max(-m, Math.min(WORLD + m - this.vh, this.camY));
  }

  centerOn(tx: number, ty: number) {
    this.camX = tx * TILE - this.vw / 2; this.camY = ty * TILE - this.vh / 2;
    this.clampCamera();
  }

  /** Canvas CSS pixels → world pixels. */
  toWorld(sx: number, sy: number): [number, number] {
    return [this.camX + (sx * this.dpr) / this.zoom, this.camY + (sy * this.dpr) / this.zoom];
  }
  toScreen(wx: number, wy: number): [number, number] {
    return [((wx - this.camX) * this.zoom) / this.dpr, ((wy - this.camY) * this.zoom) / this.dpr];
  }

  // ---------- picking ----------

  /** The thing drawn under a canvas point, if the viewer can see it. Units first. */
  pick(sx: number, sy: number, alpha: number): Thing | undefined {
    const [wx, wy] = this.toWorld(sx, sy);
    const g = this.game;
    let best: Thing | undefined, bd = Infinity;
    for (const u of g.units) {
      if (u.hidden || !this.visible(u)) continue;
      const [x, y] = this.unitFeet(u, alpha);
      const tall = u.kind === "rider" || u.kind === "catapult" ? 40 : 34;
      if (wx < x - 13 || wx > x + 13 || wy < y - tall || wy > y + 5) continue;
      const d = Math.abs(wx - x) + Math.abs(wy - (y - 14));
      if (d < bd) { bd = d; best = u; }
    }
    if (best) return best;
    for (const b of [...g.buildings, ...g.mines]) {
      if (!this.visible(b)) continue;
      const s = b.size, lift = b instanceof Building && b.built ? 0.6 : 0;
      if (wx >= b.tx * TILE && wx < (b.tx + s) * TILE && wy >= (b.ty - lift) * TILE && wy < (b.ty + s) * TILE) return b;
    }
    return undefined;
  }

  visible(e: Thing): boolean {
    if (this.reveal) return true;
    return this.game.sees(this.pid, e);
  }
  private reveal = false;

  unitFeet(u: Unit, alpha: number): [number, number] {
    const x = u.px + (u.x - u.px) * alpha, y = u.py + (u.y - u.py) * alpha;
    return [x * TILE, y * TILE + 7];
  }

  // ---------- events → effects ----------

  onEvent(e: GEvent) {
    if (e.t !== "fx") return;
    const x = e.x * TILE, y = e.y * TILE;
    const vis = this.reveal || this.game.players[this.pid].vis[idx(Math.floor(e.x), Math.floor(e.y))];
    if (!vis) return;
    const R = Math.random;
    switch (e.fx) {
      case "hit":
        if (e.kind !== "building" && this.fx.ready("spark")) { this.effect("spark", x + (R() - 0.5) * 6, y + 6, R() < 0.5); break; }
        for (let k = 0; k < 4; k++) this.add("spark", x, y + 4, 10 + R() * 8, (R() - 0.5) * 60, (R() - 0.5) * 30, 30 + R() * 40, 0.25, e.kind === "building" ? "#d8c9a8" : "#fff2c4", 1);
        break;
      case "impact":
        if (this.fx.ready("impact")) {
          this.effect("impact", x, y + 6, R() < 0.5);
          for (let k = 0; k < 4; k++) this.add("debris", x, y, 4, (R() - 0.5) * 90, (R() - 0.5) * 50, 50 + R() * 50, 0.6, "#6e665c", 2);
          break;
        }
        for (let k = 0; k < 10; k++) this.add("dust", x + (R() - 0.5) * 16, y + (R() - 0.5) * 10, 2, (R() - 0.5) * 30, (R() - 0.5) * 16, 10 + R() * 20, 0.9, "#8a7458", 3);
        for (let k = 0; k < 6; k++) this.add("debris", x, y, 4, (R() - 0.5) * 90, (R() - 0.5) * 50, 50 + R() * 50, 0.6, "#6e665c", 2);
        break;
      case "death":
        for (let k = 0; k < 5; k++) this.add("dust", x + (R() - 0.5) * 10, y + 6, 2, (R() - 0.5) * 20, (R() - 0.5) * 8, 8, 0.8, "#9b8a6e", 2);
        break;
      case "collapse":
        if (this.fx.ready("collapse")) {
          // the explosion stands on the front of the building; dust spreads over the rest of its ground
          const size = BUILDINGS[e.kind as BuildingKind]?.size ?? 3;
          this.effect("collapse", x, y + size * 8, R() < 0.5);
          for (let k = 0; k < 20; k++) this.add("dust", x + (R() - 0.5) * size * 26, y + (R() - 0.5) * size * 18, R() * 10, (R() - 0.5) * 40, (R() - 0.5) * 20, 10 + R() * 25, 1.6 + R(), R() < 0.5 ? "#8a7a64" : "#6d6254", 4);
          break;
        }
        for (let k = 0; k < 40; k++) this.add("dust", x + (R() - 0.5) * 70, y + (R() - 0.5) * 50, R() * 20, (R() - 0.5) * 40, (R() - 0.5) * 20, 10 + R() * 25, 1.6 + R(), R() < 0.5 ? "#8a7a64" : "#6d6254", 4);
        for (let k = 0; k < 24; k++) this.add("debris", x + (R() - 0.5) * 40, y + (R() - 0.5) * 30, 20, (R() - 0.5) * 140, (R() - 0.5) * 80, 60 + R() * 90, 0.9, R() < 0.5 ? "#5a4636" : "#7d776c", 2);
        break;
      case "built":
        for (let k = 0; k < 18; k++) { const a = (k / 18) * Math.PI * 2; this.add("dust", x + Math.cos(a) * 40, y + Math.sin(a) * 26 + 12, 1, Math.cos(a) * 30, Math.sin(a) * 18, 6, 0.8, "#b39c78", 3); }
        for (let k = 0; k < 12; k++) this.add("glint", x + (R() - 0.5) * 60, y + (R() - 0.5) * 40, 20 + R() * 30, 0, 0, 10, 0.9, "#fff6c8", 1);
        break;
      case "trained":
        for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2; this.add("glint", x + Math.cos(a) * 10, y + Math.sin(a) * 5 + 6, 4, -Math.sin(a) * 20, Math.cos(a) * 10, 30, 0.7, this.game.players[e.owner].color, 1); }
        break;
      case "research":
        if (this.fx.ready("research")) { this.effect("research", x, y - 18, false); break; }
        for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; this.add("glint", x + Math.cos(a) * 30, y + Math.sin(a) * 18, 10, Math.cos(a) * 20, Math.sin(a) * 12, 40, 1.1, "#ffd76e", 1); }
        break;
      case "felled":
        for (let k = 0; k < 14; k++) this.add("leaf", x + (R() - 0.5) * 20, y - 6, 24 + R() * 14, (R() - 0.5) * 40, (R() - 0.5) * 10, -5, 1.4, R() < 0.5 ? "#4f9a3c" : "#2f7a4c", 1);
        break;
      case "chop":
        for (let k = 0; k < 3; k++) this.add("chip", x, y, 10, (R() - 0.5) * 50, (R() - 0.5) * 20, 40 + R() * 30, 0.5, "#c79a62", 1);
        break;
      case "deposit":
        if (e.owner === this.pid && !this.reveal) this.floaters.push({ x, y: y - 20, text: "+10", color: e.kind === "gold" ? "#ffd76e" : "#c9a06a", t0: this.wall });
        break;
      case "minegold":
        for (let k = 0; k < 3; k++) this.add("coin", x + (R() - 0.5) * 12, y + 14, 8, (R() - 0.5) * 20, 6, 40, 0.6, "#ffd76e", 1);
        break;
      case "launch":
        for (let k = 0; k < 4; k++) this.add("dust", x + (R() - 0.5) * 10, y + 6, 2, (R() - 0.5) * 20, 0, 8, 0.6, "#9b8a6e", 2);
        break;
      case "place":
        for (let k = 0; k < 12; k++) this.add("dust", x + (R() - 0.5) * 50, y + (R() - 0.5) * 30, 2, (R() - 0.5) * 20, (R() - 0.5) * 10, 8, 0.7, "#a48a66", 3);
        break;
      default:
        break;
    }
  }

  private effect(name: FxName, x: number, y: number, flip: boolean) {
    if (this.effects.length > 80) return;
    this.effects.push({ name, x, y, t0: this.wall, flip });
  }

  ping(wx: number, wy: number, color: string) {
    this.pings.push({ x: wx, y: wy, t0: this.wall, color });
  }

  private add(k: Particle["k"], x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, color: string, size: number) {
    if (this.particles.length > 900) return;
    this.particles.push({ k, x, y, z, vx, vy, vz, t0: this.wall, life, color, size });
  }

  // ---------- drawing ----------

  /** One sprite frame with its anchor at world (x, y). */
  private spr(s: Sheet, team: string, anim: string, dir: number, frame: number, x: number, y: number, layer: Layer = "all", ctx = this.b, reveal = 1) {
    const q = s.rects[(s.rows[anim] + (s.dirs === 1 ? 0 : dir)) * s.cols + frame];
    if (!q || !q.w) return;
    const ox = Math.round(x - this.cx - s.art.anchor[0] + q.dx), oy = Math.round(y - this.cy - s.art.anchor[1] + q.dy);
    if (ox > this.vw || oy > this.vh || ox + q.w < 0 || oy + q.h < 0) return;
    const img = sheetCanvas(s, team, layer);
    if (reveal >= 1) { ctx.drawImage(img, q.sx, q.sy, q.w, q.h, ox, oy, q.w, q.h); return; }
    const hh = Math.max(0, Math.round(q.h * reveal));
    if (hh > 0) ctx.drawImage(img, q.sx, q.sy + q.h - hh, q.w, hh, ox, oy + q.h - hh, q.w, hh);
  }

  private cx = 0; private cy = 0;

  draw(alpha: number, ov: Overlay, wallDt: number) {
    const g = this.game, b = this.b;
    this.wall += wallDt;
    // bake the pixelfx effects a little at a time (a few frames' worth of spare time after load)
    if (!this.fx.done) this.fx.work(4);
    this.now = g.time + alpha * DT;
    this.reveal = ov.reveal;
    this.cx = Math.round(this.camX); this.cy = Math.round(this.camY);
    const { vw, vh, cx, cy } = this;
    const me = g.players[this.pid];
    const vis = (i: number) => this.reveal || me.vis[i] === 1;
    const explored = (i: number) => this.reveal || me.explored[i] === 1;

    b.imageSmoothingEnabled = false;
    b.fillStyle = "#07060b";
    b.fillRect(0, 0, vw, vh);
    b.drawImage(this.ground, cx, cy, vw, vh, 0, 0, vw, vh);
    this.drawWaterSparkles();

    const t0 = Math.max(0, Math.floor(cy / TILE) - 1), t1 = Math.min(MAP - 1, Math.floor((cy + vh) / TILE) + 3);
    const s0 = Math.max(0, Math.floor(cx / TILE) - 2), s1 = Math.min(MAP - 1, Math.floor((cx + vw) / TILE) + 2);
    const A = this.assets;

    // stumps and rubble lie on the ground
    for (let y = t0; y <= t1; y++) {
      for (let x = s0; x <= s1; x++) {
        const i = idx(x, y);
        if (g.map.stump[i] && !g.map.wood[i] && explored(i)) this.spr(A.stumps[(x * 7 + y) % 2], "#888888", "still", 0, 0, (x + 0.5) * TILE, (y + 0.6) * TILE);
      }
    }
    for (const r of g.rubble) {
      if (!explored(idx(r.x + 1, r.y + 1))) continue;
      const age = g.time - r.t;
      b.globalAlpha = age > 35 ? Math.max(0, (40 - age) / 5) : 1;
      this.spr(A.sites[r.size], "#888888", "rubble", 0, 0, (r.x + r.size / 2) * TILE, (r.y + r.size / 2) * TILE);
      b.globalAlpha = 1;
    }

    // ---------- collect everything that stands up ----------
    type D = { y: number; x: number; f: (layer: Layer) => void; shadow: boolean };
    const list: D[] = [];
    for (let y = t0; y <= t1; y++) {
      for (let x = s0; x <= s1; x++) {
        const i = idx(x, y);
        const tr = g.map.tree[i];
        if (!tr || !g.map.wood[i]) continue;
        const v = (tr <= 2 ? 0 : 3) + Math.floor(hash3(x, y, 5, 1) * 3);
        const fx = (x + 0.5) * TILE + (hash3(x, y, 6, 1) - 0.5) * 6, fy = (y + 0.78) * TILE;
        list.push({ y: fy, x: fx, shadow: true, f: (layer) => this.spr(A.trees[v], "#888888", "still", 0, 0, fx, fy, layer) });
      }
    }
    for (const m of g.mines) {
      if (m.tx > s1 + 2 || m.tx + 3 < s0 - 2 || m.ty > t1 + 1 || m.ty + 3 < t0) continue;
      if (!explored(idx(m.tx + 1, m.ty + 1))) continue;
      const anim = m.inside > 0 ? "active" : "idle";
      list.push({ y: (m.ty + 3) * TILE - 1, x: m.cx * TILE, shadow: true, f: (layer) => this.spr(A.mine, "#888888", anim, 0, 0, m.cx * TILE, m.cy * TILE, layer) });
    }
    for (const bl of g.buildings) {
      if (bl.tx > s1 + 2 || bl.tx + bl.size < s0 - 2 || bl.ty > t1 + 2 || bl.ty + bl.size < t0) continue;
      if (!this.visible(bl)) continue;
      const team = g.players[bl.owner].color;
      list.push({ y: (bl.ty + bl.size) * TILE - 1, x: bl.cx * TILE, shadow: true, f: (layer) => this.drawBuilding(bl.kind, bl.size, bl.built, bl.progress, team, bl.cx * TILE, bl.cy * TILE, layer) });
    }
    if (!this.reveal) {
      for (const gh of me.ghosts.values()) {
        const live = g.get(gh.id);
        if (live && this.visible(live)) continue;
        const team = g.players[gh.owner].color;
        const cxw = (gh.tx + gh.size / 2) * TILE, cyw = (gh.ty + gh.size / 2) * TILE;
        list.push({ y: (gh.ty + gh.size) * TILE - 1, x: cxw, shadow: true, f: (layer) => this.drawBuilding(gh.kind, gh.size, gh.built, gh.progress, team, cxw, cyw, layer) });
      }
    }
    const tick = (s: Sheet, anim: string, since: number, hold?: number) => frameAt(s.anims[anim], Math.max(0, this.now - since), hold);
    for (const c of g.corpses) {
      if (!this.visible(c) && !(c.owner === this.pid)) continue;
      const [x, y] = [c.x * TILE, c.y * TILE + 7];
      if (x < cx - 40 || x > cx + vw + 40 || y < cy - 10 || y > cy + vh + 60) continue;
      const age = g.time - c.diedAt, s = A.units[c.kind];
      const fade = age > 7 ? Math.max(0, (10 - age) / 3) : 1;
      list.push({ y: y - 8, x, shadow: false, f: () => { b.globalAlpha = fade; this.spr(s, g.players[c.owner].color, "death", c.dir, frameAt(s.anims.death, age, 99), x, y); b.globalAlpha = 1; } });
    }
    for (const u of g.units) {
      if (u.hidden || !this.visible(u)) continue;
      const [x, y] = this.unitFeet(u, alpha);
      if (x < cx - 40 || x > cx + vw + 40 || y < cy - 10 || y > cy + vh + 60) continue;
      const s = A.units[u.kind];
      const anim = s.anims[u.anim] ? u.anim : "idle";
      const frame = tick(s, anim, u.animStart, 0);
      const team = g.players[u.owner].color;
      list.push({ y, x, shadow: false, f: () => this.spr(s, team, anim, u.dir, frame, x, y) });
    }
    list.sort((p, q) => p.y - q.y || p.x - q.x);

    // shadows of trees and buildings go into one layer, so overlapping shadows don't stack up
    const sc = this.sc;
    sc.clearRect(0, 0, vw, vh);
    for (const d of list) if (d.shadow) { this.b = sc; d.f("shadow"); this.b = b; }
    b.globalAlpha = 0.32;
    b.drawImage(this.shade, 0, 0);
    b.globalAlpha = 1;

    // selection rings and placement go under the sprites
    this.drawSelectionUnder(ov, alpha);

    for (const d of list) d.f("body");

    this.drawProjectiles(g.projectiles);
    this.ambient(alpha);
    this.drawFires();
    this.drawParticles(wallDt);
    this.drawEffects();
    if (ov.place) this.drawPlacement(ov.place);
    this.drawBars(ov, alpha);
    this.drawRally(ov);

    // fog of war, soft-edged by smoothing a one-pixel-per-tile mask
    if (!this.reveal) {
      const d = this.fogImg.data;
      for (let i = 0; i < MAP * MAP; i++) {
        d[i * 4] = FOG_DARK[0]; d[i * 4 + 1] = FOG_DARK[1]; d[i * 4 + 2] = FOG_DARK[2];
        d[i * 4 + 3] = vis(i) ? 0 : explored(i) ? 120 : 255;
      }
      this.fc.putImageData(this.fogImg, 0, 0);
      b.imageSmoothingEnabled = true;
      b.drawImage(this.fog, (cx - TILE / 2) / TILE, (cy - TILE / 2) / TILE, vw / TILE, vh / TILE, 0, 0, vw, vh);
      b.imageSmoothingEnabled = false;
      // the map's edge
      b.fillStyle = "#07060b";
      if (cx < 0) b.fillRect(0, 0, -cx, vh);
      if (cy < 0) b.fillRect(0, 0, vw, -cy);
      if (cx + vw > WORLD) b.fillRect(WORLD - cx, 0, cx + vw - WORLD, vh);
      if (cy + vh > WORLD) b.fillRect(0, WORLD - cy, vw, cy + vh - WORLD);
    }

    // up to the screen
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.bb, 0, 0, vw, vh, Math.round((cx - this.camX) * this.zoom), Math.round((cy - this.camY) * this.zoom), vw * this.zoom, vh * this.zoom);
    this.drawScreenOverlays(ov);
  }

  private drawBuilding(kind: BuildingKind, size: number, built: boolean, progress: number, team: string, x: number, y: number, layer: Layer) {
    const A = this.assets;
    if (built) { this.spr(A.buildings[kind], team, "still", 0, 0, x, y, layer); return; }
    if (progress < 0.25) { this.spr(A.sites[size], team, "site", 0, 0, x, y, layer); return; }
    this.spr(A.sites[size], team, "frame", 0, 0, x, y, layer);
    if (layer !== "shadow") this.spr(A.buildings[kind], team, "still", 0, 0, x, y, layer, this.b, Math.min(1, (progress - 0.25) / 0.75));
  }

  private drawWaterSparkles() {
    const b = this.b, { cx, cy, vw, vh } = this;
    const t = this.wall;
    b.fillStyle = "#cfe8f2";
    for (let k = 0; k < this.sparkles.length; k++) {
      const p = this.sparkles[k];
      const x = (p % WORLD) - cx, y = ((p / WORLD) | 0) - cy;
      if (x < 0 || y < 0 || x >= vw || y >= vh) continue;
      const ph = (t * 0.7 + hash3(k, 0, 0, 3) * 10) % 3;
      if (ph < 0.35) b.fillRect(x - 1, y, 3, 1);
      else if (ph < 0.6) b.fillRect(x, y, 1, 1);
    }
  }

  /** Smoke from chimneys and from damaged buildings, fire when badly hurt. */
  private ambient(alpha: number) {
    void alpha;
    const g = this.game, R = Math.random;
    for (const bl of g.buildings) {
      if (!this.visible(bl)) continue;
      const x = bl.cx * TILE, y = bl.cy * TILE;
      if (x < this.cx - 80 || x > this.cx + this.vw + 80 || y < this.cy - 40 || y > this.cy + this.vh + 120) continue;
      const frac = bl.hp / bl.maxHp;
      if (bl.built && (bl.kind === "townhall" || bl.kind === "forge" || bl.kind === "farm") && R() < 0.06) {
        const [ox, oy] = bl.kind === "townhall" ? [36, -88] : bl.kind === "forge" ? [26, -78] : [-20, -48];
        this.add("smoke", x + ox, y, -oy, (R() - 0.3) * 6, 0, 14, 2.6, R() < 0.5 ? "#c9c3bb" : "#a9a39d", 2);
      }
      if (frac < 0.6 && (bl.built || bl.progress > 0.3)) {
        const n = bl.size * (frac < 0.35 ? 2 : 1);
        for (let k = 0; k < n; k++) {
          const hx = x + (hash3(bl.id, k, 1, 2) - 0.5) * bl.size * 22, hz = 14 + hash3(bl.id, k, 2, 2) * bl.size * 10;
          if (R() < 0.08) this.add("smoke", hx, y + (hash3(bl.id, k, 3, 2) - 0.6) * bl.size * 10, hz, (R() - 0.3) * 6, 0, 16, 2.2, frac < 0.35 ? "#4a4440" : "#7d7670", 3);
          if (frac < 0.35 && R() < 0.3 && !this.fx.ready("fireS")) this.add("fire", hx + (R() - 0.5) * 6, y + (hash3(bl.id, k, 3, 2) - 0.6) * bl.size * 10, hz - 4, 0, 0, 18 + R() * 12, 0.45, R() < 0.5 ? "#ff9a2a" : "#ffd36a", 2);
        }
      }
    }
  }

  /** Flames on the roofs of badly damaged buildings: small under 55% health, big under 30%. */
  private drawFires() {
    if (!this.fx.ready("fireS") || !this.fx.ready("fireL")) return;
    const g = this.game, b = this.b;
    for (const bl of g.buildings) {
      const frac = bl.hp / bl.maxHp;
      if (frac >= 0.55 || !(bl.built || bl.progress > 0.3) || !this.visible(bl)) continue;
      const x = bl.cx * TILE, y = bl.cy * TILE;
      if (x < this.cx - 80 || x > this.cx + this.vw + 80 || y < this.cy - 40 || y > this.cy + this.vh + 120) continue;
      const big = frac < 0.3, n = big ? Math.min(3, bl.size) : 1;
      for (let k = 0; k < n; k++) {
        // the same spots the smoke rises from
        const hx = x + (hash3(bl.id, k, 1, 2) - 0.5) * bl.size * 22, hz = 14 + hash3(bl.id, k, 2, 2) * bl.size * 10;
        const hy = y + (hash3(bl.id, k, 3, 2) - 0.6) * bl.size * 10;
        this.fx.draw(b, big ? "fireL" : "fireS", this.wall + hash3(bl.id, k, 4, 2) * 3, hx - this.cx, hy - hz - this.cy, hash3(bl.id, k, 5, 2) < 0.5);
      }
    }
  }

  /** Explosions, impacts and sparks baked from pixelfx. */
  private drawEffects() {
    if (!this.effects.length) return;
    const b = this.b;
    this.effects = this.effects.filter((e) => this.fx.draw(b, e.name, this.wall - e.t0, e.x - this.cx, e.y - this.cy, e.flip));
  }

  private drawParticles(dt: number) {
    const b = this.b, { cx, cy } = this;
    const keep: Particle[] = [];
    for (const p of this.particles) {
      const age = this.wall - p.t0;
      if (age > p.life) continue;
      keep.push(p);
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const u = age / p.life;
      let size = p.size, a = 1;
      switch (p.k) {
        case "spark": case "debris": case "chip": case "coin":
          p.vz -= 220 * dt;
          if (p.z < 0) { p.z = 0; p.vz *= -0.3; p.vx *= 0.5; p.vy *= 0.5; }
          a = 1 - u * u;
          break;
        case "leaf":
          p.vx = Math.sin((this.wall + p.t0) * 6) * 20;
          if (p.z < 0) { p.z = 0; p.vz = 0; }
          a = 1 - u * u;
          break;
        case "dust": p.vx *= 0.96; p.vy *= 0.96; size = p.size + u * 4; a = 0.7 * (1 - u); break;
        case "smoke": size = p.size + u * 6; a = 0.55 * (1 - u); break;
        case "fire": size = p.size * (1 - u * 0.6); a = 1 - u; break;
        case "glint": a = u < 0.5 ? 1 : 2 * (1 - u); break;
        default: break;
      }
      b.globalAlpha = Math.max(0, Math.min(1, a));
      b.fillStyle = p.color;
      const s = Math.max(1, Math.round(size));
      b.fillRect(Math.round(p.x - cx - s / 2), Math.round(p.y - cy - p.z - s / 2), s, s);
      if (p.k === "glint" && u < 0.5) { b.fillRect(Math.round(p.x - cx - 2), Math.round(p.y - cy - p.z), 5, 1); b.fillRect(Math.round(p.x - cx), Math.round(p.y - cy - p.z - 2), 1, 5); }
    }
    b.globalAlpha = 1;
    this.particles = keep;
    // click pings
    this.pings = this.pings.filter((p) => this.wall - p.t0 < 0.5);
    for (const p of this.pings) {
      const u = (this.wall - p.t0) / 0.5;
      const r = 10 * (1 - u) + 3;
      b.globalAlpha = 1 - u;
      b.drawImage(this.ellipse(p.color, Math.round(r), Math.round(r * 0.55)), Math.round(p.x - cx - r), Math.round(p.y - cy - r * 0.55));
    }
    b.globalAlpha = 1;
  }

  private drawProjectiles(ps: Projectile[]) {
    const b = this.b, { cx, cy } = this;
    for (const p of ps) {
      const u = Math.min(1, Math.max(0, (this.now - p.t0) / p.dur));
      const at = (k: number) => {
        const x = (p.fx + (p.tx - p.fx) * k) * TILE, y = (p.fy + (p.ty - p.fy) * k) * TILE;
        const h = p.fz * (1 - k) + 6 * k + p.arc * 4 * k * (1 - k);
        return [x - cx, y - cy - h, y - cy] as const;
      };
      const [x, y, gy] = at(u);
      if (p.kind === "arrow") {
        const [x2, y2] = at(Math.max(0, u - 0.06));
        const dx = x - x2, dy = y - y2, l = Math.hypot(dx, dy) || 1;
        const ux = dx / l, uy = dy / l;
        b.fillStyle = "#3a2a1c";
        for (let k = 0; k < 7; k++) b.fillRect(Math.round(x - ux * k), Math.round(y - uy * k), 1, 1);
        b.fillStyle = "#f2efe6";
        b.fillRect(Math.round(x - ux * 7), Math.round(y - uy * 7), 1, 1);
        b.fillStyle = "#c9d0d8";
        b.fillRect(Math.round(x), Math.round(y), 1, 1);
      } else {
        b.globalAlpha = 0.35; b.fillStyle = "#000";
        b.fillRect(Math.round(x - 2), Math.round(gy), 5, 2);
        b.globalAlpha = 1;
        b.fillStyle = "#3d3832"; b.fillRect(Math.round(x - 2), Math.round(y - 2), 5, 5);
        b.fillStyle = "#7d776c"; b.fillRect(Math.round(x - 2), Math.round(y - 1), 4, 3);
        b.fillStyle = "#a9a296"; b.fillRect(Math.round(x - 1), Math.round(y - 1), 2, 1);
      }
    }
  }

  /** A one-pixel ring sprite (cached). */
  private ellipse(color: string, rx: number, ry: number): HTMLCanvasElement {
    const key = `${color}${rx}x${ry}`;
    const hit = this.ellipses.get(key);
    if (hit) return hit;
    const c = document.createElement("canvas");
    c.width = rx * 2 + 1; c.height = ry * 2 + 1;
    const x = c.getContext("2d")!;
    x.fillStyle = color;
    const n = Math.ceil((rx + ry) * 4);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      x.fillRect(Math.round(rx + Math.cos(a) * rx), Math.round(ry + Math.sin(a) * ry), 1, 1);
    }
    this.ellipses.set(key, c);
    return c;
  }

  private ringColor(e: Thing) {
    if (e instanceof Mine) return "#f2d36a";
    return e.owner === this.pid ? "#6cf06c" : "#ff5a4a";
  }

  private drawSelectionUnder(ov: Overlay, alpha: number) {
    const g = this.game, b = this.b, { cx, cy } = this;
    const ids = new Set(ov.selected);
    if (ov.hover) ids.add(ov.hover);
    for (const id of ids) {
      const e = g.get(id);
      if (!e || !this.visible(e)) continue;
      const sel = ov.selected.has(id);
      const col = sel ? this.ringColor(e) : "rgba(255,255,255,0.55)";
      if (e instanceof Unit) {
        if (e.hidden) continue;
        const [x, y] = this.unitFeet(e, alpha);
        const big = e.kind === "rider" || e.kind === "catapult";
        const rx = big ? 15 : 11, ry = big ? 7 : 5;
        b.drawImage(this.ellipse(col, rx, ry), Math.round(x - cx - rx), Math.round(y - cy - ry - 1));
      } else {
        const x0 = e.tx * TILE - cx + 1, y0 = e.ty * TILE - cy + 1, s = e.size * TILE - 3, L = 8;
        b.fillStyle = col;
        for (const [px, py, dx, dy] of [[x0, y0, 1, 1], [x0 + s, y0, -1, 1], [x0, y0 + s, 1, -1], [x0 + s, y0 + s, -1, -1]]) {
          b.fillRect(dx > 0 ? px : px - L + 1, py, L, 1);
          b.fillRect(px, dy > 0 ? py : py - L + 1, 1, L);
        }
      }
    }
  }

  private drawPlacement(pl: NonNullable<Overlay["place"]>) {
    const b = this.b, { cx, cy } = this;
    const s = BUILDINGS[pl.kind].size;
    for (let j = 0; j < s; j++) {
      for (let i = 0; i < s; i++) {
        b.fillStyle = pl.ok[j * s + i] && pl.whole ? "rgba(90,230,110,0.35)" : "rgba(240,70,60,0.45)";
        b.fillRect((pl.x + i) * TILE - cx, (pl.y + j) * TILE - cy, TILE - 1, TILE - 1);
      }
    }
    b.globalAlpha = 0.65;
    this.spr(this.assets.buildings[pl.kind], this.game.players[this.pid].color, "still", 0, 0, (pl.x + s / 2) * TILE, (pl.y + s / 2) * TILE, "body");
    b.globalAlpha = 1;
  }

  private bar(x: number, y: number, w: number, frac: number, color?: string) {
    const b = this.b;
    b.fillStyle = "#120d10";
    b.fillRect(Math.round(x - w / 2) - 1, Math.round(y) - 1, w + 2, 4);
    b.fillStyle = color ?? (frac > 0.6 ? "#5fd35a" : frac > 0.3 ? "#e3c33b" : "#e0482f");
    b.fillRect(Math.round(x - w / 2), Math.round(y), Math.max(1, Math.round(w * frac)), 2);
  }

  private drawBars(ov: Overlay, alpha: number) {
    const g = this.game, { cx, cy } = this;
    const show = (e: Unit | Building) => ov.selected.has(e.id) || ov.hover === e.id || (g.time - e.lastHitAt < 3 && e.hp < e.maxHp);
    for (const u of g.units) {
      if (u.hidden || !show(u) || !this.visible(u)) continue;
      const [x, y] = this.unitFeet(u, alpha);
      const tall = u.kind === "rider" ? 52 : u.kind === "catapult" ? 44 : 44;
      this.bar(x - cx, y - cy - tall, 18, u.hp / u.maxHp);
    }
    for (const bl of g.buildings) {
      if (!show(bl) || !this.visible(bl)) continue;
      const w = bl.size * 18;
      this.bar(bl.cx * TILE - cx, (bl.ty + bl.size) * TILE - cy + 2, w, bl.hp / bl.maxHp);
      if (!bl.built) this.bar(bl.cx * TILE - cx, (bl.ty + bl.size) * TILE - cy + 7, w, bl.progress, "#7fb4ff");
    }
  }

  private drawRally(ov: Overlay) {
    const g = this.game, b = this.b, { cx, cy } = this;
    for (const id of ov.selected) {
      const bl = g.get(id);
      if (!(bl instanceof Building) || bl.owner !== this.pid || !bl.rally) continue;
      const x0 = bl.cx * TILE - cx, y0 = bl.cy * TILE - cy, x1 = (bl.rally.x + 0.5) * TILE - cx, y1 = (bl.rally.y + 0.5) * TILE - cy;
      const n = Math.max(1, Math.floor(Math.hypot(x1 - x0, y1 - y0) / 6));
      b.fillStyle = "rgba(255,255,255,0.6)";
      for (let k = 1; k < n; k++) b.fillRect(Math.round(x0 + ((x1 - x0) * k) / n), Math.round(y0 + ((y1 - y0) * k) / n), 2, 2);
      b.fillStyle = "#5a3e22"; b.fillRect(Math.round(x1), Math.round(y1) - 14, 1, 15);
      b.fillStyle = g.players[this.pid].color; b.fillRect(Math.round(x1) + 1, Math.round(y1) - 14, 6, 4);
    }
  }

  private drawScreenOverlays(ov: Overlay) {
    const ctx = this.ctx;
    // floating numbers, in the interface font
    this.floaters = this.floaters.filter((f) => this.wall - f.t0 < 1.1);
    ctx.font = `${Math.round(11 * this.dpr)}px "Alegreya Sans", sans-serif`;
    ctx.textAlign = "center";
    for (const f of this.floaters) {
      const u = (this.wall - f.t0) / 1.1;
      const [sx, sy] = this.toScreen(f.x, f.y - u * 18);
      ctx.globalAlpha = 1 - u * u;
      ctx.fillStyle = "#000";
      ctx.fillText(f.text, sx * this.dpr + 1, sy * this.dpr + 1);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, sx * this.dpr, sy * this.dpr);
    }
    ctx.globalAlpha = 1;
    if (ov.box) {
      const [x0, y0, x1, y1] = ov.box.map((v) => v * this.dpr);
      ctx.strokeStyle = "#7dff86";
      ctx.lineWidth = Math.max(1, Math.round(this.dpr));
      ctx.strokeRect(Math.min(x0, x1) + 0.5, Math.min(y0, y1) + 0.5, Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.fillStyle = "rgba(125,255,134,0.08)";
      ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    }
  }

  // ---------- minimap ----------

  drawMinimap(mm: HTMLCanvasElement, reveal: boolean) {
    const g = this.game, me = g.players[this.pid];
    const ctx = mm.getContext("2d")!;
    const d = this.mmImg.data;
    for (let i = 0; i < MAP * MAP; i++) {
      const ex = reveal || me.explored[i], vi = reveal || me.vis[i];
      let [r, gg, bb] = ex ? minimapColors(g.map, i) : [8, 7, 12];
      if (ex && !vi) { r *= 0.55; gg *= 0.55; bb *= 0.6; }
      if (g.map.terrain[i] === T.Water && ex && ((i * 7) % 13 === 0)) { r += 8; gg += 10; bb += 14; }
      d[i * 4] = r; d[i * 4 + 1] = gg; d[i * 4 + 2] = bb; d[i * 4 + 3] = 255;
    }
    const put = (x: number, y: number, c: [number, number, number]) => {
      if (x < 0 || y < 0 || x >= MAP || y >= MAP) return;
      const i = (y * MAP + x) * 4;
      d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2];
    };
    const rgb = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
    for (const m of g.mines) if (reveal || me.explored[idx(m.tx + 1, m.ty + 1)]) for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) put(m.tx + x, m.ty + y, [242, 196, 70]);
    if (!reveal) for (const gh of me.ghosts.values()) { const c = rgb(g.players[gh.owner].color); for (let y = 0; y < gh.size; y++) for (let x = 0; x < gh.size; x++) put(gh.tx + x, gh.ty + y, [c[0] * 0.7, c[1] * 0.7, c[2] * 0.7]); }
    for (const bl of g.buildings) {
      if (!reveal && !g.sees(this.pid, bl)) continue;
      const c = rgb(g.players[bl.owner].color);
      for (let y = 0; y < bl.size; y++) for (let x = 0; x < bl.size; x++) put(bl.tx + x, bl.ty + y, c);
    }
    for (const u of g.units) {
      if (u.hidden || (!reveal && !g.sees(this.pid, u))) continue;
      const c = rgb(g.players[u.owner].color);
      put(u.tx, u.ty, [Math.min(255, c[0] + 60), Math.min(255, c[1] + 60), Math.min(255, c[2] + 60)]);
    }
    this.mmTerrain.getContext("2d")!.putImageData(this.mmImg, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.mmTerrain, 0, 0, mm.width, mm.height);
    // the camera's view
    const k = mm.width / WORLD;
    ctx.strokeStyle = "#f4ecd8";
    ctx.lineWidth = Math.max(1, Math.round(mm.width / 160));
    ctx.strokeRect(Math.round(this.camX * k) + 0.5, Math.round(this.camY * k) + 0.5, Math.round(this.vw * k), Math.round(this.vh * k));
  }
}
