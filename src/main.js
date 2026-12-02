// App wiring: state, controls, drag handling, animation.
//
// The simple view shows the taught answer (engine/plan.js): run, land the
// split step as they hit, keep going to the kitchen line. Coach view adds the
// physics detail underneath (reply fans, heat map, who covers what).

import {
  DEFAULT_STATE, profilesFor, solveStudentShot, solveIncoming, analyse,
  isDoubles, partnerHits, hitterOf, looksLikeReturn,
} from './engine/scenario.js';
import { SHOTS, shotById, heightIndex } from './engine/solver.js';
import { LEVELS, movePlan } from './engine/recovery.js';
import { teamPlan, teamHeat, replyOwners, coverageZones } from './engine/team.js';
import { PRO_RATING, moveAfter } from './engine/ratings.js';
import {
  shotSummary, opponentSummary, zoneName, doublesOpponentSummary, describeDirection,
  planTitle, playerLine, verdictLine, middleLine, VERDICT, playerShort, verdictShort,
} from './engine/narrate.js';
import { middleOwner, canGetTo, SPLIT_LEAD } from './engine/plan.js';
import { SITUATIONS, situationById, situationPatch } from './engine/situations.js';
import { BALL_R, netHeight } from './engine/physics.js';
import { readTheme, courtView, courtBounds, sideView, drawCourt, drawSide, posAt } from './render.js';
import { initGuide } from './guide.js';

const STORE_KEY = 'recovery-coach-v2';
const VIEW_KEY = 'recovery-coach-view';
// Settings that belong to the people, not the moment: kept when the moment changes.
const KEEP = ['studentSkill', 'studentMove', 'linkMove', 'oppSkill', 'partnerSkill', 'opp2Skill', 'studentHand', 'partnerHand'];

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const keepOf = (s) => Object.fromEntries(KEEP.map((k) => [k, s[k]]));

function freshState(format = 'doubles', situation = 'return', keep = {}) {
  return { ...structuredClone(DEFAULT_STATE), ...keep, format, ...situationPatch(situation, format) };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return { ...freshState(), ...JSON.parse(raw) };
  } catch { /* storage unavailable */ }
  return freshState();
}
let saveTimer = 0;
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* ignore */ }
  }, 300);
}
function loadView() {
  try { return localStorage.getItem(VIEW_KEY) === 'coach' ? 'coach' : 'simple'; } catch { return 'simple'; }
}

let state = loadState();
const ui = {
  view: loadView(), step: 4, level: 5, mode: 'lesson', guess: null, revealed: false, focus: 0,
  keepRally: false, whatIf: null, drawer: false,
  layers: { heat: true, fan: true, zones: true, split: true },
};
let profiles = profilesFor(state);
let shot = null, incoming = null, analysis = null, stale = true;
let view = null, featured = { likely: -1, danger: -1 };
let drag = null, sideZMax = 10, anim = null;
let theme = readTheme();

const court = $('court'), side = $('side');
const cctx = court.getContext('2d'), sctx = side.getContext('2d');
let cv = courtView(1, 1), sv = sideView(1, 1, cv, 10);
let viewBounds = courtBounds();

const doubles = () => isDoubles(state);
const coach = () => ui.view === 'coach';
const plan = () => (!stale && analysis && analysis.outcome === 'rally' ? analysis.plan : null);

// ---------------------------------------------------------------- compute

function computeFast({ withIncoming = true } = {}) {
  profiles = profilesFor(state);
  shot = solveStudentShot(state, profiles);
  if (withIncoming) incoming = solveIncoming(state);
}

let slowTimer = 0;
function scheduleSlow(delay = 40) {
  stale = true;
  clearTimeout(slowTimer);
  $('busy').hidden = false;
  slowTimer = setTimeout(() => {
    try {
      analysis = shot && shot.ok ? analyse(state, shot, profiles, { coach: coach() }) : null;
    } catch (err) {
      console.error(err);
      analysis = null;
    }
    stale = false;
    $('busy').hidden = true;
    if (ui.mode === 'predict') { ui.guess = null; ui.revealed = false; }
    derive();
    refresh();
  }, delay);
  refresh();
}

/** Summary used to compare before and after a what-if. */
function snapshot() {
  if (!analysis) return { outcome: 'none' };
  if (analysis.outcome !== 'rally') return { outcome: analysis.outcome };
  const p = analysis.plan, you = p.players[0];
  return { outcome: 'rally', verdict: p.verdict, handle: p.handle, gap: Math.abs(you.split.y), short: you.short, goal: p.goal, mph: shot && shot.ok ? shot.mph : null };
}

function compareText(before, after) {
  if (!after || after.outcome === 'none') return '';
  // Speed change first: it is usually the reason for everything else.
  const mphNow = shot && shot.ok ? shot.mph : null;
  const speed = before.mph != null && mphNow != null && Math.abs(mphNow - before.mph) >= 2
    ? `${Math.round(before.mph)} → ${Math.round(mphNow)} mph. ` : '';
  return speed + compareCore(before, after);
}

