---
name: elder-release
description: "Ship a version of the Arch 2 Addicts bot to production and prove it works: changelog entry, tests and CI, Kyle's yes, roles, merge, boot notice, #changelog post, achievements rebuild, live question. Use when Kyle says ship, release, deploy or merge for this repo, before merging ANY pull request to main (every merge deploys), and when a deploy has gone wrong."
---

# Release XY Elder

The detail and the reasons are in
[`RELEASE-GUIDE.md`](../../../xyian-bot-project/docs/RELEASE-GUIDE.md). This is
the order.

**The iron rule: a merge to `main` is a production deploy,** docs included.
Nothing merges without Kyle's yes in the picker. One yes covers every step you
listed in that picker, so list them all and then do not stop to ask again.

**Nothing a member would notice** (dependencies, internal docs, skills)? No
changelog entry and no version in the title. The rest still applies: CI, Kyle's
yes, the clock, the boot notice. That notice then shows the **current** version
and `already posted — skipped`.

## 1. Before you ask

1. **Changelog.** A new `## [x.y.z] - YYYY-MM-DD` at the **top** of
   `xyian-bot-project/CHANGELOG.md`. That heading is the version; `package.json`
   has none. Minor for a feature, patch for knowledge, fixes and docs. Members
   read the text in `#changelog`, so write it for them. New or changed commands,
   roles or channels also go in the README.
2. **Tests,** from the repo root: `npm test` and
   `node --check xyian-bot-project/bot.js`. Knowledge or prompt changed? The full
   `answer-check.js` run is required too (skill `knowledge-drop`).
   A new or changed post? **Look at it,** as well as testing it: put it in
   `#beta-testing` and open it in Claude in Chrome on the Mac. Look with one vote or
   entry and with many, in the full width and in a column as narrow as a phone. Are the
   pictures there and whole, do bars and columns line up, does anything wrap badly, is
   there an internal id a member cannot use? A test cannot see any of that. Before the
   merge every command still answers with the OLD version, so build the payload from
   this branch's `lib/` and post it with a one-off script and the bot token. Never start
   a second copy of the bot for it.
3. **PR and CI.** Title starts with the version. No `Co-Authored-By` or
   `Generated with` lines in commits. Then
   `gh pr checks <n> --repo XYIAN/discord-bot`: both Node versions green. Railway
   does not wait for CI, so a red merge still deploys.
4. **Only this release.** `git log --oneline origin/main..HEAD` lists no commit
   from someone else's branch. If it does, the merge would ship that too.
5. **Roles.** Does the version grant a role that is new? Run this branch's copy of
   the script. It must not say "would create" by the time you merge:
   ```bash
   MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
   node --env-file="$MAIN/xyian-bot-project/.env" xyian-bot-project/scripts/create-achievement-roles.js --dry
   ```

## 2. Ask Kyle once

One `AskUserQuestion`, recommendation first. Put in it: the version, what members
will notice, the PR and its CI result, and each of these that applies:

- creating the new roles
- merging (which deploys)
- running the achievements rebuild as Kyle, in `#debug-logs`
- the exact questions and commands you will type as Kyle, and where

Is Kyle about to leave? Ask whether it may finish without them. If not, do not
start (`elder-threads`, section 6).

## 3. Ship

1. **Create the roles first,** without `--dry`. The bot grants roles by name, so
   a missing role is a grant that silently never happens.
2. **Check the clock.** Do not merge from ten minutes before the daily reset
   (midnight UTC: 4 PM Pacific in winter, 5 PM in summer) until its post is in
   `#general`. It is a timer, and a bot restarting at that moment skips the day.
3. **Merge:** `gh pr merge <n> --repo XYIAN/discord-bot --merge`. Stacked PRs go
   base first, each checked before the next, and the next one has to be moved to
   `main` first or it deploys nothing: see "Stacked pull requests" in the guide.

## 4. Prove it

```bash
gh api 'repos/XYIAN/discord-bot/deployments?per_page=1' --jq '.[0] | "\(.id) \(.sha[0:7]) \(.created_at)"'
gh api repos/XYIAN/discord-bot/deployments/<id>/statuses --jq '.[0].state'
gh run list --repo XYIAN/discord-bot --branch main --limit 1
MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
node "$MAIN/xyian-bot-project/scripts/read-channel.js" debug-logs 60 | grep -B1 -A6 'Bot deployed' | tail -8
node "$MAIN/xyian-bot-project/scripts/read-channel.js" changelog 1
```

1. **Deployment** is for your merge commit. GitHub can say `in_progress` after the
   bot is already up.
2. **Boot notice,** within about three minutes. First check its `⏰` time: before
   your merge means it is the old one. Then: your version, a fact count that makes
   sense, OpenAI ready, `posted to #changelog`, and no `⚠️` line you did not
   expect.
3. **`#changelog`** shows your notes, whole.
4. **Rebuild,** if a badge, track or threshold was added or changed, or the boot
   notice says past posts are not counted. The notice does **not** warn about a
   new badge on an old track. Do it right away: until then the bot announces that
   badge in public, member by member. As Kyle in `#debug-logs`:
   `!achievements rebuild dry`, read the summary, then `!achievements rebuild`,
   a few minutes each. A raised **tier** threshold also needs
   `!achievements recalibrate dry`, then without `dry` (skill `achievements`).
5. **Live question** in `#arch-ai`, as Kyle, typed exactly as a member would. **No
   "test" or "release check" in front:** that wording alone has made the bot say
   it knows nothing. Read the reply with `read-channel.js arch-ai 8`.
   - Knowledge release: one question on a repaired fact, one on a new fact, and
     one the bot must decline.
   - Anything else: one ordinary question, plus the command or feature you
     changed. For achievements that is `!achievements` and `!rank`.
   - Something the bot posts changed: open the real post in Chrome too and judge how
     it looks, not only whether it came.

Typing as Kyle means Claude in Chrome on the Mac. Read the trap channel rules in
the `official-discord` skill before opening Discord. No Chrome? Ask Kyle to type
them.

## 5. If it goes wrong

Follow "If a deploy goes wrong" in
[`RELEASE-GUIDE.md`](../../../xyian-bot-project/docs/RELEASE-GUIDE.md): which
symptom means what, fixing forward against rolling back, and what a rollback does
not undo. Do not merge another change on top while you are still finding out. A
fix is a new merge, so it needs a new yes.

Tell Kyle at once if the bot is down or is telling members something wrong.
`!ai off`, typed by Kyle, stops all answers in `#arch-ai` and survives a
redeploy.

## 6. Finish

Report: version, merge commit, boot notice time, the live answers, and anything
you did not verify. Update the handoff, free the shared resources
(`elder-threads`), and list the finished branch and session for clean-up.
