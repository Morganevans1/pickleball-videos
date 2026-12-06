// Elderford: the page. Loads the sprites, runs the title screen over a computer-vs-computer battle,
// then the player's battle: a fixed-step simulation at 20 ticks a second, drawn every frame.

import { frameAt } from "../art/bake";
import { AI, fmtTime } from "./ai";
import { Assets, bakeAll } from "./assets";
import { Sfx, Sound } from "./audio";
import { Commander, MAX_CALLS, SampleFn, debriefPrompt } from "./commander";
import { BUILDINGS, BuildingKind, DIFFICULTIES, DT, Difficulty, MAP, TILE, UnitKind } from "./data";
import { idx } from "./map";
import { UI } from "./ui";
import { View } from "./view";
import { GEvent, Game } from "./world";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const COLORS = ["#2f6fe0", "#d0352b"];
const NAMES = ["You", "Red Barony"];
type State = "loading" | "title" | "brief" | "play" | "paused" | "end";

class App {
  game!: Game;
  view!: View;
  ui!: UI;
  assets!: Assets;
  sound = new Sound();
  state: State = "loading";
  attract = true;
  ais: AI[] = [];
  commander: Commander | null = null;
  sample: SampleFn | null = null;
  difficulty: Difficulty = "knight";
  useClaude = false;
  speed = 1;
  private acc = 0;
  private last = performance.now();
  private mmAt = 0;
  private endAt = 0;
  private chronicle: string[] = [];
  private aiLogSeen = 0;
  private workBeat = new Map<number, number>();
  private focus: [number, number] = [32, 32];
  private focusAt = 0;
  private seed = 1;

  async start() {
    this.loadPrefs();
    // ask the page runtime whether Claude can be asked; no answer means the feature stays hidden
    void this.findClaude();
    const canvas = $("view") as HTMLCanvasElement;
    const gen = bakeAll();
    const fill = $("load-fill");
    for (;;) {
      const t0 = performance.now();
      let r = gen.next();
      while (!r.done && performance.now() - t0 < 30) r = gen.next();
      if (r.done) { this.assets = r.value; break; }
      fill.style.width = `${(r.value * 100).toFixed(1)}%`;
      await new Promise((res) => requestAnimationFrame(res));
    }
    fill.style.width = "100%";
    this.view = new View(canvas, this.assets);
    this.ui = new UI(this);
    this.bindScreens();
    window.addEventListener("resize", () => this.view.resize());
    this.newGame(true);
    this.show("title");
    requestAnimationFrame((t) => this.frame(t));
  }

  private loadPrefs() {
    try {
      const d = localStorage.getItem("elderford.difficulty");
      if (d && d in DIFFICULTIES) this.difficulty = d as Difficulty;
      this.useClaude = localStorage.getItem("elderford.claude") === "1";
    } catch { /* storage may be unavailable */ }
  }
  private savePref(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }

  private async findClaude() {
    const w = window as unknown as { claude?: { use(name: string): Promise<unknown> } };
    if (!w.claude?.use) return;
    try {
      const s = (await w.claude.use("sample")) as SampleFn | null;
      if (!s) return;
      this.sample = s;
      $("claude-row").hidden = false;
      ($("claude-on") as HTMLInputElement).checked = this.useClaude;
      $("debrief-wrap").hidden = false;
    } catch { /* no Claude here */ }
  }

  playing() { return this.state === "play"; }

  // ---------- games ----------