function compareCore(before, after) {
  if (after.outcome === 'winner') return 'Now it is a winner: they cannot reach it.';
  if (after.outcome === 'out') return 'Now it lands out.';
  if (after.outcome !== 'rally') return 'Now they have no reliable reply.';
  if (before.outcome !== 'rally') return `Now it comes back: ${VERDICT[after.verdict].label.toLowerCase()}.`;
  const parts = [];
  if (after.goal === 'net') {
    const d = before.gap - after.gap; // positive: you split closer to the net
    if (Math.abs(d) >= 1) parts.push(d > 0 ? `You get ${Math.round(d)} ft closer to the net` : `You stop ${Math.round(-d)} ft further back`);
    else parts.push('You get about as far in');
  }
  const dh = Math.round((after.handle - before.handle) * 100);
  if (Math.abs(dh) >= 2) parts.push(`${dh > 0 ? 'handle' : 'handle'} ${Math.abs(dh)}% ${dh > 0 ? 'more' : 'fewer'} of their replies`);
  let t = parts.join(' and ') || 'About the same';
  if (after.verdict !== before.verdict) t += `. Now: ${VERDICT[after.verdict].label.toLowerCase()}`;
  return `${t}.`;
}

/** Turn the analysis into what the screen shows. */
function derive() {
  view = null; featured = { likely: -1, danger: -1 };
  if (ui.whatIf && ui.whatIf.pending) {
    ui.whatIf.text = compareText(ui.whatIf.before, snapshot());
    ui.whatIf.pending = false;
  }
  if (!analysis || analysis.outcome !== 'rally') return;
  const pl = analysis.plan;

  // Most likely: the reply that lands nearest the busiest landing cell.
  const d = analysis.density;
  let peak = 0;
  for (let i = 1; i < d.w.length; i++) if (d.w[i] > d.w[peak]) peak = i;
  const px = d.x0 + ((peak % d.nx) + 0.5) * d.cell, py = d.y0 + (Math.floor(peak / d.nx) + 0.5) * d.cell;
  let bestD = Infinity;
  analysis.replies.forEach((r, i) => {
    const dd = Math.hypot(r.landX - px, r.landY - py);
    if (dd < bestD) { bestD = dd; featured.likely = i; }
  });
  // Most dangerous: the reply the team handles worst from the split-step spots.
  let worst = -1;
  pl.perReply.forEach((vals, i) => {
    const v = Math.max(...vals);
    if (i !== featured.likely && (worst < 0 || v < Math.max(...pl.perReply[worst]))) worst = i;
  });
  featured.danger = worst;

  // Coach view: the maps for this one ball.
  const rec = analysis.rec;
  if (!rec) return;
  const L = ui.level;
  if (analysis.doubles) {
    const tp = teamPlan(rec, L);
    const focus = ui.focus;
    const other = tp.plans[1 - focus].target;
    let owners = replyOwners(rec, tp.plans[0].target, tp.plans[1].target, Math.max(L, 5));
    // Balls both could take follow the team's middle rule.
    owners = owners.map((o, i) => (o === 2 ? middleOwner(analysis.middle, analysis.replies[i].mph) ?? 2 : o));
    const shares = { you: 0, partner: 0, call: 0 };
    analysis.replies.forEach((r, i) => {
      const o = owners[i];
      if (o === 0) shares.you += r.w; else if (o === 1) shares.partner += r.w; else if (o === 2) shares.call += r.w;
    });
    const tot = analysis.replies.reduce((a, r) => a + r.w, 0) || 1;
    for (const k of Object.keys(shares)) shares[k] /= tot;
    view = {
      grid: rec.grid, heat: teamHeat(rec, L, focus, other.x, other.y), focus,
      zones: coverageZones(analysis.replies, owners), shares,
      best: tp.plans[focus].ideal,
    };
  } else {
    const mp = movePlan(rec, L);
    view = { grid: rec.grid, heat: rec.scores[L], focus: 0, best: mp.ideal };
  }
  // Only show "best for this ball" when it differs from the plan's spot.
  const mine = pl.players.find((p) => p.who === view.focus) || pl.players[0];
  if (view.best && Math.hypot(view.best.x - mine.split.x, view.best.y - mine.split.y) < 2.5) view.best = null;
}

function recomputeAll() {
  computeFast();
  scheduleSlow();
  saveState();
}

// ---------------------------------------------------------------- drawing

let drawQueued = false;
function requestDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => { drawQueued = false; draw(); });
}

function sizeCanvas(canvas, ctx) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return [w, h];
}

function scene() {
  const showAnswer = (ui.mode === 'lesson' || ui.revealed) && !anim;
  const an = stale ? null : analysis;
  return {
    state, step: anim ? anim.step : coach() ? ui.step : 4, layers: ui.layers, incoming, shot, analysis: an,
    view, coach: coach(), showAnswer, guess: ui.guess, featured, focus: ui.focus,
    middle: an && an.outcome === 'rally' ? an.middle : null,
    anim: anim ? anim.frame : null,
    doubles: doubles(), hitter: hitterOf(state), partnerHits: partnerHits(state),
    oppReach: profiles.opponent.reach,
    hideIncoming: drag && ['you', 'partner', 'opp', 'opp2', 'contact'].includes(drag.kind),
  };
}

function draw() {
  const [cw, ch] = sizeCanvas(court, cctx);
  if (!drag && !anim) {
    const pts = [state.student, state.opponent, state.target];
    if (doubles()) pts.push(state.partner, state.opponent2);
    viewBounds = courtBounds(pts);
  }
  cv = courtView(cw, ch, viewBounds);
  const s = scene();
  drawCourt(cctx, cv, theme, s);
  if (coach()) {
    const [sw, sh] = sizeCanvas(side, sctx);
    if (!drag) {
      let zTop = Math.max(hitterOf(state).z + 2, 8);
      if (shot && shot.ok) for (let i = 0; i < shot.path.n; i++) zTop = Math.max(zTop, shot.path.z[i] + 1.5);
      sideZMax = Math.min(24, Math.ceil(zTop));
    }
    sv = sideView(sw, sh, cv, sideZMax);
    drawSide(sctx, sv, theme, s);
  }
}

