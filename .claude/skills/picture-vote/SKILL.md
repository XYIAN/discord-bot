---
name: picture-vote
description: "Run a picture vote in the Arch 2 Addicts Discord from idea to result: get the pictures ready, try it in #beta-testing, set it up with !picvote, get Kyle's yes, start it in #community-votes, post the intro, and close it. Use when Kyle wants members to vote on pictures (a new server icon, hero art, a banner), says picvote, picture vote, image poll or \"let the server decide\", or wants to end, cancel, moderate or look back at one. Not for the monthly hero polls (!herovote)."
---

# Run a picture vote

All commands: [README](../../../xyian-bot-project/README.md#commands). The reasons:
"Picture vote" in `CLAUDE.md`. Every text: `xyian-bot-project/lib/picture-vote.js`.

**The iron rule: Kyle says yes to the exact pictures before the vote opens, and
again before a winner goes live.** The bot changes nothing when a vote ends, so
never promise members that it does.

## 1. Pictures

- **One per choice,** 2 to 6, in the order of the choices, or one for the whole vote.
  PNG, JPEG, GIF or WebP, at most 8 MB each and 24 MB together.
- **Square, and all the same size,** best 1024x1024:
  `sips -g pixelWidth -g pixelHeight <files>`. Discord cuts others.
- **The same border and finish on all.** With a border on only one, people vote for
  the border. Server icons with borders are made in the private icons repo.

The bot shows each one small beside its bar, and large in pairs: 2, 4 or 6 pictures
fill their pairs, and with 3 or 5 the last one stands beside a tile for Other. 3 or 5
**without** Other are only shown small, because the odd one would come out bigger.

## 2. Try it in #beta-testing

Commands are typed as Kyle, with Claude in Chrome on the Mac. The bot ignores its own
messages, so no script can start a vote. Read the trap channel rules in the
`official-discord` skill first. `find` the hidden file input of the message box,
`file_upload` the pictures in the order of the choices, then type:

```
!picvote test New server icon? | Thor | Wukong | Gilgamesh | 1 day
```

1. Press a picture, then another one, then **Other…** and type an idea.
2. **Look at it,** wide and as narrow as a phone (skill `post-looks`). Is each picture
   whole and beside its own name?
3. `!picvote close test`. The result has to show the winning picture.

The private messages of a test are real, and so is **No more vote messages**. If you
pressed it, press **Turn them back on** before you close the test.

## 3. Set up the real one

`!picvote new` with the pictures attached, in `#beta-testing`, opens a panel that shows
the vote as it will look. Only whoever opened it can use it, for 24 hours.

| Menu | What it does |
|---|---|
| Edit the words | Question up to 200 characters, choices up to 60, one per line |
| Open for … | 1 to 14 days, 7 unless changed |
| Color | The line at the side, and the bars |
| Let people type their own idea | The button **Other…**. Ideas are public at once, with the name |
| Hide the numbers until it closes | Until then only how many voted, and the typed ideas |
| Message the voters | Their vote as a private message, and later the result |

**Try it here** opens a test vote. Do not press **Start the vote** yet: it
posts in `#community-votes` at once. So does `!picvote start …`, the way without a panel.
`!picvote preview …` only shows what `start` would post.

## 4. Ask Kyle once

Send the pictures side by side. Then one picker: question, choices, closing day, the
options you changed, the text of the intro, and whether it pings `@everyone`. That ping
needs its own clear yes.

## 5. Start, and prove it

1. Press **Start the vote.** The panel becomes `✅ The vote is open until …` with the link,
   and `read-channel.js debug-logs 5` has a line with `is open in`.
2. Look at the post in Chrome again. `read-channel.js` shows nothing for it.
3. **The intro** goes right under it, as XY Elder: what it is about, the link, and
   `<t:SECONDS:D>` for the last day (the seconds are in that log line). Mention Other only
   if the vote has it.
   ```bash
   MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
   node "$MAIN/xyian-bot-project/scripts/post-message.js" community-votes --file intro.txt --dry
   ```
   Then without `--dry`. This script never pings everyone, on purpose. With Kyle's yes for
   `@everyone`, save this as `intro.mjs` in your scratch folder instead:
   ```js
   import fs from 'node:fs';
   const content = `@everyone\n${fs.readFileSync(process.argv[2], 'utf8').trim()}`;
   console.log(content);
   if (process.argv[3] !== '--send') process.exit();
   const res = await fetch('https://discord.com/api/v10/channels/1585131714437451866/messages', {
       method: 'POST', headers: { Authorization: `Bot ${process.env.DISCORD_TOKEN}`, 'Content-Type': 'application/json' },
       body: JSON.stringify({ content, flags: 4, allowed_mentions: { parse: ['everyone'] } }),   // 4: no link preview
   });
   console.log(res.status, 'pinged everyone:', (await res.json()).mention_everyone);
   ```
   `node --env-file="$MAIN/xyian-bot-project/.env" intro.mjs intro.txt`, read it, then once
   with `--send`. A second run is a second ping.

## 6. While it is open

- One real and one test vote can be open at a time. A release does not hurt them.
- **A rude idea:** `!picvote hide @user` takes it off this vote and every past result. The
  vote still counts.
- **Better pictures:** skill `vote-picture-swap`. No vote is lost.
- **End it early:** `!picvote close real` posts the result now. `!picvote cancel real` deletes
  the post and every vote, and no voter is told. Neither can be undone, so both need Kyle's yes.
- Never delete the post by hand. The bot needs up to an hour to notice.

## 7. When it closes

It closes by itself, within about a minute. Prove it: the result with the winning picture
in `#community-votes`, and in `#debug-logs` `closed with … votes`, then
`result sent to … of … voters`. `!picvote history` lists past votes.

- **A tie,** or **Other ideas got the most votes:** the bot names no winner. Kyle decides.
- **A winner:** show Kyle the exact picture that would go up, border included. A server icon
  is then changed from the private icons repo.

## 8. If it goes wrong

| The bot says | Do |
|---|---|
| `Is the last part the time?` | It took a choice such as `3D` for a time. Add `\| 7 days` after it |
| `could not be posted and is dropped` | Nothing is public. Start it again |
| `did not go through and is retried` | It tries again by itself. Look at the channel before you do anything |
