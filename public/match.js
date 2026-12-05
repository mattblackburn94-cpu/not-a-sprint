// Decides whether a typed answer counts. Forgiving about spelling, capitals, punctuation and
// filler words, but never accepts an answer that is at least as close to one of the wrong options.

const NUMBER_WORDS = {
  zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12",
  first: "1", second: "2", third: "3", fourth: "4", fifth: "5", sixth: "6", seventh: "7", eighth: "8", eigth: "8", ninth: "9", tenth: "10",
};
// Roman numerals after a name ("Henry VIII") are read as numbers, so "Henry 8" and "Henry the Eighth" match too
const ROMAN = { i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9", x: "10" };
const FILLER = new Set(["the", "a", "an", "river", "mount", "mt", "loch", "lake", "line", "station", "island", "isle", "of"]);

export function normalise(text) {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[''`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .map((w, i) => NUMBER_WORDS[w] ?? (i > 0 ? ROMAN[w] : undefined) ?? (w === "st" ? "saint" : w))
    .join(" ");
}

// Words that carry the meaning, used for the looser comparisons
const core = (text) => normalise(text).split(" ").filter((w) => w && !FILLER.has(w)).join(" ");

function distance(a, b) {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let last = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1));
      last = tmp;
    }
  }
  return prev[b.length];
}

// Typos allowed for a word of this length
const allowance = (len) => (len >= 9 ? 2 : len >= 5 ? 1 : 0);

// How well the typed text fits one target: 0 is perfect, higher is worse, Infinity is no match
const numbers = (text) => text.split(" ").filter((w) => /^\d+$/.test(w)).sort().join(",");

function fit(typed, target, exact = false) {
  const t = core(typed), g = core(target);
  if (!t || !g) return Infinity;
  // Numbers must match exactly: "Henry VI" is not "Henry VII", and 1066 is not 1067
  if (numbers(t) !== numbers(g)) {
    const last = g.split(" ").at(-1);
    if (/^\d+$/.test(last) || numbers(t)) return Infinity;
  }
  if (t === g || normalise(typed) === normalise(target)) return 0;
  const d = distance(t, g);
  if (d <= (exact ? 0 : allowance(g.length))) return d;
  // Surname or last key word on its own: "Fleming" for "Alexander Fleming", "Severn" for "River Severn"
  const last = g.split(" ").at(-1);
  if (g.includes(" ") && last.length >= 4 && !/^\d+$/.test(last)) {
    const dl = distance(t, last);
    if (dl <= (exact ? 0 : allowance(last.length))) return 0.5 + dl;
  }
  return Infinity;
}

const bestFit = (typed, targets, exact) => Math.min(...targets.map((x) => fit(typed, x, exact)));

// For a normal question: is the typed text the answer (or one of its alternatives)?
// With { exact: true } spelling slips aren't forgiven: used while the player is still typing,
// so a half-typed answer isn't accepted early. Pressing Go uses the forgiving check.
export function isCorrect(typed, answer, wrongOptions = [], alts = [], { exact = false } = {}) {
  const forAnswer = bestFit(typed, [answer, ...alts], exact);
  if (forAnswer === Infinity) return false;
  // Reject if a wrong option fits at least as well ("Henry VIII" when the answer is "Henry VII")
  return wrongOptions.every((w) => fit(typed, w) > forAnswer);
}

// For the rare answer round: which listed answer, if any, did they mean?
export function findRare(typed, answers) {
  let best = null, bestScore = Infinity;
  for (const a of answers) {
    const score = bestFit(typed, [a.name, ...(a.alts ?? [])]);
    if (score < bestScore) { best = a; bestScore = score; }
  }
  return bestScore === Infinity ? null : best;
}
