// "Drop In" — Bounce Pickleball Malvern, :30, 1080x1920.
// The front of the building is a giant pegboard. Every ball's motion comes from the Rapier bake in data/;
// this file only builds the set, poses the camera and draws frame f.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as L from './layout.mjs';
import * as A from './art.js';
import { corrugated, roofMetal, stone, grass, skyGradient, floorNoise, loadImage, rng } from '../../bounce-machine/src/textures.js';
import { drawPerson, CROWD, POSE, blend, mirrorPose, loadArt } from './folk.js';

const WIDTH = 1080, HEIGHT = 1920, FOV = 30, ASPECT = WIDTH / HEIGHT;
const glc = document.getElementById('gl'), ovc = document.getElementById('ov'), ov = ovc.getContext('2d');
const renderer = new THREE.WebGLRenderer({ canvas: glc, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1); renderer.setSize(WIDTH, HEIGHT, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = skyGradient();
const camera = new THREE.PerspectiveCamera(FOV, ASPECT, 1, 4000);
const GROUND = -28;                                   // ground level (2.07 m below the bins)
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, k) => a + (b - a) * k;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const CW = 64, CH = 40, CPX = 44, FOOT_PAD = 1.2;     // people canvas: width/height in units, pixels per unit, room under the feet

// ------------------------------------------------------------------ light
scene.add(new THREE.HemisphereLight('#E9F1FF', '#9C8A70', 1.15));
const sun = new THREE.DirectionalLight('#FFF4E2', 2.3);
const SUN_DIR = new THREE.Vector3(-0.42, 0.78, 0.82).normalize();
sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; sun.shadow.radius = 2;
scene.add(sun, sun.target);
const fill = new THREE.DirectionalLight('#DDE8FF', 0.55); fill.position.set(30, 10, 200); scene.add(fill);

const M = (o) => new THREE.MeshStandardMaterial(o);
function box(w, h, d, mat, x, y, z, shadow = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z);
  m.castShadow = shadow; m.receiveShadow = true; scene.add(m); return m;
}

