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
gitignored, missing = empty). `!achievements rebuild` replays all channel
history through the same reducer — so a threshold is **a number plus a
rebuild, never a reset**. Unlocks are merged on rebuild and never removed;
the one exception is `!achievements recalibrate`, which demotes TIERS (never
badges) whose threshold the owner raised.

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
   only from launch (like `roleGrants`, listed in `UNREPLAYABLE_STATS`, which
   a rebuild carries over instead of zeroing). Prefer composing existing
   stats; if a new stat is unavoidable, decide its replayability explicitly
   and add it to `STATS`, `STAT_LABELS`, the reducer, and the opt-in list if
   it could read as consumption anywhere.

## The tracks and their themes

| Track | Theme / voice | Spines (badges) | Tiers |
|---|---|---|---|
| community | Arch military | msgs (intro only), days, streaks, appreciated, replies | Tactician 100 → Veteran 300 → Warlord 5,000 → Legend 20,000 msgs |
| strategy | theorycrafting lab | msgs (Strategist → **Build Theorist 50** → Unified Theory 2,500), days (Study Group → Tenured 365), replies (Lab Partner 10 → Nobel Material 1,000) | — |
| rune-forge | blacksmith | msgs (**Runesmith 25** → Runelord 1,500), days (Forge Apprentice 7 → Everburning Forge 365), appreciated (Fine Craft, Masterwork) | — |
| guild-hall | the hall and its hearth | days (Seat by the Fire 7 → **Hearthguard 30** → Hall Eternal 1,000), replies (War Council 50 → Voice of the Hall 1,000), appreciated (Hall Favorite 25 → Saga of the Hall 500) | — |
| cross-server | medals + diplomacy | msgs (Chatterbox Bronze → Platinum), days (**Ambassador 30** → World Traveler), appreciated (Well Received → Legend Abroad) | — |
| clips | cinema | attachments (Showboat → **Double Feature 5** → Hall of Fame), appreciated (Audience Favorite, Standing Ovation) | — |
| dab-corner | 420 culture | msgs (42 → 210 → 420), days (3 → 7 → 30 → 42 → 120), streak (Blunt Rotation 4), appreciated, replies | — (deliberately no ladder) |
| arch-ai | wizardry | aiQuestions (Arch Adept 1 → Oracle's Equal 250) | — |
| leadership | the roundtable | roleGrants (Door Opener 1 → Realm Builder 250) | — |

**Bold** rungs also grant a Discord role: Build Theorist, Runesmith,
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

104 badges across 9 tracks, catalog of 100, from 107 community members.
Holders of the role rungs, all still in the server: Hearthguard 12, Ambassador
11, Build Theorist 10, Runesmith 7, Clip Director 5; 18 members hold at least
one. Helper ladder: Lab Partner 13, Build Doctor 4, Lead Researcher 1.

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
