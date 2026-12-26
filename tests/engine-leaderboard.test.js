// Automated tests for the pure game engine and the offline leaderboard.
// Run: node --test tests/
import {test, describe} from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULTS, mulberry32, difficultyAt, comboMultiplier, hitPoints, sanitizeName,
  createGame, startRound, update, click, drainEvents, abortToAttract, gradeFor,
  roundProgress, timeLeftMs,
} from "../src/engine.js";
import {
  STORAGE_KEY, SETTINGS_KEY, DEFAULT_SETTINGS, dayKey, emptyBoard, normalizeBoard,
  loadBoard, saveBoard, addEntry, countRound, loadSettings, saveSettings, toCsv,
  memoryStorage, safeStorage,
} from "../src/leaderboard.js";

const PLAY_START_OFFSET = DEFAULTS.countdownMs;

/** Start a round and advance to the first playing frame. */
function beginPlaying(seed = 42, opts = {}) {
  const g = createGame({seed, ...opts});
  startRound(g, 0);
  update(g, PLAY_START_OFFSET);
  assert.equal(g.phase, "playing");
  return g;
}

/** Simulate a player that hits every target shortly after it spawns. */
function playPerfect(seed, {missEvery = 0, reaction = 250, untilMs = 60000} = {}) {
  const g = beginPlaying(seed);
  const t0 = PLAY_START_OFFSET;
  let clicks = 0;
  for (let now = t0; now < t0 + untilMs; now += 16) {
    update(g, now);
    if (g.phase !== "playing") break;
    for (const target of [...g.targets]) {
      if (now - target.bornAt >= reaction && g.targets.includes(target)) {
        clicks++;
        if (missEvery && clicks % missEvery === 0) click(g, 5, 5, now);
        click(g, target.x, target.y, now);
      }
    }
  }
  update(g, t0 + untilMs + 1);
  return g;
}

function snapshot(g) {
  return JSON.stringify({
    phase: g.phase, score: g.score, hits: g.hits, misses: g.misses, expired: g.expired,
    goldHits: g.goldHits, streak: g.streak, bestStreak: g.bestStreak,
    targets: g.targets.map((t) => [t.id, t.x, t.y, t.r, t.gold, t.bornAt, t.lifetimeMs]),
    result: g.lastResult,
  });
}

describe("engine: seeded randomness", () => {
  test("mulberry32 is deterministic for the same seed", () => {
    const a = mulberry32(123), b = mulberry32(123);
    for (let i = 0; i < 1000; i++) assert.equal(a(), b());
  });
  test("mulberry32 differs across seeds and stays in [0, 1)", () => {
    const a = mulberry32(1), b = mulberry32(2);
    let diff = 0;
    for (let i = 0; i < 500; i++) {
      const x = a(), y = b();
      assert.ok(x >= 0 && x < 1);
      if (x !== y) diff++;
    }
    assert.ok(diff > 490);
  });
  test("same seed + same inputs => identical round", () => {
    assert.equal(snapshot(playPerfect(777)), snapshot(playPerfect(777)));
  });
  test("different seeds => different target layouts", () => {
    const a = beginPlaying(1), b = beginPlaying(2);
    for (let n = PLAY_START_OFFSET; n < PLAY_START_OFFSET + 3000; n += 16) {
      update(a, n);
      update(b, n);
    }
    assert.notDeepEqual(a.targets.map((t) => [t.x, t.y]), b.targets.map((t) => [t.x, t.y]));
  });
  test("startRound with a new seed reseeds the game", () => {
    const g = createGame({seed: 5});
    startRound(g, 0, 99);
    assert.equal(g.seed, 99);
  });
});

