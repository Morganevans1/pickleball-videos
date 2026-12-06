// The Claude commander: an optional layer on top of the built-in AI. About once a minute (and after
// big moments) it shows Claude what the enemy side knows and asks for a strategy: posture, what to
// build, the army mix, research, where to strike. The built-in AI still runs every unit, so the
// game never waits on Claude and plays on unchanged if Claude is unavailable.
//
// Calls are bounded: the player opts in, each call uses the quick model, there is a cap per battle,
// a minimum gap between calls, and the first error that says Claude isn't available switches it off.

import { ALL_BUILDINGS, BUILDINGS, BuildingKind, DifficultyStats, UNITS, UPGRADES, UnitKind, UpgradeKind } from "./data";
import { AI, Posture, Strategy, TargetKind, fmtTime } from "./ai";
import { GEvent, Game } from "./world";

export interface SampleFn {
  (input: string | { role: "user" | "assistant"; content: string }[], opts?: Record<string, unknown>): Promise<{ text: string; truncated: boolean }>;
  json<T = unknown>(input: string, opts?: Record<string, unknown>): Promise<T>;
}

export interface CommanderUI {
  status(state: "thinking" | "ready" | "off", text: string): void;
  say(text: string): void;
}

const HIDE = new Set(["not_granted", "sampling_disabled", "not_declared", "capability_disabled", "capability_removed"]);
const POSTURES: Posture[] = ["economy", "defend", "attack", "harass"];
const TARGETS: TargetKind[] = ["base", "army", "workers", "expansion", "nearest"];
const COMBAT: UnitKind[] = ["swordsman", "archer", "rider", "catapult"];

export const MAX_CALLS = 15;

export class Commander {
  calls = 0;
  busy = false;
  off = false;
  intent = "";
  private lastAt = -999; // game time of the last answer
  private lastReal = -1e9;
  private errors = 0;
  private urgent = "";
  private history: string[] = [];
  private ctl: AbortController | null = null;

  constructor(private sample: SampleFn, private g: Game, private ai: AI, private diff: DifficultyStats, private ui: CommanderUI, private enemyName: string) {}

  /** Called every frame. Decides whether it's time to ask. */
  update() {
    if (this.off || this.busy || this.g.over || this.calls >= MAX_CALLS) return;
    const t = this.g.time, now = performance.now();
    const due = this.calls === 0 ? t >= 40 : t - this.lastAt >= 60;
    const urgent = this.urgent && t - this.lastAt >= 30;
    if ((due || urgent) && now - this.lastReal > 25000) void this.consult(urgent && !due ? this.urgent : "regular review");
  }

  /** Big moments make the next call come sooner. */
  onEvent(e: GEvent) {
    const me = this.ai.pid;
    if (e.t === "fx" && e.fx === "collapse") this.urgent = e.owner === me ? `you just lost a ${BUILDINGS[e.kind as BuildingKind]?.name ?? "building"}` : `you just destroyed an enemy ${BUILDINGS[e.kind as BuildingKind]?.name ?? "building"}`;
    if (e.t === "fx" && e.fx === "built" && e.owner !== me && e.kind === "tower") this.urgent ||= "the enemy finished a watch tower";
  }

  stop() {
    this.off = true;
    this.ctl?.abort();
  }

  private prompt(reason: string): string {
    const s = this.ai.summary();
    const units = (Object.keys(UNITS) as UnitKind[]).map((k) => {
      const u = UNITS[k];
      return `- ${k}: ${u.cost.gold} gold, ${u.cost.wood} lumber; hp ${u.hp}, armour ${u.armor}, damage ${u.damage}, range ${u.range}${u.requires ? `; needs ${u.requires}` : ""}${u.trainedAt !== "barracks" && k !== "worker" ? `; trained at ${u.trainedAt}` : ""}`;
    }).join("\n");
    const buildings = ALL_BUILDINGS.map((k) => `${k} (${BUILDINGS[k].cost.gold}g/${BUILDINGS[k].cost.wood}w${BUILDINGS[k].requires ? `, needs ${BUILDINGS[k].requires}` : ""})`).join(", ");
    return [
      `You are the war commander of the ${this.enemyName}, the computer side in Elderford, a medieval real-time strategy game. A built-in AI runs every unit, builds and fights; you only set its strategy. You are consulted about once a minute. Reply with only one JSON object.`,
      ``,
      `Rules in brief: gold comes from mines, lumber from trees. Farms give 5 food and town halls 4; every unit costs 1 food; the cap is 60.`,
      `Units:\n${units}`,
      `Buildings: ${buildings}. A second town hall can be built near the rich gold mine in the middle of the river.`,
      `Upgrades: arrows (+2 archer and tower damage, at the mill), blades (+2 swordsman and rider damage, at the forge), armor (+2 armour for swordsmen, archers and riders, at the forge).`,
      `Matchups: archers shred slow melee from range but die to riders; riders run down archers and catapults; swordsmen hold a line cheaply; catapults crack towers, buildings and tight clumps but are helpless up close.`,
      `Your side's speed is "${this.diff.name}". The map: your base is in the north-east, the enemy's in the south-west, a river between with two fords and a rich mine in the middle.`,
      ``,
      `Your earlier plans: ${this.history.length ? this.history.slice(-3).join(" | ") : "none yet"}`,
      `Why you are being asked now: ${reason}.`,
      `What your side knows (time in seconds; you only know what your units have seen):`,
      JSON.stringify(s),
      ``,
      `Reply with exactly these keys:`,
      `{"intent": "your plan in at most 12 words", "posture": "economy | defend | attack | harass", "build": [up to 3 building kinds to add, first is built first, or []], "mix": {"swordsman": 0-5, "archer": 0-5, "rider": 0-5, "catapult": 0-5}, "research": [upgrade kinds in priority order], "target": "base | army | workers | expansion | nearest", "workers": 8-22, "attack_now": true or false, "retreat": true or false, "taunt": "at most 14 words to the enemy player, in character as the Red Baron, or an empty string"}`,
      `Example: {"intent":"Mass archers behind swords, then hit their mine","posture":"economy","build":["mill","farm"],"mix":{"swordsman":3,"archer":3,"rider":0,"catapult":0},"research":["arrows","armor"],"target":"workers","workers":14,"attack_now":false,"retreat":false,"taunt":"Your little farms will make fine kindling."}`,
    ].join("\n");
  }

