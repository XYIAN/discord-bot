# Release Guide — Commit, Push & Deploy

Work merges into `development`, the default branch, and that deploys nothing. **A release is a merge of `development` into `production`:** every push to `production` triggers a Railway deploy, docs-only changes included. The bot reads `CHANGELOG.md` on startup and posts to Discord automatically. This guide ensures nothing gets missed. The short, ordered version is the project skill `.claude/skills/elder-release/SKILL.md`.

## Before You Push

### 1. Update CHANGELOG.md

This is the single source of truth. The bot parses the latest entry on startup and posts it to `#changelog`.

**Add a new entry at the top:**
```markdown
## [X.Y.Z] - YYYY-MM-DD

### Short title describing the change

- Bullet point for each notable change
- Use emoji prefixes for visual scanning
```

**Until the release** the notes of each pull request stand on top under `## [Unreleased]`, in `development` too. The bot
never posts those, and its version stays the one below. For the release, give them the next free number and the day of the
release, in a last pull request into `development` or in the last one that goes in. Only the section on top is posted, so two features in one release are one
section.

**A quiet release** (the owner wants no post in #changelog) has no entry and no number of its own, because the bot posts
whatever number is new on top. Take its notes out of `## [Unreleased]`, or the next release posts them, and write them in
the plan of the feature. The deploy notice then shows the version before it and `already posted — skipped`.

**Version bumps:**
- **Major** (X.0.0) — Breaking changes or full rebuilds
- **Minor** (3.X.0) — New features, commands, systems
- **Patch** (3.2.X) — Knowledge updates, bug fixes, docs, fact syncs

### 2. Update README.md (if applicable)

Update if you changed:
- Commands (add/remove/modify)
- Role tiers or permissions
- Server channels or bot-managed content
- Documentation files
- The "What it does" feature list
- New member flow

Skip for knowledge-only patches or minor bug fixes.

### 3. Update knowledge docs (if applicable)

- **`docs/KNOWLEDGE-GUIDE.md`** — If you added a new category or changed the data format
- **`docs/PERSONA.md`** — If you changed the bot's voice, added templates, or modified the system prompt

### 4. Verify JSON (if you edited knowledge.json)

```bash
node -e "require('./data/knowledge.json'); console.log('✅ Valid JSON')"
```

A broken JSON file will crash the bot on deploy.

### 5. Create new roles

If this version grants a Discord role that does not exist yet, create it before
the merge: `node xyian-bot-project/scripts/create-achievement-roles.js --dry`,
then without `--dry`. The bot finds roles by name, so a missing one is a grant
that never happens.

## The Push

Work goes through a branch and a pull request into `development`:

```bash
git fetch origin
git switch -c feat/<name> origin/development   # never from whatever happens to be checked out
git add <files>          # by name, never -A
git commit -m "feat: short description of what changed"
git push -u origin HEAD
git log --oneline origin/development..HEAD     # only this branch's commits
gh pr create --repo XYIAN/discord-bot --base development
gh pr checks <n>         # both Node versions green
gh pr merge <n> --repo XYIAN/discord-bot --merge     # deploys nothing
```

The release is a pull request of its own. Kyle says yes before this merge, because it is the deploy:

```bash
git fetch origin
git log --oneline --first-parent origin/production..origin/development     # all of this goes live
gh pr create --repo XYIAN/discord-bot --base production --head development --title "vX.Y.Z: short description"
gh pr checks <n>         # both Node versions green
gh pr merge <n> --repo XYIAN/discord-bot --merge     # after Kyle's yes
```

**Always `--merge` for a release, never squash or rebase.** With those the two branches would no longer share their
commits, and the next release would bring conflicts. Never delete `development` after it, and commit nothing to
`production` directly.

**Titles:** the release pull request starts with the version number, so it's easy to trace deploys to commits. No `Co-Authored-By` or `Generated with` lines.

**Do not merge from ten minutes before the daily reset until its post is up**
(midnight UTC, which is 4 PM Pacific in winter and 5 PM in summer). The reset post is a timer set at boot, and nothing
sends a missed one, so a bot restarting at that moment skips the day. `!reset`
posts it by hand, at any hour: the post names the game day it is in, and the next
automatic one still goes out.

**Stacked pull requests** need a step between merges. The repo keeps merged
branches, so GitHub does not move the next one to `development` by itself, and merging it
as it is lands on the old branch and is in no release. After the base is merged and
checked: `gh pr edit <n> --repo XYIAN/discord-bot --base development`, then on its branch
`git merge origin/development` and push, so CI runs on what will be merged. Before
merging, `gh pr view <n> --repo XYIAN/discord-bot --json baseRefName` must say
`development`.

**Nothing a member would notice?** Dependencies, internal docs, tooling and skills
may go without a changelog entry and without a version in the title. CI and
Kyle's yes still apply. The boot notice then shows the current version and
`already posted — skipped`, which is correct.

## What Happens on Deploy

Railway detects the push and redeploys automatically. On startup, the bot:

1. **Parses `CHANGELOG.md`** — Reads the latest version and bullet points
2. **Checks `#changelog`** — Fetches the last message; if the version was already posted, it skips
3. **Posts to `#changelog`** — New version gets a green embed with the release notes
4. **Posts to debug** — Deploy notification with version, fact count, OpenAI status, and changelog post status (posted / skipped / failed)
5. **Loads `knowledge.json`** — Fresh data for Q&A
6. **Resumes scheduled messages** — Daily reset and guild recruitment timers restart

## Checklist

Copy this for each release:

```
- [ ] CHANGELOG.md updated with new version entry (or nothing a member would notice)
- [ ] README.md updated (if features/commands/docs changed)
- [ ] knowledge.json valid (if edited)
- [ ] Release pull request (`development` into `production`) starts with the version number
- [ ] New roles created (if the version grants any)
- [ ] Kyle said yes, release merged with `--merge`, not around midnight UTC
- [ ] CI green for the pushed commit (`gh run list --branch production --limit 1`)
- [ ] Verified deploy in #debug-logs
- [ ] Verified changelog posted (or correctly skipped) in #changelog
- [ ] `!achievements rebuild dry`, then `!achievements rebuild` (if a badge, track or threshold was added or changed; a raised tier threshold also needs `!achievements recalibrate`)
- [ ] Turned on what is new and off by default (`!lanes on`, `!herovote on`), as the owner. Its notes are public from the first start, so do it right away, and write them so that they are true while it is still off
- [ ] Asked a plain question in #arch-ai and read the answer
```

## If a deploy goes wrong

Normal is a `🚀 Bot deployed!` notice in `#debug-logs` within about three minutes
of the merge. Railway stops the old copy before the new one is live, because the
service has a volume, so a failed deploy can mean **the bot is offline**.

| What you see | What it means | What to do |
|---|---|---|
| No boot notice, and no deployment at all for the merge | GitHub has the merge but Railway never picked it up, not even as a skipped deploy. A normal merge gets a deployment within seconds. Check with the first command below: is the newest `sha` the merge commit? It happened with [PR 33](https://github.com/XYIAN/discord-bot/pull/33) on 22 December 2026 | In Railway, which needs Kyle's login: open the service, press Cmd+K, choose **Deploy latest commit** (not Railway's AI agent). The bot was never stopped, so nothing is offline meanwhile |
| No boot notice, deployment `in_progress` | Still building, or stuck | Wait up to ten minutes, then treat it as a failure |
| No boot notice, deployment `failure` | The build broke, or the bot crashed before `/health` answered | The reason is only in Railway's log, which needs Kyle's login. Compare with `npm ci` and `npm test` on a clean checkout |
| No boot notice, deployment `success` | The process runs but is not logged in to Discord, or it cannot post to `#debug-logs`. The bot retries a failed login once, after 5 seconds, then stays offline while `/health` still answers | Is XY Elder shown online in Discord? If not, Kyle restarts the service in Railway. Then the same log: `Login failed`, or the `Post channels healthy` line |
| Boot notice shows the old version | Its `⏰` time is before the merge: it is the old notice, so see the rows above. After the merge, with no changelog entry in it: normal. With one: it is not the first `## [x.y.z]` in `CHANGELOG.md` | For the last case only, fix the order (see below) in a new pull request |
| `⚠️ changelog post failed` | The bot is fine, the post is not | Read the reason on that line. The next restart tries again |
| Healthy, but answers are wrong or harmful | A knowledge or prompt change | `!ai off` (owner) stops answers in `#arch-ai` and survives redeploys. Then fix |

Deployment state, without the dashboard:

```bash
gh api 'repos/XYIAN/discord-bot/deployments?per_page=3' --jq '.[] | "\(.sha[0:7]) \(.created_at)"'
ID=$(gh api 'repos/XYIAN/discord-bot/deployments?per_page=1' --jq '.[0].id')
gh api "repos/XYIAN/discord-bot/deployments/$ID/statuses" --jq '.[] | "\(.state) \(.created_at)"'
```

**Fix forward if the bot is up and the fix is small:** a new patch version, same
steps as any release.

**A bad knowledge release is always fixed forward, never rolled back.** `!ai off`
if the answers do harm, then a corrective fragment on top of the bad text. A
rollback does not restore the old facts. They are on the volume, and booting the
old `seeds/` over them leaves a mix:

- **Stays:** every new entry, and every correction no earlier release had made to
  the same entry.
- **Goes back to its older text:** a path that an earlier release also repaired,
  because the old `seeds/knowledge.json` still lists it in `_repairs`.
- **Stays, and `#debug-logs` names it on every boot:** a corrected community fact that
  still opens with the same 60 characters. The old text is held back.
- **Old and new side by side:** a community fact whose first 60 characters changed.
  The boot merge takes the two for different facts.

A rollback to v3.48.1 or older also sets corrected community facts back, and drops one
of the two Twinborn facts. The next newer version brings them back. Simulated on
v3.38.4, a rollback undoes 21 of its 44 corrected paths and 5 of its 11 corrected
community facts. Booting the newer `seeds/` again brings the newer
text back, the wrong part included, which is what the corrective fragment has to
match.

**Roll back code if the bot is down or the cause is unclear.** Both ways need Kyle:

1. *Fastest:* Railway, the service's Deployments tab, the three dots on the last
   good deployment, **Rollback**. Kyle clicks it. `production` still holds the bad
   change, so do step 2 before the next release.
2. *In git:* on a branch from `origin/development`, undo the code but keep the changelog
   and the knowledge files:
   ```bash
   git revert -m 1 --no-commit <merge commit of the bad change in development>
   git checkout HEAD -- xyian-bot-project/CHANGELOG.md xyian-bot-project/data \
       xyian-bot-project/seeds xyian-bot-project/test/knowledge-render.test.js
   ```
   Add a new patch entry on top that says what was undone, and run `npm test`. If
   the undone code was the prompt renderer, re-pin the render test. Then pull
   request, merge and release as usual. Is there something in `development` that is not ready to go
   live? Undo it on a branch from `origin/production` instead, merge that into `production`, and then
   merge `production` into `development`.

**What a rollback does not undo:**

- **Knowledge.** A Railway rollback past a knowledge release leaves the mix
  described above, until a deploy carries the newer `seeds/` again. Step 2 keeps
  them for that reason. Write any correction against those files: against reverted
  ones the merge can find nothing to repair, and then nothing reaches production.
- **Achievement unlocks and roles** already granted.
- **Posts.** After a Railway rollback the bot may post the older version's notes
  to `#changelog` again, because it compares only with the newest post there.

## Common Scenarios

### Knowledge-only update (fact sync, new data)
1. Write a fragment under `data/knowledge-fragments/` and merge it with `scripts/merge-knowledge.js` — never edit `data/knowledge.json` by hand (full procedure: `docs/KNOWLEDGE-DROP-PLAYBOOK.md`)
2. Re-pin `test/knowledge-render.test.js`, run `npm test` from the repo root, run `scripts/answer-check.js`
3. Add patch entry to `CHANGELOG.md`
4. Release as above

### New feature (command, system, integration)
1. Edit `bot.js`
2. Add minor entry to `CHANGELOG.md`
3. Update `README.md`
4. Update relevant docs if needed
5. Release as above

### Docs-only update (no bot changes)
1. Edit the doc files
2. Add a patch entry to `CHANGELOG.md` only if members would notice (see "The Push")
3. Release as above
4. Note: The bot redeploys either way. With an entry it posts the new version to `#changelog`; without one it says `already posted — skipped`

### Posting content to Discord channels (rules, guides, etc.)
1. Post via terminal/API (not bot code)
2. Add patch entry to `CHANGELOG.md` describing what was posted
3. Update `README.md` if a new channel was filled
4. Release as above

## Smoke test for the v3.12.0 vision release

After deploying, walk through this checklist in `#arch-ai` and `#debug-logs`. Skipping any of these has historically caused regressions, so do them all on the first deploy.

**Text Q&A regression (must still work):**
- [ ] Type a normal text question in `#arch-ai`. Bot answers in-character. No vision footer, no candidate queue ping.

**Non-trusted vision rejection (no AI cost):**
- [ ] From an account that does NOT have XYIAN OFFICIAL / Admin / Moderator / Arch Legend, attach an image in `#arch-ai`. Bot must reply with the redirect embed pointing at `#arch-ai` and `#community-ai-discussion`.
- [ ] Confirm in Railway logs that `askAIWithVision` was NOT called for that message — the gate happens before any OpenAI call.

**Trusted vision happy path:**
- [ ] From a trusted account, attach a clean Archero 2 screenshot in `#arch-ai`. Bot answers in-character within ~2–4s.
- [ ] If the screenshot has new universal facts, bot reply ends with the `📸 I noticed N things…` footer and `#leadership-roundtable` gets a structured candidate post (`#debug-logs` if that channel is out of reach).
- [ ] Run `!suggestions`. New rows show 📸 / confidence / proposed category badges.

**Cooldown:**
- [ ] Same trusted account uploads another screenshot within 60s. Bot replies with the cooldown embed (no OpenAI call).
- [ ] Wait 60s, retry — succeeds.

**Categorized approval:**
- [ ] `!approve <#> runes some_test_key` files into `knowledge.runes.some_test_key` as `{ text, added_by, added_at, source }`.
- [ ] `!approve <#>` (no extra args) on a different pending row still files into `knowledge.custom_facts` (legacy path preserved).
- [ ] `!edit <#> <new text>` swaps a pending suggestion's text and stores `original_text`.

**Owner kill switch:**
- [ ] Owner runs `!ai status`. Bot replies with the status block.
- [ ] Owner runs `!ai off`. Any text or vision question in `#arch-ai` now gets the offline embed; `#debug-logs` shows the toggle.
- [ ] Owner runs `!ai on`. Q&A resumes.

**Sync round-trip:**
- [ ] Run `node scripts/sync-facts.js` (dry run). On a clean repo, expect zero "to add" rows after a real deploy with no new live activity.
- [ ] If you approved a structured-category suggestion live, confirm `flattenTexts()` finds its `.text` so it doesn't get re-listed as "to add".
- [ ] After any `--apply` run that wrote to `data/knowledge.json`, confirm `seeds/knowledge.json` was also updated (the script logs `🌱 seeds/knowledge.json refreshed`). Commit both files together.

If anything in the bottom three sections fails, do not push another deploy on top — fix forward in a new patch entry.

## Optional: Attach the Railway Volume (post-deploy, one-time)

This release ships the first-mount seeder hook (`seedDataFiles()`) that makes it safe to put a Railway Volume in front of `xyian-bot-project/data/`. Without the volume, `data/knowledge.json` lives on Railway's ephemeral filesystem and gets wiped on every redeploy — `scripts/sync-facts.js` is what currently rescues live additions back into the repo. With the volume, live `!approve` writes survive deploys directly.

**Strict ordering — do not improvise:**

1. Ship v3.12.0 first. Merge `feature/vision-learning-loop` → `main` and confirm the deploy is healthy in `#debug-logs` (`v3.12.0` posted, fact count looks right). The seeder hook MUST be running in production before you attach the volume.
2. Attach the volume:
   - Open the project in Railway → Architecture canvas → click the discord-bot service node.
   - Click `+ Add` (top right of canvas) → Volume → mount path: `/app/xyian-bot-project/data` → service: `discord-bot`.
   - Railway will trigger a new deploy as part of the attach.
3. Watch `#debug-logs` and Railway logs for the seed line:
   ```
   📦 Seeded knowledge.json from seeds/ (NNNNN bytes) — first-mount volume hydration
   ```
   This line is the proof the seeder ran. If you don't see it, **something is wrong** — likely the volume mount path is off, or `seeds/knowledge.json` didn't get baked into the image.
4. Smoke-test `#arch-ai`: ask a question that would only succeed if `knowledge.json` was loaded. If the bot answers correctly, the seed worked.
5. From now on, every `!approve` write hits the volume directly. `scripts/sync-facts.js` still works as a backup / contributor-credit mechanism, but it's no longer the only thing keeping live additions alive.

**If you ever detach + re-attach the volume**, the new volume starts empty again — the seeder will rehydrate from `seeds/knowledge.json` (i.e. last-committed snapshot). To minimize loss, run `node scripts/sync-facts.js --apply` immediately before detaching so the seed is current. The contribution ledger is rebuilt from `seeds/suggestions.json` with the `CONTRIBUTORS` variable, which has to be set for that, and only up to the last fact sync: type `!syncreport` before detaching and restore the newer copy from it ([FACT-SYNC.md](FACT-SYNC.md#the-weekly-backup-and-how-to-restore-from-it)).

**Do not** mount the volume at any path other than `/app/xyian-bot-project/data`. The seeder is only configured to hydrate that one location.

## ⚠️ CRITICAL: Version Ordering in CHANGELOG.md

The bot uses `md.match(/^## \[(\d+\.\d+\.\d+)\]/m)` to parse the version — it grabs the **first** `## [x.x.x]` entry. If an older version is listed above a newer one, the bot will think it's running the old version and may skip the changelog post entirely.

**Rules:**
- Newest version is ALWAYS the first `## [x.x.x]` entry in the file
- Entries go newest → oldest, top → bottom
- `3.10.0` comes before `3.9.17` in semver (10 > 9) — be careful with double-digit minor versions
- If you're adding a patch after a minor bump, the patch number must be higher than the current top entry

**What happens when this breaks:** The bot deploys with the wrong version, the changelog post is skipped (thinks it's a duplicate), and no debug notification shows the real version. The deploy becomes invisible.

## What NOT to Do

- **Don't push a change members would notice without updating CHANGELOG.md** — The deploy notification will show the old version and `#changelog` will skip (since it's a duplicate). This makes it impossible to trace what changed.
- **Don't break semver ordering in CHANGELOG.md** — Newest version must always be first. A v3.9.x entry above a v3.10.x entry will cause the bot to parse the wrong version.
- **Don't edit `bot.js` version manually** — Version comes from `CHANGELOG.md` only.
- **Don't push broken JSON** — This will crash the bot. Always validate first.
- **Don't push secrets** — `.env` is gitignored. Never commit tokens or API keys.
