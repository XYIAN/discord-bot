---
name: elder-threads
description: "Split work on the Arch 2 Addicts bot across threads: choose between a subagent, a background command, a workflow and a separate session, write a brief that works cold, keep two threads off the same resource, check reports against the diff, and archive. Also covers Kyle being away (afk, dinner, sleep, \"keep going while I'm out\") and coming back. Use on /elder-threads, when two or more independent pieces of work are waiting, before starting any session for this repo, or when Kyle says he is leaving."
---

# Threads for XY Elder

For the lead session (`elder-awaken`). If you were given one task by another
session, you are a thread: do it, and start no sessions of your own unless the
task says to. "The handoff" here is `.claude/HANDOFF.md` in the main checkout;
`elder-awaken` says what goes in it.

## 1. Count, then choose

Count the pieces of work with no owner that need no other piece's result and
touch no other piece's files. Take the number from the handoff and the session
list, not from memory. One piece: do it here. Count again whenever you are about
to wait for something.

| The piece | Use |
|---|---|
| A read, sweep, investigation or review that ends in an answer, not a change | **Subagent**, several in one message |
| A command over about two minutes: `answer-check.js`, `achievements-report.js` | **Background command**, then keep working |
| Many screenshots, or many findings that each need checking | **Workflow**, only if Kyle asked for one ("ultracode", "use a workflow") |
| Work that ends in its own PR | **Session**, in its own worktree |

## 2. One holder at a time

Two threads must never use one of these at once. Write the holder in the handoff
under **In use** before the work starts, and clear it after. An open PR that
changes one of the files below holds it until it is merged or closed.

| Resource | Why |
|---|---|
| OpenAI, through `answer-check.js` and `ask.js` | 2 million tokens a minute for the whole organisation, and one prompt is about 97,000: some 20 questions a minute, the live bot included. One full run fits, or two halves with `ANSWER_CHECK_PACING_MS=4800` each. A second full run beside it can make both fail |
| Kyle's Chrome on the Mac | One signed-in browser. All Discord work that acts as Kyle goes through it |
| `data/knowledge.json`, its `seeds/` mirror, and the pinned numbers in `test/knowledge-render.test.js` | They change together. Two drops at once cannot be merged by hand |
| The top of `CHANGELOG.md` | The first heading is the version the bot runs. Each PR puts its notes under `## [Unreleased]`. Only the release gives them a number |
| `production` | Every merge deploys. Work goes into `development`, which deploys nothing. One release at a time, each checked before the next |

**One writer per set of files.** A reviewer or tester only reads.

## 3. Start a session

- `start_session` with `use_worktree: true` and `context: "fresh"`. Name it after
  the job. `initiation` is `user_asked` when Kyle asked for the work or for
  threads, and `own_initiative` (a card Kyle can start) for something you noticed.
- **Set `model` and `effort` on purpose.** High effort for design, review and
  prompt or knowledge wording, medium for ordinary changes, a cheaper model at low
  effort for sweeps and mechanical edits. Left out, a sweep costs what you cost.
  Write both in the thread's row in the handoff.
- **A cheap model believes a zero.** Give a sweep the exact command and one case
  it must find. If it misses that one, its "nothing found" means nothing.
- **A worktree has no `.env`.** Read-only scripts run from the main checkout. To
  run the worktree's own copy, see "From a worktree" in
  [`scripts/README.md`](../../../xyian-bot-project/scripts/README.md).

**The brief has to work for someone who has seen nothing.** Include:

1. The job, and what done looks like. First step: `git fetch origin`, then
   `git merge --ff-only origin/development`, so it does not start from an old one.
2. What is already true, with the date: version live, branch, what was ruled out.
3. Files it owns, and files it must not touch because someone else has them.
4. Resources from the table above that it may not use.
5. The rules that get missed: questions only through the picker; no merge, no
   deploy, no post to Discord; no `Co-Authored-By` or `Generated with` lines in
   commits; `git add` by name; the repo is public, so no usernames, session ids
   or tokens in a tracked file.
6. What to report: PR link, what was run, what was not verified.

## 4. A report is a claim

Before you repeat it to Kyle, look: `gh pr diff <n>`, `gh pr checks <n>`, and the
output of the one command that proves the point. No test covers it, as with help
text? Compare the changed lines with the code they describe. Then check the diff
for files the brief did not allow.

When you pass on an answer from Kyle, quote it exactly and name the question it
answers. A thread may not merge on a yes that reaches it through you, so an
approved merge is yours to do. The same question in your picker and in a
thread's? Ask it once and tell the thread.

## 5. Archive

A session you started is finished when its PR is merged or closed, or its answer
is delivered, nothing is running, and the handoff has its result.

**Archive it yourself as soon as that is true. Do not ask** (Kyle, 2026-12-23:
threads are yours to archive and awaken at will). Say in the closing line which
ones you archived. Bring one back with `unarchive_session` when its context saves
work, for example when the feature it built needs a fix.

Never archive a session Kyle started or pinned, or one with an open PR, unpushed
commits or a question waiting for Kyle.

Archiving deletes the worktree and every ignored file in it. Run
`git -C <worktree> status --short --ignored` first and copy anything under
`screenshots/` to the main checkout. `node_modules/` and
`.claude/settings.local.json` can go.

**A branch that is merged and tested gets deleted without asking,** on GitHub and here
(Kyle's rule, 23 December 2026), unless Kyle says to keep it. Prove it first: the pull
request is merged with exactly the branch's last commit. Any other branch still needs a yes.

## 6. When Kyle is away

**Before Kyle goes,** if there is time: ask what is unclear in one picker, and get
the yes for any paid run and any release that may finish alone. Then say in one
line that it is on, write `AFK ON <time>` in the handoff, and tell each live
thread. Work you start now gets a brief that says Kyle is away.

**While it lasts:**

- No picker, from you or from a thread. A question nobody answers stops the work.
  This beats the picker rule in the brief.
- **Never do these, even if Kyle approved something like it before:** merge,
  deploy, create a Discord role, post anything to Discord, type as Kyle, change a
  Railway or server setting, delete, revoke a credential.
- **One exception:** a release Kyle approved by PR number, saying it may finish
  without them. Then do all of it, live checks included. Without that, do not
  start it. Never stop halfway: a merge without its rebuild can leave members at
  zero.
- Paid model runs only if Kyle approved that run before leaving.
- For a decision only Kyle can make, take the assumption that is cheapest to undo,
  add it to **Held for Kyle**, and move to the next piece.
- Work continues on branches and open PRs.
- **Urgent** means the live bot is down, or saying something harmful, and only
  Kyle can stop it. Send one push notification. Nothing else earns one.

**Kyle is back** when Kyle sends a message, not when a thread reports. Write
`AFK OFF`, drop held items that live state has settled, ask the rest in one
picker (four questions at most, most urgent first), and tell the threads.

## 7. Close with one line

`THREADS: <n> unowned, started <names>, finished <names>, archived <names>, live <n>, held for Kyle <n>.`
