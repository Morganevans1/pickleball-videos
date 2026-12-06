// Every sound is synthesised with the Web Audio API: no sound files. Effects are panned by where
// they happen on screen and skipped when far away; a small generative score plays underneath.

export type Sfx =
  | "click" | "select" | "selectSoldier" | "selectRider" | "selectWorker" | "selectBuilding" | "ack" | "error"
  | "swing" | "clash" | "shoot" | "arrowHit" | "launch" | "impact" | "death" | "collapse"
  | "chop" | "hammer" | "coins" | "deposit" | "felled" | "place" | "built" | "trained" | "research"
  | "alert" | "victory" | "defeat" | "tower";

export class Sound {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxGain!: GainNode;
  private musicGain!: GainNode;
  private noise!: AudioBuffer;
  private last = new Map<string, number>();
  sfxOn = true;
  musicOn = true;
  private musicTimer = 0;
  private nextNote = 0;
  private step = 0;
  private chord = 0;

  constructor() {
    try {
      this.sfxOn = localStorage.getItem("elderford.sfx") !== "0";
      this.musicOn = localStorage.getItem("elderford.music") !== "0";
    } catch { /* storage may be unavailable */ }
  }

  /** Browsers only allow sound after a click or key press. */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain(); this.master.gain.value = 0.7; this.master.connect(this.ctx.destination);
      this.sfxGain = this.ctx.createGain(); this.sfxGain.gain.value = this.sfxOn ? 0.9 : 0; this.sfxGain.connect(this.master);
      this.musicGain = this.ctx.createGain(); this.musicGain.gain.value = this.musicOn ? 0.32 : 0; this.musicGain.connect(this.master);
      const len = this.ctx.sampleRate * 2;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.nextNote = this.ctx.currentTime + 0.3;
      this.musicTimer = window.setInterval(() => this.schedule(), 120);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  setSfx(on: boolean) {
    this.sfxOn = on;
    if (this.ctx) this.sfxGain.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.05);
    try { localStorage.setItem("elderford.sfx", on ? "1" : "0"); } catch { /* ignore */ }
  }
  setMusic(on: boolean) {
    this.musicOn = on;
    if (this.ctx) this.musicGain.gain.setTargetAtTime(on ? 0.32 : 0, this.ctx.currentTime, 0.3);
    try { localStorage.setItem("elderford.music", on ? "1" : "0"); } catch { /* ignore */ }
  }

  // ---------- building blocks ----------

  private env(g: GainNode, t: number, a: number, peak: number, d: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  private tone(out: AudioNode, t: number, type: OscillatorType, f0: number, f1: number, a: number, peak: number, d: number) {
    const c = this.ctx!;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + a + d);
    this.env(g, t, a, peak, d);
    o.connect(g); g.connect(out);
    o.start(t); o.stop(t + a + d + 0.05);
  }

  private burst(out: AudioNode, t: number, filter: BiquadFilterType, freq: number, q: number, a: number, peak: number, d: number, sweepTo?: number) {
    const c = this.ctx!;
    const s = c.createBufferSource(); s.buffer = this.noise;
    s.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = c.createBiquadFilter(); f.type = filter; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + a + d);
    const g = c.createGain();
    this.env(g, t, a, peak, d);
    s.connect(f); f.connect(g); g.connect(out);
    s.start(t, Math.random() * 1.5); s.stop(t + a + d + 0.05);
  }

  /**
   * Play an effect. pan -1..1 (left/right of the screen), vol 0..1 (distance).
   * Repeats of the same sound within `gap` seconds are dropped so battles don't turn into noise.
   */
  play(name: Sfx, pan = 0, vol = 1, gap = 0.06) {
    if (!this.ctx || !this.sfxOn || vol <= 0.02) return;
    const c = this.ctx, now = c.currentTime;
    const last = this.last.get(name) ?? -1;
    if (now - last < gap) return;
    this.last.set(name, now);
    const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan * 0.8));
    const g = c.createGain(); g.gain.value = vol;
    p.connect(g); g.connect(this.sfxGain);
    const t = now + 0.005, R = Math.random;
    switch (name) {
      case "click": this.tone(p, t, "square", 1500, 1200, 0.002, 0.08, 0.03); break;
      case "select": this.tone(p, t, "triangle", 660, 660, 0.004, 0.18, 0.08); this.tone(p, t + 0.07, "triangle", 880, 880, 0.004, 0.16, 0.1); break;
      case "selectWorker": this.tone(p, t, "sine", 520, 300, 0.003, 0.3, 0.07); this.burst(p, t, "bandpass", 1800, 4, 0.002, 0.15, 0.04); break;
      case "selectSoldier": this.tone(p, t, "triangle", 2400, 2200, 0.002, 0.12, 0.25); this.tone(p, t, "triangle", 3100, 3000, 0.002, 0.07, 0.18); this.burst(p, t, "highpass", 4000, 1, 0.002, 0.08, 0.05); break;
      case "selectRider": this.burst(p, t, "lowpass", 500, 1, 0.005, 0.35, 0.06); this.burst(p, t + 0.12, "lowpass", 500, 1, 0.005, 0.3, 0.06); break;
      case "selectBuilding": this.tone(p, t, "triangle", 330, 330, 0.005, 0.18, 0.18); this.tone(p, t, "triangle", 495, 495, 0.005, 0.1, 0.18); break;
      case "ack": this.tone(p, t, "triangle", 740, 980, 0.003, 0.14, 0.07); break;
      case "error": this.tone(p, t, "sawtooth", 180, 160, 0.005, 0.12, 0.16); this.tone(p, t + 0.12, "sawtooth", 150, 140, 0.005, 0.12, 0.2); break;
      case "swing": this.burst(p, t, "bandpass", 1400, 1.5, 0.03, 0.18, 0.1, 3500); break;
      case "clash":
        this.burst(p, t, "highpass", 3000, 1, 0.001, 0.35, 0.06);
        this.tone(p, t, "triangle", 2600 + R() * 600, 2400, 0.001, 0.16, 0.3);
        this.tone(p, t, "sine", 3900 + R() * 500, 3800, 0.001, 0.08, 0.22);
        break;
      case "shoot": this.tone(p, t, "triangle", 190, 120, 0.001, 0.35, 0.12); this.burst(p, t + 0.01, "bandpass", 2500, 2, 0.01, 0.12, 0.12, 900); break;
      case "tower": this.tone(p, t, "triangle", 220, 140, 0.001, 0.28, 0.12); this.burst(p, t + 0.01, "bandpass", 2500, 2, 0.01, 0.1, 0.1, 900); break;
      case "arrowHit": this.burst(p, t, "bandpass", 1200, 3, 0.001, 0.25, 0.05); break;
      case "launch": this.tone(p, t, "sine", 90, 50, 0.005, 0.6, 0.25); this.burst(p, t, "lowpass", 800, 1, 0.01, 0.25, 0.3, 300); this.tone(p, t + 0.05, "sawtooth", 140, 90, 0.02, 0.05, 0.3); break;
      case "impact": this.tone(p, t, "sine", 70, 35, 0.002, 0.8, 0.35); this.burst(p, t, "lowpass", 1200, 0.7, 0.002, 0.6, 0.45, 200); break;
      case "death": this.tone(p, t, "sine", 210, 70, 0.01, 0.3, 0.3); this.burst(p, t, "lowpass", 600, 1, 0.01, 0.2, 0.2); break;
      case "collapse":
        this.burst(p, t, "lowpass", 900, 0.7, 0.02, 0.9, 1.8, 120);
        this.tone(p, t, "sine", 60, 28, 0.02, 0.7, 1.2);
        for (let k = 0; k < 6; k++) this.burst(p, t + 0.1 + R() * 0.8, "bandpass", 700 + R() * 900, 3, 0.002, 0.25, 0.08);
        break;
      case "chop": this.tone(p, t, "sine", 620 + R() * 80, 260, 0.001, 0.45, 0.08); this.burst(p, t, "bandpass", 1600, 3, 0.001, 0.2, 0.04); break;
      case "hammer": this.tone(p, t, "triangle", 1100 + R() * 200, 900, 0.001, 0.22, 0.09); this.burst(p, t, "highpass", 2500, 1, 0.001, 0.12, 0.03); break;
      case "coins": for (let k = 0; k < 3; k++) this.tone(p, t + k * 0.06 + R() * 0.02, "triangle", 2200 + R() * 1200, 2100, 0.001, 0.1, 0.12); break;
      case "deposit": this.tone(p, t, "triangle", 1700, 1600, 0.001, 0.1, 0.1); this.tone(p, t + 0.05, "triangle", 2300, 2200, 0.001, 0.08, 0.12); break;
      case "felled": this.burst(p, t, "lowpass", 1500, 1, 0.05, 0.4, 0.6, 300); this.tone(p, t + 0.45, "sine", 120, 60, 0.005, 0.5, 0.25); break;
      case "place": this.burst(p, t, "lowpass", 700, 1, 0.01, 0.3, 0.25); this.tone(p, t, "sine", 160, 90, 0.005, 0.3, 0.2); break;
      case "built": [392, 494, 587, 784].forEach((f, k) => this.tone(p, t + k * 0.11, "triangle", f, f, 0.01, 0.2, 0.35)); break;
      case "trained": this.tone(p, t, "sawtooth", 294, 294, 0.03, 0.08, 0.25); this.tone(p, t + 0.18, "sawtooth", 440, 440, 0.03, 0.09, 0.4); break;
      case "research": [659, 784, 988, 1319].forEach((f, k) => this.tone(p, t + k * 0.08, "sine", f, f, 0.005, 0.15, 0.5)); break;
      case "alert": this.tone(p, t, "sawtooth", 196, 196, 0.05, 0.12, 0.35); this.tone(p, t + 0.35, "sawtooth", 175, 175, 0.05, 0.12, 0.5); break;
      case "victory": [392, 523, 659, 784, 1047].forEach((f, k) => { this.tone(p, t + k * 0.18, "triangle", f, f, 0.02, 0.22, 0.9); this.tone(p, t + k * 0.18, "sawtooth", f / 2, f / 2, 0.05, 0.05, 0.9); }); break;
      case "defeat": [392, 349, 311, 262].forEach((f, k) => { this.tone(p, t + k * 0.32, "triangle", f, f * 0.98, 0.03, 0.2, 1); this.tone(p, t + k * 0.32, "sawtooth", f / 2, f / 2, 0.05, 0.05, 1); }); break;
    }
  }

  // ---------- music: a slow modal tune over a drone, generated as it plays ----------

  private schedule() {
    const c = this.ctx;
    if (!c || !this.musicOn) return;
    const beat = 60 / 76 / 2; // eighth notes at 76 bpm
    // D dorian; chords move between i, VII, IV and v
    const roots = [50, 48, 55, 45];
    const scale = [0, 2, 3, 5, 7, 9, 10, 12, 14, 15, 17];
    while (this.nextNote < c.currentTime + 0.5) {
      const t = this.nextNote, s = this.step % 32;
      if (s === 0) this.chord = (this.chord + 1 + (Math.random() < 0.3 ? 1 : 0)) % roots.length;
      const root = roots[this.chord];
      if (s % 16 === 0) this.drone(t, root - 12, beat * 16);
      // a lute: plucked notes walking around the chord, with rests
      const pattern = [0, -1, 2, 4, -1, 3, 2, -1, 4, 5, -1, 4, 2, -1, 1, -1];
      const deg = pattern[s % 16];
      if (deg >= 0 && Math.random() < 0.85) {
        const off = scale[(deg + (this.chord === 2 ? 0 : this.chord)) % scale.length];
        this.pluck(t, root + 12 + off - (root - 50), s % 8 === 0 ? 0.14 : 0.09);
      }
      // a frame drum on the main beats
      if (s % 8 === 0 || (s % 8 === 6 && Math.random() < 0.5)) this.drum(t, s % 8 === 0 ? 0.22 : 0.1);
      this.nextNote += beat;
      this.step++;
    }
  }

  private mtof(m: number) { return 440 * Math.pow(2, (m - 69) / 12); }

  private pluck(t: number, midi: number, peak: number) {
    const c = this.ctx!;
    const f = this.mtof(midi);
    const o = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain(), lp = c.createBiquadFilter();
    o.type = "triangle"; o.frequency.value = f;
    o2.type = "sawtooth"; o2.frequency.value = f * 1.003;
    lp.type = "lowpass"; lp.frequency.setValueAtTime(f * 6, t); lp.frequency.exponentialRampToValueAtTime(f * 1.2, t + 0.5);
    const g2 = c.createGain(); g2.gain.value = 0.3;
    this.env(g, t, 0.004, peak, 0.9);
    o.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(g); g.connect(this.musicGain);
    o.start(t); o2.start(t); o.stop(t + 1); o2.stop(t + 1);
  }

  private drone(t: number, midi: number, len: number) {
    const c = this.ctx!;
    for (const [m, det] of [[midi, -4], [midi + 7, 3]]) {
      const o = c.createOscillator(), g = c.createGain(), lp = c.createBiquadFilter();
      o.type = "sawtooth"; o.frequency.value = this.mtof(m); o.detune.value = det;
      lp.type = "lowpass"; lp.frequency.value = 380;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.06, t + 1.2);
      g.gain.setValueAtTime(0.06, t + len - 1);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.6);
      o.connect(lp); lp.connect(g); g.connect(this.musicGain);
      o.start(t); o.stop(t + len + 0.7);
    }
  }

  private drum(t: number, peak: number) {
    const c = this.ctx!;
    const o = c.createOscillator(), g = c.createGain();
    o.type = "sine"; o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(55, t + 0.2);
    this.env(g, t, 0.003, peak, 0.25);
    o.connect(g); g.connect(this.musicGain);
    o.start(t); o.stop(t + 0.3);
  }

  dispose() { window.clearInterval(this.musicTimer); }
}
