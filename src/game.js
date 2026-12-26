// Sky's The Limit — browser front end: rendering, input, audio, booth operator panel.
import {
  createGame, startRound, update, click, drainEvents, abortToAttract,
  timeLeftMs, roundProgress, gradeFor, sanitizeName,
} from "./engine.js";
import {
  loadBoard, saveBoard, addEntry, countRound, loadSettings, saveSettings,
  safeStorage, dayKey, toCsv, CHANNEL,
} from "./leaderboard.js";

const storage = safeStorage();
const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d");
const $ = (id) => document.getElementById(id);

const ui = {
  overlay: $("overlay"),
  attract: $("screen-attract"),
  results: $("screen-results"),
  operator: $("screen-operator"),
  tag: $("tag-input"),
  saveBtn: $("save-score"),
  skipBtn: $("skip-score"),
  savedMsg: $("saved-msg"),
  keyboard: $("keyboard"),
  attractBoard: $("attract-board"),
  resultsBoard: $("results-board"),
  hud: $("hud"),
};

let settings = loadSettings(storage);
let board = loadBoard(storage, dayKey(), settings.dailyReset);
const params = new URLSearchParams(location.search);
const seedParam = Number(params.get("seed"));
const game = createGame({
  seed: Number.isFinite(seedParam) && seedParam > 0 ? seedParam : (Date.now() % 2147483647),
  roundMs: settings.roundSeconds * 1000,
});

let channel = null;
try { channel = new BroadcastChannel(CHANNEL); } catch { channel = null; }

function refreshBoard() {
  board = loadBoard(storage, dayKey(), settings.dailyReset);
  renderBoards();
}

window.addEventListener("storage", (e) => {
  if (e.key === null || e.key === "skysthelimit.leaderboard.v1") refreshBoard();
});
if (channel) channel.onmessage = () => refreshBoard();

function broadcast() {
  if (channel) { try { channel.postMessage({type: "update", at: Date.now()}); } catch { /* closed */ } }
}

// ---------- Audio (generated, no audio files) ----------
let audioCtx = null;

function tone(freq, dur = 0.08, type = "sine", gain = 0.08, slideTo = null) {
  if (!settings.sound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  } catch { /* audio unavailable */ }
}

// ---------- Layout ----------
let scale = 1, offX = 0, offY = 0, dpr = 1;

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth, h = window.innerHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = w + "px";
  canvas.style.height = h + "px";
  scale = Math.min(w / game.cfg.width, h / game.cfg.height);
  offX = (w - game.cfg.width * scale) / 2;
  offY = (h - game.cfg.height * scale) / 2;
}

window.addEventListener("resize", resize);
resize();

function toLogical(clientX, clientY) {
  return {x: (clientX - offX) / scale, y: (clientY - offY) / scale};
}

// ---------- Visual effects ----------
const particles = [];
const floaters = [];
const ripples = [];
const stars = Array.from({length: 140}, (_, i) => ({
  x: (i * 977) % 1600, y: (i * 613) % 900, r: 0.6 + ((i * 37) % 10) / 7, p: (i % 10) / 10,
}));

function burst(x, y, color, n = 16) {
  for (let i = 0; i < n; i++) {
    const a = (Math.PI * 2 * i) / n + Math.random() * 0.3;
    const sp = 120 + Math.random() * 260;
    particles.push({
      x,
      y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp,
      life: 0.5 + Math.random() * 0.3,
      age: 0,
      color,
      r: 3 + Math.random() * 4
    });
  }
}

// ---------- Input ----------
let pointer = {x: -100, y: -100, visible: false};
let savedThisRound = false;
let lastCountdownBeep = null;

function handlePress(clientX, clientY) {
  if (!ui.operator.hidden) return;
  const now = performance.now();
  if (game.phase === "results") return; // results use buttons / keyboard
  const p = toLogical(clientX, clientY);
  const res = click(game, p.x, p.y, now);
  if (res.kind === "start") {
    savedThisRound = false;
    tone(440, 0.12, "triangle", 0.06, 660);
  } else if (res.kind === "miss") {
    ripples.push({x: p.x, y: p.y, age: 0, life: 0.35, color: "#ff5d73"});
    tone(140, 0.12, "sawtooth", 0.05, 90);
  }
  syncScreens();
}

