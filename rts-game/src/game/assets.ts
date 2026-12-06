// Bakes every sprite sheet the game draws, a little at a time so the loading bar keeps moving.

import { Sheet, bakeSheet } from "../art/bake";
import { UNITS as UNIT_ART, UnitArt } from "../art/units";
import { BUILDING_ART, MINE_ART, SITE_ART, STUMP_ART, TREE_ART } from "../art/buildings";
import { BuildingKind, UnitKind } from "./data";

export interface Assets {
  units: Record<UnitKind, Sheet>;
  buildings: Record<BuildingKind, Sheet>;
  sites: Record<number, Sheet>;
  mine: Sheet;
  trees: Sheet[];
  stumps: Sheet[];
}

/** Yields progress from 0 to 1; returns the finished sheets. */
export function* bakeAll(): Generator<number, Assets> {
  const jobs: { art: UnitArt; put: (s: Sheet) => void }[] = [];
  const a: Partial<Assets> = { units: {} as Assets["units"], buildings: {} as Assets["buildings"], sites: {}, trees: [], stumps: [] };
  for (const art of UNIT_ART) jobs.push({ art, put: (s) => (a.units![art.id as UnitKind] = s) });
  for (const [k, art] of Object.entries(BUILDING_ART)) jobs.push({ art, put: (s) => (a.buildings![k as BuildingKind] = s) });
  for (const [k, art] of Object.entries(SITE_ART)) jobs.push({ art, put: (s) => (a.sites![Number(k)] = s) });
  jobs.push({ art: MINE_ART, put: (s) => (a.mine = s) });
  TREE_ART.forEach((art, i) => jobs.push({ art, put: (s) => (a.trees![i] = s) }));
  STUMP_ART.forEach((art, i) => jobs.push({ art, put: (s) => (a.stumps![i] = s) }));
  // weight each job by its frame count (buildings are big, so they count a little extra)
  const weight = (art: UnitArt) => art.anims.reduce((n, an) => n + an.frames * (art.dirs ?? 16), 0) * (art.dirs === 1 ? 6 : 1);
  const total = jobs.reduce((n, j) => n + weight(j.art), 0);
  let done = 0;
  for (const j of jobs) {
    const g = bakeSheet(j.art);
    const w = weight(j.art), perStep = w / (j.art.anims.length * (j.art.dirs ?? 16));
    let r = g.next();
    while (!r.done) {
      done += perStep;
      yield Math.min(0.999, done / total);
      r = g.next();
    }
    j.put(r.value);
  }
  return a as Assets;
}
