---
name: post-looks
description: "Check how a bot post LOOKS, not only whether it works: open it in Claude in Chrome on Kyle's Mac, at full width and as narrow as a phone, judge it by eye, and send Kyle a before and after. Use for every new or changed post, vote, result, panel, embed or private message of XY Elder, before the release and again after it, and when Kyle says a post looks bad, broken, cut off or ugly, or says to double check it in Chrome."
---

# Check how a post looks

**The iron rule: a new or changed kind of post is not finished until you have
looked at it in Chrome on Kyle's Mac.** The first picture vote result passed every
test and looked broken: the full bar was shorter than the empty ones, the winner had
no picture, an internal code stood at the bottom. It was open on the screen, but only
the number of votes was checked.

What Discord allows, with sources:
[`DISCORD-TOOLKIT.md`](../../../xyian-bot-project/docs/DISCORD-TOOLKIT.md).

## 1. Put a sample in `#beta-testing`

Already live? Use the real thing, for a vote `!picvote test` (skill `picture-vote`).
Before the merge the live bot still runs the old version, so build the post from your
branch and send it with the bot token. Never start a second copy of the bot.

Save this in your scratch folder and fill in the first three lines:

```js
const { render } = require('<worktree>/xyian-bot-project/lib/<your module>.js');
const payload = render(/* made-up data */);
const files = { /* '1.png': '/path/to/picture.png' */ };   // the names the post uses

const { allowedMentions, files: _, ...body } = JSON.parse(JSON.stringify(payload));
const note = '🧪 Sample, not real.';
if (body.flags & 32768) body.components.unshift({ type: 10, content: note });   // a container takes no plain text
else body.content = `${note}\n${body.content || ''}`;
const off = (c) => { if (c.custom_id) c.disabled = true; [...(c.components || []), c.accessory].filter(Boolean).forEach(off); };
(body.components || []).forEach(off);
const names = Object.keys(files), form = new FormData();
Object.assign(body, { allowed_mentions: { parse: [] }, attachments: names.map((filename, id) => ({ id, filename })) });
form.append('payload_json', JSON.stringify(body));
names.forEach((n, i) => form.append(`files[${i}]`, new Blob([require('fs').readFileSync(files[n])], { type: 'image/png' }), n));
fetch('https://discord.com/api/v10/channels/1429497007814479903/messages', { method: 'POST', headers: { Authorization: `Bot ${process.env.DISCORD_TOKEN}` }, body: form })
    .then(async (r) => { const m = await r.json(); console.log(r.status, m.id || JSON.stringify(m)); });
```

```bash
MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
node --env-file="$MAIN/xyian-bot-project/.env" <scratch>/sample.js
```

- **`payload` is a whole message.** If the function returns only an embed, as
  `buildDailyReset`, `resultEmbed` and `recordsEmbed` do, write `{ embeds: [render(…)] }`.
  For text only, `{ content: '…' }`. A color or footer that `bot.js` adds is missing here.
- **Built inside `bot.js`,** like most embeds? Move it into a function in `lib/` first.
  Never `require` `bot.js`: it logs in, and that is a second copy.
- **Not for Discord's own polls.** `!herovote preview` shows the words of the hero polls,
  as the live bot has them.
- **A vote with 3 or 5 pictures and Other** also needs `'other.png'` in `files`:
  `<worktree>/xyian-bot-project/assets/picture-vote-other.png`.
- Members can see that channel, and one has voted in a test there. So the script writes
  `🧪 Sample, not real.` on top, pings nobody and switches the buttons off.
- Invent every id. The bot finds its own votes by the ids of their buttons.
- A private message goes there as a sample too, never to a member.
- Send the hard cases as well: one vote and many, a tie, nobody, the longest words
  allowed, two, three and four pictures, each option on and off.
- Not while Kyle is away (`elder-threads`, section 6).

## 2. Open it

1. First read `xyian-bot-project/docs/discord-trap-channels.csv`, for every server. Our own
   is on it: never type in its trap channel, not even for a test, except with an account made
   for testing. Looking at its notice is safe.
2. One session at a time uses Kyle's Chrome (`elder-threads`, section 2).
3. Load the Claude in Chrome tools, list the browsers, select the one with `macOS`.
   Never the Windows one. A login page means the wrong browser. Never type a password.
4. Open your own new tab and leave Kyle's alone:
   `https://discord.com/channels/1419944148701679686/1429497007814479903/<message id>`.
   Wait about six seconds, because pictures come late, then take a full-size
   screenshot. Zoom in on small parts.
5. Stay out of the message box. Discord puts the cursor there by itself, so every key
   you press lands in it.

## 3. As narrow as a phone

Run this in the page. It leaves Kyle's window as it is:

```js
const c = document.querySelector('ol[data-list-id="chat-messages"]').closest('main'); c.style.maxWidth = '390px'; c.style.flex = '0 0 390px';
```

Screenshot, scroll, screenshot. Then set both styles back to `''`.

## 4. What to look for

- **Pictures:** all there, whole, none bigger than the others.
- **Bars and columns:** a full bar exactly as long as an empty one, on one line.
- **Leftovers:** an internal id, `<@…>`, `<t:…>`, `**`, `undefined`, or garbled
  characters.
- **Words:** no cut button, no ugly wrap, small print of three lines at most.
- **The point:** you see in two seconds who won or what to press.
- **Links:** each one opens the right post.

Then the same post for other people:

- **Somebody who may not write there,** as in `#community-votes`: does it ask them to
  type something? They can press buttons, real votes have shown that. Discord also has
  a preview: Server Settings, Roles, **View Server As Role**, and **Disable** to end it.
  We have not used it yet.
- **In a private message:** after the release, run a test vote as Kyle and open the
  chat with XY Elder. Two messages: one with the vote, which changes in place when you
  press another picture, and one with the result and the winner's picture. The switch
  is real, in a test too: leave the messages on.
- **Dark and light:** Kyle's Discord is dark, and our vote posts have only been looked
  at in that so far. Light is a setting of Kyle's account: ask first and switch back.

## 5. Show Kyle

Take the "before" first: later it may be gone. The answer to a screenshot names its
file. Crop both to the post, send them together with `SendUserFile`, say what changed:

```bash
sips -c <height> <width> --cropOffset <top> <left> <screenshot> --out before.png -s format png
```

Keep them out of git. Close your tab.

## 6. If it looks wrong

Fix it in `lib/`, post a new sample, look again. Can a test catch it next time, such as
bars of equal length? Add one, as in `xyian-bot-project/test/picture-vote.test.js`.
Already live? Tell Kyle: the fix is a release and needs a yes (`elder-release`).
Deleting old samples needs one too.

## Why our posts look the way they do

- **Pictures in pairs.** In one gallery Discord makes the first of three bigger and cuts
  four to a wide strip. Two square ones side by side stay whole. So an odd one gets a
  tile beside it, or all are shown small next to their choice.
- **At most 40 parts in a post,** nested ones included. That is why a picture vote stops
  at six choices.
- **Buttons of at most 60 characters.** Discord takes 80, but a phone cuts long ones.
- **Containers for picture votes, embeds for the rest.** A container puts pictures
  between the words, but the post can then hold no plain text, embed or poll. Under an
  embed the buttons can change alone, so private messages about votes use one.

## What Chrome cannot show

The real phone app, the notification, emoji as other devices draw them, and whether a
normal member can press a button. Ask Kyle for a look on the phone, and report what
you did not see.
