// Headless browser verification for Sky's The Limit.
// Usage: node tests/browser-check.mjs [baseUrl]
import {
  chromium
} from "/var/tmp/sand-playwright-runtime/097e896913a4f90170ef6d4e5d9aa6cd/node_modules/playwright-core/index.mjs";
import fs from "node:fs";
import path from "node:path";

const base = process.argv[2] || "http://127.0.0.1:18791";
const outDir = path.resolve("submission/screenshots");
fs.mkdirSync(outDir, {recursive: true});
const prefix = process.argv[3] || "";

const errors = [];
const checks = [];

function check(name, ok, detail = "") {
  checks.push({name, ok: !!ok, detail});
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  [" + detail + "]" : ""));
}

function watch(page, label) {
  page.on("console", (m) => { if (m.type() === "error") errors.push(label + " console: " + m.text()); });
  page.on("pageerror", (e) => errors.push(label + " pageerror: " + e.message));
  page.on("requestfailed", (r) => errors.push(label + " requestfailed: " + r.url()));
  page.on("response", (r) => { if (r.status() >= 400) errors.push(label + " HTTP " + r.status() + " " + r.url()); });
}

const snap = (page) => page.evaluate(() => window.__stl.snapshot());

async function shot(page, name) { await page.screenshot({path: path.join(outDir, prefix + name)}); }

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"]
});
const ctx = await browser.newContext({
  viewport: {width: 1920, height: 1080},
  deviceScaleFactor: 1,
  acceptDownloads: true
});

// Second-screen leaderboard opened first (same browser context = same origin storage).
const board = await ctx.newPage();
watch(board, "leaderboard");
await board.goto(base + "/leaderboard.html", {waitUntil: "networkidle"});
await board.waitForTimeout(300);
check("leaderboard.html loads with 10 rows", (await board.locator("#lb-list .lb-row").count()) === 10);
const fontOk = await board.evaluate(async () => {
  await document.fonts.ready;
  return document.fonts.check('700 20px "Albert Sans"');
});
check("Albert Sans bundled font loads", fontOk);
await shot(board, "05-leaderboard-before.png");

const page = await ctx.newPage();
watch(page, "game");
await page.goto(base + "/?seed=2027", {waitUntil: "networkidle"});
await page.waitForTimeout(500);
check("game starts on attract screen", (await snap(page)).phase === "attract" && await page.locator("#screen-attract").isVisible());
await shot(page, "01-attract.png");

// Gear button must be clickable on the start screen (above the start overlay).
const gearHit = await page.evaluate(() => {
  const b = document.getElementById("operator-btn").getBoundingClientRect();
  const el = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
  return el ? (el.id || el.closest("#operator-btn")?.id || el.tagName) : null;
});
check("gear button is the top element at its position on start screen", gearHit === "operator-btn", "hit " + gearHit);
let gearClicked = true;
try {
  await page.click("#operator-btn", {timeout: 4000});
} catch {
  gearClicked = false;
}
await page.waitForTimeout(300);
check("gear button click on start screen opens operator panel", gearClicked && await page.locator("#screen-operator").isVisible());
await shot(page, "13-operator-from-start-screen.png");
await page.keyboard.press("Escape");
await page.waitForTimeout(200);
check("operator panel closes back to start screen", !(await page.locator("#screen-operator").isVisible()) && (await snap(page)).phase === "attract" && await page.locator("#screen-attract").isVisible());

// Second-screen leaderboard must not flicker: the 1.5 s fallback refresh must not
// rebuild the rows (which would restart their entrance animation).
await board.evaluate(() => {
  window.__lbMut = 0;
  window.__lbObs = new MutationObserver((recs) => { window.__lbMut += recs.length; });
  window.__lbObs.observe(document.getElementById("lb-list"), {childList: true, subtree: true, characterData: true, attributes: true});
  window.__lbFirstRow = document.querySelector("#lb-list .lb-row");
  window.__lbAnim0 = document.querySelector("#lb-list .lb-row")?.getAnimations()[0]?.currentTime ?? null;
});
await board.waitForTimeout(5000); // > 3 fallback refresh ticks
const idle = await board.evaluate(() => ({
  mutations: window.__lbMut,
  sameNode: window.__lbFirstRow === document.querySelector("#lb-list .lb-row"),
  animBefore: window.__lbAnim0,
  animAfter: document.querySelector("#lb-list .lb-row")?.getAnimations()[0]?.currentTime ?? null,
}));
check("leaderboard idle 5 s: no DOM rebuilds (no flicker)", idle.mutations === 0 && idle.sameNode, "mutations " + idle.mutations + ", same row node " + idle.sameNode);

