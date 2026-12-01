// The taught answer: where each player on the student's team goes after the
// shot, the way the game is coached.
//
// Doubles is won at the net, so the goal is the kitchen line. The one
// exception is our own serve: the return must bounce, so the serving team
// stays back. Each player runs toward their spot until it is time to
// split-step. The split step must LAND as the opponent hits the ball (a
// player still in the air when the ball is struck loses time), so the hop
// starts a moment before their contact. Wherever the player is then is their
// split-step spot; after it they keep moving in on the next ball.
//
// Physics then checks whether the team can handle the opponent's likely
// replies from those spots: that is the verdict.

import { COURT } from './physics.js';
import { travelTime, paceFor, kinematics, moveAfter, PACE_LEVELS } from './ratings.js';
import { heightComfort, MIN_CONTACT_Z, MAX_CONTACT_Z } from './opponent.js';

export const SPLIT_LEAD = 0.25;  // s before their contact that the hop starts, landing as they hit
export const READ_TIME = 0.1;    // s for the player who did not hit to read the shot
// Hit and go: a player moving forward steps through the ball, so at contact
// they are already moving toward the net at this share of their run speed,
// and there is no pause after the follow-through.
export const MOMENTUM = 0.3;
export const LINE_DEPTH = COURT.kitchen + 1;   // body about 1 ft behind the kitchen line
export const BACK_DEPTH = COURT.halfL + 0.5;   // just behind the baseline
export const SLOW_MPH = 24;      // replies slower than this are "slow balls" for the middle rule
export const SAFE = { doubles: 0.8, singles: 0.75 }; // share of likely replies handled cleanly to count as safe
export const MADE_TOLERANCE = 3; // ft short of the spot that still counts as there (a half step)
const PAIR_GAP = 9;              // ft between partners
const VOLLEY_LINE = COURT.kitchen - 1.5;
const SOFT = 0.06;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const soft = (x) => 0.5 + (0.5 * x) / (1 + Math.abs(x));

/** 'back' after our serve (the return must bounce), otherwise 'net'. */
export const goalOf = (state) => (state.rule === 'serve' ? 'back' : 'net');

/**
 * Where each player is heading: the kitchen line (or just behind the baseline
 * after a serve), shifted toward the side the ball is being played from.
 * Partners keep their sides, about 9 ft apart.
 */
export function homeSpots(state, contactX, starts) {
  const y = goalOf(state) === 'back' ? -BACK_DEPTH : -LINE_DEPTH;
  if (starts.length === 1) return [{ x: clamp(0.4 * contactX, -4, 4), y }];
  const centre = clamp(0.35 * contactX, -3.5, 3.5);
  const left = { x: centre - PAIR_GAP / 2, y }, right = { x: centre + PAIR_GAP / 2, y };
  return starts[0].x <= starts[1].x ? [left, right] : [right, left];
}

/**
 * How cleanly a player standing at `pos` (split step landed) handles a
 * reply: on time, and at a comfortable height rather than a half volley at
 * the feet. 0–1.
 */
export function handleValue(pos, profile, reply, noVolley = false) {
  const { path } = reply;
  const tc = reply.contact.t;
  // The kitchen rule is about where the player stands: outside the sideline
  // (an Erne) they may volley right by the net.
  const outside = Math.abs(pos.x) > COURT.halfW + 0.3;
  let best = 0;
  for (let k = 1; k < path.n; k++) {
    const y = path.y[k], z = path.z[k];
    if (y >= -0.2 || z < MIN_CONTACT_Z || z > MAX_CONTACT_Z) continue;
    if (k < path.bounceIdx && (noVolley || (-y < VOLLEY_LINE && !outside))) continue;
    const dist = Math.hypot(path.x[k] - pos.x, y - pos.y) - profile.reach;
    const m = path.t[k] - tc - (profile.reaction + travelTime(Math.max(0, dist), profile));
    if (m < -0.3) continue;
    const v = soft(m / SOFT) * (0.45 + 0.55 * heightComfort(z));
    if (v > best) best = v;
  }
  return best;
}

/**
 * How a player moves toward their spot: forward runs are faster than
 * shuffles, and the hitter moving forward hits and goes (already moving at
 * contact, no pause after the follow-through).
 */
function moveModel(r, start, home, dist, goal) {
  const fwd = dist > 1e-6 ? Math.max(0, Math.abs(start.y) - Math.abs(home.y)) / dist : 0;
  const momentum = r.hits && goal === 'net' ? MOMENTUM * fwd : 0;
  const lag = r.hits ? r.profile.followThrough * (1 - fwd) : READ_TIME;
  const k = kinematics(r.profile, fwd, momentum * r.profile.runSpeed);
  return { fwd, lag, k };
}

/**
 * Ground covered running for `tRun`, plus the hop: the player brakes into
 * the split step, so the body keeps travelling (slowing to a stop) while in
 * the air, and lands as the opponent hits.
 */
function reachIn(tRun, k) {
  const run = moveAfter(tRun, k);
  return run.d + 0.5 * run.v * SPLIT_LEAD;
}

