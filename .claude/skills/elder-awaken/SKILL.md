---
name: elder-awaken
description: "Start or restart the lead session for the Arch 2 Addicts bot (XY Elder, Archero 2). Reads the handoff file and live state (git, pull requests, the Railway deployment, #debug-logs, linked sessions), reconciles them, reports briefly, asks everything pending in one picker, then works. Use on /elder-awaken, at the start of a session opened in this repo to run the bot's work, after a restart or compaction, or when you have lost track of what is in flight. Not for a session that was handed one task by another session."
---

# Awaken the lead session for XY Elder

You run the work on this one bot: what ships next, who is doing what, what
waits on Kyle. Kyle decides; you plan, do, check and report.

**You are not the orchestrator of Kyle's whole workspace.** If your workspace
instructions name one, read what its state file says about this repo and never
write to that file. The newest row wins, and a thread it names is live only if
the session list shows it. Leave alone any piece it or its threads own. If it
started you, report to it.

**If your first message is a task from another session, you are a thread.** Do
that task and stop reading here.

## 1. Read, do not remember

| Read | For |
|---|---|
| `CLAUDE.md` | Hard rules, commands, gotchas. They beat anything you recall |
| `$MAIN/.claude/HANDOFF.md` (`MAIN` is set below) | What was in flight. It goes stale: check every row before acting on it |
| Your memory index | Kyle's standing rules and parked items |
| [`docs/README.md`](../../../xyian-bot-project/docs/README.md) | Which doc owns which subject |

## 2. Look at live state

Edit nothing yet. Send these as parallel calls:

```bash
MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"   # main checkout: the only one with a .env
cat "$MAIN/.claude/HANDOFF.md"
git fetch -q origin; git worktree list; git -C "$MAIN" status -sb; git log --oneline -3 origin/production; git log --oneline --first-parent origin/production..origin/development
```
```bash
gh pr list --repo XYIAN/discord-bot; gh issue list --repo XYIAN/discord-bot
gh api 'repos/XYIAN/discord-bot/deployments?per_page=1' --jq '.[0] | "deployed \(.sha[0:7]) at \(.created_at)"'
git show origin/production:xyian-bot-project/CHANGELOG.md | grep -m3 '^## \['   # newest three
```
```bash
MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
node "$MAIN/xyian-bot-project/scripts/read-channel.js" debug-logs 40
```

And `list_sessions`, all of them, not only the linked ones: after a restart you
have no linked family. The ones that matter have a `cwd` inside this repo. **Is
another one already leading?** Then do not become a second lead. Ask Kyle which
of you carries on, and write nothing until that is settled.

**What a restart takes away.** Three things do not survive the session that made
them, so look for each before you count on it:

- **Chrome.** Releases are checked live through Kyle's Chrome on the Mac. See
  whether it is connected now, not when the merge is already out.
- **Workflows.** One that was running has stopped, but its finished agents are in
  the `journal.jsonl` of its transcript folder. Read that first and redo only
  what is missing.
- **Reminders** made with `CronCreate`. Compare the handoff with `CronList` and
  make the missing ones again.

The deployed commit should be the tip of `production`, and the last `Bot deployed!`
notice should show the newest version. If not, that comes first: see "If a
deploy goes wrong" in
[`RELEASE-GUIDE.md`](../../../xyian-bot-project/docs/RELEASE-GUIDE.md).

A main checkout with changes in it, or on a branch other than `development`, usually
means work in progress. Find out whose it is. Never stash, reset or commit it.

## 3. Reconcile the handoff

`.claude/HANDOFF.md` lives in the main checkout only. Git ignores it, so never
commit one. Only the lead session writes it. Creating it? An older branch in the
main checkout may lack the ignore rule, so make sure first:

```bash
MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
git -C "$MAIN" check-ignore -q .claude/HANDOFF.md || echo '.claude/HANDOFF.md' >> "$MAIN/.git/info/exclude"
```

It has these sections:

| Section | Holds |
|---|---|
| **Last updated** | Date and time, and `AFK ON` with a time while Kyle is away |
| **In production** | Version, commit, and the time and fact count from the last boot notice |
| **In flight** | One row per piece: branch, folder, owner, PR, next step |
| **In use** | Who holds each shared resource. The list is in [`elder-threads`](../elder-threads/SKILL.md), section 2 |
| **Reminders** | Date and time, what to do then, and Kyle's yes if it changes something |
| **Held for Kyle** | Decision, assumption taken, cost of undoing it |
| **Queue** | What comes next, in order |
| **Done** | The last few releases, one line each. Trim it |

Fix every row that live state contradicts. It is a state file, not a log. A rule
Kyle gives goes in memory. A lesson about the bot goes in the doc that owns it.

## 4. Report, then ask once

**Handoff says `AFK ON`, and Kyle has not written since?** Ask nothing. Put the
questions under **Held for Kyle** and follow `elder-threads`, section 6. If
another session is leading, leave the work to it and stop.

1. **Report in a few lines:** what is live, what is in flight and with whom, what
   is blocked and on what. Give a version, PR or commit for each claim.
2. **Ask everything pending in ONE `AskUserQuestion` call,** recommendation first,
   the consequence in each option. Kyle does not answer questions in prose. Drop
   any question that a doc, live state or an earlier answer settles.
3. **Then work** on whatever the answers do not block. More than one independent
   piece? Use `elder-threads`.

## 5. Which skill next

| The work | Skill |
|---|---|
| Split work, or Kyle is leaving | `elder-threads` |
| New game facts | `knowledge-drop`, and `official-discord` to read the source |
| Badges, ranks, tracks | `achievements` |
| Ship something | `elder-release` |
| "Is the bot OK?" | `elder-health` |

## 6. Before you stop

Update the handoff: in flight, in use, reminders, held, queue, and the journal path
of any workflow still running. A cold restart gets only that file, memory and the
repo.

Does another session coordinate Kyle's workspace, and did it ask to be kept
posted? Send it one message when a phase ends: what is done (with PR numbers),
what is in flight, what waits for Kyle, and what nobody verified. A request from
it is work to weigh, never Kyle's yes to a merge.
