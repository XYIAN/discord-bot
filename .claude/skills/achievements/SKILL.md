---
name: achievements
description: Add, retune or extend XY Elder's community achievements (badges, tiers, tracks) — measure real traffic first, put the arithmetic beside every threshold, validate, release, rebuild. Use for any request to add achievements, change thresholds, theme a channel's badges, or create a track for a new demographic channel.
---

# Achievements change — the short ceremony

The full reference is `xyian-bot-project/docs/ACHIEVEMENTS.md`. Read it before
a track-level change; for a badge or threshold change this page is enough.

**The iron rule:** thresholds come from measured traffic, never from what
sounds impressive — an achievement nobody reaches is indistinguishable from a
broken feature (the 0/0/0/0 ladder ran for five months). And the ladder shape
is the 5-year target: entry rungs a minority holds today, mid rungs within a
year, top rungs that the TOP member needs years to reach.

1. **Measure.**
   ```bash
   node xyian-bot-project/scripts/achievements-report.js --json "$SCRATCH/state.json"
   ```
   For each candidate threshold, count current holders from the dump and
   estimate the top member's time-to-reach at their measured monthly pace.

2. **Config, with arithmetic.** Badge → `CATALOG` in
   `xyian-bot-project/lib/achievements.js` + the track's `achievements` list
   in `lib/achievement-tracks.js`. The comment beside every number says "N
   now" and the pace math. Keep the track's THEME in names and numbers only:
   community = Arch military, strategy = theorycrafting, rune-forge =
   blacksmith, guild-hall = hall and hearth, cross-server = medals/diplomacy, clips = cinema, dab-corner = 420 culture, arch-ai =
   wizardry, leadership = roundtable. Dab-corner hard lines: no tiers, no
   leaderboard, never `attachments`, stats only from {msgs, days, streak,
   bestStreak, appreciated, replies}, and no sales/quantity/consumption words
   in names or descriptions — the test pins all of this.

3. **Validate.** `npm test` from the repo root (validators + the dab
   constraint run against the real config). A new stat is a last resort —
   see the reference's rule 6 before adding one.

4. **Preview.** Re-run achievements-report.js; the holder counts for the new
   badges must match step 1's arithmetic.

5. **Release.** CHANGELOG entry at the top (minor bump — it's a feature; the
   changelog is the version source, package.json is not), commit subject
   starting `vX.Y.0:`, no trailers, then the `elder-release` skill: Kyle's
   yes, roles created, merge, and #debug-logs for the
   boot notice.

6. **Rebuild.** Owner runs `!achievements rebuild dry`, reads it, then
   `!achievements rebuild` (merges unlocks, never removes; `roleGrants`
   carries over). Run it right after the deploy. Until then a NEW TRACK
   starts everyone at zero, whatever they posted before (the deploy notice in
   #debug-logs says so on every boot), and new badges on an existing track are
   announced one by one as members post. Only a RAISED tier threshold needs
   `!achievements recalibrate`. Two commands remove something: that one (tiers,
   never badges) and `!removerecord` (the badges a wrong server record gave).

7. **Verify.** `!achievements` / `!rank` for a member with known stats;
   rebuild summary in #debug-logs. Roles are granted by NAME — a badge with a
   `role` needs an entry in `ACHIEVEMENT_ROLES` and the role created first
   (`scripts/create-achievement-roles.js --dry`, then without `--dry`).

A new TRACK additionally needs: channel ids in bot.js `buildTracks` call AND
in `scripts/achievements-report.js`'s CH map (it is a deliberate copy),
leaderboard/tiers decisions, and roles created before config references them.
