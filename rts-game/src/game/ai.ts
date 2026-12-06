// The built-in computer opponent. It plays a whole game on its own and sees only what its units see.
// A Strategy (set by default rules, or by the Claude commander) steers what it builds and when it attacks.

import {
  ALL_UNITS, BUILDINGS, BuildingKind, DifficultyStats, MAP, UNITS, UPGRADES, UnitKind, UpgradeKind,
} from "./data";
import { T, idx, inMap } from "./map";
import { Building, Game, Mine, Unit } from "./world";

export type Posture = "economy" | "defend" | "attack" | "harass";
export type TargetKind = "base" | "army" | "workers" | "expansion" | "nearest";

export interface Strategy {
  posture: Posture;
  build: BuildingKind[];
  mix: Partial<Record<UnitKind, number>>;
  research: UpgradeKind[];
  target: TargetKind;
  retreat: boolean;
  workers: number;
  attackNow: boolean;
}

export interface AIEvent { t: number; text: string }

const COMBAT: UnitKind[] = ["swordsman", "archer", "rider", "catapult"];

export class AI {
  strategy: Strategy;
  log: AIEvent[] = [];
  private nextThink = 0;
  private tokens = 4;
  private waves = 0;
  private wave = new Set<number>();
  private waveStartValue = 0;
  private waveTarget: [number, number] | null = null;
  private retreating = false;
  private scoutId = 0;
  private scouted = false;
  private enemyArmySeen = 0;
  private enemyArmyAt: [number, number] | null = null;
  private home: [number, number];
  private enemyHome: [number, number];
  private rally: [number, number];
  private underAttackAt = -99;
  private lastWaveAt = 0;
  private expanded = false;

  constructor(public g: Game, public pid: number, public diff: DifficultyStats) {
    const s = g.map.starts[pid], e = g.map.starts[1 - pid];
    this.home = [s.hall[0] + 2, s.hall[1] + 2];
    this.enemyHome = [e.hall[0] + 2, e.hall[1] + 2];
    const vx = MAP / 2 - this.home[0], vy = MAP / 2 - this.home[1], l = Math.hypot(vx, vy);
    this.rally = [Math.round(this.home[0] + (vx / l) * 7), Math.round(this.home[1] + (vy / l) * 7)];
    g.players[pid].gatherBonus = diff.gatherBonus;
    this.strategy = {
      posture: "economy", build: [], mix: { swordsman: 3, archer: 2, rider: 1, catapult: 1 }, research: ["blades", "arrows", "armor"],
      target: "nearest", retreat: false, workers: diff.workers, attackNow: false,
    };
  }

  note(text: string) {
    this.log.push({ t: this.g.time, text });
    if (this.log.length > 40) this.log.shift();
  }

  /** Spend one action from the actions-per-minute budget. */
  private act(): boolean {
    if (this.tokens < 1) return false;
    this.tokens--;
    return true;
  }

  update() {
    const g = this.g;
    if (g.over || g.players[this.pid].defeated || g.time < this.nextThink) return;
    this.nextThink = g.time + this.diff.think;
    this.tokens = Math.min(this.tokens + (this.diff.apm / 60) * this.diff.think, Math.max(6, (this.diff.apm / 60) * 6));
    this.watchEnemy();
    this.defend();
    this.economy();
    this.supply();
    this.construction();
    this.research();
    this.production();
    this.military();
  }

  // ---------- what we know ----------

  private army(): Unit[] { return this.g.unitsOf(this.pid).filter((u) => COMBAT.includes(u.kind)); }
  static value(us: Unit[]) { return us.reduce((s, u) => s + UNITS[u.kind].value * (0.4 + (0.6 * u.hp) / u.maxHp), 0); }

  private visibleEnemies(): Unit[] {
    return this.g.units.filter((u) => u.owner !== this.pid && !u.hidden && this.g.players[this.pid].vis[idx(u.tx, u.ty)]);
  }

  private watchEnemy() {
    const foes = this.visibleEnemies().filter((u) => u.kind !== "worker");
    const v = AI.value(foes);
    this.enemyArmySeen = Math.max(v, this.enemyArmySeen * 0.985);
    if (foes.length >= 2) this.enemyArmyAt = centroid(foes);
  }

