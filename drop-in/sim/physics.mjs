// Rapier world for the pegboard. Balls move in the board plane (z locked) and spin about z.
// Collision groups keep the hero ball out of everyone else's way:
//   statics  <-> every ball        balls <-> balls        hero <-> statics + its hidden cup only
import RAPIER from '@dimforge/rapier3d-compat';
import * as L from '../src/layout.mjs';

export { RAPIER };
export const HZ = 240;
export const PHYS = { g: 100, eBall: 0.55, ePeg: 0.6, fBall: 0.3, damping: 0.03, iters: 8 };

const G_STATIC = 0x1, G_BALL = 0x2, G_HERO = 0x4, G_CUP = 0x8;
const groups = (member, filter) => ((member << 16) | filter) >>> 0;
const PEGS = L.pegs();

export async function init() { await RAPIER.init(); }

// Builds the static board. Returns { world, info } where info maps collider handles to what they are.
export function makeWorld() {
  const world = new RAPIER.World({ x: 0, y: -PHYS.g, z: 0 });
  world.timestep = 1 / HZ;
  world.integrationParameters.numSolverIterations = PHYS.iters;
  const info = new Map();
  const S = (desc, what) => {
    const c = world.createCollider(desc.setCollisionGroups(groups(G_STATIC, G_BALL | G_HERO)).setRestitution(PHYS.ePeg).setFriction(0.25));
    info.set(c.handle, what);
    return c;
  };
  // floor, walls, a lid above the spawn line
  S(RAPIER.ColliderDesc.cuboid(L.HALF_W + 2, 1, 3).setTranslation(0, -1, 0), { kind: 'floor' });
  for (const s of [-1, 1]) S(RAPIER.ColliderDesc.cuboid(1, 50, 3).setTranslation(s * (L.HALF_W + 1), 45, 0), { kind: 'wall', side: s });
  S(RAPIER.ColliderDesc.cuboid(L.HALF_W + 2, 1, 3).setTranslation(0, L.SPAWN_Y + 3.5, 0), { kind: 'lid' });
  // bin dividers (capsules, so nothing can rest on their tops)
  L.DIVIDERS.forEach((x, i) => S(RAPIER.ColliderDesc.capsule(L.BIN_TOP / 2 - L.DIVIDER_R, L.DIVIDER_R).setTranslation(x, L.BIN_TOP / 2, 0), { kind: 'div', i }));
  // pegs
  PEGS.forEach((p, i) => S(RAPIER.ColliderDesc.ball(L.PEG_R).setTranslation(p.x, p.y, 0), { kind: 'peg', i }));
  // the hidden funnel + cup behind the B (hero only)
  const C = L.CUP, hx = L.HOLE.x;
  const cup = (desc, part = 'wall') => {
    const c = world.createCollider(desc.setCollisionGroups(groups(G_CUP, G_HERO)).setRestitution(0.25).setFriction(0.4));
    info.set(c.handle, { kind: 'cup', part });
  };
  const seg = (x0, y0, x1, y1, r) => {
    const len = Math.hypot(x1 - x0, y1 - y0), a = Math.atan2(x1 - x0, y1 - y0); // capsule axis is +y; rotate about z
    cup(RAPIER.ColliderDesc.capsule(len / 2, r).setTranslation((x0 + x1) / 2, (y0 + y1) / 2, 0)
      .setRotation({ x: 0, y: 0, z: Math.sin(-a / 2), w: Math.cos(-a / 2) }));
  };
  const wr = 0.06, gx = C.inner + wr;
  for (const s of [-1, 1]) {
    seg(hx + s * (C.mouthHalf + wr), C.mouthY, hx + s * gx, C.holeTop, wr);   // funnel wall
    seg(hx + s * gx, C.holeTop, hx + s * gx, C.floorY, wr);                    // cup wall
  }
  cup(RAPIER.ColliderDesc.cuboid(C.inner + 2 * wr, 0.1, 1).setTranslation(hx, C.floorY - 0.1, 0), 'floor');
  return { world, info };
}

export function addBall(world, { x, y, vx = 0, vy = 0, hero = false }) {
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, 0).setLinvel(vx, vy, 0)
    .enabledTranslations(true, true, false).enabledRotations(false, false, true)
    .setLinearDamping(PHYS.damping).setAngularDamping(0.2));
  const col = world.createCollider(RAPIER.ColliderDesc.ball(L.BALL_R).setDensity(1)
    .setRestitution(PHYS.eBall).setFriction(PHYS.fBall)
    .setCollisionGroups(hero ? groups(G_HERO, G_STATIC | G_CUP) : groups(G_BALL, G_STATIC | G_BALL))
    .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS), body);
  return { body, col };
}

// Steps a world while spawning balls on schedule, recording contacts and (optionally) frames.
// spawns: [{ step, x, y, vx, vy, hero, id }] sorted by step. Balls get ids in spawn order.
export function run(state, toStep, { spawns = [], onFrame, onEvent, stopIf } = {}) {
  const { world, info } = state;
  state.balls ??= [];          // id -> { body, col }
  state.byCol ??= new Map();   // collider handle -> ball id
  state.prevV ??= new Map();   // id -> [vx, vy]
  state.step ??= 0;
  const eq = new RAPIER.EventQueue(true);
  let k = 0;
  while (k < spawns.length && spawns[k].step < state.step) k++;
  for (; state.step < toStep; state.step++) {
    while (k < spawns.length && spawns[k].step === state.step) {
      const s = spawns[k++], b = addBall(world, s);
      state.balls[s.id] = b; state.byCol.set(b.col.handle, s.id);
    }
    if (onFrame && state.step % (HZ / L.FPS) === 0) onFrame(state.step / (HZ / L.FPS), state);
    for (let id = 0; id < state.balls.length; id++) {
      const b = state.balls[id];
      if (b && !b.body.isSleeping()) { const v = b.body.linvel(); state.prevV.set(id, [v.x, v.y]); }
    }
    world.step(eq);
    eq.drainCollisionEvents((h1, h2, started) => {
      if (!started || !onEvent) return;
      let a = state.byCol.get(h1), bb = state.byCol.get(h2), other = h2;
      if (a === undefined) { a = bb; bb = undefined; other = h1; }
      if (a === undefined) return;
      const pa = state.balls[a].body.translation(), va = state.prevV.get(a) || [0, 0];
      let what, n, rv = va;
      if (bb !== undefined) {
        what = { kind: 'ball', other: bb };
        const pb = state.balls[bb].body.translation(), vb = state.prevV.get(bb) || [0, 0];
        n = [pa.x - pb.x, pa.y - pb.y]; rv = [va[0] - vb[0], va[1] - vb[1]];
      } else {
        what = info.get(other) || { kind: '?' };
        if (what.kind === 'peg') { const p = PEGS[what.i]; n = [pa.x - p.x, pa.y - p.y]; }
        else if (what.kind === 'floor' || what.kind === 'lid') n = [0, 1];
        else if (what.kind === 'wall') n = [1, 0];
        else if (what.kind === 'div') n = pa.y > L.BIN_TOP - 0.3 ? [0, 1] : [1, 0];
        else n = [0, 1];
      }
      const nl = Math.hypot(n[0], n[1]) || 1;
      const speed = Math.abs((rv[0] * n[0] + rv[1] * n[1]) / nl);
      onEvent({ step: state.step + 1, t: (state.step + 1) / HZ, ball: a, ...what, x: pa.x, y: pa.y, speed });
    });
    if (stopIf && stopIf(state)) { state.step++; break; }
  }
  return state;
}

export const angleOf = q => 2 * Math.atan2(q.z, q.w);
