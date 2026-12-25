# The official #game-updates channel, read from August 2025 to 8 December 2026

*Compiled 2026-12-24. Source: every post of the developers in the channel #game-updates of the
official Archero 2 Discord since August 2025, 130 of them: plans, patch notes and rule changes,
read as text. Until now only the in-game Notices and a few of these posts had been compared with
the bot. Each point below is **in our own words**, with a link to its post. The
posts are the original; where a word of theirs matters, it stands in quotation marks.*

*Official, so nothing here needed an approval. **The in-game Notices win** where both speak about
the same thing: they came later and show what was really shipped. Many posts are plans for the next
update. They are used only where nothing newer says something else. Where a post writes "N", the
number was never given, and the bot says that it is not documented.*

Also used: answers of the developers in
[#devs-feedback](https://discord.com/channels/1268830572743102505/1351173174792032306), of 25
November and 15 December 2026. They are promises for a version that is not out yet. Their exact words
are under "Airship Trade" below. That Airship Trade is switched off is from the guild owner and from members, not from a post.

**What is worked out or read by us, and not printed anywhere:**

- The dates of the next cups (28 December 2026 and 11 January 2027), counted in steps of 14 days,
  and that the Plant build theme ends on 28 December 2026.
- That Guild Expedition of October 2026 is Season 5, counted in steps of 12 weeks.
- That a run of Island Treasure Hunt starts on 2 January 2027, counted in steps of 4 weeks.
- That "Gem Treasure Rush" is the Treasure Rush that opens on 26 December 2026. The event list in the
  game and the patch note of Version 1.2.0 both say "Treasure Rush"; only the post of 13 November 2026 with
  the rules of Priority Draw says "Gem Treasure Rush". The bot tells the rules plainly, adds for which name
  Habby wrote them, and calls it our reading.
- That the skin Scarlet Sandstorm is Phynx's and Empowered Curse is Mymu's. The post names three
  heroes and three skins, and only one of each has the same rarity.
- That the Codex of the Mystlings and their Collect button are one collection.
- That the maximum guild level is 13: 11 in our record of February 2026, plus the 2 of March 2026.
- What "same type and same build" means for Twinborn runes: we read type as the rune category and build as the
  theme. The post explains neither word, and it is about Enhancement runes. The guild owner's words were "same type and
  shape" (30 September 2026). Blessing runes have no theme, so for them nobody knows the rule.
- That Starbound Eternity is the highest tier of Guild Expedition. Habby only writes "make a run at the highest honor!".
- That the Guild Gifts of the Guild Banquet are the gifts of [Gift List].
- That the Reforger Shop is the tab with the weapon skins: the post of 16 September 2025 names the "Character Skin &
  Weapon Reforger Shop", and the weapon skin screens in [gear.md](../gear.md) come from that tab.

*An independent check on the same day compared every changed text with the posts and found 12 things. They
are fixed in this record, the fragment and `scripts/answer-check.js`. A second one, in two halves, found 21 more. 20 of
them are fixed in the same way. The last one was a question for the guild owner: whether "donations" and "guild
research" in the activity rule (`guild.requirements.shared_activity`) are the same two donations a day. They are
(XYIAN, 24 December 2026), and the ad, the requirements post and the entry now say it once. A third check found six
small things, fixed as well.*

## Events and shops

- **Treasure Rush: Priority Draw.** With enough draws of your own in a pool that is nearly empty,
  the last reward is locked for you for a minute at a time. 80-box pool: 20 draws and 20 or fewer
  left. 120-box pool: 30 and 30. ([13 November 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1570751485720137751)) The last Anniversary run was 27 December
  2025 to 2 January 2026. ([17 December 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1450695370572042383))
  → `game_modes.events.treasure_rush`
- **Alliance Treasure.** You form an alliance with opponents and dig with treasure maps.
  ([17 December 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1450695370572042383), also in [4 February 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1468489816759992413) and [13 August 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1537293820947865600))
  → `game_modes.events.starmoon_vow_alliance_treasure`
- **Island Treasure Hunt** is permanent since 25 April 2026 and starts again every 4 weeks.
  ([13 April 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1493155856416636978)) A run is 27 days of play and 1 day of exchange, with 4 dice at the start,
  and the ranking is settled after day 27. ([29 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1531961374521954345))
  → `game_modes.events.island_treasure_hunt`
- **The game has an Event Calendar.** ([13 April 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1493155732546125884)) Open events also scroll by above the
  Home screen. ([13 May 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1503945129516335144)) → `game_modes.events.event_calendar`, and the entries of
  fishing, Starfall Disc and Vibrant Voyage point there now.
- **Every draw event has a free first pull.** ([13 April 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1493155856416636978))
  → `game_modes.events.free_first_pull`
- **Eternal Lode** is a guild event with pickaxes. ([27 August 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1409849031802486877), member ranking in
  [16 September 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1417465303591424000), dates of a run in [11 March 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1481247763562889216)) → `game_modes.events.eternal_lode`
- **Point Shop** in the Habby Store: seasons of 3 months, points last 2 seasons, everybody started
  Season 2 with 0. ([4 November 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1567437003660988519)) Purchases before the opening do not count
  ([14 September 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1549062349904805929)), and all prices were lowered in September 2026. ([14 September 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1549062283446067254))
  → `shop.point_shop`

## Airship Trade

**The mode is switched off at the moment.** The guild owner XYIAN saw it himself and wrote in our server on 13 December
2026 that the airship had been removed from the game. On 13 and 15 December two experienced members added that
a notice in the game says Airship Trade is switched off for a while to be reworked. We do not have that notice; a
screenshot of it would help. So the bot says first that the mode is switched off, and tells everything else as it
worked while it was open. What the guild owner said on 22 December about shards from Legendary ships is told the same way.

*When it comes back:* search `data/knowledge.json` for "switched off at the moment" and for "while it was open", and turn
the case "Can I play Airship Trade now?" in `scripts/answer-check.js` around. The two quiz questions about the mode (`airship-bounty`, `airship-cabins`) are
not checked yet, so nobody is asked them. They should stay that way until then.

The posts of 9 October 2026 explain the rules that the in-game Notice only names. They still say
that the mode opens on 12 October; the Notice says 19 October, and that is what the bot says.

- **Guild Trade**: one regular airship every 24 hours, a Captain, cabins, Trade Vouchers, a VIP, the
  Guardian Angel; and the **Express Airship**. ([9 October 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1557963802203529299))
  → `game_modes.airship_trade.guild_trade`, `guild_express_airship`
- **Personal Trade**: five qualities, the first refresh of a voyage is free, then Trade Vouchers.
  ([9 October 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1557963855378907137)) → `personal_trade`
- **Trade Raids**: only wins use up a daily raid, and which ships cannot be raided.
  ([9 October 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1557963932709159034)) → `trade_raids`
- **Lineups, the Trade Channel and the bounty** of 24 hours. ([9 October 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1557964401284227153))
  → `escort_and_wanted`, `trade_world`
- **When the ships come back:** no post names a date for it. In
  #devs-feedback the developers only announced improvements, word for word:
  - 25 November 2026: "An experience optimization for this activity is planned for the end of December."
  - 15 December 2026: "In the end-of-December version, we will add several Airship improvements: direct VIP
    appointment, expanding regular cabins to 7 players, increasing free trade vouchers from daily activity,
    pre-registration for the next flight, and voluntary empty-cabin fill-in. The limits on repeated plunder,
    displaying selection weights, and the refresh minimum will not be adjusted at this time."
  - Also 15 December 2026: "Equal reward sharing among all members will not be adjusted at this time."

  → `when_do_the_ships_come_back`, and `what_is_not_documented` is shorter now

## Guild

- **Guild Raid** is a mode of its own, not Monster Invasion: random map, three kinds of stages, relay,
  buffs, Priority Targets, who gets the rewards. ([1 June 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1510921197053939813)) Only the Guild Leader can
  settle a raid early, and the attempts are shown. ([22 June 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1518466603887628431), a plan for a hotfix; the
  countdown of Version 1.1.9 fits it)
  → `guild.guild_raid.*`, `guild.monster_invasion.overview`, `guild.hub_buildings`
- **Server ranges** decide the recruitment, the cross-server chat and two rankings.
  ([16 December 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1450327577515266214), [22 December 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1452550349453004911)) So the Monster Invasion ranking is not global. The last
  merge was on 3 August 2026. ([29 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1531961374521954345), servers in [23 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1529745476973236305))
  The guild power ranking is one of the two, so the bot no longer calls the guild leaderboards global.
  → `guild.server_ranges`, `guild.monster_invasion.guild_ranking`, `guild.guild_research.contribution_tracking`
- **Guild Research** took the place of the old donation entry. ([13 April 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1493155818382688317))
  The numbers stay as they were: 5 a day, the first free, then 20, 40, 60 and 80 gems. No post has them; they
  are from the guild owner XYIAN, 24 August 2026, four months after Guild Research came
  (`update-2026-08-24-clarifications.json`).
  → `guild.donations`, `guild.guild_merchant.bargain_vs_donation`
- **The guild level cap** went up by 2. ([11 March 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1481247811210051717)) → `guild.max_level`
- **Guild Banquet**: any top-up hosts one, and it turns into gifts on Monday. ([1 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1521809920368836748))
  → `guild.guild_banquet`
- **Guild Expedition**: Artifact stars count as ATK, and there are two auras for each lane.
  ([11 March 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1481247763562889216)) Season 1 began on 3 November 2025, a season lasts 12 weeks, the schedule screen has a
  daily chest, and the shop goes by the highest tier ever reached. ([21 October 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1430075100769816606)) Stats of
  each member. ([1 June 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1510921456299540562)) Every Etched rune is in the shop since 13 July 2026.
  ([1 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1521810006436085821))
  Which rarity they have is not said. The post of [21 October 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1430075100769816606) names four Epic ones: Sprite
  Assist, Swordstrike Aerie, Potion Spring and Elemental Crit.
  → `guild.guild_expedition.*`, `guild.guild_expedition_shop.items`, `runes.how_to_get_etched_runes`

## Arena

- **All-Star Cup** every 14 days ([4 February 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1468489856463409152)); a themed season is 6 cups, and how the qualifiers
  work, ranked by total clear time ([13 April 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1493155780730290196)); Sprite was the theme from 13 July to 5 October 2026
  ([1 June 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1510920633817763960)); Star Elite Badges ([13 May 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1503943842288766977)); three new things in its shop
  ([1 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1521810006436085821)).
  One cup lasts about 12 days. That is an older note of ours (March 2026), and it fits the end of the Finals on 1 May 2026
  ([events.md](../events.md), "Current event snapshot").
  The only official schedule says one week, Monday to Sunday ([28 February 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1477213689022120019)). It was a plan that
  players were asked to vote on, and the Finals of late April do not fit it, so the 12 days stay, marked as not confirmed.
  → `game_modes.arena.all_star_cup*`
- **Mega All-Star Cup**: the top 16 of every 2 seasons, and guessing without risk.
  ([1 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1521809978443305041), [3 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1522510882398011393))
  Whether "every 2 seasons" means 2 cups (4 weeks) or 2 themed seasons (24 weeks) is not said. The post itself calls a
  single cup "a special season".
  → `mega_all_star_cup`, `super_all_star_cup_naming`
- **Rumble Ladder**: the rules of Football Rumble and the days of Season 3 ([1 June 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1510921132386291762)),
  which together were the whole week. The bot says that only about Season 3: the Notice of Version 1.1.9 gives
  hours and names no days, and the days of the season of 21 December 2026 are not known. The posts give
  Free-for-All days of its own only for Season 2 ([11 March 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1481247763562889216)), so whether it is still there is not known either;
  unlocks after Campaign Chapter 15 ([15 January 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1461361911403647078)).
  → `football_rumble`, `rumble_modes`, `rumble_schedule`, `rumble_tiers`, `rumble_map`,
  `rumble_ladder`, `rumble_ladder_mechanics`
- **Standard Arena**: points and protection ([4 September 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1545374421571870740)), weekly groups
  ([4 September 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1545374003496230952)), the cost of a refresh ([4 September 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1545375392825610261)), who wins when the time runs out
  ([1 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1521833122029764629)). → `main_arena_*`
- **Peak Arena**: two daily rewards also when you lose ([16 December 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1450443180439765294)), 60 seconds
  ([15 January 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1461361985940619450)), a bonus for holding your rank ([1 June 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1510921132386291762)).
  → `peak_arena_ranking`, `power_of_fusion`
- **Friendly Duel**. ([1 June 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1510920633817763960)) → `friendly_duel`

## Heroes, gear, runes

- **What each star of a Legendary hero costs.** ([15 January 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1461361985940619450)) → `star_system.how_stars_are_earned`
- **Demeter** is a Legendary hero ([1 June 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1510920633817763960)), and how she fights ([29 May 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1509829221944659999)).
  → `characters.demeter`, which was one sentence and is an entry with a rarity now
- **Which skin belongs to which hero.** ([29 September 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1422052262527766613), [21 October 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1430075100769816606),
  [16 December 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1450443084486807724), [4 February 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1468489816759992413), [11 March 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1481247660290605229), [13 April 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1493155732546125884),
  [1 June 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1510920633817763960)) → `skins._placeholder`, `skin_exchange_shop.naming_note`
- **Character Codex** and Insignias. ([13 May 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1503943842288766977), [1 June 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1510920633817763960))
  → `sacred_hall.character_codex`, `gear_sets.insignias_collected`
- **Swapping a whole gear set**: all slots at Mythic +3, free, once in 30 days; and how **Godforge** unlocks
  and is reset. ([15 January 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1461361911403647078), no waiting time since [11 March 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1481247811210051717))
  → `gear_sets.swap_whole_gear_set`, `gear_sets.godforge`
- **Weapon Reforge** is the weapon skin system. ([16 September 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1417465303591424000), [16 December 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1450443084486807724))
  → `gear_sets.weapon_skins.weapon_reforge`
- **Dragoon Set and Meteor build**: Habby's word for the September change is "buff".
  ([4 September 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1545267409156309003)) → `gear_sets.dragoon_set.balance_changes_version_1_1_9`, three Dragoon
  weapons, `runes.meteor_build_balance_changes_version_1_1_9`
- **Locking gear and runes** ([1 June 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1510920633817763960)), **presets** ([11 March 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1481247660290605229), 12 for runes
  in [1 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1521810006436085821)), **the stats panel** ([24 March 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1485940389335793674)).
  → `gear_sets.gear_and_rune_lock`, `gear_sets.loadouts`, `runes.equip_slots.loadouts`,
  `gear_sets.hero_stat_sheet.where_to_open_it`
- **Twinborn**: any Mythic rune unlocks it, and the two runes have to be of the same type and the same build.
  The post is about Enhancement runes, the first Twinborn type. ([13 May 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1503943842288766977))
  → `runes.twinborn_runes.*`, `runes.twinborn_etched_runes`, custom facts 28 and 34
- **Plant Crit** is an Etched Plant rune. This is the source that the record of the
  [community answers](2026-12-24-community-answers.md) was still waiting for. What it does is not said.
  ([13 May 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1503943842288766977)) → `runes.plant_crit`, `runes.overview_4_types`, `runes._coverage`
- **Artifacts by effect** ([27 August 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1409849031802486877), [29 September 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1422052262527766613), [21 October 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1430075100769816606),
  [11 November 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1437728646751064074), [16 December 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1450443084486807724), [1 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1521809920368836748)) and the **Artifact Furnace**
  ([1 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1521810006436085821)). → `collectibles.artifacts_by_effect`, `collectibles.artifact_furnace`

## Mystlings, cards, passes and the rest

- **Mystlings**: what the Codex is, and Campaign Chapter 10 ([11 March 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1481247660290605229), [24 March 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1485940389335793674));
  gifts and the Mystling Fool ([13 April 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1493155732546125884)); visits ([1 June 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1510920633817763960)); Variant skins, the one
  thing that can be traded in the guild ([1 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1521809920368836748)). → `mystlings.*`,
  `game_modes.airship_trade.trading_items_with_another_player`
- **Cave Explorer Card**: Quick Raid in Magic Plant Defense ([13 May 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1503945129516335144)). **Abyssium Conqueror
  Card**: the best damage of the week ([1 June 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1510921456299540562)). The **Deal Pack** ended on 1 September 2026
  ([29 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1531961326572933201)), and single cards should come with a trial card too ([15 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1526862522060378183)).
  → `privilege_cards.*`, custom fact 14
- **Battle Pass**: 30 chests at the maximum level ([27 October 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1564557140780388463)); the Luxury Pass gives Epic shards
  of your choice ([15 January 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1461361985940619450)). → `battle_pass.*`, `characters.enkidu.acquisition`
- **Charm** is worth power. ([1 June 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1510920633817763960)) → `charm.what_it_gives`
- **Training Ground**: where it is ([16 December 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1450443084486807724)) and what it can do ([13 April 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1493155856416636978)).
  → `game_modes.training_ground`
- **Battle speed**: [15 January 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1461361985940619450), [11 March 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1481247811210051717), [1 June 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1510921456299540562),
  [29 July 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1531961374521954345). → `game_modes.in_run.battle_speed_tiers`
- **Settings against lag** ([13 May 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1503945129516335144)), and to update the game first
  ([8 December 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1579799680630530129)). → `main_screen.settings_against_lag`
- **Magic Plant Defense** with players from every server ([13 May 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1503945129516335144)); **Star Challenges** in
  Hard Mode ([13 May 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1503943842288766977)). → `magic_plant_defense_other_servers`, `star_challenge.hard_mode`
- **Umbral Tempest**: what the classes are good at, the Darksurge Vault, and 4 weeks as the official
  length of Season 1 ([16 September 2025](https://discord.com/channels/1268830572743102505/1268897602645000235/1417465303591424000)); Diviner is for Circles ([13 April 2026](https://discord.com/channels/1268830572743102505/1268897602645000235/1493155732546125884)).
  → `umbral_tempest.*`, `event_shop.darksurge_vault`

## Left out on purpose

- **The new values of the Dragoon Set and the Meteor build.** They are in Habby's balance sheet, in the tab
  "Dragoon_Meteor (Sep, 2026)", which has not been transcribed. The bot still says that they are
  not documented.
- Old or small things that nobody has asked about: auto-battle options, chat and officer tools, King Fisher
  shards, experience after the level cap, "Gather Your Party", Auto Fishing, the power requirement for
  guild applications, the level caps of March 2026, Practice Mode of the cups, and the Mystling Carrot
  Bandit.
- What the posts call Version 1.1.7 (June 2026) is not what the bot calls "update 1.1.7" (the hotfix of
  late July 2026). The new entries give months and no version number, so that the two are not mixed up.
