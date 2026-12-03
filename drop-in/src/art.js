// Canvas-drawn textures for "Drop In": the balls, the board, the BOUNCE sign, the program plaques.
import * as THREE from 'three';
import { canvas, tex, rng } from '../../bounce-machine/src/textures.js';
import * as L from './layout.mjs';

export const NAVY = '#0B1728', SKY = '#11ACDB', GOLD = '#C9A84C', OPTIC = '#D9E64A';

// A pickleball: 40 holes on a Fibonacci sphere, drawn into an equirectangular map.
export function ballTexture(base, hole, rim) {
  const W = 1024, H = 512, c = canvas(W, H), g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, W, H);
  const n = 40, ga = Math.PI * (3 - Math.sqrt(5)), a = 0.15;  // hole angular radius (rad)
  for (let i = 0; i < n; i++) {
    const y = 1 - (i + 0.5) / n * 2, lat = Math.asin(y), lon = (i * ga) % (2 * Math.PI);
    const cy = (0.5 - lat / Math.PI) * H, ry = a / Math.PI * H, rx = Math.min(W / 2, ry / Math.max(0.12, Math.cos(lat)));
    for (const dx of [-W, 0, W]) {
      const cx = lon / (2 * Math.PI) * W + dx;
      if (rim) { g.fillStyle = rim; g.beginPath(); g.ellipse(cx, cy, rx * 1.18, ry * 1.18, 0, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = hole; g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); g.fill();
    }
  }
  // faint seam
  g.strokeStyle = 'rgba(0,0,0,0.08)'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
  return tex(c);
}

// The board face: deep navy with a soft starfield, like the banner inside the club.
export function boardTexture() {
  const W = 1024, H = Math.round(1024 * L.TOP / (2 * L.HALF_W)), c = canvas(W, H), g = c.getContext('2d'), R = rng(21);
  const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#0F2038'); gr.addColorStop(0.55, '#0B1728'); gr.addColorStop(1, '#0A1424');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 1400; i++) {
    const x = R() * W, y = R() * H, r = R() < 0.92 ? 0.6 + R() * 0.9 : 1.4 + R() * 1.4;
    g.fillStyle = `rgba(${R() < 0.2 ? '201,168,76' : R() < 0.5 ? '17,172,219' : '255,255,255'},${0.12 + R() * 0.35})`;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < 26; i++) {                       // a few four-point sparkles
    const x = R() * W, y = R() * H, s = 4 + R() * 7;
    g.fillStyle = `rgba(255,255,255,${0.25 + R() * 0.25})`;
    g.beginPath(); g.moveTo(x, y - s); g.lineTo(x + s * 0.18, y); g.lineTo(x, y + s); g.lineTo(x - s * 0.18, y); g.fill();
    g.beginPath(); g.moveTo(x - s, y); g.lineTo(x, y + s * 0.18); g.lineTo(x + s, y); g.lineTo(x, y - s * 0.18); g.fill();
  }
  const t = tex(c); t.anisotropy = 8; return t;
}

// The sign face: navy plate, gold pinstripe, the real BOUNCE PICKLEBALL logo. Returns colour + glow maps
// laid out so that u = (x + w/2) / w, v = (y + h/2) / h in panel-local units (what ExtrudeGeometry's caps use).
export function signTextures(logo) {
  const PX = 100, W = Math.round(L.SIGN.w * PX), H = Math.round(L.SIGN.h * PX);
  const draw = (glowOnly) => {
    const c = canvas(W, H), g = c.getContext('2d');
    if (!glowOnly) {
      const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#12233D'); gr.addColorStop(1, '#0B1728');
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
      g.strokeStyle = GOLD; g.lineWidth = 7; g.strokeRect(26, 26, W - 52, H - 52);
      g.strokeStyle = 'rgba(201,168,76,0.45)'; g.lineWidth = 2; g.strokeRect(42, 42, W - 84, H - 84);
    } else { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); }
    const [x0, y0, x1, y1] = L.LOGO.bbox, k = L.LOGO_K * PX;
    const dx = (L.SIGN.logoX - (L.SIGN.cx - L.SIGN.w / 2)) * PX, dy = (L.SIGN.top - L.SIGN.logoTop) * PX;
    g.drawImage(logo, x0, y0, x1 - x0, y1 - y0, dx, dy, (x1 - x0) * k, (y1 - y0) * k);
    return c;
  };
  return { map: tex(draw(false)), glow: tex(draw(true)) };
}

export function plaque(text) {
  const c = canvas(800, 190), g = c.getContext('2d');
  g.fillStyle = NAVY; g.beginPath(); g.roundRect(0, 0, 800, 190, 26); g.fill();
  g.strokeStyle = GOLD; g.lineWidth = 6; g.beginPath(); g.roundRect(10, 10, 780, 170, 20); g.stroke();
  g.fillStyle = '#FFFFFF'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let size = 104; g.font = `700 ${size}px Jost`;
  while (g.measureText(text).width > 680) { size -= 4; g.font = `700 ${size}px Jost`; }
  g.fillText(text, 400, 100);
  return tex(c);
}

export function fasciaTexture() {
  const c = canvas(2048, 256), g = c.getContext('2d');
  g.fillStyle = '#2F6FB5'; g.fillRect(0, 0, 2048, 256);
  g.fillStyle = 'rgba(255,255,255,0.10)'; for (let x = 0; x < 2048; x += 64) g.fillRect(x, 0, 3, 256);
  g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, 2048, 10); g.fillRect(0, 246, 2048, 10);
  g.font = '700 116px Jost'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#FFFFFF';
  g.save(); g.translate(1024, 132); g.transform(1, 0, -0.16, 1, 0, 0); g.fillText('DROP IN', 0, 0); g.restore();
  return tex(c);
}

export function glowSprite(inner = 'rgba(255,255,255,1)', mid = 'rgba(17,172,219,0.55)') {
  const c = canvas(128, 128), g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, inner); gr.addColorStop(0.35, mid); gr.addColorStop(1, 'rgba(17,172,219,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function ringSprite() {
  const c = canvas(256, 256), g = c.getContext('2d');
  const gr = g.createRadialGradient(128, 128, 90, 128, 128, 128);
  gr.addColorStop(0, 'rgba(255,230,160,0)'); gr.addColorStop(0.55, 'rgba(255,224,150,1)'); gr.addColorStop(1, 'rgba(201,168,76,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