/** Can a player in the plan get to `point` (feet down) by the opponent's contact? */
export function canGetTo(p, point) {
  const d = Math.hypot(point.x - p.start.x, point.y - p.start.y);
  if (d < 0.5) return true;
  const fwd = Math.max(0, Math.abs(p.start.y) - Math.abs(point.y)) / d;
  const k = kinematics(p.profile, fwd, p.k.v0 > 0 ? MOMENTUM * fwd * p.profile.runSpeed : 0);
  return reachIn(p.tRun, k) >= d - 0.5;
}

/**
 * The plan for every player on the student's team.
 * @returns { goal, tc, players: [{ who, hits, start, home, split, made, ... }],
 *            handle, verdict: 'made' | 'partial' | 'exposed', perReply }
 */
export function planMoves(state, analysis, profiles) {
  const doubles = state.format === 'doubles';
  const youHit = !(doubles && state.hitter === 'partner');
  const roster = [{ who: 0, pos: state.student, profile: profiles.student, hits: youHit }];
  if (doubles) roster.push({ who: 1, pos: state.partner, profile: profiles.partner, hits: !youHit });
  const { main } = analysis;
  const tc = main.t;
  const homes = homeSpots(state, main.x, roster.map((r) => r.pos));

  const players = roster.map((r, i) => {
    const start = { x: r.pos.x, y: r.pos.y };
    let home = homes[i];
    // Within a step and a half of the spot already: hold, do not shuffle a foot.
    if (Math.hypot(home.x - start.x, home.y - start.y) < 1.5) home = { ...start };
    const dist = Math.hypot(home.x - start.x, home.y - start.y);
    const mv = moveModel(r, start, home, dist, goalOf(state));
    const tRun = Math.max(0, tc - mv.lag - SPLIT_LEAD);
    const reach = reachIn(tRun, mv.k);
    const f = dist > 1e-6 ? Math.min(1, reach / dist) : 1;
    const split = { x: start.x + f * (home.x - start.x), y: start.y + f * (home.y - start.y) };
    const covered = f * dist;
    return {
      who: r.who, hits: r.hits, profile: r.profile, start, home, split, tRun, dist, covered,
      lag: mv.lag, k: mv.k, reach,
      short: Math.max(0, dist - covered), made: dist - covered <= MADE_TOLERANCE,
      // Running forward takes longer strides than a sideways shuffle.
      steps: Math.round(covered / (r.profile.stepLength + 0.8 * mv.fwd)),
      pace: paceFor(dist, tRun, r.profile, reach),
      hopAt: tc - SPLIT_LEAD,
    };
  });
  // Within a half step of the spot counts as there: that is a sprint, not "can't".
  for (const p of players) {
    if (p.made && p.pace.level.key === 'impossible') p.pace = { ...p.pace, level: PACE_LEVELS.find((l) => l.key === 'sprint') };
  }

  // How well the team handles their likely replies from the split-step spots.
  const noVolley = state.rule === 'serve'; // after our serve, their return must bounce
  let handled = 0, totW = 0;
  const perReply = analysis.replies.map((rep) => {
    const vals = players.map((p) => handleValue(p.split, p.profile, rep, noVolley));
    handled += rep.w * Math.max(...vals);
    totW += rep.w;
    return vals;
  });
  const handle = totW ? handled / totW : 0;
  const verdict = handle < SAFE[doubles ? 'doubles' : 'singles'] ? 'exposed' : players.every((p) => p.made) ? 'made' : 'partial';
  return { goal: goalOf(state), tc, players, handle, verdict, perReply };
}

/**
 * Who takes the middle (doubles):
 *  - fast balls: the player crosscourt from the opponent who hit it;
 *  - slow balls (high drops, dinks): the forehand, whoever is crosscourt.
 * Falls back to the other rule when one cannot decide (ball hit from the
 * middle, or both or neither forehand facing the middle).
 * @returns { fast: {who, why} | null, slow: {who, why} | null, leftWho, rightWho, midX }
 */
export function middleRule(state, plan, contactX) {
  if (plan.players.length < 2) return null;
  const [a, b] = plan.players;
  const [left, right] = a.split.x <= b.split.x ? [a, b] : [b, a];
  const hand = (who) => (who === 0 ? state.studentHand : state.partnerHand) || 'R';
  const forehands = [];
  if (hand(left.who) === 'R') forehands.push(left.who);   // right-hander on the left: forehand to the middle
  if (hand(right.who) === 'L') forehands.push(right.who); // left-hander on the right: forehand to the middle
  const forehand = forehands.length === 1 ? forehands[0] : null;
  // Same x on both sides is straight across, so crosscourt is the other side.
  const cross = Math.abs(contactX) >= 1.5 ? (contactX > 0 ? left.who : right.who) : null;
  const pick = (first, second, w1, w2) => (first != null ? { who: first, why: w1 } : second != null ? { who: second, why: w2 } : null);
  return {
    fast: pick(cross, forehand, 'crosscourt', 'forehand'),
    slow: pick(forehand, cross, 'forehand', 'crosscourt'),
    leftWho: left.who, rightWho: right.who,
    midX: (left.split.x + right.split.x) / 2,
  };
}

/** Owner of a middle ball under the rule (0 you, 1 partner, or null). */
export function middleOwner(rule, mph) {
  if (!rule) return null;
  const r = mph >= SLOW_MPH ? rule.fast : rule.slow;
  return r ? r.who : null;
}