// ---------------------------------------------------------------- screen text

const pressed = (sel, attr, value) => document.querySelectorAll(sel).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[attr] === value)));

function setDrawer(open) {
  ui.drawer = open;
  $('app').dataset.drawer = open ? 'open' : 'closed';
  $('scrim').hidden = !open;
  $('setup-btn').setAttribute('aria-expanded', String(open));
  if (open) $('setup-close').focus();
}

function refresh() {
  const app = $('app');
  app.dataset.format = state.format;
  app.dataset.view = ui.view;
  document.documentElement.classList.toggle('coach', coach());
  $('coach').setAttribute('aria-pressed', String(coach()));

  document.querySelectorAll('.step').forEach((b) => {
    const n = Number(b.dataset.step);
    const cur = anim ? anim.step : ui.step;
    if (n === cur) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    b.classList.toggle('done', n < cur);
  });
  pressed('#format button', 'format', state.format);
  pressed('#mode button', 'mode', ui.mode);
  pressed('#hitter button', 'hitter', state.hitter);
  pressed('#focus button', 'focus', ui.focus === 1 ? 'partner' : 'you');
  pressed('.sit', 'sit', state.situation || '');
  pressed('.shot-btn', 'shot', state.shotId);
  const sh = shotById(state.shotId);
  if (!sh.main) $('more-shots').open = true;
  $('shot-blurb').textContent = sh.blurb;
  pressed('#height button', 'height', String(heightIndex(sh, state.clearance)));
  pressed('#hand-you button', 'hand', state.studentHand || 'R');
  pressed('#hand-partner button', 'hand', state.partnerHand || 'R');
  pressed('#rule button', 'rule', state.rule);
  document.querySelectorAll('#incoming button').forEach((b) => {
    const forced = state.rule !== 'rally';
    b.setAttribute('aria-pressed', String(b.dataset.incoming === (forced ? 'bounce' : state.incoming)));
    b.disabled = forced;
  });
  $('rule-hint').textContent = {
    rally: 'Anyone can volley from outside the kitchen.',
    serve: 'Your serve and their return must both bounce (two-bounce rule), so the serving team stays back.',
    return: 'The serve bounced before it was hit, and the return must bounce before the serving team can play it.',
  }[state.rule];
  $('opp-label').textContent = doubles() ? 'Opponent A' : 'Opponent';
  document.querySelectorAll('.team-label').forEach((el) => { el.textContent = doubles() ? 'Your team' : 'You'; });
  document.querySelectorAll('.them-label').forEach((el) => { el.textContent = doubles() ? 'Their team' : 'Opponent'; });

  for (const [id, v] of [['student', state.studentSkill], ['opp', state.oppSkill], ['partner', state.partnerSkill], ['opp2', state.opp2Skill],
    ['team', state.studentSkill], ['them', state.oppSkill]]) {
    setRating(`o-${id}`, v);
    $(`r-${id}`).value = v;
  }
  setRating('o-move', state.linkMove ? state.studentSkill : state.studentMove);
  $('r-move').value = state.linkMove ? state.studentSkill : state.studentMove;
  $('r-move').disabled = state.linkMove;
  $('link-move').checked = state.linkMove;

  refreshAmbition();
  refreshVerdict();
  refreshWhatIf();
  refreshCoachNote();
  refreshPanels();
  requestDraw();
}

function setRating(id, v) {
  const o = $(id);
  o.textContent = v.toFixed(1);
  o.classList.toggle('pro', v >= PRO_RATING);
}

function refreshAmbition() {
  const at = (f) => `calc(26px + (100% - 52px) * ${clamp(f, 0, 1).toFixed(4)})`;
  const f = ui.level / (LEVELS - 1);
  $('amb-thumb').style.bottom = at(f);
  $('amb-fill').style.height = at(f);
  $('amb-val').textContent = String(ui.level);
  $('amb').setAttribute('aria-valuenow', String(ui.level));
  $('amb').setAttribute('aria-valuetext', `Level ${ui.level} of ${LEVELS - 1}`);
}

function setVerdictBox(kind, icon, labelText, title, lines = {}) {
  $('v-badge').dataset.v = kind;
  $('v-icon').textContent = icon;
  $('v-label').textContent = labelText;
  $('v-title').textContent = title;
  for (const k of ['you', 'partner', 'why', 'middle']) {
    const el = $(`v-${k}`), v = lines[k];
    el.textContent = '';
    if (Array.isArray(v)) {
      el.appendChild(Object.assign(document.createElement('b'), { textContent: v[0] }));
      el.appendChild(document.createTextNode(v[1]));
    } else if (v) el.textContent = v;
  }
}

