// Headless computer-vs-computer matches, for tuning the difficulty levels.
//   npm run ladder                      every neighbouring pair, both sides, four seeds
//   npm run ladder -- knight warlord 6  one pair, six seeds
// Each match runs the real simulation and AI with no drawing, about a second per battle.

import { AI } from "../game/ai";
import { DIFFICULTIES, Difficulty } from "../game/data";
import { Game } from "../game/world";

const LIMIT = 35 * 60; // a match still going after this is a draw

function match(d: [Difficulty, Difficulty], seed: number): { winner: Difficulty | "draw"; minutes: number } {
  const g = new Game({ seed, ai: [true, true] });
  const ais = [new AI(g, 0, DIFFICULTIES[d[0]]), new AI(g, 1, DIFFICULTIES[d[1]])];
  while (!g.over && g.time < LIMIT) {
    for (const a of ais) a.update();
    g.step();
    g.events.length = 0;
  }
  return { winner: g.over ? d[g.over.winner] : "draw", minutes: Math.round(g.time / 60) };
}

declare const process: { argv: string[] };
const args = process.argv.slice(2);
const pairs: [Difficulty, Difficulty][] = args.length >= 2
  ? [[args[0] as Difficulty, args[1] as Difficulty]]
  : [["squire", "knight"], ["knight", "warlord"], ["warlord", "conqueror"]];
const seeds = Number(args[2] ?? 4);
for (const [a, b] of pairs) {
  if (!(a in DIFFICULTIES) || !(b in DIFFICULTIES)) throw new Error(`Unknown difficulty: ${a} or ${b}`);
  const wins = { [a]: 0, [b]: 0, draw: 0 } as Record<string, number>;
  const games: string[] = [];
  for (let seed = 1; seed <= seeds; seed++) {
    for (const flip of [false, true]) {
      const r = match(flip ? [b, a] : [a, b], seed);
      wins[r.winner] = (wins[r.winner] ?? 0) + 1;
      games.push(`${r.winner}@${r.minutes}m`);
    }
  }
  console.log(`${a} vs ${b}: ${wins[a]}–${wins[b]}${wins.draw ? `, ${wins.draw} drawn` : ""}   ${games.join(" ")}`);
}