let G = {};   // things the animation touches
async function build() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.5;
  const logo = await loadImage('../bounce-machine/assets/bounce-logo.png');

  // ---------------------------------------------------------------- the building around the board
  const W = L.HALF_W, TOP = L.TOP, OUT = 43;
  const navyFrame = M({ color: '#14243D', roughness: 0.6, metalness: 0.2 });
  const goldMetal = M({ color: '#D2B060', roughness: 0.32, metalness: 0.85 });
  const white = M({ color: '#F4F4F1', roughness: 0.5 });
  // plinth (stone) across the whole front
  const st = stone(); st.repeat.set(2 * OUT / 6.75, -GROUND / 6.75);
  box(2 * OUT, -GROUND, 8, M({ map: st, roughness: 0.92 }), 0, GROUND / 2, -3.4);
  // corrugated walls either side of the board
  const cor = corrugated('#BFAE86', 4); cor.repeat.set((OUT - W - 1.4) / 7, TOP / 30);
  for (const s of [-1, 1]) box(OUT - W - 1.4, TOP, 3, M({ map: cor, roughness: 0.85 }), s * (W + 1.4 + (OUT - W - 1.4) / 2), TOP / 2, -1.9);
  // fascia band with DROP IN painted on it, hiding where the balls come from
  const fas = A.fasciaTexture(); fas.repeat.set(1, 1);
  const fasMat = M({ map: fas, roughness: 0.6 }), fasSide = M({ color: '#2F6FB5', roughness: 0.6 });
  const fascia = new THREE.Mesh(new THREE.BoxGeometry(2 * OUT + 2, 4.8, 3.2), [fasSide, fasSide, fasSide, fasSide, fasMat, fasSide]);
  fascia.position.set(0, TOP + 2.4, 0); fascia.castShadow = fascia.receiveShadow = true; scene.add(fascia);
  box(2 * OUT + 2, 0.35, 3.4, goldMetal, 0, TOP + 0.1, 0.05);          // gold lip along the slot
  // gable roof (silver), with white trim
  const gable = new THREE.Shape(); gable.moveTo(-OUT - 2, 0); gable.lineTo(OUT + 2, 0); gable.lineTo(0, 13); gable.lineTo(-OUT - 2, 0);
  const rm = roofMetal(); rm.repeat.set(0.12, 0.08);
  const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(gable, { depth: 6, bevelEnabled: false }), M({ map: rm, roughness: 0.4, metalness: 0.55 }));
  roof.position.set(0, TOP + 4.8, -5.2); roof.castShadow = roof.receiveShadow = true; scene.add(roof);
  for (const s of [-1, 1]) {
    const len = Math.hypot(OUT + 2, 13), trim = new THREE.Mesh(new THREE.BoxGeometry(len + 1, 0.7, 0.8), white);
    trim.position.set(s * (OUT + 2) / 2, TOP + 4.8 + 6.5, 1.0); trim.rotation.z = -s * Math.atan2(13, OUT + 2); trim.castShadow = true; scene.add(trim);
  }
  // ground: sidewalk + lawn, shrubs
  const gnd = new THREE.Mesh(new THREE.PlaneGeometry(900, 600), M({ map: grass(), roughness: 1 }));
  gnd.rotation.x = -Math.PI / 2; gnd.position.set(0, GROUND - 0.05, 0); gnd.receiveShadow = true; scene.add(gnd);
  const walk = new THREE.Mesh(new THREE.PlaneGeometry(2 * OUT + 30, 30), M({ map: floorNoise('#C9C6BF', ['#BDB9B1', '#D3D0C9', '#B3AFA7'], 8, [20, 6]), roughness: 0.95 }));
  walk.rotation.x = -Math.PI / 2; walk.position.set(0, GROUND, 14); walk.receiveShadow = true; scene.add(walk);
  const leaf = [M({ color: '#3F7A3A', roughness: 0.9 }), M({ color: '#4E8C45', roughness: 0.9 }), M({ color: '#356B33', roughness: 0.9 })];
  const R = rng(17);
  for (const s of [-1, 1]) for (let i = 0; i < 9; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(2.4 + R() * 1.6, 14, 10), leaf[i % 3]);
    m.position.set(s * (30 + R() * 13), GROUND + 1.6 + R() * 1.2, 2 + R() * 3); m.scale.y = 0.8; m.castShadow = m.receiveShadow = true; scene.add(m);
  }

  // ---------------------------------------------------------------- the board
  const back = new THREE.Mesh(new THREE.PlaneGeometry(2 * W, TOP), M({ map: A.boardTexture(), roughness: 0.88 }));
  back.position.set(0, TOP / 2, -0.6); back.receiveShadow = true; scene.add(back);
  for (const s of [-1, 1]) {
    box(1.4, TOP + 0.6, 2.6, navyFrame, s * (W + 0.7), TOP / 2 - 0.3, 0.1);
    box(0.16, TOP, 0.2, goldMetal, s * (W + 0.08), TOP / 2, 1.3, false);
  }
  box(2 * W + 2.8, 0.7, 2.6, navyFrame, 0, -0.35, 0.1);                 // bin floor rail
  // pegs: gold posts with rounded caps
  const pegGeo = (() => {
    const cyl = new THREE.CylinderGeometry(L.PEG_R, L.PEG_R, 1.1, 20, 1, true); cyl.rotateX(Math.PI / 2); cyl.translate(0, 0, -0.05);
    const cap = new THREE.SphereGeometry(L.PEG_R, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2); cap.rotateX(Math.PI / 2); cap.scale(1, 1, 0.55); cap.translate(0, 0, 0.5);
    return mergeGeometries([cyl.toNonIndexed(), cap.toNonIndexed()]);
  })();
  const PEGS = L.pegs();
  const pegs = new THREE.InstancedMesh(pegGeo, M({ color: '#FFFFFF', roughness: 0.3, metalness: 0.85 }), PEGS.length);
  const pegGlow = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.4, 2.4), new THREE.MeshBasicMaterial({ map: A.glowSprite(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), PEGS.length);
  const mtx = new THREE.Matrix4(), GOLD_C = new THREE.Color('#D4B25A');
  PEGS.forEach((p, i) => {
    pegs.setMatrixAt(i, mtx.makeTranslation(p.x, p.y, 0)); pegs.setColorAt(i, GOLD_C);
    pegGlow.setMatrixAt(i, mtx.makeTranslation(p.x, p.y, 0.62)); pegGlow.setColorAt(i, new THREE.Color(0, 0, 0));
  });
  pegs.castShadow = true; pegs.receiveShadow = true; scene.add(pegs, pegGlow);
  pegGlow.renderOrder = 5;
  // bin dividers + glass front
  const divMat = M({ color: '#E9EEF2', roughness: 0.25, metalness: 0.6 });
  for (const x of L.DIVIDERS) { const d = new THREE.Mesh(new THREE.CapsuleGeometry(L.DIVIDER_R, L.BIN_TOP - 2 * L.DIVIDER_R, 6, 12), divMat); d.position.set(x, L.BIN_TOP / 2, 0); d.castShadow = true; scene.add(d); }
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(2 * W, L.BIN_TOP + 0.4), new THREE.MeshPhysicalMaterial({ color: '#FFFFFF', transparent: true, opacity: 0.07, roughness: 0.05, metalness: 0, clearcoat: 1, depthWrite: false }));
  glass.position.set(0, L.BIN_TOP / 2, 0.75); scene.add(glass);
  box(2 * W, 0.35, 0.35, goldMetal, 0, L.BIN_TOP + 0.2, 0.75, false);   // glass top rail
  // program labels on the glass at the top of each bin (clear of the fill line and of the cheering paddles below)
  L.BINS.forEach((name, i) => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(7.0, 1.66), M({ map: A.plaque(name), roughness: 0.5, metalness: 0.1 }));
    p.position.set(L.binCenter(i), L.BIN_TOP - 1.3, 0.8); p.castShadow = true; scene.add(p);
  });

  // ---------------------------------------------------------------- the BOUNCE sign, with the B's ball cut through
  const S = L.SIGN, shp = new THREE.Shape(), r = 0.7, hw = S.w / 2, hh = S.h / 2;
  shp.moveTo(-hw + r, -hh); shp.lineTo(hw - r, -hh); shp.quadraticCurveTo(hw, -hh, hw, -hh + r); shp.lineTo(hw, hh - r);
  shp.quadraticCurveTo(hw, hh, hw - r, hh); shp.lineTo(-hw + r, hh); shp.quadraticCurveTo(-hw, hh, -hw, hh - r); shp.lineTo(-hw, -hh + r); shp.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  const hole = new THREE.Path(); hole.absarc(L.HOLE.x - S.cx, L.HOLE.y - S.cy, L.HOLE_R, 0, Math.PI * 2, true); shp.holes.push(hole);
  const { map: signMap, glow: signGlow } = A.signTextures(logo);
  for (const t of [signMap, signGlow]) { t.repeat.set(1 / S.w, 1 / S.h); t.offset.set(0.5, 0.5); }
  const signFace = M({ map: signMap, emissiveMap: signGlow, emissive: '#FFFFFF', emissiveIntensity: 0.06, roughness: 0.42, metalness: 0.15 });
  const sign = new THREE.Mesh(new THREE.ExtrudeGeometry(shp, { depth: S.depth, bevelEnabled: false, curveSegments: 48 }), [signFace, goldMetal]);
  sign.position.set(S.cx, S.cy, S.z - S.depth); sign.castShadow = sign.receiveShadow = true; scene.add(sign);
  for (const s of [-1, 1]) {   // the gold bar it hangs from
    const len = W - hw + 0.4, rod = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, len, 12), goldMetal);
    rod.rotation.z = Math.PI / 2; rod.position.set(s * (hw + len / 2 - 0.2), S.cy + 1.6, S.z - 0.2); rod.castShadow = true; scene.add(rod);
  }
  const holeLight = new THREE.PointLight('#8FE3FF', 0, 6, 1.6); holeLight.position.set(L.HOLE.x, L.HOLE.y + 0.2, 0.75); scene.add(holeLight);
  const ring = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: A.ringSprite(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }));
  ring.position.set(L.HOLE.x, L.HOLE.y, S.z + 0.05); ring.renderOrder = 6; scene.add(ring);

  // ---------------------------------------------------------------- balls
  const N = DATA.meta.balls, HERO = DATA.meta.ids.hero;
  const ballGeo = new THREE.SphereGeometry(L.BALL_R, 28, 18);
  const balls = new THREE.InstancedMesh(ballGeo, M({ map: A.ballTexture(A.OPTIC, '#6F7B17', '#B4C23A'), roughness: 0.55 }), HERO);
  balls.castShadow = true; balls.receiveShadow = true; balls.frustumCulled = false; scene.add(balls);
  const hero = new THREE.Mesh(ballGeo, M({ map: A.ballTexture('#11ACDB', '#F7FBFF', '#4CC4EA'), roughness: 0.45, emissive: '#11ACDB', emissiveIntensity: 0.08 }));
  hero.castShadow = true; scene.add(hero);
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: A.glowSprite('rgba(255,255,255,0.9)', 'rgba(17,172,219,0.6)'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }));
  halo.renderOrder = 7; scene.add(halo);
  const R2 = rng(99), baseQ = Array.from({ length: N }, () => new THREE.Quaternion().setFromEuler(new THREE.Euler(R2() * 6.3, R2() * 6.3, R2() * 6.3)));

  // ---------------------------------------------------------------- the people: flat illustrated standees in two rows,
  // redrawn into a canvas every frame (see folk.js) and casting real shadows on the plinth through an alpha-tested depth pass
  const art = await loadArt('../bounce-machine/assets/bounce-mark.png');
  const contact = A.glowSprite('rgba(10,16,28,0.55)', 'rgba(10,16,28,0.25)');
  const crowd = [{ row: 0, z: 7.0 }, { row: 1, z: 10.6 }].map(r => {
    const cv = document.createElement('canvas'); cv.width = Math.round(CW * CPX); cv.height = Math.round(CH * CPX);
    const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(CW, CH), new THREE.MeshBasicMaterial({ map: tx, transparent: true, alphaTest: 0.02 }));
    mesh.position.set(0, GROUND - FOOT_PAD + CH / 2, r.z); mesh.castShadow = true;
    mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tx, alphaTest: 0.5 });
    scene.add(mesh);
    const people = CROWD.map((p, i) => ({ ...p, i })).filter(p => p.row === r.row).map(p => {
      const sh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: contact, transparent: true, depthWrite: false, opacity: 0.5 }));
      sh.rotation.x = -Math.PI / 2; sh.position.set(L.binCenter(p.bin) + p.x, GROUND + 0.04, r.z + 0.3); sh.scale.set(p.s.kid ? 6 : 8, 2.6, 1); scene.add(sh);
      return { ...p, wx: L.binCenter(p.bin) + p.x, shadow: sh };
    });
    return { ...r, cv, g: cv.getContext('2d'), tx, mesh, people, box: new THREE.Box3().setFromObject(mesh) };
  });
  G = { pegs, pegGlow, PEGS, balls, hero, halo, baseQ, sign, signFace, holeLight, ring, crowd, art };
}

