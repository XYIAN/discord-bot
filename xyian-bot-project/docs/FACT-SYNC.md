# Fact Sync — Pulling Live Facts Into the Repo

## Why This Exists

Users add facts to the bot via `!addfact` and admins approve suggestions via `!approve`. These get stored in `knowledge.json` on the Railway volume, which survives redeploys. Syncing them back gives the repo a reviewed copy, and `seeds/knowledge.json` is what rebuilds the volume if it is ever lost.

The script also **credits contributors** — every `!addfact` message is linked to its author and recorded in `seeds/suggestions.json` as an approved contribution, by a neutral key instead of a name or a Discord id (see [How Contributor Credit Works](#how-contributor-credit-works)). The bot adds it to its live ledger at the next start. This is how the role tier system (Arch Scholar @ 5, Arch Sage @ 15) tracks progress regardless of whether a user contributed via `!suggest` or `!addfact`.

## The Script

**Location:** `scripts/sync-facts.js`

The script automates what was previously a manual process:
1. Pulls all `!addfact` messages from `#arch-ai` via Discord API
2. Checks `seeds/suggestions.json` for approved suggestions
3. Compares against the current `knowledge.json` to find new facts
4. Adds new facts to `custom_facts` in `knowledge.json`
5. **Credits contributors**: ensures every `!addfact` author has matching approved entries in `seeds/suggestions.json` (with `approvedVia: "fact_sync"`)
6. Optionally posts a sync summary to `#arch-ai` and `#debug-logs`
7. Optionally DMs contributors about their credited contributions with tier progress

**Duplicate detection (`isAlreadySynced`):** Uses substring overlap (first 40 chars, full containment, optional stripping of `weapons category` / `Runes:` / `Collectables:` prefixes) and Unicode apostrophe normalization. It does **not** use a “any 3 of 5 long keywords” rule — that caused false positives when many rune posts shared words like “damage.” Approved suggestion IDs **30–33** are skipped when pushing to `custom_facts` because that text is already represented under **`damage_terminology`** (wording differs from the archived `!suggest` lines).

### Usage

```bash
cd xyian-bot-project

# Dry run — see what would be added/credited without changing anything
node scripts/sync-facts.js

# Apply — write new facts to knowledge.json + credit contributors in seeds/suggestions.json
node scripts/sync-facts.js --apply

# Apply + notify — write facts, credit contributors, post to Discord, and DM contributors
node scripts/sync-facts.js --notify
```

### What each mode does

| Mode | Reads Discord | Writes knowledge.json | Credits in seeds/suggestions.json | Posts to Discord | DMs contributors |
|------|--------------|----------------------|-----------------------------------|-----------------|-----------------|
| (default) | Yes | No | No | No | No |
| `--apply` | Yes | Yes | Yes | No | Yes, those newly credited |
| `--notify` | Yes | Yes | Yes | Yes (#arch-ai + #debug-logs) | Yes |

## Full Sync Workflow

When the user asks to "sync facts", "update knowledge from Discord", "pull live facts", or similar:

### Step 1: Run the dry run
```bash
cd xyian-bot-project
node scripts/sync-facts.js
```
Review what it found. If there are 0 new facts, the repo is already up to date.

The dry run also says whether `--apply` would refuse. It writes and sends nothing at
all when `CONTRIBUTORS` or `OWNER_ID` is missing from the `.env`, when a key in
`CONTRIBUTORS` disagrees with who wrote the messages, or when somebody contributed for
the first time and has no key yet. For a new person, add the key it names to
`CONTRIBUTORS` ([ENV-AND-CHANNELS.md](ENV-AND-CHANNELS.md#contributors)), in the `.env`
and in Railway. Railway first: a bot that starts with a key it does not know holds
those records back and says so in `#debug-logs`.

### Step 2: Apply with notification
```bash
node scripts/sync-facts.js --notify
```
This writes to `knowledge.json` and posts the sync summary to Discord.

### Step 3: Review the diff
```bash
git diff data/ seeds/
```
Review both `knowledge.json` (new facts) and `seeds/suggestions.json` (contributor credits, by key). If any facts should be moved from `custom_facts` into a proper category (e.g. a character skill should go in `characters`), do that manually now.

### Step 4: Update CHANGELOG.md
Add a patch entry:
```markdown
## [X.Y.Z] - YYYY-MM-DD

### Fact sync

- 📦 Synced N community-contributed facts from live bot into permanent memory
- Contributors: user1, user2
```

### Step 5: Re-pin, test, commit
New facts change the rendered prompt, so re-pin `test/knowledge-render.test.js`
([playbook](KNOWLEDGE-DROP-PLAYBOOK.md), Step 6), then run `npm test` from the
repo root.
```bash
git add xyian-bot-project/data/knowledge.json xyian-bot-project/seeds/knowledge.json \
        xyian-bot-project/seeds/suggestions.json xyian-bot-project/CHANGELOG.md \
        xyian-bot-project/test/knowledge-render.test.js
git commit -m "vX.Y.Z: Fact sync"
```
Name the files, never `git add -A`. Then release it the usual way
([RELEASE-GUIDE.md](RELEASE-GUIDE.md), "The Push").

### Step 6: Deploy and changelog post (required)
**Every knowledge-base update must result in a #changelog post.** The bot posts release notes to `#changelog` on startup when the version in `CHANGELOG.md` is new. So after pushing:

1. **Deploy** the app (e.g. trigger a Railway deploy or restart the bot).
2. On startup the bot will post the new version’s bullets to `#changelog` (or skip if that version was already posted).
3. If you don’t deploy, the changelog channel will not be updated — add a reminder to deploy after any fact sync or audit that changes `knowledge.json`.

### Step 7: Verify deploy
Check `#debug-logs` for the deploy notification and `#changelog` for the version post.

## The Weekly Backup, and How to Restore From It

Two files live on the Railway volume and change there every day: the knowledge base
(`data/knowledge.json`) and the suggestions ledger (`data/suggestions.json`, which
every contributor rank is counted from). Once a week the bot attaches both to its
**Weekly Knowledge Sync** post in `#debug-logs`, as `knowledge-YYYY-MM-DD.json` and
`suggestions-YYYY-MM-DD.json`. Those posts are the only copy of what changed live
since the last fact sync, so do not delete them. The rules are in
`lib/weekly-backup.js`.

- **When:** Sundays at 10 AM Pacific, if there is something new, something waiting for
  review, or a ledger that changed since a post last carried it. If the bot was down or
  restarting at that moment and the ledger has changed, it posts at its next start; a
  week with only new facts waits for the next Sunday. A moderator can type
  `!syncreport` at any time. Do that before anything that could touch the volume.
- **What counts as saved:** only a post that really carries the file. If Discord
  refuses both together, the bot tries the ledger alone, then the knowledge base
  alone, then text only. The post names whatever is missing, and the next Sunday
  tries again even if the week was quiet.
- **The ledger file holds member ids.** Keep it in `#debug-logs`, which only staff can
  open. It never goes into this repo: the repo is public. `data/suggestions*.json` is
  ignored by git, and `test/no-member-ids.test.js` fails on an id in any file of the repo,
  except one that is split up or encoded, in base64 for example.

**To restore one of the two files** (this needs Kyle's Railway login):

1. If the bot still runs, type `!syncreport` first, so that nothing newer is lost. Then
   find the post in `#debug-logs` with the file you want, right-click the file and copy
   its link. Discord's links to files stop working after about a day; copy it again then.
2. Open a shell inside the service, because the volume is only there. On the Mac:

   ```bash
   brew install railway     # once
   railway login            # once
   railway link             # once: choose the project and the bot's service
   railway ssh
   ```
3. In that shell, with the link in quotes. The first line changes nothing: it says what
   the file holds and which live records it does not have. The second puts it in place:

   ```bash
   node /app/xyian-bot-project/scripts/restore-backup.js '<link>'
   node /app/xyian-bot-project/scripts/restore-backup.js '<link>' --apply
   ```

   The script knows the ledger from the knowledge base, refuses a file that is neither,
   and keeps the file that was in place beside the new one as `….before-restore-….json`.
4. **The ledger:** no restart needed, the bot reads it each time. The script says how many
   approved records it has, and `!contributions` must show the same total. (The backup
   may have more records than that: it also has the pending and rejected ones.) Then type
   `!reconcile dry`, which lists the roles that `!reconcile` would give. If anybody was ever
   deleted with `!forget`, restart all the same: that takes them out of the file again.
   Suggestions from after the backup are not in it, and the next new ones get their numbers.
   The posts about them in #leadership-roundtable still have the words. As soon as such a number is
   used again, the post says that it is not on the list any more, and its buttons go. Whatever is
   still useful has to be sent in again. The other way round, whatever was turned down after the backup waits
   for a decision again, with its buttons. What was added is marked as added again by itself, because its fact is
   still in the knowledge base. **One exception:** when an official had changed the words after the backup, the ledger has the
   old ones, so it waits again. Press **No** there, or the old words go in beside the new ones.
   What its author, or an official for them, took back stays taken back.
   **The knowledge base:** restart the service at once. The bot holds this file in memory,
   and its next save would write the old content back.

The script is tested (`test/restore-backup.test.js`). Steps 2 and 3 have not been
rehearsed on the real service. Without `--apply` they are safe to try on any day.

**If the whole volume was lost,** the bot has already rebuilt part of the ledger from
`seeds/suggestions.json` and `CONTRIBUTORS` when it started. The last backup from before
the loss has more, so put that one in place all the same. It may not be the newest file
in `#debug-logs`: the bot also backs up the rebuilt ledger. Each post says how many
records its file has.

**If the ledger is damaged or cannot be read,** the bot never writes over it. A damaged
file is moved to `data/suggestions.damaged-….json` before the bot connects, and the bot
starts a new one from the seed. A file that is there but cannot be read at all stays
where it is: nothing is restored or saved, `!suggest` says that it could not save, and
`#debug-logs` gets an ❌ line, until a restart finds it readable again.

## How Roles and Promotions Work

The fact sync interacts with the role tier system:

### Live (handled by the bot automatically)
- **`!suggest`** — Any AI Enabled user can submit a suggestion
- **"Save for Arch AI"** (hold a message, then Apps) — the same people. It becomes the same kind of record, for the author of the message
- **`!approve`** — Admin approves → fact added to live knowledge.json → DM sent to contributor with progress → `checkTierUpgrade()` runs automatically:
  - **5 approved** → Auto-promote to **Arch Scholar** + DM + debug notification
  - **15 approved** → Auto-promote to **Arch Sage** + DM + debug notification
- **`!reject`** — Admin rejects → DM sent to contributor with reason

### Repo sync (handled by this script + manual steps)
- The script syncs facts that were added via `!addfact` (direct adds by Arch Scholar+)
- Approved suggestions are already in the live `knowledge.json` — the script catches any that aren't in the repo yet
- **Contributor credit**: the script scans ALL `!addfact` messages and creates matching approved entries in `seeds/suggestions.json` for any that aren't already tracked. This means `!addfact` contributions count toward tier progression just like `!suggest` → `!approve` ones.
- With `--notify`, the script DMs contributors about their newly credited contributions and tier progress (see [DM template](#dm-template-for-sync-notify) below)
- Role promotions themselves happen at the next start of the bot, when `reconcileContributorRoles()` compares everyone's approved count with their roles, or with `!reconcile`. Roles given that way are listed in `#debug-logs`. There is no public post and no DM

## Vision-sourced approvals (v3.12.0+)

When a moderator approves a suggestion that came from a screenshot (`source: 'vision'` in the live `suggestions.json`) using `!approve <#> <category> <key>`, the bot writes the entry into a structured top-level category (e.g. `runes.frostshard_rune`) rather than `custom_facts`. The sync script round-trips this correctly:

- `flattenTexts()` reads the `.text` field from object entries so duplicate detection covers both curated and contributed entries.
- `applyApprovedToKnowledge()` in [`scripts/sync-facts.js`](../scripts/sync-facts.js) mirrors the bot's logic: when an approved suggestion has `approved_category` and `approved_key`, the script files it under that locator using the unified `{ text, added_by, added_at, source }` shape.
- Vision-sourced approvals show `source: 'vision'` in the synced entry; text-sourced approvals show `source: 'suggestion'`; a message that somebody saved for Arch AI shows `source: 'message'` and is credited to its author; an answer to a question that Arch AI could not answer shows `source: 'question'`; bulk-credited `!addfact` rows show `source: 'addfact'`.
- Approvals without a category (`!approve <#>` only) still land in `custom_facts` — the legacy path is fully preserved.

If the script encounters an `approved_category` it doesn't recognize, it falls back to `custom_facts` with a warning rather than crashing. The bot's `KNOWLEDGE_CATEGORIES` whitelist is the strict gate at approval time.

### DM template for sync (--notify)

When a contributor has newly credited facts, the script sends them a single DM (same idea as the bot’s `!approve` DM). Template:

```
✅ **Your contributions have been synced!**

N of your facts have been reviewed and added to the bot's permanent knowledge base.

**Fact(s) added to the knowledge base:**

> First fact text (up to 400 chars)…
> Second fact text (if multiple)…

You now have **X** approved contribution(s). Y more until **Arch Scholar**!   (or "You've reached the highest tier!")

*Thank you for making the bot smarter for everyone!*
```

- **Who gets the DM:** Every contributor who had at least one fact credited in this run, except the owner (`OWNER_ID`).
- **Verifying DMs:** The script posts to **#debug-logs** after sending DMs. The message includes:
  - **DMs sent to:** list of usernames who received the DM
  - **DM failed:** list of usernames where the DM could not be sent (e.g. DMs disabled)
- So after a sync you can confirm e.g. that `fails_8743` was notified by checking the debug post for "DMs sent to: fails_8743".

## Role Tier Reference

| Tier | Role | Threshold | Can Do |
|------|------|-----------|--------|
| 1 | AI Enabled | React with 🤖 | Ask questions, `!suggest` |
| 2 | Arch Scholar | 5 approved suggestions | + `!addfact`, `!faq`, `!listfacts` |
| 3 | Arch Sage | 15 approved suggestions | + `!removefact` |

Admins and verified guild members bypass all tier checks.

## Troubleshooting

**Script says "0 new facts" but I know there are facts on the live bot:**
- The script compares by text content (fuzzy match on first 40 chars). If you manually added a cleaned-up version, it may already match.
- Check if the facts are in a proper category instead of `custom_facts` — they count either way.
- Even if 0 new facts, there may still be uncredited contributions — check the "Contributor Credit" section of the output.

**Contributor has facts but 0 approved count:**
- This happens when `!addfact` was used before the credit system existed. Run the sync script with `--apply` to retroactively credit all `!addfact` contributions.
- Credits are tagged with `approvedVia: "fact_sync"` to distinguish them from regular `!suggest` → `!approve` entries.

**DISCORD_TOKEN not set:**
- Scripts load env from `xyian-bot-project/`: `.env` then `.env.local` (`.env.local` overrides). Put the bot token in `.env.local` or `.env` so the app sends as the bot.

**JSON validation failed after sync:**
- Run `node -e "require('./data/knowledge.json'); console.log('✅ Valid')"` to check.
- If broken, check for trailing commas or unclosed quotes in the new entries.

## How Contributor Credit Works

The tier system counts approved entries by `userId` in the live ledger, `data/suggestions.json` on the Railway volume. There are two paths to get entries there:

1. **`!suggest` → `!approve`**: The bot writes directly to the live ledger at approve time.
2. **`!addfact` → fact sync**: The sync script creates an approved entry in `seeds/suggestions.json` for any `!addfact` contribution that doesn't already have one there. The bot adds it to the live ledger at its next start.

Both paths result in identical entries for tier counting. The only difference is the `approvedVia` field:
- `!approve` entries: no `approvedVia` field (standard flow)
- Fact sync entries: `approvedVia: "fact_sync"`

The script skips the owner (`OWNER_ID`) when sending DMs but still credits their contributions.

### Who a contributor is: keys, not ids

This repo is public, so `seeds/suggestions.json` names nobody. Each record has a key,
`"contributor": "c1"`. Which member that is stands in the `CONTRIBUTORS` variable, in
Railway and in the `.env` the scripts read
([format](ENV-AND-CHANNELS.md#contributors)). At every start the bot puts the id and
the username back and adds the records that the live ledger lacks
(`lib/contributors.js`, `lib/contributions.js`):

- **The live ledger always wins.** Nothing in it is changed or removed. A record
  counts as already there when its text is there, when it was edited there, or when it
  came back earlier under another number. If another suggestion has taken its number,
  it gets a free one.
- **Nothing is saved half.** A record whose key is missing or cannot be trusted is held
  back, with an ❌ line in `#debug-logs` at every start until `CONTRIBUTORS` is right. If
  an entry is missing but the live ledger is complete, it is a ⚠️ line.
- **The log counts by key**, for example
  `🛟 Restored 3 contribution record(s) … (c1: 1, c2: 2)`, and names any key that
  reaches 5 or 15 with it. Those roles are given without a public post or a DM.

**Swapped or wrong keys.** The bot does not use a key when the live ledger credits the
same contribution to another account (one record is enough: if all others agree, look at
that live record first), when `knowledge.json` credits another username for all of its
contributions, or when Discord knows no such account or calls it by the username of
another key. What this cannot see: a stranger's id beside the right username, for a key
that has nothing in the live ledger yet (a new contributor, or anybody after the volume
was lost). The bot then only warns that Discord shows another username. It also believes
the live ledger, so it cannot see a mistake that is already in there.

**When a wrong key was already used,** for example a stranger's id after a lost volume,
correcting `CONTRIBUTORS` is not enough: the restored records stay with the stranger,
because the bot never changes a live record. The log then says that the bot restored them
itself. To repair it:

1. Correct `CONTRIBUTORS`.
2. Put the last backup from before the mistake in place, as described
   [above](#the-weekly-backup-and-how-to-restore-from-it). If there is none, type
   `!syncreport`, take the wrong records out of that file (they have the stranger's id and
   `"restoredFromArchive": true`), post the file in `#debug-logs` and restore it from
   there. Without `--apply` the script lists the records that would go: they must be
   exactly those.
3. Restart. The bot restores the records to the right person, with their roles.
4. Take the role from the stranger with `!role @user remove Arch Scholar`. The bot never
   takes one away.

**Somebody who asked to be forgotten** (`!forget`, [FORGET-A-MEMBER.md](FORGET-A-MEMBER.md))
keeps their key in `CONTRIBUTORS` until nothing of theirs is in `seeds/` any more. The bot
needs it to know whose records those are: at every start it takes the id and the name out of
whatever `seeds/` or a restored backup brought back. The record itself stays in the live ledger,
with `a member` in place of the name, and counts for nobody.

The history of this repo was deliberately not rewritten. Usernames stay where they are
public credit: `knowledge.json`, the changelog and these docs.
