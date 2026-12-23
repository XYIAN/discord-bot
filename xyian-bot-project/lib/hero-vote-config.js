'use strict';

// ── Hero vote: what is asked, and when ──────────────────────────────────────
// The only file to edit to change the heroes or go weekly. How it runs is in
// lib/hero-vote.js; test/hero-vote.test.js checks this file against Discord's
// limits and against the rarities in data/knowledge.json.

module.exports = {
    /** 'month' = the 1st. 'week' = every Monday; the vote for the running week can go out as soon as that change is live. */
    every: 'month',

    /** Pacific time. Member of the Month is announced at 9 on the 1st, so the vote waits an hour. */
    hour: 10,

    /** Discord allows up to 32. With 7 and 'week', a new vote goes out right after the last one closes. */
    openDays: 7,

    /** Bot down at the start time: still post up to this many days late, then wait for the next one. Keep it shorter than the interval. */
    catchUpDays: 5,

    /** Fewer votes than this in a poll and no ranking is made. About 12 people are active in our main chat in a week (December 2026). */
    minVotes: 5,

    /** Stars and skins change the order of heroes a lot and a poll cannot ask for them, so every vote assumes the same. */
    assume: 'at 5 stars, with their best skin',

    /** Every hero with a known rarity, so swapping one into a poll is one word. */
    heroes: {
        'Artemis': 'Legendary', 'Cleo': 'Legendary', 'Demon King Atreus': 'Legendary', 'Gilgamesh': 'Legendary', 'Morty': 'Legendary',
        'Otta': 'Legendary', 'Rick': 'Legendary', 'Thor': 'Legendary', 'Wukong': 'Legendary',
        'Dracoola': 'Epic', 'Enkidu': 'Epic', 'Loki': 'Epic', 'Nezha': 'Epic', 'Phynx': 'Epic', 'Rolla': 'Epic', 'Seraph': 'Epic',
        'Alex': 'Rare', 'Hela': 'Rare', 'Helix': 'Rare', 'Hou Yi': 'Rare', 'Mymu': 'Rare', 'Nyanja': 'Rare',
    },

    /** At most 10 heroes each. Shown by rarity, then by name, so the order here does not matter. */
    polls: [
        { id: 'pvp', label: 'PvP', heroes: ['Wukong', 'Thor', 'Otta', 'Cleo', 'Demon King Atreus', 'Artemis', 'Gilgamesh', 'Phynx', 'Loki', 'Helix'] },
        { id: 'pve', label: 'PvE', heroes: ['Wukong', 'Thor', 'Otta', 'Cleo', 'Demon King Atreus', 'Artemis', 'Gilgamesh', 'Phynx', 'Dracoola', 'Rolla'] },
    ],
};