// ------------------------------------------------------------------ data
const DATA = {};
async function loadData() {
  const [meta, bin, ev] = await Promise.all([fetch('data/sim.json').then(r => r.json()), fetch('data/sim.bin').then(r => r.arrayBuffer()), fetch('data/events.json').then(r => r.json())]);
  DATA.meta = meta; DATA.pos = new Float32Array(bin); DATA.ev = ev;
  const PEGS = L.pegs();
  DATA.pegHits = PEGS.map(() => []);
  for (const [t, kind, ball, i, , , speed] of ev) if (kind === 'peg') DATA.pegHits[i].push([t, Math.min(1, speed / 14) * (meta.kinds[ball] === 'flood' ? 0.55 : 1)]);
  // landings per bin, for the people
  DATA.binLand = [[], [], [], [], [], []];
  for (const [id, [t, b]] of Object.entries(meta.landings)) if (+id !== meta.ids.hero) DATA.binLand[b].push(t);
  for (const a of DATA.binLand) a.sort((x, y) => x - y);
}
// Balls are looked up on the content clock (see L.content): fractional frames interpolate between baked frames,
// which is what lets the simulation ease into and out of the bullet-time freeze.
const ballRaw = (id, f) => { const o = (Math.max(0, Math.min(f, DATA.meta.frames - 1)) * DATA.meta.balls + id) * 3; return [DATA.pos[o], DATA.pos[o + 1], DATA.pos[o + 2]]; };
function ballAt(id, fc) {
  const f0 = Math.floor(fc), a = fc - f0, p0 = ballRaw(id, f0);
  if (a < 1e-4) return p0;
  const p1 = ballRaw(id, f0 + 1);
  if (p0[0] !== p0[0] || p1[0] !== p1[0]) return a < 0.5 ? p0 : p1;
  let da = p1[2] - p0[2]; da -= Math.round(da / (2 * Math.PI)) * 2 * Math.PI;
  return [p0[0] + (p1[0] - p0[0]) * a, p0[1] + (p1[1] - p0[1]) * a, p0[2] + da * a];
}
const ballVel = (id, fc) => { const a = ballAt(id, fc - 1.5), b = ballAt(id, fc + 1.5); return a[0] === a[0] && b[0] === b[0] ? [(b[0] - a[0]) * L.FPS / 3, (b[1] - a[1]) * L.FPS / 3] : [0, 0]; };

