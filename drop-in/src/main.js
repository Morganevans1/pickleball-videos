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
const ballAt = (id, f) => { const o = (Math.min(f, DATA.meta.frames - 1) * DATA.meta.balls + id) * 3; return [DATA.pos[o], DATA.pos[o + 1], DATA.pos[o + 2]]; };

// ------------------------------------------------------------------ camera: a target per shot, then a spring
// x, y: point on the board plane at frame centre; w: frame width there (units)
function wanted(f) {
  const t = f / L.FPS, HERO = DATA.meta.ids.hero;
  if (t < L.T_KICK) {                                         // 1. follow the lone ball down
    let [x, y] = ballAt(0, f); if (x !== x) { [x] = ballAt(0, 10); y = 74; }
    const k0 = smooth(0.25, 1.7, t);
    const a = { x: lerp(-1, clamp(x, -18, 18), k0), y: Math.min(y - 1.0, lerp(64, 66, k0)), w: lerp(30, 13, k0) };
    const b = { x: L.binCenter(L.OPEN_PLAY) + 0.4, y: -1.5, w: 25 }, k = smooth(5.7, 6.9, t);
    return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), w: lerp(a.w, b.w, k), om: 6 };
  }
  if (t < L.beat(30)) {                                       // 2. the ten
    let sy = 0, n = 0;
    for (let id = 1; id <= 10; id++) { const [x, y] = ballAt(id, f); if (x === x && y > L.BIN_TOP) { sy += y; n++; } }
    const cy = n ? sy / n : 20, k = smooth(L.T_KICK, L.beat(30), t);
    return { x: 0, y: clamp(cy - 1, 18, 50), w: lerp(38, 50, k), om: 2.4 };
  }
  if (t < L.beat(40)) {                                       // 3. the flood, whole building
    const k = smooth(17.0, L.beat(40), t);
    return { x: lerp(0, -4, k), y: lerp(28, 34, k), w: lerp(68, 62, k), om: 1.9 };
  }
  if (t < L.T_DROP) {                                         // 4. the last ball
    let [hx, hy] = ballAt(HERO, f); if (hx !== hx) { hx = -10; hy = 70; }
    const k = smooth(L.beat(40), 21.4, t), k2 = smooth(20.6, 21.8, t);
    return { x: lerp(lerp(-4, hx, 0.7), 0, k2), y: lerp(lerp(34, hy - 2, 0.7 * k + 0.3), L.SIGN.cy + 2.4, k2), w: lerp(62, 23.5, k), om: 3.4 };
  }
  const k = smooth(22.75, 25.2, t), k3 = smooth(25.2, 30, t);   // 5. pull back to everyone
  return { x: 0, y: lerp(L.SIGN.cy + 2.4, 12.5, k), w: lerp(23.5, 51, k) - 3 * k3, om: 2.6 };
}
let CAM = null;
function planCamera() {
  const n = DATA.meta.frames, out = [], cut = Math.ceil(L.T_KICK * L.FPS), dt = 1 / L.FPS;
  let s = null, v = { x: 0, y: 0, w: 0 };
  for (let f = 0; f < n; f++) {
    const w = wanted(f);
    if (!s || f === cut) { s = { x: w.x, y: w.y, w: w.w }; v = { x: 0, y: 0, w: 0 }; }
    else for (let sub = 0; sub < 4; sub++) for (const k of ['x', 'y', 'w']) {   // critically damped spring
      const h = dt / 4, a = w.om * w.om * (w[k] - s[k]) - 2 * w.om * v[k];
      v[k] += a * h; s[k] += v[k] * h;
    }
    out.push({ ...s });
  }
  CAM = out;
}
function placeCamera(c) {
  const dist = (c.w / ASPECT / 2) / Math.tan(FOV / 2 * Math.PI / 180);
  camera.position.set(c.x, c.y + dist * 0.07, dist);
  camera.lookAt(c.x, c.y, 0);
  camera.near = dist * 0.3; camera.far = dist * 4; camera.updateProjectionMatrix();
  // fit the sun's shadow to what we can see
  const half = c.w / ASPECT * 0.62 + 6;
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
function crowdPose(p, t) {
  const i = p.i, ph = i * 1.71, since = t - L.T_DROP;
  const idle = {
    lean: 1.6 * Math.sin(t * 1.15 + ph), head: 3 * Math.sin(t * 0.8 + ph * 1.3), shift: 0.006 * Math.sin(t * 1.15 + ph),
    arms: { [-1]: { s: 9 + 3 * Math.sin(t * 1.3 + ph), e: -8 }, [1]: { s: 12 + 3 * Math.sin(t * 1.2 + ph + 1), e: -14 } }, face: { look: 1 },
  };
  let e = 0, ant = 0;
  for (const tl of DATA.binLand[p.bin]) {
    const d = t - tl, tau = tl < 7 ? 2.2 : 0.8;            // the first ball's people stay up for the long OPEN PLAY hold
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
function drawCrowd(t) {
  camera.updateMatrixWorld();
  _frustum.setFromProjectionMatrix(_pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const k = CPX / L.UNIT_M;                                   // canvas pixels per metre
  for (const row of G.crowd) {
    const poses = row.people.map(p => crowdPose(p, t));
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
  const t = f / L.FPS, { meta } = DATA, HERO = meta.ids.hero;
  const c = CAM[Math.min(f, CAM.length - 1)];
  placeCamera(c);
  // balls
  for (let id = 0; id < HERO; id++) {
    const [x, y, a] = ballAt(id, f);
    if (x !== x) { G.balls.setMatrixAt(id, _m.makeScale(0, 0, 0)); continue; }
    _qz.setFromAxisAngle(Z, a); _q.copy(_qz).multiply(G.baseQ[id]);
    G.balls.setMatrixAt(id, _m.compose(_p.set(x, y, 0), _q, _s));
  }
  G.balls.instanceMatrix.needsUpdate = true;
  const [hx, hy, ha] = ballAt(HERO, f);
  G.hero.visible = hx === hx;
  if (G.hero.visible) { G.hero.position.set(hx, hy, 0); G.hero.quaternion.setFromAxisAngle(Z, ha).multiply(G.baseQ[HERO]); }
  // halo: helps you find the sky-blue ball in the wide shots
  const landed = t >= L.T_DROP;
  G.halo.visible = G.hero.visible;
  if (G.halo.visible) {
    const wide = smooth(18, 50, c.w), fadeIn = smooth(meta.spawnT[HERO] + 0.15, meta.spawnT[HERO] + 0.6, t);
    G.halo.position.set(hx, hy, 0.7); G.halo.scale.setScalar(2.0 + 2.6 * wide);
    G.halo.material.opacity = landed ? 0 : (0.18 + 0.5 * wide) * fadeIn;
  }
  // peg glow: every hit lights its peg; after the drop the whole board pulses on the beat
  const PEGS = G.PEGS;
  for (let i = 0; i < PEGS.length; i++) {
    let g = 0;
    const hits = DATA.pegHits[i];
    for (let k = hits.length - 1; k >= 0; k--) { const d = t - hits[k][0]; if (d < 0) continue; if (d > 1.2) break; g += hits[k][1] * Math.exp(-d / 0.2); }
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
  drawCrowd(t);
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
