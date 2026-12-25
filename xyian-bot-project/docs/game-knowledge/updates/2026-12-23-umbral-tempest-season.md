# Umbral Tempest: dates that were over, 23 December 2026

*No new source, except for the length of a season (added the same evening, below). The bot's own entries, read again on 23 December 2026
against the sources already in this repo. Fragment:
`data/knowledge-fragments/2026-12-23-umbral-tempest-season.json`.*

## What was wrong

Several entries still said that a new Umbral Tempest season "begins 16 November 2026", and told
Season 4 in the present tense. The model repeats the most direct sentence it finds, so members
could hear that something was coming that had already come.

## What the sources say

| Fact | Source |
|---|---|
| Season 4 began on 31 August 2026 | Official patch notes, 28 August 2026 (`update-2026-08-28-official.json`) |
| A new season with the Plant class begins on 16 November (UTC) | Halloween update notice, captured 3 November 2026 ([transcript](2026-11-03-halloween-update.md)) |
| Airship Trade opens on 19 October (UTC) | Notice captured 15 October 2026 ([transcript](2026-10-15-airship-trade.md)) |
| ~~Airship Trade is open~~ **Wrong, corrected on 24 December:** it is switched off at the moment. See "Airship Trade" in [the record of 24 December](2026-12-24-official-posts.md#airship-trade) | The notice of 3 November adds a feature to its Guild Airships, and XYIAN names airship rewards on 22 December ([event guides](2026-12-22-event-guides.md)). Neither says that the mode was still open |
| Dragon Gate Koi came with an event that ended on 2 October 2026 | Version 1.1.9 notice, captured 17 September 2026 ([transcript](2026-09-17-version-1.1.9.md)) |

"Began on 16 November" is the announced date, now in the past. No later source describes the season.

## Added the same evening: a season lasts 4 weeks

*Fragment: `data/knowledge-fragments/2026-12-23-umbral-tempest-season-length.json`.*

The guild owner asked in #archero-2 of the official Archero 2 Discord, 23 December 2026:
"Quick check: an Umbral Tempest season runs 4 weeks, right?" Two players gave it a thumbs up, one of
them with that server's Archero 2 Helper role. It fits our own #umbral-tempest channel, where
members wrote about last minute ranking runs on 13 December and nothing since. The guild owner accepted
it. No official notice prints the length, so the bot names the players as its source.

From 16 November, 4 weeks end on 14 December. The bot says "around".

## Not documented

- When the next season begins.
- The number of the season of 16 November, and the day Season 4 ended.
- The skills of the Plant class, and whether the Season 4 Class Abilities stayed.

A screenshot of the Umbral Tempest screen with its season timer would answer the first one.

## Repaired

- `umbral_tempest`: `overview`, `season_4_status`, `new_season_november_2026`, `plant_class`,
  `classes`, `coverage_caveat`, `season_4_class_abilities`, `season_4_monster_mechanic`,
  `season_4_launch_missions`, `doomsday_clash`, `season_talent_system`.
- The two custom facts about the Halloween update, and `game_modes.arena.all_star_cup_plant_build_season`.
- Airship Trade "opens" is now "opened": `game_modes.airship_trade.overview`, `game_modes.overview`,
  `game_modes.events_tab`, `main_screen.hub_entry_points`.
- `mystlings.dragon_gate_koi`: it "arrived" with its event.

## Left alone

- **Rumble Squad, "launches 21 December 2026"** (`rumble_modes`, `rumble_squad`, `rumble_ladder_mechanics`,
  `rumble_map`, `rumble_skills`, a half sentence in `season_6_december_2026` and two custom facts).
  The only source is from before that day. `lib/event-calendar.js` tells the model that it has
  started, until 18 January 2027. After that these entries need the same repair.
- **The anniversary activities of 19 December.** They are running, and the calendar says so.
- **`lib/event-calendar.js` has no Umbral Tempest entry, and gets none.** With no known end, an
  entry is told for four weeks after its start, and that ended on 14 December.
- **Version 1.1.9 "once the version releases"** (Arena, Dragoon Set). That quotes the notice and names no
  date; a custom fact says that the version is out.