  newGame(attract: boolean) {
    this.attract = attract;
    this.seed = (this.seed * 7919 + 13) % 100000;
    const diff = DIFFICULTIES[this.difficulty];
    this.game = new Game({ seed: this.seed, names: NAMES, colors: COLORS, ai: [attract, true] });
    this.ais = attract
      ? [new AI(this.game, 0, DIFFICULTIES.knight), new AI(this.game, 1, DIFFICULTIES[this.seed % 2 ? "warlord" : "knight"])]
      : [new AI(this.game, 1, diff)];
    this.commander?.stop();
    this.commander = null;
    this.chronicle = [];
    this.aiLogSeen = 0;
    this.acc = 0;
    this.endAt = 0;
    this.workBeat.clear();
    const app = $("app");
    app.classList.toggle("attract", attract);
    this.view.setGame(this.game, 0);
    this.ui.reset();
    this.ui.reveal = attract;
    requestAnimationFrame(() => {
      this.view.resize();
      this.view.setZoom(this.view.defaultZoom());
      const s = this.game.map.starts[0];
      if (attract) { this.focus = [MAP / 2, MAP / 2]; this.view.centerOn(MAP / 2, MAP / 2); }
      else this.view.centerOn(s.camera[0], s.camera[1]);
    });
    const cm = $("cmdr");
    cm.hidden = true;
    if (!attract && this.useClaude && this.sample) {
      const ai = this.ais[0];
      this.commander = new Commander(this.sample, this.game, ai, diff, {
        status: (state, text) => {
          cm.hidden = false;
          cm.className = state;
          cm.querySelector(".what")!.textContent = text;
          ($("cmdr-off") as HTMLButtonElement).hidden = state === "off";
        },
        say: (text) => this.ui.taunt("The Red Baron", text),
      }, NAMES[1]);
      cm.hidden = false;
      cm.className = "";
      cm.querySelector(".what")!.textContent = `Watching… (first orders at about 0:40, at most ${MAX_CALLS} per battle)`;
      ($("cmdr-off") as HTMLButtonElement).hidden = false;
    }
  }

  // ---------- the loop ----------

  private frame(t: number) {
    const dt = Math.min(0.1, (t - this.last) / 1000);
    this.last = t;
    const g = this.game;
    const running = this.state === "play" || (this.attract && (this.state === "title" || this.state === "brief"));
    if (running && !g.over) {
      this.acc += dt * (this.attract ? 1.6 : this.speed);
      let n = 0;
      while (this.acc >= DT && n < 8) {
        g.step();
        for (const ai of this.ais) ai.update();
        this.drain();
        this.acc -= DT;
        n++;
      }
      if (n === 8) this.acc = 0;
    }
    if (this.commander && this.state === "play") this.commander.update();
    if (this.attract) this.attractCamera(dt);
    const alpha = running ? Math.min(1, this.acc / DT) : 1;
    const ov = this.ui.frame(dt);
    if (this.state === "play" || this.attract) this.workEffects(alpha);
    this.view.draw(alpha, ov, running ? dt : 0);
    if (!this.attract && t - this.mmAt > 120) { this.mmAt = t; this.ui.drawMinimap(); }
    // the end of a battle
    if (g.over) {
      if (this.attract && t - this.endAt > 6000 && this.endAt) { this.newGame(true); this.endAt = 0; }
      else if (!this.endAt) this.endAt = t;
      if (!this.attract && this.state === "play" && t - this.endAt > 2200) this.showEnd();
    } else if (this.attract && g.time > 900) this.newGame(true);
    requestAnimationFrame((tt) => this.frame(tt));
  }

  /** Hand this tick's events to the effects, the sound, the messages and the commander. */
  private drain() {
    const g = this.game;
    for (const e of g.events) {
      this.view.onEvent(e);
      this.soundFor(e);
      if (!this.attract && e.t === "alert" && e.owner === 0) this.ui.onAlert(e);
      this.commander?.onEvent(e);
      if (!this.attract) this.chronicleFor(e);
    }
    g.events.length = 0;
    if (!this.attract) {
      const log = this.ais[0].log;
      const fresh = log.filter((l) => l.t > this.aiLogSeen);
      for (const l of fresh) this.chronicle.push(`${fmtTime(l.t)} Enemy: ${l.text}`);
      if (fresh.length) this.aiLogSeen = fresh[fresh.length - 1].t;
    }
  }

  private chronicleFor(e: GEvent) {
    const t = fmtTime(this.game.time);
    if (e.t === "alert" && e.owner === 0 && !/^Not enough|^Can't|^Too close|^Something|^The queue|^Busy|^Needs|reach/.test(e.text)) {
      const prev = this.chronicle[this.chronicle.length - 1];
      if (!prev || !prev.endsWith(e.text)) this.chronicle.push(`${t} ${e.text}`);
    }
    if (e.t === "fx" && e.fx === "collapse") this.chronicle.push(`${t} ${e.owner === 0 ? "You lost" : "You razed the enemy's"} ${BUILDINGS[e.kind as BuildingKind]?.name ?? "building"}`);
    if (e.t === "fx" && e.fx === "built" && e.owner === 0) this.chronicle.push(`${t} You finished a ${BUILDINGS[e.kind as BuildingKind]?.name}`);
    if (e.t === "fx" && e.fx === "trained" && e.owner === 0 && e.kind !== "worker") {
      const n = this.chronicle.length;
      const line = `${t} You trained a ${e.kind}`;
      if (!this.chronicle.slice(Math.max(0, n - 3)).includes(line)) this.chronicle.push(line);
    }
    if (this.chronicle.length > 200) this.chronicle.splice(0, this.chronicle.length - 200);
  }

