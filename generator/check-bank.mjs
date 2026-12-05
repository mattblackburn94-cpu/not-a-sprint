// Checks the question bank for formatting mistakes. Run: npm run check
import { loadBank } from "./from-bank.mjs";

const bank = await loadBank();
const problems = [];
const warnings = [];
const seen = new Set();
for (const [level, qs] of Object.entries(bank.gk)) {
  for (const q of qs) {
    const where = `${level}: "${q.question}"`;
    if (seen.has(q.key)) problems.push(`${where} is a duplicate`);
    seen.add(q.key);
    if (!q.answer || q.distractors.some((d) => !d)) problems.push(`${where} needs an answer and 3 wrong answers`);
    const all = [q.answer, ...q.distractors].map((s) => s?.toLowerCase());
    if (new Set(all).size !== 4) problems.push(`${where} repeats an option`);
    // Answers are typed, so the question has to make sense without seeing the options
    if (/\b(of these|the following|below)\b/i.test(q.question)) problems.push(`${where} refers to options players can't see while typing`);
    // A description can't realistically be typed word for word: ask for the name instead
    if (/^(a|an|to) /i.test(q.answer) && q.answer.split(" ").length >= 3) problems.push(`${where} has a description as its answer ("${q.answer}"): reword it so the answer is a name`);
    const clash = q.alts.find((a) => q.distractors.some((d) => d.toLowerCase() === a.toLowerCase()));
    if (clash) problems.push(`${where} accepts "${clash}", which is also a wrong option`);
    if (q.answer.split(" ").length >= 4 && !q.alts.length) warnings.push(`${where}: long answer with no alternatives listed`);
  }
}
const groups = {};
for (const p of bank.pictures) {
  if (seen.has(p.key)) problems.push(`picture "${p.wikipediaTitle}" is a duplicate`);
  seen.add(p.key);
  groups[p.group] = (groups[p.group] ?? 0) + 1;
}
for (const [g, n] of Object.entries(groups)) if (n < 4) problems.push(`picture group "${g}" needs at least 4 entries (has ${n})`);
for (const s of bank.music) {
  if (seen.has(s.key)) problems.push(`song "${s.title}" is a duplicate`);
  seen.add(s.key);
  if (!Number.isInteger(s.year)) problems.push(`song "${s.title}" needs a year`);
}

const answerSeen = new Set();
for (const r of bank.rare) {
  if (r.answers.length < 3) problems.push(`rare question "${r.question}" needs at least 3 answers`);
  const names = r.answers.flatMap((a) => [a.name, ...a.alts].map((x) => x.toLowerCase()));
  const dupes = names.filter((n, i) => names.indexOf(n) !== i);
  if (dupes.length) problems.push(`rare question "${r.question}" lists "${dupes[0]}" twice`);
}

const days = Math.min(bank.rare.length,(bank.gk.easy.length / 22) * 7, (bank.gk.medium.length / 24) * 7, (bank.gk.hard.length / 24) * 7, bank.pictures.length / 5, bank.music.length / 5);
console.log(`General knowledge: ${bank.gk.easy.length} easy, ${bank.gk.medium.length} medium, ${bank.gk.hard.length} hard`);
console.log(`Rare answer questions: ${bank.rare.length}`);
console.log(`Pictures: ${bank.pictures.length} in ${Object.keys(groups).length} groups. Songs: ${bank.music.length}`);
console.log(`Enough for about ${Math.floor(days)} days before questions start repeating.`);
if (warnings.length) console.log(`\nWorth a look (${warnings.length}):\n- ${warnings.join("\n- ")}`);
if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log("No problems found.");