describe("engine: phases and round flow", () => {
  test("starts in attract", () => {
    assert.equal(createGame().phase, "attract");
  });
  test("click in attract starts the countdown", () => {
    const g = createGame({seed: 3});
    const r = click(g, 100, 100, 10);
    assert.equal(r.kind, "start");
    assert.equal(g.phase, "countdown");
  });
  test("countdown lasts countdownMs, clicks during countdown are ignored", () => {
    const g = createGame({seed: 3});
    startRound(g, 0);
    update(g, DEFAULTS.countdownMs - 1);
    assert.equal(g.phase, "countdown");
    assert.equal(click(g, 800, 450, 100).kind, "ignored");
    update(g, DEFAULTS.countdownMs);
    assert.equal(g.phase, "playing");
  });
  test("round ends exactly after roundMs and produces a result", () => {
    const g = beginPlaying(9);
    update(g, PLAY_START_OFFSET + 59999);
    assert.equal(g.phase, "playing");
    update(g, PLAY_START_OFFSET + 60000);
    assert.equal(g.phase, "results");
    assert.ok(g.lastResult);
    assert.equal(g.roundsPlayed, 1);
    assert.equal(g.targets.length, 0);
  });
  test("custom round length (45 s) is respected", () => {
    const g = beginPlaying(9, {roundMs: 45000});
    update(g, PLAY_START_OFFSET + 44999);
    assert.equal(g.phase, "playing");
    update(g, PLAY_START_OFFSET + 45000);
    assert.equal(g.phase, "results");
  });
  test("results return to attract after resultsIdleMs (clean reset between players)", () => {
    const g = playPerfect(11);
    assert.equal(g.phase, "results");
    const end = g.phaseStartedAt;
    update(g, end + DEFAULTS.resultsIdleMs - 1);
    assert.equal(g.phase, "results");
    update(g, end + DEFAULTS.resultsIdleMs);
    assert.equal(g.phase, "attract");
  });
  test("click on results starts a new clean round", () => {
    const g = playPerfect(12);
    assert.ok(g.score > 0);
    const r = click(g, 10, 10, g.phaseStartedAt + 100);
    assert.equal(r.kind, "start");
    assert.equal(g.phase, "countdown");
    assert.equal(g.score, 0);
    assert.equal(g.hits, 0);
    assert.equal(g.streak, 0);
  });
  test("abortToAttract resets the round", () => {
    const g = playPerfect(13, {untilMs: 10000});
    abortToAttract(g, 20000);
    assert.equal(g.phase, "attract");
    assert.equal(g.score, 0);
    assert.equal(g.targets.length, 0);
  });
  test("timeLeftMs and roundProgress", () => {
    const g = beginPlaying(1);
    assert.equal(timeLeftMs(g, PLAY_START_OFFSET), 60000);
    assert.equal(timeLeftMs(g, PLAY_START_OFFSET + 15000), 45000);
    assert.equal(roundProgress(g, PLAY_START_OFFSET + 30000), 0.5);
    const c = createGame();
    startRound(c, 0);
    assert.equal(timeLeftMs(c, 0), 60000);
  });
  test("drainEvents empties the event queue", () => {
    const g = beginPlaying(4);
    update(g, PLAY_START_OFFSET + 50);
    const ev = drainEvents(g);
    assert.ok(ev.length > 0);
    assert.equal(drainEvents(g).length, 0);
  });
});

