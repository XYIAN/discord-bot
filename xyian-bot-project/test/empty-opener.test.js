'use strict';

// Tests for the false "came up empty" opener. Run:
//   node xyian-bot-project/test/empty-opener.test.js
//
// Every reply below is real: the first group came from the model on 2026-12-22
// while the December advice was tested, the second from #arch-ai, where the
// opener was honest every time. Widening the rule until it touches the second
// group is the mistake these tests exist to stop.
const assert = require('assert');
const { dropFalseEmptyOpener } = require('../lib/empty-opener');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}
const EMPTY = "I've searched every corner of my memory and came up empty.";
const HELP = ' Someone help me out — use !suggest.';
const unchanged = (reply, question) => assert.strictEqual(dropFalseEmptyOpener(reply, question), reply);

console.log('drops the opener when a real answer follows');
test('Phynx: the answer follows straight away', () => {
    const answer = 'Community advice suggests that Phynx used to be a top PvP pick, but since the Dragoon Set changes of September 2026, he has not been as good.';
    assert.strictEqual(dropFalseEmptyOpener(`${EMPTY} ${answer}`, 'Is Phynx still good for PvP?'), answer);
});
test('Phynx: help-me-out line, blank line and "However" go too', () => {
    const out = dropFalseEmptyOpener(`${EMPTY}${HELP}\n\nHowever, as of December 2026, community advice suggests that Phynx has fallen behind.`, 'Is Phynx still good for PvP?');
    assert.strictEqual(out, 'As of December 2026, community advice suggests that Phynx has fallen behind.');
});
test('Dracoola: a star level is specific enough', () => {
    const out = dropFalseEmptyOpener(`${EMPTY}${HELP} However, I can tell you that community advice suggests Dracoola is good for PvE due to his lifesteal ability, but he's not recommended for Sky Tower or Hard Mode unless he is at 8 stars.`, 'Should I use Dracoola in Sky Tower?');
    assert.ok(out.startsWith('I can tell you that community advice suggests Dracoola'), out);
});
test('words after "!suggest" and a bold number', () => {
    const out = dropFalseEmptyOpener(`${EMPTY} Someone help me out — use !suggest to fill in the gaps. However, fishing caps at **150,000** gems.`, 'How many gems can I spend on fishing?');
    assert.strictEqual(out, EMPTY + ' Someone help me out — use !suggest to fill in the gaps. However, fishing caps at **150,000** gems.');   // "spend" is not in the reply: left alone
    assert.strictEqual(dropFalseEmptyOpener(`${EMPTY} Someone help me out — use !suggest to fill in the gaps. However, fishing caps at **150,000** gems.`, 'What is the fishing cap?'), 'Fishing caps at **150,000** gems.');
});
test('"might be worth" is advice, not a guess', () => {
    assert.ok(dropFalseEmptyOpener(`${EMPTY} Phynx fell behind in September 2026, so it might be worth considering other heroes.`, 'Is Phynx still good for PvP?').startsWith('Phynx fell'));
});
test('a curly apostrophe is the same sentence', () => {
    assert.ok(dropFalseEmptyOpener('I’ve searched every corner of my memory and came up empty. Phynx fell behind in September 2026.', 'Is Phynx good?').startsWith('Phynx'));
});

