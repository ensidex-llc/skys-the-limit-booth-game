// Second-monitor leaderboard display. Reads the same local storage as the game.
import {loadBoard, loadSettings, safeStorage, dayKey, CHANNEL} from "./leaderboard.js";

const storage = safeStorage();
const list = document.getElementById("lb-list");
let previousTop = null;
let previousHtml = null;

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function render() {
  const settings = loadSettings(storage);
  const board = loadBoard(storage, dayKey(), settings.dailyReset);
  document.getElementById("lb-title").textContent = settings.boothName;
  document.getElementById("lb-day").textContent = board.day;
  document.getElementById("lb-rounds").textContent = String(board.roundsToday || 0);
  document.getElementById("lb-top").textContent = (board.entries[0]?.score ?? 0).toLocaleString("en-US");
  const rows = [];
  for (let i = 0; i < 10; i++) {
    const e = board.entries[i];
    if (!e) {
      rows.push(`<li class="lb-row empty-row"><span class="rk">${i + 1}</span><span class="nm">—</span><span class="gr"></span><span class="ac"></span><span class="rt"></span><span class="sc"></span></li>`);
      continue;
    }
    rows.push(
      `<li class="lb-row rank-${i + 1}"><span class="rk">${i + 1}</span><span class="nm">${esc(e.name)}</span>` +
      `<span class="gr" data-grade="${esc(e.grade)}">${esc(e.grade)}</span>` +
      `<span class="ac">${Math.round(e.accuracy * 100)}%</span>` +
      `<span class="rt">${e.avgReactionMs == null ? "—" : e.avgReactionMs + " ms"}</span>` +
      `<span class="sc">${e.score.toLocaleString("en-US")}</span></li>`,
    );
  }
  const topKey = board.entries[0] ? board.entries[0].name + ":" + board.entries[0].score : null;
  // Only touch the DOM when something changed, so the 1.5 s fallback refresh
  // does not restart the row entrance animation (which made rows flicker).
  const html = rows.join("");
  const changed = html !== previousHtml;
  if (changed) {
    list.innerHTML = html;
    previousHtml = html;
  }
  if (changed && previousTop !== null && topKey !== previousTop) {
    list.firstElementChild?.classList.add("flash");
  }
  previousTop = topKey;
}

window.addEventListener("storage", render);
try { new BroadcastChannel(CHANNEL).onmessage = render; } catch { /* not supported */ }
setInterval(render, 1500); // fallback refresh + daily rollover
render();
window.__stlBoard = {render};
