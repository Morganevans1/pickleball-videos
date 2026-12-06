// Unit art preview: bakes every sprite, then shows a live battlefield, the roster,
// all sixteen facings and the rendering pipeline.

import { DIRS, DIR_NAMES, Sheet, bakeSheet, drawSprite, frameAt, stageImage } from "../art/bake";
import { TEAMS } from "../art/palette";
import { TREES, UNITS, UnitArt } from "../art/units";
import { grassTexture } from "../art/terrain";
import { rng } from "../art/math";

{
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const BLUE = TEAMS[0].color, RED = TEAMS[1].color;

  const state = { team: BLUE, dir: 6, zoom: 2, speed: 1, spin: false, unit: "swordsman", anim: "walk" };
  const sheets = new Map<string, Sheet>();
  const grass = grassTexture();

  // ---------- baking with progress ----------

  async function bakeAll() {
    const all: UnitArt[] = [...UNITS, ...TREES];
    const total = all.reduce((n, a) => n + a.anims.reduce((m, x) => m + x.frames * (a.dirs ?? DIRS), 0), 0);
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
    buildFacing();
    $("spin").addEventListener("click", () => {
      state.spin = !state.spin;
      $("spin").setAttribute("aria-pressed", String(state.spin));
    });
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

  function buildFacing() {
    const el = $("facing");
    el.innerHTML = "";
    const turn = (label: string, glyph: string, step: number) => {
      const b = document.createElement("button");
      b.textContent = glyph;
      b.title = label;
      b.setAttribute("aria-label", label);
      b.addEventListener("click", () => {
        state.spin = false;
        $("spin").setAttribute("aria-pressed", "false");
        setDir(state.dir + step);
      });
      return b;
    };
    const out = document.createElement("output");
    out.id = "facing-now";
    out.setAttribute("aria-live", "polite");
    el.append(turn("Turn anticlockwise", "↺", -1), out, turn("Turn clockwise", "↻", 1));
    showDir();
  }
  const showDir = () => { $("facing-now").textContent = DIR_NAMES[state.dir]; };
  function setDir(d: number) {
    state.dir = ((d % DIRS) + DIRS) % DIRS;
    showDir();
    markCompass();
    pipeKey = "";
  }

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
    const s = sheetOf(state.unit);
    const hub = document.createElement("div");
    hub.className = "hub";
    const b = document.createElement("b");
    b.textContent = s.art.name;
    const a = document.createElement("span");
    a.textContent = `${s.anims[state.anim].label} · pick a facing`;
    hub.append(b, a);
    root.appendChild(hub);
    for (let d = 0; d < DIRS; d++) {
      const [row, col] = RING[d];
      const fig = document.createElement("figure");
      fig.style.gridArea = `${row + 1} / ${col + 1}`;
      const btn = document.createElement("button");
      btn.className = "face";
      btn.dataset.dir = String(d);
      btn.setAttribute("aria-label", `Face ${DIR_NAMES[d]}`);
      btn.addEventListener("click", () => setDir(d));
      const cap = document.createElement("figcaption");
      cap.textContent = DIR_NAMES[d];
      btn.append(makeStage(s, state.anim, d), cap);
      fig.append(btn);
      root.appendChild(fig);
    }
    markCompass();
    sizeStages();
  }
  // grid cell [row, col] of each facing: E at the right, clockwise round the edge of a 5×5 grid
  const RING: [number, number][] = [
    [2, 4], [3, 4], [4, 4], [4, 3], [4, 2], [4, 1], [4, 0], [3, 0],
    [2, 0], [1, 0], [0, 0], [0, 1], [0, 2], [0, 3], [0, 4], [1, 4],
  ];
  function markCompass() {
    for (const b of document.querySelectorAll<HTMLButtonElement>("#compass .face")) b.setAttribute("aria-pressed", String(Number(b.dataset.dir) === state.dir));
  }

  function sizeStages() {
    // compass stages size themselves to their grid cells
    for (const st of stages) {
      if (st.dir !== undefined) continue;
      st.canvas.style.width = `${st.canvas.width * state.zoom}px`;
      st.canvas.style.height = `${st.canvas.height * state.zoom}px`;
    }
  }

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
    // crop every cell to the box this animation actually uses, then show it at game size if it fits
    let x0 = cw, y0 = ch, x1 = 0, y1 = 0;
    for (let d = 0; d < s.dirs; d++) {
      for (let f = 0; f < a.frames; f++) {
        const q = s.rects[(s.rows[a.name] + d) * s.cols + f];
        if (!q.w) continue;
        x0 = Math.min(x0, q.dx); y0 = Math.min(y0, q.dy); x1 = Math.max(x1, q.dx + q.w); y1 = Math.max(y1, q.dy + q.h);
      }
    }
    const bw = x1 - x0 + 6, bh = y1 - y0 + 6;
    const k = a.frames * bw * 2 <= (c.parentElement?.clientWidth ?? 0) ? 2 : 1;
    c.width = a.frames * bw * k; c.height = s.dirs * bh * k;
    c.style.width = `${c.width}px`;
    const ctx = c.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#1c140d";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.save();
    ctx.scale(k, k);
    for (let d = 0; d < s.dirs; d++) {
      for (let f = 0; f < a.frames; f++) drawSprite(ctx, s, state.team, a.name, d, f, f * bw + 3 - x0 + s.art.anchor[0], d * bh + 3 - y0 + s.art.anchor[1]);
    }
    ctx.restore();
    ctx.strokeStyle = "#ffffff22";
    for (let i = 1; i < a.frames; i++) { ctx.beginPath(); ctx.moveTo(i * bw * k + 0.5, 0); ctx.lineTo(i * bw * k + 0.5, c.height); ctx.stroke(); }
    for (let j = 1; j < s.dirs; j++) { ctx.beginPath(); ctx.moveTo(0, j * bh * k + 0.5); ctx.lineTo(c.width, j * bh * k + 0.5); ctx.stroke(); }
    const units = [...sheets.values()].filter((x) => x.dirs > 1);
    const total = units.reduce((n, x) => n + x.frames, 0);
    const packed = units.reduce((n, x) => n + x.w * x.h, 0), loose = units.reduce((n, x) => n + x.frames * x.art.cell[0] * x.art.cell[1], 0);
    $("sheet-cap").textContent = `The ${s.art.name.toLowerCase()}'s ${a.label.toLowerCase()}: ${s.dirs} facings (rows) × ${a.frames} frames, shown at ${k === 2 ? "game size" : "half game size"}. All ${total.toLocaleString()} unit frames are trimmed and packed tightly, which takes ${Math.round((100 * packed) / loose)}% of the memory of storing them in full cells.`;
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
  const FS = 1.3; // battlefield distances, matched to the sprite scale
  const FH = Math.round(224 * FS);
  let cx = 240, cy = 120, k = 1;

  const dirTo = (a: [number, number], b: [number, number]) => {
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    return ((Math.round(ang / ((2 * Math.PI) / DIRS)) % DIRS) + DIRS) % DIRS;
  };

  function layoutField() {
    const cssW = field.parentElement!.clientWidth;
    const W = Math.max(200, Math.floor(cssW / 2));
    field.width = W;
    field.height = FH;
    field.style.height = `${FH * (cssW / W)}px`;
    cx = Math.round(W / 2); cy = Math.round(116 * FS); k = Math.min(FS, Math.max(0.5, W / 520));
    const P = (x: number, y: number): [number, number] => [Math.round(cx + x * k), Math.round(cy + y * FS)];

    const rand = rng(11);
    trees = [];
    for (let x = -16; x < W + 16; x += Math.round((13 + rand() * 9) * FS)) {
      trees.push({ id: TREES[Math.floor(rand() * TREES.length)].id, x, y: Math.round((22 + rand() * 26) * FS) });
    }
    for (let i = 0; i < 4; i++) trees.push({ id: TREES[i % TREES.length].id, x: Math.round(i < 2 ? (8 + i * 14) * FS : W - (10 + (i - 2) * 16) * FS), y: Math.round((150 + i * 14) * FS) });
    const chopTree = P(-128, -66);
    trees.push({ id: "oak1", x: chopTree[0], y: chopTree[1] });

    const duelL = P(-14, 0), duelR = P(14, 0), duelIn = P(110, 0);
    const archerAt = P(-80, 34), catAt = P(132, -28);
    const chopAt: [number, number] = [chopTree[0] + 4, chopTree[1] + 16];
    const pile = P(-190, 30);
    const goldA = P(-200, -22), goldB = P(70, -22);
    const rideA = P(-170, 74), rideB = P(170, 74);
    const walkT = (a: [number, number], b: [number, number], speed: number) => Math.hypot(b[0] - a[0], b[1] - a[1]) / (speed * FS);

    actors = [
      { // worker chopping and hauling lumber
        sheet: "worker", team: BLUE, segs: [
          { dur: 3.4, anim: "chop", from: chopAt, dir: 12 },
          { dur: walkT(chopAt, pile, 20), anim: "carryWood", from: chopAt, to: pile },
          { dur: 0.6, anim: "idle", from: pile, dir: 8 },
          { dur: walkT(pile, chopAt, 22), anim: "walk", from: pile, to: chopAt },
        ],
      },
      { // worker hauling gold
        sheet: "worker", team: BLUE, phase: 3, segs: [
          { dur: walkT(goldA, goldB, 20), anim: "carryGold", from: goldA, to: goldB },
          { dur: 0.8, anim: "idle", from: goldB, dir: 4 },
          { dur: walkT(goldB, goldA, 22), anim: "walk", from: goldB, to: goldA },
          { dur: 0.8, anim: "idle", from: goldA, dir: 4 },
        ],
      },
      { sheet: "swordsman", team: BLUE, segs: [
          { dur: 3, anim: "idle", from: duelL, dir: 0 },
          { dur: 6, anim: "attack", from: duelL, dir: 0 },
          { dur: 3, anim: "idle", from: duelL, dir: 0 },
        ] },
      { sheet: "swordsman", team: RED, segs: [
          { dur: 3, anim: "walk", from: duelIn, to: duelR },
          { dur: 6, anim: "attack", from: duelR, dir: 8 },
          { dur: 0.8, anim: "death", from: duelR, dir: 8 },
          { dur: 2.2, anim: "death", from: duelR, dir: 8, hold: true },
        ] },
      { sheet: "archer", team: BLUE, target: () => [catAt[0], catAt[1] - 16], segs: [{ dur: 4, anim: "shoot", from: archerAt, dir: dirTo(archerAt, catAt) }] },
      { sheet: "catapult", team: RED, target: () => P(-110, 6), segs: [
          { dur: 10 / 12, anim: "attack", from: catAt, dir: dirTo(catAt, archerAt) },
          { dur: 2.6, anim: "idle", from: catAt, dir: dirTo(catAt, archerAt) },
        ] },
      { sheet: "rider", team: BLUE, segs: [
          { dur: walkT(rideA, rideB, 34), anim: "walk", from: rideA, to: rideB },
          { dur: 1, anim: "idle", from: rideB, dir: 8 },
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
    const dir = seg.dir ?? (seg.to ? dirTo(seg.from, seg.to) : 4);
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
        if (a.sheet === "archer") shots.push({ kind: "arrow", from: [st.x + 5, st.y - 26], to, t0: t, dur: 0.5, arc: 13 });
        else shots.push({ kind: "stone", from: [st.x - 3, st.y - 44], to, t0: t, dur: 1.15, arc: 60 });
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
        for (let p = -4; p <= 4; p++) {
          fctx.fillStyle = p === 4 ? "#e3e9ee" : p <= -3 ? "#f2efe6" : "#c99a5c";
          fctx.fillRect(Math.round(gx + cx2 * p), Math.round(gy - lift + sy2 * p), 1, 1);
        }
      }
    }
    for (let i = puffs.length - 1; i >= 0; i--) {
      const p = puffs[i], u = (t - p.t0) / 0.7;
      if (u >= 1) { puffs.splice(i, 1); continue; }
      const r = 3 + u * 12;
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
      if (spinAcc > 0.3) {
        spinAcc = 0;
        setDir(state.dir - 1);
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