// ------------------------------------------------------------------ camera
// Each shot says where it wants the camera: a point on the board (x, y), the frame width there (w), and an orbit
// around that point (yaw, pitch, roll in degrees). A critically damped spring follows it; hard cuts land on the beat.
// Impacts add a punch-in and a shake on top.
const CUTS = [L.beat(20), L.beat(24), L.beat(28), L.beat(32)];
const ease = (a, b, t) => { const x = clamp((t - a) / (b - a), 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const easeOut = (a, b, t) => 1 - Math.pow(1 - clamp((t - a) / (b - a), 0, 1), 3);
const mix = (A, B, k) => { const o = {}; for (const key of ['x', 'y', 'w', 'yaw', 'pitch', 'roll']) o[key] = lerp(A[key] ?? 0, B[key] ?? 0, k); return o; };
const heroShot = (hx, hy) => ({ x: clamp(hx * 0.9, -16, 16), y: hy - 1.5, w: 28, yaw: 10, pitch: 5 });   // keeps the hero off the frame edge
let FOLLOW = 1;                                                   // which of the ten the 11 s shot rides with
function wanted(t) {
  const tc = L.content(t), fc = tc * L.FPS, HERO = DATA.meta.ids.hero, OP = L.binCenter(L.OPEN_PLAY);
  if (t < 6.05) {                                                 // 1. crane down from the sky, then chase the first ball
    let [x, y] = ballAt(0, fc); if (x !== x) { x = DATA.meta.solo.x; y = L.SPAWN_Y; }
    const [vx, vy] = ballVel(0, fc);
    const sky = { x: -1, y: 92, w: 36, yaw: 0, pitch: -10 };
    const chase = { x: x + vx * 0.1, y: y - 0.6 + clamp(vy, -30, 10) * 0.06, w: 14, yaw: lerp(22, 15, smooth(2, 6, t)), pitch: 7, roll: clamp(-vx * 0.45, -6, 6) };
    return { ...mix(sky, chase, ease(0.1, 2.0, t)), om: lerp(9, 5, smooth(1.6, 2.4, t)) };
  }
  if (t < CUTS[0]) {                                              // 2. OPEN PLAY: land, punch in, stay with its people
    const k = smooth(6.5, CUTS[0], t);
    return { x: OP + 0.4, y: lerp(1.0, -3.0, k), w: lerp(24, 20.5, k), yaw: lerp(3, -7, k), pitch: lerp(4, 8, k), roll: 0, om: 8 };
  }
  if (t < CUTS[1]) {                                              // 3a. low and wide, looking up the board at the ten
    const k = smooth(CUTS[0], CUTS[1], t);
    return { x: 0, y: 37, w: lerp(46, 40, k), yaw: lerp(17, 11, k), pitch: -12, roll: 0, om: 3 };
  }
  if (t < CUTS[2]) {                                              // 3b. ride along with one of the ten
    const [x, y] = ballAt(FOLLOW, fc), [vx] = ballVel(FOLLOW, fc);
    return { x: x === x ? x : 0, y: y === y ? y - 0.5 : 30, w: 17, yaw: -24, pitch: 6, roll: clamp(-vx * 0.4, -5, 5), om: 4.5 };
  }
  if (t < CUTS[3]) {                                              // 3c. from high above the fascia, the flood pours in at us
    const k = smooth(CUTS[2], CUTS[3], t);
    return { x: 0, y: lerp(52, 47, k), w: lerp(46, 42, k), yaw: lerp(-4, 6, k), pitch: 34, roll: 0, om: 3 };
  }
  if (t < 17.3) {                                                 // 4. crane back to reveal the whole building filling up
    const k = easeOut(CUTS[3], 17.0, t);
    return { ...mix({ x: 0, y: 56, w: 30, yaw: -18, pitch: -6 }, { x: 0, y: 31, w: 72, yaw: 0, pitch: 4 }, k), om: 4 };
  }
  const [hx, hy] = (() => { const p = ballAt(HERO, fc); return p[0] === p[0] ? p : [-3, 72]; })();
  if (t < L.FREEZE.a) {                                           // 5. find the last ball and go with it
    const k = ease(17.3, 18.9, t);
    return { ...mix({ x: 0, y: 31, w: 72, yaw: 0, pitch: 4 }, heroShot(hx, hy), k), om: 3.2 };
  }
  if (t < L.FREEZE.d + 0.15) {                                    // 6. bullet time: everything hangs while we circle the sign
    const out = { x: -4.5, y: 32.6, w: 21, yaw: -48, pitch: 11 };
    const k1 = ease(L.FREEZE.a, 20.95, t), k2 = ease(21.25, L.FREEZE.d + 0.15, t);
    const into = mix(heroShot(hx, hy), { ...out, yaw: lerp(-46, -52, smooth(20.95, 21.25, t)) }, k1);
    return { ...mix(into, { x: 0, y: L.SIGN.cy + 2.0, w: 23.5, yaw: 0, pitch: 3 }, k2), om: 9 };
  }
  if (t < 22.75) return { x: 0, y: L.SIGN.cy + 2.0, w: 23.5, yaw: 0, pitch: 3, roll: 0, om: 7 };   // 7. the drop
  const k = ease(22.75, 26.2, t), k3 = smooth(25.5, 30, t);      // 8. swing back and down to everyone
  return { x: 0, y: lerp(L.SIGN.cy + 2.0, 12.5, k), w: lerp(23.5, 51, k) - 2.5 * k3, yaw: 15 * Math.sin(Math.PI * k) * (1 - 0.6 * k3), pitch: lerp(3, -3, k), roll: 0, om: 2.8 };
}
// short punch-in + shake on the big hits
const bump = d => d < 0 ? 0 : d < 0.045 ? d / 0.045 : Math.exp(-(d - 0.045) / 0.2);
function impact(t) {
  const solo = DATA.meta.landings['0'][0];
  const p = 0.075 * bump(t - L.video(solo)) + 0.03 * bump(t - L.T_KICK) + 0.11 * bump(t - L.T_DROP);
  const sh = 0.10 * bump(t - L.video(solo)) + 0.42 * bump(t - L.T_DROP);
  return { p, sx: sh * (Math.sin(t * 61) + 0.6 * Math.sin(t * 37 + 1.3)), sy: sh * (Math.sin(t * 53 + 2.1) + 0.6 * Math.sin(t * 29)), sr: sh * 2.2 * Math.sin(t * 47 + 0.7) };
}
let CAM = null;
function planCamera() {
  const n = L.DUR * L.FPS + 1, out = [], dt = 1 / L.FPS, cutF = new Set(CUTS.map(c => Math.ceil(c * L.FPS))), keys = ['x', 'y', 'w', 'yaw', 'pitch', 'roll'];
  { // the 11 s ride-along: the one of the ten that is highest on the board when the shot starts
    const fc = L.content(CUTS[1]) * L.FPS; let best = -1;
    for (let id = 1; id <= 10; id++) { const [, y] = ballAt(id, fc); if (y === y && y > best) { best = y; FOLLOW = id; } }
  }
  let s = null, v = {};
  for (let f = 0; f < n; f++) {
    const t = f / L.FPS, w = wanted(t);
    if (!s || cutF.has(f)) { s = {}; for (const k of keys) { s[k] = w[k] ?? 0; v[k] = 0; } }
    else for (let sub = 0; sub < 4; sub++) for (const k of keys) {
      const h = dt / 4, a = w.om * w.om * ((w[k] ?? 0) - s[k]) - 2 * w.om * v[k];
      v[k] += a * h; s[k] += v[k] * h;
    }
    const im = impact(t);
    out.push({ ...s, w: s.w * (1 - im.p), x: s.x + im.sx, y: s.y + im.sy, roll: s.roll + im.sr });
  }
  CAM = out;
}
const D2R = Math.PI / 180;
function placeCamera(c) {
  const dist = (c.w / ASPECT / 2) / Math.tan(FOV / 2 * D2R), yaw = c.yaw * D2R, pit = c.pitch * D2R;
  camera.position.set(c.x + dist * Math.sin(yaw) * Math.cos(pit), c.y + dist * Math.sin(pit), dist * Math.cos(yaw) * Math.cos(pit));
  camera.up.set(0, 1, 0); camera.lookAt(c.x, c.y, 0); camera.rotateZ(c.roll * D2R);
  camera.near = dist * 0.2; camera.far = dist * 5; camera.updateProjectionMatrix();
  // fit the sun's shadow to what we can see
  const half = c.w / ASPECT * 0.75 + 8;
  sun.target.position.set(c.x, c.y, 0); sun.position.copy(SUN_DIR).multiplyScalar(400).add(sun.target.position);
  Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 100, far: 800 });
  sun.shadow.camera.updateProjectionMatrix();
}