  /** Estimated fighting strength of the enemy army, from what has been seen. */
  get enemyStrength() { return this.enemyArmySeen; }

  private knownEnemyBuildings() {
    return [...this.g.players[this.pid].ghosts.values()];
  }

  // ---------- defence ----------

  private defend() {
    const g = this.g;
    const mineB = g.buildingsOf(this.pid);
    const threats = this.visibleEnemies().filter((e) => mineB.some((b) => Math.hypot(e.x - b.cx, e.y - b.cy) < 11 + b.size / 2));
    if (!threats.length) return;
    this.underAttackAt = g.time;
    const c = centroid(threats);
    const home = this.army().filter((u) => !this.wave.has(u.id) || this.retreating || Math.hypot(u.x - this.home[0], u.y - this.home[1]) < 18);
    const idle = home.filter((u) => !u.order || u.order.t === "move" || (u.order.t === "attack" && u.order.auto));
    if (idle.length && this.act()) {
      g.cmdMove(this.pid, idle.map((u) => u.id), Math.round(c[0]), Math.round(c[1]), false, true);
      if (g.time - this.lastNoteAt("defend") > 15) this.note("Defending the base");
    }
    // with no army to speak of, workers pick up their tools and fight
    const threatV = AI.value(threats.filter((t) => t.kind !== "worker"));
    if (this.diff.micro >= 1 && AI.value(home) < threatV * 0.6 && threats.length <= 6) {
      const near = g.unitsOf(this.pid, "worker").filter((w) => Math.hypot(w.x - c[0], w.y - c[1]) < 6 && !w.hidden);
      if (near.length && this.act()) g.cmdAttack(this.pid, near.map((w) => w.id), nearest(threats, near[0].x, near[0].y)!.id);
    }
  }

  private lastNoteAt(prefix: string): number {
    for (let i = this.log.length - 1; i >= 0; i--) if (this.log[i].text.toLowerCase().startsWith(prefix)) return this.log[i].t;
    return -99;
  }

  // ---------- economy ----------

  private economy() {
    const g = this.g;
    const p = g.players[this.pid];
    const workers = g.unitsOf(this.pid, "worker");
    const halls = g.buildingsOf(this.pid, "townhall").filter((b) => b.built);
    // keep training workers
    const want = Math.min(this.strategy.workers, this.diff.workers + 4);
    for (const h of halls) {
      if (workers.length + this.queued("worker") < want && h.queue.length === 0 && g.canAfford(this.pid, UNITS.worker.cost) && p.food < p.foodCap) {
        if (this.act()) g.cmdTrain(this.pid, h.id, "worker");
      }
      if (!h.rally) {
        const m = this.bestMine(h);
        if (m) g.cmdRally(this.pid, [h.id], m.tx + 1, m.ty + 1);
      }
    }
    // put idle workers to work
    const onWood = workers.filter((w) => w.order?.t === "gather" && w.order.res === "wood").length;
    const onGold = workers.filter((w) => w.order?.t === "gather" && w.order.res === "gold").length;
    const woodShare = Math.max(0.2, Math.min(0.65, 0.38 + (p.gold - 2 * p.wood) / 2500));
    let wood = onWood, gold = onGold;
    for (const w of workers) {
      if (w.order || w.hidden || w.id === this.scoutId) continue;
      if (!this.act()) break;
      const toWood = wood < (wood + gold + 1) * woodShare;
      const m = this.bestMine(halls[0] ?? null);
      if (!toWood && m) { g.cmdGatherMine(this.pid, [w.id], m.id); gold++; }
      else {
        const t = g.findTree(w.tx, w.ty, this.pid);
        if (t >= 0) { g.cmdGatherTree(this.pid, [w.id], t); wood++; }
        else if (m) { g.cmdGatherMine(this.pid, [w.id], m.id); gold++; }
      }
    }
    // rebalance as stockpiles change
    const wantWood = Math.round((onWood + onGold) * woodShare);
    if (wantWood > onWood + 1 && onGold > 2 && this.act()) {
      const w = workers.find((x) => x.order?.t === "gather" && x.order.res === "gold" && !x.cargo && !x.hidden);
      const t = w ? g.findTree(w.tx, w.ty, this.pid) : -1;
      if (w && t >= 0) g.cmdGatherTree(this.pid, [w.id], t);
    } else if (wantWood < onWood - 1 && this.act()) {
      const w = workers.find((x) => x.order?.t === "gather" && x.order.res === "wood" && !x.cargo);
      const m = this.bestMine(halls[0] ?? null);
      if (w && m) g.cmdGatherMine(this.pid, [w.id], m.id);
    }
    // scouting
    if (this.diff.scout && !this.scouted && g.time > 75 && workers.length >= 6) {
      const w = workers.find((x) => !x.cargo && !x.hidden && x.order?.t === "gather");
      if (w && this.act()) {
        this.scouted = true; this.scoutId = w.id;
        g.cmdMove(this.pid, [w.id], this.enemyHome[0], this.enemyHome[1] + (this.pid === 0 ? 4 : -4));
        this.note("Sending a scout toward the enemy base");
      }
    }
    if (this.scoutId) {
      const s = g.get(this.scoutId) as Unit | undefined;
      if (!s) this.scoutId = 0;
      else if (!s.order) { this.scoutId = 0; const m = this.bestMine(halls[0] ?? null); if (m) g.cmdGatherMine(this.pid, [s.id], m.id); }
    }
  }

