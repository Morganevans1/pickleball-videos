// The player's side of the game: mouse and keyboard, selection, orders, control groups,
// the command card, the selection panel, the minimap and on-screen messages.
// Touch screens get their own gestures (touch.ts) and a side bar for what the keyboard does.

import { Sheet, sheetCanvas } from "../art/bake";
import { Assets } from "./assets";
import { Sound, Sfx } from "./audio";
import {
  BUILDINGS, BUILD_MENU, BuildingKind, Cost, MAP, TILE, UNITS, UPGRADES, UnitKind, UpgradeKind, armorBonus, damageBonus,
} from "./data";
import { ICONS } from "./icons";
import { idx, inMap } from "./map";
import { Building, GEvent, Game, Mine, Thing, Unit } from "./world";
import { TouchInput } from "./touch";
import { Overlay, View, ZOOMS } from "./view";

export interface Host {
  game: Game;
  view: View;
  sound: Sound;
  assets: Assets;
  playing(): boolean;
  openMenu(): void;
  cheat(code: string): void;
}

type Mode = { t: "move" | "amove" | "patrol" | "repair" | "gather" | "rally" } | { t: "build"; kind: BuildingKind };

interface Btn {
  key: string; // hotkey, as shown
  icon: string; // inline SVG or <img>
  pic?: boolean;
  name: string;
  cost?: Cost;
  blurb?: string;
  why?: string | null; // disabled because…
  on?: boolean;
  run: () => void;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const PID = 0;

// ---------- portraits cut from the sprite sheets ----------

const portraits = new Map<string, string>();
function frameImage(s: Sheet, color: string, anim: string, dir: number): string {
  const key = `${s.art.id}${color}${anim}${dir}`;
  const hit = portraits.get(key);
  if (hit) return hit;
  const q = s.rects[(s.rows[anim] + (s.dirs === 1 ? 0 : dir)) * s.cols];
  const c = document.createElement("canvas");
  c.width = Math.max(1, q.w); c.height = Math.max(1, q.h);
  c.getContext("2d")!.drawImage(sheetCanvas(s, color, "body"), q.sx, q.sy, q.w, q.h, 0, 0, q.w, q.h);
  const url = c.toDataURL();
  portraits.set(key, url);
  return url;
}

const HELD = ["Shift", "Alt", "Control", "Meta", " "];

export class UI {
  sel: number[] = [];
  groups = new Map<number, number[]>();
  page: "main" | "build" = "main";
  mode: Mode | null = null;
  hover = 0;
  lastAlert: [number, number] | null = null;
  reveal = false;
  mx = -1; my = -1; inside = false;
  drag: { x: number; y: number; moved: boolean } | null = null;
  /** The last input was a finger or a pencil: no hover, no edge scrolling, touch wording. */
  touch = false;
  private touchIn: TouchInput;
  private tipTimer = 0;
  private hinted = new Set<string>();
  private pan: { x: number; y: number; cx: number; cy: number } | null = null;
  private keys = new Set<string>();
  /** Modifier keys held down (Shift, Alt, Control, Meta, Space), so they also work with finger taps. */
  private held = new Set<string>();
  private lastClick = { t: 0, id: 0 };
  private rightAt = 0; // when the last right-button press came, to pair it with its contextmenu event
  private ctxAt = 0;
  private space = { at: 0, used: false };
  private wheel = { z0: 0, sum: 0, at: 0, smoothUntil: 0 };
  private lastMouse = { x: -1, y: -1 };
  private touchAt = 0; // when a finger last touched or lifted
  private lastGroupKey = { t: 0, n: 0 };
  private mmDrag = false;
  private cardKeys = new Map<string, Btn>();
  private cardSig = "";
  private infoAt = 0;
  private infoSig = "";
  private tipFor: Btn | null = null;
  private tipEl = $("tip");
  private canvas: HTMLCanvasElement;
  private mm = $("mm") as HTMLCanvasElement;
  private msgs = $("msgs");
  private idleAt = 0;

  constructor(private host: Host) {
    this.canvas = host.view.canvas;
    for (const el of document.querySelectorAll<HTMLElement>("[data-icon]")) el.innerHTML = ICONS[el.dataset.icon!] ?? "";
    this.touchIn = new TouchInput(this, host, () => $("tb-box").classList.toggle("on", this.touchIn.boxMode));
    this.bind();
    this.bindTouchBar();
    // a tablet starts in touch mode, so the title screen and the help show touch controls
    let coarse = false;
    try { coarse = matchMedia("(any-pointer: coarse)").matches || navigator.maxTouchPoints > 0; } catch { /* old browser */ }
    this.setTouch(coarse);
  }

  /** Switch between touch and mouse wording and helpers as the player switches input. */
  setTouch(on: boolean) {
    if (on === this.touch) return;
    this.touch = on;
    $("app").classList.toggle("touch", on);
    if (on) this.inside = this.mode?.t === "build";
    this.cardSig = ""; this.infoSig = "";
  }

  /** A one-time tip for touch players. */
  hint(what: "plan" | "build" | "box") {
    if (!this.touch || this.hinted.has(what)) return;
    this.hinted.add(what);
    const text = { plan: "Tap the plan to build there.", build: "Drag the plan to where it should stand, then tap it to build.", box: "Drag a box around the units you want." }[what];
    this.message(text, "good", 5);
  }

  get g() { return this.host.game; }

  reset() {
    this.sel = []; this.groups.clear(); this.page = "main"; this.mode = null; this.hover = 0; this.lastAlert = null;
    this.cardSig = ""; this.infoSig = ""; this.msgs.innerHTML = ""; this.hideTip();
    this.touchIn.setBoxMode(false);
    this.updateGroups();
  }

  // ---------- messages ----------

  message(html: string, cls = "", life = 4.5) {
    const el = document.createElement("div");
    el.className = `msg ${cls}`;
    el.innerHTML = html;
    this.msgs.appendChild(el);
    while (this.msgs.children.length > 5) this.msgs.firstElementChild!.remove();
    window.setTimeout(() => { el.style.opacity = "0"; window.setTimeout(() => el.remove(), 700); }, life * 1000);
  }

  /** A line from the enemy commander. Its text comes from Claude, so it is set as text, never markup. */
  taunt(who: string, text: string) {
    const el = document.createElement("div");
    el.className = "msg taunt";
    const b = document.createElement("b");
    b.textContent = `${who}: `;
    el.append(b, document.createTextNode(`“${text}”`));
    this.msgs.appendChild(el);
    while (this.msgs.children.length > 5) this.msgs.firstElementChild!.remove();
    window.setTimeout(() => { el.style.opacity = "0"; window.setTimeout(() => el.remove(), 700); }, 7000);
  }