  /** Where on screen something happened, as stereo pan and loudness. */
  private where(x: number, y: number): [number, number] {
    const v = this.view;
    const [sx, sy] = v.toScreen(x * TILE, y * TILE);
    const w = v.canvas.clientWidth, h = v.canvas.clientHeight;
    const dx = sx < 0 ? -sx : sx > w ? sx - w : 0, dy = sy < 0 ? -sy : sy > h ? sy - h : 0;
    const off = Math.hypot(dx, dy) / Math.max(w, h);
    const vol = Math.max(0, 1 - off * 2.2) * (this.attract ? 0.35 : 1);
    return [(sx / w) * 2 - 1, vol];
  }

  private soundFor(e: GEvent) {
    if (e.t !== "fx") return;
    const s = this.sound;
    if (!s.ctx) return;
    const visible = this.attract || this.game.players[0].vis[idx(Math.max(0, Math.min(MAP - 1, Math.floor(e.x))), Math.max(0, Math.min(MAP - 1, Math.floor(e.y))))];
    const mine = e.owner === 0 && !this.attract;
    if (!visible && !mine) return;
    const [pan, vol] = this.where(e.x, e.y);
    const at = (name: Sfx, v = 1, gap?: number) => s.play(name, pan, vol * v, gap);
    switch (e.fx) {
      case "swing": at("swing", 0.5, 0.08); break;
      case "hit": at(e.kind === "arrow" ? "arrowHit" : e.kind === "building" ? "chop" : e.kind === "worker" ? "chop" : "clash", 0.7, 0.07); break;
      case "shoot": at(e.kind === "tower" ? "tower" : "shoot", 0.6, 0.08); break;
      case "launch": at("launch", 0.8, 0.2); break;
      case "impact": at("impact", 0.9, 0.15); break;
      case "death": at("death", 0.7, 0.12); break;
      case "collapse": at("collapse", 1, 0.3); break;
      case "felled": at("felled", 0.6, 0.3); break;
      case "deposit": if (mine) at("deposit", 0.35, 0.15); break;
      case "minegold": at("coins", 0.35, 0.25); break;
      case "place": at("place", 0.8); break;
      case "built": if (mine) s.play("built", 0, 0.8, 0.5); break;
      case "trained": if (mine) s.play("trained", pan, 0.6, 0.3); break;
      case "research": if (mine) s.play("research", 0, 0.8, 0.5); break;
      default: break;
    }
  }

  /** Workers' axes and hammers land on their animation's beat: chips fly and you hear it. */
  private workEffects(alpha: number) {
    const g = this.game, now = g.time + alpha * DT;
    for (const u of g.units) {
      if (u.kind !== "worker" || !u.working || u.hidden) continue;
      if (!this.attract && !g.players[0].vis[idx(u.tx, u.ty)]) continue;
      const s = this.assets.units[u.kind as UnitKind], a = s.anims[u.working];
      if (!a?.hit) continue;
      const f = frameAt(a, Math.max(0, now - u.animStart), 0);
      const beat = Math.floor(Math.max(0, now - u.animStart) * a.fps / a.frames);
      if (f === a.hit && this.workBeat.get(u.id) !== beat) {
        this.workBeat.set(u.id, beat);
        const [pan, vol] = this.where(u.x, u.y);
        this.sound.play(u.working === "chop" ? "chop" : "hammer", pan, vol * 0.45, 0.05);
        if (u.working === "chop") {
          const d = (u.dir / 16) * Math.PI * 2;
          this.view.onEvent({ t: "fx", fx: "chop", x: u.x + Math.cos(d) * 0.5, y: u.y + Math.sin(d) * 0.5, owner: u.owner });
        }
      }
    }
  }

