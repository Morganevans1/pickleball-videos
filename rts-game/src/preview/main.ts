// Unit art preview: bakes every sprite, then shows a live battlefield, the roster,
// all eight facings and the rendering pipeline.

import { DIR_NAMES, Sheet, bakeSheet, drawSprite, frameAt, sheetCanvas, stageImage } from "../art/bake";
import { TEAMS } from "../art/palette";
import { TREES, UNITS, UnitArt } from "../art/units";
import { grassTexture } from "../art/terrain";
import { rng } from "../art/math";

{
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const BLUE = TEAMS[0].color, RED = TEAMS[1].color;

  const state = { team: BLUE, dir: 3, zoom: 3, speed: 1, spin: false, unit: "swordsman", anim: "walk" };
  const sheets = new Map<string, Sheet>();
  const grass = grassTexture();

  // ---------- baking with progress ----------

  async function bakeAll() {
    const all: UnitArt[] = [...UNITS, ...TREES];
    const total = all.reduce((n, a) => n + a.anims.reduce((m, x) => m + x.frames * (a.dirs ?? 8), 0), 0);
    let done = 0;
    const t0 = performance.now();
    let slice = performance.now();
    for (const art of all) {
      const gen = bakeSheet(art);
      const base = done;
      for (;;) {
        const r = gen.next();
        if (r.done) { sheets.set(art.id, r.value); done = base + r.value.frames; break; }
        done = base + r.value;
        if (performance.now() - slice > 30) {
          $("load-n").textContent = done.toLocaleString();
          $("load-bar").style.width = `${(100 * done) / total}%`;
          await new Promise((res) => setTimeout(res, 0));
          slice = performance.now();
        }
      }
      const s = sheets.get(art.id)!;
      if (s.clipped.length) console.warn(`${art.id}: ${s.clipped.length} frames touch the cell edge`, s.clipped.slice(0, 6));
    }
    const ms = performance.now() - t0;
    $("st-frames").textContent = done.toLocaleString();
    $("st-ms").textContent = ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
    $("loading").hidden = true;
  }

  // ---------- controls ----------

  function seg(id: string, items: { label: string; value: string | number; html?: string }[], get: () => string | number, set: (v: string | number) => void) {
    const el = $(id);
    const render = () => {
      el.innerHTML = "";
      for (const it of items) {
        const b = document.createElement("button");
        if (it.html) { b.innerHTML = it.html; b.title = it.label; }
        else b.textContent = it.label;
        b.setAttribute("aria-label", it.label);
        b.setAttribute("aria-pressed", String(get() === it.value));
        b.addEventListener("click", () => { set(it.value); render(); });
        el.appendChild(b);
      }
    };
    render();
    return render;
  }

  function buildControls() {
    seg("team", TEAMS.map((t) => ({ label: t.name, value: t.color, html: `<span class="swatch" style="background:${t.color}"></span>` })), () => state.team, (v) => { state.team = String(v); refreshStatic(); });
    const renderFacing = seg("facing", DIR_NAMES.map((n, i) => ({ label: n, value: i })), () => state.dir, (v) => { state.dir = Number(v); state.spin = false; $("spin").setAttribute("aria-pressed", "false"); refreshStatic(); });
    $("spin").addEventListener("click", () => {
      state.spin = !state.spin;
      $("spin").setAttribute("aria-pressed", String(state.spin));
    });
    spinHook = renderFacing;
    seg("zoom", [2, 3, 4].map((z) => ({ label: `${z}×`, value: z })), () => state.zoom, (v) => { state.zoom = Number(v); sizeStages(); });
    seg("speed", [{ label: "½×", value: 0.5 }, { label: "1×", value: 1 }], () => state.speed, (v) => (state.speed = Number(v)));
    const renderAnims = () =>
      seg("pick-anim", sheetOf(state.unit).art.anims.map((a) => ({ label: a.label, value: a.name })), () => state.anim, (v) => { state.anim = String(v); refreshStatic(); });
    seg("pick-unit", UNITS.map((u) => ({ label: u.name, value: u.id })), () => state.unit, (v) => {
      state.unit = String(v);
      if (!sheetOf(state.unit).anims[state.anim]) state.anim = "walk";
      renderAnims();
      refreshStatic();
    });
    renderAnims();
  }
  let spinHook: (() => void) | null = null;

  const sheetOf = (id: string) => sheets.get(id)!;

  // ---------- stages (one small canvas per animation) ----------

  interface Stage { canvas: HTMLCanvasElement; sheet: Sheet; anim: string; dir?: number; offset: number }
  const stages: Stage[] = [];

  function makeStage(sheet: Sheet, anim: string, dir?: number): HTMLCanvasElement {
    const c = document.createElement("canvas");
    c.className = "stage";
    c.width = sheet.art.cell[0];
    c.height = sheet.art.cell[1];
    stages.push({ canvas: c, sheet, anim, dir, offset: Math.random() * 0.4 });
    return c;
  }

  function buildRoster() {
    const root = $("roster");
    for (const u of UNITS) {
      const s = sheetOf(u.id);
      const card = document.createElement("article");
      card.className = "card";
      const head = document.createElement("header");
      const h = document.createElement("h3");
      h.textContent = u.name;
      const p = document.createElement("p");
      p.textContent = u.role;
      head.append(h, p);
      const strip = document.createElement("div");
      strip.className = "strip";
      for (const a of u.anims) {
        const fig = document.createElement("figure");
        const cap = document.createElement("figcaption");
        cap.textContent = `${a.label} · ${a.frames} frames`;
        fig.append(makeStage(s, a.name), cap);
        strip.appendChild(fig);
      }
      card.append(head, strip);
      root.appendChild(card);
    }
  }

  function buildCompass() {
    const root = $("compass");
    root.innerHTML = "";
    for (let i = stages.length - 1; i >= 0; i--) if (stages[i].dir !== undefined) stages.splice(i, 1);
    const order = [5, 6, 7, 4, -1, 0, 3, 2, 1]; // NW N NE / W hub E / SW S SE
    const s = sheetOf(state.unit);
    for (const d of order) {
      if (d < 0) {
        const hub = document.createElement("div");
        hub.className = "hub";
        const b = document.createElement("b");
        b.textContent = s.art.name;
        const a = document.createElement("span");
        a.textContent = s.anims[state.anim].label;
        hub.append(b, a);
        root.appendChild(hub);
        continue;
      }
      const fig = document.createElement("figure");
      const cap = document.createElement("figcaption");
      cap.textContent = DIR_NAMES[d];
      fig.append(makeStage(s, state.anim, d), cap);
      root.appendChild(fig);
    }
    sizeStages();
  }

  function sizeStages() {
    for (const st of stages) {
      const z = st.dir !== undefined ? Math.min(state.zoom, compassZoom(st.sheet)) : state.zoom;
      st.canvas.style.width = `${st.canvas.width * z}px`;
      st.canvas.style.height = `${st.canvas.height * z}px`;
    }
  }
  // keep the 3×3 compass inside narrow screens
  const compassZoom = (s: Sheet) => Math.max(1, Math.floor((Math.min(window.innerWidth, 1240) - 64) / (3 * s.art.cell[0] + 20)));

  function drawStage(st: Stage, t: number) {
    const ctx = st.canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = ctx.createPattern(grass, "repeat")!;
    ctx.fillRect(0, 0, st.canvas.width, st.canvas.height);
    const a = st.sheet.anims[st.anim];
    const f = frameAt(a, t + st.offset);
    drawSprite(ctx, st.sheet, state.team, st.anim, st.dir ?? state.dir, f, st.sheet.art.anchor[0], st.sheet.art.anchor[1]);
  }

  // ---------- pipeline figure + sprite sheet ----------

  let pipeKey = "";
  function drawPipeline(t: number) {
    const s = sheetOf(state.unit);
    const a = s.anims[state.anim];
    const f = frameAt(a, t);
    const key = `${state.unit}/${state.anim}/${state.dir}/${f}/${state.team}`;
    if (key === pipeKey) return;
    pipeKey = key;
    for (const stage of ["parts", "smooth", "final"] as const) {
      const c = $<HTMLCanvasElement>(`stage-${stage}`);
      const img = stageImage(s.art, state.anim, state.dir, f, stage, state.team);
      const k = 4;
      c.width = img.width * k; c.height = img.height * k;
      const tmp = document.createElement("canvas");
      tmp.width = img.width; tmp.height = img.height;
      tmp.getContext("2d")!.putImageData(img, 0, 0);
      const ctx = c.getContext("2d")!;
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = stage === "final" ? ctx.createPattern(grass, "repeat")! : "#efe4cf";
      if (stage === "final") { ctx.save(); ctx.scale(k, k); ctx.fillRect(0, 0, img.width, img.height); ctx.restore(); }
      else ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(tmp, 0, 0, c.width, c.height);
    }
  }

  function drawSheet() {
    const s = sheetOf(state.unit);
    const a = s.anims[state.anim];
    const [cw, ch] = s.art.cell;
    const c = $<HTMLCanvasElement>("sheet");
    const k = 2;
    c.width = a.frames * cw * k; c.height = s.dirs * ch * k;
    const ctx = c.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#1c140d";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(sheetCanvas(s, state.team), 0, s.rows[a.name] * ch, a.frames * cw, s.dirs * ch, 0, 0, c.width, c.height);
    ctx.strokeStyle = "#ffffff22";
    for (let i = 1; i < a.frames; i++) { ctx.beginPath(); ctx.moveTo(i * cw * k + 0.5, 0); ctx.lineTo(i * cw * k + 0.5, c.height); ctx.stroke(); }
    for (let j = 1; j < s.dirs; j++) { ctx.beginPath(); ctx.moveTo(0, j * ch * k + 0.5); ctx.lineTo(c.width, j * ch * k + 0.5); ctx.stroke(); }
    const total = [...sheets.values()].filter((x) => x.dirs > 1).reduce((n, x) => n + x.frames, 0);
    $("sheet-cap").textContent = `The ${s.art.name.toLowerCase()}'s ${a.label.toLowerCase()} on its sprite sheet: ${s.dirs} facings (rows) × ${a.frames} frames. The game draws from sheets like this, ${total.toLocaleString()} unit frames in all.`;
  }

  function refreshStatic() {
    buildCompass();
    drawSheet();
    pipeKey = "";
  }

  // ---------- battlefield ----------

  interface Seg { dur: number; anim: string; from: [number, number]; to?: [number, number]; dir?: number; hold?: boolean }
  interface Actor { sheet: string; team: string; segs: Seg[]; phase?: number; target?: () => [number, number]; last?: number }
  interface Shot { kind: "arrow" | "stone"; from: [number, number]; to: [number, number]; t0: number; dur: number; arc: number }
  interface Puff { x: number; y: number; t0: number }

  const field = $<HTMLCanvasElement>("field");
  const fctx = field.getContext("2d")!;
  let actors: Actor[] = [];
  let trees: { id: string; x: number; y: number }[] = [];
  const shots: Shot[] = [];
  const puffs: Puff[] = [];
  let cx = 240, cy = 120, k = 1;

  const dirTo = (a: [number, number], b: [number, number]) => {
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    return ((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8;
  };

  function layoutField() {
    const cssW = field.parentElement!.clientWidth;
    const W = Math.max(200, Math.floor(cssW / 2));
    field.width = W;
    field.height = 224;
    field.style.height = `${224 * (cssW / W)}px`;
    cx = Math.round(W / 2); cy = 116; k = Math.min(1, Math.max(0.5, W / 520));
    const P = (x: number, y: number): [number, number] => [Math.round(cx + x * k), Math.round(cy + y)];

    const rand = rng(11);
    trees = [];
    for (let x = -12; x < W + 12; x += 13 + Math.floor(rand() * 9)) {
      trees.push({ id: TREES[Math.floor(rand() * TREES.length)].id, x, y: 22 + Math.floor(rand() * 26) });
    }
    for (let i = 0; i < 4; i++) trees.push({ id: TREES[i % TREES.length].id, x: i < 2 ? 8 + i * 14 : W - 10 - (i - 2) * 16, y: 150 + i * 14 });
    const chopTree = P(-128, -66);
    trees.push({ id: "oak1", x: chopTree[0], y: chopTree[1] });

    const duelL = P(-14, 0), duelR = P(14, 0), duelIn = P(110, 0);
    const archerAt = P(-80, 34), catAt = P(132, -28);
    const chopAt: [number, number] = [chopTree[0] + 3, chopTree[1] + 12];
    const pile = P(-190, 30);
    const goldA = P(-200, -22), goldB = P(70, -22);
    const rideA = P(-170, 74), rideB = P(170, 74);
    const walkT = (a: [number, number], b: [number, number], speed: number) => Math.hypot(b[0] - a[0], b[1] - a[1]) / speed;

    actors = [
      { // worker chopping and hauling lumber
        sheet: "worker", team: BLUE, segs: [
          { dur: 3.4, anim: "chop", from: chopAt, dir: 6 },
          { dur: walkT(chopAt, pile, 20), anim: "carryWood", from: chopAt, to: pile },
          { dur: 0.6, anim: "idle", from: pile, dir: 4 },
          { dur: walkT(pile, chopAt, 22), anim: "walk", from: pile, to: chopAt },
        ],
      },
      { // worker hauling gold
        sheet: "worker", team: BLUE, phase: 3, segs: [
          { dur: walkT(goldA, goldB, 20), anim: "carryGold", from: goldA, to: goldB },
          { dur: 0.8, anim: "idle", from: goldB, dir: 2 },
          { dur: walkT(goldB, goldA, 22), anim: "walk", from: goldB, to: goldA },
          { dur: 0.8, anim: "idle", from: goldA, dir: 2 },
        ],
      },
      { sheet: "swordsman", team: BLUE, segs: [
          { dur: 3, anim: "idle", from: duelL, dir: 0 },
          { dur: 6, anim: "attack", from: duelL, dir: 0 },
          { dur: 3, anim: "idle", from: duelL, dir: 0 },
        ] },
      { sheet: "swordsman", team: RED, segs: [
          { dur: 3, anim: "walk", from: duelIn, to: duelR },
          { dur: 6, anim: "attack", from: duelR, dir: 4 },
          { dur: 0.8, anim: "death", from: duelR, dir: 4 },
          { dur: 2.2, anim: "death", from: duelR, dir: 4, hold: true },
        ] },
      { sheet: "archer", team: BLUE, target: () => [catAt[0], catAt[1] - 12], segs: [{ dur: 4, anim: "shoot", from: archerAt, dir: dirTo(archerAt, catAt) }] },
      { sheet: "catapult", team: RED, target: () => P(-110, 6), segs: [
          { dur: 10 / 12, anim: "attack", from: catAt, dir: dirTo(catAt, archerAt) },
          { dur: 2.6, anim: "idle", from: catAt, dir: dirTo(catAt, archerAt) },
        ] },
      { sheet: "rider", team: BLUE, segs: [
          { dur: walkT(rideA, rideB, 34), anim: "walk", from: rideA, to: rideB },
          { dur: 1, anim: "idle", from: rideB, dir: 4 },
          { dur: walkT(rideB, rideA, 34), anim: "walk", from: rideB, to: rideA },
          { dur: 1, anim: "idle", from: rideA, dir: 0 },
        ] },
    ];
  }

  function actorState(a: Actor, t: number) {
    const total = a.segs.reduce((n, s) => n + s.dur, 0);
    let lt = (((t + (a.phase ?? 0)) % total) + total) % total;
    let seg = a.segs[0], start = 0;
    for (const s of a.segs) {
      if (lt < s.dur) { seg = s; break; }
      lt -= s.dur; start += s.dur;
    }
    const u = seg.to ? lt / seg.dur : 0;
    const x = seg.to ? seg.from[0] + (seg.to[0] - seg.from[0]) * u : seg.from[0];
    const y = seg.to ? seg.from[1] + (seg.to[1] - seg.from[1]) * u : seg.from[1];
    const dir = seg.dir ?? (seg.to ? dirTo(seg.from, seg.to) : 2);
    const s = sheetOf(a.sheet);
    const an = s.anims[seg.anim];
    const frame = seg.hold ? an.frames - 1 : frameAt(an, lt, 0);
    return { x, y, dir, anim: seg.anim, frame, an, segKey: start };
  }

  function drawField(t: number) {
    const W = field.width, H = field.height;
    fctx.imageSmoothingEnabled = false;
    fctx.fillStyle = fctx.createPattern(grass, "repeat")!;
    fctx.fillRect(0, 0, W, H);

    const items: { y: number; draw: () => void }[] = [];
    for (const tr of trees) items.push({ y: tr.y, draw: () => drawSprite(fctx, sheetOf(tr.id), BLUE, "still", 0, 0, tr.x, tr.y) });
    for (const a of actors) {
      const st = actorState(a, t);
      const s = sheetOf(a.sheet);
      // fire projectiles on the frame the shot leaves
      const tag = st.segKey * 100 + st.frame;
      if (a.target && st.an.hit !== undefined && st.frame === st.an.hit && a.last !== tag) {
        const to = a.target();
        if (a.sheet === "archer") shots.push({ kind: "arrow", from: [st.x + 4, st.y - 20], to, t0: t, dur: 0.5, arc: 10 });
        else shots.push({ kind: "stone", from: [st.x - 2, st.y - 34], to, t0: t, dur: 1.15, arc: 46 });
      }
      a.last = tag;
      items.push({ y: st.y, draw: () => drawSprite(fctx, s, a.team, st.anim, st.dir, st.frame, st.x, st.y) });
    }
    items.sort((p, q) => p.y - q.y).forEach((i) => i.draw());

    // projectiles
    for (let i = shots.length - 1; i >= 0; i--) {
      const s = shots[i];
      const u = (t - s.t0) / s.dur;
      if (u >= 1 || u < 0) {
        if (u >= 1 && s.kind === "stone") puffs.push({ x: s.to[0], y: s.to[1], t0: t });
        shots.splice(i, 1);
        continue;
      }
      const gx = s.from[0] + (s.to[0] - s.from[0]) * u, gy = s.from[1] + (s.to[1] - s.from[1]) * u;
      const lift = 4 * s.arc * u * (1 - u);
      const x = Math.round(gx), y = Math.round(gy - lift);
      if (s.kind === "stone") {
        fctx.fillStyle = "#140c1c55";
        fctx.fillRect(x - 2, Math.round(gy + 8 * u) - 1, 5, 2);
        fctx.fillStyle = "#2a2420"; fctx.fillRect(x - 2, y - 1, 5, 3); fctx.fillRect(x - 1, y - 2, 3, 5);
        fctx.fillStyle = "#9a948a"; fctx.fillRect(x - 1, y - 1, 3, 3);
        fctx.fillStyle = "#c9c2b6"; fctx.fillRect(x - 1, y - 1, 1, 1);
      } else {
        const du = 0.02;
        const nx = s.from[0] + (s.to[0] - s.from[0]) * (u + du), ny = s.from[1] + (s.to[1] - s.from[1]) * (u + du) - 4 * s.arc * (u + du) * (1 - u - du);
        const ang = Math.atan2(ny - (gy - lift), nx - gx);
        const cx2 = Math.cos(ang), sy2 = Math.sin(ang);
        for (let p = -3; p <= 3; p++) {
          fctx.fillStyle = p === 3 ? "#e3e9ee" : p <= -2 ? "#f2efe6" : "#c99a5c";
          fctx.fillRect(Math.round(gx + cx2 * p), Math.round(gy - lift + sy2 * p), 1, 1);
        }
      }
    }
    for (let i = puffs.length - 1; i >= 0; i--) {
      const p = puffs[i], u = (t - p.t0) / 0.7;
      if (u >= 1) { puffs.splice(i, 1); continue; }
      const r = 2 + u * 9;
      for (let k2 = 0; k2 < 10; k2++) {
        const a = (k2 / 10) * Math.PI * 2 + k2;
        fctx.fillStyle = u < 0.5 ? "#d8c29a" : "#bba57e";
        fctx.globalAlpha = 1 - u;
        fctx.fillRect(Math.round(p.x + Math.cos(a) * r), Math.round(p.y + Math.sin(a) * r * 0.5 - u * 4), 2, 2);
      }
      fctx.globalAlpha = 1;
    }
  }

  // ---------- main loop ----------

  let clock = 0, lastNow = performance.now(), spinAcc = 0;
  function tick(now: number) {
    const dt = Math.min(0.1, (now - lastNow) / 1000) * state.speed;
    lastNow = now;
    clock += dt;
    if (state.spin) {
      spinAcc += dt;
      if (spinAcc > 0.6) {
        spinAcc = 0;
        state.dir = (state.dir + 7) % 8;
        spinHook?.();
      }
    }
    drawField(clock);
    for (const st of stages) drawStage(st, clock);
    drawPipeline(clock);
    requestAnimationFrame(tick);
  }

  async function start() {
    layoutField();
    await bakeAll();
    buildControls();
    buildRoster();
    refreshStatic();
    sizeStages();
    const ro = new ResizeObserver(() => { layoutField(); sizeStages(); });
    ro.observe(field.parentElement!);
    requestAnimationFrame(tick);
  }
  start();
}
