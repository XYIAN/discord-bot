'use strict';

// Every question of the quiz against data/knowledge.json. Run:
//   node xyian-bot-project/test/quiz-questions.test.js
//
// If a question fails with "is not there any more", the fact behind it was changed. Read the
// question again: is the right answer still right, and the sentence under it? Correct it, set
// `checked: false`, and only then copy the new words into `says` (lib/quiz-questions.js).
const assert = require('assert');
const { QUESTIONS } = require('../lib/quiz-questions');
const { LIMITS, LEVELS, missing } = require('../lib/quiz');
const CONFIG = require('../lib/quiz-config');
const knowledge = require('../data/knowledge.json');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const at = (source, path) => path.split('.').reduce((o, key) => (o === null || o === undefined ? o : o[key]), source);
/** What a question relies on and the knowledge base does not say. */
function gone(questions, source) {
    return questions.flatMap((q) => {
        const there = at(source, q.path);
        if (there === undefined) return [`${q.id}: ${q.path} is not there any more`];
        const text = typeof there === 'string' ? there : JSON.stringify(there);
        return q.says.filter((words) => !text.includes(words)).map((words) => `${q.id}: “${words}” is not there any more, at ${q.path}`);
    });
}
const lower = (s) => s.toLowerCase();

test('every question stands on words that are in data/knowledge.json', () => {
    assert.deepStrictEqual(gone(QUESTIONS, knowledge), []);
});
test('a changed fact is noticed, for every single question', () => {
    for (const q of QUESTIONS) for (const words of q.says) {
        const changed = JSON.parse(JSON.stringify(knowledge)), keys = q.path.split('.'), last = keys.pop(), parent = at(changed, keys.join('.')) || changed;
        const before = typeof parent[last] === 'string' ? parent[last] : JSON.stringify(parent[last]);
        const after = before.replace(words, words.replace(/[a-z0-9]/i, '§'));
        parent[last] = typeof parent[last] === 'string' ? after : JSON.parse(after.replace(/§/g, 'Z'));
        assert.notStrictEqual(gone([q], changed).length, 0, `${q.id}: ${words}`);
        delete parent[last];
        assert.notStrictEqual(gone([q], changed).length, 0, `${q.id}: without the entry`);
    }
});
test('the bot falls back to the same facts after a lost volume', () => {
    assert.deepStrictEqual(gone(QUESTIONS, require('../seeds/knowledge.json')), []);
});
test('60 questions, enough of each level for 12 rounds without a repeat', () => {
    assert.strictEqual(QUESTIONS.length, 60);
    assert.strictEqual(new Set(QUESTIONS.map((q) => q.id)).size, 60);
    assert.strictEqual(new Set(QUESTIONS.map((q) => q.text)).size, 60);
    assert.ok(QUESTIONS.every((q) => LEVELS.includes(q.level) && /^[a-z0-9-]+$/.test(q.id) && typeof q.checked === 'boolean' && q.subject));
    for (const [level, n] of Object.entries(CONFIG.levels)) assert.strictEqual(QUESTIONS.filter((q) => q.level === level).length, 12 * n, level);
    assert.deepStrictEqual(missing(QUESTIONS, CONFIG), []);
});
test('one right answer and three others, all different, and none cut off on a phone', () => {
    for (const q of QUESTIONS) {
        const answers = [q.right, ...q.wrong];
        assert.strictEqual(answers.length, LIMITS.answers, q.id);
        assert.strictEqual(new Set(answers.map(lower)).size, LIMITS.answers, q.id);
        for (const a of answers) assert.ok(a.length <= LIMITS.answer && a.length <= 38, `${q.id}: ${a}`);
        assert.ok(q.text.length <= LIMITS.text && q.why.length <= LIMITS.why, q.id);
        assert.match(q.text, /\?$/, q.id);
        assert.match(q.why, /^[A-Z].*[.!]$/, q.id);
        // Discord would show these as bold, a list, a mention or a link.
        assert.doesNotMatch([q.text, q.why, ...answers].join(' '), /[*_`~|<>#@\\]|https?:/, q.id);
    }
});
test('the right answer is not always the longest one', () => {
    const longest = QUESTIONS.filter((q) => q.wrong.every((w) => w.length < q.right.length)).length;
    assert.ok(longest <= 30, `${longest} of 60`);
});
test('the right answer is in the words of the source, or is on this list of answers in other words', () => {
    const inOtherWords = ['airship-bounty', 'arena-twice', 'artemis-mark', 'bleed-stats', 'calf-stomp', 'cup-timer', 'enkidu-courage', 'frenzy-challenge', 'gilgamesh-target', 'guild-gifts', 'hero-arena', 'morty-waves',
        'mystling-autocast', 'raid-auto-start', 'rick-phoenix', 'rumble-charm', 'rune-echo-scythe', 'shield-order'];
    const literally = (q) => q.says.some((words) => words.toLowerCase().includes(q.right.replace(/^(A|An|The) /, '').toLowerCase()));
    assert.deepStrictEqual(QUESTIONS.filter((q) => !literally(q)).map((q) => q.id).sort(), inOtherWords);
});
test('no wrong answer is in the words of the source, except where the source lists them all', () => {
    const listsThemAll = ['arena-after-bronze', 'arena-top', 'battle-speed', 'skill-level-3'];
    const found = QUESTIONS.filter((q) => !listsThemAll.includes(q.id)).flatMap((q) => q.wrong.filter((w) => q.says.some((words) => words.toLowerCase().includes(w.replace(/^(A|An|The) /, '').toLowerCase()))).map((w) => `${q.id}: ${w}`));
    assert.deepStrictEqual(found, []);
});
test('nothing that is advice, an opinion, unsure or only said by a player', () => {
    for (const q of QUESTIONS) {
        assert.doesNotMatch(q.says.join(' '), /community|advice|opinion|guild owner|XYIAN|not documented|original source|contributor|unconfirmed|probably|\bbest\b/i, q.id);
        assert.match(q.from, /^(Notice in the game|Official (patch|update) notes|The hero's screen in the game|(Rune|Mystling) screens? in the game), /, q.id);
    }
});
const canComeFirst = (o, q) => LEVELS.indexOf(o.level) < LEVELS.indexOf(q.level) || (o !== q && o.level === q.level && CONFIG.levels[q.level] > 1);
test('a question that asks what something is: no other one that can come first names it, not even as a wrong answer', () => {
    const leaks = QUESTIONS.flatMap((q) => {
        const [, name] = /^What (?:is|was) (?:the )?(.+?)(?: in Archero 2| for)?\?$/.exec(q.text) || [];
        return name ? QUESTIONS.filter((o) => canComeFirst(o, q) && lower([o.text, o.why, o.right, ...o.wrong].join(' ')).includes(lower(name))).map((o) => `${o.id} names ${name}, which ${q.id} asks about`) : [];
    });
    assert.deepStrictEqual(leaks, []);
});
test('questions that once said more than their source do not say it again', () => {
    // `says` proves that some words are in the source, not that the question and the sentence after it follow from them. Only reading does.
    const why = (id) => QUESTIONS.find((q) => q.id === id).why;
    assert.doesNotMatch(why('morty-cannons'), /second/, 'the length stands on a line that is cut off in the screenshot');
    assert.doesNotMatch(why('rune-lucky-shadow'), /miss/, 'the game does not explain Dodge there');
    assert.doesNotMatch(QUESTIONS.find((q) => q.id === 'football-own-goals').text, /\d/, 'version 1.2.0 made the Cred Score stricter and does not say whether 3 own goals are still the limit');
    assert.match(QUESTIONS.find((q) => q.id === 'hero-max-stars').text, /Legendary/, 'the screens are only of Legendary heroes');
    assert.ok(!QUESTIONS.some((q) => q.wrong.includes('Moss Turtle')), 'a name we made up, and there may be a Mystling called that');
});
test('no question gives away the answer of one that can come after it in the same round', () => {
    // Only answers that are unmistakable: two words or more, without "A", "The" and "You".
    const name = (q) => (/^(?!A |An |The |You |They |It |By |Use |Those |While |To |Stop )[A-Z]\S* \S+/.test(q.right) && !/^\d/.test(q.right) ? lower(q.right) : null);
    const leaks = QUESTIONS.flatMap((q) => QUESTIONS.filter((o) => canComeFirst(o, q) && name(q) && lower(`${o.text} ${o.why} ${o.right}`).includes(name(q))).map((o) => `${o.id} gives away ${q.id}`));
    assert.deepStrictEqual(leaks, []);
});

test('the question does not say its own answer: no word of it is only in the right one', () => {
    // The first four letters, so that "Trade" also finds "Trading". A name that fits (a koi and fishing) only a person sees.
    const words = (s) => new Set((lower(s).match(/[a-z]{4,}/g) || []).map((w) => w.slice(0, 4)));
    const saysIt = (q) => [...words(q.text)].filter((w) => words(q.right).has(w) && !words(q.wrong.join(' ')).has(w));
    assert.deepStrictEqual(saysIt({ text: 'Where do you bring the cargo in Guild Trade?', right: 'To the Central Trading Post', wrong: ['To the Sky Tower'] }), ['trad']);
    assert.deepStrictEqual(QUESTIONS.filter((q) => saysIt(q).length).map((q) => q.id), []);
});
test('at most a third asks what a version added or changed: that is homework, not a game', () => {
    const news = (text) => /\bversion \d|\bupdate\b|\bsince\b/i.test(text);
    assert.ok(news('What did version 1.2.0 add to the Training Ground?') && !news('What flies around Gilgamesh in battle?'));
    const found = QUESTIONS.filter((q) => news(q.text)).map((q) => q.id);
    assert.ok(found.length <= QUESTIONS.length / 3, found.join(', '));
});
test('the id of a question that went away is not used again', () => {
    // 83 were written and answered by people without the solution. These are the 23 that did not get in, on 24 December 2026, before the first quiz.
    const retired = ['again-button', 'again-cost', 'airship-cargo', 'anniversary-years', 'arena-lowest', 'artemis-skill', 'artifact-mythic', 'gilgamesh-event', 'guild-mail', 'koi-rarity', 'mystling-120', 'nian-beast',
        'raid-difficulty', 'rick-morty-rarity', 'rift-lord', 'rune-guardian', 'rune-healing-sprite', 'rune-scythe-bounces', 'tempest-class', 'trade-raids', 'trading-post', 'training-bosses', 'training-ground'];
    assert.deepStrictEqual(QUESTIONS.filter((q) => retired.includes(q.id)).map((q) => q.id), []);
});

let passed = 0;
for (const [name, fn] of tests) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}
console.log(`\n${passed}/${tests.length} passed`);
