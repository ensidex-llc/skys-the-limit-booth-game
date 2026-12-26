# Sky's The Limit — Booth Mini-Game

A fast, 60-second flick-and-reaction mini-game for event booths, with a live
leaderboard for a second monitor that works completely offline.

**Play it live:** https://skylimit.ensidex.com/
**Second-screen leaderboard:** https://skylimit.ensidex.com/leaderboard.html

Built for Category 3 (Event Mini Game) of the Cloud9 x JetBrains
"Sky's The Limit" Hackathon 2026. Developed with JetBrains WebStorm 2026.3.

![Start screen](docs/screenshots/01-attract.png)

| Gameplay | Results | Second-screen leaderboard |
| --- | --- | --- |
| ![Gameplay](docs/screenshots/03-gameplay.png) | ![Results](docs/screenshots/06-results-saved.png) | ![Leaderboard](docs/screenshots/07-leaderboard-after-sync.png) |

## Why it works at a booth

- **Quick sessions.** A 3-second countdown, a 60-second round (45 / 60 / 90 s
  configurable) and a score screen. Each visitor is done in about 90 seconds.
- **No tutorial.** Click or tap the targets before they fade. Mouse, touch,
  or Space to start.
- **A real gamer skill.** It trains flick aim and reaction time, the same
  skills used in competitive shooters. Faster hits score more.
- **Replayable.** Combos grow every 3 hits in a row (up to 3x), gold targets
  are worth 3x, and difficulty ramps up through the round.
- **Clean reset.** The results screen returns to the start screen on its own
  after 25 seconds if nobody touches it, so the booth never gets stuck.
- **Offline leaderboard.** Scores live in the browser's local storage. The
  second-screen leaderboard updates instantly through `BroadcastChannel` and
  the `storage` event. No server, no Wi-Fi.
- **Staff controls.** Press **F2** (or click the gear button) for the operator
  panel: round length, leaderboard title, daily reset, sound, fullscreen,
  CSV export, open the second-screen leaderboard, and clear the board.

## How to play

1. Click **Play**, or click anywhere, or press Space.
2. Hit every target before it fades. Don't click empty space (a miss costs
   25 points and breaks your streak).
3. When time is up, read your score, grade (S / A / B / C / D), accuracy,
   average and best reaction time, best streak and gold hits.
4. Type your tag with the on-screen keyboard or a real keyboard and press
   **Save score**. Your rank appears on the second screen right away.
5. Press **Play again** for the next visitor.

## Scoring

| Element | Rule |
| --- | --- |
| Base hit | 100 points |
| Speed bonus | up to +100, larger the faster the hit |
| Combo | +0.25x for every 3 hits in a row, capped at 3x |
| Gold target | 3x points, smaller and shorter-lived (about 12% of targets) |
| Miss | -25 points, streak resets |
| Grade | S, A, B, C or D from hits, accuracy and average reaction time |

## Booth setup

1. Open https://skylimit.ensidex.com/ on the booth PC (Chrome, Edge or
   Firefox). After the first load it can be kept open all day.
2. Press **F2**, click **Open 2nd-screen leaderboard**, and drag that window
   to the second monitor. Press F11 there for fullscreen.
3. On the game screen press F11 for fullscreen.
4. Optional: in the operator panel set the round length and the leaderboard
   title (for example your booth name), then **Save settings**.
5. At the end of the day, press **F2** and **Export CSV** to keep the scores.

Offline use without internet: clone this repository and serve the folder with
any static file server, for example:

```bash
python3 -m http.server 8080
# then open http://localhost:8080/ and http://localhost:8080/leaderboard.html
```

Both windows must use the same browser profile and the same origin so they
share the local leaderboard.

Keyboard shortcuts:

| Key | Action |
| --- | --- |
| Space / Enter | Start from the start screen, play again after saving |
| Esc | Abort the round, skip saving, or close the operator panel |
| F2 or Ctrl+Shift+O | Open or close the booth operator panel |
| F11 | Fullscreen |

## Project layout

```
index.html              Game page (canvas playfield + overlay screens)
leaderboard.html        Second-monitor live leaderboard
styles.css              Booth UI styling
src/engine.js           Pure game logic: spawning, difficulty, scoring, grades
src/leaderboard.js      Offline leaderboard, settings, CSV export
src/game.js             Canvas rendering, input, screens, sound
src/board.js            Second-screen leaderboard rendering and live sync
assets/                 Favicon and bundled Albert Sans font
tests/                  Node unit tests and Playwright browser check
.idea/codeStyles/       WebStorm code style used for this project
METHODOLOGY.md          Booth design and JetBrains WebStorm workflow
LICENSE                 MIT
```

## JetBrains WebStorm usage

The project was opened, edited, formatted and inspected in **JetBrains
WebStorm 2026.3.2** (build WS-263.9005.87):

- **Code style.** `.idea/codeStyles/SkyBooth.xml` defines the project style
  (2-space indent, double quotes, always semicolons). **Code | Reformat Code**
  was run on every JavaScript, HTML and CSS file.
- **Inspections.** **Code | Inspect Code** with the Project Default profile.
  Result: 0 errors.
- **JavaScript and browser debugging.** WebStorm's built-in JavaScript support
  and the built-in web server were used to run and debug the ES modules, the
  canvas loop and the `BroadcastChannel` sync between the two windows.
- **Run configurations.** Node tests run from the WebStorm terminal or a Node
  run configuration.

To reproduce in WebStorm: **File | Open** this folder, then run
**Code | Reformat Code** and **Code | Inspect Code**.

## Tests

```bash
node --test tests/engine-leaderboard.test.js     # 49 unit tests
node tests/browser-check.mjs https://skylimit.ensidex.com/   # Playwright browser check
```

The browser check needs Playwright and Google Chrome. It plays a full round,
saves a score, checks the second-screen sync, the gear button on the start
screen, that the leaderboard does not flicker, the operator panel, CSV export
and a tablet viewport, and fails on any console error.

## License

MIT. See [LICENSE](LICENSE). All artwork is drawn procedurally on canvas; the
only bundled asset is the Albert Sans font (SIL Open Font License 1.1).
