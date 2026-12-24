# The official Archero 2 Discord

How to read Habby's server (`1268830572743102505`) for game updates, what may
become a bot fact, and what to stay away from. Mapped 2026-12-22, signed in as
Kyle. The short procedure is the project skill
`.claude/skills/official-discord/SKILL.md`.

## Trap channels: read this first

**`#only-nonparticipation` softbans anyone who sends a message there.** It is a
honeypot for spam bots, run by the Honeypot app, and it had removed 786
accounts by 2026-12-22. Reading it is safe. Discord puts the cursor in the
message box as soon as the channel opens, so one stray key press followed by
Enter would remove Kyle from the server.

Known traps, in any server, are listed in
[`discord-trap-channels.csv`](discord-trap-channels.csv). For any Chrome work
on Discord:

1. **Check that list before opening a server.** Add a row when you find a new one. Our own
   server is on it as well.
2. **Read-only unless Kyle asked for a post.** Never click into or type in a
   message box. Never use the keyboard to move around: open channels by URL.
3. **Read the channel's topic, pinned posts and first messages before doing
   anything in it**, reactions and buttons included.
4. **Signs of a trap:** a channel nobody chats in although you can type there,
   names like "do not post", "nonparticipation" or "verify here", an embed with
   a kick or ban counter, or a channel placed above the rules.

## What may become a fact

Kyle's rule, 2026-12-22:

| Where it was said | May go in the knowledge base |
|---|---|
| `#game-updates`, `#announcements`, `#gift-codes` | Yes. Straight from the game's developers. Goes in through a fragment and the [playbook](KNOWLEDGE-DROP-PLAYBOOK.md) |
| `#devs-feedback` | Yes, with its status and date (see below) |
| An answer to a question Kyle asked the community | Yes, once Kyle accepts it (see [Asking the community](#asking-the-community)) |
| Anywhere else, whoever said it | Only after Kyle approves that fact |

`#devs-feedback` needs care: it mixes promises ("in the end-of-December
version, we will…") with ideas ("we will consider…") and refusals. Record which
one it is and the date. A plan is not a feature until a patch note ships it.

## Where things are

| Channel | ID | What it holds |
|---|---|---|
| 📖 game-updates | `1268897602645000235` | Patch notes, hotfixes, balance tables, event schedules. Posted by Lumus, Habby's community manager. Long notes are split over several messages |
| 📢 announcements | `1279024218473758770` | Surveys, contests, notices to everyone. Quiet: last post September 2026 |
| 👾 devs-feedback | `1351173174792032306` | The dev team's answers to player suggestions, one batch a month. The best source for what is coming next |
| 🎁 gift-codes | `1301516076445732915` | Codes. They expire |
| 💝 monthly-gift | `1328676420263743531` | A button that claims a monthly code. For players, not for us |
| 📜 rules | `1268897372264730645` | Server rules. English in most channels, no self-promotion, no posting people's personal information |
| 📚 support | `1326343230119477362` | Customer support contacts and Discord tickets |
| ✨ roles | `1298597301463420939` | Community roles you apply for: Content Creator, Guide Master, Archero 2 Helper, Wiki Contributor |
| 🏆 world-records | `1442528656126902382` | Player feats Habby verifies and celebrates, such as the lowest power to clear a chapter |
| 📝 suggestions (forum) | `1367289688267816980` | Player ideas, tagged and upvoted. Input for `#devs-feedback` |
| 🛠 bug-report (forum) | `1268897760728449064` | Player bug reports |
| events (forum) | `1319050172751282297` | Player event guides |
| 🎮 questions, 🏹 archero-2, 🏹 f2p-discussions | `1268835262159654932`, `1268830572743102508`, `1385569804383158293` | Player chat. Never a source by itself |
| 👥 guild-recruiting (forum) | `1318206509917802517` | Where our recruitment threads go ([copy](recruitment/)) |
| ⛔ only-nonparticipation | `1507120948669841479` | **Trap. Do not post** |

## Two ways to read updates

**1. Our own server, as text.** #clips-and-highlights follows the official
`#game-updates` and `#gift-codes`, and #general follows `#gift-codes` and
`#announcements`. Followed posts arrive as messages the bot can read:

```bash
node xyian-bot-project/scripts/read-channel.js clips-and-highlights 60
```

**This is an alert, not a record.** A post only reaches us if Habby presses
Publish on it, sometimes hours later. Nothing arrived between 2026-03-09 and
2026-11-06, so the notes for 1.1.6, 1.1.7, 1.1.8, 1.1.9 and Halloween never did.
Silence there does not mean there was no update. On 2026-12-15 the dev team
agreed in `#devs-feedback` that announcements and updates can be published, so
this may improve. They also said gift codes will not be: codes are for members
of their server, so do not republish them from there. Codes expire, so a code is
never a knowledge-base fact either; the date and what it gave can be.

**2. The official channel, in Chrome.** The complete record. Use Claude in
Chrome on Kyle's **Mac**, which is signed in to Discord. More than one
browser can be connected: list them and select the `macOS` one, never the
Windows one. A login form means you are on the wrong one. Read the page's text
rather than screenshots.

**Chrome is the only way into that server** (Kyle's rule, 2026-12-22). No bot,
no token, no script against Discord's API: automated accounts there are what
the trap channel is for.

The notes also appear in the game under Notice, sometimes with small
differences. `#game-updates` itself says the in-game text is final.

## Asking the community

For a fixed number that regular players know by heart (a gem cap, a cost, a
drop limit), asking in `#archero-2` is quick and reliable. Kyle did it on
2026-12-22 and had all three event caps within minutes. It is not for opinions
or "what is best", which get as many answers as people.

What made it work:

1. **Say what you think the answer is and ask if it is right.** "Was I right
   about Anglers and Starfall?" People correct a wrong number faster than they
   answer an open question. The reply was "150k for Fishing is right, but
   Starfall is 144k".
2. **Short and casual, in English**, one topic, in `#archero-2` or `#questions`.
3. **Reply "thank you" to the person who answered.** Their Thanks app gives the
   helper a point, and it is good manners.
4. **Save a screenshot** under `screenshots/` and quote the answer word for word
   in the update record. The fact names its source: "confirmed by experienced
   players in the official Archero 2 Discord", with the date.

**Posting is done as Kyle, so every message needs Kyle's yes first.** Show the
exact text and the channel in the picker, then post it through Chrome on the Mac.
Check the channel name in the message box before pressing Enter, and never do
this in a channel on the trap list.

## Where Kyle posts

| Channel | What | Notes |
|---|---|---|
| 📝 suggestions | Game ideas. Six posts between September and November 2026 | Style: a direct title, what is wrong, then what to do instead. The most detailed ones have Explanation and Suggestion headings and a screenshot or mockup |
| 🛠 bug-report | Bugs, with what was tried and what happened | Two posts, September and October 2026 |
| 👥 guild-recruiting | Our guild. **The main one, about once a month** | Rules below |

**Rules for `#guild-recruiting`** (its pinned megathread, read 2026-12-22):

- **One recruitment thread per guild family.** XYIAN OFFICIAL and ProjectXY
  share one community, so they belong in one thread, not two.
- **No bumping**, and no deleting and reposting to get back to the top.
- Say your requirements clearly and keep them true.
- Discord invites are allowed in your own guild thread and nowhere else.
- Keep fancy formatting to a minimum.
- The title must follow `{GuildName} - {GL-XX} - [Range x-y]`; a bot checks it.

So the monthly refresh means **editing our existing thread and adding one real
update as a reply**, not opening a new one. The live thread is
[`1546626243204489236`](https://discord.com/channels/1268830572743102505/1546626243204489236),
opened 2026-09-07. On 2026-12-22 it still said 10M+ power; our minimum is 15M+
(`lib/guild-requirements.js`), so the next refresh should fix that.

## Ideas worth borrowing

- **Thanks app:** reply "ty", "thanks" or "thank you" to someone and the bot
  gives them a point and posts "received a point! Thanks for helping this
  community!". This is the one Kyle likes most.
- **Level roles from chatting** (levels 1 to 80), where each step unlocks
  something small: images and threads at 5, voice at 10, nickname at 20, polls
  at 30, stickers at 50, private threads at 80. XP is limited to one message a
  minute, which stops spam. Permissions on a role need no boosts.
- **Roles people apply for:** Content Creator, Guide Master, Archero 2 Helper (a
  special color for people who often answer others), Wiki Contributor.
- **Small gem icons beside names** are role icons. Those need boost level 2.

## Last scan

2026-12-22, everything after our 1.2.0 drop:
[`game-knowledge/updates/2026-12-22-official-discord-scan.md`](game-knowledge/updates/2026-12-22-official-discord-scan.md).

## Later, not now

A skill that drafts posts for `#suggestions` in Kyle's style. Not started.
Nothing in this file allows posting anywhere without Kyle's yes to that message.
