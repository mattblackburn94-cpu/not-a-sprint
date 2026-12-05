// Writes public/quizzes/sample.json plus local placeholder media, for trying the game offline.
import fs from "node:fs";
const dir = "public/sample";
const colours = ["#c8102e", "#012169", "#1f7a3f", "#e0a800", "#6a3d9a"];
const pics = [
  ["Name this London landmark", "Big Ben", ["Tower Bridge", "The Shard", "St Paul's Cathedral"]],
  ["Which British dish is this?", "Full English breakfast", ["Ploughman's lunch", "Cornish pasty", "Toad in the hole"]],
  ["Name this Scottish castle", "Edinburgh Castle", ["Stirling Castle", "Eilean Donan", "Balmoral"]],
  ["Which stadium is this?", "Wembley Stadium", ["Old Trafford", "Anfield", "Murrayfield"]],
  ["Name this Welsh mountain", "Snowdon (Yr Wyddfa)", ["Ben Nevis", "Scafell Pike", "Pen y Fan"]],
];
pics.forEach((p, i) => fs.writeFileSync(`${dir}/pic${i}.svg`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="${colours[i]}"/><circle cx="200" cy="150" r="80" fill="#fff" opacity=".5"/><text x="200" y="285" font-size="16" text-anchor="middle" fill="#fff" font-family="sans-serif">Sample image ${i + 1}</text></svg>`));
function wav(freq, secs = 30, rate = 8000) {
  const n = secs * rate, buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const f = freq * (1 + 0.25 * (Math.floor(i / rate * 2) % 4));
    buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * f * i / rate) * 6000), 44 + i * 2);
  }
  return buf;
}
const songs = [
  ["Wonderwall — Oasis", 1995, ["Parklife — Blur", "Common People — Pulp", "Bitter Sweet Symphony — The Verve"]],
  ["Don't Look Back in Anger — Oasis", 1996, ["Song 2 — Blur", "Alright — Supergrass", "Disco 2000 — Pulp"]],
  ["Mr. Brightside — The Killers", 2004, ["I Predict a Riot — Kaiser Chiefs", "Take Me Out — Franz Ferdinand", "Chelsea Dagger — The Fratellis"]],
  ["Waterloo Sunset — The Kinks", 1967, ["Paint It Black — The Rolling Stones", "My Generation — The Who", "Penny Lane — The Beatles"]],
  ["Shape of You — Ed Sheeran", 2017, ["Someone You Loved — Lewis Capaldi", "Watermelon Sugar — Harry Styles", "As It Was — Harry Styles"]],
];
songs.forEach((_, i) => fs.writeFileSync(`${dir}/tune${i}.wav`, wav(220 + i * 55)));
const opts = (answer, d) => { const o = [answer, ...d].sort(() => Math.random() - .5); return { options: o, answerIndex: o.indexOf(answer) }; };
const gk = [
  ["Geography", "What is the longest river in the United Kingdom?", "River Severn", ["River Thames", "River Trent", "River Tay"], "The Severn runs about 220 miles from Wales to the Bristol Channel."],
  ["TV", "Which BBC soap is set in the fictional London borough of Walford?", "EastEnders", ["Coronation Street", "Emmerdale", "Hollyoaks"], "EastEnders first aired on 19 February 1985."],
  ["Sport", "At which ground is the Ashes urn kept?", "Lord's", ["The Oval", "Edgbaston", "Headingley"], "The urn rarely leaves the MCC Museum at Lord's."],
  ["History", "In which year did the Battle of Hastings take place?", "1066", ["1086", "1215", "1415"], "The Domesday Book followed twenty years later, in 1086."],
  ["Food", "Which county is Stilton cheese traditionally associated with, despite the village being in Cambridgeshire?", "Leicestershire", ["Somerset", "Derbyshire", "Cheshire"], "By law Stilton can only be made in Leicestershire, Derbyshire and Nottinghamshire."],
  ["Royalty", "What was the name of Queen Elizabeth II's royal yacht?", "Britannia", ["Victoria", "Albion", "Sovereign"], "HMY Britannia is now moored in Leith, Edinburgh."],
  ["Science", "Which Scottish scientist discovered penicillin?", "Alexander Fleming", ["John Logie Baird", "James Watt", "Joseph Lister"], "Fleming noticed the mould in 1928 at St Mary's Hospital, London."],
  ["Language", "In Cockney rhyming slang, what are your 'plates of meat'?", "Feet", ["Hands", "Teeth", "Eyes"], "Often shortened to just 'plates'."],
  ["Politics", "Who was the first female Prime Minister of the United Kingdom?", "Margaret Thatcher", ["Theresa May", "Barbara Castle", "Liz Truss"], "She served from 1979 to 1990."],
  ["Geography", "What is the smallest city in the UK by population?", "St Davids", ["Wells", "Ely", "Armagh"], "St Davids in Pembrokeshire has fewer than 2,000 residents."],
];
const quiz = {
  date: "2026-11-29", theme: "Sample race", difficulty: { day: "Sunday", label: "Brutal" },
  rounds: [
    { id: "general", name: "General Knowledge", questions: gk.map(([category, question, a, d, fact]) => ({ type: "text", category, question, fact, ...opts(a, d) })) },
    { id: "picture", name: "Picture Round", questions: pics.map(([question, a, d], i) => ({ type: "picture", question, image: `sample/pic${i}.svg`, credit: "Placeholder image", fact: "In the real quiz this is a Wikipedia photo.", ...opts(a, d) })) },
    { id: "music", name: "Guess the Song", questions: songs.map(([a, year, d], i) => ({ type: "music", question: "Which song is this?", audio: `sample/tune${i}.wav`, year, fact: "In the real quiz this is an Apple Music preview.", ...opts(a, d) })) },
    { id: "rare", name: "Rare Answer", questions: [{ type: "rare", question: "Name one of Henry VIII's six wives", answers: [
      { name: "Anne Boleyn", alts: ["Boleyn"], zone: 5, points: 25 }, { name: "Catherine of Aragon", alts: ["Aragon"], zone: 5, points: 25 },
      { name: "Jane Seymour", alts: ["Seymour"], zone: 4, points: 40 }, { name: "Anne of Cleves", alts: ["Cleves"], zone: 3, points: 60 },
      { name: "Catherine Parr", alts: ["Parr"], zone: 3, points: 60 }, { name: "Catherine Howard", alts: ["Howard"], zone: 2, points: 80 } ] }] },
  ],
};
fs.writeFileSync("public/quizzes/sample.json", JSON.stringify(quiz, null, 2));
console.log("Wrote public/quizzes/sample.json");
