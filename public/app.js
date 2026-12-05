import { initAccounts, accountsEnabled, signedIn, onAccountChange, openAccountDialog, submitScore, describeRank } from "./account.js";
import { isCorrect, findRare } from "./match.js";

// Not a Sprint: the daily quiz run as the London Marathon.
//
// Scoring
// - Every question has a 25-second clock. Type the answer for up to 100 points, falling to 10 at the buzzer.
// - Stuck? Show the four options for half points. Wrong typed guesses can be retried while the clock runs.
// - Pace multiplier: consecutive correct answers score x1.2, then x1.5, then x2. A miss resets it.
// - Joker: chosen before seeing a question. Correct doubles the points; wrong or out of time loses 100.
// - Rare Answer leg: one open question, 30 seconds, one answer. Rarer valid answers score more.
//
// Distance
// - How far you run depends on questions right (typed = 1, using the options = 1/2, the rare answer = 1).
// - 95% right finishes the marathon. 100% right: you're an alien (kept secret from players until it happens).
// - Your points become a finish time: more points, faster time.
const TIME_LIMIT = 25;
const RARE_TIME_LIMIT = 30;
const MAX_POINTS = 100;
const MIN_POINTS = 10;
const STREAK_STEPS = [1, 1.2, 1.5, 2];
const JOKER_PENALTY = 100;
const STATE_VERSION = 3;
const AUTO_ACCEPT_PAUSE_MS = 250; // a correct answer locks in after this pause in typing
const MARATHON_KM = 42.195;
const FINISH_AT = 0.95; // share of questions right needed to finish

// Milestones on the London Marathon route
const MILESTONES = [
  { km: 0, label: "Start", place: "Greenwich" },
  { km: 5, label: "5K", place: "Woolwich" },
  { km: 10, label: "10K", place: "Cutty Sark" },
  { km: 21.1, label: "Half marathon", short: "Half", place: "Tower Bridge" },
  { km: 30, label: "30K", place: "Canary Wharf" },
  { km: 40, label: "40K", place: "Embankment" },
  { km: MARATHON_KM, label: "Marathon", short: "Finish", place: "The Mall" },
];

// One colour per leg of the race
const LEGS = {
  general: "var(--leg-general)",
  picture: "var(--leg-picture)",
  music: "var(--leg-music)",
  rare: "var(--leg-rare)",
};

// Rare Answer ranks: tier 1 is the rarest and best
const TIERS = { 1: "Elite", 2: "Club runner", 3: "Good for age", 4: "Fun runner", 5: "Fancy dress", 6: "Spectator" };

// The crowd's cardboard signs
const SIGNS = {
  right: ["Go on, stranger!", "You're smashing it", "Run like you stole it", "Smartest legs in London", "Brains AND stamina", "Pace on!", "Looking strong!", "The crowd loves you", "Who taught you that?", "Absolute machine"],
  options: ["Sneaky, but we'll take it", "Half points, full heart", "Every little helps", "A win's a win"],
  wrong: ["Worst parade ever", "Walking is also fine", "Keep going, mate", "Shake it off", "There's a pub at mile 20", "Blisters are temporary", "Chin up!", "It's not a sprint"],
  timeout: ["Don't stop now!", "Tick tock!", "Wake up!", "Too slow, pal"],
};

// Today's fancy dress
const COSTUMES = [
  ["a rhino", "🦏"], ["Big Ben", "🕰️"], ["a banana", "🍌"], ["a dinosaur", "🦖"], ["a bee", "🐝"], ["a penguin", "🐧"],
  ["a unicorn", "🦄"], ["Father Christmas", "🎅"], ["a superhero", "🦸"], ["a carrot", "🥕"], ["a post box", "📮"], ["a tiger", "🐯"],
];

const $screen = document.getElementById("screen");
const $course = document.getElementById("course");
const $dateLine = document.getElementById("date-line");
const $toolbar = document.getElementById("toolbar");
const $mile = document.getElementById("mile-chip");
const audio = new Audio();
let countdownTimer, clockTimer;

const londonToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = (n) => Math.round(n).toLocaleString("en-GB");
const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch {} },
};
const hash = (text) => { let h = 2166136261; for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const pick = (list, seed) => list[hash(seed) % list.length];

let quiz, state;

async function loadQuiz() {
  const wanted = new URLSearchParams(location.search).get("date") ?? londonToday();
  let res = await fetch(`quizzes/${wanted}.json`, { cache: "no-cache" });
  if (!res.ok) {
    // Today's not generated yet (or a bad date): fall back to the latest available quiz
    const index = await fetch("quizzes/index.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null));
    if (!index?.latest) throw new Error("No quizzes available yet");
    res = await fetch(`quizzes/${index.latest}.json`, { cache: "no-cache" });
  }
  return res.json();
}

const freshState = () => ({ v: STATE_VERSION, round: 0, q: -1, answers: {}, started: {}, shown: {}, guesses: {}, joker: null });
function save() { store.set(`quiz:${quiz.date}`, state); }
const legColour = (r) => LEGS[quiz.rounds[r].id] ?? LEGS.general;
const keyOf = (r, i) => `${r}:${i}`;
const isRare = (q) => q.type === "rare";
const limitFor = (q) => (isRare(q) ? RARE_TIME_LIMIT : TIME_LIMIT);
const costume = () => { const [name, icon] = pick(COSTUMES, `costume|${quiz.date}`); return { name, icon }; };

function stopAudio() { audio.pause(); }
function stopClock() { clearInterval(clockTimer); clockTimer = null; }

/* ---------- Scoring ---------- */

function pointsFor(elapsedSecs) {
  const t = Math.min(Math.max(elapsedSecs, 0), TIME_LIMIT);
  return Math.round(MAX_POINTS - ((MAX_POINTS - MIN_POINTS) * t) / TIME_LIMIT);
}

// Every question in race order
function orderedKeys() {
  return quiz.rounds.flatMap((round, r) => round.questions.map((q, i) => ({ key: keyOf(r, i), q })));
}

// The multiplier the next correct answer to `key` would earn, from the run of correct answers before it
function streakBefore(key) {
  let run = 0;
  for (const { key: k, q } of orderedKeys()) {
    if (k === key) break;
    if (isRare(q)) continue;
    const a = state.answers[k];
    if (!a) continue;
    run = a.correct ? run + 1 : 0;
  }
  return { run, mult: STREAK_STEPS[Math.min(run, STREAK_STEPS.length - 1)] };
}

function roundScore(r) {
  const round = quiz.rounds[r];
  return { got: round.questions.reduce((s, _, i) => s + (state.answers[keyOf(r, i)]?.points ?? 0), 0) };
}

function totals() {
  const rounds = quiz.rounds.map((_, r) => roundScore(r));
  const raw = rounds.reduce((s, x) => s + x.got, 0);
  return { rounds, raw, got: Math.max(0, raw) };
}

function jokerResult() {
  const a = state.joker && state.answers[state.joker];
  return a ? { won: a.correct, points: a.points } : null;
}

/* ---------- Distance and finish time ---------- */

// Questions right: typed (or the rare answer) counts 1, using the options counts 1/2
function progress() {
  const all = orderedKeys();
  const right = all.reduce((s, { key }) => {
    const a = state.answers[key];
    return s + (!a?.correct ? 0 : a.mode === "options" ? 0.5 : 1);
  }, 0);
  const share = right / all.length;
  const km = Math.min(MARATHON_KM, (share / FINISH_AT) * MARATHON_KM);
  const reached = [...MILESTONES].reverse().find((m) => km >= m.km - 1e-9);
  const nextStop = MILESTONES.find((m) => m.km > km + 1e-9);
  return { right, total: all.length, share, km, reached, nextStop, finished: km >= MARATHON_KM - 1e-9, alien: right === all.length };
}

// Points become a race time: more points, faster time. Only a perfect quiz breaks 2 hours.
function raceTime(points, alien) {
  const secs = alien
    ? Math.max(6300, 7199 - Math.round(points / 8))
    : Math.max(7230, Math.round(6 * 3600 - points * 3.6));
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = secs % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/* ---------- History, streaks and stats ---------- */

const history = () => store.get("history") ?? {};

function recordResult() {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(quiz.date)) return; // the sample quiz doesn't count
  const h = history();
  if (h[quiz.date]) return; // first finished attempt counts
  const j = jokerResult();
  const p = progress();
  const { got } = totals();
  h[quiz.date] = { v: STATE_VERSION, score: got, km: p.km, finished: p.finished, alien: p.alien, time: raceTime(got, p.alien), joker: state.joker, jokerWon: j ? j.won : null };
  store.set("history", h);
}

function dayBefore(date) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function streaks() {
  const h = history();
  let best = 0, run = 0, prev = null;
  for (const d of Object.keys(h).sort()) {
    run = prev && dayBefore(d) === prev ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  // The current streak survives until the end of today, so count back from today or yesterday
  let day = h[londonToday()] ? londonToday() : dayBefore(londonToday());
  let current = 0;
  while (h[day]) { current++; day = dayBefore(day); }
  return { current, best };
}

function renderToolbar() {
  const { current } = streaks();
  $toolbar.innerHTML = `
    <span class="streak" title="Days in a row">${current > 0 ? `<b>${current}</b> day streak` : "Start a streak today"}</span>
    <button class="chip" id="open-stats">Your stats</button>`;
  document.getElementById("open-stats").onclick = openStats;
}

function openStats() {
  const all = Object.values(history());
  const { current, best } = streaks();
  const raced = all.filter((g) => g.km != null); // games from the race version
  const finished = raced.filter((g) => g.finished).length;
  const aliens = raced.filter((g) => g.alien).length;
  const furthest = raced.length ? Math.max(...raced.map((g) => g.km)) : 0;
  const pb = raced.filter((g) => g.finished).map((g) => g.time).sort()[0];
  const furthestLabel = [...MILESTONES].reverse().find((m) => furthest >= m.km - 1e-9);
  const bands = MILESTONES.slice(1).map((m, i, arr) => ({ label: m.short ?? m.label, lo: m.km, hi: arr[i + 1]?.km ?? Infinity }));
  const counts = bands.map((b) => raced.filter((g) => g.km >= b.lo - 1e-9 && g.km < b.hi - 1e-9).length);
  const biggest = Math.max(1, ...counts);
  const jokers = raced.filter((g) => g.joker != null);
  const jokerWins = jokers.filter((g) => g.jokerWon).length;

  let dialog = document.getElementById("stats-dialog");
  if (!dialog) { dialog = document.createElement("dialog"); dialog.id = "stats-dialog"; document.body.appendChild(dialog); }
  dialog.innerHTML = `
    <div class="stats">
      <h2>Your running log</h2>
      <div class="stat-grid">
        <div><b>${all.length}</b><span>Races</span></div>
        <div><b>${finished}</b><span>Marathons</span></div>
        <div><b>${current}</b><span>Day streak</span></div>
        <div><b>${best}</b><span>Best streak</span></div>
      </div>
      <h3>How far you got</h3>
      ${raced.length ? `<div class="bars">${bands.map((b, i) => `
        <div class="bar-row"><span>${esc(b.label)}</span><div class="bar-track"><div class="bar-fill" style="width:${(counts[i] / biggest) * 100}%"></div></div><b>${counts[i]}</b></div>`).join("")}</div>`
        : `<p class="muted">Finish today's race to start your log.</p>`}
      <p class="muted">Furthest: ${furthestLabel && furthest > 0 ? `${esc(furthestLabel.label)} (${furthest.toFixed(1)} km)` : "not yet"}. Best marathon time: ${pb ?? "not yet"}.${aliens ? ` Alien days: ${aliens} 👽.` : ""} Joker: ${jokers.length ? `won ${jokerWins} of ${jokers.length}` : "not played yet"}.</p>
      <p class="muted small">Your log is saved on this device.</p>
      <button class="primary" id="close-stats">Close</button>
    </div>`;
  dialog.querySelector("#close-stats").onclick = () => dialog.close();
  dialog.showModal();
}

/* ---------- Course map ---------- */

// A simplified Thames with the real shape of the route: out east to Woolwich, west to Tower Bridge at halfway,
// back east round Canary Wharf, then west along the Embankment to The Mall. One curve per stretch between milestones.
const STRETCHES = [
  "M300 110 C 314 110, 322 100, 322 86",
  "M322 86 C 322 70, 292 78, 262 96",
  "M262 96 C 230 114, 190 76, 150 64",
  "M150 64 C 160 40, 212 24, 238 38",
  "M238 38 C 254 52, 204 60, 162 52 C 122 45, 100 40, 72 44",
  "M72 44 C 52 46, 36 34, 22 24",
];
const LABELS = { Greenwich: [284, 122], Woolwich: [276, 72], "Cutty Sark": [204, 110], "Tower Bridge": [104, 80], "Canary Wharf": [236, 26], Embankment: [44, 60], "The Mall": [10, 14] };
const MARKS = { Greenwich: [300, 110], Woolwich: [322, 86], "Cutty Sark": [262, 96], "Tower Bridge": [150, 64], "Canary Wharf": [238, 38], Embankment: [72, 44], "The Mall": [22, 24] };

// Where the runner was last drawn, so each redraw moves on from there rather than from the start line
let lastDot = [300, 110];

function renderCourse(show) {
  if (!show) { $course.innerHTML = ""; $mile.textContent = ""; return; }
  const p = progress();
  $mile.textContent = p.finished ? "Finished" : `${p.km.toFixed(1)} km`;
  // Which stretch the runner is on, and how far along it
  const seg = Math.min(STRETCHES.length - 1, MILESTONES.findIndex((m, i) => p.km < (MILESTONES[i + 1]?.km ?? Infinity)));
  const a = MILESTONES[seg].km, b = MILESTONES[seg + 1].km;
  const along = Math.min(1, Math.max(0, (p.km - a) / (b - a)));
  $course.innerHTML = `
    <div class="course">
      <svg class="map" viewBox="0 0 330 124" role="img" aria-label="Route map: ${p.km.toFixed(1)} km run, next stop ${esc(p.nextStop?.place ?? "the finish")}">
        <path class="land" d="M0 0h330v124H0z"/>
        <path class="water" d="M-10 30 C 40 30, 60 58, 110 58 S 170 46, 200 60 S 236 112, 280 96 S 318 48, 340 56"/>
        ${STRETCHES.map((d) => `<path class="route" d="${d}"/>`).join("")}
        ${STRETCHES.map((d, i) => i < seg || p.finished ? `<path class="ran" d="${d}"/>` : i === seg ? `<path class="ran" id="ran-now" d="${d}"/>` : "").join("")}
        ${MILESTONES.map((m) => {
          const [x, y] = MARKS[m.place], [lx, ly] = LABELS[m.place];
          return `<circle class="lm ${p.km >= m.km - 1e-9 ? "passed" : ""}" cx="${x}" cy="${y}" r="5"/><text x="${lx}" y="${ly}">${esc(m.place)}</text>`;
        }).join("")}
        <circle class="you" id="you" r="7" cx="${lastDot[0]}" cy="${lastDot[1]}"/>
      </svg>
    </div>
    <div class="km-bar"><span><b>${p.km.toFixed(1)} km</b> run · ${fmt(p.right)} right</span><span>${p.finished ? "On The Mall" : `Next: ${esc(p.nextStop.place)}`}</span></div>`;
  const now = document.getElementById("ran-now");
  const dot = document.getElementById("you");
  let target = MARKS["The Mall"];
  if (!p.finished && now) {
    const len = now.getTotalLength();
    now.style.strokeDasharray = `${(along * len).toFixed(1)} ${len.toFixed(1)}`;
    const pt = now.getPointAtLength(along * len);
    target = [Number(pt.x.toFixed(1)), Number(pt.y.toFixed(1))];
  }
  // Move on the next frame so the step from the last position animates
  requestAnimationFrame(() => { dot.setAttribute("cx", target[0]); dot.setAttribute("cy", target[1]); });
  lastDot = target;
}

/* ---------- Screens ---------- */

// Put the cursor in the answer box without the browser scrolling the question out of view
function focusGuess() {
  const input = document.getElementById("guess");
  if (!input) return;
  input.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}
// When the phone keyboard opens, some browsers scroll the page; keep the question at the top
window.visualViewport?.addEventListener("resize", () => {
  if (document.body.classList.contains("running") && document.activeElement?.id === "guess") window.scrollTo(0, 0);
});

function render() {
  stopAudio();
  stopClock();
  clearInterval(countdownTimer);
  renderToolbar();
  const finishedQuiz = state.round >= quiz.rounds.length;
  // Compact "running" layout while a question is waiting for an answer, so the question and the
  // answer box both fit above the phone keyboard. The full map returns once it's answered.
  const running = !finishedQuiz && state.q !== -1 && !state.answers[keyOf(state.round, state.q)];
  document.body.classList.toggle("running", running);
  if (running) window.scrollTo(0, 0);
  renderCourse(!finishedQuiz);
  if (finishedQuiz) return renderResults();
  const round = quiz.rounds[state.round];
  if (state.q === -1) return renderRoundIntro(round);
  const q = round.questions[state.q];
  if (isRare(q)) return renderRare(q);
  renderQuestion(round, q);
}

const legBadge = (r) => `<span class="leg-badge" style="--leg:${legColour(r)}">Leg ${r + 1} · ${esc(quiz.rounds[r].name)}</span>`;

// The joker box offered before the next question, while the joker is unused
function jokerBox() {
  if (state.joker) return "";
  return `
    <label class="joker-toggle" for="joker">
      <input type="checkbox" id="joker">
      <span><strong>Play my joker on the next question</strong>
      Get it right for double points. Get it wrong, or run out of time, and lose ${JOKER_PENALTY} points. One joker per race.</span>
    </label>`;
}
const takeJoker = (r, i) => { if (document.getElementById("joker")?.checked) state.joker = keyOf(r, i); };

function renderRoundIntro(round) {
  const r = state.round;
  const blurb = {
    general: "Ten questions. Today's mix gets tougher as you go.",
    picture: "Five pictures. The clock starts once each picture appears.",
    music: "Five songs. Tap play to start the song, and the clock. Type the song title.",
    rare: "One open question with lots of right answers. Any correct answer scores, but the rarer it is, the better your rank: from Spectator (10 points) up to Elite (100 points). You have 30 seconds and one answer.",
  }[round.id];
  const d = quiz.difficulty;
  const rare = round.id === "rare";
  const first = r === 0;
  const c = costume();
  $screen.innerHTML = `
    <div class="card round-intro" style="--leg:${legColour(r)}">
      <p class="eyebrow">${first ? `Start line${d ? ` · ${esc(d.day)}: ${esc(d.label)}` : ""}` : "Water station"}</p>
      ${legBadge(r)}
      <h2>${esc(round.name)}</h2>
      <p>${blurb}</p>
      ${first ? `
        <ul class="rules">
          <li><strong>Every right answer takes you further</strong> along the London Marathon route. Get 95% right to finish.</li>
          <li><strong>Type your answer</strong> for up to ${MAX_POINTS} points. The points fall as the ${TIME_LIMIT}-second clock runs down. Stuck? Show the options for half points.</li>
          <li>Answer correctly in a row to build your <strong>pace</strong>: ×1.2, ×1.5, then ×2. Your points become your finish time.</li>
        </ul>
        ${d ? `<p class="difficulty">The course gets harder through the week. Monday is gentle; Sunday is brutal.</p>` : ""}
        <div class="costume"><div class="ava" aria-hidden="true">${c.icon}</div><span>Today you're running as <b>${esc(c.name)}</b>.</span></div>` : ""}
      ${rare ? "" : jokerBox()}
      <button class="primary" id="go">${first ? "Start running" : "Set off"}</button>
    </div>`;
  document.getElementById("go").onclick = () => {
    if (!rare) takeJoker(r, 0);
    state.q = 0;
    save();
    render();
  };
}

function clockHtml(q, key, waiting) {
  const isJoker = state.joker === key;
  const { mult } = streakBefore(key);
  const startPts = isRare(q) ? "" : `${Math.round(MAX_POINTS * mult) * (isJoker ? 2 : 1)} pts`;
  return `
    <div class="clock ${waiting ? "waiting" : ""}" role="timer" aria-live="off">
      <div class="clock-track"><div class="clock-fill" id="clock-fill"></div></div>
      <div class="clock-text"><span id="clock-secs">${limitFor(q)}s</span><span id="clock-points">${startPts}</span></div>
    </div>`;
}

// What the player has to type, and what counts, for each kind of question
function target(q) {
  const answer = q.options[q.answerIndex];
  const wrong = q.options.filter((_, i) => i !== q.answerIndex);
  if (q.type === "music") {
    const title = (label) => label.split(" — ")[0];
    return { answer: title(answer), wrong: wrong.map(title), alts: [answer], prompt: "Type the song title" };
  }
  return { answer, wrong, alts: q.alts ?? [], prompt: q.type === "picture" ? "Type what you can see" : "Type your answer" };
}

// A cardboard sign from the crowd, reacting to the last answer
function crowdSign(key, a) {
  const kind = a.mode === "timeout" ? "timeout" : !a.correct ? "wrong" : a.mode === "options" ? "options" : "right";
  return `<div class="sign pop" role="status">${esc(pick(SIGNS[kind], `${quiz.date}|${key}`))}</div>`;
}

function renderQuestion(round, q) {
  const r = state.round;
  const key = keyOf(r, state.q);
  const done = state.answers[key];
  const isJoker = state.joker === key;
  const started = state.started[key];
  const shown = state.shown[key];
  const guesses = state.guesses[key] ?? [];
  const total = round.questions.length;
  const lastInRound = state.q + 1 >= total;
  const nextIsRare = lastInRound && quiz.rounds[r + 1]?.id === "rare";
  const lastOverall = lastInRound && r + 1 >= quiz.rounds.length;
  const { run, mult } = streakBefore(key);
  const t = target(q);

  let media = "";
  if (q.type === "picture") {
    media = `
      <div class="frame"><img class="picture" id="pic" src="${esc(q.image)}" alt="Mystery picture"></div>
      ${done ? `<p class="credit muted">${q.creditUrl ? `<a href="${esc(q.creditUrl)}" target="_blank" rel="noopener">${esc(q.credit)}</a>` : esc(q.credit ?? "")}</p>` : ""}`;
  } else if (q.type === "music") {
    media = `
      <div class="player">
        <button class="secondary play-btn" id="play">${done ? "▶ Play again" : started ? "▶ Play the song" : "▶ Play the song and start the clock"}</button>
      </div>`;
  }

  // The clock is waiting until a song is played or a picture has loaded
  const waiting = !done && !started;
  let verdict = "";
  if (done) {
    const how = done.mode === "options" ? " (half points for using the options)" : "";
    const bonus = done.correct && done.mult > 1 ? ` Pace ×${done.mult}.` : "";
    verdict = done.correct
      ? `Correct, +${done.points}${isJoker ? " with your joker" : ""} in ${done.secs.toFixed(1)}s${how}.${bonus}`
      : `${done.mode === "timeout" ? "Out of time" : "Not quite"}. The answer was ${esc(q.options[q.answerIndex])}.${isJoker ? ` Joker lost: −${JOKER_PENALTY}.` : ""}`;
  }

  const answerArea = done
    ? `<div class="options">${q.options.map((o, i) => {
        const cls = i === q.answerIndex ? "correct" : done.mode === "options" && i === done.choice ? "wrong" : "";
        return `<div class="opt ${cls}">${esc(o)}</div>`;
      }).join("")}</div>`
    : shown
      ? `<div class="options">${q.options.map((o, i) => `<button class="opt" data-i="${i}" ${waiting ? "disabled" : ""}>${esc(o)}</button>`).join("")}</div>
         <p class="muted small">Options shown: correct answers score half points.</p>`
      : `<form class="type-form" id="type-form" autocomplete="off">
           <label class="visually-hidden" for="guess">${t.prompt}</label>
           <input id="guess" type="text" placeholder="${t.prompt}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go" ${waiting ? "disabled" : ""}>
           <button class="primary" type="submit" ${waiting ? "disabled" : ""}>Go</button>
         </form>
         ${guesses.length ? `<p class="guesses">Not ${guesses.map((g) => `<s>${esc(g)}</s>`).join(", ")}. Try again.</p>` : ""}
         <button class="link show-options" id="show-options" ${waiting ? "disabled" : ""}>Show the options (half points)</button>`;

  $screen.innerHTML = `
    ${done ? crowdSign(key, done) : ""}
    <div class="card" style="--leg:${legColour(r)}">
      <div class="q-head">
        <span class="category">${q.category ? esc(q.category) : `${esc(round.name)} · ${state.q + 1} of ${total}`}</span>
        <span class="pills">
          ${!done && run > 0 ? `<span class="streak-pill">Pace ×${mult}</span>` : ""}
          ${isJoker ? `<span class="joker-pill${done && !done.correct ? " lost" : ""}">Joker</span>` : ""}
        </span>
      </div>
      ${done ? "" : clockHtml(q, key, waiting)}
      ${done && q.cover ? `<img class="cover" src="${esc(q.cover)}" alt="">` : ""}
      <div class="question">${esc(q.question)}</div>
      ${media}
      ${answerArea}
      ${done ? `
        <div class="fact ${done.correct ? "" : "missed"}"><strong>${verdict}</strong>
          ${q.year ? ` (${q.year})` : ""} ${esc(q.fact ?? "")}</div>
        ${!lastInRound ? jokerBox() : ""}
        <button class="primary" id="next">${!lastInRound ? "Keep running" : nextIsRare ? "On to the final leg" : !lastOverall ? "On to the water station" : "Run for the line"}</button>` : ""}
    </div>`;

  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  $screen.querySelectorAll("button.opt").forEach((b) => (b.onclick = () => answerOption(q, key, Number(b.dataset.i))));
  const form = document.getElementById("type-form");
  if (form) form.onsubmit = (e) => { e.preventDefault(); typedGuess(q, key); };
  // Lock in a correct answer the moment it's typed, without pressing Go (wrong answers still need Go)
  const guessInput = document.getElementById("guess");
  // Only once the full answer is spelled correctly and the player has paused typing for a moment,
  // so it doesn't jump in early (e.g. "Henry VII" while they're typing "Henry VIII")
  let autoTimer;
  if (guessInput) guessInput.addEventListener("input", () => {
    clearTimeout(autoTimer);
    const typedAt = Date.now(); // score from the last keystroke, not from the end of the pause
    autoTimer = setTimeout(() => {
      const typed = guessInput.value.trim();
      if (!typed || state.answers[key] || !state.started[key] || !document.body.contains(guessInput)) return;
      if (isCorrect(typed, t.answer, t.wrong, t.alts, { exact: true })) finish(q, key, { correct: true, mode: "typed", choice: q.answerIndex, text: typed, at: typedAt });
    }, AUTO_ACCEPT_PAUSE_MS);
  });
  on("show-options", () => { state.shown[key] = true; save(); render(); resumeSong(q); });
  on("next", () => {
    if (!lastInRound) takeJoker(r, state.q + 1);
    next();
  });

  if (q.type === "music") {
    if (audio.src !== q.audio) { audio.src = q.audio; audio.load(); }
    on("play", () => {
      audio.currentTime = 0;
      const p = audio.play();
      if (!done && !state.started[key]) beginClock(q, key);
      p?.catch(() => {
        // The song didn't play, so don't charge time for it: stop the clock and let them try again
        if (!state.answers[key]) { delete state.started[key]; save(); }
        render();
        document.querySelector(".player")?.insertAdjacentHTML("beforeend", `<p class="notice">Couldn't play the song. Check your connection and tap play again.</p>`);
      });
    });
  }

  const pic = document.getElementById("pic");
  if (pic) {
    const ready = () => { if (!state.answers[key] && !state.started[key]) beginClock(q, key); };
    pic.addEventListener("load", ready);
    pic.addEventListener("error", () => {
      if (q.imageFallback && pic.src !== q.imageFallback) pic.src = q.imageFallback;
      else { pic.insertAdjacentHTML("afterend", `<p class="notice">This picture didn't load. Try refreshing the page.</p>`); ready(); }
    });
    if (pic.complete && pic.naturalWidth) ready();
  }

  if (!done && q.type === "text" && !started) beginClock(q, key);
  else if (!done && started) runClock(q, key); // carries on after a refresh, without restarting
}

