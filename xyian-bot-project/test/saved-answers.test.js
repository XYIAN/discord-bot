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
    assert.deepStrictEqual([other.text, other.original_text, 'savedBy' in other, 'savedByName' in other, 'asked' in other], ['Frost slows.', 'Frost runes slow the boss.', false, false, false]);
});
test('taken back: no words are left, but the message is known, so that nobody saves it again', () => {
    const r = waiting({ original_text: 'first words', edited_by: 'amy' });
    const own = S.takenBack(r, { by: { id: '31', username: 'ana_name' }, at: AT }), official = S.takenBack(r, { by: { id: '71', username: 'amy' }, at: AT });
    assert.deepStrictEqual(own, { id: 12, text: '', by: 'ana_name', userId: '31', at: AT, status: 'rejected', reason: 'taken back by the author', withdrawn: true, source: 'message', saved_from: '5/601', reviewed_at: AT });
    assert.strictEqual(official.reviewed_by, 'amy');
    const nobody = S.takenBack(r, { by: null, at: AT });
    assert.deepStrictEqual([nobody.withdrawn, nobody.text, 'reviewed_by' in nobody, S.outcome(nobody)], [true, '', false, '🗑️ It was taken back.']);
    assert.ok(S.isFrom(own, '5', '601') && !S.isFrom(own, '5', '60'));
});
test('the author could not be told: nothing about anybody is left, and the message can be saved again', () => {
    const r = S.undone(waiting({ original_text: 'Frost, in the words of ana' }));
    assert.ok(S.isUndone(r) && !/ana|ben|31|32|601|Frost/.test(JSON.stringify(r)), JSON.stringify(r));
});

// ── Posts ───────────────────────────────────────────────────────────────────