  private async consult(reason: string) {
    this.busy = true;
    this.calls++;
    this.urgent = "";
    this.lastReal = performance.now();
    this.ui.status("thinking", "Claude is reading the battlefield…");
    const ctl = new AbortController();
    this.ctl = ctl;
    try {
      const r = await this.sample.json<Record<string, unknown>>(this.prompt(reason), { modelTier: "quick", signal: ctl.signal, cache: false });
      if (this.off || this.g.over) return;
      this.apply(r);
      this.errors = 0;
    } catch (err) {
      const code = (err as { code?: string })?.code ?? "upstream_error";
      if (code === "cancelled") return;
      if (HIDE.has(code)) { this.off = true; this.ui.status("off", "Claude isn't available here, so the built-in commander plays on alone."); return; }
      if (code === "rate_limited" || code === "session_expired") { this.off = true; this.ui.status("off", code === "rate_limited" ? "Claude is out of capacity for now; the built-in commander takes over." : "Sign in again to use Claude; the built-in commander takes over."); return; }
      this.errors++;
      if (this.errors >= 3) { this.off = true; this.ui.status("off", "Claude stopped answering; the built-in commander takes over."); return; }
      this.ui.status("ready", this.intent || "Waiting for orders…");
    } finally {
      this.busy = false;
      this.lastAt = this.g.time;
      this.ctl = null;
      if (!this.off && this.calls >= MAX_CALLS) this.ui.status("ready", `${this.intent} (Claude's last order for this battle)`);
    }
  }

  private apply(r: Record<string, unknown>) {
    if (!r || typeof r !== "object") return;
    const cur = this.ai.strategy;
    const next: Strategy = { ...cur, mix: { ...cur.mix }, build: [...cur.build], research: [...cur.research] };
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const posture = str(r.posture).toLowerCase() as Posture;
    if (POSTURES.includes(posture)) next.posture = posture;
    if (Array.isArray(r.build)) {
      const alias: Record<string, BuildingKind> = { "lumber mill": "mill", lumbermill: "mill", "town hall": "townhall", "watch tower": "tower", watchtower: "tower", blacksmith: "forge" };
      const kinds = r.build.map((b) => { const k = str(b).toLowerCase(); return alias[k] ?? k; }).filter((k): k is BuildingKind => (ALL_BUILDINGS as string[]).includes(k));
      next.build = kinds.slice(0, 3);
    }
    if (r.mix && typeof r.mix === "object") {
      const mix: Partial<Record<UnitKind, number>> = {};
      for (const k of COMBAT) {
        const v = Number((r.mix as Record<string, unknown>)[k]);
        if (Number.isFinite(v)) mix[k] = Math.max(0, Math.min(5, Math.round(v)));
      }
      if (Object.values(mix).some((v) => v > 0)) next.mix = mix;
    }
    if (Array.isArray(r.research)) {
      const ups = r.research.map((u) => str(u).toLowerCase()).filter((u): u is UpgradeKind => u in UPGRADES);
      if (ups.length) next.research = [...new Set(ups)];
    }
    const target = str(r.target).toLowerCase() as TargetKind;
    if (TARGETS.includes(target)) next.target = target;
    const w = Number(r.workers);
    if (Number.isFinite(w)) next.workers = Math.max(6, Math.min(24, Math.round(w)));
    if (r.attack_now === true) next.attackNow = true;
    if (r.retreat === true) next.retreat = true;
    this.ai.strategy = next;
    const intent = str(r.intent).slice(0, 110) || `${next.posture} posture`;
    this.intent = intent;
    this.history.push(`${fmtTime(this.g.time)} ${intent}`);
    this.ai.note(`Commander: ${intent}`);
    this.ui.status("ready", intent);
    const taunt = str(r.taunt).slice(0, 140);
    if (taunt) this.ui.say(taunt);
  }
}

/** The after-action report, asked for when the player clicks the button on the end screen. */
export function debriefPrompt(won: boolean, minutes: string, stats: string, chronicle: string[]): string {
  return [
    `You are a veteran war chronicler. A player has just ${won ? "won" : "lost"} a ${minutes}-long battle in Elderford, a medieval real-time strategy game, against the computer's Red Barony.`,
    `Write a short after-action report for the player: what decided the battle, one thing they did well, and two concrete, specific tips for next time. Under 170 words, plain prose with the tips as two lines starting with "•". No headings, no markdown.`,
    ``,
    `Final tallies:\n${stats}`,
    ``,
    `Chronicle of the battle (time, event):\n${chronicle.slice(-70).join("\n")}`,
  ].join("\n");
}