  onAlert(e: Extract<GEvent, { t: "alert" }>) {
    const good = /complete|researched/i.test(e.text);
    if (e.x !== undefined && e.y !== undefined) this.lastAlert = [e.x, e.y];
    const hint = e.urgent && e.x !== undefined ? ` <span class="hint">(${this.touch ? "tap Alert to look" : "Space to look"})</span>` : "";
    this.message(esc(e.text) + hint, e.urgent ? "urgent" : good ? "good" : "");
    if (e.urgent) this.host.sound.play("alert", 0, 0.8, 4);
    else if (!good) this.host.sound.play("error", 0, 0.6, 0.3);
  }

  // ---------- selection helpers ----------

  private selected(): Thing[] {
    const out: Thing[] = [];
    for (const id of this.sel) { const e = this.g.get(id); if (e && (e.owner === PID || this.host.view.visible(e))) out.push(e); }
    return out;
  }
  myUnits(): Unit[] { return this.selected().filter((e): e is Unit => e instanceof Unit && e.owner === PID); }

  select(ids: number[], sound = true) {
    this.sel = ids;
    this.page = "main";
    this.mode = null;
    if (!sound || !ids.length) return;
    const e = this.g.get(ids[0]);
    if (!e) return;
    const s: Sfx = e instanceof Unit ? (e.kind === "worker" ? "selectWorker" : e.kind === "rider" ? "selectRider" : "selectSoldier") : "selectBuilding";
    this.host.sound.play(e.owner === PID ? s : "select", 0, 0.7, 0.05);
  }

  private visibleOnScreen(u: Unit): boolean {
    const v = this.host.view;
    const [sx, sy] = v.toScreen(u.x * TILE, u.y * TILE);
    return sx >= 0 && sy >= 0 && sx <= this.canvas.clientWidth && sy <= this.canvas.clientHeight;
  }

  // ---------- input ----------