describe("engine: targets, difficulty, gold", () => {
  test("difficulty ramps up over the round", () => {
    const a = difficultyAt(0), b = difficultyAt(1);
    assert.equal(a.radius, DEFAULTS.startRadius);
    assert.equal(b.radius, DEFAULTS.endRadius);
    assert.ok(b.lifetimeMs < a.lifetimeMs);
    assert.ok(b.spawnGapMs < a.spawnGapMs);
    assert.equal(a.maxTargets, DEFAULTS.maxTargetsStart);
    assert.equal(b.maxTargets, DEFAULTS.maxTargetsEnd);
    assert.equal(difficultyAt(-5).radius, a.radius);
    assert.equal(difficultyAt(5).radius, b.radius);
  });
  test("targets spawn inside the playfield and below the HUD", () => {
    const g = beginPlaying(21);
    let seen = 0;
    for (let n = PLAY_START_OFFSET; n < PLAY_START_OFFSET + 60000; n += 16) {
      update(g, n);
      for (const t of g.targets) {
        seen++;
        assert.ok(t.x - t.r >= 0 && t.x + t.r <= DEFAULTS.width, "x in bounds");
        assert.ok(t.y - t.r >= DEFAULTS.hudSafeTop - 0.001, "below HUD");
        assert.ok(t.y + t.r <= DEFAULTS.height, "y in bounds");
      }
    }
    assert.ok(seen > 100);
  });
  test("unclicked targets expire and break the streak", () => {
    const g = beginPlaying(31);
    let expiredSeen = false;
    for (let n = PLAY_START_OFFSET; n < PLAY_START_OFFSET + 8000; n += 16) {
      update(g, n);
      if (drainEvents(g).some((e) => e.type === "expire")) expiredSeen = true;
    }
    assert.ok(expiredSeen);
    assert.ok(g.expired > 0);
    assert.equal(g.streak, 0);
  });
  test("gold targets never appear in the first 4 seconds", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const g = beginPlaying(seed);
      for (let n = PLAY_START_OFFSET; n <= PLAY_START_OFFSET + 4000; n += 16) {
        update(g, n);
        assert.ok(g.targets.every((t) => !t.gold), "no gold early, seed " + seed);
      }
    }
  });
  test("gold targets appear later, are smaller and shorter-lived", () => {
    let gold = 0, normal = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const g = beginPlaying(seed);
      const ids = new Set();
      for (let n = PLAY_START_OFFSET; n < PLAY_START_OFFSET + 60000; n += 16) {
        update(g, n);
        for (const t of g.targets) {
          if (ids.has(t.id)) continue;
          ids.add(t.id);
          if (t.gold) {
            gold++;
            assert.ok(t.bornAt - PLAY_START_OFFSET > 4000);
          } else normal++;
        }
        // keep targets from expiring so we see each spawn once
        for (const t of g.targets) click(g, t.x, t.y, n);
      }
    }
    assert.ok(gold > 0, "gold targets spawned");
    const ratio = gold / (gold + normal);
    assert.ok(ratio > 0.04 && ratio < 0.22, "gold share near 12%, got " + ratio.toFixed(3));
  });
  test("gold hit scores about 3x a normal hit", () => {
    const normal = hitPoints({reactionMs: 300, lifetimeMs: 1500, gold: false, streakBefore: 0});
    const goldPts = hitPoints({reactionMs: 300, lifetimeMs: 1500, gold: true, streakBefore: 0});
    assert.ok(Math.abs(goldPts - normal * DEFAULTS.goldMultiplier) <= 2);
  });
});

describe("engine: scoring, combos, misses", () => {
  test("faster hits earn more points", () => {
    const fast = hitPoints({reactionMs: 100, lifetimeMs: 1500, gold: false, streakBefore: 0});
    const slow = hitPoints({reactionMs: 1400, lifetimeMs: 1500, gold: false, streakBefore: 0});
    assert.ok(fast > slow);
    assert.equal(hitPoints({reactionMs: 0, lifetimeMs: 1500, gold: false, streakBefore: 0}), 200);
    assert.equal(hitPoints({reactionMs: 5000, lifetimeMs: 1500, gold: false, streakBefore: 0}), 100);
  });
  test("combo multiplier grows every 3 hits and caps at 3x", () => {
    assert.equal(comboMultiplier(0), 1);
    assert.equal(comboMultiplier(2), 1);
    assert.equal(comboMultiplier(3), 1.25);
    assert.equal(comboMultiplier(6), 1.5);
    assert.equal(comboMultiplier(24), 3);
    assert.equal(comboMultiplier(100), 3);
  });
  test("hitting a target adds points, increments hits and streak", () => {
    const g = beginPlaying(55);
    update(g, PLAY_START_OFFSET + 100);
    const t = g.targets[0];
    assert.ok(t);
    const r = click(g, t.x, t.y, PLAY_START_OFFSET + 300);
    assert.equal(r.kind, "hit");
    assert.ok(r.points >= 100);
    assert.equal(g.hits, 1);
    assert.equal(g.streak, 1);
    assert.equal(g.score, r.points);
    assert.ok(!g.targets.includes(t));
  });
  test("clicking empty space is a miss: -25 points, streak reset, score never below 0", () => {
    const g = beginPlaying(56);
    const r = click(g, 2, 2, PLAY_START_OFFSET + 10);
    assert.equal(r.kind, "miss");
    assert.equal(g.score, 0);
    update(g, PLAY_START_OFFSET + 100);
    const t = g.targets[0];
    click(g, t.x, t.y, PLAY_START_OFFSET + 200);
    const before = g.score;
    assert.equal(g.streak, 1);
    click(g, 2, 2, PLAY_START_OFFSET + 250);
    assert.equal(g.score, before - DEFAULTS.missPenalty);
    assert.equal(g.streak, 0);
    assert.equal(g.misses, 2);
  });
  test("a perfect player builds a long streak and a high score", () => {
    const g = playPerfect(61);
    assert.equal(g.phase, "results");
    assert.ok(g.lastResult.hits >= 35, "hits " + g.lastResult.hits);
    assert.ok(g.lastResult.bestStreak >= 20, "streak " + g.lastResult.bestStreak);
    assert.equal(g.lastResult.misses, 0);
    assert.equal(g.lastResult.accuracy, 1);
    assert.ok(g.lastResult.avgReactionMs > 0);
    assert.ok(g.lastResult.bestReactionMs <= g.lastResult.avgReactionMs);
  });
  test("accuracy counts misses", () => {
    const g = playPerfect(62, {missEvery: 4});
    const r = g.lastResult;
    assert.ok(r.misses > 0);
    assert.ok(Math.abs(r.accuracy - r.hits / (r.hits + r.misses)) < 1e-12);
  });
  test("an idle round scores 0 with null reactions", () => {
    const g = beginPlaying(63);
    update(g, PLAY_START_OFFSET + 60001);
    assert.equal(g.lastResult.score, 0);
    assert.equal(g.lastResult.avgReactionMs, null);
    assert.equal(g.lastResult.accuracy, 0);
  });
});