function refreshVerdict() {
  const order = ['walk', 'jog', 'shuffle', 'sprint', 'impossible'];
  let paceKey = null, time = '–', steps = '–';
  const hidden = ui.mode === 'predict' && !ui.revealed;

  if (shot && !shot.ok) {
    setVerdictBox('exposed', '!', 'Not possible', 'That shot cannot be hit from here', { why: 'Change the height or move the yellow target.' });
  } else if (!analysis) {
    setVerdictBox('info', '…', 'Working', 'Working out their options…');
  } else if (analysis.outcome !== 'rally') {
    const msg = {
      winner: ['made', '✓', 'Winner', 'Winner: they cannot reach it'],
      out: ['exposed', '!', 'Out', 'This lands out'],
      'forced-error': ['made', '✓', 'Pressure', 'They reach it, but have no reliable reply'],
    }[analysis.outcome];
    setVerdictBox(msg[0], msg[1], msg[2], msg[3], { why: opponentSummary(analysis) });
  } else if (hidden) {
    setVerdictBox('info', '?', 'Your call', 'Where do you land your split step?', { why: 'Tap the court where you think you should be when they hit. Then reveal the answer.' });
  } else {
    const p = analysis.plan;
    const v = VERDICT[p.verdict];
    const you = p.players[0], mate = p.players[1];
    // Simple view: one short line each. Coach view: the full sentences.
    const lines = coach()
      ? {
        you: playerLine(you, p, true),
        partner: mate ? `Your partner ${playerLine(mate, p, false).replace(/^./, (c) => c.toLowerCase())}` : '',
        why: verdictLine(state, p, shot),
        middle: analysis.middle ? middleLine(analysis.middle) : '',
      }
      : {
        you: mate ? ['You', playerShort(you, p)] : playerShort(you, p),
        partner: mate ? ['Partner', playerShort(mate, p)] : '',
        why: verdictShort(state, p, shot),
      };
    setVerdictBox(p.verdict, v.icon, v.label, planTitle(state, p), lines);
    time = `${p.tc.toFixed(1)} s`;
    steps = String(you.steps);
    paceKey = you.made ? (you.dist < 1.5 ? null : you.pace.level.key) : (you.covered < 1 ? null : 'sprint');
  }
  // While a new answer is being worked out, keep the last one, dimmed.
  $('verdict').classList.toggle('stale', stale && !!analysis);
  $('s-time').textContent = time;
  $('s-steps').textContent = steps;
  const k = order.indexOf(paceKey);
  document.querySelectorAll('#pace-bar span').forEach((sp, i) => {
    sp.classList.toggle('on', i === k);
    sp.classList.toggle('lit', k >= 0 && i < k);
  });
}

function refreshWhatIf() {
  const sit = situationById(state.situation);
  const box = $('whatif');
  box.hidden = !sit || (ui.mode === 'predict' && !ui.revealed);
  if (box.hidden) { $('whatif-result').hidden = true; return; }
  const wrap = $('whatif-buttons');
  if (wrap.dataset.sit !== sit.id) {
    wrap.dataset.sit = sit.id;
    wrap.innerHTML = '';
    sit.whatIf.forEach((w, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = w.label; b.dataset.i = String(i);
      b.addEventListener('click', () => applyWhatIf(sit, i));
      wrap.appendChild(b);
    });
  }
  wrap.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(!!ui.whatIf && ui.whatIf.label === sit.whatIf[Number(b.dataset.i)].label)));
  const res = $('whatif-result');
  res.hidden = !ui.whatIf || ui.mode === 'predict';
  if (ui.whatIf) $('whatif-text').textContent = ui.whatIf.pending ? `${ui.whatIf.label}: working it out…` : `${ui.whatIf.label}: ${ui.whatIf.text}`;
}

function applyWhatIf(sit, i) {
  const w = sit.whatIf[i];
  const before = snapshot();
  const prev = structuredClone(state);
  state = { ...state, ...w.apply(state), situation: sit.id };
  ui.whatIf = { label: w.label, before, prev, pending: true, text: '' };
  ui.guess = null; ui.revealed = false;
  recomputeAll();
}

function refreshCoachNote() {
  if (!coach()) return;
  const parts = [];
  const step = anim ? anim.step : ui.step;
  const pHits = partnerHits(state);
  const h = hitterOf(state);
  if (incoming) {
    const taker = pHits ? 'your partner takes' : 'you take';
    if (state.rule === 'return') parts.push([1, `The serve must bounce (two-bounce rule), and ${taker} it at ${h.z.toFixed(1)} ft, ${zoneName(h.y)}.`]);
    else parts.push([1, `The ball comes ${incoming.kind === 'volley' ? 'in the air' : 'after the bounce'} and ${taker} it at ${h.z.toFixed(1)} ft, ${zoneName(h.y)}.`]);
  } else if (state.rule === 'serve') {
    parts.push([1, `${pHits ? 'Your partner serves' : 'You serve'} from ${zoneName(h.y)}; the return must bounce.`]);
  }
  if (shot && shot.ok && step >= 2) {
    let t = shotSummary(shot);
    if (pHits) t = t.replace(/^Your /, "Your partner's ");
    const hp = pHits ? profiles.partner : profiles.student;
    const skill = pHits ? state.partnerSkill : state.studentSkill;
    if (shot.tooFast) t += ` That is more pace than a typical ${skill.toFixed(1)} can produce (about ${Math.round(hp.maxDrive)} mph).`;
    parts.push([2, t]);
  }
  if (step >= 3 && !stale && analysis) parts.push([3, analysis.doubles ? doublesOpponentSummary(analysis) : opponentSummary(analysis)]);
  if (step >= 4 && !stale && analysis && analysis.outcome === 'rally' && view) {
    let t = `The team handles ${Math.round(analysis.plan.handle * 100)}% of their likely replies from the split-step spots.`;
    if (view.shares) t += ` You take about ${Math.round(view.shares.you * 100)}%, your partner ${Math.round(view.shares.partner * 100)}%${view.shares.call >= 0.05 ? `, and ${Math.round(view.shares.call * 100)}% are a toss-up` : ''}.`;
    if (view.best) t += ` For this ball alone, the best spot at ambition ${ui.level} is the dashed diamond; the plan still heads for the kitchen line, because that is where points are won.`;
    parts.push([4, t]);
  }
  const note = $('note');
  note.innerHTML = '';
  parts.forEach(([n, t], i) => {
    const span = document.createElement(n === step ? 'b' : 'span');
    span.textContent = (i ? ' ' : '') + t;
    note.appendChild(span);
  });
}

