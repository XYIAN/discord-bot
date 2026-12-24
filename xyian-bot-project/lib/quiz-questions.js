'use strict';

// ── The questions of the quiz ───────────────────────────────────────────────
// Only facts from official notices and from screens in the game. No advice, no opinions,
// no prices, and no numbers that change with a season or an event.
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
//           38, so ours stay under that.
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
        right: 'Monkey Mirages', wrong: ['Tiger Spirits', 'Cloud Dragons', 'Stone Soldiers'],
        why: 'He has three of them from the start, and they are permanent.',
        path: 'characters.wukong.skill_levels.1', says: ['Summons 3 permanent [Monkey Mirages] after entering battle.'], from: FROM.heroSep,
    },
    {
        id: 'artemis-animal', subject: 'Heroes', level: 'easy', checked: false,
        text: 'Which animal helps Artemis in battle?',
        right: 'A hawk', wrong: ['A wolf', 'A bear', 'A snake'],
        why: 'A Hawk Sprite is there from the start and attacks the nearest enemy.',
        path: 'characters.artemis.skill_levels.1', says: ['Summons 1 [Hawk Sprite] upon entering battle: Auto-attacks the nearest enemy'], from: FROM.heroSep,
    },
    {
        id: 'morty-cannons', subject: 'Heroes', level: 'easy', checked: false,
        text: 'What does Morty summon with his skill Aw Geez Adventure?',
        right: 'Drone Cannons', wrong: ['Robot Dogs', 'Fire Towers', 'Snow Golems'],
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
        id: 'rick-morty-rarity', subject: 'Heroes', level: 'easy', checked: false,
        text: 'Which rarity is the hero Rick?',
        right: 'Legendary', wrong: ['Common', 'Rare', 'Epic'],
        why: 'The notice about Rick and Morty in the game calls him Legendary.',
        path: 'characters.rick.note', says: ['Rarity: Legendary per the in-game \'Collaboration Event Preview\' Notice'], from: FROM.collab,
    },
    {
        id: 'hero-max-stars', subject: 'Heroes', level: 'easy', checked: false,
        text: 'How many stars can a Legendary hero have at most?',
        right: '8 stars', wrong: ['5 stars', '6 stars', '10 stars'],
        why: 'The screen of the hero shows a row of 8 stars under the name.',
        path: 'star_system.max_stars', says: ['A hero (character) goes up to 8 stars.', '(all Legendary), captured 30 September 2026, each show a row of 8 star slots under the hero\'s name'], from: FROM.heroSep,
    },
    {
        id: 'artemis-skill', subject: 'Heroes', level: 'medium', checked: false,
        text: 'What is the skill of Artemis called?',
        right: 'Silvermoon Hunt', wrong: ['Hadean Blessing', 'Ember Throne', 'Frostsinger'],
        why: 'With this skill, a Hawk Sprite fights for her and marks enemies.',
        path: 'characters.artemis', says: ['"skill_name":"Silvermoon Hunt"', 'Summons 1 [Hawk Sprite] upon entering battle: Auto-attacks the nearest enemy, dealing 60% of character ATK DMG and applying [Hunt Mark].'], from: FROM.heroSep,
    },
    {
        id: 'rick-invention', subject: 'Heroes', level: 'medium', checked: false,
        text: 'Which of these is one of Rick\'s inventions?',
        right: 'Mini Black Hole', wrong: ['Laser Hat', 'Time Rocket', 'Clone Machine'],
        why: 'His three inventions are Freeze Ray, Mini Black Hole and Neutrino Bomb.',
        path: 'characters.rick.skill_levels.1', says: ['1 of the following 3 inventions', '[Freeze Ray]', '[Mini Black Hole]', '[Neutrino Bomb]'], from: FROM.heroSep,
    },
    {
        id: 'morty-waves', subject: 'Heroes', level: 'medium', checked: false,
        text: 'What do the Morty Waves do for allies near Morty?',
        right: 'They remove a debuff', wrong: ['They give a shield', 'They refill Energy', 'They bring more gold'],
        why: 'Every few seconds, a wave takes one debuff off each ally close to him.',
        path: 'characters.morty.skill_levels.1', says: ['[Morty Waves]: Every 3s, cleanses 1 debuff from each ally within 2 meters'], from: FROM.heroSep,
    },
    {
        id: 'gilgamesh-circles', subject: 'Heroes', level: 'medium', checked: false,
        text: 'What do the Dominion Blades of Gilgamesh count as?',
        right: 'Circles', wrong: ['Sprites', 'Meteors', 'Sword Strikes'],
        why: 'They fly in a circle around him, and the damage they do is Circle damage.',
        path: 'characters.gilgamesh.skill_levels.1', says: ['to orbit character, dealing Circle DMG', '[Dominion Blades] count as Circles.'], from: FROM.heroDec,
    },
    {
        id: 'enkidu-courage', subject: 'Heroes', level: 'medium', checked: false,
        text: 'What gets stronger with each Courage stack of Enkidu?',
        right: 'Damage to bosses', wrong: ['Healing from hearts', 'Attack speed', 'Dodge'],
        why: 'Each stack adds damage to bosses. Boulder Toss can give a new one.',
        path: 'characters.enkidu.skill_levels.1', says: ['Each [Courage] stack increases character DMG to Bosses', '[Boulder Toss]', 'chance to gain 1 [Courage] stacks'], from: FROM.heroDec,
    },
    {
        id: 'skill-level-3', subject: 'Heroes', level: 'medium', checked: false,
        text: 'How many stars does a hero need for skill level 3?',
        right: '5 stars', wrong: ['3 stars', '4 stars', '6 stars'],
        why: 'Skill level 2 comes at 2 stars, level 3 at 5 stars and level 4 at 8 stars.',
        path: 'star_system.skill_level_unlocks', says: ['Skill Lv2 at 2 stars, Skill Lv3 at 5 stars, Skill Lv4 at 8 stars.'], from: FROM.heroSep,
    },
    {
        id: 'artemis-mark', subject: 'Heroes', level: 'hard', checked: false,
        text: 'What happens to an enemy with the Hunt Mark of Artemis?',
        right: 'It takes more Sprite damage', wrong: ['It moves more slowly', 'It drops more gold', 'It cannot use skills'],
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
        id: 'rick-phoenix', subject: 'Heroes', level: 'hard', checked: false,
        text: 'What does Rick get from his Phoenix Protocol?',
        right: 'One extra revival', wrong: ['A shield for 10 seconds', 'Three free skills', 'Double attack speed'],
        why: 'It starts at 50 Wired stacks and lets him come back one more time.',
        path: 'characters.rick.skill_levels.4', says: ['At 50 [Wired] stacks, activates [Phoenix Protocol], granting 1 extra revival.'], from: FROM.heroSep,
    },

    // ── Skins and gear ──────────────────────────────────────────────────────
    {
        id: 'skin-galepaw', subject: 'Skins and gear', level: 'easy', checked: false,
        text: 'Which hero has the skin Galepaw Wanderer?',
        right: 'Nyanja', wrong: ['Thor', 'Cleo', 'Alex'],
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
        id: 'skin-soiree', subject: 'Skins and gear', level: 'medium', checked: false,
        text: 'Which hero has the skin Royal Soiree?',
        right: 'Gilgamesh', wrong: ['Enkidu', 'Rolla', 'Loki'],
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
        id: 'reforge-pumpkin', subject: 'Skins and gear', level: 'medium', checked: false,
        text: 'Which weapon is the Halloween reforge Pumpkin Bolt for?',
        right: 'Dragoon Crossbow', wrong: ['Griffin Claw', 'Oracle Staff', 'Beam Staff'],
        why: 'The game calls it a Halloween Weapon Reforge.',
        path: 'gear_sets.weapon_skins.pumpkin_bolt.type', says: ['Dragoon Crossbow - Pumpkin Bolt', 'Halloween Weapon Reforge'], from: FROM.halloween,
    },
    {
        id: 'dragoon-switch', subject: 'Skins and gear', level: 'medium', checked: false,
        text: 'For which gear set can you choose the old or the new version?',
        right: 'Dragoon Set', wrong: ['Decisiveness Set', 'Destruction Set', 'Echo Set'],
        why: 'The set was changed in version 1.1.9, and you can switch back to the old one.',
        path: 'gear_sets.dragoon_set.old_and_new_version_switch', says: ['From Version 1.1.9', 'the Dragoon Set can be switched between its old version and its new (adjusted) version', 'This switch is stated for the Dragoon Set only'], from: FROM.v119,
    },

    // ── Runes ───────────────────────────────────────────────────────────────
    {
        id: 'rune-guardian', subject: 'Runes', level: 'easy', checked: false,
        text: 'What does the Blessing Rune Guardian do for you?',
        right: 'You take less damage', wrong: ['You run faster', 'You find more gold', 'You shoot more arrows'],
        why: 'From Epic on, it lowers the damage you take.',
        path: 'runes.blessing_quality_guardian', says: ['Epic: DMG taken -5%', 'Guardian is a Blessing Rune'], from: FROM.runes,
    },
    {
        id: 'rune-healing-sprite', subject: 'Runes', level: 'easy', checked: false,
        text: 'What happens when your Healing Sprite attacks?',
        right: 'You get some HP back', wrong: ['The enemy falls asleep', 'You get a shield', 'You move faster'],
        why: 'With the rune at Epic, you start every battle with a Healing Sprite.',
        path: 'runes.ability_sprites', says: ['Epic: Start with a Healing Sprite that heals character for small amount of HP when it attacks'], from: FROM.runes,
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
        right: 'A diamond', wrong: ['A star', 'A circle', 'A heart'],
        why: 'Your three Etched Runes are in a row at the bottom of that screen.',
        path: 'runes.equip_slots.icon_shapes_and_screen_positions', says: ['Etched Runes: 3 diamond-shaped icons in a row at the BOTTOM CENTRE.'], from: FROM.runes,
    },
    {
        id: 'rune-echo-scythe', subject: 'Runes', level: 'hard', checked: false,
        text: 'What do Echo Scythes do when they hit a wall?',
        right: 'They bounce off', wrong: ['They explode', 'They stick in it', 'They disappear'],
        why: 'From Legendary on, every bounce makes them bigger and stronger.',
        path: 'runes.etched_main_weapon', says: ['pierces enemies, bounces off walls 9 times', 'Legendary: Each [Echo Scythe] bounce deals 115% of previous bounce\'s DMG. Projectile size increases to 115%'], from: FROM.runes,
    },

    // ── Mystlings and artifacts ─────────────────────────────────────────────
    {
        id: 'mystling-calf', subject: 'Mystlings and artifacts', level: 'easy', checked: false,
        text: 'Which Mystling makes the earth shake when he runs?',
        right: 'Starhorn Calf', wrong: ['Dragon Gate Koi', 'Moss Turtle', 'Death Mage'],
        why: 'He is a Legendary Mystling and came with version 1.2.0.',
        path: 'mystlings.starhorn_calf', says: ['Starhorn Calf is a Legendary Mystling, new in Version 1.2.0', 'When he runs, the earth shakes with him!'], from: FROM.v120,
    },
    {
        id: 'mystling-koi', subject: 'Mystlings and artifacts', level: 'easy', checked: false,
        text: 'Which Mystling came to the game with a fishing event?',
        right: 'Dragon Gate Koi', wrong: ['Starhorn Calf', 'Moss Turtle', 'Death Mage'],
        why: 'It is an Epic Mystling from Angler\'s Bounty in September 2026.',
        path: 'mystlings.dragon_gate_koi', says: ['Dragon Gate Koi is an Epic Mystling that arrived with Angler\'s Bounty Special Edition', 'event period 19 September 2026'], from: FROM.v119,
    },
    {
        id: 'meeseeks', subject: 'Mystlings and artifacts', level: 'easy', checked: false,
        text: 'What is Mr. Meeseeks in Archero 2?',
        right: 'A Mystling', wrong: ['A hero', 'A weapon', 'A boss'],
        why: 'He is a Legendary Mystling from the event with Rick and Morty.',
        path: 'collaborations.rick_and_morty_meeseeks', says: ['Mr. Meeseeks is a Legendary Mystling debuting in the Rick and Morty collab.'], from: FROM.collab,
    },
    {
        id: 'mystling-autocast', subject: 'Mystlings and artifacts', level: 'medium', checked: false,
        text: 'What can Mystlings do by themselves since Halloween 2026?',
        right: 'Use their active skill in PvE', wrong: ['Collect gold while you sleep', 'Bring you back to life', 'Fight in the Arena alone'],
        why: 'It is an option, so you do not have to tap the skill every time.',
        path: 'mystlings.active_skill_auto_cast', says: ['active Mystling skills can now be set to auto-cast in PvE battles, cutting down on repetitive taps', 'The notice calls it an option.'], from: FROM.halloween,
    },
    {
        id: 'calf-aspect', subject: 'Mystlings and artifacts', level: 'hard', checked: false,
        text: 'Which Aspect does the Mystling Starhorn Calf have?',
        right: 'Undead', wrong: ['Nature', 'Monster', 'Demon'],
        why: 'On the Mystling screen you find him under Undead.',
        path: 'mystlings.starhorn_calf', says: ['Aspect: Undead (its tile is on the Undead tab of the Mystling screen'], from: FROM.mystling,
    },
    {
        id: 'artifact-mythic', subject: 'Mystlings and artifacts', level: 'hard', checked: false,
        text: 'Which of these Anniversary Artifacts is Mythic?',
        right: 'Tablet of Destiny', wrong: ['Shattered Lapis Horn', 'Rejuvenation Herb', 'Cedar Bough'],
        why: 'The horn is Legendary, the herb is Epic and the bough is Rare.',
        path: 'collectibles.anniversary_artifact_series', says: ['Tablet of Destiny (Mythic), Shattered Lapis Horn (Legendary), Rejuvenation Herb (Epic) and Cedar Bough (Rare)'], from: FROM.v120,
    },

    // ── Arena ───────────────────────────────────────────────────────────────
    {
        id: 'arena-lowest', subject: 'Arena', level: 'easy', checked: false,
        text: 'What is the lowest tier in the Arena?',
        right: 'Bronze', wrong: ['Iron', 'Silver', 'Wood'],
        why: 'After Bronze comes Gold. There is no Silver in this Arena.',
        path: 'game_modes.arena.main_arena_tiers', says: ['8 tiers, low to high: Bronze, Gold, Diamond, Master'], from: FROM.v119,
    },
    {
        id: 'arena-top', subject: 'Arena', level: 'medium', checked: false,
        text: 'What is the highest tier in the Arena?',
        right: 'Supreme II', wrong: ['Master', 'Diamond', 'Transcendant II'],
        why: 'The Arena has 8 tiers, and Supreme II is the last one.',
        path: 'game_modes.arena.main_arena_tiers', says: ['8 tiers, low to high', 'Transcendant II, Supreme I, Supreme II. Supreme II is the top tier.'], from: FROM.v119,
    },
    {
        id: 'football-own-goals', subject: 'Arena', level: 'medium', checked: false,
        text: 'What do 3 own goals in one Football Rumble match cost you?',
        right: 'Cred Score', wrong: ['Gems', 'Energy', 'An Arena tier'],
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
        id: 'cup-timer', subject: 'Arena', level: 'hard', checked: false,
        text: 'When does the timer stop in a stage of the All-Star Cup?',
        right: 'While you choose a boss', wrong: ['While you stand still', 'While you have a shield', 'While you pick up a heart'],
        why: 'So you can choose without a rush.',
        path: 'game_modes.arena.all_star_cup_battle_changes', says: ['In All-Star Cup and Mega All-Star Cup', 'the stage timer pauses while you are selecting a Boss'], from: FROM.patch,
    },
    {
        id: 'arena-twice', subject: 'Arena', level: 'hard', checked: false,
        text: 'You beat the same Arena opponent twice in a day. What then?',
        right: 'The list stops offering them', wrong: ['You get double points', 'They lose a tier', 'You must wait for an hour'],
        why: 'When you refresh the list, that player is not recommended again.',
        path: 'game_modes.arena.main_arena_repeat_opponent_filter', says: ['after you beat the same opponent twice in one day in the standard Arena (Main Arena), that player is no longer recommended when you refresh the challenge list'], from: FROM.v119,
    },
    {
        id: 'nian-beast', subject: 'Arena', level: 'hard', checked: false,
        text: 'Version 1.1.9 fixed the flame trail of the boss Nian Beast. In which mode?',
        right: 'All-Star Cup', wrong: ['Umbral Tempest', 'Airship Trade', 'Magic Plant Defense'],
        why: 'He is a boss in the All-Star Cup and in the Mega All-Star Cup.',
        path: 'game_modes.arena.nian_beast_boss', says: ['Nian Beast is a boss that appears in All-Star Cup and Mega All-Star Cup.', 'fixed an issue where the Nian Beast boss\'s flame trail was not cleared'], from: FROM.v119,
    },

    // ── Other modes ─────────────────────────────────────────────────────────
    {
        id: 'trade-raids', subject: 'Other modes', level: 'easy', checked: false,
        text: 'Whose airships do you attack in the Trade Raids?',
        right: 'Those of other players', wrong: ['Those of sea monsters', 'Those of pirates', 'Those of your own guild'],
        why: 'Trade Raids are PvP battles. Beat the guards and take the cargo.',
        path: 'game_modes.airship_trade.trade_raids', says: ['Find other players\' Guild or Personal Airships on the trade map and start PVP battles. Defeat the guards to loot their cargo!'], from: FROM.airship,
    },
    {
        id: 'again-button', subject: 'Other modes', level: 'easy', checked: false,
        text: 'What does the Again button on the pause screen do?',
        right: 'It starts a new try', wrong: ['It gives your last skill again', 'It shows the last fight again', 'It fills up your HP'],
        why: 'A new try costs Energy or a Ticket.',
        path: 'game_modes.in_run.again_button', says: ['The pause screen has an \'Again\' button', 'it lets you retry by spending Energy or a Ticket'], from: FROM.v119,
    },
    {
        id: 'battle-speed', subject: 'Other modes', level: 'easy', checked: false,
        text: 'What is the fastest battle speed you can choose?',
        right: '3x', wrong: ['2x', '5x', '10x'],
        why: 'Where you can speed up a battle, you can choose 1.5x, 2x or 3x.',
        path: 'game_modes.in_run.battle_speed_tiers', says: ['the modes that offer a speed-up run at exactly 1.5x, 2x and 3x'], from: FROM.patch,
    },
    {
        id: 'tempest-class', subject: 'Other modes', level: 'easy', checked: false,
        text: 'Which of these is a class in Umbral Tempest?',
        right: 'Druid', wrong: ['Ninja', 'Pirate', 'Knight'],
        why: 'Ranger, Alchemist and Diviner are classes there too.',
        path: 'umbral_tempest.classes', says: ['Umbral Tempest has its own CLASSES — Ranger, Alchemist, Druid, Diviner'], from: FROM.patch,
    },
    {
        id: 'training-ground', subject: 'Other modes', level: 'easy', checked: false,
        text: 'What is the Training Ground for?',
        right: 'Testing your damage', wrong: ['Hatching Mystlings', 'Trading gear', 'Meeting your guild'],
        why: 'Since version 1.2.0 you can also test it on bosses and elite monsters.',
        path: 'game_modes.training_ground', says: ['a place for damage testing', 'Training Ground adds bosses and elite monsters for sustained damage testing.', 'Version 1.2.0'], from: FROM.v120,
    },
    {
        id: 'airship-cargo', subject: 'Other modes', level: 'medium', checked: false,
        text: 'What brings better rewards for your Personal Airship?',
        right: 'Cargo of a higher quality', wrong: ['A flight at night', 'A bigger crew', 'A faster ship'],
        why: 'You can refresh the quality of the cargo.',
        path: 'game_modes.airship_trade.personal_trade', says: ['Send out your Personal Airship and refresh cargo quality freely. Higher quality means better transport rewards!'], from: FROM.airship,
    },
    {
        id: 'airship-bounty', subject: 'Other modes', level: 'medium', checked: false,
        text: 'Someone raided your Personal Airship. What can you do?',
        right: 'Put a bounty on them', wrong: ['Take their hero', 'Block them for a week', 'Get all your cargo back at once'],
        why: 'A bounty on the opponent is your way to strike back.',
        path: 'game_modes.airship_trade.escort_and_wanted', says: ['If your Personal Airship is raided, place a bounty on the opponent and strike back!'], from: FROM.airship,
    },
    {
        id: 'trading-post', subject: 'Other modes', level: 'hard', checked: false,
        text: 'Where do you bring the cargo in Guild Trade?',
        right: 'To the Central Trading Post', wrong: ['To the Guild Merchant', 'To the Sky Tower', 'To the Island Store'],
        why: 'Your guild protects the cargo on the way there.',
        path: 'game_modes.airship_trade.guild_trade', says: ['Work with Guild members, compete for cabin slots, and escort cargo to the Central Trading Post'], from: FROM.airship,
    },
    {
        id: 'shield-order', subject: 'Other modes', level: 'hard', checked: false,
        text: 'You have several blocking shields. Which one is used first?',
        right: 'The one with the least time left', wrong: ['The one with the most time left', 'All of them at the same time', 'You choose one yourself'],
        why: 'That is the one that would end first anyway.',
        path: 'game_modes.in_run.blocking_shield_order', says: ['When multiple blocking shields are active at once, the one with the shortest remaining duration is consumed first.'], from: FROM.patch,
    },

    // ── Events ──────────────────────────────────────────────────────────────
    {
        id: 'halloween-event', subject: 'Events', level: 'easy', checked: false,
        text: 'What was the Halloween event of 2026 called?',
        right: 'Pumpkin Rhapsody', wrong: ['Candy Nightmare', 'Midnight Masquerade', 'Haunted Harvest'],
        why: 'It ran from 31 October to 13 November 2026.',
        path: 'game_modes.events.pumpkin_rhapsody', says: ['Pumpkin Rhapsody is the Halloween special event in Archero 2, which ran from 31 October 2026 to 13 November 2026'], from: FROM.halloween,
    },
    {
        id: 'anniversary-years', subject: 'Events', level: 'easy', checked: false,
        text: 'Which birthday did Archero 2 celebrate in December 2026?',
        right: 'The 2nd', wrong: ['The 1st', 'The 4th', 'The 5th'],
        why: 'That is why the celebration is called "Two Years Together".',
        path: 'game_modes.events.second_anniversary_celebration', says: ['The 2nd Anniversary Celebration [Two Years Together]', 'Duration: 12 December 2026'], from: FROM.v120,
    },
    {
        id: 'ghost-trial', subject: 'Events', level: 'easy', checked: false,
        text: 'What do you have to do to shoot in the event Ghost Trial?',
        right: 'Stop moving', wrong: ['Jump', 'Shake your phone', 'Catch a ghost first'],
        why: 'Your arrows then turn into a squad of ghosts.',
        path: 'game_modes.events.ghost_trial', says: ['stop moving to shoot, and turn arrows into a ghost squad'], from: FROM.halloween,
    },
    {
        id: 'gilgamesh-event', subject: 'Events', level: 'medium', checked: false,
        text: 'In which event could you get Gilgamesh in December 2026?',
        right: 'Celestial Dominion', wrong: ['Treasure Rush', 'Timed Hunt', 'Calamity Rift'],
        why: 'The Celestial Dominion Summon Event was part of the 2nd anniversary.',
        path: 'game_modes.events.celestial_dominion_summon_event', says: ['The Celestial Dominion Summon Event is where Gilgamesh comes from.', '2nd Anniversary Celebration', '19 December 2026'], from: FROM.v120,
    },
    {
        id: 'hero-arena', subject: 'Events', level: 'medium', checked: false,
        text: 'How do the heroes fight in the event Hero Arena?',
        right: 'By themselves, in turns', wrong: ['All at once, and you steer them', 'Only with their bare hands', 'In a race against the clock'],
        why: 'You choose the team and its formation. The battle runs by itself.',
        path: 'game_modes.events.hero_arena', says: ['assemble a team of characters, set up the lineup and its formation paths, and let them take turns in automatic battles'], from: FROM.halloween,
    },
    {
        id: 'rift-lord', subject: 'Events', level: 'medium', checked: false,
        text: 'Who do you beat together with others in Calamity Rift?',
        right: 'The Rift Lord', wrong: ['The Nian Beast', 'The Pumpkin King', 'The Ghost Captain'],
        why: 'Rifts can open while you play Campaign or Hard Mode chapters.',
        path: 'game_modes.events.calamity_rift', says: ['Rifts may appear when you challenge Campaign chapters or Hard Mode chapters', 'team up with other archers to defeat the Rift Lord'], from: FROM.v120,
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
        id: 'guild-mail', subject: 'Guild', level: 'medium', checked: false,
        text: 'Who can send a notice mail to the guild since version 1.2.0?',
        right: 'The Guild Leader', wrong: ['Every member', 'The guild MVP', 'New members'],
        why: 'It is a new way to reach the whole guild, from December 2026.',
        path: 'guild.guild_notice_mail', says: ['Since Version 1.2.0 (in-game Notice captured 7 December 2026), Guild Leaders can send in-game notice mail to guild members', 'a new guild management feature'], from: FROM.v120,
    },
    {
        id: 'frenzy-challenge', subject: 'Guild', level: 'medium', checked: false,
        text: 'What is the Frenzy Challenge?',
        right: 'The hardest level of the Guild Raid', wrong: ['A fishing contest', 'A skill of Thor', 'A tier in the Arena'],
        why: 'It is the highest difficulty of the Guild Raid, with more rewards.',
        path: 'guild.guild_raid.difficulty_tiers', says: ['Frenzy Challenge, added in 1.1.7, is Guild Raid\'s highest difficulty tier', 'for more rewards'], from: FROM.notes117,
    },
    {
        id: 'raid-auto-start', subject: 'Guild', level: 'hard', checked: false,
        text: 'Nobody starts the Guild Raid for 24 hours. What happens?',
        right: 'The next member to look starts it', wrong: ['There is no raid this time', 'The leader gets a penalty', 'It starts with the hardest level'],
        why: 'It starts by itself when the next member opens the Guild Raid screen.',
        path: 'guild.guild_raid.first_time_auto_open', says: ['if no one starts a raid within 24 hours of the current event cycle, the next member to open the Guild Raid screen starts one automatically'], from: FROM.v119,
    },
];

module.exports = { QUESTIONS };