describe("engine: grades and names", () => {
  const base = {hits: 0, accuracy: 0, avgReactionMs: null};
  test("grade thresholds S/A/B/C/D", () => {
    assert.equal(gradeFor({...base, hits: 50, accuracy: 0.95, avgReactionMs: 400}), "S");
    assert.equal(gradeFor({...base, hits: 45, accuracy: 0.9, avgReactionMs: 520}), "S");
    assert.equal(gradeFor({...base, hits: 45, accuracy: 0.9, avgReactionMs: 521}), "A");
    assert.equal(gradeFor({...base, hits: 36, accuracy: 0.86, avgReactionMs: 600}), "A");
    assert.equal(gradeFor({...base, hits: 30, accuracy: 0.8, avgReactionMs: 900}), "B");
    assert.equal(gradeFor({...base, hits: 25, accuracy: 0.75}), "B");
    assert.equal(gradeFor({...base, hits: 25, accuracy: 0.7}), "C");
    assert.equal(gradeFor({...base, hits: 12}), "C");
    assert.equal(gradeFor({...base, hits: 11}), "D");
    assert.equal(gradeFor(null), "");
  });
  test("sanitizeName cleans tags", () => {
    assert.equal(sanitizeName("  sky <b>lord</b> "), "SKY BLORDB");
    assert.equal(sanitizeName("a-b_c 9"), "A-B_C 9");
    assert.equal(sanitizeName(""), "PLAYER");
    assert.equal(sanitizeName(null), "PLAYER");
    assert.equal(sanitizeName("!!!"), "PLAYER");
    assert.equal(sanitizeName("ABCDEFGHIJKLMNOP"), "ABCDEFGHIJKL");
    assert.equal(sanitizeName("  many   spaces "), "MANY SPACES");
  });
});

function memStore() { return memoryStorage(); }

