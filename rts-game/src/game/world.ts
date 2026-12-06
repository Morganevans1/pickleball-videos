// The game simulation: entities, players, orders, combat, economy and fog of war.
// It runs at a fixed 20 ticks a second and knows nothing about drawing or input.

import {
  BUILDINGS, BuildingKind, BuildingStats, Cost, DT, ECON, Kind, MAP, TPS, UNITS, UPGRADES, UnitKind, UnitStats, UpgradeKind,
  armorBonus, damageBonus,
} from "./data";
import { DX, DY, GameMap, N, T, idx, inMap, makeMap } from "./map";
import { Goal, findPath, inGoal, nearestTile, pointGoal, rectGoal } from "./path";
import { rng } from "../art/math";

export type Res = "gold" | "wood";

export type Order =
  | { t: "move"; x: number; y: number }
  | { t: "amove"; x: number; y: number }
  | { t: "attack"; id: number; auto?: boolean }
  | { t: "patrol"; ax: number; ay: number; bx: number; by: number; leg: number }
  | { t: "hold" }
  | { t: "gather"; res: "gold"; mine: number }
  | { t: "gather"; res: "wood"; tree: number }
  | { t: "return" }
  | { t: "build"; kind: BuildingKind; x: number; y: number; site?: number; paid?: boolean }
  | { t: "repair"; id: number };

export interface Player {
  id: number; name: string; color: string; ai: boolean;
  gold: number; wood: number; food: number; foodCap: number;
  ups: Set<UpgradeKind>;
  vis: Uint8Array; explored: Uint8Array;
  ghosts: Map<number, Ghost>;
  defeated: boolean;
  alertAt: number;
  stats: { trained: number; lost: number; kills: number; built: number; razed: number; buildingsLost: number; gold: number; wood: number };
  gatherBonus: number;
}
export interface Ghost { id: number; kind: BuildingKind; owner: number; tx: number; ty: number; size: number; built: boolean; progress: number; hpFrac: number }

export interface Projectile {
  kind: "arrow" | "stone"; owner: number; attacker: number; attackerKind: UnitKind | "tower";
  fx: number; fy: number; fz: number; tx: number; ty: number; target: number;
  t0: number; dur: number; damage: number; splash: number; vsB: number; arc: number;
}

export type GEvent =
  | { t: "alert"; owner: number; text: string; x?: number; y?: number; urgent?: boolean }
  | { t: "fx"; fx: "hit" | "swing" | "shoot" | "launch" | "impact" | "death" | "collapse" | "built" | "trained" | "felled" | "deposit" | "research" | "chop" | "hammer" | "minegold" | "place"; x: number; y: number; owner: number; kind?: string };

let NEXT_ID = 1;

export class Ent {
  id = NEXT_ID++;
  dead = false; diedAt = 0;
  hp: number; lastHitAt = -99; lastAttacker = 0;
  constructor(public kind: Kind, public owner: number, public maxHp: number) { this.hp = maxHp; }
}

export interface Step { fx: number; fy: number; t: number; len: number }

export class Unit extends Ent {
  declare kind: UnitKind;
  stats: UnitStats;
  x: number; y: number; // centre, in tiles
  px: number; py: number; // position at the start of this tick, for smooth drawing
  dir = 4;
  order: Order | null = null;
  queue: Order[] = [];
  phase = ""; timer = 0;
  path: number[] = []; pathKey = ""; repathAt = 0; waitTicks = 0; fails = 0; avoid = false;
  step: Step | null = null;
  cooldown = 0; pending: { at: number; target: number } | null = null; attackUntil = 0;
  anim = "idle"; animStart = 0; working: "" | "chop" | "build" = "";
  cargo: { res: Res; amount: number } | null = null;
  hidden = false; insideMine = 0;
  home: [number, number] | null = null;
  lastRes: { res: "gold"; mine: number } | { res: "wood"; tree: number } | null = null;
  engaged = 0; // current target picked by attack-move, patrol, hold or idle aggression
  scanAt = 0;
  constructor(kind: UnitKind, owner: number, public tx: number, public ty: number) {
    super(kind, owner, UNITS[kind].hp);
    this.stats = UNITS[kind];
    this.x = tx + 0.5; this.y = ty + 0.5;
    this.px = this.x; this.py = this.y;
  }
  /** Workers busy gathering walk through each other and don't block anyone. */
  get soft(): boolean {
    return this.kind === "worker" && !!this.order && (this.order.t === "gather" || this.order.t === "return");
  }
}

export interface QueueItem { type: "unit" | "research"; kind: UnitKind | UpgradeKind; progress: number; cost: Cost }

export class Building extends Ent {
  declare kind: BuildingKind;
  stats: BuildingStats; size: number;
  built = false; progress = 0; buildersTick = -1; builders = 0;
  queue: QueueItem[] = [];
  rally: { x: number; y: number; mine?: number; tree?: number } | null = null;
  cooldown = 0; stalled = false;
  constructor(kind: BuildingKind, owner: number, public tx: number, public ty: number) {
    super(kind, owner, BUILDINGS[kind].hp);
    this.stats = BUILDINGS[kind];
    this.size = this.stats.size;
  }
  get cx() { return this.tx + this.size / 2; }
  get cy() { return this.ty + this.size / 2; }
}

export class Mine extends Ent {
  declare kind: "mine";
  size = 3; inside = 0;
  constructor(public tx: number, public ty: number, public gold: number) { super("mine", -1, 1); }
  get cx() { return this.tx + 1.5; }
  get cy() { return this.ty + 1.5; }
}

export type Thing = Unit | Building | Mine;
export const isUnit = (e: Ent | undefined | null): e is Unit => !!e && e instanceof Unit;
export const isBuilding = (e: Ent | undefined | null): e is Building => !!e && e instanceof Building;
export const isMine = (e: Ent | undefined | null): e is Mine => !!e && e instanceof Mine;

const dirOf = (dx: number, dy: number) => ((Math.round(Math.atan2(dy, dx) / (Math.PI / 8)) % 16) + 16) % 16;
const HIT_DELAY: Record<UnitKind, number> = { worker: 0.33, swordsman: 0.3, archer: 0.5, rider: 0.3, catapult: 0.25 };
const ATTACK_ANIM: Record<UnitKind, number> = { worker: 0.66, swordsman: 0.6, archer: 0.8, rider: 0.6, catapult: 0.83 };

export interface GameOptions { seed?: number; names?: string[]; colors?: string[]; ai?: boolean[] }

export class Game {
  map: GameMap;
  players: Player[] = [];
  ents = new Map<number, Thing>();
  units: Unit[] = [];
  buildings: Building[] = [];
  mines: Mine[] = [];
  projectiles: Projectile[] = [];
  events: GEvent[] = [];
  corpses: Unit[] = [];
  rubble: { x: number; y: number; size: number; t: number }[] = [];
  time = 0; tick = 0;
  rand: () => number;
  over: { winner: number; time: number } | null = null;
  private pathBudget = 0;
  private listsDirty = true;

  constructor(opts: GameOptions = {}) {
    this.rand = rng(opts.seed ?? 12345);
    this.map = makeMap();
    const names = opts.names ?? ["You", "Red Barony"];
    const colors = opts.colors ?? ["#2f6fe0", "#d0352b"];
    for (let p = 0; p < 2; p++) {
      this.players.push({
        id: p, name: names[p], color: colors[p], ai: opts.ai?.[p] ?? p === 1,
        gold: ECON.startGold, wood: ECON.startWood, food: 0, foodCap: 0, ups: new Set(),
        vis: new Uint8Array(N), explored: new Uint8Array(N), ghosts: new Map(), defeated: false, alertAt: -99,
        stats: { trained: 0, lost: 0, kills: 0, built: 0, razed: 0, buildingsLost: 0, gold: 0, wood: 0 },
        gatherBonus: 1,
      });
    }
    for (const mn of this.map.mines) this.addMine(new Mine(mn.x, mn.y, mn.gold));
    this.map.starts.forEach((s, p) => {
      const hall = this.placeBuilding("townhall", p, s.hall[0], s.hall[1]);
      hall.built = true; hall.progress = 1; hall.hp = hall.maxHp;
      const farm = this.placeBuilding("farm", p, s.farm[0], s.farm[1]);
      farm.built = true; farm.progress = 1; farm.hp = farm.maxHp;
      for (const [x, y] of s.workers) this.spawnUnit("worker", p, x, y);
    });
    this.map.updateRegions();
    this.refreshLists();
    for (const p of this.players) this.computeVision(p);
  }