  /** Time to take the middle mine: on schedule for the stronger sides, or when the home mine runs low. */
  private wantsExpansion(): boolean {
    if (this.expanded) return false;
    const halls = this.g.buildingsOf(this.pid, "townhall").filter((b) => b.built);
    if (!halls.length || halls.length > 1) return false;
    if (!this.g.mines.some((m) => m.gold > 0 && Math.abs(m.cx - MAP / 2) < 3 && Math.abs(m.cy - MAP / 2) < 3)) return false;
    const h = halls[0];
    const home = this.g.mines.filter((m) => m.gold > 0 && Math.hypot(m.cx - h.cx, m.cy - h.cy) < 10)[0];
    const homeGold = home ? home.gold : 0;
    return homeGold < 3500 || this.g.time >= this.diff.expandAt || this.strategy.build.includes("townhall");
  }

  private queued(kind: UnitKind) {
    return this.g.buildingsOf(this.pid).reduce((n, b) => n + b.queue.filter((q) => q.kind === kind).length, 0);
  }

  private bestMine(hall: Building | null): Mine | null {
    const ms = this.g.mines.filter((m) => m.gold > 0);
    if (!ms.length) return null;
    const halls = this.g.buildingsOf(this.pid, "townhall").filter((b) => b.built);
    const score = (m: Mine) => Math.min(...(halls.length ? halls : hall ? [hall] : []).map((h) => Math.hypot(m.cx - h.cx, m.cy - h.cy)), 99);
    return ms.sort((a, b) => score(a) - score(b))[0];
  }

  private expand() {
    const g = this.g;
    const mid = g.mines.find((m) => Math.abs(m.cx - MAP / 2) < 3 && Math.abs(m.cy - MAP / 2) < 3 && m.gold > 0);
    if (!mid) { this.expanded = true; return; }
    const spot = this.findSpot("townhall", [mid.cx, mid.cy], 4, 9);
    if (!spot) return;
    if (this.startBuild("townhall", spot)) { this.expanded = true; this.note("Expanding to the middle gold mine"); }
  }

  // ---------- farms ----------

  private supply() {
    const g = this.g;
    const p = g.players[this.pid];
    if (p.foodCap >= 60) return;
    const producers = g.buildingsOf(this.pid).filter((b) => b.stats.trains && b.built).length;
    const pending = this.pending("farm");
    if (p.foodCap - p.food <= 1 + producers * 1.5 && pending < (p.foodCap > 20 ? 2 : 1) && g.canAfford(this.pid, BUILDINGS.farm.cost)) {
      const spot = this.findSpot("farm", this.home, 3, 13, true);
      if (spot && this.startBuild("farm", spot)) this.note("Building a farm");
    }
  }