const states = {
    pending: waiting(), 'pending, own': waiting({ savedBy: '31' }), 'pending, saver not known': waiting({ savedBy: undefined, savedByName: undefined }), 'other words': waiting({ original_text: 'frost is ok i guess' }), 'changed by an official': waiting({ original_text: 'frost is ok i guess', edited_by: 'amy_official', edited_at: AT }),
    approved: waiting({ status: 'approved', reviewed_by: 'amy_official', approved_locator: 'runes.frost' }), 'approved, other words': waiting({ original_text: 'frost is ok i guess', status: 'approved', reviewed_by: 'amy_official', approved_locator: 'runes.frost' }), rejected: waiting({ status: 'rejected', reviewed_by: 'amy_official', reason: 'not true' }), 'rejected, no reason': waiting({ status: 'rejected', reviewed_by: 'amy_official', reason: S.NO_REASON }),
    'taken back': S.takenBack(waiting(), { by: { id: '31' }, at: AT }), 'taken back by an official': S.takenBack(waiting(), { by: { id: '71', username: 'amy_official' }, at: AT }), undone: S.undone(waiting()), forgotten: { id: 12, text: '', by: 'a member', at: AT, status: 'rejected' },
};
test('under the message: who is thanked and pinged, and when it goes away', () => {
    assert.deepStrictEqual(S.note(states.pending).allowedMentions, { parse: [], users: ['31'], repliedUser: false });
    assert.deepStrictEqual(S.note(states['pending, own']).allowedMentions, { parse: [], repliedUser: false });
    assert.deepStrictEqual(S.note(states.approved).components, []);
    for (const gone of ['rejected', 'rejected, no reason', 'taken back', 'taken back by an official', 'undone', 'forgotten']) assert.strictEqual(S.note(states[gone]), null, gone);
});
test('under the message: that the words were changed, but never the words, because somebody else can have written them', () => {
    assert.strictEqual(S.note(states['other words']).content, '💾 Saved for Arch AI, thank you <@31>! The words were changed. An official checks it first and sees both versions.');
    assert.strictEqual(S.note(states['changed by an official']).content, S.note(states['other words']).content);
    assert.strictEqual(S.note(states['approved, other words']).content, "💾 An official added this to Arch AI, with changed words. Thank you!\n-# You don't want that? Tell an official, and they take it out.");
    assert.strictEqual(S.note(waiting({ savedBy: '31', original_text: 'x' })).content, '💾 Saved for Arch AI. The words were changed. An official checks it first and sees both versions.');
    // Only a question in front: the words of the author are the same, so nobody says that they were changed.
    const asked = waiting({ original_text: 'Frost runes slow the boss.', asked: true, text: 'What slows the boss? Frost runes slow the boss.' });
    assert.strictEqual(S.note(asked).content, '💾 Saved for Arch AI, thank you <@31>! A question was put in front of it. An official checks it first and sees both versions.');
    assert.match(S.note({ ...asked, status: 'approved' }).content, /^💾 An official added this to Arch AI, with a question in front of it\. Thank you!\n/);
    for (const more of [{ asked: undefined }, { edited_by: 'amy' }]) assert.match(S.note({ ...asked, ...more }).content, /The words were changed\./, 'somebody typed in the words of the author, so what stands there can be anything');
    assert.strictEqual(S.note(waiting({ savedBy: '31', status: 'approved' })).content, '💾 An official added this to Arch AI. Thank you!', 'whoever saved it themselves knows what they did');
    for (const [state, r] of Object.entries(states)) assert.doesNotMatch(JSON.stringify(S.note(r)), /[Ff]rost/, state);
    assert.doesNotMatch(S.note(waiting({ original_text: waiting().text, edited_by: 'amy', edited_at: AT })).content, /changed/, 'an official put the first words back');
});
test('the officials see both versions, and who changed the words, as long as it waits', () => {
    const post = (r) => S.review([r], '10').content;
    assert.match(post(states['other words']), /\n> Frost runes slow the boss\.\n-# ✏️ Words changed by \*\*ben\\_name\*\*\. The first version:\n> frost is ok i guess\n-# To put/);
    assert.match(post(states['changed by an official']), /Words changed by \*\*amy\\_official\*\*\. The first version:\n> frost is ok i guess\n/);
    assert.match(post(waiting({ original_text: 'frost is ok i guess', savedBy: undefined, savedByName: undefined })), /\n-# ✏️ The words were changed\. The first version:\n> frost is ok i guess\n/, 'who saved it is not known any more');
    assert.match(post(states['approved, other words']), /\n> Frost runes slow the boss\.\n-# ✏️ Words changed by \*\*ben\\_name\*\*\n✅/);
    assert.doesNotMatch(post(states.pending), /changed|first version/);
});
test('to the officials: buttons as long as nobody has decided, and then what was decided and by whom', () => {
    for (const [state, r] of Object.entries(states)) {
        const post = S.review([r], '10');
        assert.deepStrictEqual(post.components.map((c) => c.components.map((b) => b.label)), r.status === 'pending' ? [['Add it', 'Change the words', 'No']] : r.status === 'approved' ? [['Take it out again']] : [], state);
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
    assert.strictEqual(new Set(marks).size, marks.length - 1, 'only who saved it, without a name, does not change later');
    assert.strictEqual(S.markOf([waiting()]), S.markOf([waiting()]));
    assert.match(marks[0], /^[0-9a-f]{12}$/, 'no name and no word in it');
});
test('what members type can neither tag, link nor format anything', () => {
    const nasty = '@everyone **big** [free gems](https://x.y) `code` <@&5> ||hidden|| <#7>\n> quote';
    for (const { content } of [S.review([waiting({ text: nasty, by: '*_*' })], '10'), S.review([waiting({ original_text: nasty })], '10'), S.review([waiting({ status: 'rejected', reason: nasty })], '10'), S.review([waiting({ text: nasty }), waiting({ id: 13, text: nasty })], '10')]) {
        const bare = content.replace(/\\./g, '').replace(/\[a message\]\(https:\/\/discord\.com\/channels\/10\/5\/601\)/, '');
        assert.doesNotMatch(bare, /@everyone|\*\*big|\]\(|<@&|\|\||<#/, bare);
    }
});
test('every line of a suggestion stands in the quote', () => assert.match(S.review([waiting({ text: 'one\ntwo\nthree' })], '10').content, /> one\n> two\n> three\n/));
test('the longest ones still fit into a message of 2000 characters, whatever was decided', () => {
    for (const text of ['x'.repeat(4000), '*'.repeat(4000), 'a\n'.repeat(2000)]) for (const more of [{}, { status: 'approved', reviewed_by: NAME, approved_locator: `privilege_cards.${'k'.repeat(40)}_2` }, { status: 'rejected', reviewed_by: NAME, reason: '_'.repeat(900) }]) {
        const r = (id, extra = {}) => waiting({ id: 10000 + id, text, original_text: `${text}.`, by: NAME, savedByName: NAME, edited_by: `${NAME} (at approval)`, edited_at: AT, saved_from: '1'.repeat(19) + '/' + '2'.repeat(19), ...more, ...extra });
        const many = [1, 2, 3, 4, 5].map((id) => r(id, { source: 'vision', confidence: 'medium', proposed_category: 'privilege_cards', proposed_key: 'k'.repeat(40) }));
        const mixed = many.map((x, i) => (i % 2 ? x : { ...x, status: 'pending' }));
        for (const [what, { content }] of Object.entries({ one: S.review([r(1)], '1'.repeat(19)), many: S.review(many, '1'), mixed: S.review(mixed, '1'), waiting: S.review([r(1, { status: 'pending' })], '1'.repeat(19)), outdated: S.outdated(S.review(mixed, '1'), [10001, 10002, 10003, 10004], [mixed[4]]), note: S.note(r(1, { status: 'pending' })), late: { content: S.text.tooLate(r(1, { status: 'rejected', reviewed_by: NAME })) }, keep: { content: S.text.notSaved() + S.text.keep(text) } })) assert.ok(content.length <= 2000, `${what}: ${content.length}`);
    }
});
test('five from one screenshot: a row of buttons for each that waits, with its number', () => {
    const all = [1, 2, 3, 4, 5].map((id) => waiting({ id, source: 'vision', confidence: 'high', proposed_category: 'runes', proposed_key: `rune_${id}`, ...(id === 2 ? { status: 'approved', reviewed_by: 'amy', approved_locator: 'runes.rune_2' } : {}) }));
    const post = S.review(all, '10');
    assert.deepStrictEqual(post.components.map((r) => r.components.map((b) => b.label)), [1, 2, 3, 4, 5].map((n) => (n === 2 ? ['Take out #2'] : [`Add #${n}`, `Change #${n}`, `No to #${n}`])));
    assert.deepStrictEqual(S.idsOn(post, 'add'), [1, 3, 4, 5].map((id) => S.refOf({ id, at: AT })));
    assert.deepStrictEqual(S.idsOn(post, 'add', 'undo'), all.map(S.refOf));
    assert.deepStrictEqual(S.idsOn(S.note(waiting()), 'out'), [S.refOf(waiting())]);
    assert.deepStrictEqual(S.idsOn(S.note(waiting()), 'add'), []);
});

// ── An older copy of the ledger was put back ───────────────────────────────

test('a suggestion is known by its number and its time, whatever happens to it, and another one with that number is not it', () => {
    const ref = S.refOf(waiting()), other = waiting({ at: '2026-12-24T12:00:00.000Z' });
    for (const [state, r] of Object.entries(states)) assert.strictEqual(S.byRef([null, r], ref), r, state);
    assert.deepStrictEqual([S.byRef([other], ref), S.byRef([], ref), S.byRef([other], S.refOf(other))], [null, undefined, other]);
    assert.match(S.refOf({ id: 3 }), /^3-0$/, 'without a time');
    for (const m of [S.wordsModal(waiting()), S.reasonModal(waiting())]) assert.ok(m.custom_id.startsWith(`sa:${ref}:`), m.custom_id);
    assert.ok(`sa-r${S.refOf({ id: 99999, at: AT })}`.length <= 25, 'Discord takes 25 characters');
});
test('the post about one that is gone keeps its words, says why, and has no button any more', () => {
    const { content, components } = S.review([states['other words']], '10'), out = S.outdated({ content, components }, [12], []);
    assert.match(out.content, /\n> Frost runes slow the boss\.\n[^\n]*The first version:\n> frost is ok i guess\n-# ⚠️ An older copy of the list was put back, and this suggestion is not on it\. Still useful\? Then open the message and save it again, so that the author gets the credit\.$/);
    assert.deepStrictEqual(out.components, []);
    assert.strictEqual(S.outdated(S.review([states.approved], '10'), [12], []), null, 'it was decided, and that stays true');
    const three = [1, 2, 3].map((id) => waiting({ id, source: 'vision', text: 'x'.repeat(900) })), some = S.outdated(S.review(three, '10'), [2, 3], [three[0]]);
    assert.match(some.content, /, and #2 and #3 from this post are not on it\./);
    assert.doesNotMatch(some.content, /There is more|To put it/);
    assert.deepStrictEqual(some.components.map((r) => r.components[0].label), ['Add #1']);
    assert.match(S.outdated(S.review(three, '10'), [2], [three[0], three[2]]).content, /, and #2 from this post is not on it\./);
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
    assert.strictEqual(S.wordsModal(waiting({ edited_at: AT })).custom_id, `sa:${S.refOf(waiting())}:words:${S.versionOf({ edited_at: AT })}`);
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
    for (const some of [[], [states.pending]]) texts.push(S.outdated(S.review([states.pending], '10'), [12], some).content);
    for (const x of texts) assert.doesNotMatch(x, / [—–-] |undefined|null|NaN|\[object/, x);
    for (const [state, r] of Object.entries(states)) assert.strictEqual(/added/.test(t.already(r)) && !/not added/.test(t.already(r)), state.startsWith('approved'), state);
});

test('there are no words to give back when nothing was typed', () => { for (const x of ['', '  ', '\n']) assert.strictEqual(S.text.keep(x), ''); });

console.log(`\n${passed} passed${process.exitCode ? ', with FAILURES' : ''}`);