// Keep a song going when the screen redraws mid-question (e.g. after showing the options)
function resumeSong(q) {
  if (q.type === "music" && audio.src && audio.currentTime > 0 && audio.currentTime < 30) audio.play().catch(() => {});
}

function beginClock(q, key) {
  state.started[key] = Date.now();
  save();
  $screen.querySelector(".clock")?.classList.remove("waiting");
  $screen.querySelectorAll("button.opt, #guess, #type-form button, #show-options").forEach((b) => (b.disabled = false));
  const btn = document.getElementById("play");
  if (btn) btn.textContent = "▶ Play the song";
  focusGuess();
  runClock(q, key);
}

function runClock(q, key) {
  stopClock();
  const fill = document.getElementById("clock-fill");
  const secsEl = document.getElementById("clock-secs");
  const ptsEl = document.getElementById("clock-points");
  const clock = $screen.querySelector(".clock");
  const limit = limitFor(q);
  const { mult } = streakBefore(key);
  const joker = state.joker === key ? 2 : 1;
  const tick = () => {
    const elapsed = (Date.now() - state.started[key]) / 1000;
    const left = Math.max(0, limit - elapsed);
    if (fill) fill.style.width = `${(left / limit) * 100}%`;
    if (secsEl) secsEl.textContent = `${Math.ceil(left)}s`;
    if (ptsEl && !isRare(q)) {
      const half = state.shown[key] ? 0.5 : 1;
      ptsEl.textContent = `${Math.round(pointsFor(elapsed) * half * mult) * joker} pts`;
    }
    clock?.classList.toggle("urgent", left <= 5);
    if (left <= 0) { stopClock(); isRare(q) ? submitRare(q, key, "", true) : finish(q, key, { correct: false, mode: "timeout", choice: -1 }); }
  };
  tick();
  clockTimer = setInterval(tick, 100);
}

