// Touch and Apple Pencil controls, for tablets and phones.
//
//   tap                     select a unit or building; with units selected, tap anywhere else to give
//                           the obvious order (move, attack, gather, help build)
//   double-tap a unit       every unit of that kind on screen
//   drag with one finger    scroll the map
//   pinch                   zoom (and scroll)
//   press and hold, drag    draw a selection box (or turn on Box in the side bar and just drag)
//   building plans          drag the plan where it should stand, then tap it
//   Shift held (keyboard)   a tap adds a unit to the selection or takes it out, an order is queued, a box adds
//
// A mouse keeps working exactly as before: every handler here ignores pointerType "mouse".

import { BUILDINGS, TILE } from "./data";
import { ZOOMS } from "./view";
import { Building, Unit } from "./world";
import type { Host, UI } from "./ui";

const PID = 0;
const TAP_SLOP = 12; // CSS pixels a finger may wander and still count as a tap
const HOLD_MS = 420; // press this long without moving to start a selection box
const DOUBLE_MS = 380;

type Pt = { x: number; y: number };
type Gesture =
  | { t: "press"; x: number; y: number } // not yet a tap, a drag or a hold
  | { t: "pan"; x: number; y: number; cx: number; cy: number }
  | { t: "box"; x: number; y: number; moved: boolean }
  | { t: "plan"; x: number; y: number; ox: number; oy: number; moved: boolean } // touching a building plan
  | { t: "pinch"; wx: number; wy: number; d0: number; z0: number }
  | { t: "done" }; // a two-finger gesture ended: wait for every finger to lift

export class TouchInput {
  boxMode = false;
  private pts = new Map<number, Pt>();
  private g: Gesture | null = null;
  private holdTimer = 0;
  private lastTap = { at: 0, id: 0 };
  private canvas: HTMLCanvasElement;

  constructor(private ui: UI, private host: Host, private onBoxMode: () => void) {
    const c = (this.canvas = host.view.canvas);
    const touchy = (e: PointerEvent) => e.pointerType !== "mouse";
    c.addEventListener("pointerdown", (e) => { if (touchy(e)) { e.preventDefault(); this.down(e); } });
    c.addEventListener("pointermove", (e) => { if (touchy(e)) this.move(e); });
    c.addEventListener("pointerup", (e) => { if (touchy(e)) this.up(e, false); });
    c.addEventListener("pointercancel", (e) => { if (touchy(e)) this.up(e, true); });
    // keep the browser from turning touches into mouse clicks, page zoom, scrolling or text selection
    for (const type of ["touchstart", "touchmove", "touchend"]) c.addEventListener(type, (e) => e.preventDefault(), { passive: false });
    document.addEventListener("gesturestart", (e) => e.preventDefault());
  }

  /** Are any fingers on the map? */
  get active() { return this.pts.size > 0; }

  setBoxMode(on: boolean) {
    this.boxMode = on;
    this.onBoxMode();
  }

  private local(e: PointerEvent): Pt {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private down(e: PointerEvent) {
    if (!this.host.playing()) return;
    this.ui.setTouch(true);
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* not every browser allows it */ }
    const p = this.local(e);
    this.pts.set(e.pointerId, p);
    if (this.pts.size === 1) {
      const plan = this.ui.mode?.t === "build" ? this.onPlan(p) : null;
      if (plan) { this.g = { t: "plan", x: p.x, y: p.y, ox: this.ui.mx - p.x, oy: this.ui.my - p.y, moved: false }; return; }
      if (this.boxMode) { this.startBox(p); return; }
      this.g = { t: "press", x: p.x, y: p.y };
      this.holdTimer = window.setTimeout(() => this.hold(), HOLD_MS);
      return;
    }
    // a second finger turns whatever the first was doing into a pinch
    this.cancelHold();
    this.ui.drag = null;
    if (this.pts.size === 2) {
      const [a, b] = [...this.pts.values()];
      const v = this.host.view;
      const [wx, wy] = v.toWorld((a.x + b.x) / 2, (a.y + b.y) / 2);
      this.g = { t: "pinch", wx, wy, d0: Math.max(30, Math.hypot(a.x - b.x, a.y - b.y)), z0: v.zoom };
    } else this.g = { t: "done" };
  }