  /** Buildings of a kind that are planned or going up. */
  private pending(kind: BuildingKind): number {
    const g = this.g;
    const sites = g.buildingsOf(this.pid, kind).filter((b) => !b.built).length;
    const orders = g.unitsOf(this.pid, "worker").filter((w) => [w.order, ...w.queue].some((o) => o?.t === "build" && o.kind === kind && !o.site)).length;
    return sites + orders;
  }
  /** Buildings of a kind that stand, are going up or have a builder on the way. */
  private count(kind: BuildingKind) {
    const orders = this.g.unitsOf(this.pid, "worker").filter((w) => [w.order, ...w.queue].some((o) => o?.t === "build" && o.kind === kind && !o.site)).length;
    return this.g.buildingsOf(this.pid, kind).length + orders;
  }

  // ---------- construction ----------

  private plan(): BuildingKind[] {
    const g = this.g, t = g.time;
    const workers = g.unitsOf(this.pid, "worker").length;
    const has = (k: BuildingKind) => this.count(k);
    const out: BuildingKind[] = [];
    out.push(...this.strategy.build.filter((k) => k !== "townhall"));
    if (this.wantsExpansion() && g.time - this.underAttackAt > 20) out.unshift("townhall");
    if (workers >= 6 && has("barracks") < 1) out.push("barracks");
    if (has("barracks") && has("mill") < 1 && t > 120) out.push("mill");
    if (has("mill") && has("forge") < 1 && (t > 240 || this.strategy.posture === "attack")) out.push("forge");
    if (has("forge") && has("stable") < 1 && t > 330 && (this.strategy.mix.rider ?? 0) > 0) out.push("stable");
    if (has("mill") && has("tower") < this.diff.towers && t > 200) out.push("tower");
    const gold = g.players[this.pid].gold;
    if (has("barracks") === 1 && t > 240 && gold > 700) out.push("barracks");
    if (has("barracks") === 2 && t > 480 && gold > 1200) out.push("barracks");
    if (this.strategy.posture === "defend" && has("tower") < this.diff.towers + 2 && has("mill")) out.push("tower");
    return out;
  }

  private construction() {
    const g = this.g;
    const busy = g.buildingsOf(this.pid).filter((b) => !b.built).length + this.pendingOrders();
    const limit = this.diff.micro >= 2 ? 2 : 1;
    if (busy >= limit) return;
    for (const k of this.plan()) {
      if (g.lacks(this.pid, k)) continue;
      if (k === "townhall") {
        if (!g.canAfford(this.pid, BUILDINGS.townhall.cost)) return; // production holds back gold for it
        this.expand();
        if (this.expanded) this.consume(k);
        return;
      }
      if (!g.canAfford(this.pid, BUILDINGS[k].cost)) return; // save up for it
      const anchor: [number, number] = k === "tower" ? this.rally : this.home;
      const spot = this.findSpot(k, anchor, k === "tower" ? 0 : 4, 14, k === "farm");
      if (spot && this.startBuild(k, spot)) { this.note(`Building a ${BUILDINGS[k].name}`); this.consume(k); }
      else if (!spot) this.consume(k);
      return;
    }
  }
  /** A building the commander asked for has been started (or can't be): cross it off. */
  private consume(k: BuildingKind) {
    const i = this.strategy.build.indexOf(k);
    if (i >= 0) this.strategy.build.splice(i, 1);
  }
  private wantedBase(k: BuildingKind) { return k === "barracks" && this.g.time > 240 ? 2 : k === "tower" ? this.diff.towers : k === "townhall" ? 2 : 1; }
  private pendingOrders() {
    return this.g.unitsOf(this.pid, "worker").filter((w) => w.order?.t === "build" && !w.order.site).length;
  }

