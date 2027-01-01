# Year in review 2026: the plan

Written on 31 December 2026, with Kyle's answers from 1 January 2027 below. Each thing that members would notice
(a post, a picture, a badge, a role, a message) still needs his yes to exactly that thing first.

## What Kyle decided

On the night of the year, faster than this plan: a post in #general at midnight with one picture for the server, and a personal card by private message to
30 members. Drawn by hand on a Mac (pull request #106), so sections 2 and 6 no longer describe the pictures. The layout of those cards is the one to keep.

On 1 January 2027:

| Question | His answer, in his words |
|---|---|
| How everybody else gets their card | "option A add it to the existing happy new year message form the bot". Option A was "A button in the server: tap to get yours (Recommended)": XY Elder answers privately to whoever taps, and sends a copy by private message only if they ask. So the button goes onto the post that is there. No new post |
| The six awards for 2026 (section 4 A) | "As badges without roles (Recommended)" |
| The badges for 2027 (section 4 B) | "Yes, the six in the plan (Recommended)", later that day seven with other names and bars, see there |
| Whether he can win or appear | "No, keep me out, as for Member of the Month (Recommended)". He gets his own personal card like anybody |
| Names on the picture of 2027 | "Names, after a notice two days before with a way to opt out (Recommended)". The option said: a short post two days ahead, and whoever taps opt-out is shown without a name. Nothing to build for it now |

**Still open:** the exact names and emojis of the awards and badges, how the awards are announced, and the exact words on the button and in its answers.

## In short

As it was recommended on 31 December.

| Question | Recommendation |
|---|---|
| Server picture | One card, 1200 x 1350, five categories with the top 3 of each. Posted once |
| Personal picture | One card, 1200 x 675 like the rank card: up to 7 numbers, the best 3 of them large. Only numbers worth showing |
| How a member gets it | They tap **My 2026** under the server picture. Only they see the answer. A second button, **Send me a copy**, sends it as a private message. Nobody gets a message they did not ask for |
| Awards for 2026 | Six categories, places 1 to 3, as badges that nobody can earn any more. No roles at first |
| Achievements for 2027 | Seven badges that only count 2027, with thresholds taken from what members did in 2026 |
| Cost | No new service. Less than one cent of Railway use, see "Cost" |

## 1. What we know about 2026

### What the bot keeps

The files are on the Railway volume (`data/`). I cannot read them from outside, so the "since" column comes from the code, its history and the docs.

| Number | Where | Since | Can it be split by year? |
|---|---|---|---|
| Messages (one a minute at most), active days, best streak, replies, appreciated posts, thank-you points, clips, AI questions, for each group of channels | `achievements.json` | The engine is from 8 September 2026, and the rebuild filled in everything before it | **No.** One total each. Only a replay of the history can split it |
| Badges and ranks, each with its date | `achievements.json` | The rebuild gives a badge the date it was really reached | Yes, by its date |
| Members let in by an official | `achievements.json`, `roleGrants` | Counted live since v3.36.0, nothing before it | All of it is from 2026 if it is read before the first one of 2027 |
| Server records, quiz results | `server-records.json`, `quiz.json` | 22 and 23 December 2026 | Yes, but there is next to nothing in them |
| Member of the Month | `monthly-award.json` | The months awarded so far | Yes |
| Approved suggestions and facts | `suggestions.json`; the repo has a copy without names | 59 approved ones from 4 people in the copy, March to November 2026 | Yes, by date |
| Who voted in picture votes | Only for votes that said so in public | v3.50.0 | No: for all others it is deleted on purpose when the vote closes |
| AI use | `usage.json`: tokens for each day, no member in it | 60 days back | Not about members |

### What Discord's history gives us

I ran `scripts/achievements-report.js` (it only reads) twice on the evening of 31 December, once from 1 January 2026 and once for everything:

| | 2026 | All history |
|---|---|---|
| Messages read, bots and commands included | 21,876 | 22,430 |
| Requests to Discord | 337 | 367 |
| Members with at least one counted message | 90 | 107 |

The 2026 run took 3 minutes 25 seconds. So a full recount is cheap, and nearly all of our history is from 2026.

How active these 90 members were:

- Half of them have 11 messages or fewer, and were here on 4 days or fewer. 18 were here on one single day, and 18 on 30 days or more.
- The top chatter has about 2,000 messages, the next two about 1,600 and 1,300.
- 17 members asked the AI something. Without the owner, the top is about 20 questions. That is a small category: places 1 to 3 are 7 questions apart.
- 32 members wrote in the guild channels (top: about 180 days without the owner), 55 in #cross-server (top: about 150 days).
- 27 got a thank-you (top: 14 without the owner, then a tie).

**How far to trust it:** the same code as for the badges, so a number on the card fits what `/rank` shows. Differences:

- A replay reads what is in Discord **now**. Deleted messages are gone. So it should be run once, early in January, and saved.
- The script does not read threads and forum posts. `collectHistory()` in the bot does, except archived threads past the newest 100 of a channel. The real numbers can be a little higher than the ones above.
- "Appreciated" in a replay means that at least one person reacted. That can be the author, because the history has only the count. `reactedByOthers()` looks it up, message by message, so appreciated posts are not an award category here.
- An AI question is what the bot would have answered by today's rule.
- 2026 is the year in Pacific time, like the days of the badges. It was not over when I measured.

**What nobody can know:** deleted messages; who reacted to what, without one request or more for each message; votes; time in voice; who read without writing.
Members who left are still in the history. Whether they are still here has to be looked up for each winner.

### What Kyle's titles stand for

- **"Cross Server"** is #cross-server, which has a track of its own (`cross-server`: Chatterbox, Ambassador, Envoy) and a leaderboard.
- **"Guild Expert"** does not exist yet. The closest is the track `guild-hall`: both guilds' own channels, counted together, so that no guild is
  ranked against the other. Its ladder is made of days on purpose: turning up for your guild counts, not how much you type. The plan uses that.
- #gvg-expedition-strategy is not in that track. If "expert" should mean advice about guild wars, it is a different count, and Kyle has to say so.

## 2. The pictures

### Can the rank card's code draw them?

Yes, after one clean-up. `lib/rank-card-draw.js` can already write names and numbers without a font, fit long names, put in an avatar and keep to the
one queue in `lib/draw-apart.js`. But `write`, `pair`, `put` and `face` are closed inside the drawing of the rank card, and use its layout. They move into
`lib/card-kit.js`, and the rank card has to come out dot for dot the same.

Measured with made-up data: one rank card takes 1.6 to 3 seconds on a Mac and has 108 to 143 KB. On Railway it took less than 3 seconds on 24 December.
About 140 MB of memory at its highest. So 90 members who tap at the same moment wait in a queue of some minutes. The answer says "thinking" first, and the 4 seconds of
the rank card are too short here: it gets 60, and then the same numbers in words.

### The server card

- **1200 x 1350**, WebP, one picture, because phones cut pictures that stand side by side. Nothing smaller than 36 dots, which is about 11 on a phone.
- On top "Arch 2 Addicts" and "2026". Then five rows, each with a title and three names with their numbers: **Top Chatters**, **Badge Collectors**,
  **Most Curious** (AI questions), **Guild Experts**, **Cross Server Gods**. At the bottom one line for everybody: how many members wrote how many messages.
- A name that has no signs we can draw: the card leaves it out as the rank card does, so the post has the same list in words. That is also the only way for
  somebody who cannot see the picture. It pings nobody (`allowedMentions: { parse: [] }`).
- **Not tried:** how tall Discord shows such a picture on a computer. Skill `post-looks` before anything else is built on it. If it comes out small, 1200 x 1200.

### The personal card

- **1200 x 675**, the layout of the rank card: avatar, name, "2026".
- Seven numbers can be on it: messages, active days, best streak, replies, appreciated posts, AI questions, badges earned in 2026.
  The three where the member stands highest among all members are large, the others small below.
- **No place unless it is in the top 10,** and no number below its floor (section 5).

### What GPT paints

One scene in our own style, in two shapes: upright for the server card, wide for the personal one. No words, no numbers, no names: our code writes those.
The request is a draft outside this repo, and Kyle starts it. **Nothing waits for it:** without a painting, the cards get a night sky drawn by
`scripts/make-rank-card-art.js`, like the rank cards. The comment in that script says that everything in `assets/rank-card/` is drawn by us,
so a painting goes into a folder of its own, `assets/year-card/`, with a note on where it is from.

## 3. Private messages

What Discord says, all read on 31 December 2026:

- "You should not use this endpoint to DM everyone in a server about something." A private message should start from something the member did, and a
  bot that opens many at once can be limited or blocked from opening new ones: [Create DM](https://docs.discord.com/developers/resources/user#create-dm).
- "Do not contact users on Discord without their explicit permission", and no frequent unsolicited messages:
  [Developer Policy](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy), rule 5 (in force since 8 July 2024).
  Rule 3: respect whoever opts out. Rule 16: no profiles of members or of their relationships with each other.
- Unsolicited bulk messages are spam: [Platform Manipulation](https://discord.com/safety/platform-manipulation-policy-explainer).
- Members who do not accept messages: error 50007. Too many chats opened too fast: 40003
  ([codes](https://docs.discord.com/developers/topics/opcodes-and-status-codes)). 50 requests a second in all, and 10,000 answers of 401, 403 or
  429 in 10 minutes block the address for a while ([rate limits](https://docs.discord.com/developers/topics/rate-limits)). We are far below both. The number is not the problem, the missing permission is.
- An answer that only one member sees needs no private message. The first sign has to come within 3 seconds, the rest within 15 minutes
  ([interactions](https://docs.discord.com/developers/interactions/receiving-and-responding)).

What the bot did before: `send-sync-dm.js` wrote to one member at a time, by hand, about facts that member had sent in. It never looks at Discord's
status code, so it says "DM sent" also when Discord refused. Do not copy it. Votes do it better: only who pressed something gets a message, one a second, with a switch.

| Way | Risk |
|---|---|
| A message to every member | Against the words of Discord's docs and policy. The bot could lose private messages altogether, and with them welcomes, badges and votes |
| **A button, the answer only for whoever taps it, and a copy by private message on a second tap** | Almost none: each tap is the permission. Who does not tap sees nothing, which is fine |
| No private messages, only a command | No risk, but few find it: in 60 days members typed two `!` commands |

**Recommended: the button.** With closed private messages the second button says so, and the card is still there above it. The message ends with a short thank-you, as all private
messages to members do. `/year` opens the same card, for whoever does not find the post any more.

## 4. Achievements with a year

### How it works today

A badge is a line in `CATALOG`, with `stat >= threshold`, and a track lists it. Counts run on for good: nothing knows about years. An unlock is posted in #achievements **and sent to the member
as a private message**, a rebuild adds badges in silence, and a role is only given when the badge has one and the role exists on the server.

### A. Awards for 2026

They are not thresholds, they are places. So they do not go into `CATALOG`, or 90 members would see six badges they can never get, and "12 of 116" would become "12 of 122".
They get a small file of their own, `data/year-awards.json`, settled once like Member of the Month, and a line "Year awards" in `/badges`.

| Award | The rule a test checks (only events of 2026, Pacific time) | Least for an award |
|---|---|---|
| Top Chatter 2026 | Most messages on the community track, one a minute at most | 100 |
| Badge Collector 2026 | Most badges whose date is in 2026. Ranks do not count, nor does anything #dab-corner | 10 |
| Most Curious 2026 | Most questions to Arch AI | 5 |
| 2026 Guild Expert | Most active days in the guild channels (`guild-hall`) | 30 |
| Cross Server God 2026 | Most active days in #cross-server | 30 |
| Helping Hand 2026 | Most thank-you points | 5 |

- **Places:** 1, 2 and 3, as 🥇🥈🥉 on the same badge.
- **Ties share the place,** and the next one is left out: 14, 10, 10, 8 gives places 1, 2, 2. No draw and no second rule, so anybody can check it. There are real ties in this year's numbers.
  With more than three names in a row, the picture has three and "+2", and the post has all.
- **Counted on 1 January 2027,** with the whole year: 19 places for 9 different members, and four of them have a first place. Each award has three winners,
  only Most Curious has four, because two members share place 3. The picture of the New Year post had room for three names, so it shows one of these two.
- **Who left:** not in it, the next one moves up. Only when Discord clearly says that the member is gone (10007). After any other error the whole thing waits. Who leaves later keeps the
  entry in the file, and their name on the picture.
- **What a member sees:** the line "🏆 Year awards" in `/badges`, with for example "🥇 Top Chatter 2026". How everybody hears of it is open: one post in #achievements with all
  six awards, which pings nobody, or nothing at all.
- **The tests to come:** each rule of the table at its edge (23:59 and 00:00 Pacific, one below the least number); 14, 10, 10, 8 gives 1, 2, 2; the owner, bots, who left and who was
  forgotten; an error of Discord settles nothing, and a second run changes nothing; "of 116" stays; no role and no private message; `!forget` finds the file.
- **Who was forgotten** (`!forget`): not in it, and taken out of the file later too. A place that gets empty that way stays empty.
- **The owner:** left out, like for Member of the Month. Otherwise Kyle would be first in several of these, from testing the AI as well.
- **One member can win several.** Without the owner, the first places go to at least four different people.
- **Bots, webhooks and commands** never count. The engine does that already.
- **No roles at first.** The file keeps who won, so a role can be added at any time. To take one away is noticed.
- **They must not go through `announceUnlocks()`:** that would send a private message to each winner.
- **Our names:** none of the six is in `data/knowledge.json` or in the notes on the game (checked on 31 December 2026). "God" and "Expert" are Kyle's words.

### B. Achievements for 2027

One new track, `year-2027`, with the channels of Community and one new field, `year: 2027`. The engine then only counts an event whose day is in that year. Everything else is there
already: progress, rebuild, `/badges`, `!forget`. "Would have it" is how many of the 90 members of 2026, the owner included, would have reached it in 2026:

| Badge | Rule (2027 only, Pacific time) | Would have it |
|---|---|---|
| 🪪 Certified Addict 2027 | Active on 10 different days | 32 |
| 🪝 Hooked 2027 | Active on 50 different days | 13 |
| 🫶 Habit-Forming 2027 | 150 posts with a reaction | 7 |
| 🫠 Beyond Saving 2027 | Active on 150 different days | 6 |
| 🪄 One More Question 2027 | 10 questions to Arch AI | 5 |
| 😈 Enabler 2027 | 500 replies to others | 2 |
| 🛋️ Lives Here Now 2027 | Active on 250 different days | 1 |

The first six names were plain ("Class of 2027", "Steady in 2027" and so on). Kyle on January 1: "i like them but they are too boring and not on theme with the discord", then on the
second set: "set B but increase enabler to like 500 or something or maybe add a new top one for junkie or something". The bars and the top badge are his choice from the picker:
"These bars, Enabler at 500 (Recommended)" and "🛋️ Lives Here Now 2027".

- **The owner takes no part,** as for Member of the Month. His answer on this was about the awards and the picture. This plan had left it open for the badges.
- **No roles, no messages counted** (writing more is not the goal), and no thank-you points: only Community may have that count (`docs/ACHIEVEMENTS.md`).
- **The tests to come:** nothing of 2026 or 2028 counts, at the minute; each badge at its threshold and one below; the lifetime tracks count as before; a rebuild in the middle of January gives
  the same as counting live; after 2027 they are hidden for whoever has none; `validateTracks()` takes the new track.
- **No ties:** whoever gets there has it, also somebody who leaves and comes back.
- **It can start late.** After the release one `!achievements rebuild` counts from 1 January. The boot notice asks for it by itself.
- **After 2027** the badges stay with whoever has them. For everybody else they are hidden and do not count in "of 116" any more.
- Each unlock is posted and sent as a private message, as for every badge today. That is at most seven more in a year for each member.
- **The top awards come again** at the end of 2027 with the same code. Guild Expert and Cross Server God are awards of that kind, not badges with a threshold.

## 5. Privacy and fairness

| Number | Who sees it |
|---|---|
| Top 3 by messages, badges, guild days and #cross-server days | Everybody. `/leaderboard` and `/rank` show the same kind already |
| Top 3 by AI questions, and who got the most thanks | Everybody, only the number. Never a question. `/rank @member` shows both already, but a list of names is new, so the notice below comes first |
| All seven numbers of one member, and their place | Only that member, until they tap **Show everyone** themselves |
| #dab-corner | Nobody: no list, and its badges do not count here. A post there is one message among all others, as in `/rank` |
| Who somebody talks to most, at what hours, about what | Not worked out at all. Discord's rule 16, and nobody asked for it |

- **Opting out before it is public:** two days before the card, a short notice with one button, **Leave me out**. Kyle's answer for 2027: whoever taps it keeps the place and is shown without a name.
  They can take that back until the card is made. Their own card is still there for them. Without the notice, the first time they hear of it would be their name on a picture.
- **Opting out later:** the same button under the card. The award and the line in the post go. The picture is drawn again without them, which a bot can do with its own post.
- **Little activity:** a number below its floor is not on the card: 10 messages, 3 days, a streak of 3, 5 replies, 5 appreciated posts, 1 question, 3 badges. Of the 90 members 47 have three numbers or more.
  The others get a card with the picture, their name, "You were part of 2026" and the one or two numbers they have. **No zero, no place, no comparison, nothing like "only".**
  Somebody who wrote nothing in 2026 gets "Good to have you here. Your 2027 starts now."
- **Kept for how long:** the numbers of all members (`data/year-2026.json`) until 31 January 2027, then they are deleted and the button says so. The awards stay, like badges.
- **Before the release:** both files go into `PLACES` in `lib/forget-member.js` and into `.gitignore`, and the privacy page gets a line for each.
- **The name** of this feature is "Your 2026" or "Year in review". No other product's name, look or wording, here or in a post.

## 6. Slices

Each one starts with its failing tests and is one pull request. **A merge is a release,** so every one needs Kyle's yes.

| # | What | Tests that fail first | Needs from Kyle |
|---|---|---|---|
| 1 | **The year's numbers.** `lib/year-review.js`, pure: events in, numbers and places out. The replay uses `collectHistory()`. `data/year-2026.json`, `!year preview` for the owner in #debug-logs. Members see nothing | An event at 23:59 on 31 December Pacific counts, one at 00:00 does not. Ties. Owner, bots, gone, forgotten, opted out. An error of Discord settles nothing. A second run changes nothing. `!forget` finds both files | Who can win. Yes to the release |
| 2 | **The notice** with "Leave me out" | The press is saved before the answer, can be taken back, and somebody on the list is in no result | Yes to the exact text, and the channel |
| 3 | **The cards.** `lib/card-kit.js`, server and personal card | The rank card is dot for dot the same. Longest names, no avatar, no signs, 0 to 7 numbers, no number below its floor, nothing smaller than 36 | Yes to the pictures, one look on a phone |
| 4 | **The post,** with "My 2026", "Send me a copy" and `/year` | Only the one who taps gets their own numbers. No message without the second tap. 50007 gives words, not an error. A restart between two steps posts nothing twice | Yes to the exact post |
| 5 | **Awards for 2026** in `/badges` | The rules of section 4 A. "of 116" does not change. No private message goes out | Yes to names and categories |
| 6 | **2027 badges** | The year's borders, hidden afterwards, the other tracks count as before | Yes to the seven badges, then `!achievements rebuild` typed as Kyle |

**When, honestly:** the year ends at midnight Pacific on 31 December, so nothing with final numbers can be out before 1 January. That morning the Member of the Month (9 AM) and the
hero vote (10 AM) come by themselves, and the daily reset at 4 PM. Better not on that day.

- **Fits into the first days of January:** slices 1 to 4, if the answers and the picture are there. The two days between notice and card are the longest part. My estimate is 5 or 6 January for the card.
- **In the week after:** 5 and 6. Nobody loses anything by that, because 2027 is counted from 1 January either way.
- **If it gets late:** slice 1 first in any case. It saves the numbers before more messages are deleted.

The `!year` and `/year` commands also need their line in the help, or `test/help.test.js` fails.

## 7. Cost

| What | Free | Limit and first paid step | Estimate |
|---|---|---|---|
| Railway, Hobby plan | $5 of use is in the $5 a month we pay ([prices](https://docs.railway.com/pricing/plans), read on 31 December 2026: memory $10 per GB and month, CPU $20 per vCPU and month, traffic $0.05 per GB, volume $0.15 per GB and month) | Above $5 of use, the difference is paid. We are at $2.50 to $2.90 by our own estimate | **Less than $0.01 once,** for one replay and 200 cards (10 minutes of CPU, 30 MB of traffic). $0.00 a month after that |
| OpenAI | Nothing is free there, and this feature never calls it | | $0 |
| Discord | Everything used here | Rate limits, far away | $0 |
| The painting by GPT | I do not know what is left in that plan | | No service of the bot, and nothing waits for it |

## 8. Not checked

- The files on the Railway volume: what the live badge dates are, and how they differ from a replay.
- How many of the top members are still in the server.
- How Discord shows an upright picture, on a computer and on a phone.
- Drawing at the larger size on Railway.
- Whether a member without a staff role can press these buttons in the channel Kyle picks. In #community-votes they can.
