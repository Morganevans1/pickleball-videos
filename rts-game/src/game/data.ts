// Every number that decides how the game plays: costs, hit points, damage, range, speed, build time.
// Balancing is editing this file.

export const TILE = 32; // world pixels per tile
export const MAP = 64; // tiles per side
export const TPS = 20; // simulation ticks per second
export const DT = 1 / TPS;

export type UnitKind = "worker" | "swordsman" | "archer" | "rider" | "catapult";
export type BuildingKind = "townhall" | "farm" | "barracks" | "mill" | "forge" | "stable" | "tower";
export type UpgradeKind = "arrows" | "blades" | "armor";
export type Kind = UnitKind | BuildingKind | "mine";

export interface Cost { gold: number; wood: number }

export interface UnitStats {
  kind: UnitKind; name: string; plural: string; hotkey: string;
  cost: Cost; food: number; time: number;
  hp: number; armor: number; damage: number;
  range: number; // tiles; 1 = melee (adjacent, diagonals included)
  minRange?: number;
  cooldown: number; // seconds between attacks
  speed: number; // tiles per second
  sight: number;
  splash?: number; // tiles
  vsBuildings?: number; // damage multiplier against buildings
  projectile?: "arrow" | "stone";
  trainedAt: BuildingKind;
  requires?: BuildingKind;
  value: number; // rough fighting worth, used by the AI to compare armies
  blurb: string;
}

export interface BuildingStats {
  kind: BuildingKind; name: string; hotkey: string;
  size: number; cost: Cost; time: number; hp: number; armor: number;
  sight: number; food?: number;
  dropoff?: ("gold" | "wood")[];
  trains?: UnitKind[];
  researches?: UpgradeKind[];
  requires?: BuildingKind;
  attack?: { damage: number; range: number; cooldown: number };
  blurb: string;
}

export interface UpgradeStats { kind: UpgradeKind; name: string; hotkey: string; cost: Cost; time: number; at: BuildingKind; blurb: string }

export const UNITS: Record<UnitKind, UnitStats> = {
  worker: {
    kind: "worker", name: "Worker", plural: "Workers", hotkey: "W", cost: { gold: 75, wood: 0 }, food: 1, time: 12,
    hp: 40, armor: 0, damage: 4, range: 1, cooldown: 1.2, speed: 2.6, sight: 4, trainedAt: "townhall", value: 0.3,
    blurb: "Gathers gold and lumber, builds and repairs.",
  },
  swordsman: {
    kind: "swordsman", name: "Swordsman", plural: "Swordsmen", hotkey: "S", cost: { gold: 120, wood: 10 }, food: 1, time: 14,
    hp: 80, armor: 2, damage: 9, range: 1, cooldown: 1.0, speed: 2.4, sight: 4, trainedAt: "barracks", value: 1,
    blurb: "Armoured infantry. The backbone of any army.",
  },
  archer: {
    kind: "archer", name: "Archer", plural: "Archers", hotkey: "A", cost: { gold: 90, wood: 50 }, food: 1, time: 14,
    hp: 45, armor: 0, damage: 7, range: 4.5, cooldown: 1.25, speed: 2.4, sight: 6, projectile: "arrow",
    trainedAt: "barracks", requires: "mill", value: 0.95,
    blurb: "Shoots from range. Fragile up close. Needs a Lumber Mill.",
  },
  rider: {
    kind: "rider", name: "Rider", plural: "Riders", hotkey: "R", cost: { gold: 160, wood: 40 }, food: 1, time: 18,
    hp: 120, armor: 4, damage: 12, range: 1, cooldown: 1.0, speed: 3.6, sight: 5, trainedAt: "stable", value: 1.8,
    blurb: "Fast, heavy cavalry. Trained at the Stable.",
  },
  catapult: {
    kind: "catapult", name: "Catapult", plural: "Catapults", hotkey: "C", cost: { gold: 180, wood: 140 }, food: 1, time: 25,
    hp: 90, armor: 0, damage: 40, range: 7, minRange: 1.5, cooldown: 4, speed: 1.4, sight: 7, splash: 1.2,
    vsBuildings: 1.6, projectile: "stone", trainedAt: "barracks", requires: "forge", value: 1.6,
    blurb: "Hurls stones over walls of men. Splash hits friends too. Needs a Forge.",
  },
};

export const BUILDINGS: Record<BuildingKind, BuildingStats> = {
  townhall: {
    kind: "townhall", name: "Town Hall", hotkey: "H", size: 4, cost: { gold: 600, wood: 300 }, time: 60, hp: 1400, armor: 4, sight: 6,
    food: 4, dropoff: ["gold", "wood"], trains: ["worker"], blurb: "Trains workers. Takes gold and lumber.",
  },
  farm: {
    kind: "farm", name: "Farm", hotkey: "F", size: 2, cost: { gold: 120, wood: 60 }, time: 20, hp: 320, armor: 2, sight: 3,
    food: 5, blurb: "Feeds five more units.",
  },
  barracks: {
    kind: "barracks", name: "Barracks", hotkey: "B", size: 3, cost: { gold: 160, wood: 90 }, time: 35, hp: 800, armor: 4, sight: 4,
    trains: ["swordsman", "archer", "catapult"], blurb: "Trains swordsmen, archers and catapults.",
  },
  mill: {
    kind: "mill", name: "Lumber Mill", hotkey: "L", size: 3, cost: { gold: 150, wood: 100 }, time: 30, hp: 600, armor: 3, sight: 4,
    dropoff: ["wood"], researches: ["arrows"], blurb: "Takes lumber. Unlocks archers and towers.",
  },
  forge: {
    kind: "forge", name: "Forge", hotkey: "G", size: 3, cost: { gold: 180, wood: 100 }, time: 35, hp: 700, armor: 4, sight: 4,
    researches: ["blades", "armor"], blurb: "Weapon and armour upgrades. Unlocks catapults and the Stable.",
  },
  stable: {
    kind: "stable", name: "Stable", hotkey: "S", size: 3, cost: { gold: 160, wood: 120 }, time: 30, hp: 650, armor: 3, sight: 4,
    trains: ["rider"], requires: "forge", blurb: "Trains riders. Needs a Forge.",
  },
  tower: {
    kind: "tower", name: "Watch Tower", hotkey: "T", size: 2, cost: { gold: 130, wood: 110 }, time: 28, hp: 450, armor: 5, sight: 8,
    requires: "mill", attack: { damage: 8, range: 6, cooldown: 1.3 }, blurb: "Shoots at enemies in range. Needs a Lumber Mill.",
  },
};

