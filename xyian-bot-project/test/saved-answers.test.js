'use strict';

// Suggestions by one tap: the rules and the texts. Run:
//   node xyian-bot-project/test/saved-answers.test.js
//
// What the buttons do, with the real bot, is in saved-answers.bot.test.js.
const assert = require('assert');
const S = require('../lib/saved-answers');
const { KNOWLEDGE_CATEGORIES } = require('../lib/knowledge-categories');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
}
const AT = '2026-12-23T12:00:00.000Z';
const NAME = 'a_very.long_name_with_32_letters';
const waiting = (more = {}) => ({ id: 12, text: 'Frost runes slow the boss.', by: 'ana_name', userId: '31', at: AT, status: 'pending', source: 'message', saved_from: '5/601', savedBy: '32', savedByName: 'ben_name', ...more });
const message = (more = {}) => ({ id: '601', channelId: '5', content: 'Frost runes slow the boss.', author: { id: '31', username: 'ana_name', bot: false }, webhookId: null, system: false, ...more });
const strings = (x) => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.values(x).flatMap(strings) : []);

// ── From a message to a suggestion ──────────────────────────────────────────

test('tags and the emoji of a server go, channels get their name, and lines stay', () => {
    assert.strictEqual(S.cleanWords('hey <@31>  use <:frost:1> Frost\n\n\n<@&5> in <#7> and <#8>', (id) => (id === '7' ? 'sky-tower' : null)), 'hey use Frost\nin #sky-tower and');
});
test('only words of real people', () => {
    assert.strictEqual(S.problemWith(message()), null);
    for (const more of [{ author: { id: '9', bot: true } }, { webhookId: '4' }, { system: true }, { author: null }]) assert.strictEqual(S.problemWith(message(more)), 'notAPerson');
    for (const content of ['', '  ', '<@31>', '<a:wow:5>']) assert.strictEqual(S.problemWith(message({ content })), 'noWords');
});
test('the question goes in front, because a fact is read without the talk around it', () => {
    assert.strictEqual(S.compose('What does Frost do', 'It slows.'), 'What does Frost do? It slows.');
    assert.strictEqual(S.compose('What does Frost do?', 'It slows.'), 'What does Frost do? It slows.');
    assert.strictEqual(S.compose('  ', 'It slows.'), 'It slows.');
    assert.strictEqual(S.compose('What does Frost do?', ' '), '', 'a question alone is nothing to learn');
});
test('the record is the one of !suggest with some fields more, and the credit is the author\'s', () => {
    const base = { message: message(), words: message().content, original: message().content, at: AT };
    assert.deepStrictEqual(S.fromMessage({ ...base, saver: { id: '32', username: 'ben_name' } }), { text: 'Frost runes slow the boss.', by: 'ana_name', userId: '31', at: AT, status: 'pending', source: 'message', saved_from: '5/601', savedBy: '32', savedByName: 'ben_name' });
    const other = S.fromMessage({ ...base, words: 'Frost slows.', saver: null });
    assert.deepStrictEqual([other.reworded, 'savedBy' in other, 'savedByName' in other], [true, false, false]);
});
test('taken back: no words are left, but the message is known, so that nobody saves it again', () => {
    const r = waiting({ original_text: 'first words', edited_by: 'amy', reworded: true });
    const own = S.takenBack(r, { by: { id: '31', username: 'ana_name' }, at: AT }), official = S.takenBack(r, { by: { id: '71', username: 'amy' }, at: AT });
    assert.deepStrictEqual(own, { id: 12, text: '', by: 'ana_name', userId: '31', at: AT, status: 'rejected', reason: 'taken back by the author', withdrawn: true, source: 'message', saved_from: '5/601', reviewed_at: AT });
    assert.strictEqual(official.reviewed_by, 'amy');
    assert.ok(S.isFrom(own, '5', '601') && !S.isFrom(own, '5', '60'));
});
test('the author could not be told: nothing about anybody is left, and the message can be saved again', () => {
    const r = S.undone(waiting());
    assert.ok(S.isUndone(r) && !/ana|ben|31|32|601|Frost/.test(JSON.stringify(r)), JSON.stringify(r));
});

// ── Posts ───────────────────────────────────────────────────────────────────

