---
name: elder-health
description: "Read-only health check of the live Arch 2 Addicts bot and its repo: deploy and boot state, errors in #debug-logs, the daily reset, tests, CI, npm audit, pending suggestions, activity and badge numbers, dead doc links, open PRs and issues. Use when Kyle asks for a health check, whether the bot is OK, what is broken or stale, or before planning a new stretch of work. Reports, then asks once; fixes nothing by itself."
---

# Health check for XY Elder

**Read only.** Nothing here writes to the repo, Discord or Railway. Fixes come
after Kyle picks them. Do not run `answer-check.js` or `ask.js`: they cost money
and are not part of a health check.

## 1. Run the checks

Send the blocks as parallel calls, from the repo root.

**Production.** What is live, and is it what `production` says?

```bash
git fetch -q origin
git log -1 --format='production %h %cI' origin/production
git log --oneline --first-parent origin/production..origin/development     # merged, not live yet
gh api 'repos/XYIAN/discord-bot/deployments?per_page=1' --jq '.[0] | "deployed \(.sha[0:7]) \(.created_at)"'
git show origin/production:xyian-bot-project/CHANGELOG.md | grep -m1 '^## \['
gh run list --repo XYIAN/discord-bot --branch production --limit 3
```

**The bot's own log.** Last boot, then problems and finished rebuilds, then what
officials were asked to check, each under the line that dates it. New suggestions and
server records are posted in #leadership-roundtable; they land in #debug-logs only
when the bot cannot post there:

```bash
MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
LOG="$(node "$MAIN/xyian-bot-project/scripts/read-channel.js" debug-logs 100)"
echo "$LOG" | grep -A6 'Bot deployed' | tail -7
echo "$LOG" | awk '/^-- /{h=$0} /❌|🚨|⚠️|Achievements rebuild[*][*]|Awaiting review|New suggestion|New vision candidates|Record R[0-9]/{print h; print "   " $0}'
node "$MAIN/xyian-bot-project/scripts/read-channel.js" leadership-roundtable 100 | awk '/^-- /{h=$0} /New suggestion|New vision candidates|Record R[0-9]/{print h; print "   " $0}'
```

**Daily reset.** Expect one from the last 24 hours, posted at midnight UTC:

```bash
MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
node "$MAIN/xyian-bot-project/scripts/read-channel.js" general 100 | grep -B1 'Daily Reset Reminder' | tail -2
```

**The repo.** Tests, audit and links check the folder you are in, so say which
branch that was. For `production`, the CI line above is the proof. `npm ci` first if
`node_modules` is missing:

```bash
npm test 2>&1 | tail -3; node --check xyian-bot-project/bot.js && echo 'bot.js parses'
npm audit --omit=dev
node xyian-bot-project/scripts/check-links.js
gh issue list --repo XYIAN/discord-bot
gh pr list --repo XYIAN/discord-bot --json number,title,createdAt,statusCheckRollup --jq '.[] | "#\(.number) \(.createdAt[0:10]) \([.statusCheckRollup[].conclusion] | unique | join(",")) \(.title)"'
```

**Contributions and facts** members gave that the repo does not have:

```bash
MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
node "$MAIN/xyian-bot-project/scripts/sync-facts.js" | grep -E 'NEW facts|not synced'
node "$MAIN/xyian-bot-project/scripts/audit-contributions.js" | grep -A20 'NOT recorded'
```

**Activity and badges.** Reads all channel history, several minutes, so run it in
the background and write it to your scratchpad:

```bash
MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
node "$MAIN/xyian-bot-project/scripts/achievements-report.js" > "$SCRATCH/achievements.txt"
```

## 2. Read the results

- **Deployed commit, `production` and boot notice should agree.** A boot notice with an
  older version means the deploy failed or the changelog order is wrong. See "If a
  deploy goes wrong" in
  [`RELEASE-GUIDE.md`](../../../xyian-bot-project/docs/RELEASE-GUIDE.md).
- **A problem line is history until you date it.** Check whether a later release
  fixed it before you report it. "Past posts are not counted yet" is settled once
  an `Achievements rebuild` line follows it. Dry runs are left out of that list.
- **No reset found?** A busy day can push it past 100 messages. Look in the log
  for `Daily reset NOT delivered` before you call it missing.
- **`Awaiting review`** is written on Sundays. Count any `New suggestion` or `New vision
  candidates` line after it too, in both channels. Moderators clear the queue with
  `!suggestions`, and server records with `!records pending`.
- **`NOT recorded`** compares with `seeds/suggestions.json` in the main checkout, so a
  suggestion still waiting in the live queue shows up here as well.
- **Badges:** compare with the calibration snapshot in
  [`ACHIEVEMENTS.md`](../../../xyian-bot-project/docs/ACHIEVEMENTS.md). Look for a
  rung nobody holds after months, or a top rung that just got its first holder.
  For how close the top member is, add `--json <file>` and use the one-liner in
  that doc. Its "Roles owed" list is every role earned, not what is missing.
  Numbers run slightly low: threads and forum posts are not read.
- **Old PRs and Dependabot PRs** count as findings once they are a month old or
  their checks fail.

An empty result is not a pass. If a filter prints nothing, run the command
without it once to see that it had something to search.

## 3. Report

Keep it to one screen. First line: healthy or not, and the live version.

| Area | State | Evidence |
|---|---|---|

Then **what needs doing**, worst first, one line each. Separate "broken now" from
"worth improving". Say which checks you could not run. No usernames in anything
you write to a tracked file.

## 4. Ask once

One `AskUserQuestion`, multi-select, with the fixes you recommend first and what
each one costs. Leave out what Kyle has already parked: your memory says which,
and so does the handoff (`.claude/HANDOFF.md` in the main checkout, if there is
one). Add the chosen ones to its queue, and use `elder-threads` if there are
several.
