// Sky's The Limit — deterministic booth mini-game engine.
// Pure logic, no DOM. Runs in the browser (ES module) and in Node for tests.
// All coordinates are in logical playfield units (see DEFAULTS.width / height).

export const DEFAULTS = Object.freeze({
  width: 1600,
  height: 900,
  roundMs: 60000,        // 60 s rounds: booth line keeps moving
  countdownMs: 3000,
  resultsIdleMs: 25000,  // results screen returns to attract if nobody touches it
  startRadius: 78,
  endRadius: 40,
  lifetimeFactor: 2.4,   // target lifetime = reaction window * factor
  startLifetimeMs: 1900,
  endLifetimeMs: 1050,
  startSpawnGapMs: 260,
  endSpawnGapMs: 90,
  maxTargetsStart: 2,
  maxTargetsEnd: 3,
  edgeMargin: 30,
  hudSafeTop: 110,       // keep targets below the HUD strip
  goldChance: 0.12,
  goldRadiusFactor: 0.72,
  goldMultiplier: 3,
  basePoints: 100,
  speedBonusMax: 100,
  comboStep: 0.25,
  comboMaxMultiplier: 3,
  missPenalty: 25,
  maxNameLength: 12,
  leaderboardSize: 10,
});

/** Mulberry32 seeded PRNG. Returns a function producing floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Difficulty parameters at progress p in [0, 1] of the round. */
export function difficultyAt(p, cfg = DEFAULTS) {
  const t = clamp(p, 0, 1);
  // Ease-in: gentle first third, steeper finish.
  const e = t * t * 0.6 + t * 0.4;
  return {
    radius: lerp(cfg.startRadius, cfg.endRadius, e),
    lifetimeMs: lerp(cfg.startLifetimeMs, cfg.endLifetimeMs, e),
    spawnGapMs: lerp(cfg.startSpawnGapMs, cfg.endSpawnGapMs, e),
    maxTargets: e < 0.45 ? cfg.maxTargetsStart : cfg.maxTargetsEnd,
  };
}

/** Combo multiplier for the streak BEFORE this hit is counted. */
export function comboMultiplier(streakBefore, cfg = DEFAULTS) {
  return Math.min(cfg.comboMaxMultiplier, 1 + cfg.comboStep * Math.floor(streakBefore / 3));
}

/** Points for a hit. Faster hits earn a larger speed bonus. */
export function hitPoints({reactionMs, lifetimeMs, gold, streakBefore}, cfg = DEFAULTS) {
  const speed = clamp(1 - reactionMs / lifetimeMs, 0, 1);
  const raw = cfg.basePoints + cfg.speedBonusMax * speed;
  const goldMul = gold ? cfg.goldMultiplier : 1;
  return Math.round(raw * goldMul * comboMultiplier(streakBefore, cfg));
}

/** Clean a player tag: A-Z, 0-9, space, dash, underscore; trimmed; max length. */
export function sanitizeName(input, cfg = DEFAULTS) {
  const s = String(input ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9 _-]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, cfg.maxNameLength)
    .trim();
  return s || "PLAYER";
}

export function createGame(options = {}) {
  const cfg = {...DEFAULTS, ...(options.config || {})};
  const seed = (options.seed ?? 1) >>> 0;
  const state = {
    cfg,
    seed,
    rand: mulberry32(seed),
    phase: "attract", // attract | countdown | playing | results
    phaseStartedAt: 0,
    now: 0,
    roundMs: options.roundMs ?? cfg.roundMs,
    targets: [],
    nextId: 1,
    nextSpawnAt: 0,
    score: 0,
    hits: 0,
    misses: 0,
    expired: 0,
    goldHits: 0,
    streak: 0,
    bestStreak: 0,
    reactions: [],
    events: [], // transient events consumed by the renderer: hit, miss, expire, spawn, phase
    lastResult: null,
    roundsPlayed: 0,
  };
  return state;
}

function emit(state, ev) {
  state.events.push(ev);
}

export function drainEvents(state) {
  const ev = state.events;
  state.events = [];
  return ev;
}

function setPhase(state, phase, now) {
  state.phase = phase;
  state.phaseStartedAt = now;
  emit(state, {type: "phase", phase});
}

function resetRound(state) {
  state.targets = [];
  state.score = 0;
  state.hits = 0;
  state.misses = 0;
  state.expired = 0;
  state.goldHits = 0;
  state.streak = 0;
  state.bestStreak = 0;
  state.reactions = [];
  state.nextSpawnAt = 0;
}

/** Move from attract or results into the countdown. Always starts a clean round. */
export function startRound(state, now, seed) {
  if (seed !== undefined) {
    state.seed = seed >>> 0;
    state.rand = mulberry32(state.seed);
  }
  resetRound(state);
  state.now = now;
  setPhase(state, "countdown", now);
}

export function roundProgress(state, now) {
  if (state.phase !== "playing") return state.phase === "results" ? 1 : 0;
  return clamp((now - state.phaseStartedAt) / state.roundMs, 0, 1);
}

export function timeLeftMs(state, now) {
  if (state.phase !== "playing") return state.phase === "countdown" ? state.roundMs : 0;
  return Math.max(0, state.roundMs - (now - state.phaseStartedAt));
}

function overlaps(a, b, pad) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const r = a.r + b.r + pad;
  return dx * dx + dy * dy < r * r;
}

