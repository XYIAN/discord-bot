---
name: elder-thread-reminder
description: "A one-minute reminder for the lead session of the Arch 2 Addicts bot: independent work may and should be split, so look now whether something is waiting that a subagent, a background command or a session could be doing. Use on /elder-thread-reminder, when Kyle says to use threads or asks why only one thing is moving, before starting a task with several separate parts, and before sitting down to wait for a test run, a review or a deploy. The rules for starting, briefing and archiving are in elder-threads."
---

# Reminder: you may split this

Kyle has said it more than once: spin up helpers when they help, and archive them
yourself. You need no new permission to start one. You do still need Kyle's yes
to merge, deploy, post or delete, whoever did the work.

**Were you handed one task by another session?** Then this is not for you. Do the
task.

## Look, in this order

1. **What am I about to wait for?** A 15-minute `answer-check.js`, a review, a CI
   run: put it in the background and take the next piece meanwhile.
2. **What has no owner?** Go through **In flight**, **Queue** and **Held for
   Kyle** in the handoff. A held item is often blocked on one answer while the
   rest of it could be built.
3. **Which of those are independent?** No shared file, no shared resource
   (`elder-threads`, section 2), no result one needs from another.

| You found | Do |
|---|---|
| Nothing, or one piece | Carry on here. A helper for one small thing costs more than it saves |
| A question to answer or a change to review | Subagent, now, several in one message |
| Something that ends in its own PR | Session in its own worktree, with a brief that works cold |
| A finished session still open | Archive it |

## When not to

- Two pieces that touch `knowledge.json`, the changelog or `bot.js` in the same
  place. One after the other is faster than untangling them.
- A release. It is one pair of hands from the merge to the live check.
- A small thing you could finish before the brief is written.

Then say what you did in the closing line from `elder-threads`, section 7. If you
started nothing, say why in the same line.
