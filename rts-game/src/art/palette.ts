// Materials and colour ramps. Every lit pixel is one of five shades of its material,
// so the sprites keep a hand-made, limited-palette look. Team materials are swapped per player.

export interface Material {
  base: string;
  /** Shiny: picks up a bright highlight shade. */
  metal?: boolean;
  /** Bumpy surface (leaves, fur, straw): jitters the shading into clusters. */
  rough?: number;
  /** Takes the player's colour; "main", "dark" or "light" picks the variant. */
  team?: "main" | "dark" | "light";
}

export const MATERIALS: Record<string, Material> = {
  skin: { base: "#e2a679" },
  hair: { base: "#6b4024", rough: 0.5 },
  hairGrey: { base: "#a49a8c", rough: 0.5 },
  eye: { base: "#20150f" },
  linen: { base: "#d9c59a" },
  wool: { base: "#8b7357" },
  olive: { base: "#6c7240" },
  leather: { base: "#8a5530" },
  leatherDark: { base: "#55351f" },
  felt: { base: "#5e4a33" },
  straw: { base: "#d8b65c", rough: 0.6 },
  burlap: { base: "#b3925f", rough: 0.35 },
  wood: { base: "#a2703f" },
  woodDark: { base: "#6e4826" },
  woodPale: { base: "#c79a62" },
  log: { base: "#7c5532", rough: 0.4 },
  steel: { base: "#b6c1cc", metal: true },
  iron: { base: "#6f7a86", metal: true },
  mail: { base: "#8f99a3", metal: true, rough: 0.55 },
  gold: { base: "#f2c246", metal: true },
  rope: { base: "#cfb07a", rough: 0.3 },
  stone: { base: "#918c84", rough: 0.3 },
  feather: { base: "#ece6d8" },
  string: { base: "#efe6cf" },
  horse: { base: "#9a5c33", rough: 0.15 },
  horseDark: { base: "#3a2a22", rough: 0.4 },
  hoof: { base: "#3a302a" },
  bark: { base: "#6e4a2e", rough: 0.45 },
  leaf: { base: "#4f9a3c", rough: 0.9 },
  leafDark: { base: "#2f7a4c", rough: 0.8 },
  plaster: { base: "#ddd3bb" },
  slate: { base: "#5d6472", rough: 0.3 },
  yard: { base: "#86684a", rough: 0.55 },
  shingle: { base: "#7b4b2e", rough: 0.25 },
  thatch: { base: "#c9a552", rough: 0.7 },
  soil: { base: "#6e4f33", rough: 0.5 },
  crop: { base: "#86b543", rough: 0.85 },
  wheat: { base: "#d9bd57", rough: 0.85 },
  rock: { base: "#8a7f71", rough: 0.5 },
  rockDark: { base: "#635a50", rough: 0.5 },
  char: { base: "#3d3431", rough: 0.4 },
  ember: { base: "#ff8a2a" },
  glow: { base: "#ffd76e" },
  glass: { base: "#2c2a3a" },
  water: { base: "#3d7bb5" },
  team: { base: "#888888", team: "main" },
  teamDark: { base: "#666666", team: "dark" },
  teamLight: { base: "#aaaaaa", team: "light" },
};

export const MATERIAL_NAMES = Object.keys(MATERIALS);
export const MATERIAL_INDEX: Record<string, number> = Object.fromEntries(MATERIAL_NAMES.map((n, i) => [n, i]));

export interface Team { id: string; name: string; color: string }
export const TEAMS: Team[] = [
  { id: "blue", name: "Blue", color: "#2f6fe0" },
  { id: "red", name: "Red", color: "#d0352b" },
  { id: "green", name: "Green", color: "#3c9a3a" },
  { id: "violet", name: "Violet", color: "#8a4fd0" },
];

type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const SHADOW_TINT: RGB = hex("#241838"); // shadows lean cool and purple
const LIGHT_TINT: RGB = hex("#fff2c4"); // lights lean warm
const OUTLINE_TINT: RGB = hex("#0c0810");

/** Five shades (dark → highlight) plus an outline shade, for one base colour. */
export function ramp(base: string): RGB[] {
  const b = hex(base);
  const s0 = mix(b, SHADOW_TINT, 0.58);
  return [s0, mix(b, SHADOW_TINT, 0.3), b, mix(b, LIGHT_TINT, 0.28), mix(b, LIGHT_TINT, 0.6), mix(s0, OUTLINE_TINT, 0.5)];
}

/** Packed RGBA lookup for sprite codes (see bake.ts), for one team colour. */
export function paletteFor(teamColor: string): Uint32Array {
  const lut = new Uint32Array(2 + MATERIAL_NAMES.length * 8);
  const pack = (c: RGB, a = 255) => ((a << 24) | (Math.round(c[2]) << 16) | (Math.round(c[1]) << 8) | Math.round(c[0])) >>> 0;
  lut[0] = 0;
  lut[1] = pack(hex("#140c1c"), 96); // ground shadow
  const tc = hex(teamColor);
  MATERIAL_NAMES.forEach((name, i) => {
    const m = MATERIALS[name];
    let base = m.base;
    if (m.team) {
      const c = m.team === "dark" ? mix(tc, hex("#1a1020"), 0.35) : m.team === "light" ? mix(tc, hex("#ffffff"), 0.35) : tc;
      base = "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
    }
    ramp(base).forEach((c, s) => (lut[2 + i * 8 + s] = pack(c)));
  });
  return lut;
}
