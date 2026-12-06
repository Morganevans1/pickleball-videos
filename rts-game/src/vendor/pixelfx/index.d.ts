// Types for the parts of pixelfx the game calls.
export interface FxMeta { name: string; size: [number, number]; origin: [number, number]; duration: number; loop: boolean }
export interface FxModule { meta: FxMeta }
export interface Frame { w: number; h: number; color: Uint32Array; light: Uint32Array }
export interface Fx { update(dt: number): void; draw(frame: Frame, layer?: "back" | "front"): void; done(): boolean }
export function createFrame(w: number, h: number): Frame;
export function clearFrame(f: Frame): Frame;
export function createFx(mod: FxModule, o?: Record<string, unknown>): Fx;
export function composite(f: Frame, out: Uint8ClampedArray, bg?: number | null, lightK?: number): Uint8ClampedArray;
export const smallExplosion: FxModule, bluntHit: FxModule, hitSpark: FxModule, collectBurst: FxModule, roofFire: FxModule;