// Start via the Play button.
await page.click("#start-btn");
check("Play button starts countdown", (await snap(page)).phase === "countdown");
await page.waitForTimeout(1200);
await shot(page, "02-countdown.png");
await page.waitForFunction(() => window.__stl.snapshot().phase === "playing", null, {timeout: 6000});
check("countdown leads into playing", true);

// Play: click targets through the debug hook's coordinate mapping; occasional miss.
let missDone = false;
const t0 = Date.now();
let midShot = false;
while (Date.now() - t0 < 70000) {
  const s = await snap(page);
  if (s.phase === "results") break;
  if (!midShot && Date.now() - t0 > 15000) {
    await shot(page, "03-gameplay.png");
    midShot = true;
  }
  if (!missDone && Date.now() - t0 > 8000) {
    const c = await page.evaluate(() => window.__stl.toClient(20, 880));
    await page.mouse.click(c.x, c.y);
    missDone = true;
  }
  const target = s.targets[0];
  if (target) {
    const c = await page.evaluate(([x, y]) => window.__stl.toClient(x, y), [target.x, target.y]);
    await page.mouse.click(c.x, c.y);
  }
  await page.waitForTimeout(40);
}
const end = await snap(page);
check("round ends on results screen", end.phase === "results" && await page.locator("#screen-results").isVisible(), "score " + (end.lastResult && end.lastResult.score));
check("player scored points by clicking targets", end.lastResult && end.lastResult.hits > 10, "hits " + (end.lastResult && end.lastResult.hits));
check("miss click registered", end.lastResult && end.lastResult.misses >= 1, "misses " + (end.lastResult && end.lastResult.misses));
const grade = await page.locator("#res-grade").textContent();
check("grade shown", /^[SABCD]$/.test(grade.trim()), "grade " + grade);
await page.waitForTimeout(700);
await shot(page, "04-results.png");

// Tag entry with the on-screen keyboard.
for (const ch of ["T", "A", "R", "E", "Q"]) {
  await page.locator("#keyboard button", {hasText: new RegExp("^" + ch + "$")}).first().click();
}
await page.locator("#keyboard button", {hasText: /^Q$/}).first().click();
await page.click("#key-back");
check("on-screen keyboard types and deletes", (await page.inputValue("#tag-input")) === "TAREQ", await page.inputValue("#tag-input"));
await page.click("#save-score");
const saved = await page.locator("#saved-msg").textContent();
check("score saved to leaderboard", /Saved!/.test(saved), saved);
await page.waitForTimeout(500);
await shot(page, "06-results-saved.png");

// Second screen sync through BroadcastChannel / storage.
await board.waitForFunction(() => document.querySelector("#lb-list .lb-row .nm")?.textContent === "TAREQ", null, {timeout: 5000}).catch(() => {});
const topName = await board.locator("#lb-list .lb-row").first().locator(".nm").textContent();
const topScore = await board.locator("#lb-top").textContent();
check("second-screen leaderboard syncs the saved score", topName === "TAREQ" && topScore.replace(/,/g, "") === String(end.lastResult.score), topName + " " + topScore);
check("rounds today counted on leaderboard", (await board.locator("#lb-rounds").textContent()) === "1");
await shot(board, "07-leaderboard-after-sync.png");

// After the live sync, the board must settle: no rebuilds on later fallback ticks.
await board.evaluate(() => {
  window.__lbMut2 = 0;
  const obs = new MutationObserver((recs) => { window.__lbMut2 += recs.length; });
  obs.observe(document.getElementById("lb-list"), {childList: true, subtree: true, characterData: true, attributes: true});
  window.__lbRow2 = document.querySelector("#lb-list .lb-row");
});
await board.waitForTimeout(5000);
const settled = await board.evaluate(() => ({mutations: window.__lbMut2, sameNode: window.__lbRow2 === document.querySelector("#lb-list .lb-row")}));
check("leaderboard after sync: stays stable for 5 s (no flicker)", settled.mutations === 0 && settled.sameNode, "mutations " + settled.mutations + ", same row node " + settled.sameNode);