  private startBuild(kind: BuildingKind, [x, y]: [number, number]): boolean {
    const g = this.g;
    const ws = g.unitsOf(this.pid, "worker").filter((w) => !w.hidden && w.id !== this.scoutId && (!w.order || (w.order.t === "gather")));
    if (!ws.length) return false;
    const s = BUILDINGS[kind].size;
    ws.sort((a, b) => (a.cargo ? 1 : 0) - (b.cargo ? 1 : 0) || Math.hypot(a.x - x - s / 2, a.y - y - s / 2) - Math.hypot(b.x - x - s / 2, b.y - y - s / 2));
    const w = ws[0];
    if (!this.act()) return false;
    const ok = g.cmdBuild(this.pid, w.id, kind, x, y);
    if (ok && w.lastRes) w.queue.push(w.lastRes.res === "gold" ? { t: "gather", res: "gold", mine: w.lastRes.mine } : { t: "gather", res: "wood", tree: w.lastRes.tree });
    return ok;
  }

  /** A place for a building near `anchor`, leaving lanes open around it. */
  findSpot(kind: BuildingKind, anchor: [number, number], rMin: number, rMax: number, behind = false): [number, number] | null {
    const g = this.g;
    const s = BUILDINGS[kind].size;
    const mines = g.mines;
    const halls = g.buildingsOf(this.pid, "townhall");
    // footprints already promised to builders on their way
    const promised: [number, number, number][] = [];
    for (const w of g.unitsOf(this.pid, "worker")) for (const o of [w.order, ...w.queue]) if (o?.t === "build" && !o.site) promised.push([o.x, o.y, BUILDINGS[o.kind].size]);
    let best: [number, number] | null = null, bs = Infinity;
    for (let y = Math.max(1, Math.floor(anchor[1] - rMax)); y <= Math.min(MAP - 1 - s, anchor[1] + rMax); y++) {
      for (let x = Math.max(1, Math.floor(anchor[0] - rMax)); x <= Math.min(MAP - 1 - s, anchor[0] + rMax); x++) {
        const d = Math.hypot(x + s / 2 - anchor[0], y + s / 2 - anchor[1]);
        if (d < rMin || d > rMax) continue;
        if (g.placeProblem(this.pid, kind, x, y)) continue;
        if (!this.margin(x, y, s)) continue;
        // keep the mine lanes clear
        let bad = false;
        for (const m of mines) {
          const gap = Math.max(Math.max(m.tx - (x + s), 0, x - (m.tx + 3)), Math.max(m.ty - (y + s), 0, y - (m.ty + 3)));
          if (gap < 2) { bad = true; break; }
          for (const h of halls) {
            if (Math.hypot(m.cx - h.cx, m.cy - h.cy) > 12) continue;
            if (segDist(x + s / 2, y + s / 2, h.cx, h.cy, m.cx, m.cy) < s / 2 + 3) { bad = true; break; }
          }
        }
        for (const h of halls) {
          const gap = Math.max(Math.max(h.tx - (x + s), 0, x - (h.tx + h.size)), Math.max(h.ty - (y + s), 0, y - (h.ty + h.size)));
          if (gap < 2) bad = true;
        }
        for (const [px, py, ps] of promised) {
          const gap = Math.max(Math.max(px - (x + s), 0, x - (px + ps)), Math.max(py - (y + s), 0, y - (py + ps)));
          if (gap < 1) bad = true;
        }
        if (bad) continue;
        let score = d + g.rand() * 1.5;
        if (behind) score += Math.hypot(x - this.enemyHome[0], y - this.enemyHome[1]) * -0.25;
        if (score < bs) { bs = score; best = [x, y]; }
      }
    }
    return best;
  }

  /** A one-tile ring of open ground (or trees) around a footprint keeps paths open. */
  private margin(x: number, y: number, s: number): boolean {
    const m = this.g.map;
    for (let j = y - 1; j <= y + s; j++) {
      for (let i = x - 1; i <= x + s; i++) {
        if (i >= x && i < x + s && j >= y && j < y + s) continue;
        if (!inMap(i, j)) return false;
        const k = idx(i, j);
        if (m.block[k] || m.terrain[k] === T.Water) return false;
      }
    }
    return true;
  }

  // ---------- research ----------