function refreshPanels() {
  const rally = !stale && analysis && analysis.outcome === 'rally';
  const predict = $('predict');
  predict.hidden = ui.mode !== 'predict';
  if (!predict.hidden) {
    $('reveal').disabled = !ui.guess || !rally;
    $('reveal').hidden = ui.revealed;
    $('retry').hidden = !ui.revealed;
    $('predict-text').textContent = predictText(rally);
  }
  $('suggest').hidden = !(looksLikeReturn(state) && !ui.keepRally && !anim);
  const banner = $('banner');
  banner.hidden = !(shot && !shot.ok);
  if (!banner.hidden) { banner.textContent = 'That shot is not possible from here.'; banner.classList.add('warn'); }
  $('play').disabled = !(shot && shot.ok) || (ui.mode === 'predict' && !ui.revealed);
}

function predictText(rally) {
  if (!rally) return 'This shot does not lead to a rally. Pick another moment to quiz on.';
  if (!ui.guess) return 'Tap where you should land your split step as they hit.';
  if (!ui.revealed) return 'Happy with that spot? Reveal the answer, or tap again to move it.';
  const me = analysis.plan.players[0], g = ui.guess;
  const off = Math.hypot(g.x - me.split.x, g.y - me.split.y);
  const inTime = canGetTo(me, g);
  const dir = describeDirection(me.split.x - g.x, me.split.y - g.y);
  if (off < 2) return `Spot on. ${inTime ? 'You can get there in time.' : ''}`;
  let t = `The split-step spot is ${dir} of your guess. `;
  t += inTime
    ? (Math.abs(g.y) > Math.abs(me.split.y) + 1 ? 'You can get there, but you stopped short: keep running until they start their swing.' : 'You can get there in time.')
    : 'You cannot get that far before they hit: you would still be running when the ball comes.';
  return t;
}

// ---------------------------------------------------------------- controls

function setSituation(id) {
  stopPlay();
  if (ui.drawer) setDrawer(false);
  state = freshState(state.format, id, keepOf(state));
  ui.whatIf = null; ui.guess = null; ui.revealed = false; ui.keepRally = false; ui.focus = 0;
  recomputeAll();
}

function setFormat(f) {
  if (f === state.format) return;
  stopPlay();
  state = freshState(f, state.situation || 'return', keepOf(state));
  ui.whatIf = null; ui.focus = 0; ui.guess = null; ui.revealed = false; ui.keepRally = false;
  recomputeAll();
}

function setView(v) {
  if (v === ui.view) return;
  ui.view = v;
  try { localStorage.setItem(VIEW_KEY, v); } catch { /* ignore */ }
  refresh();
  // Coach view needs the full maps; compute them if this analysis lacks them.
  if (coach() && analysis && analysis.outcome === 'rally' && !analysis.rec) scheduleSlow(0);
  else { derive(); refresh(); }
}

/** A user edit (not a what-if): the comparison chip no longer applies. */
function userEdit() { ui.whatIf = null; ui.guess = null; ui.revealed = false; }

