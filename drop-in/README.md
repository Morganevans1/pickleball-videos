# Drop In: Instagram :30 (9:16)

The front of **Bounce Pickleball Malvern** becomes a giant pegboard. One ball drops, then ten, then a flood. Each ball takes its own path into one of six program bins (JUNIORS, CLINICS, OPEN PLAY, LEAGUES, LESSONS, EVENTS), and each bin has its people underneath. On the music's lift, the sky-blue ball drops into the ball cut-out of the "B" in the real BOUNCE logo.

**Output:** `DropIn_30.mp4`, a copy of `out/DropIn_30.mp4`. It is 1080×1920 at 30 fps, H.264 + AAC, mixed to −14 LUFS for Instagram. Run `./build.sh` to rebuild it (about 6–8 minutes on 4 cores).

## The spot

| Time | What happens |
|---|---|
| 0:00 | The building front with its "DROP IN" fascia. One optic-yellow ball drops in at the top. Caption: *Every ball takes its own path.* Each peg it hits plays a note: the higher the row, the higher the note. |
| 0:06.5 | The ball lands in OPEN PLAY during the music's two-beat pause, and the people under that bin cheer. |
| 0:07.4 | The kick comes in, and ten balls drop on eighth notes. Caption: *So does every player.* They land in five different bins. |
| 0:14 | A 480-ball flood fills all six bins. |
| 0:17.6 | The sky-blue hero ball enters. Caption: *Wherever you land…* |
| 0:22.15 | On beat 48, the music's lift, the hero drops into the B. The sign flashes, light ripples across the pegs on every beat, and everyone cheers. |
| 0:22.6 | *…you'll find your people.* bouncepb.com appears under it at 0:25, above the BOUNCE PICKLEBALL sign. |

All type stays inside Instagram's safe zones: it is readable in the 4:5 feed crop (y 285–1635) and clear of the Reels caption and button area.

## How it's built

```
sim/bake.mjs   Rapier physics, baked once at 240 Hz → data/sim.bin (every ball, every frame) + events.json (every contact)
src/main.js    three.js renderer: the building, board, sign, people, camera and captions; each frame is a pure function of its frame number
render.js      headless Chromium → PNG frames → ffmpeg (4 segments in parallel)
audio.py       the music cut + one sound per contact from events.json
build.sh       bake (if needed) → soundtrack → picture → loudness → encode
```

### Physics: Rapier (the engine behind `pmndrs/react-three-rapier`)

`react-three-rapier` wraps Rapier for React. Here Rapier (`@dimforge/rapier3d-compat`) runs directly in Node, so the simulation can be baked deterministically and rendered frame-accurately afterwards.

- **Scale.** One unit is one 74 mm ball diameter. Gravity is 100 units/s², and restitution is 0.55 for balls and 0.6 for pegs.
- **Movement.** Balls are locked to the board plane (z translation off) and spin only about z.
- **Collision groups.** The hero ball collides only with the board and a hidden funnel behind the sign. It cannot be knocked off course by the flood, and nothing else can fall into the B.
- **Choosing the drops.** Starting positions are found by deterministic searches, using world snapshots so each trial is cheap:
  - The first ball must land in OPEN PLAY inside the music's pause (6.50 s).
  - The ten must spread across the bins.
  - The flood must fill every bin without overflowing.
  - The hero must settle in the B on beat 48. Its spawn step is refined in the full world until it lands within one physics step of 22.154 s.
- **Sound timing.** Every collision event is recorded with its impact speed, so each sound plays at the exact moment its contact happens.

### Music: `video-shotcraft` + `librosa`

- **Track.** "Cat Walk" by Arulo, from video-shotcraft's background-music library, starting 7.185 s into the track.
- **Beat grid.** Fitted with librosa using shotcraft's beat-sync method (onset envelope, then a least-squares beat grid): 130 BPM, E minor, about 5 cents flat. The physics targets are beat times: the kick on beat 16, the flood on beats 30–33, and the drop on beat 48.
- **Contact sounds.** Peg notes use Em(add9) tones (E F♯ G B), tuned to the record.

### Shared with the other spots

- People rig, poses, textures, Jost fonts and the Bounce logo come from `../bounce-machine`.
- The synth voices (pock, bounce, clap, whoosh, reverb) come from `../find-your-bounce`.

## Rebuild

```bash
npm install                 # three + @dimforge/rapier3d-compat
./build.sh                  # JOBS=4 by default; SKIP_RENDER=1 re-mixes audio onto existing segments
node render.js frames out/stills 6.5 22.2 29   # stills at given times
```

## Music licence

"Cat Walk" by Arulo is used under the **Mixkit Stock Music Free License**. The MP3 is not committed (`assets/music/` is git-ignored). `build.sh` copies it from a local video-shotcraft checkout, or downloads it from Mixkit. Check Mixkit's current licence terms before posting or boosting this as an ad.
