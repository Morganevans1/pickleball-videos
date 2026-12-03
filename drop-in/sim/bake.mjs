// Bakes the whole :30 of physics once, so every render frame is a lookup.
//   node sim/bake.mjs [outDir=data]
// Nothing is keyframed: each ball is a real Rapier body. To make the story land on the music we *search*
// starting conditions (deterministically) and keep runs where the physics happens to do what we need:
//   1. one ball, dropped at the start, lands in OPEN PLAY during the two-beat breath before the drums;
//   2. ten balls, dropped on eighth notes when the drums enter, spread across the programs;
//   3. the flood fills every bin without overflowing;
//   4. the hero ball drops into the cut-out in the BOUNCE "B" exactly on the downbeat where the music lifts.
import fs from 'fs';
import path from 'path';
import * as P from './physics.mjs';
import * as L from '../src/layout.mjs';

const OUT = process.argv[2] || 'data';
const HZ = P.HZ, SPF = HZ / L.FPS, FRAMES = L.DUR * L.FPS;
const S = t => Math.round(t * HZ);
const NF = 480;                                  // flood size
const T_FLOOD0 = L.beat(30), T_FLOOD1 = L.beat(33);
const SOLO_T = 0.15;
const SOLO_LAND = [6.40, 6.62];                  // inside the two-beat breath (beats 14-15)
function halton(i, b) { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; }
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const log = (...a) => console.log('[bake]', ...a);
const t0 = Date.now();

await P.init();
const base = P.makeWorld();
const STATIC = base.world.takeSnapshot();
const fromSnap = (snap, extra = {}) => ({ world: P.RAPIER.World.restoreSnapshot(snap), info: base.info, ...extra });
const cloneState = st => ({ world: P.RAPIER.World.restoreSnapshot(st.world.takeSnapshot()), info: base.info, step: st.step,
  balls: st.balls.map(b => b && { body: null, handle: b.handle ?? b.body.handle, colHandle: b.colHandle ?? b.col.handle }), byCol: new Map(st.byCol), prevV: new Map(st.prevV) });
// re-bind body/collider wrappers after a snapshot restore
function rebind(st) {
  st.balls = st.balls.map(b => b && { body: st.world.getRigidBody(b.handle ?? b.body.handle), col: st.world.getCollider(b.colHandle ?? b.col.handle) });
  return st;
}
const restore = (snapState) => rebind(cloneState(snapState));

// ------------------------------------------------------------------ 1. the solo ball
let solo = null;
for (let i = 1; i < 6000 && !solo; i++) {
  const x = -5 + 10 * halton(i, 2), vx = -1 + 2 * halton(i, 3);
  const st = fromSnap(STATIC);
  let land = null, hits = 0, behindSign = false;
  P.run(st, S(SOLO_T + 8), {
    spawns: [{ step: S(SOLO_T), x, y: L.SPAWN_Y, vx, id: 0 }],
    onEvent: e => { if (e.kind === 'peg') hits++; if (e.kind === 'floor' && !land) land = e; },
    onFrame: (f, s) => { const p = s.balls[0]?.body.translation(); if (p && Math.abs(p.x) < 9 && p.y < L.SIGN.top && p.y > L.SIGN.bottom) behindSign = true; },
    stopIf: () => land !== null,
  });
  if (land && land.t >= SOLO_LAND[0] && land.t <= SOLO_LAND[1] && L.binOf(land.x) === L.OPEN_PLAY && hits >= 18 && behindSign)
    solo = { x, vx, land: land.t, hits, tries: i };
}
if (!solo) throw new Error('no solo drop found');
log('solo', JSON.stringify(solo));

// ------------------------------------------------------------------ main run, with checkpoints
const spawns = [{ step: S(SOLO_T), x: solo.x, y: L.SPAWN_Y, vx: solo.vx, id: 0, kind: 'solo' }];
let main = { world: P.RAPIER.World.restoreSnapshot(STATIC), info: base.info };
P.run(main, S(L.T_KICK) - 1, { spawns });
const snapKick = cloneState(main);