  private research() {
    const g = this.g;
    const p = g.players[this.pid];
    if (g.time < 300 && this.strategy.posture !== "defend") return;
    for (const up of this.strategy.research) {
      if (p.ups.has(up) || g.researching(this.pid, up)) continue;
      const at = g.buildingsOf(this.pid, UPGRADES[up].at).find((b) => b.built && !b.queue.length);
      if (!at) continue;
      if (up === "arrows" && g.unitsOf(this.pid, "archer").length < 2) continue;
      const c = UPGRADES[up].cost;
      if (p.gold < c.gold + 200 || p.wood < c.wood + 50) continue;
      if (this.act() && g.cmdResearch(this.pid, at.id, up)) this.note(`Researching ${UPGRADES[up].name}`);
      return;
    }
  }

  // ---------- training ----------

  private production() {
    const g = this.g;
    const p = g.players[this.pid];
    if (p.food >= p.foodCap) return;
    const army = this.army();
    const counts: Record<string, number> = {};
    for (const k of ALL_UNITS) counts[k] = army.filter((u) => u.kind === k).length + this.queued(k);
    // keep enough back for a planned building
    const next = this.plan().find((k) => !g.lacks(this.pid, k) && this.count(k) < this.wantedBase(k));
    const reserve = next ? BUILDINGS[next].cost : { gold: 0, wood: 0 };
    for (const b of g.buildingsOf(this.pid)) {
      if (!b.built || !b.stats.trains || b.kind === "townhall" || b.queue.length >= 2) continue;
      const opts = b.stats.trains.filter((k) => !g.lacks(this.pid, k));
      if (!opts.length) continue;
      const mix = this.strategy.mix;
      const total = opts.reduce((s, k) => s + (mix[k] ?? 0), 0) || 1;
      const all = opts.reduce((s, k) => s + counts[k], 0) + 1;
      let pick = opts[0], gap = -Infinity;
      for (const k of opts) {
        const share = (mix[k] ?? 0) / total;
        const d = share - counts[k] / all;
        if ((mix[k] ?? 0) > 0 && d > gap) { gap = d; pick = k; }
      }
      const c = UNITS[pick].cost;
      if (p.gold - c.gold < reserve.gold * 0.8 || p.wood - c.wood < reserve.wood * 0.8) continue;
      if (!g.canAfford(this.pid, c) || !this.act()) continue;
      if (g.cmdTrain(this.pid, b.id, pick)) counts[pick]++;
      if (!b.rally) g.cmdRally(this.pid, [b.id], this.rally[0], this.rally[1]);
    }
  }

  // ---------- army ----------

