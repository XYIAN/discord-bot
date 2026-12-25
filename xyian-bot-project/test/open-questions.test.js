'use strict';

// What Arch AI could not answer: which answers count, which questions are kept, and the list. Run:
//   node xyian-bot-project/test/open-questions.test.js
//
// NOT_ANSWERED and ANSWERED are real answers of scripts/answer-check.js (their first 240 characters). Most good answers name something
// that is missing too, and that is the hard part. Whoever changes the patterns in lib/open-questions.js should run them over
// a whole log as well: with v3.61.1 (189 answers) and v3.54.0 (167) they found 13 of 13 and 13 of 13, with no false alarm. Of
// those that answer only one half of the question they count about half, and either is fine.
const assert = require('assert');
const Q = require('../lib/open-questions');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}
const HOUR = 3600e3, DAY = 24 * HOUR, NOW = Date.parse('2026-12-23T12:00:00Z');

// ── Does the answer say that the bot does not know? ─────────────────────────

const NOT_ANSWERED = [
    ["What are the rules of the Mega All-Star Cup?","I’ve got some of the tournament structure, but the Mega All-Star Cup’s full rules aren’t documented. What is recorded: it’s a PvP tournament with Qualifiers, an Elimination Stage, and Finals. In Qualifiers, players compete on floors"],
    ["How much does Healing Sprite heal?","The exact amount isn’t documented. At Epic, Healing Sprite starts with you and heals you for a **small amount of HP when it attacks**."],
    ["Where do I find Airship Trade on the home screen?","I’ve searched every corner of my memory, and the Airship Trade entry point isn’t documented. The notice names the mode but doesn’t say where to open it from on the Home screen. Check the in-game screen, and use `!suggest` if you find the"],
    ["What is the Solitary Trial?","Solitary Trial is named in Umbral Tempest Season 4 as one of the four objective areas for the Season Launch 7-Day Tasks. That’s all the records say about it—its rules and gameplay aren’t documented. Use `!suggest` if you uncover more; the"],
    ["What rewards do the new Gear Achievements give?","The Halloween update added Gear Achievements, but the rewards—and the goals you need to complete—aren’t documented. If someone’s seen the in-game details, send them with `!suggest` so we can add them to the guild’s knowledge hoard."],
    ["What is Rumble Squad?","Rumble Squad is a new mode inside Rumble Ladder. It launched with the new season on 21 December 2026, so it’s live now. The notice doesn’t explain how it’s played, whether it uses teams, or its rewards and entry rules. I’ve searched every"],
    ["How do I get the Royal Soiree skin?","Royal Soiree is Gilgamesh’s character skin, but how to obtain it isn’t documented. The in-game screen showed it at 0 of 5 stars; whether stars increase its +75% Conquest Form skill bonus is also unknown. Try `!suggest` if you learn how"],
    ["What does the Tablet of Destiny artifact do?","Tablet of Destiny is a Mythic Artifact in the Anniversary Artifact Series, but its stats and effects aren’t documented here. The notice says the series debuted alongside Treasure Rush; it doesn’t confirm how each artifact is obtained. If"],
    ["What does Starhorn Calf's active skill do at level 3?","Starhorn Calf’s **Active Skill Lv. 3** isn’t documented here. The recorded skill text is Lv. 1 only: it charges the enemy with the highest current HP, then uses **Fissure Stomp** on arrival. If someone has the Lv. 3 text, send it with"],
    ["When does the next Umbral Tempest season start?","The next Umbral Tempest season’s start date hasn’t been announced in the information I have. The last recorded season began on 16 November 2026 and lasted four weeks; I won’t try to conjure a date from the calendar. If you learn more, use"],
    ["Is the rating in Shackled Jungle my total power, or does it only count the runes I wear?","Neither is confirmed. Shackled Jungle shows a separate rating that’s much smaller than your total Power, but how it’s calculated—and whether it only counts your equipped runes—isn’t documented. The game’s being mysterious again; use"],
    ["How many gems does a Swapping Orb cost?","The cost isn’t documented. Swapping Orbs are exchangeable in the Guild, All-Star Cup, and Rumble shops, but their prices weren’t recorded. !suggest can help fill in the gap."],
    ["What does the Etched rune Plant Crit do?","I can’t find an Etched rune called **Plant Crit** in my records. The Plant-themed Etched rune listed here is **Life Surge**: it sends a wave of vines across the screen after enough Plants die—every 5 Plant deaths at Epic, every 2 at"],
];
const ANSWERED = [
    ["Which characters can only be obtained during events?","The event-only heroes recorded here are **Wukong, Rick, Morty, and Gilgamesh**. Wukong returns in recurring events; Rick and Morty were available through the Rick and Morty collab, but whether it will return is unknown. Gilgamesh was tied"],
    ["Can I switch the Dragoon set back to the old version?","Yes. Since Version 1.1.9, you can switch the Dragoon Set between its old and adjusted versions. The adjusted version is the default; the old version remains selectable. Where to find the switch in the UI isn’t documented—use `!suggest` if"],
    ["How many times can I discard skills for free each day?","You can discard skills for free **3 times per day**. The game doesn’t specify which modes this applies to."],
    ["What is Football Rumble?","Football Rumble is a mode within Rumble Ladder. In a match, scoring 3 or more own goals costs Cred Score; if your Cred Score is already low, further penalties apply. Quick emotes can be sent at kickoff and after a goal. The rules, how to"],
    ["How many Twinborn Cores does it cost to twinborn an etched rune?","It costs **160 Twinborn Cores** to make an Etched rune Twinborn. You’ll also need scraps; the amount isn’t documented."],
    ["What does the Guardian blessing rune do?","Guardian is a Blessing Rune. Its listed effects are: - **Rare:** ATK PWR +60   - **Epic:** DMG taken −5%   - **Legendary:** DMG taken −5%   - **Mythic:** DMG taken −5% The game prints the same damage-reduction line at each tier but doesn’t"],
    ["How do I obtain Artemis?","From **2 January 2027**, the Island Treasure Hunt event unlocks Artemis in the Island Store at **400,000 points**. In earlier runs, that meant her shards went on sale there—not a free hero. Any other way to obtain her isn’t documented; use"],
    ["When does Airship Trade open?","Airship Trade opened on 19 October 2026 (UTC). It’s already open—though the game’s entry point is not documented."],
    ["What is a Trade Raid?","A Trade Raid is a PvP battle in **Airship Trade**: find another player’s Guild or Personal Airship on the trade map, then defeat its guards to loot cargo. What the guards are, how to start a raid, how often you can raid, and what the"],
    ["What is the new Phynx skin?","Phynx’s new Halloween skin is **Modern Godfather**, added in the Halloween update. Its abilities, stats, rarity, star levels, and how to obtain it aren’t documented yet—send any details you find with **!suggest**."],
    ["What are the Halloween weapon reforges?","The Halloween update named three Weapon Reforges: - **Dragoon Crossbow — Pumpkin Bolt** - **Oracle Staff — The Watchful Hand** - **Griffin Claw — Hungry Candy Dragon** Their abilities, stats, rarity, and how to obtain them aren’t"],
    ["Did Peak Arena change recently?","Yes. The Halloween update (captured 3 November 2026) made Peak Arena’s ranking reward brackets more granular and updated the rewards. The new brackets and reward amounts aren’t documented. Version 1.2.0 also rebalanced damage reduction"],
    ["How many floors does Sky Tower have now?","Sky Tower has **4,500 floors** since Version 1.2.0. The notice doesn’t specify which floors were added or what challenges and rewards they contain."],
    ["What does the Royal Soiree skin do?","Royal Soiree makes Gilgamesh’s **Dominion Blades** always enter **Conquest Form** when there are 6 or more enemies on the map, and boosts Conquest Form skill damage by **75%**. The skin was shown at 0 stars; whether stars increase that"],
    ["Does Bleed damage trigger Elemental Runes?","Yes. Since Version 1.2.0, Bleed damage triggers Elemental Runes. Before that fix, it didn’t. The notice doesn’t specify which runes or effects are triggered."],
    ["Is Umbral Tempest Season 4 still running?","No—Umbral Tempest Season 4 is over. It began on 31 August 2026, and the season that followed began on 16 November 2026. The exact day Season 4 ended isn’t documented."],
    ["Which skin is good for Otta?","Nian Slayer is a good skin for Otta, according to community advice from December 2026. The Skin Exchange Shop lists two versions—Prosperity and Longevity—but which one is Otta’s isn’t documented."],
    ["What does a Swapping Orb do?","A Swapping Orb changes an S-Ranked gear piece into the same piece from another set—for example, a Dragoon Amulet into a Griffin Amulet. It doesn’t give you an extra piece, so you still need enough copies to build the gear. How many Orbs"],
    ["Should I use the Revive rune in Shackled Jungle?","Community advice says to use **Intelligence instead of Revive** in Shackled Jungle, because Intelligence gives you more EXP during the run. The exact rune effects aren’t documented here, but that’s the player-recommended pick."],
    ["How do I get Demeter?","From 2 January 2027, Demeter is listed in the Island Store at 400,000 Island Treasure Hunt points. In earlier runs, that meant her shards went on sale there—not a free hero. Any other way to get her isn’t documented. Check the in-game"],
];