describe("leaderboard: storage and persistence", () => {
  test("dayKey formats local YYYY-MM-DD", () => {
    assert.equal(dayKey(new Date(2027, 0, 5)), "2027-01-05");
    assert.equal(dayKey(new Date(2026, 11, 26)), "2026-12-26");
  });
  test("empty storage loads an empty board for today", () => {
    const s = memStore();
    const b = loadBoard(s, "2027-01-10");
    assert.deepEqual(b, emptyBoard("2027-01-10"));
  });
  test("saved board persists and reloads", () => {
    const s = memStore();
    let b = emptyBoard("2027-01-10");
    b = addEntry(b, {name: "nova", score: 4200, accuracy: 0.9, avgReactionMs: 410, grade: "A", at: 1}).board;
    saveBoard(s, b);
    const again = loadBoard(s, "2027-01-10");
    assert.equal(again.entries.length, 1);
    assert.equal(again.entries[0].name, "NOVA");
    assert.equal(again.entries[0].score, 4200);
    assert.equal(again.roundsToday, 1);
  });
  test("daily reset clears yesterday's board; disabled keeps it", () => {
    const s = memStore();
    saveBoard(s, addEntry(emptyBoard("2027-01-10"), {name: "A", score: 10, at: 1}).board);
    assert.equal(loadBoard(s, "2027-01-11", true).entries.length, 0);
    assert.equal(loadBoard(s, "2027-01-11", true).day, "2027-01-11");
    assert.equal(loadBoard(s, "2027-01-11", false).entries.length, 1);
  });
  test("corrupt data yields an empty board", () => {
    const s = memStore();
    s.setItem(STORAGE_KEY, "{not json");
    assert.deepEqual(loadBoard(s, "2027-01-10"), emptyBoard("2027-01-10"));
    s.setItem(STORAGE_KEY, JSON.stringify({entries: "nope"}));
    assert.deepEqual(loadBoard(s, "2027-01-10"), emptyBoard("2027-01-10"));
    assert.deepEqual(normalizeBoard(null, "2027-01-10"), emptyBoard("2027-01-10"));
  });
  test("normalizeBoard drops invalid entries and clamps values", () => {
    const b = normalizeBoard({
      day: "2027-01-10", entries: [
        null, {name: "x", score: -5}, {name: "y", score: "abc"},
        {name: "ok!", score: 10.6, accuracy: 3, avgReactionMs: "n/a", grade: "AA"},
      ]
    }, "2027-01-10");
    assert.equal(b.entries.length, 1);
    assert.equal(b.entries[0].score, 11);
    assert.equal(b.entries[0].accuracy, 1);
    assert.equal(b.entries[0].avgReactionMs, null);
    assert.equal(b.entries[0].grade, "A");
    assert.equal(b.entries[0].name, "OK");
  });
  test("memoryStorage behaves like Storage", () => {
    const m = memoryStorage();
    assert.equal(m.getItem("k"), null);
    m.setItem("k", 5);
    assert.equal(m.getItem("k"), "5");
    m.removeItem("k");
    assert.equal(m.getItem("k"), null);
  });
  test("safeStorage falls back to memory when localStorage is missing or blocked", () => {
    const desc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    try {
      Object.defineProperty(globalThis, "localStorage", {configurable: true, get() { throw new Error("blocked"); }});
      const s = safeStorage();
      s.setItem(STORAGE_KEY, "x");
      assert.equal(s.getItem(STORAGE_KEY), "x");
      Object.defineProperty(globalThis, "localStorage", {configurable: true, value: undefined});
      const s2 = safeStorage();
      s2.setItem("a", "b");
      assert.equal(s2.getItem("a"), "b");
      const real = memoryStorage();
      Object.defineProperty(globalThis, "localStorage", {configurable: true, value: real});
      assert.equal(safeStorage(), real);
      assert.equal(real.getItem("__stl_probe__"), null);
    } finally {
      if (desc) Object.defineProperty(globalThis, "localStorage", desc);
      else delete globalThis.localStorage;
    }
  });
});