// ------------------------------------------------------------------ 2. the ten
function tenSpawns(seed) {
  const R = rng(seed * 7919 + 13), xs = [];
  while (xs.length < 10) { const x = -21 + 42 * R(); if (xs.every(o => Math.abs(o - x) > 2.4)) xs.push(x); }
  return xs.map((x, i) => ({ step: S(L.T_KICK + i * L.BEAT / 2), x, y: L.SPAWN_Y, vx: (R() - 0.5) * 1.2, id: 1 + i, kind: 'ten' }));
}
let ten = null;
for (let seed = 1; seed <= 80; seed++) {
  const st = restore(snapKick), sp = tenSpawns(seed), land = {};
  P.run(st, S(T_FLOOD0), { spawns: sp, onEvent: e => { if (e.ball >= 1 && e.ball <= 10 && e.y < L.BIN_TOP - 0.5 && !(e.ball in land) && (e.kind === 'floor' || e.kind === 'ball')) land[e.ball] = e; } });
  const bins = new Set(Object.values(land).map(e => L.binOf(e.x)));
  const n = Object.keys(land).length, last = Math.max(...Object.values(land).map(e => e.t));
  const score = bins.size * 10 + n * 3 - Math.max(0, last - T_FLOOD0) * 5;
  if (!ten || score > ten.score) ten = { seed, score, bins: bins.size, landed: n, last };
  if (bins.size === 6 && n === 10) break;
}
log('ten', JSON.stringify(ten));
spawns.push(...tenSpawns(ten.seed));
main = restore(snapKick);
P.run(main, S(T_FLOOD0) - 1, { spawns });
const snapFlood = cloneState(main);

// ------------------------------------------------------------------ 3. the flood
function floodSpawns(seed) {
  const R = rng(seed * 104729 + 7), out = [];
  const slots = []; for (let x = -23.2; x <= 23.2; x += 1.16) slots.push(x);
  const n0 = S(T_FLOOD0), n1 = S(T_FLOOD1);
  for (let k = 0; k < NF; k++) {
    const u = k / NF, step = n0 + Math.floor(u * (n1 - n0));
    const slot = slots[(k * 17) % slots.length];
    out.push({ step, x: slot + (R() - 0.5) * 0.1, y: L.SPAWN_Y + (R() - 0.5) * 0.4, vx: (R() - 0.5) * 2, vy: -6 - R() * 2, id: 11 + k, kind: 'flood' });
  }
  return out;
}
const CAP = 118;
let flood = null;
for (let seed = 1; seed <= 12 && !flood; seed++) {
  const st = restore(snapFlood), sp = floodSpawns(seed);
  P.run(st, S(L.DUR), { spawns: [...spawns, ...sp] });
  const counts = [0, 0, 0, 0, 0, 0];
  let stray = 0;
  st.balls.forEach(b => { const p = b.body.translation(); if (p.y < L.BIN_TOP) counts[L.binOf(p.x)]++; else stray++; });
  log(`flood seed ${seed}: bins ${counts.join(' ')}  still above bins ${stray}`);
  if (Math.max(...counts) <= CAP && stray === 0) flood = { seed, counts };
}
if (!flood) throw new Error('flood overflowed every seed');
spawns.push(...floodSpawns(flood.seed));
const HERO_ID = 11 + NF;

// Record the whole run without the hero; the hero only touches the pegs and its cup, so it can't change this.
function record(withHero) {
  const st = fromSnap(STATIC);
  const N = HERO_ID + 1, pos = new Float32Array(FRAMES * N * 3).fill(NaN), events = [];
  P.run(st, S(L.DUR) + 1, {
    spawns: withHero ? [...spawns, withHero].sort((a, b) => a.step - b.step || a.id - b.id) : spawns,
    onFrame: (f, s) => {
      if (f >= FRAMES) return;
      s.balls.forEach((b, id) => { if (!b) return; const p = b.body.translation(), q = b.body.rotation(), o = (f * N + id) * 3; pos[o] = p.x; pos[o + 1] = p.y; pos[o + 2] = P.angleOf(q); });
    },
    onEvent: e => events.push(e),
  });
  return { pos, events, N };
}
const R0 = record(null);
log('recorded run without hero', ((Date.now() - t0) / 1000).toFixed(0) + 's');