export const BUILD_MENU: BuildingKind[] = ["townhall", "farm", "barracks", "mill", "forge", "stable", "tower"];

export const UPGRADES: Record<UpgradeKind, UpgradeStats> = {
  arrows: { kind: "arrows", name: "Barbed Arrows", hotkey: "B", cost: { gold: 150, wood: 100 }, time: 35, at: "mill", blurb: "+2 damage for archers and towers." },
  blades: { kind: "blades", name: "Tempered Blades", hotkey: "D", cost: { gold: 200, wood: 100 }, time: 40, at: "forge", blurb: "+2 damage for swordsmen and riders." },
  armor: { kind: "armor", name: "Chain Armour", hotkey: "A", cost: { gold: 200, wood: 120 }, time: 40, at: "forge", blurb: "+2 armour for swordsmen, archers and riders." },
};

export const ECON = {
  goldPerTrip: 10, mineTime: 2, // seconds inside the mine
  woodPerTrip: 10, chopTime: 4.5,
  treeWood: 50, // lumber in one tree tile
  homeMine: 14000, richMine: 30000,
  foodCap: 60,
  startGold: 500, startWood: 250,
  repairRate: 10, // hit points per second per worker
  refund: 0.75, // share of the cost returned when a construction is cancelled
};

export function damageBonus(kind: UnitKind | "tower", ups: Set<UpgradeKind>): number {
  let b = 0;
  if ((kind === "archer" || kind === "tower") && ups.has("arrows")) b += 2;
  if ((kind === "swordsman" || kind === "rider") && ups.has("blades")) b += 2;
  return b;
}
export function armorBonus(kind: UnitKind, ups: Set<UpgradeKind>): number {
  return (kind === "swordsman" || kind === "archer" || kind === "rider") && ups.has("armor") ? 2 : 0;
}

// ---------- difficulty ----------

export type Difficulty = "squire" | "knight" | "warlord" | "conqueror";

export interface DifficultyStats {
  id: Difficulty; name: string; blurb: string;
  think: number; // seconds between AI decisions
  apm: number; // cap on AI actions per minute
  workers: number; // worker target
  gatherBonus: number; // multiplier on what each trip brings home
  firstWave: number; // army value before the first attack
  waveGrowth: number; // extra army value for each later wave
  earliestAttack: number; // seconds
  micro: number; // 0 none, 1 focus fire, 2 focus fire + pull back the wounded
  scout: boolean; expand: boolean; towers: number;
  /** When this side plans to take the middle mine; every side goes once its home mine runs low. */
  expandAt: number;
}

export const DIFFICULTIES: Record<Difficulty, DifficultyStats> = {
  squire: {
    id: "squire", name: "Squire", blurb: "Slow to react and attacks late with small groups. For learning the controls.",
    think: 3, apm: 30, workers: 9, gatherBonus: 0.85, firstWave: 5, waveGrowth: 1, earliestAttack: 540,
    micro: 0, scout: false, expand: false, expandAt: 1e9, towers: 0,
  },
  knight: {
    id: "knight", name: "Knight", blurb: "A fair fight. Scouts, builds a sound economy and attacks in waves.",
    think: 1.5, apm: 70, workers: 13, gatherBonus: 1, firstWave: 6, waveGrowth: 2, earliestAttack: 360,
    micro: 1, scout: true, expand: false, expandAt: 1e9, towers: 1,
  },
  warlord: {
    id: "warlord", name: "Warlord", blurb: "Quick and efficient. Focuses fire, expands to the middle mine and punishes mistakes.",
    think: 0.8, apm: 140, workers: 16, gatherBonus: 1, firstWave: 6, waveGrowth: 3, earliestAttack: 280,
    micro: 2, scout: true, expand: true, expandAt: 480, towers: 1,
  },
  conqueror: {
    id: "conqueror", name: "Conqueror", blurb: "Reacts instantly, micro-manages every fight and gathers 25% faster than you.",
    think: 0.4, apm: 240, workers: 18, gatherBonus: 1.25, firstWave: 5, waveGrowth: 3, earliestAttack: 220,
    micro: 2, scout: true, expand: true, expandAt: 390, towers: 2,
  },
};

export const ALL_UNITS = Object.keys(UNITS) as UnitKind[];
export const ALL_BUILDINGS = Object.keys(BUILDINGS) as BuildingKind[];
export const isUnitKind = (k: string): k is UnitKind => k in UNITS;
export const isBuildingKind = (k: string): k is BuildingKind => k in BUILDINGS;
