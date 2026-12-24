# 20 answers from the community and from our own notes, 24 December 2026

*Compiled 2026-12-24 from messages in our own Discord channels, April to December
2026, and from two notes of our own of August 2026 (items 2 and 5). The starting
point were questions that members had asked the bot and that it could not answer or
got wrong. No picture was opened: this is text only.*

***Opinion, not official.** Each quoted text was approved by guild owner XYIAN on 24
December 2026, all 20 of them, in the wording below. "XYIAN" stands where the guild
owner is one of the voices. Everybody else is a number. "Sure" is how sure we are that it is true.*

What the bot learns is the same text, sometimes with one more sentence that says what is
not documented or which similar thing is not meant. Those sentences are listed at the end.

## Shackled Jungle

**1. Gear**
> Community advice, October 2026: Your gear does not count in Shackled Jungle. Your runes and the skills you pick decide. Players also say that every hero only has the level 1 skill there, even if you unlocked more.

- 3 members.
- Doubt: XYIAN was not sure about the hero skill. Skins were seen differently by XYIAN and
  a member, so they are left out.
- Sure: high for the gear, medium for the hero skill.
- → `game_modes.dungeon.shackled_jungle`

**2. The rating**
> The rating in Shackled Jungle is not your total Power. It is a separate, much smaller number: about 128,000 at stage 638 (recorded in August 2026). How the game counts it is not known here yet.

- No member: our own notes. They show a rating of 128,130 at stage 638, and 8.5M as an
  example of total Power. The conclusion is ours.
- Nobody disagreed. Sure: high.
- Still open: change the rune preset on the start screen. If the number changes, only the
  runes you wear count.
- → `game_modes.dungeon.shackled_jungle_mechanics`, which said "your current power"

**13. Best runes**
> Community advice, November 2026: A full Sprite build is very strong in Shackled Jungle, best with the Etched rune Sprite's Awe at Legendary. Circle runes work well too.

- Sprites: XYIAN and 2 members. Circles: 4 members.
- Nobody disagreed. XYIAN finds that a full Mythic Circle build makes the higher boss stages easier.
- Sure: high.
- → `game_modes.dungeon.shackled_jungle_best_runes`

**14. Intelligence**
> Community advice, July 2026: In Shackled Jungle, use the Blessing rune Intelligence instead of Revive. It gives you more EXP in the run.

- 1 member. A second one tried it and agrees.
- Nobody disagreed. Sure: medium to high. They wrote "EXP rune", which we read as Intelligence.
- → `game_modes.dungeon.shackled_jungle_best_runes`

## Gear

**3. Godforge order for Dragoon**
> Community advice, November 2026: For Dragoon gear, Godforge the Crossbow first. If you wear all six Dragoon pieces, the Amulet is next. If you wear a mixed set with the Dragoon Helmet, the Helmet is next. The Boots can wait.

- XYIAN. 1 member also did the Crossbow first.
- Against: that member wears full Dragoon and still took the Helmet second, the Amulet after it.
- Sure: high.
- → `gear_sets.godforge_order_dragoon`. `custom_facts[57]` has the order for Oracle and now says so.

**8. Swapping a whole gear set**
> Community advice, December 2026: You can swap your whole S gear set to another one, for example from Dragoon to Oracle. The pieces keep their rank. After that you have to wait 30 days before you can swap again.

- 4 members.
- Nobody disagreed. Sure: high for the 30 days, medium to high for the rank.
- → `gear_sets.swap_whole_gear_set`, and a pointer in `gear_sets.dragoon_set.old_and_new_version_switch`

**9. Swapping Orbs**
> Community advice, December 2026: A Swapping Orb changes an S gear piece into the same piece of another set, for example a Dragoon Amulet into a Griffin Amulet. It does not give you an extra piece, so you still have to pull enough copies.

- 1 member explained it, in several messages. 1 more plans with them the same way.
- Nobody disagreed. Sure: medium to high. Nobody wrote it in one sentence, and the example is ours.
- The cost per piece is not known. On 15 December 2026 the developers promised that Orbs will
  also work for weapon skins, in the version at the end of December. Not in the bot.
- → `currencies.swapping_orbs`. The three shop entries now point there.

**10. From full Dragoon to the mixed set for PvE**
> Community advice, December 2026: Your whole Dragoon set is Chaotic (the highest rank), and you want the mixed set for PvE with the Oracle Amulet and Oracle Armor? 1) Build an extra Oracle Amulet and Oracle Armor to Mythic +3. Swapping Orbs help. 2) Swap your whole set to Oracle. 3) Wait 30 days. 4) Swap back to Dragoon with the two Mythic +3 pieces, and leave the Chaotic Oracle Amulet and Armor as they are. This way you only build two extra pieces, and only to Mythic +3.

