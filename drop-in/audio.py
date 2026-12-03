#!/usr/bin/env python3
"""Soundtrack for "Drop In" (:30): the Cat Walk cut plus a sound for every contact in the physics bake.

    python3 audio.py <cat-walk.mp3> <out.wav>

Music: "Cat Walk" by Arulo (Mixkit Stock Music Free License), 7.185 s into the track for 30 s, so its beat
grid (130 BPM, E minor) lines up with the bake: the kick enters at beat 16 and the lift lands on beat 48,
the moment the hero ball drops into the B.

Contacts come from data/events.json ([t, kind, ball, index, x, y, speed] for every collision Rapier reported):
  the first ball   pitched marimba, one note per peg row (higher on the board = higher note), E minor
  the ten          the same, quieter
  the flood        a density-limited rattle of pocks over a soft bed
  the hero         glassy bells, then the drop: sub hit, shimmer chord, the crowd
Event times are on the bake's content clock, which stands still for the bullet-time freeze (20.05-21.6 s);
they are mapped to video time here, and the freeze gets its own sounds (time-stop sweep, held glass chord,
muffled record, suck-back into the resume).
Synth building blocks are shared with ../find-your-bounce. Output: 48 kHz stereo float WAV, unnormalised
(build.sh sets the loudness).
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import fftconvolve

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'find-your-bounce'))
import audio as A  # noqa: E402  (pock, bounce, clap, whoosh, filters, reverb IR …)

SR, DUR = A.SR, 30.0
A.N = N = int(SR * DUR)
tt, filt, declick = A.tt, A.filt, A.declick
L = json.loads(subprocess.check_output(['node', '--input-type=module', '-e',
    "import * as L from './src/layout.mjs'; process.stdout.write(JSON.stringify("
    "{ROW0: L.ROW0, ROW_DY: L.ROW_DY, NROWS: L.NROWS, HALF_W: L.HALF_W, T_DROP: L.T_DROP, BEAT: L.BEAT, T_KICK: L.T_KICK,"
    " FREEZE: L.FREEZE, LAG: L.LAG}))"], cwd=HERE))
META = json.load(open(HERE / 'data' / 'sim.json'))
EV = json.load(open(HERE / 'data' / 'events.json'))
IDS = META['ids']
HERO, SOLO = IDS['hero'], IDS['solo']
TEN = range(IDS['ten'][0], IDS['ten'][1] + 1)
DETUNE = 2 ** (-5 / 1200)        # the record sits about 5 cents flat of A440
mtof = lambda m: A.mtof(m) * DETUNE

# Bullet time (see content() in src/layout.mjs): the bake and its events run on the content clock, which eases to a
# stop at FREEZE.a, holds, and eases back at FREEZE.d. Music and picture run on video time, so every event is mapped.
FR = L['FREEZE']


def content(t):
    t = np.asarray(t, float)
    a, b, c, d = FR['a'], FR['b'], FR['c'], FR['d']
    X1, X2 = np.clip((t - a) / (b - a), 0, 1), np.clip((t - c) / (d - c), 0, 1)
    hold = a + (b - a) / 2
    return np.select([t <= a, t < b, t <= c, t < d],
                     [t, a + (b - a) * (X1 - X1 ** 3 + X1 ** 4 / 2), hold, hold + (d - c) * (X2 ** 3 - X2 ** 4 / 2)],
                     t - L['LAG'])


_TV = np.linspace(0, DUR + 3, 330001)
_TC = content(_TV)
video = lambda u: float(np.interp(u, _TC, _TV))                       # content time -> video time
speed = lambda t: float((content(t + 0.004) - content(t - 0.004)) / 0.008)   # 1 = normal, 0 = frozen


def modes(parts, d, click=0.0, seed=0):
    r = np.random.default_rng(seed)
    t = tt(d)
    s = sum(a * np.sin(2 * np.pi * f * t + r.random() * 6.28) * np.exp(-t / tau) for f, a, tau in parts)
    if click:
        s += click * filt(r.standard_normal(len(t)), 'highpass', 2500) * np.exp(-t / 0.002)
    return declick(s / np.abs(s).max())


def marimba(midi, seed):
    f = mtof(midi)
    s = modes([(f, 1.0, 0.42), (f * 4, 0.28, 0.07), (f * 9.9, 0.06, 0.02)], 0.8, 0.25, seed)
    p = A.pock(seed, 0.5, real=False)
    s[:len(p)] += 0.25 * p
    return s / np.abs(s).max()


def bell(midi, seed, d=1.8):
    f = mtof(midi)
    s = modes([(f, 1.0, 0.9), (f * 2.0, 0.45, 0.5), (f * 3.01, 0.22, 0.3), (f * 4.16, 0.16, 0.18), (f * 5.43, 0.08, 0.1)], d, 0.15, seed)
    return s


def cheer(seed, d=2.6, voices=14):
    r = np.random.default_rng(seed)
    t = tt(d)
    out = np.zeros(len(t))
    for v in range(voices):              # formant-ish noise voices + a few "woo" glides
        lo = 350 + r.random() * 500
        voice = filt(r.standard_normal(len(t)), 'bandpass', [lo, lo * (2.2 + r.random())])
        st = r.random() * 0.25
        env = np.clip((t - st) / 0.12, 0, 1) * np.exp(-np.clip(t - st - 0.5, 0, None) / (0.6 + r.random() * 0.6))
        out += voice * env * (0.5 + r.random())
        if v % 3 == 0:
            f0 = 280 + r.random() * 200
            f = f0 * (1 + 0.6 * np.clip((t - st) / 0.35, 0, 1)) * (1 + 0.02 * np.sin(2 * np.pi * 5.5 * t))
            out += 0.35 * filt(np.sin(2 * np.pi * np.cumsum(f) / SR), 'lowpass', 1800) * env
    for k in range(int(voices * 0.7)):  # scattered claps
        c = A.clap(int(r.integers(1e6)))
        i0 = int((0.15 + r.random() * (d - 0.8)) * SR)
        n = min(len(c), len(out) - i0)
        out[i0:i0 + n] += 0.5 * c[:n] * (1 - i0 / len(out))
    return declick(out / np.abs(out).max())


def glass(d):
    """A held, glassy E chord with a slow shimmer: the sound of time standing still."""
    t = tt(d)
    x = np.zeros_like(t)
    for k, (m, g) in enumerate([(83, 0.5), (88, 1.0), (95, 0.55), (100, 0.3)]):
        f = mtof(m)
        x += g * np.sin(2 * np.pi * f * t + 0.6 * np.sin(2 * np.pi * (4.1 + k) * t)) * (1 + 0.25 * np.sin(2 * np.pi * (2.3 + 0.7 * k) * t))
    env = np.clip(t / 0.22, 0, 1) ** 2 * np.clip((d - t) / 0.45, 0, 1) ** 1.5
    x *= env
    return x / (np.abs(x).max() + 1e-9)


def sub_hit():
    t = tt(1.4)
    f = 34 + 60 * np.exp(-t / 0.07)
    s = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.45)
    return declick(np.tanh(1.4 * s) / np.tanh(1.4))


def music(path):
    raw = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', '7.185', '-t', str(DUR), '-i', str(path),
                                   '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-'])
    x = np.frombuffer(raw, np.float32).reshape(-1, 2).T.astype(np.float64)
    out = np.zeros((2, N))
    out[:, :min(N, x.shape[1])] = x[:, :N]
    return out


# E minor, chord tones + the 9th: E F# G B. Peg rows (0 = bottom) map onto three octaves from E4.
SCALE = [0, 2, 3, 7]
NOTES = [64 + 12 * (k // 4) + SCALE[k % 4] for k in range(12)]


def row_of(y):
    return int(np.clip(round((y - 0.8 - L['ROW0']) / L['ROW_DY']), 0, L['NROWS'] - 1))


def note_for(y):
    return NOTES[int(round(row_of(y) * (len(NOTES) - 1) / (L['NROWS'] - 1)))]


def vel(speed, ref=25.0):
    return float(np.clip(speed / ref, 0.12, 1.0) ** 0.8)


def pan(x):
    return float(np.clip(x / L['HALF_W'], -1, 1)) * 0.75


def main():
    mus_path, out_path = sys.argv[1], sys.argv[2]
    T_DROP = L['T_DROP']
    fx, bed = A.Bus(), A.Bus()          # fx goes to the reverb, bed stays dry-ish
    rng = np.random.default_rng(5)

    # pre-built voices (cached so the flood stays fast)
    mar = {}
    def M(m, s):
        k = (m, s % 6)
        if k not in mar:
            mar[k] = marimba(m, 100 + 7 * m + s % 6)
        return mar[k]
    pocks = [A.pock(300 + i, 0.7 + 0.05 * i) for i in range(10)]
    clacks = [filt(A.pock(400 + i, 0.5, real=False), 'lowpass', 3800) for i in range(8)]
    thuds = [A.bounce(500 + i) for i in range(6)]

    flood_slots = {}
    for tc_, kind, b, idx, x, y, sp in EV:
        t = video(tc_)
        if t >= DUR:
            continue
        p = pan(x)
        sp *= 0.35 + 0.65 * speed(t)       # contacts in slow motion land softer
        if b == HERO:
            if kind == 'peg':
                fx.add(bell(note_for(y) + 12, int(t * 1000)), t, p, 0.42 * vel(sp))
                fx.add(pocks[int(t * 997) % 10], t, p, 0.18 * vel(sp))
            elif kind == 'cup' and t < T_DROP - 0.02:
                fx.add(clacks[int(t * 991) % 8], t, p, 0.12 * vel(sp, 12))
            continue
        if b == SOLO or b in TEN:
            g = 1.0 if b == SOLO else 0.42
            if kind == 'peg':
                fx.add(M(note_for(y), int(t * 1000)), t, p, 0.30 * g * vel(sp))
                fx.add(pocks[int(t * 997) % 10], t, p, 0.10 * g * vel(sp))
            elif kind in ('floor', 'div', 'wall'):
                fx.add(thuds[int(t * 991) % 6], t, p, (0.40 if kind == 'floor' else 0.22) * g * vel(sp))
            elif kind == 'ball' and sp > 3:
                fx.add(clacks[int(t * 991) % 8], t, p, 0.12 * g * vel(sp))
            continue
        # the flood: keep the two hardest contacts in every 12 ms slot so 30k events stay a rattle, not a roar
        if kind == 'ball' and sp < 4:
            continue
        flood_slots.setdefault(int(t / 0.012), []).append((sp, t, kind, x, y))
    dens = np.zeros(int(DUR / 0.012) + 1)
    for k, lst in flood_slots.items():
        dens[k] = len(lst)
        lst.sort(reverse=True)
        for sp, t, kind, x, y in lst[:2]:
            g = vel(sp) / np.sqrt(1 + len(lst) / 6)
            if kind == 'peg':
                fx.add(pocks[int(t * 997) % 10], t, pan(x), 0.075 * g)
            elif kind == 'floor':
                fx.add(thuds[int(t * 991) % 6], t, pan(x), 0.08 * g)
            else:
                fx.add(clacks[int(t * 991) % 8], t, pan(x), 0.06 * g)
    # a soft hiss under the flood, following how many contacts there are
    env = np.convolve(dens, np.hanning(41) / np.hanning(41).sum(), 'same')
    env = np.interp(np.arange(N) / SR, np.arange(len(env)) * 0.012, env / (env.max() + 1e-9))
    hiss = filt(rng.standard_normal((2, N)), 'bandpass', [1800, 9000]) * env
    bed.add(hiss, 0, gain=0.05)

    # the first ball lands in OPEN PLAY during the music's two-beat breath; its people cheer
    t_solo = video(META['landings'][str(SOLO)][0])
    fx.add(A.settle_note(64 + 12, 77) * 1.0, t_solo, 0.0, 0.22)
    bed.add(cheer(21, 1.8, 8), t_solo + 0.08, 0.0, 0.10)
    # each of the ten gets a little reaction from its bin
    for b in TEN:
        tl, bin_ = META['landings'][str(b)]
        tl = video(tl)
        bed.add(cheer(40 + b, 1.2, 5), tl + 0.06, (bin_ - 2.5) / 3.5, 0.045)

    # bullet time: a falling sweep as the clock stops, a glassy held chord while everything hangs, a rising
    # suck-back as it starts again (the music is muffled meanwhile, below)
    a, d = FR['a'], FR['d']
    fx.add(A.whoosh(0.6, 7000, 260, 71, 0.12), a - 0.06, 0.0, 0.15)
    bed.add(sub_hit() * 0.5, a, 0.0, 0.22)
    gl = glass(d - a + 0.5)
    bed.add(gl, a + 0.02, 0.0, 0.07)
    fx.add(A.whoosh(0.5, 300, 7000, 73, 0.92), d - 0.46, 0.0, 0.13)

    # the drop: riser into it, then a sub hit, a shimmer chord, and the whole crowd
    fx.add(A.whoosh(1.5, 300, 7000, 9, 0.97), T_DROP - 1.46, 0.0, 0.16)
    bed.add(sub_hit(), T_DROP, 0.0, 0.55)
    for k, m in enumerate([76, 83, 88, 90, 91, 95]):           # E5 B5 E6 F#6 G6 B6
        fx.add(bell(m, 900 + k, 3.2), T_DROP + 0.004 * k, (k - 2.5) / 4, 0.16)
    fx.add(bell(88, 950, 2.4), T_DROP, -0.3, 0.12)
    bed.add(cheer(61, 4.2, 22), T_DROP + 0.18, -0.25, 0.28)
    bed.add(cheer(62, 4.0, 18), T_DROP + 0.30, 0.25, 0.24)
    bed.add(cheer(63, 3.4, 12), T_DROP + 3.1, 0.0, 0.11)

    # space: a short room on the contacts
    ir = A.make_ir(1.3)
    wet = np.vstack([fftconvolve(fx.x[c], ir[c])[:N] for c in range(2)])
    sfx = fx.x + 0.35 * wet + bed.x

    mus = music(mus_path)
    # while time stands still the record goes muffled, as if heard from inside the freeze
    still = np.clip(1 - (content(np.arange(N) / SR + 0.004) - content(np.arange(N) / SR - 0.004)) / 0.008, 0, 1)
    mus = mus * (1 - 0.8 * still) + filt(mus, 'lowpass', 650) * (0.8 * still)
    mix = mus * 1.0 + sfx * 0.55
    # fade with the music's tail
    t = np.arange(N) / SR
    mix *= np.clip(1 - (t - 28.6) / 1.4, 0, 1) ** 1.5
    mix[:, :int(0.004 * SR)] *= np.linspace(0, 1, int(0.004 * SR))

    def rms(x, a, b):
        s = x[:, int(a * SR):int(b * SR)]
        return 20 * np.log10(np.sqrt((s ** 2).mean()) + 1e-12)
    for a, b in [(0.3, 6.4), (6.4, 7.4), (7.4, 14), (14, 20), (20.05, 21.6), (22.15, 25), (25, 28.5)]:
        print(f'{a:5.2f}-{b:5.2f}  music {rms(mus, a, b):6.1f} dB   fx {rms(sfx * 0.55, a, b):6.1f} dB')
    mix = mix / np.abs(mix).max() * 10 ** (-0.5 / 20)
    mix = limit(mix, -3.0)          # a few dB off the loudest hits so build.sh's loudnorm can stay linear
    print('peak', round(20 * np.log10(np.abs(mix).max()), 2), 'dBFS')
    wavfile.write(out_path, SR, mix.T.astype(np.float32))


def limit(x, ceil_db, look=0.008):
    """Stereo-linked look-ahead peak limiter. Min-filtering the gain over +-look and then averaging over the
    same span can only lower it, so every sample ends up at or under the ceiling."""
    from scipy.ndimage import minimum_filter1d
    n = int(look * SR)
    g = np.minimum(1.0, 10 ** (ceil_db / 20) / (np.abs(x).max(0) + 1e-12))
    g = minimum_filter1d(g, 2 * n + 1)
    w = np.hanning(2 * n + 3)[1:-1]
    g = np.convolve(g, w / w.sum(), 'same')
    return x * g


if __name__ == '__main__':
    main()