function buildControls() {
  const sits = $('situations');
  for (const s of SITUATIONS) {
    const b = document.createElement('button');
    b.className = 'sit'; b.type = 'button'; b.dataset.sit = s.id; b.textContent = s.name;
    b.addEventListener('click', () => setSituation(s.id));
    sits.appendChild(b);
  }
  for (const s of SHOTS) {
    const b = document.createElement('button');
    b.className = 'shot-btn'; b.dataset.shot = s.id; b.textContent = s.name; b.type = 'button';
    b.addEventListener('click', () => selectShot(s.id));
    $(s.main ? 'shots' : 'shots-more').appendChild(b);
  }

  document.querySelectorAll('#format button').forEach((b) => b.addEventListener('click', () => setFormat(b.dataset.format)));
  $('coach').addEventListener('click', () => setView(coach() ? 'simple' : 'coach'));
  $('setup-btn').addEventListener('click', () => setDrawer(!ui.drawer));
  $('setup-close').addEventListener('click', () => { setDrawer(false); $('setup-btn').focus(); });
  $('scrim').addEventListener('click', () => setDrawer(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ui.drawer) setDrawer(false); });
  document.querySelectorAll('#hitter button').forEach((b) => b.addEventListener('click', () => {
    if (state.hitter === b.dataset.hitter) return;
    state.hitter = b.dataset.hitter;
    userEdit();
    recomputeAll();
  }));
  document.querySelectorAll('#height button').forEach((b) => b.addEventListener('click', () => {
    state.clearance = shotById(state.shotId).heights[Number(b.dataset.height)];
    userEdit();
    recomputeAll();
  }));
  for (const [id, key] of [['hand-you', 'studentHand'], ['hand-partner', 'partnerHand']]) {
    document.querySelectorAll(`#${id} button`).forEach((b) => b.addEventListener('click', () => {
      state[key] = b.dataset.hand;
      recomputeAll();
    }));
  }
  document.querySelectorAll('#focus button').forEach((b) => b.addEventListener('click', () => {
    ui.focus = b.dataset.focus === 'partner' ? 1 : 0;
    derive();
    refresh();
  }));
  document.querySelectorAll('.step').forEach((b) => b.addEventListener('click', () => {
    stopPlay();
    ui.step = Number(b.dataset.step);
    refresh();
  }));
  document.querySelectorAll('#mode button').forEach((b) => b.addEventListener('click', () => {
    stopPlay();
    ui.mode = b.dataset.mode;
    ui.guess = null; ui.revealed = false;
    if (ui.mode === 'predict') ui.step = 4;
    refresh();
  }));
  document.querySelectorAll('#rule button').forEach((b) => b.addEventListener('click', () => { state.rule = b.dataset.rule; userEdit(); recomputeAll(); }));
  document.querySelectorAll('#incoming button').forEach((b) => b.addEventListener('click', () => { state.incoming = b.dataset.incoming; computeFast(); refresh(); saveState(); }));

  const rating = (id, apply) => {
    let t = 0;
    $(id).addEventListener('input', (e) => {
      apply(Number(e.target.value));
      computeFast({ withIncoming: false });
      stale = true;
      refresh();
      clearTimeout(t);
      t = setTimeout(() => { scheduleSlow(0); saveState(); }, 250);
    });
  };
  rating('r-team', (v) => { state.studentSkill = v; state.partnerSkill = v; if (!state.linkMove) state.studentMove = v; });
  rating('r-them', (v) => { state.oppSkill = v; state.opp2Skill = v; });
  rating('r-student', (v) => { state.studentSkill = v; });
  rating('r-move', (v) => { state.studentMove = v; });
  rating('r-opp', (v) => { state.oppSkill = v; });
  rating('r-partner', (v) => { state.partnerSkill = v; });
  rating('r-opp2', (v) => { state.opp2Skill = v; });
  $('link-move').addEventListener('change', (e) => {
    state.linkMove = e.target.checked;
    if (!state.linkMove) state.studentMove = state.studentSkill;
    recomputeAll();
  });

  for (const [id, key] of [['l-heat', 'heat'], ['l-fan', 'fan'], ['l-zones', 'zones'], ['l-split', 'split']]) {
    $(id).addEventListener('change', (e) => { ui.layers[key] = e.target.checked; requestDraw(); });
  }

  $('whatif-undo').addEventListener('click', () => {
    if (!ui.whatIf) return;
    state = ui.whatIf.prev;
    ui.whatIf = null;
    recomputeAll();
  });
  $('suggest-apply').addEventListener('click', () => { state.rule = 'return'; recomputeAll(); });
  $('suggest-dismiss').addEventListener('click', () => { ui.keepRally = true; refresh(); });
  $('reveal').addEventListener('click', () => { ui.revealed = true; refresh(); });
  $('retry').addEventListener('click', () => { ui.guess = null; ui.revealed = false; refresh(); });
  $('play').addEventListener('click', () => (anim ? stopPlay() : startPlay()));

  setupAmbition();
  setupCourtDrag();
  setupSideDrag();
}

function selectShot(id) {
  const s = shotById(id);
  const h = hitterOf(state);
  state.shotId = id;
  state.target = s.target(h);
  state.clearance = s.clearance;
  if (id === 'serve') state.rule = 'serve';
  else if (id === 'return') state.rule = 'return';
  else if (state.rule === 'serve') state.rule = 'rally';
  if (id === 'overhead' && h.z < 6) h.z = 7.5;
  if (id !== 'overhead' && h.z > 6.5) h.z = 3;
  userEdit();
  recomputeAll();
}

function setupAmbition() {
  const track = $('amb');
  const setFromY = (clientY) => {
    const r = track.getBoundingClientRect();
    const f = 1 - (clientY - r.top - 26) / Math.max(1, r.height - 52);
    setLevel(Math.round(clamp(f, 0, 1) * (LEVELS - 1)));
  };
  let active = false;
  track.addEventListener('pointerdown', (e) => { active = true; track.setPointerCapture(e.pointerId); setFromY(e.clientY); });
  track.addEventListener('pointermove', (e) => { if (active) setFromY(e.clientY); });
  track.addEventListener('pointerup', () => { active = false; });
  track.addEventListener('pointercancel', () => { active = false; });
  track.addEventListener('keydown', (e) => {
    const map = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 2, PageDown: -2 };
    if (e.key in map) { setLevel(clamp(ui.level + map[e.key], 0, LEVELS - 1)); e.preventDefault(); }
    if (e.key === 'Home') { setLevel(0); e.preventDefault(); }
    if (e.key === 'End') { setLevel(LEVELS - 1); e.preventDefault(); }
  });
}

function setLevel(L) {
  if (L === ui.level) return;
  ui.level = L;
  if (ui.step < 4) ui.step = 4;
  derive();
  refresh();
}

function pointerPos(canvas, e) {
  const r = canvas.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}

