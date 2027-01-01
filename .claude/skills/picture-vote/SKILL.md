---
name: picture-vote
description: "Run a picture vote in the Arch 2 Addicts Discord from idea to result: get the pictures ready, try it in #beta-testing, set it up with !picvote, get Kyle's yes, start it in #community-votes, post the intro, and close it, or let members send in the pictures first. Use when Kyle wants members to vote on pictures or to send some in (a new server icon, hero art, a banner), says picvote, picture vote, image poll or \"let the server decide\", or wants to end, cancel, moderate or look back at one. Not for the hero vote every three months (!herovote)."
---

# Run a picture vote

Commands: [README](../../../xyian-bot-project/README.md#commands). Reasons: "Picture vote"
in `CLAUDE.md`. Texts: `xyian-bot-project/lib/picture-vote.js`.

**The iron rule: Kyle says yes to the exact pictures before the vote opens, and
again before a winner goes live.** The bot changes nothing when a vote ends, so
never promise members that it does.

## 1. Pictures

- **One per choice,** 2 to 6, in the order of the choices, or one for all.
  PNG, JPEG, GIF or WebP, at most 8 MB each and 24 MB together.
- **Square, and all the same size,** best 1024x1024:
  `sips -g pixelWidth -g pixelHeight <files>`. Other shapes stay whole too, but look smaller.
- **No GIF that moves,** or the pictures go up as they did before (see below).
- **The same border and finish on all,** or people vote for the border. Server icons with
  borders are made in the private icons repo.

Each one is shown small beside its bar. Above that, the bot puts all of them into **one large
picture**, two in a row. Of 3 or 5, the last one gets a tile for Other beside it, or stands in
the middle when the vote has no Other. It is one picture because a phone cuts an eighth off
both sides of two that stand side by side.

If the bot cannot make it, the vote starts all the same, and `#debug-logs` says
`could not be put together into one` and why. Then the pictures stand side by side, and a phone
cuts them: keep what matters away from the left and the right edge, or fix the picture and set
the vote up again. 3 or 5 **without** Other are then only shown small.

### Or members send them in

**Before the first real one: a normal member, without any official role, has to send in a
picture.** Nobody knows yet whether Discord lets members do that from `#community-votes`,
where they may not write. If it fails, set `CONFIG.channels.pictureCollect` in `bot.js` to
`#general`. Do not announce it before that.

1. With Kyle's yes to the question and the days: `!picvote collect New server icon? | 5 days`.
   It posts in `#community-votes` **at once**, and one can run at a time. `!picvote collect`
   shows where it stands, `!picvote collect close` ends it early. A post that was a mistake:
   `close`, then `!picvote collect drop`, which deletes it if nobody has sent in a picture.
   Never delete the post by hand while it is open: the bot does not notice, and goes on
   sending members there. Members read there and in the pop-up that a picked picture can also be on
   a public web page.
2. Every picture comes to `#leadership-roundtable`, blurred: click it to see it. **Put it in
   the vote** picks it, 2 to 6 in all, in the order in which they get into the vote. **No**
   deletes it. The member is not told. Only **No** does that: a message deleted by hand still
   counts, and its name stays taken. A new picture from the same member has to be picked
   again, and the message says so.
3. `!picvote new` **without a picture** and without words opens the panel with the picked
   ones, their names and the question. Go on with step 3 below. Names can still be changed.
   If one of its pictures is refused, taken out or replaced after that, the panel does not
   start any more. Type `!picvote new` again, and set the options again too.
   Is **Make a web page to share** off in the options? Then one of the members was not told about
   the page, because the picture came in before votes had pages. Ask that member before you tick it.
4. Once that vote has started, the messages go away and the bot forgets who sent what.
   Without a vote that happens 7 days after the end, so save a picture you want to keep.
   **Then the post of the vote has the only copies:** save them before `!picvote cancel real`,
   or nobody can set that vote up again.

## 2. Try it in #beta-testing

**Every member can see that channel and vote there.** If Kyle has not seen the pictures
yet, show him first, or test with old ones. Close the test as soon as you are done.

Commands are typed as Kyle, with Claude in Chrome on the Mac: the bot ignores its own
messages. First read the trap channel rules in the `official-discord` skill. `find` the
hidden file input of the message box, `file_upload` the pictures in the order of the
choices, then type:

```
!picvote test New server icon? | Thor | Wukong | Gilgamesh | 1 day
```

1. Press a picture, then **Other…** and type an idea. Is it on the post? Then press
   another picture: you have one vote, and a picture has to win.
2. **Look at it,** wide, as narrow as a phone, and on a real phone (skill `post-looks`). Is each
   picture whole, and the small one beside its own name?
3. `!picvote close test`. The result has to show the winning picture.

A test vote has no web page.

**Who voted for what:** `!picvote test` has no options. To try it, tick **Show who voted for
what** in the panel of `!picvote new` and press **Try it here**. Press **Who voted?** before you
vote, after it, after a change, and under the result.

The private messages of a test are real, and so is **No more vote messages**. If you
pressed it, press **Turn them back on** before you close the test.

## 3. Set up the real one

`!picvote new` with the pictures attached, in `#beta-testing`, opens a panel that shows
the vote as it will look. Only whoever opened it can use it, for 24 hours.

The panel explains its menus. What it leaves out: a question has at most 200 characters, a
choice 60, a vote runs 1 to 14 days (7 unless changed), and typed ideas are public at once
with the name.

**Show who voted for what** is off unless you tick it. Then voters see each other's picks, the
result shows them to everybody, and they stay in the history. The post says so. It cannot be
changed once the vote is open, only by `!picvote cancel real` and a new vote. With pictures from
members, cancelling deletes the only copies, so look at this option twice before the start.

**Make a web page to share** is on. Anybody with the link sees the pictures, also outside Discord,
and at the end who won and the numbers. Take the tick off if the pictures are not for everybody. A vote
without a page cannot get one later. `!picvote start` has no such switch: it makes a page. **Pictures from a
message of somebody else** (you typed the command as a reply to it): the tick is off, and `start` makes no
page, because nobody told them. Ask them first, then tick it.

**Try it here** opens a test vote. Do not press **Start the vote** yet: it posts in
`#community-votes` at once. So does `!picvote start …`, the way without a panel.

## 4. Ask Kyle once

Send the pictures side by side. Then one picker: question, choices, closing day, the
options you changed (**Show who voted for what** by name), that the pictures will be on a public web
page, the text of the intro, and whether it pings `@everyone`. That ping needs its own clear yes.

## 5. Start, and prove it

Run each command inside the repo, with this line in the same call:

```bash
MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
```

1. Press **Start the vote.** The panel becomes `✅ The vote is open until …` with the link, and
   `node "$MAIN/xyian-bot-project/scripts/read-channel.js" debug-logs 5` shows `is open in`.
2. Look at the post in Chrome again. `read-channel.js` shows nothing for it.
3. **The link to share.** Within a minute the post shows **🔗 Web page to share**, and `#debug-logs`
   says `its web page is up:` with the link. Open it, and look at the preview under that line: are the
   pictures in the right order? From then on the page follows every change, the end and a cancelled
   vote by itself. **No link after 5 minutes?** The vote is fine. See section 8.
   Only for a vote that was opened before v3.57.0, the page is made by hand: skill `vote-share-page` in the
   private repo with the vote pages. That one has to follow an edit and the end by hand too.
4. **The intro** goes right under it, as XY Elder: what it is about, the link, and
   `<t:SECONDS:D>` for the last day (seconds: see that log line). Mention Other only if the
   vote has it. First with `--dry`, then without:
   ```bash
   node "$MAIN/xyian-bot-project/scripts/post-message.js" community-votes --file <scratch>/intro.txt --dry
   ```
   This script never pings everyone, on purpose. With Kyle's yes for `@everyone`, save this
   as `<scratch>/intro.mjs` instead:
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
   ```bash
   MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
   node --env-file="$MAIN/xyian-bot-project/.env" <scratch>/intro.mjs <scratch>/intro.txt
   ```
   This only prints it. Then once with `--send` at the end: a second time pings twice.

## 6. While it is open

- One real and one test vote can be open at a time. A release does not hurt them.
- **A rude idea:** `!picvote hide @user` takes it off this vote and every past result. The
  vote still counts.
- **A typo, or more time:** `!picvote edit real`. New words show on the post and in the private
  messages at once, and voters read that the wording changed. Added days cannot be taken back,
  and a vote never closes more than 14 days from today. The link to the web page keeps the first words of the
  old question for good, also after `!picvote page remove`. If a name or a wrong word is in them, only
  cancelling and starting again gives it another link. That needs Kyle's yes.
- **Better pictures:** skill `vote-picture-swap`. No vote is lost. Then `!picvote page`, because the
  web page keeps the old ones until somebody says so.
- **A picture has to go from the web page:** `!picvote page remove` deletes the page with all its pictures,
  and the link goes from the post. After the swap, `!picvote page` makes it again. Both work for a past vote
  too, with its number from `!picvote history`. A run-off that is open already has a page of its own, so
  remove that one too. One that starts later gets none. Copies that people or apps already have stay with
  them, and for up to a day the pictures still open for whoever has their address. If that is too long, tell
  Kyle: the steps to empty that cache are in the private repo with the vote pages. Typed ideas are never on
  the page, so `hide` has nothing to do there.
- **Last call:** 12 hours before a vote of 2 days or more closes, one line goes to `#general`
  by itself, without a ping. A test vote has none, so look at the first real one.
- **End it early:** `!picvote close real` posts the result now. `!picvote cancel real` deletes
  the post and every vote, and no voter is told. Neither can be undone, so both need Kyle's yes.
- Never delete the post by hand. The bot needs up to an hour to notice.

## 7. When it closes

It closes by itself, within about a minute. Prove it: the result with the winning picture
in `#community-votes`, and in `#debug-logs` `closed with … votes`. If the voters get
messages, `result sent to … of … voters` follows, after about a second for each.
`!picvote history` lists past votes.
The web page shows the result about a minute later, and the link under the result leads to it.

- **A tie:** the officials get a message in `#leadership-roundtable` with **Vote again (2 days)**.
  It works once, for 7 days, and opens a real vote with only the tied pictures at once. It gets a web page if the
  first vote has one. If that one ties too, or **Other ideas got the most votes**, the bot names no winner
  and Kyle decides.
  The result shows the tied pictures small, each beside its name.
- **A winner:** show Kyle the exact picture that would go up, border included. A server icon
  is then changed from the private icons repo.

## 8. If it goes wrong

| The bot says | Do |
|---|---|
| `Is the last part the time?` | A time such as `1 week`: write `7 days`. A choice such as `3D`: add `\| 7 days` after it |
| `could not be put together into one`, in `#debug-logs` | The vote works. See section 1. `the package sharp is missing` or `could not load`: the last release is broken there, tell Kyle |
| `Discord did not say if the vote got through` | Wait up to 10 minutes and look at the channel. The post works as soon as it is there. No other vote can start until then. `!picvote cancel real` ends it at once, and the bot deletes the post if it still comes |
| `may be up or not, and the bot cannot look for it right now`, in `#debug-logs` | The same, but Discord is down. The bot looks until it gets an answer |
| `could not be posted and is dropped`, in `#leadership-roundtable` | Nothing is public. Start it again |
| `its web page could not be made`, or `changed` | The vote is not affected. The bot tried for a day, or the reason behind it will not go away by itself. Tell Kyle the reason, and type `!picvote page` once it is fixed |
| `It is not known if its web page is up` | The page was never up as far as the bot knows, for example because the program that makes the pages is down. The bot goes on trying. Nobody has its link, so there is no hurry. If the line comes after `!picvote page remove`, open the link in that answer: if there are pictures, do as in the next row |
| `its web page still shows it`, or `could not be taken down` | Something is on the web that should be gone. The bot keeps trying unless the line says that it does not help. Tell Kyle at once: the program that makes the pages has to be looked at. How it works is in its private repo, the one with the vote pages |
| Nothing at all, but the post has no link | Look at the start of the log in Railway: `Picture votes get a web page` has to be there. If it is not, the two variables are missing, see `docs/ENV-AND-CHANNELS.md` |
| `did not go through and is retried`, in `#debug-logs` | It tries again by itself. Look at the channel before you do anything |
