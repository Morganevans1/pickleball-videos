// Plain-language coach's note for the current scenario.

import { COURT } from './physics.js';

const r1 = (v) => Math.round(v * 10) / 10;
const ft = (v) => `${Math.round(v)} ft`;

export function describeDirection(dx, dy) {
  // The student faces +y; their left is −x.
  const parts = [];
  if (Math.abs(dy) >= 1) parts.push(dy > 0 ? `${ft(Math.abs(dy))} forward` : `${ft(Math.abs(dy))} back`);
  if (Math.abs(dx) >= 1) parts.push(dx < 0 ? `${ft(Math.abs(dx))} to your left` : `${ft(Math.abs(dx))} to your right`);
  return parts.length ? parts.join(' and ') : 'where you are';
}

export function zoneName(y) {
  const d = Math.abs(y);
  if (d < COURT.kitchen) return 'in the kitchen';
  if (d < COURT.kitchen + 1.5) return 'at the kitchen line';
  if (d < 17) return 'in the transition zone';
  if (d <= COURT.halfL) return 'near the baseline';
  return 'behind the baseline';
}

export function shotSummary(shot) {
  const s = shot.shot.name.toLowerCase();
  const lane = Math.abs(shot.hx) < 0.12 ? 'down the middle' : ((shot.path.landX < 0) === (shot.path.x[0] < 0) ? 'down the line' : 'crosscourt');
  return `Your ${s} leaves at ${Math.round(shot.mph)} mph, clears the net by ${r1(shot.clearance)} ft and lands ${zoneName(shot.path.landY).replace('in the ', 'in their ').replace('near the', 'near their').replace('at the', 'at their')}, ${lane}.`;
}

export function opponentSummary(analysis) {
  if (analysis.outcome === 'winner') return 'They cannot get a paddle on it in time. Winner.';
  if (analysis.outcome === 'out') return 'This lands out. A smart opponent lets it go.';
  if (analysis.outcome === 'forced-error') return 'They can reach it, but have no reliable reply. Expect an error.';
  const m = analysis.main;
  return `They ${contactWords(analysis)}, ${zoneName(m.y).replace('the ', 'their ')}, ${r1(m.t)} s after you hit.`;
}

// Say whether bouncing is the rule, the only option, or a choice.
function contactWords(analysis) {
  const m = analysis.main;
  if (analysis.mustBounce) return 'must let it bounce (two-bounce rule) and will take it';
  if (m.kind === 'bounce' && !analysis.couldVolley) return 'cannot reach it in the air and will take it after the bounce';
  return `will most likely take it ${m.kind === 'volley' ? 'on the volley' : 'after the bounce'}`;
}

export function moveSummary(plan, L, levels) {
  const dx = plan.target.x - plan.start.x, dy = plan.target.y - plan.start.y;
  const dir = describeDirection(dx, dy);
  const pct = Math.round(plan.getBack * 100);
  const steps = plan.pace.steps;
  const stepsTxt = steps <= 0 ? 'no steps needed' : `${steps} shuffle step${steps === 1 ? '' : 's'}`;
  const goal = L === 0 ? 'to get the ball back' : L === levels - 1 ? 'to attack the reply' : 'for this level';
  if (plan.reachableIdeal) {
    if (plan.dist < 1) return `Hold your ground and split-step ${goal}: you return ${pct}% of their likely replies from here.`;
    const gain = Math.round((plan.targetLevel - plan.stayLevel) * 100);
    const stay = gain >= 1 ? ` Staying put would cost about ${gain}% at this level.` : '';
    return `Recover ${dir} ${goal}: ${stepsTxt}, ${plan.pace.level.label.toLowerCase()} pace. From there you return ${pct}% of their likely replies.${stay}`;
  }
  const idealDir = describeDirection(plan.ideal.x - plan.start.x, plan.ideal.y - plan.start.y);
  return `The ideal spot (${idealDir}) is out of reach in ${r1(plan.tMove)} s. Get as far as ${dir}: you still return ${pct}% of their likely replies.`;
}

// ---------------------------------------------------------------- doubles

const sideOf = (x) => (Math.abs(x) < 2 ? 'in the middle' : x < 0 ? 'on your left' : 'on your right');

export function doublesOpponentSummary(analysis) {
  if (analysis.outcome !== 'rally') return opponentSummary(analysis);
  const m = analysis.main;
  const who = m.who === 0 ? 'Opponent A' : 'Opponent B';
  return `${who} (${sideOf(m.x)}) ${contactWords(analysis)}, ${zoneName(m.y).replace('the ', 'their ')}, ${r1(m.t)} s after the hit.`;
}

function moveWords(plan) {
  const d = describeDirection(plan.target.x - plan.start.x, plan.target.y - plan.start.y);
  if (plan.dist < 1) return 'hold your spot';
  const steps = plan.pace.steps;
  return `${d} (${steps <= 0 ? 'a half step' : `${steps} step${steps === 1 ? '' : 's'}`}, ${plan.pace.level.label.toLowerCase()})`;
}