test('these answers say that the bot does not know', () => { for (const [q, a] of NOT_ANSWERED) assert.ok(Q.saysItDoesNotKnow(q, a), q); });
test('these are answers, although each of them names something that is missing or could be mistaken for it', () => { for (const [q, a] of ANSWERED) assert.ok(!Q.saysItDoesNotKnow(q, a), q); });
test('the words of the prompt for "I do not know", wherever they are in the first lines', () => {
    for (const a of ["I've searched every corner of my memory and came up empty.", 'The scrolls are quiet. I came up blank on that one.', "Frost? That question stumped me."]) assert.ok(Q.saysItDoesNotKnow('What is Frost?', a), a);
});
test('nothing, and what the bot says when OpenAI is down or too busy, is no "I do not know"', () => { for (const a of [null, undefined, '', '__RATE_LIMITED__']) assert.ok(!Q.saysItDoesNotKnow('What is Frost?', a)); });
test('a number is an answer to "how many", also when something about it is missing. A number in a name is not', () => {
    assert.ok(!Q.saysItDoesNotKnow('How many cores does it cost?', "It costs 160 cores, but the scraps aren't documented."));
    assert.ok(Q.saysItDoesNotKnow('How much does it cost at level 3?', "The Lv. 3 cost isn't documented."));
    assert.ok(Q.saysItDoesNotKnow('What is it?', "It costs 160 cores, but what it is isn't documented."));
});