// ------------------------------------------------------------------ 4. the hero
// Search in a pegs-only world, then place each candidate in time so it lands on T_DROP.
const N0 = R0.N;
function overlapsFlood(path, f0) {
  for (let i = 0; i < path.length; i++) {
    const f = f0 + i; if (f >= FRAMES) break;
    const [hx, hy] = path[i];
    for (let id = 0; id < HERO_ID; id++) {
      const o = (f * N0 + id) * 3, x = R0.pos[o];
      if (x !== x) continue;
      if (Math.hypot(x - hx, R0.pos[o + 1] - hy) < 1.02) return true;
    }
  }
  return false;
}
let hero = null, R1 = null, heroLand = null;
const tried = { cup: 0, timing: 0, overlap: 0, refine: 0 };
const heroAt = (c, step) => ({ step, x: c.x, y: L.SPAWN_Y, vx: c.vx, hero: true, id: HERO_ID, kind: 'hero' });
for (let i = 1; i < 20000 && !hero; i++) {
  const x = -16 + 14 * halton(i, 2), vx = -1.5 + 3 * halton(i, 3);
  const st = fromSnap(STATIC);
  let land = null, hits = 0, settled = 0; const path = [];
  P.run(st, S(9), {
    spawns: [{ step: 0, x, y: L.SPAWN_Y, vx, hero: true, id: 0 }],
    onFrame: (f, s) => { const p = s.balls[0].body.translation(); path.push([p.x, p.y]); },
    onEvent: e => { if (e.kind === 'peg') hits++; if (e.kind === 'cup' && e.part === 'floor' && !land) land = e; },
    stopIf: s => {
      if (!land) return false;
      const b = s.balls[0].body, p = b.translation(), v = b.linvel();
      settled = Math.hypot(p.x - L.HOLE.x, p.y - L.HOLE.y) < 0.08 && Math.hypot(v.x, v.y) < 0.2 ? settled + 1 : 0;
      return settled > HZ * 0.3;
    },
  });
  if (!land || settled <= HZ * 0.3) continue;
  tried.cup++;
  const F = land.step / HZ, spawnStep = S(L.T_HERO) - land.step, spawnT = spawnStep / HZ;
  if (hits < 9 || spawnT < 15.4 || spawnT > 17.6) { tried.timing++; continue; }
  // the frames this path covers in the final cut (path[k] is the state k frames after spawn)
  const fOff = spawnStep / SPF;
  const pathAtFrames = [];
  for (let f = Math.ceil(fOff); f < FRAMES; f++) { const k = f - fOff, k0 = Math.floor(k), a = k - k0; const p0 = path[Math.min(k0, path.length - 1)], p1 = path[Math.min(k0 + 1, path.length - 1)]; pathAtFrames.push([p0[0] + (p1[0] - p0[0]) * a, p0[1] + (p1[1] - p0[1]) * a]); }
  if (overlapsFlood(pathAtFrames, Math.ceil(fOff))) { tried.overlap++; continue; }
  // The full world nudges the hero's path by a step or two, so place it in time with full runs.
  let step = spawnStep;
  for (let it = 0; it < 6; it++) {
    const R = record(heroAt({ x, vx }, step));
    const ev = R.events.find(e => e.ball === HERO_ID && e.kind === 'cup' && e.part === 'floor');
    const o = ((FRAMES - 1) * R.N + HERO_ID) * 3;
    if (!ev || Math.hypot(R.pos[o] - L.HOLE.x, R.pos[o + 1] - L.HOLE.y) > 0.08) break;
    const err = S(L.T_HERO) - ev.step;
    log(`  hero candidate ${i}: spawn step ${step} lands ${ev.t.toFixed(4)}s (off by ${err} steps)`);
    if (Math.abs(err) <= 1) { R1 = R; heroLand = ev; hero = { x, vx, F: (ev.step - step) / HZ, hits, spawnStep: step, spawnT: step / HZ, tries: i }; break; }
    step += err;
  }
  if (!hero) tried.refine++;
}
if (!hero) throw new Error('no hero drop found ' + JSON.stringify(tried));
log('hero', JSON.stringify(hero), JSON.stringify(tried));
const heroSpawn = heroAt(hero, hero.spawnStep);