const states = {
    pending: waiting(), 'pending, own': waiting({ savedBy: '31' }), 'pending, saver not known': waiting({ savedBy: undefined, savedByName: undefined }), 'other words': waiting({ reworded: true }), 'changed by an official': waiting({ edited_by: 'amy_official', edited_at: AT }),
    approved: waiting({ status: 'approved', reviewed_by: 'amy_official', approved_locator: 'runes.frost' }), rejected: waiting({ status: 'rejected', reviewed_by: 'amy_official', reason: 'not true' }), 'rejected, no reason': waiting({ status: 'rejected', reviewed_by: 'amy_official', reason: S.NO_REASON }),
    'taken back': S.takenBack(waiting(), { by: { id: '31' }, at: AT }), 'taken back by an official': S.takenBack(waiting(), { by: { id: '71', username: 'amy_official' }, at: AT }), undone: S.undone(waiting()), forgotten: { id: 12, text: '', by: 'a member', at: AT, status: 'rejected' },
};
test('under the message: who is thanked and pinged, and when it goes away', () => {
    assert.deepStrictEqual(S.note(states.pending).allowedMentions, { parse: [], users: ['31'], repliedUser: false });
    assert.deepStrictEqual(S.note(states['pending, own']).allowedMentions, { parse: [], repliedUser: false });
    assert.match(S.note(states['other words']).content, /Saved like this:\n> Frost runes slow the boss\.$/);
    assert.match(S.note(states['changed by an official']).content, /Saved like this:/);
    assert.deepStrictEqual(S.note(states.approved).components, []);
    for (const gone of ['rejected', 'rejected, no reason', 'taken back', 'taken back by an official', 'undone', 'forgotten']) assert.strictEqual(S.note(states[gone]), null, gone);
});
test('to the officials: buttons as long as nobody has decided, and then what was decided and by whom', () => {
    for (const [state, r] of Object.entries(states)) {
        const post = S.review([r], '10');
        assert.strictEqual(post.components.length, r.status === 'pending' ? 1 : 0, state);
        assert.deepStrictEqual(post.allowedMentions, { parse: [] });
    }
    assert.match(S.review([states.approved], '10').content, /✅ \*\*amy\\_official\*\* added it to `runes\.frost`\.$/);
    assert.match(S.review([states.rejected], '10').content, /🗑️ \*\*amy\\_official\*\* said no: not true$/);
    assert.match(S.review([states['rejected, no reason']], '10').content, /said no\.$/);
    assert.match(S.review([states['taken back']], '10').content, /The author does not want it to be used\.$/);
    assert.match(S.review([states['taken back by an official']], '10').content, /amy\\_official\*\* took it back\.$/);
    assert.match(S.review([states.forgotten], '10').content, /from a member:\n🗑️ It was deleted\.$/);
});
test('the mark of a post is another one in every state, and the same for the same state', () => {
    const marks = Object.values(states).map((r) => S.markOf([r]));
    assert.strictEqual(new Set(marks).size, marks.length - 2, 'reworded and who saved it without an id do not change later');
    assert.strictEqual(S.markOf([waiting()]), S.markOf([waiting()]));
    assert.match(marks[0], /^[0-9a-f]{12}$/, 'no name and no word in it');
});
test('what members type can neither tag, link nor format anything', () => {
    const nasty = '@everyone **big** [free gems](https://x.y) `code` <@&5> ||hidden|| <#7>\n> quote';
    for (const { content } of [S.review([waiting({ text: nasty, by: '*_*' })], '10'), S.note(waiting({ text: nasty, reworded: true })), S.review([waiting({ status: 'rejected', reason: nasty })], '10'), S.review([waiting({ text: nasty }), waiting({ id: 13, text: nasty })], '10')]) {
        const bare = content.replace(/\\./g, '').replace(/\[a message\]\(https:\/\/discord\.com\/channels\/10\/5\/601\)/, '');
        assert.doesNotMatch(bare, /@everyone|\*\*big|\]\(|<@&|\|\||<#/, bare);
    }
});
test('every line of a suggestion stands in the quote', () => assert.match(S.review([waiting({ text: 'one\ntwo\nthree' })], '10').content, /> one\n> two\n> three\n/));
test('the longest ones still fit into a message of 2000 characters, whatever was decided', () => {
    for (const text of ['x'.repeat(4000), '*'.repeat(4000), 'a\n'.repeat(2000)]) for (const more of [{}, { status: 'approved', reviewed_by: NAME, approved_locator: `privilege_cards.${'k'.repeat(40)}_2` }, { status: 'rejected', reviewed_by: NAME, reason: '_'.repeat(900) }]) {
        const r = (id, extra = {}) => waiting({ id: 10000 + id, text, by: NAME, savedByName: NAME, edited_by: `${NAME} (at approval)`, edited_at: AT, saved_from: '1'.repeat(19) + '/' + '2'.repeat(19), ...more, ...extra });
        const many = [1, 2, 3, 4, 5].map((id) => r(id, { source: 'vision', confidence: 'medium', proposed_category: 'privilege_cards', proposed_key: 'k'.repeat(40) }));
        const mixed = many.map((x, i) => (i % 2 ? x : { ...x, status: 'pending' }));
        for (const [what, { content }] of Object.entries({ one: S.review([r(1)], '1'.repeat(19)), many: S.review(many, '1'), mixed: S.review(mixed, '1'), note: S.note(r(1, { status: 'pending' })), late: { content: S.text.tooLate(r(1, { status: 'rejected', reviewed_by: NAME })) }, keep: { content: S.text.notSaved() + S.text.keep(text) } })) assert.ok(content.length <= 2000, `${what}: ${content.length}`);
    }
});
test('five from one screenshot: a row of buttons for each that waits, with its number', () => {
    const all = [1, 2, 3, 4, 5].map((id) => waiting({ id, source: 'vision', confidence: 'high', proposed_category: 'runes', proposed_key: `rune_${id}`, ...(id === 2 ? { status: 'approved', reviewed_by: 'amy', approved_locator: 'runes.rune_2' } : {}) }));
    const post = S.review(all, '10');
    assert.deepStrictEqual(post.components.map((r) => r.components.map((b) => b.label)), [1, 3, 4, 5].map((n) => [`Add #${n}`, `Change #${n}`, `No to #${n}`]));
    assert.deepStrictEqual(S.idsOn(post, 'add'), [1, 3, 4, 5]);
    assert.deepStrictEqual(S.idsOn(S.note(waiting()), 'out'), [12]);
    assert.deepStrictEqual(S.idsOn(S.note(waiting()), 'add'), []);
});

// ── Boxes and menus: what Discord takes ─────────────────────────────────────

const parts = (x) => (Array.isArray(x) ? x : [x]).flatMap((c) => [c, ...parts(c.components || (c.component ? [c.component] : []))]);
test('the boxes are what Discord takes, also for the longest message and one of two letters', () => {
    const ids = { channelId: '1'.repeat(19), id: '2'.repeat(19) };
    const boxes = [S.saveModal(message({ ...ids, content: 'x'.repeat(4000) })), S.saveModal(message({ ...ids, content: 'ok' })), S.wordsModal(waiting({ text: 'y'.repeat(4500), edited_at: AT })), S.wordsModal(waiting({ text: 'short' })), S.reasonModal(waiting()), S.reasonModal(waiting({ savedBy: '31' })), S.answerModal({ id: 7, text: 'z'.repeat(200) })];
    for (const m of boxes) {
        assert.ok(m.title.length <= 45 && m.custom_id.length <= 100, m.title);
        for (const c of parts(m.components)) {
            if (c.type === 18) assert.ok(c.label.length <= 45 && (c.description || '').length <= 100, c.description);
            if (c.type === 4) { assert.ok(c.max_length <= 4000 && (c.placeholder || '').length <= 100); if (c.value !== undefined) assert.ok(c.value.length <= c.max_length && c.value.length >= (c.min_length || 0), `${m.title}: ${c.custom_id}`); }
        }
    }
    assert.match(boxes[0].components[0].description, /The message is longer than this box/);
    assert.doesNotMatch(boxes[1].components[0].description, /longer/);
});
test('the box for the reason says who reads it: nobody, when somebody else saved the message', () => {
    assert.match(S.reasonModal(waiting({ source: undefined })).components[0].description, /The member reads this/);
    assert.doesNotMatch(S.reasonModal(waiting()).components[0].description, /reads/);
});
test('the id of a box for the words changes with the words', () => {
    assert.notStrictEqual(S.wordsModal(waiting()).custom_id, S.wordsModal(waiting({ edited_at: AT })).custom_id);
    assert.strictEqual(S.wordsModal(waiting({ edited_at: AT })).custom_id, `sa:12:words:${S.versionOf({ edited_at: AT })}`);
});
test('every topic is in one of the menus, once', () => {
    const menus = S.topicMenus(12, KNOWLEDGE_CATEGORIES).map((r) => r.components[0]), values = menus.flatMap((m) => m.options.map((o) => o.value));
    assert.deepStrictEqual([...values].sort(), ['custom_facts', 'opinions', ...KNOWLEDGE_CATEGORIES].sort());
    for (const m of menus) assert.ok(m.options.length <= 25 && m.placeholder.length <= 150 && m.options.every((o) => o.label.length <= 100), m.placeholder);
    assert.ok(menus.length <= 5 && new Set(menus.map((m) => m.custom_id)).size === menus.length);
});

// ── Texts ───────────────────────────────────────────────────────────────────

test('no dash as punctuation, nothing that is missing, and "added" only when it was', () => {
    const t = S.text, texts = [
        ...Object.values(states).flatMap((r) => [...strings(S.review([r], '10')), ...strings(S.note(r) || ''), t.already(r), t.tooLate(r), t.saved(r)]), ...strings(S.review([states.pending, states.approved], '10')),
        ...Object.values(t.problems).map((f) => f()), t.needsRole('5', 'AI Enabled'), t.tooShort(), t.wait('Please wait.'), t.notSaved(), t.noNote(), t.keep('words'), t.onlyAuthor(), t.takenBack(), t.takenBackFor(), t.tooLateToTakeBack(), t.notUsed(), t.unknown(), t.newerWords(), t.whichTopic(3), t.added('runes.x'), t.answered(), t.failed(),
        ...[S.saveModal(message()), S.wordsModal(waiting()), S.reasonModal(waiting()), S.answerModal({ id: 1, text: 'What?' }), ...S.topicMenus(1, KNOWLEDGE_CATEGORIES)].flatMap(strings),
    ];
    for (const x of texts) assert.doesNotMatch(x, / [—–-] |undefined|null|NaN|\[object/, x);
    for (const [state, r] of Object.entries(states)) assert.strictEqual(/added/.test(t.already(r)) && !/not added/.test(t.already(r)), state === 'approved', state);
});

console.log(`\n${passed} passed${process.exitCode ? ', with FAILURES' : ''}`);
