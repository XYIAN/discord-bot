'use strict';

// ── Hero vote: what is asked, and when ──────────────────────────────────────
// The only file to edit to change the heroes or the rhythm. How it runs is in
// lib/hero-vote.js; test/hero-vote.test.js checks this file against Discord's
// limits and against the rarities in data/knowledge.json.

module.exports = {
    /** 'quarter' = the 1st of January, April, July and October. 'month' = the 1st. 'week' = every Monday; the vote for the running week can go out as soon as that change is live. */
    every: 'quarter',

    /** Pacific time. Member of the Month is announced at 9 on the 1st, so the vote waits an hour. */
    hour: 10,

    /** With 7 and 'week', a new vote goes out right after the last one closes. */
    openDays: 7,

    /** Bot down at the start time: still post up to this many days late, then wait for the next one. Keep it shorter than the interval. */
    catchUpDays: 5,

    /** Fewer votes than this in a part and no ranking is made. About 12 people are active in our main chat in a week (December 2026). */
    minVotes: 5,

    /** Stars and skins change the order of heroes a lot and a vote cannot ask for them, so every vote assumes the same. */
    assume: 'at 5 stars, with their best skin',

    /** Every hero with a known rarity, so swapping one into a part is one word. */
    heroes: {
        'Artemis': 'Legendary', 'Cleo': 'Legendary', 'Demeter': 'Legendary', 'Demon King Atreus': 'Legendary', 'Gilgamesh': 'Legendary', 'Morty': 'Legendary',
        'Otta': 'Legendary', 'Rick': 'Legendary', 'Thor': 'Legendary', 'Wukong': 'Legendary',
        'Dracoola': 'Epic', 'Enkidu': 'Epic', 'Loki': 'Epic', 'Nezha': 'Epic', 'Phynx': 'Epic', 'Rolla': 'Epic', 'Seraph': 'Epic',
        'Alex': 'Rare', 'Hela': 'Rare', 'Helix': 'Rare', 'Hou Yi': 'Rare', 'Mymu': 'Rare', 'Nyanja': 'Rare',
    },

    /** What members also write for a hero, in lower case and without spaces. Whoever types one of these votes for that hero. */
    alsoCalled: { wk: 'Wukong', dka: 'Demon King Atreus', demonking: 'Demon King Atreus', atreus: 'Demon King Atreus', gil: 'Gilgamesh', gilga: 'Gilgamesh', dracula: 'Dracoola', cleopatra: 'Cleo', houyi: 'Hou Yi' },

    /** How long a vote from `!herovote test` stays open. */
    testHours: 1,

    /**
     * Five or six heroes each: with "Other…" that is two or three rows of buttons. Shown by rarity, then by name, so the order here does not matter.
     * A new list needs a new picture, from scripts/make-hero-vote-pictures.js.
     */
    polls: [
        { id: 'pvp', label: 'PvP', emoji: '⚔️', square: '🟥', color: 0xe74c3c, button: 'red', heroes: ['Wukong', 'Gilgamesh', 'Cleo', 'Otta', 'Demeter', 'Artemis'] },
        { id: 'pve', label: 'PvE', emoji: '🏰', square: '🟩', color: 0x2ecc71, button: 'green', heroes: ['Wukong', 'Thor', 'Gilgamesh', 'Otta', 'Dracoola'] },
    ],
};
