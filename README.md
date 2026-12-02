# Recovery Coach

A physics-based coaching board for pickleball, for coaches and players. Pick a moment in a
rally and it shows, with real ball physics, how far in you (and your partner) can get before
the opponent hits, where to **land your split step**, and whether you are safe there.

Doubles is won at the net, so the app always works toward the kitchen line. The one exception
is after your own serve: the return must bounce, so the serving team stays back.

## How to use it

The app has a built-in guide: a welcome on first open, a 1-minute tour of the controls, and a
legend of every mark on the court. Open any of them from the **?** button.

The screen is built for an 11" tablet in landscape: the court takes most of it.

1. **Pick a moment** in the column on the left: Serve, Return, 3rd-shot drop, Dinking,
   Speed-up, Lob, Erne, ATP or Reset. Each one sets up the players, the shot, the height and
   the rules.
2. **Read the answer** under the court: a headline in coaching words (*Follow your return in*,
   *Drop and go*…) with a tag (**Set when they hit**, **On the way in** or **Caught short**),
   one short line each for you and your partner, and how hard you have to move (Walk → Can't).
3. **Tap a What if** under the moments (Deeper, Higher & slower, Drive instead…). The result
   shows on the court, e.g. *"You get 2 ft closer to the net"*, with **Undo**.
4. **Setup** (top bar) slides in the rest: the shot (four main ones, the rest under *More
   shots*), height over the net (Low / Medium / High), levels for each team (2.5–7.5, Pro from
   6.0), who hits, and each player's hand. You can also drag the players or the yellow target.
5. **Play** watches it in slow motion, with the split step landing as they hit. **Quiz** hides
   the answer: tap where you would land your split step, then reveal.

On a phone or a narrow window the moments and what-ifs become rows of buttons above the court.

### On the court

- **White arrow and dots**: your run, one dot per step.
- **Yellow ring with two feet**: the split step. Start the hop as they swing so your feet are
  down as they hit; a player still in the air when the ball is struck loses time.
- **Dashed line and ghost**: where you keep moving after the split step (usually the kitchen line).
- **Middle lane** (doubles): fast balls go to the player crosscourt from the hitter; slow balls
  (a high drop, a dink) go to the forehand. When that cannot decide, the other rule does.

### Coach view

The **Coach view** button adds the detail: the rally steps (1 Incoming → 4 Your move), every
reply they are likely to hit, where replies land, the side view (contact height and net
clearance handles), the full-sentence answer, and in Setup each player's own rating and
movement, the rules (Rally / Serve / Return), the layer switches,
the "good places to stand" map and "who covers what" for this one ball, and an ambition slider
for those maps. A dashed diamond marks the best spot for that ball alone, ignoring court position.

## Opening it

- **Tablet or laptop, no install:** open `dist/recovery-coach.html` in a browser. It is one
  self-contained file that also works offline (fonts fall back to system fonts).
- **Developing:** serve the repo folder with any static server and open `index.html`.

## How the model works

| Part | File | What it does |
|---|---|---|
| Ball flight | `src/engine/physics.js` | Gravity, drag, Magnus lift from topspin/backspin, spin decay, bounce with friction (tuned to the official 78" drop test). Net 34" centre, 36" posts, and no net outside the posts, so an ATP can pass at any height. |
| Shot solver | `src/engine/solver.js` | Launch speed and angle to land on a target with a chosen net clearance. Shots: drive, drop, dink, lob, serve, return, reset, speed-up, overhead, Erne, ATP. |
| Ratings | `src/engine/ratings.js` | 2.5–7.5: reaction, sideways shuffle speed, forward run speed, aim and pace error, max drive speed, max spin. **Starting estimates to tune.** |
| Every possible shot | `src/engine/launches.js` | Flies a grid of launches and blurs "clears the net and lands in" by the player's error to get each shot's success chance. |
| Opponents | `src/engine/opponent.js` | Where and when they can play the ball (kitchen and two-bounce rules; only the receiver returns a serve), and their likely replies. With someone at your net they avoid balls that would sit up to be attacked. |
| **The plan** | `src/engine/plan.js` | Each player runs toward their spot (kitchen line, or the baseline after a serve). A hitter moving forward hits and goes: already moving at contact, no pause. Runs toward the net use running speed, sideways moves shuffle speed. The hop starts 0.25 s before the opponent's contact and carries the player forward as they brake, landing as the opponent hits. Then it checks how cleanly the team handles the likely replies from there. Also the middle rule. |
| Situations | `src/engine/situations.js` | The nine moments, in doubles and singles, and their what-ifs. |
| Coach maps | `src/engine/recovery.js`, `team.js`, `quality.js` | For Coach view: the best spot(s) for this one ball at each ambition level, and who covers which replies. |
| Words | `src/engine/narrate.js` | Everything the app says, in plain language. |
| Guide | `src/guide.js` | Welcome cards, spotlight tour and legend. |

Run the checks with `npm test`, and rebuild the single file with `npm run build`.

## Known simplifications

- Spin is topspin/backspin only (no sidespin).
- Players run in a straight line to their spot; after an Erne they may need to go around the kitchen.
- The incoming ball is drawn for context; it does not yet limit what can be hit back.
- Opponents "play the percentages"; they do not yet aim for gaps.
