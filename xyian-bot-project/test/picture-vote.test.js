'use strict';

// Tests for the picture vote, written from the specification. Run:
//   node xyian-bot-project/test/picture-vote.test.js
//
// The first half is lib/picture-vote.js (pure rules and texts). The second half
// is lib/picture-vote-desk.js against `world()`: a small Discord, a disk, a clock
// and the `later` timers. restart() throws the running desk away and starts a new
// one from what was really saved, like a Railway redeploy. Nothing here waits on a
// real timer or touches the network.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { ActionRow, Embed, MessagePayload, Collection, Options } = require('discord.js');
const P = require('../lib/picture-vote');
const { createPictureVote } = require('../lib/picture-vote-desk');
const { buildDailyReset } = require('../lib/daily-reset');
const { ringer, ONLY, LINE, HINT, TAG_LINE, BUTTON, rows, hasButton } = require('./fixtures/pings');
const { bell } = require('../lib/ping-roles');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const T = (iso) => Date.parse(iso);
const SECOND = 1000, MINUTE = 60e3, HOUR = 3600e3, DAY = 24 * HOUR;
const T0 = T('2026-12-23T20:00:00Z');
const V2 = 32768, ONLY_YOU = 64;
const ADMIN = '9001', MOD = '9002';

// ── Reading payloads the way Discord would ──────────────────────────────────

const TARGET = { client: { options: { jsonTransformer: Options.createDefault().jsonTransformer || ((x) => x) } } };
/** What discord.js would really put on the wire for this payload. */
const body = (payload) => new MessagePayload(TARGET, typeof payload === 'string' ? { content: payload } : payload).resolveBody().body;
/** Every component, nested ones too: Discord counts them all. */
function* nodes(list) {
    for (const c of list || []) {
        yield c;
        yield* nodes(c.components);
        if (c.accessory) yield* nodes([c.accessory]);
        if (c.component) yield* nodes([c.component]);
    }
}
const all = (b) => [...nodes(b.components)];
const buttons = (b) => all(b).filter((c) => c.type === 2);
const ids = (b) => buttons(b).filter((c) => c.style !== 5).map((c) => c.custom_id);
/** The result is the message with a button that links to the vote. */
const linkOf = (b) => (buttons(b).find((c) => c.style === 5) || {}).url;
const namesIn = (b) => [...JSON.stringify(b.components || []).matchAll(/attachment:\/\/([^"]+)/g)].map((m) => m[1]);
const embedText = (e) => [e.title, e.description, ...(e.fields || []).flatMap((f) => [f.name, f.value]), e.footer && e.footer.text, e.author && e.author.name].filter(Boolean).join('\n');
/** Every word a reader sees in a message, whatever kind of message it is. */
function said(payload) {
    if (payload == null) return '';
    const b = body(payload);
    return [b.content, ...(b.embeds || []).map(embedText), ...all(b).filter((c) => c.type === 10).map((c) => c.content)].filter(Boolean).join('\n');
}
/** A Components V2 message that Discord would accept. Returns its body. */
function fits(payload, what = 'payload') {
    const b = body(payload);
    assert.strictEqual(b.flags & V2, V2, `${what}: Components V2 flag`);
    assert.ok(!b.content && !(b.embeds || []).length, `${what}: a V2 message cannot carry content or embeds`);
    const list = all(b);
    assert.ok(list.length <= 40, `${what}: ${list.length} components, Discord allows 40`);
    const text = list.filter((c) => c.type === 10).map((c) => c.content);
    assert.ok(text.every((t) => typeof t === 'string' && t.length > 0), `${what}: an empty text block`);
    const length = text.join('').length;
    assert.ok(length <= 4000, `${what}: ${length} characters of text, Discord allows 4000`);
    for (const row of list.filter((c) => c.type === 1)) {
        assert.ok(row.components.length >= 1 && row.components.length <= 5, `${what}: a row of ${row.components.length} buttons`);
        assert.ok(row.components.every((c) => c.type === 2) || row.components.length === 1, `${what}: a menu needs a row of its own`);
    }
    for (const menu of list.filter((c) => c.type === 3)) {
        assert.ok(menu.options.length >= 1 && menu.options.length <= 25, `${what}: a menu of ${menu.options.length}`);
        assert.ok(menu.custom_id.length <= 100 && (menu.placeholder || '').length <= 150, `${what}: ${menu.custom_id}`);
        for (const o of menu.options) assert.ok(o.label.length >= 1 && o.label.length <= 100 && o.value.length <= 100 && (o.description || '').length <= 100, `${what}: ${o.label}`);
        assert.strictEqual(new Set(menu.options.map((o) => o.value)).size, menu.options.length, `${what}: the same value twice in a menu`);
        const most = menu.max_values ?? 1, preset = menu.options.filter((o) => o.default).length;
        assert.ok((menu.min_values ?? 1) <= most && most <= menu.options.length && preset <= most, `${what}: ${menu.custom_id} allows ${most}, preset ${preset}`);
    }
    for (const s of list.filter((c) => c.type === 9)) assert.ok(s.components.length >= 1 && s.components.length <= 3 && s.accessory, `${what}: a section needs 1 to 3 texts and an accessory`);
    for (const g of list.filter((c) => c.type === 12)) assert.ok(g.items.length >= 1 && g.items.length <= 10, `${what}: a gallery of ${g.items.length}`);
    for (const btn of buttons(b)) {
        assert.ok(typeof btn.label === 'string' && btn.label.length >= 1 && btn.label.length <= 80, `${what}: a button label of ${String(btn.label).length}`);
        if (btn.style === 5) assert.ok(/^https:\/\//.test(btn.url) && btn.url.length <= 512 && !btn.custom_id, `${what}: a link button takes a url and no custom id`);
        else assert.ok(btn.custom_id.length <= 100, `${what}: a custom id of ${btn.custom_id.length}`);
    }
    const custom = list.map((c) => c.custom_id).filter(Boolean);
    assert.strictEqual(new Set(custom).size, custom.length, `${what}: the same custom id twice`);
    return b;
}
/** Nobody can be pinged by this message. */
function pingsNobody(payload, what = 'payload') {
    const m = body(payload).allowed_mentions;
    assert.ok(m && Array.isArray(m.parse) && m.parse.length === 0 && !(m.users || []).length && !(m.roles || []).length, `${what}: allowed mentions are ${JSON.stringify(m)}`);
}
const TILE = String(fs.readFileSync(path.join(__dirname, '..', 'assets', 'picture-vote-other.png')));
const media = (b, type) => all(b).filter((c) => c.type === type);
const lines = (payload) => said(payload).split('\n');

// Loose wording.
const CLOSED = /clos|ended|\bover\b|no longer|finished|not open/i;
const AGAIN = /again|retry/i;
const FAILED = /not|n't|fail|wrong|error|problem|unable|❌|⚠️/i;

// ── lib/picture-vote.js ─────────────────────────────────────────────────────

const CHOICES = ['Apple', 'Berry', 'Cocoa'];
function vote(over = {}) {
    return P.createVote({ id: 'v1', question: 'Best cake?', choices: CHOICES, days: 7, images: ['1.png'], guildId: 'g', channelId: 'votes', test: false, by: ADMIN, now: T0, ...over });
}
const must = (r) => { assert.strictEqual(r.ok, true, JSON.stringify(r)); return r.vote; };
/** Cast a list of [userId, choice, text] one second apart. */
const votes = (v, list, from = T0) => list.reduce((acc, [userId, choice, text], i) => must(P.cast(acc, { userId, choice, text, now: from + (i + 1) * SECOND })), v);
const row = (v, label) => P.tally(v).rows.find((r) => r.label === label);
const frozen = (x) => { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(frozen); } return x; };

test('LIMITS are the documented numbers', () => {
    assert.deepStrictEqual({ ...P.LIMITS }, { question: 200, choice: 60, minChoices: 2, maxChoices: 6, idea: 200, minDays: 1, maxDays: 14, days: 7, imageBytes: 8 * 1024 * 1024, totalBytes: 24 * 1024 * 1024 });
});

test('parseStart: the plain form, with 7 days when none is given', () => {
    assert.deepStrictEqual(P.parseStart('Best cake? | Apple | Berry'), { ok: true, question: 'Best cake?', choices: ['Apple', 'Berry'], days: 7 });
    assert.deepStrictEqual(P.parseStart('Best cake?|Apple|Berry|Cocoa|3 days'), { ok: true, question: 'Best cake?', choices: ['Apple', 'Berry', 'Cocoa'], days: 3 });
});
test('parseStart: line breaks, tabs and runs of spaces become one space', () => {
    assert.deepStrictEqual(P.parseStart('  Best\n   cake\r\nof all?\n| Apple\n  pie |\tBerry \t tart\n|\n2 days\n'), { ok: true, question: 'Best cake of all?', choices: ['Apple pie', 'Berry tart'], days: 2 });
});
test('parseStart: double bars and bars at either end leave no empty choice', () => {
    assert.deepStrictEqual(P.parseStart('Best cake? || Apple ||| Berry |  | Cocoa |'), { ok: true, question: 'Best cake?', choices: ['Apple', 'Berry', 'Cocoa'], days: 7 });
    assert.deepStrictEqual(P.parseStart('Best cake? | Apple | Berry || 5 days ||'), { ok: true, question: 'Best cake?', choices: ['Apple', 'Berry'], days: 5 });
});
test('parseStart: "Other" typed as a choice is dropped, in any case, and does not count towards the limits', () => {
    for (const other of ['Other', 'other', 'OTHER', ' oThEr ']) {
        assert.deepStrictEqual(P.parseStart(`Best cake? | Apple | ${other} | Berry`).choices, ['Apple', 'Berry'], other);
    }
    assert.deepStrictEqual(P.parseStart('Q? | A | B | C | D | E | F | Other | 3 days'), { ok: true, question: 'Q?', choices: ['A', 'B', 'C', 'D', 'E', 'F'], days: 3 });
    assert.deepStrictEqual(P.parseStart('Q? | A | B | other | OTHER').choices, ['A', 'B'], 'typed twice is not "twice"');
    assert.deepStrictEqual(P.parseStart('Q? | Apple | Other'), { ok: false, reason: 'few' }, 'one real choice is too few');
    assert.deepStrictEqual(P.parseStart('Q? | Others | Another | Other one').choices, ['Others', 'Another', 'Other one'], 'only the exact word');
});
test('parseStart: days in every accepted form, only as the LAST part', () => {
    for (const [form, days] of [['days=3', 3], ['days 3', 3], ['3 days', 3], ['1 day', 1], ['DAYS=3', 3], ['Days 14', 14], ['14 DAYS', 14], ['1 Day', 1], ['days=1', 1], ['  2   days  ', 2], ['10 days', 10]]) {
        assert.deepStrictEqual(P.parseStart(`Q? | A | B | ${form}`), { ok: true, question: 'Q?', choices: ['A', 'B'], days }, form);
    }
    assert.deepStrictEqual(P.parseStart('Q? | 3 days | A | B'), { ok: true, question: 'Q?', choices: ['3 days', 'A', 'B'], days: 7 }, 'not last: it is a choice');
    assert.deepStrictEqual(P.parseStart('Q? | A | days=2 | B | 4 days'), { ok: true, question: 'Q?', choices: ['A', 'days=2', 'B'], days: 4 });
    assert.strictEqual(typeof P.parseStart('Q? | A | B | days=3').days, 'number');
});
test('parseStart: days outside 1 to 14 are refused', () => {
    for (const form of ['0 days', '15 days', 'days=0', 'days 15', 'days=99', '365 days']) {
        assert.deepStrictEqual(P.parseStart(`Q? | A | B | ${form}`), { ok: false, reason: 'days' }, form);
    }
});
test('parseStart: a last part that looks like a time in another form is refused as `time`, not taken as a choice', () => {
    for (const form of ['3d', '2 weeks', '24 hours', '3D', '1 week', '2 Weeks', '48 HOURS', '1 hour']) {
        assert.deepStrictEqual(P.parseStart(`Q? | A | B | ${form}`), { ok: false, reason: 'time' }, form);
    }
    assert.deepStrictEqual(P.parseStart('Q? | A | B | 2.5 days'), { ok: false, reason: 'time' });
    assert.deepStrictEqual(P.parseStart('Which art style? | Flat | 2D | 3D'), { ok: false, reason: 'time' }, 'the spec: only a real duration after it makes 3D a choice');
    assert.deepStrictEqual(P.parseStart('Which art style? | Flat | 2D | 3D | 7 days'), { ok: true, question: 'Which art style?', choices: ['Flat', '2D', '3D'], days: 7 });
    assert.deepStrictEqual(P.parseStart('How long? | 24 hours | 2 weeks | 3d | days=2'), { ok: true, question: 'How long?', choices: ['24 hours', '2 weeks', '3d'], days: 2 });
    assert.deepStrictEqual(P.parseStart('How long? | 3d | 2 weeks | A day'), { ok: true, question: 'How long?', choices: ['3d', '2 weeks', 'A day'], days: 7 }, 'only the last part is looked at');
});
test('parseStart: a choice that is only a number is a choice, not a duration', () => {
    assert.deepStrictEqual(P.parseStart('How many chapters? | 1 | 2 | 3'), { ok: true, question: 'How many chapters?', choices: ['1', '2', '3'], days: 7 });
    assert.deepStrictEqual(P.parseStart('How many? | 7 | 14 | 3 days'), { ok: true, question: 'How many?', choices: ['7', '14'], days: 3 });
    assert.deepStrictEqual(P.parseStart('How many? | 0 | 99'), { ok: true, question: 'How many?', choices: ['0', '99'], days: 7 });
});
test('parseStart: the reasons for a refusal', () => {
    const reason = (text) => { const r = P.parseStart(text); assert.strictEqual(r.ok, false, text); assert.deepStrictEqual(Object.keys(r).sort(), ['ok', 'reason']); return r.reason; };
    for (const nothing of ['', '   ', '\n\t', '|', ' | | ', undefined]) assert.strictEqual(reason(nothing), 'usage', JSON.stringify(nothing));
    assert.strictEqual(reason('Q? | Apple'), 'few');
    assert.ok(['few', 'usage'].includes(reason('Just a question?')), 'a question and no choice at all');
    assert.strictEqual(reason('Q? | Apple | 3 days'), 'few', 'the duration is not a choice');
    assert.strictEqual(reason('Q? | A | B | C | D | E | F | G'), 'many');
    assert.strictEqual(reason('Q? | Apple | Berry | apple'), 'twice');
    assert.strictEqual(reason('Q? | Apple  pie | APPLE PIE'), 'twice', 'after the spaces are collapsed');
    assert.strictEqual(reason(`${'q'.repeat(201)} | A | B`), 'question-long');
    assert.strictEqual(reason(`Q? | A | ${'c'.repeat(61)}`), 'choice-long');
});
test('parseStart: exactly at the limits is fine, measured after the spaces are collapsed', () => {
    const q = 'q'.repeat(200), six = [1, 2, 3, 4, 5, 6].map((n) => String(n).repeat(60));
    assert.deepStrictEqual(P.parseStart(`  ${q}  | ${six.join('  |  ')} | 14 days`), { ok: true, question: q, choices: six, days: 14 });
    const spaced = `${'w'.repeat(29)}   ${'w'.repeat(30)}`;       // 60 once collapsed
    assert.deepStrictEqual(P.parseStart(`Q? | ${spaced} | B`).choices, [`${'w'.repeat(29)} ${'w'.repeat(30)}`, 'B']);
});

test('emptyState and createVote', () => {
    assert.deepStrictEqual(P.emptyState(), { open: [], past: [] });
    assert.notStrictEqual(P.emptyState().open, P.emptyState().open, 'a fresh object each time');
    const v = P.createVote({ id: 'abc', question: 'Q?', choices: ['A', 'B'], days: 3, images: ['1.png', '2.jpg'], guildId: 'g', channelId: 'c', test: true, by: ADMIN, now: T0 });
    assert.deepStrictEqual({ ...v }, { ...v, id: 'abc', question: 'Q?', choices: ['A', 'B'], days: 3, images: ['1.png', '2.jpg'], guildId: 'g', channelId: 'c', test: true, by: ADMIN, startedAt: T0, closesAt: T0 + 3 * DAY, messageId: null, ballots: {} });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(v)), v, 'survives the state file');
});

test('one vote per person: a new one replaces the old, and `before` says what it was', () => {
    let r = P.cast(vote(), { userId: '1', choice: 0, now: T0 + 1 });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.before, null);
    r = P.cast(r.vote, { userId: '1', choice: 2, now: T0 + 2 });
    assert.strictEqual(r.before, 0);
    assert.deepStrictEqual(P.tally(r.vote).rows.map((x) => x.votes), [0, 0, 1, 0]);
    r = P.cast(r.vote, { userId: '1', choice: 'other', text: 'Lemon', now: T0 + 3 });
    assert.strictEqual(r.before, 2);
    assert.deepStrictEqual(P.tally(r.vote).rows.map((x) => x.votes), [0, 0, 0, 1]);
    r = P.cast(r.vote, { userId: '1', choice: 1, now: T0 + 4 });
    assert.strictEqual(r.before, 'other');
    assert.deepStrictEqual(P.tally(r.vote).rows.map((x) => x.votes), [0, 1, 0, 0]);
    assert.strictEqual(P.tally(r.vote).total, 1);
});
test('the same choice again, an unknown choice, a blank idea and a closed vote are refused', () => {
    const v = votes(vote(), [['1', 1]]);
    assert.deepStrictEqual(P.cast(v, { userId: '1', choice: 1, now: T0 + 5 }), { ok: false, reason: 'same' });
    for (const choice of [3, 99, -1, 1.5, 'nope', undefined, null, NaN]) assert.deepStrictEqual(P.cast(v, { userId: '2', choice, now: T0 + 5 }), { ok: false, reason: 'unknown' }, String(choice));
    for (const text of ['', '   ', '\n\t ', undefined, null]) assert.deepStrictEqual(P.cast(v, { userId: '2', choice: 'other', text, now: T0 + 5 }), { ok: false, reason: 'empty' }, JSON.stringify(text));
    assert.strictEqual(P.cast(v, { userId: '2', choice: 0, now: v.closesAt - 1 }).ok, true);
    assert.deepStrictEqual(P.cast(v, { userId: '2', choice: 0, now: v.closesAt }), { ok: false, reason: 'closed' });
    assert.deepStrictEqual(P.cast(v, { userId: '2', choice: 'other', text: 'Lemon', now: v.closesAt + DAY }), { ok: false, reason: 'closed' });
    assert.strictEqual(P.tally(v).total, 1, 'a refusal changes nothing');
});
test('ideas: whitespace collapsed, trimmed, cut at 200, and a new text replaces the old', () => {
    let v = votes(vote(), [['1', 'other', '  Lemon \n\n  drizzle\t cake  ']]);
    assert.deepStrictEqual(P.tally(v).ideas, [{ userId: '1', text: 'Lemon drizzle cake' }]);
    v = votes(v, [['1', 'other', 'Carrot']]);
    assert.deepStrictEqual(P.tally(v).ideas, [{ userId: '1', text: 'Carrot' }]);
    assert.strictEqual(row(v, P.tally(v).rows[3].label).votes, 1);
    v = votes(v, [['2', 'other', 'x'.repeat(500)]]);
    assert.strictEqual(P.tally(v).ideas.find((i) => i.userId === '2').text, 'x'.repeat(200));
    assert.strictEqual(P.tally(v).total, 2);
});
test('moving from Other to a picture takes the idea off the board', () => {
    const v = votes(vote(), [['1', 'other', 'Lemon'], ['2', 'other', 'Carrot'], ['1', 0]]);
    assert.deepStrictEqual(P.tally(v).ideas, [{ userId: '2', text: 'Carrot' }]);
    assert.deepStrictEqual(P.tally(v).rows.map((r) => r.votes), [1, 0, 0, 1]);
});
test('hideIdea: the idea goes, the vote still counts as Other, and it stays hidden whatever they do next', () => {
    let v = votes(vote(), [['1', 'other', 'Rude words'], ['2', 'other', 'Carrot']]);
    const hidden = P.hideIdea(v, '1');
    assert.strictEqual(hidden.ok, true);
    v = hidden.vote;
    assert.deepStrictEqual(P.tally(v).ideas, [{ userId: '2', text: 'Carrot' }]);
    assert.deepStrictEqual(P.tally(v).rows.map((r) => r.votes), [0, 0, 0, 2]);
    assert.strictEqual(P.hideIdea(v, '1').ok, false, 'nothing left to hide');
    v = votes(v, [['1', 'other', 'Rude words again']]);
    assert.deepStrictEqual(P.tally(v).ideas.map((i) => i.userId), ['2'], 'typed again');
    v = votes(v, [['1', 0], ['1', 'other', 'Now I am polite']]);
    assert.deepStrictEqual(P.tally(v).ideas.map((i) => i.userId), ['2'], 'switched away and back');
    assert.deepStrictEqual(P.tally(v).rows.map((r) => r.votes), [0, 0, 0, 2]);
    for (const state of ['open', 'preview', 'closed']) assert.doesNotMatch(said(P.render(v, { state })), /Rude|polite/, state);
    assert.doesNotMatch(said(P.resultPayload(v, 'https://discord.com/channels/g/votes/1')), /Rude|polite/);
    assert.doesNotMatch(JSON.stringify(P.summary(v, T0 + DAY).ideas), /Rude|polite/);
});
test('an idea nobody can see is empty; joiners inside emoji and accents stay', () => {
    const cast = (text) => P.cast(vote(), { userId: '1', choice: 'other', text, now: T0 + 1 });
    for (const code of [0x3164, 0x2800, 0x200d, 0x200c, 0x2060, 0x00ad, 0x061c, 0x115f, 0x1160, 0xffa0, 0xfe0f, 0x0301, 0xe0041, 0x180e]) {
        assert.deepStrictEqual(cast(String.fromCodePoint(code).repeat(3)), { ok: false, reason: 'empty' }, code.toString(16));
    }
    for (const text of ['👩‍🚀', '❤️', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', 'ไทย', 'می‌خواهم', 'cafe\u0301', '?', '7']) assert.strictEqual(cast(text).vote.ballots['1'].text, text, text);
    assert.strictEqual(cast('Le\u3164mon\u2060').vote.ballots['1'].text, 'Lemon');
});
test('hideIdea refuses someone who shows no idea', () => {
    const v = votes(vote(), [['1', 0], ['2', 'other', 'Carrot']]);
    assert.strictEqual(P.hideIdea(v, '1').ok, false, 'voted for a picture');
    assert.strictEqual(P.hideIdea(v, '404').ok, false, 'never voted');
    assert.strictEqual(P.hideIdea(vote(), '1').ok, false);
});
test('tally: rows in order with Other last, rounded percent, and every leader marked', () => {
    const empty = P.tally(vote());
    assert.strictEqual(empty.total, 0);
    assert.deepStrictEqual(empty.rows.map((r) => [r.label, r.votes, r.percent, r.leads]), [['Apple', 0, 0, false], ['Berry', 0, 0, false], ['Cocoa', 0, 0, false], [empty.rows[3].label, 0, 0, false]]);
    assert.match(empty.rows[3].label, /other/i);
    assert.deepStrictEqual(empty.ideas, []);

    const three = P.tally(votes(vote(), [['1', 0], ['2', 0], ['3', 1]]));
    assert.deepStrictEqual(three.rows.map((r) => [r.votes, r.percent, r.leads]), [[2, 67, true], [1, 33, false], [0, 0, false], [0, 0, false]]);

    const tie = P.tally(votes(vote(), [['1', 0], ['2', 'other', 'Lemon'], ['3', 1], ['4', 0], ['5', 'other', 'Carrot']]));
    assert.strictEqual(tie.total, 5);
    assert.deepStrictEqual(tie.rows.map((r) => [r.votes, r.percent, r.leads]), [[2, 40, true], [1, 20, false], [0, 0, false], [2, 40, true]]);

    const one = P.tally(votes(vote(), [['1', 2]]));
    assert.deepStrictEqual(one.rows.map((r) => [r.votes, r.percent, r.leads]), [[0, 0, false], [0, 0, false], [1, 100, true], [0, 0, false]]);
});
test('tally: ideas newest first', () => {
    const v = votes(vote(), [['1', 'other', 'first'], ['2', 'other', 'second'], ['3', 0], ['4', 'other', 'third']]);
    assert.deepStrictEqual(P.tally(v).ideas, [{ userId: '4', text: 'third' }, { userId: '2', text: 'second' }, { userId: '1', text: 'first' }]);
});
test('the count always equals the number of people, through 3000 random votes, changes and hides', () => {
    let seed = 11; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    let v = vote(); const last = new Map();
    for (let n = 0; n < 3000; n++) {
        const userId = String(100 + Math.floor(rnd() * 60)), pick = Math.floor(rnd() * 6);
        if (pick === 5) { const r = P.hideIdea(v, userId); if (r.ok) v = r.vote; continue; }
        const choice = pick >= 3 ? 'other' : pick;
        const r = P.cast(v, { userId, choice, text: `idea ${n}`, now: T0 + n });
        if (r.ok) { v = r.vote; last.set(userId, choice); } else assert.strictEqual(r.reason, 'same');
        const t = P.tally(v);
        assert.strictEqual(t.total, last.size);
        assert.strictEqual(t.rows.reduce((sum, x) => sum + x.votes, 0), last.size);
    }
    const t = P.tally(v);
    for (const [i, key] of [0, 1, 2, 'other'].entries()) assert.strictEqual(t.rows[i].votes, [...last.values()].filter((c) => c === key).length);
    assert.ok(t.ideas.length <= t.rows[3].votes);
    assert.strictEqual(new Set(t.ideas.map((i) => i.userId)).size, t.ideas.length, 'one idea per person');
});
test('nothing changes its arguments', () => {
    const v = frozen(votes(vote(), [['1', 0], ['2', 'other', 'Lemon'], ['3', 'other', 'Carrot']]));
    const before = JSON.stringify(v);
    P.cast(v, frozen({ userId: '4', choice: 1, now: T0 + HOUR }));
    P.cast(v, { userId: '1', choice: 'other', text: 'Plum', now: T0 + HOUR });
    P.cast(v, { userId: '2', choice: 0, now: T0 + HOUR });
    P.hideIdea(v, '2');
    P.tally(v);
    for (const state of ['open', 'preview', 'closed']) P.render(v, { state });
    P.ideaModal(v, '2');
    P.resultPayload(v, 'https://discord.com/channels/g/votes/1');
    P.summary(v, T0 + DAY);
    const state = frozen({ open: [v], past: [] });
    P.openForReset(state, T0 + HOUR);
    assert.strictEqual(JSON.stringify(v), before);
    assert.notStrictEqual(P.cast(v, { userId: '4', choice: 1, now: T0 + HOUR }).vote, v);
});

// ── render ──────────────────────────────────────────────────────────────────

test('tally: only every vote is 100%, and one vote is never 0%', () => {
    const v = votes(vote(), Array.from({ length: 300 }, (_, i) => [String(1000 + i), i ? 0 : 1]));
    assert.deepStrictEqual(P.tally(v).rows.map((r) => r.percent), [99, 1, 0, 0]);
});
test('render, open: the question, every choice with votes and percent, the closing time, and the buttons in order', () => {
    const v = votes(vote(), [['1', 0], ['2', 0], ['3', 1]]);
    const payload = P.render(v, { state: 'open' });
    assert.strictEqual(payload.flags, V2);
    assert.deepStrictEqual(payload.allowedMentions, { parse: [] });
    const b = fits(payload);
    const text = said(payload);
    assert.ok(text.includes('Best cake?'));
    for (const c of CHOICES) assert.ok(text.includes(c), c);
    assert.match(text, /67\s?%/);
    assert.match(text, /33\s?%/);
    assert.match(text, /other/i);
    assert.match(text, new RegExp(`<t:${v.closesAt / 1000}(:[a-zA-Z])?>`));
    assert.doesNotMatch(text, /\btest\b/i);
    assert.doesNotMatch(text, /undefined|null|NaN/);
    assert.deepStrictEqual(ids(b), ['pv:v1:0', 'pv:v1:1', 'pv:v1:2', 'pv:v1:other']);
    assert.ok(buttons(b).every((x) => !x.disabled && x.style !== 5));
    assert.match(buttons(b)[3].label, /other/i);
});
const shownIn = (b) => media(b, 12).map((g) => g.items.map((i) => i.media.url.replace('attachment://', '')));
test('render: one picture is a gallery of one and no thumbnails; one per choice also gets a thumbnail each', () => {
    const one = body(P.render(vote(), { state: 'open' }));
    assert.deepStrictEqual(shownIn(one), [['1.png']]);
    assert.strictEqual(media(one, 11).length, 0);
    const images = ['1.png', '2.jpg', '3.webp'];
    const each = body(P.render(vote({ images }), { state: 'open' }));
    assert.deepStrictEqual(media(each, 11).map((t) => t.media.url), images.map((n) => `attachment://${n}`), 'in the order of the choices');
    for (const s of all(each).filter((c) => c.type === 9 && c.accessory.type === 11)) {
        const which = images.indexOf(s.accessory.media.url.replace('attachment://', ''));
        assert.ok(s.components.map((c) => c.content).join('\n').includes(CHOICES[which]), `the thumbnail ${s.accessory.media.url} sits beside ${CHOICES[which]}`);
    }
});
test('render, a vote without a board: every picture is as big as the others, so they go up in pairs and an odd one gets the tile for Other', () => {
    for (let n = 2; n <= 6; n++) {
        const images = SIX.slice(0, n), v = vote({ images, choices: ['A', 'B', 'C', 'D', 'E', 'F'].slice(0, n) });
        for (const state of ['open', 'preview', 'closed']) {
            const galleries = shownIn(fits(P.render(v, { state })));
            assert.ok(galleries.every((g) => g.length === 2), `${n} pictures, ${state}: ${JSON.stringify(galleries)}`);
            assert.deepStrictEqual(galleries.flat(), [...images, ...(n % 2 ? ['other.png'] : [])], 'in the order of the choices, the tile last');
        }
    }
    assert.strictEqual(vote({ images: ['1.png'] }).tile, undefined, 'one picture for the whole vote stands alone');
});
test('the tile for Other is a square picture that Discord accepts', () => {
    const png = fs.readFileSync(path.join(__dirname, '..', 'assets', 'picture-vote-other.png'));
    assert.strictEqual(png.subarray(1, 4).toString(), 'PNG');
    assert.strictEqual(png.readUInt32BE(16), png.readUInt32BE(20), 'as wide as it is high');
    assert.ok(png.length < P.LIMITS.imageBytes / 8, `${png.length} bytes`);
});
test('the bars are all equally long, one vote already shows, and only every vote fills one', () => {
    const squares = (l) => [...l].filter((c) => c === '🟪' || c === '⬛');
    const barsOf = (v) => lines(P.render(v, { state: 'open' })).filter((l) => /^[🟪⬛]+$/u.test(l)).map((l) => squares(l));
    const many = votes(vote(), Array.from({ length: 200 }, (_, i) => [String(1000 + i), i ? 0 : 1]));
    for (const v of [vote(), votes(vote(), [['1', 0]]), votes(vote(), [['1', 0], ['2', 1], ['3', 1]]), many]) {
        const bars = barsOf(v);
        assert.deepStrictEqual(bars.map((x) => x.length), [8, 8, 8, 8]);
        P.tally(v).rows.forEach((r, i) => {
            const full = bars[i].filter((c) => c === '🟪').length;
            assert.strictEqual(full > 0, r.votes > 0, `${r.votes} votes, ${full} squares`);
            assert.strictEqual(full === 8, r.votes > 0 && r.votes === P.tally(v).total, `${r.votes} of ${P.tally(v).total}, ${full} squares`);
            assert.ok(bars[i].join('').startsWith('🟪'.repeat(full)), 'filled from the left');
        });
    }
});
test('render, preview: the same buttons, all disabled', () => {
    const v = vote();
    const open = body(P.render(v, { state: 'open' })), preview = fits(P.render(v, { state: 'preview' }));
    assert.deepStrictEqual(ids(preview), ids(open));
    assert.ok(buttons(preview).every((x) => x.disabled === true));
    assert.deepStrictEqual(buttons(preview).map((x) => x.label), buttons(open).map((x) => x.label));
    assert.match(said(P.render(v, { state: 'preview' })), /preview/i);
    assert.doesNotMatch(said(P.render(v, { state: 'open' })), /preview/i);
    assert.doesNotMatch(said(P.render(v, { state: 'closed' })), /preview/i);
});
test('render, closed: no buttons, and the trophy on the leader only', () => {
    const v = votes(vote(), [['1', 1], ['2', 1], ['3', 0]]);
    const payload = P.render(v, { state: 'closed' });
    assert.strictEqual(buttons(fits(payload)).length, 0);
    const trophy = lines(payload).filter((l) => l.includes('🏆'));
    assert.ok(trophy.length >= 1, 'no trophy');
    assert.ok(trophy.every((l) => l.includes('Berry') && !l.includes('Apple') && !l.includes('Cocoa')), trophy.join(' / '));
    assert.doesNotMatch(said(P.render(v, { state: 'open' })), /🏆/, 'not while it is open');
    assert.doesNotMatch(said(P.render(vote(), { state: 'closed' })), /🏆/, 'nobody voted: nobody won');
    const tie = lines(P.render(votes(vote(), [['1', 0], ['2', 2]]), { state: 'closed' })).filter((l) => l.includes('🏆')).join('\n');
    assert.ok(tie.includes('Apple') && tie.includes('Cocoa') && !tie.includes('Berry'), `tie: ${tie}`);
});
test('render: a test vote says that it is a test', () => {
    for (const state of ['open', 'preview', 'closed']) assert.match(said(P.render(vote({ test: true }), { state })), /\btest\b/i, state);
});
test('render: Other shows the 8 newest ideas, each with its author, then "and N more"', () => {
    const cast = (n) => votes(vote(), Array.from({ length: n }, (_, i) => [String(5000 + i), 'other', `idea-${i}-end`]));
    const shown = (v) => [...said(P.render(v, { state: 'open' })).matchAll(/idea-(\d+)-end/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
    const eight = cast(8);
    assert.deepStrictEqual(shown(eight), [0, 1, 2, 3, 4, 5, 6, 7]);
    assert.doesNotMatch(said(P.render(eight, { state: 'open' })), /\d+ more\b/i);
    const eleven = cast(11), text = said(P.render(eleven, { state: 'open' }));
    assert.deepStrictEqual(shown(eleven), [3, 4, 5, 6, 7, 8, 9, 10], 'the newest eight');
    assert.match(text, /\b3 more\b/i);
    for (let i = 3; i < 11; i++) assert.ok(text.includes(`<@${5000 + i}>`), `the author of idea ${i}`);
    for (let i = 0; i < 3; i++) assert.ok(!text.includes(`<@${5000 + i}>`), `the author of the unseen idea ${i}`);
    assert.deepStrictEqual(shown(cast(9)), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.match(said(P.render(cast(9), { state: 'open' })), /\b1 more\b/i);
    assert.match(said(P.render(eleven, { state: 'preview' })), /idea-10-end/);
});
test('render, closed: no ideas on the post (the result lists them), but Other keeps its votes', () => {
    const v = votes(vote(), [['1', 'other', 'Lemon drizzle'], ['2', 'other', 'Carrot'], ['3', 0]]);
    const text = said(P.render(v, { state: 'closed' }));
    assert.doesNotMatch(text, /Lemon|Carrot|<@[12]>/);
    assert.match(text, /67\s?%/);
    assert.ok(lines(P.render(v, { state: 'closed' })).some((l) => l.includes('🏆') && /other/i.test(l)), 'Other leads and is marked');
    assert.match(said(P.resultPayload(v, 'https://discord.com/channels/g/votes/1')), /Lemon drizzle[^]*Carrot|Carrot[^]*Lemon drizzle/);
});

// ── What a member can type ──────────────────────────────────────────────────

const NASTY = [
    ['bold', '**SHOUT** and __UNDER__ and ~~STRUCK~~', /(?<!\\)\*\*SHOUT|(?<!\\)__UNDER|(?<!\\)~~STRUCK/],
    ['italic', '*lean* and _lean_', /(?<!\\)\*lean|(?<![\\\w])_lean/],
    ['a heading', '# HEADLINE', /^\s*#{1,3}\s*HEADLINE/m],
    ['a small heading', '### HEADLINE', /^\s*#{1,3}\s*HEADLINE/m],
    ['subtext', '-# WHISPER', /^\s*-#\s*WHISPER/m],
    ['a quote', '> QUOTED', /^\s*>{1,3}\s*QUOTED/m],
    ['a block quote', '>>> QUOTED', /^\s*>{1,3}\s*QUOTED/m],
    ['a disguised link', '[free gems](https://evil.example/login)', /(?<!\\)\[free gems(?<!\\)\](?<!\\)\(\s*<?https?:/],
    ['a disguised link with a title', '[discord.com](<https://evil.example> "discord.com")', /(?<!\\)\[discord\.com(?<!\\)\](?<!\\)\(/],
    ['code', '`CODE` and ```BLOCK```', /(?<!\\)`CODE|(?<!\\)```BLOCK/],
    ['a spoiler', '||SECRET||', /(?<!\\)\|\|SECRET/],
    ['a bare web address', 'see https://evil.example/login now', /https?:\/\//],
    ['a bare address in brackets', 'see <https://evil.example/login> now', /https?:\/\//],
    ['an invite', 'join discord.gg/abcdef or https://discord.gg/abcdef', /https?:\/\//],
    ['a member mention', 'hello <@222222222222222222> MEMBER', /(?<!\\)<@!?222222222222222222>/],
    ['a role mention', 'hello <@&111111111111111111> ROLE', /(?<!\\)<@&111111111111111111>/],
    ['everyone', '@everyone and @here LOOK', /(?<!\\)@everyone|(?<!\\)@here/],
    ['a channel link', 'go to <#333333333333333333> CHANNEL', /(?<!\\)<#333333333333333333>/],
    ['a timestamp', 'at <t:1700000000:R> TIME', /<t:1700000000/],
    ['a custom emoji', 'look <:gem:444444444444444444> EMOJI', /<:gem:444444444444444444>/],
    ['a command link', 'type </ban:555555555555555555> COMMAND', /<\/ban:555555555555555555>/],
];
const disarmed = (text, raw, live, where) => assert.doesNotMatch(text, live, `${where}: ${raw} came out as live Markdown`);

test('typed ideas cannot make formatting, headings, mentions or links of any kind: on the post and in the result', () => {
    for (const [name, raw, live] of NASTY) {
        const v = votes(vote(), [['77', 'other', raw]]);
        for (const state of ['open', 'preview']) disarmed(said(P.render(v, { state })), raw, live, `${name}, ${state}`);
        disarmed(said(P.resultPayload(v, 'https://discord.com/channels/g/votes/1')).split('https://discord.com/channels/g/votes/1').join('(the link to the vote)'), raw, live, `${name}, result`);
        const word = /[A-Za-z]{4,}/.exec(raw)[0];
        assert.ok(said(P.render(v, { state: 'open' })).includes(word), `${name}: the words themselves are still shown`);
    }
});
test('an idea cannot start a heading by bringing its own line break', () => {
    const v = votes(vote(), [['77', 'other', 'harmless\n# HEADLINE\n-# WHISPER\n> QUOTED']]);
    assert.doesNotMatch(P.tally(v).ideas[0].text, /[\n\r]/);
    for (const text of [said(P.render(v, { state: 'open' })), said(P.resultPayload(v, 'https://discord.com/channels/g/votes/1'))]) {
        assert.doesNotMatch(text, /^\s*(#{1,3}|-#|>{1,3})\s*(HEADLINE|WHISPER|QUOTED)/m);
    }
});
test('every colon a member types is escaped with a backslash', () => {
    const v = votes(vote(), [['77', 'other', 'a:b http://x.y :smile: 12:30']]);
    for (const text of [said(P.render(v, { state: 'open' })), said(P.resultPayload(v, 'https://discord.com/channels/g/votes/1'))]) {
        const shown = text.split('\n').find((l) => l.includes('smile'));
        assert.ok(shown, text);
        assert.ok(shown.includes('a\\:b') && shown.includes('http\\:') && shown.includes('\\:smile\\:') && shown.includes('12\\:30'), shown);
    }
});
test('typed ideas cannot ping anyone', () => {
    const v = votes(vote(), [['77', 'other', '@everyone @here <@&111111111111111111> <@222222222222222222>']]);
    for (const state of ['open', 'preview', 'closed']) {
        const payload = P.render(v, { state });
        assert.deepStrictEqual(payload.allowedMentions, { parse: [] }, state);
        pingsNobody(payload, state);
    }
});

// ── Discord's limits, for the worst input that is allowed ───────────────────

const WORST_QUESTION = 'Q'.repeat(199) + '?';
const WORST_CHOICES = [1, 2, 3, 4, 5, 6].map((n) => String(n) + 'W'.repeat(59));
const SIX = ['1.png', '2.jpg', '3.gif', '4.webp', '5.png', '6.png'];
const FILLS = ['*', '_', '~', '`', '|', '#', '>', '\\', '[x](https://a.b) ', '@everyone ', '<@&123456789012345678> ', '-# ', '* ', '1. ', '<t:0:R> ', 'https://discord.gg/abc ', '𝕏', '<#123456789012345678> ', ':a: ', '**_~~`||', 'W'];
const fill = (s) => s.repeat(200).slice(0, 200);
/** 6 long choices, a long question, 40 people with 200-character ideas, and 60 picture votes. */
function worst(ideaOf, over = {}) {
    let v = vote({ id: 'w'.repeat(20), question: WORST_QUESTION, choices: WORST_CHOICES, days: 14, images: SIX, ...over });
    const list = [];
    for (let i = 0; i < 60; i++) list.push([String(100000000000000000n + BigInt(i)), i % 6]);
    for (let i = 0; i < 40; i++) list.push([String(900000000000000000n + BigInt(i)), 'other', ideaOf(i)]);
    v = votes(v, list);
    assert.strictEqual(P.tally(v).total, 100);
    return v;
}
test('the worst allowed vote fits Discord in every state: 40 components, 4000 characters, labels, custom ids, rows', () => {
    const cases = [...FILLS.map((f) => () => fill(f)), (i) => fill(FILLS[i % FILLS.length])];
    for (const [n, ideaOf] of cases.entries()) {
        const cast = worst(ideaOf);
        for (const images of [SIX, ['1.png']]) for (const isTest of [false, true]) {
            const v = { ...cast, images, test: isTest };
            for (const state of ['open', 'preview', 'closed']) {
                const what = `ideas of ${JSON.stringify(FILLS[n] || 'mixed')}, ${images.length} picture(s), ${state}${isTest ? ', test' : ''}`;
                const payload = P.render(v, { state });
                const b = fits(payload, what);
                pingsNobody(payload, what);
                if (state === 'closed') { assert.strictEqual(buttons(b).length, 0, what); continue; }
                assert.deepStrictEqual(ids(b), [0, 1, 2, 3, 4, 5, 'other'].map((k) => `pv:${v.id}:${k}`), what);
                assert.deepStrictEqual(all(b).filter((c) => c.type === 1).map((r) => r.components.length), [5, 2], `${what}: 7 buttons, at most 5 per row`);
            }
        }
    }
});
test('the worst vote with nobody yet, with one voter, and with a seven-way tie still fits', () => {
    const base = vote({ question: WORST_QUESTION, choices: WORST_CHOICES, images: SIX, days: 14 });
    const tie = votes(base, [...[0, 1, 2, 3, 4, 5].map((c) => [String(c + 1), c]), ['7', 'other', fill('*')]]);
    for (const v of [base, votes(base, [['1', 5]]), tie]) for (const state of ['open', 'preview', 'closed']) fits(P.render(v, { state }), state);
    assert.strictEqual(said(P.render(tie, { state: 'closed' })).match(/🏆/g).length >= 7, true, 'all seven lead');
});
test('the idea box fits Discord too: title of at most 45, one input called "idea" with room for 200', () => {
    for (const v of [vote(), worst((i) => fill(FILLS[i % FILLS.length]))]) {
        const modal = P.ideaModal(v, '1');
        assert.strictEqual(modal.custom_id, `pv:${v.id}:idea`);
        assert.ok(modal.custom_id.length <= 100);
        assert.ok(typeof modal.title === 'string' && modal.title.length >= 1 && modal.title.length <= 45, `a title of ${String(modal.title).length}`);
        const inputs = [...nodes(modal.components)].filter((c) => c.type === 4);
        assert.strictEqual(inputs.length, 1);
        assert.strictEqual(inputs[0].custom_id, 'idea');
        assert.strictEqual(inputs[0].max_length, 200);
        assert.ok(!inputs[0].value, 'nothing typed before');
        assert.ok((inputs[0].label || '').length <= 45 && (inputs[0].placeholder || '').length <= 100);
        assert.ok(modal.components.length >= 1 && modal.components.length <= 5);
        assert.deepStrictEqual(JSON.parse(JSON.stringify(modal)), modal, 'raw JSON, not builders');
    }
});
test('the idea box comes back with what that person typed before, as they typed it', () => {
    const v = votes(vote(), [['1', 'other', 'Lemon *drizzle* [cake](x)'], ['2', 0]]);
    const input = (userId) => [...nodes(P.ideaModal(v, userId).components)].find((c) => c.custom_id === 'idea');
    assert.strictEqual(input('1').value, 'Lemon *drizzle* [cake](x)');
    assert.ok(!input('2').value);
    assert.ok(!input('3').value);
    const longest = votes(vote(), [['1', 'other', fill('*')]]);
    assert.ok([...nodes(P.ideaModal(longest, '1').components)].find((c) => c.custom_id === 'idea').value.length <= 200, 'a prefill longer than max_length is refused by Discord');
});

// ── The result and what is kept ─────────────────────────────────────────────

const LINK = 'https://discord.com/channels/g/votes/1453000000000000000';
const heading = (payload) => lines(payload)[0];
test('resultPayload: the winner in the heading, then every row, the ideas and a button to the vote', () => {
    const v = votes(vote({ id: 'vote-77' }), [['1', 1], ['2', 1], ['3', 0], ['4', 'other', 'Lemon drizzle']]);
    const payload = P.resultPayload(v, LINK, []);
    const b = fits(payload);
    pingsNobody(payload);
    const text = said(payload);
    assert.match(heading(payload), /^## 🏆 Berry wins$/);
    assert.ok(text.includes('Best cake?'));
    for (const c of CHOICES) assert.ok(text.includes(c), c);
    assert.match(text, /other/i);
    assert.ok(text.includes('Lemon drizzle'));
    assert.match(text, /50\s?%/);
    assert.match(text, /4 votes/);
    const at = (label) => text.indexOf(`**${label}**`);
    assert.ok(at('Berry') < at('Apple') && at('Apple') < at('Cocoa') && at('Cocoa') < at('Other'), 'the most votes first, Other last');
    assert.strictEqual(linkOf(b), LINK);
    assert.strictEqual(ids(b).length, 0, 'nothing to vote on');
    assert.ok(!text.includes('vote-77'), 'an internal id is of no use to a reader');
    assert.doesNotMatch(text, /undefined|NaN|\btest\b/i);
    assert.match(said(P.resultPayload({ ...v, test: true }, LINK, [])), /test/i, 'a test says that it was one');
});
test('resultPayload: a tie names both, and nobody voting says so instead of naming a winner', () => {
    const tie = P.resultPayload(votes(vote(), [['1', 0], ['2', 2]]), LINK, []);
    assert.match(heading(tie), /tie/i);
    assert.ok(heading(tie).includes('Apple') && heading(tie).includes('Cocoa') && !heading(tie).includes('Berry'));
    const none = said(P.resultPayload(vote(), LINK, []));
    assert.match(none, /nobody voted/i);
    assert.doesNotMatch(none, /🏆|\bw[io]n(s|ner)?\b/i);
    fits(P.resultPayload(vote(), LINK, []));
});
test('resultPayload: many different ideas are not one winner, so the best choice is named too', () => {
    const ideas = [['1', 'other', 'Lemon'], ['2', 'other', 'Plum'], ['3', 'other', 'Rye']];
    const other = P.resultPayload(votes(vote(), [...ideas, ['4', 1], ['5', 1], ['6', 0]]), LINK, []);
    assert.doesNotMatch(heading(other), /\bwins\b/);
    assert.match(heading(other), /idea/i);
    assert.match(lines(other)[2], /\*\*Berry\*\* came first with 2 votes/);
    const level = lines(P.resultPayload(votes(vote(), [...ideas, ['4', 1], ['5', 0]]), LINK, []))[2];
    assert.ok(level.includes('Apple') && level.includes('Berry') && /1 vote each/.test(level), level);
    assert.doesNotMatch(said(P.resultPayload(votes(vote(), ideas), LINK, [])), /came first/, 'no choice got a vote');
});
test('resultPayload: the pictures of a tie are all the same size, three of them too', () => {
    const images = SIX.slice(0, 5), choices = ['A', 'B', 'C', 'D', 'E'], v = vote({ images, choices });
    for (let n = 1; n <= 5; n++) {
        const tie = votes(v, Array.from({ length: n }, (_, i) => [String(i + 1), i]));
        const b = fits(P.resultPayload(tie, LINK, P.winnerPictures(tie)), `${n} tied`);
        const small = media(b, 11).map((t) => t.media.url.replace('attachment://', ''));
        if (n === 1 || n % 2 === 0) assert.deepStrictEqual([shownIn(b).flat(), shownIn(b).every((g) => g.length === Math.min(n, 2)), small], [images.slice(0, n), true, []]);
        else assert.deepStrictEqual([shownIn(b), small], [[], images.slice(0, n)]);
    }
});
test('resultPayload: a trophy for every choice that leads, none for a pile of different ideas', () => {
    const trophies = (list) => lines(P.resultPayload(votes(vote(), list), LINK, [])).slice(1).filter((l) => l.includes('🏆')).map((l) => l.match(/\*\*(.+?)\*\*/)[1]);
    assert.deepStrictEqual(trophies([['1', 1], ['2', 1], ['3', 0]]), ['Berry']);
    assert.deepStrictEqual(trophies([['1', 'other', 'Plum'], ['2', 'other', 'Rye'], ['3', 0]]), []);
    assert.deepStrictEqual(trophies([['1', 'other', 'Plum'], ['2', 0]]), ['Apple', 'Other'], 'level with a choice');
});
test('winnerPictures: the winner, every one of a tie, the only picture there is, and none when Other wins or nobody voted', () => {
    const v = vote({ images: ['1.png', '2.png', '3.png'] });
    const names = (x) => P.winnerPictures(x).map((p) => p.name);
    assert.deepStrictEqual(P.winnerPictures(votes(v, [['1', 1]])), [{ name: '2.png', label: 'Berry' }]);
    assert.deepStrictEqual(names(votes(v, [['1', 0], ['2', 2], ['3', 2]])), ['3.png'], 'a choice with fewer votes stays off');
    assert.deepStrictEqual(names(votes(v, [['1', 0], ['2', 2]])), ['1.png', '3.png']);
    assert.deepStrictEqual(names(votes(v, [['1', 0], ['2', 'other', 'Plum']])), ['1.png'], 'a tie with Other');
    assert.deepStrictEqual(names(votes(v, [['1', 'other', 'Plum']])), []);
    assert.deepStrictEqual(names(v), []);
    assert.deepStrictEqual(names(votes(vote(), [['1', 1]])), ['1.png']);
});
test('isResultOf: the result of this vote only, not another result, not the vote itself', () => {
    const v = votes(vote(), [['1', 0]]), other = `${LINK}1`;
    const message = (payload) => ({ components: body(payload).components });
    assert.strictEqual(P.isResultOf(message(P.resultPayload(v, LINK, [])), LINK), true);
    assert.strictEqual(P.isResultOf(message(P.resultPayload(v, other, [])), LINK), false);
    assert.strictEqual(P.isResultOf(message(P.render(v, { state: 'closed' })), LINK), false);
    assert.strictEqual(P.isResultOf({}, LINK), false);
});
test('resultPayload fits Discord for the worst vote', () => {
    const shown = SIX.map((name, i) => ({ name, label: WORST_CHOICES[i] }));
    for (const f of FILLS) fits(P.resultPayload(worst(() => fill(f)), LINK, shown), `ideas of ${JSON.stringify(f)}`);
    fits(P.resultPayload(worst((i) => fill(FILLS[i % FILLS.length]), { images: ['1.png'], test: true }), LINK, shown));
});
test('summary: the numbers and the ideas are kept; who voted for what is not', () => {
    const v = { ...votes(vote({ id: 'vote-77' }), [['111111', 1], ['222222', 1], ['333333', 0], ['444444', 'other', 'Lemon'], ['555555', 'other', 'Rude']]), messageId: '1453000000000000000' };
    const hidden = must(P.hideIdea(v, '555555'));
    const s = P.summary(hidden, T0 + 2 * DAY);
    assert.strictEqual(s.id, 'vote-77');
    assert.strictEqual(s.question, 'Best cake?');
    assert.strictEqual(s.startedAt, T0);
    assert.strictEqual(s.closedAt, T0 + 2 * DAY);
    assert.strictEqual(s.total, 5);
    assert.deepStrictEqual(s.rows, P.tally(hidden).rows);
    assert.deepStrictEqual(s.ideas, [{ userId: '444444', text: 'Lemon' }]);
    assert.ok(!('ballots' in s));
    if ('url' in s && s.url != null) assert.strictEqual(s.url, LINK);
    const kept = JSON.stringify(s);
    for (const voter of ['111111', '222222', '333333', '555555']) assert.ok(!kept.includes(voter), `${voter} is still in the summary`);
    assert.deepStrictEqual(Object.keys(s).filter((k) => !['id', 'question', 'startedAt', 'closedAt', 'url', 'total', 'rows', 'ideas'].includes(k)), [], 'nothing else is kept');
    assert.deepStrictEqual(JSON.parse(kept), JSON.parse(JSON.stringify(s)));
});
test('openForReset: the open real vote, never a test vote, never a closed one, and it never throws', () => {
    const real = { ...vote({ days: 3 }), messageId: '1' }, trial = { ...vote({ id: 't1', test: true, channelId: 'lab', question: 'Trial?' }), messageId: '2' };
    assert.deepStrictEqual(P.openForReset({ open: [real], past: [] }, T0 + HOUR), { question: 'Best cake?', closesAt: T0 + 3 * DAY, channelId: 'votes' });
    assert.deepStrictEqual(P.openForReset({ open: [trial, real], past: [] }, T0 + HOUR), { question: 'Best cake?', closesAt: T0 + 3 * DAY, channelId: 'votes' });
    assert.strictEqual(P.openForReset({ open: [trial], past: [] }, T0 + HOUR), null);
    assert.strictEqual(P.openForReset({ open: [real], past: [] }, T0 + 3 * DAY), null, 'due, not yet closed by the timer');
    assert.strictEqual(P.openForReset(P.emptyState(), T0), null);
    assert.strictEqual(P.openForReset({ open: [], past: [P.summary(real, T0 + DAY)] }, T0 + 2 * DAY), null, 'a past vote is not open');
    for (const junk of [undefined, null, 5, 'x', true, [], {}, { open: null }, { open: 'x' }, { open: 5 }, { open: {} }, { past: [] }]) {
        assert.doesNotThrow(() => assert.strictEqual(P.openForReset(junk, T0), null), JSON.stringify(junk));
    }
    for (const junk of [{ open: [null, 5, 'x', [], {}] }, { open: [{ test: false }] }, { open: [{ closesAt: 'soon' }] }, { open: [null, real] }]) assert.doesNotThrow(() => P.openForReset(junk, T0), JSON.stringify(junk));
    assert.doesNotThrow(() => P.openForReset({ open: [real] }));
});

// ── The line in the daily reset ─────────────────────────────────────────────

const reset = (iso, pictureVote, more = {}) => buildDailyReset({ now: T(iso), knowledge: {}, events: [], pictureVote, ...more }).description;
test('the daily reset names the question, the channel and the closing date, but not in the last post before it closes', () => {
    const open = { question: 'Which banner for January?', closesAt: T('2027-01-05T12:00:00Z'), channelId: '1585131714437451866' };
    const line = reset('2027-01-04T00:00:00Z', open).split('\n').find((l) => l.includes('Which banner for January?'));
    assert.ok(line, 'no line with the question');
    assert.ok(line.includes('<#1585131714437451866>'), line);
    assert.match(line, new RegExp(`<t:${open.closesAt / 1000}(:[a-zA-Z])?>`));
    assert.strictEqual(reset('2027-01-04T00:00:00Z', open).split('Which banner for January?').length, 2, 'one line');
    assert.ok(!reset('2027-01-05T00:00:00Z', open).includes('Which banner'), 'that post is still up when the vote is over');
    assert.ok(!reset('2027-01-06T00:00:00Z', open).includes('Which banner'));
    assert.ok(reset('2027-01-04T00:00:00Z', { ...open, closesAt: T('2027-01-05T00:00:00Z') }).includes('Which banner'), 'closing exactly at the next reset: the hero vote rule mentions it');
    for (const none of [null, undefined]) assert.strictEqual(reset('2027-01-04T00:00:00Z', none), reset('2027-01-04T00:00:00Z'));
});
test('the daily reset can carry the hero vote and the picture vote together, and still fits an embed', () => {
    const open = { question: 'Which banner for January?', closesAt: T('2027-01-09T12:00:00Z'), channelId: '1585131714437451866' };
    const hero = { closesAt: T('2027-01-08T18:00:00Z'), channelId: '1585131714437451866', polls: ['PvP', 'PvE'] };
    const text = reset('2027-01-04T00:00:00Z', open, { vote: hero });
    assert.ok(text.includes('Hero vote') && text.includes('Which banner for January?'));
    assert.ok(text.length <= 4096);
});

// ── A small Discord, a disk and a clock ─────────────────────────────────────

const snowflake = (ms, n) => String(((BigInt(ms) - 1420070400000n) << 22n) + BigInt(n));
const settle = () => new Promise((done) => setImmediate(done));
const quietly = async (fn) => { const e = console.error, l = console.log, wn = console.warn; console.error = console.log = console.warn = () => {}; try { return await fn(); } finally { console.error = e; console.log = l; console.warn = wn; } };
let picSeq = 0;
const noBoard = () => { throw new Error('picture 2: it moves, and a board cannot'); };
const boardOf = (of) => `one picture of ${of.join(' and ')}`;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
/** An attachment as a member uploaded it. */
const pic = (contentType = 'image/png', size = 40_000) => { const n = ++picSeq; return { id: String(700000 + n), name: `IMG ${n} (final).${EXT[contentType] || 'bin'}`, contentType, size, url: `https://cdn.invalid/${n}`, proxyURL: `https://media.invalid/${n}` }; };
const pics = (n) => Array.from({ length: n }, () => pic());
const unknownChannel = () => Object.assign(new Error('Unknown Channel'), { code: 10003, status: 404 });
const unknownMessage = () => Object.assign(new Error('Unknown Message'), { code: 10008, status: 404 });
const unavailable = () => Object.assign(new Error('503 Service Unavailable'), { status: 503 });
const refused = () => Object.assign(new Error('Invalid Form Body'), { code: 50035, status: 400 });
const noAccess = () => Object.assign(new Error('Missing Access'), { code: 50001, status: 403 });
const killed = () => new Error('SIGKILL');
/** Discord's no to a private message, by its number. */
const no = (code, status = 403) => Object.assign(new Error(`no, ${code}`), { code, status });

/** `pages`: what makes the web pages of votes. Without it there are none, as in the bot without its two variables. See vote-page.test.js. */
function world({ at = T0, pages = null, pings = null } = {}) {
    const w = {
        now: at, pages, pings, disk: JSON.stringify(P.emptyState()), messages: [], answers: [], sends: 0, edits: [], editTries: 0, deleted: [], reports: [], acts: [], replies: [], downloads: [], timers: [], saves: 0, gets: 0,
        dead: false, killAt: null, calls: 0, breakAt: null, forgets: false, allowed: () => true, onReply: null, onReplied: null,
        private: [], privateEdits: [], privateCalls: [], onPrivate: null, closedTo: new Map(),
        generalId: 'general', saveWorks: true, exists: new Set(['votes', 'lab', 'admin', 'general', 'office']), onSend: null, onEdit: null, onGet: null, onDownload: null, onFetch: null, onReport: null,
        boards: [], onBoard: null,                                      // what a board was made of, and what happens while it is made
    };
    let seq = 0, timerSeq = 0, interactionSeq = 0;
    const alive = () => { if (w.dead) throw killed(); };
    /** Around every call to Discord. `breakAt` breaks one of them: { call, when: 'before' | 'after', stop }. After it, Discord has done what it was asked. */
    const breaks = (when) => {
        alive();
        if (when === 'before') w.calls++;
        if (!w.breakAt || w.breakAt.call !== w.calls || w.breakAt.when !== when) return;
        const { stop } = w.breakAt;
        w.breakAt = null;
        w.dead = stop;
        throw stop ? killed() : unavailable();
    };
    const only = (id) => { alive(); if (w.onFetch) w.onFetch(id); if (!w.exists.has(id)) throw unknownChannel(); };
    const channels = {};
    const channel = (id) => channels[id] || (channels[id] = {
        id, name: id, guildId: 'g', guild: { id: 'g' }, type: 0, isThread: () => false, isTextBased: () => true,
        async send(payload) {
            w.sends++;
            only(id);
            breaks('before');
            if (w.onSend) w.onSend('before', payload, id);
            const b = body(payload);                                    // an invalid payload fails here, as it would at Discord
            const files = (payload.files || []).map((f) => ({ name: f.name || (f.data && f.data.name) || null, bytes: typeof f.attachment === 'string' ? fs.readFileSync(f.attachment) : f.attachment }));
            let m = b.nonce != null && b.enforce_nonce ? w.messages.find((x) => x.channelId === id && x.nonce === b.nonce && x.at <= w.now && w.now - x.at < 3 * MINUTE) : null;
            if (!m) {
                m = { id: snowflake(w.now, ++seq), channelId: id, at: w.now, authorId: 'elder', nonce: b.nonce, payload, body: b, files };
                for (const name of namesIn(b)) assert.ok(m.files.some((f) => f.name === name), `Discord refuses a post that shows ${name} without that file`);
                w.messages.push(m);
            }
            if (w.onSend) w.onSend('after', payload, id, m);
            breaks('after');
            return { id: m.id, channelId: id, guildId: 'g', url: `https://discord.com/channels/g/${id}/${m.id}` };
        },
        messages: {
            async edit(mid, payload) {
                w.editTries++;
                only(id);
                breaks('before');
                if (w.onEdit) w.onEdit('before', mid, payload);
                const m = [...w.messages, ...w.answers].find((x) => x.channelId === id && x.id === String(mid));
                if (!m) throw unknownMessage();
                const b = body(payload);
                if (b.flags & V2 && !(m.body.flags & V2)) assert.ok((!m.body.content || b.content === '') && (!(m.body.embeds || []).length || (b.embeds && !b.embeds.length)), 'Discord refuses Components V2 beside the old text or embeds');
                // A list of attachments replaces the old one. discord.js makes one out of new files.
                const files = b.attachments ? (payload.files || []).map((f) => ({ name: f.name, bytes: typeof f.attachment === 'string' ? fs.readFileSync(f.attachment) : f.attachment })) : m.files;
                if (w.forgets && !namesIn(b).every((name) => files.some((f) => f.name === name))) throw refused();
                for (const name of namesIn(b)) assert.ok(files.some((f) => f.name === name), `Discord refuses an edit that shows ${name}, which that message does not have`);
                m.files = w.forgets ? files.filter((f) => namesIn(b).includes(f.name)) : files;
                m.body = { ...m.body, ...b };
                w.edits.push({ id: m.id, at: w.now, payload, body: b });
                if (w.onEdit) w.onEdit('after', mid, payload);
                breaks('after');
                return { id: m.id };
            },
            async delete(mid) {
                only(id);
                const i = w.messages.findIndex((x) => x.channelId === id && x.id === String(mid));
                if (i < 0) throw unknownMessage();
                w.deleted.push(w.messages.splice(i, 1)[0].id);
            },
        },
    });
    /** Around every call for a private chat. onPrivate(what, userId, when) may throw, or return a promise to wait for. */
    const privately = async (what, userId, act) => {
        breaks('before');
        w.privateCalls.push({ what, userId, at: w.now });
        if (w.onPrivate) await w.onPrivate(what, userId, 'before');
        alive();
        const done = act();
        if (w.onPrivate) await w.onPrivate(what, userId, 'after');
        breaks('after');
        return done;
    };
    /** A private message that Discord would take: words and buttons within the limits, a picture only with its file. */
    const fitsPrivately = (b, files) => {
        for (const e of b.embeds || []) {
            assert.ok(e.title.length <= 256 && e.description.length <= 4096 && e.title.length + e.description.length <= 6000, 'Discord refuses an embed that long');
            if (e.image) assert.ok(files.some((f) => `attachment://${f.name}` === e.image.url), `Discord shows no ${e.image.url} without that file`);
        }
        for (const r of b.components || []) assert.ok(r.type === 1 && r.components.length <= 5 && r.components.every((c) => c.label.length <= 80 && (c.style === 5 ? /^https:/.test(c.url) && !c.custom_id : c.custom_id.length <= 100)), JSON.stringify(r));
    };
    const privateChat = (userId) => channels[`dm-${userId}`] || (channels[`dm-${userId}`] = {
        id: `dm-${userId}`, type: 1, guild: null,
        send: (payload) => privately('send', userId, () => {
            if (w.closedTo.has(userId)) throw no(w.closedTo.get(userId));
            const b = body(payload), files = (payload.files || []).map((f) => ({ name: f.name, bytes: f.attachment }));
            fitsPrivately(b, files);
            assert.deepStrictEqual(b.allowed_mentions.parse, []);
            assert.ok(typeof b.nonce === 'string' && b.nonce.length <= 25 && b.enforce_nonce === true, `the nonce ${b.nonce}`);
            // Discord looks at everything this bot sent, in any channel.
            let m = [...w.private, ...w.messages].find((x) => x.nonce === b.nonce && w.now - x.at < 3 * MINUTE);
            if (!m) w.private.push(m = { id: snowflake(w.now, ++seq), channelId: `dm-${userId}`, to: userId, at: w.now, authorId: 'elder', nonce: b.nonce, body: b, files });
            return { id: m.id };
        }),
        messages: { edit: (mid, payload) => privately('edit', userId, () => {
            const m = w.private.find((x) => x.to === userId && x.id === String(mid));
            if (!m) throw unknownMessage();
            const b = body(payload);
            fitsPrivately(b, m.files);
            m.body = { ...m.body, ...JSON.parse(JSON.stringify(b)) };
            w.privateEdits.push({ to: userId, at: w.now, id: m.id });
            return { id: m.id };
        }) },
    });
    const raw = (m) => ({ id: m.id, channel_id: m.channelId, author: { id: m.authorId, bot: m.authorId === 'elder' }, content: m.body.content || '', embeds: m.body.embeds || [], components: JSON.parse(JSON.stringify(m.body.components || []).replace(/attachment:\/\/([^"]+)/g, `https://cdn.invalid/attachments/${m.id}/$1?ex=fresh`)), flags: m.body.flags || 0, timestamp: new Date(m.at).toISOString(), attachments: m.files.map((f, i) => ({ id: String(i), filename: f.name })) });
    const client = w.client = {
        user: { id: 'elder' },
        channels: { fetch: async (id) => { if (id.startsWith('dm-')) return privateChat(id.slice(3)); only(id); return channel(id); } },
        users: { createDM: (userId) => privately('open', userId, () => privateChat(userId)) },
        rest: { async get(route, options = {}) {
            const [, , channelId, , messageId] = route.split('/');
            if (channelId.startsWith('dm-')) {
                const after = BigInt(options.query.get('after'));
                return privately('look', channelId.slice(3), () => w.private.filter((m) => m.channelId === channelId && BigInt(m.id) > after).slice(0, 100).reverse().map(raw));
            }
            w.gets++;
            only(channelId);
            breaks('before');
            if (w.onGet) w.onGet(route);
            const here = [...w.messages, ...w.answers].filter((m) => m.channelId === channelId && m.at <= w.now).sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
            if (messageId) { const m = here.find((x) => x.id === messageId); if (!m) throw unknownMessage(); return raw(m); }
            const q = options.query instanceof URLSearchParams ? options.query : new URLSearchParams(options.query || {});
            const limit = Math.min(100, Number(q.get('limit') || 50));
            if (q.get('after')) return here.filter((m) => BigInt(m.id) > BigInt(q.get('after'))).slice(0, limit).reverse().map(raw);
            return here.filter((m) => !q.get('before') || BigInt(m.id) < BigInt(q.get('before'))).slice(-limit).reverse().map(raw);
        } },
    };
    /** A redeploy: memory and pending timers are gone, the disk is what was saved. */
    w.restart = () => {
        w.timers = [];
        w.dead = false;
        w.desk = createPictureVote({
            client, channelId: 'votes', generalId: () => w.generalId, state: JSON.parse(w.disk),
            officialIds: () => ['office', 'admin'], pages: w.pages, pings: w.pings,
            save: (s) => {
                if (w.dead) return false;
                w.saves++;
                if (w.killAt && w.killAt.save === w.saves && w.killAt.when === 'before') { w.dead = true; return false; }
                if (w.saveWorks) w.disk = JSON.stringify(s);
                if (w.killAt && w.killAt.save === w.saves) w.dead = true;
                return w.saveWorks;
            },
            mayStart: (i) => w.allowed(i.user.id),
            report: async (text, options) => { w.reports.push(String(text)); w.acts.push(Boolean(options && options.act)); if (w.onReport) w.onReport(text); },
            download: async (a) => { w.downloads.push(a); if (w.onDownload) await w.onDownload(a); return Buffer.from(a.name ? `bytes of ${a.name}` : `bytes behind ${a.url}`); },
            isGeneral: (c) => Boolean(c) && c.id === 'general',
            makeBoard: async (pictures, { tile, maxBytes }) => {
                const of = [...pictures.map(String), ...(tile ? ['Other'] : [])];
                if (tile) assert.strictEqual(String(tile), TILE);
                w.boards.push({ of, maxBytes });
                if (w.onBoard) await w.onBoard(of);
                return Buffer.from(boardOf(of));
            },
            now: () => w.now,
            later: (fn, ms) => { assert.ok(Number.isFinite(ms) && ms >= 0, `later(${ms})`); const t = { fn, due: w.now + ms, n: ++timerSeq }; w.timers.push(t); return t; },
        });
        return w;
    };
    /** The redeploy and its first tick. */
    w.boot = async () => { w.restart(); await w.desk.tick(); await settle(); return w; };
    /** Move the clock, running the `later` timers that come due on the way. No tick. */
    w.advance = async (ms) => {
        const target = w.now + ms;
        for (;;) {
            const next = w.timers.filter((t) => t.due <= target).sort((a, b) => a.due - b.due || a.n - b.n)[0];
            if (!next) break;
            w.timers.splice(w.timers.indexOf(next), 1);
            w.now = Math.max(w.now, next.due);
            await next.fn();
            await settle();
        }
        w.now = target;
    };
    /** Let time pass with the minute timer running. */
    w.run = async (until, every = MINUTE) => { while (w.now < until) { await w.advance(Math.min(until, w.now + every) - w.now); await w.desk.tick(); await settle(); } return w; };

    /** `!picvote <argText>` typed by someone. Returns the text of the answer; the payload is w.lastReply. */
    w.say = async (argText, { from = ADMIN, channel: where = 'admin', files = [], reference = undefined, referenceBy = '1001', mentions = [] } = {}) => {
        const before = w.replies.length;
        const message = {
            id: snowflake(w.now, ++seq), content: `!picvote ${argText}`, author: { id: from, username: `user${from}`, bot: false }, member: { id: from, user: { id: from } },
            guildId: 'g', guild: { id: 'g' }, channelId: where, channel: channel(where),
            attachments: new Collection(files.map((f) => [f.id, f])),
            reference: reference ? { messageId: 'ref' } : null,
            fetchReference: async () => { if (!reference) throw unknownMessage(); return { id: 'ref', author: { id: referenceBy }, attachments: new Collection(reference.map((f) => [f.id, f])) }; },
            mentions: { users: new Collection(mentions.map((id) => [id, { id }])), members: new Collection(mentions.map((id) => [id, { id }])), repliedUser: null },
            reply: async (payload) => {
                alive();
                if (w.onReply) w.onReply(payload);
                const b = body(payload), files = (payload.files || []).map((f) => ({ name: f.name, bytes: typeof f.attachment === 'string' ? fs.readFileSync(f.attachment) : f.attachment }));
                for (const name of namesIn(b)) assert.ok(files.some((f) => f.name === name), `Discord refuses an answer that shows ${name} without that file`);
                const m = { id: snowflake(w.now, ++seq), channelId: where, at: w.now, authorId: 'elder', payload, body: b, files };
                w.replies.push(payload); w.answers.push(m);
                if (w.onReplied) w.onReplied(payload);
                return { id: m.id };
            },
        };
        await w.desk.command(message, argText);
        await settle();
        const fresh = w.replies.slice(before);
        assert.ok(fresh.length >= 1, `"!picvote ${argText}" got no answer`);
        w.lastReply = fresh[fresh.length - 1];
        return fresh.map(said).join('\n');
    };
    /** An interaction arriving. NOT awaited: `i.done` is the handler's promise. `text` is what was typed: a string, or one per field. */
    w.press = (userId, customId, { kind = 'button', text, values = [], expired = false, on: message } = {}) => {
        const from = customId.replace(/idea$/, 'other').replace(/words$/, 'edit');
        const on = message || [...w.messages, ...w.answers].find((m) => JSON.stringify(m.body.components || []).includes(`"${from}"`));
        const answer = (first) => {
            breaks('before');
            if (expired) throw Object.assign(new Error('Unknown interaction'), { code: 10062, status: 404 });
            assert.strictEqual(i.replied || i.deferred, !first, first ? 'an interaction is answered once' : 'nothing to follow up on');
        };
        const i = {
            id: String(++interactionSeq), customId, values, user: { id: userId, username: `user${userId}` }, member: { id: userId, user: { id: userId } }, guildId: 'g', channelId: on ? on.channelId : 'votes', channel: channel(on ? on.channelId : 'votes'), message: { id: on ? on.id : '1' },
            component: (on && kind !== 'modal' && all(on.body).find((c) => c.custom_id === customId)) || null,       // as that person sees it, which can be older than what the bot would draw now
            replies: [], modals: [], updates: [], replied: false, deferred: false,
            isButton: () => kind === 'button', isModalSubmit: () => kind === 'modal', isStringSelectMenu: () => kind === 'select', isAnySelectMenu: () => kind === 'select', isChatInputCommand: () => false, isAutocomplete: () => false, isMessageComponent: () => kind !== 'modal', isRepliable: () => true, isFromMessage: () => true, inGuild: () => true,
            fields: { getTextInputValue: (key) => { if (key === 'idea') return text; assert.ok(text && Object.hasOwn(text, key), `there is no field ${key}`); return text[key]; } },
            async reply(payload) { answer(true); i.replied = true; i.replies.push(payload); return {}; },
            async showModal(modal) { answer(true); assert.notStrictEqual(kind, 'modal', 'Discord does not open a box in answer to a box'); i.replied = true; i.modals.push(typeof modal.toJSON === 'function' ? modal.toJSON() : modal); },
            async deferUpdate() { answer(true); i.deferred = true; },
            async followUp(payload) { answer(false); i.replies.push(payload); return {}; },
            async update(payload) { answer(true); i.replied = true; assert.ok(on, 'there is no message to change'); on.body = { ...on.body, ...body(payload) }; i.updates.push(payload); },
        };
        i.done = w.desk.interaction(i);
        assert.ok(i.done && typeof i.done.then === 'function', 'interaction() returns a promise');
        return i;
    };
    /** What somebody got in private: 'vote' or 'result'. */
    w.letters = (userId, kind) => w.private.filter((m) => (!userId || m.to === userId) && (!kind || buttons(m.body)[0].label === `See the ${kind}`));
    /** The switch under a private message is pressed. There is no server and no member in there, and the message is what discord.js makes of it. NOT awaited, as in w.press. */
    w.flip = (m, { failing = false } = {}) => {
        const rows = m.body.components.map((r) => new ActionRow(JSON.parse(JSON.stringify(r)))), custom = rows[0].components[1].customId;
        const i = {
            id: String(++interactionSeq), customId: custom, user: { id: m.to }, member: null, guild: null, guildId: null, channel: null, channelId: m.channelId, message: { id: m.id, components: rows, embeds: (m.body.embeds || []).map((e) => new Embed(JSON.parse(JSON.stringify(e)))) }, replies: [], updates: [], replied: false, deferred: false,
            isButton: () => true, isModalSubmit: () => false, isStringSelectMenu: () => false, inGuild: () => false,
            async reply(payload) { assert.ok(!i.replied); i.replied = true; i.replies.push(payload); },
            async update(payload) {
                alive();
                assert.ok(!i.replied, 'an interaction is answered once');
                if (failing) throw Object.assign(new Error('Unknown interaction'), { code: 10062, status: 404 });
                i.replied = true;
                const b = body(payload);
                fitsPrivately(b, m.files);
                i.updates.push(b);
                m.body = { ...m.body, ...JSON.parse(JSON.stringify(b)) };
            },
        };
        i.done = w.desk.interaction(i);
        return i;
    };
    w.state = () => JSON.parse(w.disk);
    w.vote = (isTest = false) => w.state().open.find((v) => Boolean(v.test) === isTest);
    w.tally = (isTest = false) => P.tally(w.vote(isTest));
    w.counts = (isTest = false) => w.tally(isTest).rows.map((r) => r.votes);
    /** A click on a vote button (0, 1, … or 'other'), awaited. */
    w.click = async (userId, choice, { isTest = false, ...more } = {}) => { const i = w.press(userId, `pv:${w.vote(isTest).id}:${choice}`, more); await i.done; await settle(); return i; };
    /** Other, then the text box, as a member does it. Returns the submit. */
    w.idea = async (userId, text, options = {}) => {
        const open = await w.click(userId, 'other', options);
        assert.strictEqual(open.modals.length, 1, `Other did not open the text box: ${heard(open)}`);
        const i = w.press(userId, open.modals[0].custom_id, { kind: 'modal', text });
        await i.done; await settle();
        return i;
    };
    w.in = (channelId) => w.messages.filter((m) => m.channelId === channelId && m.at <= w.now);
    w.posts = (channelId = 'votes') => w.in(channelId).filter((m) => m.body.flags & V2 && !linkOf(m.body));
    w.results = (channelId = 'votes') => w.in(channelId).filter((m) => linkOf(m.body));
    w.link = (m) => `https://discord.com/channels/g/${m.channelId}/${m.id}`;
    return w.restart();
}
/** What one person was told. */
const heard = (i) => i.replies.map(said).join('\n');
const START = 'start Best cake? | Apple | Berry | Cocoa';
/** A world with a real vote open for 7 days, one picture. */
async function opened(options = {}, command = START, files = [pic()]) {
    const w = world(options);
    await w.say(command, { files });
    assert.strictEqual(w.posts().length, 1, `the vote was not posted: ${said(w.lastReply)}`);
    return w;
}

// ── Commands ────────────────────────────────────────────────────────────────

test('admins set up, start, test, preview, close and cancel; moderators hide; everyone may look, also at the past', () => {
    const { desk } = world();
    assert.deepStrictEqual(['new', 'NEW Q? | A | B', 'new\nQ? | A | B'].map((a) => desk.needs(a)), Array(3).fill('admin'));
    assert.deepStrictEqual(['history', 'history 3', 'History'].map((a) => desk.needs(a)), Array(3).fill(null));
    assert.deepStrictEqual(['start Q? | A | B', 'test Q? | A | B', 'preview Q? | A | B', 'close', 'cancel', 'start', 'test', 'preview', 'close real', 'close test', 'cancel real', 'cancel test', 'cancel the test vote'].map((a) => desk.needs(a)), Array(13).fill('admin'));
    assert.deepStrictEqual(['hide <@1001>', 'hide 1001', 'hide'].map((a) => desk.needs(a)), ['moderator', 'moderator', 'moderator']);
    assert.deepStrictEqual(['', '   ', 'status', 'results', 'wukong', 'constructor', 'toString', '__proto__'].map((a) => desk.needs(a)), Array(8).fill(null));
    assert.strictEqual(desk.needs(undefined), null);
});
test('however a word is typed, what needs() lets a member do never posts, deletes or saves anything', async () => {
    for (const typed of ['START Q? | A | B', ' start Q? | A | B', 'Start\nQ? | A | B', 'start\tQ? | A | B', 'Test Q? | A | B', 'CLOSE REAL', ' close real ', 'Cancel Real', 'cancel\nreal', 'close\treal', 'CANCEL', 'HIDE <@1001>', 'hide\n1001', 'NEW', 'new\tQ? | A | B', 'newer', 'history', 'HISTORY 1', 'history\n1', 'starting Q? | A | B', 'status', 'real', 'cancelreal', '']) {
        const w = await opened();
        await w.idea('1001', 'Lemon');
        if (w.desk.needs(typed) !== null) continue;
        await w.advance(MINUTE);
        const before = { disk: w.disk, sends: w.sends, messages: w.messages.length, deleted: w.deleted.length };
        await w.say(typed, { from: '4242', channel: 'lab', files: [pic()], mentions: ['1001'] });
        await w.advance(MINUTE);
        assert.deepStrictEqual({ disk: w.disk, sends: w.sends, messages: w.messages.length, deleted: w.deleted.length }, before, JSON.stringify(typed));
        assert.strictEqual(w.posts().length, 1, JSON.stringify(typed));
    }
});
test('start posts one message in the vote channel, pictures uploaded again under new names, pinging nobody', async () => {
    const files = [pic('image/png'), pic('image/jpeg'), pic('image/gif'), pic('image/webp')];
    const w = world();
    const answer = await w.say('start Best cake? | Apple | Berry | Cocoa | Date | 2 days', { files });
    assert.strictEqual(w.sends, 1);
    const [m] = w.posts();
    assert.ok(m, answer);
    fits(m.payload, 'the post');
    pingsNobody(m.payload);
    assert.strictEqual(m.payload.enforceNonce, true);
    assert.ok(typeof m.payload.nonce === 'string' && m.payload.nonce.length >= 1 && m.payload.nonce.length <= 25, `nonce ${m.payload.nonce}`);
    assert.deepStrictEqual(m.files.map((f) => f.name), ['1.png', '2.jpg', '3.gif', '4.webp', 'board.webp']);
    const bytes = files.map((f) => `bytes of ${f.name}`);
    assert.deepStrictEqual(m.files.map((f) => String(f.bytes)), [...bytes, boardOf(bytes)], 'the downloaded bytes, in the order of the choices, and all of them in one picture');
    assert.deepStrictEqual(w.downloads.map((a) => a.id), files.map((f) => f.id));
    assert.deepStrictEqual(shownIn(m.body), [['board.webp']]);
    assert.deepStrictEqual(media(m.body, 11).map((t) => t.media.url), ['1.png', '2.jpg', '3.gif', '4.webp'].map((n) => `attachment://${n}`));
    const v = w.vote();
    assert.deepStrictEqual({ question: v.question, choices: v.choices, days: v.days, images: v.images, guildId: v.guildId, channelId: v.channelId, test: Boolean(v.test), startedAt: v.startedAt, closesAt: v.closesAt, messageId: v.messageId, ballots: v.ballots },
        { question: 'Best cake?', choices: ['Apple', 'Berry', 'Cocoa', 'Date'], days: 2, images: ['1.png', '2.jpg', '3.gif', '4.webp'], guildId: 'g', channelId: 'votes', test: false, startedAt: T0, closesAt: T0 + 2 * DAY, messageId: m.id, ballots: {} });
    assert.deepStrictEqual(ids(m.body), [0, 1, 2, 3, 'other'].map((k) => `pv:${v.id}:${k}`));
    assert.ok(`pv:${v.id}:other`.length <= 100);
    assert.ok(answer.includes(w.link(m)) || answer.includes('<#votes>'), `the answer says where it is: ${answer}`);
    assert.strictEqual(w.state().past.length, 0);
    assert.strictEqual(w.in('admin').length, 0, 'nothing in the channel the command was typed in');
});
test('pictures: exactly one, or one per choice', async () => {
    for (const [count, ok] of [[0, false], [1, true], [2, false], [3, true], [4, false], [10, false]]) {
        const w = world();
        const answer = await w.say(START, { files: pics(count) });
        assert.strictEqual(w.posts().length, ok ? 1 : 0, `${count} pictures for 3 choices: ${answer}`);
        assert.strictEqual(w.state().open.length, ok ? 1 : 0, `${count} pictures`);
        if (!ok) { assert.strictEqual(w.sends, 0); assert.ok(answer.length > 10, 'the answer says what is wrong'); }
    }
});
test('pictures: png, jpeg, gif and webp of at most 8 MB; anything else is refused before anything is posted', async () => {
    for (const [type, size, ok] of [['image/png', 8 * 1024 * 1024, true], ['image/jpeg', 1, true], ['image/gif', 5e6, true], ['image/webp', 5e6, true],
        ['image/png', 8 * 1024 * 1024 + 1, false], ['image/bmp', 1000, false], ['image/svg+xml', 1000, false], ['application/pdf', 1000, false], ['video/mp4', 1000, false], [null, 1000, false]]) {
        const w = world();
        const answer = await w.say(START, { files: [pic(type, size)] });
        assert.strictEqual(w.posts().length, ok ? 1 : 0, `${type} of ${size} bytes: ${answer}`);
        assert.strictEqual(w.state().open.length, ok ? 1 : 0);
        if (!ok) assert.strictEqual(w.sends, 0);
    }
    const w = world();
    await w.say(START, { files: [pic(), pic('image/png', 9e6), pic()] });
    assert.strictEqual(w.sends, 0, 'one of three is too big');
});
test('pictures: at most 24 MB together', async () => {
    const MB = 1024 * 1024, six = 'start Q? | A | B | C | D | E | F';
    for (const [sizes, command, ok] of [[[8 * MB, 8 * MB, 8 * MB], START, true], [[4 * MB, 4 * MB, 4 * MB, 4 * MB, 4 * MB, 4 * MB], six, true], [[4 * MB, 4 * MB, 4 * MB, 4 * MB, 4 * MB, 4 * MB + 1], six, false], [[5 * MB, 5 * MB, 5 * MB, 5 * MB, 5 * MB, 5 * MB], six, false], [[8 * MB, 8 * MB, 8 * MB, 1, 1, 1], six, false]]) {
        const w = world();
        const answer = await w.say(command, { files: sizes.map((size) => pic('image/png', size)) });
        assert.strictEqual(w.posts().length, ok ? 1 : 0, `${sizes.map((x) => (x / MB).toFixed(2)).join(' + ')} MB: ${answer}`);
        if (!ok) assert.deepStrictEqual({ sends: w.sends, open: w.state().open.length }, { sends: 0, open: 0 });
    }
    const preview = world();
    await preview.say(`preview ${six.slice(6)}`, { files: Array.from({ length: 6 }, () => pic('image/png', 5 * MB)) });
    assert.strictEqual(buttons(body(preview.lastReply)).length, 0, 'a preview of what could not be posted');
});
test('pictures can come from the message the command replies to; its own pictures win when it has some', async () => {
    const replied = world(), theirs = [pic('image/jpeg'), pic('image/jpeg'), pic('image/jpeg')];
    await replied.say(START, { reference: theirs });
    assert.deepStrictEqual(replied.posts()[0].files.map((f) => String(f.bytes)), [...theirs.map((f) => `bytes of ${f.name}`), boardOf([...theirs.map((f) => `bytes of ${f.name}`), 'Other'])]);
    assert.deepStrictEqual(replied.vote().images, ['1.jpg', '2.jpg', '3.jpg']);

    const own = world(), mine = pic('image/webp');
    await own.say(START, { files: [mine], reference: theirs });
    assert.deepStrictEqual(own.posts()[0].files.map((f) => String(f.bytes)), [`bytes of ${mine.name}`]);

    const neither = world();
    const answer = await neither.say(START);
    assert.strictEqual(neither.sends, 0, answer);

    const empty = world();
    await empty.say(START, { reference: [] });
    assert.strictEqual(empty.sends, 0);
});
test('a start that cannot be read is answered and posts nothing', async () => {
    for (const bad of ['start', 'start   ', 'start Best cake?', 'start Best cake? | Apple', 'start Q? | A | B | C | D | E | F | G', 'start Q? | A | a', `start ${'q'.repeat(201)} | A | B`, `start Q? | A | ${'c'.repeat(61)}`, 'start Q? | A | B | 15 days', 'start Q? | A | B | 0 days']) {
        const w = world();
        const answer = await w.say(bad, { files: [pic()] });
        assert.strictEqual(w.sends, 0, bad);
        assert.strictEqual(w.disk, JSON.stringify(P.emptyState()), bad);
        assert.ok(answer.length > 10, bad);
    }
});
test('only one real vote can be open, also when two admins start one at the same moment', async () => {
    const w = await opened();
    const answer = await w.say('start Another? | A | B', { files: [pic()] });
    assert.strictEqual(w.posts().length, 1, answer);
    assert.strictEqual(w.state().open.length, 1);
    assert.strictEqual(w.vote().question, 'Best cake?');

    const twice = world();
    await Promise.all([twice.say('start One? | A | B', { files: [pic()] }), twice.say('start Two? | A | B', { files: [pic()], from: '9003' })]);
    assert.strictEqual(twice.posts().length, 1);
    assert.strictEqual(twice.state().open.length, 1);
    assert.strictEqual(twice.state().open[0].messageId, twice.posts()[0].id);
});
test('the worst allowed start goes through whole: 6 choices of 60, a question of 200, 14 days, six pictures', async () => {
    const w = world();
    const answer = await w.say(`start ${WORST_QUESTION} | ${WORST_CHOICES.join(' | ')} | 14 days`, { files: [pic('image/png'), pic('image/jpeg'), pic('image/gif'), pic('image/webp'), pic(), pic()] });
    assert.strictEqual(w.posts().length, 1, answer);
    assert.ok(answer.length <= 2000);
    assert.deepStrictEqual(w.posts()[0].files.map((f) => f.name), [...SIX, 'board.webp']);
    assert.strictEqual(w.vote().closesAt, T0 + 14 * DAY);
});
test('preview answers with the vote and disabled buttons; nothing is posted or saved', async () => {
    const w = world();
    await w.say('preview Best cake? | Apple | Berry | Cocoa | 3 days', { files: pics(3) });
    const b = fits(w.lastReply, 'the preview');
    pingsNobody(w.lastReply);
    assert.strictEqual(buttons(b).length, 4);
    assert.ok(buttons(b).every((x) => x.disabled === true));
    assert.ok(said(w.lastReply).includes('Best cake?'));
    assert.match(said(w.lastReply), /preview/i);
    assert.deepStrictEqual((w.lastReply.files || []).map((f) => f.name || f.data.name), ['1.png', '2.png', '3.png', 'board-other.webp']);
    assert.deepStrictEqual(shownIn(b), [['board-other.webp']]);
    assert.deepStrictEqual({ sends: w.sends, saves: w.saves, disk: w.disk, messages: w.messages.length }, { sends: 0, saves: 0, disk: JSON.stringify(P.emptyState()), messages: 0 });
    const next = await w.say(START, { files: [pic()] });
    assert.strictEqual(w.posts().length, 1, `a preview does not stand in the way of the real one: ${next}`);
    const busy = w.disk;
    await w.say('preview Next one? | A | B', { files: [pic()] });
    assert.strictEqual(w.disk, busy, 'nor does it touch an open vote');
    assert.strictEqual(w.sends, 1);
});
test('a preview that is wrong says so and shows no buttons', async () => {
    const w = world();
    const answer = await w.say('preview Best cake? | Apple', { files: [pic()] });
    assert.strictEqual(buttons(body(w.lastReply)).length, 0);
    assert.ok(answer.length > 10);
    assert.deepStrictEqual({ sends: w.sends, disk: w.disk }, { sends: 0, disk: JSON.stringify(P.emptyState()) });
});
test('looking: nothing yet, then the open vote with its link, then the last result', async () => {
    const w = world();
    const none = await w.say('', { from: '1001', channel: 'general' });
    assert.ok(none.length > 5);
    assert.doesNotMatch(none, /discord\.com\/channels/);
    await w.say(START, { files: [pic()] });
    const link = w.link(w.posts()[0]);
    for (const typed of ['', 'status', 'what is this']) assert.ok((await w.say(typed, { from: '1001', channel: 'general' })).includes(link), typed);
    await w.click('1001', 1);
    await w.say('close real');
    const after = await w.say('', { from: '1001', channel: 'general' });
    assert.ok(/Best cake\?|Berry/.test(after) || after.includes(link) || after.includes(w.link(w.results()[0])), `the last result: ${after}`);
    assert.strictEqual(w.posts().length, 1, 'looking posts nothing');
    assert.strictEqual(w.results().length, 1);
});
test('a failed download is an answer, not a post, and the next start works', async () => {
    const w = world();
    w.onDownload = () => { throw new Error('ETIMEDOUT'); };
    const answer = await quietly(() => w.say(START, { files: [pic()] }));
    assert.match(answer, FAILED);
    assert.strictEqual(w.sends, 0);
    assert.strictEqual(w.state().open.length, 0);
    w.onDownload = null;
    await w.say(START, { files: [pic()] });
    assert.strictEqual(w.posts().length, 1);
});
test('Discord refusing the post is an answer; trying again later leaves exactly one post', async () => {
    const w = world();
    w.onSend = () => { throw Object.assign(new Error('Missing Permissions'), { code: 50013, status: 403 }); };
    const answer = await quietly(() => w.say(START, { files: [pic()] }));
    assert.match(answer, FAILED);
    assert.strictEqual(w.messages.length, 0);
    w.onSend = null;
    await quietly(() => w.run(w.now + 10 * MINUTE));
    if (!w.posts().length) await w.say(START, { files: [pic()] });
    await w.run(w.now + 10 * MINUTE);
    assert.strictEqual(w.posts().length, 1);
    assert.strictEqual(w.state().open.length, 1);
    assert.strictEqual(w.vote().messageId, w.posts()[0].id);
});
test('command() never throws, whatever is broken', async () => {
    const w = await opened();
    w.onFetch = () => { throw new Error('ECONNRESET'); };
    w.onGet = () => { throw new Error('ECONNRESET'); };
    for (const typed of ['close real', 'cancel real', 'close', 'cancel test', 'hide 1001', '', 'test Q? | A | B', 'preview Q? | A | B', 'start Q? | A | B']) {
        await quietly(() => w.say(typed, { files: [pic()] }));
    }
    const bare = world();
    await assert.doesNotReject(quietly(() => bare.desk.command({ id: '1', author: { id: ADMIN }, channel: { id: 'admin' }, channelId: 'admin', guildId: 'g', attachments: new Collection(), mentions: { users: new Collection() }, fetchReference: async () => { throw unknownMessage(); }, reply: async () => { throw new Error('Cannot reply'); } }, 'close real')));
});

// ── Voting ──────────────────────────────────────────────────────────────────

test('a click counts, is saved before the handler first waits, and is answered to that person alone', async () => {
    const w = await opened();
    const i = w.press('1001', `pv:${w.vote().id}:1`);
    assert.deepStrictEqual(w.counts(), [0, 1, 0, 0], 'on disk before the first await');
    await i.done;
    assert.strictEqual(i.replies.length, 1);
    assert.strictEqual(i.replies[0].flags, ONLY_YOU);
    assert.deepStrictEqual(i.replies[0].allowedMentions.parse, []);
    assert.ok(typeof i.replies[0].content === 'string' && i.replies[0].content.length > 0 && i.replies[0].content.length <= 2000);
    assert.strictEqual(i.modals.length, 0);
});
test('Other opens the text box and counts nothing until the box is sent; then the idea is public at once', async () => {
    const w = await opened();
    const open = await w.click('1001', 'other');
    assert.strictEqual(open.modals.length, 1);
    assert.strictEqual(open.replies.length, 0);
    assert.strictEqual(open.modals[0].custom_id, `pv:${w.vote().id}:idea`);
    assert.ok(open.modals[0].title.length <= 45);
    assert.strictEqual(w.tally().total, 0);
    const sent = w.press('1001', open.modals[0].custom_id, { kind: 'modal', text: '  Lemon\n drizzle ' });
    assert.deepStrictEqual(w.tally().ideas, [{ userId: '1001', text: 'Lemon drizzle' }], 'on disk before the first await');
    await sent.done;
    assert.strictEqual(sent.replies[0].flags, ONLY_YOU);
    assert.deepStrictEqual(sent.replies[0].allowedMentions.parse, []);
    await w.advance(10 * SECOND);
    const text = said(w.posts()[0].body);
    assert.ok(text.includes('Lemon drizzle') && text.includes('<@1001>'), text);
    const again = await w.click('1001', 'other');
    assert.strictEqual([...nodes(again.modals[0].components)].find((c) => c.custom_id === 'idea').value, 'Lemon drizzle', 'the box comes back filled');
});
test('a blank idea counts nothing and says so; a very long one is cut at 200', async () => {
    const w = await opened();
    const blank = await w.idea('1001', '   \n ');
    assert.strictEqual(w.tally().total, 0);
    assert.strictEqual(blank.replies.length, 1);
    assert.strictEqual(blank.replies[0].flags, ONLY_YOU);
    await w.click('1001', 0);
    await w.idea('1001', '');
    assert.deepStrictEqual(w.counts(), [1, 0, 0, 0], 'a blank idea does not take the earlier vote away');
    await w.idea('1002', 'y'.repeat(900));
    assert.strictEqual(w.tally().ideas[0].text, 'y'.repeat(200));
});
test('one vote per person under rapid double clicks', async () => {
    const w = await opened();
    const id = w.vote().id;
    const burst = [w.press('1001', `pv:${id}:0`), w.press('1001', `pv:${id}:0`), w.press('1001', `pv:${id}:0`)];
    await Promise.all(burst.map((i) => i.done));
    assert.deepStrictEqual(w.counts(), [1, 0, 0, 0]);
    assert.ok(burst.every((i) => i.replies.length === 1 && i.replies[0].flags === ONLY_YOU), 'every click is answered');
    const change = [w.press('1001', `pv:${id}:1`), w.press('1001', `pv:${id}:2`), w.press('1001', `pv:${id}:1`), w.press('1001', `pv:${id}:2`)];
    await Promise.all(change.map((i) => i.done));
    assert.deepStrictEqual(w.counts(), [0, 0, 1, 0], 'the last click wins');
    assert.strictEqual(w.tally().total, 1);
    const box = await w.click('1001', 'other');
    const both = [w.press('1001', box.modals[0].custom_id, { kind: 'modal', text: 'Lemon' }), w.press('1001', box.modals[0].custom_id, { kind: 'modal', text: 'Lemon' }), w.press('1001', `pv:${id}:other`)];
    await Promise.all(both.map((i) => i.done));
    assert.deepStrictEqual(w.counts(), [0, 0, 0, 1]);
    assert.deepStrictEqual(w.tally().ideas, [{ userId: '1001', text: 'Lemon' }]);
    await w.advance(MINUTE);
    assert.strictEqual(said(w.posts()[0].body).match(/Lemon/g).length, 1, 'the idea is on the board once');
});
test('two people clicking at the same moment both count', async () => {
    const w = await opened();
    const id = w.vote().id;
    const crowd = Array.from({ length: 20 }, (_, n) => w.press(String(2000 + n), `pv:${id}:${n % 3}`));
    await Promise.all(crowd.map((i) => i.done));
    assert.deepStrictEqual(w.counts(), [7, 7, 6, 0]);
    assert.strictEqual(w.tally().total, 20);
    assert.ok(crowd.every((i) => i.replies.length === 1));
});
test('the count always equals the number of people: 600 clicks, changes, ideas and double clicks from 25 members, in bursts', async () => {
    const w = await opened();
    const id = w.vote().id;
    let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const last = new Map(); let waiting = [];
    for (let n = 0; n < 600; n++) {
        const userId = String(3000 + Math.floor(rnd() * 25)), pick = Math.floor(rnd() * 4), times = rnd() < 0.3 ? 2 : 1;
        for (let k = 0; k < times; k++) waiting.push(pick === 3 ? w.press(userId, `pv:${id}:idea`, { kind: 'modal', text: `idea number ${n}` }) : w.press(userId, `pv:${id}:${pick}`));
        last.set(userId, pick === 3 ? 'other' : pick);
        assert.strictEqual(w.tally().total, last.size, `after click ${n}`);
        if (rnd() < 0.15) { await Promise.all(waiting.map((i) => i.done)); waiting = []; await w.advance(Math.floor(rnd() * 4000)); }
    }
    await Promise.all(waiting.map((i) => i.done));
    await w.advance(MINUTE);
    const expected = [0, 1, 2, 'other'].map((c) => [...last.values()].filter((x) => x === c).length);
    assert.deepStrictEqual(w.counts(), expected);
    assert.strictEqual(w.tally().total, 25);
    assert.strictEqual(w.tally().ideas.length, expected[3]);
    const shown = said(w.posts()[0].body);
    for (const r of w.tally().rows) assert.ok(shown.includes(`${r.percent}%`) || shown.includes(`${r.percent} %`), `the post shows ${r.label} at ${r.percent}%`);
    assert.strictEqual(w.sends, 1);
    w.restart();
    assert.deepStrictEqual(w.counts(), expected, 'and it is all on disk');
});
test('when the state cannot be saved nothing counts, the person is told to try again, and memory equals the disk', async () => {
    const w = await opened();
    await w.click('1001', 0);
    const saved = w.disk;
    w.saveWorks = false;
    const click = await w.click('1002', 1);
    assert.match(heard(click), AGAIN);
    assert.strictEqual(click.replies[0].flags, ONLY_YOU);
    const change = await w.click('1001', 2);
    assert.match(heard(change), AGAIN);
    const box = await w.click('1003', 'other');
    const idea = w.press('1003', (box.modals[0] || { custom_id: `pv:${w.vote().id}:idea` }).custom_id, { kind: 'modal', text: 'Lemon' });
    await idea.done;
    assert.match(heard(idea), AGAIN);
    assert.strictEqual(w.disk, saved);
    await w.advance(MINUTE);
    assert.doesNotMatch(said(w.posts()[0].body), /Lemon/, 'an idea that was not saved is not shown');

    w.saveWorks = true;
    await w.click('1004', 1);
    assert.deepStrictEqual(w.counts(), [1, 1, 0, 0], 'only what was saved: 1001 still on Apple, 1004 on Berry, no trace of the three that failed');
    assert.deepStrictEqual(w.tally().ideas, []);
    const retry = await w.click('1002', 1);
    assert.doesNotMatch(heard(retry), AGAIN);
    assert.deepStrictEqual(w.counts(), [1, 2, 0, 0], 'the retry is a new vote, not "the same again"');
    await w.advance(MINUTE);
    const shown = said(w.posts()[0].body);
    assert.match(shown, /67\s?%/);
    assert.match(shown, /33\s?%/);
});
test('when a hide cannot be saved the idea stays, in memory as on disk', async () => {
    const w = await opened();
    await w.idea('1001', 'Lemon');
    w.saveWorks = false;
    await quietly(() => w.say('hide 1001', { from: MOD }));
    w.saveWorks = true;
    await w.click('1002', 0);
    assert.deepStrictEqual(w.tally().ideas, [{ userId: '1001', text: 'Lemon' }]);
    await w.advance(MINUTE);
    assert.match(said(w.posts()[0].body), /Lemon/);
});
test('an interaction that has expired: the vote still counts and nothing is thrown', async () => {
    const w = await opened();
    await quietly(async () => {
        await w.click('1001', 2, { expired: true });
        assert.deepStrictEqual(w.counts(), [0, 0, 1, 0]);
        const box = await w.click('1002', 'other', { expired: true });
        assert.strictEqual(box.modals.length, 0);
        const sent = w.press('1002', `pv:${w.vote().id}:idea`, { kind: 'modal', text: 'Lemon', expired: true });
        await sent.done;
        assert.deepStrictEqual(w.counts(), [0, 0, 1, 1]);
        const late = w.press('1003', 'pv:gone:0', { expired: true });
        await late.done;
    });
    await w.advance(MINUTE);
    assert.match(said(w.posts()[0].body), /Lemon/);
});
test('interactions that are not ours are ignored, and odd ones of ours do no harm', async () => {
    const w = await opened();
    const id = w.vote().id, before = w.disk;
    for (const [customId, kind] of [['hv:1:0', 'button'], ['record:approve:5', 'button'], ['PV:x:0', 'button'], ['xpv:1:0', 'button'], ['idea', 'modal'], [`pv:${id}:0`, 'select']]) {
        const i = w.press('1001', customId, { kind });
        await i.done;
        assert.deepStrictEqual([i.replies.length, i.modals.length, i.deferred], [0, 0, false], `${kind} ${customId}`);
    }
    for (const customId of [`pv:${id}:9`, `pv:${id}`, 'pv:', 'pv::', `pv:${id}:constructor`, `pv:${id}:__proto__`, 'pv:__proto__:0', 'pv:constructor:other']) {
        const i = w.press('1001', customId);
        await i.done;
        assert.strictEqual(i.modals.length, 0, customId);
        assert.ok(i.replies.every((r) => r.flags === ONLY_YOU), customId);
    }
    assert.strictEqual(w.disk, before, 'none of them voted');
    const noText = w.press('1001', `pv:${id}:idea`, { kind: 'modal', text: undefined });
    await noText.done;
    assert.strictEqual(w.disk, before);
});
test('a click on a vote the bot no longer knows is answered as closed', async () => {
    const w = world();
    for (const [customId, options] of [['pv:lost-vote:0', {}], ['pv:lost-vote:other', {}], ['pv:lost-vote:idea', { kind: 'modal', text: 'Lemon' }]]) {
        const i = w.press('1001', customId, options);
        await i.done;
        assert.match(heard(i), CLOSED, customId);
        assert.strictEqual(i.replies[0].flags, ONLY_YOU);
        assert.strictEqual(i.modals.length, 0, 'no text box for a vote that is gone');
    }
    assert.strictEqual(w.disk, JSON.stringify(P.emptyState()));
});

// ── The post is edited in groups ────────────────────────────────────────────

test('one click: one edit, about a second and a half later', async () => {
    const w = await opened();
    await w.advance(HOUR);
    const at = w.now;
    await w.click('1001', 0);
    assert.strictEqual(w.edits.length, 0, 'not at once');
    await w.advance(900);
    assert.strictEqual(w.edits.length, 0, 'not within the first second');
    await w.advance(MINUTE);
    assert.strictEqual(w.edits.length, 1);
    assert.ok(w.edits[0].at - at >= 1000 && w.edits[0].at - at <= 2500, `${w.edits[0].at - at} ms after the click`);
    assert.strictEqual(w.edits[0].id, w.posts()[0].id);
    fits({ flags: V2, ...w.edits[0].payload }, 'the edit');
    pingsNobody(w.edits[0].payload, 'the edit');
    assert.match(said(w.edits[0].body), /100\s?%/);
    assert.deepStrictEqual(ids(w.edits[0].body), ids(w.messages[0].body), 'the buttons stay');
    await w.run(w.now + 40 * MINUTE);
    assert.strictEqual(w.edits.length, 1, 'and no more for a good while when nobody votes');
});
test('30 quick clicks do not make 30 edits, and the last edit has the final numbers', async () => {
    const w = await opened();
    const at = w.now;
    for (let n = 0; n < 30; n++) { await w.click(String(2000 + n), n < 17 ? 0 : 1); await w.advance(100); }
    assert.ok(w.edits.length <= 1, `${w.edits.length} edits in the first 3 seconds`);
    await w.advance(MINUTE);
    assert.ok(w.edits.length >= 1 && w.edits.length <= 2, `${w.edits.length} edits for 30 clicks in 3 seconds`);
    assert.ok(w.edits[0].at - at >= 1000 && w.edits[0].at - at <= 2500, `first edit after ${w.edits[0].at - at} ms`);
    for (let k = 1; k < w.edits.length; k++) assert.ok(w.edits[k].at - w.edits[k - 1].at >= 4900, `edits ${w.edits[k].at - w.edits[k - 1].at} ms apart`);
    const final = said(w.edits.at(-1).body);
    assert.match(final, /\b17\b/);
    assert.match(final, /\b13\b/);
    assert.match(final, /57\s?%/);
    assert.match(final, /43\s?%/);
    assert.strictEqual(w.tally().total, 30);
});
test('a steady stream for a minute: at most one edit every 5 seconds, and the last one is right', async () => {
    const w = await opened();
    for (let n = 0; n < 120; n++) { await w.click(String(2000 + n), n % 3); await w.advance(500); }
    await w.advance(MINUTE);
    assert.ok(w.edits.length >= 2 && w.edits.length <= 14, `${w.edits.length} edits in a minute`);
    for (let k = 1; k < w.edits.length; k++) assert.ok(w.edits[k].at - w.edits[k - 1].at >= 4900, `edits ${w.edits[k].at - w.edits[k - 1].at} ms apart`);
    assert.strictEqual(said(w.edits.at(-1).body).match(/\b40\b/g).length >= 3, true, 'three choices with 40 votes each');
    assert.match(said(w.edits.at(-1).body), /33\s?%/);
});
test('a vote right after an edit waits its turn and is not forgotten', async () => {
    const w = await opened();
    await w.click('1001', 0);
    await w.advance(2 * SECOND);
    assert.strictEqual(w.edits.length, 1);
    await w.click('1002', 1);
    await w.advance(2 * SECOND);
    assert.strictEqual(w.edits.length, 1, 'less than 5 seconds since the last edit');
    await w.advance(MINUTE);
    assert.strictEqual(w.edits.length, 2);
    assert.ok(w.edits[1].at - w.edits[0].at >= 4900);
    assert.match(said(w.edits[1].body), /50\s?%/);
});

// ── Closing ─────────────────────────────────────────────────────────────────

test('due: one result, the post in its closed form, the vote moved to past without the ballots, and a line to the report', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | Cocoa | 2 days');
    const [A, B, C, D] = ['111111111111111111', '222222222222222222', '333333333333333333', '444444444444444444'];
    await w.click(A, 1); await w.click(B, 1); await w.click(C, 0); await w.idea(D, 'Lemon drizzle');
    const post = w.posts()[0], id = w.vote().id;
    await w.run(T0 + 2 * DAY - MINUTE);
    assert.strictEqual(w.results().length, 0);
    assert.strictEqual(w.state().open.length, 1);
    const reportsBefore = w.reports.length;
    await w.run(T0 + 2 * DAY);
    assert.strictEqual(w.results().length, 1);
    const result = w.results()[0];
    fits(result.payload, 'the result');
    const text = said(result.body);
    assert.ok(text.includes('Berry') && text.includes('Lemon drizzle'), text);
    assert.strictEqual(linkOf(result.body), w.link(post), 'the result links to the vote');
    assert.ok(!text.includes(id), 'no internal id for the reader');
    assert.strictEqual(buttons(post.body).length, 0, 'the buttons are gone');
    assert.ok(lines(post.body).some((l) => l.includes('🏆') && l.includes('Berry')));
    assert.doesNotMatch(said(post.body), /Lemon drizzle/, 'the closed post leaves the ideas to the result');
    const state = w.state();
    assert.deepStrictEqual(state.open, []);
    assert.strictEqual(state.past.length, 1);
    const kept = state.past[0];
    assert.deepStrictEqual({ id: kept.id, question: kept.question, startedAt: kept.startedAt, closedAt: kept.closedAt, url: kept.url, total: kept.total }, { id, question: 'Best cake?', startedAt: T0, closedAt: T0 + 2 * DAY, url: w.link(post), total: 4 });
    assert.deepStrictEqual(kept.rows.map((r) => r.votes), [1, 2, 0, 1]);
    assert.deepStrictEqual(kept.ideas, [{ userId: D, text: 'Lemon drizzle' }]);
    assert.ok(!('ballots' in kept));
    assert.deepStrictEqual([kept.channelId, kept.resultId], ['votes', result.id]);
    assert.deepStrictEqual(w.acts.filter(Boolean), [], 'an ordinary closing asks nobody to act');
    assert.deepStrictEqual(state.mailings.map((m) => m.left), [[A, B, C, D]], 'only who still gets the result');
    await w.run(w.now + MINUTE);
    for (const voter of [A, B, C]) assert.ok(!w.disk.includes(voter), `${voter} is still on disk`);
    assert.ok(w.reports.length > reportsBefore, 'no line to the report');
    assert.strictEqual(w.desk.openVote(), null);
    await w.run(w.now + 3 * DAY, HOUR);
    assert.strictEqual(w.results().length, 1);
    assert.deepStrictEqual([w.sends, w.in('general').length], [3, 1], 'the vote, the last call and the result');
});
test('the result shows the picture that won, taken from the post, whose link has not expired', async () => {
    const w = await opened({}, START, pics(3));
    await w.click('1001', 1);
    const post = w.posts()[0];
    assert.deepStrictEqual(post.files.map((f) => f.name), ['1.png', '2.png', '3.png', 'board-other.webp']);
    w.downloads.length = 0;
    await w.run(w.vote().closesAt);
    const url = `https://cdn.invalid/attachments/${post.id}/2.png?ex=fresh`;
    assert.deepStrictEqual(w.downloads.map((a) => a.url), [url]);
    const result = w.results()[0];
    assert.deepStrictEqual(result.files.map((f) => [f.name, String(f.bytes)]), [['2.png', `bytes behind ${url}`]]);
    assert.deepStrictEqual(namesIn(result.body), ['2.png']);
    assert.deepStrictEqual(w.state().past[0].pictures, [{ name: '2.png', label: 'Berry' }]);
    await w.say('');
    fits(w.lastReply, 'the last result, asked for');
    assert.ok(said(w.lastReply).includes('Berry wins'));
    assert.deepStrictEqual(namesIn(body(w.lastReply)), [], 'an answer has no files of its own');
});
test('a tie shows both pictures; a result nobody won shows none and downloads nothing', async () => {
    const w = await opened({}, START, pics(3));
    await w.click('1001', 2); await w.click('1002', 0);
    await w.say('close real');
    assert.deepStrictEqual(w.results()[0].files.map((f) => [f.name, String(f.bytes)]), ['1.png', '3.png'].map((n) => [n, `bytes behind https://cdn.invalid/attachments/${w.posts()[0].id}/${n}?ex=fresh`]), 'each its own picture');
    assert.deepStrictEqual(namesIn(w.results()[0].body), ['1.png', '3.png']);
    const none = await opened({}, START, pics(3));
    none.downloads.length = 0;
    await none.say('close real');
    assert.deepStrictEqual([none.results().length, none.results()[0].files.length, none.downloads.length], [1, 0, 0]);
});
for (const [what, breakIt] of [
    ['Discord does not let the bot attach', (w) => { w.onSend = (phase, payload) => { if (phase === 'before' && (payload.files || []).length) throw Object.assign(new Error('Missing Permissions'), { code: 50013, status: 403 }); }; }],
    ['cannot be downloaded', (w) => { w.onDownload = () => { throw new Error('404'); }; }],
    ['cannot be found on the post', (w) => { w.onGet = (route) => { if (/messages\/\d+$/.test(route)) throw new Error('503'); }; }],
]) {
    test(`a picture that ${what} does not hold the result back, and no words are lost with it`, async () => {
        const w = await opened({}, START, pics(3));
        await w.click('1001', 1); await w.idea('1002', 'Rude thing');
        await w.advance(MINUTE);
        breakIt(w);
        await w.say('close real');
        w.onDownload = w.onGet = w.onSend = null;
        assert.strictEqual(w.results().length, 1);
        assert.deepStrictEqual([w.results()[0].files.length, namesIn(w.results()[0].body)], [0, []]);
        assert.ok(said(w.results()[0].body).includes('Berry'));
        assert.deepStrictEqual(w.state().past[0].pictures, []);
        assert.strictEqual(w.acts.filter(Boolean).length, 0, 'nothing for an official to do');
        await w.say('hide 1002', { from: MOD });
        assert.doesNotMatch(said(w.results()[0].body), /Rude/, 'and it can still be edited');
    });
}
test('one download that fails is tried again, so a hiccup does not cost the picture', async () => {
    const w = await opened({}, START, pics(3));
    await w.click('1001', 1);
    let failed = 0;
    w.onDownload = () => { if (!failed++) throw new Error('504'); };
    await w.say('close real');
    assert.deepStrictEqual(w.results()[0].files.map((f) => f.name), ['2.png']);
});
test('Discord being down is not a refusal: the result waits and keeps its picture', async () => {
    const w = await opened({}, START, pics(3));
    await w.click('1001', 1);
    w.onSend = (phase) => { if (phase === 'before') throw unavailable(); };
    await quietly(() => w.say('close real'));
    assert.strictEqual(w.results().length, 0);
    w.onSend = null;
    await quietly(() => w.run(w.now + 5 * MINUTE));
    assert.deepStrictEqual(w.results().map((m) => m.files.map((f) => f.name)), [['2.png']]);
});
test('stopped right after a result without its picture went out: the next start does not ask Discord for a picture it does not have', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | 1 day', pics(2));
    await w.click('1001', 1);
    await w.run(T0 + DAY - MINUTE);
    w.onDownload = () => { throw new Error('404'); };
    w.onSend = (phase) => { if (phase === 'after') { w.saveWorks = false; throw killed(); } };
    w.now = T0 + DAY;
    await quietly(() => w.desk.tick());
    w.onSend = w.onDownload = null; w.saveWorks = true;
    w.now += 40 * MINUTE;
    w.restart();
    await quietly(() => w.run(w.now + 2 * HOUR));
    assert.strictEqual(w.results().length, 1);
    assert.deepStrictEqual(w.state().open, []);
    assert.deepStrictEqual(w.state().past[0].pictures, []);
});
test('close real does the same now, and a new vote can start right after', async () => {
    const w = await opened();
    await w.click('1001', 0);
    w.now += 3 * HOUR;
    await w.say('close real', { channel: 'lab' });
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(buttons(w.posts()[0].body).length, 0);
    assert.strictEqual(w.state().open.length, 0);
    assert.strictEqual(w.state().past[0].closedAt, T0 + 3 * HOUR);
    await w.say('start Next one? | A | B', { files: [pic()] });
    assert.strictEqual(w.posts().length, 2);
    await w.run(w.now + 8 * DAY, HOUR);
    assert.strictEqual(w.results().length, 2);
    assert.strictEqual(w.state().past.length, 2);
});
test('close, cancel and hide with nothing open are answered and do nothing', async () => {
    const w = world();
    for (const typed of ['close', 'cancel', 'close real', 'cancel real', 'close test', 'cancel test', 'hide 1001', 'hide <@1001>', 'hide', 'hide nobody']) assert.ok((await w.say(typed)).length > 5, typed);
    assert.deepStrictEqual({ sends: w.sends, disk: w.disk }, { sends: 0, disk: JSON.stringify(P.emptyState()) });
});
test('a click after closing, and a text box sent after closing, are answered as closed and change nothing', async () => {
    const w = await opened();
    const id = w.vote().id;
    await w.click('1001', 0);
    const box = await w.click('1002', 'other');           // opened in time, sent too late
    await w.say('close real');
    await w.run(w.now + MINUTE);
    const disk = w.disk, edits = w.edits.length;
    for (const i of [w.press('1003', `pv:${id}:1`), w.press('1001', `pv:${id}:2`), w.press('1003', `pv:${id}:other`), w.press('1002', box.modals[0].custom_id, { kind: 'modal', text: 'Lemon' })]) {
        await i.done;
        assert.match(heard(i), CLOSED);
        assert.strictEqual(i.replies[0].flags, ONLY_YOU);
        assert.strictEqual(i.modals.length, 0);
    }
    await w.advance(MINUTE);
    assert.strictEqual(w.disk, disk);
    assert.strictEqual(w.edits.length, edits, 'the closed post is left alone');
    assert.strictEqual(w.state().past[0].total, 1);
});
test('Other pressed when the time is up opens no text box: nobody types an idea for nothing', async () => {
    const w = await opened();
    w.now = w.vote().closesAt;
    const i = await w.click('1001', 'other');
    assert.strictEqual(i.modals.length, 0);
    assert.match(i.replies[0].content, /closed/i);
});
test('a click when the time is up but the timer has not closed it yet does not count', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | 1 day');
    await w.click('1001', 0);
    w.now = T0 + DAY;
    const late = await w.click('1002', 1);
    assert.match(heard(late), CLOSED);
    await w.run(w.now + MINUTE);
    assert.strictEqual(w.state().past[0].total, 1);
    assert.doesNotMatch(said(w.results()[0].body), /50\s?%/);
});
for (const moment of ['while the result is on its way to Discord', 'while the post is being changed to its closed form']) {
    test(`a click ${moment} is told it is closed, so no vote is promised and then left out`, async () => {
        const w = await opened();
        const id = w.vote().id;
        await w.click('1001', 0);
        let late = null;
        const click = () => { if (!late) late = w.press('1002', `pv:${id}:1`); };
        if (moment.includes('result')) w.onSend = (phase, payload) => { if (phase === 'before' && linkOf(body(payload))) click(); };
        else w.onEdit = (phase, mid, payload) => { if (phase === 'before' && !buttons(body({ flags: V2, ...payload })).length) click(); };
        await w.say('close real');
        w.onSend = w.onEdit = null;
        assert.ok(late, 'the moment never came');
        await late.done;
        assert.match(heard(late), CLOSED);
        await w.run(w.now + 10 * MINUTE);
        assert.strictEqual(w.results().length, 1);
        assert.strictEqual(w.state().past[0].total, 1);
        assert.deepStrictEqual(w.state().past[0].rows.map((r) => r.votes), [1, 0, 0, 0]);
        assert.doesNotMatch(said(w.results()[0].body), /50\s?%/);
    });
}
test('the timer, a second timer and an admin closing at the same moment make one result', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | 1 day');
    await w.click('1001', 0);
    w.now = T0 + DAY;
    await Promise.all([w.desk.tick(), w.say('close real'), w.desk.tick(), w.say('close real', { from: '9003' }), w.desk.tick()]);
    await w.run(w.now + HOUR);
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(w.state().past.length, 1);
    assert.strictEqual(w.sends, 2);
});
test('cancel real deletes the post, posts no result, is reported, and the old buttons answer closed', async () => {
    const w = await opened();
    const id = w.vote().id, post = w.posts()[0].id;
    await w.click('1001', 0);
    const reports = w.reports.length;
    await w.say('cancel real');
    assert.ok(w.reports.length > reports, 'a cancelled real vote is reported');
    assert.deepStrictEqual(w.deleted, [post]);
    assert.strictEqual(w.messages.length, 0);
    assert.strictEqual(w.state().open.length, 0);
    assert.strictEqual(w.desk.openVote(), null);
    const disk = w.disk;
    for (const i of [w.press('1002', `pv:${id}:1`), w.press('1002', `pv:${id}:other`), w.press('1002', `pv:${id}:idea`, { kind: 'modal', text: 'Lemon' })]) {
        await i.done;
        assert.match(heard(i), CLOSED);
        assert.strictEqual(i.modals.length, 0);
    }
    await quietly(() => w.run(w.now + 8 * DAY, HOUR));
    assert.strictEqual(w.disk, disk);
    assert.strictEqual(w.messages.length, 0, 'no result, no repost');
    await w.say(START, { files: [pic()] });
    assert.strictEqual(w.posts().length, 1, 'and a new vote can start');
});
test('cancel when the post is already gone still ends the vote', async () => {
    const w = await opened();
    w.messages.length = 0;
    await quietly(() => w.say('cancel real'));
    assert.strictEqual(w.state().open.length, 0);
    assert.strictEqual(w.results().length, 0);
});
test('at most 200 past votes are kept, the newest ones', async () => {
    const w = world();
    const seen = [];
    for (let n = 0; n < 203; n++) {
        await w.say(`start Round ${n}? | A | B | 1 day`, { files: [pic()] });
        seen.push(w.vote().id);
        w.now += HOUR;
        await w.say('close real');
        w.now += HOUR;
    }
    const past = w.state().past.map((p) => p.id);
    assert.strictEqual(past.length, 200);
    assert.deepStrictEqual([...past].sort(), seen.slice(3).sort());
    assert.strictEqual(new Set(seen).size, 203, 'every vote has its own id');
    const last = await w.say('');
    assert.ok(last.includes('Round 202?') || last.includes(w.link(w.posts().at(-1))) || last.includes(w.link(w.results().at(-1))), `the last result is round 202: ${last}`);
    assert.doesNotMatch(last, /Round (\d\d?|1\d\d|20[01])\?/);
});

// ── Hiding an idea ──────────────────────────────────────────────────────────

test('hide takes an idea off the post, by mention or by id, and it stays off through a new text and a restart', async () => {
    const w = await opened();
    await w.idea('1001', 'Rude thing one'); await w.idea('1002', 'Rude thing two'); await w.idea('1003', 'Lemon');
    await w.advance(MINUTE);
    assert.match(said(w.posts()[0].body), /Rude thing one/);
    assert.ok((await w.say('hide <@1001>', { from: MOD, mentions: ['1001'] })).length > 5);
    await w.say('hide 1002', { from: MOD });
    await w.advance(MINUTE);
    assert.deepStrictEqual(w.tally().ideas, [{ userId: '1003', text: 'Lemon' }]);
    assert.deepStrictEqual(w.counts(), [0, 0, 0, 3], 'their votes still count');
    assert.doesNotMatch(said(w.posts()[0].body), /Rude/);
    assert.match(said(w.posts()[0].body), /Lemon/);
    await w.idea('1001', 'Rude thing three');
    await w.click('1002', 0); await w.idea('1002', 'Rude thing four');
    await w.advance(MINUTE);
    await w.boot();
    await w.idea('1001', 'Rude thing five');
    await w.advance(MINUTE);
    assert.doesNotMatch(said(w.posts()[0].body), /Rude/);
    await w.say('close real');
    assert.doesNotMatch(said(w.posts()[0].body) + said(w.results()[0].body) + JSON.stringify(w.state().past), /Rude/);
    assert.strictEqual(w.state().past[0].total, 3);
});
test('pressing a picture just before the hide does not save the idea: it is off the open vote too, not only off the last result', async () => {
    const w = await opened();
    await w.idea('1001', 'Old and harmless');
    await w.say('close real');
    await w.say(START, { files: [pic()] });
    await w.idea('1001', 'Something rude');
    await w.click('1001', 0);
    const answer = await w.say('hide 1001', { from: MOD });
    assert.match(answer, /not showing[^]*off the result of “Best cake\?”/);
    assert.deepStrictEqual(w.state().past[0].ideas, []);
    await w.idea('1001', 'Something rude');
    assert.deepStrictEqual([w.tally().ideas, w.counts()], [[], [0, 0, 0, 1]], 'back on Other: counted, not shown');
});
test('hide takes the idea people can see first, then the one waiting behind a picture', async () => {
    const w = await opened();
    await w.say('test Trial run? | A | B', { channel: 'lab', files: [pic()] });
    await w.idea('1001', 'Trial idea', { isTest: true }); await w.click('1001', 0, { isTest: true });
    await w.idea('1001', 'Real idea');
    await w.say('hide 1001', { from: MOD, channel: 'lab' });
    assert.strictEqual(w.tally().ideas.length, 0, 'the visible one');
    assert.match(await w.say('hide 1001', { from: MOD, channel: 'lab' }), /not showing/);
    await w.idea('1001', 'Trial idea', { isTest: true });
    assert.strictEqual(w.tally(true).ideas.length, 0);
});
test('hide for someone who shows no idea says so and changes nothing', async () => {
    const w = await opened();
    await w.click('1001', 0); await w.idea('1002', 'Lemon');
    const disk = w.disk;
    for (const who of ['hide 1001', 'hide <@1001>', 'hide 404404', 'hide', 'hide everyone']) assert.ok((await w.say(who, { from: MOD })).length > 5, who);
    assert.strictEqual(w.disk, disk);
});

// ── Test votes ──────────────────────────────────────────────────────────────

test('a test vote works in the channel it was typed in, says it is a test, and stays out of the reset and of past', async () => {
    const w = world();
    const answer = await w.say('test Trial run? | A | B | 1 day', { channel: 'lab', files: [pic()] });
    assert.strictEqual(w.posts('lab').length, 1, answer);
    assert.strictEqual(w.posts('votes').length, 0);
    assert.match(said(w.posts('lab')[0].body), /\btest\b/i);
    assert.strictEqual(w.vote(true).test, true);
    assert.strictEqual(w.vote(true).channelId, 'lab');
    assert.strictEqual(w.desk.openVote(), null);
    await w.click('1001', 0, { isTest: true });
    await w.idea('1002', 'Lemon', { isTest: true });
    assert.deepStrictEqual(w.counts(true), [1, 0, 1]);
    await w.advance(MINUTE);
    assert.match(said(w.posts('lab')[0].body), /Lemon/);
    await w.run(T0 + DAY + MINUTE);
    assert.deepStrictEqual([w.state().open, w.state().past], [[], []], 'closed and not kept');
    assert.strictEqual(buttons(w.posts('lab')[0].body).length, 0);
    assert.strictEqual(w.in('votes').length, 0, 'nothing about a test reaches the vote channel');
});
test('test is refused in #general, and only one test vote can be open', async () => {
    const w = world();
    const refused = await w.say('test Trial run? | A | B', { channel: 'general', files: [pic()] });
    assert.ok(refused.length > 10);
    assert.deepStrictEqual({ sends: w.sends, disk: w.disk }, { sends: 0, disk: JSON.stringify(P.emptyState()) });
    await w.say('test Trial run? | A | B', { channel: 'lab', files: [pic()] });
    await w.say('test Second trial? | A | B', { channel: 'admin', files: [pic()] });
    await w.say('test Third trial? | A | B', { channel: 'lab', files: [pic()] });
    assert.strictEqual(w.state().open.length, 1);
    assert.strictEqual(w.sends, 1);
});
test('/vote: the answer to `!picvote`, with a button to the vote while it is open and to nothing else', async () => {
    const w = world(), buttons = () => ((a) => (a.components || []).filter((c) => c.type === 1).flatMap((r) => r.components))(w.desk.overview());
    assert.strictEqual(w.desk.overview(), P.text.noneYet());
    await w.say('test Trial run? | A | B', { channel: 'lab', files: [pic()] });
    assert.strictEqual(w.desk.overview(), P.text.noneYet(), 'a test is for nobody');
    await w.say(START, { files: [pic()] });
    assert.match(w.desk.overview().embeds[0].description, /Best cake\?[^]*0 votes so far/);
    assert.deepStrictEqual(buttons().map((b) => [b.style, b.url]), [[5, w.link(w.posts().at(-1))]]);
    w.now = w.vote().closesAt;
    assert.match(w.desk.overview(), /The vote is closed\. The result is on its way/, 'before the bot has closed it');
    await w.run(w.now + MINUTE);
    assert.match(JSON.stringify(w.desk.overview().components), /Best cake\?/);
    assert.deepStrictEqual(buttons(), []);
});
test('a test vote runs next to a real one; close, cancel and hide mean the test vote only in its own channel', async () => {
    const w = await opened();
    await w.say('test Trial run? | A | B', { channel: 'lab', files: [pic()] });
    assert.strictEqual(w.state().open.length, 2);
    assert.notStrictEqual(w.vote().id, w.vote(true).id);
    assert.deepStrictEqual(w.desk.openVote(), { question: 'Best cake?', closesAt: T0 + 7 * DAY, channelId: 'votes' });
    await w.idea('1001', 'Real idea'); await w.idea('1001', 'Trial idea', { isTest: true });
    await w.click('1002', 0); await w.click('1002', 1, { isTest: true });
    assert.deepStrictEqual([w.counts(), w.counts(true)], [[1, 0, 0, 1], [0, 1, 1]], 'each vote counts its own');

    await w.say('hide 1001', { from: MOD, channel: 'lab' });
    assert.deepStrictEqual([w.tally().ideas.length, w.tally(true).ideas.length], [1, 0]);
    await w.say('hide 1001', { from: MOD, channel: 'admin' });
    assert.deepStrictEqual([w.tally().ideas.length, w.tally(true).ideas.length], [0, 0]);

    await w.say('close', { channel: 'lab' });
    assert.ok(w.vote() && !w.vote(true), 'the test vote closed, the real one is open');
    assert.strictEqual(w.results('votes').length, 0);
    assert.strictEqual(w.state().past.length, 0);
    assert.strictEqual(buttons(w.posts('votes')[0].body).length, 4);
});

// ── Which vote close and cancel mean ────────────────────────────────────────

/** A real vote with three votes in #votes and a test vote in #lab. */
async function both() {
    const w = await opened();
    await w.click('1001', 0); await w.click('1002', 0); await w.click('1003', 1);
    await w.say('test Trial run? | A | B | 1 day', { channel: 'lab', files: [pic()] });
    assert.strictEqual(w.state().open.length, 2);
    return w;
}
const realUntouched = (w, why) => {
    assert.ok(w.vote(), `${why}: the real vote is gone`);
    assert.strictEqual(w.tally().total, 3, why);
    assert.strictEqual(w.posts('votes').length, 1, why);
    assert.strictEqual(buttons(w.posts('votes')[0].body).length, 4, why);
    assert.strictEqual(w.results('votes').length, 0, why);
    assert.strictEqual(w.state().past.length, 0, why);
};
for (const word of ['close', 'cancel']) {
    test(`a second ${word} in the test channel never ends the real vote: it names it, counts its votes and says what to type`, async () => {
        const w = await both();
        await w.say(word, { channel: 'lab' });
        assert.ok(!w.vote(true), 'the first one ends the test vote');
        realUntouched(w, `first ${word}`);
        const reports = w.reports.length;
        const answer = await w.say(word, { channel: 'lab' });
        realUntouched(w, `second ${word}`);
        assert.ok(answer.includes('Best cake?'), answer);
        assert.match(answer, /\b3\b/);
        assert.ok(answer.includes(`!picvote ${word} real`), answer);
        assert.strictEqual(w.reports.length, reports);
        for (let n = 0; n < 5; n++) await w.say(word, { channel: 'lab' });
        realUntouched(w, `seven times ${word}`);
    });
    test(`${word} after the test vote closed by itself does not fall through to the real vote`, async () => {
        const w = await both();
        await w.run(T0 + DAY + MINUTE, 10 * MINUTE);
        assert.ok(!w.vote(true), 'the test vote is over');
        const answer = await w.say(word, { channel: 'lab' });
        realUntouched(w, word);
        assert.ok(answer.includes(`!picvote ${word} real`), answer);
    });
    test(`${word} without a word, or with any other word, typed outside the test channel does nothing to either vote`, async () => {
        for (const typed of [word, `${word} it`, `${word} now`, `${word} the test vote`, `${word} the real vote`, `${word} realy`, `${word} testing`, `${word} all`, `${word} <#votes>`]) {
            const w = await both();
            const disk = w.disk;
            const answer = await w.say(typed, { channel: 'admin' });
            assert.strictEqual(w.disk, disk, typed);
            assert.strictEqual(w.deleted.length, 0, typed);
            assert.ok(w.vote(true), typed);
            realUntouched(w, typed);
            assert.ok(answer.includes('Best cake?') && /\b3\b/.test(answer) && answer.includes(`!picvote ${word} real`), `${typed}: ${answer}`);
        }
    });
    test(`"${word} the test vote" typed in the test channel ends the test vote, like ${word} alone, and never the real one`, async () => {
        const w = await both();
        await w.say(`${word} the test vote`, { channel: 'lab' });
        assert.ok(!w.vote(true));
        realUntouched(w, 'once');
        await w.say(`${word} the test vote`, { channel: 'lab' });
        realUntouched(w, 'twice');
    });
    test(`${word} test typed in another channel ends the test vote and leaves the real one`, async () => {
        const w = await both();
        await w.say(`${word} test`, { channel: 'general' });
        assert.ok(!w.vote(true), 'the test vote is still open');
        realUntouched(w, `${word} test`);
        if (word === 'cancel') assert.strictEqual(w.posts('lab').length, 0, 'its post is deleted');
        else assert.strictEqual(buttons(w.posts('lab')[0].body).length, 0);
        const again = await w.say(`${word} test`, { channel: 'general' });
        realUntouched(w, `${word} test, again`);
        assert.ok(again.length > 5);
    });
    test(`${word} real typed in the test channel means the real vote and leaves the test vote`, async () => {
        const w = await both();
        await w.say(`${word} real`, { channel: 'lab' });
        assert.ok(!w.vote() && w.vote(true));
        assert.strictEqual(buttons(w.posts('lab')[0].body).length, 3);
        assert.strictEqual(w.results('votes').length, word === 'close' ? 1 : 0);
        assert.strictEqual(w.posts('votes').length, word === 'close' ? 1 : 0);
        assert.strictEqual(w.state().past.length, word === 'close' ? 1 : 0);
        assert.strictEqual(w.in('lab').length, 1, 'nothing about the real vote lands in the test channel');
    });
}
test('with only a test vote open somewhere else, close and cancel without a word do nothing', async () => {
    const w = world();
    await w.say('test Trial run? | A | B', { channel: 'lab', files: [pic()] });
    const disk = w.disk;
    for (const typed of ['close', 'cancel', 'close real', 'cancel real']) assert.ok((await w.say(typed, { channel: 'admin' })).length > 5, typed);
    assert.strictEqual(w.disk, disk);
    assert.strictEqual(w.posts('lab').length, 1);
});
test('real, typed while only a test vote is open, says where that one is and touches nothing', async () => {
    const w = world();
    await w.say('test Trial run? | A | B', { channel: 'lab', files: [pic()] });
    for (const channel of ['lab', 'admin']) for (const order of ['close real', 'cancel real']) {
        const answer = await w.say(order, { channel });
        assert.match(answer, /<#lab>/, order);
        assert.match(answer, /`test`/, order);
    }
    assert.ok(w.vote(true));
});
test('a test vote that was never posted because access was lost does not block the next one', async () => {
    const w = world();
    w.onSend = (phase) => { if (phase === 'before') { w.onGet = () => { throw noAccess(); }; throw noAccess(); } };
    await quietly(() => w.say('test Trial run? | A | B', { channel: 'lab', files: [pic()] }));
    w.onSend = null;
    assert.deepStrictEqual(w.state().open, []);
    w.onGet = null;
    await w.say('test Trial again? | A | B', { channel: 'admin', files: [pic()] });
    assert.ok(w.vote(true));
});
test('a vote that keeps failing writes one error, the repeats are not copied to the admin channel', async () => {
    const w = await opened();
    const { createLogForwarder, attachConsole } = require('../lib/log-forwarder');
    const lines = [], con = { error() {}, log() {} };
    attachConsole({ capture: (text) => lines.push(text) }, { console: con });
    assert.strictEqual(typeof createLogForwarder, 'function');
    const was = { error: console.error, log: console.log, warn: console.warn };
    let warned = 0;
    w.onEdit = (phase) => { if (phase === 'before') throw unavailable(); };
    console.error = con.error; console.log = con.log; console.warn = () => { warned++; };
    try { await w.click('1001', 0); await w.run(w.now + 12 * HOUR); } finally { Object.assign(console, was); }
    assert.strictEqual(lines.length, 1, lines.join(' / '));
    assert.ok(warned > 3, `${warned} repeats in the host's own log`);
});
test('cancel test still works when the bot lost access to the test channel', async () => {
    const w = await both();
    w.onFetch = (id) => { if (id === 'lab') throw noAccess(); };
    await quietly(() => w.say('cancel test', { channel: 'admin' }));
    assert.ok(!w.vote(true), 'the test vote can never be removed');
    realUntouched(w, 'cancel test');
    w.onFetch = null;
    await w.say('test Trial again? | A | B', { channel: 'admin', files: [pic()] });
    assert.ok(w.vote(true), 'and a new test vote can start');
});

// ── Hiding an idea after the vote closed ────────────────────────────────────

/** A real vote closed with two ideas. */
async function closedWithIdeas() {
    const w = await opened();
    await w.idea('1001', 'Rude thing'); await w.idea('1002', 'Lemon'); await w.click('1003', 0);
    await w.advance(MINUTE);
    await w.say('close real');
    assert.match(said(w.results()[0].body), /Rude thing/);
    return w;
}
test('hide typed next to a test vote still reaches the real vote, when the test vote shows no idea by that person', async () => {
    const w = await opened();
    await w.say('test Trial run? | A | B', { channel: 'lab', files: [pic()] });
    await w.idea('1001', 'Real idea');
    await w.say('hide 1001', { from: MOD, channel: 'lab' });
    assert.strictEqual(w.tally().ideas.length, 0);
    assert.deepStrictEqual(w.counts(), [0, 0, 0, 1], 'the vote still counts');
});
test('hide reaches the last closed vote: the result message is edited and the idea leaves the state', async () => {
    const w = await closedWithIdeas();
    const result = w.results()[0], edits = w.edits.length;
    await w.say('hide <@1001>', { from: MOD, mentions: ['1001'] });
    assert.strictEqual(w.edits.length, edits + 1);
    assert.strictEqual(w.edits.at(-1).id, result.id);
    fits(w.edits.at(-1).payload, 'the edited result');
    assert.doesNotMatch(said(result.body), /Rude/);
    assert.match(said(result.body), /Lemon/);
    assert.strictEqual(linkOf(result.body), w.state().past[0].url, 'still the result of that vote');
    assert.deepStrictEqual(namesIn(result.body), ['1.png'], 'and still with its picture');
    assert.deepStrictEqual(w.state().past[0].ideas, [{ userId: '1002', text: 'Lemon' }]);
    assert.strictEqual(w.state().past[0].total, 3, 'the vote still counts');
    assert.deepStrictEqual(w.state().past[0].rows.map((r) => r.votes), [1, 0, 0, 2]);
    assert.doesNotMatch(w.disk, /Rude/);
    assert.strictEqual(w.results().length, 1);
    const disk = w.disk;
    assert.ok((await w.say('hide 1001', { from: MOD })).length > 5, 'again: nothing left');
    assert.strictEqual(w.disk, disk);
    await w.boot();
    assert.doesNotMatch(await w.say(''), /Rude/);
});
test('hide between a result whose answer got lost and the next try: the idea goes from that result too', async () => {
    const w = await opened();
    await w.idea('1001', 'Something rude'); await w.idea('1002', 'Lemon');
    let lost = 0;
    w.onSend = (phase, payload) => { if (phase === 'after' && linkOf(body(payload))) { lost++; throw unavailable(); } };
    await quietly(() => w.say('close real'));
    w.onSend = null;
    assert.strictEqual(lost, 1, 'the answer to the result never got lost');
    assert.strictEqual(w.results().length, 1, 'it did arrive');
    assert.match(said(w.results()[0].body), /Something rude/);
    await w.say('hide 1001', { from: MOD });
    await quietly(() => w.run(w.now + 5 * MINUTE));
    assert.strictEqual(w.results().length, 1, 'and is not posted twice');
    assert.doesNotMatch(said(w.results()[0].body), /Something rude/);
    assert.match(said(w.results()[0].body), /Lemon/);
    assert.deepStrictEqual(w.state().past[0].ideas.map((x) => x.text), ['Lemon']);
});
test('hide after closing: a result message or channel that is gone is fine, the idea still leaves the state', async () => {
    const gone = await closedWithIdeas();
    gone.messages.splice(gone.messages.indexOf(gone.results()[0]), 1);
    await quietly(() => gone.say('hide 1001', { from: MOD }));
    assert.deepStrictEqual(gone.state().past[0].ideas, [{ userId: '1002', text: 'Lemon' }]);
    const noChannel = await closedWithIdeas();
    noChannel.exists.delete('votes');
    await quietly(() => noChannel.say('hide 1001', { from: MOD }));
    assert.deepStrictEqual(noChannel.state().past[0].ideas, [{ userId: '1002', text: 'Lemon' }]);
});
test('hide after closing: when Discord fails otherwise nothing is saved, and the command can be repeated', async () => {
    const w = await closedWithIdeas();
    const disk = w.disk;
    w.onEdit = (phase) => { if (phase === 'before') throw unavailable(); };
    const answer = await quietly(() => w.say('hide 1001', { from: MOD }));
    assert.match(answer, FAILED);
    assert.strictEqual(w.disk, disk);
    w.onEdit = null;
    await w.say('hide 1001', { from: MOD });
    assert.deepStrictEqual(w.state().past[0].ideas, [{ userId: '1002', text: 'Lemon' }]);
    assert.doesNotMatch(said(w.results()[0].body), /Rude/);
});
test('hide after closing: when the state cannot be saved, a restart still knows the idea and the command can be repeated', async () => {
    const w = await closedWithIdeas();
    const disk = w.disk;
    w.saveWorks = false;
    await quietly(() => w.say('hide 1001', { from: MOD }));
    assert.strictEqual(w.disk, disk);
    w.saveWorks = true;
    await w.boot();
    await w.say('hide 1001', { from: MOD });
    assert.deepStrictEqual(w.state().past[0].ideas, [{ userId: '1002', text: 'Lemon' }]);
    assert.doesNotMatch(said(w.results()[0].body), /Rude/);
});
// ── Restarts ────────────────────────────────────────────────────────────────

test('fourteen days with a restart every hour: one post, one result, every vote kept', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | Cocoa | 14 days');
    for (let hour = 0; hour < 15 * 24; hour++) {
        if (hour < 13 * 24 && hour % 8 === 0) await w.click(String(4000 + hour), hour % 3);
        await w.boot();
        await w.run(w.now + HOUR, 20 * MINUTE);
    }
    assert.strictEqual(w.posts().length, 1);
    assert.strictEqual(w.results().length, 1);
    assert.deepStrictEqual([w.sends, w.in('general').length, w.in('office').length], [4, 1, 1], 'and one last call, and one question about the tie');
    assert.strictEqual(w.state().past[0].total, 39);
    assert.deepStrictEqual(w.state().past[0].rows.map((r) => r.votes), [13, 13, 13, 0]);
    assert.strictEqual(w.state().open.length, 0);
});
test('a restart every minute through the closing: still one result', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | 1 day');
    await w.click('1001', 0);
    w.now = T0 + DAY - 10 * MINUTE;
    for (let n = 0; n < 30; n++) { await w.boot(); await w.run(w.now + MINUTE, 30 * SECOND); }
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(w.sends, 2);
    assert.strictEqual(w.state().past.length, 1);
});
test('stopped after the post reached Discord but before it was saved: the post is found again, not sent twice', async () => {
    const w = world();
    w.onSend = (phase) => { if (phase === 'after') { w.saveWorks = false; throw killed(); } };
    await quietly(() => w.say(START, { files: [pic()] }));
    w.onSend = null; w.saveWorks = true;
    assert.strictEqual(w.messages.length, 1);
    w.now += 40 * MINUTE;                          // long after Discord forgot the nonce
    w.restart();
    await w.run(w.now + 10 * MINUTE);
    assert.strictEqual(w.posts().length, 1);
    assert.strictEqual(w.sends, 1);
    assert.strictEqual(w.state().open.length, 1, 'the vote is lost though its post is up');
    assert.strictEqual(w.vote().messageId, w.posts()[0].id);
    await w.click('1001', 0);
    await w.advance(MINUTE);
    assert.match(said(w.posts()[0].body), /100\s?%/);
    await w.run(T0 + 8 * DAY, HOUR);
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(w.state().past[0].total, 1);
    assert.strictEqual(w.state().past[0].url, w.link(w.posts()[0]));
});
test('the same with other chatter in the channel, and with a click arriving before the post is found', async () => {
    const w = world();
    for (let n = 0; n < 30; n++) w.messages.push({ id: snowflake(w.now - HOUR, 1000 + n), channelId: 'votes', at: w.now - HOUR, authorId: '1001', body: { content: 'earlier chatter' }, files: [] });
    w.onSend = (phase) => { if (phase === 'after') { w.saveWorks = false; throw killed(); } };
    await quietly(() => w.say(START, { files: [pic()] }));
    w.onSend = null; w.saveWorks = true;
    w.now += 5 * MINUTE;
    for (let n = 0; n < 30; n++) w.messages.push({ id: snowflake(w.now, 2000 + n), channelId: 'votes', at: w.now, authorId: '1002', body: { content: 'later chatter' }, files: [] });
    w.restart();
    const post = w.posts()[0];
    const early = w.press('1001', ids(post.body)[1]);
    await early.done;
    await w.run(w.now + 10 * MINUTE);
    assert.strictEqual(w.posts().length, 1);
    assert.strictEqual(w.vote().messageId, post.id);
    if (!CLOSED.test(heard(early)) && !AGAIN.test(heard(early))) assert.deepStrictEqual(w.counts(), [0, 1, 0, 0], 'a click that was accepted is kept');
});
test('stopped before the post reached Discord: the vote is dropped with a report, and a new one can start', async () => {
    const w = world();
    w.onSend = (phase) => { if (phase === 'before') { w.saveWorks = false; throw killed(); } };
    await quietly(() => w.say(START, { files: [pic()] }));
    w.onSend = null; w.saveWorks = true;
    const dangling = w.state().open.length;
    w.now += 40 * MINUTE;
    w.restart();
    await quietly(() => w.run(w.now + 10 * MINUTE));
    assert.strictEqual(w.state().open.length, 0);
    assert.strictEqual(w.messages.length, 0, 'it is not posted behind the admin\'s back');
    if (dangling) {
        assert.ok(w.reports.length >= 1, 'dropped without a report');
        assert.strictEqual(w.acts.filter(Boolean).length, 1, 'one line asks an official to start the real vote again');
        assert.match(w.reports[w.acts.indexOf(true)], /start/i);
    }
    assert.strictEqual(w.desk.openVote(), null);
    await w.say(START, { files: [pic()] });
    assert.strictEqual(w.posts().length, 1);
});
for (const [when, phase, sentBefore] of [['before the result reached Discord', 'before', 0], ['after the result was posted but before that was recorded', 'after', 1]]) {
    test(`stopped ${when}: the next start posts ${sentBefore ? 'no second one' : 'it once'} and finishes the closing`, async () => {
        const w = await opened({}, 'start Best cake? | Apple | Berry | 1 day', pics(2));
        await w.click('1001', 1); await w.click('1002', 1); await w.idea('1003', 'Lemon');
        await w.run(T0 + DAY - MINUTE);
        w.onSend = (p) => { if (p === phase) { w.saveWorks = false; throw killed(); } };
        w.now = T0 + DAY;
        await quietly(() => w.desk.tick());
        w.onSend = null; w.saveWorks = true;
        assert.strictEqual(w.results().length, sentBefore);
        w.now += 40 * MINUTE;
        w.restart();
        await w.run(w.now + 2 * HOUR);
        assert.strictEqual(w.results().length, 1);
        assert.deepStrictEqual(w.state().open, []);
        assert.strictEqual(w.state().past.length, 1);
        assert.strictEqual(w.state().past[0].total, 3);
        assert.deepStrictEqual(namesIn(w.results()[0].body), ['2.png'], 'with the picture that won');
        assert.deepStrictEqual(w.state().past[0].pictures.map((x) => x.name), ['2.png']);
        assert.strictEqual(buttons(w.posts()[0].body).length, 0);
        await w.run(w.now + 2 * DAY, HOUR);
        assert.strictEqual(w.results().length, 1);
    });
}
test('stopped while the post was being changed to its closed form: one result, and the post ends up closed', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | 1 day');
    await w.click('1001', 1);
    await w.run(T0 + DAY - MINUTE);
    w.onEdit = (phase) => { if (phase === 'before') { w.saveWorks = false; throw killed(); } };
    w.now = T0 + DAY;
    await quietly(() => w.desk.tick());
    w.onEdit = null; w.saveWorks = true;
    w.now += 40 * MINUTE;
    w.restart();
    await w.run(w.now + 2 * HOUR);
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(buttons(w.posts()[0].body).length, 0);
    assert.ok(lines(w.posts()[0].body).some((l) => l.includes('🏆') && l.includes('Berry')));
    assert.strictEqual(w.state().past.length, 1);
    assert.strictEqual(w.state().open.length, 0);
});
test('stopped with the result out, and the channel cannot be read afterwards: it waits, it does not guess and post again', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | 1 day');
    await w.click('1001', 1);
    w.onSend = (phase) => { if (phase === 'after') { w.saveWorks = false; throw killed(); } };
    w.now = T0 + DAY;
    await quietly(() => w.desk.tick());
    w.onSend = null; w.saveWorks = true;
    w.now += 40 * MINUTE;
    w.restart();
    w.onGet = () => { throw unavailable(); };
    await quietly(() => w.run(w.now + 3 * HOUR));
    assert.strictEqual(w.results().length, 1, 'a second result went out blind');
    w.onGet = null;
    await quietly(() => w.run(w.now + DAY, 10 * MINUTE));
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(w.state().past.length, 1);
});
test('a restart between a click and its edit: the vote is kept and the post gets exactly one edit', async () => {
    const w = await opened();
    await w.click('1001', 2);
    assert.strictEqual(w.edits.length, 0);
    await w.boot();
    await w.advance(MINUTE);
    assert.strictEqual(w.edits.length, 1);
    assert.match(said(w.posts()[0].body), /100\s?%/);
    assert.deepStrictEqual(w.counts(), [0, 0, 1, 0]);
    await w.run(w.now + 40 * MINUTE);
    assert.strictEqual(w.edits.length, 1, 'the minute timer does not edit every minute');
    await w.boot();
    await w.advance(MINUTE);
    assert.strictEqual(w.edits.length, 2, 'one per restart');
});
test('a restart with a real and a test vote open: each post gets its own numbers', async () => {
    const w = await opened();
    await w.say('test Trial run? | A | B', { channel: 'lab', files: [pic()] });
    await w.click('1001', 0); await w.click('1002', 0); await w.click('1003', 1);
    await w.click('1001', 1, { isTest: true });
    await w.boot();
    await w.advance(MINUTE);
    assert.match(said(w.posts('votes')[0].body), /67\s?%/);
    assert.match(said(w.posts('lab')[0].body), /100\s?%/);
    assert.doesNotMatch(said(w.posts('lab')[0].body), /67\s?%/);
    assert.deepStrictEqual(w.edits.map((e) => e.id).sort(), [w.posts('votes')[0].id, w.posts('lab')[0].id].sort());
});
test('down for the whole closing time: the result comes when the bot is back, once', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | 1 day');
    await w.click('1001', 0);
    w.now = T0 + 5 * DAY;
    await w.boot();
    await w.run(w.now + HOUR);
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(w.state().past[0].total, 1);
    assert.strictEqual(buttons(w.posts()[0].body).length, 0);
});

// ── Deleted by hand ─────────────────────────────────────────────────────────

test('the post deleted by hand: the vote ends without a result, with a report, and is never posted again', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | 2 days');
    const id = w.vote().id;
    await w.click('1001', 0);
    await w.advance(MINUTE);
    w.messages.length = 0;
    const reports = w.reports.length;
    await w.click('1002', 1);
    await quietly(() => w.run(T0 + 3 * DAY, 10 * MINUTE));
    assert.strictEqual(w.state().open.length, 0);
    assert.strictEqual(w.messages.length, 0, 'no result and no repost');
    assert.strictEqual(w.sends, 1);
    assert.ok(w.reports.length > reports, 'no report');
    assert.strictEqual(w.desk.openVote(), null);
    const late = w.press('1003', `pv:${id}:0`);
    await late.done;
    assert.match(heard(late), CLOSED);
    await w.say(START, { files: [pic()] });
    assert.strictEqual(w.posts().length, 1);
});
test('an idle open post gets one edit an hour, no more', async () => {
    const w = await opened();
    await w.click('1001', 0);
    await w.advance(MINUTE);
    assert.strictEqual(w.edits.length, 1);
    await w.run(w.now + 10 * HOUR);
    const idle = w.edits.slice(1);
    assert.ok(idle.length >= 8 && idle.length <= 11, `${idle.length} edits in 10 idle hours`);
    for (let k = 1; k < w.edits.length; k++) assert.ok(w.edits[k].at - w.edits[k - 1].at >= 50 * MINUTE, `edits ${(w.edits[k].at - w.edits[k - 1].at) / MINUTE} minutes apart`);
    assert.ok(w.edits.every((e) => e.id === w.posts()[0].id && ids(e.body).length === 4));
});
test('the post deleted by hand and nobody clicks: noticed within about an hour, reported, no result', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | 3 days');
    await w.click('1001', 0);
    await w.advance(MINUTE);
    w.messages.length = 0;
    await quietly(() => w.run(w.now + 90 * MINUTE));
    assert.strictEqual(w.state().open.length, 0, 'still open 90 minutes after its post was deleted');
    assert.strictEqual(w.messages.length, 0);
    assert.ok(w.reports.length >= 1, 'no report');
    await quietly(() => w.run(T0 + 4 * DAY, HOUR));
    assert.strictEqual(w.messages.length, 0, 'a result for a vote nobody can see');
    assert.strictEqual(w.sends, 1);
});
test('a test vote whose post was deleted by hand ends too, but nobody is asked to act', async () => {
    const w = world();
    await w.say('test Trial run? | A | B | 3 days', { channel: 'lab', files: [pic()] });
    w.messages.length = 0;
    await quietly(() => w.run(w.now + 90 * MINUTE));
    assert.strictEqual(w.state().open.length, 0);
    assert.deepStrictEqual(w.acts.filter(Boolean), []);
    assert.strictEqual(w.messages.length, 0);
});
test('the channel deleted by hand: the same, and the bot keeps running', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | 1 day');
    await w.click('1001', 0);
    w.exists.delete('votes'); w.messages.length = 0;
    await w.click('1002', 1);
    await quietly(() => w.run(T0 + DAY + 2 * HOUR, 10 * MINUTE));
    assert.strictEqual(w.state().open.length, 0);
    assert.strictEqual(w.messages.length, 0);
    assert.ok(w.reports.length >= 1);
    await quietly(() => w.boot());
    assert.strictEqual(w.state().open.length, 0);
});
test('the channel deleted while the bot was down: the first tick ends the vote', async () => {
    const w = await opened();
    await w.click('1001', 0);
    w.exists.delete('votes'); w.messages.length = 0;
    w.now += HOUR;
    await quietly(() => w.boot());
    await quietly(() => w.run(w.now + 2 * HOUR, 10 * MINUTE));
    assert.strictEqual(w.state().open.length, 0);
    assert.ok(w.reports.length >= 1);
});

// ── Discord errors that come and go ─────────────────────────────────────────

test('edits failing for a while: votes still count, the vote stays open, and the numbers arrive when Discord is back', async () => {
    const w = await opened();
    w.onEdit = (phase) => { if (phase === 'before') throw unavailable(); };
    const reported = w.reports.length;
    for (let n = 0; n < 9; n++) await w.click(String(2000 + n), n % 3 === 0 ? 0 : 1);
    await quietly(() => w.run(w.now + 6 * HOUR));
    assert.strictEqual(w.edits.length, 0);
    assert.ok(w.editTries >= 2, 'it tried again');
    assert.ok(w.editTries < 120, `${w.editTries} tries in 6 hours: the pause should grow`);
    assert.strictEqual(w.reports.length - reported, 1, 'only the first failure in a row is reported');
    assert.strictEqual(w.state().open.length, 1, 'a 503 is not a deleted post');
    assert.strictEqual(w.tally().total, 9);
    w.onEdit = null;
    await w.run(w.now + DAY, 10 * MINUTE);
    assert.ok(w.edits.length >= 1, 'the numbers never arrived');
    assert.match(said(w.posts()[0].body), /33\s?%/);
    assert.match(said(w.posts()[0].body), /67\s?%/);
});
test('numbers that could not be updated for hours do not make the closing late', async () => {
    const w = await opened();
    const closesAt = w.vote().closesAt;
    await w.advance(closesAt - w.now - 5 * HOUR - 20 * MINUTE);
    w.onEdit = (phase) => { if (phase === 'before') throw unavailable(); };
    await w.click('1001', 0);
    await quietly(() => w.run(closesAt - 5 * MINUTE));
    w.onEdit = null;
    await quietly(() => w.run(closesAt + 2 * MINUTE));
    assert.strictEqual(w.state().open.length, 0, 'closed within two minutes');
    assert.strictEqual(w.results().length, 1);
});
test('Discord down at closing time: retried with a growing pause, nothing thrown, then one result', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | 1 day');
    await w.click('1001', 0);
    await w.run(T0 + DAY - MINUTE);
    const before = w.sends + w.editTries, reported = w.reports.length;
    w.onSend = (phase) => { if (phase === 'before') throw unavailable(); };
    w.onEdit = (phase) => { if (phase === 'before') throw unavailable(); };
    await quietly(() => w.run(T0 + DAY + 6 * HOUR));
    const tries = w.sends + w.editTries - before;
    assert.ok(tries >= 2, `${tries} tries in 6 hours`);
    assert.ok(tries < 120, `${tries} tries in 6 hours of one-minute ticks: the pause does not grow`);
    assert.strictEqual(w.reports.length - reported, 1, 'only the first failure in a row is reported');
    assert.strictEqual(w.results().length, 0);
    assert.strictEqual(w.state().past.length + w.state().open.length, 1, 'the vote is neither lost nor doubled');
    w.onSend = w.onEdit = null;
    await w.run(w.now + DAY, 10 * MINUTE);
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(w.state().past[0].total, 1);
    assert.strictEqual(buttons(w.posts()[0].body).length, 0);
    assert.deepStrictEqual(w.state().open, []);
});
test('the channel cannot be fetched for a while, with an error that is not "unknown": the vote survives', async () => {
    const w = await opened();
    await w.click('1001', 0);
    w.onFetch = () => { throw new Error('ECONNRESET'); };
    await quietly(() => w.boot());
    await quietly(() => w.run(w.now + 2 * HOUR));
    assert.strictEqual(w.state().open.length, 1);
    assert.strictEqual(w.tally().total, 1);
    w.onFetch = null;
    await w.click('1002', 0);
    await w.run(w.now + DAY, 10 * MINUTE);
    assert.match(said(w.posts()[0].body), /\b2\b/);
    assert.strictEqual(w.posts().length, 1);
});
test('the pause is per vote: a test vote that cannot be reached does not delay the real one', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | 1 day');
    await w.say('test Trial run? | A | B | 1 day', { channel: 'lab', files: [pic()] });
    await w.click('1001', 0, { isTest: true });
    const broken = (id) => { if (id === 'lab') throw unavailable(); };
    w.onFetch = broken;
    w.onEdit = (phase, mid) => { if (phase === 'before' && mid === w.posts('lab')[0].id) throw unavailable(); };
    w.onSend = (phase, payload, channelId) => { if (phase === 'before' && channelId === 'lab') throw unavailable(); };
    await quietly(() => w.run(w.now + 5 * HOUR + 7 * MINUTE));      // clear of the real post's own hourly edit
    const at = w.now, before = w.edits.length;
    await w.click('1002', 1);
    await quietly(() => w.advance(10 * SECOND));
    const mine = w.edits.slice(before).filter((e) => e.id === w.posts('votes')[0].id);
    assert.strictEqual(mine.length, 1, 'the real post was not edited within 10 seconds of a click');
    assert.ok(mine[0].at - at <= 2500, `${mine[0].at - at} ms`);
    await quietly(() => w.run(T0 + DAY + 2 * MINUTE));
    assert.strictEqual(w.results('votes').length, 1, 'the real vote closes on time');
    assert.ok(!w.vote(), 'the real vote is in past');
    assert.strictEqual(w.state().past.length, 1);
    assert.ok(w.vote(true), 'the test vote is neither lost nor closed blind');
    w.onFetch = w.onEdit = w.onSend = null;
    await w.run(w.now + DAY, 10 * MINUTE);
    assert.strictEqual(w.state().open.length, 0);
    assert.strictEqual(buttons(w.posts('lab')[0].body).length, 0);
});
test('a report that cannot be delivered does not stop a closing, and is not thrown', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | 1 day');
    await w.click('1001', 0);
    w.onReport = () => { throw new Error('Missing Access'); };
    await quietly(() => w.run(T0 + DAY + HOUR));
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(w.state().open.length, 0);
    assert.strictEqual(w.state().past.length, 1);
});

// ── Everything a member typed, on every message the desk sends ──────────────

test('the worst vote end to end: every post, edit, answer and result fits Discord and pings nobody', async () => {
    const w = world();
    await w.say(`start ${WORST_QUESTION} | ${WORST_CHOICES.join(' | ')} | 14 days`, { files: pics(6) });
    const id = w.vote().id;
    const answers = [];
    for (let n = 0; n < 40; n++) {
        const box = await w.click(String(900000000000000000n + BigInt(n)), 'other');
        assert.ok(box.modals[0].title.length <= 45);
        const sent = w.press(String(900000000000000000n + BigInt(n)), box.modals[0].custom_id, { kind: 'modal', text: `${fill(FILLS[n % FILLS.length]).slice(0, 150)} @everyone <@&111111111111111111> [x](https://evil.example) # H` });
        await sent.done;
        answers.push(sent);
        await w.advance(700);
    }
    for (let n = 0; n < 60; n++) answers.push(await w.click(String(100000000000000000n + BigInt(n)), n % 6));
    await w.advance(MINUTE);
    assert.strictEqual(w.tally().total, 100);
    assert.strictEqual(w.tally().ideas.length, 40);
    assert.ok(w.tally().ideas.every((i) => i.text.length <= 200));
    await w.say(`hide ${String(900000000000000000n + 39n)}`, { from: MOD });
    await w.advance(MINUTE);
    w.now += DAY;
    await w.say('close real');
    await w.advance(MINUTE);
    assert.strictEqual(w.results().length, 1);
    assert.ok(w.edits.length >= 3);
    for (const [n, m] of w.posts().entries()) { fits(m.payload, `post ${n}`); pingsNobody(m.payload, `post ${n}`); }
    for (const [n, e] of w.edits.entries()) { fits({ flags: V2, ...e.payload }, `edit ${n}`); pingsNobody(e.payload, `edit ${n}`); }
    fits(w.results()[0].payload, 'the result');
    pingsNobody(w.results()[0].payload, 'the result');
    for (const i of answers) for (const r of i.replies) {
        assert.strictEqual(r.flags, ONLY_YOU);
        assert.deepStrictEqual(r.allowedMentions.parse, []);
        assert.ok(r.content.length <= 2000, `an answer of ${r.content.length}`);
    }
    for (const r of w.replies) { const b = body(r); assert.ok((b.content || '').length <= 2000); if (/@everyone|<@&/.test(b.content || '')) pingsNobody(r, 'a command answer'); }
    const live = /(?<!\\)\[x(?<!\\)\](?<!\\)\(\s*<?https?:/;
    for (const text of [said(w.posts()[0].body), said(w.results()[0].body), ...w.edits.map((e) => said(e.body))]) assert.doesNotMatch(text, live);
    assert.ok(`pv:${id}:other`.length <= 100 && `pv:${id}:idea`.length <= 100);
});

// ── The line in the daily reset, from a running desk ────────────────────────

test('the reset mentions a real vote from the first post after it opens until the last one that is gone before it closes', async () => {
    const w = await opened({}, 'start Which banner? | Red | Blue | 3 days');
    const days = [];
    for (let at = T('2026-12-24T00:00:00Z'); at <= T('2026-12-29T00:00:00Z'); at += DAY) {
        await w.run(at, 10 * MINUTE);
        const disk = w.disk;
        const text = buildDailyReset({ now: w.now, knowledge: {}, events: [], pictureVote: w.desk.openVote() }).description;
        if (text.includes('Which banner?')) { days.push(new Date(at).toISOString().slice(0, 10)); assert.ok(text.includes('<#votes>')); }
        assert.strictEqual(w.disk, disk, 'asking changes nothing');
    }
    assert.deepStrictEqual(days, ['2026-12-24', '2026-12-25']);
});
test('openVote: null with nothing open, after a close, after a cancel, and for a test vote', async () => {
    const w = world();
    assert.strictEqual(w.desk.openVote(), null);
    await w.say('test Trial run? | A | B', { channel: 'lab', files: [pic()] });
    assert.strictEqual(w.desk.openVote(), null);
    await w.say(START, { files: [pic()] });
    assert.deepStrictEqual(w.desk.openVote(), { question: 'Best cake?', closesAt: T0 + 7 * DAY, channelId: 'votes' });
    w.now = T0 + 7 * DAY;
    assert.strictEqual(w.desk.openVote(), null, 'time is up, the timer has not run yet');
    w.now = T0 + HOUR;
    await w.say('cancel real');
    assert.strictEqual(w.desk.openVote(), null);
});

// ── Options ─────────────────────────────────────────────────────────────────

const SQUARES = { purple: '🟪', gold: '🟨', blue: '🟦', green: '🟩', red: '🟥' };
const ACCENTS = { purple: 0x9b59b6, gold: 0xf1c40f, blue: 0x3498db, green: 0x2ecc71, red: 0xe74c3c };
const labels = (b) => buttons(b).map((x) => x.label);
const EACH = ['1.png', '2.png', '3.png'];

test('options are stored only when they differ from a plain vote, on the vote and in the summary', () => {
    const plainKeys = Object.keys(vote()), plainKept = Object.keys(P.summary(vote(), T0));
    for (const nothing of [{}, { other: true }, { hideNumbers: false }, { dms: true }, { lastCall: true }, { names: false }, { color: 'purple' }, { other: true, hideNumbers: false, dms: true, lastCall: true, names: false, color: 'purple' }, { color: 'plaid' }, { other: undefined, hideNumbers: undefined, dms: undefined, lastCall: undefined, names: undefined, color: undefined }]) {
        assert.deepStrictEqual(Object.keys(vote(nothing)), plainKeys, JSON.stringify(nothing));
        assert.deepStrictEqual(Object.keys(P.summary(vote(nothing), T0)), plainKept, JSON.stringify(nothing));
    }
    const all6 = { other: false, hideNumbers: true, dms: false, lastCall: false, names: true, color: 'gold' };
    for (const x of [vote(all6), P.summary(vote(all6), T0)]) assert.deepStrictEqual({ other: x.other, hideNumbers: x.hideNumbers, dms: x.dms, lastCall: x.lastCall, names: x.names, color: x.color }, all6);
});
test('color: the line at the side and the filled squares, on the post and on the result; an unknown one is purple', () => {
    for (const color of [...Object.keys(SQUARES), 'plaid', 'constructor']) {
        const v = votes(vote({ color }), [['1', 0], ['2', 1]]), known = Object.hasOwn(SQUARES, color) ? color : 'purple';
        for (const payload of [P.render(v, { state: 'open' }), P.render(v, { state: 'closed' }), P.resultPayload(v, LINK, [])]) {
            assert.strictEqual(payload.components[0].accent_color, ACCENTS[known], color);
            assert.ok(said(payload).includes(SQUARES[known].repeat(4) + '⬛'.repeat(4)), color);
            for (const other of Object.keys(SQUARES)) if (other !== known) assert.ok(!said(payload).includes(SQUARES[other]), `${color}: ${other} squares`);
        }
    }
});
test('without Other there is no button, no row, no tile and no word about it, and nobody can vote for it', () => {
    for (const images of [['1.png'], EACH, SIX.slice(0, 4)]) {
        const choices = ['Apple', 'Berry', 'Cocoa', 'Date'].slice(0, Math.max(3, images.length));
        const v = votes(vote({ other: false, images, choices }), [['1', 0], ['2', 0], ['3', 1]]);
        assert.strictEqual(v.tile, undefined);
        for (const state of ['open', 'preview', 'closed']) {
            const b = fits(P.render(v, { state }), state);
            assert.doesNotMatch(JSON.stringify(b.components), /other/i, `${images.length} pictures, ${state}`);
            if (state !== 'closed') assert.deepStrictEqual(labels(b), choices);
        }
        const result = P.resultPayload(v, LINK, P.winnerPictures(v));
        fits(result);
        assert.match(heading(result), /^## 🏆 Apple wins$/);
        assert.doesNotMatch(JSON.stringify(result.components), /other/i);
        assert.deepStrictEqual(P.cast(v, { userId: '9', choice: 'other', text: 'Lemon', now: T0 + HOUR }), { ok: false, reason: 'unknown' });
        assert.deepStrictEqual(P.tally(v).rows.map((r) => r.label), choices);
    }
});
test('without Other the last choice is a choice like the others: it can win, tie, and shows its picture', () => {
    const v = vote({ other: false, images: EACH });
    const last = votes(v, [['1', 2], ['2', 2], ['3', 0]]);
    assert.match(heading(P.resultPayload(last, LINK, [])), /🏆 Cocoa wins/);
    assert.deepStrictEqual(P.winnerPictures(last), [{ name: '3.png', label: 'Cocoa' }]);
    const text = said(P.resultPayload(last, LINK, []));
    assert.ok(text.includes('🏆 **Cocoa**') && text.indexOf('**Cocoa**') < text.indexOf('**Apple**'), 'ranked by votes, not kept at the end');
    assert.match(heading(P.resultPayload(votes(v, [['1', 2], ['2', 1]]), LINK, [])), /A tie: Berry and Cocoa/);
    const s = frozen(P.summary(last, T0 + DAY));
    P.result(s);                                                                // must not sort the stored rows
    assert.deepStrictEqual(s.rows.map((r) => r.label), CHOICES);
    assert.match(heading(P.result(JSON.parse(JSON.stringify(s)))), /🏆 Cocoa wins/, 'also from the stored entry');
});
test('without Other and without a board an odd number of pictures is shown small for all: every picture is as big as the others, and none is missing', () => {
    for (let n = 2; n <= 6; n++) {
        const images = SIX.slice(0, n), v = vote({ other: false, images, choices: ['A', 'B', 'C', 'D', 'E', 'F'].slice(0, n) });
        for (const state of ['open', 'preview', 'closed']) {
            const b = fits(P.render(v, { state }));
            assert.deepStrictEqual(shownIn(b), n % 2 ? [] : inTwos(images), `${n} pictures, ${state}`);
            assert.deepStrictEqual(media(b, 11).map((t) => t.media.url), images.map((x) => `attachment://${x}`));
        }
    }
});
const inTwos = (list) => list.flatMap((_, i) => (i % 2 ? [] : [list.slice(i, i + 2)]));
test('hidden numbers: while it is open the post says how many voted, and nothing about any choice', () => {
    for (const images of [['1.png'], EACH]) {
        const v = votes(vote({ hideNumbers: true, images }), [['1', 1], ['2', 1], ['3', 0], ['4', 'other', 'Lemon'], ...Array.from({ length: 11 }, (_, i) => [String(50 + i), 'other', `idea ${i} here`])]);
        for (const state of ['open', 'preview']) {
            const text = said(fits(P.render(v, { state }))) ;
            assert.match(text, /^15 votes · closes/m);
            assert.strictEqual(text.match(/vote[s]? ·/g).length, 1, `only the total: ${text}`);
            assert.doesNotMatch(text, /%|🏆|⬛|🟪/);
            for (const c of CHOICES) assert.ok(text.includes(`**${c}**`), c);
            assert.match(text, /numbers appear when it closes/i);
            assert.match(text, /idea 10 here/, 'typed ideas still show');
            assert.match(text, /and more/);
            assert.doesNotMatch(text, /and \d+ more/, 'eight ideas and a number would give Other away');
        }
        for (const payload of [P.render(v, { state: 'closed' }), P.resultPayload(v, LINK, [])]) {
            const text = said(payload);
            assert.match(text, /\*\*Berry\*\* · 2 votes · 13%/);
            assert.match(text, /\*\*Other\*\* · 12 votes · 80%/);
            assert.doesNotMatch(text, /numbers appear/i);
        }
        assert.match(said(P.resultPayload(v, LINK, [])), /and 4 more/);
    }
    assert.doesNotMatch(said(P.render(vote(), { state: 'open' })), /numbers appear/i);
});
test('hidden numbers, clicked in a running vote: the post changes only its total, and the closing shows everything', async () => {
    const w = await panelled('new Best cake? | Apple | Berry | Cocoa', pics(3));
    await w.use('options', { values: ['other', 'hide'] });
    await w.use('start');
    const post = w.posts()[0], before = said(post.body);
    assert.match(before, /^0 votes/m);
    for (const [n, choice] of [[1, 0], [2, 0], [3, 2]]) { await w.click(`100${n}`, choice); await w.advance(MINUTE); }
    assert.strictEqual(said(post.body), before.replace('0 votes', '3 votes'));
    assert.doesNotMatch(await w.say(''), /%|Apple/);
    await w.say('close real');
    assert.match(said(post.body), /🏆 \*\*Apple\*\* · 2 votes · 67%/);
    assert.match(said(w.results()[0].body), /\*\*Cocoa\*\* · 1 vote · 33%/);
    assert.strictEqual(w.state().past[0].hideNumbers, true);
});
test('a vote without Other, end to end: its buttons, a forged Other, a lost answer, the winner\'s picture and the past entry', async () => {
    const w = await panelled('new Best cake? | Apple | Berry | Cocoa', pics(3));
    await w.use('options', { values: [] });
    await w.use('color', { values: ['red'] });
    w.onSend = (phase) => { if (phase === 'after') throw unavailable(); };
    await quietly(() => w.use('start'));
    w.onSend = null;
    assert.strictEqual(w.posts().length, 1, 'found again without a button for Other');
    assert.strictEqual(w.vote().messageId, w.posts()[0].id);
    assert.deepStrictEqual(w.posts()[0].files.map((f) => f.name), [...EACH, 'board.webp']);
    assert.strictEqual(w.boards.at(-1).of.length, 3, 'no tile on it');
    for (const [what, options] of [['other', {}], ['idea', { kind: 'modal', text: 'Lemon' }]]) {
        const i = w.press('1001', `pv:${w.vote().id}:${what}`, options);
        await i.done;
        assert.strictEqual(i.modals.length, 0);
        assert.strictEqual(i.replies[0].flags, ONLY_YOU);
        assert.strictEqual(w.tally().total, 0, what);
    }
    await w.click('1001', 2);
    await w.say('close real');
    assert.deepStrictEqual(w.results()[0].files.map((f) => [f.name, String(f.bytes)]), [['3.png', `bytes behind https://cdn.invalid/attachments/${w.posts()[0].id}/3.png?ex=fresh`]], 'read from the small pictures');
    const kept = w.state().past[0];
    assert.deepStrictEqual([kept.other, kept.color, kept.rows.length], [false, 'red', 3]);
    await w.boot();
    for (const typed of ['', 'history 1']) {
        const text = await w.say(typed);
        assert.match(text, /🏆 Cocoa wins/);
        assert.doesNotMatch(text, /Other|🟪/);
        assert.ok(text.includes('🟥'.repeat(8)));
        assert.strictEqual(body(w.lastReply).components[0].accent_color, ACCENTS.red);
    }
});

// ── A vote from the version before ──────────────────────────────────────────

const OLD = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'picture-vote-3.46.2.json'), 'utf8'));
/** The state file and the post that 3.46.2 left behind, and the new version started on them. */
function handedOver() {
    const w = world();
    w.disk = JSON.stringify({ open: [OLD.vote], past: [] });
    w.messages.push({ id: OLD.vote.messageId, channelId: 'votes', at: T0, authorId: 'elder', payload: {}, body: { flags: V2, components: OLD.open }, files: [...EACH, 'other.png'].map((name) => ({ name, bytes: name })) });
    w.now = T0 + HOUR;
    return w.restart();
}
/** Its voters get the result too, so its post says so like any other. That sentence is all that changes on it. */
const NOTE = ' XY Elder sends you your vote and the result as private messages.';
const withNote = (open) => JSON.parse(JSON.stringify(open).replace('shows up here with your name.', (x) => x + NOTE));
test('a vote stored by 3.46.2 has none of the new fields and looks as that version drew it, but for the sentence about private messages: open, closed and as a result', () => {
    assert.deepStrictEqual(['other', 'hideNumbers', 'dms', 'color', 'letters'].filter((k) => k in OLD.vote), []);
    assert.deepStrictEqual(P.render(OLD.vote, { state: 'open' }).components, withNote(OLD.open));
    assert.deepStrictEqual(P.render({ ...OLD.vote, dms: false }, { state: 'open' }).components, OLD.open);
    assert.deepStrictEqual(P.render(OLD.vote, { state: 'closed' }).components, OLD.closed);
    assert.deepStrictEqual(P.resultPayload(OLD.vote, linkOf({ components: OLD.result }), P.winnerPictures(OLD.vote)).components, OLD.result);
});
test('a vote open across the deploy works as before: the first edit only adds that sentence, then clicks, ideas, hide and the result', async () => {
    const w = handedOver();
    await w.desk.tick();
    assert.deepStrictEqual(w.posts()[0].body.components, withNote(OLD.open));
    await w.click('1003', 1); await w.idea('1006', 'Plum'); await w.click('1004', 'other');
    await w.say('hide 1006', { from: MOD });
    await w.advance(MINUTE);
    assert.deepStrictEqual(w.counts(), [0, 3, 0, 3]);
    assert.match(said(w.posts()[0].body), /\*\*Berry\*\* · 3 votes · 50%/);
    assert.ok(!('drafts' in w.state()), 'the file keeps its form until somebody opens a panel');
    await w.boot();
    await w.run(OLD.vote.closesAt, HOUR);
    assert.strictEqual(w.results().length, 1);
    assert.deepStrictEqual(w.results()[0].files.map((f) => f.name), ['2.png']);
    assert.deepStrictEqual(Object.keys(w.state().past[0]).sort(), ['channelId', 'closedAt', 'id', 'ideas', 'pictures', 'question', 'resultId', 'rows', 'startedAt', 'total', 'url']);
});
test('a vote that 3.46.2 was still posting when the deploy came is found by its buttons, not dropped', async () => {
    const w = world();
    w.disk = JSON.stringify({ open: [{ ...OLD.vote, messageId: null }], past: [] });
    w.messages.push({ id: snowflake(T0 + SECOND, 1), channelId: 'votes', at: T0, authorId: 'elder', payload: {}, body: { flags: V2, components: OLD.open }, files: [...EACH, 'other.png'].map((name) => ({ name, bytes: name })) });
    w.now = T0 + MINUTE;
    await w.boot();
    assert.strictEqual(w.vote().messageId, w.messages[0].id);
    assert.strictEqual(w.reports.length, 0);
});

// ── The setup panel ─────────────────────────────────────────────────────────

/** A world where somebody typed `!picvote new`. w.panel is the bot's answer, w.use() presses something on it. */
async function panelled(command = 'new', files = pics(3), { channel = 'admin', ...options } = {}, w = world(options)) {
    await w.say(command, { files, channel });
    w.panel = w.answers.at(-1);
    assert.ok(w.panel.body.flags & V2, `no panel: ${said(w.lastReply)}`);
    w.draft = (id = w.draftId) => (w.state().drafts || []).find((d) => d.id === id);
    w.draftId = idOf(w.panel);
    w.use = async (what, { by = ADMIN, on = w.panel, ...more } = {}) => { const i = w.reach(what, { by, on, ...more }); await i.done; await settle(); return i; };
    /** The same without waiting for it. */
    w.reach = (what, { by = ADMIN, on = w.panel, id = w.draftId, kind = { days: 'select', color: 'select', options: 'select', words: 'modal' }[what] || 'button', ...more } = {}) => w.press(by, `pv:${id}:${what}`, { kind, on, ...more });
    return w;
}
const idOf = (m) => /"pv:([a-z0-9]+):edit"/.exec(JSON.stringify(m.body.components))[1];
const controls = (b) => all(b).map((c) => c.custom_id).filter((x) => /:(edit|days|color|options|start|test|drop)$/.test(x || '')).map((x) => x.split(':')[2]);
const menuOf = (b, what) => media(b, 3).find((m) => m.custom_id.endsWith(`:${what}`));
const chosen = (b, what) => menuOf(b, what).options.filter((o) => o.default).map((o) => o.value);
const isPanel = (m) => controls(m.body).length === 7;
const words = (question, ...choices) => ({ text: { question, choices: choices.join('\n') } });
/** The panel has become one line, without pictures. */
function overWith(w, pattern, m = w.panel) {
    assert.deepStrictEqual([m.body.components.length, m.body.components[0].type, m.files.length], [1, 10, 0], said(m.body));
    assert.strictEqual(said(m.body).split('\n').length, 1);
    assert.match(said(m.body), pattern);
}

test('new answers with a panel: the vote as members will see it, then the controls; nothing is posted, the draft is saved', async () => {
    const files = pics(3), w = await panelled('new Best cake? | Apple | Berry | Cocoa | 3 days', files);
    const b = fits(w.lastReply, 'the panel');
    pingsNobody({ ...w.lastReply, allowedMentions: { parse: w.lastReply.allowedMentions.parse } });
    const preview = P.render(P.createVote({ id: 'x', question: 'Best cake?', choices: CHOICES, days: 3, images: EACH, board: 'board-other.webp', now: T0 }), { state: 'preview' });
    const shape = (list) => JSON.parse(JSON.stringify(list).replace(/"pv:[a-z0-9]+:/g, '"pv:_:'));
    assert.deepStrictEqual(shape([b.components[0]]), shape(preview.components), 'drawn by the same code as the vote');
    assert.ok(buttons({ components: [b.components[0]] }).every((x) => x.disabled));
    assert.deepStrictEqual(controls(b), ['edit', 'days', 'color', 'options', 'start', 'test', 'drop']);
    assert.deepStrictEqual(labels(b).slice(-3), ['Start the vote', 'Try it here', 'Throw away']);
    assert.deepStrictEqual(menuOf(b, 'days').options.map((o) => o.value), ['1', '2', '3', '5', '7', '10', '14']);
    assert.deepStrictEqual(menuOf(b, 'color').options.map((o) => [o.value, o.emoji.name]), Object.entries(SQUARES));
    assert.deepStrictEqual(menuOf(b, 'options').options.map((o) => o.label), ['Let people type their own idea', 'Hide the numbers until it closes', 'Message the voters', 'Last call in #general', 'Show who voted for what']);
    assert.deepStrictEqual([chosen(b, 'days'), chosen(b, 'color'), chosen(b, 'options')], [['3'], ['purple'], ['other', 'dms', 'call']]);
    assert.deepStrictEqual(w.panel.files.map((f) => String(f.bytes)), [...files.map((f) => `bytes of ${f.name}`), boardOf([...files.map((f) => `bytes of ${f.name}`), 'Other'])]);
    assert.deepStrictEqual([w.sends, w.state().open.length, w.state().drafts.length], [0, 0, 1]);
    assert.deepStrictEqual(w.draft(), { id: w.draftId, question: 'Best cake?', choices: CHOICES, days: 3, images: EACH, board: 'board-other.webp', by: ADMIN, at: T0 });
    assert.ok(!said(b).includes(w.draftId), 'no internal id to read');
});
test('new without a text: a question, and a choice for every picture; one picture gets two choices that are not pictures', async () => {
    for (const [n, expected] of [[2, ['Picture 1', 'Picture 2']], [6, [1, 2, 3, 4, 5, 6].map((x) => `Picture ${x}`)], [1, ['Choice 1', 'Choice 2']]]) {
        const w = await panelled('new', pics(n));
        assert.deepStrictEqual([w.draft().question, w.draft().choices, w.draft().days], ['Which one is the best?', expected, 7]);
        assert.strictEqual(w.draft().images.length, n);
    }
    const replied = world(), theirs = pics(2);
    await replied.say('new', { reference: theirs });
    assert.deepStrictEqual(replied.answers[0].files.slice(0, 2).map((f) => String(f.bytes)), theirs.map((f) => `bytes of ${f.name}`), 'the pictures of the message it replies to');
});
test('new refuses what start refuses, in the same words, and saves nothing', async () => {
    const cases = [['Q? | A', pics(1)], ['Q? | A | a', pics(1)], ['Q? | A | B | 15 days', pics(1)], ['Q? | A | B | 3d', pics(1)], ['Q? | A | B', []], ['Q? | A | B', pics(3)], ['Q? | A | B', [pic('image/bmp')]], ['Q? | A | B', [pic('image/png', 9e6)]]];
    const reason = (answer) => answer.split('\n`!picvote')[0];                  // the example under it has the word that was typed
    for (const [typed, files] of cases) {
        const start = world(), fresh = world();
        const expected = await start.say(`start ${typed}`, { files });
        assert.strictEqual(reason(await fresh.say(`new ${typed}`, { files })), reason(expected), typed);
        assert.deepStrictEqual([fresh.disk, fresh.saves], [JSON.stringify(P.emptyState()), 0], typed);
    }
    const w = world();
    assert.strictEqual(await w.say('new'), P.text.noPictures('new'));
    assert.strictEqual(await w.say('new', { files: pics(7) }), P.text.tooManyPictures(7));
    assert.strictEqual(w.saves, 0);
});
test('a number of days that is not in the menu is in there too, once it was typed', async () => {
    const w = await panelled('new Best cake? | Apple | Berry | 4 days', pics(2));
    assert.deepStrictEqual([chosen(w.panel.body, 'days'), menuOf(w.panel.body, 'days').options.length], [['4'], 8]);
    await w.use('color', { values: ['blue'] });
    assert.deepStrictEqual(chosen(w.panel.body, 'days'), ['4']);
    await w.use('start');
    assert.strictEqual(w.vote().closesAt, T0 + 4 * DAY);
});
test('the biggest panels fit Discord; where there is no room for the vote buttons they are left out, and the panel says so', () => {
    for (let n = 2; n <= 6; n++) for (const images of [SIX.slice(0, n), ['1.png']]) for (const other of [true, false]) for (const hideNumbers of [true, false]) for (const names of [true, false]) for (const color of ['purple', 'red']) {
        const draft = { ...P.createDraft({ id: 'mjzzzzzz', question: WORST_QUESTION, choices: WORST_CHOICES.slice(0, n), days: 9, images, by: ADMIN, now: T0 }), ...(other ? {} : { other }), hideNumbers, names, color };
        const what = `${n} choices, ${images.length} pictures, other ${other}, names ${names}`;
        const payload = P.panel(draft, T0), b = fits(payload, what);
        pingsNobody(payload, what);
        assert.strictEqual(controls(b).length, 7, what);
        const voteButtons = buttons({ components: [b.components[0]] }).length;
        const room = n <= 4 || images.length === 1 || (n === 5 && !other);
        assert.strictEqual(voteButtons, room ? n + other + (names && !hideNumbers) : 0, what);
        assert.strictEqual(/do not fit/.test(said(payload)), !room, what);
        fits(P.panelLine(P.text.panelOver()));
    }
    assert.doesNotMatch(said(P.render(vote({ images: SIX, choices: WORST_CHOICES }), { state: 'open' })), /do not fit/);
});
test('every menu is saved before the handler first waits, and redraws the panel at once', async () => {
    const w = await panelled();
    const now = w.now;
    for (const [what, values, saved, drawn] of [
        ['days', ['14'], { days: 14 }, (b) => said(b).includes('closes 14 days after it starts')],
        ['color', ['green'], { color: 'green' }, (b) => b.components[0].accent_color === ACCENTS.green],
        ['options', ['other', 'hide', 'dms', 'call'], { hideNumbers: true }, (b) => /numbers appear when/.test(said(b)) && said(b).includes(NOTE)],
        ['options', ['hide', 'dms', 'call'], { other: false, hideNumbers: true }, (b) => !/Other/.test(said(b)) && shownIn(b).flat().join() === 'board.webp'],
        ['options', ['other', 'call'], { dms: false }, (b) => /\*\*Other\*\*/.test(said(b)) && shownIn(b).flat().join() === 'board-other.webp' && !said(b).includes(NOTE)],
        ['options', ['other', 'dms'], { lastCall: false }, (b) => said(b).includes(NOTE)],
        ['options', ['other', 'dms', 'call'], {}, (b) => said(b).includes(NOTE) && !/who voted for what\./.test(said(b))],
        ['options', ['other', 'dms', 'call', 'names'], { names: true }, (b) => /Everybody who votes here can see who voted for what\./.test(said(b))],
        ['options', ['other', 'dms', 'call'], {}, (b) => !/who voted for what\./.test(said(b))],
        ['color', ['purple'], {}, (b) => b.components[0].accent_color === ACCENTS.purple],
    ]) {
        const i = w.reach(what, { values });
        const { id, question, choices, images, board, by, at, days, ...options } = w.draft();
        assert.deepStrictEqual({ ...(what === 'days' ? { days } : {}), ...options }, { ...(what !== 'days' && w.draft().color === 'green' && what === 'options' ? { color: 'green' } : {}), ...saved }, `${what} ${values}: on disk before the first await`);
        await i.done;
        assert.strictEqual(w.now, now, 'at once');
        assert.deepStrictEqual([i.deferred, i.replies.length], [true, 0]);
        fits({ ...w.panel.body, allowedMentions: { parse: [] } }, what);
        assert.ok(drawn(w.panel.body), `${what} ${values}: ${said(w.panel.body)}`);
        if (what !== 'options') assert.deepStrictEqual(chosen(w.panel.body, what), values);
        else assert.deepStrictEqual(chosen(w.panel.body, what), values);
    }
    pingsNobody(w.edits.at(-1).payload);
    assert.strictEqual(w.draft().days, 14, 'the other settings stay');
});
test('a value that is not in a menu changes nothing', async () => {
    const w = await panelled(), before = w.draft();
    for (const [what, values] of [['days', ['4']], ['days', ['0']], ['days', ['365']], ['days', []], ['days', ['x']], ['color', ['plaid']], ['color', []], ['color', ['__proto__']], ['color', ['constructor']]]) {
        await w.use(what, { values });
        assert.deepStrictEqual(w.draft(), before, `${what} ${values}`);
    }
});
test('a panel that 3.47.0 drew has no "Message the voters" to tick: using its options does not switch the messages off', async () => {
    const asBefore = async () => {
        const w = await panelled('new Best cake? | Apple | Berry', pics(2));
        const menu = menuOf(w.panel.body, 'options');
        menu.options = menu.options.filter((o) => !['dms', 'call'].includes(o.value));
        menu.max_values = 2;
        return w.restart();
    };
    const w = await asBefore();
    await w.use('options', { values: ['other', 'hide'] });
    assert.deepStrictEqual([w.draft().hideNumbers, 'dms' in w.draft()], [true, false]);
    assert.deepStrictEqual(chosen(w.panel.body, 'options'), ['other', 'hide', 'dms', 'call'], 'the panel is drawn again, and now it shows that they are on');
    await w.use('start');
    await w.click('1001', 0); await w.advance(10 * SECOND);
    assert.deepStrictEqual([said(w.posts()[0].body).includes(NOTE), w.letters('1001', 'vote').length], [true, 1]);

    const v = await asBefore();
    await v.use('options', { values: [] });
    assert.deepStrictEqual([v.draft().other, 'dms' in v.draft()], [false, false], 'what it did have counts as before');
    await v.use('options', { values: [] });
    assert.strictEqual(v.draft().dms, false, 'and from then on it can be unticked');
    assert.strictEqual(P.pick(frozen(v.draft()), 'options', ['other'], ['other', 'hide']).dms, false, 'what is not offered stays, off as well as on');
});
test('another color or other days leave the options as they were picked', async () => {
    const w = await panelled();
    await w.use('options', { values: ['hide'] });
    await w.use('color', { values: ['blue'] }); await w.use('days', { values: ['2'] });
    const { other, hideNumbers, dms, color, days } = w.draft();
    assert.deepStrictEqual({ other, hideNumbers, dms, color, days }, { other: false, hideNumbers: true, dms: false, color: 'blue', days: 2 });
});
test('three pictures, Other off and on again: the panel says so at once, and gets the board that fits as soon as it is made', async () => {
    const w = await panelled();
    w.forgets = true;                                                            // Discord may drop a file that the message does not show any more
    for (const [values, name, count] of [[[], 'board.webp', 3], [['other'], 'board-other.webp', 4]]) {
        const before = shownIn(w.panel.body);
        let meanwhile;
        w.onBoard = () => { meanwhile = [/\*\*Other\*\*/.test(said(w.panel.body)), shownIn(w.panel.body)]; };
        const i = await w.use('options', { values });
        assert.deepStrictEqual(meanwhile, [values.length > 0, before], 'the words do not wait for the pictures');
        assert.deepStrictEqual([i.replies.length, w.draft().board, w.boards.at(-1).of.length], [0, name, count]);
        assert.deepStrictEqual(shownIn(w.panel.body), [[name]]);
        assert.deepStrictEqual(w.panel.files.map((f) => f.name), [...EACH, name], 'the old board is gone from the message');
    }
    assert.strictEqual(w.boards.length, 3);
    await w.use('start');
    assert.deepStrictEqual(w.posts()[0].files.map((f) => f.name), [...EACH, 'board-other.webp']);
    assert.strictEqual(w.boards.length, 3, 'the vote takes the one from the panel');
});
test('the same without a board: Discord may have dropped the tile in between, then all pictures go up again', async () => {
    const w = world();
    w.onBoard = noBoard;
    await panelled('new', pics(3), {}, w);
    w.forgets = true;
    await w.use('options', { values: [] });
    assert.deepStrictEqual(w.panel.files.map((f) => f.name), EACH, 'the tile is gone from the message');
    const i = await w.use('options', { values: ['other'] });
    assert.strictEqual(i.replies.length, 0);
    assert.deepStrictEqual(shownIn(w.panel.body), [['1.png', '2.png'], ['3.png', 'other.png']]);
    assert.deepStrictEqual(w.panel.files.map((f) => f.name), [...EACH, 'other.png']);
    await w.use('start');
    assert.deepStrictEqual(w.posts()[0].files.map((f) => f.name), [...EACH, 'other.png']);
    assert.deepStrictEqual([w.boards.length, w.reports.filter((r) => /into one/.test(r)).length], [1, 1], 'nobody tries again, and the log has one line');
});
test('Edit the words opens a box with the words, one choice per line, and the new ones are on the panel at once', async () => {
    const w = await panelled('new Best cake? | Apple | Berry | Cocoa');
    const box = await w.use('edit');
    assert.strictEqual(box.modals.length, 1);
    const modal = box.modals[0], input = (key) => [...nodes(modal.components)].find((c) => c.custom_id === key);
    assert.ok(modal.title.length <= 45 && modal.custom_id === `pv:${w.draftId}:words`);
    assert.deepStrictEqual([input('question').value, input('choices').value], ['Best cake?', 'Apple\nBerry\nCocoa']);
    assert.ok(modal.components.every((c) => c.label.length <= 45 && (c.description || '').length <= 100));
    const i = w.reach('words', words('  Best\n pie? ', 'Plum', '', ' Rye  bread ', 'other', 'Quince'));
    assert.deepStrictEqual([w.draft().question, w.draft().choices], ['Best pie?', ['Plum', 'Rye bread', 'Quince']], 'on disk before the first await');
    await i.done;
    assert.deepStrictEqual([i.deferred, i.replies.length], [true, 0]);
    assert.ok(['Best pie?', 'Plum', 'Rye bread', 'Quince'].every((x) => said(w.panel.body).includes(x)));
    assert.doesNotMatch(said(w.panel.body), /Apple/);
});
test('the box fits Discord with the longest words, also filled with words that were refused', () => {
    for (const typed of [undefined, { question: 'q'.repeat(200), choices: 'c'.repeat(1000) }]) {
        const draft = { ...P.createDraft({ id: 'mjzzzzzz', question: WORST_QUESTION, choices: WORST_CHOICES, days: 7, images: SIX, by: ADMIN, now: T0 }), ...(typed ? { typed } : {}) };
        const inputs = [...nodes(P.wordsModal(draft).components)].filter((c) => c.type === 4);
        for (const x of inputs) assert.ok(x.value.length <= x.max_length && x.max_length <= 4000, x.custom_id);
    }
    const long = P.setWords(P.createDraft({ id: 'a', question: 'Q', choices: ['A', 'B'], days: 7, images: ['1.png'], by: ADMIN, now: T0 }), { question: 'q'.repeat(900), choices: 'c'.repeat(9000) });
    assert.ok(long.why && [...nodes(P.wordsModal(long.draft).components)].filter((c) => c.type === 4).every((x) => x.value.length <= x.max_length));
});
test('wrong words: told to that person alone, the panel stays, and the box keeps what was typed', async () => {
    for (const [question, choices, expected] of [
        ['Q?', ['Apple', 'Berry', 'apple'], P.text.parse.twice()],
        ['Q?', ['A', 'B', 'C', 'D', 'E', 'F', 'G'], P.text.parse.many()],
        ['Q?', ['A', 'c'.repeat(61), 'B'], P.text.parse['choice-long']()],
        ['Q?', ['A', 'Other'], P.text.box.few({})],
        ['   ', ['A', 'B', 'C'], P.text.box.few({})],
        ['Q?', ['A', 'B'], P.text.box.count({ images: EACH })],
        ['Q?', ['A', 'B', 'C', 'D'], P.text.box.count({ images: EACH })],
    ]) {
        const w = await panelled('new Best cake? | Apple | Berry | Cocoa');
        const drawn = JSON.stringify(w.panel.body), before = w.draft();
        const i = await w.use('words', words(question, ...choices));
        assert.strictEqual(i.replies.length, 1);
        assert.strictEqual(i.replies[0].flags, ONLY_YOU);
        assert.deepStrictEqual(i.replies[0].allowedMentions.parse, []);
        assert.ok(heard(i).startsWith(expected), heard(i));
        assert.match(heard(i), /Edit the words/);
        assert.strictEqual(JSON.stringify(w.panel.body), drawn);
        const { typed, ...rest } = w.draft();
        assert.deepStrictEqual(rest, before, 'the words of the panel are the old ones');
        await w.boot();
        const value = (box, key) => [...nodes(box.modals[0].components)].find((c) => c.custom_id === key).value;
        const again = await w.use('edit');
        assert.deepStrictEqual([value(again, 'question'), value(again, 'choices')], [question, choices.join('\n')]);
        await w.use('words', words('Better?', 'X', 'Y', 'Z'));
        assert.deepStrictEqual([w.draft().typed, w.draft().question], [undefined, 'Better?']);
        assert.strictEqual(value(await w.use('edit'), 'question'), 'Better?');
    }
    const lines = P.setWords(P.createDraft({ id: 'a', question: 'Q', choices: ['A', 'B'], days: 7, images: ['1.png'], by: ADMIN, now: T0 }), { question: 'Q', choices: 'A | B\r\n3D' });
    assert.deepStrictEqual([lines.why, lines.draft.choices], [null, ['A', 'B', '3D']], 'the bar of the command works too, and 3D is no time here');
});
test('only the person who opened the panel can use it, and only while they may start votes', async () => {
    const w = await panelled();
    const disk = w.disk, drawn = JSON.stringify(w.panel.body);
    const press = async (by) => {
        for (const [what, more] of [['edit'], ['days', { values: ['1'] }], ['color', { values: ['red'] }], ['options', { values: [] }], ['words', words('Mine?', 'A', 'B', 'C')], ['start'], ['test'], ['drop']]) {
            const i = await w.use(what, { by, ...more });
            assert.deepStrictEqual([i.replies.length, i.replies[0].flags, i.modals.length, i.deferred], [1, ONLY_YOU, 0, false], what);
            assert.ok(heard(i).length < 120, heard(i));
            assert.deepStrictEqual([w.disk, JSON.stringify(w.panel.body), w.sends], [disk, drawn, 0], what);
        }
    };
    await press('9003');
    w.allowed = (id) => id !== ADMIN;
    await press(ADMIN);
    w.allowed = () => true;
    await w.use('start');
    assert.strictEqual(w.posts().length, 1);
});
test('Start opens the real vote in the usual channel with everything that was set, and the panel becomes one line with the link', async () => {
    const w = await panelled();
    await w.use('words', words('Best cake?', 'Apple', 'Berry', 'Cocoa'));
    await w.use('days', { values: ['2'] }); await w.use('color', { values: ['gold'] }); await w.use('options', { values: ['other', 'hide'] });
    w.now += HOUR;
    w.downloads.length = 0;
    let acknowledged = null, i;
    w.onDownload = () => { acknowledged ??= i.deferred; };
    i = w.reach('start'); await i.done;
    assert.strictEqual(acknowledged, true, 'Discord got its answer before the pictures were fetched');
    const post = w.posts()[0], v = w.vote();
    assert.deepStrictEqual({ question: v.question, choices: v.choices, days: v.days, color: v.color, hideNumbers: v.hideNumbers, other: v.other, test: v.test, by: v.by, channelId: v.channelId, startedAt: v.startedAt, closesAt: v.closesAt, messageId: v.messageId },
        { question: 'Best cake?', choices: CHOICES, days: 2, color: 'gold', hideNumbers: true, other: undefined, test: false, by: ADMIN, channelId: 'votes', startedAt: w.now, closesAt: w.now + 2 * DAY, messageId: post.id });
    fits(post.payload); pingsNobody(post.payload);
    assert.strictEqual(post.body.components[0].accent_color, ACCENTS.gold);
    const fresh = (n) => `https://cdn.invalid/attachments/${w.panel.id}/${n}?ex=fresh`;
    assert.deepStrictEqual(w.downloads.map((a) => a.url), [...EACH, 'board-other.webp'].map(fresh), 'the pictures come from the panel, the board too');
    assert.deepStrictEqual(post.files.map((f) => String(f.bytes)), [...EACH, 'board-other.webp'].map((n) => `bytes behind ${fresh(n)}`));
    assert.strictEqual(w.boards.length, 1, 'it is made once');
    overWith(w, /open until/);
    assert.ok(said(w.panel.body).includes(w.link(post)));
    pingsNobody(w.edits.at(-1).payload);
    assert.deepStrictEqual([w.state().drafts, i.replies.length], [[], 0]);
    assert.ok(w.reports.some((r) => r.includes('Best cake?')));
    await w.click('1001', 0);
    assert.strictEqual(w.tally().total, 1);
});
test('Start while a real vote is open says so, the panel stays, and works once that vote is over', async () => {
    const w = await panelled('new', pics(3), {}, await opened());
    const drawn = JSON.stringify(w.panel.body);
    const i = await w.use('start');
    assert.ok(heard(i).includes(w.link(w.posts()[0])) && /already/.test(heard(i)), heard(i));
    assert.strictEqual(i.replies[0].flags, ONLY_YOU);
    assert.deepStrictEqual([w.posts().length, JSON.stringify(w.panel.body), Boolean(w.draft())], [1, drawn, true]);
    await w.say('close real');
    await w.use('start');
    assert.strictEqual(w.posts().length, 2);
    overWith(w, /open until/);
});
test('Start pressed several times at once, on one panel, on two, or together with a start command: one vote', async () => {
    const w = await panelled();
    await Promise.all([w.reach('start').done, w.reach('start').done, w.reach('start').done]);
    assert.deepStrictEqual([w.posts().length, w.state().open.length, w.sends], [1, 1, 1]);
    overWith(w, /open until/);
    const command = await panelled();
    await Promise.all([command.reach('start').done, command.say(START, { files: [pic()] }), command.reach('start').done]);
    assert.deepStrictEqual([command.posts().length, command.state().open.length, command.sends], [1, 1, 1]);
    const first = await panelled('new', pics(2));
    first.panel2 = (await panelled('new', pics(2), {}, first)).panel;
    const [a, b] = first.answers;
    await Promise.all([first.reach('start', { on: a, id: idOf(a) }).done, first.reach('start', { on: b, id: idOf(b) }).done]);
    assert.deepStrictEqual([first.posts().length, first.state().open.length, first.state().drafts.length], [1, 1, 1], 'two panels: the second one says that a vote is open');
    assert.ok(!isPanel(a) && isPanel(b));
});
test('the answer to Start gets lost on the way back from Discord: one vote, and the panel leads to it', async () => {
    const w = await panelled();
    w.onSend = (phase) => { if (phase === 'after') throw unavailable(); };
    await quietly(() => w.use('start'));
    w.onSend = null;
    assert.strictEqual(w.posts().length, 1);
    overWith(w, /open until/);
    await w.use('start'); await w.use('start');
    assert.deepStrictEqual([w.posts().length, w.sends], [1, 1]);
});
for (const arrived of [true, false]) {
    test(`Discord goes silent during Start and the post ${arrived ? 'did' : 'did not'} arrive: pressing on never makes a second vote`, async () => {
        const w = await panelled();
        w.onSend = (phase) => { if (phase === (arrived ? 'after' : 'before')) { w.onGet = () => { throw unavailable(); }; throw unavailable(); } };
        const first = await quietly(() => w.use('start'));
        assert.match(heard(first), FAILED);
        assert.strictEqual(w.vote().messageId, null, 'nobody knows yet');
        honest(heard(await w.use('color', { values: ['red'] })), 'too late for a change');
        honest(heard(await w.use('drop')));
        w.now += 10 * MINUTE;                                                    // long after Discord forgot the nonce
        const second = await quietly(() => w.use('start'));
        assert.match(heard(second), FAILED);
        assert.strictEqual(w.sends, 1, 'nothing is sent while that is unknown');
        assert.ok(isPanel(w.panel) && w.draft());
        w.onSend = w.onGet = null;
        await w.use('start');
        assert.deepStrictEqual([w.posts().length, w.sends, w.state().open.length, w.state().drafts], [1, arrived ? 1 : 2, 1, []]);
        overWith(w, /open until/);
    });
}
/** From an open panel to a closed vote. `harm` breaks one thing on the way; the person then does the same step again. False when nothing broke. */
async function wholeWay(harm, what) {
    const w = await panelled('new Best cake? | Apple | Berry | Cocoa | 1 day');
    harm(w);
    let broken = false;
    for (const step of [
        () => w.use('color', { values: ['blue'] }),
        () => w.use('words', words('Best pie?', 'Plum', 'Rye', 'Fig')),
        () => w.use('start'),
        () => w.click('1001', 1),
        () => w.say('close real'),
    ]) {
        const armed = Boolean(w.breakAt);
        await quietly(() => step().catch((e) => { if (!w.dead) throw e; }));
        if (!w.dead && !(armed && !w.breakAt)) continue;
        broken = true;
        w.killAt = null;
        w.now += 5 * MINUTE;
        if (w.dead) w.restart();
        await quietly(() => w.run(w.now + 5 * MINUTE));
        assert.ok(w.posts().length <= 1 && w.results().length <= 1, what);
        if (!w.state().past.length) await quietly(() => step().catch((e) => { throw new Error(`${what}: ${e.message}`); }));
    }
    if (!broken) return false;
    await quietly(() => w.run(w.now + HOUR));
    assert.deepStrictEqual([w.posts().length, w.results().length, w.state().open.length, w.state().past.length, (w.state().drafts || []).length], [1, 1, 0, 1, 0], what);
    assert.deepStrictEqual([w.state().past[0].question, w.state().past[0].color, w.state().past[0].total], ['Best pie?', 'blue', 1], what);
    await w.use('start');
    assert.ok(!isPanel(w.panel), `${what}: the panel is over`);
    assert.deepStrictEqual([w.posts().length, w.results().length], [1, 1], what);
    return true;
}
test('stopped before or after every single save on the way: after the restart the same press goes on, and there is one vote and one result', async () => {
    for (const when of ['before', 'after']) {
        let save = 1;
        while (await wholeWay((w) => { w.killAt = { save: w.saves + save, when }; }, `stopped ${when} save ${save}`)) save++;
        assert.ok(save > 7, `${save - 1} saves`);
    }
});
test('every single call to Discord fails, or its answer gets lost, or the bot stops there: still one vote and one result', async () => {
    for (const when of ['before', 'after']) for (const stop of [false, true]) {
        let call = 1, broke = 0;
        for (; call < 60; call++) if (await wholeWay((w) => { w.breakAt = { call: w.calls + call, when, stop }; }, `call ${call}, ${when}, ${stop ? 'stopped' : 'an error'}`)) broke++;
        assert.ok(broke >= (when === 'before' ? 12 : 5), `${broke} calls, ${when}`);
    }
});
test('stopped after the post went out but before that was saved: the bot finds it, and the panel leads to it from then on', async () => {
    const w = await panelled();
    w.onSend = (phase) => { if (phase === 'after') w.dead = true; };
    await quietly(() => w.use('start'));
    w.onSend = null;
    assert.ok(isPanel(w.panel), 'the panel still shows its buttons');
    w.now += 40 * MINUTE;
    await w.boot();
    assert.deepStrictEqual([w.vote().messageId, w.state().drafts], [w.posts()[0].id, []]);
    await w.use('days', { values: ['1'] });
    overWith(w, /open until/);
    assert.ok(said(w.panel.body).includes(w.link(w.posts()[0])));
    assert.deepStrictEqual([w.posts().length, w.sends], [1, 1]);
});
test('a panel in the vote channel itself is not mistaken for the vote', async () => {
    const w = await panelled('new', pics(2), { channel: 'votes' });
    w.onSend = (phase) => { if (phase === 'before') { w.dead = true; throw killed(); } };
    await quietly(() => w.use('start'));
    w.onSend = null;
    w.now += MINUTE / 2;
    await quietly(() => w.boot());
    assert.strictEqual(w.vote().messageId, null, 'the panel is not taken for its post');
    await quietly(() => w.run(T0 + 11 * MINUTE));
    assert.deepStrictEqual([w.state().open, w.sends], [[], 1], 'nothing was posted, so there is no vote');
    assert.ok(w.draft(), 'and the panel can be used again');
    await w.use('start');
    assert.strictEqual(w.posts().length, 1);
    assert.notStrictEqual(w.vote().messageId, w.panel.id);
});
test('when Discord refuses the post, nothing is open, the panel stays, and Start works later', async () => {
    const w = await panelled();
    w.onSend = () => { throw Object.assign(new Error('Missing Permissions'), { code: 50013, status: 403 }); };
    const i = await quietly(() => w.use('start'));
    assert.match(heard(i), FAILED);
    assert.strictEqual(i.replies[0].flags, ONLY_YOU);
    assert.deepStrictEqual([w.state().open, isPanel(w.panel)], [[], true]);
    w.onSend = null;
    await w.use('start');
    assert.strictEqual(w.posts().length, 1);
});
test('when the draft cannot be saved nothing has changed, on the panel, in memory or on disk, and the person is told', async () => {
    const w = await panelled('new Best cake? | Apple | Berry | Cocoa');
    const disk = w.disk, drawn = JSON.stringify(w.panel.body);
    w.saveWorks = false;
    for (const [what, more] of [['days', { values: ['1'] }], ['color', { values: ['red'] }], ['options', { values: [] }], ['words', words('Pie?', 'A', 'B', 'C')], ['words', words('Pie?', 'A')], ['drop'], ['start'], ['test']]) {
        const i = await quietly(() => w.use(what, more));
        assert.match(heard(i), FAILED, what);
        assert.strictEqual(i.replies[0].flags, ONLY_YOU);
        assert.deepStrictEqual([w.disk, JSON.stringify(w.panel.body), w.sends], [disk, drawn, 0], what);
    }
    w.saveWorks = true;
    assert.strictEqual([...nodes((await w.use('edit')).modals[0].components)].find((c) => c.custom_id === 'question').value, 'Best cake?');
    await w.use('start');
    assert.deepStrictEqual([w.vote().days, w.vote().color, w.vote().question, w.vote().other], [7, undefined, 'Best cake?', undefined]);
    const none = world();
    none.saveWorks = false;
    assert.match(await quietly(() => none.say('new', { files: pics(2) })), FAILED);
    assert.strictEqual(none.lastReply.flags, undefined, 'no panel that leads nowhere');
});
test('the post is up but that cannot be saved: still one vote, whatever is pressed next', async () => {
    const w = await panelled();
    w.onSend = (phase) => { if (phase === 'after') w.saveWorks = false; };
    await quietly(() => w.use('start'));
    assert.strictEqual(w.posts().length, 1);
    await quietly(() => w.use('start'));
    w.onSend = null; w.saveWorks = true;
    await w.use('start');
    assert.deepStrictEqual([w.posts().length, w.sends, w.vote().messageId], [1, 1, w.posts()[0].id]);
    overWith(w, /open until/);
});
test('the panel is deleted by hand: a box sent afterwards, or a Start on its way, says so, and the draft goes', async () => {
    const w = await panelled();
    await w.use('edit');
    w.answers.length = 0;
    const i = await quietly(() => w.use('words', words('Pie?', 'A', 'B', 'C')));
    assert.match(heard(i), /deleted/);
    assert.strictEqual(i.replies[0].flags, ONLY_YOU);
    assert.deepStrictEqual(w.state().drafts, []);
    const late = await panelled();
    late.answers.length = 0;
    assert.match(heard(await quietly(() => late.use('start'))), /deleted/);
    assert.deepStrictEqual([late.sends, late.state().drafts, late.state().open], [0, [], []]);
    const thrown = await panelled();
    thrown.answers.length = 0;
    await thrown.use('drop');
    assert.deepStrictEqual(thrown.state().drafts, []);
});
test('a panel lasts 24 hours: then it says so to whoever presses it, and its draft is gone from the file', async () => {
    const w = await panelled();
    w.now = T0 + DAY - 1;
    await w.use('color', { values: ['red'] });
    assert.strictEqual(w.draft().color, 'red');
    w.now = T0 + DAY;
    for (const what of ['start', 'test', 'edit']) await w.use(what);
    assert.deepStrictEqual([w.sends, w.state().open], [0, []]);
    overWith(w, /24 hours/);
    assert.match(said(w.panel.body), /!picvote new/);
    await w.desk.tick();
    assert.deepStrictEqual(w.state().drafts, []);

    const later = await panelled();
    await later.run(T0 + DAY + MINUTE, HOUR);
    assert.deepStrictEqual(later.state().drafts, [], 'the minute timer drops it');
    assert.ok(isPanel(later.panel));
    await later.boot();
    await later.use('days', { by: '1001', values: ['1'] });
    overWith(later, /24 hours/);
    const saves = later.saves;
    await later.run(later.now + HOUR);
    assert.strictEqual(later.saves, saves, 'and with nothing to drop nothing is written');
});
test('at most five drafts: a sixth pushes the oldest out, whose panel says so; the others still work', async () => {
    const w = world(), panels = [];
    for (let n = 0; n < 6; n++) { await w.say(`new Round ${n}? | A | B`, { files: pics(2) }); panels.push(w.answers.at(-1)); }
    assert.strictEqual(new Set(panels.map(idOf)).size, 6, 'opened in the same moment, and still each with its own id');
    assert.deepStrictEqual(w.state().drafts.map((d) => d.question), [1, 2, 3, 4, 5].map((n) => `Round ${n}?`));
    const press = async (m, what) => { const i = w.press(ADMIN, `pv:${idOf(m)}:${what}`, { on: m }); await i.done; return i; };
    await press(panels[0], 'start');
    overWith(w, /newest 5/, panels[0]);
    assert.strictEqual(w.sends, 0);
    await press(panels[1], 'start');
    assert.strictEqual(w.vote().question, 'Round 1?');
});
test('Throw away: one line, nothing posted, and a Start pressed before or after it cannot bring the vote back', async () => {
    const w = await panelled();
    await w.use('drop');
    overWith(w, /thrown away/i);
    assert.deepStrictEqual([w.state().drafts, w.sends], [[], 0]);
    await w.use('start');
    assert.strictEqual(w.sends, 0);

    const race = await panelled();
    let drop = null;
    race.onDownload = () => { drop ??= race.reach('drop'); };                   // while Start fetches the pictures
    await race.use('start'); await drop.done;
    assert.deepStrictEqual([race.sends, race.state().open, race.state().drafts], [0, [], []]);
    overWith(race, /thrown away/i);

    const late = await panelled();
    late.onSend = (phase) => { if (phase === 'before') drop = late.reach('drop'); };   // while the post is on its way
    await late.use('start'); await drop.done;
    assert.match(heard(drop), /on its way/);
    assert.strictEqual(late.posts().length, 1);
    overWith(late, /open until/);
});
test('Throw away while Start looks up the vote channel: nothing is posted, and nobody reads about an error', async () => {
    const w = await panelled();
    let drop = null;
    w.onFetch = () => { drop ??= w.reach('drop'); };
    const start = await w.use('start'); await drop.done;
    assert.deepStrictEqual([w.sends, w.state().open, w.state().drafts], [0, [], []]);
    assert.strictEqual(heard(start), '');
    overWith(w, /thrown away/i);
});
test('Throw away while Start fetches the pictures, and the download fails because of it: no message about an error', async () => {
    for (const what of ['start', 'test']) {
        const w = await panelled();
        let drop = null;
        w.onDownload = () => { drop ??= w.reach('drop'); throw new Error('a picture could not be downloaded (404)'); };
        const press = await w.use(what); await drop.done;
        assert.deepStrictEqual([w.sends, w.state().open, w.state().drafts, heard(press)], [0, [], [], ''], what);
        overWith(w, /thrown away/i);
    }
});
test('a panel is not the one that goes when it is too many: Start was just pressed on the five before it', async () => {
    const w = world(), panels = [], starts = [];
    for (let n = 0; n < 5; n++) { await w.say(`new Round ${n}? | A | B`, { files: pics(2) }); panels.push(w.answers.at(-1)); }
    w.onReply = () => { if (!starts.length) starts.push(...panels.map((m) => w.press(ADMIN, `pv:${idOf(m)}:start`, { on: m }))); };
    await w.say('new Round 5? | A | B', { files: pics(2) });
    assert.ok(starts.length === 5 && w.state().drafts.some((d) => d.question === 'Round 5?'));
    await Promise.all(starts.map((i) => i.done));
    assert.ok(w.state().drafts.some((d) => d.question === 'Round 5?'));
});
test('a change made while Start fetches the pictures is in the vote', async () => {
    const w = await panelled();
    let change = null;
    w.onDownload = () => { change ??= w.reach('color', { values: ['green'] }); };
    await w.use('start'); await change.done;
    assert.strictEqual(w.vote().color, 'green');
    overWith(w, /open until/);
});
test('two changes at the same moment are both kept', async () => {
    const w = await panelled();
    await Promise.all([w.reach('color', { values: ['green'] }), w.reach('days', { values: ['10'] }), w.reach('options', { values: [] })].map((i) => i.done));
    assert.deepStrictEqual([w.draft().color, w.draft().days, w.draft().other], ['green', 10, false]);
    assert.deepStrictEqual([chosen(w.panel.body, 'color'), chosen(w.panel.body, 'days'), chosen(w.panel.body, 'options')], [['green'], ['10'], []]);
});
test('Try it here: a test vote in the channel of the panel, which stays; the real one can start next to it', async () => {
    const w = await panelled('new Best cake? | Apple | Berry | Cocoa', pics(3), { channel: 'lab' });
    await w.use('color', { values: ['red'] });
    const both = [w.reach('test'), w.reach('test')];
    await Promise.all(both.map((i) => i.done));
    assert.deepStrictEqual([w.posts('lab').length, w.posts().length], [1, 0]);
    assert.ok(heard(both[0]).includes(w.link(w.posts('lab')[0])));
    assert.match(heard(both[1]), /already an open test vote/);
    assert.ok(both.every((i) => i.replies.length === 1 && i.replies[0].flags === ONLY_YOU));
    assert.match(said(w.posts('lab')[0].body), /This is a test/);
    assert.deepStrictEqual([w.vote(true).color, w.vote(true).channelId], ['red', 'lab']);
    assert.ok(isPanel(w.panel) && w.draft());
    await w.use('color', { values: ['blue'] });
    await w.use('start');
    assert.deepStrictEqual([w.vote().color, w.vote(true).color], ['blue', 'red']);
    assert.notStrictEqual(w.vote().id, w.vote(true).id);
    overWith(w, /open until/);
    await w.say('close test');
    assert.deepStrictEqual(w.state().past, []);
});
test('Try it here is refused in #general, Start is not', async () => {
    const w = await panelled('new', pics(2), { channel: 'general' });
    assert.strictEqual(heard(await w.use('test')), P.text.notTriedInGeneral());
    assert.strictEqual(w.sends, 0);
    await w.use('start');
    assert.strictEqual(w.posts().length, 1);
});
test('the preview cannot be redrawn for a moment: the change is saved, the person knows, and the next one shows both', async () => {
    const w = await panelled();
    w.onEdit = (phase) => { if (phase === 'before') throw unavailable(); };
    const i = await quietly(() => w.use('color', { values: ['red'] }));
    assert.match(heard(i), /saved/i);
    assert.strictEqual(w.draft().color, 'red');
    w.onEdit = null;
    await w.use('days', { values: ['1'] });
    assert.deepStrictEqual([chosen(w.panel.body, 'color'), chosen(w.panel.body, 'days')], [['red'], ['1']]);
});
test('the panel cannot be turned into its line for a moment: the vote is open all the same, and the next press does it', async () => {
    const w = await panelled();
    w.onEdit = (phase) => { if (phase === 'before') throw unavailable(); };
    const i = await quietly(() => w.use('start'));
    assert.deepStrictEqual([w.posts().length, i.replies.length], [1, 0], 'and nobody is told that it failed');
    assert.ok(isPanel(w.panel));
    w.onEdit = null;
    await w.use('test');
    overWith(w, /open until/);
    assert.strictEqual(w.sends, 1);
});
test('a press that Discord has given up on still counts, once', async () => {
    const w = await panelled();
    await quietly(() => w.use('color', { values: ['red'], expired: true }));
    assert.deepStrictEqual([w.draft().color, chosen(w.panel.body, 'color')], ['red', ['red']]);
    await quietly(() => w.use('start', { expired: true }));
    await w.use('start');
    assert.strictEqual(w.posts().length, 1);
    overWith(w, /open until/);
});
test('pictures that cannot be fetched from the panel: nothing is posted, the panel stays', async () => {
    const w = await panelled();
    w.onDownload = () => { throw new Error('ETIMEDOUT'); };
    assert.match(heard(await quietly(() => w.use('start'))), FAILED);
    assert.deepStrictEqual([w.sends, w.state().open, isPanel(w.panel)], [0, [], true]);
    w.onDownload = null;
    await w.use('start');
    assert.strictEqual(w.posts().length, 1);
});
test('the parts of a panel do nothing on a vote, and the buttons of a vote nothing on a panel', async () => {
    const w = await panelled('new', pics(2), {}, await opened());
    const id = w.vote().id, disk = w.disk;
    for (const [what, kind] of [['days', 'button'], ['words', 'button'], ['start', 'select'], ['edit', 'modal'], ['0', 'select'], ['other', 'select']]) await w.press(ADMIN, `pv:${w.draftId}:${what}`, { kind, values: ['1'], on: w.panel }).done;
    for (const what of ['0', 'other', 'idea']) assert.match(heard(await w.use(what)), CLOSED);
    assert.strictEqual(w.disk, disk);
    assert.ok(isPanel(w.panel));
    assert.strictEqual(w.vote().id, id);
});

test('a panel does not run out while its post is unconfirmed: it never says that a vote is open which was not posted', async () => {
    const w = await panelled();
    w.now = T0 + DAY - MINUTE;
    w.onSend = () => { w.onGet = () => { throw unavailable(); }; throw unavailable(); };
    assert.match(heard(await quietly(() => w.use('start'))), FAILED);
    assert.strictEqual(w.vote().messageId, null, 'nobody knows yet');
    for (const wait of [2 * MINUTE, HOUR]) {
        w.now += wait;
        await quietly(() => w.desk.tick());
        assert.match(heard(await quietly(() => w.use('start'))), FAILED);
        assert.ok(isPanel(w.panel) && w.draft(), said(w.panel.body));
        if (wait === HOUR) break;
        await quietly(() => w.boot());
    }
    w.onSend = w.onGet = null;
    await w.use('start');
    assert.deepStrictEqual([w.posts().length, w.sends, w.state().drafts], [1, 2, []]);
    assert.ok(said(w.panel.body).includes(w.link(w.posts()[0])), 'the link of a post that is there');
});
test('nor is it pushed out by newer panels in that time; the oldest of the others goes', async () => {
    const w = await panelled('new Mine? | A | B', pics(2));
    w.onSend = () => { w.onGet = () => { throw unavailable(); }; throw unavailable(); };
    await quietly(() => w.use('start'));
    for (let n = 1; n <= 6; n++) await w.say(`new Round ${n}? | A | B`, { files: pics(2) });
    assert.deepStrictEqual(w.state().drafts.map((d) => d.question), ['Mine?', 'Round 3?', 'Round 4?', 'Round 5?', 'Round 6?']);
    w.onSend = w.onGet = null;
    w.now += 10 * MINUTE;                                                       // only then does "not there" mean that it never comes
    await w.use('start');
    assert.deepStrictEqual([w.posts().length, w.vote().question], [1, 'Mine?']);
    overWith(w, /open until/);
});
test('Start pressed just before the 24 hours are up counts, however long the pictures or the queue take', async () => {
    const slow = await panelled();
    slow.now = T0 + DAY - 2 * SECOND;
    slow.onDownload = () => { slow.now += 5 * SECOND; };
    await slow.use('start');
    assert.strictEqual(slow.posts().length, 1);
    overWith(slow, /open until/);

    const queued = await panelled('new', pics(3), {}, await opened());
    queued.now = T0 + DAY - 2 * SECOND;
    queued.onSend = () => { queued.now = Math.max(queued.now, T0 + DAY + MINUTE); };
    await Promise.all([queued.say('close real'), queued.desk.tick(), queued.reach('start').done]);
    assert.deepStrictEqual([queued.results().length, queued.posts().length], [1, 2]);
    overWith(queued, /open until/);

    const refusal = await panelled();
    refusal.now = T0 + DAY - 2 * SECOND;
    refusal.onDownload = () => { refusal.now += 5 * SECOND; throw new Error('ETIMEDOUT'); };
    assert.match(heard(await quietly(() => refusal.use('start'))), FAILED);
    await refusal.use('start');
    overWith(refusal, /24 hours/);
    assert.strictEqual(refusal.sends, 0, 'a new press after that is too late');
});
test('Start waiting in the queue behind a sixth panel is not lost', async () => {
    const w = await panelled('new Round 0? | A | B', pics(2)), first = w.panel;
    for (let n = 1; n < 5; n++) await w.say(`new Round ${n}? | A | B`, { files: pics(2) });
    await Promise.all([w.say('new Round 5? | A | B', { files: pics(2) }), w.reach('start', { on: first }).done]);
    assert.deepStrictEqual([w.posts().length, w.vote().question], [1, 'Round 0?']);
    overWith(w, /open until/, first);
});
test('a panel that Discord refuses to show leaves no draft, and five of them do not end somebody\'s working panel', async () => {
    const w = await panelled('new Mine? | A | B', pics(2));
    for (let n = 1; n < 5; n++) await w.say(`new Round ${n}? | A | B`, { files: pics(2) });
    const before = w.state().drafts;
    w.onReply = (p) => { if ((p.files || []).length) throw refused(); };
    for (let n = 0; n < 5; n++) assert.match(await quietly(() => w.say('new', { from: '9003', files: pics(2) })), FAILED);
    assert.deepStrictEqual(w.state().drafts, before);
    w.onReply = null;
    await w.use('start');
    assert.strictEqual(w.vote().question, 'Mine?');
});
test('the answer with the panel gets lost on the way back: the panel is there, so it has to work', async () => {
    const w = world();
    w.onReplied = (p) => { if ((p.files || []).length) throw unavailable(); };
    await quietly(() => w.say('new Best cake? | Apple | Berry', { files: pics(2) }));
    const panel = w.answers.find(isPanel);
    await w.press(ADMIN, `pv:${idOf(panel)}:start`, { on: panel }).done;
    assert.strictEqual(w.posts().length, 1);
});
test('an old draft on a disk that cannot be written is tried once an hour, not every minute: each failure goes to the admin channel', async () => {
    const w = await panelled();
    w.now = T0 + DAY;
    w.saveWorks = false;
    const saves = w.saves;
    await quietly(() => w.run(w.now + 3 * HOUR - MINUTE));
    assert.strictEqual(w.saves - saves, 3);
    w.saveWorks = true;
    await w.run(w.now + HOUR);
    assert.deepStrictEqual(w.state().drafts, []);
});
test('new shows itself as the example, not start, which would post at once; it also says that the words can wait', async () => {
    for (const [typed, files] of [['', []], ['Which icon is best?', pics(3)], ['Q? | A', pics(1)], ['| A | B', pics(2)]]) {
        const answer = await world().say(`new ${typed}`, { files });
        assert.ok(answer.includes('`!picvote new New server icon? | ') && /`!picvote new` with only the pictures/.test(answer), answer);
        assert.doesNotMatch(answer, /!picvote start/, typed);
    }
    for (const mode of ['start', 'test', 'preview']) for (const [typed, files] of [['', []], ['Q? | A | B', []], ['Q? | A', pics(1)]]) {
        const answer = await world().say(`${mode} ${typed}`, { files });
        assert.ok(answer.includes(`\`!picvote ${mode} New server icon? | `), answer);
    }
    const copied = world(), files = pics(2);
    const example = /`!picvote (new [^`]+)`/.exec(await copied.say('new Which icon is best?', { files }))[1];
    await copied.say(example, { files });
    assert.deepStrictEqual([copied.sends, isPanel(copied.answers.at(-1))], [0, true], 'the example, copied, opens a panel');
});
test('the box, with Other switched off: a choice called Other is refused, not dropped, and no text says that Other is added', async () => {
    for (const files of [pics(1), pics(3)]) {
        const w = await panelled('new Best cake? | Apple | Berry | Cocoa', files);
        await w.use('options', { values: [] });
        const before = w.draft();
        for (const list of [['Yes', 'No', 'Other'], ['Yes', ' oTHER ', 'No', 'Maybe']]) {
            const i = await w.use('words', words('Q?', ...list));
            assert.match(heard(i), /Other[^]*Let people type their own idea[^]*Edit the words/);
            const { typed, ...rest } = w.draft();
            assert.deepStrictEqual([rest, typed.choices], [before, list.join('\n')]);
        }
        const many = heard(await w.use('words', words('Q?', 'A', 'B', 'C', 'D', 'E', 'F', 'G')));
        assert.match(many, /The most is 6/);
        assert.doesNotMatch(many, /Other/);
        await w.use('words', words('Q?', 'Others', 'Another', 'No other'));
        assert.deepStrictEqual(w.draft().choices, ['Others', 'Another', 'No other'], 'only the exact word');
    }
});
test('the box: its refusals fit a box with one choice per line, where nothing can be attached', async () => {
    for (const other of [true, false]) {
        const w = await panelled('new Best cake? | Apple | Berry | Cocoa');
        await w.use('options', { values: other ? ['other'] : [] });
        for (const [question, list, pattern] of [['Q?', ['A'], /question and at least 2 choices/], ['  ', ['A', 'B', 'C'], /question and at least 2 choices/], ['Q?', ['A', 'B'], /3 pictures, so there have to be 3 choices/]]) {
            const text = heard(await w.use('words', words(question, ...list)));
            assert.match(text, pattern);
            assert.doesNotMatch(text, /\||!picvote|attach/i);
            assert.strictEqual(/besides Other/.test(text), other, text);
        }
    }
});
test('the options menu says that typed ideas show while the numbers are hidden', async () => {
    const w = await panelled();
    assert.match(menuOf(w.panel.body, 'options').options[1].description, /ideas/);
});
test('a preview has no countdown, which would run from the last time it was drawn: it says how long the vote will be open', async () => {
    const w = await panelled('new Best cake? | Apple | Berry | 1 day', pics(2));
    assert.match(said(w.panel.body), /closes 1 day after it starts/);
    await w.use('days', { values: ['5'] });
    assert.match(said(w.panel.body), /closes 5 days after it starts/);
    await w.say('preview Best cake? | Apple | Berry | 3 days', { files: pics(2) });
    assert.match(said(w.lastReply), /closes 3 days after it starts/);
    for (const text of [said(w.panel.body), said(w.lastReply)]) assert.doesNotMatch(text, /<t:/);
});

// ── Past votes ──────────────────────────────────────────────────────────────

/** Closed votes, one per entry: [question, votes, start command options]. */
async function pastVotes(list, w = world()) {
    for (const [question, cast] of list) {
        await w.say(`start ${question} | Apple | Berry | Cocoa | 1 day`, { files: pics(3) });
        for (const [who, choice, idea] of cast) await (choice === 'other' ? w.idea(who, idea) : w.click(who, choice));
        w.now += HOUR;
        await w.say('close real');
        w.now += DAY;
    }
    return w;
}
const FOUR = [
    ['First?', [['1001', 1], ['1002', 1]]],
    ['Second?', [['1001', 0], ['1002', 2]]],
    ['Third?', [['1001', 'other', 'Lemon'], ['1002', 'other', 'Plum'], ['1003', 0]]],
    ['Fourth?', []],
];
test('history: for everybody, newest first, a line each with the date, the question, the outcome, the votes and a link', async () => {
    const w = world();
    assert.strictEqual(await w.say('history', { from: '1001' }), P.text.noneYet());
    assert.strictEqual(await w.say('history 1', { from: '1001' }), P.text.noneYet());
    await pastVotes(FOUR, w);
    await w.boot();
    const disk = w.disk;
    const list = (await w.say('history', { from: '1001', channel: 'general' })).split('\n').filter((l) => /^\*\*\d+\.\*\*/.test(l));
    assert.strictEqual(w.disk, disk);
    assert.deepStrictEqual(list.map((l) => /“?(First|Second|Third|Fourth)\?/.exec(l)[1]), ['Fourth', 'Third', 'Second', 'First']);
    assert.match(list[0], /nobody voted · 0 votes/);
    assert.match(list[1], /other ideas · 3 votes/);
    assert.match(list[2], /a tie: Apple and Cocoa · 2 votes/);
    assert.match(list[3], /🏆 Berry · 2 votes/);
    w.state().past.reverse().forEach((p, i) => assert.ok(list[i].includes(p.url) && list[i].includes(`<t:${Math.floor(p.closedAt / 1000)}:d>`), list[i]));
});
test('history shows the ten newest, says when there are more, and fits an embed with the longest words', () => {
    const many = Array.from({ length: 57 }, (_, n) => {
        const v = votes(vote({ question: `${n} ${WORST_QUESTION}`.slice(0, 200), choices: WORST_CHOICES, images: SIX }), n % 2 ? [['1', 0]] : [0, 1, 2, 3, 4, 5].map((c) => [String(c), c]));
        return { ...P.summary(v, T0 + n * DAY), url: 'https://discord.com/channels/1000000000000000001/1000000000000000002/1000000000000000003' };
    });
    const { title, description } = P.historyList(many).embeds[0];
    assert.ok(title.length <= 256 && description.length <= 4096, `${description.length} characters`);
    const shown = description.split('\n').filter((l) => /^\*\*\d+\.\*\*/.test(l));
    assert.strictEqual(shown.length, 10);
    assert.ok(shown[0].includes('56 Q') && shown[9].includes('47 Q'));
    assert.match(description, /newest 10 of 57/);
    assert.doesNotMatch(P.historyList(many.slice(0, 10)).embeds[0].description, /newest 10/);
});
test('history <number>: that result again, with bars, ideas, its button and its picture fetched fresh from the stored message', async () => {
    const w = await pastVotes(FOUR);
    const results = w.results();
    w.downloads.length = 0;
    const third = await w.say('history 3', { from: '1001', channel: 'general' });
    fits(w.lastReply); 
    assert.match(third, /A tie: Apple and Cocoa/);
    assert.ok(third.includes('🟪'.repeat(4)));
    assert.strictEqual(linkOf(body(w.lastReply)), w.state().past[1].url);
    const url = (n) => `https://cdn.invalid/attachments/${results[1].id}/${n}?ex=fresh`;
    assert.deepStrictEqual(w.downloads.map((d) => d.url), [url('1.png'), url('3.png')]);
    assert.deepStrictEqual(w.answers.at(-1).files.map((f) => [f.name, String(f.bytes)]), [['1.png', `bytes behind ${url('1.png')}`], ['3.png', `bytes behind ${url('3.png')}`]]);
    assert.match(await w.say('history 2', { from: '1001' }), /Lemon[^]*Plum|Plum[^]*Lemon/);
    assert.match(await w.say('history 4'), /🏆 Berry wins/);
    const disk = w.disk;
    for (const wrong of ['0', '5', '999', '-1', '1.5', 'last', '3 4', '__proto__', '1e1', '9999999']) assert.strictEqual(await w.say(`history ${wrong}`), P.text.noSuchPast(4), wrong);
    assert.strictEqual(w.disk, disk);
    assert.strictEqual(w.results().length, 4, 'nothing is posted in the vote channel');
});
for (const [what, breakIt] of [
    ['the result was deleted', (w) => { w.messages.length = 0; }],
    ['its channel was deleted', (w) => { w.exists.delete('votes'); }],
    ['the picture cannot be downloaded', (w) => { w.onDownload = () => { throw new Error('404'); }; }],
    ['the bot may not attach anything there', (w) => { w.onReply = (p) => { if ((p.files || []).length) throw Object.assign(new Error('Missing Permissions'), { code: 50013, status: 403 }); }; }],
]) {
    test(`history <number> when ${what}: the words are enough`, async () => {
        const w = await pastVotes(FOUR);
        breakIt(w);
        const text = await w.say('history 4');
        assert.match(text, /🏆 Berry wins/);
        assert.deepStrictEqual(namesIn(body(w.lastReply)), []);
        assert.doesNotMatch(text, FAILED);
    });
}
test('history does not wait for a closing, and a closing does not wait for it', async () => {
    const w = await pastVotes(FOUR);
    await w.say(START, { files: [pic()] });
    let during = null;
    w.onSend = (phase) => { if (phase === 'before') during ??= w.desk.command({ channel: { id: 'admin' }, attachments: new Collection(), reply: async (p) => { during.text = said(p); return { id: '1' }; } }, 'history'); };
    await w.say('close real');
    await during;
    assert.ok(during.text.includes('Fourth?') && !during.text.includes('Best cake?'));
});
test('an idea taken off while history fetches the pictures is not in the answer', async () => {
    const w = await pastVotes([['First?', [['1001', 1], ['1002', 1], ['1003', 'other', 'Rude thing']]]]);
    let hide = null;
    w.onDownload = () => (hide ??= w.desk.command({ author: { id: MOD }, channel: { id: 'admin' }, attachments: new Collection(), reply: async () => ({ id: '1' }) }, 'hide 1003'));
    const text = await w.say('history 1');
    assert.ok(hide);
    assert.match(text, /Berry wins/);
    assert.doesNotMatch(text, /Rude/);
});
test('hide with nothing on an open vote takes the ideas off every past result that has one, and names those votes', async () => {
    const w = await pastVotes([
        ['First?', [['1001', 'other', 'Rude one'], ['1002', 'other', 'Lemon']]],
        ['Second?', [['1002', 'other', 'Plum']]],
        ['Third?', [['1001', 'other', 'Rude three'], ['1003', 0]]],
    ]);
    const [first, second, third] = w.results(), untouched = said(second.body), edits = w.edits.length;
    const answer = await w.say('hide <@1001>', { from: MOD, mentions: ['1001'] });
    assert.ok(answer.includes('First?') && answer.includes('Third?') && !answer.includes('Second?'), answer);
    assert.deepStrictEqual(w.edits.slice(edits).map((e) => e.id), [third.id, first.id], 'the newest first');
    assert.doesNotMatch(said(first.body) + said(third.body) + w.disk, /Rude/);
    assert.match(said(first.body), /Lemon/);
    assert.strictEqual(said(second.body), untouched);
    assert.deepStrictEqual(w.state().past.map((p) => [p.total, p.ideas.length]), [[2, 1], [1, 1], [2, 0]], 'the votes still count');
    for (const n of [1, 2, 3]) assert.doesNotMatch(await w.say(`history ${n}`), /Rude/);
    assert.strictEqual(await w.say('hide 1001', { from: MOD }), P.text.nothingToHide('1001'));
});
test('hide on the open vote takes the ideas off older results in the same go, and names those votes', async () => {
    const w = await pastVotes([['First?', [['1001', 'other', 'Rude one'], ['1002', 'other', 'Lemon']]], ['Second?', [['1002', 0]]]]);
    await w.say(START, { files: [pic()] });
    await w.idea('1001', 'Rude now');
    const answer = await w.say('hide 1001', { from: MOD });
    assert.ok(answer.includes(P.text.hidden('1001', w.vote())) && answer.includes('First?') && !answer.includes('Second?'), answer);
    await w.advance(MINUTE);
    assert.deepStrictEqual([w.tally().ideas, w.state().past[0].ideas], [[], [{ userId: '1002', text: 'Lemon' }]]);
    assert.doesNotMatch(said(w.posts().at(-1).body) + said(w.results()[0].body) + await w.say('history 2'), /Rude/);
    assert.strictEqual(await w.say('hide 1001', { from: MOD }), P.text.nothingToHide('1001'), 'one command was enough');
    await w.idea('1004', 'Fine');
    assert.strictEqual(await w.say('hide 1004', { from: MOD }), P.text.hidden('1004', w.vote()), 'nothing older: no extra line');
});
test('hide on the open vote when an older result cannot be changed: the open one is done, the other is named', async () => {
    const w = await pastVotes([['First?', [['1001', 'other', 'Rude one']]]]);
    await w.say(START, { files: [pic()] });
    await w.idea('1001', 'Rude now');
    const result = w.results()[0].id;
    w.onEdit = (phase, mid) => { if (phase === 'before' && mid === result) throw unavailable(); };
    const answer = await quietly(() => w.say('hide 1001', { from: MOD }));
    assert.ok(answer.startsWith(P.text.hidden('1001', w.vote())) && /❌[^]*First\?/.test(answer), answer);
    assert.deepStrictEqual([w.tally().ideas.length, w.state().past[0].ideas.length], [0, 1]);
    w.onEdit = null;
    await w.say('hide 1001', { from: MOD });
    assert.strictEqual(w.state().past[0].ideas.length, 0);
});
test('hide when one of the results cannot be changed: the others are done, that one is named, and the same command finishes it', async () => {
    const w = await pastVotes([['First?', [['1001', 'other', 'Rude one']]], ['Second?', [['1001', 'other', 'Rude two']]], ['Third?', [['1001', 'other', 'Rude three']]]]);
    const second = w.results()[1].id;
    w.onEdit = (phase, mid) => { if (phase === 'before' && mid === second) throw unavailable(); };
    const answer = await quietly(() => w.say('hide 1001', { from: MOD }));
    const good = answer.split('\n').find((l) => l.startsWith('✅')), bad = answer.split('\n').find((l) => l.startsWith('❌'));
    assert.ok(good.includes('Third?') && good.includes('First?') && !good.includes('Second?') && bad.includes('Second?') && AGAIN.test(bad), answer);
    assert.deepStrictEqual(w.state().past.map((p) => p.ideas.length), [0, 1, 0]);
    w.onEdit = null;
    assert.match(await w.say('hide 1001', { from: MOD }), /Second\?/);
    assert.deepStrictEqual(w.state().past.map((p) => p.ideas.length), [0, 0, 0]);
});
test('hide with 200 long questions still fits into one answer, also after the line about the open vote', () => {
    const who = '900000000000000000', channels = ['1000000000000000001', '1000000000000000002'];
    const all200 = Array.from({ length: 200 }, (_, n) => ({ question: `${n} ${WORST_QUESTION}`.slice(0, 200), closedAt: T0 + n * DAY }));
    const firstLine = P.text.hiddenAway(who, vote({ question: WORST_QUESTION }));
    for (const [done, failed] of [[all200, []], [[], all200], [all200.slice(0, 100), all200.slice(100)], [all200.slice(0, 1), all200.slice(1, 2)]]) {
        const { length } = `${firstLine}\n${P.text.hiddenLater(who, done, failed, channels)}`;
        assert.ok(length <= 2000, `${length} characters`);
    }
    assert.ok(`${firstLine}\n${P.text.hidesMore(all200)}`.length <= 2000);
    assert.match(P.text.hiddenLater('1', all200, []), /and 194 more/);
});
test('a result from 3.46.0 is an embed without pictures on record: history shows its words, and hide can still change it', async () => {
    const w = world();
    const entry = { ...P.summary(votes(vote({ id: 'oldest' }), [['1001', 'other', 'Rude'], ['1002', 1], ['1003', 1]]), T0), url: 'https://discord.com/channels/g/votes/1', channelId: 'votes', resultId: '1451000000000000000' };
    w.disk = JSON.stringify({ open: [], past: [entry] });
    w.messages.push({ id: entry.resultId, channelId: 'votes', at: T0, authorId: 'elder', payload: {}, body: { embeds: [{ title: '🖼️ Picture vote result', description: 'Rude' }] }, files: [{ name: '1.png', bytes: '' }] });
    w.restart();
    assert.match(await w.say('history'), /🏆 Berry · 3 votes/);
    assert.match(await w.say('history 1'), /🏆 Berry wins[^]*Rude/);
    assert.match(await w.say('hide 1001', { from: MOD }), /✅/);
    assert.deepStrictEqual(w.state().past[0].ideas, []);
    assert.deepStrictEqual(w.messages[0].body.embeds, []);
    assert.doesNotMatch(said(w.messages[0].body), /Rude/);
});
test('nothing that is kept, shown in the list or shown again says who voted for which picture', async () => {
    const w = await panelled('new Best cake? | Apple | Berry | Cocoa');
    await w.use('options', { values: ['other', 'hide'] });
    await w.use('start');
    await w.click('777001', 0); await w.click('777002', 1); await w.idea('777003', 'Lemon'); await w.idea('777004', 'Plum'); await w.click('777004', 2);
    await w.say('close real');
    const shown = [w.disk, await w.say('history'), await w.say('history 1'), JSON.stringify(body(w.lastReply))].join('\n');
    for (const voter of ['777001', '777002', '777004', 'Plum']) assert.ok(!shown.includes(voter), voter);
    assert.ok(shown.includes('777003'));
});

test('history while a vote is open and none has closed yet points at the open one', async () => {
    const w = await opened();
    const answer = await w.say('history', { from: '1001' });
    assert.match(answer, /no past picture vote yet[^]*`!picvote` shows the open one/i);
    assert.strictEqual(await w.say('history 1', { from: '1001' }), answer);
    const trial = world();
    await trial.say('test Trial? | A | B', { channel: 'lab', files: [pic()] });
    assert.strictEqual(await trial.say('history'), P.text.noneYet(), 'a test vote is nothing to point at');
});
test('history <number> asked for many times at once downloads the pictures of one answer at a time; the others get the words', async () => {
    const w = await pastVotes([['Tie?', [['1001', 0], ['1002', 1], ['1003', 2]]]]);
    let running = 0, most = 0;
    w.downloads.length = 0;
    w.onDownload = async () => { most = Math.max(most, ++running); await settle(); running--; };
    const before = w.replies.length;
    await Promise.all(Array.from({ length: 20 }, () => w.say('history 1', { from: '1001' })));
    const answers = w.replies.slice(before);
    assert.deepStrictEqual([answers.length, most, w.downloads.length], [20, 3, 3]);
    assert.ok(answers.every((a) => /A tie: Apple and Berry and Cocoa/.test(said(a))));
    assert.strictEqual(answers.filter((a) => (a.files || []).length).length, 1);
    await w.say('history 1');
    assert.strictEqual(w.lastReply.files.length, 3, 'and the next one has its pictures again');
    w.onDownload = () => { throw new Error('404'); };
    await w.say('history 1');
    w.onDownload = null;
    w.onReply = (p) => { if ((p.files || []).length) throw unavailable(); };
    assert.match(await quietly(() => w.say('history 1')), FAILED, 'the pictures may have arrived, so the result is not sent a second time');
    w.onReply = null;
    await w.say('history 1');
    assert.strictEqual(w.lastReply.files.length, 3, 'also after ones that failed');
});
test('hide when the bot may no longer look into the channel: the idea leaves everything the bot shows, and the answer says what is left to do', async () => {
    const w = await pastVotes([['First?', [['1001', 'other', 'Rude one'], ['1002', 0]]], ['Second?', [['1001', 'other', 'Rude two']]]]);
    w.onFetch = (id) => { if (id === 'votes') throw noAccess(); };
    const answer = await quietly(() => w.say('hide 1001', { from: MOD }));
    assert.ok(answer.includes('First?') && answer.includes('Second?'), answer);
    assert.match(answer, /<#votes>[^]*by hand/, 'the posts themselves still show it');
    assert.doesNotMatch(w.disk, /Rude/);
    for (const look of ['history 1', 'history 2', 'history', '']) assert.doesNotMatch(await w.say(look, { from: '1001' }), /Rude/, look);
});
test('hide says that copies which somebody called up stay, because the bot does not know where they are', async () => {
    const w = await pastVotes([['First?', [['1001', 'other', 'Rude one']]]]);
    await w.say('history 1', { from: '1002', channel: 'general' });
    const copy = w.answers.at(-1);
    assert.match(await w.say('hide 1001', { from: MOD }), /`!picvote history`[^]*by hand/);
    assert.match(said(copy.body), /Rude one/);
    assert.doesNotMatch(P.text.hiddenLater('1', [], [w.state().past[0]]), /by hand/, 'not when nothing was taken off');
});
test('hide tells two votes with the same question apart by their dates', async () => {
    const w = await pastVotes([['Same?', [['1001', 'other', 'Rude one']]], ['Same?', [['1001', 'other', 'Rude two']]]]);
    const answer = await w.say('hide 1001', { from: MOD });
    for (const p of w.state().past) assert.ok(answer.includes(`“Same?” (<t:${Math.floor(p.closedAt / 1000)}:d>)`), answer);
});
test('hide on a test vote leaves the real vote and the past alone, and names what is left; the same command again takes all of that', async () => {
    const w = await pastVotes([['First?', [['1001', 'other', 'Rude one']]], ['Second?', [['1002', 'other', 'Fine']]]]);
    await w.say(START, { files: [pic()] });
    await w.idea('1001', 'Rude now');
    await w.say('test Trial? | A | B', { channel: 'lab', files: [pic()] });
    await w.idea('1001', 'Rude trial', { isTest: true });
    const answer = await w.say('hide 1001', { from: MOD, channel: 'lab' });
    assert.match(answer, /off the test vote/);
    assert.ok(answer.includes('Best cake?') && answer.includes('First?') && !answer.includes('Second?') && AGAIN.test(answer), answer);
    assert.deepStrictEqual([w.tally(true).ideas.length, w.tally().ideas.length, w.state().past[0].ideas.length], [0, 1, 1]);
    const second = await w.say('hide 1001', { from: MOD, channel: 'lab' });
    assert.ok(second.startsWith(P.text.hidden('1001', w.vote())) && second.includes('First?'), second);
    assert.doesNotMatch(w.disk, /"text":"Rude (one|now)","userId"|"userId":"1001"/);
    assert.deepStrictEqual([w.tally().ideas, w.state().past[0].ideas], [[], []]);
    assert.strictEqual(await w.say('hide 1001', { from: MOD, channel: 'lab' }), P.text.nothingToHide('1001'));
});

// ── Private messages ────────────────────────────────────────────────────────

const VOTE_URL = 'https://discord.com/channels/g/votes/1', RESULT_URL = 'https://discord.com/channels/g/votes/2';
const letterText = (payload) => said(payload);
/** A closed vote on its way to its voters. */
const mailing = (v, over = {}) => P.createMailing(v, { url: RESULT_URL, channelId: 'votes', resultId: '2', pictures: P.winnerPictures(v), quiet: [], now: v.closesAt, ...over });
const switchOf = (m) => buttons(m.body)[1];

test('the message about a vote: what they picked, until when, that the result comes, a link, a switch; no numbers and no pings', () => {
    const v = votes(vote({ color: 'gold' }), [['1', 1], ['2', 'other', '**Lemon** [x](https://a.b) <@9>'], ['3', 'other', 'Rude'], ['4', 1]]);
    const shown = { ...v, ballots: { ...v.ballots, 3: { ...v.ballots[3], hidden: true } } };
    const picture = P.voteLetter(shown, '1', { url: VOTE_URL, off: false }), b = body(picture);
    assert.deepStrictEqual([b.embeds.length, b.embeds[0].title, b.embeds[0].color], [1, '🖼️ Best cake?', ACCENTS.gold]);
    assert.strictEqual(b.embeds[0].description, `You voted for **Berry**.\nYou can change it until <t:${(T0 + 7 * DAY) / 1000}:f>, unless the vote ends early. The result comes here once there is one.\n💜 Thanks for voting!`);
    assert.deepStrictEqual(buttons(b).map((x) => [x.style, x.label, x.url || x.custom_id]), [[5, 'See the vote', VOTE_URL], [2, 'No more vote messages', 'pv:dm:off']]);
    pingsNobody(picture);
    assert.doesNotMatch(letterText(picture), /votes?\b.*\d%|\d+ votes|🟨|test/i);
    const typed = letterText(P.voteLetter(shown, '2', { url: VOTE_URL, off: false }));
    assert.ok(typed.includes('You voted for your own idea: “\\*\\*Lemon\\*\\* \\[x\\]\\(https\\://a.b\\) \\<\\@9\\>”'), typed);
    const hidden = letterText(P.voteLetter(shown, '3', { url: VOTE_URL, off: false }));
    assert.ok(!hidden.includes('Rude') && hidden.includes('An official took your idea off'), hidden);
});
test('the message about a vote, switched off: it says that the result does not come, and the switch turns it back on', () => {
    const b = body(P.voteLetter(votes(vote(), [['1', 0]]), '1', { url: VOTE_URL, off: true }));
    assert.match(said(b), /You voted for \*\*Apple\*\*[^]*switched off, so the result does not come here/);
    assert.doesNotMatch(said(b), /comes here once/);
    assert.deepStrictEqual(buttons(b).slice(1).map((x) => [x.label, x.custom_id]), [['Turn them back on', 'pv:dm:on']]);
});
test('the message with the result: who won, the numbers as on the public result, a link, the switch; a tie and other ideas are said like there', () => {
    for (const [list, title, more] of [
        [[['1', 1], ['2', 1], ['3', 0], ['4', 'other', 'Lemon']], '🏆 Berry wins', ''],
        [[['1', 1], ['2', 0]], '🤝 A tie: Apple and Berry', ''],
        [[['1', 'other', 'Lemon'], ['2', 'other', 'Plum'], ['3', 0]], '✍️ Other ideas got the most votes', '\nOf the choices, **Apple** came first with 1 vote.'],
    ]) {
        const v = votes(vote({ color: 'red' }), list), payload = P.resultLetter(mailing(v), { picture: '1.png' }), b = body(payload), [e] = b.embeds;
        assert.deepStrictEqual([e.title, e.color, e.image.url], [title, ACCENTS.red, 'attachment://1.png']);
        assert.ok(e.description.startsWith(`**Best cake?**${more}\n${list.length} votes · closed <t:`), e.description);
        const open = said(P.resultPayload(v, VOTE_URL, [])), numbers = e.description.split('\n\n')[1];
        assert.ok(open.includes(title) && open.includes(numbers) && numbers.split('\n').length === 8, numbers);
        assert.doesNotMatch(said(b), /Lemon|Plum|<@/, 'typed ideas are only on the public result, where they can be taken off');
        assert.deepStrictEqual(buttons(b).map((x) => x.url || x.custom_id), [RESULT_URL, 'pv:dm:off']);
        pingsNobody(payload);
    }
});
/** How a private message with a result can end. */
const THANKED = [
    '💜 Thank you for voting! People who join in, like you, are what makes this server so much fun.',
    '💜 Thanks for being part of this community! Every vote helps make it a better place.',
    '💜 Thank you for taking part! This server is only as good as the people in it, and we\'re glad you\'re one of them.',
    '💜 Thanks for having your say! Deciding things together is what makes this community fun.',
];
test('every private message ends with a thank-you: under the result one of four, the same for everybody, and it depends on the vote', () => {
    const at = (id, over = {}) => P.resultLetter(mailing(votes(vote({ id, ...over }), [['1', 1]])), { picture: '1.png' }).embeds[0];
    const start = T('2027-01-01T18:00:00Z'), found = Array.from({ length: 40 }, (_, i) => at((start + i * 7 * DAY + i * 12345).toString(36)).description.split('\n\n').at(-1));
    assert.deepStrictEqual([...new Set(found)].sort(), [...THANKED].sort());
    for (const line of THANKED) assert.ok(found.filter((x) => x === line).length >= 4, `rare: ${line}`);
    for (const over of [{}, { test: true }, { other: false }, { color: 'red' }]) {
        const e = at('mjv0a1b2', over);
        assert.match(e.description, /%\n[🟪🟥⬛]+\n\n💜 [^\n]+$/u, 'after the numbers, with an empty line above it');
        assert.deepStrictEqual([e.description, e.image.url], [at('mjv0a1b2', over).description, 'attachment://1.png']);
    }
    for (const test of [false, true]) for (const off of [false, true]) {
        const lines = P.voteLetter({ ...votes(vote({ test }), [['1', 'other', 'Plum']]), reworded: [CHOICES] }, '1', { url: VOTE_URL, off }).embeds[0].description.split('\n');
        assert.deepStrictEqual([lines.length, lines.at(-1), /^🧪 This is a test/.test(lines.at(-2))], [test ? 5 : 4, '💜 Thanks for voting!', test]);
    }
});
test('the thank-you stays through a changed vote, other words and the switch, and everybody reads the same one under a result', async () => {
    const w = await opened({}, START, pics(3));
    for (const [id, choice] of [['1001', 0], ['1002', 0], ['1003', 1]]) await w.click(id, choice);
    await w.advance(20 * SECOND);
    const thanked = (m, line = '💜 Thanks for voting!') => assert.ok(m.body.embeds[0].description.endsWith(`\n${line}`), m.body.embeds[0].description);
    await w.click('1003', 2); await (await editing(w)).words('Best pie?'); await w.run(w.now + 5 * MINUTE);
    for (const m of w.letters(null, 'vote')) thanked(m);
    const [mine] = w.letters('1001', 'vote');
    await w.flip(mine).done; thanked(mine);
    await w.flip(mine).done; thanked(mine);
    await w.say('close real'); await w.run(w.now + 5 * MINUTE);
    await w.flip(mine).done; thanked(mine);
    const results = w.letters(null, 'result'), [line, ...others] = new Set(results.map((m) => m.body.embeds[0].description.split('\n\n').at(-1)));
    assert.deepStrictEqual([results.length, others, THANKED.includes(line)], [3, [], true], line);
    await w.flip(results[0]).done; thanked(results[0], line);
});
test('private messages of a test vote say that it is a test, others do not', () => {
    for (const test of [true, false]) {
        const v = votes(vote({ test }), [['1', 1]]);
        for (const payload of [P.voteLetter(v, '1', { url: VOTE_URL, off: false }), P.resultLetter(mailing(v), { picture: null })]) {
            assert.strictEqual(said(payload).includes('🧪 This is a test. The votes do not count for anything. The switch below does, for real votes too.'), test);
        }
        assert.ok(!said(P.render(v, { state: 'open' })).includes('switch below'), 'the post in the channel has no switch');
    }
});
test('the switch pressed on a test vote is the real one: it goes for the real vote too, and can be turned back on there', async () => {
    const w = await opened();
    await w.click('1001', 0);
    await w.say('test Trial? | A | B', { channel: 'lab', files: [pic()] });
    await w.click('1001', 1, { isTest: true }); await w.advance(10 * SECOND);
    const [trial] = w.letters('1001', 'vote').filter((m) => /Trial/.test(said(m.body))), [real] = w.letters('1001', 'vote').filter((m) => m !== trial);
    await w.flip(trial).done; await w.advance(10 * SECOND);
    assert.match(said(real.body), /switched off, so the result does not come here/, 'nobody finds that out only when the result is missing');
    await w.flip(trial).done; await w.run(w.now + 5 * MINUTE);
    await w.say('close', { channel: 'lab' }); await w.say('close real'); await w.run(w.now + MINUTE);
    assert.strictEqual(w.letters('1001', 'result').length, 2);
});
test('the longest words fit into both private messages, also a tie of everything', () => {
    let v = vote({ question: 'Q'.repeat(200), choices: WORST_CHOICES, images: SIX, test: true });
    v.reworded = [WORST_CHOICES];
    v = votes(v, [...WORST_CHOICES.map((_, i) => [`${100000000000000000 + i}`, i]), ['200000000000000000', 'other', '*'.repeat(200)]]);
    const everyEnding = ['a', 'b', 'c', 'd'].map((id) => P.resultLetter(mailing({ ...v, id }), { picture: '1.png' }));
    assert.strictEqual(new Set(everyEnding.map((p) => p.embeds[0].description.split('\n').at(-1))).size, 4);
    for (const payload of [...Object.keys(v.ballots).map((id) => P.voteLetter(v, id, { url: VOTE_URL, off: true })), ...everyEnding]) {
        const [e] = body(payload).embeds;
        assert.ok(e.title.length <= 256 && e.description.length <= 4096, `${e.title.length} and ${e.description.length}`);
    }
});
test('the list for the result: ids only, without who switched messages off or takes none; nothing when messages are off for the vote or nobody voted', () => {
    let v = votes(vote({ images: EACH }), [['1', 1], ['2', 'other', 'Lemon'], ['3', 1], ['4', 0]]);
    v = P.setLetter(P.setLetter(v, '3', { over: true, refused: true }), '4', { over: true });
    const m = mailing(frozen(v), { quiet: ['1', '77'] });
    assert.deepStrictEqual([m.left, m.voters, m.refused, m.sent, m.failed, m.picture], [['2', '4'], 4, 2, 0, 0, '2.png']);
    assert.doesNotMatch(JSON.stringify(m), /ballot|letters|choice|Lemon|ideas/);
    assert.strictEqual(mailing(votes(vote({ dms: false }), [['1', 1]])), null);
    assert.strictEqual(mailing(vote()), null);
    assert.ok(!('picture' in mailing(votes(vote({ images: EACH }), [['1', 1], ['2', 0]]))), 'one picture of a tie would look like the winner');
    assert.deepStrictEqual([P.mailingIsOver(m, m.at + DAY - 1), P.mailingIsOver(m, m.at + DAY), P.mailingIsOver({ ...m, left: [] }, m.at)], [false, true, true]);
    const next = P.checkOff(frozen(m), '2', 'sent');
    assert.deepStrictEqual([next.left, next.sent, m.left.length], [['4'], 1, 2]);
});
test('the line for the officials has numbers and no names', () => {
    const line = (x) => P.text.delivered({ sent: 11, voters: 14, refused: 3, failed: 0, left: [], ...x });
    assert.strictEqual(line(), 'result sent to 11 of 14 voters. 3 take no messages.');
    assert.strictEqual(line({ sent: 14, refused: 0 }), 'result sent to 14 of 14 voters.');
    assert.strictEqual(line({ sent: 11, refused: 1, failed: 1, left: ['5'] }), 'result sent to 11 of 14 voters. 1 takes no messages. 2 could not be reached.');
    assert.strictEqual(line({ sent: 1, voters: 1, refused: 0 }), 'result sent to 1 of 1 voter.');
});
test('the post says that private messages come, unless they are switched off for that vote or it is closed', () => {
    for (const more of [{}, { test: true }, { hideNumbers: true }, { other: false }]) {
        assert.ok(said(P.render(vote(more), { state: 'open' })).endsWith(NOTE), JSON.stringify(more));
        assert.ok(!said(P.render(vote({ ...more, dms: false }), { state: 'open' })).includes('XY Elder'));
        assert.ok(!said(P.render(vote(more), { state: 'closed' })).includes('XY Elder'));
    }
});

test('the first vote: saved with the click, answered at once, and then one private message', async () => {
    const w = await opened();
    const i = w.press('1001', `pv:${w.vote().id}:1`);
    assert.deepStrictEqual(w.vote().letters, { 1001: { n: 0, at: w.now } }, 'on disk before the handler first waits, so a restart cannot lose it');
    await i.done; await settle();
    assert.strictEqual(heard(i), P.text.voted('Berry', false), 'the answer in the channel is what it always was');
    assert.strictEqual(w.privateCalls.length, 0, 'and does not wait for the private message');
    await w.advance(10 * SECOND);
    assert.strictEqual(w.private.length, 1);
    const [m] = w.letters('1001', 'vote');
    assert.match(said(m.body), /Best cake\?[^]*You voted for \*\*Berry\*\*/);
    assert.strictEqual(linkOf(m.body), w.link(w.posts()[0]));
    assert.deepStrictEqual(w.vote().letters, { 1001: { n: 1, channelId: 'dm-1001', messageId: m.id } });
    await w.run(w.now + DAY, HOUR);
    await w.boot(); await w.advance(MINUTE);
    assert.deepStrictEqual([w.private.length, w.privateEdits.length], [1, 0], 'nothing more without a click, also after a restart');
});
test('a changed vote changes that same message, also after a restart; an idea is shown as text', async () => {
    const w = await opened();
    await w.click('1001', 1);
    await w.advance(10 * SECOND);
    await w.click('1001', 0);
    await w.advance(10 * SECOND);
    assert.match(said(w.letters('1001')[0].body), /You voted for \*\*Apple\*\*/);
    await w.boot();
    await w.idea('1001', 'Lemon *drizzle*');
    await w.advance(10 * SECOND);
    assert.match(said(w.letters('1001')[0].body), /your own idea: “Lemon \\\*drizzle\\\*”/);
    assert.deepStrictEqual([w.private.length, w.privateEdits.length], [1, 2]);
});
test('two clicks in the same second: one message, and it has the second one', async () => {
    const w = await opened(), id = w.vote().id;
    const both = [w.press('1001', `pv:${id}:0`), w.press('1001', `pv:${id}:2`)];
    await Promise.all(both.map((i) => i.done));
    await w.advance(MINUTE);
    assert.deepStrictEqual([w.private.length, w.privateEdits.length], [1, 0]);
    assert.match(said(w.private[0].body), /\*\*Cocoa\*\*/);
});
test('a click while the first message is still on its way: one message, changed right after', async () => {
    const w = await opened();
    let arrive;
    w.onPrivate = (what, _, when) => (what === 'send' && when === 'after' ? new Promise((done) => { arrive = done; }) : null);
    await w.click('1001', 0);
    await w.advance(3 * SECOND);
    assert.strictEqual(w.private.length, 1, 'sent, but the answer is not back yet');
    await w.click('1001', 1);
    await w.idea('1001', 'Plum');
    await w.advance(10 * SECOND);
    assert.strictEqual(w.privateCalls.filter((c) => c.what === 'send').length, 1, 'no second message meanwhile');
    w.onPrivate = null;
    arrive(); await settle();
    await w.advance(10 * SECOND);
    assert.deepStrictEqual([w.private.length, w.privateEdits.length], [1, 1]);
    assert.match(said(w.private[0].body), /Plum/);
});
test('they deleted the message: no second one when they change their vote, but the result still comes', async () => {
    const w = await opened();
    await w.click('1001', 0);
    await w.advance(10 * SECOND);
    w.private.length = 0;
    await w.click('1001', 1);
    await w.advance(MINUTE);
    await w.click('1001', 2);
    await w.run(w.now + HOUR);
    assert.deepStrictEqual([w.private.length, w.privateCalls.filter((c) => c.what === 'edit').length], [0, 1]);
    await w.say('close real');
    await w.run(w.now + MINUTE);
    assert.deepStrictEqual([w.letters('1001', 'result').length, w.private.length], [1, 1]);
});
test('stopped between the click and the message: it goes out after the restart, once', async () => {
    const w = await opened();
    await w.click('1001', 0);
    w.now += 20 * MINUTE;
    await w.boot(); await w.advance(10 * SECOND);
    assert.strictEqual(w.letters('1001', 'vote').length, 1);
    await w.boot(); await w.advance(HOUR);
    assert.strictEqual(w.private.length, 1);
});
for (const [what, harm] of [['stopped after a message went out, before that was saved', (w) => { w.dead = true; }], ['the answer to a message gets lost', () => { throw unavailable(); }]]) {
    test(`${what}: it is found again, not sent twice, however late`, async () => {
        const w = await opened();
        w.onPrivate = (kind, _, when) => { if (kind === 'send' && when === 'after') { w.onPrivate = null; harm(w); } };
        await w.click('1001', 0);
        await quietly(() => w.advance(10 * SECOND));
        assert.strictEqual(w.private.length, 1);
        assert.strictEqual(w.state().open[0].letters['1001'].n, 0, 'nobody knows it yet');
        w.now += 30 * MINUTE;                                                    // long after Discord forgot the nonce
        if (w.dead) await quietly(() => w.boot());
        await quietly(() => w.run(w.now + 5 * MINUTE));
        assert.strictEqual(w.private.length, 1);
        assert.strictEqual(w.vote().letters['1001'].messageId, w.private[0].id);
        await w.click('1001', 2);
        await w.run(w.now + 5 * MINUTE);
        assert.match(said(w.private[0].body), /Cocoa/, 'and from then on it changes along');
        assert.strictEqual(w.private.length, 1);
    });
}
test('when it cannot be found out whether a message is there, nothing is sent until it can', async () => {
    const w = await opened();
    w.onPrivate = (what) => { if (what === 'look') throw unavailable(); };
    await w.click('1001', 0);
    await quietly(() => w.run(w.now + 3 * HOUR));
    const looks = w.privateCalls.filter((c) => c.what === 'look').length;
    assert.ok(looks >= 5 && looks <= 10, `${looks} tries in 3 hours: the pauses grow`);
    assert.strictEqual(w.privateCalls.filter((c) => c.what === 'send').length, 0);
    w.onPrivate = null;
    await w.run(w.now + 2 * HOUR);
    assert.strictEqual(w.private.length, 1);
});
test('somebody pressing buttons all day: few edits, and the message ends up right', async () => {
    const w = await opened();
    for (let t = 0; t < 8 * HOUR; t += 20 * SECOND) { await w.click('1001', (t / (20 * SECOND)) % 3); await w.advance(20 * SECOND); if (t % MINUTE === 0) { await w.desk.tick(); await settle(); } }
    assert.strictEqual(w.private.length, 1);
    assert.ok(w.privateEdits.length >= 20 && w.privateEdits.length <= 45, `${w.privateEdits.length} edits for 1440 clicks`);
    const busiest = Math.max(...w.privateEdits.map((e) => w.privateEdits.filter((x) => x.at >= e.at && x.at < e.at + HOUR).length));
    assert.ok(busiest <= 9, `${busiest} edits in an hour`);
    const last = w.vote().ballots['1001'].choice;
    await w.run(w.now + 61 * MINUTE);
    assert.ok(said(w.private[0].body).includes(`**${CHOICES[last]}**`), 'the last one wins');
});
test('30 people voting in the same second: one message each, one a second, and each click is answered at once', async () => {
    const w = await opened(), id = w.vote().id;
    const all30 = Array.from({ length: 30 }, (_, k) => w.press(String(2000 + k), `pv:${id}:${k % 3}`));
    await Promise.all(all30.map((i) => i.done));
    assert.strictEqual(w.tally().total, 30);
    assert.strictEqual(w.privateCalls.length, 0);
    await w.advance(MINUTE);
    assert.deepStrictEqual([w.private.length, new Set(w.private.map((m) => m.to)).size, new Set(w.private.map((m) => m.nonce)).size], [30, 30, 30]);
    const at = w.private.map((m) => m.at);
    assert.ok(at.every((t, k) => !k || t - at[k - 1] >= SECOND), 'one after the other');
    for (const m of w.private) assert.ok(said(m.body).includes(`**${CHOICES[(Number(m.to) - 2000) % 3]}**`), 'everybody gets their own vote');
});
test('private messages closed: nobody sees an error, it is not tried again for that vote, and the next vote tries again', async () => {
    const w = await opened();
    w.closedTo.set('1001', 50007);
    const i = await w.click('1001', 0);
    assert.strictEqual(heard(i), P.text.voted('Apple', false));
    await w.run(w.now + 5 * MINUTE);
    assert.strictEqual(heard(await w.click('1001', 1)), P.text.voted('Berry', true));
    await w.click('1002', 1);
    await w.boot(); await w.run(w.now + 5 * MINUTE);
    await w.say('close real');
    await w.run(w.now + 5 * MINUTE);
    assert.strictEqual(w.privateCalls.filter((c) => c.what === 'send' && c.userId === '1001').length, 1);
    assert.strictEqual(w.letters('1002', 'result').length, 1);
    assert.ok(w.reports.at(-1).endsWith('result sent to 1 of 2 voters. 1 takes no messages.'), w.reports.at(-1));
    assert.ok(!w.reports.some((r) => /1001|1002|50007/.test(r)), 'no names, no error');
    w.closedTo.clear();
    await w.say(START, { files: [pic()] });
    await w.click('1001', 0); await w.advance(10 * SECOND);
    assert.strictEqual(w.letters('1001', 'vote').length, 1);
});

/** A vote with these voters, closed. Its messages about the votes are out and forgotten. */
async function closing(voters, { command = START, files = [pic()], w } = {}) {
    if (w) await w.say(command, { files }); else w = await opened({}, command, files);
    for (const [userId, choice] of voters) { if (typeof choice === 'string') await w.idea(userId, choice); else await w.click(userId, choice); }
    await w.advance((voters.length + 5) * SECOND);
    w.private.length = w.privateCalls.length = w.privateEdits.length = 0;
    return w;
}
const VOTERS = [['1001', 1], ['1002', 1], ['1003', 0], ['1004', 'Lemon drizzle']];
const everyoneOnce = (w, voters = VOTERS) => assert.deepStrictEqual(w.letters(null, 'result').map((m) => m.to).sort(), voters.map(([id]) => id));

test('the vote closes: everybody who voted gets the result once, one a second, with the picture that won; then the list is gone', async () => {
    const w = await closing(VOTERS, { files: pics(3) });
    await w.say('close real');
    assert.deepStrictEqual(w.state().mailings.map((m) => m.left), [['1001', '1002', '1003', '1004']], 'saved together with the closing');
    assert.deepStrictEqual([w.state().open.length, w.state().past.length, w.private.length], [0, 1, 0]);
    assert.doesNotMatch(JSON.stringify(w.state().mailings), /ballots|"choice"|Lemon/);
    const downloads = w.downloads.length;
    await w.run(w.now + MINUTE);
    everyoneOnce(w);
    assert.strictEqual(w.private.length, 4);
    const at = w.private.map((m) => m.at);
    assert.ok(at.every((t, k) => !k || t - at[k - 1] >= SECOND), 'one after the other');
    for (const m of w.private) {
        assert.match(said(m.body), /🏆 Berry wins[^]*Best cake\?[^]*\*\*Berry\*\* · 2 votes · 50%/);
        assert.doesNotMatch(said(m.body), /Lemon|you voted/i, 'neither the ideas nor what this person had picked');
        assert.strictEqual(linkOf(m.body), w.link(w.results()[0]), 'the button leads to the result');
        assert.deepStrictEqual([m.files.length, m.files[0].name, m.body.embeds[0].image.url], [1, '2.png', 'attachment://2.png']);
        assert.strictEqual(switchOf(m).label, 'No more vote messages');
    }
    assert.strictEqual(w.downloads.length, downloads + 1, 'the picture is fetched once for all');
    assert.deepStrictEqual(w.state().mailings, []);
    assert.doesNotMatch(w.disk.replace(/"ideas":\[[^\]]*\]/, ''), /100[1-4]/, 'who voted is no longer anywhere, but for the typed idea');
    assert.strictEqual(w.reports.at(-1), '🖼️ **Picture vote** — “Best cake?”: result sent to 4 of 4 voters.');
    const reports = w.reports.length;
    await w.boot(); await w.run(w.now + 2 * HOUR);
    assert.deepStrictEqual([w.private.length, w.reports.length], [4, reports]);
});
test('a tie shows no picture, and neither does a result whose own picture is missing; the words are enough', async () => {
    const tie = await closing([['1001', 0], ['1002', 1]], { files: pics(3) });
    await tie.say('close real'); await tie.run(tie.now + MINUTE);
    everyoneOnce(tie, [['1001'], ['1002']]);
    assert.ok(tie.private.every((m) => !m.files.length && !m.body.embeds[0].image && /A tie: Apple and Berry/.test(said(m.body))));
    const bare = await closing(VOTERS, { files: pics(3) });
    await bare.say('close real');
    bare.onDownload = () => { throw new Error('404'); };
    await quietly(() => bare.run(bare.now + MINUTE));
    everyoneOnce(bare);
    assert.ok(bare.private.every((m) => !m.files.length && !m.body.embeds[0].image));
});
test('Discord does not take the picture in private messages: everybody gets the words, and it is offered only once', async () => {
    const w = await closing(VOTERS);
    await w.say('close real');
    let refusals = 0;
    for (const [id] of VOTERS) { const chat = await w.client.users.createDM(id), send = chat.send; chat.send = async (p) => { if (p.files.length) { refusals++; throw refused(); } return send(p); }; }
    await quietly(() => w.run(w.now + MINUTE));
    everyoneOnce(w);
    assert.strictEqual(refusals, 1);
});
test('no private message before the public result is posted, and one that cannot be posted holds them back', async () => {
    const w = await closing(VOTERS);
    w.onSend = () => { throw unavailable(); };
    await quietly(() => w.say('close real'));
    await quietly(() => w.run(w.now + 20 * MINUTE));
    assert.deepStrictEqual([w.results().length, w.privateCalls.length, 'mailings' in w.state()], [0, 0, false]);
    w.onSend = null;
    await quietly(() => w.run(w.now + HOUR));
    assert.strictEqual(w.results().length, 1);
    everyoneOnce(w);
    assert.ok(w.private.every((m) => m.at >= w.results()[0].at));
});
test('stopped before or after every single save, and at every single call to Discord, with lost answers too: one result in public, and one for each voter', async () => {
    let broke = 0;
    const way = async (harm, what) => {
        const w = await opened({}, START, pics(3));
        harm(w);
        const armed = () => Boolean(w.breakAt || w.killAt);
        const was = armed();
        await quietly(async () => {
            for (const [userId, choice] of [['1001', 1], ['1002', 0], ['1001', 2]]) {
                await w.click(userId, choice);
                if (w.dead) { w.killAt = null; w.restart(); await w.click(userId, choice); }
                await w.advance(5 * SECOND);
                if (w.dead) { w.killAt = null; w.now += 5 * MINUTE; await w.boot(); }
            }
            await w.run(w.now + 5 * MINUTE);
            await w.say('close real').catch((e) => { if (!w.dead) throw e; });
            for (let k = 0; k < 40; k++) { await w.run(w.now + MINUTE); if (w.dead) { w.killAt = null; w.now += 5 * MINUTE; w.restart(); } }
            if (w.state().open.length) await w.say('close real');
            await w.run(w.now + 10 * MINUTE);
        });
        if (was && armed() && !(w.killAt && w.saves >= w.killAt.save)) return false;
        broke++;
        assert.deepStrictEqual([w.posts().length, w.results().length, w.state().open.length, w.state().past.length], [1, 1, 0, 1], what);
        assert.deepStrictEqual(w.letters(null, 'result').map((m) => m.to).sort(), ['1001', '1002'], `${what}: the result`);
        for (const id of ['1001', '1002']) assert.ok(w.letters(id, 'vote').length === 1, `${what}: ${w.letters(id, 'vote').length} messages about the vote of ${id}`);
        assert.deepStrictEqual(w.state().mailings, [], what);
        return true;
    };
    for (const when of ['before', 'after']) { let save = 1; while (await way((w) => { w.killAt = { save: w.saves + save, when }; }, `stopped ${when} save ${save}`)) save++; assert.ok(save > 9, `${save - 1} saves`); }
    for (const when of ['before', 'after']) for (const stop of [false, true]) {
        broke = 0;
        for (let call = 1; call < 50; call++) await way((w) => { w.breakAt = { call: w.calls + call, when, stop }; }, `call ${call}, ${when}, ${stop ? 'stopped' : 'an error'}`);
        assert.ok(broke >= (when === 'before' ? 20 : 15), `${broke} calls, ${when}`);
    }
});
for (const [code, status, what] of [[50007, 403, 'private messages closed'], [50278, 403, 'left the server'], [50001, 403, 'no access'], [10013, 404, 'no such person any more'], [50033, 400, 'a bot, or nobody one can write to']]) {
    test(`${what} (${code}) when the result goes out: the others get it, one try, one line without a name`, async () => {
        const w = await closing(VOTERS);
        w.onPrivate = (kind, userId) => { if (userId === '1002' && kind === (code === 10013 || code === 50033 ? 'open' : 'send')) throw no(code, status); };
        await w.say('close real');
        await w.run(w.now + 3 * HOUR);
        everyoneOnce(w, VOTERS.filter(([id]) => id !== '1002'));
        assert.strictEqual(w.privateCalls.filter((c) => c.userId === '1002' && c.what === 'open').length, 1);
        assert.ok(w.reports.at(-1).endsWith('result sent to 3 of 4 voters. 1 takes no messages.'), w.reports.at(-1));
        assert.deepStrictEqual([w.state().mailings, w.acts.filter(Boolean)], [[], []]);
    });
}
test('any other no from Discord: that person is counted as not reached, and the others get theirs', async () => {
    const w = await closing(VOTERS);
    w.onPrivate = (what, userId) => { if (what === 'send' && userId === '1001') throw refused(); };
    await w.say('close real');
    await quietly(() => w.run(w.now + 3 * HOUR));
    everyoneOnce(w, VOTERS.slice(1));
    assert.ok(w.reports.at(-1).endsWith('result sent to 3 of 4 voters. 1 could not be reached.'), w.reports.at(-1));
});
for (const [what, e] of [['40003, opening chats too fast', () => no(40003, 400)], ['a 429 that discord.js hands on', () => no(0, 429)]]) {
    test(`${what}: that is "not now", so everybody gets the result later`, async () => {
        const w = await closing(VOTERS);
        w.onPrivate = (kind) => { if (kind === 'open') throw e(); };
        await w.say('close real');
        await quietly(() => w.run(w.now + 5 * MINUTE));
        assert.strictEqual(w.private.length, 0);
        assert.strictEqual(w.state().mailings[0].left.length, 4);
        w.onPrivate = null;
        await w.run(w.now + 20 * MINUTE);
        everyoneOnce(w);
        assert.ok(w.reports.at(-1).endsWith('4 of 4 voters.'));
    });
}
test('one person whose messages always fail does not hold up the others, and is given up after 24 hours', async () => {
    const w = await closing(VOTERS);
    w.onPrivate = (what, userId) => { if (userId === '1001') throw unavailable(); };
    await w.say('close real');
    const from = w.now;
    await quietly(() => w.run(w.now + MINUTE));
    everyoneOnce(w, VOTERS.slice(1));
    await quietly(() => w.run(from + 23 * HOUR));
    const tries = w.privateCalls.filter((c) => c.userId === '1001').length;
    assert.ok(tries > 15 && tries < 40, `${tries} tries: the pause grows to an hour`);
    assert.deepStrictEqual(w.state().mailings[0].left, ['1001']);
    await quietly(() => w.run(from + DAY + 2 * MINUTE));
    assert.deepStrictEqual(w.state().mailings, []);
    assert.ok(w.reports.at(-1).endsWith('result sent to 3 of 4 voters. 1 could not be reached.'), w.reports.at(-1));
    w.onPrivate = null;
    await w.run(w.now + DAY, HOUR);
    assert.strictEqual(w.private.length, 3, 'and nobody gets old news');
});
test('down for more than 24 hours with results still to send: they are dropped, with the line', async () => {
    const w = await closing(VOTERS);
    await w.say('close real');
    w.now += 25 * HOUR;
    await w.boot(); await w.advance(MINUTE);
    assert.deepStrictEqual([w.private.length, w.state().mailings], [0, []]);
    assert.ok(w.reports.at(-1).endsWith('result sent to 0 of 4 voters. 4 could not be reached.'), w.reports.at(-1));
});
test('the line about who got the result is in the log of the process first: a stop or a silent #debug-logs at that moment does not lose it', async () => {
    const LINE = /result sent to 0 of 4 voters\. 4 could not be reached\.$/;
    for (const lost of ['stopped after that save', 'the channel cannot be reached']) {
        const w = await closing(VOTERS);
        await w.say('close real');
        w.now += 25 * HOUR;
        if (lost.startsWith('stopped')) w.killAt = { save: w.saves + 1, when: 'after' }; else w.onReport = () => { throw unavailable(); };
        const printed = [];
        await quietly(async () => { console.log = (line) => { printed.push([String(line), w.state().mailings.length]); }; await w.boot(); await w.advance(MINUTE); });
        assert.deepStrictEqual(w.state().mailings, [], lost);
        const found = printed.filter(([line]) => LINE.test(line));
        assert.deepStrictEqual(found.map(([, lists]) => lists), [1], `${lost}: once, while the list is still on the disk`);
        assert.match(found[0][0], /^🖼️/u, 'a line with a warning sign would be copied to #debug-logs, where it comes anyway');
        assert.doesNotMatch(printed.join(), /100[1-4]/, 'no names');
    }
});
test('Discord makes private messages wait without an end: clicks are answered, the vote closes on time, its result is posted, and a new vote opens', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | Cocoa | 1 day');
    w.onPrivate = () => new Promise(() => {});
    await w.click('1001', 0);
    await w.advance(10 * SECOND);
    assert.strictEqual(w.privateCalls.length, 1, 'it waits for the first one');
    assert.strictEqual(heard(await w.click('1002', 1)), P.text.voted('Berry', false));
    await w.run(T0 + DAY);
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(w.results()[0].at, T0 + DAY, 'on time');
    assert.strictEqual(w.privateCalls.length, 1);
    await w.say(START, { files: [pic()] });
    assert.strictEqual(w.posts().length, 2);
    w.onPrivate = null;
    await w.boot(); await w.advance(MINUTE);
    everyoneOnce(w, [['1001'], ['1002']]);
});
test('the wait is over after the vote has closed, was cancelled, or its time is up: nobody is told that they can still change it', async () => {
    for (const end of ['close real', 'cancel real', null]) {
        const w = await opened({}, 'start Best cake? | Apple | Berry | Cocoa | 1 day');
        let go;
        w.onPrivate = (what) => (what === 'open' ? new Promise((done) => { go = done; }) : null);
        await w.click('1001', 0);
        await w.advance(3 * SECOND);
        if (end) await w.say(end); else w.now = T0 + DAY;                        // the time is up, but the closing is still to come
        w.onPrivate = null;
        go(); await settle();
        await w.run(w.now + 5 * MINUTE);
        assert.deepStrictEqual([w.letters('1001', 'vote').length, w.letters('1001', 'result').length], [0, end === 'cancel real' ? 0 : 1], String(end));
    }
});
test('private messages broken from the start, in every way there is: votes, answers, closing and result are untouched', async () => {
    for (const harm of [
        (w) => { w.client.users = undefined; }, (w) => { w.client.users.createDM = () => { throw new Error('sync'); }; }, (w) => { w.client.users.createDM = async () => null; },
        (w) => { w.onPrivate = () => { throw null; }; }, (w) => { w.onPrivate = () => { throw no(50035, 400); }; },
        ...[null, 'x', [], 7, { 1001: null }, { 1001: 'x' }, { 1001: { n: 0 } }].map((letters) => (w) => { const s = w.state(); s.open[0].letters = letters; w.disk = JSON.stringify(s); w.restart(); }),
        ...[null, 'x', [null], [{}], [{ left: 5 }], { a: 1 }].flatMap((bad) => ['mailings', 'quiet'].map((key) => (w) => { w.disk = JSON.stringify({ ...w.state(), [key]: bad }); w.restart(); })),
    ]) {
        const w = await opened();
        harm(w);
        await quietly(async () => {
            assert.strictEqual(heard(await w.click('1001', 0)), P.text.voted('Apple', false), String(harm));
            await w.click('1002', 0); await w.idea('1003', 'Plum');
            await w.run(T0 + 7 * DAY + 5 * MINUTE, 6 * HOUR);
        });
        assert.deepStrictEqual([w.results().length, w.state().open.length, w.state().past[0].total, w.posts()[0].body.components.length], [1, 0, 3, 1], String(harm));
        assert.deepStrictEqual(w.reports.filter((r) => /❌|⚠️/.test(r)), []);
        assert.deepStrictEqual([w.in('votes').length, w.in('general').length], [2, 1]);
        assert.ok(w.privateCalls.length < 1000, `${harm}: ${w.privateCalls.length} tries in a week`);
        await w.say(START, { files: [pic()] });
        assert.strictEqual(w.posts().length, 2, `${harm}: the next vote`);
        if (!w.client.users || w.onPrivate || /createDM/.test(harm)) continue;
        assert.deepStrictEqual(w.letters(null, 'result').map((m) => m.to), ['1001', '1002', '1003'], 'what is broken in the file is left aside');
    }
});
test('an error in any of the rules for private messages: votes, answers, closing and result are untouched', async () => {
    const names = ['letterOf', 'setLetter', 'oweLetter', 'lettersDue', 'createMailing', 'mailingIsOver', 'checkOff', 'voteLetter', 'resultLetter', 'leadsTo'];
    for (const name of names) {
        const real = P[name];
        P[name] = () => { throw new Error(`broken: ${name}`); };
        try {
            const w = await opened();
            await quietly(async () => {
                assert.strictEqual(heard(await w.click('1001', 0)), P.text.voted('Apple', false), name);
                await w.click('1002', 0); await w.click('1001', 1);
                await w.run(T0 + 7 * DAY + 5 * MINUTE, 6 * HOUR);
            });
            assert.deepStrictEqual([w.results().length, w.state().open.length, w.state().past[0].total, w.in('votes').length], [1, 0, 2, 2], name);
            assert.deepStrictEqual(w.reports.filter((r) => /❌|⚠️/.test(r)), [], name);
        } finally { P[name] = real; }
    }
});
test('the disk is full while results go out: at most one message each, few tries, and all of it is put right later', async () => {
    const w = await closing(VOTERS);
    await w.say('close real');
    w.saveWorks = false;
    const saves = w.saves;
    await quietly(() => w.run(w.now + 3 * HOUR));
    assert.ok(w.saves - saves <= 20, `${w.saves - saves} failed saves in 3 hours: each is a line in the admin channel`);
    w.saveWorks = true;
    await quietly(() => w.run(w.now + 3 * HOUR));
    everyoneOnce(w);
    assert.deepStrictEqual(w.state().mailings, []);
    assert.ok(w.reports.at(-1).endsWith('4 of 4 voters.'));
});
test('a vote that 3.46.2 opened: nobody is written to at the deploy, whoever changes their vote gets a message, and all its voters get the result', async () => {
    const w = handedOver();
    await w.desk.tick(); await w.run(w.now + HOUR);
    assert.strictEqual(w.privateCalls.length, 0);
    await w.click('1003', 1); await w.click('1006', 1);
    await w.run(w.now + MINUTE);
    assert.deepStrictEqual(w.private.map((m) => m.to), ['1003', '1006']);
    await w.boot();
    await w.run(OLD.vote.closesAt, HOUR);
    assert.deepStrictEqual([w.results().length, w.results()[0].at], [1, OLD.vote.closesAt]);
    await w.run(w.now + 5 * MINUTE);
    everyoneOnce(w, ['1001', '1002', '1003', '1004', '1005', '1006'].map((id) => [id]));
    for (const m of w.letters(null, 'result')) assert.doesNotMatch(said(m.body), /Rude|Lemon/);
    assert.ok(w.reports.at(-1).endsWith('result sent to 6 of 6 voters.'));
    assert.deepStrictEqual([w.results().length, w.state().mailings], [1, []]);
});
test('the deploy comes between the public result of 3.46.2 and its last save: no second result, and the voters get theirs', async () => {
    const w = handedOver();
    w.now = OLD.vote.closesAt + SECOND;
    const url = `https://discord.com/channels/g/votes/${OLD.vote.messageId}`;
    w.messages.push({ id: snowflake(w.now, 77), channelId: 'votes', at: w.now, authorId: 'elder', payload: {}, body: body(P.resultPayload(OLD.vote, url, [{ name: '2.png', label: 'Berry' }])), files: [{ name: '2.png', bytes: 'x' }] });
    w.disk = JSON.stringify({ open: [{ ...OLD.vote, result: { triedAt: w.now } }], past: [] });
    w.now += MINUTE;
    await w.boot(); await w.run(w.now + 5 * MINUTE);
    assert.deepStrictEqual([w.results().length, w.sends], [1, 0]);
    everyoneOnce(w, ['1001', '1002', '1003', '1004', '1005'].map((id) => [id]));
});
test('the vote that 3.46.2 opened, with private messages failing or hanging in every way: one result, at its time, and no error', async () => {
    const harms = [
        () => { throw unavailable(); }, () => { throw refused(); }, () => { throw no(50007); }, () => { throw no(40003, 400); }, () => new Promise(() => {}),
        (what, _, when) => { if (what === 'send' && when === 'after') throw unavailable(); },
    ];
    for (const harm of harms) {
        const w = handedOver();
        w.onPrivate = harm;
        await quietly(async () => {
            await w.desk.tick();
            assert.strictEqual(heard(await w.click('1003', 1)), P.text.voted('Berry', true), String(harm));
            await w.click('1006', 0);
            await w.run(OLD.vote.closesAt, HOUR);
            assert.deepStrictEqual(w.results().map((m) => m.at), [OLD.vote.closesAt], String(harm));
            await w.run(w.now + 26 * HOUR, 10 * MINUTE);
        });
        assert.deepStrictEqual([w.results().length, w.state().open.length, w.state().past.length, w.state().past[0].total], [1, 0, 1, 6], String(harm));
        assert.deepStrictEqual(w.reports.filter((r) => /❌|⚠️/.test(r)), [], String(harm));
        for (const id of ['1001', '1002', '1003', '1004', '1005', '1006']) assert.ok(w.letters(id, 'result').length <= 1, `${harm}: ${id}`);
    }
});
test('the vote that 3.46.2 opened, stopped or failing at every single save and call from its closing on: one public result, and one for each of its voters', async () => {
    const VOTED = Object.keys(OLD.vote.ballots).sort();
    const way = async (harm, what) => {
        const w = handedOver();
        await w.desk.tick(); await settle();
        w.now = OLD.vote.closesAt - SECOND;
        harm(w);
        await quietly(async () => { for (let k = 0; k < 30; k++) { await w.run(w.now + MINUTE); if (w.dead) { w.killAt = null; w.now += 5 * MINUTE; await w.boot(); } } });
        assert.deepStrictEqual([w.results().length, w.state().open.length, w.state().past.length, w.state().mailings], [1, 0, 1, []], what);
        assert.deepStrictEqual(w.letters(null, 'result').map((m) => m.to).sort(), VOTED, what);
        assert.strictEqual(w.letters(null, 'vote').length, 0, what);
        return !w.breakAt && !(w.killAt && w.saves < w.killAt.save);
    };
    for (const when of ['before', 'after']) {
        let save = 1;
        while (await way((w) => { w.killAt = { save: w.saves + save, when }; }, `stopped ${when} save ${save}`)) save++;
        assert.ok(save > 8, `${save - 1} saves`);
        for (const stop of [false, true]) {
            let broke = 0;
            for (let call = 1; call < 40; call++) if (await way((w) => { w.breakAt = { call: w.calls + call, when, stop }; }, `call ${call}, ${when}, ${stop ? 'stopped' : 'an error'}`)) broke++;
            assert.ok(broke >= 15, `${broke} calls, ${when}`);
        }
    }
});
test('a cancelled vote, or one whose post was deleted: no message, and who got which one is forgotten', async () => {
    for (const end of ['cancel', 'delete']) {
        const w = await closing(VOTERS);
        assert.match(w.disk, /"letters":\{"1001"/);
        if (end === 'cancel') await w.say('cancel real'); else w.messages.length = 0;
        await w.run(w.now + 2 * HOUR);
        assert.deepStrictEqual([w.state().open.length, w.privateCalls.length], [0, 0], end);
        assert.doesNotMatch(w.disk, /letters|dm-|100[1-4]/, end);
    }
});
test('what stays in the message about a vote is true however that vote ends: cancelled, post deleted, closed early, or in time', async () => {
    for (const end of ['cancel real', 'delete', 'close real', 'in time']) {
        const w = await opened({}, 'start Best cake? | Apple | Berry | Cocoa | 2 days');
        await w.click('1001', 0); await w.advance(10 * SECOND);
        if (end === 'delete') w.messages.length = 0; else if (end !== 'in time') await w.say(end);
        await w.run(T0 + 3 * DAY, HOUR);
        const [m] = w.letters('1001', 'vote'), text = said(m.body), results = w.letters('1001', 'result').length;
        assert.deepStrictEqual([w.state().open.length, results], [0, end === 'close real' || end === 'in time' ? 1 : 0], end);
        // Nothing changes this message any more. So it may promise neither a result nor that there is time until that day.
        assert.ok(text.endsWith(`You can change it until <t:${(T0 + 2 * DAY) / 1000}:f>, unless the vote ends early. The result comes here once there is one.\n💜 Thanks for voting!`), `${end}: ${text}`);
    }
});
test('hide while results are still going out: the hidden idea is in no message, sent or not', async () => {
    const w = await closing([...VOTERS, ['1005', 'Rude words'], ['1006', 'Rude too']]);
    await w.say('close real');
    await w.advance(2 * SECOND);
    assert.ok(w.private.length >= 1 && w.private.length <= 3);
    await w.say('hide 1005', { from: MOD });
    await w.run(w.now + MINUTE);
    everyoneOnce(w, [...VOTERS, ['1005'], ['1006']]);
    for (const m of w.private) assert.doesNotMatch(JSON.stringify(m.body), /Rude|Lemon|typed|more\b.*idea/i);
    assert.doesNotMatch(said(w.results()[0].body), /Rude words/);
});
test('an idea hidden on the open vote is not in the message when that is written later', async () => {
    const w = await opened();
    await w.idea('1001', 'Rude words');
    await w.say('hide 1001', { from: MOD });
    await w.advance(10 * SECOND);
    assert.doesNotMatch(said(w.private[0].body), /Rude/);
    assert.match(said(w.private[0].body), /An official took your idea off/);
});
test('a test vote sends the same messages, marked as a test, and keeps nothing', async () => {
    const w = world();
    await w.say('test Trial? | A | B', { channel: 'lab', files: pics(2) });
    await w.click('1001', 0, { isTest: true }); await w.advance(10 * SECOND);
    await w.say('close', { channel: 'lab' });
    await w.run(w.now + MINUTE);
    assert.deepStrictEqual([w.letters('1001', 'vote').length, w.letters('1001', 'result').length], [1, 1]);
    for (const m of w.private) assert.match(said(m.body), /This is a test/);
    assert.deepStrictEqual([w.state().past, w.state().mailings], [[], []]);
    assert.ok(w.reports.at(-1).startsWith('🖼️ **Picture vote (test)** — “Trial?”: result sent to 1 of 1 voter.'), w.reports.at(-1));
});
test('a second vote closes while the results of the first are still going out: both arrive, each with its own link and picture', async () => {
    const many = Array.from({ length: 12 }, (_, k) => [String(3000 + k), 0]);
    const w = await closing(many, { files: pics(3) });
    await w.say('close real');
    await w.advance(3 * SECOND);
    await w.say('test Trial? | A | B', { channel: 'lab', files: pics(2) });
    for (const [id] of many.slice(0, 5)) await w.click(id, 1, { isTest: true });
    await w.say('close', { channel: 'lab' });
    assert.strictEqual(w.state().mailings.length, 2);
    await w.advance(SECOND);
    await w.boot();
    await w.run(w.now + 2 * MINUTE);
    const to = (url) => w.letters(null, 'result').filter((m) => linkOf(m.body) === url);
    const [first, second] = [to(w.link(w.results()[0])), to(w.link(w.results('lab')[0]))];
    assert.deepStrictEqual([first.length, new Set(first.map((m) => m.to)).size, second.length, new Set(second.map((m) => m.to)).size], [12, 12, 5, 5]);
    assert.ok(first.every((m) => m.files[0].name === '1.png') && second.every((m) => m.files[0].name === '2.png' && /This is a test/.test(said(m.body))));
    assert.strictEqual(w.reports.filter((r) => /result sent to (12 of 12|5 of 5) voters\.$/.test(r)).length, 2);
});
test('the first list waits for one person while the second goes out: nobody gets the picture of the other vote', async () => {
    const w = await closing([['1001', 0], ['1002', 0]], { files: pics(3) });
    w.onPrivate = (what, userId) => { if (userId === '1002' && w.privateCalls.filter((c) => c.userId === '1002').length < 4) throw unavailable(); };
    await w.say('close real');
    await quietly(() => w.advance(10 * SECOND));
    await w.say('test Trial? | A | B', { channel: 'lab', files: pics(2) });
    for (const id of ['1001', '1003']) await w.click(id, 1, { isTest: true });
    await w.say('close', { channel: 'lab' });
    await quietly(() => w.run(w.now + 20 * MINUTE));
    assert.deepStrictEqual(w.letters(null, 'result').map((m) => [m.to, m.files[0].name]), [['1001', '1.png'], ['1001', '2.png'], ['1003', '2.png'], ['1002', '1.png']]);
});
test('hidden numbers: the private message has none while the vote is open; the result has them all', async () => {
    const w = await panelled();
    await w.use('options', { values: ['other', 'hide', 'dms'] });
    await w.use('start');
    for (const id of ['1001', '1002', '1003']) await w.click(id, 0);
    await w.advance(10 * SECOND);
    for (const m of w.private) assert.doesNotMatch(said(m.body), /3|%|🟪|1 vote|2 votes/);
    await w.say('close real'); await w.run(w.now + MINUTE);
    assert.match(said(w.letters('1002', 'result')[0].body), /3 votes · 100%/);
});
test('messages switched off for a vote in the panel: nobody gets any, the post does not promise them, and there is no line about it', async () => {
    const w = await panelled();
    await w.use('options', { values: ['other'] });
    await w.use('start');
    assert.strictEqual(w.vote().dms, false);
    await w.click('1001', 0); await w.click('1001', 1);
    assert.ok(!('letters' in w.vote()));
    await w.run(w.now + 5 * MINUTE);
    await w.say('close real'); await w.run(w.now + 5 * MINUTE);
    assert.strictEqual(w.privateCalls.length, 0);
    assert.doesNotMatch(said(w.posts()[0].body), /XY Elder/);
    assert.ok(!('mailings' in w.state()) && !w.reports.some((r) => /result sent/.test(r)));
});
test('the switch under the message about an open vote: saved at once, said in the same message, and nothing more comes, for good', async () => {
    const w = await opened();
    await w.click('1001', 0); await w.click('1002', 0);
    await w.advance(10 * SECOND);
    const [m] = w.letters('1001');
    const i = w.flip(m);
    assert.deepStrictEqual(w.state().quiet, ['1001'], 'on disk before the handler first waits');
    await i.done;
    assert.deepStrictEqual([i.updates.length, i.replies.length], [1, 0]);
    assert.match(said(m.body), /You voted for \*\*Apple\*\*[^]*switched off, so the result does not come here/);
    assert.deepStrictEqual([switchOf(m).label, switchOf(m).custom_id, linkOf(m.body)], ['Turn them back on', 'pv:dm:on', w.link(w.posts()[0])]);
    await w.click('1001', 1);
    await w.advance(MINUTE);
    assert.match(said(m.body), /\*\*Berry\*\*[^]*switched off/, 'what is already there stays right, without a ping');
    await w.boot();
    await w.say('close real'); await w.run(w.now + MINUTE);
    assert.deepStrictEqual(w.letters(null, 'result').map((x) => x.to), ['1002']);
    assert.ok(w.reports.at(-1).endsWith('result sent to 1 of 2 voters. 1 takes no messages.'));
    await w.say(START, { files: [pic()] });
    await w.click('1001', 0); await w.advance(MINUTE);
    assert.strictEqual(w.letters('1001').length, 1, 'the next vote writes to them neither');
    assert.ok(!('letters' in w.vote()));
});
test('the switch under a result, long after that vote: only the buttons change, and back on works too', async () => {
    const w = await closing(VOTERS, { files: pics(3) });
    await w.say('close real'); await w.run(w.now + MINUTE);
    await w.boot(); w.now += 40 * DAY;
    const [m] = w.letters('1003', 'result'), before = JSON.stringify(m.body.embeds);
    const i = w.flip(m); await i.done;
    assert.deepStrictEqual(Object.keys(i.updates[0]).filter((k) => ['content', 'embeds', 'attachments'].includes(k) && i.updates[0][k] !== undefined), [], 'the words and the picture are not touched');
    assert.deepStrictEqual([JSON.stringify(m.body.embeds), m.files.length, switchOf(m).label, linkOf(m.body)], [before, 1, 'Turn them back on', w.link(w.results()[0])]);
    assert.deepStrictEqual(w.state().quiet, ['1003']);
    const back = w.flip(m); await back.done;
    assert.deepStrictEqual([w.state().quiet, switchOf(m).label], [[], 'No more vote messages']);
    await w.say(START, { files: [pic()] });
    await w.click('1003', 0); await w.advance(10 * SECOND);
    assert.strictEqual(w.letters('1003', 'vote').length, 1);
});
test('the switch under the message about a vote that is over: its last sentence says what was pressed, and the rest stays', async () => {
    const ending = (m) => said(m.body).split('unless the vote ends early. ')[1];
    for (const isTest of [false, true]) {
        const w = isTest ? world() : await opened(), where = isTest ? { channel: 'lab' } : {}, more = isTest ? '\n🧪 This is a test.' : '';
        if (isTest) await w.say('test Trial? | A | B', { ...where, files: [pic()] });
        // An idea that sounds like the sentence is not the sentence.
        await w.idea('1001', 'You can change it until <t:1:f>, unless the vote ends early. Ha', { isTest }); await w.click('1002', 0, { isTest });
        await w.advance(10 * SECOND);
        const [m] = w.letters('1001', 'vote'), [other] = w.letters('1002', 'vote'), title = m.body.embeds[0].title, color = m.body.embeds[0].color, first = m.body.embeds[0].description.split('\n').slice(0, 1);
        await w.flip(m).done;
        await w.say(isTest ? 'close' : 'close real', where);

        await w.flip(other).done;                                                // after the closing, but their result is not out yet
        assert.ok(ending(other).startsWith(`Vote messages are switched off.${more}`), ending(other));
        await w.run(w.now + 5 * MINUTE);
        assert.strictEqual(w.letters(null, 'result').length, 0);

        for (const [off, says] of [[false, 'Vote messages are on again.'], [true, 'Vote messages are switched off.'], [false, 'Vote messages are on again.']]) {
            const i = w.flip(m); await i.done;
            assert.deepStrictEqual([i.updates.length, i.replies.length, w.state().quiet.includes('1001')], [1, 0, off]);
            const { description } = m.body.embeds[0];
            assert.ok(description.split('early. ').at(-1).startsWith(says + more) && !/comes? here/.test(description), description);
            assert.deepStrictEqual([m.body.embeds[0].title, m.body.embeds[0].color, description.split('\n').slice(0, 1)], [title, color, first]);
            assert.deepStrictEqual([description.split('\n').length, description.split('\n').at(-1)], [isTest ? 4 : 3, '💜 Thanks for voting!']);
            assert.deepStrictEqual([switchOf(m).label, linkOf(m.body)], [off ? 'Turn them back on' : 'No more vote messages', linkOf(other.body)]);
        }
    }
});
test('the switch pressed on two messages, or twice: it stays off, and the disk is not written for nothing', async () => {
    const w = await opened();
    await w.click('1001', 0); await w.advance(10 * SECOND);
    const [m] = w.letters('1001'), other = { ...m, id: '5', body: JSON.parse(JSON.stringify(m.body)) };
    await w.flip(m).done;
    const saves = w.saves;
    await w.flip(other).done;
    assert.deepStrictEqual([w.state().quiet, w.saves, switchOf(other).label], [['1001'], saves, 'Turn them back on']);
});
test('the switch when it cannot be saved says so and changes nothing; when Discord has given up on the press, it counts all the same', async () => {
    const w = await opened();
    await w.click('1001', 0); await w.advance(10 * SECOND);
    const [m] = w.letters('1001');
    w.saveWorks = false;
    const i = w.flip(m); await i.done;
    assert.deepStrictEqual([heard(i), i.replies[0].flags, switchOf(m).label], [P.text.notSaved(), ONLY_YOU, 'No more vote messages']);
    w.saveWorks = true;
    assert.ok(!('quiet' in w.state()));
    await quietly(() => w.flip(m, { failing: true }).done);
    assert.deepStrictEqual(w.state().quiet, ['1001']);
});
test('switched off while the result is on its way to others: whoever is still on the list gets nothing', async () => {
    const w = await closing(VOTERS);
    await w.click('1004', 0); await w.advance(MINUTE);                          // brings back a message to press on
    const [m] = [{ to: '1004', channelId: 'dm-1004', id: '9', files: [], body: body(P.voteLetter(w.vote(), '1004', { url: VOTE_URL, off: false })) }];
    w.private.length = 0;
    await w.say('close real');
    await w.advance(1500);
    assert.ok(w.private.length < 4 && !w.letters('1004').length);
    await w.flip(m).done;
    await w.run(w.now + MINUTE);
    everyoneOnce(w, VOTERS.slice(0, 3));
    assert.ok(w.reports.at(-1).endsWith('result sent to 3 of 4 voters. 1 takes no messages.'));
});
test('switched off at the very moment their message is on its way: a first one is held back, one that is out is put right', async () => {
    const w = await closing([['1001', 0]]);
    const press = () => w.flip({ to: '1001', channelId: 'dm-1001', id: '9', files: [], body: body(P.voteLetter(votes(vote(), [['1001', 0]]), '1001', { url: VOTE_URL, off: false })) }).done;
    await w.say('close real');
    w.onPrivate = async (what, _, when) => { if (what === 'look' && when === 'before') { w.onPrivate = null; await press(); } };
    await w.run(w.now + MINUTE);
    assert.strictEqual(w.private.length, 0);

    const v = await opened();
    v.onPrivate = async (what, _, when) => { if (what === 'send' && when === 'after') { v.onPrivate = null; await v.flip({ to: '1001', channelId: 'dm-1001', id: '9', files: [], body: body(P.voteLetter(votes(vote(), [['1001', 0]]), '1001', { url: VOTE_URL, off: false })) }).done; } };
    await v.click('1001', 0); await v.advance(MINUTE);
    assert.strictEqual(v.private.length, 1);
    assert.strictEqual(switchOf(v.private[0]).label, 'Turn them back on');
});
test('pauses from before the closing do not hold up the result: they changed their vote many times, or their message had failed', async () => {
    for (const failing of [false, true]) {
        const w = await opened();
        if (failing) w.onPrivate = () => { throw unavailable(); };
        await quietly(async () => { for (let k = 0; k < 8; k++) { await w.click('1001', k % 3); await w.run(w.now + 5 * MINUTE); } });
        w.onPrivate = null;
        await w.say('close real');
        await w.advance(10 * SECOND);
        assert.strictEqual(w.letters('1001', 'result').length, 1, failing ? 'failed before' : 'changed many times');
    }
});
test('somebody changing their vote all through the last hour: few edits, and what stays in their message after the closing is their last vote', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | Cocoa | 1 day'), ends = T0 + DAY;
    w.now = ends - HOUR;
    await w.desk.tick(); await settle();
    let k = 0;
    while (w.now < ends - 3 * MINUTE) { await w.click('1001', k++ % 3); await w.run(w.now + 20 * SECOND, 20 * SECOND); }
    await w.idea('1001', 'Plum');
    await w.run(ends + 5 * MINUTE);
    const [m] = w.letters('1001', 'vote');
    assert.match(said(m.body), /Plum/);
    assert.ok(w.privateEdits.length <= 12, `${w.privateEdits.length} edits for ${k} clicks`);
    assert.strictEqual(w.letters('1001').length, 2);
});
test('a wait that ends after more than 24 hours: the old news stays unsent', async () => {
    const w = await closing(VOTERS);
    let go;
    w.onPrivate = (what) => (what === 'open' ? new Promise((done) => { go = done; }) : null);
    await w.say('close real');
    await w.advance(2 * SECOND);
    w.now += 25 * HOUR;
    w.onPrivate = null;
    go(); await settle();
    await w.run(w.now + 5 * MINUTE);
    assert.deepStrictEqual([w.private.length, w.state().mailings], [0, []]);
    assert.ok(w.reports.at(-1).endsWith('result sent to 0 of 4 voters. 4 could not be reached.'), w.reports.at(-1));
});
test('the switch pressed under an older message: the one about the vote that is open says the same soon after, without a new message', async () => {
    const w = await closing([['1001', 0]]);
    await w.say('close real'); await w.run(w.now + MINUTE);
    await w.say(START, { files: [pic()] });
    await w.click('1001', 2); await w.advance(10 * SECOND);
    const [old] = w.letters('1001', 'result'), [open] = w.letters('1001', 'vote');
    await w.flip(old).done;
    await w.advance(10 * SECOND);
    assert.match(said(open.body), /\*\*Cocoa\*\*[^]*switched off, so the result does not come here/);
    assert.strictEqual(switchOf(open).label, 'Turn them back on');
    await w.flip(old).done;
    await w.run(w.now + 3 * MINUTE);
    assert.match(said(open.body), /The result comes here once there is one/);
    assert.strictEqual(switchOf(open).label, 'No more vote messages');
    assert.strictEqual(w.letters('1001').length, 2);
    assert.deepStrictEqual(w.state().quiet, []);
});
test('a private message in which nothing is known any more: the vote buttons in the channel and the switch do not get into each other\'s way', async () => {
    const w = await opened();
    const stray = w.press('1001', 'pv:dm:0');
    await stray.done;
    assert.match(heard(stray), CLOSED);
    const menu = w.press('1001', 'pv:dm:off', { kind: 'select' });
    await menu.done;
    assert.deepStrictEqual([menu.replies.length, 'quiet' in w.state()], [0, false]);
});

// ── Vote again after a tie ──────────────────────────────────────────────────

const DAYS = (n) => n * DAY;
const inGeneral = (w) => w.in('general');
const inOffice = (w) => w.in('office');
const tiedVote = (over = {}, list = [['1', 0], ['2', 2], ['3', 0], ['4', 2], ['5', 1]]) => ({ ...votes(vote({ images: EACH, ...over }), list), messageId: '77' });
const offerFor = (v, over = {}) => P.createOffer(v, { id: 'off', url: RESULT_URL, now: T0 + 7 * DAY, ...over });

test('a run-off is offered for two or more pictures in first place, and for nothing else', () => {
    const offer = offerFor(tiedVote());
    assert.deepStrictEqual(offer, { id: 'off', of: 'v1', question: 'Best cake?', choices: ['Apple', 'Cocoa'], votes: 2, images: ['1.png', '3.png'], other: false, guildId: 'g', channelId: 'votes', messageId: '77', url: RESULT_URL, at: T0 + 7 * DAY });
    const cases = [
        ['nobody voted', [], null],
        ['one winner', [['1', 0], ['2', 0], ['3', 1]], null],
        ['one picture and Other', [['1', 0], ['2', 'other', 'Plum']], null],
        ['a tie for second place', [['1', 0], ['2', 1], ['3', 'other', 'x'], ['4', 'other', 'y']], null],
        ['two pictures and Other', [['1', 0], ['2', 1], ['3', 'other', 'Plum']], ['Apple', 'Berry']],
        ['all of them', [['1', 0], ['2', 1], ['3', 2]], CHOICES],
        ['without Other, the last one counts too', [['1', 1], ['2', 2]], ['Berry', 'Cocoa'], { other: false }],
    ];
    for (const [what, list, choices, over] of cases) {
        const made = offerFor(tiedVote(over, list));
        assert.deepStrictEqual(made && made.choices, choices, what);
        if (made) assert.deepStrictEqual([made.images, made.other], [made.choices.map((c) => EACH[CHOICES.indexOf(c)]), false], what);
    }
    assert.deepStrictEqual(offerFor(tiedVote({ images: ['1.png'] })).images, ['1.png'], 'one picture for the whole vote is for the run-off too');
    const all = offerFor(tiedVote({ color: 'red', hideNumbers: true, dms: false, lastCall: false, test: true }));
    assert.deepStrictEqual([all.color, all.hideNumbers, all.dms, all.lastCall, all.test, all.last], ['red', true, false, false, true, undefined]);
    assert.strictEqual(offerFor(tiedVote({ runoffOf: 'v0' })).last, true, 'after a run-off nobody is asked again');
    assert.doesNotMatch(JSON.stringify(offerFor(tiedVote({}, [['1001', 0], ['1002', 1], ['1003', 'other', 'Plum']]))), /100[123]|Plum/, 'nothing about any voter');
});
test('the run-off: the tied pictures in their order, no Other, 2 days, the same color and hidden numbers; its question fits the limit', () => {
    const asked = { channelId: 'office', messageId: '55' };
    const { tie, ...v } = P.createRunoff({ ...offerFor(tiedVote({ color: 'red', hideNumbers: true })), asked }, { by: MOD, now: T0 + 8 * DAY });
    assert.deepStrictEqual(tie, { id: 'off', question: 'Best cake?', choices: ['Apple', 'Cocoa'], votes: 2, url: RESULT_URL, asked });
    assert.deepStrictEqual(v, { id: 'off', question: 'Run-off: Best cake?', choices: ['Apple', 'Cocoa'], days: 2, images: ['1.png', '3.png'], other: false, hideNumbers: true, color: 'red', guildId: 'g', channelId: 'votes', test: false, by: MOD, runoffOf: 'v1', startedAt: T0 + 8 * DAY, closesAt: T0 + 10 * DAY, messageId: null, ballots: {} });
    for (const question of [WORST_QUESTION, '👑'.repeat(100), `${'x'.repeat(190)} 👑👑👑👑`]) {
        const long = P.createRunoff(offerFor(tiedVote({ question })), { by: MOD, now: T0 }).question;
        assert.ok(long.length <= P.LIMITS.question && long.startsWith('Run-off: ') && long.endsWith('…') && long.isWellFormed(), long);
    }
    for (let n = 2; n <= 6; n++) {
        const choices = WORST_CHOICES.slice(0, n), images = SIX.slice(0, n);
        const r = P.createRunoff(offerFor({ ...votes(vote({ question: WORST_QUESTION, choices, images }), choices.map((_, i) => [String(i), i])), messageId: '1' }), { by: MOD, now: T0 });
        assert.strictEqual(r.tile, undefined, 'no Other, so no tile for it');
        for (const state of ['open', 'closed']) fits(P.render(r, { state }), `${n} pictures, ${state}`);
        assert.strictEqual(new Set([...JSON.stringify(P.render(r, { state: 'open' })).matchAll(/attachment:\/\/([^"]+)/g)].map((m) => m[1])).size, n, 'all of them are on it');
    }
});
/** Discord takes this as an ordinary message. */
function fitsPlain(payload, what) {
    const b = body(payload);
    assert.ok(b.content.length >= 1 && b.content.length <= 2000, `${what}: ${b.content.length} characters`);
    assert.strictEqual(b.flags & 4, 4, `${what}: without a preview`);
    for (const r of b.components || []) assert.ok(r.type === 1 && r.components.length === 1, what);
    for (const c of buttons(b)) assert.ok(c.label.length <= 80 && c.custom_id.length <= 100, what);
    pingsNobody(payload, what);
    return b;
}
test('the message to the officials: the question, who tied with how many votes, a link, one button; it fits with the longest words', () => {
    const b = fitsPlain(P.offerMessage(offerFor(tiedVote())), 'the offer');
    assert.ok(b.content.includes('“Best cake?”') && b.content.includes('Apple and Cocoa have 2 votes each') && b.content.includes(`(${RESULT_URL})`), b.content);
    assert.ok(b.content.includes(`<t:${(T0 + 14 * DAY) / 1000}:F>`), 'until when the button works');
    assert.deepStrictEqual(buttons(b).map((x) => [x.label, x.custom_id]), [['Vote again (2 days)', 'pv:off:again']]);
    assert.doesNotMatch(b.content, /test/i);
    assert.match(P.offerMessage(offerFor(tiedVote({ test: true }))).content, /🧪 This is a test/);
    const last = fitsPlain(P.offerMessage(offerFor(tiedVote({ runoffOf: 'v0' }))), 'after a run-off');
    assert.deepStrictEqual([buttons(last).length, /it is up to you to decide/.test(last.content)], [0, true]);
    const used = fitsPlain(P.offerMessage(offerFor(tiedVote()), P.text.runoff.by(MOD, LINK)), 'used');
    assert.deepStrictEqual([buttons(used).length, used.content.includes(`<@${MOD}> started the run-off: [go to the vote](${LINK})`)], [0, true]);
    const big = { ...votes(vote({ question: WORST_QUESTION, choices: WORST_CHOICES, images: SIX, test: true }), WORST_CHOICES.map((_, i) => [String(i), i])), messageId: '1' };
    fitsPlain(P.offerMessage(offerFor(big)), 'the longest');
    for (const m of [{ content: P.offerMessage(offerFor(big)).content }, { content: used.content }]) assert.ok(P.isOfferOf(m, { url: RESULT_URL }));
    assert.ok(!P.isOfferOf({ content: used.content }, { url: `${RESULT_URL}2` }) && !P.isOfferOf({ content: '' }, { url: RESULT_URL }));
});
test('the result with a line about the run-off is still the result of its own vote, and not of the run-off', () => {
    const v = tiedVote(), tied = { ...P.summary(v, v.closesAt), url: VOTE_URL }, again = 'https://discord.com/channels/g/votes/3';
    const b = fits(P.result({ ...tied, runoff: again, pictures: P.winnerPictures(v) }));
    assert.match(said(b), /A tie: Apple and Cocoa/);
    assert.ok(said(b).includes(`(${again})`));
    assert.deepStrictEqual([P.isResultOf(b, VOTE_URL), P.isResultOf(b, again), linkOf(b)], [true, false, VOTE_URL]);
    const big = worst((i) => fill(FILLS[i % FILLS.length]));
    fits(P.result({ ...P.summary(big, T0), url: `https://discord.com/channels/${'1'.repeat(19)}/${'2'.repeat(19)}/${'3'.repeat(19)}`, runoff: `https://discord.com/channels/${'1'.repeat(19)}/${'2'.repeat(19)}/${'4'.repeat(19)}`, pictures: SIX.map((name, i) => ({ name, label: WORST_CHOICES[i] })) }), 'the longest result');
});

/** A real vote with three pictures, closed as a tie of Apple and Cocoa. w.again() presses the button. */
async function tied({ command = START, files = pics(3), channel = 'admin', voters = [['1001', 0], ['1002', 2]], w = world() } = {}) {
    const isTest = command.startsWith('test');
    await w.say(command, { files, channel });
    for (const [userId, choice] of voters) await w.click(userId, choice, { isTest });
    await w.advance((voters.length + 5) * SECOND);
    w.first = w.vote(isTest);
    w.offerMessage = () => [...w.messages].reverse().find((m) => /^🤝 \*\*A tie/.test(m.body.content || ''));
    w.press2 = (by = ADMIN, more = {}) => w.press(by, `pv:${w.offerId}:again`, { on: w.offerMessage(), ...more });
    w.again = async (by, more) => { const i = w.press2(by, more); await i.done; await settle(); return i; };
    await w.say(`close ${isTest ? 'test' : 'real'}`);
    await settle();
    w.offerId = w.state().offers?.at(-1)?.id;
    return w;
}
const runoffs = (w) => w.messages.filter((m) => m.body.flags & V2 && !linkOf(m.body) && /^## 🖼️ Run-off: /.test(said(m.body)));

test('a tie: the officials get one message, the button starts the run-off, and message, result and history lead to it', async () => {
    const w = await tied({ command: 'start Best cake? | Apple | Berry | Cocoa' });
    assert.deepStrictEqual([inOffice(w).length, w.results().length, w.state().open.length], [1, 1, 0]);
    const m = w.offerMessage(), before = said(w.results()[0].body);
    assert.ok(m.body.content.includes('Apple and Cocoa have 1 vote each') && m.body.content.includes(`(${w.link(w.results()[0])})`), m.body.content);
    assert.match(before, /A tie: Apple and Cocoa/);
    await w.run(w.now + HOUR);
    assert.strictEqual(inOffice(w).length, 1, 'once');
    const i = await w.again(ADMIN);
    const post = runoffs(w)[0], v = w.vote();
    assert.deepStrictEqual([runoffs(w).length, post.channelId, v.messageId, v.closesAt - v.startedAt, v.by, v.runoffOf], [1, 'votes', post.id, 2 * DAY, ADMIN, w.first.id]);
    assert.deepStrictEqual([v.question, v.choices, v.other], ['Run-off: Best cake?', ['Apple', 'Cocoa'], false]);
    const behind = ['1.png', '3.png'].map((n) => `bytes behind https://cdn.invalid/attachments/${w.first.messageId}/${n}?ex=fresh`);
    assert.deepStrictEqual(post.files.map((f) => [f.name, String(f.bytes)]), [['1.png', behind[0]], ['3.png', behind[1]], ['board.webp', boardOf(behind)]], 'the pictures of the first vote, and a new board of these two');
    assert.deepStrictEqual(shownIn(post.body), [['board.webp']]);
    assert.deepStrictEqual(ids(fits(post.payload)), [`pv:${v.id}:0`, `pv:${v.id}:1`]);
    pingsNobody(post.payload);
    assert.deepStrictEqual([i.deferred, i.replies.length, i.replies[0].flags], [true, 1, ONLY_YOU]);
    assert.ok(heard(i).includes(w.link(post)));
    assert.deepStrictEqual([buttons(m.body).length, m.body.content.includes(`<@${ADMIN}> started the run-off: [go to the vote](${w.link(post)})`)], [0, true], m.body.content);
    const result = w.results()[0];
    assert.strictEqual(said(result.body).replace(`\n🔁 This tie goes to a run-off: [see the second vote](${w.link(post)})`, ''), before, 'one more line, and nothing else');
    assert.deepStrictEqual([linkOf(result.body), result.files.map((f) => f.name)], [w.link(w.posts()[0]), ['1.png', '3.png']]);
    assert.deepStrictEqual([w.state().offers, w.state().fixes], [[], []]);
    await w.click('1001', 1); await w.click('1002', 1);
    await w.run(w.now + 2 * DAY + MINUTE, 10 * MINUTE);
    assert.match(said(w.results()[1].body), /🏆 Cocoa wins/);
    assert.deepStrictEqual([w.results().length, inOffice(w).length, w.state().open.length, w.state().past.length], [2, 1, 0, 2]);
    const list = await w.say('history');
    assert.match(list, /\*\*1\.\*\* .*Run-off: Best cake\?.*🏆 Cocoa[^]*\*\*2\.\*\* .*\*\*Best cake\?\*\*.*a tie: Apple and Cocoa/);
    assert.ok((await w.say('history 2')).includes(w.link(post)), 'shown again, it leads to the run-off as well');
});
test('hidden numbers, color and "no private messages" go along into the run-off', async () => {
    const w = await panelled('new Best cake? | Apple | Berry | Cocoa', pics(3));
    await w.use('color', { values: ['blue'] }); await w.use('options', { values: ['other', 'hide', 'call'] }); await w.use('start');
    await w.click('1001', 0); await w.click('1002', 1); await w.say('close real');
    await w.press(ADMIN, buttons(inOffice(w)[0].body)[0].custom_id, { on: inOffice(w)[0] }).done;
    const v = w.vote();
    assert.deepStrictEqual([v.color, v.hideNumbers, v.dms, v.other, v.lastCall], ['blue', true, false, false, undefined]);
    assert.match(said(runoffs(w)[0].body), /The numbers appear when it closes/);
});
test('no tie, or a tie with Other alone: nobody is asked', async () => {
    for (const list of [[], [['1001', 0]], [['1001', 0], ['1002', 0], ['1003', 1]]]) {
        const w = await tied({ voters: list });
        await w.run(w.now + HOUR);
        assert.deepStrictEqual([inOffice(w).length, w.results().length, 'offers' in w.state()], [0, 1, false], JSON.stringify(list));
    }
    const w = await opened();
    await w.click('1001', 0); await w.idea('1002', 'Plum'); await w.say('close real'); await w.run(w.now + HOUR);
    assert.deepStrictEqual([inOffice(w).length, 'offers' in w.state()], [0, false]);
    assert.match(said(w.results()[0].body), /A tie: Apple and Other/);
});
test('only officials can press it, and a role can be taken away', async () => {
    const w = await tied();
    w.allowed = (id) => id === ADMIN;
    const i = await w.again('1001');
    assert.deepStrictEqual([i.replies.length, i.replies[0].flags, i.deferred, w.state().open.length], [1, ONLY_YOU, false, 0]);
    assert.match(heard(i), /Only officials/);
    await w.again(ADMIN);
    assert.strictEqual(runoffs(w).length, 1);
});
test('two officials press in the same second, and one presses again later: one run-off, and each is told where it is', async () => {
    const w = await tied();
    const both = [w.press2(ADMIN), w.press2('9003'), w.press2(ADMIN)];
    await Promise.all(both.map((i) => i.done)); await settle();
    assert.deepStrictEqual([runoffs(w).length, w.state().open.length, w.vote().by], [1, 1, ADMIN]);
    for (const i of both) assert.ok(heard(i).includes(w.link(runoffs(w)[0])), heard(i));
    assert.ok(w.offerMessage().body.content.includes(`<@${ADMIN}> started`));
    assert.match(heard(await w.again('9003')), /already/);
    await w.say('close real');
    assert.match(heard(await w.again('9003')), /already/, 'also when the run-off is over');
    assert.strictEqual(runoffs(w).length, 1);
});
test('the answer to the post of the run-off gets lost: found again, one run-off', async () => {
    const w = await tied();
    w.onSend = (phase, _, id) => { if (phase === 'after' && id === 'votes') throw unavailable(); };
    await quietly(() => w.again());
    w.onSend = null;
    assert.deepStrictEqual([runoffs(w).length, w.vote().messageId, w.state().offers.length], [1, runoffs(w)[0].id, 0]);
    assert.strictEqual(buttons(w.offerMessage().body).length, 0);
});
for (const arrived of [true, false]) {
    test(`Discord goes silent while the run-off starts and its post ${arrived ? 'did' : 'did not'} arrive: pressing on never makes a second one`, async () => {
        const w = await tied();
        const sends = w.sends;
        w.onSend = (phase) => { if (phase === (arrived ? 'after' : 'before')) { w.onGet = () => { throw unavailable(); }; throw unavailable(); } };
        assert.match(heard(await quietly(() => w.again())), FAILED);
        w.onSend = null;
        w.now += 10 * MINUTE;
        assert.match(heard(await quietly(() => w.again())), FAILED);
        assert.strictEqual(w.sends - sends, 1, 'nothing is sent while that is unknown');
        assert.strictEqual(w.state().offers.length, 1, 'the offer stays');
        w.onGet = null;
        await w.again();
        assert.deepStrictEqual([runoffs(w).length, w.state().open.length, w.state().offers.length], [1, 1, 0]);
    });
}
test('stopped before or after every single save, and at every single call to Discord, from the closing to the open run-off: one question, one run-off, everything leads to it', async () => {
    const way = async (harm, what) => {
        const w = await opened({}, START, pics(3));
        await w.click('1001', 0); await w.click('1002', 2); await w.advance(20 * SECOND);
        harm(w);
        const waiting = () => Boolean(w.breakAt) || Boolean(w.killAt && w.saves < w.killAt.save);
        const back = async () => { if (!w.dead) return; w.killAt = null; w.now += 5 * MINUTE; w.restart(); };
        const offer = () => [...inOffice(w), ...w.in('admin')].filter((m) => /^🤝/.test(m.body.content || ''));
        await quietly(async () => {
            await w.say('close real').catch((e) => { if (!w.dead) throw e; });
            await back();
            if (w.vote() && !w.vote().closing) await w.say('close real').catch((e) => { if (!w.dead) throw e; });   // stopped before the closing was saved
            for (let k = 0; k < 12; k++) { await back(); await w.run(w.now + MINUTE); }
            for (let k = 0; k < 4 && !runoffs(w).length; k++) {
                if (w.state().open.length) await w.run(w.now + 10 * MINUTE);
                const m = offer().find((x) => buttons(x.body).length);
                assert.ok(m, `${what}: nobody was asked`);
                await w.press(ADMIN, buttons(m.body)[0].custom_id, { on: m }).done;
                await settle(); await back();
            }
            for (let k = 0; k < 12; k++) { await w.run(w.now + 5 * MINUTE); await back(); }
        });
        const [m, ...more] = offer(), result = w.results()[0];
        assert.deepStrictEqual([more.length, runoffs(w).length, w.results().length, w.state().open.length, w.state().past.length], [0, 1, 1, 1, 1], what);
        const url = w.link(runoffs(w)[0]);
        assert.deepStrictEqual([buttons(m.body).length, m.body.content.includes(url), said(result.body).includes(url), w.state().offers, w.state().fixes], [0, true, true, [], []], what);
        return !waiting();
    };
    for (const when of ['before', 'after']) { let save = 1; while (await way((w) => { w.killAt = { save: w.saves + save, when }; }, `stopped ${when} save ${save}`)) save++; assert.ok(save > 9, `${save - 1} saves`); }
    for (const when of ['before', 'after']) for (const stop of [false, true]) {
        let broke = 0;
        for (let call = 1; call < 30; call++) if (await way((w) => { w.breakAt = { call: w.calls + call, when, stop }; }, `call ${call}, ${when}, ${stop ? 'stopped' : 'an error'}`)) broke++;
        assert.ok(broke > 7, `${broke} calls, ${when}`);
    }
});
test('the post of the first vote is gone, or a picture on it: that is said, the button goes, and nothing is posted', async () => {
    for (const harm of [(w) => w.messages.splice(w.messages.findIndex((m) => m.id === w.first.messageId), 1), (w) => { const m = w.posts()[0]; m.body = JSON.parse(JSON.stringify(m.body).replaceAll('3.png', '4.png')); }]) {
        const w = await tied();
        harm(w);
        assert.match(heard(await w.again()), /pictures with it/);
        assert.deepStrictEqual([runoffs(w).length, w.state().open, w.state().offers], [0, [], []]);
        assert.deepStrictEqual([buttons(w.offerMessage().body).length, /pictures with it/.test(w.offerMessage().body.content)], [0, true]);
        assert.match(heard(await w.again()), /does not work anymore/);
    }
});
test('the pictures fail to load: that is said, the offer stays, and the next press works', async () => {
    const w = await tied();
    w.onDownload = () => { throw new Error('a picture could not be downloaded (503)'); };
    assert.match(heard(await quietly(() => w.again())), FAILED);
    assert.deepStrictEqual([w.state().offers.length, buttons(w.offerMessage().body).length, w.state().open], [1, 1, []]);
    w.onDownload = null;
    await w.again();
    assert.strictEqual(runoffs(w).length, 1);
});
test('another real vote was opened meanwhile: that one has to close first, the button stays and works after it', async () => {
    const w = await tied();
    await w.say('start Best pie? | A | B', { files: [pic()] });
    const other = w.posts().at(-1), i = await w.again();
    assert.ok(heard(i).includes(w.link(other)) && /close first/.test(heard(i)), heard(i));
    assert.deepStrictEqual([runoffs(w).length, w.state().offers.length, buttons(w.offerMessage().body).length], [0, 1, 1]);
    await w.say('close real');
    await w.again();
    assert.strictEqual(runoffs(w).length, 1);
    assert.match(await w.say(START, { files: [pic()] }), /already an open/, 'and the run-off is a real vote like any other');
});
test('the other vote is open longer than the button works: the answer says so and what to do, and the message does not claim that nobody pressed', async () => {
    const w = await tied(), end = w.state().offers[0].at + 7 * DAY;
    await w.say('start Best pie? | A | B | 6 days', { files: [pic()] });
    assert.match(heard(await w.again()), /This button keeps working until <t:/);
    await w.say('cancel real');
    w.now += HOUR;
    await w.say('start Best pie? | A | B', { files: [pic()] });
    const text = heard(await w.again());
    assert.ok(/only works until [^]* open for longer/.test(text) && text.includes(`<t:${end / 1000}:F>`) && /`!picvote close real`[^]*`!picvote new`/.test(text) && !/keeps working/.test(text), text);
    await w.run(end + HOUR, HOUR);
    assert.match(w.offerMessage().body.content, /⌛ The 7 days are over, so there is no run-off\.$/);
    assert.doesNotMatch(w.offerMessage().body.content, /Nobody/);
    const t = { ...vote({ test: true }), closesAt: end };
    assert.match(P.text.runoff.waits(t, LINK, { at: end - 7 * DAY }), /Another test vote[^]*`!picvote close test`/, 'closing in the same second is too late');
});
test('the button works for 7 days, also across restarts; then the message says so, and whoever still presses is told', async () => {
    const w = await tied();
    await w.run(w.now + 7 * DAY - 2 * HOUR, HOUR);
    await w.boot();
    const v = await tied();
    v.now += 7 * DAY - MINUTE; v.restart();
    await v.again();
    assert.strictEqual(runoffs(v).length, 1, 'on the last day');
    assert.strictEqual(w.state().offers.length, 1);
    await w.run(w.now + 4 * HOUR, 30 * MINUTE);
    assert.deepStrictEqual([w.state().offers, buttons(w.offerMessage().body).length, w.state().fixes], [[], 0, []]);
    assert.match(w.offerMessage().body.content, /⌛ The 7 days are over, so there is no run-off/);
    assert.match(heard(await w.again()), /does not work anymore/);
    const late = await tied();
    late.now += 7 * DAY; late.restart();
    assert.match(heard(await late.again()), /does not work anymore/, 'before the timer noticed');
    assert.deepStrictEqual([runoffs(w).length, runoffs(late).length], [0, 0]);
});
test('pressed just before the 7 days are up, however long the pictures take: it counts', async () => {
    const w = await tied();
    w.now += 7 * DAY - SECOND; w.restart();
    const go = [];
    w.onDownload = () => new Promise((done) => { go.push(done); });
    const i = w.press2();
    await settle();
    w.now += 10 * SECOND;
    w.desk.tick(); await settle();
    assert.strictEqual(go.length, 2, 'both pictures are on their way');
    w.onDownload = null; go.forEach((done) => done()); await i.done; await settle(); await settle();
    assert.strictEqual(runoffs(w).length, 1);
    for (const m of [w.offerMessage(), w.results()[0]]) assert.ok(said(m.body).includes(w.link(runoffs(w)[0])), said(m.body));
});
test('the run-off ties as well: a tie is a tie, the officials read that they decide, and there is no other button', async () => {
    const w = await tied();
    await w.again();
    await w.click('1001', 0); await w.click('1002', 1); await w.say('close real'); await w.run(w.now + 8 * DAY, HOUR);
    assert.match(said(w.results()[1].body), /A tie: Apple and Cocoa/);
    assert.strictEqual(inOffice(w).length, 2);
    const m = inOffice(w)[1];
    assert.deepStrictEqual([buttons(m.body).length, /The run-off is a tie too[^]*up to you to decide/.test(m.body.content), m.body.content.includes(w.link(w.results()[1]))], [0, true, true], m.body.content);
    assert.deepStrictEqual([w.state().offers, w.state().open], [[], []]);
});
test('the run-off is cancelled, or its post deleted: neither the first result nor the message to the officials leads to it any more', async () => {
    const removed = /\n🗑️ The run-off was removed without a result\. `!picvote new` with the pictures sets up another one\.$/;
    for (const end of ['cancel', 'delete', 'cancel while that message cannot be changed']) {
        const w = await tied(), before = said(w.results()[0].body), tie = w.offerMessage().body.content.split('\n').slice(0, 2);
        if (/while/.test(end)) w.onEdit = (when, id) => { if (id === w.offerMessage().id) throw unavailable(); };
        await quietly(() => w.again());
        assert.notStrictEqual(said(w.results()[0].body), before);
        const link = w.link(runoffs(w)[0]);
        if (end === 'delete') { w.messages.splice(w.messages.indexOf(runoffs(w)[0]), 1); await w.run(w.now + 2 * HOUR); }
        else await quietly(() => w.say('cancel real'));
        await settle();
        w.onEdit = null;
        if (/while/.test(end)) { await w.boot(); await w.run(w.now + 5 * MINUTE); }
        assert.deepStrictEqual([said(w.results()[0].body), w.state().open, w.state().fixes, 'runoff' in w.state().past[0]], [before, [], [], false], end);
        const { content } = w.offerMessage().body;
        assert.deepStrictEqual([removed.test(content), content.includes(link), buttons(w.offerMessage().body).length, content.split('\n').slice(0, 2)], [true, false, 0, tie], `${end}: ${content}`);
        assert.match(heard(await w.again()), /does not work anymore/);
    }
    const t = await tied({ command: 'test Trial? | A | B | C', channel: 'lab' });
    await t.again();
    assert.match(t.offerMessage().body.content, /started the run-off/);
    await t.say('cancel test');
    await settle();
    assert.match(t.offerMessage().body.content, /🗑️ The run-off was removed without a result\.[^]*🧪 This is a test/);
    assert.doesNotMatch(t.offerMessage().body.content, /started the run-off/);
});
test('the run-off closes in the ordinary way: the message to the officials still leads to it', async () => {
    const w = await tied();
    await w.again(); await w.click('1001', 0); await w.say('close real'); await w.run(w.now + HOUR);
    assert.ok(w.offerMessage().body.content.endsWith(`started the run-off: [go to the vote](${w.link(runoffs(w)[0])})`));
    assert.doesNotMatch(JSON.stringify(w.state().past), /"tie"|"asked"/);
});
test('hide on the first result keeps the line about the run-off, and that line never brings a hidden idea back', async () => {
    const w = await opened({}, START, pics(3));
    await w.click('1001', 0); await w.click('1002', 2); await w.idea('1003', 'Rude words');
    await w.click('1004', 0); await w.click('1005', 2);
    await w.say('close real');
    w.offerMessage = () => inOffice(w)[0];
    const press = w.press(ADMIN, buttons(inOffice(w)[0].body)[0].custom_id, { on: inOffice(w)[0] });
    const hidden = w.say('hide 1003', { from: MOD });
    await Promise.all([press.done, hidden]); await w.run(w.now + 5 * MINUTE);
    const text = said(w.results()[0].body);
    assert.deepStrictEqual([text.includes('Rude'), text.includes(w.link(runoffs(w)[0])), w.disk.includes('Rude')], [false, true, false], text);
});
test('hide while the line about the run-off is on its way to the result: the idea stays off, however late that change arrives', async () => {
    const w = await opened({}, START, pics(3));
    await w.click('1001', 0); await w.click('1002', 2); await w.idea('1003', 'Rude words');
    await w.click('1004', 0); await w.click('1005', 2);
    await w.say('close real');
    const id = w.results()[0].id, real = w.client.channels.fetch;
    let go;
    w.client.channels.fetch = async (where) => {
        const c = await real(where);
        return { ...c, messages: { ...c.messages, edit: async (mid, payload) => { if (mid === id && !go) await new Promise((done) => { go = done; }); return c.messages.edit(mid, payload); } } };
    };
    await w.press(ADMIN, buttons(inOffice(w)[0].body)[0].custom_id, { on: inOffice(w)[0] }).done;
    for (let k = 0; k < 5; k++) await settle();
    assert.ok(go, 'the change is on its way');
    await w.say('hide 1003', { from: MOD });
    assert.doesNotMatch(said(w.results()[0].body), /Rude/);
    go(); for (let k = 0; k < 5; k++) await settle();
    const text = said(w.results()[0].body);
    assert.deepStrictEqual([/Rude/.test(text), text.includes(w.link(runoffs(w)[0]))], [false, true], text);
});
test('Discord never answers when the first result or the message to the officials is changed: the run-off closes on time all the same', async () => {
    const w = await tied(), late = [w.results()[0].id, w.offerMessage().id], real = w.client.channels.fetch;
    w.client.channels.fetch = async (where) => { const c = await real(where); return { ...c, messages: { ...c.messages, edit: (mid, payload) => (late.includes(mid) ? new Promise(() => {}) : c.messages.edit(mid, payload)) } }; };
    await w.again();
    await w.click('1001', 1);
    const end = w.vote().closesAt;
    await w.run(end, 10 * MINUTE);
    assert.deepStrictEqual([w.results().length, w.results()[1].at], [2, end]);
});
test('the result cannot be changed for a while: the run-off is open all the same, and the line follows; after a day it is left, with one line in the log', async () => {
    const w = await tied(), id = w.results()[0].id;
    w.onEdit = (when, mid) => { if (when === 'before' && mid === id) throw unavailable(); };
    await quietly(() => w.again());
    assert.strictEqual(runoffs(w).length, 1);
    await quietly(() => w.run(w.now + 3 * HOUR));
    w.onEdit = null;
    await w.run(w.now + HOUR);
    assert.ok(said(w.results()[0].body).includes(w.link(runoffs(w)[0])));

    const v = await tied(), where = v.results()[0].id;
    let tries = 0;
    v.onEdit = (when, mid) => { if (when === 'before' && mid === where) { tries++; throw unavailable(); } };
    await quietly(() => v.again());
    const reports = v.reports.length;
    await quietly(() => v.run(v.now + 30 * HOUR, 10 * MINUTE));
    const lines = v.reports.slice(reports).filter((r) => /could not be changed/.test(r));
    assert.deepStrictEqual([lines.length, tries < 40, v.state().fixes], [1, true, []], `${tries} tries, ${v.reports.join('\n')}`);
});
test('a test vote that ties: the offer goes into its own channel, says that it is a test, and starts a test vote; the real one is not touched', async () => {
    const real = await opened({}, 'start Real one? | A | B');
    await real.click('1001', 0);
    const w = await tied({ command: 'test Trial? | Apple | Berry | Cocoa', channel: 'lab', w: real });
    assert.deepStrictEqual([inOffice(w).length, w.in('lab').filter((m) => /^🤝/.test(m.body.content || '')).length], [0, 1]);
    assert.match(w.offerMessage().body.content, /🧪 This is a test/);
    await w.again();
    const v = w.vote(true);
    assert.deepStrictEqual([v.question, v.channelId, v.test, runoffs(w)[0].channelId], ['Run-off: Trial?', 'lab', true, 'lab']);
    assert.match(said(runoffs(w)[0].body), /🧪 This is a test/);
    assert.match(w.offerMessage().body.content, /started the run-off[^]*🧪 This is a test/);
    await w.click('1001', 0, { isTest: true }); await w.click('1002', 1, { isTest: true });
    await w.say('close test'); await w.run(w.now + MINUTE);
    assert.strictEqual(w.in('lab').filter((m) => /The run-off is a tie too[^]*🧪/.test(m.body.content || '')).length, 1);
    assert.deepStrictEqual([w.vote().question, w.tally().total, w.state().past, inOffice(w).length, inGeneral(w).length], ['Real one?', 1, [], 0, 0]);
});
test('the message to the officials: a lost answer, a restart or a channel that is down make neither two nor none', async () => {
    const quick = async (harm, after = HOUR) => {
        const w = await opened({}, START, pics(3));
        await w.click('1001', 0); await w.click('1002', 2);
        await quietly(async () => { harm(w); await w.say('close real').catch(() => {}); await settle(); if (w.dead) w.restart(); w.now += 10 * MINUTE; });
        w.onSend = w.onGet = null;
        await quietly(() => w.run(w.now + after));
        return w;
    };
    for (const [what, harm] of [
        ['the answer is lost', (w) => { w.onSend = (phase, p, id) => { if (id === 'office' && phase === 'after') throw unavailable(); }; }],
        ['stopped right after it went out', (w) => { w.onSend = (phase, p, id) => { if (id === 'office' && phase === 'after') { w.dead = true; throw killed(); } }; }],
        ['both channels down', (w) => { w.onSend = (phase, p, id) => { if (id !== 'votes') throw unavailable(); }; }],
    ]) {
        const w = await quick(harm);
        assert.deepStrictEqual([inOffice(w).length, w.in('admin').length, w.results().length, w.state().offers.length], [1, 0, 1, 1], what);
        assert.strictEqual(w.state().offers[0].asked.messageId, inOffice(w)[0].id, what);
    }
    const gone = await opened({}, START, pics(3));
    gone.exists.delete('office');
    await gone.click('1001', 0); await gone.click('1002', 2);
    await gone.say('close real'); await settle();
    assert.deepStrictEqual([gone.in('admin').length, gone.state().offers[0].asked.channelId], [1, 'admin'], 'the other channel');
});
test('the officials cannot be asked for a whole day: few tries, one line in the log, nothing else is held up', async () => {
    const w = await opened({}, START, pics(3));
    await w.click('1001', 0); await w.click('1002', 2); await w.advance(MINUTE);
    let tries = 0;
    w.onSend = (phase, p, id) => { if (id !== 'votes' && id !== 'general') { tries++; throw unavailable(); } };
    await quietly(() => w.say('close real'));
    assert.strictEqual(w.results().length, 1);
    const reports = w.reports.length;
    await quietly(() => w.run(w.now + 40 * HOUR, 10 * MINUTE));
    const said1 = w.reports.slice(reports).filter((r) => !/result sent to/.test(r));
    assert.deepStrictEqual([said1.length, w.state().offers], [1, []], said1.join('\n'));
    assert.match(said1[0], /did not get through to the officials/);
    assert.ok(tries <= 80, `${tries} tries`);
    await w.say(START, { files: [pic()] });
    assert.strictEqual(w.state().open.length, 1);
});
test('the button is pressed before the bot knows that its message arrived: one run-off, and that message changes too', async () => {
    const w = await opened({}, START, pics(3));
    await w.click('1001', 0); await w.click('1002', 2);
    w.onSend = (phase, p, id) => { if (id === 'office' && phase === 'after') throw unavailable(); };
    await quietly(() => w.say('close real')); await settle();
    w.onSend = null;
    const m = inOffice(w)[0];
    assert.strictEqual(w.state().offers[0].asked, undefined);
    await w.press(ADMIN, buttons(m.body)[0].custom_id, { on: m }).done; await settle();
    await w.run(w.now + 10 * MINUTE);
    assert.deepStrictEqual([runoffs(w).length, inOffice(w).length, buttons(m.body).length], [1, 1, 0]);
    await w.say('cancel real'); await settle();
    assert.match(m.body.content, /run-off was removed/, 'the press said where that message is');
});
test('the run-off cannot be saved: nothing is posted, the offer stays; the expired press still counts, once', async () => {
    const w = await tied();
    w.saveWorks = false;
    assert.match(heard(await quietly(() => w.again())), FAILED);
    w.saveWorks = true;
    assert.deepStrictEqual([runoffs(w).length, w.state().offers.length], [0, 1]);
    await quietly(() => w.again(ADMIN, { expired: true }));
    assert.deepStrictEqual([runoffs(w).length, w.state().offers.length], [1, 0]);
});
test('the result of the run-off gets lost on its way: it is found again, and the first result, which leads there too, is not taken for it', async () => {
    const w = await tied();
    await w.again();
    await w.click('1001', 1);
    w.onSend = (phase, p, id) => { if (id === 'votes' && phase === 'before') throw unavailable(); };
    await quietly(() => w.say('close real'));
    w.onSend = null;
    await w.run(w.now + 10 * MINUTE);
    assert.deepStrictEqual([w.results().length, w.state().past.length], [2, 2]);
    assert.match(said(w.results()[1].body), /Cocoa wins/);
    assert.strictEqual(w.state().past[1].resultId, w.results()[1].id);
});

// ── Changing an open vote ───────────────────────────────────────────────────

const typedFor = (question, ...choices) => ({ question, choices: choices.join('\n') });
const moreDays = (v, days, now = T0) => P.addDays(v, days, { seen: v.changes || 0, now });
const newWords = (v, question, choices, more = {}) => P.reword(v, { ...typedFor(question, ...choices), seen: v.changes || 0, now: T0 + HOUR, ...more });

test('other words: the votes stay where they are, and the post says so only if there was a vote before', () => {
    const v = frozen({ ...votes(vote(), [['1', 0], ['2', 2], ['3', 'other', 'Plum']]), messageId: '7', letters: { 1: { n: 1, channelId: 'dm-1', messageId: '9' }, 2: { n: 2 } } });
    const { vote: after, why } = newWords(v, ' Best  pie? ', ['Apple pie', 'Berry', 'Cocoa pie']);
    assert.strictEqual(why, undefined);
    assert.deepStrictEqual([after.question, after.choices, after.reworded, after.changes, after.changedAt], ['Best pie?', ['Apple pie', 'Berry', 'Cocoa pie'], [CHOICES], 1, T0 + HOUR]);
    assert.deepStrictEqual([after.ballots, after.id, after.messageId, after.closesAt], [v.ballots, v.id, v.messageId, v.closesAt]);
    assert.deepStrictEqual(after.letters, { 1: { n: 0, channelId: 'dm-1', messageId: '9' }, 2: { n: 2 } }, 'a message that is out needs the new words, one that is not is written with them anyway');
    assert.deepStrictEqual(P.tally(after).rows.map((r) => [r.label, r.votes]), [['Apple pie', 1], ['Berry', 0], ['Cocoa pie', 1], ['Other', 1]]);
    const note = /An official changed the wording after the first votes were in/;
    for (const state of ['open', 'closed']) assert.match(said(P.render(after, { state })), note);
    assert.doesNotMatch(said(P.render(v, { state: 'open' })), note);
    const early = newWords(vote(), 'Best pie?', CHOICES).vote;
    assert.ok(!('reworded' in early));
    assert.doesNotMatch(said(P.render(early, { state: 'open' })), note, 'nobody had voted');
    const back = newWords(after, 'Best cake?', CHOICES).vote;
    assert.match(said(P.render(back, { state: 'open' })), note, 'it was changed, also when it is changed back');

    // Whoever reads the result or their own message has to know it as well, not only who looks at the old post.
    const summary = P.summary(after, after.closesAt), letter = P.voteLetter(after, '1', { url: VOTE_URL, off: false });
    assert.strictEqual(summary.reworded, true, 'only that it was changed, without the old names');
    for (const [what, payload] of [['result', P.result({ ...summary, url: VOTE_URL })], ['own message', letter], ['private result', P.resultLetter(mailing(after), {})]]) assert.match(said(payload), note, what);
    assert.match(said(letter), /You voted for \*\*Apple pie\*\*\.\nYou can change it until/);
    for (const x of [v, early]) for (const payload of [P.result({ ...P.summary(x, x.closesAt), url: VOTE_URL }), P.resultPayload(x, VOTE_URL, []), ...(x === v ? [P.voteLetter(x, '1', { url: VOTE_URL, off: false }), P.resultLetter(mailing(x), {})] : [])]) assert.doesNotMatch(said(payload), note);
    assert.ok(!('reworded' in P.summary(early, early.closesAt)));
});
test('two names cannot change places under the votes: not in one step, not in several, not with unseen characters', () => {
    const v = { ...votes(vote(), [['1', 0], ['2', 0], ['3', 1]]), messageId: '7' };
    const step = (from, ...choices) => { const { vote: made, why } = newWords(from, 'Best cake?', choices); assert.ok(made, why); return made; };
    const refused = (from, choices, pattern) => { const { vote: made, why } = newWords(from, 'Best cake?', choices); assert.strictEqual(made, undefined, choices.join()); assert.match(why, pattern); };
    const once = step(v, 'Apple (A)', 'Berry (B)', 'Cocoa');
    refused(once, ['Berry', 'Apple', 'Cocoa'], /Another choice was called “Berry” when people voted/);
    refused(once, ['Apple (A)', 'apple', 'Cocoa'], /was called “apple”/);
    const twice = step(once, 'X', 'Y', 'Z');
    refused(twice, ['berry', 'Y', 'Z'], /was called “berry”/);
    refused(twice, ['X', 'Apple (A)', 'Z'], /was called “Apple \(A\)”/, 'a name from in between: people could vote under that one too');
    assert.deepStrictEqual(step(twice, ...CHOICES).choices, CHOICES, 'back to their own names is fine');
    assert.ok(step(step(twice, 'X', 'Y', 'Cherry'), 'X', 'Y', 'Cocoa'));
    // Zero width space, soft hyphen, word joiner, a blank that is a letter, and a mark that shows nothing by itself.
    for (const unseen of ['\u200b', '\u00ad', '\u2060', '\u3164', '\ufe0f', '\u200d']) {
        refused(v, [`Berry${unseen}`, `Apple${unseen}`, 'Cocoa'], /stay in their order/);
        refused(v, ['Apple', `Be${unseen}rry`, `Ber${unseen}ry`], /are the same/);
        refused(once, [`${unseen}Berry`, 'Berry (B)', 'Cocoa'], /when people voted/);
    }
    const early = step(vote(), 'Apple (A)', 'Berry (B)', 'Cocoa');
    assert.deepStrictEqual(step(early, 'Berry', 'Apple', 'Cocoa').choices, ['Berry', 'Apple', 'Cocoa'], 'nobody had voted, so nothing can be under the wrong name');
    assert.ok(newWords({ ...v, choices: ['❤', '❤\ufe0f'] }, 'Q', ['❤', 'Heart']).vote, 'a name that stays as it is stands in nobody\'s way');
});
test('parseStart: two choices that look the same are the same, whatever unseen characters are in them', () => {
    assert.strictEqual(P.parseStart('Q | Thor | Th\u200bor').reason, 'twice');
    assert.deepStrictEqual(P.parseStart('Q | 👨‍👩‍👧 | 👨‍👩‍👦').choices, ['👨‍👩‍👧', '👨‍👩‍👦']);
});
test('what is not possible when changing the words, and why', () => {
    const v = { ...votes(vote(), [['1', 0]]), messageId: '7' };
    const no = (question, choices, pattern, from = v, more) => {
        const { why, vote: made } = newWords(from, question, choices, more);
        assert.strictEqual(made, undefined, choices.join());
        assert.match(why, pattern);
    };
    no('Q', ['A', 'B'], /has 3 choices, and there are 2/);
    no('Q', ['A', 'B', 'C', 'D'], /there are 4/);
    no('Q', [...CHOICES, 'New one'], /The number has to stay the same/);
    no('Best cake?', CHOICES, /already/);
    no('Q', ['Berry', 'Apple', 'Cocoa'], /stay in their order/);
    no('Q', ['Cherry', 'apple', 'Cocoa'], /stay in their order/, v);
    no('', CHOICES, /question/i);
    no('x'.repeat(201), CHOICES, /200/);
    no('Q', ['A', 'x'.repeat(61), 'C'], /60/);
    no('Q', ['A', 'a', 'C'], /are the same/);
    no('Q', CHOICES, /changed while you were typing/, v, { seen: 3 });
    no('Q', ['A', 'B', 'Other'], /this vote has none/, { ...v, other: false });
    assert.strictEqual(newWords(v, 'Q', ['Berry pie', 'Apple pie', 'Cocoa']).why, undefined, 'only the same words elsewhere can be recognized');
    assert.strictEqual(newWords(v, 'Q', ['APPLE', 'Berry', 'Cocoa']).vote.choices[0], 'APPLE');
    assert.deepStrictEqual(newWords(v, 'Q', ['A', 'B', 'C', 'Other']).vote.choices, ['A', 'B', 'C'], 'the button is there anyway');
    assert.ok(newWords({ ...v, choices: ['A', 'B'], other: false, images: ['1.png'] }, 'Q', ['A', 'C']).vote);
});
test('more days: only the ones on offer, and never more than 14 days from now', () => {
    const v = vote({ days: 7 });
    for (const days of [1, 2, 3, 7]) assert.strictEqual(moreDays(v, days).vote.closesAt, T0 + (7 + days) * DAY);
    for (const days of [0, -1, 4, 14, NaN, undefined, '1']) assert.ok(moreDays(v, days).why, String(days));
    assert.ok(moreDays(vote({ days: 14 }), 1).why.includes(`<t:${(T0 + 14 * DAY) / 1000}:F>`));
    assert.match(moreDays(vote({ days: 8 }), 7).why, /no days were added\. A vote can close at most 14 days from today/);
    assert.ok(moreDays(vote({ days: 8 }), 7, T0 + DAY).vote, 'a day later there is room for it');
    assert.deepStrictEqual(moreDays(v, 1).vote.reworded, undefined, 'more days are no other words');
    const later = moreDays(v, 1).vote;
    for (const seen of [0, 2, NaN, undefined]) {
        const { why, stale, vote: made } = P.addDays(later, 1, { seen, now: T0 });
        assert.deepStrictEqual([made, stale, why.includes(`<t:${(T0 + 8 * DAY) / 1000}:F>`)], [undefined, true, true], 'picked on a panel that shows an older state of the vote');
    }
});
test('words that are refused come back with the answer, to copy: whole, in blocks of their own, and it fits a message', () => {
    const v = { ...worst(() => 'x'), changes: 3, messageId: '1' };
    const answer = (question, choices, seen = 3) => P.reword(v, { question, choices, seen, now: T0 }).why;
    const typed = `${WORST_CHOICES.slice(0, 5).join('\n')}\n${'y'.repeat(61)}`;
    assert.ok(answer('New question?', typed).endsWith(`:\n\`\`\`\nNew question?\n\`\`\`\n\`\`\`\n${typed}\n\`\`\``), answer('New question?', typed));
    assert.ok(answer('  ', 'A\nB').endsWith(':\n```\nA\nB\n```'), 'no empty block');
    assert.strictEqual(answer('Q ``` <@1>', 'A').split('```').length, 5, 'nothing typed can end its block');
    for (const [question, choices, seen] of [['Q'.repeat(200), 'x'.repeat(1000)], ['Q'.repeat(200), 'x\n'.repeat(500)], ['Q'.repeat(200), 'x\n'.repeat(500), 1], ['Q'.repeat(900), 'x'.repeat(9000)]]) assert.ok(answer(question, choices, seen).length <= 2000);
    assert.doesNotMatch(answer(v.question, v.choices.join('\n')), /```/, 'the words it has already are in the box anyway');
});
test('the box and the panel fit Discord with 6 long choices, and hold the words the vote has now', () => {
    const v = { ...worst(() => 'x'), changes: 12, messageId: '1' };
    const modal = P.rewordModal(v), boxes = modal.components.map((l) => l.component || l.components[0]);
    assert.ok(modal.title.length <= 45 && modal.custom_id.length <= 100 && modal.components.length <= 5);
    assert.strictEqual(modal.custom_id, `pv:${v.id}:rewords:12`);
    assert.deepStrictEqual(boxes.map((b) => b.value), [v.question, v.choices.join('\n')]);
    for (const b of boxes) assert.ok(b.value.length <= b.max_length && b.max_length <= 4000 && (!b.placeholder || b.placeholder.length <= 100), JSON.stringify(b));
    for (const l of modal.components) assert.ok(l.label.length <= 45 && (!l.description || l.description.length <= 100), l.label);
    const big = body(P.editPanel(v, { url: `https://discord.com/channels/${'1'.repeat(19)}/${'2'.repeat(19)}/${'3'.repeat(19)}`, done: P.text.edit.savedDays({ test: true }) }));
    assert.ok(big.content.length <= 2000, String(big.content.length));
    for (const c of WORST_CHOICES) assert.ok(big.content.includes(c));
    const many = { ...v, ballots: {} };
    assert.ok(P.changesOf(many, { ...many, question: '👑'.repeat(100), choices: many.choices.map(() => '🍓'.repeat(30)), closesAt: many.closesAt + DAY }).length <= 1500, 'bot.js cuts a line for the log at 1,900 characters');
    fits(P.render({ ...v, reworded: [WORST_CHOICES] }, { state: 'open' }), 'the longest vote with that sentence');
    fits(P.result({ ...P.summary({ ...v, reworded: [WORST_CHOICES] }, T0), test: true, url: VOTE_URL, runoff: VOTE_URL, pictures: SIX.map((name, i) => ({ name, label: WORST_CHOICES[i] })) }), 'the longest result with it');
    fits(P.render({ ...v, reworded: [WORST_CHOICES], test: true, hideNumbers: true }, { state: 'closed' }), 'closed');
});

/** `!picvote edit`, answered with a panel. w.fix.words(), w.fix.days() use it. */
async function editing(w, word = '', by = ADMIN) {
    await w.say(`edit ${word}`.trim(), { from: by });
    const on = w.answers.at(-1);
    assert.ok(buttons(on.body).some((b) => /:reword$/.test(b.custom_id)), `no panel: ${said(w.lastReply)}`);
    const id = buttons(on.body)[0].custom_id.split(':')[1];
    let menu;
    /** As it stands on that message right now, or stood there last. */
    const menuId = () => (menu = (media(on.body, 3)[0] || { custom_id: menu }).custom_id);
    menuId();
    const reach = (what, more = {}) => w.press(more.by || by, what === 'more' ? menuId() : `pv:${id}:${what}`, { on, ...more });
    const done = async (i) => { await i.done; await settle(); return i; };
    return {
        on, id, reach,
        box: async (more) => { const i = await done(reach('reword', more)); return i.modals[0] ? Object.assign(i.modals[0], { typed: Object.fromEntries(i.modals[0].components.map((l) => (l.component || l.components[0])).map((c) => [c.custom_id, c.value])) }) : i; },
        send: (modal, text, more = {}) => w.press(more.by || by, modal.custom_id, { on, kind: 'modal', text, ...more }),
        async words(question, choices, more) { const modal = await this.box(more); return done(this.send(modal, { ...modal.typed, ...(question ? { question } : {}), ...(choices ? { choices: choices.join('\n') } : {}) }, more)); },
        days: (n, more = {}) => done(reach('more', { kind: 'select', values: [String(n)], ...more })),
    };
}

test('edit: new words on the post, in !picvote and in the daily reset, the votes stay, and one line in the log says who changed what', async () => {
    const w = await opened({}, START, pics(3));
    await w.click('1001', 0); await w.click('1002', 2); await w.advance(20 * SECOND);
    const reports = w.reports.length, panel = await editing(w);
    const box = await panel.box();
    assert.deepStrictEqual(box.typed, { question: 'Best cake?', choices: 'Apple\nBerry\nCocoa' });
    const i = await panel.words('Best pie?', ['Apple pie', 'Berry', 'Cocoa']);
    assert.deepStrictEqual([i.updates.length, i.replies.length], [1, 0]);
    assert.ok(panel.on.body.content.startsWith(P.text.edit.saved()) && panel.on.body.content.includes('Apple pie'), panel.on.body.content);
    await w.advance(20 * SECOND);
    const text = said(w.posts()[0].body);
    assert.ok(/Best pie\?/.test(text) && /Apple pie/.test(text) && /An official changed the wording/.test(text), text);
    assert.deepStrictEqual(buttons(w.posts()[0].body).map((b) => b.label), ['Apple pie', 'Berry', 'Cocoa', 'Other…']);
    assert.deepStrictEqual(w.counts(), [1, 0, 1, 0]);
    assert.match(await w.say(''), /Best pie\?/);
    assert.strictEqual(w.desk.openVote().question, 'Best pie?');
    const lines = w.reports.slice(reports);
    assert.strictEqual(lines.length, 1, lines.join('\n'));
    assert.ok([`<@${ADMIN}>`, '“Best cake?” → “Best pie?”', '“Apple” → “Apple pie”'].every((x) => lines[0].includes(x)) && !/Berry|Open until/.test(lines[0]), lines[0]);
    await w.say('close real');
    assert.ok(/A tie: Apple pie and Cocoa/.test(said(w.results()[0].body)));
    await w.run(w.now + 5 * MINUTE);
    const everywhere = [w.posts()[0].body, w.results()[0].body, w.letters('1001', 'vote')[0].body, w.letters('1001', 'result')[0].body].map(said);
    for (const t of [...everywhere, await w.say('history 1'), await w.say('')]) assert.strictEqual(t.split('An official changed the wording after the first votes were in.').length, 2, t);
    // Pressing the switch, or changing the result later on, keeps it.
    await w.flip(w.letters('1001', 'vote')[0]).done;
    await w.press(ADMIN, buttons(inOffice(w)[0].body)[0].custom_id, { on: inOffice(w)[0] }).done; await settle();
    for (const m of [w.letters('1001', 'vote')[0], w.results()[0]]) assert.match(said(m.body), /An official changed the wording/);
    assert.ok(said(w.results()[0].body).includes(w.link(runoffs(w)[0])));
    assert.doesNotMatch(said(runoffs(w)[0].body), /An official changed the wording/, 'the second vote starts with these words');
});
test('edit: after two changes in a row every member still reads the choice they pressed', async () => {
    const w = await opened({}, 'start Best hero? | Thor | Wukong | Loki', pics(3));
    await w.click('1001', 0); await w.click('1002', 0); await w.click('1003', 1); await w.advance(20 * SECOND);
    const panel = await editing(w);
    await panel.words('', ['Thor (A)', 'Wukong (B)', 'Loki']);
    const i = await panel.words('', ['Wukong', 'Thor', 'Loki']);
    assert.match(heard(i), /Another choice was called “Wukong” when people voted/);
    await w.boot();
    assert.match(heard(await panel.words('', ['Wukong', 'Thor', 'Loki'])), /when people voted/, 'also after a restart');
    await w.run(w.now + 5 * MINUTE);
    assert.match(said(w.letters('1001', 'vote')[0].body), /You voted for \*\*Thor \(A\)\*\*/);
    await w.say('close real');
    assert.match(said(w.results()[0].body), /🏆 Thor \(A\) wins/);
    assert.doesNotMatch(JSON.stringify(w.state().past), /"Thor"/, 'the old names are not kept');
});
test('edit: more days move the closing time everywhere, and the vote closes then, once', async () => {
    const w = await opened();
    await w.click('1001', 0); await w.advance(20 * SECOND);
    const panel = await editing(w);
    await panel.days(2);
    await w.advance(20 * SECOND);
    assert.strictEqual(w.vote().closesAt, T0 + 9 * DAY);
    for (const [what, text] of [['post', said(w.posts()[0].body)], ['panel', panel.on.body.content], ['status', await w.say('')], ['log', w.reports.at(-1)], ['private message', said(w.letters('1001', 'vote')[0].body)]]) assert.ok(text.includes(`<t:${(T0 + 9 * DAY) / 1000}`), `${what}: ${text}`);
    assert.doesNotMatch(said(w.posts()[0].body), /changed the wording/);
    await w.run(T0 + 9 * DAY - MINUTE, HOUR);
    assert.strictEqual(w.results().length, 0);
    await w.run(T0 + 9 * DAY + MINUTE);
    assert.strictEqual(w.results().length, 1);
    await panel.days(1);
    assert.match(panel.on.body.content, /That vote is closed/);
    assert.strictEqual(buttons(panel.on.body).length, 0);
});
test('edit: what is refused is said, changes nothing, and the panel goes on working', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | Cocoa | 14 days');
    await w.click('1001', 0); await w.advance(20 * SECOND);
    const panel = await editing(w), disk = w.disk, reports = w.reports.length;
    for (const [i, pattern] of [[await panel.days(1), /at most 14 days from today/], [await panel.words('Q', ['A', 'B']), /has 3 choices, and there are 2/], [await panel.words('', ['Berry', 'Apple', 'Cocoa']), /in their order/], [await panel.words(), /already/], [await panel.days(5), /./]]) {
        assert.deepStrictEqual([i.updates.length, i.replies.length, i.replies[0].flags], [0, 1, ONLY_YOU]);
        assert.match(heard(i), pattern); assert.match(heard(i), /not saved|no days were added|nothing changed|not part of this vote/);
    }
    assert.deepStrictEqual([w.disk, w.reports.length, w.editTries >= 1], [disk, reports, true]);
    const long = await panel.words('My new question?', ['Apple', 'x'.repeat(61), 'Cocoa']);
    assert.ok(/60 characters/.test(heard(long)) && heard(long).includes('My new question?') && heard(long).includes(`Apple\n${'x'.repeat(61)}\nCocoa`), heard(long));
    assert.strictEqual((await panel.box()).typed.question, 'Best cake?', 'the box starts with the words of the vote, which is why they come back in the answer');
    await panel.words('Q', ['A', 'B', 'C']);
    assert.strictEqual(w.vote().question, 'Q');
});
test('edit: with a real and a test vote open it asks which one; with one open it takes that one; with none it says so', async () => {
    const w = world();
    assert.match(await w.say('edit'), /no .*vote/i);
    await w.say('test Trial? | A | B', { files: [pic()], channel: 'lab' });
    assert.strictEqual((await editing(w)).id, w.vote(true).id);
    assert.match(await w.say('edit real'), /./);
    assert.strictEqual(buttons(w.answers.at(-1).body).length, 0);
    await w.say(START, { files: [pic()] });
    assert.strictEqual(await w.say('edit'), P.text.edit.which());
    assert.strictEqual(await w.say('edit something'), P.text.edit.which());
    const reports = w.reports.length, onTest = await editing(w, 'test'), onReal = await editing(w, 'real');
    await onTest.words('Trial two?'); await onReal.words('Real two?');
    assert.deepStrictEqual([w.vote(true).question, w.vote().question], ['Trial two?', 'Real two?']);
    assert.deepStrictEqual(w.reports.slice(reports).map((r) => /test/i.test(r)), [true, false]);
    await w.say('close real');
    assert.match(await w.say('edit real'), /no .*vote|test/i);
});
test('edit: only officials can use the panel, whoever asked for it', async () => {
    const w = await opened(), panel = await editing(w), disk = w.disk;
    assert.strictEqual(w.desk.needs('edit real'), 'admin');
    w.allowed = (id) => id !== '1001';
    const box = await panel.box();
    for (const i of [panel.reach('reword', { by: '1001' }), panel.reach('more', { by: '1001', kind: 'select', values: ['1'] }), panel.send(box, typedFor('Q', 'A', 'B', 'C'), { by: '1001' })]) {
        await i.done;
        assert.deepStrictEqual([i.modals.length, i.updates.length, i.replies[0].flags], [0, 0, ONLY_YOU]);
        assert.match(heard(i), /Only officials/);
    }
    assert.strictEqual(w.disk, disk);
    await panel.days(1, { by: '9003' });
    assert.match(w.reports.at(-1), /<@9003>/, 'another official');
});
test('edit: saved before the handler first waits; when it cannot be saved it says so and nothing changes', async () => {
    const w = await opened(), panel = await editing(w), box = await panel.box();
    const i = panel.send(box, typedFor('Q2', 'A', 'B', 'C'));
    assert.strictEqual(w.vote().question, 'Q2');
    await i.done;
    const d = panel.reach('more', { kind: 'select', values: ['1'] });
    assert.strictEqual(w.vote().closesAt, T0 + 8 * DAY);
    await d.done;
    w.saveWorks = false;
    const j = await quietly(() => panel.days(1));
    assert.deepStrictEqual([heard(j), j.updates.length], [P.text.notSaved(), 0]);
    const k = await quietly(() => panel.words('Lost?'));
    assert.ok(heard(k).startsWith(P.text.notSaved()) && heard(k).includes('```\nLost?\n```') && w.vote().question === 'Q2', heard(k));
    w.saveWorks = true;
    await w.click('1001', 0);
    assert.strictEqual(w.vote().closesAt, T0 + 8 * DAY, 'nor with the next thing that is saved');
});
test('edit: two officials type at the same time: the second one is told, and nobody overwrites what he has not seen', async () => {
    const w = await opened(), first = await editing(w), second = await editing(w, '', '9003');
    const [a, b] = [await first.box(), await second.box()];
    await first.send(a, typedFor('First', ...CHOICES)).done;
    const late = second.send(b, typedFor('Second', ...CHOICES));
    await late.done;
    assert.match(heard(late), /changed while you were typing[^]*```\nSecond\n```/);
    assert.deepStrictEqual([late.updates.length, late.replies[0].flags, /“First”/.test(second.on.body.content)], [1, ONLY_YOU, true], 'and the old panel shows the new words');
    assert.strictEqual(w.vote().question, 'First');
    assert.strictEqual((await second.box()).typed.question, 'First', 'the next box has the new words');
    await second.words('Second');
    assert.strictEqual(w.vote().question, 'Second');
});
test('edit: days are added once: two officials pick at the same moment, on one panel or on two, or the answer to a pick gets lost', async () => {
    const until = (n) => `<t:${(T0 + n * DAY) / 1000}:F>`;
    for (const panels of [1, 2]) {
        const w = await opened(), first = await editing(w), second = panels === 1 ? first : await editing(w, '', '9003'), reports = w.reports.length;
        const both = [[first, ADMIN], [second, '9003']].map(([p, by]) => [p.on, media(p.on.body, 3)[0].custom_id, by]).map(([on, id, by]) => w.press(by, id, { on, kind: 'select', values: ['1'] }));   // both saw the menu as it was
        await Promise.all(both.map((i) => i.done));
        assert.deepStrictEqual([w.vote().closesAt, w.reports.length - reports], [T0 + 8 * DAY, 1], `${panels} panels`);
        assert.deepStrictEqual(both.map((i) => i.replies.length), [0, 1]);
        assert.ok(/changed in the meantime, so no days were added/.test(heard(both[1])) && heard(both[1]).includes(until(8)) && both[1].replies[0].flags === ONLY_YOU, heard(both[1]));
        assert.ok(second.on.body.content.includes(until(8)), 'the panel shows until when it is open now');
        await second.days(2, { by: '9003' });
        assert.deepStrictEqual([w.vote().closesAt, w.reports.length - reports], [T0 + 10 * DAY, 2], 'and a new pick on it counts');
    }
    const w = await opened(), panel = await editing(w), before = panel.on.body.content;
    await quietly(() => panel.days(1, { expired: true }));
    assert.deepStrictEqual([w.vote().closesAt, panel.on.body.content], [T0 + 8 * DAY, before], 'saved, but the panel still shows the old day');
    const again = await panel.days(1);
    assert.deepStrictEqual([w.vote().closesAt, /no days were added/.test(heard(again)), panel.on.body.content.includes(until(8))], [T0 + 8 * DAY, true, true]);
    await panel.words('Best pie?');
    await panel.days(1);
    assert.strictEqual(w.vote().closesAt, T0 + 9 * DAY, 'other words and more days on the same panel, one after the other');
});
test('edit: the menu says that days cannot be taken back, and afterwards the panel says how to end the vote earlier', async () => {
    for (const isTest of [false, true]) {
        const w = isTest ? world() : await opened();
        if (isTest) await w.say('test Trial? | A | B', { channel: 'lab', files: [pic()] });
        const panel = await editing(w);
        assert.match(media(panel.on.body, 3)[0].placeholder, /cannot be taken back/);
        await panel.days(7);
        assert.ok(panel.on.body.content.startsWith(`✅ Saved. The post shows it in a few seconds. \`!picvote close ${isTest ? 'test' : 'real'}\` ends the vote earlier.`), panel.on.body.content);
        await panel.words('Another question?');
        assert.doesNotMatch(panel.on.body.content, /close (real|test)/);
    }
});
test('edit: the expired press still counts, the panel stays as it was, and the log has its line', async () => {
    const w = await opened(), panel = await editing(w), reports = w.reports.length;
    await quietly(() => panel.days(1, { expired: true }));
    assert.deepStrictEqual([w.vote().closesAt, w.reports.length - reports], [T0 + 8 * DAY, 1]);
});
test('edit: at and after the closing time nothing can be changed, however far the closing is', async () => {
    for (const how of ['the time is up', 'closed by hand']) {
        const w = await opened({}, START, pics(3));
        await w.click('1001', 0); await w.advance(20 * SECOND);
        const panel = await editing(w), box = await panel.box();
        const tried = [];
        const attack = () => { tried.push(panel.reach('more', { kind: 'select', values: ['7'] }), panel.send(box, typedFor('Too late', 'A', 'B', 'C')), panel.reach('reword')); };
        w.onEdit = attack; w.onDownload = attack; w.onSend = attack;
        if (how === 'closed by hand') await w.say('close real');
        else { w.now = T0 + 7 * DAY; attack(); await w.desk.tick(); }
        await Promise.all(tried.map((i) => i.done)); await settle();
        w.onEdit = w.onDownload = w.onSend = null;
        assert.ok(tried.length >= 9, `${tried.length}`);
        for (const i of tried) assert.deepStrictEqual([i.modals.length, i.replies.length, i.updates.length], [0, 0, 1]);
        assert.match(panel.on.body.content, /That vote is closed/);
        assert.deepStrictEqual([w.results().length, w.state().open.length, w.state().past[0].question], [1, 0, 'Best cake?'], how);
        assert.doesNotMatch(said(w.results()[0].body) + said(w.posts()[0].body), /Too late/);
        await w.run(w.now + 8 * DAY, HOUR);
        assert.strictEqual(w.results().length, 1);
    }
});
test('edit: more days in the last second before the closing time keep the vote open, once and for all', async () => {
    const w = await opened();
    await w.click('1001', 0); await w.run(T0 + 7 * DAY - MINUTE, HOUR);
    w.now = T0 + 7 * DAY - SECOND;
    const panel = await editing(w);
    const i = panel.reach('more', { kind: 'select', values: ['1'] });
    w.now += SECOND;
    await w.desk.tick(); await i.done; await settle();
    assert.deepStrictEqual([w.results().length, w.vote().closesAt], [0, T0 + 8 * DAY]);
    await w.click('1002', 1);
    await w.run(T0 + 8 * DAY + MINUTE, 10 * MINUTE);
    assert.deepStrictEqual([w.results().length, w.state().past[0].total], [1, 2]);
});
test('edit: while the vote is cancelled or its post is deleted: it does not come back', async () => {
    const w = await opened(), panel = await editing(w);
    const change = [];
    const real = w.client.channels.fetch;
    w.client.channels.fetch = async (id) => { const c = await real(id); if (!change.length) change.push(panel.reach('more', { kind: 'select', values: ['1'] })); return c; };
    await w.say('cancel real'); await Promise.all(change.map((i) => i.done));
    w.client.channels.fetch = real;
    await w.run(w.now + 9 * DAY, HOUR);
    assert.deepStrictEqual([change.length, w.state().open, w.posts().length, w.results().length], [1, [], 0, 0]);
    await panel.days(1);
    assert.match(panel.on.body.content, /That vote is closed/);

    const v = await opened(), other = await editing(v);
    v.messages.length = 0;
    await other.words('New?');
    await v.run(v.now + HOUR);
    assert.deepStrictEqual([v.state().open, v.posts().length], [[], 0]);
});
test('edit: the private messages of all voters get the new words after two changes in a row: edited, never sent again', async () => {
    const w = await opened({}, START, pics(3));
    const people = Array.from({ length: 12 }, (_, i) => String(1001 + i));
    for (const id of people) await w.click(id, 0);
    await w.advance(30 * SECOND);
    assert.strictEqual(w.letters(null, 'vote').length, 12);
    const panel = await editing(w);
    await panel.words('Best pie?', ['Apple pie', 'Berry', 'Cocoa']);
    await panel.days(1);
    await w.advance(5 * MINUTE);
    const edits = w.privateEdits.length;
    for (const m of w.letters(null, 'vote')) { const text = said(m.body); assert.ok(/Best pie\?/.test(text) && /Apple pie/.test(text) && text.includes(`<t:${(T0 + 8 * DAY) / 1000}`), text); }
    assert.strictEqual(w.letters(null, 'vote').length, 12);
    assert.ok(edits >= 12 && edits <= 36, `${edits} edits`);
    await w.run(w.now + HOUR);
    assert.strictEqual(w.privateEdits.length, edits, 'and then it is quiet');
});
test('edit: a change that arrives while somebody\'s private message is being written still reaches it', async () => {
    const w = await opened(), panel = await editing(w);
    let go;
    w.onPrivate = (what, userId, when) => (what === 'send' && when === 'after' && !go ? new Promise((done) => { go = done; }) : undefined);
    await w.click('1001', 0); const sending = w.advance(3 * SECOND); await settle(); await settle();
    assert.ok(go, 'the message is on its way');
    await panel.words('Best pie?');
    go(); await sending; await w.advance(5 * MINUTE);
    assert.deepStrictEqual([w.letters('1001', 'vote').length, /Best pie\?/.test(said(w.letters('1001', 'vote')[0].body))], [1, true]);
});
test('edit: private messages that cannot be changed hold nothing up and stop being tried', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | 2 days');
    await w.click('1001', 0); await w.click('1002', 0); await w.advance(20 * SECOND);
    w.onPrivate = (what) => { if (what === 'edit') throw unavailable(); };
    const panel = await editing(w);
    await quietly(async () => {
        await panel.words('Best pie?'); await panel.days(1);
        await w.run(T0 + 3 * DAY + MINUTE, 5 * MINUTE);
    });
    assert.strictEqual(w.results().length, 1);
    const calls = w.privateCalls.filter((c) => c.what === 'edit').length;
    assert.ok(calls <= 2 * (3 * 24 + 10), `${calls} tries for two people, at most one an hour`);
    await quietly(() => w.run(w.now + DAY, HOUR));
    assert.strictEqual(w.privateCalls.filter((c) => c.what === 'edit').length, calls, 'and none once the vote is over');
});
test('edit: stopped at every save and every call to Discord: the change is there or it is not, one post, one result', async () => {
    const way = async (harm, what) => {
        const w = await opened({}, START, pics(3));
        await w.click('1001', 0); await w.advance(20 * SECOND);
        const panel = await editing(w), box = await panel.box();
        harm(w);
        await quietly(async () => {
            await panel.send(box, typedFor('Best pie?', 'Apple pie', 'Berry', 'Cocoa')).done.catch(() => {});
            for (let k = 0; k < 8; k++) {
                await w.run(w.now + 5 * MINUTE);
                if (w.dead) { w.killAt = null; w.restart(); }
            }
        });
        const hit = !w.breakAt && !w.killAt, now = w.vote();
        w.breakAt = w.killAt = null;
        assert.ok(['Best cake?', 'Best pie?'].includes(now.question), what);
        const shown = said(w.posts()[0].body);
        assert.ok(shown.includes(now.question) && now.choices.every((c) => shown.includes(c)), `${what}: ${shown}`);
        assert.ok(said(w.letters('1001', 'vote')[0].body).includes(now.question), what);
        await w.say('close real');
        assert.deepStrictEqual([w.posts().length, w.results().length, w.state().past[0].question], [1, 1, now.question], what);
        return hit;
    };
    let hits = 0;
    for (const when of ['before', 'after']) for (let n = 1; n < 6; n++) hits += await way((w) => { w.killAt = { save: w.saves + n, when }; }, `stopped ${when} save ${n}`);
    for (const when of ['before', 'after']) for (const stop of [true, false]) for (let n = 1; n < 10; n++) hits += await way((w) => { w.breakAt = { call: w.calls + n, when, stop }; }, `call ${n}, ${when}, ${stop}`);
    assert.ok(hits > 10, `only ${hits} of them hit anything`);
});
test('a button, a menu or a box that is not what the panel has does nothing to a vote', async () => {
    const w = await opened(), panel = await editing(w), disk = w.disk;
    for (const [what, kind] of [['reword', 'select'], ['more', 'button'], ['rewords', 'button'], ['again', 'select'], ['rewords1', 'modal'], ['rewords:7', 'modal'], ['rewords', 'modal'], ['more', 'select'], ['more:7', 'select'], ['more1', 'select'], ['constructor', 'button'], ['toString:1', 'modal']]) {
        const i = w.press(ADMIN, `pv:${panel.id}:${what}`, { kind, on: panel.on, values: ['1'], text: typedFor('Q', 'A', 'B', 'C') });
        await quietly(() => i.done.catch((e) => assert.fail(`${what}: ${e.message}`)));
    }
    assert.strictEqual(w.disk, disk);
});

// ── The last call in #general ───────────────────────────────────────────────

const CLOSES = T0 + 7 * DAY;
const lastCalls = (w) => inGeneral(w).filter((m) => /^(⏰|🏆|🤝|✍️|🖼️) /.test(m.body.content || ''));
/** A vote with two for Berry, and the clock an hour before its last call. */
async function nearlyThere(options = {}, command = START) {
    const w = await opened(options, command, pics(3));
    await w.click('1001', 1); await w.click('1002', 1); await w.advance(20 * SECOND);
    await w.run(w.vote().closesAt - 13 * HOUR, HOUR);
    assert.strictEqual(inGeneral(w).length, 0);
    return w;
}

test('when a last call is due, and when it is not', () => {
    const v = { ...vote(), messageId: '1' };
    const due = (x, before) => P.callDue(x, x.closesAt - before);
    assert.deepStrictEqual([13 * HOUR, 12 * HOUR, 5 * HOUR, HOUR, HOUR - 1, 0].map((b) => due(v, b)), [false, true, true, true, false, false]);
    for (const [what, x] of [['a test vote', { ...v, test: true }], ['switched off', { ...v, lastCall: false }], ['not posted yet', { ...v, messageId: null }], ['open for a day', { ...vote({ days: 1 }), messageId: '1' }], ['out already', { ...v, call: { messageId: '2' } }]]) assert.strictEqual(due(x, 5 * HOUR), false, what);
    assert.strictEqual(due({ ...vote({ days: 2 }), messageId: '1' }, 5 * HOUR), true, 'open for two days');
    assert.strictEqual(due(moreDays({ ...vote({ days: 1 }), messageId: '1' }, 1).vote, 5 * HOUR), true, 'two days in the end');
});
test('the lines in #general: short, with the time and a link, no preview, no ping, and what became of the vote', () => {
    const at = (over = {}, list = [['1', 1], ['2', 1], ['3', 0]]) => { const v = votes(vote(over), list); return { ...v, messageId: '1', call: { for: v.closesAt } }; };
    const v = at(), b = fitsPlain(P.callMessage(v, LINK), 'the last call');
    assert.ok(b.content.includes('“Best cake?”') && b.content.includes(`<t:${v.closesAt / 1000}:R>`) && b.content.includes(`(${LINK})`), b.content);
    assert.ok(P.isCallOf(b, LINK) && !P.isCallOf(b, `${LINK}1`) && !P.isCallOf({ content: `See ${LINK}` }, LINK));
    const more = P.callMessage({ ...v, closesAt: v.closesAt + DAY }, LINK).content;
    assert.match(more, /More time/); assert.ok(more.includes(`<t:${(v.closesAt + DAY) / 1000}:F>`) && P.isCallOf({ content: more }, LINK));
    const over = (list, o) => P.callResult(P.summary(at(o, list), T0), RESULT_URL);
    assert.strictEqual(over([['1', 1], ['2', 1], ['3', 0]]), `🏆 “Best cake?” is decided: **Berry** won with 2 votes. [See the result](${RESULT_URL})`);
    assert.strictEqual(over([['1', 1]]), `🏆 “Best cake?” is decided: **Berry** won with 1 vote. [See the result](${RESULT_URL})`);
    assert.match(over([['1', 1], ['2', 0]]), /ended in a tie: \*\*Apple\*\* and \*\*Berry\*\*/);
    assert.match(over([]), /Nobody voted/);
    assert.match(over([['1', 'other', 'Plum']]), /Other ideas got the most votes/);
    assert.doesNotMatch(over([['1', 'other', 'Plum']]), /Plum/, 'no typed idea in there: hide could not take it out');
    const big = worst((i) => fill(FILLS[i % FILLS.length]));
    for (const text of [P.callMessage({ ...big, call: { for: 0 } }, LINK).content, P.callResult(P.summary(votes(vote({ question: WORST_QUESTION, choices: WORST_CHOICES }), WORST_CHOICES.map((_, i) => [String(i), i])), T0), RESULT_URL)]) assert.ok(text.length <= 2000, `${text.length}`);
});
test('one last call, 12 hours before the end, and the same line becomes the result', async () => {
    const w = await nearlyThere();
    await w.run(CLOSES - 12 * HOUR - MINUTE);
    assert.strictEqual(inGeneral(w).length, 0);
    await w.run(CLOSES - 12 * HOUR);
    assert.strictEqual(inGeneral(w).length, 1);
    const [line] = inGeneral(w);
    fitsPlain(line.payload, 'the last call');
    assert.match(line.body.content, /^⏰ \*\*Last call!/);
    assert.ok(line.body.content.includes(w.link(w.posts()[0])));
    await w.run(CLOSES - MINUTE, 10 * MINUTE);
    assert.strictEqual(w.edits.filter((e) => e.id === line.id).length, 0);
    await w.run(CLOSES + MINUTE);
    assert.strictEqual(line.body.content, `🏆 “Best cake?” is decided: **Berry** won with 2 votes. [See the result](${w.link(w.results()[0])})`);
    pingsNobody(w.edits.find((e) => e.id === line.id).payload);
    await w.run(w.now + 3 * DAY, HOUR);
    assert.deepStrictEqual([inGeneral(w).length, w.edits.filter((e) => e.id === line.id).length, w.state().fixes, 'call' in w.state().past[0]], [1, 1, [], false]);
});
test('no last call: switched off in the panel, a test vote, a vote shorter than 2 days, no channel for it', async () => {
    const w = await panelled('new Best cake? | Apple | Berry | Cocoa', pics(3));
    assert.deepStrictEqual(menuOf(w.panel.body, 'options').options.map((o) => [o.value, Boolean(o.default)]), [['other', true], ['hide', false], ['dms', true], ['call', true], ['names', false]]);
    await w.use('options', { values: ['other', 'dms'] }); await w.use('start');
    assert.strictEqual(w.vote().lastCall, false);
    await w.say('test Trial? | A | B | 3 days', { files: [pic()], channel: 'lab' });
    await w.run(w.now + 8 * DAY, HOUR);
    const short = await opened({}, 'start Q? | A | B | 1 day');
    await short.run(short.now + 2 * DAY, 10 * MINUTE);
    const nowhere = await opened();
    nowhere.generalId = null;
    await nowhere.run(nowhere.now + 8 * DAY, HOUR);
    for (const x of [w, short, nowhere]) assert.deepStrictEqual([inGeneral(x).length, x.results().length, x.reports.some((r) => /last call/.test(r))], [0, 1, false]);
});
test('the bot was down at the time: the last call comes late, but not in the last hour', async () => {
    for (const [before, count] of [[3 * HOUR, 1], [HOUR + 5 * MINUTE, 1], [59 * MINUTE, 0]]) {
        const w = await nearlyThere();
        w.now = CLOSES - before;
        await w.boot();
        await w.run(CLOSES + 5 * MINUTE);
        assert.deepStrictEqual([inGeneral(w).length, w.results().length], [count, 1], `${before / MINUTE} minutes before`);
    }
    const w = await nearlyThere();
    w.now = CLOSES + 2 * DAY;
    await w.boot();
    assert.deepStrictEqual([inGeneral(w).length, w.results().length], [0, 1]);
});
test('a restart every few minutes from before the last call to after the result: one line, one result', async () => {
    const w = await nearlyThere();
    while (w.now < CLOSES + HOUR) { await w.boot(); await w.run(w.now + 7 * MINUTE, 7 * MINUTE); }
    assert.deepStrictEqual([inGeneral(w).length, w.results().length, w.edits.filter((e) => e.id === inGeneral(w)[0].id).length], [1, 1, 1]);
    assert.match(inGeneral(w)[0].body.content, /^🏆/);
});
test('stopped at every save and every call to Discord, around the last call and around the closing: one line, one result, and the line leads to it', async () => {
    let hits = 0;
    const way = async (at, harm, what) => {
        const w = await nearlyThere({}, 'start Best cake? | Apple | Berry | Cocoa | 2 days'), end = w.vote().closesAt;
        await w.run(end - 12 * HOUR - MINUTE);
        if (at === 'the closing') await w.run(end - MINUTE, 10 * MINUTE);
        harm(w);
        await quietly(async () => {
            for (let k = 0; k < 10; k++) { await w.run(w.now + 2 * MINUTE); if (w.dead) { w.killAt = null; w.now += 3 * MINUTE; w.restart(); } }
            const hit = !w.breakAt && !(w.killAt && w.saves < w.killAt.save);
            hits += hit;
            w.breakAt = w.killAt = null;
            await w.run(end + 3 * HOUR, 20 * MINUTE);
        });
        assert.deepStrictEqual([inGeneral(w).length, w.results().length, w.posts().length, w.state().open, w.state().fixes], [1, 1, 1, [], []], `${at}, ${what}`);
        assert.ok(inGeneral(w)[0].body.content.includes(w.link(w.results()[0])), `${at}, ${what}: ${inGeneral(w)[0].body.content}`);
    };
    for (const [at, enough] of [['the last call', 10], ['the closing', 25]]) {
        hits = 0;
        for (const when of ['before', 'after']) for (let n = 1; n < 8; n++) await way(at, (w) => { w.killAt = { save: w.saves + n, when }; }, `stopped ${when} save ${n}`);
        for (const when of ['before', 'after']) for (const stop of [true, false]) for (let n = 1; n < 10; n++) await way(at, (w) => { w.breakAt = { call: w.calls + n, when, stop }; }, `call ${n}, ${when}, ${stop ? 'stopped' : 'an error'}`);
        assert.ok(hits >= enough, `${at}: ${hits}`);
    }
});
test('the answer to the last call gets lost: found again, also by the closing', async () => {
    const w = await nearlyThere();
    w.onSend = (phase, p, id) => { if (id === 'general' && phase === 'after') throw unavailable(); };
    await w.run(CLOSES - 12 * HOUR);
    w.onSend = null;
    await w.run(w.now + 5 * MINUTE);
    assert.deepStrictEqual([inGeneral(w).length, w.vote().call.messageId], [1, inGeneral(w)[0].id]);

    const v = await nearlyThere();
    v.onSend = (phase, p, id) => { if (id === 'general' && phase === 'after') { v.onGet = (route) => { if (route.includes('general')) throw unavailable(); }; throw unavailable(); } };
    await quietly(() => v.run(CLOSES + 5 * MINUTE, 5 * MINUTE));
    assert.deepStrictEqual([inGeneral(v).length, v.results().length], [1, 1], 'nobody can look, so there is no second one');
    v.onGet = v.onSend = null;
    await v.run(v.now + 2 * HOUR, 5 * MINUTE);
    assert.match(inGeneral(v)[0].body.content, /^🏆/);
});
test('Discord takes nothing in #general for hours around the closing: clicks, closing and result do not wait, few tries, one line in the log', async () => {
    for (const how of [(w) => { w.onSend = (phase, p, id) => { if (id === 'general') throw unavailable(); }; }, (w) => { w.exists.delete('general'); }, (w) => { w.onSend = (phase, p, id) => { if (id === 'general') throw Object.assign(new Error('Missing Permissions'), { code: 50013, status: 403 }); }; }]) {
        const w = await nearlyThere();
        let tries = 0;
        how(w);
        const real = w.client.channels.fetch;
        const look = w.client.rest.get;
        w.client.channels.fetch = async (id) => { if (id === 'general') tries++; return real(id); };
        w.client.rest.get = async (route, options) => { if (route.includes('general')) tries++; return look(route, options); };
        const reports = w.reports.length;
        await quietly(() => w.run(CLOSES - 30 * MINUTE, 5 * MINUTE));
        assert.ok(heard(await w.click('1003', 0)));
        await quietly(() => w.run(CLOSES + 5 * MINUTE));
        const lines = w.reports.slice(reports).filter((r) => /last call/.test(r));
        assert.deepStrictEqual([w.results().length, w.results()[0].at - CLOSES < 2 * MINUTE, inGeneral(w).length, lines.length], [1, true, 0, 1], lines.join('\n'));
        assert.match(lines[0], /did not get through, so there is none/);
        assert.ok(tries >= 8 && tries <= 45, `${tries} tries`);
        w.onSend = null; w.exists.add('general');
        await w.run(w.now + 30 * HOUR, 30 * MINUTE);
        assert.deepStrictEqual([inGeneral(w).length, w.state().fixes.length], [0, 0], 'and none afterwards');
    }
});
test('Discord never answers in #general: the vote closes on time, its result and the private messages go out, and a new vote opens', async () => {
    const w = await nearlyThere();
    w.onSend = null;
    const real = w.client.channels.fetch;
    w.client.channels.fetch = (id) => (id === 'general' ? new Promise(() => {}) : real(id));
    await w.run(CLOSES + 5 * MINUTE, 10 * MINUTE);
    assert.deepStrictEqual([w.results().length, w.letters(null, 'result').length], [1, 2]);
    await w.say(START, { files: [pic()] });
    assert.strictEqual(w.state().open.length, 1);
});
test('the last call is missed, the vote gets one more day, and it is missed again: a line in the log for each', async () => {
    const w = await nearlyThere(), missed = () => w.reports.filter((r) => /last call .*did not get through, so there is none/.test(r)).length;
    w.onSend = (phase, p, id) => { if (id === 'general') throw unavailable(); };
    await quietly(() => w.run(CLOSES - 30 * MINUTE, 5 * MINUTE));
    assert.strictEqual(missed(), 1);
    await (await editing(w)).days(1);
    await quietly(() => w.run(CLOSES + DAY + 5 * MINUTE, 5 * MINUTE));
    assert.deepStrictEqual([missed(), w.results().map((m) => m.at), inGeneral(w).length], [2, [CLOSES + DAY], 0]);

    const v = await nearlyThere();
    v.onSend = w.onSend;
    await quietly(() => v.run(CLOSES - 30 * MINUTE, 5 * MINUTE));
    v.onSend = null;
    await (await editing(v)).days(1);
    await v.run(CLOSES + DAY + 5 * MINUTE, 5 * MINUTE);
    assert.deepStrictEqual([v.reports.filter((r) => /did not get through/.test(r)).length, inGeneral(v).length, /^🏆/.test(inGeneral(v)[0].body.content)], [1, 1, true], 'and when it works the second time, there is one');
});
test('the line cannot be changed into the result: retried for a day, then left alone with one line in the log', async () => {
    const w = await nearlyThere();
    await w.run(CLOSES - HOUR, 10 * MINUTE);
    const [line] = inGeneral(w), reports = w.reports.length;
    let tries = 0;
    w.onEdit = (when, id) => { if (id === line.id && when === 'before') { tries++; throw unavailable(); } };
    await quietly(() => w.run(CLOSES + 40 * HOUR, 10 * MINUTE));
    const lines = w.reports.slice(reports).filter((r) => /general/.test(r));
    assert.deepStrictEqual([w.results().length, lines.length, w.state().fixes, tries <= 32], [1, 1, [], true], `${tries} tries: ${lines.join('\n')}`);
    assert.match(line.body.content, /^⏰/);
});
test('cancelled, or the post of the vote deleted: the line is deleted too, also when nobody knew that it arrived', async () => {
    for (const how of ['cancel', 'delete', 'lost']) {
        const w = await nearlyThere();
        if (how === 'lost') w.onSend = (phase, p, id) => { if (id === 'general' && phase === 'after') { w.onGet = (route) => { if (route.includes('general')) throw unavailable(); }; throw unavailable(); } };
        await quietly(() => w.run(CLOSES - 11 * HOUR));
        assert.strictEqual(inGeneral(w).length, 1);
        w.onSend = null;
        if (how === 'delete') w.messages.splice(w.messages.indexOf(w.posts()[0]), 1);
        else await w.say('cancel real');
        w.onGet = null;
        await w.run(w.now + 3 * HOUR, 10 * MINUTE);
        assert.deepStrictEqual([inGeneral(w).length, w.state().open, w.state().fixes, w.results().length], [0, [], [], 0], how);
    }
});
test('somebody deleted the line: that is fine, nothing is posted again and nothing is reported', async () => {
    const w = await nearlyThere();
    await w.run(CLOSES - 11 * HOUR);
    w.messages.splice(w.messages.indexOf(inGeneral(w)[0]), 1);
    const reports = w.reports.length, panel = await editing(w);
    await panel.words('Best pie?');
    await w.run(w.now + HOUR, 5 * MINUTE);
    assert.strictEqual(w.vote().call.over, true);
    await panel.days(1);
    await w.run(CLOSES + 2 * DAY, 10 * MINUTE);
    assert.deepStrictEqual([inGeneral(w).length, w.results().length, w.state().fixes, w.reports.slice(reports).some((r) => /general|last call/.test(r))], [0, 1, undefined, false]);
});
test('more days or other words after the last call went out: the line changes, and there is no second one', async () => {
    const w = await nearlyThere();
    await w.run(CLOSES - 11 * HOUR);
    const [line] = inGeneral(w), panel = await editing(w);
    await panel.words('Best pie?');
    await w.run(w.now + 2 * MINUTE);
    assert.match(line.body.content, /Last call!\*\* “Best pie\?” closes/);
    await panel.days(2);
    await w.run(w.now + 2 * MINUTE);
    assert.ok(/More time/.test(line.body.content) && line.body.content.includes(`<t:${(CLOSES + 2 * DAY) / 1000}:F>`), line.body.content);
    await w.run(CLOSES + 2 * DAY + 5 * MINUTE, 10 * MINUTE);
    assert.deepStrictEqual([inGeneral(w).length, w.results().length], [1, 1]);
    assert.match(line.body.content, /“Best pie\?” is decided/);
});
test('more days before the last call, or while nobody knows whether it arrived: one line, with the right time', async () => {
    const early = await nearlyThere();
    await (await editing(early)).days(1);
    await early.run(CLOSES + 11 * HOUR, 10 * MINUTE);
    assert.strictEqual(inGeneral(early).length, 0);
    await early.run(CLOSES + 13 * HOUR, 10 * MINUTE);
    assert.match(inGeneral(early)[0].body.content, /Last call/);

    for (const arrived of [true, false]) {
        const w = await nearlyThere();
        w.onSend = (phase, p, id) => { if (id === 'general' && phase === (arrived ? 'after' : 'before')) throw unavailable(); };
        w.onGet = (route) => { if (route.includes('general')) throw unavailable(); };
        await quietly(() => w.run(CLOSES - 12 * HOUR));
        w.onSend = null;
        await (await editing(w)).days(2);
        await quietly(() => w.run(w.now + 10 * MINUTE));
        w.onGet = null;
        await w.run(w.now + 2 * HOUR, 5 * MINUTE);
        assert.strictEqual(inGeneral(w).length, arrived ? 1 : 0);
        if (arrived) assert.match(inGeneral(w)[0].body.content, /More time/);
        await w.run(CLOSES + 2 * DAY - 11 * HOUR, 10 * MINUTE);
        assert.strictEqual(inGeneral(w).length, 1);
        await w.run(CLOSES + 2 * DAY + 5 * MINUTE, 10 * MINUTE);
        assert.deepStrictEqual([inGeneral(w).length, /^🏆/.test(inGeneral(w)[0].body.content)], [1, true]);
    }
});
test('the vote ends while the last call is on its way: the line becomes the result, or goes with a cancelled vote', async () => {
    for (const end of ['close real', 'cancel real']) {
        const w = await nearlyThere();
        let go;
        const real = w.client.channels.fetch;
        w.client.channels.fetch = async (id) => { if (id === 'general' && !go) await new Promise((done) => { go = done; }); return real(id); };
        const running = w.run(CLOSES - 12 * HOUR); await settle(); await running;
        assert.ok(go, 'it is on its way');
        await w.say(end);
        go(); await settle(); await settle();
        await w.run(w.now + 10 * MINUTE);
        assert.deepStrictEqual([inGeneral(w).length, w.state().fixes, w.state().open], [end === 'close real' ? 1 : 0, [], []], end);
        if (end === 'close real') assert.match(inGeneral(w)[0].body.content, /^🏆/);
    }
});
test('the run-off of a tie gets its own last call, and the line of the first vote says that it was a tie', async () => {
    const w = await opened({}, START, pics(3));
    await w.click('1001', 0); await w.click('1002', 2);
    await w.run(CLOSES + 5 * MINUTE, 30 * MINUTE);
    assert.match(inGeneral(w)[0].body.content, /ended in a tie: \*\*Apple\*\* and \*\*Cocoa\*\*/);
    await w.press(ADMIN, buttons(inOffice(w)[0].body)[0].custom_id, { on: inOffice(w)[0] }).done;
    await w.click('1001', 1);
    await w.run(w.now + 2 * DAY + 5 * MINUTE, 30 * MINUTE);
    assert.deepStrictEqual([lastCalls(w).length, w.results().length], [2, 2]);
    assert.match(inGeneral(w)[1].body.content, /🏆 “Run-off: Best cake\?” is decided: \*\*Cocoa\*\*/);
});
test('the last call and the daily reset: other words, at least 12 hours apart, and no reset after the last call names the vote', () => {
    for (let hour = 0; hour < 24; hour++) {
        const closesAt = T('2027-01-10T00:00:00Z') + hour * HOUR, v = { ...vote(), closesAt, messageId: '1', call: { for: closesAt } };
        const call = P.callText(v, LINK).replace('“Best cake?”', '');
        for (let day = T('2027-01-07T00:00:00Z'); day < closesAt; day += DAY) {
            const line = reset(new Date(day).toISOString(), P.openForReset({ open: [v] }, day)).split('\n').find((l) => l.includes('Best cake?'));
            if (!line) continue;
            assert.ok(closesAt - 12 * HOUR - day >= 12 * HOUR, `closing at ${hour}`);
            const plain = (t) => t.toLowerCase().replace(/<[^>]*>|\([^)]*\)|[^a-z ]/g, ' ').split(/ +/).filter(Boolean), said4 = plain(call).join(' ');
            const theirs = plain(line);
            for (let i = 0; i + 4 <= theirs.length; i++) assert.ok(!said4.includes(theirs.slice(i, i + 4).join(' ')), theirs.slice(i, i + 4).join(' '));
        }
    }
});

// ── "Who voted?" ────────────────────────────────────────────────────────────

const TOLD = '👥 Everybody who votes here can see who voted for what. Once it closes, everybody can.';
const TOLD_LATER = '👥 When it closes, everybody can see who voted for what, but not before.';
const NOT_SECRET = '👥 This vote is not secret: it shows who voted for what.';
const NOT_SECRET_LATER = '👥 This vote is not secret: the result shows who voted for what.';
const YOURS = '\n👥 Press **Who voted?** to see the other votes. The others can see yours too.';
const YOURS_LATER = '\n👥 When the vote closes, everybody can see who voted for what.';
/** Whatever the bot says about who voted for what, in any text. */
const ABOUT_NAMES = /who voted|not secret|other votes|see yours/i;
const whoButtons = (b) => buttons(b).filter((x) => x.label === 'Who voted?');
/** What "Who voted?" answered: the names under each choice, as they stand there, or the words when there is no list. */
function listed(i) {
    assert.deepStrictEqual([i.replies.length, i.replies[0].flags], [1, ONLY_YOU], 'one answer, for that person alone');
    pingsNobody(i.replies[0]);
    const [list] = i.replies[0].embeds || [];
    return list ? Object.fromEntries(list.fields.map((f) => [f.name, f.value])) : i.replies[0].content;
}
const at = (...userIds) => userIds.map((id) => `<@${id}>`).join(', ');
/** A vote with this option, set up in the panel. w.who() presses "Who voted?" on its post, or on its result once that is there. w.list() is the whole list. */
async function naming({ picked = ['other', 'dms', 'call', 'names'], isTest = false, days = '7', color = 'purple' } = {}, w = world()) {
    await panelled('new Best cake? | Apple | Berry | Cocoa', pics(3), {}, w);
    await w.use('options', { values: picked });
    await w.use('color', { values: [color] });
    await w.use('days', { values: [days] });
    await w.use(isTest ? 'test' : 'start');
    const { id } = w.vote(isTest);
    w.namesId = id;
    w.who = async (userId, more = {}) => { const i = w.press(userId, `pv:${id}:who`, more); await i.done; return listed(i); };
    w.list = async (userId, more = {}) => { const i = w.press(userId, `pv:${id}:who`, more); await i.done; listed(i); return i.replies[0].embeds[0]; };
    return w;
}

test('a vote that shows who voted for what says so on its post, in a line above the rest, and has a button in a row of its own; no other vote has either', () => {
    for (const images of [['1.png'], EACH]) for (const other of [true, false]) {
        const plain = vote({ images, other }), named = vote({ images, other, names: true }), later = vote({ images, other, names: true, hideNumbers: true });
        for (const state of ['open', 'preview']) {
            const [before, open, hidden] = [plain, named, later].map((v) => fits(P.render(v, { state })));
            assert.doesNotMatch(JSON.stringify(before), /who/i);
            assert.ok(said(open).includes(`\n-# ${TOLD}\n-# One vote each.`), said(open));
            assert.strictEqual(said(open).replace(`-# ${TOLD}\n`, ''), said(before), 'and nothing else changes');
            const rows = (b) => all(b).filter((c) => c.type === 1).map((r) => r.components.map((c) => [c.label, c.style, c.custom_id, Boolean(c.disabled)]));
            assert.deepStrictEqual(rows(open), [...rows(before), [['Who voted?', 2, 'pv:v1:who', state === 'preview']]]);
            assert.ok(said(hidden).includes(`\n-# ${TOLD_LATER}\n-# One vote each. You can change it until it closes. The numbers appear when it closes.`), said(hidden));
            assert.deepStrictEqual(rows(hidden), rows(before), 'the names would give the numbers away, so there is no button yet');
        }
        for (const v of [plain, named, later]) assert.deepStrictEqual(buttons(P.render(v, { state: 'closed' })), []);
        const cast = (v) => votes(v, [['1', 0]]);
        assert.deepStrictEqual([plain, named, later].map((v) => whoButtons(fits(P.resultPayload(cast(v), LINK, []))).map((x) => [x.custom_id, x.style])), [[], [['pv:v1:who', 2]], [['pv:v1:who', 2]]]);
        assert.deepStrictEqual(whoButtons(P.resultPayload(named, LINK, [])), [], 'nobody voted, so there is nobody to show');
        assert.ok(P.isResultOf(body(P.resultPayload(cast(named), LINK, [])), LINK), 'and it is still found as the result');
    }
});
test('the longest vote of all fits Discord with the button and that line, open, as a preview, and as a result', () => {
    for (const f of [...FILLS, null]) for (const more of [{ hideNumbers: false }, { hideNumbers: true }]) {
        const v = { ...worst((i) => fill(f ?? FILLS[i % FILLS.length]), { names: true, test: true, ...more }), reworded: [WORST_CHOICES] };
        for (const state of ['open', 'preview', 'closed']) {
            const b = fits(P.render(v, { state }), `${f}, ${state}`);
            assert.strictEqual(whoButtons(b).length, state !== 'closed' && !more.hideNumbers ? 1 : 0);
        }
        const kept = { ...P.summary(v, T0), test: true, url: VOTE_URL, runoff: VOTE_URL, pictures: SIX.map((name, i) => ({ name, label: WORST_CHOICES[i] })) };
        for (const spelled of [false, true]) pingsNobody(fits(P.result({ ...kept, spelled }), `${f}, the result`) && P.result({ ...kept, spelled }));
    }
});
/** So many votes for each choice and for Other, from people with ids as long as they can get. */
function crowd(perChoice, over = {}) {
    let n = 0;
    const v = vote({ names: true, question: WORST_QUESTION, choices: WORST_CHOICES, images: SIX, ...over });
    const ballots = [...v.choices.keys(), 'other'].flatMap((choice) => Array.from({ length: perChoice }, () => [String(10n ** 19n + BigInt(++n)), { choice, at: T0, n, told: true, ...(choice === 'other' ? { text: 'x'.repeat(200) } : {}) }]));
    return { ...v, ballots: Object.fromEntries(ballots) };
}
test('the list: at most 25 names for each choice, then a number; with 6 long choices and a crowd it still fits Discord', () => {
    for (const [many, more] of [[0, ''], [1, ''], [25, ''], [26, ' and 1 more'], [37, ' and 12 more'], [999, ' and 974 more']]) {
        const v = { ...crowd(many), reworded: [WORST_CHOICES] };
        for (const now of [T0 + HOUR, v.closesAt]) {
            const answer = P.whoVoted(v, { userId: String(10n ** 19n + 1n), now });
            if (!many && now < v.closesAt) { assert.strictEqual(answer, P.text.who.first()); continue; }
            const { title, description, fields } = answer.embeds[0];
            assert.deepStrictEqual(fields.map((f) => f.name), [...WORST_CHOICES, 'Other'].map((c) => `${c} · ${P.count(many)}`));
            for (const f of fields) {
                assert.ok(f.name.length <= 256 && f.value.length >= 1 && f.value.length <= 1024, `${f.value.length} characters`);
                assert.deepStrictEqual([(f.value.match(/<@\d+>/g) || []).length, f.value.replace(/<@\d+>(, )?/g, '')], [Math.min(many, 25), many ? more : 'Nobody']);
            }
            const whole = [title, description, ...fields.flatMap((f) => [f.name, f.value])].join('').length;
            assert.ok(fields.length <= 25 && title.length <= 256 && description.length <= 4096 && whole <= 6000, `${whole} characters`);
        }
    }
});
test('the list: in the order of the votes, without a typed idea, and it says that votes can change only while they can', () => {
    const v = votes(vote({ names: true, color: 'red' }), [['9', 0], ['3', 0], ['5', 'other', 'Lemon'], ['7', 1], ['9', 1], ['4', 0]]);
    const [open, over] = [T0 + HOUR, v.closesAt].map((now) => P.whoVoted(v, { userId: '9', now }).embeds[0]);
    for (const list of [open, over]) {
        assert.deepStrictEqual(list.fields.map((f) => [f.name, f.value]), [['Apple · 2 votes', at('3', '4')], ['Berry · 2 votes', at('7', '9')], ['Cocoa · 0 votes', list === open ? 'Nobody yet' : 'Nobody'], ['Other · 1 vote', at('5')]]);
        assert.deepStrictEqual([list.title, list.color], ['👥 Who voted for what', ACCENTS.red]);
        assert.doesNotMatch(JSON.stringify(list), /Lemon/);
    }
    assert.deepStrictEqual([open.description, over.description], ['Best cake?\n5 votes so far. Press the button again later, because votes can change.', 'Best cake?\n5 votes']);
    assert.deepStrictEqual(P.whoVoted(P.summary(v, T0), { userId: '404', now: T0 }).embeds, [over], 'the same from the past');
});

test('"Who voted?" while the vote is open: only after voting, only for that person, and always as it stands right now', async () => {
    const w = await naming();
    assert.strictEqual(w.vote().names, true);
    assert.strictEqual(await w.who('1001'), 'Vote first, then you can see it.');
    await w.click('1002', 0); await w.idea('1003', 'Lemon');
    assert.strictEqual(await w.who('1001'), 'Vote first, then you can see it.', 'others voted, but this person did not');
    await w.click('1001', 0);
    assert.deepStrictEqual(await w.who('1001'), { 'Apple · 2 votes': at('1002', '1001'), 'Berry · 0 votes': 'Nobody yet', 'Cocoa · 0 votes': 'Nobody yet', 'Other · 1 vote': at('1003') });
    await w.click('1002', 2);
    const after = { 'Apple · 1 vote': at('1001'), 'Berry · 0 votes': 'Nobody yet', 'Cocoa · 1 vote': at('1002'), 'Other · 1 vote': at('1003') };
    assert.deepStrictEqual([await w.who('1001'), await w.who('1003')], [after, after], 'before the post itself has the new numbers');
    await w.boot();
    assert.deepStrictEqual(await w.who('1002'), after, 'after a restart');
    assert.strictEqual(await w.who('1005'), 'Vote first, then you can see it.');
    assert.doesNotMatch(w.messages.map((m) => said(m.body)).join('\n').replace(/^> .*$/gm, ''), /<@100/, 'in public there is no list');
});
test('the vote closes: the button is on the result, for everybody, and stays there; history shows the names in its answer', async () => {
    const w = await naming();
    await w.click('1001', 0); await w.click('1002', 0); await w.idea('1003', 'Lemon'); await w.click('1004', 1); await w.click('1004', 0);
    await w.run(w.vote().closesAt + MINUTE, HOUR);
    const [post] = w.posts(), [result] = w.results(), final = { 'Apple · 3 votes': at('1001', '1002', '1004'), 'Berry · 0 votes': 'Nobody', 'Cocoa · 0 votes': 'Nobody', 'Other · 1 vote': at('1003') };
    assert.deepStrictEqual([whoButtons(post.body).length, labels(result.body)], [0, ['See the vote', 'Who voted?']]);
    assert.doesNotMatch(said(result.body).replace(/^> .*$/gm, ''), /<@/, 'the names come only when somebody asks');
    for (const userId of ['1001', '4242']) assert.deepStrictEqual(await w.who(userId, { on: result }), final);
    await w.boot();
    assert.deepStrictEqual(await w.who('4242', { on: result }), final);

    const again = await w.say('history 1', { from: '4242' });
    assert.ok(again.endsWith(`**Who voted for what**\n**Apple:** ${at('1001', '1002', '1004')}\n**Other:** ${at('1003')}`), again);
    assert.deepStrictEqual([labels(fits(w.lastReply)), body(w.lastReply).allowed_mentions.parse], [['See the vote'], []], 'no button for what is there already');
    assert.doesNotMatch(await w.say('history'), /<@/);
    await w.say('', { from: '4242' });
    assert.deepStrictEqual(labels(body(w.lastReply)), ['See the vote', 'Who voted?'], 'the last result looks like the result');
    assert.deepStrictEqual(await w.who('4242', { on: w.answers.at(-1) }), final);
    for (const m of w.private) assert.doesNotMatch(JSON.stringify(m.body), /<@/, 'no names in private messages');
});
test('history: with too many names for one message it has the button instead, and always fits', () => {
    for (const many of [1, 5, 25, 26, 300]) {
        const v = crowd(many), pictures = SIX.map((name, i) => ({ name, label: WORST_CHOICES[i] }));
        const b = fits(P.result({ ...P.summary(v, T0), url: VOTE_URL, pictures, spelled: true }), `${many} for each`);
        assert.notStrictEqual(/Who voted for what/.test(said(b)), whoButtons(b).length === 1, `${many}: the names or the button`);
        assert.strictEqual(whoButtons(b).length, many >= 25 ? 1 : 0, String(many));
    }
});
test('who voted for what is kept after the closing only for a vote that was started with it, and nowhere but in the past', async () => {
    const voters = async (w) => {
        await w.click('777001', 0); await w.click('777002', 1); await w.idea('777003', 'Lemon'); await w.idea('777004', 'Plum'); await w.click('777004', 2);
        await w.advance(20 * SECOND);
    };
    for (const picked of [['other', 'dms', 'call'], ['other', 'hide', 'dms', 'call']]) {
        const w = await naming({ picked });
        await voters(w);
        await w.say('close real'); await w.run(w.now + 5 * MINUTE);
        const { past, mailings, trials } = w.state();
        assert.deepStrictEqual(['who' in past[0], 'names' in past[0], mailings, trials], [false, false, [], undefined]);
        for (const voter of ['777001', '777002', '777004']) assert.ok(!w.disk.includes(voter), `${picked}: ${voter} is still on the disk`);
        for (const typed of ['history', 'history 1', '']) { assert.doesNotMatch(await w.say(typed), /77700[124]/); assert.strictEqual(whoButtons(body(w.lastReply)).length, 0, typed); }
        for (const userId of ['777001', '4242']) assert.strictEqual(await w.who(userId), P.text.who.secret(), 'also when somebody makes up the button');
    }
    const w = await naming();
    await voters(w);
    w.onPrivate = (what) => { if (what === 'send') throw unavailable(); };       // so the list for the private messages stays a while
    await quietly(() => w.say('close real'));
    const { past, mailings, open } = w.state();
    assert.deepStrictEqual([past[0].who, past[0].names, open], [[['777001'], ['777002'], ['777004'], ['777003']], true, []]);
    assert.deepStrictEqual([mailings.length, 'who' in mailings[0], mailings[0].left.length], [1, false, 4], 'the list for the private messages does not say what anybody voted for');
    assert.ok(!('ballots' in past[0]) && !JSON.stringify(past[0]).includes('Plum'));
    for (const how of ['cancelled', 'deleted by hand']) {
        const gone = await naming();
        await voters(gone);
        const [post] = gone.posts();
        if (how === 'cancelled') await gone.say('cancel real');
        else { gone.messages.splice(gone.messages.indexOf(post), 1); await quietly(() => gone.run(gone.now + 2 * HOUR)); }
        assert.deepStrictEqual([gone.state().open, gone.state().past, /77700\d/.test(gone.disk)], [[], [], false], how);
        assert.strictEqual(await gone.who('777001', { on: post }), P.text.who.gone(), how);
    }
});
test('a vote that does not show it never does, whoever asks for it and however, open or closed', async () => {
    const w = await opened({}, START, pics(3));
    const id = w.vote().id;
    await w.click('1001', 0); await w.click('1002', 1);
    const ask = async (userId, options) => { const i = w.press(userId, `pv:${id}:who`, options); await i.done; return i.replies.map(said).join(); };
    for (const userId of ['1001', '4242', ADMIN]) assert.strictEqual(await ask(userId), P.text.who.secret());
    for (const kind of ['select', 'modal']) assert.doesNotMatch(await ask('1001', { kind, text: 'x' }), /<@/);
    assert.strictEqual(w.counts().join(), '1,1,0,0');
    await w.say('close real');
    for (const userId of ['1001', '4242', ADMIN]) assert.strictEqual(await ask(userId), P.text.who.secret());
    for (const junk of ['pv:nothing:who', 'pv:preview:who', 'pv:dm:who', 'pv:constructor:who']) { const i = w.press('1001', junk); await i.done; assert.strictEqual(heard(i), P.text.who.gone(), junk); }
});
test('hidden numbers: nobody can see the names while it is open, not even with a made-up button, and everybody can under the result', async () => {
    const w = await naming({ picked: ['other', 'hide', 'dms', 'call', 'names'] });
    const [post] = w.posts();
    assert.ok(said(post.body).includes(TOLD_LATER) && !said(post.body).includes(TOLD));
    await w.click('1001', 2); await w.click('1002', 2); await w.advance(MINUTE);
    assert.strictEqual(whoButtons(post.body).length, 0);
    for (const userId of ['1001', '4242']) assert.strictEqual(await w.who(userId, { on: post }), P.text.who.later());
    await w.say('close real');
    assert.strictEqual((await w.who('4242', { on: w.results()[0] }))['Cocoa · 2 votes'], at('1001', '1002'));
});
test('the button on a result that is out before the closing is saved: it works for everybody already, and nothing is posted twice', async () => {
    for (const picked of [['other', 'names'], ['other', 'hide', 'names']]) {
        const w = await naming({ picked });
        await w.click('1001', 1);
        w.onSend = (phase) => { if (phase === 'after') w.saveWorks = false; };
        await quietly(() => w.say('close real'));
        assert.deepStrictEqual([w.results().length, w.state().open.length, w.state().past.length], [1, 1, 0], 'between the two');
        assert.strictEqual((await w.who('4242', { on: w.results()[0] }))['Berry · 1 vote'], at('1001'));
        w.onSend = null; w.saveWorks = true;
        await quietly(() => w.run(w.now + 5 * MINUTE));
        assert.deepStrictEqual([w.results().length, w.state().past[0].who], [1, [[], ['1001'], [], []]]);
        assert.strictEqual((await w.who('4242', { on: w.results()[0] }))['Berry · 1 vote'], at('1001'));
    }
});
test('"Who voted?" only reads: it saves nothing, sends nothing, and is answered while the closing and the private messages hang', async () => {
    const w = await naming();
    await w.click('1001', 1);
    const before = [w.saves, w.sends, w.editTries, w.gets, w.privateCalls.length, w.timers.length, w.disk];
    for (let n = 0; n < 50; n++) await w.who(n % 2 ? '1001' : '4242');
    assert.deepStrictEqual([w.saves, w.sends, w.editTries, w.gets, w.privateCalls.length, w.timers.length, w.disk], before);
    w.saveWorks = false;
    assert.ok((await w.who('1001'))['Berry · 1 vote'], 'also on a disk that cannot be written');
    w.saveWorks = true;

    const never = () => new Promise(() => {});
    w.client.channels.fetch = never; w.client.rest.get = never; w.client.users.createDM = never;
    w.now = w.vote().closesAt - SECOND;
    w.desk.tick();
    await settle();
    assert.ok((await w.who('1001'))['Berry · 1 vote']);
    assert.strictEqual(await w.who('4242'), P.text.who.first());
    w.now += 2 * SECOND;
    w.desk.tick();
    await settle();
    assert.deepStrictEqual([w.state().open.length, w.results().length], [1, 0], 'the closing hangs');
    assert.ok((await w.who('4242'))['Berry · 1 vote'], 'the time is up, so it is for everybody');
});
test('no text tells a voter of such a vote that it is a secret: the post, every answer, the private messages, the result, history', async () => {
    const promise = /secret|anonym|between you|nobody (else )?(can |will )?(see|know)|only you|not shown|not public|hidden|never see/i;
    const allowed = [NOT_SECRET, NOT_SECRET_LATER, 'so what you type is not shown.'];              // the last one is about the typed idea, and true
    for (const hide of [[], ['hide']]) {
        const [yours, note] = hide.length ? [YOURS_LATER, NOT_SECRET_LATER] : [YOURS, NOT_SECRET];     // with hidden numbers there is no button to press yet
        const w = await naming({ picked: ['other', 'dms', 'call', 'names', ...hide] });
        const [post] = w.posts(), seen = [said(post.body)];
        assert.ok(seen[0].includes(hide.length ? TOLD_LATER : TOLD));
        const first = await w.click('1001', 0), changed = await w.click('1001', 1), typed = await w.idea('1002', 'Rude');
        await w.say('hide 1002', { from: MOD });
        const taken = await w.idea('1002', 'Rude too');
        for (const i of [first, changed, typed, taken]) assert.ok(heard(i).endsWith(yours) && heard(i).split('👥').length === 2, heard(i));
        await w.advance(MINUTE);
        for (const userId of ['1001', '1002']) assert.ok(said(w.letters(userId, 'vote')[0].body).includes(`\n${note}\n`), said(w.letters(userId, 'vote')[0].body));
        seen.push(...[first, changed, typed, taken, await w.click('1001', 1)].map(heard), ...w.private.map((m) => said(m.body)), said(post.body));
        await w.flip(w.letters('1001', 'vote')[0]).done;
        seen.push(said(w.letters('1001', 'vote')[0].body));
        await w.say('close real'); await w.run(w.now + 5 * MINUTE);
        await w.flip(w.letters('1002', 'vote')[0]).done;
        for (const userId of ['1001', '1002']) assert.ok(said(w.letters(userId, 'vote')[0].body).includes(`\n${note}\n`), 'also after the switch, and once the vote is closed');
        seen.push(...w.messages.map((m) => said(m.body)), ...w.private.map((m) => said(m.body)), await w.say('history 1'), await w.say('history'), await w.say(''));
        assert.ok(seen.length >= 14 && seen.every((t) => t));
        for (const t of seen) assert.doesNotMatch(allowed.reduce((rest, x) => rest.replaceAll(x, ''), t), promise, t);
    }
    // And the other way round: a vote without the option says nothing about it anywhere.
    const w = await naming({ picked: ['other', 'dms', 'call'] });
    const click = await w.click('1001', 0), idea = await w.idea('1002', 'Lemon');
    assert.deepStrictEqual([heard(click), heard(idea)], [P.text.voted('Apple', false), P.text.ideaIn()]);
    await w.advance(MINUTE); await w.say('close real'); await w.run(w.now + 5 * MINUTE);
    for (const m of [...w.messages, ...w.private]) assert.doesNotMatch(JSON.stringify(m.body), ABOUT_NAMES);
});
test('the longest private message about such a vote fits, and ends as every one does', () => {
    const v = { ...votes(vote({ names: true, test: true, question: WORST_QUESTION, choices: WORST_CHOICES }), [['1', 'other', fill('*')]]), reworded: [WORST_CHOICES] };
    const [e] = body(P.voteLetter(v, '1', { url: VOTE_URL, off: true })).embeds;
    assert.ok(e.title.length <= 256 && e.description.length <= 4096);
    assert.deepStrictEqual([e.description.split('\n').at(-1), e.description.split('\n').at(-2).startsWith('🧪')], ['💜 Thanks for voting!', true]);
});
test('hide takes the typed idea and leaves the name under Other, on the open vote and in the past', async () => {
    const w = await naming();
    await w.idea('1003', 'Rude thing'); await w.click('1001', 0);
    await w.say('hide 1003', { from: MOD });
    const under = { 'Apple · 1 vote': at('1001'), 'Berry · 0 votes': 'Nobody yet', 'Cocoa · 0 votes': 'Nobody yet', 'Other · 1 vote': at('1003') };
    assert.deepStrictEqual(await w.who('1001'), under);
    await w.idea('1004', 'Rude again'); await w.say('close real');
    const [result] = w.results();
    assert.match(said(result.body), /Rude again/);
    await w.say('hide 1004', { from: MOD });
    assert.doesNotMatch(said(result.body), /Rude/);
    assert.deepStrictEqual(labels(result.body), ['See the vote', 'Who voted?'], 'the result keeps its button');
    assert.strictEqual((await w.who('4242', { on: result }))['Other · 2 votes'], at('1003', '1004'));
    const again = await w.say('history 1');
    assert.ok(again.includes(`**Other:** ${at('1003', '1004')}`) && !/Rude/.test(again + w.disk), again);
});
test('a run-off takes it over: said on its post, with its own list; the offer to the officials names nobody', async () => {
    for (const hide of [[], ['hide']]) {
        const w = await naming({ picked: ['other', 'dms', 'call', 'names', ...hide] });
        await w.click('1001', 0); await w.click('1002', 2);
        await w.say('close real');
        const [offer] = w.state().offers, [ask] = inOffice(w);
        assert.deepStrictEqual([offer.names, /100\d/.test(JSON.stringify(offer)), /100\d/.test(JSON.stringify(ask.body))], [true, false, false]);
        await w.press(ADMIN, buttons(ask.body)[0].custom_id, { on: ask }).done; await settle();
        const [post] = runoffs(w), first = w.results()[0], { id } = w.vote();
        assert.deepStrictEqual([w.vote().names, w.vote().ballots, whoButtons(post.body).length], [true, {}, hide.length ? 0 : 1]);
        assert.ok(said(post.body).includes(hide.length ? TOLD_LATER : TOLD));
        assert.deepStrictEqual([labels(first.body), /second vote/.test(said(first.body))], [['See the vote', 'Who voted?'], true], 'the first result keeps its button with the new line');
        const press = async (userId, on) => { const i = w.press(userId, `pv:${id}:who`, { on }); await i.done; return listed(i); };
        assert.strictEqual(await press('1001', post), hide.length ? P.text.who.later() : P.text.who.first(), 'a vote in the first one does not count here');
        await w.click('1001', 1); await w.say('close real');
        assert.deepStrictEqual(await press('4242', w.results()[1]), { 'Apple · 0 votes': 'Nobody', 'Cocoa · 1 vote': at('1001') });
        assert.strictEqual((await w.who('4242', { on: first }))['Apple · 1 vote'], at('1001'), 'the first list is still there');
    }
});
test('it is chosen before the start and never later: not in !picvote edit, and no change of an open vote touches it', async () => {
    for (const names of [true, false]) {
        const w = await naming({ picked: ['other', 'dms', 'call', ...(names ? ['names'] : [])] });
        await w.click('1001', 0);
        const panel = await editing(w);
        assert.doesNotMatch(JSON.stringify(panel.on.body), /who voted|names/i);
        await panel.words('Best pie?'); await panel.days(1);
        for (const values of [['names'], []]) await w.press(ADMIN, `pv:${w.namesId}:options`, { kind: 'select', values, on: w.panel }).done;
        await w.advance(MINUTE);
        assert.deepStrictEqual([w.vote().question, w.vote().names, whoButtons(w.posts()[0].body).length], ['Best pie?', names || undefined, names ? 1 : 0]);
        await w.say('close real');
        assert.strictEqual('who' in w.state().past[0], names);
    }
});
test('the list says that the wording was changed, like everything that says what somebody picked: open, under the result, and for a closed test vote', async () => {
    const CHANGED = '\nAn official changed the wording after the first votes were in.';
    for (const isTest of [false, true]) {
        const w = await naming({ isTest });
        await (await editing(w)).words('Best tart?');
        await w.click('1001', 0, { isTest });
        assert.ok(!(await w.list('1001')).description.includes(CHANGED), 'nobody had voted yet');
        await (await editing(w)).words('Worst tart?', ['Mud', 'Berry', 'Cocoa']);
        const open = await w.list('1001');
        assert.deepStrictEqual([open.fields[0], open.description], [{ name: 'Mud · 1 vote', value: at('1001') }, `Worst tart?\n1 vote so far. Press the button again later, because votes can change.${CHANGED}`]);
        await w.say(isTest ? 'close test' : 'close real');
        await w.boot();
        const over = await w.list('4242', { on: w.results(isTest ? 'admin' : undefined)[0] });
        assert.deepStrictEqual([over.fields[0], over.description], [open.fields[0], `Worst tart?\n1 vote${CHANGED}`], isTest ? 'a test vote' : 'a real one');
    }
});
test('the panel says who will see the names, and with hidden numbers that nobody does before the vote closes', () => {
    const draft = P.createDraft({ id: 'a', question: 'Q', choices: ['A', 'B'], days: 7, images: ['1.png'], by: ADMIN, now: T0 });
    const said5 = (more) => menuOf(fits(P.panel({ ...draft, ...more }, T0)), 'options').options.find((o) => o.value === 'names').description;
    for (const names of [{}, { names: true }]) {
        assert.strictEqual(said5(names), 'To those who have voted, and once it closes to everybody. The post says so');
        assert.strictEqual(said5({ ...names, hideNumbers: true }), 'To everybody once it closes, and to nobody before. The post says so');
    }
});
test('a panel that 3.49.0 drew does not offer it: using its options leaves it off, and a draft that has it keeps it', () => {
    const draft = P.createDraft({ id: 'a', question: 'Q', choices: ['A', 'B'], days: 7, images: ['1.png'], by: ADMIN, now: T0 }), offered = ['other', 'hide', 'dms', 'call'];
    assert.strictEqual('names' in P.pick(frozen(draft), 'options', ['other', 'dms'], offered), false);
    assert.strictEqual(P.pick(frozen({ ...draft, names: true }), 'options', ['other', 'dms'], offered).names, true);
    for (const [menu, values] of [['color', ['red']], ['days', ['3']]]) assert.strictEqual(P.pick(frozen({ ...draft, names: true }), menu, values).names, true, menu);
    assert.strictEqual('names' in P.pick(frozen({ ...draft, names: true }), 'options', ['other', 'dms']), false, 'unticked');
});
test('a test vote works the same way, also after closing; it is in no history, and only the newest 5 are kept', async () => {
    const w = await naming({ isTest: true, color: 'gold' });
    const [post] = w.posts('admin'), first = w.namesId;
    assert.ok(said(post.body).includes(TOLD) && /🧪/.test(said(post.body)));
    assert.strictEqual(await w.who('1001', { on: post }), P.text.who.first());
    await w.click('1001', 0, { isTest: true }); await w.idea('1002', 'Trial idea', { isTest: true });
    assert.strictEqual((await w.who('1001', { on: post }))['Apple · 1 vote'], at('1001'));
    await w.say('close test');
    const [result] = w.results('admin'), final = { 'Apple · 1 vote': at('1001'), 'Berry · 0 votes': 'Nobody', 'Cocoa · 0 votes': 'Nobody', 'Other · 1 vote': at('1002') };
    await w.boot();
    assert.deepStrictEqual(await w.who('4242', { on: result }), final);
    assert.strictEqual((await w.list('4242', { on: result })).color, ACCENTS.gold, 'in the color of that vote');
    assert.deepStrictEqual([w.state().past, w.state().trials.length, /Trial idea/.test(w.disk), await w.say('history')], [[], 1, false, P.text.noneYet()]);
    for (let n = 1; n <= 5; n++) {
        await w.use('test'); await w.click('1001', 1, { isTest: true }); await w.say('close test');
        assert.strictEqual(w.state().trials.length, Math.min(n + 1, 5));
    }
    const ask = async (id) => { const i = w.press('4242', `pv:${id}:who`, { on: result }); await i.done; return listed(i); };
    assert.strictEqual(await ask(first), P.text.who.gone(), 'the sixth pushed the first one out');
    assert.strictEqual((await ask(w.state().trials[0].id))['Berry · 1 vote'], at('1001'));

    const plain = await naming({ isTest: true, picked: ['other', 'dms', 'call'] });
    await plain.click('1001', 0, { isTest: true }); await plain.say('close test'); await plain.run(plain.now + 5 * MINUTE);
    assert.deepStrictEqual(['trials' in plain.state(), /1001/.test(plain.disk)], [false, false], 'nothing is kept of a test without it');
});
test('stopped before or after every single save of a closing: one result, and the names under it', async () => {
    for (const when of ['before', 'after']) for (let save = 1; save <= 4; save++) {
        const w = await naming();
        await w.click('1001', 0); await w.idea('1002', 'Plum');
        w.killAt = { save: w.saves + save, when };
        await quietly(() => w.say('close real').catch((e) => { if (!w.dead) throw e; }));
        w.killAt = null;
        if (w.dead) w.restart();
        await quietly(() => w.run(w.now + 10 * MINUTE));
        if (!w.state().past.length) await quietly(() => w.say('close real'));
        assert.deepStrictEqual([w.results().length, w.state().past[0].who], [1, [['1001'], [], [], ['1002']]], `${when} save ${save}`);
        assert.strictEqual((await w.who('4242', { on: w.results()[0] }))['Apple · 1 vote'], at('1001'));
    }
});
test('junk where the names should be: votes close as always, and the button says that there is no list', async () => {
    for (const trials of [5, 'x', {}, [null, 1, 'x', {}]]) {
        const w = await naming({ isTest: true });
        w.disk = JSON.stringify({ ...w.state(), trials });
        w.restart();
        await w.click('1001', 0, { isTest: true }); await w.say('close test');
        assert.strictEqual(w.results('admin').length, 1, JSON.stringify(trials));
        assert.strictEqual((await w.who('4242', { on: w.results('admin')[0] }))['Apple · 1 vote'], at('1001'));
    }
    for (const who of [undefined, null, 'x', {}]) {
        const w = await naming();
        await w.click('1001', 0); await w.say('close real');
        const [entry] = w.state().past, [result] = w.results(), withPast = (past) => { w.disk = JSON.stringify({ ...w.state(), past }); w.restart(); };
        withPast([{ ...entry, who }]);
        assert.strictEqual(await w.who('1001', { on: result }), P.text.who.gone());
        assert.match(await w.say('history 1'), /Apple wins/);
        withPast([null, entry]);
        assert.strictEqual((await w.who('1001', { on: result }))['Apple · 1 vote'], at('1001'));
    }
});
test('back on 3.49.0 for a while, whose post does not say it: whoever voted there is only counted, never named, unless they vote again', async () => {
    const w = await naming();
    await w.click('1001', 0); await w.click('1002', 0); await w.click('1005', 0);
    const state = w.state(), [open] = state.open;
    // What that version stores for a click: 1003 and 1004 are new, 1002 had read it before and only changes the vote.
    Object.assign(open.ballots, { 1002: { ...open.ballots['1002'], choice: 1, at: w.now, n: 4 }, 1003: { choice: 0, at: w.now, n: 5 }, 1004: { choice: 2, at: w.now, n: 6 } });
    open.counter = 6;
    w.disk = JSON.stringify(state);
    await w.boot();
    const counted = { 'Apple · 3 votes': `${at('1001', '1005')} and 1 more`, 'Berry · 1 vote': at('1002'), 'Cocoa · 1 vote': '1 vote without a name', 'Other · 0 votes': 'Nobody yet' };
    assert.deepStrictEqual([await w.who('1001'), await w.who('1003')], [counted, counted]);
    await w.click('1003', 1); await w.say('close real');
    assert.deepStrictEqual(w.state().past[0].who, [['1001', '1005'], ['1002', '1003'], [], []]);
    assert.deepStrictEqual((await w.who('4242'))['Cocoa · 1 vote'], '1 vote without a name');
    assert.ok(!JSON.stringify(w.state().past).includes('1004'), 'and not kept');
    assert.ok((await w.say('history 1')).endsWith(`**Apple:** ${at('1001', '1005')}\n**Berry:** ${at('1002', '1003')}\n**Cocoa:** 1 vote without a name`));
});
test('the votes that older versions opened stay secret: no button, no word about it, and nothing of it is kept', async () => {
    const w = handedOver(), id = OLD.vote.id;
    await w.desk.tick();
    await w.click('1009', 2); await w.advance(MINUTE);
    const [post] = w.posts();
    assert.doesNotMatch(JSON.stringify(post.body), ABOUT_NAMES);
    const i = w.press('1009', `pv:${id}:who`, { on: post });
    await i.done;
    assert.strictEqual(heard(i), P.text.who.secret());
    await quietly(() => w.run(OLD.vote.closesAt + 10 * MINUTE, HOUR));
    assert.deepStrictEqual([w.results().length, 'who' in w.state().past[0], w.state().mailings], [1, false, []]);
    for (const voter of ['1001', '1002', '1003', '1009']) assert.ok(!w.disk.includes(`"${voter}"`), voter);
});

test('the privacy page says that the pick of such a vote stays after it closes, and that everybody can look it up', () => {
    const page = path.join(__dirname, '..', '..', 'legal', 'xy-elder-privacy.md');
    const lines = fs.readFileSync(page, 'utf8').split('\n');
    assert.match(lines.find((l) => l.startsWith('| Your pick in a picture vote |')) || '', /who voted for what.* last 200 votes/);
    assert.match(lines.find((l) => l.startsWith('- **Everyone in the server**')) || '', /who voted for what/);
});

// ── Whatever goes wrong with these, and state files of other versions ───────

/** A tied vote of three pictures, from nearly the end until long after it, with a change on the way. `harm(w)` comes first. */
async function tiedWay(harm, w) {
    w ||= await opened({}, START, pics(3));
    for (const [id, choice] of [['1001', 0], ['1002', 2]]) await w.click(id, choice);
    await w.advance(20 * SECOND);
    const end = w.vote().closesAt;
    await quietly(async () => {
        await w.run(end - 13 * HOUR, 6 * HOUR);
        harm(w);
        await w.run(end - 11 * HOUR, 10 * MINUTE);
        await w.click('1003', 1);
        await w.run(end, 10 * MINUTE);
        await w.run(end + 2 * HOUR, 10 * MINUTE);
        for (const m of inOffice(w)) for (const b of buttons(m.body)) await w.press(ADMIN, b.custom_id, { on: m }).done;
        await w.run(end + 9 * DAY, 3 * HOUR);
    });
    return end;
}
test('an error in any of the rules for the last call and the run-off: clicks, closing, result and private messages are untouched', async () => {
    const names = ['callDue', 'callMissed', 'hasCall', 'callText', 'callMessage', 'isCallOf', 'callResult', 'createOffer', 'offerIsOver', 'createRunoff', 'offerMessage', 'isOfferOf'];
    for (const name of names) {
        assert.strictEqual(typeof P[name], 'function', name);
        const real = P[name], w = await opened({}, START, pics(3));
        P[name] = () => { throw new Error(`broken: ${name}`); };
        try {
            const end = await tiedWay(() => {}, w);
            const first = w.results()[0], past = w.state().past[0];
            assert.deepStrictEqual([first.at, past.total, past.question, w.letters(null, 'result').filter((m) => linkOf(m.body) === w.link(first)).length], [end, 3, 'Best cake?', 3], name);
            assert.deepStrictEqual(w.reports.filter((r) => /❌/.test(r)), [], `${name}: ${w.reports.join('\n')}`);
            await w.say('start Next one? | A | B', { files: [pic()] });
            assert.ok(w.vote(), name);
        } finally { P[name] = real; }
    }
});
test('nothing but the vote\'s own channel works, or nothing but the private messages does not: the vote closes on time, once', async () => {
    for (const harm of [
        (w) => { w.exists.delete('general'); w.exists.delete('office'); w.exists.delete('admin'); },
        (w) => { w.onSend = (phase, p, id) => { if (id !== 'votes') throw unavailable(); }; },
        (w) => { w.onSend = (phase, p, id) => { if (id !== 'votes' && phase === 'after') throw unavailable(); }; w.onGet = (route) => { if (!route.includes('/votes/')) throw unavailable(); }; },
        (w) => { w.onEdit = (when, id) => { if (inGeneral(w).concat(inOffice(w)).some((m) => m.id === id)) throw unavailable(); }; },
        (w) => { w.onPrivate = () => { throw unavailable(); }; },
    ]) {
        const w = await opened({}, START, pics(3)), end = await tiedWay(harm, w);
        assert.deepStrictEqual([w.results().filter((m) => !/Run-off/.test(said(m.body))).map((m) => m.at), inGeneral(w).length <= 2, inOffice(w).length <= 1], [[end], true, true], String(harm));
        assert.deepStrictEqual(w.reports.filter((r) => /❌/.test(r)), [], String(harm));
        assert.deepStrictEqual([w.state().offers || [], w.state().fixes || [], w.state().open], [[], [], []], `${harm}: it stopped trying`);
    }
});
test('junk where the new state should be: votes open and close as if it was not there', async () => {
    for (const junk of [
        { offers: 5, fixes: 'x' }, { offers: {}, fixes: null }, { offers: [null, 1, {}, { at: 'x' }], fixes: [null, {}, []] },
        { offers: [{ id: 'junk', at: T0 }, { id: 'old', at: 0 }, { id: 'old2', at: 1, asked: {} }], fixes: [{ id: 'junk', at: T0 }, { id: 'j2', at: T0, result: 'nothing' }, { id: 'j3', at: T0, channelId: 'general', messageId: '5' }] },
    ]) {
        const w = await opened({}, START, pics(3));
        w.disk = JSON.stringify({ ...w.state(), ...junk });
        w.restart();
        const end = await tiedWay(() => {}, w);
        assert.strictEqual(w.results()[0].at, end, JSON.stringify(junk));
        assert.deepStrictEqual([runoffs(w).length, w.state().offers, w.state().fixes, w.reports.filter((r) => /❌/.test(r))], [1, [], [], []], JSON.stringify(junk));
    }
    // An entry in the list of past votes that is none. Nothing the bot writes looks like that, but a closing must not depend on it.
    for (const voters of [[['1001', 0], ['1002', 2]], [['1001', 0]], []]) {
        const w = await opened({}, START, pics(3));
        for (const [id, choice] of voters) await w.click(id, choice);
        w.disk = JSON.stringify({ ...w.state(), past: [null] });
        w.restart();
        await quietly(() => w.run(T0 + 8 * DAY, 30 * MINUTE));
        assert.deepStrictEqual([w.results().map((m) => m.at - T0), w.state().open, w.state().past.length, w.reports.filter((r) => /❌/.test(r))], [[7 * DAY], [], 2, []], `${voters.length} votes`);
    }
    for (const call of [null, 5, 'x', {}, { triedAt: 'x' }, { messageId: 7 }, []]) {
        const w = await opened();
        w.disk = JSON.stringify({ ...w.state(), open: [{ ...w.state().open[0], call }] });
        w.restart();
        await quietly(() => w.run(T0 + 8 * DAY, 30 * MINUTE));
        assert.deepStrictEqual([w.results().length, w.results()[0].at - T0, w.state().open], [1, 7 * DAY, []], JSON.stringify(call));
    }
});

test('the vote that 3.46.2 opened gets a last call, and its result at its time, once', async () => {
    const w = handedOver(), end = OLD.vote.closesAt;
    const [post] = w.posts();
    await quietly(async () => { await w.run(end - 12 * HOUR - MINUTE, HOUR); });
    assert.strictEqual(inGeneral(w).length, 0);
    await quietly(async () => { await w.run(end - 12 * HOUR + MINUTE); });
    assert.deepStrictEqual([inGeneral(w).length, inGeneral(w)[0].body.content.includes(OLD.vote.question)], [1, true]);
    await quietly(async () => { await w.run(end, 5 * MINUTE); await w.run(end + 5 * MINUTE); });
    assert.deepStrictEqual([w.results().map((m) => m.at), w.posts().length, w.posts()[0].id === post.id], [[end], 1, true]);
    assert.ok(inGeneral(w)[0].body.content.includes(w.link(w.results()[0])));
});
test('the vote that 3.46.2 opened: with everything new failing, it is changed, or closed on time, and its result is there once', async () => {
    for (const harm of [
        (w) => { w.exists.delete('general'); w.exists.delete('office'); w.exists.delete('admin'); },
        (w) => { w.onSend = (phase, p, id) => { if (id !== 'votes') throw unavailable(); }; },
        (w) => { w.onSend = (phase, p, id) => { if (id !== 'votes' && phase === 'after') throw unavailable(); }; },
        (w) => { const real = w.client.channels.fetch; w.client.channels.fetch = (id) => (id === 'votes' ? real(id) : new Promise(() => {})); },
    ]) {
        const w = handedOver(), end = OLD.vote.closesAt;
        harm(w);
        await quietly(() => w.run(end + 30 * HOUR, 10 * MINUTE));
        assert.deepStrictEqual([w.results().map((m) => m.at), w.state().open.length, w.state().past.length], [[end], 0, 1], String(harm));
    }
    const w = handedOver(), end = OLD.vote.closesAt;
    const panel = await editing(w);
    await panel.words('Another question?'); await panel.days(1);
    await quietly(() => w.run(end + DAY + 5 * MINUTE, 10 * MINUTE));
    assert.deepStrictEqual([w.results().map((m) => m.at), w.state().past[0].question, w.state().past[0].total], [[end + DAY], 'Another question?', Object.keys(OLD.vote.ballots).length]);
});
for (const version of ['3.47.0', '3.48.0', '3.49.0']) {
    const old = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', `picture-vote-${version}.json`), 'utf8'));
    /** The state file and the messages that this version left behind, and the new version started on them. */
    const handed = () => {
        const w = world();
        w.now = old.now; w.disk = JSON.stringify(old.state);
        for (const m of old.messages) (m.channelId === 'admin' ? w.answers : w.messages).push({ id: m.id, channelId: m.channelId, at: m.at, authorId: 'elder', body: { flags: m.flags, components: JSON.parse(JSON.stringify(m.components)) }, files: m.files.map((name) => ({ name, bytes: name })) });
        for (const m of old.private) w.private.push({ id: m.id, channelId: `dm-${m.to}`, to: m.to, at: m.at, authorId: 'elder', body: { embeds: m.embeds, components: m.components }, files: m.files.map((name) => ({ name, bytes: name })) });
        return w.restart();
    };
    test(`the state of ${version}: its open vote, its past one and its panel go on working, with the new things on top`, async () => {
        const w = handed(), [vote] = old.state.open;
        const plain = (components) => JSON.stringify(components).replace(version === '3.47.0' ? NOTE : '', '');
        assert.strictEqual(plain(P.render(vote, { state: 'open' }).components), JSON.stringify(old.messages.find((m) => m.id === vote.messageId).components), 'the post looks as that version drew it');
        await w.desk.tick(); await settle();
        const panel = await editing(w);
        await panel.words('Better cake?'); await panel.days(1);
        await w.click('1005', 2); await w.advance(MINUTE);
        assert.deepStrictEqual(w.counts(), [2, 0, 2]);
        if (version !== '3.47.0') for (const id of ['1001', '1002', '1004']) assert.deepStrictEqual([w.letters(id, 'vote').filter((m) => /cake/.test(said(m.body))).length, /Better cake\?/.test(said(w.letters(id, 'vote').at(-1).body))], [1, true], id);
        await w.run(vote.closesAt + DAY - 11 * HOUR, 30 * MINUTE);
        assert.strictEqual(inGeneral(w).length, 1);
        await w.run(vote.closesAt + DAY + 5 * MINUTE, 5 * MINUTE);
        assert.deepStrictEqual(w.results().map((m) => linkOf(m.body)).filter((l) => l.endsWith(`/${vote.messageId}`)).length, 1);
        assert.match(inGeneral(w)[0].body.content, /ended in a tie/);
        const [ask] = inOffice(w);
        await w.press(ADMIN, buttons(ask.body)[0].custom_id, { on: ask }).done; await settle();
        assert.deepStrictEqual([runoffs(w).length, w.vote().color, w.vote().hideNumbers], [1, 'gold', true]);
        assert.match(await w.say('history'), /Better cake\?[^]*Best pie\?/);
    });
    if (old.private.length) test(`the private messages that ${version} sent: none is changed only for the thank-you, but it comes along with the next change, and with the result`, async () => {
        const w = handed(), before = JSON.stringify(w.private.map((m) => m.body)), sent = w.private.length;
        await w.boot(); await w.run(w.now + 5 * HOUR, 10 * MINUTE);
        assert.deepStrictEqual([JSON.stringify(w.private.slice(0, sent).map((m) => m.body)) === before, w.privateEdits], [true, []]);
        await w.click('1001', 1); await w.advance(MINUTE);
        assert.deepStrictEqual(w.privateEdits.map((e) => e.to), ['1001']);
        assert.match(said(w.letters('1001', 'vote').at(-1).body), /💜 Thanks for voting!/);
        const other = w.letters('1002', 'vote').at(-1);
        await w.say('close real'); await w.run(w.now + 5 * MINUTE);
        await w.flip(other).done;
        assert.match(other.body.embeds[0].description, /unless the vote ends early\. Vote messages are switched off\.$/m, 'the switch on an old message still finds its sentence');
        const results = w.letters(null, 'result').filter((m) => linkOf(m.body) === w.link(w.results().at(-1)));
        assert.ok(results.length >= 3 && results.every((m) => THANKED.includes(m.body.embeds[0].description.split('\n').at(-1))));
    });
    test(`the panel that ${version} drew starts its vote, and that one has a last call`, async () => {
        const w = handed();
        await w.say('close real');
        const [draft] = old.state.drafts;
        await w.press(ADMIN, `pv:${draft.id}:options`, { kind: 'select', values: ['other', 'hide', ...(version === '3.49.0' ? ['call'] : [])], on: w.answers[0] }).done;
        await w.press(ADMIN, `pv:${draft.id}:start`, { on: w.answers[0] }).done; await settle();
        assert.deepStrictEqual([w.vote().question, w.vote().hideNumbers, 'lastCall' in w.vote()], ['Best tart?', true, false]);
        await w.run(w.vote().closesAt + 5 * MINUTE, 30 * MINUTE);
        assert.strictEqual(inGeneral(w).length, 1);
    });
    test(`going back to ${version}: what it reads is still there with the same meaning, in an open vote, a past one and a panel`, async () => {
        const w = await tied();
        await w.again();
        await w.click('1001', 0);
        await panelled('new Next? | A | B', pics(2), {}, w);
        const like = (mine, theirs, what) => {
            for (const [key, value] of Object.entries(theirs)) {
                if (['hideNumbers', 'color', 'letters', 'dms', 'reworded', 'changes', 'changedAt'].includes(key)) continue;                  // only there when they are needed
                assert.ok(key in mine, `${what}: ${key} is missing`);
                assert.deepStrictEqual([typeof mine[key], Array.isArray(mine[key])], [typeof value, Array.isArray(value)], `${what}: ${key}`);
            }
        };
        like(w.vote(), { ...old.state.open[0] }, 'vote');
        like(w.state().past[0], old.state.past[0], 'past');
        like(w.draft(), old.state.drafts[0], 'panel');
        assert.deepStrictEqual(Object.keys(w.state()).filter((k) => !(k in old.state)).sort(), version === '3.47.0' ? ['fixes', 'mailings', 'offers'] : ['fixes', 'offers']);
    });
}

// ── The board: all pictures in one ──────────────────────────────────────────

/** A world where no board can be made. */
const boardless = (options) => { const w = world(options); w.onBoard = noBoard; return w; };
const noBoardLines = (w) => w.reports.filter((r) => /could not be put together/.test(r));
const large = (b) => media(b, 12).flatMap((g) => g.items);
const small = (b) => media(b, 11).map((t) => t.media.url.replace('attachment://', ''));

test('a vote with a board shows it as the only large picture, without a description; the small ones beside the choices keep theirs', () => {
    for (let n = 2; n <= 6; n++) for (const other of [true, false]) {
        const images = SIX.slice(0, n), choices = ['A', 'B', 'C', 'D', 'E', 'F'].slice(0, n), name = P.boardName({ images, choices, other });
        assert.strictEqual(name, n % 2 && other ? 'board-other.webp' : 'board.webp');
        const v = vote({ images, choices, board: name, ...(other ? {} : { other }) });
        assert.deepStrictEqual([v.board, 'tile' in v], [name, false], 'the tile for Other is on the board already');
        for (const state of ['open', 'preview', 'closed']) {
            const b = fits(P.render(v, { state }), `${n} pictures, ${state}`);
            assert.deepStrictEqual(large(b), [{ media: { url: `attachment://${name}` } }], 'Discord prints ALT over a picture with a description');
            assert.deepStrictEqual([small(b), media(b, 11).map((t) => t.description)], [images, choices]);
        }
        const longest = { ...P.createDraft({ id: 'mjzzzzzz', question: WORST_QUESTION, choices: WORST_CHOICES.slice(0, n), days: 9, images, board: name, by: ADMIN, now: T0 }), names: true, ...(other ? {} : { other }) };
        assert.deepStrictEqual(large(fits(P.panel(longest, T0), `the panel with ${n} pictures`)), [{ media: { url: `attachment://${name}` } }]);
    }
    assert.deepStrictEqual([P.boardName({ images: ['1.png'], choices: CHOICES }), P.boardName({ images: ['1.png'], choices: CHOICES, other: false })], [null, null], 'one picture for the whole vote is one picture already');
});
test('one picture for the whole vote: no board is made, and the log has nothing to say about it', async () => {
    const w = boardless();
    await w.say(START, { files: [pic()] });
    await w.say('preview Best cake? | A | B', { files: [pic()] });
    await panelled('new', [pic()], {}, w);
    await w.use('options', { values: [] }); await w.use('test');
    assert.deepStrictEqual([w.boards, noBoardLines(w), w.vote().images, 'board' in w.vote(), 'board' in w.draft()], [[], [], ['1.png'], false, false]);
});
test('the board of a vote is made once, of its own pictures in their order: no click, no change, no closing and no restart makes another', async () => {
    const w = await opened({}, START, pics(3)), post = w.posts()[0], drawn = () => shownIn(post.body);
    assert.deepStrictEqual([w.vote().board, w.boards[0].of.length, w.boards[0].of.at(-1)], ['board-other.webp', 4, 'Other']);
    await w.click('1001', 1); await w.idea('1002', 'Lemon'); await w.advance(MINUTE);
    await w.boot();
    const panel = await editing(w);
    await panel.words('Better cake?', ['Apple', 'Berry', 'Cherry']); await panel.days(1); await w.advance(MINUTE);
    assert.ok(/Better cake\?/.test(said(post.body)) && /Cherry/.test(said(post.body)));
    assert.deepStrictEqual(drawn(), [['board-other.webp']]);
    await w.say('close real');
    assert.deepStrictEqual([drawn(), w.boards.length, post.files.map((f) => f.name)], [[['board-other.webp']], 1, [...EACH, 'board-other.webp']]);
    const [result] = w.results();
    assert.deepStrictEqual([shownIn(result.body), small(result.body), result.files.map((f) => f.name)], [[['2.png']], [], ['2.png']], 'the winner alone, as before');
    assert.strictEqual(w.state().past[0].board, true);
});
test('a tie of a vote with a board: the tied pictures are small beside their names, because a phone cuts two that stand side by side', async () => {
    for (const files of [pics(3), pics(4)]) for (const withBoard of [true, false]) {
        const w = withBoard ? world() : boardless();
        await w.say(files.length === 4 ? 'start Best cake? | Apple | Berry | Cocoa | Date' : START, { files });
        await w.click('1001', 0); await w.click('1002', 2);
        await w.say('close real');
        const [result] = w.results();
        fits(result.payload);
        assert.deepStrictEqual([shownIn(result.body), small(result.body)], withBoard ? [[], ['1.png', '3.png']] : [[['1.png', '3.png']], []], `${files.length} pictures, board ${withBoard}`);
        assert.ok(all(result.body).filter((c) => c.type === 9).every((s, i) => s.components[0].content === `**${['Apple', 'Cocoa'][i]}**`));
        await w.say('');
        fits(w.lastReply);
    }
});
test('how much room the board has: what the pictures leave of the 25 MB that Discord takes', async () => {
    const MB = 1024 * 1024, files = (sizes) => sizes.map((n) => ({ attachment: { length: n } }));
    assert.strictEqual(P.roomForBoard(files([MB, MB])), 22 * MB + 900 * 1024);
    assert.strictEqual(P.roomForBoard(files(Array(6).fill(4 * MB))), 900 * 1024, 'also beside the largest pictures that are allowed');
    const w = await opened({}, START, pics(3));
    assert.strictEqual(w.boards[0].maxBytes, P.LIMITS.totalBytes + 900 * 1024 - w.posts()[0].files.slice(0, 3).reduce((n, f) => n + f.bytes.length, 0));
});
test('no board can be made: start, test, preview and new go on and look as they did before there were boards; one line goes to the log, and no answer says a word about it', async () => {
    for (const n of [2, 3]) for (const command of ['start', 'test', 'preview', 'new']) {
        const typed = `${command} Best cake? | ${CHOICES.slice(0, n).join(' | ')} | 3 days`, files = pics(n);
        const good = world(), bad = boardless();
        for (const w of [good, bad]) await w.say(typed, { files });
        const what = `${command} with ${n}`, shown = (w) => (command === 'start' ? w.posts()[0] : command === 'test' ? w.posts('admin')[0] : w.answers[0]);
        const old = P.render(P.createVote({ id: 'x', question: 'Best cake?', choices: CHOICES.slice(0, n), days: 3, images: EACH.slice(0, n), now: T0 }), { state: 'open' });
        const m = shown(bad), b = fits(m.payload, what);
        assert.deepStrictEqual(shownIn(b), shownIn(old), what);
        assert.deepStrictEqual(shownIn(b).flat(), [...EACH.slice(0, n), ...(n === 3 ? ['other.png'] : [])], what);
        assert.deepStrictEqual(m.files.map((f) => f.name), shownIn(b).flat(), `${what}: no board among the files`);
        assert.strictEqual(said(b), said(shown(good).payload), `${what}: the same words`);
        const link = (w) => said(w.lastReply).replace(/\d{15,}/g, 'ID');
        assert.strictEqual(link(bad), link(good), what);
        assert.deepStrictEqual([noBoardLines(bad).length, noBoardLines(good).length, bad.reports.length - good.reports.length], [1, 0, 1], `${what}: ${bad.reports}`);
        assert.match(noBoardLines(bad)[0], /“Best cake\?”.*picture 2: it moves, and a board cannot/);
        assert.deepStrictEqual(bad.acts.filter(Boolean), [], 'nothing for an official to do');
        const [kept] = [...bad.state().open, ...(bad.state().drafts || [])];
        if (kept) assert.deepStrictEqual([kept.board, kept.tile], command === 'new' ? [false, undefined] : [undefined, n === 3 ? 'other.png' : undefined], what);
    }
});
test('no board, and the log is not there either: the vote starts all the same', async () => {
    const w = boardless();
    w.onReport = () => { throw unavailable(); };
    await quietly(() => w.say(START, { files: pics(3) }));
    assert.deepStrictEqual([w.posts().length, shownIn(w.posts()[0].body)], [1, [['1.png', '2.png'], ['3.png', 'other.png']]]);
});
test('a panel without a board starts its vote without one, and nobody tries again', async () => {
    const w = await panelled('new', pics(4), {}, boardless());
    w.onBoard = null;
    await w.use('color', { values: ['gold'] }); await w.use('test'); await w.use('start');
    for (const m of [w.panel, ...w.posts(), ...w.posts('admin')].slice(1)) assert.deepStrictEqual(shownIn(m.body), [['1.png', '2.png'], ['3.png', '4.png']]);
    assert.deepStrictEqual([w.boards.length, noBoardLines(w).length, w.posts().length, w.posts('admin').length], [1, 1, 1, 1]);
});
test('Try it here and Start take the board from the panel, and make a new one only when it is no longer there', async () => {
    const w = await panelled('new', pics(4));
    await w.use('test');
    assert.deepStrictEqual([shownIn(w.posts('admin')[0].body), w.vote(true).board, w.boards.length], [[['board.webp']], 'board.webp', 1]);
    assert.ok(String(w.posts('admin')[0].files.at(-1).bytes).includes(`/${w.panel.id}/board.webp`));
    w.onDownload = (a) => { if (/board/.test(a.url || a)) throw new Error('404'); };
    await w.use('start');
    assert.deepStrictEqual([shownIn(w.posts()[0].body), w.boards.length, noBoardLines(w).length], [[['board.webp']], 2, 0]);
    assert.strictEqual(String(w.posts()[0].files.at(-1).bytes), boardOf(w.posts()[0].files.slice(0, 4).map((f) => String(f.bytes))));
});
test('Other is switched off while Start makes the board: the vote gets the one that fits', async () => {
    const w = await panelled();
    w.onDownload = (a) => { if (/board/.test(a.url || a)) throw new Error('404'); };                // so that Start has to make one
    let picked = null;
    w.onBoard = () => { w.onBoard = null; picked = w.reach('options', { values: ['dms', 'call'] }); };
    await quietly(async () => { await w.use('start'); await picked.done; });
    const v = w.vote(), post = w.posts()[0];
    assert.deepStrictEqual([v.other, v.board, shownIn(post.body), post.files.map((f) => f.name)], [false, 'board.webp', [['board.webp']], [...EACH, 'board.webp']]);
    assert.strictEqual(w.boards.at(-1).of.length, 3);
    assert.doesNotMatch(said(post.body), /Other/);
    overWith(w, /open until/);
});
test('the setup is thrown away while its board is being made: nothing is posted, and nothing comes back', async () => {
    for (const how of ['start', 'options']) {
        const w = await panelled();
        w.onDownload = (a) => { if (/board/.test(a.url || a)) throw new Error('404'); };
        let dropped = null;
        w.onBoard = () => { dropped ||= w.reach('drop'); return dropped.done; };
        const i = await quietly(async () => { const pressed = await w.use(how, how === 'options' ? { values: [] } : {}); await dropped.done; return pressed; });
        assert.deepStrictEqual([w.posts().length, w.state().open, w.state().drafts, heard(i)], [0, [], [], ''], `${how}: the panel says it, so nobody is told that something went wrong`);
        overWith(w, /thrown away/i);
    }
});
test('the new board of a panel cannot go up: the choice is saved, and Start still posts the right one', async () => {
    const w = await panelled();
    let edits = 0;
    w.onEdit = (when) => { if (when === 'before' && ++edits === 2) throw unavailable(); };
    const i = await quietly(() => w.use('options', { values: [] }));
    w.onEdit = null;
    assert.strictEqual(heard(i), P.text.notRedrawn());
    assert.deepStrictEqual(shownIn(w.panel.body), [['board-other.webp']], 'it still shows the old one');
    await w.use('start');
    assert.deepStrictEqual([shownIn(w.posts()[0].body), w.vote().other], [[['board.webp']], false]);
});
test('a stop at any moment while a panel gets its new board: after the restart it can still be used, and starts one vote with the right board', async () => {
    const reference = await panelled(), before = reference.calls;
    await reference.use('options', { values: [] });
    for (let call = before + 1; call <= reference.calls; call++) for (const when of ['before', 'after']) for (const stop of [true, false]) {
        const w = await panelled();
        w.breakAt = { call, when, stop };
        await quietly(() => w.use('options', { values: [] }));
        w.breakAt = null;
        await quietly(() => w.boot());
        await quietly(() => w.use('start'));
        const what = `${stop ? 'stop' : 'error'} ${when} call ${call - before}`;
        assert.deepStrictEqual([w.posts().length, w.vote().other, shownIn(w.posts()[0].body), w.boards.at(-1).of.length], [1, false, [['board.webp']], 3], what);
    }
});
test('a run-off gets a board of its own, also when the first vote had none; without one it looks as before', async () => {
    for (const [first, second, shown] of [[noBoard, null, [['board.webp']]], [null, noBoard, []], [null, null, [['board.webp']]]]) {
        const w = world();
        w.onBoard = first;
        await tied({ voters: [['1001', 0], ['1002', 1], ['1003', 2]], w });
        w.onBoard = second;
        const i = await w.again(), [post] = runoffs(w);
        assert.deepStrictEqual([shownIn(fits(post.payload)), small(post.body), heard(i).includes(w.link(post))], [shown, EACH, true]);
        assert.deepStrictEqual([w.vote().board, w.vote().tile, w.vote().other], [second ? undefined : 'board.webp', undefined, false]);
        assert.strictEqual(noBoardLines(w).length, (first ? 1 : 0) + (second ? 1 : 0));
        assert.deepStrictEqual(w.boards.at(-1).of.length, 3, 'no tile: a run-off has no Other');
    }
});
test('the file of the board is gone from an open post: the vote shows its single pictures, goes on counting and closes', async () => {
    for (const [files, start, pairs] of [[3, START, [['1.png', '2.png'], ['3.png']]], [4, 'start Best cake? | Apple | Berry | Cocoa | Date', [['1.png', '2.png'], ['3.png', '4.png']]]]) for (const closing of ['by itself', 'by hand']) {
        const w = await opened({}, start, pics(files)), post = w.posts()[0], what = `${files} pictures, closed ${closing}`;
        await w.click('1001', 1); await w.advance(MINUTE);
        // Going back to a version without boards and forward again can do that: it draws the vote without the board, and Discord may drop a file no post shows.
        w.forgets = true;
        post.files = post.files.filter((f) => !P.isBoard(f.name));
        await quietly(async () => {
            await w.boot(); await w.click('1002', 1); await w.advance(MINUTE);
            assert.deepStrictEqual([shownIn(fits(post.body, what)), small(post.body), /2 votes/.test(said(post.body))], [pairs, w.vote().images, true], what);
            if (closing === 'by hand') await w.say('close real'); else await w.run(w.vote().closesAt + MINUTE, HOUR);
        });
        assert.deepStrictEqual([w.state().open, w.results().length, shownIn(w.results()[0].body), w.reports.filter((r) => /did not go through/.test(r))], [[], 1, [['2.png']], []], what);
        assert.match(said(post.body), /Closed/, what);
    }
});
test('Discord says no to an edit for another reason: the vote keeps its board, and the edit is tried again', async () => {
    for (const [error, tries] of [[unavailable(), 1], [noAccess(), 1], [refused(), 2]]) {
        const w = await opened({}, START, pics(3)), post = w.posts()[0], before = w.editTries;
        w.onEdit = (when) => { if (when === 'before') throw error; };
        await quietly(async () => { await w.click('1001', 0); await w.advance(5000); });
        assert.strictEqual(w.editTries - before, tries, `${error.message}: only a post that Discord finds wrong is sent in the other look`);
        w.onEdit = null;
        await quietly(() => w.run(w.now + 3 * MINUTE));
        assert.deepStrictEqual([shownIn(post.body), /1 vote/.test(said(post.body))], [[['board-other.webp']], true], error.message);
    }
});
test('the log says of a test that it is one, also when its board cannot be made', async () => {
    const typed = boardless();
    await typed.say('test Best cake? | Apple | Berry', { files: pics(2) });
    const tried = await panelled('new', pics(4));
    tried.onDownload = (a) => { if (/board/.test(a.url || a)) throw new Error('404'); };              // so that Try it here has to make one
    tried.onBoard = noBoard;
    await tried.use('test');
    for (const w of [typed, tried]) assert.deepStrictEqual([noBoardLines(w).length, /Picture vote \(test\)/.test(noBoardLines(w)[0])], [1, true], noBoardLines(w)[0]);
    const real = boardless();
    await real.say(START, { files: pics(3) });
    assert.doesNotMatch(noBoardLines(real)[0], /\(test\)/);
});

const NEARLY = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'picture-vote-before-board.json'), 'utf8'));
/** What the last version without boards left behind, and this one started on it. */
function fromBefore() {
    const w = world();
    w.now = NEARLY.now; w.disk = JSON.stringify(NEARLY.state);
    for (const m of NEARLY.messages) (m.channelId === 'admin' ? w.answers : w.messages).push({ id: m.id, channelId: m.channelId, at: m.at, authorId: 'elder', body: JSON.parse(JSON.stringify({ flags: m.flags, content: m.content, components: m.components })), files: m.files.map((name) => ({ name, bytes: name })) });
    for (const m of NEARLY.private) w.private.push({ id: m.id, channelId: `dm-${m.to}`, to: m.to, at: m.at, authorId: 'elder', body: { embeds: m.embeds, components: m.components }, files: m.files.map((name) => ({ name, bytes: name })) });
    w.panel = w.answers[0];
    return w.restart();
}
const messageOf = (id) => NEARLY.messages.find((m) => m.id === id);
test('a vote from before the board: its post, its closed post and its result are drawn exactly as they were', () => {
    const [vote] = NEARLY.state.open, [past] = NEARLY.state.past;
    assert.deepStrictEqual(P.render(vote, { state: 'open' }).components, messageOf(vote.messageId).components);
    const closed = NEARLY.messages.find((m) => /Best cake\?/.test(JSON.stringify(m.components)) && m.files.length === 4);
    assert.deepStrictEqual(shownIn(closed), [['1.png', '2.png'], ['3.png', 'other.png']]);
    assert.deepStrictEqual(shownIn({ components: P.render(vote, { state: 'closed' }).components }), shownIn(closed));
    assert.deepStrictEqual(P.result(past).components, messageOf(past.resultId).components, 'a tie of two keeps its pair');
});
test('a vote that was open when the board came: clicks, changed words, a restart and the closing leave its pictures alone, and no board is made', async () => {
    const w = fromBefore(), [vote] = NEARLY.state.open, post = w.messages.find((m) => m.id === vote.messageId), pairs = [['1.png', '2.png'], ['3.png', 'other.png']];
    const files = post.files.map((f) => f.name);
    await w.boot();
    assert.deepStrictEqual(post.body.components, messageOf(post.id).components, 'the deploy changes nothing on it');
    await w.click('1009', 0); await w.idea('1010', 'Kiwi'); await w.advance(MINUTE);
    assert.deepStrictEqual([shownIn(post.body), 'board' in w.vote(), w.vote().tile], [pairs, false, 'other.png']);
    const panel = await editing(w);
    await panel.words('Better pie?', ['Plum', 'Rye', 'Figs']); await panel.days(1); await w.advance(MINUTE);
    assert.match(said(post.body), /Better pie\?/);
    assert.deepStrictEqual(shownIn(post.body), pairs);
    await w.run(w.vote().closesAt + MINUTE, HOUR);
    assert.deepStrictEqual([shownIn(post.body), post.files.map((f) => f.name), w.boards], [pairs, files, []]);
    const result = w.results().at(-1);
    assert.deepStrictEqual([shownIn(result.body), 'board' in w.state().past.at(-1)], [[['1.png', '2.png']], false], 'Plum and Rye have 2 votes each, side by side as always');
});
test('a tie from before the board: Vote again makes one for the run-off, and the old result only gets its link', async () => {
    const w = fromBefore();
    await w.say('cancel real');
    const ask = w.messages.find((m) => m.channelId === 'office');
    const result = w.messages.find((m) => m.id === NEARLY.state.past[0].resultId), was = shownIn(result.body);
    await w.press(ADMIN, buttons(ask.body)[0].custom_id, { on: ask }).done; await settle(); await w.advance(MINUTE);
    const [post] = runoffs(w);
    assert.deepStrictEqual([shownIn(post.body), w.vote().choices, w.vote().board, post.files.map((f) => f.name)], [[['board.webp']], ['Apple', 'Cocoa'], 'board.webp', ['1.png', '3.png', 'board.webp']]);
    assert.match(said(result.body), /This tie goes to a run-off/);
    assert.deepStrictEqual([shownIn(result.body), was], [was, [['1.png', '3.png']]]);
});
test('a panel from before the board gets one with the next change, and with Start', async () => {
    const [draft] = NEARLY.state.drafts, use = async (w, what, more = {}) => { await w.press(ADMIN, `pv:${draft.id}:${what}`, { on: w.panel, ...more }).done; await settle(); };
    const changed = fromBefore();
    assert.deepStrictEqual(shownIn(changed.panel.body), [['1.png', '2.png'], ['3.png', 'other.png']]);
    await use(changed, 'color', { kind: 'select', values: ['gold'] });
    assert.deepStrictEqual([shownIn(changed.panel.body), changed.panel.files.map((f) => f.name), changed.boards.length], [[['board-other.webp']], [...EACH, 'board-other.webp'], 1]);

    for (const how of ['start', 'test']) {
        const w = fromBefore();
        await w.say('cancel real');
        await use(w, how);
        const post = w.posts(how === 'start' ? 'votes' : 'admin').at(-1);
        assert.deepStrictEqual([shownIn(post.body), post.files.map((f) => f.name), w.boards.length], [[['board-other.webp']], [...EACH, 'board-other.webp'], 1], how);
    }
    // And when none can be made, it looks as it always did.
    const none = fromBefore();
    none.onBoard = noBoard;
    await use(none, 'color', { kind: 'select', values: ['gold'] }); await use(none, 'color', { kind: 'select', values: ['red'] });
    assert.deepStrictEqual([shownIn(none.panel.body), none.boards.length, noBoardLines(none).length, none.state().drafts[0].board], [[['1.png', '2.png'], ['3.png', 'other.png']], 1, 1, false]);
    const twice = fromBefore();
    twice.onBoard = noBoard;
    await twice.say('cancel real');
    await use(twice, 'test'); await use(twice, 'start');
    assert.deepStrictEqual([twice.vote().id, twice.vote(true).choices, twice.boards.length, noBoardLines(twice).length], [draft.id, draft.choices, 1, 1], 'Try it here and then Start: one line in the log');
});

// ── The post of a new vote comes late ───────────────────────────────────────
// Discord answers it with an error, and it appears a while later, or never.

const gateway = () => Object.assign(new Error('504 Gateway Timeout'), { status: 504 });
/** The next post of a vote gets a 504, and is there `ms` later. Null: never. Any other message goes through. */
function late(w, ms, fail = gateway) {
    w.onSend = (phase, payload, channelId) => {
        const b = body(payload);
        if (phase !== 'before' || !ids(b).some((x) => /^pv:[a-z0-9]+:0$/.test(x))) return;
        w.onSend = null;
        if (ms !== null) w.messages.push({ id: snowflake(w.now + ms, 900), channelId, at: w.now + ms, authorId: 'elder', nonce: b.nonce, payload, body: b, files: (payload.files || []).map((f) => ({ name: f.name, bytes: f.attachment })) });
        throw fail();
    };
    return w;
}
const UNSURE = /did not say if the (test )?vote got through[^]*10 minutes/;
/** Nobody is told that it worked, that it failed, or to start it again right now. */
const honest = (text, what) => { assert.match(text, UNSURE, what); assert.doesNotMatch(text, /✅|❌|is open until|could not be posted|already an open/, what); return text; };
const openLines = (w) => w.reports.filter((x) => /is open in <#votes> until/.test(x)).length;
const droppedLines = (w) => w.reports.filter((x) => /could not be posted and is dropped/.test(x)).length;
/** A vote that was started like any other, and works like one. */
async function works(w, what) {
    const post = w.posts()[0];
    assert.deepStrictEqual([w.posts().length, w.vote().messageId, 'lostAt' in w.vote()], [1, post.id, false], what);
    await w.click('1001', 1); await w.click('1002', 1);
    await w.advance(20 * SECOND);
    assert.match(said(post.body), /\*\*Berry\*\* · 2 votes · 100%/, what);
    assert.strictEqual(w.letters('1001', 'vote').length, 1, what);
    await quietly(() => w.say('close real'));
    assert.deepStrictEqual([w.results().length, w.state().open, w.state().past.at(-1).total, w.state().past.at(-1).url], [1, [], 2, w.link(post)], what);
}

for (const [name, ms] of [['5 seconds', 5 * SECOND], ['2 minutes', 2 * MINUTE], ['9 minutes', 9 * MINUTE]]) {
    test(`the post of a vote gets an error and appears ${name} later: the official hears the truth, and it becomes the vote`, async () => {
        const w = late(world(), ms);
        honest(await quietly(() => w.say(START, { files: pics(3) })), 'the answer to start');
        assert.deepStrictEqual([w.state().open.length, w.vote().messageId, droppedLines(w), openLines(w)], [1, null, 0, 0], 'it is kept, and nobody claims anything');
        await w.run(w.now + 10 * MINUTE);
        assert.deepStrictEqual([droppedLines(w), openLines(w), w.sends], [0, 1, 1]);
        await works(w, name);
    });
}
test('the post appears 5 seconds later: it is found within seconds, not at the next full minute', async () => {
    const w = late(world(), 4 * SECOND);
    await quietly(() => w.say(START, { files: [pic()] }));
    await w.advance(6 * SECOND);
    assert.strictEqual(w.vote().messageId, w.posts()[0].id);
});
test('the post never appears: it is looked for at growing distances for 10 minutes, then dropped with one line for the officials, and a new vote can start', async () => {
    const w = late(world(), null), looks = [];
    w.onGet = () => looks.push((w.now - T0) / SECOND);
    await quietly(() => w.say(START, { files: [pic()] }));
    await w.run(T0 + 10 * MINUTE - SECOND);
    assert.deepStrictEqual([w.state().open.length, w.reports], [1, []], 'one second before the end');
    await w.run(T0 + 11 * MINUTE);
    assert.deepStrictEqual([w.state().open, droppedLines(w), w.acts, w.sends], [[], 1, [true], 1]);
    assert.ok(looks.length >= 6 && looks.length <= 12, looks.join());
    const waits = looks.slice(1).map((x, i) => x - looks[i]);
    assert.ok(waits.slice(1, -1).every((x, i) => x >= waits[i]), `each wait is at least as long as the one before: ${waits.join()}`);
    assert.ok(waits[0] <= 5 && looks.at(-1) >= 600, looks.join());
    const gets = w.gets;
    await w.run(w.now + HOUR);
    assert.deepStrictEqual([w.gets, w.reports.length], [gets, 1], 'and then it is over');
    assert.match(await w.say(START, { files: [pic()] }), /is open until/);
    assert.strictEqual(w.posts().length, 1);
});
test('looks that fall together with the minute timer do not become more and more', async () => {
    const w = late(world(), null);
    await quietly(() => w.say(START, { files: [pic()] }));
    const gets = w.gets;
    await w.run(T0 + 11 * MINUTE, 5 * SECOND);
    assert.ok(w.gets - gets <= 9, `${w.gets - gets} looks`);

    const both = late(world(), null);
    await quietly(() => both.say(START, { files: [pic()] }));
    both.now += 5 * SECOND;
    await both.desk.tick();                                                     // a moment before the timer of that look
    const looked = both.gets;
    await both.advance(SECOND);
    assert.strictEqual(both.gets, looked, 'that look is done');
});
test('the post is found, and then the numbers cannot be put on it: the line for the log does not say that nobody knows', async () => {
    const w = late(world(), 5 * SECOND);
    await quietly(() => w.say(START, { files: [pic()] }));
    await w.boot();                                                             // after a restart every open post gets one edit
    w.onEdit = () => { throw unavailable(); };
    await quietly(() => w.run(T0 + 2 * MINUTE));
    assert.strictEqual(w.vote().messageId, w.posts()[0].id);
    assert.ok(w.reports.some((x) => /did not go through and is retried/.test(x)) && !w.reports.some((x) => /may be up or not/.test(x)), w.reports.join('\n'));
});
test('the network breaks instead of an error from Discord: nobody knows either', async () => {
    const w = late(world(), 20 * SECOND, () => new Error('This operation was aborted'));
    honest(await quietly(() => w.say(START, { files: [pic()] })));
    await w.run(w.now + MINUTE);
    await works(w);
});
for (const [name, ms] of [['5 seconds', 5 * SECOND], ['2 minutes', 2 * MINUTE], ['never', null]]) {
    test(`a restart while nobody knows, every 40 seconds, and the post appears ${ms ? `after ${name}` : name}: the bot goes on looking, and never sends a second one`, async () => {
        const w = late(world(), ms);
        await quietly(() => w.say(START, { files: [pic()] }));
        for (let k = 0; k < 14; k++) { await w.advance(40 * SECOND); await w.boot(); }
        assert.strictEqual(droppedLines(w), 0, 'not before the 10 minutes are over, however often it starts anew');
        await w.run(T0 + 12 * MINUTE);
        assert.deepStrictEqual([w.sends, w.state().open.length, droppedLines(w), openLines(w)], ms ? [1, 1, 0, 1] : [1, 0, 1, 0]);
        if (ms) await works(w, name);
    });
}
test('the bot is stopped while the post is on its way, and it appears after the restart: found, not dropped', async () => {
    const w = world();
    late(w, MINUTE, () => { w.dead = true; return killed(); });
    await quietly(() => w.say(START, { files: [pic()] }).catch(() => {}));
    w.now += 20 * SECOND;
    await w.boot();
    assert.deepStrictEqual([w.vote().messageId, w.reports], [null, []], 'not there yet, and nothing is claimed');
    await w.run(w.now + 3 * MINUTE);
    await works(w);
});
test('the bot was off for longer than that: one look decides', async () => {
    for (const ms of [2 * MINUTE, null]) {
        const w = late(world(), ms);
        await quietly(() => w.say(START, { files: [pic()] }));
        w.now += HOUR;
        await w.boot();
        assert.deepStrictEqual([w.state().open.length, droppedLines(w)], ms ? [1, 0] : [0, 1]);
    }
});
test('the channel cannot be read when the time is up: the vote is not dropped blind', async () => {
    const w = late(world(), 3 * MINUTE);
    await quietly(() => w.say(START, { files: [pic()] }));
    w.onGet = () => { throw unavailable(); };
    await quietly(() => w.run(T0 + 40 * MINUTE));
    assert.deepStrictEqual([w.state().open.length, droppedLines(w)], [1, 0]);
    for (const line of w.reports) assert.doesNotMatch(line, /did not go through|retried/, 'nothing is sent again, so nobody may read that');
    honest(await quietly(() => w.say(START, { files: [pic()] })), 'start again, and still nobody knows');
    w.onGet = null;
    await quietly(() => w.run(w.now + HOUR));
    assert.strictEqual(w.sends, 1);
    await works(w);
});
test('a press on the late post, before the bot has looked again: it counts, and from then on the bot knows the post', async () => {
    const w = late(world(), 5.5 * MINUTE);                                      // the next look comes at 10 minutes
    await quietly(() => w.say(START, { files: [pic()] }));
    await w.run(T0 + 5.5 * MINUTE + SECOND, 10 * SECOND);
    assert.strictEqual(w.vote().messageId, null, 'not found yet');
    const post = w.posts()[0], i = w.press('1001', `pv:${w.vote().id}:0`, { on: post });
    await i.done; await settle();
    assert.match(heard(i), /Your vote: \*\*Apple\*\*/);
    assert.deepStrictEqual([w.vote().messageId, w.counts(), openLines(w), 'lostAt' in w.vote()], [post.id, [1, 0, 0, 0], 1, false]);
    await w.advance(3 * SECOND);
    assert.match(said(post.body), /\*\*Apple\*\* · 1 vote · 100%/, 'the numbers are on it at once');
    await w.run(T0 + 20 * MINUTE);
    assert.deepStrictEqual([w.state().open.length, droppedLines(w), openLines(w), w.sends], [1, 0, 1, 1]);
});
test('found by a press, and the numbers cannot be put on it at first: the minute timer tries again, and does not wait for the look that was due', async () => {
    const w = late(world(), 5.5 * MINUTE);
    await quietly(() => w.say(START, { files: [pic()] }));
    await w.run(T0 + 5.5 * MINUTE + SECOND, 10 * SECOND);
    w.onEdit = () => { throw unavailable(); };
    await w.click('1001', 0);
    await quietly(() => w.advance(5 * SECOND));
    w.onEdit = null;
    await w.run(w.now + MINUTE);
    assert.match(said(w.posts()[0].body), /\*\*Apple\*\* · 1 vote · 100%/);
});
test('discord.js waits and tries for 12 minutes before it reports the error: the 10 minutes start then', async () => {
    const w = world();
    late(w, 13 * MINUTE, () => { w.now += 12 * MINUTE; return gateway(); });
    honest(await quietly(() => w.say(START, { files: [pic()] })));
    await w.run(T0 + 12.5 * MINUTE);
    assert.strictEqual(w.state().open.length, 1);
    await w.run(T0 + 22 * MINUTE);
    await works(w);
});
test('the 10 minutes end while a look is under way, and the post comes after what that look saw: one more look finds it', async () => {
    const w = late(world(), null);
    await quietly(() => w.say(START, { files: [pic()] }));
    w.now = T0 + 9.9 * MINUTE;
    const real = w.client.rest.get;
    w.client.rest.get = async (...args) => {
        const found = await real(...args);
        w.client.rest.get = real;
        w.now += 20 * SECOND;
        w.messages.push({ id: snowflake(w.now - SECOND, 901), channelId: 'votes', at: w.now - SECOND, authorId: 'elder', payload: {}, body: body(P.render(w.vote(), { state: 'open' })), files: [{ name: '1.png', bytes: 'x' }] });
        return found;
    };
    await w.boot();
    assert.strictEqual(w.state().open.length, 1);
    await w.run(w.now + MINUTE);
    assert.deepStrictEqual([w.vote().messageId, droppedLines(w)], [w.posts()[0].id, 0]);
});
test('a press that comes from another channel is no proof that the post is there', async () => {
    const w = late(world(), null);
    await quietly(() => w.say(START, { files: [pic()] }));
    await w.press('1001', `pv:${w.vote().id}:0`, { on: { id: '5', channelId: 'lab', body: { components: [] } } }).done;
    assert.strictEqual(w.vote().messageId, null);
});
test('the same with Other: the box opens, and the idea counts', async () => {
    const w = late(world(), 5.5 * MINUTE);
    await quietly(() => w.say(START, { files: [pic()] }));
    await w.run(T0 + 5.5 * MINUTE + SECOND, 10 * SECOND);
    await w.idea('1001', 'Lemon');
    await w.advance(3 * SECOND);
    assert.deepStrictEqual([w.vote().messageId, w.tally().ideas], [w.posts()[0].id, [{ userId: '1001', text: 'Lemon' }]]);
    assert.match(said(w.posts()[0].body), /Lemon/);
});
test('a press while the last look is under way, which finds nothing: the vote is not dropped', async () => {
    const w = late(world(), null);
    await quietly(() => w.say(START, { files: [pic()] }));
    await w.run(T0 + 9 * MINUTE);
    const real = w.client.rest.get, { id } = w.vote();
    let i = null;
    w.client.rest.get = async (...args) => {
        const found = await real(...args);
        const m = { id: snowflake(w.now, 901), channelId: 'votes', at: w.now, authorId: 'elder', payload: {}, body: body(P.render(w.vote(), { state: 'open' })), files: [{ name: '1.png', bytes: 'x' }] };
        w.messages.push(m);
        i = w.press('1001', `pv:${id}:1`, { on: m });
        await i.done;
        return found;
    };
    w.now = T0 + 10 * MINUTE + SECOND;
    await w.desk.tick(); await settle();
    w.client.rest.get = real;
    assert.match(heard(i), /Your vote: \*\*Berry\*\*/);
    assert.deepStrictEqual([w.state().open.length, w.vote().messageId, w.counts(), droppedLines(w)], [1, w.posts()[0].id, [0, 1, 0, 0], 0]);
});
test('a press on the post is faster than Discord\'s answer, or the answer is an error: one vote, said to be open once', async () => {
    for (const fails of [false, true]) {
        const w = world();
        let i = null;
        w.onSend = (phase, _, id, m) => { if (phase === 'after' && id === 'votes') { w.onSend = null; i = w.press('1001', `pv:${w.vote().id}:0`, { on: m }); if (fails) throw gateway(); } };
        assert.match(await quietly(() => w.say(START, { files: [pic()] })), /✅ The vote is open until/);
        await i.done;
        assert.deepStrictEqual([w.counts(), w.vote().messageId, openLines(w), w.sends], [[1, 0, 0, 0], w.posts()[0].id, 1, 1]);
    }
});
test('Discord says no: nothing was posted, so it is over at once, also when the channel cannot be read', async () => {
    for (const fail of [refused, noAccess]) {
        const w = late(world(), null, fail);
        if (fail === noAccess) w.onGet = () => { throw noAccess(); };
        assert.match(await quietly(() => w.say(START, { files: [pic()] })), /❌ That did not work/);
        assert.deepStrictEqual(w.state().open, []);
        w.onGet = null;
        assert.match(await w.say(START, { files: [pic()] }), /is open until/);
    }
});

test('while nobody knows, a second `!picvote start` sends nothing and says why; after that it depends on the post', async () => {
    for (const ms of [3 * MINUTE, null]) {
        const w = late(world(), ms);
        await quietly(() => w.say(START, { files: [pic()] }));
        for (const at of [SECOND, MINUTE, 2.5 * MINUTE]) { w.now = T0 + at; honest(await w.say('start Another? | A | B', { from: '9003', files: [pic()] }), `after ${at / SECOND} seconds`); }
        assert.strictEqual(w.sends, 1);
        w.now = T0 + 11 * MINUTE;                                               // before the timer noticed
        const answer = await w.say('start Another? | A | B', { files: [pic()] });
        if (ms) assert.ok(/already an open vote/.test(answer) && answer.includes(w.link(w.posts()[0])), answer);
        else assert.match(answer, /✅ The vote is open until/);
        assert.deepStrictEqual([w.posts().length, w.sends, w.state().open.length], [1, ms ? 1 : 2, 1]);
        assert.strictEqual(droppedLines(w), ms ? 0 : 1, 'whoever started the first one can read what became of it');
    }
});
test('`!picvote` says that a vote is on its way, not that there is none', async () => {
    const w = late(world(), 5.5 * MINUTE);
    await quietly(() => w.say(START, { files: [pic()] }));
    await w.run(T0 + MINUTE);
    const answer = await w.say('', { from: '1001', channel: 'general' });
    assert.ok(answer.includes('Best cake?') && answer.includes('<#votes>') && /not known yet/.test(answer), answer);
    assert.doesNotMatch(answer, /no picture vote|start it again|cancel/);
    assert.strictEqual(w.desk.openVote(), null, 'the daily reset does not send anybody there yet');
    await w.run(T0 + 11 * MINUTE);
    assert.match(await w.say(''), /0 votes so far, closes/);
});
test('close and edit while nobody knows: nothing changes, and the answer says why', async () => {
    const w = late(world(), 3 * MINUTE);
    await quietly(() => w.say(START, { files: [pic()] }));
    w.now += MINUTE;
    const disk = w.disk;
    for (const typed of ['close real', 'edit real', 'edit']) honest(await w.say(typed), typed);
    assert.deepStrictEqual([w.disk, w.sends], [disk, 1]);
    w.now = T0 + 3 * MINUTE + SECOND;
    assert.match(await w.say('close real'), /is closed and the result is posted/);
    assert.deepStrictEqual([w.results().length, w.state().past.length], [1, 1]);
});
for (const [name, harm] of [['the post appears a minute later', () => {}], ['the bot is stopped right after it', (w) => w.boot()], ['the channel cannot be read for an hour', (w) => { w.onGet = () => { if (w.now < T0 + HOUR) throw unavailable(); }; }]]) {
    test(`cancel while nobody knows, and ${name}: the vote is gone at once, and its post goes as soon as it is there`, async () => {
        const w = late(world(), 2 * MINUTE);
        await quietly(() => w.say(START, { files: [pic()] }));
        w.now += MINUTE;
        const { id } = w.vote(), answer = await w.say('cancel real');
        assert.ok(/🗑️ The vote “Best cake\?” is removed/.test(answer) && /shows up[^]*deletes it/.test(answer), answer);
        assert.deepStrictEqual(w.state().open, []);
        await quietly(async () => harm(w));
        assert.match(await w.say('start Best pie? | A | B', { files: [pic()] }), /is open until/, 'the next vote does not have to wait');
        const next = w.vote();
        await quietly(() => w.advance(T0 + 2 * MINUTE + SECOND - w.now));
        const lost = w.posts().find((m) => m.id !== next.messageId), i = w.press('1001', `pv:${id}:0`, { on: lost });
        await i.done;
        assert.match(heard(i), CLOSED, 'a press on it changes nothing');
        await quietly(() => w.run(T0 + 3 * HOUR));
        assert.deepStrictEqual([w.deleted, w.posts().map((m) => m.id), w.state().fixes, w.counts()], [[lost.id], [next.messageId], [], [0, 0, 0]]);
        assert.ok(!w.reports.some((x) => /could not be changed/.test(x)), w.reports.join('\n'));
    });
}
test('cancel while nobody knows, and the post never appears: the bot stops looking for it, without a line', async () => {
    const w = late(world(), null);
    await quietly(() => w.say(START, { files: [pic()] }));
    await w.say('cancel real');
    const reports = w.reports.length;
    await w.run(T0 + 30 * MINUTE);
    const gets = w.gets;
    await w.run(T0 + 3 * HOUR);
    assert.deepStrictEqual([w.state().fixes, w.gets, w.reports.length, w.deleted], [[], gets, reports, []]);
});
test('cancel when the post is there after all: it is deleted right away, as always', async () => {
    const w = late(world(), 30 * SECOND);
    await quietly(() => w.say(START, { files: [pic()] }));
    w.now += MINUTE;
    const answer = await w.say('cancel real');
    assert.ok(/is removed, without a result\.$/.test(answer), answer);
    assert.deepStrictEqual([w.posts(), w.deleted.length, w.state().open, w.state().fixes || []], [[], 1, [], []]);
});

test('Start on a setup, and nobody knows: the panel stays, a second Start sends nothing, nothing can be changed or thrown away, and it does not run out', async () => {
    const w = late(await panelled('new Best cake? | Apple | Berry | Cocoa'), 5.5 * MINUTE);
    const first = await quietly(() => w.use('start'));
    honest(heard(first), 'the first press');
    assert.deepStrictEqual([first.replies.length, first.replies[0].flags, isPanel(w.panel), Boolean(w.draft())], [1, ONLY_YOU, true, true]);
    const before = JSON.stringify(w.draft());
    for (const [what, more] of [['start'], ['test'], ['drop'], ['color', { values: ['red'] }], ['options', { values: [] }], ['words', words('Pie?', 'A', 'B', 'C')]]) honest(heard(await w.use(what, more)), what);
    let i = null;
    w.onGet = () => { w.onGet = null; i = w.reach('color', { values: ['red'] }); };
    await w.use('start'); await i.done;
    honest(heard(i), 'also while a second Start is looking');
    assert.deepStrictEqual([w.sends, JSON.stringify(w.draft())], [1, before]);
    await w.run(T0 + 11 * MINUTE);
    assert.deepStrictEqual([w.vote().id, w.vote().messageId, w.state().drafts], [w.draftId, w.posts()[0].id, []]);
    await w.use('start');
    overWith(w, /open until/);
    assert.strictEqual(w.sends, 1);
    await works(w);
});
test('the bot is stopped during Start: after that the setup says that nobody knows, and not that it takes a moment', async () => {
    const w = await panelled();
    late(w, null, () => { w.dead = true; return killed(); });
    await quietly(() => w.use('start'));
    await w.boot();
    for (const what of ['drop', 'color', 'start']) honest(heard(await w.use(what, { values: ['red'] })), what);
    await w.run(T0 + 11 * MINUTE);
    assert.deepStrictEqual([w.state().open, w.sends, droppedLines(w), isPanel(w.panel)], [[], 1, 1, true]);
    await w.use('drop');
    overWith(w, /thrown away/i);
});
test('Start on a setup at the end of its 24 hours, and nobody knows: when the post never comes, the next Start on it works until the timer clears it away', async () => {
    const w = late(await panelled(), null);
    w.now = T0 + DAY - HOUR;
    const pressed = w.now;
    await quietly(() => w.use('start'));
    await w.run(pressed + 9 * MINUTE);
    honest(heard(await w.use('start')));
    w.now = pressed + 11 * MINUTE;
    await w.use('start');
    assert.deepStrictEqual([w.posts().length, w.sends, w.state().drafts], [1, 2, []]);
    overWith(w, /open until/);
});
test('Start on a setup, nobody knows, and it is cancelled: the setup is over, so its post can never be mixed up with another one', async () => {
    const w = late(await panelled(), 2 * MINUTE);
    await quietly(() => w.use('start'));
    await w.say('cancel real');
    assert.deepStrictEqual([w.state().open, w.state().drafts], [[], []]);
    await w.use('start');
    overWith(w, /setup is over/);
    await w.run(T0 + 30 * MINUTE);
    assert.deepStrictEqual([w.posts(), w.deleted.length, w.sends], [[], 1, 1]);
});
test('a Start that waits behind the cancel: it posts nothing, and the setup says that it is over instead of keeping its buttons', async () => {
    const w = late(await panelled(), 2 * MINUTE);
    await quietly(() => w.use('start'));
    const cancel = w.say('cancel real'), start = w.reach('start');
    await cancel; await start.done; await settle();
    overWith(w, /setup is over/);
    assert.deepStrictEqual([w.sends, w.state().open, w.state().drafts], [1, [], []]);
});
test('a Start that waits while the setup is thrown away: the panel goes on saying that, and not that the setup ran out', async () => {
    const w = await panelled();
    w.now += SECOND;
    const before = w.say('test Q? | A | B', { channel: 'lab', files: [pic()] }), start = w.reach('start'), drop = w.reach('drop');
    await Promise.all([before, start.done, drop.done]); await settle();
    overWith(w, /thrown away/i);
    assert.strictEqual(w.vote(), undefined);
});
test('a vote is cancelled while nobody knows, and another one starts in the same millisecond: it gets another id, or its post would be deleted', async () => {
    const w = late(world(), 2 * MINUTE);
    await quietly(() => w.say(START, { files: [pic()] }));
    const { id } = w.vote();
    await w.say('cancel real');
    await w.say(START, { files: [pic()] });
    assert.notStrictEqual(w.vote().id, id);
    const { messageId } = w.vote();
    await w.run(T0 + 30 * MINUTE);
    assert.deepStrictEqual([w.posts().map((m) => m.id), w.vote().messageId, w.deleted.length], [[messageId], messageId, 1]);
});
test('Discord fails before anything was sent: that is a plain no, and nobody has to wait for a post that cannot come', async () => {
    const w = await tied(), { fetch } = w.client.channels, sends = w.sends;
    w.client.channels.fetch = async (id) => { if (id === 'votes') throw gateway(); return fetch(id); };
    assert.match(heard(await quietly(() => w.again())), /^❌ That did not work/);
    assert.deepStrictEqual([w.sends - sends, w.state().open, w.state().offers.length], [0, [], 1]);
    w.client.channels.fetch = fetch;
    assert.match(heard(await w.again()), /✅ The vote is open until/);
    assert.strictEqual(runoffs(w).length, 1);
});
test('Try it here, and nobody knows: the same for a test vote, and the real one can start meanwhile', async () => {
    for (const ms of [2 * MINUTE, null]) {
        const w = late(await panelled('new', pics(3), { channel: 'lab' }), ms);
        assert.match(honest(heard(await quietly(() => w.use('test')))), /<#lab>[^]*`!picvote cancel test`/);
        honest(heard(await w.use('test')), 'once more');
        honest(await w.say('test Q? | A | B', { channel: 'lab', files: [pic()] }), 'by a command');
        assert.strictEqual(w.sends, 1);
        await w.use('start');
        assert.strictEqual(w.posts().length, 1);
        await w.run(T0 + 11 * MINUTE);
        assert.ok(!w.reports.some((x) => /<#lab>/.test(x)), 'that a test vote is open is no news for the log');
        assert.deepStrictEqual([w.posts('lab').length, Boolean(w.vote(true)), droppedLines(w), w.acts.filter(Boolean).length, openLines(w)], ms ? [1, true, 0, 0, 1] : [0, false, 1, 0, 1]);
    }
});

test('the run-off, and nobody knows: its offer stays, a second press sends nothing, and when the post is there everything leads to it', async () => {
    const w = await tied(), from = w.now, sends = w.sends;
    late(w, 2 * MINUTE);
    honest(heard(await quietly(() => w.again())), 'the first press');
    honest(heard(await w.again('9003')), 'another official');
    honest(await w.say(START, { files: [pic()] }), 'another vote has to wait');
    assert.deepStrictEqual([w.sends - sends, w.state().offers.length, buttons(w.offerMessage().body).length], [1, 1, 1]);
    await w.run(from + 11 * MINUTE);
    const post = runoffs(w)[0];
    assert.deepStrictEqual([runoffs(w).length, w.vote().messageId, w.state().offers, buttons(w.offerMessage().body).length], [1, post.id, [], 0]);
    assert.ok(w.offerMessage().body.content.includes(w.link(post)) && said(w.results()[0].body).includes(w.link(post)));
    assert.match(heard(await w.again()), /started already/);
    assert.strictEqual(w.sends - sends, 1);
});
test('the run-off, and its post appears right after the look of a second press: that press does not call it another vote', async () => {
    const w = await tied();
    late(w, MINUTE);
    await quietly(() => w.again());
    const real = w.client.rest.get;
    w.client.rest.get = async (...args) => { const found = await real(...args); w.now += MINUTE; return found; };
    honest(heard(await w.again()));
    w.client.rest.get = real;
    assert.match(heard(await w.again()), /started already/);
    assert.strictEqual(runoffs(w).length, 1);
});
test('a run-off while nobody knows if another vote is up: the answer says that, and has no link to a post that may not be there', async () => {
    const w = await tied(), from = w.now;
    late(w, null);
    await quietly(() => w.say(START, { files: [pic()] }));
    honest(heard(await w.again()));
    assert.deepStrictEqual([runoffs(w).length, w.state().offers.length], [0, 1]);
    await w.run(from + 11 * MINUTE);
    assert.match(heard(await w.again()), /✅ The vote is open until/);
});
test('the run-off, and its post never comes: the button works again', async () => {
    const w = await tied(), from = w.now;
    late(w, null);
    await quietly(() => w.again());
    await w.run(from + 11 * MINUTE);
    assert.deepStrictEqual([w.state().open, w.state().offers.length, droppedLines(w)], [[], 1, 1]);
    assert.match(heard(await w.again()), /✅ The vote is open until/);
    assert.strictEqual(runoffs(w).length, 1);
});
test('the run-off, nobody knows, and it is cancelled: the message to the officials says so, and the late post goes', async () => {
    const w = await tied(), from = w.now;
    late(w, 2 * MINUTE);
    await quietly(() => w.again());
    await w.say('cancel real'); await settle();
    assert.deepStrictEqual([w.state().open, w.state().offers], [[], []]);
    assert.ok(/The run-off was removed/.test(w.offerMessage().body.content) && !buttons(w.offerMessage().body).length, w.offerMessage().body.content);
    assert.match(heard(await w.again()), /does not work anymore/);
    await w.run(from + 30 * MINUTE);
    assert.deepStrictEqual([runoffs(w).length, w.deleted.length, w.results().length, w.state().fixes], [0, 1, 1, []]);
});

test('a vote that is open while another one is lost is not touched by any of it: not its record, not its post, not its closing', async () => {
    const w = await opened({}, 'start Best cake? | Apple | Berry | Cocoa | 1 day');
    await w.click('1001', 0); await w.run(T0 + 5 * MINUTE);
    const before = JSON.stringify(w.vote()), edits = w.edits.length;
    late(w, null);
    await quietly(() => w.say('test Trial? | A | B', { channel: 'lab', files: [pic()] }));
    await w.run(w.now + 4 * MINUTE); await w.boot(); await w.run(w.now + 12 * MINUTE);
    assert.deepStrictEqual([JSON.stringify(w.vote()), w.vote(true), w.edits.length - edits], [before, undefined, 1], 'one edit after the restart, as always');
    late(w, null);
    w.now = T0 + DAY - 3 * MINUTE;
    await quietly(() => w.say('test Trial? | A | B', { channel: 'lab', files: [pic()] }));
    await w.run(T0 + DAY + MINUTE);
    assert.deepStrictEqual([w.results().length, w.state().past.length], [1, 1], 'closed on time');
});

// ── The ping ────────────────────────────────────────────────────────────────

const bells = (w) => w.messages.filter((m) => (m.payload.allowedMentions.roles || []).length);
const hasLine = (m, line = TAG_LINE) => said(m.body).split('\n').includes(line);

test('a new vote pings the role and nobody else. The line under the title and the button survive every edit until the vote closes', async () => {
    const w = await opened({ pings: ringer() }, START, pics(3));
    const [post] = w.posts();
    assert.deepStrictEqual([post.payload.allowedMentions, w.pings.asked, w.vote().bell], [ONLY, ['vote'], { role: '77' }]);
    assert.ok(said(post.body).startsWith(`## 🖼️ Best cake?\n${TAG_LINE}\n`), said(post.body));
    assert.ok(!said(post.body).includes('notifications'), 'members cannot write there');
    const { id } = w.vote();
    assert.deepStrictEqual(rows(post.body.components), [[`pv:${id}:0`, `pv:${id}:1`, `pv:${id}:2`, `pv:${id}:other`], [BUTTON]], 'not among the choices');
    await w.click('1001', 1); await w.advance(20 * SECOND);
    w.restart(); await w.click('1002', 1); await w.advance(20 * SECOND);
    await w.run(w.now + 2 * HOUR, HOUR);
    assert.ok(w.edits.some((e) => e.id === post.id) && hasLine(post) && hasButton(post.body));
    await w.run(CLOSES + MINUTE, HOUR);
    assert.strictEqual(w.results().length, 1);
    assert.ok(!said(post.body).includes('🔔') && !w.results().some((m) => said(m.body).includes('🔔')), 'closed');
    assert.ok(![post, ...w.results()].some((m) => rows(m.body.components).flat().includes(BUTTON)), 'and no button either');
    for (const e of w.edits) pingsNobody(e.payload);
    assert.deepStrictEqual(bells(w).map((m) => m.channelId), ['votes', 'general'], 'the vote and its last call');
});
test('the last call pings the same role once, and the line goes when it becomes the result', async () => {
    const w = await nearlyThere({ pings: ringer() });
    await w.run(CLOSES - 12 * HOUR);
    const [line] = inGeneral(w);
    assert.deepStrictEqual([line.payload.allowedMentions, w.pings.asked], [ONLY, ['vote', 'vote']]);
    assert.ok(P.isCallOf(line.body, w.link(w.posts()[0])) && line.body.content.endsWith(`\n${LINE}`), line.body.content);
    await w.boot(); await w.run(CLOSES - MINUTE, 10 * MINUTE);
    assert.strictEqual(w.edits.filter((e) => e.id === line.id).length, 0, 'nothing to change');
    await w.run(CLOSES + MINUTE);
    assert.match(line.body.content, /^🏆/);
    assert.ok(!line.body.content.includes('🔔'));
    pingsNobody(w.edits.find((e) => e.id === line.id).payload);

    const more = await nearlyThere({ pings: ringer() });
    await more.run(CLOSES - 12 * HOUR);
    assert.strictEqual(moreDays(more.vote(), 1).vote.call.bell, LINE);
    assert.ok(P.callText(moreDays(more.vote(), 1).vote, LINK).endsWith(`\n${LINE}`), 'also when it says that there is more time');
});
test('the answer to the vote or to its last call gets lost: found again, one ping each', async () => {
    const w = world({ pings: ringer() });
    w.onSend = (phase) => { if (phase === 'after') { w.onGet = () => { throw unavailable(); }; throw unavailable(); } };
    await quietly(() => w.say(START, { files: pics(3) }));
    assert.ok(w.vote().lostAt && w.vote().bell.role === '77');
    w.onSend = w.onGet = null;
    await w.boot(); await w.run(w.now + 5 * MINUTE);
    assert.strictEqual(w.vote().messageId, w.posts()[0].id);
    await w.click('1001', 1); await w.advance(20 * SECOND);
    assert.ok(hasLine(w.posts()[0]) && hasButton(w.posts()[0].body));
    w.onSend = (phase, p, id) => { if (id === 'general' && phase === 'after') throw unavailable(); };
    await quietly(() => w.run(CLOSES - 11 * HOUR, 5 * MINUTE));
    assert.deepStrictEqual([inGeneral(w).length, w.vote().call.messageId, bells(w).length], [1, inGeneral(w)[0].id, 2]);
});
test('a run-off pings again. A test vote, a preview and a setup panel never do, and do not even ask', async () => {
    const w = await tied({ w: world({ pings: ringer() }) });
    assert.deepStrictEqual(bells(w).map((m) => m.id), [w.posts()[0].id]);
    await w.again();
    assert.deepStrictEqual([runoffs(w)[0].payload.allowedMentions, hasLine(runoffs(w)[0])], [ONLY, true]);

    const p = await panelled('new Best cake? | Apple | Berry | Cocoa', pics(3), { pings: ringer() });
    await p.use('test'); await p.say('preview Q? | A | B', { files: [pic()] });
    assert.ok(!p.vote(true).bell && ![...p.messages, ...p.answers].some((m) => said(m.body).includes('🔔') || rows(m.body.components).flat().includes(BUTTON)));
    assert.deepStrictEqual([bells(p), p.pings.asked], [[], []]);
    await p.use('start');
    assert.deepStrictEqual([bells(p).length, p.pings.asked], [1, ['vote']]);
});
test('nobody has the role: the button and how to get it, without a ping. Without a role every message, edit and save is what it was', async () => {
    const hint = await nearlyThere({ pings: ringer({ role: null }) });
    await hint.run(CLOSES - 12 * HOUR);
    assert.deepStrictEqual([bells(hint), [said(hint.posts()[0].body).includes('🔔'), hasButton(hint.posts()[0].body)], inGeneral(hint)[0].body.content.endsWith(`\n${HINT}`)], [[], [false, true], true]);
    const whole = async (pings) => { const w = await nearlyThere({ pings }); await w.run(CLOSES + HOUR); return JSON.stringify([w.messages, w.edits, w.state()], (key, value) => (key === 'files' ? value.length : value)).replaceAll(w.state().past[0].id, 'ID'); };
    assert.ok(await whole({ bell: async () => null }) === await whole(null));
});
test('a vote and a last call from before there were pings go on without a line and a button, and close', async () => {
    const w = await nearlyThere();
    w.pings = ringer(); await w.boot();
    await w.click('1003', 1); await w.advance(20 * SECOND);
    assert.ok(w.edits.some((e) => e.id === w.posts()[0].id) && !said(w.posts()[0].body).includes('🔔') && !hasButton(w.posts()[0].body));
    await w.run(CLOSES + MINUTE, 10 * MINUTE);
    assert.deepStrictEqual([w.results().length, inGeneral(w).length, w.state().open], [1, 1, []]);
});
test('Discord refuses the post: the vote is gone as before, and nobody was pinged', async () => {
    const w = world({ pings: ringer() });
    w.onSend = () => { throw refused(); };
    await quietly(() => w.say(START, { files: pics(3) }));
    assert.deepStrictEqual([w.messages, w.state().open], [[], []]);
});
test('the line about the pings cannot be saved: the vote goes out without it, and everything after that works', async () => {
    const w = world({ pings: ringer() }), { bell: ask } = w.pings;
    w.pings.bell = async (kind) => { w.saveWorks = false; return ask(kind); };     // the disk is full for that one save
    w.onSend = (phase) => { if (phase === 'before') w.saveWorks = true; };
    await quietly(() => w.say(START, { files: pics(3) }));
    const [post] = w.posts();
    assert.ok(post, w.replies.at(-1)?.body?.content);
    assert.deepStrictEqual([w.posts().length, w.vote().messageId, 'bell' in w.vote(), post.payload.allowedMentions, said(post.body).includes('🔔'), hasButton(post.body)], [1, post.id, false, { parse: [] }, false, false]);
    await w.click('1001', 1); await w.advance(20 * SECOND);
    assert.ok(w.edits.some((e) => e.id === post.id) && !hasButton(post.body));
});
test('the button stands beside "Who voted?", and alone when nobody may see that yet', () => {
    const show = (more, state = 'open') => rows(P.render({ ...vote(more), bell: { role: null } }, { state }).components);
    assert.deepStrictEqual([{ names: true }, { names: true, hideNumbers: true }, {}].map((more) => show(more).at(-1)), [['pv:v1:who', BUTTON], [BUTTON], [BUTTON]]);
    assert.deepStrictEqual(show({ names: true }, 'closed'), []);
});
test('the longest vote and the longest last call still fit with the longest line', () => {
    const long = bell('9'.repeat(20), `</notifications:${'9'.repeat(20)}>`);
    for (const f of FILLS) for (const more of [{}, { names: true }, { hideNumbers: true }]) fits(P.render({ ...worst(() => fill(f), more), bell: long.saved }, { state: 'open', page: `https://pages.invalid/${'x'.repeat(60)}` }), 'the longest vote with a ping');
    const text = P.callText({ ...worst(() => fill(FILLS[0])), call: { for: 0, bell: long.line } }, LINK, `https://pages.invalid/${'x'.repeat(60)}`);
    assert.ok(text.length <= 2000, `${text.length}`);
});

// ── Every text ──────────────────────────────────────────────────────────────

test('the new texts are short, plain, and without em dashes, internal ids or a word that asks for a ping', () => {
    const v = { ...vote({ id: 'mjsecret' }), messageId: '1' };
    const texts = [P.text.noneYet(), P.text.noSuchPast(1), P.text.noSuchPast(9), P.text.noPastYet(), P.text.hidesMore([v, { ...v, closedAt: T0 }]), P.text.noPictures('new'), P.text.parse.usage('new'), ...Object.values(P.text.box).flatMap((f) => [f({ images: EACH }), f({ images: EACH, other: false })]), P.text.notYours(), P.text.noLongerAllowed(), P.text.wrongWords('x'), P.text.onItsWay(), ...[true, false].flatMap((isTest) => [P.text.unsure({ ...v, test: isTest }), P.text.cancelled({ ...v, test: isTest }, true)]), P.text.onTheWay(v), P.text.panelStarted(v, LINK), P.text.panelDropped(), P.text.panelOver(), P.text.panelGone(), P.text.notRedrawn(), P.text.hiddenLater('1', [v], [v], ['2']), P.text.nothingToHide('1'), P.text.usage('start'), P.text.delivered(mailing(votes(v, [['1', 0], ['2', 1]]))),
        ...[true, false].map((off) => said(P.voteLetter(votes(v, [['1', 0]]), '1', { url: LINK, off }))), said(P.resultLetter(mailing(votes(v, [['1', 0]])), {})), said(P.render(v, { state: 'open' })), ...menuOf(P.panel(P.createDraft({ id: 'a', question: 'Q', choices: ['A', 'B'], days: 7, images: ['1.png'], by: ADMIN, now: T0 }), T0), 'options').options.map((o) => `${o.label} ${o.description}`),
        said(P.panel(P.createDraft({ id: 'mjsecret', question: 'Q', choices: ['A', 'B'], days: 7, images: ['1.png'], by: ADMIN, now: T0 }), T0)), said(P.historyList([{ ...P.summary(v, T0), url: LINK }])), ...['question', 'choices'].map((_, n) => { const f = P.wordsModal(P.createDraft({ id: 'a', question: 'Q', choices: ['A', 'B'], days: 7, images: EACH, by: ADMIN, now: T0 })).components[n]; return `${f.label} ${f.description || ''}`; })];
    const offer = { ...offerFor(tiedVote()), test: true }, tied = tiedVote(), names = ['A', 'B', 'x'.repeat(60)].join('\n');
    texts.push(P.text.edit.saved(), P.text.edit.savedDays(v), P.text.edit.over(), P.text.edit.which(), P.text.edit.stale(), P.text.edit.staleDays(v), P.text.edit.nothing(), P.text.edit.number(v, 2), P.text.edit.order(), P.text.edit.taken('x'.repeat(60)), P.text.edit.reserved(), P.text.edit.tooLong(v), P.text.edit.refused(P.text.edit.taken('A'), { question: 'Q', choices: names }),
        P.text.runoff.by('1', LINK), P.text.runoff.removed(), P.text.runoff.already(LINK), P.text.runoff.waits(v, LINK, offer), P.text.runoff.waits({ ...v, closesAt: offer.at }, LINK, offer), P.text.runoff.ranOut(), P.text.runoff.over(), P.text.runoff.noPictures(), P.text.onlyOfficials(),
        said(P.offerMessage(offer)), said(P.offerMessage({ ...offer, last: true })), said(P.offerMessage(offer, P.text.runoff.removed())), said(P.editPanel(v, { url: LINK, done: P.text.edit.saved() })), said(P.voteLetter({ ...votes(v, [['1', 0]]), reworded: [CHOICES], test: true }, '1', { url: LINK, off: false })), said(P.resultPayload({ ...tied, reworded: [CHOICES] }, LINK, [])));
    const shows = [{ ...v, names: true }, { ...v, names: true, hideNumbers: true }];
    texts.push(...['first', 'later', 'secret', 'gone'].map((what) => P.text.who[what]()), ...shows.map((x) => P.text.who.yours(x)), ...shows.map((x) => said(P.render(x, { state: 'open' }))), ...shows.map((x) => said(P.voteLetter(votes(x, [['1', 0]]), '1', { url: LINK, off: false }))),
        said(P.whoVoted(votes(shows[0], [['1', 0]]), { userId: '1', now: T0 })), said(P.result({ ...P.summary(votes(shows[0], [['1', 0]]), T0), url: LINK, spelled: true })));
    for (const t of texts) { assert.doesNotMatch(t, /—|mjsecret|draft|undefined|null|NaN|@everyone|colour/i, t); assert.ok(t.length <= 600, t); }
});

// vote-page.test.js plays in the same world.
module.exports = { world, opened, panelled, editing, tied, tiedVote, offerFor, handedOver, late, vote, votes, worst, fits, fitsPlain, pic, pics, body, all, buttons, media, linkOf, said, heard, quietly, settle, chosen, menuOf, idOf, words, unavailable, refused, unknownMessage, snowflake, START, T0, WORST_QUESTION, WORST_CHOICES, SIX, EACH, OLD };

if (require.main === module) (async () => {
    process.exitCode = 1;                                // a test that waits forever ends the process without a word, and that must not look like a pass
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.stack}`); }
    }
    console.log(failed ? `\n${failed} of ${tests.length} FAILED` : `\nAll ${tests.length} passed`);
    process.exitCode = failed ? 1 : 0;
})();
