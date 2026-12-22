# Release Guide — Commit, Push & Deploy

Every merge or push to `main` triggers a Railway deploy, docs-only changes included. The bot reads `CHANGELOG.md` on startup and posts to Discord automatically. This guide ensures nothing gets missed. The short, ordered version is the project skill `.claude/skills/elder-release/SKILL.md`.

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

Work goes through a branch and a pull request. Kyle says yes before the merge,
because the merge is the deploy.

```bash
git switch -c feat/<name>
git add <files>          # by name, never -A
git commit -m "vX.Y.Z: Short description of what changed"
git push -u origin HEAD
gh pr create --repo XYIAN/discord-bot --base main
gh pr checks <n>         # both Node versions green
gh pr merge <n> --repo XYIAN/discord-bot --merge     # after Kyle's yes
```

**Commit message format:** Start with the version number so it's easy to trace deploys to commits. No `Co-Authored-By` or `Generated with` lines.

**Do not merge from ten minutes before the daily reset until its post is up**
(midnight UTC, which is 4 PM Pacific in winter and 5 PM in summer). The reset post is a timer set at boot, and nothing
sends a missed one, so a bot restarting at that moment skips the day. `!reset`
posts it by hand.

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
- [ ] CHANGELOG.md updated with new version entry
- [ ] README.md updated (if features/commands/docs changed)
- [ ] knowledge.json valid (if edited)
- [ ] Commit message starts with version number
- [ ] New roles created (if the version grants any)
- [ ] Kyle said yes, pull request merged, not around midnight UTC
- [ ] CI green for the pushed commit (`gh run list --limit 1`)
- [ ] Verified deploy in #debug-logs
- [ ] Verified changelog posted (or correctly skipped) in #changelog
- [ ] `!achievements rebuild dry`, then `!achievements rebuild` (if a track or threshold changed)
- [ ] Asked a plain question in #arch-ai and read the answer
```

## If a deploy goes wrong

Normal is a `🚀 Bot deployed!` notice in `#debug-logs` within about three minutes
of the merge. Railway stops the old copy before the new one is live, because the
service has a volume, so a failed deploy can mean **the bot is offline**.

| What you see | What it means | What to do |
|---|---|---|
| No boot notice, deployment `in_progress` | Still building, or stuck | Wait up to ten minutes, then treat it as a failure |
| No boot notice, deployment `failure` | The build broke, or the bot crashed before `/health` answered | The reason is only in Railway's log, which needs Kyle's login. Compare with `npm ci` and `npm test` on a clean checkout |
| No boot notice, deployment `success` | The process runs but is not logged in to Discord (it retries every 5 seconds), or it cannot post to `#debug-logs` | Is XY Elder shown online in Discord? Then the same log: `Login failed`, or the `Post channels healthy` line |
| Boot notice shows the old version | Its `⏰` time is before the merge: it is the old notice, so see the rows above. After the merge: the new entry is not the first `## [x.y.z]` in `CHANGELOG.md` | Fix the order (see below) in a new pull request |
| `⚠️ changelog post failed` | The bot is fine, the post is not | Read the reason on that line. The next restart tries again |
| Healthy, but answers are wrong or harmful | A knowledge or prompt change | `!ai off` (owner) stops answers in `#arch-ai` and survives redeploys. Then fix |

Deployment state, without the dashboard:

```bash
ID=$(gh api 'repos/XYIAN/discord-bot/deployments?per_page=1' --jq '.[0].id')
gh api "repos/XYIAN/discord-bot/deployments/$ID/statuses" --jq '.[] | "\(.state) \(.created_at)"'
```

**Fix forward if the bot is up and the fix is small:** a new patch version, same
steps as any release.

**Roll back if the bot is down or the cause is unclear.** Both ways need Kyle:

1. *Fastest:* Railway, the service's Deployments tab, the three dots on the last
   good deployment, **Rollback**. Kyle clicks it. `main` still holds the bad
   change, so do step 2 before anything else is merged.
2. *In git:* on a branch, `git revert -m 1 --no-commit <merge commit>`, then
   `git checkout HEAD -- xyian-bot-project/CHANGELOG.md` to keep the history, and
   add a new patch entry on top that says what was undone. Pull request and merge
   as usual.

**What a rollback does not undo:**

- **Knowledge.** `data/` is on the volume. Facts added or repaired by the bad
  version stay live. Correct them with a new fragment.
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
2. Add patch entry to `CHANGELOG.md`
3. Release as above
4. Note: The bot will redeploy but `#changelog` will post the new version — this is fine and expected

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
- [ ] If the screenshot has new universal facts, bot reply ends with the `📸 I noticed N things…` footer and `#debug-logs` gets a structured candidate ping.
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

**If you ever detach + re-attach the volume**, the new volume starts empty again — the seeder will rehydrate from `seeds/knowledge.json` (i.e. last-committed snapshot). To minimize loss, run `node scripts/sync-facts.js --apply` immediately before detaching so the seed is current.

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

- **Don't push without updating CHANGELOG.md** — The deploy notification will show the old version and `#changelog` will skip (since it's a duplicate). This makes it impossible to trace what changed.
- **Don't break semver ordering in CHANGELOG.md** — Newest version must always be first. A v3.9.x entry above a v3.10.x entry will cause the bot to parse the wrong version.
- **Don't edit `bot.js` version manually** — Version comes from `CHANGELOG.md` only.
- **Don't push broken JSON** — This will crash the bot. Always validate first.
- **Don't push secrets** — `.env` is gitignored. Never commit tokens or API keys.