function courtHandles() {
  const hs = [['you', state.student], ['opp', state.opponent]];
  if (doubles()) hs.push(['partner', state.partner], ['opp2', state.opponent2]);
  hs.push(['target', state.target]);
  return hs;
}

function setupCourtDrag() {
  court.addEventListener('pointerdown', (e) => {
    if (anim) return;
    const [px, py] = pointerPos(court, e);
    let best = null, bestD = 34;
    for (const [kind, p] of courtHandles()) {
      const d = Math.hypot(cv.sx(p.y) - px, cv.sy(p.x) - py);
      if (d < bestD) { bestD = d; best = kind; }
    }
    if (best) {
      drag = { kind: best, x0: px, y0: py, moved: false };
      court.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    const c = cv.toCourt(px, py);
    if (ui.mode === 'predict' && !ui.revealed && c.y < 0) {
      ui.guess = { x: clamp(c.x, -14, 14), y: clamp(c.y, -27, -0.3) };
      refresh();
    }
  });
  court.addEventListener('pointermove', (e) => {
    const [px, py] = pointerPos(court, e);
    if (!drag) {
      court.style.cursor = courtHandles().some(([, p]) => Math.hypot(cv.sx(p.y) - px, cv.sy(p.x) - py) < 34) ? 'grab' : 'default';
      return;
    }
    if (!drag.moved && Math.hypot(px - drag.x0, py - drag.y0) < 6) return; // still a tap
    drag.moved = true;
    const c = cv.toCourt(px, py);
    const near = (p) => { p.x = clamp(c.x, -14, 14); p.y = clamp(c.y, -27, -0.5); };
    const far = (p) => { p.x = clamp(c.x, -14, 14); p.y = clamp(c.y, 0.5, 27); };
    if (drag.kind === 'you') near(state.student);
    if (drag.kind === 'partner') near(state.partner);
    if (drag.kind === 'opp') far(state.opponent);
    if (drag.kind === 'opp2') far(state.opponent2);
    if (drag.kind === 'target') far(state.target);
    computeFast({ withIncoming: false });
    stale = true;
    userEdit();
    refresh();
  });
  const end = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (!d.moved) {
      // In the quiz a tap is always a guess, even on a player ("split right here").
      const c = cv.toCourt(d.x0, d.y0);
      if (ui.mode === 'predict' && !ui.revealed && c.y < 0) {
        ui.guess = { x: clamp(c.x, -14, 14), y: clamp(c.y, -27, -0.3) };
        refresh();
        return;
      }
      // A tap on your team picks whose map to show in Coach view.
      if (doubles() && (d.kind === 'you' || d.kind === 'partner')) {
        ui.focus = d.kind === 'partner' ? 1 : 0;
        derive();
      }
      refresh();
      return;
    }
    recomputeAll();
  };
  court.addEventListener('pointerup', end);
  court.addEventListener('pointercancel', end);
}

