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
const { MessagePayload, Collection, Options } = require('discord.js');
const P = require('../lib/picture-vote');
const { createPictureVote } = require('../lib/picture-vote-desk');
const { buildDailyReset } = require('../lib/daily-reset');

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
    for (const row of list.filter((c) => c.type === 1)) assert.ok(row.components.length >= 1 && row.components.length <= 5, `${what}: a row of ${row.components.length} buttons`);
    for (const s of list.filter((c) => c.type === 9)) assert.ok(s.components.length >= 1 && s.components.length <= 3 && s.accessory, `${what}: a section needs 1 to 3 texts and an accessory`);
    for (const g of list.filter((c) => c.type === 12)) assert.ok(g.items.length >= 1 && g.items.length <= 10, `${what}: a gallery of ${g.items.length}`);
    for (const btn of buttons(b)) {
        assert.ok(typeof btn.label === 'string' && btn.label.length >= 1 && btn.label.length <= 80, `${what}: a button label of ${String(btn.label).length}`);
        if (btn.style === 5) assert.ok(/^https:\/\//.test(btn.url) && btn.url.length <= 512 && !btn.custom_id, `${what}: a link button takes a url and no custom id`);
        else assert.ok(btn.custom_id.length <= 100, `${what}: a custom id of ${btn.custom_id.length}`);
    }
    assert.strictEqual(new Set(ids(b)).size, ids(b).length, `${what}: the same custom id twice`);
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
test('render: with a picture per choice every picture is as big as the others, so they go up in pairs and an odd one gets the tile for Other', () => {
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
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
/** An attachment as a member uploaded it. */
const pic = (contentType = 'image/png', size = 40_000) => { const n = ++picSeq; return { id: String(700000 + n), name: `IMG ${n} (final).${EXT[contentType] || 'bin'}`, contentType, size, url: `https://cdn.invalid/${n}`, proxyURL: `https://media.invalid/${n}` }; };
const pics = (n) => Array.from({ length: n }, () => pic());
const unknownChannel = () => Object.assign(new Error('Unknown Channel'), { code: 10003, status: 404 });
const unknownMessage = () => Object.assign(new Error('Unknown Message'), { code: 10008, status: 404 });
const unavailable = () => Object.assign(new Error('503 Service Unavailable'), { status: 503 });
const killed = () => new Error('SIGKILL');

function world({ at = T0 } = {}) {
    const w = {
        now: at, disk: JSON.stringify(P.emptyState()), messages: [], sends: 0, edits: [], editTries: 0, deleted: [], reports: [], acts: [], replies: [], downloads: [], timers: [], saves: 0, gets: 0,
        saveWorks: true, exists: new Set(['votes', 'lab', 'admin', 'general']), onSend: null, onEdit: null, onGet: null, onDownload: null, onFetch: null, onReport: null,
    };
    let seq = 0, timerSeq = 0, interactionSeq = 0;
    const only = (id) => { if (w.onFetch) w.onFetch(id); if (!w.exists.has(id)) throw unknownChannel(); };
    const channels = {};
    const channel = (id) => channels[id] || (channels[id] = {
        id, name: id, guildId: 'g', guild: { id: 'g' }, type: 0, isThread: () => false, isTextBased: () => true,
        async send(payload) {
            w.sends++;
            only(id);
            if (w.onSend) w.onSend('before', payload, id);
            const b = body(payload);                                    // an invalid payload fails here, as it would at Discord
            let m = b.nonce != null && b.enforce_nonce ? w.messages.find((x) => x.channelId === id && x.nonce === b.nonce && w.now - x.at < 3 * MINUTE) : null;
            if (!m) {
                m = { id: snowflake(w.now, ++seq), channelId: id, at: w.now, authorId: 'elder', nonce: b.nonce, payload, body: b, files: (payload.files || []).map((f) => ({ name: f.name || (f.data && f.data.name) || null, bytes: typeof f.attachment === 'string' ? fs.readFileSync(f.attachment) : f.attachment })) };
                for (const name of namesIn(b)) assert.ok(m.files.some((f) => f.name === name), `Discord refuses a post that shows ${name} without that file`);
                w.messages.push(m);
            }
            if (w.onSend) w.onSend('after', payload, id, m);
            return { id: m.id, channelId: id, guildId: 'g', url: `https://discord.com/channels/g/${id}/${m.id}` };
        },
        messages: {
            async edit(mid, payload) {
                w.editTries++;
                only(id);
                if (w.onEdit) w.onEdit('before', mid, payload);
                const m = w.messages.find((x) => x.channelId === id && x.id === String(mid));
                if (!m) throw unknownMessage();
                const b = body(payload);
                for (const name of namesIn(b)) assert.ok(m.files.some((f) => f.name === name), `Discord refuses an edit that shows ${name}, which that message does not have`);
                m.body = { ...m.body, ...b };
                w.edits.push({ id: m.id, at: w.now, payload, body: b });
                if (w.onEdit) w.onEdit('after', mid, payload);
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
    const raw = (m) => ({ id: m.id, channel_id: m.channelId, author: { id: m.authorId, bot: m.authorId === 'elder' }, content: m.body.content || '', embeds: m.body.embeds || [], components: JSON.parse(JSON.stringify(m.body.components || []).replace(/attachment:\/\/([^"]+)/g, `https://cdn.invalid/attachments/${m.id}/$1?ex=fresh`)), flags: m.body.flags || 0, timestamp: new Date(m.at).toISOString(), attachments: m.files.map((f, i) => ({ id: String(i), filename: f.name })) });
    const client = {
        user: { id: 'elder' },
        channels: { fetch: async (id) => { only(id); return channel(id); } },
        rest: { async get(route, options = {}) {
            w.gets++;
            const [, , channelId, , messageId] = route.split('/');
            only(channelId);
            if (w.onGet) w.onGet(route);
            const here = w.messages.filter((m) => m.channelId === channelId);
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
        w.desk = createPictureVote({
            client, channelId: 'votes', generalId: 'general', state: JSON.parse(w.disk),
            save: (s) => { w.saves++; if (w.saveWorks) w.disk = JSON.stringify(s); return w.saveWorks; },
            report: async (text, options) => { w.reports.push(String(text)); w.acts.push(Boolean(options && options.act)); if (w.onReport) w.onReport(text); },
            download: async (a) => { w.downloads.push(a); if (w.onDownload) w.onDownload(a); return Buffer.from(a.name ? `bytes of ${a.name}` : `bytes behind ${a.url}`); },
            isGeneral: (c) => Boolean(c) && c.id === 'general',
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
    w.say = async (argText, { from = ADMIN, channel: where = 'admin', files = [], reference = undefined, mentions = [] } = {}) => {
        const before = w.replies.length;
        const message = {
            id: snowflake(w.now, ++seq), content: `!picvote ${argText}`, author: { id: from, username: `user${from}`, bot: false }, member: { id: from, user: { id: from } },
            guildId: 'g', guild: { id: 'g' }, channelId: where, channel: channel(where),
            attachments: new Collection(files.map((f) => [f.id, f])),
            reference: reference ? { messageId: 'ref' } : null,
            fetchReference: async () => { if (!reference) throw unknownMessage(); return { id: 'ref', attachments: new Collection(reference.map((f) => [f.id, f])) }; },
            mentions: { users: new Collection(mentions.map((id) => [id, { id }])), members: new Collection(mentions.map((id) => [id, { id }])), repliedUser: null },
            reply: async (payload) => { w.replies.push(payload); return { id: snowflake(w.now, ++seq) }; },
        };
        await w.desk.command(message, argText);
        await settle();
        const fresh = w.replies.slice(before);
        assert.ok(fresh.length >= 1, `"!picvote ${argText}" got no answer`);
        w.lastReply = fresh[fresh.length - 1];
        return fresh.map(said).join('\n');
    };
    /** An interaction arriving. NOT awaited: `i.done` is the handler's promise. */
    w.press = (userId, customId, { kind = 'button', text, expired = false } = {}) => {
        const on = w.messages.find((m) => JSON.stringify(m.body.components || []).includes(`"${customId.replace(/idea$/, 'other')}"`));
        const expire = () => { if (expired) throw Object.assign(new Error('Unknown interaction'), { code: 10062, status: 404 }); };
        const i = {
            id: String(++interactionSeq), customId, user: { id: userId, username: `user${userId}` }, member: { id: userId, user: { id: userId } }, guildId: 'g', channelId: on ? on.channelId : 'votes', channel: channel(on ? on.channelId : 'votes'), message: { id: on ? on.id : '1' },
            replies: [], modals: [], replied: false, deferred: false,
            isButton: () => kind === 'button', isModalSubmit: () => kind === 'modal', isStringSelectMenu: () => kind === 'select', isAnySelectMenu: () => kind === 'select', isChatInputCommand: () => false, isAutocomplete: () => false, isMessageComponent: () => kind !== 'modal', isRepliable: () => true, isFromMessage: () => true, inGuild: () => true,
            fields: { getTextInputValue: (key) => { assert.strictEqual(key, 'idea'); return text; } },
            async reply(payload) { expire(); i.replied = true; i.replies.push(payload); return {}; },
            async showModal(modal) { expire(); i.replied = true; i.modals.push(typeof modal.toJSON === 'function' ? modal.toJSON() : modal); },
            async deferReply() { expire(); i.deferred = true; },
            async deferUpdate() { expire(); i.deferred = true; },
            async editReply(payload) { expire(); i.replies.push(payload); return {}; },
            async followUp(payload) { expire(); i.replies.push(payload); return {}; },
        };
        i.done = w.desk.interaction(i);
        assert.ok(i.done && typeof i.done.then === 'function', 'interaction() returns a promise');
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
    w.in = (channelId) => w.messages.filter((m) => m.channelId === channelId);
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

test('admins start, test, preview, close and cancel; moderators hide; everyone may look', () => {
    const { desk } = world();
    assert.deepStrictEqual(['start Q? | A | B', 'test Q? | A | B', 'preview Q? | A | B', 'close', 'cancel', 'start', 'test', 'preview', 'close real', 'close test', 'cancel real', 'cancel test', 'cancel the test vote'].map((a) => desk.needs(a)), Array(13).fill('admin'));
    assert.deepStrictEqual(['hide <@1001>', 'hide 1001', 'hide'].map((a) => desk.needs(a)), ['moderator', 'moderator', 'moderator']);
    assert.deepStrictEqual(['', '   ', 'status', 'results', 'wukong', 'constructor', 'toString', '__proto__'].map((a) => desk.needs(a)), Array(8).fill(null));
    assert.strictEqual(desk.needs(undefined), null);
});
test('however a word is typed, what needs() lets a member do never posts, deletes or saves anything', async () => {
    for (const typed of ['START Q? | A | B', ' start Q? | A | B', 'Start\nQ? | A | B', 'start\tQ? | A | B', 'Test Q? | A | B', 'CLOSE REAL', ' close real ', 'Cancel Real', 'cancel\nreal', 'close\treal', 'CANCEL', 'HIDE <@1001>', 'hide\n1001', 'starting Q? | A | B', 'status', 'real', 'cancelreal', '']) {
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
    assert.deepStrictEqual(m.files.map((f) => f.name), ['1.png', '2.jpg', '3.gif', '4.webp']);
    assert.deepStrictEqual(m.files.map((f) => String(f.bytes)), files.map((f) => `bytes of ${f.name}`), 'the downloaded bytes, in the order of the choices');
    assert.deepStrictEqual(w.downloads.map((a) => a.id), files.map((f) => f.id));
    assert.ok(media(m.body, 12).flatMap((g) => g.items).every((i) => /^attachment:\/\/[1-4]\.(png|jpg|gif|webp)$/.test(i.media.url)));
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
    assert.deepStrictEqual(replied.posts()[0].files.map((f) => String(f.bytes)), [...theirs.map((f) => `bytes of ${f.name}`), TILE]);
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
    assert.deepStrictEqual(w.posts()[0].files.map((f) => f.name), SIX);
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
    assert.deepStrictEqual((w.lastReply.files || []).map((f) => f.name || f.data.name), ['1.png', '2.png', '3.png', 'other.png']);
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
    for (const voter of [A, B, C]) assert.ok(!w.disk.includes(voter), `${voter} is still on disk`);
    assert.ok(w.reports.length > reportsBefore, 'no line to the report');
    assert.strictEqual(w.desk.openVote(), null);
    await w.run(w.now + 3 * DAY, HOUR);
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(w.sends, 2);
});
test('the result shows the picture that won, taken from the post, whose link has not expired', async () => {
    const w = await opened({}, START, pics(3));
    await w.click('1001', 1);
    const post = w.posts()[0];
    assert.deepStrictEqual(post.files.map((f) => f.name), ['1.png', '2.png', '3.png', 'other.png']);
    assert.strictEqual(String(post.files[3].bytes), TILE);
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
test('at most 50 past votes are kept, the newest ones', async () => {
    const w = world();
    const seen = [];
    for (let n = 0; n < 53; n++) {
        await w.say(`start Round ${n}? | A | B | 1 day`, { files: [pic()] });
        seen.push(w.vote().id);
        w.now += HOUR;
        await w.say('close real');
        w.now += HOUR;
    }
    const past = w.state().past.map((p) => p.id);
    assert.strictEqual(past.length, 50);
    assert.deepStrictEqual([...past].sort(), seen.slice(3).sort());
    assert.strictEqual(new Set(seen).size, 53, 'every vote has its own id');
    const last = await w.say('');
    assert.ok(last.includes('Round 52?') || last.includes(w.link(w.posts().at(-1))) || last.includes(w.link(w.results().at(-1))), `the last result is round 52: ${last}`);
    assert.doesNotMatch(last, /Round (\d|[1-4]\d|5[01])\?/);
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
test('pressing a picture just before the hide does not save the idea, and does not send the hide to the last result', async () => {
    const w = await opened();
    await w.idea('1001', 'Old and harmless');
    await w.say('close real');
    await w.say(START, { files: [pic()] });
    await w.idea('1001', 'Something rude');
    await w.click('1001', 0);
    const answer = await w.say('hide 1001', { from: MOD });
    assert.match(answer, /not showing/);
    assert.strictEqual(w.state().past[0].ideas.length, 1, 'the last result was not meant');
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
    const noAccess = () => { throw Object.assign(new Error('Missing Access'), { code: 50001, status: 403 }); };
    w.onSend = (phase) => { if (phase === 'before') { w.onGet = noAccess; noAccess(); } };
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
    w.onFetch = (id) => { if (id === 'lab') throw Object.assign(new Error('Missing Access'), { code: 50001, status: 403 }); };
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
test('hide means the open vote first: an idea in the last closed vote is only reached when the open one has none by that person', async () => {
    const w = await closedWithIdeas();
    await w.say('start Next one? | A | B', { files: [pic()] });
    await w.idea('1001', 'Rude again');
    await w.say('hide 1001', { from: MOD });
    assert.deepStrictEqual(w.tally().ideas, []);
    assert.strictEqual(w.state().past[0].ideas.length, 2, 'the closed vote is untouched by the first hide');
    await w.say('hide 1001', { from: MOD });
    assert.deepStrictEqual(w.state().past[0].ideas, [{ userId: '1002', text: 'Lemon' }], 'the second hide reaches it');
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
    assert.strictEqual(w.sends, 2);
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

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.stack}`); }
    }
    console.log(failed ? `\n${failed} of ${tests.length} FAILED` : `\nAll ${tests.length} passed`);
    process.exitCode = failed ? 1 : 0;
})();
