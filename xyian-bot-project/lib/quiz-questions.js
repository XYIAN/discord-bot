'use strict';

// ── The questions of the quiz ───────────────────────────────────────────────
// Only facts from official notices and from screens in the game. No advice, no opinions,
// no prices, and nothing that changes with a season or an event. Nothing that is only
// announced either: a round can come before it does.
//
// checked   false until an official has read the question and says it is right. A real
//           round only uses questions with `true`. `!quiz test` uses all of them.
// path      where the fact stands in data/knowledge.json.
// says      words that have to stand there, exactly. They cover the right answer and the
//           sentence under `why`. test/quiz-questions.test.js fails when they are gone, so
//           a changed fact cannot leave an old question behind. Read the question again
//           then, and only after that change `says`.
// right     the right answer. `wrong` are three that are certainly wrong and still sound
//           possible. At most 60 characters. Discord cuts a button on a phone after about
//           38, so ours stay under that. No word of the question is in the right answer and in
//           no other. Read a medium or a hard one once as somebody who never played: when one
//           name fits, they know it too. Then take others from the same world (four things that
//           Rick could have built), not the same words in another order.
// level     easy is for everybody who plays, and it may be guessed: better something that people
//           have seen in a battle than a line from the notes. Medium is for who plays often, hard
//           for who knows that hero or that mode well. At most a third of all may ask what a
//           version added or changed.
// id        never changes and is never used again: the bot remembers by it which questions
//           were asked. A question that is wrong goes away with its id.
//
// A round goes from easy to hard, so an easy question must not give away the answer of a
// harder one. The same test looks for that, as far as a computer can.

const FROM = {
    notes117: 'Official update notes, July 2026 (version 1.1.7)',
    collab: 'Notice in the game, August 2026 (Rick and Morty)',
    patch: 'Official patch notes, 28 August 2026',
    v119: 'Notice in the game, September 2026 (version 1.1.9)',
    heroSep: 'The hero\'s screen in the game, September 2026',
    runes: 'Rune screens in the game, September 2026',
    airship: 'Notice in the game, October 2026 (Airship Trade)',
    halloween: 'Notice in the game, November 2026 (Halloween update)',
    v120: 'Notice in the game, December 2026 (version 1.2.0)',
    heroDec: 'The hero\'s screen in the game, December 2026',
    mystling: 'Mystling screen in the game, December 2026',
};

