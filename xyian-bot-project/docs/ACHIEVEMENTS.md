# The achievements system — design, calibration, and how to grow it

The engine, the themed tracks, and the ceremony for adding more. This is the
reference the next change starts from; the quick procedure is the project
skill `.claude/skills/achievements/SKILL.md`, which points back here.

## The one-paragraph architecture

`lib/achievements.js` is a **pure reducer**: message / reaction / AI-question /
role-grant events go in, per-(track, member) stats come out, and every badge
and tier is a `stat >= threshold` predicate over those stats. `lib/achievement-tracks.js`
is **config**: which channels feed which track, which catalog badges each
track lists, and the tier ladders. bot.js feeds live events and persists state
through `lib/state-store.js` to `data/achievements.json` (Railway volume,
gitignored, missing = empty). The live hook and the replay build a message's
event in the same function (`messageEvent` in `lib/history.js`). `!achievements rebuild` replays all channel
history through the same reducer — so a threshold is **a number plus a
rebuild, never a reset**. Unlocks are merged on rebuild and never removed.
Only two commands take something back: `!achievements recalibrate` demotes TIERS
(never badges) whose threshold the owner raised, and `!removerecord` takes back
the badges a wrong server record gave (see "Server records").

## Design rules (each one was paid for)

1. **Thresholds come from measured traffic, never from what sounds
   impressive.** The original XP ladder (100/350/750/1500, strategy channels
   only) had 0/0/0/0 holders after five months — an achievement nobody
   reaches is indistinguishable from a broken feature. Every threshold in the
   config carries its arithmetic in a comment beside it: how many members
   hold it at calibration time, and how far the top member is from the next
   rung at measured pace.