console.log('keeps the opener when it is honest');
test('nothing follows it', () => {
    unchanged(EMPTY + HELP, 'Who is Mr. Meeseeks?');
});
test('filler about opinions', () => {
    unchanged(`${EMPTY}${HELP}  What I can confirm is that community opinions often vary, and while some players may consider Seraph a strong option due to her max legendary skin, others may have differing views on Thor and Cleo's effectiveness based on their runes and enchantments.`, 'Seraph is considered best options currently');
});
test('a second "not documented", even with a date in it', () => {
    unchanged(`${EMPTY}${HELP} The details of the November 19, 2026 hotfix and the specific description errors it addressed are not documented in my current knowledge.`, 'I noticed the Nov 19 hotfix mentioned fixing some description errors');
});
test('it says WHAT is missing', () => {
    unchanged("I've searched every corner of my memory and came up empty on the specifics of how the poison element works in Archero 2. Someone help me out — use !suggest. However, I can tell you that poison is often used in conjunction with certain skills.", 'How does the poison element work?');
});
test('it says WHAT is missing, and adds a real fact beside it', () => {
    unchanged("I've searched every corner of my memory and came up empty on the exact poison numbers. However, poison was changed in Version 1.1.9.", 'How does the poison element work?');
});
test('it names the subject but cites nothing', () => {
    unchanged(`${EMPTY}${HELP} Seraph is a popular pick, and players seem to love her legendary skin!`, 'Is Seraph any use?');
});
test('murky filler', () => {
    unchanged(`${EMPTY}${HELP} The Umbral Tempest solo situation is a bit murky for me. Let's keep our eyes peeled for the next Umbral season for clarity!`, 'umbral tempest solo may not?');
});
test('a specific fact about something nobody asked about', () => {
    unchanged(`${EMPTY}${HELP} However, Thor gives Lightning DMG +30% at 1 star.`, 'How do I get the Frostbane Dagger?');
});
test('the right hero, the wrong thing about them', () => {
    unchanged(`${EMPTY}${HELP} However, Demeter unlocks at 400,000 points in Island Treasure Hunt.`, 'What rarity is Demeter?');
    unchanged(`${EMPTY}${HELP} However, I can tell you that Poison DMG was raised by 10% in Version 1.1.9.`, 'Which element is best against poison bosses?');
});
test('other ways of saying "I don\'t know"', () => {
    for (const gap of ['The rarity of Demeter has not been documented as of Version 1.1.9.', "Demeter's rarity hasn't been revealed as of Version 1.1.9.",
        "Demeter's rarity is not yet known as of Version 1.1.9.", "Demeter's rarity remains unknown as of December 2026.",
        "I'm not sure about the rarity of Demeter as of December 2026.", "I can't confirm the rarity of Demeter as of December 2026."]) unchanged(`${EMPTY}${HELP} ${gap}`, 'What rarity is Demeter?');
});
test('an opener that names the topic, then the community advice on it', () => {
    const about = "I've searched every corner of my memory and came up empty regarding Dracoola's suitability for Sky Tower. ";
    const q = 'Should I use Dracoola in Sky Tower?';
    // The real reply of 2026-12-22: the right answer behind a false "came up empty".
    assert.ok(dropFalseEmptyOpener(`${about}However, community advice suggests that Dracoola is good for PvE. But in Sky Tower one hit can kill you, so he is not recommended unless he is at 8 stars.`, q)
        .startsWith('Community advice suggests that Dracoola'));
    unchanged(`${about}However, he has 8 stars at most and Sky Tower has 4500 floors, so Dracoola is an option.`, q);
    unchanged(`${about}However, community advice suggests that Dracoola is good for PvE. Sky Tower is not documented.`, q);
    unchanged(`I've searched every corner of my memory and came up empty on the specifics of "Sword Intent." It was mentioned in the Season 4 patch notes.`, 'What is Sword Intent?');
});
test('"known for" is not a gap', () => {
    assert.ok(dropFalseEmptyOpener(`${EMPTY} Phynx is known for Bleed damage and fell behind in September 2026.`, 'Is Phynx still good for PvP?').startsWith('Phynx is known'));
});
test('a guess with a date in it', () => {
    unchanged(`${EMPTY}${HELP} However, the Frostbane Dagger might be a reward from the December 2026 event.`, 'How do I get the Frostbane Dagger?');
    unchanged(`${EMPTY}${HELP} Meeseeks could be related to the September 2026 update.`, 'Who is Mr. Meeseeks?');
});
test('no question to compare with', () => {
    unchanged(`${EMPTY} Phynx fell behind in September 2026.`, '');
    unchanged(`${EMPTY} Phynx fell behind in September 2026.`);
});

console.log('leaves everything else alone');
test('an ordinary answer, and one that has the phrase later on', () => {
    unchanged('Fishing caps at 150,000 gems.', 'How many gems can I spend on fishing?');
    unchanged(`Ah, Phynx! ${EMPTY} He fell behind in September 2026.`, 'Is Phynx good?');
});
test('empty input', () => {
    assert.strictEqual(dropFalseEmptyOpener('', 'x'), '');
    assert.strictEqual(dropFalseEmptyOpener(null, 'x'), '');
    assert.strictEqual(dropFalseEmptyOpener(undefined), '');
});

console.log(`\n${passed} passed`);