// ── Is it a question for the list? ──────────────────────────────────────────

test('questions about the game, also without a question mark', () => {
    for (const q of ['What does the Tablet of Destiny do?', 'how to get royal soiree skin', 'best rune for sky tower', 'Hey elder, when does the next season start', 'is thor good in pvp?', 'Griffin or Dragoon for bosses?']) assert.ok(Q.isRealQuestion(Q.cleanQuestion(q)), q);
});
test('no talk, nothing that needs what was said before, nothing about our guilds or somebody\'s own account', () => {
    for (const q of ['thanks!', 'lol', 'ok nice', 'why?', 'and in PvP?', 'what about Thor?', 'how so?', 'Is XYIAN full right now?', 'can I join your guild?', 'what is my rank?', 'what do you see in this screenshot?', '???', '', 'Thor is the best hero', 'who is 100000000000000001?']) assert.ok(!Q.isRealQuestion(Q.cleanQuestion(q)), q);
});
test('tags, links and emoji of a server are taken out, and it fits into its text box', () => {
    assert.strictEqual(Q.cleanQuestion('<@123> what does <:rune:1> frost\n do? https://example.com/x?a=1 <#5> @somebody'), 'what does frost do?');
    const long = Q.cleanQuestion(`What does ${'very '.repeat(80)}long do?`);
    assert.ok(long.length <= Q.LIMITS.text && long.endsWith('…'), long);
    const emoji = Q.cleanQuestion(`What is ${'x'.repeat(190)}😀😀😀?`);
    assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(emoji), 'no half emoji');
});
test('the same question in other words is one', () => {
    const same = [['How do I get the Royal Soiree skin?', 'how to get royal soiree skins'], ['What does the Tablet of Destiny do?', 'what does tablet of destiny do']];
    for (const [a, b] of same) assert.strictEqual(Q.keyOf(a), Q.keyOf(b), a);
    const other = [['How do I get Thor?', 'Where do I get Thor?'], ['What does Frost do at level 3?', 'What does Frost do at level 4?'], ['Is Thor good?', 'Is Wukong good?']];
    for (const [a, b] of other) assert.notStrictEqual(Q.keyOf(a), Q.keyOf(b), a);
});

