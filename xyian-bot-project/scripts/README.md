# Bot maintenance scripts (`xyian-bot-project/scripts`)

| Script | Purpose |
|--------|---------|
| **`sync-facts.js`** | Pull `!addfact` from #arch-ai, merge into `knowledge.json`, credit `suggestions.json`. `--apply`, `--notify`. |
| **`audit-arch-ai-full.js`** | Full #arch-ai history vs repo; finds missed `!addfact` / `!suggest`. `--json` for report file. |
| **`categorize-knowledge.js`** | Move bulk `custom_facts` prefixed with `weapons category` / `Runes:` / Godforge into **weapons** / **runes** / **gear_sets`. Re-run after large uncategorized dumps. |
| **`approve-all-suggestions.js`** | Recovery: approve all `suggestions.json` entries as facts + DMs. `--dry-run`. |
| **`send-sync-dm.js`** | Retroactive DM to one user by username after a sync. |
| **`answer-check.js`** | Asks the REAL model the real questions and asserts on the ANSWER. Needs `OPENAI_API_KEY`; ~$0.80 and ~30 minutes for 75 cases (it paces under the 200k/min TPM ceiling and retries 429s) — run it in the background. Run before shipping any `knowledge.json` or prompt change. |
| **`ask.js`** | Ask the real model a few questions with the production prompt and print the FULL answers; `--repeat N` to sample. For diagnosing one failed answer-check case in two minutes instead of re-running all of them. |
| **`merge-knowledge.js`** | **The one way to fold knowledge in.** Applies a fragment from `data/knowledge-fragments/` — structured topics *and* `custom_facts` — additively. `--repair <path>` overwrites one reviewed value; `--dry-run` first. Backs up and validates before writing. |
| **`read-channel.js`** | Print a channel's recent messages as text, each with its message id. `--list` for channel names. Read-only. |
| **`post-message.js`** | **Post or edit as XY Elder** with the bot token: `<channel> --file <text> [--reply-to <id> \| --edit <id>] [--dry]`. Member-facing replies go out this way, never typed as Kyle. |
| **`add-patch-notes.js`** | The v1.1.7 patch-notes drop (one-shot, pre-dates the fragment workflow; kept for the record). |

Post bot messages to any channel: `post-message.js` (Discord REST with `DISCORD_TOKEN` from `.env`; see `docs/ENV-AND-CHANNELS.md`).