const elapsedFor = (key, limit = TIME_LIMIT) => Math.min(limit, (Date.now() - (state.started[key] ?? Date.now())) / 1000);

function typedGuess(q, key) {
  const input = document.getElementById("guess");
  const typed = input?.value.trim();
  if (!typed || state.answers[key]) return;
  const t = target(q);
  if (isCorrect(typed, t.answer, t.wrong, t.alts)) {
    finish(q, key, { correct: true, mode: "typed", choice: q.answerIndex, text: typed });
  } else {
    // Wrong guesses can be retried while the clock runs
    (state.guesses[key] ??= []).push(typed);
    save();
    input.value = "";
    const list = state.guesses[key].map((g) => `<s>${esc(g)}</s>`).join(", ");
    let note = $screen.querySelector(".guesses");
    if (!note) { note = document.createElement("p"); note.className = "guesses"; document.getElementById("type-form").after(note); }
    note.innerHTML = `Not ${list}. Try again.`;
    input.classList.remove("shake"); void input.offsetWidth; input.classList.add("shake");
    input.focus();
  }
}

function answerOption(q, key, choice) {
  finish(q, key, { correct: choice === q.answerIndex, mode: "options", choice, text: q.options[choice] });
}

function finish(q, key, { correct, mode, choice, text = null, at = null }) {
  if (state.answers[key]) return;
  stopClock();
  const secs = at ? Math.min(TIME_LIMIT, (at - state.started[key]) / 1000) : elapsedFor(key);
  const { mult } = streakBefore(key);
  let points = 0;
  if (correct) {
    const base = pointsFor(secs) * (mode === "options" ? 0.5 : 1);
    points = Math.round(base * mult);
  }
  if (state.joker === key) points = correct ? points * 2 : -JOKER_PENALTY;
  state.answers[key] = { correct, mode, choice, text, points, secs, mult: correct ? mult : 1 };
  save();
  const keepPlaying = q.type === "music" && !audio.paused;
  render();
  if (keepPlaying) audio.play().catch(() => {});
}