canvas.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  handlePress(e.clientX, e.clientY);
});
canvas.addEventListener("pointermove", (e) => {
  const p = toLogical(e.clientX, e.clientY);
  pointer = {x: p.x, y: p.y, visible: e.pointerType !== "touch"};
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

// Keyboard tag entry (works with booth keyboards without touching the input).
window.addEventListener("keydown", (e) => {
  if (e.key === "F2" || (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "o")) {
    e.preventDefault();
    toggleOperator();
    return;
  }
  if (e.key === "F11") return;
  if (!ui.operator.hidden) {
    if (e.key === "Escape") toggleOperator(false);
    return;
  }
  const now = performance.now();
  if (game.phase === "attract" && (e.key === " " || e.key === "Enter")) {
    e.preventDefault();
    startRound(game, now);
    savedThisRound = false;
    syncScreens();
    return;
  }
  if (game.phase === "results") {
    if (savedThisRound) {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        startRound(game, now);
        savedThisRound = false;
        syncScreens();
      }
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      saveScore();
    } else if (e.key === "Escape") {
      e.preventDefault();
      skipScore();
    } else if (e.key === "Backspace") {
      e.preventDefault();
      ui.tag.value = ui.tag.value.slice(0, -1);
    } else if (/^[a-z0-9 _-]$/i.test(e.key) && document.activeElement !== ui.tag) {
      ui.tag.value = (ui.tag.value + e.key.toUpperCase()).slice(0, 12);
    }
    return;
  }
  if ((game.phase === "playing" || game.phase === "countdown") && e.key === "Escape") {
    abortToAttract(game, now);
    syncScreens();
  }
});

// ---------- Screens ----------
function show(el, on) { el.hidden = !on; }

function syncScreens() {
  const ph = game.phase;
  show(ui.attract, ph === "attract");
  show(ui.results, ph === "results");
  ui.overlay.classList.toggle("active", ph === "attract" || ph === "results" || !ui.operator.hidden);
  ui.hud.hidden = !(ph === "playing" || ph === "countdown");
  document.body.dataset.phase = ph;
  if (ph === "results") fillResults();
  if (ph === "attract") renderBoards();
}

let resultsFilledFor = -1;

function fillResults() {
  if (resultsFilledFor === game.roundsPlayed) return;
  resultsFilledFor = game.roundsPlayed;
  const r = game.lastResult;
  if (!r) return;
  $("res-score").textContent = r.score.toLocaleString("en-US");
  $("res-grade").textContent = gradeFor(r);
  $("res-grade").dataset.grade = gradeFor(r);
  $("res-hits").textContent = String(r.hits);
  $("res-acc").textContent = Math.round(r.accuracy * 100) + "%";
  $("res-react").textContent = r.avgReactionMs == null ? "—" : r.avgReactionMs + " ms";
  $("res-best").textContent = r.bestReactionMs == null ? "—" : r.bestReactionMs + " ms";
  $("res-streak").textContent = String(r.bestStreak);
  $("res-gold").textContent = String(r.goldHits);
  ui.tag.value = "";
  ui.savedMsg.textContent = "";
  savedThisRound = false;
  $("tag-row").hidden = false;
  setTimeout(() => { if (game.phase === "results") ui.tag.focus({preventScroll: true}); }, 50);
  tone(523, 0.15, "triangle", 0.07);
  setTimeout(() => tone(784, 0.25, "triangle", 0.07), 140);
  renderBoards();
}

function saveScore() {
  if (savedThisRound || !game.lastResult) return;
  const r = game.lastResult;
  refreshBoard();
  const out = addEntry(board, {
    name: sanitizeName(ui.tag.value),
    score: r.score,
    accuracy: r.accuracy,
    avgReactionMs: r.avgReactionMs,
    grade: gradeFor(r),
    at: Date.now(),
  });
  board = out.board;
  saveBoard(storage, board);
  broadcast();
  savedThisRound = true;
  $("tag-row").hidden = true;
  ui.savedMsg.textContent = out.rank
    ? `Saved! ${sanitizeName(ui.tag.value)} is #${out.rank} on today's board.`
    : "Saved! Keep practicing to crack the top 10.";
  renderBoards(out.rank ? sanitizeName(ui.tag.value) : null, r.score);
  tone(660, 0.1, "sine", 0.07, 990);
}

function skipScore() {
  if (savedThisRound) return;
  refreshBoard();
  board = countRound(board);
  saveBoard(storage, board);
  broadcast();
  savedThisRound = true;
  $("tag-row").hidden = true;
  ui.savedMsg.textContent = "Press Space or tap Play again.";
}

ui.saveBtn.addEventListener("click", saveScore);
ui.skipBtn.addEventListener("click", skipScore);
$("play-again").addEventListener("click", () => {
  if (!savedThisRound) skipScore();
  startRound(game, performance.now());
  savedThisRound = false;
  syncScreens();
});
$("start-btn").addEventListener("click", () => {
  startRound(game, performance.now());
  savedThisRound = false;
  syncScreens();
});
ui.tag.addEventListener("input", () => {
  const pos = ui.tag.selectionStart;
  ui.tag.value = ui.tag.value.toUpperCase().replace(/[^A-Z0-9 _-]/g, "").slice(0, 12);
  try { ui.tag.setSelectionRange(pos, pos); } catch { /* ignore */ }
});

// On-screen keyboard for touch booths.
const KEYS = ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM", "1234567890"];
for (const row of KEYS) {
  const div = document.createElement("div");
  div.className = "krow";
  for (const ch of row) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = ch;
    b.addEventListener("click", () => { ui.tag.value = (ui.tag.value + ch).slice(0, 12); });
    div.appendChild(b);
  }
  ui.keyboard.appendChild(div);
}
$("key-back").addEventListener("click", () => { ui.tag.value = ui.tag.value.slice(0, -1); });
$("key-clear").addEventListener("click", () => { ui.tag.value = ""; });