  private move(e: PointerEvent) {
    const p = this.pts.get(e.pointerId);
    if (!p || !this.g) return;
    Object.assign(p, this.local(e));
    const v = this.host.view, g = this.g;
    switch (g.t) {
      case "press":
        if (Math.hypot(p.x - g.x, p.y - g.y) > TAP_SLOP) {
          this.cancelHold();
          // the map stays under the finger from where it first touched
          this.g = { t: "pan", x: g.x, y: g.y, cx: v.camX, cy: v.camY };
          this.move(e);
        }
        break;
      case "pan":
        v.camX = g.cx - ((p.x - g.x) * v.dpr) / v.zoom;
        v.camY = g.cy - ((p.y - g.y) * v.dpr) / v.zoom;
        v.clampCamera();
        break;
      case "box":
        if (Math.hypot(p.x - g.x, p.y - g.y) > TAP_SLOP) g.moved = true;
        this.ui.mx = p.x; this.ui.my = p.y;
        break;
      case "plan":
        if (Math.hypot(p.x - g.x, p.y - g.y) > TAP_SLOP) g.moved = true;
        if (g.moved) { this.ui.mx = p.x + g.ox; this.ui.my = p.y + g.oy; }
        break;
      case "pinch": {
        if (this.pts.size < 2) break;
        const [a, b] = [...this.pts.values()];
        const want = g.z0 * (Math.hypot(a.x - b.x, a.y - b.y) / g.d0);
        // sprites stay crisp only at the fixed zoom steps, so snap to the nearest one
        const z = ZOOMS.reduce((best, k) => (Math.abs(Math.log(k / want)) < Math.abs(Math.log(best / want)) ? k : best), ZOOMS[0]);
        if (z !== v.zoom) v.setZoom(z);
        // keep the point that was under the fingers under them, so a pinch also scrolls
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        v.camX = g.wx - (mx * v.dpr) / v.zoom;
        v.camY = g.wy - (my * v.dpr) / v.zoom;
        v.clampCamera();
        break;
      }
      default: break;
    }
  }

  private up(e: PointerEvent, cancelled: boolean) {
    const p = this.pts.get(e.pointerId);
    this.pts.delete(e.pointerId);
    const g = this.g;
    if (!p || !g) { if (!this.pts.size) this.g = null; return; }
    if (this.pts.size) { if (g.t === "pinch") this.g = { t: "done" }; return; }
    this.cancelHold();
    this.g = null;
    if (cancelled || !this.host.playing()) { this.ui.drag = null; return; }
    const shift = this.ui.shift(e);
    switch (g.t) {
      case "press": this.tap(g.x, g.y, shift); break;
      case "box":
        this.ui.drag = null;
        if (g.moved) this.ui.boxSelect(g.x, g.y, p.x, p.y, shift);
        else this.holdRelease(g.x, g.y);
        if (this.boxMode) this.setBoxMode(false);
        break;
      case "plan":
        if (g.moved) this.ui.hint("plan");
        else this.ui.placeBuilding(shift); // a tap on the plan builds it (with Shift, keep placing more)
        break;
      default: break;
    }
  }

  private startBox(p: Pt) {
    this.g = { t: "box", x: p.x, y: p.y, moved: false };
    this.ui.drag = { x: p.x, y: p.y, moved: true };
    this.ui.mx = p.x; this.ui.my = p.y;
  }

  /** Held still: start a selection box from here. */
  private hold() {
    const g = this.g;
    if (!g || g.t !== "press") return;
    this.startBox({ x: g.x, y: g.y });
    const [wx, wy] = this.host.view.toWorld(g.x, g.y);
    this.host.view.ping(wx, wy, "#ffe08a");
    this.host.sound.play("click", 0, 0.5);
  }

  /** Held still and let go without drawing a box: on one of your units, select every one of that kind. */
  private holdRelease(x: number, y: number) {
    const t = this.host.view.pick(x, y, 1);
    if (t instanceof Unit && t.owner === PID) this.ui.selectKind(t);
  }

  private cancelHold() {
    if (this.holdTimer) { window.clearTimeout(this.holdTimer); this.holdTimer = 0; }
  }

  /** Is this point on (or right beside) the building plan? */
  private onPlan(p: Pt): boolean {
    const pl = this.ui.placement();
    if (!pl) return false;
    const [wx, wy] = this.host.view.toWorld(p.x, p.y);
    const tx = Math.floor(wx / TILE), ty = Math.floor(wy / TILE), s = BUILDINGS[pl.kind].size;
    return tx >= pl.x - 1 && tx <= pl.x + s && ty >= pl.y - 1 && ty <= pl.y + s;
  }

  private tap(x: number, y: number, shift: boolean) {
    const ui = this.ui, v = this.host.view;
    const [wx, wy] = v.toWorld(x, y);
    const tx = Math.floor(wx / TILE), ty = Math.floor(wy / TILE);
    // a building plan: tap it to build, tap elsewhere to move it there
    if (ui.mode?.t === "build") {
      if (this.onPlan({ x, y })) ui.placeBuilding(shift);
      else { ui.mx = x; ui.my = y; }
      return;
    }
    const t = v.pick(x, y, 1);
    if (ui.mode) { ui.execMode(tx, ty, t, shift, wx, wy); return; }
    const now = performance.now();
    const mine = !!t && t.owner === PID;
    if (t instanceof Unit && mine && !shift && this.lastTap.id === t.id && now - this.lastTap.at < DOUBLE_MS) {
      ui.selectKind(t);
      this.lastTap = { at: 0, id: 0 };
      return;
    }
    this.lastTap = { at: now, id: t?.id ?? 0 };
    const units = ui.myUnits();
    if (mine) {
      // workers selected and an unfinished building of yours tapped: they go and help build it
      if (t instanceof Building && !t.built && units.some((u) => u.kind === "worker")) { ui.orderAt(tx, ty, t, shift, wx, wy); return; }
      if (shift && t instanceof Unit) { ui.toggle(t); return; }
      ui.select([t!.id]);
      return;
    }
    if (units.length) { ui.orderAt(tx, ty, t, shift, wx, wy); return; }
    ui.select(t ? [t.id] : []);
  }
}
