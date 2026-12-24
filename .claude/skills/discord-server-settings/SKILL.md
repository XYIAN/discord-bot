---
name: discord-server-settings
description: "Change live settings of the Arch 2 Addicts server through the bot: what a role may do, what it sees or writes in a channel, who can ping everyone, the order of ranks (it decides the color a name shows), a new channel, the bot's About Me text. Dry run in plain words, Kyle's yes, change, read back, with a way back. Use when Kyle says a permission or a channel is wrong, a channel is missing, a rank shows in the wrong place or color, that members can or cannot see, write or ping somewhere, that officials should see a channel, or to add or open one. Not for a new role or another role color (not built), roles a badge gives (achievements), one member's roles (!role), the server icon or the bot's picture (private icons repo)."
---

# Change the server's settings

What there is today, every text channel and the most important roles:
[`ENV-AND-CHANNELS.md`](../../../xyian-bot-project/docs/ENV-AND-CHANNELS.md). If it
and Discord disagree, Discord is right. A dry run that moves a low role prints all roles in
their real order.

**The iron rule: nothing on the live server changes before Kyle has said yes in the
picker to exactly that change, as the dry run printed it.** Found something else that
is wrong? That is a new question.

Never, whoever asks:

- Administrator for anybody.
- A webhook. The bot posts as itself.
- Deleting a channel or a role. Its messages do not come back. Hide it instead.
- Renaming a role. The code finds roles by name.
- Touching `arch2`, the bot's own role. Its rights come from there.

## 1. Write the change

[`change.template.js`](change.template.js) does the work. Copy it to `.claude/local/`
of the main checkout, one copy for each change:

```bash
MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
mkdir -p "$MAIN/.claude/local"
cp .claude/skills/discord-server-settings/change.template.js "$MAIN/.claude/local/<what>.js"
git -C "$MAIN" check-ignore .claude/local/x    # prints the path. If not, stop: what is saved there holds member ids
```

A new Bash call has forgotten `MAIN`: put that first line in front of every command below.

Edit only the marked part: `WHY`, the right to `COUNT` people for, and `plan()`.

| Change | In `plan()` | Done before |
|---|---|---|
| A right in the whole server | `take`, `give` | All 124 people could ping @everyone. Taken from `@everyone` and four other roles, given to both official roles: 13 can |
| A right in one channel | `channelRight` | `#leadership-roundtable`: `allow` `ViewChannel` for both official roles, so all 13 officials see it |
| The order of roles | `move` | The four ranks stood upside down and below ArchAddict, so their colors never showed |
| The bot's About Me | `profile` | Two typing errors |

**Not covered:** a new role, or another color for a role. Ask Kyle, then extend the template.

- **A right often comes from more than one role.** Taken from `@everyone` alone, it
  stays with everybody who also has it from another role. The count shows that.
- **Give what the others there have, not more.** On `#leadership-roundtable` the plan
  was three rights. The dry run showed that everyone else had one, `ViewChannel`.
- **`inherit` is not `allow`.** To open a hidden channel for everybody, set `ViewChannel`
  for `@everyone` to `inherit`. That works in a private category too, so look twice there.

## 2. Dry run, then ask

```bash
node "$MAIN/.claude/local/<what>.js"
```

Every `change:` line must be one you meant, and the number of people the one you
expected. Then one `AskUserQuestion`, recommendation first: what members will notice,
how many people before and after, and that it can be put back. Say it in plain words,
not with Discord's names for the rights.

A `BY HAND` line belongs in the same question. The bot wears XYIAN OFFICIAL, so that is
its highest role, and Discord does not let it touch that one.

## 3. Change it

```bash
node "$MAIN/.claude/local/<what>.js" --apply
```

It saves the way back, changes what the dry run listed, and reads it back.

**By hand** means as Kyle, in Claude in Chrome on the Mac (first read the trap channel
rules in the `official-discord` skill): Server Settings, Roles, the role, Permissions.
Flip the switch, take a screenshot, and save only if exactly that one switch moved: a
click has missed it before. No Chrome? Ask Kyle to do it.

## 4. A new channel

1. **Ask Kyle** for name, category, description, and who may see it and write in it.
2. **Create it hidden,** so nobody finds an empty room. Copy
   `xyian-bot-project/scripts/create-achievements-channel.js` to `.claude/local/` and
   change the name (it is there twice), the neighbor (the new channel goes below it, in
   the same category), the description and the `X-Audit-Log-Reason` (plain letters, no
   emoji). Add this to its `plan` (1024 is View Channel):
   `permission_overwrites: [{ id: GUILD_ID, type: 0, allow: '0', deny: '1024' }]`.
   **This older script works the other way round: without `--dry` it does it.**

   ```bash
   node --env-file="$MAIN/xyian-bot-project/.env" "$MAIN/.claude/local/<copy>.js" --dry
   ```

   Show Kyle what it printed, together with the rights from step 3. After the yes, run the
   same command without `--dry`. It prints the new id.
3. **Only the bot may write there?** Use the template, while it is still hidden:
   `channelRight('<name>', '@everyone', 'deny', 'SendMessages', 'CreatePublicThreads', 'CreatePrivateThreads', 'SendMessagesInThreads')`.
   The yes from step 2 covers it if the dry run shows exactly that.
4. **Its id goes into the code, never into an env var:** `CONFIG.channels` in `bot.js`,
   the table in `ENV-AND-CHANNELS.md`, and "our channels" in
   `xyian-bot-project/test/no-member-ids.test.js`, or that test fails. The bot posts
   there on a schedule: also `postTargets()`, so every start checks it. Chat there should
   earn no points: also `communityExclude`, in `bot.js` and in
   `scripts/achievements-report.js`. Ship it with the `elder-release` skill.
5. **Open it after that deploy,** and ask for it in the same picker as the release:
   - for everyone, like `#community-votes`:
     `channelRight('<name>', '@everyone', 'inherit', 'ViewChannel')`
   - only for some roles: leave `@everyone` denied, and for each role
     `channelRight('<name>', '<role>', 'allow', 'ViewChannel')`

## 5. Prove it

1. The script ends with `Read back: everything is as planned.` Did something by hand? Run
   it again without `--apply`: `Nothing to change.`
2. **What Kyle sees proves nothing about members:** the owner sees every channel. The
   count is the proof. Set `COUNT` to the channel, with `ViewChannel` and then with
   `SendMessages`.
3. Order changed: look at the member list in Chrome, the colors too.
4. `node "$MAIN/xyian-bot-project/scripts/read-channel.js" debug-logs 20` shows no new
   ❌ or 🚨.
5. Bring `ENV-AND-CHANNELS.md` up to date with the next release, and write into the
   handoff what changed and where the way back is saved.

## 6. If it goes wrong

- **`FAILED` in the middle.** It prints what is done and what is not. Run it dry again:
  it lists only what is left. Fix the cause, then `--apply`. The first saved file is the
  one with the original state.
- **429, too many requests.** The script waits and goes on by itself. If it still stops,
  wait a minute and run it again.
- **403 `Missing Permissions`.** The role is not below the bot's highest one, or `arch2`
  lost its rights. Do not try to get around it.
- **Put it back.** Kyle asking for it is the yes:

  ```bash
  node "$MAIN/.claude/local/<what>.js" --back "<the saved file>"            # shows it
  node "$MAIN/.claude/local/<what>.js" --back "<the saved file>" --apply
  ```

  It restores the whole role or channel entry, so anything somebody else changed in that
  same one since then goes too.