// ------------------------------------------------------------------ frame
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _qz = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _c = new THREE.Color();
const Z = new THREE.Vector3(0, 0, 1), ZERO = new THREE.Vector3(0, 0, 0);
// ------------------------------------------------------------------ the people
// each person has a celebration pair they alternate between; they watch the board, lean in as a ball comes down to
// their bin, celebrate when it lands, and everyone jumps on the beat after the drop
const MOVES = [['cheer', 'pump'], ['pump', 'cheer'], ['clap', 'cheer'], ['cheer', 'clap'], ['point', 'cheer']];
function crowdPose(p, t, tc) {
  const i = p.i, ph = i * 1.71, since = t - L.T_DROP, u = tc;   // idle motion runs on the content clock, so it freezes too
  const idle = {
    lean: 1.6 * Math.sin(u * 1.15 + ph), head: 3 * Math.sin(u * 0.8 + ph * 1.3), shift: 0.006 * Math.sin(u * 1.15 + ph),
    arms: { [-1]: { s: 9 + 3 * Math.sin(u * 1.3 + ph), e: -8 }, [1]: { s: 12 + 3 * Math.sin(u * 1.2 + ph + 1), e: -14 } }, face: { look: 1 },
  };
  let e = 0, ant = 0;
  for (const tl of DATA.binLand[p.bin]) {
    const d = tc - tl, tau = tl < 7 ? 2.2 : 0.8;           // the first ball's people stay up for the long OPEN PLAY hold
    if (d < -0.9) break;
    if (d < 0) ant = Math.max(ant, smooth(-0.9, -0.15, d));
    else if (d < 5) e += Math.exp(-d / tau);
  }
  e = Math.min(1, e);
  const [m1, m2] = MOVES[i % MOVES.length], flip = P => (p.s.hand === -1 ? mirrorPose(P) : P);
  let P = blend(idle, flip(POSE.ready), ant * (1 - e));
  if (e > 0) {
    const alt = 0.5 + 0.5 * Math.cos(Math.PI * ((t / L.BEAT + i * 0.37) % 2));
    const C = blend(flip(POSE[m1]), flip(POSE[m2]), alt * 0.6);
    P = blend(P, C, smooth(0, 0.85, e));
    P.jump = (P.jump || 0) * 0.4 + 0.075 * e * Math.abs(Math.sin(Math.PI * (t / L.BEAT) + i));
  }
  if (since >= 0) {
    const alt = 0.5 + 0.5 * Math.cos(Math.PI * ((since / L.BEAT + i * 0.13) % 2));
    const C = blend(flip(POSE[m1]), flip(POSE[m2]), alt);
    P = blend(P, C, smooth(0, 0.3, since));
    P.jump = 0.1 * Math.abs(Math.sin(Math.PI * since / L.BEAT + i * 0.2)) * smooth(0, 0.3, since);
  }
  return P;
}
const _frustum = new THREE.Frustum(), _pm = new THREE.Matrix4();
function drawCrowd(t, tc) {
  camera.updateMatrixWorld();
  _frustum.setFromProjectionMatrix(_pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const k = CPX / L.UNIT_M;                                   // canvas pixels per metre
  for (const row of G.crowd) {
    const poses = row.people.map(p => crowdPose(p, t, tc));
    row.people.forEach((p, j) => { const up = (poses[j].jump || 0); p.shadow.material.opacity = 0.5 * (1 - Math.min(0.6, up * 5)); p.shadow.scale.x = (p.s.kid ? 6 : 8) * (1 - up * 2); });
    if (!_frustum.intersectsBox(row.box)) continue;           // off screen: skip the redraw
    const { g, cv } = row;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height);
    row.people.forEach((p, j) => {
      g.setTransform(k, 0, 0, -k, (p.wx + CW / 2) * CPX, (CH - FOOT_PAD) * CPX);
      drawPerson(g, p.s, poses[j], G.art);
    });
    row.tx.needsUpdate = true;
  }
}
const SKYC = new THREE.Color('#11ACDB'), WHITE = new THREE.Color('#FFFFFF'), GOLDC = new THREE.Color('#D4B25A');
function update(f) {
  const t = f / L.FPS, tc = L.content(t), fc = tc * L.FPS, { meta } = DATA, HERO = meta.ids.hero;
  const c = CAM[Math.min(f, CAM.length - 1)];
  placeCamera(c);
  // balls
  for (let id = 0; id < HERO; id++) {
    const [x, y, a] = ballAt(id, fc);
    if (x !== x) { G.balls.setMatrixAt(id, _m.makeScale(0, 0, 0)); continue; }
    _qz.setFromAxisAngle(Z, a); _q.copy(_qz).multiply(G.baseQ[id]);
    G.balls.setMatrixAt(id, _m.compose(_p.set(x, y, 0), _q, _s));
  }
  G.balls.instanceMatrix.needsUpdate = true;
  const [hx, hy, ha] = ballAt(HERO, fc);
  G.hero.visible = hx === hx;
  if (G.hero.visible) { G.hero.position.set(hx, hy, 0); G.hero.quaternion.setFromAxisAngle(Z, ha).multiply(G.baseQ[HERO]); }
  // halo: helps you find the sky-blue ball in the wide shots
  const landed = t >= L.T_DROP;
  G.halo.visible = G.hero.visible;
  if (G.halo.visible) {
    const wide = smooth(18, 50, c.w), fadeIn = smooth(meta.spawnT[HERO] + 0.15, meta.spawnT[HERO] + 0.6, tc);
    G.halo.position.set(hx, hy, 0.7); G.halo.scale.setScalar(2.0 + 2.6 * wide);
    G.halo.material.opacity = landed ? 0 : (0.18 + 0.5 * wide) * fadeIn;
  }
  // peg glow: every hit lights its peg; after the drop the whole board pulses on the beat
  const PEGS = G.PEGS;
  for (let i = 0; i < PEGS.length; i++) {
    let g = 0;
    const hits = DATA.pegHits[i];
    for (let k = hits.length - 1; k >= 0; k--) { const d = tc - hits[k][0]; if (d < 0) continue; if (d > 1.2) break; g += hits[k][1] * Math.exp(-d / 0.2); }
    if (t >= L.T_DROP - 0.1) {
      const dist = Math.hypot(PEGS[i].x - L.HOLE.x, PEGS[i].y - L.HOLE.y);
      for (let n = 48; n < 66; n++) {
        const d = t - (L.beat(n) + dist / 45); if (d < 0 || d > 1) continue;
        g += (n === 48 ? 1.1 : n % 4 === 0 ? 0.5 : 0.28) * Math.exp(-d / 0.16);
      }
    }
    g = Math.min(1.6, g);
    _c.copy(SKYC).multiplyScalar(g * 0.9).lerp(WHITE, Math.min(0.5, g * 0.25)).multiplyScalar(g > 0.01 ? 1 : 0);
    G.pegGlow.setColorAt(i, _c);
    G.pegs.setColorAt(i, _c.copy(GOLDC).lerp(WHITE, Math.min(0.7, g * 0.6)));
  }
  G.pegGlow.instanceColor.needsUpdate = true; G.pegs.instanceColor.needsUpdate = true;
  // the sign lights up when the ball lands, then breathes with the beat
  const since = t - L.T_DROP;
  let glow = 0.06;
  if (since >= 0) {
    glow += 1.1 * Math.exp(-since / 0.45) + 0.3 * smooth(0, 0.6, since);
    const ph = ((t - L.T_DROP) / L.BEAT) % 1; glow += 0.12 * Math.exp(-ph / 0.18);
  }
  G.signFace.emissiveIntensity = glow;
  G.holeLight.intensity = since >= 0 ? 2.5 + 6 * Math.exp(-since / 0.35) : 0;
  G.hero.material.emissiveIntensity = since >= 0 ? 0.25 + 0.6 * Math.exp(-since / 0.4) : 0.08;
  G.ring.material.opacity = since >= 0 && since < 0.9 ? Math.pow(1 - since / 0.9, 1.5) : 0;
  G.ring.scale.setScalar(1.3 + 9 * (1 - Math.pow(1 - Math.min(1, since / 0.9), 3)));
  drawCrowd(t, tc);
  renderer.render(scene, camera);
  drawOverlay(t);
}

