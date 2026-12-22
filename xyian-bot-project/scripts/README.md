# Bot maintenance scripts (`xyian-bot-project/scripts`)

| Script | Purpose |
|--------|---------|
| **`sync-facts.js`** | Pull `!addfact` from #arch-ai, merge into `knowledge.json`, credit `suggestions.json`. `--apply`, `--notify`. |
| **`audit-arch-ai-full.js`** | Full #arch-ai history vs repo; finds missed `!addfact` / `!suggest`. `--json` for report file. |
| **`categorize-knowledge.js`** | Move bulk `custom_facts` prefixed with `weapons category` / `Runes:` / Godforge into **weapons** / **runes** / **gear_sets**. Re-run after large uncategorized dumps. |
| **`approve-all-suggestions.js`** | Recovery: approve all `suggestions.json` entries as facts + DMs. `--dry-run`. |
| **`send-sync-dm.js`** | Retroactive DM to one user by username after a sync. |
| **`answer-check.js`** | Asks the REAL model the real questions and asserts on the ANSWER. Needs `OPENAI_API_KEY`; ~$1.80 and ~70 minutes for 125 cases (it paces under the 200k/min TPM ceiling and retries 429s) — run it in the background. Run before shipping any `knowledge.json` or prompt change. |
| **`ask.js`** | Ask the real model a few questions with the production prompt and print the FULL answers; `--repeat N` to sample. For diagnosing one failed answer-check case in two minutes instead of re-running all of them. |
| **`merge-knowledge.js`** | **The one way to fold knowledge in.** Applies a fragment from `data/knowledge-fragments/` — structured topics *and* `custom_facts` — additively. `--repair <path>` overwrites one reviewed value; `--dry-run` first. Backs up and validates before writing. |
| **`read-channel.js`** | Print a channel's recent messages as text, each with its message id. `--list` for channel names. Read-only. |
| **`post-message.js`** | **Post or edit as XY Elder** with the bot token: `<channel> --file <text> [--reply-to <id> \| --edit <id>] [--dry]`. Member-facing replies go out this way, never typed as Kyle. |
| **`achievements-report.js`** | Replay all channel history through the achievements engine and print who holds what. Read-only. `--since <date>`, `--json <file>`. Run before and after any badge change. Does not read threads or forum posts, so it can undercount slightly; `!achievements rebuild dry` is the exact preview. |
| **`create-achievement-roles.js`** | Create any missing role from `ACHIEVEMENT_ROLES` and put it above ArchAddict so its color shows. Skips roles that exist. `--dry` first; run it BEFORE deploying a version that grants a new role. |
| **`audit-contributions.js`** | Find `!suggest` / `!addfact` / `!opinion` messages that were never credited. Read-only. |
| **`credit-missing-contributions.js`** | Credit what the audit found. `--dry-run` first, then `--apply`. |
| **`add-patch-notes.js`** | The v1.1.7 patch-notes drop (one-shot, pre-dates the fragment workflow; kept for the record). |

## One-off setup and announcement scripts

Already run. Kept as the record of how each thing was made, and as the pattern
for the next one. The `create-*` scripts skip what already exists.

| Script | What it made |
|--------|--------------|
| `create-achievements-channel.js` | #achievements |
| `create-dab-corner.js`, `post-dab-corner-intro.js` | #dab-corner and its pinned welcome |
| `create-projectxy-roles-channel.js`, `post-projectxy-announcements.js` | The ProjectXY roles and channel, and the launch posts |
| `post-moderation-guide.js` | The moderation commands guide for leadership |
| `post-v3.12-announcements.js` | The v3.12 screenshot Q&A announcements |

Post bot messages to any channel: `post-message.js` (Discord REST with `DISCORD_TOKEN` from `.env`; see `docs/ENV-AND-CHANNELS.md`).