function boardHtml(entries, highlightName = null, highlightScore = null) {
  if (!entries.length) return '<li class="empty">No scores yet today. Be the first!</li>';
  return entries.map((e, i) => {
    const hl = highlightName && e.name === highlightName && e.score === highlightScore ? " hl" : "";
    const rt = e.avgReactionMs == null ? "—" : e.avgReactionMs + " ms";
    return `<li class="brow${hl}"><span class="rk">${i + 1}</span><span class="nm">${escapeHtml(e.name)}</span><span class="rt">${rt}</span><span class="sc">${e.score.toLocaleString("en-US")}</span></li>`;
  }).join("");
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function renderBoards(highlightName = null, highlightScore = null) {
  ui.attractBoard.innerHTML = boardHtml(board.entries.slice(0, 5));
  ui.resultsBoard.innerHTML = boardHtml(board.entries.slice(0, 5), highlightName, highlightScore);
  $("rounds-today").textContent = String(board.roundsToday || 0);
}

// ---------- Operator panel ----------
function toggleOperator(force) {
  const open = force === undefined ? ui.operator.hidden : force;
  ui.operator.hidden = !open;
  if (open) {
    $("op-round").value = String(settings.roundSeconds);
    $("op-daily").checked = settings.dailyReset;
    $("op-sound").checked = settings.sound;
    $("op-booth").value = settings.boothName;
    $("op-stats").textContent = `Rounds today: ${board.roundsToday || 0} · Scores on board: ${board.entries.length} · Day: ${board.day}`;
  }
  syncScreens();
}

$("op-save").addEventListener("click", () => {
  settings = {
    ...settings,
    roundSeconds: Number($("op-round").value),
    dailyReset: $("op-daily").checked,
    sound: $("op-sound").checked,
    boothName: $("op-booth").value.trim().slice(0, 32) || "BOOTH LEADERBOARD",
  };
  saveSettings(storage, settings);
  game.roundMs = settings.roundSeconds * 1000;
  refreshBoard();
  toggleOperator(false);
});
$("op-close").addEventListener("click", () => toggleOperator(false));
$("op-reset").addEventListener("click", () => {
  if (!confirm("Clear today's leaderboard? This cannot be undone.")) return;
  board = {version: 1, day: dayKey(), entries: [], roundsToday: 0};
  saveBoard(storage, board);
  broadcast();
  renderBoards();
  $("op-stats").textContent = "Leaderboard cleared.";
});
$("op-export").addEventListener("click", () => {
  const blob = new Blob([toCsv(board)], {type: "text/csv"});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `skys-the-limit-${board.day}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$("op-board").addEventListener("click", () => {
  window.open("leaderboard.html", "stl-leaderboard", "popup,width=1280,height=720");
});
$("op-full").addEventListener("click", () => {
  if (document.fullscreenElement) void document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
});
$("op-attract").addEventListener("click", () => {
  abortToAttract(game, performance.now());
  toggleOperator(false);
});
$("operator-btn").addEventListener("click", () => toggleOperator());

// ---------- Rendering ----------
const COLORS = {
  bgTop: "#070b1d",
  bgBottom: "#101a3d",
  ring: "#4cc9ff",
  ringInner: "#0b2a4a",
  gold: "#ffc857",
  text: "#eaf2ff",
};

function drawBackground(now) {
  const g = ctx.createLinearGradient(0, 0, 0, game.cfg.height);
  g.addColorStop(0, COLORS.bgTop);
  g.addColorStop(1, COLORS.bgBottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, game.cfg.width, game.cfg.height);
  // soft nebula glows
  const glow = (x, y, r, c) => {
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, c);
    rg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rg;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  glow(300, 250, 520, "rgba(76,201,255,0.10)");
  glow(1300, 700, 600, "rgba(140,92,255,0.12)");
  for (const s of stars) {
    const tw = 0.45 + 0.55 * Math.abs(Math.sin(now / 1400 + s.p * 6.28));
    ctx.globalAlpha = tw * 0.8;
    ctx.fillStyle = "#dbe9ff";
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // horizon grid for depth
  ctx.strokeStyle = "rgba(120,170,255,0.08)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 16; i++) {
    const x = (game.cfg.width / 16) * i;
    ctx.beginPath();
    ctx.moveTo(x, game.cfg.height);
    ctx.lineTo(game.cfg.width / 2 + (x - game.cfg.width / 2) * 0.35, game.cfg.height * 0.72);
    ctx.stroke();
  }
}

function drawTarget(t, now) {
  const age = now - t.bornAt;
  const life = Math.max(0, 1 - age / t.lifetimeMs);
  const pop = Math.min(1, age / 120);
  const r = t.r * (0.6 + 0.4 * pop);
  const main = t.gold ? COLORS.gold : COLORS.ring;

  ctx.save();
  ctx.translate(t.x, t.y);
  // outer lifetime ring
  ctx.lineWidth = Math.max(4, r * 0.1);
  ctx.strokeStyle = "rgba(255,255,255,0.14)";
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.18, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = life < 0.3 ? "#ff5d73" : main;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.18, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * life);
  ctx.stroke();

  // body
  const body = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
  if (t.gold) {
    body.addColorStop(0, "#fff4cf");
    body.addColorStop(0.45, "#ffc857");
    body.addColorStop(1, "#b8741a");
  } else {
    body.addColorStop(0, "#e8fbff");
    body.addColorStop(0.45, "#3fb8f5");
    body.addColorStop(1, "#144a86");
  }
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // rings
  ctx.strokeStyle = "rgba(7,11,29,0.55)";
  ctx.lineWidth = Math.max(2, r * 0.07);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.66, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = t.gold ? "#5a3400" : "#06203d";
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = t.gold ? "#fff4cf" : "#e8fbff";
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.12, 0, Math.PI * 2);
  ctx.fill();

  if (t.gold) {
    ctx.fillStyle = "#5a3400";
    ctx.font = `800 ${Math.round(r * 0.42)}px "Albert Sans", system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
  }
  ctx.restore();
}

function drawCrosshair() {
  if (!pointer.visible || game.phase === "attract") return;
  const {x, y} = pointer;
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(x, y, 16, 0, Math.PI * 2);
  ctx.stroke();
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    ctx.beginPath();
    ctx.moveTo(x + dx * 9, y + dy * 9);
    ctx.lineTo(x + dx * 26, y + dy * 26);
    ctx.stroke();
  }
  ctx.fillStyle = "#ffc857";
  ctx.beginPath();
  ctx.arc(x, y, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawHud(now) {
  if (game.phase !== "playing" && game.phase !== "countdown") return;
  const left = timeLeftMs(game, now);
  const secs = Math.ceil(left / 1000);
  ctx.save();
  ctx.fillStyle = "rgba(5,8,22,0.55)";
  ctx.fillRect(0, 0, game.cfg.width, 96);
  ctx.font = '700 30px "Albert Sans", system-ui, sans-serif';
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#9fb4dd";
  ctx.textAlign = "left";
  ctx.fillText("SCORE", 40, 34);
  ctx.fillStyle = COLORS.text;
  ctx.font = '800 44px "Albert Sans", system-ui, sans-serif';
  ctx.fillText(game.score.toLocaleString("en-US"), 40, 70);

  ctx.textAlign = "center";
  ctx.fillStyle = secs <= 10 && game.phase === "playing" ? "#ff5d73" : COLORS.text;
  ctx.font = '800 60px "Albert Sans", system-ui, sans-serif';
  ctx.fillText(String(secs), game.cfg.width / 2, 50);

  ctx.textAlign = "right";
  ctx.fillStyle = "#9fb4dd";
  ctx.font = '700 30px "Albert Sans", system-ui, sans-serif';
  ctx.fillText("STREAK", game.cfg.width - 40, 34);
  ctx.fillStyle = game.streak >= 6 ? COLORS.gold : COLORS.text;
  ctx.font = '800 44px "Albert Sans", system-ui, sans-serif';
  const mult = Math.min(3, 1 + 0.25 * Math.floor(game.streak / 3));
  ctx.fillText(`${game.streak}  ×${mult.toFixed(2).replace(/\.?0+$/, "")}`, game.cfg.width - 40, 70);

  // progress bar
  const p = roundProgress(game, now);
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.fillRect(0, 96, game.cfg.width, 6);
  ctx.fillStyle = COLORS.ring;
  ctx.fillRect(0, 96, game.cfg.width * p, 6);
  ctx.restore();
}

function drawCountdown(now) {
  if (game.phase !== "countdown") return;
  const remain = game.cfg.countdownMs - (now - game.phaseStartedAt);
  const n = Math.max(1, Math.ceil(remain / 1000));
  if (lastCountdownBeep !== n) {
    lastCountdownBeep = n;
    tone(n === 1 ? 880 : 520, 0.12, "square", 0.05);
  }
  const frac = (remain % 1000) / 1000;
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = COLORS.text;
  ctx.globalAlpha = 0.35 + 0.65 * frac;
  ctx.font = `900 ${Math.round(220 + 60 * frac)}px "Albert Sans", system-ui, sans-serif`;
  ctx.fillText(String(n), game.cfg.width / 2, game.cfg.height / 2 - 20);
  ctx.globalAlpha = 1;
  ctx.font = '700 40px "Albert Sans", system-ui, sans-serif';
  ctx.fillStyle = "#9fb4dd";
  ctx.fillText("Click the targets. Gold ones are worth 3×.", game.cfg.width / 2, game.cfg.height / 2 + 170);
  ctx.restore();
}

function drawEffects(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.age += dt;
    if (p.age >= p.life) {
      particles.splice(i, 1);
      continue;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 300 * dt;
    ctx.globalAlpha = 1 - p.age / p.life;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = floaters.length - 1; i >= 0; i--) {
    const f = floaters[i];
    f.age += dt;
    if (f.age >= f.life) {
      floaters.splice(i, 1);
      continue;
    }
    ctx.globalAlpha = 1 - f.age / f.life;
    ctx.fillStyle = f.color;
    ctx.font = '800 40px "Albert Sans", system-ui, sans-serif';
    ctx.textAlign = "center";
    ctx.fillText(f.text, f.x, f.y - f.age * 90);
  }
  for (let i = ripples.length - 1; i >= 0; i--) {
    const r = ripples[i];
    r.age += dt;
    if (r.age >= r.life) {
      ripples.splice(i, 1);
      continue;
    }
    const k = r.age / r.life;
    ctx.globalAlpha = 1 - k;
    ctx.strokeStyle = r.color;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(r.x, r.y, 12 + k * 36, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(r.x - 10, r.y - 10);
    ctx.lineTo(r.x + 10, r.y + 10);
    ctx.moveTo(r.x + 10, r.y - 10);
    ctx.lineTo(r.x - 10, r.y + 10);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function consumeEvents() {
  for (const ev of drainEvents(game)) {
    if (ev.type === "hit") {
      burst(ev.x, ev.y, ev.gold ? COLORS.gold : "#7fe3ff", ev.gold ? 26 : 16);
      floaters.push({
        x: ev.x,
        y: ev.y - ev.r,
        text: "+" + ev.points,
        color: ev.gold ? COLORS.gold : "#eaf2ff",
        age: 0,
        life: 0.8
      });
      tone(ev.gold ? 1040 : 620 + Math.min(ev.streak, 12) * 30, 0.07, "sine", 0.07);
    } else if (ev.type === "expire") {
      ripples.push({x: ev.x, y: ev.y, age: 0, life: 0.4, color: "rgba(255,255,255,0.35)"});
    } else if (ev.type === "phase") {
      if (ev.phase === "playing") {
        tone(1200, 0.2, "square", 0.05);
        lastCountdownBeep = null;
      }
      syncScreens();
    }
  }
}

let lastFrame = performance.now();
let lastPhase = game.phase;

function frame(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  update(game, now);
  consumeEvents();
  if (game.phase !== lastPhase) {
    lastPhase = game.phase;
    syncScreens();
  }
  // Day rollover check for daily boards (cheap, once per frame is fine).
  if (settings.dailyReset && board.day !== dayKey()) refreshBoard();

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#03050f";
  ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offX, dpr * offY);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, game.cfg.width, game.cfg.height);
  ctx.clip();
  drawBackground(now);
  if (game.phase === "playing") {
    for (const t of game.targets) drawTarget(t, now);
  }
  drawEffects(dt);
  drawHud(now);
  drawCountdown(now);
  drawCrosshair();
  ctx.restore();
  requestAnimationFrame(frame);
}

// Attract-mode demo: drifting target outlines behind the menu, purely decorative.
renderBoards();
syncScreens();
requestAnimationFrame(frame);

// Expose a tiny debug hook for automated browser tests (read-only snapshots).
window.__stl = {
  snapshot: () => ({
    phase: game.phase,
    score: game.score,
    hits: game.hits,
    misses: game.misses,
    streak: game.streak,
    roundsPlayed: game.roundsPlayed,
    targets: game.targets.map((t) => ({id: t.id, x: t.x, y: t.y, r: t.r, gold: t.gold})),
    lastResult: game.lastResult,
    particles: particles.length,
    floaters: floaters.length,
  }),
  toClient: (x, y) => ({x: x * scale + offX, y: y * scale + offY}),
  board: () => loadBoard(storage, dayKey(), settings.dailyReset),
};