- 1 member explained it. A second one agrees.
- Against: 1 member had been told another way: lower the Crossbow, Ring and Boots to Mythic +3
  first and build them up again later.
- Sure: medium to high.
- → `gear_sets.full_chaotic_dragoon_to_pve_mixed_set`

**11. No full Griffin set just for the Amulet**
> Community advice, December 2026: Do not swap your whole set to Griffin only to get the Griffin Amulet. A full Griffin set does little damage now, and you have to wait 30 days to swap back. Make the Griffin Amulet with Swapping Orbs. That takes longer, but you keep your good set.

- 2 members say that Griffin is weak now. 1 of them gave the advice about the Orbs.
- Nobody disagreed. Sure: medium to high. It rests on 8 and 9.
- → `gear_sets.swap_to_griffin_for_the_amulet`

## Heroes and skins

**4. Enkidu**
> Community advice, December 2026: You can get Enkidu with Epic choice shards. They work for any Epic hero. One player also got him from the Epic chests in passes. The game itself only says "Obtained through limited-time events" and names no event.

- XYIAN (choice shards) and 1 member (chests from passes).
- Nobody disagreed. Sure: high for the shards, medium for the passes. The member was not sure
  which pass it was, so none is named.
- → `characters.enkidu.acquisition`. `characters.acquisition_event_only_heroes` no longer lists him, and
  `characters.acquisition_not_from_chests_or_hunt` says that it is not about the chests in passes.

**12. Wukong's skin**
> Community advice, December 2026: Wukong's Awakened Stone Monkey skin should have at least 3 stars. Without this skin Wukong is weak, so wait with him until you can get it.

- XYIAN and 1 member.
- Nobody disagreed. Sure: high. These are the stars of the skin. Wukong himself is good from 2 stars.
- → `skins.wukong_awakened_stone_monkey`, `characters.wukong.note`,
  `characters.best_heroes_pve_and_pvp`, `resonance.pvp_note`, `pvp_meta.best_resonance_combos.s_tier_p2p.note`,
  `weapons.oracle_helmet` and `weapons.pve_vs_pvp_rankings`. Nobody said that the advice about the helmet
  itself needs 3 stars, so those two only add what the skin should have.

**18. Otta's Nian Slayer skin**
> Community advice, December 2026: Nian Slayer is a very good skin for Otta. One player found Otta with this skin, together with Thor, better in PvE than Cleo at 3 stars.

- 2 members.
- Nobody disagreed. Sure: medium. The shop has two Nian Slayer skins, Prosperity and Longevity.
  Which one is Otta's is not known.
- → `skins.otta_nian_slayer`. Three entries called these two weapon skins or did not list them:
  `game_modes.arena.nian_beast_boss`, `skins._placeholder`, `skin_exchange_shop.naming_note`

## Runes, skills and artifacts

**5. Life Surge**
> Life Surge is an Etched rune for Plant builds. When enough of your Plants have died, it sends a wave of vines across the whole screen. Epic: after every 5 Plant deaths. Legendary: after every 2. From Legendary +2, a wave that hits a boss or a player has a 10% chance to summon a Plant Guardian. At Mythic it is 30%. (Recorded in August 2026. The numbers may have changed since then.)

- Our own `runes.md`, which had it all along while the bot only knew the name. 1 member described
  the wave the same way.
- Nobody disagreed. `runes.md` says that it describes an older version of the game and that the
  lines above Epic still need a check.
- Sure: high for what it does, medium for the numbers.
- → `runes.life_surge`

**6. Piercing Arrow**
> Community advice, December 2026: Piercing Arrow is a skill that lets your projectiles fly through enemies. It works well with Dragoon gear and with Tracking Eye. One player says it also removes the limit on how often Energy Rings can hit. If you only use lasers, it does not do much, because lasers already fly through enemies.

- 1 member explained all of it. A second one has it on a list of top skills.
- Nobody disagreed. Sure: high for flying through enemies, medium for Energy Rings and lasers.
  With lasers there may be a small damage boost, the member said.
- → `skills.piercing_arrow`

**7. Energy Ring with Charged Arrow**
> Community advice, August 2026: Do not take Charged Arrow together with Energy Ring. It makes the rings faster. Slow rings stay on the enemy longer, so they do more damage.

- 2 members. A third said the same about a "large arrow", probably the same skill.
- Against: 1 member liked them together, then accepted the reason. 1 more takes it in Shackled
  Jungle when there is no better choice, because it hits a bigger area.
- Sure: high.
- → `skills.energy_ring_with_charged_arrow`

