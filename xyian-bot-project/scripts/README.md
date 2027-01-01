# Bot maintenance scripts (`xyian-bot-project/scripts`)

| Script | Purpose |
|--------|---------|
| **`sync-facts.js`** | Pull `!addfact` from #arch-ai, merge into `knowledge.json`, credit the authors in `seeds/suggestions.json` by key. Needs `CONTRIBUTORS` and `OWNER_ID` to write, and stops before writing anything if somebody has no key yet. `--apply`, `--notify`. |
| **`audit-arch-ai-full.js`** | Full #arch-ai history vs repo; finds missed `!addfact` / `!suggest`. `--json` for report file. |
| **`categorize-knowledge.js`** | Move bulk `custom_facts` prefixed with `weapons category` / `Runes:` / Godforge into **weapons** / **runes** / **gear_sets**. Re-run after large uncategorized dumps. |
| **`send-sync-dm.js`** | Retroactive DM to one user by username after a sync. Needs `CONTRIBUTORS`. |
| **`answer-check.js`** | Asks the REAL model the real questions and asserts on the ANSWER. Needs `OPENAI_API_KEY`; ~$2.35 and ~21 minutes for 232 cases (24 December 2026; `ANSWER_CHECK_ONLY=<words>` asks only some of them, about 1 cent each). It paces under the 2M/min token limit and retries 429s — run it in the background. Run before shipping any `knowledge.json` or prompt change. |
| **`ask.js`** | Ask the real model a few questions with the production prompt and print the FULL answers; `--repeat N` to sample. For diagnosing one failed answer-check case in two minutes instead of re-running all of them. |
| **`check-links.js`** | Find dead relative links in every tracked `.md` file, and dead repo paths in `CLAUDE.md` and the skills. Offline, exits 1 if it finds any. |
| **`merge-knowledge.js`** | **The one way to fold knowledge in.** Applies a fragment from `data/knowledge-fragments/` — structured topics *and* `custom_facts` — additively. `--repair <path>` overwrites one reviewed value; `--dry-run` first. Backs up and validates before writing. |
| **`read-channel.js`** | Print a channel's recent messages as text, each with its message id. `--list` for channel names. Read-only. |
| **`post-message.js`** | **Post or edit as XY Elder** with the bot token: `<channel> --file <text> [--reply-to <id> \| --edit <id>] [--dry]`. Member-facing replies go out this way, never typed as Kyle. |
| **`swap-vote-pictures.js`** | Exchange the pictures inside an **open** picture vote and keep every vote: `<link to the vote> 1.png=<file> 2.png=<file> …`. Changes nothing without `--apply`, and the real vote only with `--apply --real`. Refuses anything but an open vote, other file names, and numbers that changed while it worked. Keeps the old post and its pictures under `screenshots/` and prints the command that puts them back. Steps: skill `vote-picture-swap`. |
| **`achievements-report.js`** | Replay all channel history through the achievements engine and print who holds what. Read-only. `--since <date>`, `--json <file>`. Run before and after any badge change. Does not read threads or forum posts, so it can undercount slightly; `!achievements rebuild dry` is the exact preview. |
| **`create-achievement-roles.js`** | Create any missing role from `ACHIEVEMENT_ROLES` and put it above ArchAddict so its color shows. Skips roles that exist. `--dry` first; run it BEFORE deploying a version that grants a new role. |
| **`upload-emojis.js`** | Add every PNG and GIF of a folder to the server as an emoji, named like its file. Shows the plan (names, sizes, free slots) and does nothing without `--upload`. A name that is taken, a file over 256 KiB or a full server stops it before the first one. Then one at a time; the first error ends it, and it reads the list back. It posts nothing. |
| **`make-hero-vote-pictures.js`** | Draw the two pictures of the hero vote from a folder with one painting for each hero (`--paintings`). Writes `assets/hero-vote/`. The names are drawn, the heroes come from `lib/hero-vote-config.js`. `--draft` also works without all paintings, only to look at. Needs Chrome |
| **`make-rank-card-letters.js`** | Make the letters of the rank card again: `<folder of @fontsource/montserrat>`. Writes `assets/rank-card/letters-*.png` and `letters.json`. The only time a font is used: the server has none. Needs Chrome, runs on a Mac. Only for a new sign or another font. |
| **`make-rank-card-art.js`** | Make the pictures of the rank card again: `<folder of @fontsource/montserrat> [rank or month]`. Everything on them is drawn in this script. Needs Chrome. For a new rank or another look: change it here and in `RANKS` of `lib/rank-card.js`, then look at the card at 360 dots wide. |
| **`year-top.js`** | Who was at the top in a year, from two dumps of `achievements-report.js`. Read-only. Its file has names and ids: never into this repo. |
| **`make-year-cards.js`** | The picture for the server and one for each member in that file, with the text for each. Posts nothing. Needs Chrome, runs on a Mac. |
| **`post-year-card.js`** | One post as XY Elder with a text and one picture. Pings nobody. Without `--send` it only prints. |
| **`send-year-cards.js`** | The private message with their own card to each member in the file of `year-top.js`. Nobody gets it twice. Without `--send` it only prints. Needs Kyle's yes. |
| **`add-year-button.js`** | Put the button "My 2026" under the New Year post, or take it off: `<channel> <message id> [--remove]`. Changes nothing else and reads the post back. Without `--send` it only says what it would do. |
| **`restore-backup.js`** | Put a weekly backup from #debug-logs back on the Railway volume: the suggestions ledger or the knowledge base. Runs inside the service (`railway ssh`); changes nothing without `--apply`. Steps: [FACT-SYNC.md](../docs/FACT-SYNC.md#the-weekly-backup-and-how-to-restore-from-it). |
| **`audit-contributions.js`** | Find `!suggest` / `!addfact` / `!opinion` messages that are not in `seeds/suggestions.json`. Read-only. `sync-facts.js` credits a missing `!addfact`; a `!suggest` counts once an official approves it. |
| **`add-patch-notes.js`** | The v1.1.7 patch-notes drop (one-shot, pre-dates the fragment workflow; kept for the record). |