// ── The list ────────────────────────────────────────────────────────────────

const filled = (...asked) => asked.reduce((s, [q, at = NOW]) => Q.add(s, q, at), Q.emptyState());
test('a question gets a number, the same one a count, and what is no question changes nothing', () => {
    const s = filled(['What does Frost do?'], ['what does frost do', NOW + HOUR], ['What does Fire do?', NOW + 2 * HOUR]);
    assert.deepStrictEqual(s, { last: 2, week: null, questions: [{ id: 1, text: 'What does Frost do?', count: 2, at: NOW, last: NOW + HOUR }, { id: 2, text: 'What does Fire do?', count: 1, at: NOW + 2 * HOUR, last: NOW + 2 * HOUR }] });
    assert.strictEqual(Q.add(s, 'lol', NOW), s);
    assert.deepStrictEqual(Q.open(s).map((q) => q.id), [1, 2], 'asked most first');
});
test('30 days after it was asked last a question is gone', () => {
    const s = filled(['What does Frost do?'], ['What does Fire do?'], ['What does Frost do?', NOW + DAY]);
    assert.strictEqual(Q.cleanUp(s, NOW + 30 * DAY - 1), s);
    assert.deepStrictEqual(Q.cleanUp(s, NOW + 30 * DAY).questions.map((q) => q.id), [1]);
    assert.deepStrictEqual(Q.cleanUp(s, NOW + 31 * DAY).questions, []);
});
test('60 at most: first the ones that are done go, then what was asked least and longest ago', () => {
    let s = Q.emptyState();
    for (let i = 0; i < 60; i++) s = Q.add(s, `What does rune ${'abcdefghij'[i % 10]}${'klmnop'[Math.floor(i / 10)]}xx do?`, NOW + i);
    assert.strictEqual(s.questions.length, 60);
    s = Q.add(Q.setDone(Q.add(s, s.questions[0].text, NOW + 100), 7, 'dropped'), 'What does Frost do?', NOW + 200);
    assert.deepStrictEqual([s.questions.length, Boolean(Q.find(s, 7)), Boolean(Q.find(s, 1))], [60, false, true]);
    s = Q.add(s, 'What does Fire do?', NOW + 201);
    assert.deepStrictEqual([s.questions.length, Boolean(Q.find(s, 2)), Boolean(Q.find(s, 1))], [60, false, true]);
});
test('one that is done stays off the list, also when it is asked again', () => {
    const s = Q.add(Q.setDone(filled(['What does Frost do?']), 1, 'answered'), 'What does Frost do?', NOW + HOUR);
    assert.deepStrictEqual([Q.open(s), s.questions.length], [[], 1]);
});

// ── Once a week ─────────────────────────────────────────────────────────────

test('a week begins on Monday at 9 AM Pacific, in summer and in winter', () => {
    const cases = [['2026-12-28T16:59:59Z', '2026-12-21'], ['2026-12-28T17:00:00Z', '2026-12-28'], ['2027-01-03T23:00:00Z', '2026-12-28'], ['2027-01-04T17:00:00Z', '2027-01-04'], ['2027-07-05T15:59:00Z', '2027-06-28'], ['2027-07-05T16:00:00Z', '2027-07-05']];
    for (const [at, week] of cases) assert.strictEqual(Q.weekOf(Date.parse(at)), week, at);
});
test('the first start has nothing to make up for', () => {
    assert.strictEqual(Q.dueWeek(Q.emptyState(), NOW), null);
    assert.strictEqual(Q.dueWeek({ ...Q.emptyState(), week: '2026-12-21' }, NOW), null);
    assert.strictEqual(Q.dueWeek({ ...Q.emptyState(), week: '2026-12-14' }, NOW), '2026-12-21');
});