  private bind() {
    const c = this.canvas;
    c.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      // An iPad trackpad's two-finger click (and Control-click there) arrives only as this event, with no
      // right-button press before it. Elsewhere it follows the right-button press, which already gave the order.
      if (this.touch || !this.host.playing() || performance.now() - this.rightAt < 700) return;
      this.ctxAt = performance.now();
      const [x, y] = this.local(e);
      this.mx = x; this.my = y; this.inside = true;
      this.rightClick(x, y, this.shift(e));
    });
    c.addEventListener("mousedown", (e) => this.onDown(e));
    window.addEventListener("mousemove", (e) => this.onMove(e));
    window.addEventListener("mouseup", (e) => this.onUp(e));
    c.addEventListener("mouseleave", () => { this.inside = false; });
    c.addEventListener("mouseenter", () => { this.inside = true; });
    c.addEventListener("wheel", (e) => { e.preventDefault(); this.onWheel(e); }, { passive: false });
    // Safari's own pinch events: a pinch on an iPad (or Mac) trackpad zooms. A pinch with fingers on the
    // screen is handled by the touch controls, so it is left alone here.
    let pinch0 = 0;
    const gz = (e: Event) => (e as Event & { scale?: number }).scale ?? 1;
    document.addEventListener("gesturestart", (e) => {
      e.preventDefault();
      pinch0 = this.host.playing() && !this.touchIn.active ? this.host.view.zoom : 0;
    });
    document.addEventListener("gesturechange", (e) => {
      e.preventDefault();
      if (!pinch0 || this.touchIn.active) return;
      this.zoomTo(pinch0 * gz(e));
    });
    document.addEventListener("gestureend", (e) => { e.preventDefault(); pinch0 = 0; });
    window.addEventListener("keydown", (e) => {
      if (HELD.includes(e.key)) this.held.add(e.key);
      this.onKey(e);
    });
    window.addEventListener("keyup", (e) => {
      this.keys.delete(e.key);
      this.held.delete(e.key);
      if (e.key === " ") this.spaceUp();
    });
    window.addEventListener("blur", () => { this.keys.clear(); this.held.clear(); this.inside = false; this.pan = null; });
    // which kind of pointer the player is using right now
    const fingers = () => { this.touchAt = performance.now(); };
    window.addEventListener("pointerup", (e) => { if (e.pointerType !== "mouse") fingers(); }, true);
    window.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse") fingers();
      this.setTouch(e.pointerType !== "mouse");
      if (this.touch && !(e.target as HTMLElement)?.closest?.(".cbtn")) this.hideTip();
    }, true);
    // A mouse or trackpad pointer that moves takes over from the fingers (Safari doesn't always fill in
    // movementX). Browsers may also send a mouse move of their own where a finger tapped: ignore those.
    window.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const m = this.lastMouse, moved = m.x >= 0 && Math.hypot(e.clientX - m.x, e.clientY - m.y) > 3;
      m.x = e.clientX; m.y = e.clientY;
      if (this.touch && moved && performance.now() - this.touchAt > 1000) this.setTouch(false);
    });
    // minimap: click or drag to look; right-click to send the selection; in a target mode, choose a spot
    const mmLook = (e: PointerEvent) => {
      const [tx, ty] = this.mmTile(e);
      this.host.view.centerOn(Math.max(0, Math.min(MAP, tx + 0.5)), Math.max(0, Math.min(MAP, ty + 0.5)));
    };
    this.mm.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (this.touch || !this.host.playing() || performance.now() - this.rightAt < 700) return;
      const [tx, ty] = this.mmTile(e);
      this.orderAt(tx, ty, undefined, this.shift(e));
    });
    this.mm.addEventListener("pointerdown", (e) => {
      if (!this.host.playing()) return;
      e.preventDefault();
      const [tx, ty] = this.mmTile(e);
      if (e.button === 2 || (e.button === 0 && e.altKey)) { this.rightAt = performance.now(); this.orderAt(tx, ty, undefined, this.shift(e)); return; }
      if (e.button !== 0) return;
      if (this.mode && this.mode.t !== "build") { this.execMode(tx, ty, undefined, this.shift(e)); return; }
      this.mmDrag = true;
      try { this.mm.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      mmLook(e);
    });
    this.mm.addEventListener("pointermove", (e) => { if (this.mmDrag) mmLook(e); });
    for (const t of ["pointerup", "pointercancel"]) this.mm.addEventListener(t, () => { this.mmDrag = false; });
    $("idle-btn").addEventListener("click", () => this.nextIdle());
    $("menu-btn").addEventListener("click", () => this.host.openMenu());
    const card = $("card");
    card.addEventListener("mouseleave", () => this.hideTip());
    $("cheat-in").addEventListener("keydown", (e) => {
      const inp = e.target as HTMLInputElement;
      e.stopPropagation();
      if (e.key === "Enter") { this.host.cheat(inp.value.trim().toLowerCase()); inp.value = ""; $("cheat").hidden = true; inp.blur(); }
      if (e.key === "Escape") { inp.value = ""; $("cheat").hidden = true; inp.blur(); }
    });
  }

  private mmTile(e: MouseEvent): [number, number] {
    const r = this.mm.getBoundingClientRect();
    return [Math.floor(((e.clientX - r.left) / r.width) * MAP), Math.floor(((e.clientY - r.top) / r.height) * MAP)];
  }

  private local(e: MouseEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private onDown(e: MouseEvent) {
    if (!this.host.playing() || this.touch) return;
    this.host.sound.unlock();
    const [x, y] = this.local(e);
    this.mx = x; this.my = y; this.inside = true;
    // middle button, or Space held: drag the map
    if (e.button === 1 || (e.button === 0 && this.held.has(" "))) {
      e.preventDefault();
      this.space.used = true;
      this.pan = { x, y, cx: this.host.view.camX, cy: this.host.view.camY };
      return;
    }
    // right button, or Option-click for a trackpad
    if (e.button === 2 || (e.button === 0 && e.altKey)) {
      e.preventDefault();
      if (e.button === 2 && performance.now() - this.ctxAt < 150) return; // its contextmenu event came first and gave the order
      this.rightAt = performance.now();
      this.rightClick(x, y, this.shift(e));
      return;
    }
    if (e.button !== 0) return;
    if (this.mode) {
      const [wx, wy] = this.host.view.toWorld(x, y);
      if (this.mode.t === "build") { this.placeBuilding(this.shift(e)); return; }
      this.execMode(Math.floor(wx / TILE), Math.floor(wy / TILE), this.host.view.pick(x, y, 1), this.shift(e), wx, wy);
      return;
    }
    this.drag = { x, y, moved: false };
  }

  /** A right-click at (x, y): cancel a targeting mode, or give the obvious order. */
  private rightClick(x: number, y: number, queue: boolean) {
    if (this.mode) { this.mode = null; this.cardSig = ""; return; }
    const [wx, wy] = this.host.view.toWorld(x, y);
    this.orderAt(Math.floor(wx / TILE), Math.floor(wy / TILE), this.host.view.pick(x, y, 1), queue, wx, wy);
  }

  /** Is Shift down? Read from the event, and from the keyboard for finger taps, which may not carry it. */
  shift(e?: { shiftKey?: boolean }): boolean { return !!e?.shiftKey || this.held.has("Shift"); }

  /**
   * The wheel. A trackpad's two-finger scroll moves the map; a pinch (which browsers send as a wheel with
   * Ctrl), Option + scroll, or the notches of a mouse wheel zoom. Trackpads are told apart by their small,
   * fractional or sideways steps; once a scroll looks like one, the rest of it pans too.
   */
  private onWheel(e: WheelEvent) {
    if (!this.host.playing()) return;
    this.host.sound.unlock();
    const v = this.host.view, now = performance.now();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.canvas.clientHeight : 1;
    let dx = e.deltaX * unit, dy = e.deltaY * unit;
    const zoomKey = e.ctrlKey || e.metaKey || e.altKey || this.held.has("Alt");
    const smooth = dx !== 0 || dy % 1 !== 0 || Math.abs(dy) < 40 || now < this.wheel.smoothUntil;
    if (smooth && !zoomKey) {
      this.wheel.smoothUntil = now + 350;
      if (this.shift(e) && !dx) { dx = dy; dy = 0; }
      v.camX += (dx * v.dpr) / v.zoom;
      v.camY += (dy * v.dpr) / v.zoom;
      v.clampCamera();
      return;
    }
    const [x, y] = this.local(e);
    if (!smooth) { this.zoomStep(dy < 0 ? 1 : -1, x, y); return; } // a mouse-wheel notch: one step
    // A pinch or an Option-scroll comes as many small steps. Follow the whole movement, as the browsers do for
    // pinches (each 100 of deltaY is a factor of e), and snap to the nearest zoom step.
    const w = this.wheel;
    if (now - w.at > 300) { w.z0 = v.zoom; w.sum = 0; }
    w.at = now;
    w.sum += dy;
    this.zoomTo(w.z0 * Math.exp(-w.sum / (e.ctrlKey ? 100 : 250)), x, y);
  }

  /** Zoom one step in (+1) or out (-1), keeping the point (x, y) on the canvas still. */
  private zoomStep(dir: number, x?: number, y?: number) {
    const v = this.host.view, i = ZOOMS.indexOf(v.zoom);
    const next = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (i < 0 ? 2 : i) + dir))];
    if (next !== v.zoom) v.setZoom(next, x, y);
  }

  /** Zoom to the step nearest `want`, keeping the point (x, y) still (by default, the one under the pointer). */
  private zoomTo(want: number, x = this.inside ? this.mx : undefined, y = this.inside ? this.my : undefined) {
    const v = this.host.view;
    const z = ZOOMS.reduce((best, k) => (Math.abs(Math.log(k / want)) < Math.abs(Math.log(best / want)) ? k : best), ZOOMS[0]);
    if (z !== v.zoom) v.setZoom(z, x, y);
  }

  /** Space let go: a quick tap that didn't drag the map looks at the latest alert. */
  private spaceUp() {
    const s = this.space;
    if (!s.used && performance.now() - s.at < 500 && this.host.playing() && this.lastAlert) this.host.view.centerOn(this.lastAlert[0], this.lastAlert[1]);
    s.used = true;
    if (this.pan && !this.drag) this.pan = null;
  }

  private onMove(e: MouseEvent) {
    if (this.touch) return;
    const [x, y] = this.local(e);
    this.mx = x; this.my = y;
    if (this.pan) {
      const v = this.host.view;
      v.camX = this.pan.cx - ((x - this.pan.x) * v.dpr) / v.zoom;
      v.camY = this.pan.cy - ((y - this.pan.y) * v.dpr) / v.zoom;
      v.clampCamera();
    }
    if (this.drag && Math.hypot(x - this.drag.x, y - this.drag.y) > 5) this.drag.moved = true;
  }

  private onUp(e: MouseEvent) {
    if (this.pan && (e.button === 1 || e.button === 0)) { this.pan = null; return; }
    if (e.button !== 0 || !this.drag) return;
    const d = this.drag;
    this.drag = null;
    if (!this.host.playing()) return;
    const [x, y] = this.local(e);
    const shift = this.shift(e);
    if (d.moved) { this.boxSelect(d.x, d.y, x, y, shift); return; }
    const t = this.host.view.pick(x, y, 1);
    if (!t) { if (!shift) this.select([]); return; }
    const now = performance.now();
    const dbl = now - this.lastClick.t < 320 && this.lastClick.id === t.id;
    this.lastClick = { t: now, id: t.id };
    if ((dbl || e.ctrlKey) && t instanceof Unit && t.owner === PID) { this.selectKind(t); return; }
    if (shift && t instanceof Unit && t.owner === PID) { this.toggle(t); return; }
    this.select([t.id]);
  }

  /** Shift-click or Shift-tap on one of your units: add it to the selected units, or take it out. */
  toggle(t: Unit) {
    if (this.myUnits().length !== this.sel.length) { this.select([t.id]); return; }
    const has = this.sel.includes(t.id);
    this.select(has ? this.sel.filter((i) => i !== t.id) : [...this.sel, t.id], !has);
  }

  /** Every unit of this one's kind that is on screen. */
  selectKind(t: Unit) {
    this.select(this.g.units.filter((u) => u.owner === PID && u.kind === t.kind && !u.hidden && this.visibleOnScreen(u)).map((u) => u.id));
  }

  boxSelect(x0: number, y0: number, x1: number, y1: number, add: boolean) {
    const v = this.host.view;
    const [ax, ay] = v.toWorld(Math.min(x0, x1), Math.min(y0, y1)), [bx, by] = v.toWorld(Math.max(x0, x1), Math.max(y0, y1));
    let us = this.g.units.filter((u) => {
      if (u.owner !== PID || u.hidden) return false;
      const [fx, fy] = v.unitFeet(u, 1);
      return fx >= ax - 6 && fx <= bx + 6 && fy - 16 >= ay - 16 && fy - 16 <= by + 6;
    });
    if (us.some((u) => u.kind !== "worker")) us = us.filter((u) => u.kind !== "worker");
    let ids = us.map((u) => u.id);
    if (add && this.myUnits().length === this.sel.length) ids = [...new Set([...this.sel, ...ids])];
    this.select(ids.slice(0, 40));
  }

  /** Right-click: the obvious order for whatever is selected. */
  orderAt(tx: number, ty: number, target: Thing | undefined, queue: boolean, wx?: number, wy?: number) {
    if (!inMap(tx, ty)) return;
    const g = this.g, v = this.host.view;
    const units = this.myUnits();
    const px = wx ?? (tx + 0.5) * TILE, py = wy ?? (ty + 0.5) * TILE;
    if (units.length) {
      const enemy = target && target.owner !== PID && target.owner !== -1;
      const tree = g.map.wood[idx(tx, ty)] > 0 && g.players[PID].explored[idx(tx, ty)];
      const work = units.some((u) => u.kind === "worker") && (target instanceof Mine || tree || (target instanceof Building && target.owner === PID));
      g.cmdSmart(PID, units.map((u) => u.id), tx, ty, target, queue);
      v.ping(px, py, enemy ? "#ff5a4a" : work ? "#f2d36a" : "#6cf06c");
      this.host.sound.play("ack", 0, 0.7);
      return;
    }
    const bs = this.selected().filter((e): e is Building => e instanceof Building && e.owner === PID && !!e.stats.trains);
    if (bs.length) {
      g.cmdRally(PID, bs.map((b) => b.id), tx, ty);
      v.ping(px, py, "#6cf06c");
      this.host.sound.play("ack", 0, 0.7);
    }
  }

  /** Left-click while an order button is waiting for a target. */
  execMode(tx: number, ty: number, target: Thing | undefined, queue: boolean, wx?: number, wy?: number) {
    const m = this.mode;
    if (!m || !inMap(tx, ty)) return;
    const g = this.g, v = this.host.view;
    const ids = this.myUnits().map((u) => u.id);
    const px = wx ?? (tx + 0.5) * TILE, py = wy ?? (ty + 0.5) * TILE;
    let color = "#6cf06c";
    switch (m.t) {
      case "move": g.cmdMove(PID, ids, tx, ty, queue); break;
      case "amove":
        if (target && target.owner !== PID && !(target instanceof Mine)) { g.cmdAttack(PID, ids, target.id, queue); }
        else g.cmdMove(PID, ids, tx, ty, queue, true);
        color = "#ff5a4a";
        break;
      case "patrol": g.cmdPatrol(PID, ids, tx, ty, queue); break;
      case "repair":
        if (target instanceof Building && target.owner === PID) g.cmdRepair(PID, ids, target.id, queue);
        else { this.host.sound.play("error"); this.message("Choose one of your buildings to repair"); return; }
        color = "#f2d36a";
        break;
      case "gather":
        if (target instanceof Mine) g.cmdGatherMine(PID, ids, target.id, queue);
        else if (g.map.wood[idx(tx, ty)] && g.players[PID].explored[idx(tx, ty)]) g.cmdGatherTree(PID, ids, idx(tx, ty), queue);
        else { this.host.sound.play("error"); this.message("Choose a gold mine or a tree"); return; }
        color = "#f2d36a";
        break;
      case "rally": g.cmdRally(PID, this.sel, tx, ty); break;
      default: break;
    }
    v.ping(px, py, color);
    this.host.sound.play("ack", 0, 0.7);
    if (!queue) { this.mode = null; this.cardSig = ""; }
  }

  placement(): Overlay["place"] {
    const m = this.mode;
    if (!m || m.t !== "build" || !this.inside) return null;
    const [wx, wy] = this.host.view.toWorld(this.mx, this.my);
    const s = BUILDINGS[m.kind].size;
    const x = Math.round(wx / TILE - s / 2), y = Math.round(wy / TILE - s / 2);
    const g = this.g, p = g.players[PID];
    const ok: boolean[] = [];
    for (let j = 0; j < s; j++) {
      for (let i = 0; i < s; i++) {
        const tx = x + i, ty = y + j;
        if (!inMap(tx, ty)) { ok.push(false); continue; }
        const k = idx(tx, ty);
        const o = g.get(g.map.occ[k]);
        ok.push(!!p.explored[k] && g.map.buildable(k) && !(o && o.owner !== PID && g.sees(PID, o)));
      }
    }
    const builder = this.myUnits().find((u) => u.kind === "worker");
    const whole = !g.placeProblem(PID, m.kind, x, y, builder?.id ?? 0);
    return { kind: m.kind, x, y, ok, whole };
  }

  placeBuilding(queue: boolean) {
    const m = this.mode;
    if (!m || m.t !== "build") return;
    const pl = this.placement();
    if (!pl) return;
    const g = this.g;
    const why = g.placeProblem(PID, m.kind, pl.x, pl.y);
    if (why) { this.message(esc(why)); this.host.sound.play("error"); return; }
    // the nearest selected worker that isn't already busy building
    const ws = this.myUnits().filter((u) => u.kind === "worker");
    const cx = pl.x + BUILDINGS[m.kind].size / 2, cy = pl.y + BUILDINGS[m.kind].size / 2;
    ws.sort((a, b) => Number(a.order?.t === "build") - Number(b.order?.t === "build") || Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy));
    const w = ws[0];
    if (!w) return;
    if (g.cmdBuild(PID, w.id, m.kind, pl.x, pl.y, queue)) {
      this.host.sound.play("place", 0, 0.6);
      this.host.view.ping(cx * TILE, cy * TILE, "#6cf06c");
      if (!queue) { this.mode = null; this.page = "main"; this.cardSig = ""; }
    } else this.host.sound.play("error");
  }

  private onKey(e: KeyboardEvent) {
    if ((e.target as HTMLElement)?.tagName === "INPUT") return;
    this.host.sound.unlock();
    if (this.host.playing()) this.updateCard(); // a hotkey right after a click must see the new card
    // The iPad's Magic Keyboard has no Esc or F-keys: the key left of 1 (` ~) stands in for Esc.
    const k = e.code === "Backquote" && !e.shiftKey ? "Escape" : e.key;
    if (k === "Escape" && e.code === "Backquote") e.preventDefault();
    if (k === "F10" || (k === "Escape" && !this.mode && this.page === "main" && !this.cancelKey())) {
      e.preventDefault();
      this.host.openMenu();
      return;
    }
    if (!this.host.playing()) return;
    if (k.startsWith("Arrow")) { this.keys.add(k); e.preventDefault(); return; }
    if (k === "Escape") {
      if (this.mode) { this.mode = null; this.cardSig = ""; return; }
      if (this.page === "build") { this.page = "main"; this.cardSig = ""; return; }
      const b = this.cancelKey();
      if (b) b.run();
      return;
    }
    if (k === "Enter") { $("cheat").hidden = false; ($("cheat-in") as HTMLInputElement).focus(); e.preventDefault(); return; }
    // Space: tap it to look at the latest alert; hold it and drag to move the map
    if (k === " ") { e.preventDefault(); if (!e.repeat) this.space = { at: performance.now(), used: false }; return; }
    if (k === ".") { this.nextIdle(); return; }
    if (k === "+" || k === "=" || k === "-" || k === "_") {
      const v = this.host.view, i = ZOOMS.indexOf(v.zoom);
      v.setZoom(ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (i < 0 ? 2 : i) + (k === "+" || k === "=" ? 1 : -1)))]);
      return;
    }
    const digit = e.code.startsWith("Digit") ? Number(e.code.slice(5)) : NaN;
    if (digit >= 1 && digit <= 9) {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey || e.altKey) {
        const ids = this.myUnits().map((u) => u.id);
        if (ids.length) { this.groups.set(digit, ids); this.message(`Group ${digit} set`); }
        return;
      }
      const ids = (this.groups.get(digit) ?? []).filter((id) => this.g.get(id));
      if (!ids.length) return;
      const now = performance.now();
      if (this.lastGroupKey.n === digit && now - this.lastGroupKey.t < 400) {
        const us = ids.map((id) => this.g.get(id)).filter((u): u is Unit => u instanceof Unit);
        if (us.length) this.host.view.centerOn(us.reduce((s, u) => s + u.x, 0) / us.length, us.reduce((s, u) => s + u.y, 0) / us.length);
      }
      this.lastGroupKey = { t: now, n: digit };
      this.select(this.shift(e) ? [...new Set([...this.sel, ...ids])] : ids);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const b = this.cardKeys.get(k.toUpperCase());
    if (b) { e.preventDefault(); this.press(b); }
  }

  private cancelKey(): Btn | undefined { return this.cardKeys.get("ESC"); }

  private press(b: Btn) {
    this.host.sound.unlock();
    if (b.why) { this.message(esc(b.why)); this.host.sound.play("error"); return; }
    this.host.sound.play("click", 0, 0.8, 0.02);
    b.run();
    this.cardSig = "";
    if (this.touch && this.mode?.t === "build") {
      this.mx = this.canvas.clientWidth / 2; this.my = this.canvas.clientHeight / 2; this.inside = true;
      this.hint("build");
    }
  }

  // ---------- the touch side bar ----------

  private bindTouchBar() {
    const army = () => this.g.units.filter((u) => u.owner === PID && u.kind !== "worker" && !u.hidden);
    let armyAt = 0;
    // These act when the finger lifts, not on the click that follows it: some browsers send no click for the
    // second of two quick taps (they take it for a double-tap), and "tap twice" needs both.
    const onTap = (id: string, fn: () => void) => {
      const el = $(id);
      let upAt = 0;
      el.addEventListener("pointerup", (e) => { if (e.button > 0) return; upAt = performance.now(); fn(); });
      el.addEventListener("click", () => { if (performance.now() - upAt > 600) fn(); }); // a click with no pointer
    };
    onTap("tb-army", () => {
      const us = army();
      if (!us.length) { this.message("You have no soldiers yet. Train them at a Barracks."); this.host.sound.play("error"); return; }
      const again = performance.now() - armyAt < 450;
      armyAt = performance.now();
      this.select(us.map((u) => u.id));
      if (again) this.host.view.centerOn(us.reduce((s, u) => s + u.x, 0) / us.length, us.reduce((s, u) => s + u.y, 0) / us.length);
    });
    onTap("tb-box", () => {
      this.touchIn.setBoxMode(!this.touchIn.boxMode);
      if (this.touchIn.boxMode) this.hint("box");
    });
    onTap("tb-alert", () => {
      if (this.lastAlert) this.host.view.centerOn(this.lastAlert[0], this.lastAlert[1]);
      else this.message("Nothing to look at yet.");
    });
    // control groups: tap to select (twice to look), hold to keep the current selection
    for (const el of document.querySelectorAll<HTMLElement>("#touchbar .grp")) {
      const n = Number(el.dataset.g);
      let timer = 0, held = false;
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        held = false;
        timer = window.setTimeout(() => {
          held = true;
          const ids = this.myUnits().map((u) => u.id);
          if (!ids.length) { this.message("Select some units first, then hold a number to keep them as a group."); return; }
          this.groups.set(n, ids);
          this.message(`Group ${n} set`, "good");
          this.host.sound.play("click");
          this.updateGroups();
        }, 450);
      });
      el.addEventListener("pointerup", () => {
        window.clearTimeout(timer);
        if (held) return;
        const ids = (this.groups.get(n) ?? []).filter((id) => this.g.get(id));
        if (!ids.length) { this.message(`Hold ${n} to keep the selected units as group ${n}.`); return; }
        const now = performance.now();
        if (this.lastGroupKey.n === n && now - this.lastGroupKey.t < 450) {
          const us = ids.map((id) => this.g.get(id)).filter((u): u is Unit => u instanceof Unit);
          if (us.length) this.host.view.centerOn(us.reduce((s, u) => s + u.x, 0) / us.length, us.reduce((s, u) => s + u.y, 0) / us.length);
        }
        this.lastGroupKey = { t: now, n };
        this.select(ids);
      });
      el.addEventListener("pointercancel", () => window.clearTimeout(timer));
    }
  }

  private updateGroups() {
    for (const el of document.querySelectorAll<HTMLElement>("#touchbar .grp")) {
      const n = (this.groups.get(Number(el.dataset.g)) ?? []).filter((id) => this.g?.get(id)).length;
      const small = el.querySelector("small")!;
      const text = n ? String(n) : "";
      if (small.textContent !== text) small.textContent = text;
      el.classList.toggle("has", n > 0);
    }
    $("tb-alert").classList.toggle("off", !this.lastAlert);
  }

  private nextIdle() {
    const idle = this.g.units.filter((u) => u.owner === PID && u.kind === "worker" && !u.order && !u.hidden);
    if (!idle.length) return;
    const cur = this.sel.length === 1 ? idle.findIndex((u) => u.id === this.sel[0]) : -1;
    const u = idle[(cur + 1) % idle.length];
    this.select([u.id]);
    this.host.view.centerOn(u.x, u.y);
  }

  // ---------- every frame ----------

  frame(dt: number): Overlay {
    const v = this.host.view;
    // scrolling with the keyboard and the screen edges
    if (this.host.playing()) {
      let sx = 0, sy = 0;
      if (this.keys.has("ArrowLeft")) sx -= 1;
      if (this.keys.has("ArrowRight")) sx += 1;
      if (this.keys.has("ArrowUp")) sy -= 1;
      if (this.keys.has("ArrowDown")) sy += 1;
      if (this.inside && !this.touch && !this.drag && !this.pan && document.hasFocus()) {
        const w = this.canvas.clientWidth, h = this.canvas.clientHeight, m = 8;
        if (this.mx < m) sx -= 1;
        if (this.mx > w - m) sx += 1;
        if (this.my < m) sy -= 1;
        if (this.my > h - m) sy += 1;
      }
      if (sx || sy) {
        const speed = (1100 * v.dpr) / v.zoom;
        v.camX += sx * speed * dt; v.camY += sy * speed * dt;
        v.clampCamera();
      }
    }
    this.sel = this.sel.filter((id) => this.g.get(id));
    const hov = this.inside && !this.touch && !this.drag ? this.host.view.pick(this.mx, this.my, 1) : undefined;
    this.hover = hov?.id ?? 0;
    this.canvas.classList.toggle("target", !!this.mode && this.mode.t !== "build");
    this.updateTop();
    this.updateCard();
    if (performance.now() - this.infoAt > 150) { this.infoAt = performance.now(); this.updateInfo(); }
    if (performance.now() - this.idleAt > 500) { this.idleAt = performance.now(); this.updateIdle(); this.updateGroups(); }
    return {
      selected: new Set(this.sel), hover: this.hover, place: this.placement(),
      box: this.drag?.moved ? [this.drag.x, this.drag.y, this.mx, this.my] : null, reveal: this.reveal,
    };
  }

  private updateTop() {
    const p = this.g.players[PID];
    const set = (id: string, text: string, warn = false) => {
      const el = $(id), b = el.querySelector("b")!;
      if (b.textContent !== text) b.textContent = text;
      el.classList.toggle("warn", warn);
    };
    set("res-gold", Math.floor(p.gold).toLocaleString("en"));
    set("res-wood", Math.floor(p.wood).toLocaleString("en"));
    set("res-food", `${p.food}/${p.foodCap}`, p.food >= p.foodCap);
    const t = Math.floor(this.g.time);
    const clock = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
    const c = $("clock").querySelector("span")!;
    if (c.textContent !== clock) c.textContent = clock;
  }

  private updateIdle() {
    const n = this.g.units.filter((u) => u.owner === PID && u.kind === "worker" && !u.order && !u.hidden).length;
    const el = $("idle-btn");
    el.querySelector("b")!.textContent = String(n);
    el.classList.toggle("has", n > 0);
  }

  // ---------- the command card ----------

  private buttons(): Btn[] {
    const g = this.g, p = g.players[PID];
    const ents = this.selected();
    if (!ents.length || ents[0].owner !== PID) return [];
    const cancelMode: Btn = { key: "Esc", icon: ICONS.cancel, name: "Cancel", blurb: "Stop choosing a target.", run: () => { this.mode = null; } };
    if (this.mode) return [cancelMode];
    const first = ents[0];
    if (first instanceof Unit) {
      const units = ents.filter((e): e is Unit => e instanceof Unit);
      const allWorkers = units.every((u) => u.kind === "worker");
      if (this.page === "build" && allWorkers) {
        const bs: Btn[] = BUILD_MENU.map((k) => {
          const st = BUILDINGS[k];
          return {
            key: st.hotkey, icon: `<img class="smooth" src="${frameImage(this.host.assets.buildings[k], p.color, "still", 0)}">`, pic: true,
            name: st.name, cost: st.cost, blurb: st.blurb, why: g.lacks(PID, k),
            run: () => { this.mode = { t: "build", kind: k }; },
          };
        });
        return [...bs, { key: "Esc", icon: ICONS.back, name: "Back", run: () => { this.page = "main"; } }];
      }
      const ids = units.map((u) => u.id);
      const move: Btn = { key: "M", icon: ICONS.move, name: "Move", blurb: "Walk to a place, ignoring enemies on the way.", run: () => { this.mode = { t: "move" }; } };
      const stop: Btn = { key: "S", icon: ICONS.stop, name: "Stop", blurb: "Drop all orders.", run: () => g.cmdStop(PID, ids) };
      const attack: Btn = { key: "A", icon: ICONS.attack, name: "Attack", blurb: "Click an enemy to attack it, or the ground to march there and fight anything met on the way.", run: () => { this.mode = { t: "amove" }; } };
      if (allWorkers) {
        const cargo = units.some((u) => u.cargo);
        return [
          move, stop, attack,
          { key: "R", icon: ICONS.repair, name: "Repair", blurb: "Repair a damaged building, or help finish one.", run: () => { this.mode = { t: "repair" }; } },
          { key: "G", icon: ICONS.gather, name: "Gather", blurb: "Mine gold or chop lumber. Right-clicking (or tapping) a mine or a tree does the same.", run: () => { this.mode = { t: "gather" }; } },
          { key: "C", icon: ICONS.return, name: "Return goods", blurb: "Carry what they hold to the nearest hall or mill.", why: cargo ? null : "Not carrying anything", run: () => g.cmdReturn(PID, ids) },
          { key: "B", icon: ICONS.build, name: "Build", blurb: "Choose a building to raise.", run: () => { this.page = "build"; } },
        ];
      }
      return [
        move, stop, attack,
        { key: "P", icon: ICONS.patrol, name: "Patrol", blurb: "Walk back and forth to a place, fighting anything that comes.", run: () => { this.mode = { t: "patrol" }; } },
        { key: "H", icon: ICONS.hold, name: "Hold ground", blurb: "Stay put and fight only what comes in reach.", run: () => g.cmdHold(PID, ids) },
      ];
    }
    if (first instanceof Building && ents.length === 1) {
      const b = first;
      if (!b.built) return [{ key: "Esc", icon: ICONS.cancel, name: "Cancel construction", blurb: "Tear it down and get 75% of the cost back.", run: () => g.cmdCancel(PID, b.id, 0) }];
      const out: Btn[] = [];
      for (const k of b.stats.trains ?? []) {
        const st = UNITS[k];
        out.push({
          key: st.hotkey, icon: `<img src="${frameImage(this.host.assets.units[k], p.color, "idle", 4)}">`, pic: true,
          name: `Train ${st.name}`, cost: st.cost, blurb: `${st.blurb} ${st.time}s.`, why: g.lacks(PID, k),
          run: () => { if (g.cmdTrain(PID, b.id, k)) this.host.sound.play("ack", 0, 0.5); },
        });
      }
      for (const up of b.stats.researches ?? []) {
        const st = UPGRADES[up];
        const done = p.ups.has(up), busy = g.researching(PID, up);
        out.push({
          key: st.hotkey, icon: ICONS[up], name: st.name, cost: done ? undefined : st.cost, blurb: `${st.blurb} ${st.time}s.`,
          why: done ? "Already researched" : busy ? "Being researched" : null, on: busy,
          run: () => { if (g.cmdResearch(PID, b.id, up)) this.host.sound.play("ack", 0, 0.5); },
        });
      }
      if (b.stats.trains) out.push({ key: "Y", icon: ICONS.rally, name: "Set rally point", blurb: "Where new units go. With a mouse, right-clicking the ground does the same. On a mine or trees, new workers start gathering.", run: () => { this.mode = { t: "rally" }; } });
      if (b.queue.length) {
        while (out.length < 8) out.push({ key: "", icon: "", name: "", run: () => {} });
        out.push({ key: "Esc", icon: ICONS.cancel, name: "Cancel last", blurb: "Cancel the last thing in the queue and get its cost back.", run: () => g.cmdCancel(PID, b.id, b.queue.length - 1) });
      }
      return out;
    }
    return [];
  }

  private updateCard() {
    const g = this.g, p = g.players[PID];
    const bs = this.buttons();
    const sig = `${this.sel.join(",")}|${this.page}|${this.mode ? JSON.stringify(this.mode) : ""}|` + bs.map((b) => `${b.name}${b.why ?? ""}${b.on ? 1 : 0}${b.cost ? (g.canAfford(PID, b.cost) ? 1 : 0) : ""}`).join(";") + `|${p.color}`;
    if (sig === this.cardSig) return;
    this.cardSig = sig;
    const card = $("card");
    card.innerHTML = "";
    this.cardKeys.clear();
    for (const b of bs) {
      const el = document.createElement("div");
      if (!b.name) { card.appendChild(el); continue; }
      el.className = "cbtn" + (b.pic ? " pic" : "") + (b.why ? " off" : b.cost && !g.canAfford(PID, b.cost) ? " poor" : "") + (b.on ? " on" : "");
      el.innerHTML = b.icon + (b.key ? `<span class="key">${esc(b.key)}</span>` : "");
      let held = false;
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault(); e.stopPropagation();
        if (e.pointerType === "mouse") { if (e.button === 0) this.press(b); return; }
        held = false;
        window.clearTimeout(this.tipTimer);
        this.tipTimer = window.setTimeout(() => { held = true; this.showTip(b, el); }, 380);
      });
      el.addEventListener("pointerup", (e) => {
        if (e.pointerType === "mouse") return;
        window.clearTimeout(this.tipTimer);
        if (!held) { this.hideTip(); this.press(b); }
      });
      el.addEventListener("pointercancel", () => window.clearTimeout(this.tipTimer));
      el.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") this.showTip(b, el); });
      el.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") this.hideTip(); });
      card.appendChild(el);
      if (b.key) this.cardKeys.set(b.key.toUpperCase(), b);
    }
    if (this.tipFor) { const same = bs.find((b) => b.name === this.tipFor!.name); if (!same) this.hideTip(); }
  }

  private showTip(b: Btn, el: HTMLElement) {
    this.tipFor = b;
    const g = this.g, p = g.players[PID];
    let html = `<h4>${esc(b.name)}${b.key && !this.touch ? `<kbd>${esc(b.key)}</kbd>` : ""}</h4>`;
    if (b.cost) {
      html += `<div class="cost">`;
      if (b.cost.gold) html += `<span class="${p.gold < b.cost.gold ? "short" : ""}"><i>${ICONS.gold}</i>${b.cost.gold}</span>`;
      if (b.cost.wood) html += `<span class="${p.wood < b.cost.wood ? "short" : ""}"><i>${ICONS.wood}</i>${b.cost.wood}</span>`;
      html += `</div>`;
    }
    if (b.blurb) html += `<p>${esc(b.blurb)}</p>`;
    if (b.why) html += `<div class="why">${esc(b.why)}</div>`;
    this.tipEl.innerHTML = html;
    this.tipEl.hidden = false;
    const r = el.getBoundingClientRect(), t = this.tipEl.getBoundingClientRect();
    this.tipEl.style.left = `${Math.max(8, Math.min(window.innerWidth - t.width - 8, r.left + r.width / 2 - t.width / 2))}px`;
    this.tipEl.style.top = `${r.top - t.height - 10}px`;
  }
  private hideTip() { this.tipFor = null; this.tipEl.hidden = true; }

  // ---------- the selection panel ----------

  private hpBar(e: { hp: number; maxHp: number }) {
    const f = e.hp / e.maxHp;
    return `<div class="hp ${f < 0.3 ? "low" : f < 0.6 ? "mid" : ""}"><i style="width:${(f * 100).toFixed(1)}%"></i><span>${Math.ceil(e.hp)} / ${e.maxHp}</span></div>`;
  }

  private orderText(u: Unit): string {
    const o = u.order;
    if (u.hidden) return "Inside the mine";
    if (!o) return u.cargo ? `Idle, carrying ${u.cargo.amount} ${u.cargo.res === "gold" ? "gold" : "lumber"}` : "Idle";
    switch (o.t) {
      case "move": return "Moving";
      case "amove": return "Attack-moving";
      case "attack": return o.auto ? "Fighting back" : "Attacking";
      case "patrol": return "Patrolling";
      case "hold": return "Holding ground";
      case "gather": return u.cargo ? `Carrying ${u.cargo.res === "gold" ? "gold" : "lumber"} home` : o.res === "gold" ? "Mining gold" : "Chopping lumber";
      case "return": return "Returning goods";
      case "build": return o.site ? `Building a ${BUILDINGS[o.kind].name}` : `Off to build a ${BUILDINGS[o.kind].name}`;
      case "repair": return "Repairing";
    }
  }

  private updateInfo() {
    const g = this.g, A = this.host.assets;
    const ents = this.selected();
    const info = $("info");
    let html = "";
    if (!ents.length) html = this.touch
      ? `<div class="empty">Tap a unit or building. Then tap where it should go, or what it should attack or gather.</div>`
      : `<div class="empty">Select a unit or building. Right-click to give orders.</div>`;
    else if (ents.length > 1) {
      html = `<div class="multi">` + ents.map((e) => {
        const u = e as Unit;
        const f = u.hp / u.maxHp;
        return `<div class="mini" data-id="${u.id}" title="${esc(u.stats.name)}"><img src="${frameImage(A.units[u.kind], g.players[u.owner].color, "idle", 4)}"><div class="bar"><i style="width:${(f * 100).toFixed(0)}%;background:${f < 0.3 ? "#e0482f" : f < 0.6 ? "#e3c33b" : "#5fd35a"}"></i></div></div>`;
      }).join("") + `</div>`;
    } else {
      const e = ents[0];
      if (e instanceof Unit) {
        const st = e.stats, ups = g.players[e.owner].ups;
        const dmg = st.damage + damageBonus(e.kind, ups), arm = st.armor + armorBonus(e.kind, ups);
        html = `<div class="portrait"><img src="${frameImage(A.units[e.kind], g.players[e.owner].color, "idle", 4)}" style="width:${Math.round(A.units[e.kind].rects[A.units[e.kind].rows.idle * A.units[e.kind].cols + 4 * A.units[e.kind].cols].w * 1.5)}px"></div>`;
        html += `<div class="details"><h3>${esc(st.name)}<small>${e.owner === PID ? "" : esc(g.players[e.owner].name)}</small></h3>${this.hpBar(e)}`;
        html += `<div class="stats"><span>Damage <b class="${dmg > st.damage ? "up" : ""}">${dmg}</b></span><span>Armour <b class="${arm > st.armor ? "up" : ""}">${arm}</b></span><span>Range <b>${st.range}</b></span><span>Speed <b>${st.speed}</b></span></div>`;
        if (e.owner === PID) html += `<div class="status">${esc(this.orderText(e))}</div>`;
        html += `</div>`;
      } else if (e instanceof Mine) {
        html = `<div class="portrait"><img class="smooth" src="${frameImage(A.mine, "#888888", "idle", 0)}"></div><div class="details"><h3>Gold Mine</h3><div class="status">${Math.floor(e.gold).toLocaleString("en")} gold left${e.inside ? ` · ${e.inside} worker${e.inside > 1 ? "s" : ""} inside` : ""}</div></div>`;
      } else if (e instanceof Building) {
        const st = e.stats, p = g.players[e.owner];
        html = `<div class="portrait"><img class="smooth" src="${frameImage(A.buildings[e.kind], p.color, "still", 0)}"></div>`;
        html += `<div class="details"><h3>${esc(st.name)}<small>${e.owner === PID ? "" : esc(p.name)}</small></h3>${this.hpBar(e)}`;
        if (!e.built) html += `<div class="status">Under construction</div><div class="prog"><i style="width:${(e.progress * 100).toFixed(1)}%"></i></div>`;
        else if (e.owner === PID) {
          const it = e.queue[0];
          if (it) {
            const name = it.type === "unit" ? UNITS[it.kind as UnitKind].name : UPGRADES[it.kind as UpgradeKind].name;
            html += `<div class="status">${e.stalled ? "Waiting for food: build a farm" : `${it.type === "unit" ? "Training" : "Researching"} ${esc(name)}`}</div><div class="prog"><i style="width:${(it.progress * 100).toFixed(1)}%"></i></div>`;
            html += `<div class="queue">` + e.queue.map((q, i) => `<div class="q" data-cancel="${i}" title="Cancel">${q.type === "unit" ? `<img src="${frameImage(A.units[q.kind as UnitKind], p.color, "idle", 4)}">` : `<span style="width:26px;height:26px;color:var(--brass)">${ICONS[q.kind]}</span>`}</div>`).join("") + `</div>`;
          } else {
            const lines: string[] = [];
            if (st.food) lines.push(`Feeds ${st.food}`);
            if (e.kind === "townhall") lines.push(`Food ${p.food} / ${p.foodCap}`);
            if (st.dropoff) lines.push(`Takes ${st.dropoff.map((r) => (r === "gold" ? "gold" : "lumber")).join(" and ")}`);
            if (st.attack) lines.push(`Shoots ${st.attack.damage + damageBonus("tower", p.ups)} damage, range ${st.attack.range}`);
            html += `<div class="status">${esc(lines.join(" · ") || st.blurb)}</div>`;
          }
        }
        html += `</div>`;
      }
    }
    if (html === this.infoSig) return;
    this.infoSig = html;
    info.innerHTML = html;
    for (const el of info.querySelectorAll<HTMLElement>(".mini")) {
      el.addEventListener("pointerdown", (ev) => {
        const id = Number(el.dataset.id);
        if (ev.shiftKey) this.select(this.sel.filter((i) => i !== id), false);
        else this.select([id]);
      });
    }
    for (const el of info.querySelectorAll<HTMLElement>("[data-cancel]")) {
      el.addEventListener("pointerdown", () => {
        const b = ents[0];
        if (b instanceof Building) { this.g.cmdCancel(PID, b.id, Number(el.dataset.cancel)); this.host.sound.play("click"); this.infoSig = ""; }
      });
    }
  }

  drawMinimap() { this.host.view.drawMinimap(this.mm, this.reveal); }
}