  // ---------- entity management ----------

  private addMine(m: Mine) {
    this.ents.set(m.id, m);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) this.map.block[idx(m.tx + x, m.ty + y)] = m.id;
    this.map.regionsDirty = true;
    this.listsDirty = true;
  }

  placeBuilding(kind: BuildingKind, owner: number, tx: number, ty: number): Building {
    const b = new Building(kind, owner, tx, ty);
    b.hp = Math.max(1, Math.round(b.maxHp * 0.1));
    this.ents.set(b.id, b);
    for (let y = 0; y < b.size; y++) for (let x = 0; x < b.size; x++) this.map.block[idx(tx + x, ty + y)] = b.id;
    this.map.regionsDirty = true;
    this.listsDirty = true;
    return b;
  }

  spawnUnit(kind: UnitKind, owner: number, tx: number, ty: number): Unit {
    const u = new Unit(kind, owner, tx, ty);
    u.dir = owner === 0 ? 14 : 6;
    this.ents.set(u.id, u);
    this.map.occ[idx(tx, ty)] = u.id;
    this.listsDirty = true;
    return u;
  }

  refreshLists() {
    if (!this.listsDirty) return;
    this.listsDirty = false;
    this.units = []; this.buildings = []; this.mines = [];
    for (const e of this.ents.values()) {
      if (e.dead) continue;
      if (e instanceof Unit) this.units.push(e);
      else if (e instanceof Building) this.buildings.push(e);
      else this.mines.push(e);
    }
  }

  get(id: number): Thing | undefined {
    const e = this.ents.get(id);
    return e && !e.dead ? e : undefined;
  }

  /** The entity drawn at a tile, if any (units first). */
  at(x: number, y: number): Thing | undefined {
    if (!inMap(x, y)) return undefined;
    const i = idx(x, y);
    return this.get(this.map.occ[i]) ?? this.get(this.map.block[i]);
  }

  // ---------- the main loop ----------

  step() {
    if (this.over) return;
    this.time += DT;
    this.tick++;
    this.pathBudget = 14;
    this.map.updateRegions();
    this.refreshLists();
    for (const u of this.units) { u.px = u.x; u.py = u.y; }
    for (const u of this.units) this.updateUnit(u);
    for (const b of this.buildings) this.updateBuilding(b);
    this.updateProjectiles();
    this.refreshLists();
    this.updateFood();
    if (this.tick % 4 === 0) for (const p of this.players) this.computeVision(p);
    this.corpses = this.corpses.filter((c) => this.time - c.diedAt < 10);
    this.rubble = this.rubble.filter((r) => this.time - r.t < 40);
    if (this.tick % TPS === 0) this.checkVictory();
  }

  private updateFood() {
    for (const p of this.players) { p.food = 0; p.foodCap = 0; }
    for (const u of this.units) this.players[u.owner].food += u.stats.food;
    for (const b of this.buildings) {
      const p = this.players[b.owner];
      if (b.built && b.stats.food) p.foodCap += b.stats.food;
      const it = b.queue[0];
      if (it && it.type === "unit" && it.progress > 0) p.food += UNITS[it.kind as UnitKind].food;
    }
    for (const p of this.players) p.foodCap = Math.min(ECON.foodCap, p.foodCap);
  }

  private checkVictory() {
    for (const p of this.players) {
      if (p.defeated) continue;
      if (!this.buildings.some((b) => b.owner === p.id)) {
        p.defeated = true;
        this.events.push({ t: "alert", owner: p.id, text: `${p.name} ${p.id === 0 ? "have" : "has"} been defeated.`, urgent: true });
      }
    }
    const alive = this.players.filter((p) => !p.defeated);
    if (alive.length <= 1) this.over = { winner: alive[0]?.id ?? -1, time: this.time };
  }

  alert(owner: number, text: string, x?: number, y?: number, urgent = false) {
    this.events.push({ t: "alert", owner, text, x, y, urgent });
  }
  fx(fx: Extract<GEvent, { t: "fx" }>["fx"], x: number, y: number, owner: number, kind?: string) {
    this.events.push({ t: "fx", fx, x, y, owner, kind });
  }

  // ---------- visibility ----------

  private static discs: number[][][] = [];
  private static disc(r: number): number[][] {
    if (!Game.discs[r]) {
      const out: number[][] = [];
      for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + r * 0.8) out.push([x, y]);
      Game.discs[r] = out;
    }
    return Game.discs[r];
  }

  computeVision(p: Player) {
    const vis = p.vis;
    vis.fill(0);
    const stamp = (cx: number, cy: number, r: number) => {
      for (const [dx, dy] of Game.disc(r)) {
        const x = cx + dx, y = cy + dy;
        if (inMap(x, y)) vis[idx(x, y)] = 1;
      }
    };
    for (const u of this.units) if (u.owner === p.id && !u.hidden) stamp(u.tx, u.ty, u.stats.sight);
    for (const b of this.buildings) {
      if (b.owner !== p.id) continue;
      const r = b.built ? b.stats.sight : 2;
      stamp(Math.floor(b.cx), Math.floor(b.cy), r + Math.floor(b.size / 2));
    }
    for (let i = 0; i < N; i++) if (vis[i]) p.explored[i] = 1;
    // remember enemy buildings last seen; forget them once their ground is seen empty
    for (const b of this.buildings) {
      if (b.owner === p.id) continue;
      if (this.rectVisible(p, b.tx, b.ty, b.size)) {
        p.ghosts.set(b.id, { id: b.id, kind: b.kind, owner: b.owner, tx: b.tx, ty: b.ty, size: b.size, built: b.built, progress: b.progress, hpFrac: b.hp / b.maxHp });
      }
    }
    for (const [id, gh] of p.ghosts) {
      const live = this.get(id);
      if (!live && this.rectVisible(p, gh.tx, gh.ty, gh.size)) p.ghosts.delete(id);
    }
  }

  rectVisible(p: Player, tx: number, ty: number, size: number): boolean {
    for (let y = ty; y < ty + size; y++) for (let x = tx; x < tx + size; x++) if (inMap(x, y) && p.vis[idx(x, y)]) return true;
    return false;
  }

  /** Can player p see this entity right now? */
  sees(pid: number, e: Thing): boolean {
    if (e.owner === pid) return true;
    const p = this.players[pid];
    if (e instanceof Unit) return !e.hidden && p.vis[idx(e.tx, e.ty)] === 1;
    return this.rectVisible(p, e.tx, e.ty, e.size);
  }

  // ---------- helpers ----------

  canAfford(pid: number, c: Cost): boolean {
    const p = this.players[pid];
    return p.gold >= c.gold && p.wood >= c.wood;
  }
  private pay(pid: number, c: Cost) { const p = this.players[pid]; p.gold -= c.gold; p.wood -= c.wood; }
  private refund(pid: number, c: Cost, k = 1) {
    const p = this.players[pid];
    p.gold += Math.floor(c.gold * k); p.wood += Math.floor(c.wood * k);
  }

  hasBuilt(pid: number, kind: BuildingKind): boolean {
    return this.buildings.some((b) => b.owner === pid && b.kind === kind && b.built);
  }
  /** Why a unit, building or upgrade can't be made yet, or null if it can. */
  lacks(pid: number, kind: UnitKind | BuildingKind | UpgradeKind): string | null {
    let req: BuildingKind | undefined;
    if (kind in UNITS) req = UNITS[kind as UnitKind].requires;
    else if (kind in BUILDINGS) req = BUILDINGS[kind as BuildingKind].requires;
    if (req && !this.hasBuilt(pid, req)) return `Needs a ${BUILDINGS[req].name}`;
    return null;
  }

  unitGoal(u: Unit, e: Thing): Goal {
    const ranged = u.stats.range > 1.5;
    if (e instanceof Unit) return { x0: e.tx, y0: e.ty, x1: e.tx, y1: e.ty, range: ranged ? u.stats.range : 1, melee: !ranged };
    return rectGoal(e.tx, e.ty, e.size, ranged ? u.stats.range : 1, !ranged);
  }

  private dist(u: Unit, e: Thing): number {
    if (e instanceof Unit) return Math.hypot(e.x - u.x, e.y - u.y);
    const dx = Math.max(e.tx - u.x, 0, u.x - (e.tx + e.size)), dy = Math.max(e.ty - u.y, 0, u.y - (e.ty + e.size));
    return Math.hypot(dx, dy);
  }

  private standing = (i: number) => {
    const o = this.map.occ[i];
    if (!o) return false;
    const v = this.ents.get(o) as Unit | undefined;
    return !!v && !v.step && !v.path.length;
  };

  /** Free ground tiles around a rectangle, nearest first to (px, py). */
  ringTiles(tx: number, ty: number, size: number, px: number, py: number, maxRing = 3): number[] {
    const out: [number, number][] = [];
    for (let r = 1; r <= maxRing && !out.length; r++) {
      for (let y = ty - r; y < ty + size + r; y++) {
        for (let x = tx - r; x < tx + size + r; x++) {
          if (x > tx - r && x < tx + size + r - 1 && y > ty - r && y < ty + size + r - 1) continue;
          if (!inMap(x, y)) continue;
          const i = idx(x, y);
          if (this.map.passable(i) && !this.map.occ[i]) out.push([i, Math.hypot(x + 0.5 - px, y + 0.5 - py)]);
        }
      }
    }
    return out.sort((a, b) => a[1] - b[1]).map((o) => o[0]);
  }

  // ---------- commands (the only way players and the AI change the game) ----------

  private own(pid: number, ids: number[]): Unit[] {
    const out: Unit[] = [];
    for (const id of ids) { const e = this.get(id); if (e instanceof Unit && e.owner === pid) out.push(e); }
    return out;
  }

  private give(u: Unit, o: Order, queue: boolean) {
    if (queue && (u.order || u.queue.length)) { u.queue.push(o); return; }
    this.clearQueue(u);
    this.setOrder(u, o);
  }
  private clearQueue(u: Unit) {
    for (const q of u.queue) this.dropped(u, q);
    u.queue = [];
  }
  /** A build order that never started gives its money back. */
  private dropped(u: Unit, o: Order | null) {
    if (o && o.t === "build" && o.paid && !o.site) { o.paid = false; this.refund(u.owner, BUILDINGS[o.kind].cost); }
  }
  private setOrder(u: Unit, o: Order | null) {
    if (u.hidden) {
      // a worker inside a mine finishes its trip first
      if (o) { this.clearQueue(u); u.queue = [o]; }
      return;
    }
    if (u.order !== o) this.dropped(u, u.order);
    u.order = o; u.phase = ""; u.timer = 0; u.path = []; u.pathKey = ""; u.fails = 0; u.avoid = false;
    u.engaged = 0; u.home = null; u.working = "";
    const i = idx(u.tx, u.ty);
    if (!u.soft && !u.step && !this.map.occ[i]) this.map.occ[i] = u.id;
    if (u.soft && this.map.occ[i] === u.id) this.map.occ[i] = 0;
  }

  /** Destination tiles for a group, keeping its shape. */
  private formation(us: Unit[], x: number, y: number): [number, number][] {
    const cx = us.reduce((s, u) => s + u.tx, 0) / us.length, cy = us.reduce((s, u) => s + u.ty, 0) / us.length;
    const spread = Math.max(...us.map((u) => Math.hypot(u.tx - cx, u.ty - cy)));
    const shrink = spread > 3 ? 3 / spread : 1;
    const taken = new Set<number>();
    const target = this.map.passableXY(x, y) ? idx(x, y) : nearestTile(this.map, x, y, (i) => this.map.passable(i), () => true);
    const region = target >= 0 ? this.map.region[target] : 0;
    return us.map((u) => {
      const wx = Math.round(x + (us.length > 1 ? (u.tx - cx) * shrink : 0));
      const wy = Math.round(y + (us.length > 1 ? (u.ty - cy) * shrink : 0));
      const sx = Math.max(0, Math.min(MAP - 1, wx)), sy = Math.max(0, Math.min(MAP - 1, wy));
      const ok = (i: number) => this.map.passable(i) && !taken.has(i) && (!region || this.map.region[i] === region) && (!this.standing(i) || this.map.occ[i] === u.id);
      const t = nearestTile(this.map, sx, sy, ok, () => true, 400);
      const i = t >= 0 ? t : idx(x, y);
      taken.add(i);
      return [i % MAP, (i / MAP) | 0];
    });
  }

  cmdMove(pid: number, ids: number[], x: number, y: number, queue = false, attack = false) {
    const us = this.own(pid, ids);
    if (!us.length) return;
    const slots = this.formation(us, x, y);
    us.forEach((u, k) => this.give(u, attack ? { t: "amove", x: slots[k][0], y: slots[k][1] } : { t: "move", x: slots[k][0], y: slots[k][1] }, queue));
  }

  cmdAttack(pid: number, ids: number[], target: number, queue = false) {
    const t = this.get(target);
    if (!t || t instanceof Mine) return;
    for (const u of this.own(pid, ids)) if (u.id !== target) this.give(u, { t: "attack", id: target }, queue);
  }

  cmdPatrol(pid: number, ids: number[], x: number, y: number, queue = false) {
    for (const u of this.own(pid, ids)) this.give(u, { t: "patrol", ax: u.tx, ay: u.ty, bx: x, by: y, leg: 1 }, queue);
  }

  cmdStop(pid: number, ids: number[]) { for (const u of this.own(pid, ids)) { this.clearQueue(u); this.setOrder(u, null); } }
  cmdHold(pid: number, ids: number[]) { for (const u of this.own(pid, ids)) { this.clearQueue(u); this.setOrder(u, { t: "hold" }); } }

  cmdGatherMine(pid: number, ids: number[], mine: number, queue = false) {
    if (!(this.get(mine) instanceof Mine)) return;
    for (const u of this.own(pid, ids)) if (u.kind === "worker") this.give(u, { t: "gather", res: "gold", mine }, queue);
  }
  cmdGatherTree(pid: number, ids: number[], tree: number, queue = false) {
    if (!this.map.wood[tree]) return;
    for (const u of this.own(pid, ids)) if (u.kind === "worker") this.give(u, { t: "gather", res: "wood", tree }, queue);
  }
  cmdReturn(pid: number, ids: number[]) {
    for (const u of this.own(pid, ids)) if (u.kind === "worker" && u.cargo) this.give(u, { t: "return" }, false);
  }
  cmdRepair(pid: number, ids: number[], target: number, queue = false) {
    const b = this.get(target);
    if (!(b instanceof Building) || b.owner !== pid) return;
    for (const u of this.own(pid, ids)) if (u.kind === "worker") this.give(u, { t: "repair", id: target }, queue);
  }

  /** Right-click: do the obvious thing for each unit. */
  cmdSmart(pid: number, ids: number[], x: number, y: number, target: Thing | undefined, queue = false) {
    const us = this.own(pid, ids);
    if (!us.length) return;
    const tree = inMap(x, y) && this.map.wood[idx(x, y)] > 0 && this.players[pid].explored[idx(x, y)] ? idx(x, y) : -1;
    const movers: number[] = [];
    for (const u of us) {
      if (target && target.owner !== pid && target.owner !== -1) { this.give(u, { t: "attack", id: target.id }, queue); continue; }
      if (u.kind === "worker") {
        if (target instanceof Mine) { this.give(u, { t: "gather", res: "gold", mine: target.id }, queue); continue; }
        if (tree >= 0) { this.give(u, { t: "gather", res: "wood", tree }, queue); continue; }
        if (target instanceof Building && target.owner === pid) {
          if (u.cargo && target.built && target.stats.dropoff?.includes(u.cargo.res)) { this.give(u, { t: "return" }, queue); continue; }
          if (!target.built || target.hp < target.maxHp) { this.give(u, { t: "repair", id: target.id }, queue); continue; }
        }
      }
      movers.push(u.id);
    }
    if (movers.length) this.cmdMove(pid, movers, x, y, queue);
  }

  cmdBuild(pid: number, worker: number, kind: BuildingKind, x: number, y: number, queue = false): boolean {
    const u = this.get(worker);
    if (!(u instanceof Unit) || u.owner !== pid || u.kind !== "worker") return false;
    const why = this.lacks(pid, kind) ?? this.placeProblem(pid, kind, x, y, u.id);
    if (why) { this.alert(pid, why); return false; }
    if (!this.canAfford(pid, BUILDINGS[kind].cost)) { this.alert(pid, this.shortOf(pid, BUILDINGS[kind].cost)); return false; }
    this.pay(pid, BUILDINGS[kind].cost);
    this.give(u, { t: "build", kind, x, y, paid: true }, queue);
    return true;
  }

  shortOf(pid: number, c: Cost): string {
    const p = this.players[pid];
    if (p.gold < c.gold) return "Not enough gold";
    if (p.wood < c.wood) return "Not enough lumber";
    return "";
  }

  /** Why a building can't go at (x, y), or null if it can. */
  placeProblem(pid: number, kind: BuildingKind, x: number, y: number, builder = 0, now = false): string | null {
    const s = BUILDINGS[kind].size;
    const p = this.players[pid];
    for (let j = y; j < y + s; j++) {
      for (let i = x; i < x + s; i++) {
        if (!inMap(i, j)) return "Can't build there";
        const k = idx(i, j);
        if (!p.explored[k]) return "Can't build in unexplored land";
        if (!this.map.buildable(k)) return "Can't build there";
        const o = this.map.occ[k];
        if (o && o !== builder) {
          const v = this.get(o);
          if (v && v.owner !== pid && (now || this.sees(pid, v))) return "Something is in the way";
        }
      }
    }
    if (kind === "townhall") {
      for (const m of this.mines) {
        const dx = Math.max(m.tx - (x + s), 0, x - (m.tx + 3)), dy = Math.max(m.ty - (y + s), 0, y - (m.ty + 3));
        if (Math.max(dx, dy) < 3) return "Too close to a gold mine";
      }
    }
    return null;
  }

  cmdTrain(pid: number, building: number, kind: UnitKind): boolean {
    const b = this.get(building);
    if (!(b instanceof Building) || b.owner !== pid || !b.built || !b.stats.trains?.includes(kind)) return false;
    const why = this.lacks(pid, kind);
    if (why) { this.alert(pid, why); return false; }
    if (b.queue.length >= 5) { this.alert(pid, "The queue is full"); return false; }
    const c = UNITS[kind].cost;
    if (!this.canAfford(pid, c)) { this.alert(pid, this.shortOf(pid, c)); return false; }
    this.pay(pid, c);
    b.queue.push({ type: "unit", kind, progress: 0, cost: c });
    return true;
  }

  cmdResearch(pid: number, building: number, up: UpgradeKind): boolean {
    const b = this.get(building);
    if (!(b instanceof Building) || b.owner !== pid || !b.built || !b.stats.researches?.includes(up)) return false;
    if (this.players[pid].ups.has(up) || this.researching(pid, up)) return false;
    if (b.queue.length) { this.alert(pid, "Busy with another task"); return false; }
    const c = UPGRADES[up].cost;
    if (!this.canAfford(pid, c)) { this.alert(pid, this.shortOf(pid, c)); return false; }
    this.pay(pid, c);
    b.queue.push({ type: "research", kind: up, progress: 0, cost: c });
    return true;
  }
  researching(pid: number, up: UpgradeKind): boolean {
    return this.buildings.some((b) => b.owner === pid && b.queue.some((q) => q.type === "research" && q.kind === up));
  }

  cmdCancel(pid: number, building: number, index: number) {
    const b = this.get(building);
    if (!(b instanceof Building) || b.owner !== pid) return;
    if (!b.built) {
      this.refund(pid, b.stats.cost, ECON.refund);
      this.destroyBuilding(b, false);
      return;
    }
    const it = b.queue[index];
    if (!it) return;
    b.queue.splice(index, 1);
    this.refund(pid, it.cost);
  }

  cmdRally(pid: number, ids: number[], x: number, y: number) {
    const i = inMap(x, y) ? idx(x, y) : -1;
    const t = i >= 0 ? this.get(this.map.block[i]) : undefined;
    for (const id of ids) {
      const b = this.get(id);
      if (!(b instanceof Building) || b.owner !== pid || !b.stats.trains) continue;
      b.rally = { x, y };
      if (t instanceof Mine) b.rally.mine = t.id;
      else if (i >= 0 && this.map.wood[i]) b.rally.tree = i;
    }
  }

  // ---------- units ----------

  private updateUnit(u: Unit) {
    if (u.dead) return;
    if (u.cooldown > 0) u.cooldown -= DT;
    if (u.pending && this.time >= u.pending.at) this.resolveHit(u);
    this.advanceStep(u);
    if (u.hidden) { this.inMine(u); return; }
    const o = u.order;
    if (!o) this.idle(u);
    else {
      switch (o.t) {
        case "move": this.doMove(u, o); break;
        case "amove": this.doAttackMove(u, o.x, o.y, () => this.finish(u)); break;
        case "attack": this.doAttack(u, o); break;
        case "patrol": this.doPatrol(u, o); break;
        case "hold": this.doHold(u); break;
        case "gather": this.doGather(u, o); break;
        case "return": this.doReturn(u); break;
        case "build": this.doBuild(u, o); break;
        case "repair": this.doRepair(u, o); break;
      }
    }
    this.pickAnim(u);
  }

  private finish(u: Unit) {
    const next = u.queue.shift() ?? null;
    this.setOrder(u, next);
  }

  private advanceStep(u: Unit) {
    const s = u.step;
    if (!s) return;
    const slow = this.map.terrain[idx(u.tx, u.ty)] === T.Shallow ? 0.6 : 1;
    s.t += (u.stats.speed * slow * DT) / s.len;
    if (s.t >= 1) {
      u.x = u.tx + 0.5; u.y = u.ty + 0.5;
      u.step = null;
    } else {
      u.x = s.fx + (u.tx + 0.5 - s.fx) * s.t;
      u.y = s.fy + (u.ty + 0.5 - s.fy) * s.t;
    }
  }

  /** Walk toward a goal. "arrived" once standing in it; "failed" when it can't be reached. */
  private moveTo(u: Unit, goal: Goal, key: string, partial = false): "arrived" | "moving" | "failed" {
    if (u.step) return "moving";
    if (inGoal(u.tx, u.ty, goal)) { u.path = []; u.avoid = false; return "arrived"; }
    if (u.pathKey !== key || !u.path.length) {
      if (this.time < u.repathAt) return "moving";
      if (this.pathBudget <= 0) return "moving";
      this.pathBudget--;
      const p = findPath(this.map, u.tx, u.ty, goal, u.avoid ? { blocked: (i) => this.waiting(i, u) } : {}, partial);
      if (!p || (!p.length && !inGoal(u.tx, u.ty, goal))) {
        u.fails++;
        u.repathAt = this.time + 0.4 * u.fails;
        if (u.avoid) u.avoid = false;
        return u.fails > 4 ? "failed" : "moving";
      }
      u.path = p; u.pathKey = key;
      if (!p.length) return "failed"; // partial path ended where we stand
    }
    const next = u.path[0];
    if (!this.map.passable(next)) { u.path = []; return "moving"; }
    const o = this.map.occ[next];
    if (o && o !== u.id) {
      const v = this.ents.get(o) as Unit | undefined;
      if (v && !v.dead && !v.hidden) {
        // two friends meeting head-on swap places
        if (v.owner === u.owner && !v.step && v.path[0] === idx(u.tx, u.ty)) {
          const here = idx(u.tx, u.ty);
          this.startStep(u, next, true);
          this.startStep(v, here, true);
          this.map.occ[next] = u.id; this.map.occ[here] = v.id;
          if (u.soft) this.map.occ[next] = 0;
          if (v.soft) this.map.occ[here] = 0;
          u.waitTicks = 0;
          return "moving";
        }
        u.waitTicks++;
        if (!v.step && v.owner === u.owner && !v.order && u.waitTicks === 2) this.nudge(v, u);
        if (u.waitTicks > (v.step ? 12 : 4)) {
          u.waitTicks = 0; u.path = []; u.avoid = true;
          // standing right next to a goal that someone else holds counts as arriving
          if (goal.range === 0 && !v.step && Math.max(Math.abs(goal.x0 - u.tx), Math.abs(goal.y0 - u.ty)) <= 1) return "arrived";
        }
        return "moving";
      }
      this.map.occ[next] = 0;
    }
    u.waitTicks = 0;
    this.startStep(u, next);
    return "moving";
  }

  /** A unit other than u that is standing still (or waiting) near u: something to path around. */
  private waiting(i: number, u: Unit): boolean {
    const o = this.map.occ[i];
    if (!o || o === u.id) return false;
    const v = this.ents.get(o) as Unit | undefined;
    if (!v || v.dead || v.step) return false;
    return Math.abs((i % MAP) - u.tx) + Math.abs(((i / MAP) | 0) - u.ty) < 10;
  }

  private startStep(u: Unit, next: number, keepOcc = false) {
    const nx = next % MAP, ny = (next / MAP) | 0;
    const here = idx(u.tx, u.ty);
    if (!keepOcc) {
      if (this.map.occ[here] === u.id) this.map.occ[here] = 0;
      if (!u.soft) this.map.occ[next] = u.id;
    }
    const diag = nx !== u.tx && ny !== u.ty;
    u.step = { fx: u.x, fy: u.y, t: 0, len: diag ? 1.414 : 1 };
    u.dir = dirOf(nx - u.tx, ny - u.ty);
    u.tx = nx; u.ty = ny;
    u.path.shift();
  }

  /** Ask an idle friend to step out of the way. */
  private nudge(v: Unit, by: Unit) {
    const opts: number[] = [];
    for (let k = 0; k < 8; k++) {
      const x = v.tx + DX[k], y = v.ty + DY[k];
      if (!inMap(x, y)) continue;
      const i = idx(x, y);
      if (!this.map.passable(i) || this.map.occ[i] || by.path.includes(i)) continue;
      opts.push(i);
    }
    if (!opts.length) return;
    const i = opts[Math.floor(this.rand() * opts.length)];
    this.startStep(v, i);
  }

  private doMove(u: Unit, o: { x: number; y: number }) {
    const r = this.moveTo(u, pointGoal(o.x, o.y), `m${o.x},${o.y}`, true);
    if (r !== "moving") this.finish(u);
  }

  private doAttackMove(u: Unit, x: number, y: number, done: () => void) {
    if (u.engaged) {
      const t = this.get(u.engaged);
      if (t && this.engage(u, t, true) === "busy" && this.dist(u, t) < u.stats.sight + 4) return;
      u.engaged = 0; u.path = []; u.pathKey = "";
    }
    if (this.time >= u.scanAt) {
      u.scanAt = this.time + 0.4 + (u.id % 5) * 0.03;
      const t = this.findTarget(u, u.stats.sight, true);
      if (t) { u.engaged = t.id; u.path = []; u.pathKey = ""; return; }
    }
    const r = this.moveTo(u, pointGoal(x, y), `am${x},${y}`, true);
    if (r !== "moving") done();
  }

  private doPatrol(u: Unit, o: Extract<Order, { t: "patrol" }>) {
    const [x, y] = o.leg ? [o.bx, o.by] : [o.ax, o.ay];
    this.doAttackMove(u, x, y, () => { o.leg = 1 - o.leg; u.path = []; u.pathKey = ""; });
  }

  private doHold(u: Unit) {
    if (u.engaged) {
      const t = this.get(u.engaged);
      if (t && this.engage(u, t, false) === "busy") return;
      u.engaged = 0;
    }
    if (this.time >= u.scanAt) {
      u.scanAt = this.time + 0.3;
      const t = this.findTarget(u, u.stats.range + 0.5, true);
      if (t) u.engaged = t.id;
    }
  }

  private doAttack(u: Unit, o: { id: number; auto?: boolean }) {
    const t = this.get(o.id);
    if (!t || t instanceof Mine || (o.auto && !this.sees(u.owner, t))) { this.finish(u); this.retarget(u); return; }
    if (o.auto && u.home && Math.hypot(u.tx - u.home[0], u.ty - u.home[1]) > 8 && !inGoal(u.tx, u.ty, this.unitGoal(u, t))) {
      const [hx, hy] = u.home;
      this.setOrder(u, { t: "move", x: hx, y: hy });
      return;
    }
    if (this.engage(u, t, true) !== "busy") { this.finish(u); }
  }

  /** After a kill, look for the next enemy close by. */
  private retarget(u: Unit) {
    if (u.order || u.kind === "worker") return;
    const t = this.findTarget(u, u.stats.sight, true);
    if (t) { this.setOrder(u, { t: "attack", id: t.id, auto: true }); u.home = [u.tx, u.ty]; }
  }

  private idle(u: Unit) {
    if (u.kind === "worker") {
      // workers only defend themselves
      if (u.lastAttacker && this.time - u.lastHitAt < 1) {
        const a = this.get(u.lastAttacker);
        if (a instanceof Unit && this.dist(u, a) < 1.6) { this.setOrder(u, { t: "attack", id: a.id, auto: true }); u.home = [u.tx, u.ty]; }
      }
      return;
    }
    if (this.time < u.scanAt) return;
    u.scanAt = this.time + 0.5 + (u.id % 7) * 0.02;
    const t = this.findTarget(u, u.stats.sight, true);
    if (t) { this.setOrder(u, { t: "attack", id: t.id, auto: true }); u.home = [u.tx, u.ty]; }
  }

  /** Fight a target. "busy" while fighting or closing in; "done" or "failed" otherwise. */
  private engage(u: Unit, t: Thing, chase: boolean): "busy" | "done" | "failed" {
    if (t.dead || t instanceof Mine) return "done";
    if (t instanceof Unit && t.hidden) return "done";
    const goal = this.unitGoal(u, t);
    if (!u.step && inGoal(u.tx, u.ty, goal)) {
      const d = this.dist(u, t);
      if (u.stats.minRange && d < u.stats.minRange) {
        if (!chase) return "failed";
        // back off a tile
        const away = dirOf(u.x - (t instanceof Unit ? t.x : t.tx + t.size / 2), u.y - (t instanceof Unit ? t.y : t.ty + t.size / 2));
        const ang = (away * Math.PI) / 8;
        const bx = Math.round(u.tx + Math.cos(ang) * 2), by = Math.round(u.ty + Math.sin(ang) * 2);
        if (this.map.passableXY(bx, by)) this.moveTo(u, pointGoal(bx, by), `back${bx},${by}`, true);
        return "busy";
      }
      const tx = t instanceof Unit ? t.x : t.tx + t.size / 2, ty = t instanceof Unit ? t.y : t.ty + t.size / 2;
      u.dir = dirOf(tx - u.x, ty - u.y);
      u.path = [];
      if (u.cooldown <= 0 && !u.pending) this.startAttack(u, t);
      return "busy";
    }
    if (!chase) return "failed";
    const key = t instanceof Unit ? `a${t.id}:${t.tx >> 1},${t.ty >> 1}` : `a${t.id}`;
    const r = this.moveTo(u, goal, key, u.stats.range > 1.5);
    return r === "failed" ? "failed" : "busy";
  }

  private startAttack(u: Unit, t: Thing) {
    u.cooldown = u.stats.cooldown;
    u.pending = { at: this.time + HIT_DELAY[u.kind], target: t.id };
    u.attackUntil = this.time + ATTACK_ANIM[u.kind];
    u.anim = ""; // restart the swing
    this.fx(u.stats.projectile ? "shoot" : "swing", u.x, u.y, u.owner, u.kind);
  }

  private resolveHit(u: Unit) {
    const t = this.get(u.pending!.target);
    u.pending = null;
    if (!t || t instanceof Mine || u.dead) return;
    if (this.dist(u, t) > u.stats.range + 1.2) return;
    const dmg = this.damageFor(u.kind, u.owner, t);
    if (u.stats.projectile) {
      const tx = t instanceof Unit ? t.x : t.tx + t.size / 2, ty = t instanceof Unit ? t.y : t.ty + t.size / 2;
      const d = Math.hypot(tx - u.x, ty - u.y);
      const stone = u.stats.projectile === "stone";
      this.projectiles.push({
        kind: u.stats.projectile, owner: u.owner, attacker: u.id, attackerKind: u.kind,
        fx: u.x, fy: u.y, fz: stone ? 26 : 18, tx, ty, target: stone ? 0 : t.id,
        t0: this.time, dur: stone ? 0.5 + d * 0.11 : 0.12 + d * 0.06, damage: dmg, splash: u.stats.splash ?? 0, vsB: u.stats.vsBuildings ?? 1,
        arc: stone ? 18 + d * 7 : 4 + d * 2,
      });
      if (stone) this.fx("launch", u.x, u.y, u.owner);
    } else {
      this.applyDamage(t, dmg, u);
      this.fx("hit", t instanceof Unit ? t.x : u.x + (t.tx + t.size / 2 - u.x) * 0.6, t instanceof Unit ? t.y : u.y + (t.ty + t.size / 2 - u.y) * 0.6, u.owner, t instanceof Building ? "building" : u.kind);
    }
  }

  damageFor(kind: UnitKind | "tower", owner: number, t: Thing, base?: number): number {
    const p = this.players[owner];
    let dmg = (base ?? (kind === "tower" ? BUILDINGS.tower.attack!.damage : UNITS[kind].damage)) + damageBonus(kind, p.ups);
    if (t instanceof Building && kind !== "tower") dmg *= UNITS[kind].vsBuildings ?? 1;
    const armor = t instanceof Unit ? t.stats.armor + armorBonus(t.kind, this.players[t.owner].ups) : t instanceof Building ? t.stats.armor : 0;
    return Math.max(1, Math.round(dmg * (0.75 + this.rand() * 0.25) - armor));
  }

  applyDamage(t: Thing, dmg: number, by: Unit | Building | null) {
    if (t.dead || t instanceof Mine) return;
    t.hp -= dmg;
    t.lastHitAt = this.time;
    if (by) t.lastAttacker = by.id;
    const p = this.players[t.owner];
    if (by && by.owner !== t.owner && !p.ai && this.time - p.alertAt > 12) {
      p.alertAt = this.time;
      const [x, y] = t instanceof Unit ? [t.x, t.y] : [t.tx + t.size / 2, t.ty + t.size / 2];
      this.alert(t.owner, t instanceof Building ? "Your base is under attack!" : "Your troops are under attack!", x, y, true);
    }
    if (t.hp <= 0) { this.kill(t, by); return; }
    // the victim and idle friends nearby answer an attack by a unit they can reach
    if (by instanceof Unit && by.owner !== t.owner) {
      for (const f of this.units) {
        if (f.owner !== t.owner || f.dead || f.hidden || f.kind === "worker" || (f.order && !(f.order.t === "attack" && f.order.auto))) continue;
        if (f !== t && Math.hypot(f.x - by.x, f.y - by.y) > 6) continue;
        if (f.order && f.order.t === "attack") continue;
        this.setOrder(f, { t: "attack", id: by.id, auto: true });
        f.home = [f.tx, f.ty];
      }
    }
  }

  private kill(t: Unit | Building, by: Unit | Building | null) {
    t.dead = true;
    t.diedAt = this.time;
    t.hp = 0;
    this.listsDirty = true;
    const killer = by ? this.players[by.owner] : null;
    if (t instanceof Unit) {
      if (this.map.occ[idx(t.tx, t.ty)] === t.id) this.map.occ[idx(t.tx, t.ty)] = 0;
      if (t.insideMine) { const m = this.ents.get(t.insideMine) as Mine | undefined; if (m) m.inside--; }
      t.step = null; t.pending = null;
      this.corpses.push(t);
      this.players[t.owner].stats.lost++;
      if (killer && killer.id !== t.owner) killer.stats.kills++;
      this.fx("death", t.x, t.y, t.owner, t.kind);
    } else {
      this.destroyBuilding(t, true);
      if (killer && killer.id !== t.owner) killer.stats.razed++;
    }
  }

  private destroyBuilding(b: Building, violent: boolean) {
    b.dead = true; b.diedAt = this.time; b.hp = 0;
    for (let y = 0; y < b.size; y++) for (let x = 0; x < b.size; x++) this.map.block[idx(b.tx + x, b.ty + y)] = 0;
    this.map.regionsDirty = true;
    this.listsDirty = true;
    if (violent) {
      this.players[b.owner].stats.buildingsLost++;
      this.rubble.push({ x: b.tx, y: b.ty, size: b.size, t: this.time });
      this.fx("collapse", b.tx + b.size / 2, b.ty + b.size / 2, b.owner, b.kind);
    }
    // refunds for anything queued
    if (!violent) for (const it of b.queue) this.refund(b.owner, it.cost);
    b.queue = [];
  }

  /** The best enemy to fight within `radius` tiles that this unit's side can see. */
  findTarget(u: Unit, radius: number, buildings: boolean): Thing | null {
    let best: Thing | null = null, bs = Infinity;
    const vis = this.players[u.owner].vis;
    for (const e of this.units) {
      if (e.owner === u.owner || e.hidden || !vis[idx(e.tx, e.ty)]) continue;
      const d = Math.hypot(e.x - u.x, e.y - u.y);
      if (d > radius) continue;
      let s = d;
      if (e.kind === "worker") s += 3;
      if (u.stats.minRange && d < u.stats.minRange) s += 20;
      if (s < bs) { bs = s; best = e; }
    }
    if (best || !buildings) return best;
    for (const b of this.buildings) {
      if (b.owner === u.owner || !this.rectVisible(this.players[u.owner], b.tx, b.ty, b.size)) continue;
      const d = this.dist(u, b);
      if (d > radius) continue;
      const s = d + (b.kind === "tower" ? -2 : 0);
      if (s < bs) { bs = s; best = b; }
    }
    return best;
  }

  // ---------- workers ----------

  private nearestDrop(u: Unit, res: Res): Building | null {
    let best: Building | null = null, bd = Infinity;
    for (const b of this.buildings) {
      if (b.owner !== u.owner || !b.built || !b.stats.dropoff?.includes(res)) continue;
      const d = Math.hypot(b.cx - u.x, b.cy - u.y);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  /** Nearest tree tile with lumber that has open ground beside it. */
  findTree(fromX: number, fromY: number, pid: number): number {
    const p = this.players[pid];
    const t = nearestTile(this.map, fromX, fromY, (i) => this.map.wood[i] > 0 && !!p.explored[i] && this.treeReachable(i), (i) => this.map.passable(i), 3000);
    return t;
  }
  private treeReachable(i: number): boolean {
    const x = i % MAP, y = (i / MAP) | 0;
    for (let k = 0; k < 4; k++) if (this.map.passableXY(x + DX[k], y + DY[k])) return true;
    return false;
  }

  private doGather(u: Unit, o: Extract<Order, { t: "gather" }>) {
    if (u.kind !== "worker") { this.finish(u); return; }
    u.lastRes = o.res === "gold" ? { res: "gold", mine: o.mine } : { res: "wood", tree: o.tree };
    // carrying the other resource: drop it off first
    if (u.cargo) {
      u.phase = "drop";
      const d = this.nearestDrop(u, u.cargo.res);
      if (!d) { u.working = ""; return; }
      const r = this.moveTo(u, rectGoal(d.tx, d.ty, d.size, 1, true), `d${d.id}`);
      if (r === "arrived") { this.deposit(u); u.phase = ""; }
      else if (r === "failed") this.finish(u);
      return;
    }
    if (o.res === "gold") {
      const m = this.get(o.mine);
      if (!(m instanceof Mine)) {
        // the mine ran dry: try another one nearby
        const next = this.mines.filter((mm) => mm.gold > 0).sort((a, b) => Math.hypot(a.cx - u.x, a.cy - u.y) - Math.hypot(b.cx - u.x, b.cy - u.y))[0];
        if (next && Math.hypot(next.cx - u.x, next.cy - u.y) < 20) o.mine = next.id; else this.finish(u);
        return;
      }
      const r = this.moveTo(u, rectGoal(m.tx, m.ty, 3, 1, true), `g${m.id}`);
      if (r === "arrived") {
        u.hidden = true; u.insideMine = m.id; m.inside++;
        u.timer = ECON.mineTime;
        if (this.map.occ[idx(u.tx, u.ty)] === u.id) this.map.occ[idx(u.tx, u.ty)] = 0;
        this.fx("minegold", m.cx, m.cy, u.owner);
      } else if (r === "failed") this.finish(u);
      return;
    }
    // lumber
    if (!this.map.wood[o.tree]) {
      const t = this.findTree(o.tree % MAP, (o.tree / MAP) | 0, u.owner);
      if (t < 0) { this.finish(u); return; }
      o.tree = t;
      u.path = []; u.pathKey = "";
    }
    if (u.phase === "chop") {
      u.working = "chop";
      u.timer -= DT;
      if (u.timer <= 0) {
        const take = Math.min(ECON.woodPerTrip, this.map.wood[o.tree]);
        this.map.wood[o.tree] -= take;
        if (!this.map.wood[o.tree]) { this.map.fell(o.tree); this.fx("felled", (o.tree % MAP) + 0.5, ((o.tree / MAP) | 0) + 0.5, u.owner); }
        u.cargo = { res: "wood", amount: take };
        u.phase = "drop"; u.working = "";
      }
      return;
    }
    const tx = o.tree % MAP, ty = (o.tree / MAP) | 0;
    const r = this.moveTo(u, { x0: tx, y0: ty, x1: tx, y1: ty, range: 1, melee: true }, `w${o.tree}`);
    if (r === "arrived") {
      u.phase = "chop"; u.timer = ECON.chopTime; u.working = "chop";
      u.dir = dirOf(tx - u.tx, ty - u.ty);
    } else if (r === "failed") {
      // this tree can't be reached: pick another one
      const t = this.findTree(u.tx, u.ty, u.owner);
      if (t < 0 || t === o.tree) this.finish(u); else { o.tree = t; u.fails = 0; }
    }
  }

  private inMine(u: Unit) {
    u.timer -= DT;
    if (u.timer > 0) return;
    const m = this.ents.get(u.insideMine) as Mine | undefined;
    // come out beside the mine, on the side nearest home
    const d = this.nearestDrop(u, "gold");
    const mx = m ? m.tx : u.tx, my = m ? m.ty : u.ty;
    const out = this.ringTiles(mx, my, 3, d ? d.cx : mx, d ? d.cy : my, 3);
    if (!out.length) { u.timer = 0.3; return; }
    const i = out[0];
    u.tx = i % MAP; u.ty = (i / MAP) | 0; u.x = u.tx + 0.5; u.y = u.ty + 0.5;
    u.hidden = false;
    if (!u.soft) this.map.occ[i] = u.id;
    if (m && !m.dead) {
      m.inside--;
      const take = Math.min(ECON.goldPerTrip, m.gold);
      m.gold -= take;
      if (take > 0) u.cargo = { res: "gold", amount: take };
      if (m.gold <= 0) this.exhaustMine(m);
    }
    u.insideMine = 0;
    u.phase = "drop";
    if (u.queue.length) this.finish(u);
  }

  private exhaustMine(m: Mine) {
    m.dead = true;
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) this.map.block[idx(m.tx + x, m.ty + y)] = 0;
    this.map.regionsDirty = true;
    this.listsDirty = true;
    this.rubble.push({ x: m.tx, y: m.ty, size: 3, t: this.time });
    for (const p of this.players) if (p.explored[idx(m.tx + 1, m.ty + 1)]) this.alert(p.id, "A gold mine has run dry", m.cx, m.cy);
  }

  private deposit(u: Unit) {
    if (!u.cargo) return;
    const p = this.players[u.owner];
    const amount = Math.round(u.cargo.amount * p.gatherBonus);
    if (u.cargo.res === "gold") { p.gold += amount; p.stats.gold += amount; }
    else { p.wood += amount; p.stats.wood += amount; }
    this.fx("deposit", u.x, u.y, u.owner, u.cargo.res);
    u.cargo = null;
  }

  private doReturn(u: Unit) {
    if (!u.cargo) { this.resume(u); return; }
    const d = this.nearestDrop(u, u.cargo.res);
    if (!d) { this.finish(u); return; }
    const r = this.moveTo(u, rectGoal(d.tx, d.ty, d.size, 1, true), `d${d.id}`);
    if (r === "arrived") { this.deposit(u); this.resume(u); }
    else if (r === "failed") this.finish(u);
  }

  /** After returning goods, go back to the last resource. */
  private resume(u: Unit) {
    if (u.queue.length || !u.lastRes) { this.finish(u); return; }
    this.setOrder(u, u.lastRes.res === "gold" ? { t: "gather", res: "gold", mine: u.lastRes.mine } : { t: "gather", res: "wood", tree: u.lastRes.tree });
  }

  private doBuild(u: Unit, o: Extract<Order, { t: "build" }>) {
    if (o.site) {
      const b = this.get(o.site);
      if (!(b instanceof Building) || b.built) { this.finish(u); return; }
      this.construct(u, b);
      return;
    }
    const s = BUILDINGS[o.kind].size;
    const r = this.moveTo(u, rectGoal(o.x, o.y, s, 1, true), `b${o.x},${o.y}`, false);
    if (r === "failed") { this.alert(u.owner, "The builder can't reach that place"); this.finish(u); return; }
    if (r !== "arrived") return;
    const why = this.lacks(u.owner, o.kind) ?? this.placeProblem(u.owner, o.kind, o.x, o.y, u.id, true);
    if (why) { this.alert(u.owner, why, o.x + s / 2, o.y + s / 2); this.finish(u); return; }
    const cost = BUILDINGS[o.kind].cost;
    if (!o.paid) {
      if (!this.canAfford(u.owner, cost)) { this.alert(u.owner, this.shortOf(u.owner, cost)); this.finish(u); return; }
      this.pay(u.owner, cost);
      o.paid = true;
    }
    // move any units standing on the site out of the way
    for (const v of this.units) {
      if (v.hidden || v.tx < o.x || v.ty < o.y || v.tx >= o.x + s || v.ty >= o.y + s) continue;
      const free = this.ringTiles(o.x, o.y, s, v.x, v.y, 4);
      if (!free.length) { this.alert(u.owner, "Something is in the way"); this.finish(u); return; }
      if (this.map.occ[idx(v.tx, v.ty)] === v.id) this.map.occ[idx(v.tx, v.ty)] = 0;
      const i = free[0];
      v.tx = i % MAP; v.ty = (i / MAP) | 0; v.x = v.tx + 0.5; v.y = v.ty + 0.5; v.step = null; v.path = [];
      if (!v.soft) this.map.occ[i] = v.id;
    }
    const b = this.placeBuilding(o.kind, u.owner, o.x, o.y);
    o.site = b.id;
    this.fx("place", b.cx, b.cy, u.owner, b.kind);
  }

  private construct(u: Unit, b: Building) {
    const r = this.moveTo(u, rectGoal(b.tx, b.ty, b.size, 1, true), `c${b.id}`);
    if (r === "failed") { this.finish(u); return; }
    if (r !== "arrived") return;
    u.working = "build";
    u.dir = dirOf(b.cx - u.x, b.cy - u.y);
    if (b.buildersTick !== this.tick) { b.buildersTick = this.tick; b.builders = 0; }
    const share = b.builders === 0 ? 1 : 0.5;
    b.builders++;
    const dp = (share * DT) / b.stats.time;
    b.progress = Math.min(1, b.progress + dp);
    b.hp = Math.min(b.maxHp, b.hp + b.maxHp * 0.9 * dp);
    if (b.progress >= 1) {
      b.built = true;
      this.players[b.owner].stats.built++;
      this.fx("built", b.cx, b.cy, b.owner, b.kind);
      if (!this.players[b.owner].ai) this.alert(b.owner, `${b.stats.name} complete`, b.cx, b.cy);
      this.resume(u); // back to the mine or the trees they came from
    }
  }

  private doRepair(u: Unit, o: { id: number }) {
    const b = this.get(o.id);
    if (!(b instanceof Building) || b.owner !== u.owner) { this.finish(u); return; }
    if (!b.built) { this.construct(u, b); return; }
    if (b.hp >= b.maxHp) { this.finish(u); return; }
    const r = this.moveTo(u, rectGoal(b.tx, b.ty, b.size, 1, true), `r${b.id}`);
    if (r === "failed") { this.finish(u); return; }
    if (r !== "arrived") return;
    u.working = "build";
    u.dir = dirOf(b.cx - u.x, b.cy - u.y);
    b.hp = Math.min(b.maxHp, b.hp + ECON.repairRate * DT);
  }

  private pickAnim(u: Unit) {
    let a: string;
    if (u.step) a = u.cargo ? (u.cargo.res === "gold" ? "carryGold" : "carryWood") : "walk";
    else if (this.time < u.attackUntil) a = u.kind === "archer" ? "shoot" : u.kind === "worker" ? "chop" : "attack";
    else if (u.working) a = u.working;
    else a = "idle";
    if (a !== u.anim) {
      if (!(a === "walk" && u.anim.startsWith("carry")) && !(a.startsWith("carry") && u.anim === "walk")) u.animStart = this.time;
      u.anim = a;
    }
  }

  // ---------- buildings ----------

  private updateBuilding(b: Building) {
    if (b.dead || !b.built) return;
    if (b.stats.attack) this.towerFire(b);
    const it = b.queue[0];
    if (!it) { b.stalled = false; return; }
    const p = this.players[b.owner];
    if (it.type === "unit") {
      const kind = it.kind as UnitKind;
      if (it.progress === 0 && p.food + UNITS[kind].food > p.foodCap) {
        if (!b.stalled) { b.stalled = true; if (!p.ai) this.alert(b.owner, p.foodCap >= ECON.foodCap ? "Food limit reached" : "Not enough food: build more farms"); }
        return;
      }
      b.stalled = false;
      it.progress = Math.min(1, it.progress + DT / UNITS[kind].time);
      if (it.progress >= 1) {
        const rx = b.rally ? b.rally.x + 0.5 : b.cx, ry = b.rally ? b.rally.y + 0.5 : b.ty + b.size + 1;
        const spot = this.ringTiles(b.tx, b.ty, b.size, rx, ry, 4)[0];
        if (spot === undefined) return;
        b.queue.shift();
        const u = this.spawnUnit(kind, b.owner, spot % MAP, (spot / MAP) | 0);
        u.dir = dirOf(rx - u.x, ry - u.y);
        p.stats.trained++;
        this.fx("trained", u.x, u.y, u.owner, kind);
        if (b.rally) {
          if (kind === "worker" && b.rally.mine && this.get(b.rally.mine)) this.setOrder(u, { t: "gather", res: "gold", mine: b.rally.mine });
          else if (kind === "worker" && b.rally.tree !== undefined && this.map.wood[b.rally.tree]) this.setOrder(u, { t: "gather", res: "wood", tree: b.rally.tree });
          else this.setOrder(u, { t: "move", x: b.rally.x, y: b.rally.y });
        }
      }
    } else {
      const up = it.kind as UpgradeKind;
      it.progress = Math.min(1, it.progress + DT / UPGRADES[up].time);
      if (it.progress >= 1) {
        b.queue.shift();
        p.ups.add(up);
        this.fx("research", b.cx, b.cy, b.owner, up);
        if (!p.ai) this.alert(b.owner, `${UPGRADES[up].name} researched`);
      }
    }
  }

  private towerFire(b: Building) {
    if (b.cooldown > 0) { b.cooldown -= DT; return; }
    const atk = b.stats.attack!;
    const vis = this.players[b.owner].vis;
    let best: Unit | null = null, bd = Infinity;
    for (const u of this.units) {
      if (u.owner === b.owner || u.hidden || !vis[idx(u.tx, u.ty)]) continue;
      const d = Math.hypot(u.x - b.cx, u.y - b.cy) - b.size / 2;
      if (d <= atk.range && d < bd) { bd = d; best = u; }
    }
    if (!best) return;
    b.cooldown = atk.cooldown;
    const d = Math.hypot(best.x - b.cx, best.y - b.cy);
    this.projectiles.push({
      kind: "arrow", owner: b.owner, attacker: b.id, attackerKind: "tower", fx: b.cx, fy: b.cy, fz: 40, tx: best.x, ty: best.y, target: best.id,
      t0: this.time, dur: 0.15 + d * 0.06, damage: this.damageFor("tower", b.owner, best), splash: 0, vsB: 1, arc: 3 + d,
    });
    this.fx("shoot", b.cx, b.cy, b.owner, "tower");
  }

  private updateProjectiles() {
    const keep: Projectile[] = [];
    for (const pr of this.projectiles) {
      const t = pr.target ? this.get(pr.target) : undefined;
      if (t instanceof Unit) { pr.tx = t.x; pr.ty = t.y; }
      if (this.time - pr.t0 < pr.dur) { keep.push(pr); continue; }
      const by = this.get(pr.attacker) as Unit | Building | undefined;
      if (pr.kind === "arrow") {
        if (t && !(t instanceof Mine)) { this.applyDamage(t, pr.damage, by ?? null); this.fx("hit", pr.tx, pr.ty, pr.owner, "arrow"); }
      } else {
        this.fx("impact", pr.tx, pr.ty, pr.owner);
        for (const e of [...this.units, ...this.buildings]) {
          if (e.dead || (e instanceof Unit && e.hidden)) continue;
          let d: number;
          if (e instanceof Unit) d = Math.hypot(e.x - pr.tx, e.y - pr.ty);
          else d = Math.hypot(Math.max(e.tx - pr.tx, 0, pr.tx - (e.tx + e.size)), Math.max(e.ty - pr.ty, 0, pr.ty - (e.ty + e.size)));
          if (d > pr.splash + 0.5) continue;
          const k = d < 0.6 ? 1 : 0.5;
          const armor = e instanceof Unit ? e.stats.armor + armorBonus(e.kind, this.players[e.owner].ups) : e.stats.armor;
          const dmg = Math.max(1, Math.round(pr.damage * k * (e instanceof Building ? pr.vsB : 1) - armor));
          this.applyDamage(e, dmg, by ?? null);
        }
      }
    }
    this.projectiles = keep;
  }

  // ---------- queries used by the AI and the interface ----------

  unitsOf(pid: number, kind?: UnitKind): Unit[] { return this.units.filter((u) => u.owner === pid && (!kind || u.kind === kind)); }
  buildingsOf(pid: number, kind?: BuildingKind): Building[] { return this.buildings.filter((b) => b.owner === pid && (!kind || b.kind === kind)); }
}

export { idx, inMap };
