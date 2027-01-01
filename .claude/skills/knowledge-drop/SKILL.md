---
name: knowledge-drop
description: "Teach the Arch 2 Addicts bot new Archero 2 facts, or correct old ones, from source to release: an official update notice, in-game screenshots, or build advice from the community. Use when Kyle sends patch notes or game screens, says an update landed, asks to add or fix something the bot knows, or wants advice from a channel turned into answers. Not for pulling members' !addfact entries into the repo (see FACT-SYNC.md)."
---

# Knowledge drop: the short path

The full procedure is
[`KNOWLEDGE-DROP-PLAYBOOK.md`](../../../xyian-bot-project/docs/KNOWLEDGE-DROP-PLAYBOOK.md).
**Read its invariants and the step you are on.** This page says which kind of
drop you have, the order, and where Kyle has to say yes.

**The iron rule:** `data/knowledge.json` is never edited by hand. Every change is
a fragment applied by `scripts/merge-knowledge.js`, and every fact traces to a
source you can point at.

## 1. Which kind of source?

| Source | Kyle's approval | How the fact is worded |
|---|---|---|
| **Official notice**, from a channel listed as trusted under "What may become a fact" in [`OFFICIAL-DISCORD.md`](../../../xyian-bot-project/docs/OFFICIAL-DISCORD.md). Read it with the `official-discord` skill | Not needed per fact | As printed, with the date. A developer's plan is recorded as a plan until a patch note ships it |
| **In-game screenshots Kyle took or sent** | Not needed per fact | As the screen prints it. What the screen does not explain is "not documented", never guessed |
| **Community advice**: our channels, other servers, player chat, and screenshots members post | **Every item, before it is drafted** | Always as advice, with the month and year: "Community advice, December 2026: …". Never as an official fact |

One drop can mix all three. Keep them in separate sections of the record, because
they carry different weight. Official items do not wait for community ones to be
approved. Notes Kyle pastes count as official once you know which channel or
screen they came from.

## 2. Community advice: approval first

1. Read the channel as text, with the main checkout's copy (it has the `.env`):
   ```bash
   MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
   node "$MAIN/xyian-bot-project/scripts/read-channel.js" <channel> 100
   ```
   Collect what several regulars of that channel agree on, and note any
   disagreement. A claim too vague to act on ("one of the runes") goes to Kyle as
   a question.
2. Check what the bot says today, in `data/knowledge.json`. Advice that matches
   needs nothing.
3. Put the items to Kyle in the picker, multi-select, each one written as the bot
   would say it. **Not picked means not added.** Kyle's corrections replace your
   wording.
4. Old advice on the same subject gets **repaired**, not joined. Two opinions
   side by side is a coin flip for a small model.
5. The record describes members as "several experienced members". The repo is
   public: no usernames.

## 3. The path

**In a worktree?** The playbook's commands `cd` into the main checkout. Use your
own folder instead, or you will change someone else's tree.

| Step | Playbook | Watch for |
|---|---|---|
| Prepare | Step 0 | A new branch from `origin/development`, best in its own worktree. Clean tree, `sync-facts.js` dry run with nothing to add, and you hold `knowledge.json` (see `elder-threads`) |
| Record | Step 1 | `docs/game-knowledge/updates/YYYY-MM-DD-<topic>.md`, plus its line in `game-knowledge/INDEX.md`. Images go under `screenshots/`, never in git. **No workflow? Two read-only subagents each compare every image with the record,** one in reverse order, before you draft. Nothing later looks at the images again |
| Compare | Step 2 | Everything the source makes false, not only what it adds |
| Draft | Step 3 | Repair an old entry before adding a new one. Prompt size is a budget |
| Review | Step 4 | True to the source, no contradictions, answerable by a small model. Use read-only subagents, one per question; one for all three is enough for a drop of a few lines |
| Apply | Step 5 | Dry run, apply, then a second dry run that changes nothing |
| Test | Step 6 | Re-pin `test/knowledge-render.test.js`, then `npm test` |
| Ask the model | Step 7 | Paid. See below |
| Release | Step 8 | Use `elder-release` |

A big drop can run steps 1 to 4 as the workflow described at the end of the
playbook, but only if Kyle asked for one. A small one runs here.

Dry run, from the repo root:

```bash
node xyian-bot-project/scripts/merge-knowledge.js xyian-bot-project/data/knowledge-fragments/<name>.json --dry-run
```

An older fragment listing conflicts is normal: later drops repaired those paths.
Yours must list only what you mean to replace, and nothing after you apply it.

## 4. The model check

`npm test` proves a fact reached the prompt. Only `scripts/answer-check.js` shows
what the bot **says**. It is required before a knowledge release.

- It costs money and runs for about 15 minutes. Current cost and time are in
  [`scripts/README.md`](../../../xyian-bot-project/scripts/README.md). Run it in
  the background, with nothing else using OpenAI. In a worktree run your own copy
  with `--env-file` ("From a worktree" in that file). The main checkout's copy
  would test the main checkout's facts.
- Add cases for the new facts first (one each for a small drop), and one control:
  something the source names but does not explain, which the bot must say it does
  not know.
- **Read the answers that passed too.** A pass can be a wrong answer.
- One case failed? `scripts/ask.js --repeat 3 "the question"` before you reword.
  Wrong three times is the entry. Wrong once is chance.

## 5. Done means

The version is live, the fact count in the boot notice moved if you added facts,
and a plain question in `#arch-ai` gets the new answer. For a **repair**, that
live answer is the only proof: production keeps its own copy of the knowledge.

Tell Kyle what the source named but did not explain, so the gaps can be filled
next time.