const QUESTIONS = [
    // ── Heroes ──────────────────────────────────────────────────────────────
    {
        id: 'wukong-helpers', subject: 'Heroes', level: 'easy', checked: false,
        text: 'What does Wukong summon at the start of a battle?',
        right: 'Monkey Mirages', wrong: ['Monkey Guards', 'Monkey Wizards', 'Monkey Twins'],
        why: 'He has three of them from the start, and they are permanent.',
        path: 'characters.wukong.skill_levels.1', says: ['Summons 3 permanent [Monkey Mirages] after entering battle.'], from: FROM.heroSep,
    },
    {
        id: 'artemis-animal', subject: 'Heroes', level: 'easy', checked: false,
        text: 'Which animal helps Artemis in battle?',
        right: 'A hawk', wrong: ['A wolf', 'A bear', 'A snake'],
        why: 'It is there from the start and attacks the nearest enemy.',
        path: 'characters.artemis.skill_levels.1', says: ['Summons 1 [Hawk Sprite] upon entering battle: Auto-attacks the nearest enemy'], from: FROM.heroSep,
    },
    {
        id: 'morty-cannons', subject: 'Heroes', level: 'easy', checked: false,
        text: 'What does Morty summon with his skill Aw Geez Adventure?',
        right: 'Drone Cannons', wrong: ['Robot Dogs', 'Portal Monsters', 'Space Rockets'],
        why: 'He summons 10 Drone Cannons, and they attack for him.',
        path: 'characters.morty.skill_levels.1', says: ['[Aw Geez Adventure] is activated: Summons 10 Drone Cannons to attack.'], from: FROM.heroSep,
    },
    {
        id: 'gilgamesh-blades', subject: 'Heroes', level: 'easy', checked: false,
        text: 'What flies around Gilgamesh in battle?',
        right: 'Dominion Blades', wrong: ['Burning Shields', 'Golden Lions', 'Storm Arrows'],
        why: 'The Dominion Blades are there from the start and hurt every enemy they hit.',
        path: 'characters.gilgamesh.skill_levels.1', says: ['[Dominion Blades] at battle start to orbit character', 'to enemies they hit'], from: FROM.heroDec,
    },
    {
        id: 'enkidu-boulder', subject: 'Heroes', level: 'easy', checked: false,
        text: 'What does the hero Enkidu throw at enemies?',
        right: 'A boulder', wrong: ['A spear', 'A fire bomb', 'An axe'],
        why: 'The attack is called Boulder Toss, and it comes again every few seconds.',
        path: 'characters.enkidu.skill_levels.1', says: ['Every 6s, casts [Boulder Toss], hurling 1 boulder'], from: FROM.heroDec,
    },
    {
        id: 'hero-max-stars', subject: 'Heroes', level: 'easy', checked: false,
        text: 'How many stars can a Legendary hero have at most?',
        right: '8 stars', wrong: ['5 stars', '6 stars', '10 stars'],
        why: 'The screen of the hero shows a row of 8 stars under the name.',
        path: 'star_system.max_stars', says: ['A hero (character) goes up to 8 stars.', '(all Legendary), captured 30 September 2026, each show a row of 8 star slots under the hero\'s name'], from: FROM.heroSep,
    },
    {
        id: 'rick-phoenix', subject: 'Heroes', level: 'easy', checked: false,
        text: 'What does Rick get from his Phoenix Protocol?',
        right: 'One extra revival', wrong: ['A shield for 10 seconds', 'Three free skills', 'Double attack speed'],
        why: 'It is part of his skill level 4 and lets him come back one more time.',
        path: 'characters.rick.skill_levels.4', says: ['At 50 [Wired] stacks, activates [Phoenix Protocol], granting 1 extra revival.'], from: FROM.heroSep,
    },
    {
        id: 'atreus-stronger', subject: 'Heroes', level: 'medium', checked: false,
        text: 'Which hero did version 1.2.0 make much stronger?',
        right: 'Demon King Atreus', wrong: ['Thor', 'Cleo', 'Loki'],
        why: 'His skills got better at every level, so he survives longer and hits harder.',
        path: 'characters.demon_king_atreus.note', says: ['Demon King Atreus buffed: Skills at every level are enhanced, greatly boosting his survivability and damage output.'], from: FROM.v120,
    },
    {
        id: 'enkidu-skill', subject: 'Heroes', level: 'medium', checked: false,
        text: 'Which hero has the skill Behemoth Slayer?',
        right: 'Enkidu', wrong: ['Gilgamesh', 'Thor', 'Otta'],
        why: 'With this skill, he throws a boulder every few seconds.',
        path: 'characters.enkidu', says: ['"skill_name":"Behemoth Slayer"', 'when asked what Enkidu does or what his skill is', 'Every 6s, casts [Boulder Toss], hurling 1 boulder'], from: FROM.heroDec,
    },
    {
        id: 'rick-invention', subject: 'Heroes', level: 'medium', checked: false,
        text: 'Which of these is one of Rick\'s inventions?',
        right: 'Mini Black Hole', wrong: ['Shrink Ray', 'Portal Bomb', 'Plasma Cannon'],
        why: 'His three inventions are Freeze Ray, Mini Black Hole and Neutrino Bomb.',
        path: 'characters.rick.skill_levels.1', says: ['1 of the following 3 inventions', '[Freeze Ray]', '[Mini Black Hole]', '[Neutrino Bomb]'], from: FROM.heroSep,
    },
    {
        id: 'gilgamesh-circles', subject: 'Heroes', level: 'medium', checked: false,
        text: 'What do the Dominion Blades of Gilgamesh count as?',
        right: 'Circles', wrong: ['Sprites', 'Meteors', 'Sword Strikes'],
        why: 'They fly in a circle around him, and the damage they do is Circle damage.',
        path: 'characters.gilgamesh.skill_levels.1', says: ['to orbit character, dealing Circle DMG', '[Dominion Blades] count as Circles.'], from: FROM.heroDec,
    },
    {
        id: 'skill-level-3', subject: 'Heroes', level: 'medium', checked: false,
        text: 'How many stars does a hero need for skill level 3?',
        right: '5 stars', wrong: ['3 stars', '4 stars', '6 stars'],
        why: 'Skill level 2 comes at 2 stars, level 3 at 5 stars and level 4 at 8 stars.',
        path: 'star_system.skill_level_unlocks', says: ['Skill Lv2 at 2 stars, Skill Lv3 at 5 stars, Skill Lv4 at 8 stars.'], from: FROM.heroSep,
    },
    {
        id: 'morty-waves', subject: 'Heroes', level: 'hard', checked: false,
        text: 'What do the Morty Waves do for allies near Morty?',
        right: 'They remove a debuff', wrong: ['They give a shield', 'They refill Energy', 'They bring more gold'],
        why: 'Every few seconds, a wave takes one debuff off each ally close to him.',
        path: 'characters.morty.skill_levels.1', says: ['[Morty Waves]: Every 3s, cleanses 1 debuff from each ally within 2 meters'], from: FROM.heroSep,
    },
    {
        id: 'enkidu-courage', subject: 'Heroes', level: 'hard', checked: false,
        text: 'What gets stronger with each Courage stack of Enkidu?',
        right: 'Damage to bosses', wrong: ['Healing from hearts', 'Attack speed', 'Dodge'],
        why: 'Each stack adds damage to bosses. Boulder Toss can give a new one.',
        path: 'characters.enkidu.skill_levels.1', says: ['Each [Courage] stack increases character DMG to Bosses', '[Boulder Toss]', 'chance to gain 1 [Courage] stacks'], from: FROM.heroDec,
    },
    {
        id: 'artemis-mark', subject: 'Heroes', level: 'hard', checked: false,
        text: 'What happens to an enemy with the Hunt Mark of Artemis?',
        right: 'It takes more Sprite damage', wrong: ['It takes more Circle damage', 'It takes more Meteor damage', 'It takes more Lightning damage'],
        why: 'Her hawk puts the mark on enemies, and then all Sprites hurt them more.',
        path: 'characters.artemis.skill_levels.1', says: ['[Hawk Sprite]', 'applying [Hunt Mark]. [Hunt Mark]: Sprite DMG taken +15%.'], from: FROM.heroSep,
    },
    {
        id: 'wukong-steal', subject: 'Heroes', level: 'hard', checked: false,
        text: 'What can Wukong\'s Monkey Mirages steal from enemies at 8 stars?',
        right: 'Hearts and potions', wrong: ['Gold and Gems', 'Shields and swords', 'Runes and scrolls'],
        why: 'It is his skill level 4, and stealing also raises his attack for a few seconds.',
        path: 'characters.wukong.skill_levels.4', says: ['[Monkey Mirages] have a chance to steal nearby enemy Hearts and Potions, increasing Wukong\'s ATK by 20% for 7s.'], from: FROM.heroSep,
    },
    {
        id: 'rick-wired', subject: 'Heroes', level: 'hard', checked: false,
        text: 'How many Wired stacks does Rick need for his Phoenix Protocol?',
        right: '50', wrong: ['20', '30', '100'],
        why: 'Then Phoenix Protocol gives him one extra revival.',
        path: 'characters.rick.skill_levels.4', says: ['At 50 [Wired] stacks, activates [Phoenix Protocol], granting 1 extra revival.'], from: FROM.heroSep,
    },
    {
        id: 'gilgamesh-target', subject: 'Heroes', level: 'hard', checked: false,
        text: 'Every 5 seconds, the blades of Gilgamesh go for an enemy. Which one?',
        right: 'The one with the most HP', wrong: ['The nearest one', 'The one with the least HP', 'The one that hit him last'],
        why: 'They attack in one of two ways, Command Form or Conquest Form.',
        path: 'characters.gilgamesh.skill_levels.1', says: ['Every 5s, blades randomly attack enemy with highest HP on the map in [Command Form] or [Conquest Form].'], from: FROM.heroDec,
    },

    // ── Skins and gear ──────────────────────────────────────────────────────
    {
        id: 'skin-galepaw', subject: 'Skins and gear', level: 'easy', checked: false,
        text: 'Which hero has the skin Galepaw Wanderer?',
        right: 'Nyanja', wrong: ['Mymu', 'Nezha', 'Loki'],
        why: 'The skin came with version 1.2.0 in December 2026.',
        path: 'skins.nyanja_galepaw_wanderer', says: ['Galepaw Wanderer is a new character skin for Nyanja', 'Version 1.2.0 in-game Notice (captured 7 December 2026)'], from: FROM.v120,
    },
    {
        id: 'skin-silkveil', subject: 'Skins and gear', level: 'easy', checked: false,
        text: 'Which hero has the skin Silkveil Harvest?',
        right: 'Demeter', wrong: ['Hela', 'Otta', 'Seraph'],
        why: 'It is a Legendary skin from the Mid-Autumn event of 2026.',
        path: 'skins.demeter_silkveil_harvest', says: ['Silkveil Harvest is Demeter\'s new festival-limited Legendary skin', 'during the Starmoon Vow series'], from: FROM.v119,
    },
    {
        id: 'reforge-pumpkin', subject: 'Skins and gear', level: 'easy', checked: false,
        text: 'Which weapon is the Halloween reforge Pumpkin Bolt for?',
        right: 'Dragoon Crossbow', wrong: ['Griffin Claw', 'Oracle Staff', 'Beam Staff'],
        why: 'The game calls it a Halloween Weapon Reforge.',
        path: 'gear_sets.weapon_skins.pumpkin_bolt.type', says: ['Dragoon Crossbow - Pumpkin Bolt', 'Halloween Weapon Reforge'], from: FROM.halloween,
    },
    {
        id: 'skin-emerald', subject: 'Skins and gear', level: 'medium', checked: false,
        text: 'Which hero has the skin Emerald Socialite?',
        right: 'Enkidu', wrong: ['Gilgamesh', 'Nyanja', 'Cleo'],
        why: 'The skin came with version 1.2.0 in December 2026.',
        path: 'skins.enkidu_emerald_socialite', says: ['Emerald Socialite is a new character skin for Enkidu', 'Version 1.2.0 in-game Notice (captured 7 December 2026)'], from: FROM.v120,
    },
    {
        id: 'skin-soiree', subject: 'Skins and gear', level: 'medium', checked: false,
        text: 'Which hero has the skin Royal Soiree?',
        right: 'Gilgamesh', wrong: ['Enkidu', 'Demon King Atreus', 'Cleo'],
        why: 'The skin came with version 1.2.0 in December 2026.',
        path: 'skins.gilgamesh_royal_soiree', says: ['Royal Soiree is a character skin for Gilgamesh, added in Version 1.2.0.'], from: FROM.v120,
    },
    {
        id: 'skin-sugarspell', subject: 'Skins and gear', level: 'medium', checked: false,
        text: 'Which hero has the skin Sugarspell?',
        right: 'Rolla', wrong: ['Artemis', 'Helix', 'Nezha'],
        why: 'The skin came with version 1.2.0 in December 2026.',
        path: 'skins.rolla_sugarspell', says: ['Sugarspell is a new character skin for Rolla', 'Version 1.2.0 in-game Notice (captured 7 December 2026)'], from: FROM.v120,
    },
    {
        id: 'skin-godfather', subject: 'Skins and gear', level: 'medium', checked: false,
        text: 'Which hero has the Halloween skin Modern Godfather?',
        right: 'Phynx', wrong: ['Dracoola', 'Loki', 'Rick'],
        why: 'The skin came with the Halloween update of 2026.',
        path: 'skins.phynx_modern_godfather', says: ['Modern Godfather is a new Halloween skin for the character Phynx, added in the Halloween update'], from: FROM.halloween,
    },
    {
        id: 'reforge-candy', subject: 'Skins and gear', level: 'medium', checked: false,
        text: 'Which weapon is the Halloween reforge Hungry Candy Dragon for?',
        right: 'Griffin Claw', wrong: ['Dragoon Crossbow', 'Oracle Staff', 'Beam Staff'],
        why: 'The game calls it a Halloween Weapon Reforge.',
        path: 'gear_sets.weapon_skins.hungry_candy_dragon.type', says: ['Griffin Claw - Hungry Candy Dragon', 'Halloween Weapon Reforge'], from: FROM.halloween,
    },
    {
        id: 'dragoon-switch', subject: 'Skins and gear', level: 'medium', checked: false,
        text: 'For which gear set can you choose the old or the new version?',
        right: 'Dragoon Set', wrong: ['Griffin Set', 'Oracle Set', 'Destruction Set'],
        why: 'The set was changed in version 1.1.9, and you can switch back to the old one.',
        path: 'gear_sets.dragoon_set.old_and_new_version_switch', says: ['From Version 1.1.9', 'the Dragoon Set can be switched between its old version and its new (adjusted) version', 'This switch is stated for the Dragoon Set only'], from: FROM.v119,
    },

    // ── Runes ───────────────────────────────────────────────────────────────
    {
        id: 'rune-echo-scythe', subject: 'Runes', level: 'easy', checked: false,
        text: 'What do Echo Scythes do when they hit a wall?',
        right: 'They bounce off', wrong: ['They explode', 'They stick in it', 'They disappear'],
        why: 'From Legendary on, every bounce makes them bigger and stronger.',
        path: 'runes.etched_main_weapon', says: ['pierces enemies, bounces off walls 9 times', 'Legendary: Each [Echo Scythe] bounce deals 115% of previous bounce\'s DMG. Projectile size increases to 115%'], from: FROM.runes,
    },
    {
        id: 'rune-blessing', subject: 'Runes', level: 'medium', checked: false,
        text: 'Which of these is a Blessing Rune?',
        right: 'Guardian', wrong: ['Echo Scythe', 'Twin Meteors', 'Sprite\'s Awe'],
        why: 'Guardian lowers the damage you take, from Epic on.',
        path: 'runes.blessing_quality_guardian', says: ['Epic: DMG taken -5%', 'Guardian is a Blessing Rune'], from: FROM.runes,
    },
    {
        id: 'rune-healing-kind', subject: 'Runes', level: 'medium', checked: false,
        text: 'What kind of rune is Healing Sprite?',
        right: 'An Ability Rune', wrong: ['An Etched Rune', 'A Blessing Rune', 'An Enhancement Rune'],
        why: 'From Epic on, you start every battle with a Healing Sprite that heals you.',
        path: 'runes.healing_sprite', says: ['Healing Sprite (Ability rune', 'At Epic, you start with a Healing Sprite that heals you'], from: FROM.runes,
    },
    {
        id: 'strike-stronger', subject: 'Runes', level: 'medium', checked: false,
        text: 'Which rune build did version 1.2.0 make stronger?',
        right: 'Sword Strike', wrong: ['Meteor', 'Sprite', 'Circle'],
        why: 'Its Etched, Enhancement and Ability Runes all got stronger.',
        path: 'runes.sword_strike_build_balance_changes_version_1_2_0', says: ['Sword Strike build buffed: The build\'s Etched Runes, Enhancement Runes and Ability Runes are strengthened'], from: FROM.v120,
    },
    {
        id: 'rune-lucky-shadow', subject: 'Runes', level: 'medium', checked: false,
        text: 'The Blessing Rune Lucky Shadow raises Luck and what else?',
        right: 'Dodge', wrong: ['Attack speed', 'Critical damage', 'Healing'],
        why: 'From Epic on, this rune raises both.',
        path: 'runes.blessing_quality_lucky_shadow', says: ['Epic: Luck +5% and Dodge +2%', 'Lucky Shadow is a Blessing Rune.'], from: FROM.runes,
    },
    {
        id: 'rune-etched-shape', subject: 'Runes', level: 'medium', checked: false,
        text: 'Which shape do Etched Runes have on the Runes screen?',
        right: 'A diamond', wrong: ['A star', 'A circle', 'A hexagon'],
        why: 'Your three Etched Runes are in a row at the bottom of that screen.',
        path: 'runes.equip_slots.icon_shapes_and_screen_positions', says: ['Etched Runes: 3 diamond-shaped icons in a row at the BOTTOM CENTRE.'], from: FROM.runes,
    },

    // ── Mystlings ───────────────────────────────────────────────────────────
    {
        id: 'mystling-calf', subject: 'Mystlings', level: 'easy', checked: false,
        text: 'Which Mystling makes the earth shake when he runs?',
        right: 'Starhorn Calf', wrong: ['Dragon Gate Koi', 'Death Mage', 'Nian Beast'],
        why: 'He is a Legendary Mystling and came with version 1.2.0.',
        path: 'mystlings.starhorn_calf', says: ['Starhorn Calf is a Legendary Mystling, new in Version 1.2.0', 'When he runs, the earth shakes with him!'], from: FROM.v120,
    },
    {
        id: 'mystling-koi', subject: 'Mystlings', level: 'easy', checked: false,
        text: 'Which Mystling came to the game with a fishing event?',
        right: 'Dragon Gate Koi', wrong: ['Starhorn Calf', 'Death Mage', 'Nian Beast'],
        why: 'It is an Epic Mystling from Angler\'s Bounty in September 2026.',
        path: 'mystlings.dragon_gate_koi', says: ['Dragon Gate Koi is an Epic Mystling that arrived with Angler\'s Bounty Special Edition', 'event period 19 September 2026'], from: FROM.v119,
    },
    {
        id: 'meeseeks', subject: 'Mystlings', level: 'easy', checked: false,
        text: 'What is Mr. Meeseeks in Archero 2?',
        right: 'A Mystling', wrong: ['A hero', 'A weapon', 'A boss'],
        why: 'He is a Legendary Mystling from the event with Rick and Morty.',
        path: 'collaborations.rick_and_morty_meeseeks', says: ['Mr. Meeseeks is a Legendary Mystling debuting in the Rick and Morty collab.'], from: FROM.collab,
    },
    {
        id: 'mystling-autocast', subject: 'Mystlings', level: 'medium', checked: false,
        text: 'What can you let Mystlings do by themselves since Halloween 2026?',
        right: 'Use their active skill in PvE', wrong: ['Hatch new eggs', 'Collect your Hunt rewards', 'Fight in the Arena alone'],
        why: 'It is an option, so you do not have to tap the skill every time.',
        path: 'mystlings.active_skill_auto_cast', says: ['active Mystling skills can now be set to auto-cast in PvE battles, cutting down on repetitive taps', 'The notice calls it an option.'], from: FROM.halloween,
    },
    {
        id: 'calf-aspect', subject: 'Mystlings', level: 'hard', checked: false,
        text: 'Which Aspect does the Mystling Starhorn Calf have?',
        right: 'Undead', wrong: ['Nature', 'Monster', 'Demon'],
        why: 'On the Mystling screen you find him under Undead.',
        path: 'mystlings.starhorn_calf', says: ['Aspect: Undead (its tile is on the Undead tab of the Mystling screen'], from: FROM.mystling,
    },
    {
        id: 'calf-stomp', subject: 'Mystlings', level: 'hard', checked: false,
        text: 'What does the Starhorn Calf\'s Fissure Stomp do, besides damage?',
        right: 'It paralyzes enemies', wrong: ['It freezes enemies', 'It burns enemies', 'It poisons enemies'],
        why: 'That lasts only a moment. Before it, the Calf charges at the enemy with the most HP.',
        path: 'mystlings.starhorn_calf', says: ['Charges at enemy with highest current HP on the map', '[Fissure Stomp] deals Main Weapon DMG equal to 1600% of character ATK to enemies within 4m radius of target and inflicts 0.8s of forced paralysis.'], from: FROM.mystling,
    },

    // ── Arena ───────────────────────────────────────────────────────────────
    {
        id: 'rumble-squad', subject: 'Arena', level: 'easy', checked: false,
        text: 'Which mode did version 1.2.0 add to the Rumble Ladder?',
        right: 'Rumble Squad', wrong: ['Football Rumble', 'Free-for-All', 'Hero Arena'],
        why: 'It came with the new season on 21 December 2026.',
        path: 'game_modes.arena.rumble_squad', says: ['Version 1.2.0 in-game Notice', 'The Rumble Ladder gets a new mode: Rumble Squad, launching with the new season on December 21!'], from: FROM.v120,
    },
    {
        id: 'cup-timer', subject: 'Arena', level: 'easy', checked: false,
        text: 'When does the timer stop in a stage of the All-Star Cup?',
        right: 'While you choose a boss', wrong: ['While you stand still', 'While you have a shield', 'While you pick up a heart'],
        why: 'So you can choose without a rush.',
        path: 'game_modes.arena.all_star_cup_battle_changes', says: ['In All-Star Cup and Mega All-Star Cup', 'the stage timer pauses while you are selecting a Boss'], from: FROM.patch,
    },
    {
        id: 'arena-after-bronze', subject: 'Arena', level: 'medium', checked: false,
        text: 'Which tier comes after Bronze in the standard Arena?',
        right: 'Gold', wrong: ['Silver', 'Iron', 'Diamond'],
        why: 'There is no Silver in this Arena. After Gold comes Diamond.',
        path: 'game_modes.arena.main_arena_tiers', says: ['8 tiers, low to high: Bronze, Gold, Diamond, Master'], from: FROM.v119,
    },
    {
        id: 'arena-top', subject: 'Arena', level: 'medium', checked: false,
        text: 'What is the highest tier in the standard Arena?',
        right: 'Supreme II', wrong: ['Supreme I', 'Master', 'Transcendant II'],
        why: 'The Arena has 8 tiers, and Supreme II is the last one.',
        path: 'game_modes.arena.main_arena_tiers', says: ['8 tiers, low to high', 'Transcendant II, Supreme I, Supreme II. Supreme II is the top tier.'], from: FROM.v119,
    },
    {
        id: 'football-own-goals', subject: 'Arena', level: 'medium', checked: false,
        text: 'What do too many own goals cost you in Football Rumble?',
        right: 'Cred Score', wrong: ['Charm', 'Energy', 'Gold'],
        why: 'When your Cred Score is low, there are more penalties.',
        path: 'game_modes.arena.football_rumble', says: ['scoring 3 or more own goals in a single match costs you Cred Score, and once your Cred Score is low further penalties are applied'], from: FROM.v119,
    },
    {
        id: 'rumble-charm', subject: 'Arena', level: 'medium', checked: false,
        text: 'Who do you see at the start of a Rumble Ladder match?',
        right: 'The 3 players with the most Charm', wrong: ['The 3 players with the most power', 'The winner of the last match', 'The 3 newest players'],
        why: 'A short animation shows them. New looks raise your Charm.',
        path: 'game_modes.arena.rumble_match_intro_charm', says: ['at the start of a Rumble Ladder match the three players with the highest Charm are shown in an intro animation', 'Charm is raised by obtaining designated appearances'], from: FROM.v119,
    },
    {
        id: 'arena-twice', subject: 'Arena', level: 'hard', checked: false,
        text: 'You beat the same player twice in a day in the standard Arena. What then?',
        right: 'They are no longer suggested to you', wrong: ['You get double points', 'They get a free attack on you', 'You must wait for an hour'],
        why: 'When you refresh the list of opponents, that player is not recommended again.',
        path: 'game_modes.arena.main_arena_repeat_opponent_filter', says: ['after you beat the same opponent twice in one day in the standard Arena (Main Arena), that player is no longer recommended when you refresh the challenge list'], from: FROM.v119,
    },

    // ── Other modes ─────────────────────────────────────────────────────────
    {
        id: 'battle-speed', subject: 'Other modes', level: 'easy', checked: false,
        text: 'What is the fastest battle speed the game offers?',
        right: '3x', wrong: ['2x', '5x', '10x'],
        why: 'Where you can speed up a battle, you can choose 1.5x, 2x or 3x.',
        path: 'game_modes.in_run.battle_speed_tiers', says: ['the modes that offer a speed-up run at exactly 1.5x, 2x and 3x'], from: FROM.patch,
    },
    {
        id: 'airship-bounty', subject: 'Other modes', level: 'easy', checked: false,
        text: 'Someone raided your Personal Airship. What can you do?',
        right: 'Put a bounty on them', wrong: ['Send their airship home', 'Block them for a week', 'Ask the merchants for help'],
        why: 'A bounty on the opponent is your way to strike back.',
        path: 'game_modes.airship_trade.escort_and_wanted', says: ['If your Personal Airship is raided, place a bounty on the opponent and strike back!'], from: FROM.airship,
    },
    {
        id: 'airship-cabins', subject: 'Other modes', level: 'medium', checked: false,
        text: 'What do guild members compete for in Guild Trade?',
        right: 'Cabin slots', wrong: ['Landing spots', 'Engine parts', 'Trade licenses'],
        why: 'Guild Trade is the part of Airship Trade that you play with your guild.',
        path: 'game_modes.airship_trade.guild_trade', says: ['Guild Trade is part 1 of Airship Trade', 'Work with Guild members, compete for cabin slots'], from: FROM.airship,
    },
    {
        id: 'shield-order', subject: 'Other modes', level: 'hard', checked: false,
        text: 'Several of your shields can block a hit. Which one is used first?',
        right: 'The one with the least time left', wrong: ['The one with the most time left', 'All of them at the same time', 'You choose one yourself'],
        why: 'That is the one that would end first anyway.',
        path: 'game_modes.in_run.blocking_shield_order', says: ['When multiple blocking shields are active at once, the one with the shortest remaining duration is consumed first.'], from: FROM.patch,
    },
    {
        id: 'bleed-stats', subject: 'Other modes', level: 'hard', checked: false,
        text: 'Which damage got its own line in the battle stats with version 1.2.0?',
        right: 'Bleed damage', wrong: ['Poison damage', 'Sprite damage', 'Circle damage'],
        why: 'Before that, it was counted under other damage.',
        path: 'characters.phynx.bleed_dmg_changes_1_2_0', says: ['Version 1.2.0 (in-game Notice captured 7 December 2026)', 'battle damage stats now list [Bleed DMG] separately — previously it was counted under other damage'], from: FROM.v120,
    },

    // ── Events ──────────────────────────────────────────────────────────────
    {
        id: 'halloween-event', subject: 'Events', level: 'easy', checked: false,
        text: 'What was the Halloween event of 2026 called?',
        right: 'Pumpkin Rhapsody', wrong: ['Pumpkin Nightmare', 'Midnight Masquerade', 'Haunted Harvest'],
        why: 'It ran from 31 October to 13 November 2026.',
        path: 'game_modes.events.pumpkin_rhapsody', says: ['Pumpkin Rhapsody is the Halloween special event in Archero 2, which ran from 31 October 2026 to 13 November 2026'], from: FROM.halloween,
    },
    {
        id: 'halloween-game', subject: 'Events', level: 'easy', checked: false,
        text: 'Which game for prizes was open during the Halloween event of 2026?',
        right: 'Pumpkin Pinball', wrong: ['Pumpkin Bowling', 'Pumpkin Golf', 'Pumpkin Darts'],
        why: 'You could win Starcores and artifacts there.',
        path: 'game_modes.events.pumpkin_pinball', says: ['Pumpkin Pinball was open for a limited time during the Halloween event', 'with Tidal Starcore, Razor Starcores and Rare Mythic Artifacts up for grabs'], from: FROM.halloween,
    },
    {
        id: 'ghost-trial', subject: 'Events', level: 'easy', checked: false,
        text: 'What do you have to do to shoot in the event Ghost Trial?',
        right: 'Stop moving', wrong: ['Jump', 'Shake your phone', 'Catch a ghost first'],
        why: 'Your arrows then turn into a squad of ghosts.',
        path: 'game_modes.events.ghost_trial', says: ['stop moving to shoot, and turn arrows into a ghost squad'], from: FROM.halloween,
    },
    {
        id: 'hero-arena', subject: 'Events', level: 'easy', checked: false,
        text: 'How do the heroes fight in the event Hero Arena?',
        right: 'By themselves, in turns', wrong: ['All at once, and you steer them', 'Only with their bare hands', 'In a race against the clock'],
        why: 'You choose the team and its formation. The battle runs by itself.',
        path: 'game_modes.events.hero_arena', says: ['assemble a team of characters, set up the lineup and its formation paths, and let them take turns in automatic battles'], from: FROM.halloween,
    },

    // ── Guild ───────────────────────────────────────────────────────────────
    {
        id: 'gala-mvp', subject: 'Guild', level: 'easy', checked: false,
        text: 'Who is named every week at the Starlight Gala of a guild?',
        right: 'The guild MVP', wrong: ['A new guild leader', 'The next guild boss', 'The newest member'],
        why: 'It depends on what each member did for the guild in the past week.',
        path: 'guild.starlight_gala.overview', says: ['Starlight Gala is a weekly guild feature', 'Winners are picked from each member\'s activity and contribution over the past week', 'one member is named guild MVP'], from: FROM.patch,
    },
    {
        id: 'frenzy-challenge', subject: 'Guild', level: 'easy', checked: false,
        text: 'What is the Frenzy Challenge?',
        right: 'The hardest level of the Guild Raid', wrong: ['A fishing contest', 'A skill of Thor', 'A tier in the Arena'],
        why: 'It is the highest difficulty of the Guild Raid, with more rewards.',
        path: 'guild.guild_raid.difficulty_tiers', says: ['Frenzy Challenge, added in 1.1.7, is Guild Raid\'s highest difficulty tier', 'for more rewards'], from: FROM.notes117,
    },
    {
        id: 'guild-gifts', subject: 'Guild', level: 'medium', checked: false,
        text: 'What can you do with Normal gifts in the Gift List, but not with Premium?',
        right: 'Claim them all at once', wrong: ['Sell them for gold', 'Send them to another guild', 'Open them a second time'],
        why: 'You can also send all Normal gifts at once. Premium gifts go one at a time.',
        path: 'guild.gift_list_and_my_gifts', says: ['[Gift List] and [My Gifts] have two categories, Normal and Premium', 'Normal gifts support Claim All and Send All; Premium gifts are still handled one at a time.'], from: FROM.v120,
    },
    {
        id: 'raid-practice', subject: 'Guild', level: 'medium', checked: false,
        text: 'What did the Guild Raid get with the Halloween update of 2026?',
        right: 'A practice mode', wrong: ['Fights between two guilds', 'A shop of its own', 'A night mode'],
        why: 'There you can learn the fight and try out lineups before the real one.',
        path: 'guild.guild_raid.practice_mode', says: ['Since the Halloween update (in-game Notice captured 3 November 2026', 'Guild Raid has a practice mode for learning battle mechanics and trying out lineups before the real challenge'], from: FROM.halloween,
    },
    {
        id: 'raid-auto-start', subject: 'Guild', level: 'hard', checked: false,
        text: 'Nobody starts the Guild Raid in its first 24 hours. What happens?',
        right: 'It starts when a member opens its page', wrong: ['There is no raid this time', 'Only the leader can still start it', 'It starts by itself at midnight'],
        why: 'The next member who opens the Guild Raid screen starts it automatically.',
        path: 'guild.guild_raid.first_time_auto_open', says: ['if no one starts a raid within 24 hours of the current event cycle, the next member to open the Guild Raid screen starts one automatically'], from: FROM.v119,
    },
];

module.exports = { QUESTIONS };