/**
 * @param tp      teamPlan() result
 * @param shares  { you, partner, call } shares of likely replies (0–1)
 */
export function doublesMoveSummary(tp, shares) {
  const [you, partner] = tp.plans;
  const pct = Math.round(tp.getBack * 100);
  const youTxt = you.dist < 1 ? 'Hold your spot' : `Move ${moveWords(you)}`;
  const partnerTxt = partner.dist < 1 ? 'your partner holds theirs' : `your partner moves ${moveWords(partner).replace(/to your (left|right)/g, 'to the $1')}`;
  let t = tp.made
    ? `${youTxt}; ${partnerTxt}. Together you return ${pct}% of their likely replies.`
    : `The best pair of spots is out of reach in time. ${youTxt}; ${partnerTxt}. That still returns ${pct}% of their likely replies.`;
  if (shares) {
    const y = Math.round(shares.you * 100), p = Math.round(shares.partner * 100);
    t += ` You take about ${y}% of them, your partner ${p}%.`;
    if (shares.call >= 0.06) t += ` About ${Math.round(shares.call * 100)}% land in the yellow "call it" area, where you are equally well placed: decide early who takes them, and say it out loud.`;
  }
  return t;
}

// ---------------------------------------------------------------- simple view

const ROUND = (v) => Math.max(1, Math.round(v));

/** Short headline for the moment, in the words coaches use. */
export function planTitle(state, plan) {
  if (plan.goal === 'back') return 'Stay back after the serve';
  const h = state.format === 'doubles' && state.hitter === 'partner' ? state.partner : state.student;
  const shot = state.shotId;
  const depth = Math.abs(h.y);
  if (Math.abs(h.x) > COURT.halfW + 0.2) {
    if (shot === 'atp') return 'ATP, then get back into the court';
    if (shot === 'erne') return 'Erne, then get back behind the line';
    return 'Get back into the court';
  }
  if (shot === 'return') return 'Follow your return in';
  if (depth >= 17) {
    return { drop: 'Drop and go', reset: 'Reset and go', drive: 'Drive, then come in behind it', lob: 'Lob, then come in behind it' }[shot] || 'Hit, then move in';
  }
  if (depth >= 10) return shot === 'reset' ? 'Reset, then move in' : 'Keep moving in';
  return {
    dink: 'Hold the line and move with the ball', speedup: 'Hold the line: the counter comes fast',
    lob: 'Lob, then hold the line', overhead: 'Put it away and hold the line',
  }[shot] || 'Hold the line';
}

function sideWord(dx, you) {
  return dx < 0 ? (you ? 'to your left' : 'to the left') : (you ? 'to your right' : 'to the right');
}

/** What one player does, e.g. "Run 4 steps and land your split step…". */
export function playerLine(p, plan, you) {
  const your = you ? 'your' : 'their';
  const S = (a, b) => (you ? a : b);           // verb forms: you run / your partner runs
  const land = `${S('land', 'lands')} ${your} split step`;
  const dx = p.home.x - p.start.x;
  const atDepth = Math.abs(p.start.y - p.home.y) <= 1.5;
  if (plan.goal === 'back') {
    return Math.abs(dx) < 1.5
      ? `${S('Stay', 'Stays')} just behind the baseline and ${land} as they hit.`
      : `${S('Shift', 'Shifts')} ${ROUND(Math.abs(dx))} ft ${sideWord(dx, you)} along the baseline and ${land} as they hit.`;
  }
  if (p.made) {
    if (p.dist < 1.5) return `${S('Hold', 'Holds')} ${your} spot on the line and ${land} as they hit.`;
    if (atDepth) return `${S('Shift', 'Shifts')} ${ROUND(Math.abs(dx))} ft ${sideWord(dx, you)} with the ball and ${land} as they hit.`;
    return `${S('Get', 'Gets')} all the way to the kitchen line (${p.steps} steps) and ${land} there as they hit.`;
  }
  const wide = Math.abs(p.start.x) > COURT.halfW + 0.2;
  if (p.covered < 1) {
    return `No time to move: ${land} where ${you ? 'you are' : 'they are'} as they hit, then ${wide ? 'get back into the court' : 'keep moving in'}.`;
  }
  if (atDepth) {
    return `${S('Shift', 'Shifts')} ${ROUND(p.covered)} ft ${sideWord(dx, you)} and ${land} as they hit; finish the move on the next ball.`;
  }
  const behind = Math.abs(p.split.y) - COURT.kitchen;
  const where = behind <= 1.5 ? 'just behind the kitchen line' : `about ${ROUND(behind)} ft behind the kitchen line`;
  return `${S('Run', 'Runs')} ${p.steps} step${p.steps === 1 ? '' : 's'} and ${land} ${where} as they hit, then ${S('keep', 'keeps')} moving in.`;
}

export const VERDICT = {
  made: { icon: '✓', label: 'Set when they hit' },
  partial: { icon: '→', label: 'On the way in' },
  exposed: { icon: '!', label: 'Caught short' },
};

