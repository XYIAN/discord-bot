# Archero 2 — community knowledge source

General game knowledge, applicable to any player. The "bot's brain" — used to reason about how the game works.

_Contributed 2026-08-04 by stacey-fails. Describes an earlier game update — a point-in-time snapshot, not current truth. The bot reads `data/knowledge.json`, not these files; these are the human-readable source._

## Index

- [main_page.md](main_page.md) — Home screen layout and feature map
- [currencies.md](currencies.md) — All currencies and resources
- [privilege_cards.md](privilege_cards.md) — Privilege Card subscriptions
- [daily_rewards.md](daily_rewards.md) — Great Value daily pack system
- [battle_pass.md](battle_pass.md) — Battle Pass seasons and tracks
- [hunt.md](hunt.md) — Hunt idle/AFK reward system + drop rates
- [reach_rewards.md](reach_rewards.md) — Clear Reward / Star Challenge / Hard Mode milestone rewards
- [shop.md](shop.md) — All 5 Shop tabs (Daily / Gear Chest / Wish / Limited Offer / Top Up) with chest drop rates
- [gear.md](gear.md) — Gear sub-tab: 6 slots, 8 loadouts, base/S-Ranked sets, 14-tier rarity ladder, weapon skins
- [characters.md](characters.md) — Heroes: 8-star ladder, [All] global buffs, Resonance, signature kits, Sacred Hall
- [runes.md](runes.md) — Rune system: 13 equip slots, 4 categories, fusion/upgrade, Rune Ruins/Promised Ruins sources, full Enchantment system
- [camp_mystlings.md](camp_mystlings.md) — Camp town, Pact Sanctum, Hatchery, Magic Plant Defense, Mystling collection track
- [guild.md](guild.md) — Guild Hall, Monster Invasion, Guild Expedition, Guild Store, Guild Merchant, Guild Aid
- [events.md](events.md) — Arena (4 modes) + Challenge + Dungeon sub-tabs
- [more_shops.md](more_shops.md) — Event Shop (Island Store / Darksurge Vault) and Skin Exchange Shop (Hero Skin / Reforger)

## Update notices

Verbatim transcripts of in-game Update Log notices, folded into the knowledge
base through a fragment under `data/knowledge-fragments/`:

- [updates/2026-12-30-dice-before-2-january.md](updates/2026-12-30-dice-before-2-january.md) — no new notice: one piece of advice from our guild channel (do not roll your dice before 2 January 2027) → `update-2026-12-30-dice-before-2-january.json`
- [updates/2026-12-26-treasure-rush-pages-gilgamesh.md](updates/2026-12-26-treasure-rush-pages-gilgamesh.md) — no new notice: two pieces of advice from our own channels (the 2nd and 3rd page of Treasure Rush, Gilgamesh from 5 stars on)
- [updates/2026-12-30-tablet-of-destiny.md](updates/2026-12-30-tablet-of-destiny.md) — no new notice: the Tablet of Destiny Artifact's own screen from a screen recording (base stats at zero stars, its effect, and the bonus at each of 16 star levels, 2.5% to 20%)
- [updates/2026-12-30-hello-2027-notice.md](updates/2026-12-30-hello-2027-notice.md) — the in-game Notice "Hello 2027! All-new mode [Zone …" under the Version 1.2.0 banner, fifteen screenshots (chapters 231-240 / Hard 216-225 and the [Resist] affix; Zone Showdown from 4 January 2027; Unforge; Hero Insignia title; level caps, Gear to Lv. 250; Guild Style; 2nd Anniversary Week 3, 2 to 9 January; Guild Airship and Personal Trade reopen on 4 January; events on 9, 16, 23 and 30 January; gameplay optimizations and six bug fixes) → `update-2026-12-30-hello-2027-notice.json`
- [updates/2026-12-24-official-posts.md](updates/2026-12-24-official-posts.md) — no new notice: every post of the official #game-updates channel since August 2025, compared with the bot (Treasure Rush's Priority Draw, the rules of Airship Trade and Guild Raid, star costs of Legendary heroes, All-Star Cup every 14 days, Mega All-Star Cup, Football Rumble, gear set swap, skins by hero, Point Shop), that Airship Trade is switched off at the moment, and what the developers promised for it → `update-2026-12-24-official-posts.json`
- [updates/2026-12-24-community-answers.md](updates/2026-12-24-community-answers.md) — no new notice: 20 answers to questions the bot could not answer or got wrong, 18 from members and two from our own notes of August 2026 (Shackled Jungle, Enkidu, Swapping Orbs and gear set swaps, Dragoon Godforge order, Life Surge, Hero Arena, skins, last season's Umbral Tempest; opinion, approved by XYIAN) → `update-2026-12-24-community-answers.json`
- [updates/2026-12-23-umbral-tempest-season.md](updates/2026-12-23-umbral-tempest-season.md) — no new notice: entries that told past dates as still ahead (Umbral Tempest season of 16 November 2026, Airship Trade, Dragon Gate Koi), and what is not documented about the season → `2026-12-23-umbral-tempest-season.json`
  Also the length of a season, 4 weeks, confirmed by players in the official Discord.
- [updates/2026-12-23-gilgamesh-skins.md](updates/2026-12-23-gilgamesh-skins.md) — Gilgamesh's two skins, Royal Soiree and King of Uruk → `update-2026-12-23-gilgamesh-skins.json`
- [updates/2026-12-22-community-advice.md](updates/2026-12-22-community-advice.md) — community build advice for December 2026 (gear sets, heroes, runes, skins; opinion, approved by XYIAN), gem caps per event asked in the official Discord, and the official Island Treasure Hunt reward tiers from 2 January 2027 → `update-2026-12-22-community-advice.json`
- [updates/2026-12-07-version-1.2.0.md](updates/2026-12-07-version-1.2.0.md) — Version 1.2.0, the 2nd Anniversary Celebration notice (event 12 Dec 2026–8 Jan 2027 UTC; Gilgamesh and Enkidu, Starhorn Calf, Anniversary Artifacts, Rumble Squad, Guild Expedition Season 6, Sky Tower to 4500 floors, chapters 221-230 / 206-215, balance and bug fixes), with Habby's December 2026 balance sheet (Demon King Atreus, Sword Strike runes) and the Gilgamesh, Enkidu and Starhorn Calf screens → `update-2026-12-07-version-1-2-0.json`, with answer-check wording repairs in `update-2026-12-07-version-1-2-0-fix1.json`
- [updates/2026-11-03-halloween-update.md](updates/2026-11-03-halloween-update.md) — the Halloween update notice, no version printed (Pumpkin Rhapsody 31 Oct–13 Nov with Hero Arena, Ghost Trial and Pumpkin Pinball; Umbral Tempest Plant-class season from 16 Nov; chapters 211-220 / Hard 196-205; Gear Achievements, Godforged 2-Star, Charm 45000; Peak Arena brackets, Guild Raid practice mode, Swapping Orbs in shops; Claim All chests, Mystling auto-cast, Sky Tower HP-affix nerf, Airship Behavior Preset) → `update-2026-11-03-halloween-update.json`
- [updates/2026-10-15-airship-trade.md](updates/2026-10-15-airship-trade.md) — the Airship Trade notice (new mode opening 19 October 2026: Guild Trade, Personal Trade, Trade Raids, Escort & Wanted, Trade World) plus five Gameplay Improvements → `update-2026-10-15-airship-trade.json`
- [updates/2026-09-30-characters-runes.md](updates/2026-09-30-characters-runes.md) — 37 hero and rune screens plus the guild owner's statements (Morty, Rick, Artemis, Wukong; Etched, Ability, Twinborn and Blessing ladders; Runes screen layout; enchantments; how Etched runes are obtained) → `update-2026-09-30-characters-runes.json`
- [updates/2026-09-17-version-1.1.9.md](updates/2026-09-17-version-1.1.9.md) — Version 1.1.9 (Starmoon Vow, 8-tier Arena rework, Guild Raid, Dragoon rebalance, chapters 201-210) → `update-2026-09-17-version-1-1-9.json`

## Pending sections

- **umbral_tempest.md** — still needs fresh screenshots for the core loop
  and rewards. As of v3.32.0 the knowledge base has an
  `umbral_tempest` category, but it holds **only** the announcements of Season 4
  and of the season of 16 November 2026, what each class is good at, the length of a
  season, its shop and currency, and two pieces of player advice for that season, and carries a `coverage_caveat` saying so. Also
  missing: a screen that shows when the next season starts.
- **gear.md → Dragoon set** — no screenshots in `Gear/Gear/Dragoon/` yet
- **collectible.md** — Collectible bottom-nav tab not yet documented (no screenshots provided)

For what was merged from these files and the contradictions still open, see
[`MERGE-REVIEW.md`](MERGE-REVIEW.md).