  private military() {
    const g = this.g;
    const army = this.army();
    for (const id of [...this.wave]) if (!g.get(id)) this.wave.delete(id);
    const wave = army.filter((u) => this.wave.has(u.id));
    const homeArmy = army.filter((u) => !this.wave.has(u.id));
    const atHomeValue = AI.value(homeArmy);
    const s = this.strategy;

    // gather the home army at the rally point
    const strays = homeArmy.filter((u) => !u.order && Math.hypot(u.x - this.rally[0], u.y - this.rally[1]) > 5 && g.time - this.underAttackAt > 8);
    if (strays.length && this.act()) g.cmdMove(this.pid, strays.map((u) => u.id), this.rally[0], this.rally[1]);

    // launch a wave
    let need = this.diff.firstWave + this.waves * this.diff.waveGrowth;
    if (s.posture === "attack" || s.posture === "harass") need *= 0.7;
    if (s.posture === "economy") need *= 1.2;
    if (s.posture === "defend") need *= 1.8;
    const strongEnough = atHomeValue >= need && (this.diff.micro === 0 || atHomeValue > this.enemyStrength * 0.9 || s.posture === "attack");
    const ready = g.time >= this.diff.earliestAttack * (s.posture === "attack" ? 0.75 : 1) && g.time - this.underAttackAt > 10 && g.time - this.lastWaveAt > 30;
    if (!wave.length && homeArmy.length >= 3 && ready && (strongEnough || (s.attackNow && atHomeValue >= need * 0.5))) {
      s.attackNow = false;
      const sent = s.posture === "harass" ? homeArmy.filter((u) => u.kind === "rider" || u.kind === "archer").slice(0, 6) : homeArmy;
      if (sent.length && this.act()) {
        for (const u of sent) this.wave.add(u.id);
        this.waves++;
        this.lastWaveAt = g.time;
        this.waveStartValue = AI.value(sent);
        this.retreating = false;
        this.waveTarget = this.pickTarget(centroid(sent));
        g.cmdMove(this.pid, sent.map((u) => u.id), this.waveTarget[0], this.waveTarget[1], false, true);
        this.note(`Attack wave ${this.waves}: ${describe(sent)} toward ${this.describeSpot(this.waveTarget)}`);
      }
      return;
    }
    if (!wave.length) return;

    // pull back when the wave is losing
    const v = AI.value(wave);
    const c = centroid(wave);
    const foes = this.visibleEnemies().filter((e) => Math.hypot(e.x - c[0], e.y - c[1]) < 9);
    const foeV = AI.value(foes.filter((f) => f.kind !== "worker"));
    if (!this.retreating && (s.retreat || (this.diff.micro >= 1 && v < this.waveStartValue * 0.35 && foeV > v * 1.3))) {
      if (this.act()) {
        this.retreating = true;
        s.retreat = false;
        g.cmdMove(this.pid, wave.map((u) => u.id), this.rally[0], this.rally[1]);
        this.note("Retreating to regroup");
      }
      return;
    }
    if (this.retreating) {
      if (Math.hypot(c[0] - this.rally[0], c[1] - this.rally[1]) < 6 || wave.every((u) => !u.order)) { this.wave.clear(); this.retreating = false; }
      return;
    }
    // focus fire and pull out the badly wounded
    if (this.diff.micro >= 1 && foes.length) {
      const ranged = wave.filter((u) => u.kind === "archer" || u.kind === "catapult");
      const weak = foes.filter((f) => f.kind !== "worker").sort((a, b) => a.hp - b.hp)[0] ?? foes[0];
      if (ranged.length && weak && this.act()) g.cmdAttack(this.pid, ranged.filter((u) => u.kind === "archer").map((u) => u.id), weak.id);
      if (this.diff.micro >= 2) {
        const hurt = wave.filter((u) => u.hp < u.maxHp * 0.25 && u.kind !== "catapult");
        if (hurt.length && this.act()) {
          for (const u of hurt) this.wave.delete(u.id);
          g.cmdMove(this.pid, hurt.map((u) => u.id), this.rally[0], this.rally[1]);
        }
      }
    }
    // when the wave has nothing left to do, choose the next target
    const idle = wave.filter((u) => !u.order);
    if (idle.length >= wave.length * 0.6 && this.act()) {
      this.waveTarget = this.pickTarget(c);
      g.cmdMove(this.pid, wave.map((u) => u.id), this.waveTarget[0], this.waveTarget[1], false, true);
    }
    // reinforcements join a wave that is still fighting
    if (homeArmy.length >= 3 && s.posture === "attack" && g.time - this.underAttackAt > 15 && this.act()) {
      for (const u of homeArmy) this.wave.add(u.id);
      g.cmdMove(this.pid, homeArmy.map((u) => u.id), Math.round(c[0]), Math.round(c[1]), false, true);
    }
  }

  private pickTarget(from: [number, number]): [number, number] {
    const known = this.knownEnemyBuildings();
    const t = this.strategy.target;
    const centre = (b: { tx: number; ty: number; size: number }): [number, number] => [Math.round(b.tx + b.size / 2), Math.round(b.ty + b.size / 2)];
    if (t === "army" && this.enemyArmyAt) return [Math.round(this.enemyArmyAt[0]), Math.round(this.enemyArmyAt[1])];
    if (known.length) {
      let pool = known;
      if (t === "base") pool = known.filter((b) => b.kind === "townhall").length ? known.filter((b) => b.kind === "townhall") : known;
      if (t === "expansion") {
        const far = known.filter((b) => b.kind === "townhall" && Math.hypot(b.tx - this.enemyHome[0], b.ty - this.enemyHome[1]) > 8);
        if (far.length) pool = far;
      }
      if (t === "workers") {
        const mines = this.g.mines.filter((m) => known.some((b) => b.kind === "townhall" && Math.hypot(m.cx - b.tx - 2, m.cy - b.ty - 2) < 10));
        if (mines.length) return [Math.round(mines[0].cx), Math.round(mines[0].cy + (this.pid === 1 ? -2 : 2))];
      }
      const b = pool.sort((a, b2) => Math.hypot(a.tx - from[0], a.ty - from[1]) - Math.hypot(b2.tx - from[0], b2.ty - from[1]))[0];
      return centre(b);
    }
    return [this.enemyHome[0], this.enemyHome[1]];
  }