/* ---------- Rare Answer leg ---------- */

const tierChip = (zone) => `<span class="tier-chip" data-zone="${zone}">${TIERS[zone]}</span>`;

function renderRare(q) {
  const r = state.round;
  const key = keyOf(r, state.q);
  const done = state.answers[key];

  let body;
  if (!done) {
    body = `
      ${clockHtml(q, key, false)}
      <div class="question">${esc(q.question)}</div>
      <form class="type-form" id="rare-form" autocomplete="off">
        <label class="visually-hidden" for="guess">Your answer</label>
        <input id="guess" type="text" placeholder="Your answer" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go">
        <button class="primary" type="submit">Lock in</button>
      </form>
      <p class="muted small">One answer only. The rarer it is, the better your rank.</p>`;
  } else {
    const byTier = [1, 2, 3, 4, 5, 6].map((z) => ({ z, list: q.answers.filter((a) => a.zone === z) })).filter((x) => x.list.length);
    const verdict = done.mode === "timeout"
      ? "Out of time."
      : done.correct
        ? `${esc(done.match)}: ${tierChip(done.zone)} +${done.points}`
        : `"${esc(done.text)}" isn't on our list.`;
    body = `
      <div class="question">${esc(q.question)}</div>
      <div class="fact ${done.correct ? "" : "missed"}"><strong>${verdict}</strong></div>
      <h3 class="zones-title">Every answer, by rank</h3>
      <div class="zones">
        ${byTier.map(({ z, list }) => `
          <div class="zone-row">
            <span>${tierChip(z)}</span>
            <span class="zone-answers">${list.map((a) => `<span class="${done.match === a.name ? "picked" : ""}">${esc(a.name)}</span>`).join(", ")}</span>
          </div>`).join("")}
      </div>
      <button class="primary" id="next">Run for the line</button>`;
  }

  $screen.innerHTML = `
    ${done ? crowdSign(key, done.correct ? { ...done, mode: "typed" } : done) : ""}
    <div class="card" style="--leg:${legColour(r)}">
      <div class="q-head"><span class="category">Rare Answer</span><span></span></div>
      ${body}
    </div>`;

  const form = document.getElementById("rare-form");
  if (form) form.onsubmit = (e) => { e.preventDefault(); submitRare(q, key, document.getElementById("guess").value.trim(), false); };
  const nextBtn = document.getElementById("next");
  if (nextBtn) nextBtn.onclick = next;

  if (!done) {
    if (!state.started[key]) { state.started[key] = Date.now(); save(); }
    focusGuess();
    runClock(q, key);
  }
}