function spawnTarget(state, now, diff) {
  const {cfg} = state;
  const gold = state.rand() < cfg.goldChance && (now - state.phaseStartedAt) > 4000;
  const r = diff.radius * (gold ? cfg.goldRadiusFactor : 1);
  let placed = null;
  for (let attempt = 0; attempt < 24; attempt++) {
    const x = cfg.edgeMargin + r + state.rand() * (cfg.width - 2 * (cfg.edgeMargin + r));
    const y = cfg.hudSafeTop + r + state.rand() * (cfg.height - cfg.hudSafeTop - cfg.edgeMargin - 2 * r);
    const cand = {x, y, r};
    if (!state.targets.some((t) => overlaps(cand, t, 24))) {
      placed = cand;
      break;
    }
  }
  if (!placed) return false;
  const lifetimeMs = diff.lifetimeMs * (gold ? 0.85 : 1);
  const target = {
    id: state.nextId++,
    x: placed.x,
    y: placed.y,
    r: placed.r,
    gold,
    bornAt: now,
    lifetimeMs,
  };
  state.targets.push(target);
  emit(state, {type: "spawn", id: target.id, gold});
  return true;
}

function finishRound(state, now) {
  state.targets = [];
  const shots = state.hits + state.misses;
  const avgReactionMs = state.reactions.length
    ? Math.round(state.reactions.reduce((a, b) => a + b, 0) / state.reactions.length)
    : null;
  const bestReactionMs = state.reactions.length ? Math.round(Math.min(...state.reactions)) : null;
  state.lastResult = {
    score: state.score,
    hits: state.hits,
    misses: state.misses,
    expired: state.expired,
    goldHits: state.goldHits,
    accuracy: shots ? state.hits / shots : 0,
    avgReactionMs,
    bestReactionMs,
    bestStreak: state.bestStreak,
    roundMs: state.roundMs,
    seed: state.seed,
  };
  state.roundsPlayed++;
  setPhase(state, "results", now);
}

/** Advance time. Safe to call every animation frame. */
export function update(state, now) {
  state.now = now;
  if (state.phase === "countdown") {
    if (now - state.phaseStartedAt >= state.cfg.countdownMs) {
      setPhase(state, "playing", state.phaseStartedAt + state.cfg.countdownMs);
      state.nextSpawnAt = state.phaseStartedAt;
    } else {
      return;
    }
  }
  if (state.phase === "results") {
    if (now - state.phaseStartedAt >= state.cfg.resultsIdleMs) {
      setPhase(state, "attract", now);
    }
    return;
  }
  if (state.phase !== "playing") return;

  const elapsed = now - state.phaseStartedAt;
  if (elapsed >= state.roundMs) {
    finishRound(state, state.phaseStartedAt + state.roundMs);
    return;
  }

  // Expire old targets.
  const keep = [];
  for (const t of state.targets) {
    if (now - t.bornAt >= t.lifetimeMs) {
      state.expired++;
      state.streak = 0;
      emit(state, {type: "expire", id: t.id, x: t.x, y: t.y, r: t.r});
    } else {
      keep.push(t);
    }
  }
  state.targets = keep;

  const diff = difficultyAt(elapsed / state.roundMs, state.cfg);
  let guard = 0;
  while (state.targets.length < diff.maxTargets && now >= state.nextSpawnAt && guard++ < 5) {
    spawnTarget(state, now, diff);
    state.nextSpawnAt = now + diff.spawnGapMs + state.rand() * diff.spawnGapMs;
  }
}

/**
 * Register a click/tap at logical coordinates (x, y).
 * Returns { kind: "hit" | "miss" | "ignored", ... }.
 */
export function click(state, x, y, now) {
  state.now = now;
  if (state.phase === "attract" || state.phase === "results") {
    startRound(state, now);
    return {kind: "start"};
  }
  if (state.phase !== "playing") return {kind: "ignored"};
  if (now - state.phaseStartedAt >= state.roundMs) {
    update(state, now);
    return {kind: "ignored"};
  }

  // Topmost (latest spawned) target wins when targets overlap.
  let hitIndex = -1;
  for (let i = state.targets.length - 1; i >= 0; i--) {
    const t = state.targets[i];
    const dx = x - t.x;
    const dy = y - t.y;
    if (dx * dx + dy * dy <= t.r * t.r) {
      hitIndex = i;
      break;
    }
  }

  if (hitIndex === -1) {
    state.misses++;
    state.streak = 0;
    state.score = Math.max(0, state.score - state.cfg.missPenalty);
    emit(state, {type: "miss", x, y});
    return {kind: "miss"};
  }

  const t = state.targets[hitIndex];
  state.targets.splice(hitIndex, 1);
  const reactionMs = Math.max(0, now - t.bornAt);
  const points = hitPoints(
    {reactionMs, lifetimeMs: t.lifetimeMs, gold: t.gold, streakBefore: state.streak},
    state.cfg,
  );
  state.streak++;
  state.bestStreak = Math.max(state.bestStreak, state.streak);
  state.hits++;
  if (t.gold) state.goldHits++;
  state.reactions.push(reactionMs);
  state.score += points;
  emit(state, {type: "hit", id: t.id, x: t.x, y: t.y, r: t.r, gold: t.gold, points, reactionMs, streak: state.streak});
  // Reward a hit with a quicker refill.
  state.nextSpawnAt = Math.min(state.nextSpawnAt, now + 60);
  return {kind: "hit", points, reactionMs, gold: t.gold};
}

/** Operator abort: end the current round immediately and go back to attract. */
export function abortToAttract(state, now) {
  resetRound(state);
  state.now = now;
  setPhase(state, "attract", now);
}

/** Booth skill grade from the result. */
export function gradeFor(result) {
  if (!result) return "";
  const acc = result.accuracy;
  const rt = result.avgReactionMs ?? 9999;
  if (result.hits >= 45 && acc >= 0.9 && rt <= 520) return "S";
  if (result.hits >= 35 && acc >= 0.85 && rt <= 650) return "A";
  if (result.hits >= 25 && acc >= 0.75) return "B";
  if (result.hits >= 12) return "C";
  return "D";
}
