# XYIAN Bot — Archero 2 Community Bot

## Why this exists

If you've played Archero 2, you know how hard it is to find real, accurate information about the game. There's no official wiki that's kept up to date, guides are scattered across random posts and Discord messages, and half the info out there is for the wrong Archero game entirely. I got tired of that.

I built this on my own time and my own dime because I believe the community deserves better. The goal is simple: create a knowledge base that actually has correct, verified game info — and make it accessible to everyone through a Discord bot that can answer your questions instantly. No ads, no paywalls, no gatekeeping.

But here's the thing — I can't do it alone. The bot gets smarter when real players contribute what they know. Every suggestion you submit, every fact you add, every correction you make — it all gets reviewed and becomes part of the bot's permanent memory. The more people help, the better it gets for everyone.

This is a community project. I just built the foundation. You all are building the knowledge.

— XYIAN

---

Discord bot for the Arch 2 Addicts server and XYIAN OFFICIAL guild (ID: 213797).

## What it does

- **Q&A in #arch-ai** — Ask any Archero 2 question; the bot answers using OpenAI + curated facts, in the Arch AI persona voice (cybernetic wizard with dry wit). It stays out when members reply to each other or post only an emoji; @mention it to bring it in
- **Screenshot Q&A (vision)** — Trusted contributors (XYIAN OFFICIAL · ProjectXY Official · Admin · Moderator · Arch Legend) can attach an Archero 2 screenshot in #arch-ai and Arch AI will read gear, stats, runes, and answer questions about what it sees. Universal facts spotted in the screenshot get queued for admin approval. Cost-bound: max 2 images, low detail, 60s per-user cooldown.
- **Reputation-based role tiers** — Contributors earn roles (Arch Scholar, Arch Sage) by getting suggestions approved
- **AI access with one tap** — Tap the 🤖 under your welcome message, under the notice in #arch-ai that says you need the role, or under the pinned message in #community-ai-discussion. Typing only 🤖 in #community-ai-discussion works too
- **Personal DMs** — Users get notified when suggestions are approved/rejected, roles are granted, or tiers are earned
- **Daily reset reminder** — Midnight UTC every day in #general (4:00 PM PST, 5:00 PM PDT, and everybody sees the next one on their own clock), with what starts, runs and ends in the game, and a question about a hero Arch AI is missing something on. Each new one replaces the last, unless a member posted in between
- **Game events in Discord's event list** — The same dated events as in the daily reset, as events of the server: members see the start in their own time and can press "Interested". Made 14 days ahead, changed when the calendar changes, and never touching an event a person made. Most game events have no printed end; those are shown for their first day, and the text says why. Off until the owner types `!events on`
- **Guild recruitment** — Every other day in the recruit channel
- **Lane reminder** — Thursdays at 18:00 UTC during a Guild Expedition season, in each guild's channel: lanes lock on Friday 12:00 UTC, check your arena preset and your lane. Each new one replaces the last; the last one of a season stays up. Off until the owner types `!lanes on`
- **Welcome system** — A short hello in #general, a line in #cross-server that asks everybody to say hi, a private message with what a newcomer needs on the first day, the ArchAddict role, and the ⚔️ for people who are in one of our guilds already. Once a week, how many joined, wrote something and left
- **Nobody waits for a guild role unseen** — Each ⚔️ request in #leadership-roundtable has buttons that give the role of either guild, mark it as handled, or remove it as wrong. Whoever leaves the server comes off by itself. At 9 AM Pacific one post lists everybody who has waited for more than 12 hours, with the same buttons; `!waiting` lists everybody at any time
- **Knowledge management** — Tiered access to add/remove facts and community opinions
- **Ranks and achievements** — Community ranks from talking anywhere in the server, plus themed badge tracks per channel, announced in #achievements. Design and thresholds: [docs/ACHIEVEMENTS.md](docs/ACHIEVEMENTS.md)
- **Thank-you points** — Reply "thanks" to a member, or @mention them (one person per message), and they get a point (once a day per pair). The bot says so in the channel without pinging anyone (in #dab-corner the point counts without a message); five points earn the Arch Mentor role
- **Member of the Month** — One rotating role for the most appreciated posts, announced in #achievements on the first
- **Hero vote** — Every three months (January, April, July and October) one post in #community-votes: the best hero for PvP and for PvE, with pictures, five heroes each and "Other" to type one. A ranking when it closes
- **Picture votes** — Officials start a vote with pictures (`!picvote`). The bot puts them together into one large picture, so that a phone cuts nothing off. Members press a button under it, or "Other" to type their own idea, which shows on the vote with their name. One vote each, changeable until it closes. Officials can set a vote up with buttons and menus, pick its color, leave out Other, hide the numbers until it closes or let voters see who voted for what, and `!picvote edit` fixes the words of an open vote or adds days. 12 hours before a vote of 2 days or more closes, #general gets one line about it, which turns into the result. When pictures tie, officials can start a run-off with one button. `!picvote history` looks back at past votes. Whoever votes gets a private message with their vote, which changes along with it, and one with the result; a button under both switches them off for good. The pictures can come from members too: `!picvote collect` posts a button, members send one in through a pop-up, and officials look at every one before it can get into a vote. A real vote also gets a web page to share with people outside Discord: its pictures, and in the end the winner and the numbers, never who voted or what somebody typed
- **Everything on one tap** — `/menu` has a button for a member's rank, badges, the leaderboard, the game's events, the picture vote and the server records. Only the member sees the answers. New members find the same button under their welcome
- **Rank card** — `/rank` draws a card with the member's picture, rank, points, badges and place. Each rank has a look of its own
- **Pings that members pick** — `/notifications` turns them on and off, one role for each kind of news
- **Arch AI learns from what members write** — Hold a message, **Apps**, **Save for Arch AI**: an official checks it, and the author is told and can say no. Questions it could not answer go to the officials once a week, without a name
- **Weekly quiz** — 5 questions about Archero 2 in #community-votes, open for 3 days. Only the member who plays sees the questions, and reads after each answer whether it was right and why. The result names everybody who played. Off until the owner types `!quiz on`; only questions an official has checked are asked (`lib/quiz-questions.js`)
- **Giveaways** — Officials type `!giveaway`, look at a preview and press Start. Members enter with one button, and can take their entry back. A giveaway can be for everyone or only for members of one or both guilds, by their Guild Verified role. When the time is up the bot draws the winners evenly, exactly once, also if it was off at that moment, and pings only them
- **Game night poll** — The owner can ask in #community-votes which of three evenings suits everybody, with one of Discord's own polls. When it ends, the officials get one line with the evening that won
- **Server records** — Members send a feat with a screenshot (`!record`), an official approves it, and the new holder is announced in #achievements with a badge
- **Trap channel** — A channel where nobody should write, for spam bots and hacked accounts. Whoever does is muted for 7 days, their messages of the last hour are deleted everywhere, and the officials get a post with "Ban" and "Let them write again". Officials, the owner and other bots are never muted. Members who slipped keep all roles and badges. Off until the channel exists
- **Channel content** — Guild requirements, community rules, and AI privacy policy all posted as embeds
- **Changelog dedup** — Bot checks #changelog before posting; skips if version already announced
- **Feedback** — Thumbs-up/down reactions on Q&A answers, logged for review
- **Owner kill switch** — `!ai status` / `!ai on` / `!ai off` lets the owner pause the OpenAI-backed Q&A in #arch-ai instantly without a redeploy
- **Debug channel** — Errors, events, role changes, deploy notifications, and changelog post status

## Role Tiers

| Tier | Role | How to earn | Access |
|------|------|-------------|--------|
| 1 | 🤖 **AI Enabled** | Tap the 🤖 under your welcome message, under the notice in #arch-ai or under the pinned message in #community-ai-discussion, or type 🤖 there | Q&A in #arch-ai, `!suggest` |
| 2 | 🎓 **Arch Scholar** | 5 approved suggestions | + `!addfact`, `!opinion`, `!faq`, `!listfacts`, `!listopinions` |
| 3 | 🧙 **Arch Sage** | 15 approved suggestions | + `!removefact`, `!removeopinion` |

Tier upgrades happen automatically when an admin approves a suggestion. The contributor gets a personal DM congratulating them and explaining their new abilities. Admins and verified guild members bypass tier checks.

## Screenshot Q&A access (vision)

Image attachments in `#arch-ai` are gated tighter than text Q&A — they're the expensive path. Only these roles can use vision:

| Role | Vision access |
|------|---------------|
| **XYIAN OFFICIAL** | ✅ |
| **ProjectXY Official** | ✅ |
| **Admin** | ✅ |
| **Moderator** | ✅ |
| **Arch Legend** (top community tier, 20,000 points) | ✅ |
| Everyone else | ❌ — gets a redirect embed pointing at <#1424322391160393790> for text questions and <#1424785709914521701> for chat. **No OpenAI call is made.** |

Cost guardrails enforced in code:
- **Max 2 images** per message
- **`detail: 'low'`** (~85 tokens/image, vs. thousands at high detail)
- **60-second per-user cooldown** between vision calls

Owner can flip the master switch any time via `!ai off`. The choice is saved to `data/ai-switch.json`, so it stays off across redeploys until `!ai on`.

## Server Roles

| Role | Discord Permissions | Bot Commands |
|------|-------------------|-------------|
| **XYIAN OFFICIAL** | Pin/delete messages in all channels | All admin bot commands |
| **ProjectXY Official** | Mirror of XYIAN OFFICIAL for our sister guild | All admin bot commands |
| **Admin** | Kick, ban, manage channels/roles/messages, mute/timeout (AI channels protected) | All admin bot commands |
| **Moderator** | Kick, delete messages, mute/timeout, manage nicknames/threads | `!suggestions`, `!edit`, `!approve`, `!reject`, `!grant`, `!verify`, `!role`, `!timeout`, `!usage` |
| **XYIAN Guild Verified** / **ProjectXY Guild Verified** | Standard member, plus their guild's private channels | Arch AI, and every Arch Scholar / Arch Sage command without the approvals |

AI channels (#arch-ai, #community-ai-discussion) are protected — Admin and Moderator cannot delete or modify them. Rules & Requirements channels (#guild-requirements, #community-rules, #privacy-policy) are read-only for everyone except the bot.

## Community Ranks (every channel, 1 point per message per minute)

| Tier | Role | Points | Color |
|------|------|--------|-------|
| Base | **ArchAddict** | 0 (auto on join) | -- |
| 1 | ⚔️ **Arch Tactician** | 100 | Steel blue |
| 2 | 🛡️ **Arch Veteran** | 300 | Emerald |
| 3 | 👑 **Arch Warlord** | 5,000 | Gold |
| 4 | 🌟 **Arch Legend** | 20,000 | Bright cyan |

Members earn 1 point per message anywhere in the server except the bot's own channels and #guild-recruit-chat (60-second cooldown). Ranks auto-promote with a post in #achievements, a DM and an admin log. Separate from the contribution tiers (Arch Scholar / Arch Sage), so members can hold both. Roles stack. Per-channel badges are in [docs/ACHIEVEMENTS.md](docs/ACHIEVEMENTS.md).

## Commands

| Command | Who | What |
|---------|-----|------|
| `!ping` | Everyone | Bot status |
| `/menu` | Everyone | Everything on buttons, and only you see the answers |
| `/rank [member]` · `/badges [member]` · `/leaderboard [board]` | Everyone | Your rank card, your badges, the top 10. **Show everyone** posts it in the channel |
| `/events` | Everyone | The game's events: on now, started, new and coming up |
| `/vote` · `/records` | Everyone | The open picture vote or the last result, and who holds each server record |
| `/notifications` | Everyone | Pick what you want a ping for. The button **Pings** on a vote, a quiz or a giveaway opens the same |
| **Save for Arch AI** (hold a message, then **Apps**) | 🤖 AI Enabled+ | Save what somebody explained as a suggestion. Whoever wrote it gets the credit, and can take it back |
| `!help` | Everyone | A short overview, with a menu to pick a section |
| `!menu` | Everyone | The buttons of `/menu`, for everybody in the channel |
| `!menu post` / `remove` | Officials / Admin | Leave the buttons standing in this channel, or take them away |
| `!contributors` | Everyone | Leaderboard of top contributors |
| `!rank` / `!level [@user]` | Everyone | The rank card for everybody to see: rank, points to the next one, badges and place, with contribution tier, thank-you points and perks under it |
| `!leaderboard` / `!lb [cross]` | Everyone | Top 10 by community points; `!lb cross` for the #cross-server board |
| `!achievements` / `!badges [@user]` | Everyone | Your badges in every track, the next ones to aim for, your thank-you points and your perks |
| `!motm` | Everyone | Member of the Month: past winners and how it works |
| `!herovote` | Everyone | Best PvP and PvE hero: the open vote or the last result |
| `!picvote` | Everyone | The open picture vote, or the last result |
| `!picvote history [n]` | Everyone | The last 10 picture votes with their winners. With a number, that one again: bars, typed ideas and the winning picture. The last 200 are kept. Who voted for what is only kept, and shown here, for a vote that was started with that option |
| `!quiz` | Everyone | The open quiz with a link, or the last result and when the next one starts |
| `!record <type> <result>` | Everyone | Send a server record, with a screenshot attached (`!record` lists the types) |
| `!records [type]` | Everyone | Who holds each server record, or past holders of one |
| `!cheer @user [why]` | Regular or Arch Tactician | Perk: post a celebration |
| `!spotlight @user` | Fixture or Arch Veteran | Perk: show someone's rank and badges |
| `!invite-ai @user` | Arch Veteran | Perk: grant a member AI access yourself, once a day |
| `!suggest <text>` | 🤖 AI Enabled+ | Suggest a correction or new info |
| `!addfact <text>` | 🎓 Arch Scholar+ | Add a fact to the knowledge base |
| `!opinion <text>` | 🎓 Arch Scholar+ | Share a gameplay opinion or theory |
| `!faq` | 🎓 Arch Scholar+ | View knowledge categories |
| `!listfacts` | 🎓 Arch Scholar+ | Browse custom facts |
| `!listopinions` | 🎓 Arch Scholar+ | Browse community opinions |
| `!removefact <n>` | 🧙 Arch Sage | Remove a custom fact by number |
| `!removeopinion <n>` | 🧙 Arch Sage | Remove an opinion by number |
| `!suggestions` | Moderator+ | Review pending suggestions (📸 = vision-extracted, 🖼️ = has screenshot) |
| `!edit <#> <text>` | Moderator+ | Replace a pending suggestion's text in place (preserves original) |
| `!approve <#> [category] [key] [\| override]` | Moderator+ | Approve into the right knowledge category (no args → custom_facts) |
| `!reject <#> [reason]` | Moderator+ | Reject suggestion, DMs user with reason. Every new suggestion also has buttons for all three: **Add it**, **Change the words**, **No** |
| `!questions` / `!questions remove <#>` | Moderator+ | What Arch AI could not answer, with a button to answer it. The same list comes on Mondays |
| `!records pending` | Moderator+ | Server records waiting for a check |
| `!approve R<#>` / `!reject R<#> [reason]` | Moderator+ | Approve or reject a server record |
| `!grant @user` | Moderator+ | Give AI access (the AI Enabled role), DMs user |
| `!verify @user xy\|pxy` · `!newxy @user` · `!newpxy @user` | Moderator+ | Give a guild member their Guild Verified role |
| `!waiting` | Moderator+ | Post the list of everybody who waits to be verified in #leadership-roundtable, in the place of the one before. The buttons **XYIAN** and **ProjectXY** do the same as `!newxy` and `!newpxy`, **Handled** (taken care of in another way) and 🗑️ **Remove** (wrong, or not allowed) only take the name off the list, and the post says which one it was and who pressed it. A line has the name first and the tag last, because a phone shows "@unknown-user" for a tag of somebody it has not loaded |
| `!waiting @user [@user …]` | Moderator+ | Put somebody on that list who asked in another way, 20 at once at most |
| `!reconcile [dry]` | Moderator+ | Re-apply earned contributor roles from the ledger |
| `!syncreport` | Moderator+ | Post the weekly report now in #debug-logs, with a dated backup of the knowledge base and of the suggestions ledger ([how to restore](docs/FACT-SYNC.md#the-weekly-backup-and-how-to-restore-from-it)) |
| `!role @user add\|remove <role>` | Moderator+ | Add or remove a role |
| `!timeout @user <30m\|2h\|7d> [reason]` / `!untimeout @user` | Moderator+ | Mute a member, or lift it early |
| `!usage [days]` | Moderator+ | What the AI has cost, from real token counts |
| `!kick` / `!ban` / `!unban` | Officials / Admin | Remove, ban or unban a member |
| `!herovote preview` / `test` | Officials / Admin | Only in #debug-logs. See the post with dead buttons, or open one there that works, for an hour. `test` once more closes it |
| `!herovote start` / `cancel` | Officials / Admin | Post a vote now, or remove the open one. Use `cancel`, do not delete the post by hand: the daily reset would go on linking to it |
| `!herovote hide <member id>` | Officials / Admin | Take a hero that somebody typed off the post. The vote still counts |
| `!lanes` / `!lanes preview` | Officials / Admin | Whether the lane reminder is on and when the next one goes out, or the post itself. If a channel fails, it says which one and why. Nothing is posted |
| `!picvote new [<question> \| <choice> \| <choice>]` | Officials / Admin | Set up a picture vote with buttons and menus: the words, 1 to 14 days, the color, with or without "Other", numbers hidden until it closes, with or without private messages to the voters, with or without a last call in #general, with or without a web page to share, and whether it shows who voted for what. That last one is off unless you tick it, the post says so from the start, and it cannot be changed once the vote is open. Attach the pictures as for `start`. Only the person who opened it can use it, for 24 hours; the newest 5 are kept |
| `!picvote start <question> \| <choice> \| <choice> [\| 3 days]` | Officials / Admin | Picture vote in #community-votes. Attach one picture for the whole vote, or one per choice in the same order (or reply to a message that has them). "Other" is always added. 7 days unless you say so, 14 at most. With a picture for each choice, all of them go up as one large picture and small beside their names. If they cannot be put together, for example because a GIF moves, they stand side by side, and #debug-logs says why |
| `!picvote collect <question> [\| 3 days]` | Officials / Admin | Let members send in the pictures for a vote: a post in #community-votes with one button, open for 7 days unless you say so, 14 at most, one at a time. Every picture comes to #leadership-roundtable first, blurred, with **Put it in the vote** and **No**. Then `!picvote new` without a picture sets up the vote with the picked ones, at least 2 and at most 6. A setup does not start any more when one of its pictures was refused, taken out or replaced after it was opened. When that vote starts, the bot deletes those messages and forgets who sent what; only the line in #debug-logs about a refused one stays |
| `!picvote collect` / `collect close` / `collect drop` | Officials / Admin | See where it stands, end it early, or throw the pictures away once it has ended. `drop` also deletes the post if nobody has sent in a picture. Without a vote, the bot throws them away itself 7 days after the end. Use `close`, do not delete the post by hand: the bot does not notice. Save the pictures before you cancel a vote made from them, its post has the only copies |
| `!picvote preview …` / `test …` | Officials / Admin | Same text as `start`. `preview` only shows it; `test` runs a working vote in the channel you type it in. The switch under its private messages is the real one, for every vote |
| `!picvote edit` | Officials / Admin | Change the words of the open vote, or give it 1, 2, 3 or 7 more days (never more than 14 from now). Added days cannot be taken back; `!picvote close real` ends the vote earlier. The number and the order of the choices stay, and a name that people voted for cannot move to another choice, because every vote stays with its choice. If somebody has voted already, the post, the result and the private messages say that the wording was changed. Each change is a line in #debug-logs. With a test vote open too, add `real` or `test` |
| `!picvote page [n]` / `page remove [n]` | Officials / Admin | Make the web page of the open vote again, with the pictures that are on its post now, or take it down with all its pictures. With a number: that past vote, as in `history`. Every real vote gets its page by itself, and the link shows up on the post, in the last call and on the result. Not when its setup says no, when the pictures are from somebody else's message (then only a tick in the setup makes one), or when it is the run-off of a vote whose page is missing or was taken down. A vote without a page cannot get one later, and a test vote never has one. The pictures can still open for up to a day for whoever has their address, and other apps keep their own copy of the preview |
| `!picvote close real` / `cancel real` | Officials / Admin | End the real vote now with a result, or remove it without one. Nobody gets a private message about a removed vote, so tell the voters if it matters. `test` instead of `real` means the test vote. Use `cancel`, do not delete the post by hand: the bot needs up to an hour to notice |
| `!picvote hide @user` | Moderator+ | Take that member's typed ideas off the open vote and off every past result; the answer names those results. Their votes still count, and in a vote that shows who voted for what the name stays under Other. In the channel of a test vote it takes the idea off that one first and names what is left |
| `!quiz test` | Officials / Admin | A working quiz in the channel you type it in (not in #general), for 24 hours or until `!quiz close`. It also uses questions nobody has checked yet, and it counts for nothing |
| `!quiz start` / `close real` | Officials / Admin | Open a round now, or end the open one now with its result. `start` needs the quiz to be on, and one started up to 3 days before the weekly start takes its place. Started by mistake? Delete the post: it ends without a result. The bot sees that when somebody types `!quiz` or `!quiz start`, and by itself within an hour |
| `!giveaway <prize> \| <winners> \| <time> [\| <who>]` | Officials / Admin | Giveaway in the channel where you type it, also in #general, but not in the recruit channels, where the bot ignores commands. 1 to 20 winners, 10 minutes to 30 days, for `everyone` (also if you leave it out), `xyian`, `pxy` or `both`. The bot shows a preview first; only you can press **Start** or **Cancel** under it, but everybody in the channel can see it. At most 5 run at a time. Whoever started it cannot win. At the draw the bot asks Discord again who is still in the server and has the role. The winners write to whoever started it; they get no private message from the bot |
| `!giveaway list` | Officials / Admin | The giveaways that are running, and the ones of the last 7 days, with their numbers |
| `!giveaway end <n>` / `cancel <n>` / `reroll <n>` | Officials / Admin | Draw the winners now, stop it without a winner, or draw one more winner from the others, up to 7 days after the draw. `end` and `cancel` cannot be undone, so for a real one they ask for the word `real`. If the time is up but the result cannot be posted, the answers say why, and `cancel` makes the bot stop: were the winners drawn already, it tells you who they are. Use `cancel`, do not delete the post by hand: the bot only notices when it wants to change the post |
| `!giveaway test [<prize> \| <winners> \| <time> [\| <who>]]` | Officials / Admin | The same as a test, marked everywhere. It can be as short as 1 minute, and you can win it yourself. Not in #general |
| `!removerecord R<#> [reason]` | Officials / Admin | Take back a wrong server record |
| `!setupreaction` | Officials / Admin | Post a reaction-role message |
| `!recruit` | Officials / Admin | Send recruitment now |
| `!post-guild-requirements` | Officials / Admin | Post the guild requirements embed in the current channel (for #guild-requirements) |
| `!reset` | Officials / Admin | Send daily reset now |
| `!achievements rebuild [dry]` | Owner only | Recompute every badge and rank from channel history |
| `!achievements recalibrate [dry]` | Owner only | After raising a rank threshold: demote members now below it |
| `!motm preview` | Owner only | This month so far, sent to #debug-logs |
| `!herovote on` / `off` | Owner only | The automatic hero vote |
| `!lanes on` / `off` | Owner only | The Thursday reminder that lanes lock. Turned on on a Thursday between 18:00 UTC and 8:00 UTC the next morning, it posts at once if the lanes lock that Friday |
| `!quiz on` / `off` | Owner only | The weekly quiz, every Friday at 17:00 UTC (`lib/quiz-config.js`). `off` lets an open round finish |
| `!events` | Owner only | What is in the server's event list: the bot's own events with how many are interested, and how many others there are |
| `!events preview [n]` | Owner only | What the bot would make, change and remove, without doing it. With a number, the words and times of that event |
| `!events on` / `off` / `off clear` | Owner only | Put the dated events of `lib/event-calendar.js` into Discord's event list and keep them right, once a day and after every start. `off` leaves the events that are there, `off clear` also removes the bot's own ones. `on` typed again brings back what somebody removed by hand. Needs the right Create Events |
| `!executeorder66` | Owner only | Post the game night poll in #community-votes: the next Friday, Saturday and Sunday evening at least 4 days away, 6 PM Pacific, never on 24, 25 and 31 December or 1 January. Open for 3 days, several answers allowed. While one is open, it answers with the link. For everybody else it is a word the bot does not know, and `!help` shows it only to the owner, in #debug-logs and #beta-testing |
| `!executeorder66 preview` / `cancel real` / `cancel preview` | Owner only | Try it out in the channel where you type it, with a poll of one hour, or remove a poll without a result |
| `!executeorder66 on` / `off` | Owner only | The switch for the poll. Off at first. An open poll stays open and still gets its result, one that is not out yet does not go out |
| `!forget @user` | Owner only, in #debug-logs | What the bot has saved about somebody. Changes nothing. `!forget @user real` deletes it, `!forget @user back` counts them again from zero. For somebody who left, the number of the account. [How it works](docs/FORGET-A-MEMBER.md) |
| `!yearawards` / `!yearawards post` | Owner only, in #debug-logs | Count the six awards of 2026 and show the post, then post it once in #achievements |
| `!post-changelog [x.y.z]` | Owner only | Post a CHANGELOG entry to #changelog by hand |
| `!ai status` / `!ai on` / `!ai off` | Owner only | Master kill switch for OpenAI Q&A in #arch-ai |

Officials = XYIAN OFFICIAL or ProjectXY Official. Moderator+ also includes them and Admin.

### How to see and approve suggestions (Discord)

1. **See pending suggestions** — Each new one is posted in #leadership-roundtable. For the whole queue, run this in any channel the bot reads except #general:  
   `!suggestions`  
   The bot replies with an embed listing the last 15 pending items (ID, username, and a short preview of the text).

2. **Approve one** — Run:  
   `!approve <number>`  
   Example: `!approve 8` approves suggestion #8. The bot adds that text to the knowledge base, DMs the contributor, and updates their tier if they hit 5 or 15 approved.

3. **Reject one** — Run:  
   `!reject <number> [reason]`  
   Example: `!reject 9 Off-topic`. The user gets a DM with the reason.

Pending suggestions are stored in the bot’s `data/suggestions.json` (on Railway for the live bot). The sync script only credits **!addfact** from #arch-ai, in `seeds/suggestions.json`, from where the bot adds them at its next start; it does not create “pending” items. So the queue you see with `!suggestions` holds what members sent with **!suggest**, plus facts the bot read from screenshots.

## Personal DMs

The bot sends personal DMs to users on key events:

| Event | DM Content |
|-------|-----------|
| New member joins | What they need on the first day: #cross-server, AI access, the rules, the guilds, the ⚔️ for guild members, and a thank-you |
| Tap 🤖 for the role | That they have it, where to ask, and a thank-you |
| React ⚔️ on welcome DM | Whether the guild verification request reached the officials in #leadership-roundtable, and what to do if not. Or that they have it already, or that the member is verified already |
| `!grant` by admin | Onboarding + commands + tier path |
| Suggestion approved | Which text was approved, progress to next tier |
| Suggestion rejected | The text, reason, encouragement to try again |
| Tier → Arch Scholar | Personal message acknowledging contributions, new abilities, teases Arch Sage |
| Tier → Arch Sage | Special message: "There are no more tiers. You've reached the top." |
| Vote in a picture vote | What they picked, until when they can change it, a link to the vote. The same message changes along with their vote. It ends with a short thank-you |
| Picture vote closes | The result, to everybody who voted: who won, the numbers, a thank-you, the winning picture, a link. "No more vote messages" under both switches them off for good |
| Write in the trap channel | That they are muted, that an official will look at it, what to do if it was a slip or if somebody else uses their account, and a thank-you |
| "Let them write again" | That they can write again and still have all roles and badges, and a thank-you |

All DMs fail gracefully if the user has DMs disabled.

## Setup

```bash
npm install
# Set env vars (see docs/ENV-AND-CHANNELS.md)
npm start
```

## Fact Sync Workflow

Members add facts via `!addfact` on the live bot — these are stored in `knowledge.json` on the Railway volume, which survives redeploys. Syncing them into the repo keeps a reviewed, committed copy that can rebuild the volume if it is ever lost.

**How to sync:**
1. Ask the dev to "sync facts" or "check what's on the bot"
2. Dev reads the live bot's custom facts via Discord API (`/channels/{id}/messages`)
3. Reviews and structures the data — raw custom facts get organized into proper categories (skills, resources, etc.) when possible
4. Adds them to `data/knowledge.json` in the repo
5. Posts a **sync summary to #arch-ai** so contributors know their facts were saved to permanent memory (include what was synced, who contributed, and the new fact count)
6. Posts a **sync confirmation to the debug channel** for admin records
7. Commits, pushes, and updates the CHANGELOG

The #arch-ai notification is important — it lets users know their `!addfact` contributions were officially reviewed, approved, and made permanent. Example message:

> 📦 **Memory Sync Complete**
> 3 community-contributed facts have been reviewed and saved to permanent memory:
> ⚔️ Tracking Eye — skill info (contributed by fails_8743)
> 📊 Knowledge base: 35 facts | Custom facts queue: 0 pending
> _Keep using `!addfact` or `!suggest` to contribute!_

Each fact sync counts as a patch version bump (e.g. 3.4.1 → 3.4.2) and gets its own CHANGELOG entry.

### Categorizing new facts (for contributors & maintainers)

The bot’s **`!faq`** counts entries per **top-level key** in `data/knowledge.json` (e.g. **weapons**, **runes**, **guild**, **gold**). Facts that only live in **`custom_facts`** do not increase those category counts — so prefer putting data in the right category when possible.

| Topic | Prefer this key in `knowledge.json` |
|-------|-------------------------------------|
| S-tier pieces, Dragoon/Oracle/Griffin quality skills | `weapons` |
| Rune types, etched/blessing quality lines | `runes` |
| Godforge, salvage, crystals | `gear_sets` |
| Guild donations, guild level | `guild` |
| Gold uses, weapon level cap | `gold` |
| All Star cup, campaign quirks | `game_modes` |
| ATK vs DMG vs main weapon DMG | `damage_terminology` |
| Wiki links | `resources` |
| Individual skills | `skills` |
| Privilege cards | `privilege_cards` |
| Truly one-off trivia | `custom_facts` (last resort) |

**Optional for users:** When using **`!addfact`** or **`!suggest`**, you can start the line with a short hint so maintainers know where to file it, e.g. `weapons: Griffin Claw epic effect is…` or `guild: donation costs are…`. Plain questions in **#arch-ai** do not need a prefix.

Maintainers: after sync, run **`node scripts/categorize-knowledge.js`** only when bulk `custom_facts` need moving into **weapons** / **runes** / **gear_sets** (see script header). See also **`docs/KNOWLEDGE-GUIDE.md`**.

### Full #arch-ai audit (every message)

To verify **no** `!addfact` or `!suggest` was missed (compares with `knowledge.json` and `seeds/suggestions.json`):

```bash
node scripts/audit-arch-ai-full.js        # summary in terminal
node scripts/audit-arch-ai-full.js --json   # + data/arch-ai-audit-report.json
```

See **`docs/ARCH-AI-AUDIT.md`** for what it checks and the latest snapshot.

## New Member Flow

1. **Join** → Auto-receive **ArchAddict** role (purple community identity)
2. **#general** → A short welcome (#cross-server, #arch-ai, the guilds, the rules) with the 🤖 for AI access under it
3. **#cross-server** → "Say hi to @name! What is your power, and who is your main hero?" It pings only the new member. When more than 3 join within 10 minutes, only the first 3 get one
4. **DM** → What they need on the first day, with the ⚔️ for people who are in one of our guilds already
5. **Tap 🤖** → AI Enabled role + confirmation DM
6. **Tap ⚔️** (on welcome DM) → Guild verification request to the officials + a DM that says whether it was sent. It stays open until an official answers it, or the member has the role or leaves

Bots get nothing. Somebody who has left again before the welcome gets none, and nobody is asked to say hi to them. Somebody
who comes back within 7 days gets the ArchAddict role again, without a second welcome. After a restart the bot goes on where
it stopped, and welcomes who joined in the last 24 hours while it was away. When Discord does not answer, it tries again
within the hour.

The texts are in `lib/welcome.js`, who gets what in `lib/newcomers.js`. That module also counts, without names: the
weekly report in #debug-logs says how many joined in a week, how many of them wrote something in their first 7 days, and
how many left again. It is about the week that ended 7 days before, because only then everybody in it has had their 7 days.

## Server Channels (Bot-Managed Content)

| Channel | Content |
|---------|---------|
| #guild-requirements | Power minimums, daily boss battles, donation requirements and costs. The numbers live in `lib/guild-requirements.js`, not here |
| #community-rules-and-safety | Community guidelines, prohibited behavior, violation consequences |
| #arch-ai-privacy-policy-and-disclosure | What the bot saves and who gets it, in short, with a link to [`legal/`](../legal/README.md) |
| #community-ai-discussion | Quick-reference guide (commands, tiers) + 🤖 reaction-role |
| #achievements | Every badge and rank-up as it happens |
| #community-votes | The hero vote, picture votes and the weekly quiz, with their results, the button to send in a picture for a vote, and the poll for a game night. Only the bot posts there |
| #general | Among others: the daily reset, and one line 12 hours before a picture vote of 2 days or more closes. That line becomes the result |
| #leadership-roundtable | Among others: "Vote again (2 days)" after a picture vote that ended in a tie. Any official can press it, once, within 7 days. One line when a game night poll has ended. And the pictures that members send in, until their vote starts. "Ban" and "Let them write again" after somebody wrote in the trap channel |
| #do-not-post-here (not created yet) | The trap channel, with a pinned notice. Never write there |
| #changelog | Auto-posted release notes (deduped by version) |

## Changelog Channel

The bot posts release notes to #changelog (`1424784471395274803`) on every deploy. Version and release notes are automatically parsed from `CHANGELOG.md` — just update this file and the bot picks it up on startup. If the version was already posted, it skips to avoid duplicates. No need to touch `bot.js` for version bumps.

### ⚠️ CRITICAL: Changelog Rules

> **Every push to `production` = a Railway deploy, and a release is a merge of `development` into it. The bot parses `CHANGELOG.md` to get the version and release notes. If the changelog is wrong or missing, the deploy is INVISIBLE — no debug log, no release notes, no notification.**

1. **Update CHANGELOG.md before the release, in `development`.** The one exception is a release members would not notice (dependencies, internal docs, tooling, skills): it may go without an entry, and #changelog then posts nothing.
2. **Newest version MUST be the first `## [x.x.x]` entry.** The bot regex grabs the first match. If an older version is above a newer one, the wrong version is used.
3. **Semver order: newest → oldest, top → bottom.** `3.10.0` comes before `3.9.17` (10 > 9).
4. **Verify after push:** #changelog and #debug-logs should show the new version within ~60 seconds.

### Versioning convention

- **Major** (X.0.0) — Breaking changes or full rebuilds
- **Minor** (3.X.0) — New features (commands, channels, integrations)
- **Patch** (3.2.X) — Fact syncs, bug fixes, doc updates, knowledge base growth

## Documentation

| Doc | What it covers |
|-----|---------------|
| [`docs/RELEASE-GUIDE.md`](docs/RELEASE-GUIDE.md) | Commit, push & deploy protocol — checklist, what to update before pushing, what happens on deploy |
| [`docs/FACT-SYNC.md`](docs/FACT-SYNC.md) | Syncing live facts into the repo — script usage, full workflow, role tiers, troubleshooting |
| [`docs/KNOWLEDGE-GUIDE.md`](docs/KNOWLEDGE-GUIDE.md) | How to add data to knowledge.json — formats, categories, quality rules, fact sync workflow |
| [`docs/KNOWLEDGE-DROP-PLAYBOOK.md`](docs/KNOWLEDGE-DROP-PLAYBOOK.md) | Folding a game update (patch notes, screenshots of runes / characters / events) into the knowledge base and releasing it — the step-by-step procedure, entry shapes, review lenses; `docs/prompts/knowledge-drop-agent.md` is the copy-paste prompt and `docs/workflows/knowledge-drop.workflow.js` the orchestration |
| [`docs/PERSONA.md`](docs/PERSONA.md) | Arch AI's voice, tone, humor style, and inspiration references |
| [`docs/ENV-AND-CHANNELS.md`](docs/ENV-AND-CHANNELS.md) | Environment variables and Discord channel IDs |
| [`docs/ONE-TAP.md`](docs/ONE-TAP.md) | The menu, the rank card, pings that members pick, saved answers and open questions: how they work and why |
| [`docs/ACHIEVEMENTS.md`](docs/ACHIEVEMENTS.md) | The badge and rank system: design rules, calibration, how to add one |
| [`docs/README.md`](docs/README.md) | Index of every doc |
| [`docs/RESTART-PLAN.md`](docs/RESTART-PLAN.md) | Original restart plan from the rebuild (historical) |
| [`CHANGELOG.md`](CHANGELOG.md) | Full release history (bot reads version + notes from this on startup) |

## Files

- `bot.js` — The bot: Discord client, commands, schedulers
- `lib/` — Logic extracted from `bot.js`, each file with a test in `test/`
- `data/knowledge.json` — Game facts (characters, skills, resources, custom facts) — see [Knowledge Guide](docs/KNOWLEDGE-GUIDE.md)
- `data/achievements.json` — Badge and rank stats per member (auto-created)
- `data/year-awards.json` — Who won the awards of 2026 (auto-created)
- `data/year-cards.json` — The numbers on the cards of 2026, until 31 January 2027 (auto-created)
- `data/monthly-award.json` — Past Members of the Month (auto-created)
- `data/suggestions.json` — Suggestion queue and contribution ledger (auto-created, never committed: it holds member ids)
- `seeds/suggestions.json` — The reviewed contributions, with a key per contributor instead of an id — see [Fact Sync](docs/FACT-SYNC.md#who-a-contributor-is-keys-not-ids)
- `data/feedback.json` — Q&A feedback log (auto-created)
- `CHANGELOG.md` — Release history (bot reads version + notes from this on startup)

## Deployment

Runs on Railway 24/7. `npm start` runs `bot.js`. Health check at `GET /health`.