  /** On the title screen the camera drifts toward wherever the fighting is. */
  private attractCamera(dt: number) {
    const g = this.game, v = this.view;
    if (g.time > this.focusAt) {
      this.focusAt = g.time + 9;
      const army = g.units.filter((u) => u.kind !== "worker" && !u.hidden);
      let best: [number, number] | null = null, bestN = 0;
      for (const u of army) {
        const n = army.filter((w) => w.owner !== u.owner && Math.hypot(w.x - u.x, w.y - u.y) < 7).length;
        if (n > bestN) { bestN = n; best = [u.x, u.y]; }
      }
      if (!best) {
        const bs = g.buildings;
        const b = bs[Math.floor(Math.random() * bs.length)];
        best = b ? [b.cx, b.cy + 2] : [MAP / 2, MAP / 2];
      }
      this.focus = best;
    }
    const tx = this.focus[0] * TILE - v.vw / 2, ty = this.focus[1] * TILE - v.vh / 2;
    const k = 1 - Math.exp(-dt * 0.5);
    v.camX += (tx - v.camX) * k; v.camY += (ty - v.camY) * k;
    v.clampCamera();
  }

  // ---------- screens ----------

  private show(s: State) {
    this.state = s;
    for (const id of ["s-loading", "s-title", "s-brief", "s-pause", "s-end", "s-howto"]) $(id).classList.remove("show");
    const map: Partial<Record<State, string>> = { title: "s-title", brief: "s-brief", paused: "s-pause", end: "s-end" };
    if (map[s]) $(map[s]!).classList.add("show");
  }

  openMenu() {
    if (this.state === "play") { this.show("paused"); this.syncOptions(); }
    else if (this.state === "paused") this.show("play");
  }

  private syncOptions() {
    const seg = (id: string, v: string) => { for (const b of $(id).querySelectorAll<HTMLButtonElement>("button")) b.classList.toggle("on", b.dataset.v === v); };
    seg("opt-sfx", this.sound.sfxOn ? "1" : "0");
    seg("opt-music", this.sound.musicOn ? "1" : "0");
    seg("opt-speed", String(this.speed));
  }

  private bindScreens() {
    const diffs = $("diffs");
    for (const d of Object.values(DIFFICULTIES)) {
      const el = document.createElement("button");
      el.className = "diff" + (d.id === this.difficulty ? " on" : "");
      el.innerHTML = `<b></b><span></span>`;
      el.querySelector("b")!.textContent = d.name;
      el.querySelector("span")!.textContent = d.blurb;
      el.addEventListener("click", () => {
        this.sound.unlock(); this.sound.play("click");
        this.difficulty = d.id;
        this.savePref("elderford.difficulty", d.id);
        for (const x of diffs.children) x.classList.toggle("on", x === el);
      });
      diffs.appendChild(el);
    }
    ($("claude-on") as HTMLInputElement).addEventListener("change", (e) => {
      this.useClaude = (e.target as HTMLInputElement).checked;
      this.savePref("elderford.claude", this.useClaude ? "1" : "0");
    });
    $("start-btn").addEventListener("click", () => { this.sound.unlock(); this.sound.play("click"); this.show("brief"); });
    $("howto-btn").addEventListener("click", () => { this.sound.unlock(); $("s-howto").classList.add("show"); });
    $("pause-howto").addEventListener("click", () => $("s-howto").classList.add("show"));
    for (const b of document.querySelectorAll<HTMLElement>("[data-close]")) b.addEventListener("click", () => b.closest(".screen")!.classList.remove("show"));
    $("brief-go").addEventListener("click", () => {
      this.sound.unlock(); this.sound.play("trained");
      this.newGame(false);
      this.show("play");
      this.ui.message("Raze every building of the Red Barony.", "good", 6);
    });
    $("resume-btn").addEventListener("click", () => this.show("play"));
    $("restart-btn").addEventListener("click", () => { this.newGame(false); this.show("play"); });
    $("quit-btn").addEventListener("click", () => this.toTitle());
    $("again-btn").addEventListener("click", () => { this.newGame(false); this.show("play"); });
    $("menu2-btn").addEventListener("click", () => this.toTitle());
    $("cmdr-off").addEventListener("click", () => {
      this.commander?.stop();
      const cm = $("cmdr");
      cm.className = "off";
      cm.querySelector(".what")!.textContent = "Stopped. The built-in commander plays on alone.";
      ($("cmdr-off") as HTMLButtonElement).hidden = true;
    });
    for (const [id, fn] of [
      ["opt-sfx", (v: string) => this.sound.setSfx(v === "1")],
      ["opt-music", (v: string) => this.sound.setMusic(v === "1")],
      ["opt-speed", (v: string) => { this.speed = Number(v); }],
    ] as [string, (v: string) => void][]) {
      for (const b of $(id).querySelectorAll<HTMLButtonElement>("button")) b.addEventListener("click", () => { fn(b.dataset.v!); this.syncOptions(); this.sound.play("click"); });
    }
    $("debrief-btn").addEventListener("click", () => void this.debrief());
    // the first click anywhere may start the sound
    window.addEventListener("pointerdown", () => this.sound.unlock(), { once: true });
  }

