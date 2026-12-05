# Not a Sprint

A UK-leaning daily quiz in three rounds:

1. **General Knowledge**: 10 multiple-choice questions, easy to hard
2. **Picture Round**: 5 pictures to identify
3. **Guess the Song**: 5 songs from 30-second previews
4. **Rare Answer**: one open question with many right answers. Rarer answers earn a better rank: Elite (the rarest, 100 points), Club runner, Good for age, Fun runner, Fancy dress, and Spectator (the most common, 10 points). In `bank/rare.txt` these are zones 1 to 6

Everyone gets the same quiz each day, run as the London Marathon. Every right answer takes you further along the route (Greenwich, Woolwich, Cutty Sark, Tower Bridge, Canary Wharf, the Embankment, The Mall). Get 95% of the 21 questions right to finish the marathon; get all of them and you're "not of this Earth". Your points become your finish time.

On the way: crowd signs react to each answer, you run in today's fancy dress, and each round is a leg with a water station between.

Also included, all saved on the player's device:
- **Typed answers:** players type their answer. Spelling slips, surnames and alternative names are accepted (see `public/match.js`). Showing the four options halves the points.
- **Harder through the week:** Monday's general knowledge is mostly easy questions and Sunday's mostly hard (`WEEK` in `generator/from-bank.mjs`).
- **Pace multiplier:** consecutive correct answers score ×1.2, then ×1.5, then ×2. A miss resets it.
- **Timer:** every question has 25 seconds. A correct answer is worth 100 points instantly, falling steadily to 10 points at 25 seconds. Wrong answers and timeouts score 0. For pictures, the clock starts once the image loads; for songs, it starts when the player taps play.
- **Joker:** once per quiz, before seeing the next question, a player can tick "Play my joker on the next question". Correct doubles the points; wrong or out of time loses 100 points.
- **Streaks and stats:** a daily streak, plus games played, average and best scores, and a score chart.
- **Countdown** to the next quiz at midnight UK time.
- **Share:** score, streak, emoji grid and a link.

## How it works

```
GitHub Actions (daily, ~00:17 UK)
  └─ generator/from-bank.mjs
       ├─ picks 10 general knowledge questions (3 easy, 4 medium, 3 hard) from /bank
       ├─ picks 5 picture subjects → Wikipedia lead image for each
       ├─ picks 5 songs → 30s Deezer preview for each
       └─ writes public/quizzes/YYYY-MM-DD.json
  └─ deploys public/ to GitHub Pages
```

No API key is needed. Run `npm run check` to see how many days the bank covers.

### The question bank (`/bank`)

Plain text files, one question per line, with fields separated by `|`. Lines starting with `#` are ignored.

| File | Format |
|---|---|
| `general-easy.txt`, `general-medium.txt`, `general-hard.txt` | `category\|question\|answer\|wrong 1\|wrong 2\|wrong 3\|fact (optional)\|also accept (optional, separated by /)` |
| `pictures.txt` | `group\|Wikipedia article title\|answer to show (optional)` |
| `music.txt` | `artist\|song title\|year` |

- Picture and music wrong answers are chosen automatically: other subjects from the same group, or songs from a similar year.
- `generator/bank-used.json` records what has been used, so nothing repeats until the bank runs out. When a section runs out, its questions start being reused.
- Pictures without a usable Wikipedia image, and songs Deezer can't find, are skipped automatically and remembered.
- To add questions, edit the text files on GitHub (open the file, then the pencil icon) and commit. Run `npm run check` to catch formatting mistakes.
- Answers are typed, so write questions whose answer is a **name, not a description** (ask "Which pudding…?" rather than "What is spotted dick?"), don't refer to "these" options, and list other fair answers in the "also accept" column. `npm run check` flags questions that break these rules.

### Switching to Claude-written questions later

`generator/generate.mjs` asks Claude (Opus 5.5) to write a fresh UK-leaning quiz each day. To use it:
1. Add an `ANTHROPIC_API_KEY` repository secret.
2. In `.github/workflows/daily-quiz.yml`, change `npm run generate` to `npm run generate:ai` and add the key as an `env:` value on that step.

It costs roughly 15–25p a day.

## Running it locally

```bash
npm install
npm run generate             # today's quiz from the bank
npm run generate 2026-12-25  # a specific date (add --force to rebuild it)
npm run serve                # http://localhost:8080
```

To try it offline: `npm run sample`, then open `http://localhost:8080/?date=sample`.

## Deploying

1. Push to GitHub.
2. Settings → Pages → Source: **GitHub Actions**.
3. Actions → **Daily quiz** → **Run workflow**, to make the first quiz.

## Accounts and rankings (Supabase)

Players can create an account (display name, email, password). Signed-in players' scores are saved, and the results screen shows what percentage of today's other players they beat. Only a player's first finished attempt each day counts.

Accounts stay switched off until `public/config.js` has a Supabase project URL and publishable key. Without them the quiz works as normal.

Setup:
1. Create a free project at supabase.com. Choose the London region.
2. SQL Editor → New query: paste in `supabase/schema.sql` and press Run.
3. Authentication → Sign In / Providers → Email: turn off **Confirm email**. The free built-in email service only sends to your own team's addresses, so confirmation emails won't reach players until you connect an email provider such as Resend (Authentication → Emails → SMTP settings).
4. Authentication → URL Configuration: set Site URL to your GitHub Pages address.
5. Project Settings → API Keys: copy the Project URL and the **publishable** key (or legacy "anon" key) into `public/config.js`. This key is meant to be public. Never use the secret or service_role key.

Limits to know about:
- The answers are in each day's quiz file, so a determined player could cheat. The rankings are for fun, not prizes.
- Storing emails makes you responsible for them under UK GDPR. Add a short privacy notice before inviting the public.

## Testing tips

- Add `?reset` to the quiz address to restart today's quiz. Stats and streaks are kept, and only the first finished attempt counts towards them.
- Rebuilding a day's quiz keeps each question's options in the same order. Saved answers are matched by their text, so a player's progress survives a rebuild. If a question is replaced, that question is cleared so it can be answered again.

## Known limitations

- **"Intro" clips aren't always the intro.** Free preview APIs (Deezer, Apple) give a 30-second excerpt that is often taken from the middle of the track. Playing true intros needs a licensed full-track source, such as the Spotify Web Playback SDK, which requires each player to log in with Spotify Premium.
- **Rights.** Wikipedia images are mostly CC-licensed and credited on screen. Deezer previews are meant to be streamed from their CDN, not re-hosted. Check both sites' terms before using this commercially.
- **Facts.** Claude can occasionally get a fact wrong. For a public game, consider a second "fact-check" pass, or a quick human review of each day's file before it goes live.