function setupSideDrag() {
  side.addEventListener('pointerdown', (e) => {
    if (anim) return;
    const [px, py] = pointerPos(side, e);
    const h = hitterOf(state);
    const hs = [['contact', sv.sx(h.y), sv.sz(h.z)]];
    if (shot && shot.ok) hs.push(['net', sv.sx(0), sv.sz(shot.zNet)]);
    let best = null, bestD = 30;
    for (const [kind, x, y] of hs) {
      const d = Math.hypot(x - px, y - py);
      if (d < bestD) { bestD = d; best = kind; }
    }
    if (!best) return;
    drag = { kind: best, xCross: shot && shot.ok ? shot.xCross : 0, moved: true };
    side.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  side.addEventListener('pointermove', (e) => {
    const [px, py] = pointerPos(side, e);
    const h = hitterOf(state);
    if (!drag) {
      const near = (x, y) => Math.hypot(x - px, y - py) < 30;
      side.style.cursor = near(sv.sx(h.y), sv.sz(h.z)) || (shot && shot.ok && near(sv.sx(0), sv.sz(shot.zNet))) ? 'ns-resize' : 'default';
      return;
    }
    const z = sv.toZ(py);
    if (drag.kind === 'contact') h.z = clamp(Math.round(z * 10) / 10, 0.3, 8.5);
    if (drag.kind === 'net') state.clearance = clamp(z - netHeight(drag.xCross) - BALL_R, 0.05, 18);
    computeFast({ withIncoming: false });
    stale = true;
    userEdit();
    refresh();
  });
  const end = () => { if (!drag) return; drag = null; recomputeAll(); };
  side.addEventListener('pointerup', end);
  side.addEventListener('pointercancel', end);
}

// ---------------------------------------------------------------- playback

function startPlay() {
  if (!shot || !shot.ok) return;
  const rally = !stale && analysis && analysis.outcome === 'rally';
  const tA = incoming ? incoming.path.t[incoming.path.n - 1] : 0;
  const tB = rally ? analysis.main.t : shot.path.t[shot.path.n - 1];
  const reply = rally && featured.likely >= 0 ? analysis.replies[featured.likely] : null;
  const tC = reply ? reply.path.t[reply.path.n - 1] - reply.contact.t : 0;
  const receiver = rally && analysis.main.who === 1 ? 'opp2' : 'opp';
  const recvPos = receiver === 'opp2' ? state.opponent2 : state.opponent;
  let body = { x: recvPos.x, y: recvPos.y };
  if (rally) {
    const c = analysis.main;
    const dx = recvPos.x - c.x, dy = recvPos.y - c.y, d = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, profiles.opponent.reach / d);
    body = { x: c.x + dx * k, y: c.y + dy * k };
  }
  anim = { t0: performance.now(), slow: 0.45, tA, tB, tC, reply, rally, receiver, body, step: 1, frame: null };
  $('play').classList.add('playing');
  $('play').querySelector('span:last-child').textContent = 'Stop';
  requestAnimationFrame(tick);
}

function stopPlay() {
  if (!anim) return;
  anim = null;
  $('play').classList.remove('playing');
  $('play').querySelector('span:last-child').textContent = 'Play';
  refresh();
}

function moveToward(from, to, dist) {
  const dx = to.x - from.x, dy = to.y - from.y, d = Math.hypot(dx, dy);
  if (d < 1e-6 || dist <= 0) return { x: from.x, y: from.y };
  const f = Math.min(1, dist / d);
  return { x: from.x + dx * f, y: from.y + dy * f };
}

function tick(now) {
  if (!anim) return;
  const a = anim;
  const T = ((now - a.t0) / 1000) * a.slow;
  const pl = a.rally ? analysis.plan : null;
  const you0 = { x: state.student.x, y: state.student.y };
  const mate0 = { x: state.partner.x, y: state.partner.y };
  const opp0 = { x: state.opponent.x, y: state.opponent.y };
  const opp20 = { x: state.opponent2.x, y: state.opponent2.y };
  const po = profiles.opponent;
  // Each player runs toward their split-step spot (already moving if they
  // hit and go), then brakes through the hop and lands as the opponent hits.
  const runner = (who, from) => (t) => {
    const p = pl && pl.players.find((q) => q.who === who);
    if (!p || p.covered < 0.1) return from;
    const tt = t - p.lag;
    let d;
    if (tt <= 0) d = 0;
    else if (tt <= p.tRun) d = moveAfter(tt, p.k).d;
    else {
      const run = moveAfter(p.tRun, p.k), h = Math.min(tt - p.tRun, SPLIT_LEAD);
      d = run.d + run.v * h - (run.v / (2 * SPLIT_LEAD)) * h * h;
    }
    const f = clamp(d / Math.max(p.reach, 1e-6), 0, 1) * (p.covered / Math.max(p.dist, 1e-6));
    return { x: p.start.x + (p.home.x - p.start.x) * f, y: p.start.y + (p.home.y - p.start.y) * f };
  };
  const youAt = runner(0, you0), mateAt = runner(1, mate0);
  const oppRun = (t, from) => moveToward(from, a.body, Math.max(0, (t - po.reaction)) * po.topSpeed * 0.8);
  const opps = (t) => ({
    opp: a.rally && a.receiver === 'opp' ? oppRun(t, opp0) : opp0,
    opp2: a.rally && a.receiver === 'opp2' ? oppRun(t, opp20) : opp20,
  });
  let frame;
  if (T < a.tA && incoming) {
    a.step = 1;
    frame = { ball: posAt(incoming.path, T), you: you0, partner: mate0, opp: opp0, opp2: opp20 };
  } else if (T < a.tA + a.tB) {
    const t = T - a.tA;
    a.step = t < a.tB - 0.05 ? 2 : 3;
    // The hop happens in the last moment before their contact.
    const hop = pl ? clamp((t - pl.players[0].hopAt) / (a.tB - pl.players[0].hopAt || 1), 0, 1) : 0;
    frame = { ball: posAt(shot.path, t), you: youAt(t), partner: mateAt(t), ...opps(t), ring: a.rally ? 1 - t / a.tB : null, splitFlash: hop > 0 ? hop : 0, splitText: hop > 0.6 };
  } else if (a.reply && T < a.tA + a.tB + a.tC) {
    const t = T - a.tA - a.tB;
    a.step = 3;
    frame = { ball: posAt(a.reply.path, a.reply.contact.t + t), you: youAt(a.tB), partner: mateAt(a.tB), ...opps(a.tB), splitFlash: Math.max(0, 1 - t / 0.35) };
  } else if (T < a.tA + a.tB + a.tC + 0.5) {
    a.step = a.rally ? 3 : 2;
    frame = { ball: null, you: youAt(a.tB), partner: mateAt(a.tB), ...opps(a.tB) };
  } else {
    stopPlay();
    return;
  }
  a.frame = frame;
  document.querySelectorAll('.step').forEach((b) => {
    const n = Number(b.dataset.step);
    if (n === a.step) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  });
  draw();
  requestAnimationFrame(tick);
}

// ---------------------------------------------------------------- boot

function boot() {
  buildControls();
  new ResizeObserver(() => requestDraw()).observe($('stage'));
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const retheme = () => { theme = readTheme(); requestDraw(); };
  mq.addEventListener?.('change', retheme);
  new MutationObserver(retheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  initGuide({
    isDoubles: doubles,
    isCoach: coach,
    beforeTour: () => {
      stopPlay();
      ui.mode = 'lesson'; ui.step = 4; ui.guess = null; ui.revealed = false;
      refresh();
    },
  });
  computeFast();
  refresh();
  $('busy').textContent = 'Loading the physics…';
  scheduleSlow(60);
  setTimeout(() => { $('busy').textContent = 'Calculating…'; }, 200);
}

if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { theme = readTheme(); requestDraw(); });
boot();