// ------------------------------------------------------------------ type on top (kept inside the IG safe zones)
const CAPTIONS = [
  [0.46, 5.95, 'Every ball takes its own path.'],
  [7.62, 13.2, 'So does every player.'],
  [L.beat(40), L.T_DROP - 0.2, 'Wherever you land…'],
  [L.T_DROP + 0.45, 99, '…you’ll find your people.'],
];
function caption(text, a, y = 318) {
  ov.save();
  ov.globalAlpha = a; ov.textAlign = 'center'; ov.textBaseline = 'middle';
  ov.font = '600 62px Jost';
  const yy = y + (1 - a) * 14, w = ov.measureText(text).width + 84, h = 100, x0 = WIDTH / 2 - w / 2;
  // frosted navy pill: the frame behind it, blurred and darkened, so the line reads over signage and pegs alike
  ov.save(); ov.beginPath(); ov.roundRect(x0, yy - h / 2, w, h, h / 2); ov.clip();
  ov.filter = 'blur(16px)'; ov.drawImage(glc, 0, 0); ov.filter = 'none';
  ov.fillStyle = 'rgba(11,23,40,0.58)'; ov.fillRect(x0, yy - h / 2, w, h);
  ov.restore();
  ov.strokeStyle = 'rgba(255,255,255,0.14)'; ov.lineWidth = 2; ov.beginPath(); ov.roundRect(x0 + 1, yy - h / 2 + 1, w - 2, h - 2, h / 2 - 1); ov.stroke();
  ov.shadowColor = 'rgba(5,12,24,0.6)'; ov.shadowBlur = 12; ov.shadowOffsetY = 2;
  ov.fillStyle = '#FFFFFF'; ov.fillText(text, WIDTH / 2, yy + 2);
  ov.restore();
}
function drawOverlay(t) {
  ov.clearRect(0, 0, WIDTH, HEIGHT);
  // bullet time: the frame cools and closes in while the clock stands still
  const still = 1 - (L.content(t + 0.01) - L.content(t - 0.01)) / 0.02;
  if (still > 0.01) {
    ov.save(); ov.globalAlpha = still * 0.85;
    ov.filter = 'saturate(0.45) contrast(1.06) brightness(0.97)'; ov.drawImage(glc, 0, 0); ov.filter = 'none';   // drained of colour
    ov.globalAlpha = still;
    const vg = ov.createRadialGradient(WIDTH / 2, HEIGHT * 0.5, HEIGHT * 0.22, WIDTH / 2, HEIGHT * 0.5, HEIGHT * 0.62);
    vg.addColorStop(0, 'rgba(10,40,70,0)'); vg.addColorStop(1, 'rgba(6,22,44,0.55)');
    ov.fillStyle = vg; ov.fillRect(0, 0, WIDTH, HEIGHT);
    ov.fillStyle = 'rgba(40,120,190,0.10)'; ov.fillRect(0, 0, WIDTH, HEIGHT);
    ov.restore();
  }
  // a soft scrim at the top so type reads over anything
  const sg = ov.createLinearGradient(0, 120, 0, 560); sg.addColorStop(0, 'rgba(8,16,30,0.42)'); sg.addColorStop(1, 'rgba(8,16,30,0)');
  ov.fillStyle = sg; ov.fillRect(0, 0, WIDTH, 560);
  for (const [a, b, text] of CAPTIONS) {
    if (t < a - 0.01 || t > b + 0.3) continue;
    caption(text, Math.min(smooth(a, a + 0.3, t), 1 - smooth(b, b + 0.3, t)));
  }
  // closing: the URL, tucked under the line
  const e = smooth(24.9, 25.4, t);
  if (e > 0) {
    ov.save(); ov.globalAlpha = e; ov.textBaseline = 'middle';
    const y = 412 + (1 - e) * 16, h = 92;
    ov.font = '600 46px Jost'; const w1 = ov.measureText('bouncepb.com').width;
    const w = w1 + 96, x0 = WIDTH / 2 - w / 2;
    ov.shadowColor = 'rgba(0,0,0,0.35)'; ov.shadowBlur = 26; ov.shadowOffsetY = 5;
    ov.fillStyle = '#0B1728'; ov.beginPath(); ov.roundRect(x0, y - h / 2, w, h, h / 2); ov.fill();
    ov.shadowColor = 'transparent'; ov.strokeStyle = '#C9A84C'; ov.lineWidth = 3; ov.beginPath(); ov.roundRect(x0 + 6, y - h / 2 + 6, w - 12, h - 12, h / 2 - 6); ov.stroke();
    ov.textAlign = 'center'; ov.fillStyle = '#FFFFFF'; ov.fillText('bouncepb.com', WIDTH / 2, y + 2);
    ov.restore();
  }
}

// ------------------------------------------------------------------ API for render.js
window.renderFrame = f => { update(f); return true; };
window.renderAt = t => window.renderFrame(Math.round(t * L.FPS));
window.ready = (async () => {
  await Promise.all(['700 40px Jost', '600 40px Jost', '500 40px Jost'].map(f => document.fonts.load(f)));
  await loadData();
  await build();
  planCamera();
  window.renderFrame(0);
  return { frames: DATA.meta.frames, balls: DATA.meta.balls, hero: DATA.meta.hero };
})();