## From a worktree

A git worktree has no `.env`, because git ignores it. To run a worktree's own copy
of a script, for example to preview a badge change with `achievements-report.js`,
borrow the main checkout's file:

```bash
MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
node --env-file="$MAIN/xyian-bot-project/.env" xyian-bot-project/scripts/achievements-report.js
```

If the code in the worktree does not matter, run the main checkout's copy:
`node "$MAIN/xyian-bot-project/scripts/read-channel.js" debug-logs 40`.

## One-off setup and announcement scripts

Already run. Kept as the record of how each thing was made, and as the pattern
for the next one. The `create-*` scripts skip what already exists.

| Script | What it made |
|--------|--------------|
| `create-achievements-channel.js` | #achievements |
| `create-ping-roles.js` | The roles behind `/notifications`, from the list in `lib/ping-roles.js`: no rights, no color, at the bottom. Makes only what is missing. `--dry` first. The one for game nights is left out until after the first poll, then `--with game` makes it |
| `create-trap-channel.js` | The trap channel with its pinned notice: `--below <channel>`, `--above <channel>` or `--category <name>`, and `--name` and `--topic` if you want others. Unlike the others here it changes nothing without `--apply`, and it never touches a channel that has anything in it but the notice. Prints the id and where it has to go |
| `create-dab-corner.js`, `post-dab-corner-intro.js` | #dab-corner and its pinned welcome |
| `create-projectxy-roles-channel.js`, `post-projectxy-announcements.js` | The ProjectXY roles and channel, and the launch posts |
| `post-moderation-guide.js` | The moderation commands guide for leadership |
| `post-v3.12-announcements.js` | The v3.12 screenshot Q&A announcements |

Post bot messages to any channel: `post-message.js` (Discord REST with `DISCORD_TOKEN` from `.env`; see `docs/ENV-AND-CHANNELS.md`).