**17. Which artifact first**
> Community advice, December 2026: Not sure which artifact to get? Choose one that completes a set bonus.

- 2 members, one of them in April. The player guide approved on 22 December 2026 does the same in
  the dice event.
- Against: 1 member named two single artifacts instead. 1 more took a single one before finishing a set.
- Sure: medium.
- → `collectibles.which_artifact_first`

## Hero Arena

**15. How to win**
> Community advice, December 2026: When you attack in Hero Arena, you have to defeat all enemy heroes to win. If one of them is still alive at the end, the defender wins, even if you lost fewer heroes.

- 2 members, one after reading the rules in the game.
- Nobody disagreed. Sure: high.
- → `game_modes.events.hero_arena_strategy`

**16. Whom to attack**
> Community advice, December 2026: Some players find it very hard to win when they attack in Hero Arena. If you only want the rewards for attacking, choose the opponent where a loss costs you the fewest points. Your team can still earn points when others attack you.

- 2 members.
- Against: 1 member finds that it depends on who you face.
- Sure: medium. This is the weakest of the 20.
- → `game_modes.events.hero_arena_strategy`

## Umbral Tempest, the season that is over

**19. Boss damage with the Plant class**
> Community advice for the Umbral Tempest season that ended in mid-December 2026: With the Plant class, get these four skills before the boss: Root Network, Unnatural Death, Colony Parasite and Lucky Dodge. Then use your active skill as often as you can, most of all while the boss's shield is down.

- 2 members. One named three of the skills, the other added Lucky Dodge.
- Nobody disagreed. Sure: medium to high. The names are as the members typed them.
- → `umbral_tempest.plant_class`. `classes`, `new_season_november_2026` and `coverage_caveat` point there.

**20. Fast times**
> Community advice for the Umbral Tempest season that ended in mid-December 2026: For a fast time, use Thor and get as much ATK SPD as you can. If you take Swift Arrow, also get Tracking Eye and Energy Beam, or the bosses take too long.

- 1 experienced member with a fast time. A second one thanked them later.
- Nobody disagreed. Another member was faster and did not say how.
- Sure: medium. The member wrote "TE and Beam", which we read as Tracking Eye and Energy Beam.
- → `umbral_tempest.fast_time_advice`

## Sentences the bot has that are not in the approved texts

They say what is not known or which similar thing is not meant, and make nothing stronger:

- 2: it is not known either whether only the runes you wear count.
- 4: which passes and which event is not known, so none may be named.
- 8: a Chaotic piece stays Chaotic, because elsewhere the bot calls Mythic and Chaotic a "rarity" and
  uses "rank" only for S-Ranked. It is what item 10 says too.
- 8: this is not the switch between the old and the new version of the Dragoon Set, and not changing
  between saved loadouts. The entry about that switch now says the same the other way round.
- 9: how many Orbs one piece needs is not documented.
- 10: the other four pieces of the mixed set, also the Helmet, are Dragoon. That is what the four steps
  lead to. Without Wukong the bot recommends the Oracle Helmet for PvE, and then two pieces are not enough.
- 12: what each star of the skin adds is not documented.
- 18: which of the two Nian Slayer skins in the shop is Otta's is not known.
- 19: what each of the four skills does is not documented. That the Plant class owns all four is not
  said anywhere: the advice only names them as the ones to get with this class.

"S gear" in 8 and 9 is "S-Ranked gear" in the bot, as in its other entries.

## Left out on purpose

Said in the chat, but by one member only, unclear or disputed, so not in the bot:

- Swift Arrow with Energy Ring.
- Seraph as the best Epic hero for PvE.
- Piercing Arrow raising elemental damage.
- "Stand still" as the first skill for speed runs.
- The Oracle Helmet, hearts and immunity in late chapters: two members disagree about Hard Mode.
- One strong hero and two weak ones in Hero Arena: this may be about Peak Arena.
- Demon Eye as the best artifact for PvP.

Waiting for a screenshot:

- **Plant Crit**, an Etched Plant rune named by 2 members. What it does is not known, so neither
  is whether Life Surge is better. It is not in the list of 13 Etched runes in `runes.overview_4_types`.
- That Life Surge is only worth building with Demeter. Her skills are not recorded.
- Harp and Gargoyle as two of the best artifacts. Their full names and effects are not recorded.
- "38 Amulets in total" for Oracle and Griffin at Chaotic and Dragoon at Mythic +3. Not checked.

Seven more rune texts are in `runes.md` and not in the bot: Sprite Assist, Potion Spring, Orbital
Orb, Intelligence, Rabbit's Foot, Devil Pact and Resilience. They are for a later release.