function submitRare(q, key, typed, timedOut) {
  if (state.answers[key]) return;
  if (!typed && !timedOut) return;
  stopClock();
  const match = timedOut ? null : findRare(typed, q.answers);
  state.answers[key] = {
    correct: Boolean(match), mode: timedOut ? "timeout" : "rare", text: typed,
    match: match?.name ?? null, zone: match?.zone ?? null, points: match?.points ?? 0,
    secs: elapsedFor(key, RARE_TIME_LIMIT), mult: 1,
  };
  save();
  render();
}

function next() {
  const round = quiz.rounds[state.round];
  if (state.q + 1 < round.questions.length) state.q++;
  else { state.round++; state.q = -1; }
  if (state.round >= quiz.rounds.length) recordResult();
  save();
  render();
}

/* ---------- The finish ---------- */

// Time until the next race at midnight UK time
function untilMidnightUK() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" })
    .formatToParts(new Date()).map((p) => [p.type, Number(p.value)]));
  const secs = 86400 - (parts.hour * 3600 + parts.minute * 60 + parts.second);
  return { h: Math.floor(secs / 3600), m: Math.floor((secs % 3600) / 60), s: secs % 60 };
}

function renderCountdown() {
  const el = document.getElementById("countdown");
  if (!el) return clearInterval(countdownTimer);
  const { h, m, s } = untilMidnightUK();
  el.textContent = `${h}h ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
}

function renderResults() {
  recordResult();
  const { rounds, got } = totals();
  const { current } = streaks();
  const j = jokerResult();
  const p = progress();
  const time = raceTime(got, p.alien);
  const c = costume();
  const rareAnswer = orderedKeys().filter(({ q }) => isRare(q)).map(({ key }) => state.answers[key])[0];
  const toGo = Math.max(0, Math.ceil((FINISH_AT * p.total - p.right) * 2) / 2);

  // Green: typed and right. Yellow: right using the options. Red: wrong or out of time.
  const grid = quiz.rounds
    .filter((round) => round.id !== "rare")
    .map((round) => {
      const r = quiz.rounds.indexOf(round);
      return round.questions.map((_, i) => {
        const a = state.answers[keyOf(r, i)];
        return !a || !a.correct ? "🟥" : a.mode === "options" ? "🟨" : "🟩";
      }).join("");
    })
    .join("\n");
  const d = quiz.difficulty;
  const shortDate = new Date(quiz.date + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const headline = p.alien ? "👽 Not of this Earth" : p.finished ? "🏅 Marathon finished" : `🏃 ${p.reached.label} · ${p.reached.place}`;
  const share = [
    `Not a Sprint · ${shortDate}${d ? ` (${d.label})` : ""}`,
    `${headline} · ${time}`,
    `${fmt(got)} points · ran as ${c.name} ${c.icon}${current > 1 ? ` · 🔥 ${current}-day streak` : ""}`,
    grid,
    rareAnswer?.correct ? `Rare answer: ${TIERS[rareAnswer.zone]}` : "",
    j ? `🃏 Joker ${j.won ? `+${j.points}` : `−${JOKER_PENALTY}`}` : "",
    location.origin + location.pathname,
  ].filter(Boolean).join("\n");

  const splits = `
    <ul class="splits">
      ${quiz.rounds.map((round, r) => {
        const extra = round.id === "rare" && rareAnswer?.correct ? ` ${tierChip(rareAnswer.zone)}` : "";
        return `<li style="--leg:${legColour(r)}"><span class="dot"></span><span class="name">${esc(round.name)}${extra}</span><b>${fmt(rounds[r].got)}</b></li>`;
      }).join("")}
      ${j ? `<li><span class="joker-pill${j.won ? "" : " lost"}">Joker</span><span class="name">${j.won ? "Doubled" : "Lost"}</span><b>${j.won ? "✓" : `−${JOKER_PENALTY}`}</b></li>` : ""}
    </ul>`;
  const footer = `
    <div class="rank" id="rank" ${accountsEnabled() ? "" : "hidden"}></div>
    <div class="streak-box">${current > 0 ? `<b>${current}</b> day streak. Same time tomorrow?` : ""}</div>
    <div class="next-quiz">Next race in <span id="countdown"></span></div>
    <button class="primary" id="share">Share my race</button>`;

  if (p.alien) {
    $screen.innerHTML = `
      <div class="alien">
        <div class="stars" aria-hidden="true"></div>
        <div class="ufo" aria-hidden="true"><div class="dome"></div><div class="saucer"></div><div class="lights"><i></i><i></i><i></i><i></i></div></div>
        <div class="beam" aria-hidden="true">${c.icon}</div>
        <span class="pill">${p.total} of ${p.total} right</span>
        <h2>Not of<br>this Earth</h2>
        <div class="race-time"><div class="t">${time}</div></div>
        <p>A perfect race, under the 2-hour barrier. The crowd on The Mall has questions.</p>
        <div class="sign left" style="margin:0 auto 30px">Are you even human?</div>
        ${splits}
        <div class="grid">${grid}</div>
        ${footer}
      </div>`;
  } else {
    const medalTitle = p.finished ? "42.2K" : p.km > 0 ? (p.reached.short ?? p.reached.label) : "DNF";
    $screen.innerHTML = `
      <div class="sign">${esc(p.finished ? "You absolute legend" : pick(["So close!", "Proud of you, stranger", "Next time, the Mall", "Legs of steel"], quiz.date))}</div>
      <div class="finish">
        <div class="label">${p.finished ? "You finished on The Mall" : p.km > 0 ? `You reached ${esc(p.reached.place)}` : "You didn't make it past the start"} · ${fmt(p.right)} of ${p.total} right</div>
        <div class="medal-row">
          <div class="ribbon" aria-hidden="true"></div>
          <div class="medal ${p.finished ? "" : "none"}"><div><b>${esc(medalTitle)}</b><small>${p.finished ? "Marathon finisher" : `${p.km.toFixed(1)} km`}</small></div></div>
          <div class="ribbon" aria-hidden="true"></div>
        </div>
        <div class="race-time">
          <div class="t">${time}</div>
          <p>${p.finished ? "Your finish time" : "Your time on the course"} (${fmt(got)} points).${p.finished ? "" : ` ${toGo} more right and you'd have finished.`}</p>
        </div>
        ${splits}
        <div class="ladder" aria-label="Distances">
          ${MILESTONES.slice(1).reverse().map((m) => {
            // No percentages here, and no mention of the alien: a perfect race is a surprise
            const isYou = p.reached === m;
            const passed = p.km >= m.km - 1e-9;
            return `<div class="${isYou ? "you" : ""}"><span>${esc(m.label)} · ${esc(m.place)}</span><span>${passed ? "✓" : ""}</span></div>`;
          }).join("")}
        </div>
        <div class="grid">${grid}</div>
        <div class="costume"><div class="ava" aria-hidden="true">${c.icon}</div><span>You ran as <b>${esc(c.name)}</b>.</span></div>
        ${footer}
      </div>`;
  }
  renderCountdown();
  countdownTimer = setInterval(renderCountdown, 1000);
  showRank(got, rounds);
  document.getElementById("share").onclick = async () => {
    const btn = document.getElementById("share");
    try { await navigator.share({ text: share }); return; } catch (e) { if (e?.name === "AbortError") return; }
    try { await navigator.clipboard.writeText(share); btn.textContent = "Copied to clipboard"; }
    catch { btn.insertAdjacentHTML("afterend", `<pre class="grid" style="user-select:all">${esc(share)}</pre>`); btn.remove(); }
  };
}

async function showRank(got, rounds) {
  const box = document.getElementById("rank");
  if (!box || !accountsEnabled()) return;
  if (!signedIn()) {
    box.innerHTML = `<p>See how you rank against everyone else who ran today.</p>
      <button class="secondary" id="rank-signup">Create a free account</button>`;
    document.getElementById("rank-signup").onclick = () => openAccountDialog("signup");
    return;
  }
  box.innerHTML = `<p class="muted">Saving your time…</p>`;
  try {
    // Highest possible score: every question instant at x2 pace, plus the joker and an Elite rare answer
    const ceiling = orderedKeys().length * MAX_POINTS * 2 * 2;
    const detail = quiz.rounds.map((r, i) => ({ id: r.id, score: rounds[i].got }));
    const rank = await submitScore(quiz.date, got, ceiling, detail);
    box.innerHTML = describeRank(rank, got);
  } catch (err) {
    box.innerHTML = `<p class="notice">Couldn't save your score: ${esc(err.message)}</p>`;
  }
}