// ------------------------------------------------------------------ checks
// The hero never touches another ball, but adding a body nudges the solver's rounding, so the flood in
// the final run is not bit-identical to R0. Check the final run itself: no visible overlaps, no overflow.
{
  let minD = 9;
  for (let f = 0; f < FRAMES; f++) {
    const h = (f * R1.N + HERO_ID) * 3, hx = R1.pos[h], hy = R1.pos[h + 1];
    if (hx !== hx || hy < L.SIGN.top + 0.5) continue;           // behind the sign nobody can see it
    for (let id = 0; id < HERO_ID; id++) { const o = (f * R1.N + id) * 3; if (R1.pos[o] === R1.pos[o]) minD = Math.min(minD, Math.hypot(R1.pos[o] - hx, R1.pos[o + 1] - hy)); }
  }
  log('hero closest approach to another ball:', minD.toFixed(3));
  if (minD < 0.97) throw new Error('hero visibly overlaps another ball');
}
const soloLand = R1.events.find(e => e.ball === 0 && e.kind === 'floor');
{ const lb = {}; for (const e of R1.events) if (e.ball >= 1 && e.ball <= 10 && !(e.ball in lb) && e.y < L.BIN_TOP - 0.5 && (e.kind === 'floor' || e.kind === 'ball')) lb[e.ball] = L.binOf(e.x);
  const c = [0, 0, 0, 0, 0, 0]; for (let id = 0; id < HERO_ID; id++) { const o = ((FRAMES - 1) * R1.N + id) * 3; c[L.binOf(R1.pos[o])] += R1.pos[o + 1] < L.BIN_TOP ? 1 : 0; }
  log('final run: ten bins', Object.values(lb).join(''), ' bin counts', c.join(' ')); }
log(`checks ok: hero lands ${heroLand.t.toFixed(4)}s content (target ${L.T_HERO.toFixed(4)}, video ${L.video(heroLand.t).toFixed(4)} vs drop ${L.T_DROP.toFixed(4)}), solo lands ${soloLand.t.toFixed(3)}s in ${L.BINS[L.binOf(soloLand.x)]}`);

// ------------------------------------------------------------------ write
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'sim.bin'), Buffer.from(R1.pos.buffer));
const kindOf = id => id === 0 ? 'solo' : id <= 10 ? 'ten' : id === HERO_ID ? 'hero' : 'flood';
const ev = R1.events.filter(e => e.speed > 0.4 || e.kind === 'cup').map(e => [+e.t.toFixed(4), e.kind, e.ball, e.i ?? e.other ?? e.part ?? -1, +e.x.toFixed(2), +e.y.toFixed(2), +e.speed.toFixed(2)]);
const landings = {};
for (const e of R1.events) if (!(e.ball in landings) && e.y < L.BIN_TOP - 0.5 && (e.kind === 'floor' || (e.kind === 'ball' && e.y < L.BIN_TOP - 1))) landings[e.ball] = [+e.t.toFixed(3), L.binOf(e.x)];
const meta = {
  fps: L.FPS, frames: FRAMES, balls: R1.N, hz: HZ, g: P.PHYS.g, ids: { solo: 0, ten: [1, 10], flood: [11, 10 + NF], hero: HERO_ID },
  spawnT: Object.fromEntries([...spawns, heroSpawn].map(s => [s.id, +(s.step / HZ).toFixed(4)])),
  solo, ten: { seed: ten.seed, bins: ten.bins }, flood: { seed: flood.seed, counts: flood.counts }, hero: { ...hero, landT: heroLand.t },
  freeze: L.FREEZE, lag: L.LAG, tHero: L.T_HERO,
  landings, kinds: Array.from({ length: R1.N }, (_, id) => kindOf(id)),
};
fs.writeFileSync(path.join(OUT, 'sim.json'), JSON.stringify(meta));
fs.writeFileSync(path.join(OUT, 'events.json'), JSON.stringify(ev));
log(`wrote ${OUT}/ (${R1.N} balls, ${ev.length} contacts) in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