2. **The 5-year ladder shape** (set 2026-11-03, Kyle's target): each spine —
   a stat within a track — should have (a) an entry rung a meaningful
   minority already holds, (b) mid rungs an active member reaches within the
   year, and (c) top rungs that the *top* member reaches only over years, so
   the average member has a next rung for roughly five years. When a rung
   saturates, add above it; never delete below (unlocks are permanent).
3. **Stats measure showing up, peer approval and conversation — never
   consumption.** `attachments` is opt-in per track and exists only for
   #clips-and-highlights, where posting clips is the point. #dab-corner can
   never record it; `test/achievements.test.js` pins that mechanically.
4. **Themes live in names and numbers, not in metrics.** Each track has a
   voice (below). Dab Corner is the sharpest case: the badges are 420-themed
   because that is the channel's culture (Kyle, 2026-11-03), but the measured
   stats are presence, approval and conversation, and the test forbids
   sales/quantity/consumption words in names and descriptions — that is the
   line that gets servers actioned (see
   `brainstorms/dab-corner-gamification.md`).
5. **Badges without roles are free; roles are ops.** A new badge is a config
   entry. A badge that grants a Discord role needs the role to exist in the
   guild first and is resolved by NAME, so renaming a role is a breaking
   change. Add it to `ACHIEVEMENT_ROLES` in `lib/achievement-tracks.js` (a
   test fails if a track grants a role that is not there), then run
   `scripts/create-achievement-roles.js --dry` and without `--dry` BEFORE the
   deploy. The script also puts new roles above ArchAddict: Discord creates
   them at the very bottom, where their color never shows.
6. **New stats are a last resort.** A badge on an existing stat replays from
   history for free. A new stat either replays (channel-derived) or counts
   only from launch (like `roleGrants`, `recordsHeld` and the three of the quiz, listed in
   `UNREPLAYABLE_STATS`, which a rebuild carries over instead of zeroing). Prefer composing existing
   stats; if a new stat is unavoidable, decide its replayability explicitly
   and add it to `STATS`, `STAT_LABELS`, `emptyUser`, the reducer, and the
   opt-in list if it could read as consumption anywhere. Member records
   written before the release do not have the field, so add with `|| 0`. A
   replayable stat is wrong until someone runs the rebuild: the deploy notice
   names it on every boot until then (`waitingForRebuild`), and anything that
   shows a total checks `isReplayed` and says so. `thanked` (v3.41.0) is the
   worked example.

## The tracks and their themes

| Track | Theme / voice | Spines (badges) | Tiers |
|---|---|---|---|
| community | Arch military | msgs (intro only), days, streaks, appreciated, replies, thanked (Battle Buddy 1 → **Arch Mentor 5** → Hero of the Arch 100) | Tactician 100 → Veteran 300 → Warlord 5,000 → Legend 20,000 msgs |
| strategy | theorycrafting lab | msgs (Strategist → **Build Theorist 50** → Unified Theory 2,500), days (Study Group → Tenured 365), replies (Lab Partner 10 → Nobel Material 1,000) | — |
| rune-forge | blacksmith | msgs (**Runesmith 25** → Runelord 1,500), days (Forge Apprentice 7 → Everburning Forge 365), appreciated (Fine Craft, Masterwork) | — |
| guild-hall | the hall and its hearth | days (Seat by the Fire 7 → **Hearthguard 30** → Hall Eternal 1,000), replies (War Council 50 → Voice of the Hall 1,000), appreciated (Hall Favorite 25 → Saga of the Hall 500) | — |
| cross-server | medals + diplomacy | msgs (Chatterbox Bronze → Platinum), days (**Ambassador 30** → World Traveler), appreciated (Well Received → Legend Abroad) | — |
| clips | cinema | attachments (Showboat → **Double Feature 5** → Hall of Fame), appreciated (Audience Favorite, Standing Ovation) | — |
| dab-corner | 420 culture | msgs (42 → 210 → 420), days (3 → 7 → 30 → 42 → 120), streak (Blunt Rotation 4), appreciated, replies | — (deliberately no ladder) |
| arch-ai | wizardry | aiQuestions (Arch Adept 1 → Oracle's Equal 250) | — |
| leadership | the roundtable | roleGrants (Door Opener 1 → Realm Builder 250) | — |
| records | the record book | recordsHeld (Record Holder 1 → Triple Crown 3 → One for the Books 5) | — |
| year-2027 | the year 2027, for fun | days (Certified Addict 10 → Lives Here Now 250), appreciated (150), aiQuestions (10), replies (500) | — |
| quiz | the quiz show | quizRounds (Quiz Regular 5), quizPerfect (Flawless 1), quizWins (Quiz Champion 3) | — |

**Bold** rungs also grant a Discord role: Arch Mentor, Build Theorist, Runesmith,
Hearthguard, Ambassador, and Clip Director (for Double Feature). Arch Adept
and Dab Corner Regular are the two older ones. A post in #rune-and-gear-builds
counts for Rune Forge, Strategy and Community at once. Guild Hall counts both
guilds' channels together and has no leaderboard, so it never ranks one guild
against the other.

Separate but adjacent: **Arch Scholar / Arch Sage** are the *contribution*
ladder (approved suggestions, `lib/contributions.js`) — a different system,
shown side by side in `!rank`. Never name an achievement so it could be
confused with those roles, and note the in-game "Gear Achievements"
(Halloween update) are Archero 2's own feature, unrelated to this system.

## Thank-you points

Say thanks to a member and they get a point (Kyle's design, 2026-12-22). Who is
thanked: `lib/thanks.js`. The cap, the count and the badges: `applyThanks` in
`lib/achievements.js`. The message: `announceThanks` in bot.js.

- **It has to be aimed at someone:** a reply to a member, or a message that
  @mentions exactly one. In a reply, the person replied to gets the point even if
  somebody else is mentioned. A name typed as plain text ("Thanks Ben!") is not a
  mention. A loose "thanks" credits nobody, and that is most of them: 212 of the
  350 in the server's history.
- **What counts as thanks:** thanks, thank you, thank u, thankyou, thx, ty, tysm,
  tyvm, cheers, appreciate it, appreciate you. Whole words, any case. "No thanks"
  and "no thank you" do not count; neither does a quote, a link or the name of a
  custom emoji. Nor does asking: "I'd appreciate it", "would really appreciate it",
  "appreciate it if you could".
- **One point per thanker and helper per day,** on the Pacific day the badges use.
  A second thanks that day is silent. The pairs are saved with the achievements
  (`thanksToday`, two days at most), so a redeploy does not reopen the day.
- **Not for yourself, not for a bot,** and a message that starts with `!` never counts.
- **Community track only.** `thanked` is opt-in and no other track may list it. A
  tally of thanks on the #dab-corner track would read as a seller's rating. A
  thank-you posted in #dab-corner counts for Community, like any other post there.
- **Quiet in #dab-corner, for the same reason.** The point counts and any role, DM
  and #achievements post still happen, but the bot posts nothing about it in the
  channel or its threads, and the #achievements post does not say where it was.
  Commands run there (`!rank`, `!achievements`, `!spotlight`, the rebuild summary)
  leave out the total, the thank-you badges and their progress. The switch is
  `quietThanks: true` on the track in `lib/achievement-tracks.js`; a new command
  that prints badges or stats has to pass `hiddenStats(channel)` as `hide`.
- **One message in the channel, and it pings nobody:** "Name got a thank-you point!
  7 so far.", with the badge on a second line when there is one. The badge also gets
  its #achievements post and DM, as every badge does.
- **In #arch-ai the bot stays out of it:** a thank-you that replies to or @mentions
  another member gets no AI answer and no access notice, even with a question in
  it, because the question is for that member too. The rebuild does not count it as
  an AI question either. "Thanks Ben!" in plain text is answered like any message.
- **A rebuild reads what is in Discord now,** so it can differ from live counting: a
  deleted thank-you is gone, an edited one counts as it reads now, and when the
  message replied to was deleted, the point survives only if the reply had its ping
  on. Text chat inside voice channels counts live but is not read back (nobody had
  used it by December 2026).
- **What members do while a rebuild runs is not lost.** It takes minutes, so bot.js
  keeps those events and adds the ones the walk missed (`withLive`).
- **Until the first rebuild** the total is left out of the message, because "1 so
  far" would be wrong for someone with twenty. `!rank` and `!achievements` show it
  with a note that older ones are still being added.

## Server records

A member posts a feat with a screenshot, an official approves it, and it stands
until somebody beats it (Kyle, 2026-12-22, after #world-records on the official
server). The types, the rules and every text: `lib/server-records.js`. What each
command does: `lib/server-records-desk.js`. The ledger: `data/server-records.json`
(Railway volume, gitignored, missing = empty).

| Who | Command |
|---|---|
| Everyone | `!record <type> <result>` with an image attached, `!record` for the types, `!records`, `!records <type>` for past holders |
| Moderator and up | `!records pending`, `!approve R5`, `!reject R5 <reason>` |
| XYIAN OFFICIAL, ProjectXY Official, Admin | `!removerecord R5 [reason]` |

- **`R5` is a record, `5` is a suggestion.** `!approve` and `!reject` serve both
  queues, so the R is required.
- **Officials are asked in #leadership-roundtable,** like for a new suggestion
  (`sendToOfficials` in bot.js). If the bot cannot post there it uses #debug-logs. A
  removed record is only logged, in #debug-logs.
- **What does not beat the record never reaches an official.** A tie does not count.
  What counts is the record at the moment of the approval, so with two waiting for
  the same type, check the older one first (the review post names it).
- **One waiting submission per member and type.** A new one replaces it, which is
  also how a typo is fixed. Ten submissions per member in 24 hours.
- **Nobody approves their own record,** whatever their role.
- **The ledger is the only truth.** The current record is the best approved entry,
  worked out each time. Removing a wrong one brings the one before it back, and
  every entry stays in the file with its status.
- **Only the message link is stored.** Discord's image addresses expire. The link is
  the proof, so a record sent in a channel or private thread that @everyone cannot
  open is refused, and the reply names a public channel.
- **`!records pending` does not answer with the queue in #general,** because `!approve`
  and `!reject` do not work there.
- **Adding a type** is one entry in `RECORD_TYPES`. Never rename an `id`. When the
  game moves on, add a new milestone (`campaign220`) next to the old one.

**Why a rebuild keeps the badge.** `!achievements rebuild` replays messages, and an
approval is not a message. So the badge is not counted up at all: `recordsHeld` is
SET from the ledger (`syncRecordsHeld` in `lib/achievements.js`) after each approval
and removal, and at every boot. A rebuild carries the number over like `roleGrants`,
and if the badge store is ever lost, the next boot works the badges out again.
Setting the same number twice changes nothing, so a restart between the two saves
cannot double or lose one.

**It counts different types, not approvals.** Otherwise floor 4,001, then 4,002, then
4,003 would be three. Holding a record once is enough: being beaten takes nothing
away. Only `!removerecord` does: a record that was wrong was never held,
so the badges it gave go with it.

## Quiz

The weekly quiz (`lib/quiz.js`, `lib/quiz-desk.js`) keeps three counts per member in its own
file, `data/quiz.json`: quizzes **finished** (all 5 answered), with **every answer right**, and
**won** (first place, shared or alone, with at least one right answer and at least 5 players;
`minPlayersForWin` in `lib/quiz-config.js`). The winner of a smaller round is still named, and the
result says that such a win does not count for the badge. Tests count for nothing.

- **Set, not added,** like the server records: `syncQuiz` in `lib/achievements.js` copies the
  counts from that file after every quiz and at every boot. So a rebuild keeps them, a restart
  between the two saves neither doubles nor loses one, and no release needs a rebuild for it.
- **Two files, and one can replace the other.** When `data/quiz.json` is gone or broken, the counts
  come back from the achievements file, with a ❌ line in #debug-logs. The old results do not. Both
  files are on the same volume, and the weekly backup has neither.
- **Announced once, for certain.** New badges wait in `data/quiz.json` (`news`) until the post in
  #achievements and the private message are out. After an error the bot looks whether they are there
  already before it sends them again.
- **Hidden until there is a quiz.** `hiddenStats()` in bot.js leaves the three badges out of
  `!achievements` and `!rank` until the quiz is on for the first time. Nobody should see badges
  that cannot be earned.
- **Nobody who was forgotten** (`!forget`). Their counts go from both files, because every start sets
  one from the other. If they play again they are in the result, but get no counts and no badges.
- **Three badges, one for each count, and no roles.** There is no traffic to measure yet, so
  every higher rung would be a guess (rule 1), and a role is hard to take back.
  - *Quiz Regular*, 5 finished: five weeks at the earliest, half a year for somebody who plays
    every fifth week.
  - *Flawless*, one with every answer right: pure guessing gets there once in 1,024 tries.
  - *Quiz Champion*, 3 wins: three weeks at the earliest. Without the 5 players, one member who
    plays alone would win every week.
  - Nothing for a first quiz. Everybody who plays would get it at the same moment, each with a
    post in #achievements and a private message.

**To measure after the first 4 rounds,** before any new rung or role. The line in #debug-logs
at each closing has how many played; how many had 5 of 5 (more than a third means that the
questions are too easy, and Flawless is worth nothing); how many share first place (if it is
most of them, wins say little); and, from 3 players on, how many had each question right (an easy one that most
miss, or a hard one that all know, has the wrong level). How many come back is not in it: compare
the names in the results.

## Member of the Month

One role, one holder, moved on the first of each month at 9 AM Pacific to the
member with the most appreciated posts of the month before. Rules in
`lib/monthly-award.js`, history walk in `lib/history.js`, Discord half in
bot.js (`runMonthlyAward`), state in `data/monthly-award.json`.

- **It replays the month instead of counting live**, so a deploy, an outage
  or a rebuild cannot change the result, and it covers the month it shipped in.
- **Not eligible:** the server owner, anyone who has left, and the winners of
  the previous two months. Without that rest one member would have won four
  months running (July to October 2026).
- **Fewer than 10 appreciated posts, no award,** and the role is vacant for
  that month. Winners in the July to November replay had 20 to 45.
- **Reacting to your own posts does not help.** History shows how many people
  reacted, not who, so the leader's posts are looked up before they win.
- **Settled in one go or not at all** (`settleMonth`). If the role cannot be
  granted, taken off the last holder, or saved, nothing is announced, the first
  failure is posted to #debug-logs, and it is retried every hour.
- **Only the first seven days of a month can award the last one.** After an
  outage it catches up; a first deploy on the 23rd announces nothing.
- `!motm` shows past winners. `!motm preview` (owner) sends the month so far to
  #debug-logs. It is not public, because live standings invite farming.

## Year awards

Six awards for 2026 (`lib/year-awards.js` rules and words, `lib/year-awards-desk.js` the command and the post). They are places, not thresholds, so they are not in `CATALOG`:
nobody sees a badge that can no longer be earned, and the number of badges stays what it is.

| Award | Who gets it (only 2026, Pacific time) | Least |
|---|---|---|
| Top Chatter 2026 | Most messages, one a minute at most | 100 |
| Badge Collector 2026 | Most badges earned in 2026, without ranks and without #dab-corner | 10 |
| Most Curious 2026 | Most questions to Arch AI | 5 |
| 2026 Guild Expert | Most active days in the channels of both guilds | 30 |
| Cross Server God 2026 | Most active days in #cross-server | 30 |
| Helping Hand 2026 | Most thank-you points | 5 |

- **Places 1 to 3,** as 🥇🥈🥉. The same number shares the place and the next one is left out: 14, 10, 10, 8 gives 1, 2, 2. No draw.
- **Out:** the owner, as for Member of the Month, who has left the server, and who was forgotten. The next one moves up.
- **No role, no private message, no ping.** Names are plain text. They never go through `announceUnlocks()`, which writes to everybody it names.
- **How it is run,** by the owner in #debug-logs: `!yearawards` counts from the history (some minutes) and shows the post exactly as it will be. `!yearawards post` posts it in
  #achievements, once. From then on `/badges` has a line "Year awards" for the winners. If somebody left in between, it has to be counted again.
- **Kept** in `data/year-awards.json`: ids, places and numbers. `!forget` takes a member out. The post itself stays and has to be edited by hand.

## The badges of 2027

One track, `year-2027`, in the channels of Community. Its field `year: 2027` makes the engine count only what happened in that year, Pacific time.

| Badge | Rule (2027 only) | Would have had it in 2026, without the owner |
|---|---|---|
| 🪪 Certified Addict 2027 | 10 active days | 31 |
| 🪝 Hooked 2027 | 50 active days | 12 |
| 🫶 Habit-Forming 2027 | 150 posts with a reaction | 6 |
| 🫠 Beyond Saving 2027 | 150 active days | 5 |
| 🪄 One More Question 2027 | 10 questions to Arch AI | 4 |
| 😈 Enabler 2027 | 500 replies to others | 1 |
| 🛋️ Lives Here Now 2027 | 250 active days | 0 |

- **What decides the year** is the Pacific day of the message. For a reaction it is the day of the post it is on, not the day of the reaction: history only knows the post,
  so live counting and a rebuild give the same. In 2028 a reaction on a post of 2027 can still count.
- **The owner is out,** as for Member of the Month. `without` in the track config lists who takes no part: the bot fills it from `OWNER_ID`. He has no record in this track, does not see it
  in `/badges`, and it is not in his total. His other badges go on as before.
- **No roles, no leaderboard, no thank-you points,** and messages are not counted: writing more is not the goal.
- **When the year is over** nobody is shown a badge that cannot be earned any more. Who has some keeps them, and only those count in "of 123". For everybody else the track is gone from
  `/badges` and `/rank`.
- **After the release** one `!achievements rebuild` counts from January 1. The boot notice asks for it. What was earned by then is added without a post; every later one is posted in
  #achievements and sent as a private message, like all badges.
- **The next year** is a new track with its own `year` and its own badges. This one stays in the config, or who has its badges would not see them any more.

## Calibration: how the 2026-11-03 numbers were derived

```bash
node xyian-bot-project/scripts/achievements-report.js --json /tmp/state.json
```

replays full history (GET-only, bot token) through the live reducer and
prints per-badge holder counts plus leaderboards. The 2026-11-03 run:
19,866 messages over ~14 months, 97 community members. Reference paces —
re-measure, don't reuse: top member ≈ 140 msgs/month, 18.5 active
days/month, 26 appreciated/month, 36 replies/month; #cross-server top ≈ 73
msgs/month; clips top ≈ 2 attachments/month; #arch-ai top ≈ 2.4
questions/month; #dab-corner (young) 60 messages / 7 members total.

From the dumped state, holder counts at any candidate threshold are one
liner territory:

```bash
node -e "const s=require('/tmp/state.json');
console.log(Object.values(s.tracks.community.users).filter(u=>(u.days||0)>=90).length)"
```

## The ceremony for any achievements change

1. **Measure** — run `achievements-report.js` (above); for a new threshold,
   compute current holders and the top member's time-to-reach at measured
   pace.
2. **Config** — add the badge to `CATALOG` in `lib/achievements.js` (id,
   name, emoji, stat, threshold, description) with the arithmetic in a
   comment, and list its id in the track's `achievements` array in
   `lib/achievement-tracks.js`. Track-specific overrides (`name`, `threshold`,
   `role`) go in the track entry, as dab-corner does.
   A new community RANK also needs a look for its card: an entry in `RANKS` of
   `lib/rank-card.js` and one in `scripts/make-rank-card-art.js`, then its pictures
   ([scripts/README.md](../scripts/README.md)). `rank-card.test.js` fails without them.
3. **Validate** — `npm test` from the repo root. `validateTracks` +
   `validatePerks` run against the real config; the dab-corner constraint
   test runs against the real dab track.
4. **Preview** — re-run `achievements-report.js`: the report now shows who
   would hold the new badges. Sanity-check the counts against step 1.
5. **Release** — CHANGELOG entry (minor version: it's a feature), commit
   (subject starts with the version, no trailers), pull request, merge after
   Kyle's yes ([RELEASE-GUIDE.md](RELEASE-GUIDE.md)).
6. **Rebuild** — after the deploy boot notice, the owner runs
   `!achievements rebuild dry`, reads the summary, then `!achievements
   rebuild`. Newly-reachable badges unlock silently (no per-member spam);
   stats are recomputed; `roleGrants` carries over. A raised TIER threshold
   additionally needs `!achievements recalibrate` — read its plan first;
   that is the only thing that ever takes an unlock away.
7. **Verify** — `!achievements` and `!rank` as a member with known stats;
   check #debug-logs for the rebuild summary.

A new TRACK is the same ceremony plus: channel ids wired in bot.js's
`buildTracks` call and mirrored in `scripts/achievements-report.js` (its CH
map is a copy, and a test compares the two), a decision about
leaderboard and tiers, and new roles created before the config references
them.

## Current calibration snapshot (2026-12-22, for drift checks)

116 badges across 11 tracks, catalog of 112, from 107 community members (since January 1, 2027: 123 across 12, catalog of 119, with the badges of 2027). The three
Server Records badges and the three of the quiz open with no holders.
Holders of the role rungs, all still in the server: Hearthguard 12, Ambassador
11, Build Theorist 10, Runesmith 7, Clip Director 5; 18 members hold at least
one. Helper ladder: Lab Partner 13, Build Doctor 4, Lead Researcher 1.
Thank-you points: Battle Buddy 30, Arch Mentor 10, Field Guide 4, Quartermaster 1.

Where the last 90 days of chat happened: guild channels 37%, #cross-server
23%, #rune-and-gear-builds 15%, #arch-ai 1.4%. That is why the new roles are
where they are.

Close to a first holder, so due a rung above soon: Resident Scholar (100
strategy days; top member at 88), Year-Rounder (365 days). Still empty and
worth watching: most of #dab-corner (70 messages in four months).

**Arch Scholar is not an AI-usage role.** It needs five APPROVED suggestions.
Four members hold it. If it looks stuck, look at the `!suggestions` queue and
at who lacks AI access (`!suggest` needs it), not at #arch-ai traffic.

### The 2026-11-03 snapshot, for comparison

74 badges across 7 tracks, catalog of 70. Entry rungs with holders today:
Resident 90d → 10, Applauded 25 → 14, Social Glue 50 → 13, Lab Assistant 25
→ 15, Ambassador 30d → 10, Well Received 25 → 8, Double Feature 5 → 5,
Curious Mind 10 → 4, Fortnight Flame 14 → 9. Top rungs with zero holders by
design: Perennial 730d, Unbroken 120-streak, Living Legend 1000, Grand
Orator 1000, Archmind 500, World Traveler 365d, Legend Abroad 365,
Hall of Fame 100, Four-Twenty Club 420, Oracle's Equal 250, Realm Builder
250. If a top rung gains its first holder, that is the signal to design the
next rung above it — by this ceremony.