// If the day's quiz was rebuilt, keep answers whose question is unchanged and clear the rest
function realignAnswers() {
  for (const [key, ans] of Object.entries(state.answers)) {
    const [r, i] = key.split(":").map(Number);
    const q = quiz.rounds[r]?.questions[i];
    if (!q) { delete state.answers[key]; continue; }
    if (isRare(q) || ans.mode !== "options") continue;
    const idx = q.options.indexOf(ans.text);
    if (idx === -1) { delete state.answers[key]; delete state.started[key]; }
    else ans.choice = idx;
  }
  // Don't leave the player past a question that now needs answering
  if (state.round < quiz.rounds.length && state.q > -1) {
    const round = quiz.rounds[state.round];
    const firstOpen = round.questions.findIndex((_, i) => !state.answers[keyOf(state.round, i)]);
    if (firstOpen !== -1 && firstOpen < state.q) state.q = firstOpen;
  }
}

// Re-draw when someone signs in or out, e.g. so the results screen shows their ranking
onAccountChange(() => { if (quiz && state) render(); });

try {
  await initAccounts().catch((err) => console.error("Accounts unavailable", err));
  quiz = await loadQuiz();
  const d = quiz.difficulty;
  $dateLine.textContent = new Date(quiz.date + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })
    + (d ? ` · ${d.label}` : "") + (quiz.theme ? ` · ${quiz.theme}` : "");
  // Testing: add ?reset to the address to restart today's race. Stats and streaks are kept.
  const params = new URLSearchParams(location.search);
  if (params.has("reset")) {
    try { localStorage.removeItem(`quiz:${quiz.date}`); } catch {}
    params.delete("reset");
    window.history.replaceState(null, "", location.pathname + (params.size ? `?${params}` : "") + location.hash);
  }
  state = store.get(`quiz:${quiz.date}`);
  // Progress saved by an older version of the game can't carry over
  if (state?.v !== STATE_VERSION) state = freshState();
  realignAnswers();
  render();
} catch (err) {
  $screen.innerHTML = `<div class="card"><p>Today's race isn't ready yet. Try again in a few minutes.</p></div>`;
  console.error(err);
}