// ── The post ────────────────────────────────────────────────────────────────

const strings = (x) => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.values(x).flatMap(strings) : []);
const all = (payload) => strings(payload).join('\n');
test('what members typed can neither tag, link nor format anything in the post', () => {
    const s = filled(['What does **Frost** `do` with [this](https://x) || @everyone ||?']);
    const said = all(Q.render(s, { key: 'w1', ids: [1] }));
    assert.ok(!/(?<!\\)\*\*Frost|(?<!\\)@everyone|\]\(/.test(said), said);
    assert.deepStrictEqual(Q.render(s, { key: 'w1', ids: [1] }).allowedMentions, { parse: [] });
});
test('its buttons name the question and the post, and the bot reads both from them', () => {
    const s = filled(['What does Frost do?'], ['What does Fire do?']), post = { key: 'w2026-12-28', ids: [2, 1] };
    assert.deepStrictEqual(Q.buttonsOn(Q.render(s, post)), { ids: [2, 1], key: 'w2026-12-28' });
    assert.deepStrictEqual(Q.buttonsOn({ components: [] }), { ids: [], key: null });
});
test('it is written again when something on it changes, and says so', () => {
    const s = filled(['What does Frost do?'], ['What does Fire do?']), post = { key: 'w1', ids: [1, 2] };
    const states = [s, Q.add(s, 'What does Frost do?', NOW), Q.setDone(s, 1, 'answered'), Q.setDone(s, 1, 'dropped'), Q.remove(s, 1)];
    assert.strictEqual(new Set(states.map((x) => Q.signOf(x, post))).size, states.length);
    assert.match(all(Q.render(states[2], post)), /What does Frost do\?\n✅ Somebody has answered/);
    assert.match(all(Q.render(states[3], post)), /What does Frost do\?\n🗑️ Not needed/);
    assert.ok(!all(Q.render(states[4], post)).includes('Frost'));
    assert.deepStrictEqual([Q.isEmpty(s, post), Q.isEmpty(Q.remove(states[4], 2), post)], [false, true]);
});
test('the longest one fits: 40 parts and 4000 characters are what Discord takes', () => {
    let s = Q.emptyState();
    for (let i = 0; i < 20; i++) s = Q.add(s, `What does ${'*'.repeat(150)} word${String.fromCharCode(97 + i)} do?`, NOW + i);
    const post = Q.render(s, { key: 'l1000000000000000001', ids: Q.open(s).slice(0, 5).map((q) => q.id), more: Q.open(s).slice(5).map((q) => q.id) });
    const parts = (c) => 1 + (c.components || []).reduce((n, x) => n + parts(x), 0), texts = (c) => (c.type === 10 ? c.content.length : 0) + (c.components || []).reduce((n, x) => n + texts(x), 0);
    assert.strictEqual(s.questions.length, 20);
    assert.ok(post.components.reduce((n, c) => n + parts(c), 0) <= 40);
    const size = post.components.reduce((n, c) => n + texts(c), 0);
    assert.ok(size <= 4000, String(size));
});
test('what the bot says has no dash as punctuation and nothing that is missing', () => {
    const s = Q.setDone(filled(['What does Frost do?'], ['What does Fire do?']), 1, 'answered');
    const texts = [all(Q.render(s, { key: 'w1', ids: [1, 2, 9], more: [1, 2], weekly: true })), all(Q.render(s, { key: 'l1', ids: [2] })), Q.text.empty(), Q.text.gone(), Q.text.notSaved(), Q.text.notThere(4), Q.text.removed(s.questions[0]), Q.text.alreadyDone({ done: 'answered' }), Q.text.alreadyDone({ done: 'dropped' })];
    for (const t of texts) assert.doesNotMatch(t, / [—–-] |undefined|null|NaN|\[object/, t);
});

console.log(`\n${passed} passed${process.exitCode ? ', with FAILURES' : ''}`);
