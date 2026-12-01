// The situation cards: each sets up a real moment from a game, with the
// right positions, shot, height and rules, for doubles and for singles.
// "What if" buttons change one thing so the player can see the effect.

const NET = { opponent: { x: -4, y: 7.8 }, opponent2: { x: 4, y: 7.8 } };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const side = (x) => (x >= 0 ? 1 : -1);

/** Patch helpers used by the what-if buttons. */
const deeper = (by, max = 21.3) => (s) => ({ target: { ...s.target, y: clamp(s.target.y + by, 1, max) } });
const higher = (by, min = 0.15) => (s) => ({ clearance: Math.max(min, s.clearance + by) });
const aim = (x, y) => () => ({ target: { x, y } });

export const SITUATIONS = [
  {
    id: 'serve', name: 'Serve',
    common: { rule: 'serve', incoming: 'auto', shotId: 'serve', clearance: 2.5, hitter: 'you', incomingFrom: null },
    doubles: { student: { x: 4, y: -22.5, z: 1.6 }, partner: { x: -4, y: -22, z: 2 }, opponent: { x: -5, y: 22.5 }, opponent2: { x: 4, y: 7.8 }, target: { x: -5, y: 17 } },
    singles: { student: { x: 3, y: -22.5, z: 1.6 }, opponent: { x: -3, y: 22.5 }, target: { x: -4, y: 17 } },
    whatIf: [
      { label: 'Deeper serve', apply: deeper(3, 21) },
      { label: 'Higher serve', apply: higher(1.5) },
      { label: 'Short serve', apply: deeper(-6, 21) },
    ],
  },
  {
    id: 'return', name: 'Return',
    common: { rule: 'return', incoming: 'auto', shotId: 'return', clearance: 3.5, hitter: 'you', incomingFrom: null },
    doubles: { student: { x: 5, y: -22.5, z: 2.4 }, partner: { x: -4, y: -8, z: 2 }, opponent: { x: -5, y: 22.5 }, opponent2: { x: 5, y: 22.5 }, target: { x: -3, y: 18.5 } },
    singles: { student: { x: 4, y: -22.5, z: 2.4 }, opponent: { x: -4, y: 22.5 }, target: { x: -2, y: 18.5 } },
    whatIf: [
      { label: 'Deeper', apply: deeper(2) },
      { label: 'Higher & slower', apply: higher(2) },
      { label: 'Lower & faster', apply: higher(-2, 0.8) },
    ],
  },
  {
    id: 'drop', name: '3rd-shot drop',
    common: { rule: 'rally', incoming: 'bounce', shotId: 'drop', clearance: 1.2, hitter: 'you' },
    doubles: { student: { x: 4, y: -21.5, z: 1.6 }, partner: { x: -4, y: -21.5, z: 2 }, ...NET, incomingFrom: { x: -4, y: 21.5 }, target: { x: -2, y: 3.5 } },
    singles: { student: { x: 3, y: -21.5, z: 1.6 }, opponent: { x: -3, y: 7.8 }, incomingFrom: { x: -3, y: 21.5 }, target: { x: -1, y: 3.5 } },
    whatIf: [
      { label: 'Drive instead', apply: () => ({ shotId: 'drive', clearance: 1.0, target: { x: 0, y: 11 } }) },
      { label: 'Higher drop', apply: higher(0.8) },
      { label: 'Deeper drop', apply: deeper(2.5, 9) },
    ],
  },
  {
    id: 'dink', name: 'Dinking',
    common: { rule: 'rally', incoming: 'bounce', shotId: 'dink', clearance: 0.5, hitter: 'you', incomingFrom: null },
    doubles: { student: { x: 4, y: -7.8, z: 1.0 }, partner: { x: -4, y: -7.8, z: 1.0 }, ...NET, target: { x: -4.5, y: 4.5 } },
    singles: { student: { x: 3, y: -7.8, z: 1.0 }, opponent: { x: -3, y: 7.8 }, target: { x: -4, y: 4.5 } },
    whatIf: [
      { label: 'Crosscourt', apply: (s) => ({ target: { x: -side(hit(s).x) * 5, y: 4.5 } }) },
      { label: 'Down the line', apply: (s) => ({ target: { x: side(hit(s).x) * 6, y: 4.5 } }) },
      { label: 'Middle', apply: aim(0, 4.5) },
    ],
  },
  {
    id: 'speedup', name: 'Speed-up',
    common: { rule: 'rally', incoming: 'volley', shotId: 'speedup', clearance: 0.4, hitter: 'you', incomingFrom: null },
    // Aimed at the right hip of the player across: it would land deep if missed.
    doubles: { student: { x: 3, y: -7.8, z: 2.8 }, partner: { x: -4, y: -7.8, z: 2.0 }, ...NET, target: { x: 4.8, y: 15 } },
    singles: { student: { x: 2, y: -7.8, z: 2.8 }, opponent: { x: -2, y: 7.8 }, target: { x: -1.2, y: 15 } },
    whatIf: [
      { label: 'Down the line', apply: (s) => ({ target: { x: side(hit(s).x) * 8.5, y: 16 } }) },
      { label: 'Middle', apply: aim(0, 15) },
      { label: 'Higher', apply: higher(0.8) },
    ],
  },
  {
    id: 'lob', name: 'Lob',
    common: { rule: 'rally', incoming: 'bounce', shotId: 'lob', clearance: 9, hitter: 'you', incomingFrom: null },
    doubles: { student: { x: 3, y: -7.8, z: 2.2 }, partner: { x: -4, y: -7.8, z: 2.0 }, ...NET, target: { x: -4, y: 19 } },
    singles: { student: { x: 2, y: -7.8, z: 2.2 }, opponent: { x: -2, y: 7.8 }, target: { x: -3, y: 19 } },
    whatIf: [
      { label: 'Higher', apply: higher(3) },
      { label: 'Deeper', apply: deeper(2, 21.5) },
      { label: 'Short lob', apply: deeper(-5, 21.5) },
    ],
  },
  {
    id: 'erne', name: 'Erne',
    common: { rule: 'rally', incoming: 'volley', shotId: 'erne', clearance: 0.2, hitter: 'you', incomingFrom: null },
    doubles: { student: { x: -10.8, y: -1.5, z: 3.3 }, partner: { x: 4, y: -7.8, z: 2.0 }, ...NET, target: { x: 1, y: 8.5 } },
    singles: { student: { x: -10.8, y: -1.5, z: 3.3 }, opponent: { x: -3, y: 7.8 }, target: { x: 3, y: 8 } },
    whatIf: [
      { label: 'At their feet', apply: aim(-3, 8.5) },
      { label: 'Sharp angle', apply: aim(9, 4.5) },
      { label: 'Deep middle', apply: aim(0, 15) },
    ],
  },
  {
    id: 'atp', name: 'ATP',
    common: { rule: 'rally', incoming: 'bounce', shotId: 'atp', clearance: 1.6, hitter: 'you', incomingFrom: null },
    // Opponent A (at x = 4) hit the sharp angle that pulled the student wide.
    doubles: { student: { x: -13.5, y: -3, z: 1.5 }, partner: { x: 2, y: -7.8, z: 2.0 }, opponent: { x: 4, y: 7.8 }, opponent2: { x: -4, y: 7.8 }, target: { x: -8, y: 5 } },
    singles: { student: { x: -13.5, y: -3, z: 1.5 }, opponent: { x: 3, y: 7.8 }, target: { x: -8, y: 5 } },
    whatIf: [
      { label: 'Softer', apply: higher(0.6) },
      { label: 'Lower', apply: higher(-0.6, 0.5) },
      { label: 'Deeper', apply: aim(-8.5, 8) },
    ],
  },
  {
    id: 'reset', name: 'Reset',
    common: { rule: 'rally', incoming: 'bounce', shotId: 'reset', clearance: 0.6, hitter: 'you', incomingFrom: null },
    doubles: { student: { x: 3, y: -14, z: 1.2 }, partner: { x: -4, y: -13, z: 1.5 }, ...NET, target: { x: -1, y: 4 } },
    singles: { student: { x: 2, y: -14, z: 1.2 }, opponent: { x: -2, y: 7.8 }, target: { x: -1, y: 4 } },
    whatIf: [
      { label: 'Softer', apply: (s) => ({ target: { ...s.target, y: Math.max(2, s.target.y - 1.2) }, clearance: s.clearance + 0.3 }) },
      { label: 'Too deep', apply: deeper(4, 12) },
      { label: 'Too high', apply: higher(1.2) },
    ],
  },
];

const hit = (s) => (s.format === 'doubles' && s.hitter === 'partner' ? s.partner : s.student);

export const situationById = (id) => SITUATIONS.find((s) => s.id === id) || null;

/** State patch that sets up a situation for the current format. */
export function situationPatch(id, format) {
  const s = situationById(id);
  if (!s) return {};
  const pos = format === 'doubles' ? s.doubles : s.singles;
  const patch = structuredClone({ ...s.common, ...pos, situation: id });
  // Singles setups do not place the second pair; keep a sensible doubles layout around.
  if (format !== 'doubles') {
    patch.partner = patch.partner || { x: -patch.student.x, y: patch.student.y, z: 2 };
    patch.opponent2 = patch.opponent2 || { x: -patch.opponent.x, y: patch.opponent.y };
  }
  return patch;
}
