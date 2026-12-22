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

1. **Check that list before opening a server.** Add a row when you find a new one.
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
| `#game-updates`, `#announcements`, `#devs-feedback` | Yes, through a fragment and the [playbook](KNOWLEDGE-DROP-PLAYBOOK.md) |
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
of their server, so do not republish them from there.

**2. The official channel, in Chrome.** The complete record. Use Claude in
Chrome on Kyle's **Mac**, where he is signed in to Discord. More than one
browser can be connected: list them and select the `macOS` one, never the
Windows one. A login form means you are on the wrong one. Read the page's text
rather than screenshots.

**Chrome is the only way into that server** (Kyle's rule, 2026-12-22). No bot,
no token, no script against Discord's API: automated accounts there are what
the trap channel is for.

The notes also appear in the game under Notice, sometimes with small
differences. `#game-updates` itself says the in-game text is final.

## Last scan

2026-12-22, everything after our 1.2.0 drop:
[`game-knowledge/updates/2026-12-22-official-discord-scan.md`](game-knowledge/updates/2026-12-22-official-discord-scan.md).

## Later, not now

Kyle wants our own docs and skill for writing posts in `#suggestions`. Not
started. Nothing in this file allows posting there.