  describeSpot([x, y]: [number, number]): string {
    const d = Math.hypot(x - this.enemyHome[0], y - this.enemyHome[1]);
    if (d < 10) return "the enemy base";
    if (Math.hypot(x - MAP / 2, y - MAP / 2) < 8) return "the middle of the map";
    const f = this.g.map.fords.findIndex((f) => Math.hypot(f[0] - x, f[1] - y) < 8);
    if (f >= 0) return f === 0 ? "the northern ford" : "the southern ford";
    return "the enemy's land";
  }

  /** A compact picture of the game from this side, for the commander. */
  summary() {
    const g = this.g, p = g.players[this.pid];
    const units: Record<string, number> = {};
    for (const u of g.unitsOf(this.pid)) units[u.kind] = (units[u.kind] ?? 0) + 1;
    const buildings: Record<string, number> = {};
    for (const b of g.buildingsOf(this.pid)) buildings[b.kind + (b.built ? "" : " (building)")] = (buildings[b.kind + (b.built ? "" : " (building)")] ?? 0) + 1;
    const seen: Record<string, number> = {};
    for (const u of this.visibleEnemies()) seen[u.kind] = (seen[u.kind] ?? 0) + 1;
    const known: Record<string, number> = {};
    for (const b of this.knownEnemyBuildings()) known[b.kind] = (known[b.kind] ?? 0) + 1;
    return {
      time: Math.round(g.time), gold: Math.floor(p.gold), lumber: Math.floor(p.wood), food: `${p.food}/${p.foodCap}`,
      upgrades: [...p.ups], researching: (Object.keys(UPGRADES) as UpgradeKind[]).filter((u) => g.researching(this.pid, u)),
      units, buildings, army_strength: +AI.value(this.army()).toFixed(1),
      wave: this.wave.size ? { units: this.wave.size, strength: +AI.value(this.army().filter((u) => this.wave.has(u.id))).toFixed(1), heading_to: this.waveTarget ? this.describeSpot(this.waveTarget) : null, retreating: this.retreating } : null,
      enemy_units_in_sight: seen, enemy_buildings_known: known,
      enemy_army_strength_estimate: +this.enemyStrength.toFixed(1),
      base_under_attack: g.time - this.underAttackAt < 10,
      waves_sent: this.waves,
      home_mine_gold: Math.round(this.bestMine(g.buildingsOf(this.pid, "townhall")[0] ?? null)?.gold ?? 0),
      expanded: this.expanded,
      recent: this.log.slice(-6).map((e) => `${fmtTime(e.t)} ${e.text}`),
    };
  }
}

export function centroid(us: { x: number; y: number }[]): [number, number] {
  return [us.reduce((s, u) => s + u.x, 0) / us.length, us.reduce((s, u) => s + u.y, 0) / us.length];
}
function nearest<T extends { x: number; y: number }>(xs: T[], x: number, y: number): T | undefined {
  return xs.slice().sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
}
function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const vx = bx - ax, vy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(px - ax - vx * t, py - ay - vy * t);
}
export function describe(us: Unit[]): string {
  const c: Record<string, number> = {};
  for (const u of us) c[u.kind] = (c[u.kind] ?? 0) + 1;
  return Object.entries(c).map(([k, n]) => `${n} ${n === 1 ? UNITS[k as UnitKind].name.toLowerCase() : UNITS[k as UnitKind].plural.toLowerCase()}`).join(", ");
}
export const fmtTime = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
