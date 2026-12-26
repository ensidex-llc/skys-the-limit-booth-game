// Local, offline booth leaderboard. Works with localStorage and syncs
// between the game window and a second-monitor leaderboard window through
// the browser "storage" event and BroadcastChannel. No server, no Wi-Fi.
import {sanitizeName, DEFAULTS} from "./engine.js";

export const STORAGE_KEY = "skysthelimit.leaderboard.v1";
export const SETTINGS_KEY = "skysthelimit.settings.v1";
export const CHANNEL = "skysthelimit.leaderboard";

export const DEFAULT_SETTINGS = Object.freeze({
  roundSeconds: 60,
  dailyReset: true,
  sound: true,
  boothName: "BOOTH LEADERBOARD",
});

/** Local calendar day key, YYYY-MM-DD, in the machine's own time zone. */
export function dayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function safeParse(json) {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function emptyBoard(day = dayKey()) {
  return {version: 1, day, entries: [], roundsToday: 0};
}

/** Validate and normalize whatever was stored. Corrupt data yields an empty board. */
export function normalizeBoard(raw, today = dayKey(), dailyReset = true) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.entries)) return emptyBoard(today);
  if (dailyReset && raw.day !== today) return emptyBoard(today);
  const entries = raw.entries
    .filter((e) => e && typeof e === "object" && Number.isFinite(e.score) && e.score >= 0)
    .map((e) => ({
      name: sanitizeName(e.name),
      score: Math.round(e.score),
      accuracy: Number.isFinite(e.accuracy) ? Math.min(1, Math.max(0, e.accuracy)) : 0,
      avgReactionMs: Number.isFinite(e.avgReactionMs) ? Math.round(e.avgReactionMs) : null,
      grade: typeof e.grade === "string" ? e.grade.slice(0, 1) : "",
      at: Number.isFinite(e.at) ? e.at : 0,
    }));
  sortEntries(entries);
  return {
    version: 1,
    day: typeof raw.day === "string" ? raw.day : today,
    entries: entries.slice(0, DEFAULTS.leaderboardSize),
    roundsToday: Number.isFinite(raw.roundsToday) ? raw.roundsToday : entries.length,
  };
}

function sortEntries(entries) {
  entries.sort((a, b) => b.score - a.score || (a.avgReactionMs ?? 1e9) - (b.avgReactionMs ?? 1e9) || a.at - b.at);
}

export function loadBoard(storage, today = dayKey(), dailyReset = true) {
  const raw = safeParse(storage.getItem(STORAGE_KEY));
  return normalizeBoard(raw, today, dailyReset);
}

export function saveBoard(storage, board) {
  storage.setItem(STORAGE_KEY, JSON.stringify(board));
}

/**
 * Insert a result. Returns { board, rank } where rank is 1-based, or null if
 * the score did not make the top list.
 */
export function addEntry(board, entry, size = DEFAULTS.leaderboardSize) {
  const item = {
    name: sanitizeName(entry.name),
    score: Math.max(0, Math.round(entry.score)),
    accuracy: Number.isFinite(entry.accuracy) ? entry.accuracy : 0,
    avgReactionMs: Number.isFinite(entry.avgReactionMs) ? Math.round(entry.avgReactionMs) : null,
    grade: entry.grade || "",
    at: Number.isFinite(entry.at) ? entry.at : Date.now(),
  };
  const entries = [...board.entries, item];
  sortEntries(entries);
  const rank = entries.indexOf(item) + 1;
  const next = {...board, entries: entries.slice(0, size), roundsToday: (board.roundsToday || 0) + 1};
  return {board: next, rank: rank <= size ? rank : null};
}

/** Count a finished round that was not saved to the board (player skipped the tag). */
export function countRound(board) {
  return {...board, roundsToday: (board.roundsToday || 0) + 1};
}

export function loadSettings(storage) {
  const raw = safeParse(storage.getItem(SETTINGS_KEY));
  const src = raw && typeof raw === "object" ? raw : {};
  const round = Number(src.roundSeconds ?? DEFAULT_SETTINGS.roundSeconds);
  return {
    roundSeconds: [45, 60, 90].includes(round) ? round : 60,
    dailyReset: Boolean(src.dailyReset ?? DEFAULT_SETTINGS.dailyReset),
    sound: Boolean(src.sound ?? DEFAULT_SETTINGS.sound),
    boothName: String(src.boothName || DEFAULT_SETTINGS.boothName).slice(0, 32),
  };
}

export function saveSettings(storage, settings) {
  storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

/** CSV export for booth staff (opens in any spreadsheet). */
export function toCsv(board) {
  const esc = (v) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [["rank", "name", "score", "accuracy_pct", "avg_reaction_ms", "grade", "day"]];
  board.entries.forEach((e, i) => {
    rows.push([i + 1, e.name, e.score, Math.round(e.accuracy * 100), e.avgReactionMs ?? "", e.grade, board.day]);
  });
  return rows.map((r) => r.map(esc).join(",")).join("\n") + "\n";
}

/** In-memory Storage fallback when localStorage is blocked (private mode, kiosk policies). */
export function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

export function safeStorage() {
  try {
    const s = globalThis.localStorage;
    const probe = "__stl_probe__";
    s.setItem(probe, "1");
    s.removeItem(probe);
    return s;
  } catch {
    return memoryStorage();
  }
}