  private toTitle() {
    this.newGame(true);
    this.show("title");
  }

  private showEnd() {
    const g = this.game, won = g.over?.winner === 0;
    this.show("end");
    this.sound.play(won ? "victory" : "defeat", 0, 1, 1);
    const title = $("end-title");
    title.textContent = won ? "Victory" : "Defeat";
    title.className = "end-title " + (won ? "win" : "lose");
    $("end-sub").textContent = won
      ? `The Red Barony is broken after ${fmtTime(g.time)}. The ford is yours.`
      : `Your last hall fell after ${fmtTime(g.time)}. The Red Barony holds the valley.`;
    const [a, b] = g.players.map((p) => p.stats);
    const rows: [string, number | string, number | string][] = [
      ["Units trained", a.trained, b.trained], ["Units lost", a.lost, b.lost], ["Enemies slain", a.kills, b.kills],
      ["Buildings raised", a.built, b.built], ["Buildings razed", a.razed, b.razed],
      ["Gold mined", a.gold, b.gold], ["Lumber cut", a.wood, b.wood],
    ];
    const tally = $("tally");
    tally.innerHTML = `<tr><th></th><th>You</th><th>Red Barony</th></tr>`;
    for (const [k, x, y] of rows) {
      const tr = document.createElement("tr");
      for (const v of [k, x, y]) { const td = document.createElement("td"); td.textContent = typeof v === "number" ? v.toLocaleString("en") : v; tr.appendChild(td); }
      tally.appendChild(tr);
    }
    const db = $("debrief");
    db.hidden = true; db.textContent = "";
    ($("debrief-btn") as HTMLButtonElement).disabled = false;
    $("debrief-wrap").hidden = !this.sample;
  }

  private async debrief() {
    if (!this.sample) return;
    const g = this.game, won = g.over?.winner === 0;
    const btn = $("debrief-btn") as HTMLButtonElement, out = $("debrief");
    btn.disabled = true;
    out.hidden = false;
    out.textContent = "Claude is reading the chronicle of the battle…";
    const [a, b] = g.players.map((p) => p.stats);
    const stats = Object.entries(a).map(([k, v]) => `${k}: you ${v}, enemy ${(b as Record<string, number>)[k]}`).join("\n")
      + `\nenemy difficulty: ${DIFFICULTIES[this.difficulty].name}${this.commander ? " (commanded by Claude)" : ""}`;
    try {
      await this.sample(debriefPrompt(won, fmtTime(g.time), stats, this.chronicle), { onText: ({ text }: { text: string }) => { out.textContent = text; } });
    } catch (e) {
      const code = (e as { code?: string; text?: string }).code;
      const partial = (e as { text?: string }).text;
      out.textContent = partial ?? "";
      if (code === "not_granted" || code === "sampling_disabled" || code === "not_declared" || code === "capability_disabled") { $("debrief-wrap").hidden = true; return; }
      out.textContent = (partial ? partial + "\n\n" : "") + (code === "rate_limited" ? "Claude is busy right now. Try again in a little while." : "The chronicler lost the thread. Try again.");
      btn.disabled = false;
    }
  }

  // ---------- cheats, for testing ----------

  cheat(code: string) {
    const g = this.game, p = g.players[0];
    const say = (t: string) => this.ui.message(t, "good");
    switch (code) {
      case "midas": p.gold += 5000; p.wood += 5000; say("Your coffers overflow."); break;
      case "farsight": this.ui.reveal = !this.ui.reveal; say(this.ui.reveal ? "The fog lifts." : "The fog returns."); break;
      case "haste": this.speed = this.speed >= 4 ? 1 : 4; say(this.speed > 1 ? "Time runs swift." : "Time runs true."); break;
      case "conquest": for (const bl of g.buildingsOf(1)) g.applyDamage(bl, 99999, null); say("The Barony crumbles."); break;
      case "surrender": for (const bl of g.buildingsOf(0)) g.applyDamage(bl, 99999, null); break;
      default: this.sound.play("error"); break;
    }
  }
}

const app = new App();
(window as unknown as { elderford: App }).elderford = app; // handy for testing from the console
void app.start();
