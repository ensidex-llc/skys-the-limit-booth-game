# Methodology — Sky's The Limit (Category 3: Event Mini Game)

## The booth problem

At an event booth the line keeps moving only if every visitor can start
playing within seconds, finish in about a minute, and walk away with a score
worth talking about. Staff cannot coach each player, the venue Wi-Fi is often
unreliable, and the game has to survive hundreds of rounds a day without
getting stuck on a screen.

## Our approach

**Sky's The Limit** is a flick-and-reaction game. Targets pop up on a dark
starfield, shrink and fade, and the player clicks or taps them before they
disappear. It borrows the feel of an aim trainer, a skill competitive players
already care about, without copying any existing game's names or art.

### Complete playable loop

`start screen -> 3 s countdown -> 60 s round -> results and grade -> tag entry -> leaderboard -> play again`

- The start screen explains the rules in three short lines and shows today's
  top 5, so people waiting in line already know what to do.
- The round ends with a clear score screen: score, grade (S to D), targets
  hit, accuracy, average and best reaction time, best streak and gold hits.
- If nobody touches the results screen for 25 seconds, it returns to the
  start screen by itself.

### Fast, intuitive, accessible

- One control: click or tap. Space or Enter also starts a round.
- Large targets at the start (radius 78) that shrink to 40 as the round
  progresses, so first-timers succeed and skilled players are still pushed.
- Works with mouse or touch, on desktop or tablet, and scales to the screen.

### Skill and replayability

- **Speed bonus:** up to +100 points per hit, larger the faster the reaction.
- **Combos:** every 3 hits in a row adds 0.25x, up to 3x.
- **Gold targets:** about 12% of targets, smaller, shorter-lived, worth 3x.
- **Misses:** clicking empty space costs 25 points and resets the streak.
- **Difficulty ramp:** targets get smaller, fade faster and spawn more often
  toward the end of the round.
- The grade combines hits, accuracy and average reaction time, which gives
  players a second goal besides the raw score.

### Booth-ready operation

- Clean reset between players: every round starts from a fresh state.
- Results screen idle timeout returns to the start screen.
- **F2 operator panel** for staff: round length (45 / 60 / 90 s), leaderboard
  title, daily reset on or off, sound on or off, fullscreen, CSV export,
  opening the second-screen leaderboard, clearing the board.
- The gear button stays clickable above the start screen overlay.
- Corrupt or missing saved data falls back to an empty board instead of
  breaking the game.

### Local live leaderboard on a second monitor

- `leaderboard.html` is opened on a second monitor and shows the top 10,
  the day, rounds played today and the top score.
- Scores are stored in the browser's local storage. Updates reach the second
  window instantly through `BroadcastChannel` and the `storage` event, with a
  1.5 second fallback refresh. No server and no internet are needed.
- The fallback refresh only redraws when the data changed, so the rows never
  flicker.
- Daily reset (on by default) starts a fresh board each day, and staff can
  export the board to CSV.

### Original presentation

All visuals are drawn procedurally on an HTML canvas: targets, particles,
score pop-ups, ripples and the starfield. Sound effects are synthesized with
the Web Audio API. The only bundled asset is the Albert Sans font. There are
no third-party logos, characters or music.

## Technical design

- Plain HTML, CSS and JavaScript ES modules. No framework, no build step, no
  backend.
- `src/engine.js` is pure game logic with no DOM, driven by a seeded PRNG
  (Mulberry32), so rounds are reproducible in tests (`?seed=2027`).
- `src/leaderboard.js` handles storage, settings, daily rollover and CSV.
- `src/game.js` handles rendering, input, screens and sound.
- `src/board.js` renders the second-screen leaderboard.
- Hosted as static files on Cloudflare Workers Static Assets:
  https://skylimit.ensidex.com/

## JetBrains WebStorm workflow

JetBrains WebStorm 2026.3.2 (build WS-263.9005.87) was the IDE used to build
this project.

1. **Project setup.** The folder was opened in WebStorm, which indexed the ES
   modules and gave navigation, completion and refactoring across
   `src/`, `index.html`, `leaderboard.html` and `styles.css`.
2. **Coding and debugging.** WebStorm's JavaScript support (including JSDoc
   type checking) and its built-in web server were used to run the game and
   the leaderboard side by side and to debug the canvas loop, pointer input
   and the cross-window `BroadcastChannel` sync.
3. **Code style.** A project code style, `.idea/codeStyles/SkyBooth.xml`
   (2-space indentation, double quotes, semicolons always), keeps every file
   consistent. **Code | Reformat Code** was run across the JavaScript, HTML
   and CSS files; all 7 scanned files were formatted.
4. **Inspections.** **Code | Inspect Code** with the Project Default profile
   reported **0 errors**. Remaining notes are warnings, mostly unresolved
   Playwright and Node globals in the browser test file.
5. **Tests.** The Node test runner (`node --test`) covers the engine and the
   leaderboard: 49 of 49 tests pass. A Playwright browser check plays a full
   round end to end: 32 of 32 checks pass with 0 console errors.

The `.idea/codeStyles` folder is committed as evidence of the WebStorm setup.

## Testing summary

| Check | Result |
| --- | --- |
| Node unit tests (engine + leaderboard) | 49 / 49 passed |
| Playwright browser check (live loop, sync, gear button, no flicker, operator, CSV, tablet) | 32 / 32 passed, 0 console errors |
| WebStorm 2026.3.2 Reformat Code | 7 files formatted |
| WebStorm 2026.3.2 Inspect Code | 0 errors |