// Results top-5 reflects the save.
check("results board shows saved tag", (await page.locator("#results-board").textContent()).includes("TAREQ"));

// Play again resets cleanly.
await page.click("#play-again");
const again = await snap(page);
check("Play again starts a clean round", again.phase === "countdown" && again.score === 0 && again.hits === 0);

// F2 operator panel.
await page.keyboard.press("F2");
await page.waitForTimeout(300);
check("F2 opens operator panel", await page.locator("#screen-operator").isVisible());
await shot(page, "08-operator-panel.png");
await page.selectOption("#op-round", "45");
await page.fill("#op-booth", "CLOUD9 BOOTH");
await page.click("#op-save");
check("operator settings saved and panel closed", !(await page.locator("#screen-operator").isVisible()));
await board.waitForFunction(() => document.getElementById("lb-title").textContent === "CLOUD9 BOOTH", null, {timeout: 5000}).catch(() => {});
check("leaderboard title updates from operator settings", (await board.locator("#lb-title").textContent()) === "CLOUD9 BOOTH", await board.locator("#lb-title").textContent());
await shot(board, "09-leaderboard-custom-title.png");

const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("skysthelimit.settings.v1")));
check("round length 45 persisted", stored && stored.roundSeconds === 45);

// CSV export download.
await page.keyboard.press("F2");
const dl = page.waitForEvent("download", {timeout: 5000}).catch(() => null);
await page.click("#op-export");
const download = await dl;
let csv = "";
if (download) csv = fs.readFileSync(await download.path(), "utf8");
check("CSV export downloads with saved score", csv.startsWith("rank,name,score") && csv.includes("TAREQ"), download ? download.suggestedFilename() : "no download");
if (download) fs.copyFileSync(await download.path(), path.join(outDir, prefix + "export-sample.csv"));

// Esc closes operator; gear button opens it.
await page.keyboard.press("Escape");
check("Escape closes operator panel", !(await page.locator("#screen-operator").isVisible()));
await page.click("#operator-btn");
check("gear button opens operator panel", await page.locator("#screen-operator").isVisible());

// Operator opens second-screen leaderboard in a popup.
const popupP = page.waitForEvent("popup", {timeout: 5000}).catch(() => null);
await page.click("#op-board");
const popup = await popupP;
check("operator opens 2nd-screen leaderboard window", popup && /leaderboard\.html/.test(popup.url()));
if (popup) await popup.close();

// Back to start screen.
await page.click("#op-attract");
check("operator returns to start screen", (await snap(page)).phase === "attract" && await page.locator("#screen-attract").isVisible());
check("attract board shows saved tag", (await page.locator("#attract-board").textContent()).includes("TAREQ"));
await shot(page, "10-attract-with-score.png");

// Touch viewport (tablet booth) smoke check.
const mob = await ctx.newPage();
watch(mob, "tablet");
await mob.setViewportSize({width: 1024, height: 768});
await mob.goto(base + "/", {waitUntil: "networkidle"});
await mob.waitForTimeout(400);
await shot(mob, "11-attract-1024x768.png");
await mob.tap("#start-btn").catch(async () => mob.click("#start-btn"));
check("tablet: start works", (await snap(mob)).phase === "countdown");

// Leaderboard at 1280x720 second screen.
await board.setViewportSize({width: 1280, height: 720});
await board.waitForTimeout(300);
await shot(board, "12-leaderboard-1280x720.png");

check("zero console errors / failed requests", errors.length === 0, errors.join(" | "));
await browser.close();

const passed = checks.filter((c) => c.ok).length;
const summary = {base, passed, total: checks.length, errors, checks, at: new Date().toISOString()};
fs.writeFileSync(path.join(outDir, prefix + "browser-check.json"), JSON.stringify(summary, null, 2));
console.log("\nBrowser checks: " + passed + "/" + checks.length + " passed; console/page errors: " + errors.length);
process.exit(passed === checks.length ? 0 : 1);