/** One-sentence explanation of the verdict. */
export function verdictLine(state, plan, shot) {
  const doubles = state.format === 'doubles';
  const pct = Math.round(plan.handle * 100);
  if (plan.verdict === 'made') {
    return plan.goal === 'back'
      ? 'Set and balanced for the return, which has to bounce before you play it.'
      : `${doubles ? 'You are both' : 'You are'} set when they hit, ready for ${pct}% of their likely replies.`;
  }
  if (plan.verdict === 'partial') {
    const wide = plan.players.some((p) => Math.abs(p.start.x) > COURT.halfW + 0.2 && !p.made);
    if (wide) return doubles ? 'You cannot get back in before they hit, so your partner covers the middle. Get back in on the next ball.' : 'You cannot get back in before they hit. Get back in on the next ball.';
    return 'Not all the way in before they hit, which is normal. Land the split step, play their ball, then keep moving in.';
  }
  let tip = 'Try one of the what-ifs below.';
  if (shot && shot.ok && plan.goal === 'net' && plan.players.some((p) => !p.made) && shot.mph >= 30) tip = 'A slower, higher shot buys more time to get in.';
  else if (state.shotId === 'lob') tip = 'A higher, deeper lob buys more time.';
  return `From there you handle only ${pct}% of their likely replies. ${tip}`;
}

/** The middle rule in words (doubles). */
export function middleLine(rule) {
  if (!rule) return '';
  const who = (r) => (!r ? 'whoever calls it first' : r.who === 0 ? 'you' : 'your partner');
  const why = (r) => (!r ? '' : r.why === 'crosscourt' ? ' (crosscourt from the hitter)' : ' (forehand in the middle)');
  if (rule.fast && rule.slow && rule.fast.who === rule.slow.who) {
    if (rule.fast.why === rule.slow.why) return `Middle balls are ${who(rule.fast) === 'you' ? 'yours' : "your partner's"}${why(rule.fast)}.`;
    return `Middle balls are ${who(rule.fast) === 'you' ? 'yours' : "your partner's"}: fast ones${why(rule.fast)} and slow ones${why(rule.slow)}.`;
  }
  return `Middle balls: fast ones are for ${who(rule.fast)}${why(rule.fast)}; slow ones, like a high drop, for ${who(rule.slow)}${why(rule.slow)}.`;
}

export const SPLIT_TIP = 'Land the split step as they hit: start the hop as they swing, so your feet are down and ready the moment you see where the ball is going.';

// ---------------------------------------------------------------- compact (tablet answer)

/** One short line per player: where to go; the split step always lands as they hit. */
export function playerShort(p, plan) {
  const dx = p.home.x - p.start.x;
  const side = (d) => `${ROUND(Math.abs(d))} ft ${d < 0 ? 'left' : 'right'}`;
  const atDepth = Math.abs(p.start.y - p.home.y) <= 1.5;
  const steps = (n) => `${n} step${n === 1 ? '' : 's'}`;
  if (plan.goal === 'back') {
    return Math.abs(dx) < 1.5 ? 'Stay just behind the baseline. Split step there.' : `Shift ${side(dx)} along the baseline. Split step there.`;
  }
  if (p.made) {
    if (p.dist < 1.5) return 'Hold your spot. Split step there.';
    if (atDepth) return `Shift ${side(dx)} with the ball. Split step there.`;
    return `${steps(p.steps)} to the kitchen line. Split step there.`;
  }
  const wide = Math.abs(p.start.x) > COURT.halfW + 0.2;
  if (p.covered < 1) return `No time: split step where you are, then ${wide ? 'get back into the court' : 'keep moving in'}.`;
  if (atDepth) return `Shift ${side(p.covered * Math.sign(dx))}, split step, then finish the move.`;
  const behind = Math.abs(p.split.y) - COURT.kitchen;
  const where = behind <= 1.5 ? 'just behind the kitchen line' : `${ROUND(behind)} ft behind the kitchen line`;
  return `${steps(p.steps)}, split step ${where}, then keep moving in.`;
}

/** One short reason under the answer. */
export function verdictShort(state, plan, shot) {
  const pct = Math.round(plan.handle * 100);
  if (plan.verdict === 'made') {
    return plan.goal === 'back' ? 'Their return has to bounce, so you can wait for it.' : `Ready for ${pct}% of their likely replies.`;
  }
  if (plan.verdict === 'partial') {
    const wide = plan.players.some((p) => Math.abs(p.start.x) > COURT.halfW + 0.2 && !p.made);
    if (wide) return state.format === 'doubles' ? 'Your partner covers the middle until you are back in.' : 'Get back into the court on the next ball.';
    return 'Not all the way in yet, which is normal. Keep moving in after their ball.';
  }
  let tip = 'Try a what-if.';
  if (shot && shot.ok && plan.goal === 'net' && plan.players.some((p) => !p.made) && shot.mph >= 30) tip = 'A slower, higher shot buys time.';
  else if (state.shotId === 'lob') tip = 'A higher, deeper lob buys time.';
  return `Only ready for ${pct}% of their replies. ${tip}`;
}