describe("leaderboard: ranking", () => {
  test("entries sort by score, then faster average reaction, then earlier time", () => {
    let b = emptyBoard("2027-01-10");
    b = addEntry(b, {name: "slow", score: 1000, avgReactionMs: 600, at: 1}).board;
    b = addEntry(b, {name: "fast", score: 1000, avgReactionMs: 400, at: 2}).board;
    b = addEntry(b, {name: "top", score: 2000, avgReactionMs: 900, at: 3}).board;
    b = addEntry(b, {name: "tie-late", score: 1000, avgReactionMs: 400, at: 9}).board;
    assert.deepEqual(b.entries.map((e) => e.name), ["TOP", "FAST", "TIE-LATE", "SLOW"]);
  });
  test("addEntry returns the 1-based rank and counts rounds", () => {
    let b = emptyBoard("2027-01-10");
    let out = addEntry(b, {name: "a", score: 500, at: 1});
    assert.equal(out.rank, 1);
    out = addEntry(out.board, {name: "b", score: 900, at: 2});
    assert.equal(out.rank, 1);
    out = addEntry(out.board, {name: "c", score: 100, at: 3});
    assert.equal(out.rank, 3);
    assert.equal(out.board.roundsToday, 3);
  });
  test("board keeps only the top 10; lower scores get rank null but still count", () => {
    let b = emptyBoard("2027-01-10");
    for (let i = 1; i <= 10; i++) b = addEntry(b, {name: "p" + i, score: i * 100, at: i}).board;
    const out = addEntry(b, {name: "low", score: 1, at: 50});
    assert.equal(out.rank, null);
    assert.equal(out.board.entries.length, DEFAULTS.leaderboardSize);
    assert.ok(!out.board.entries.some((e) => e.name === "LOW"));
    assert.equal(out.board.roundsToday, 11);
    const top = addEntry(out.board, {name: "champ", score: 99999, at: 60});
    assert.equal(top.rank, 1);
    assert.equal(top.board.entries.length, 10);
  });
  test("countRound counts skipped rounds without adding an entry", () => {
    const b = countRound(emptyBoard("2027-01-10"));
    assert.equal(b.roundsToday, 1);
    assert.equal(b.entries.length, 0);
  });
  test("negative scores are stored as 0 and names sanitized", () => {
    const out = addEntry(emptyBoard("2027-01-10"), {name: "<script>", score: -40, at: 1});
    assert.equal(out.board.entries[0].score, 0);
    assert.equal(out.board.entries[0].name, "SCRIPT");
  });
});

describe("leaderboard: settings and CSV", () => {
  test("default settings", () => {
    assert.deepEqual(loadSettings(memStore()), {...DEFAULT_SETTINGS});
  });
  test("settings persist and invalid values fall back", () => {
    const s = memStore();
    saveSettings(s, {roundSeconds: 90, dailyReset: false, sound: false, boothName: "CLOUD9 BOOTH"});
    assert.deepEqual(loadSettings(s), {roundSeconds: 90, dailyReset: false, sound: false, boothName: "CLOUD9 BOOTH"});
    s.setItem(SETTINGS_KEY, JSON.stringify({roundSeconds: 12, boothName: "X".repeat(50)}));
    const v = loadSettings(s);
    assert.equal(v.roundSeconds, 60);
    assert.equal(v.boothName.length, 32);
    s.setItem(SETTINGS_KEY, "garbage");
    assert.deepEqual(loadSettings(s), {...DEFAULT_SETTINGS});
  });
  test("CSV export has a header and one row per entry", () => {
    let b = emptyBoard("2027-01-10");
    b = addEntry(b, {name: "nova", score: 4200, accuracy: 0.912, avgReactionMs: 410, grade: "A", at: 1}).board;
    b = addEntry(b, {name: "zed", score: 1000, accuracy: 0.5, avgReactionMs: null, grade: "C", at: 2}).board;
    const csv = toCsv(b);
    const lines = csv.trimEnd().split("\n");
    assert.equal(lines[0], "rank,name,score,accuracy_pct,avg_reaction_ms,grade,day");
    assert.equal(lines[1], "1,NOVA,4200,91,410,A,2027-01-10");
    assert.equal(lines[2], "2,ZED,1000,50,,C,2027-01-10");
    assert.ok(csv.endsWith("\n"));
  });
  test("CSV escapes commas and quotes", () => {
    const b = {day: "2027-01-10", entries: [{name: 'A,"B"', score: 1, accuracy: 1, avgReactionMs: 1, grade: "S"}]};
    assert.ok(toCsv(b).includes('"A,""B"""'));
  });
  test("CSV of an empty board is just the header", () => {
    assert.equal(toCsv(emptyBoard("2027-01-10")), "rank,name,score,accuracy_pct,avg_reaction_ms,grade,day\n");
  });
});

describe("integration: a full booth session", () => {
  test("play, grade, save, export", () => {
    const g = playPerfect(2027);
    const grade = gradeFor(g.lastResult);
    assert.ok(["S", "A", "B", "C", "D"].includes(grade));
    const s = memStore();
    const out = addEntry(loadBoard(s, "2027-01-12"), {name: "booth fan", ...g.lastResult, grade, at: 1});
    saveBoard(s, out.board);
    assert.equal(out.rank, 1);
    const csv = toCsv(loadBoard(s, "2027-01-12"));
    assert.ok(csv.includes("BOOTH FAN"));
    assert.ok(csv.includes(String(g.lastResult.score)));
  });
});
