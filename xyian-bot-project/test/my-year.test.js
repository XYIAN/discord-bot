'use strict';

// "My 2026": the button under the New Year post, the private answer, the copy, the drawing, and the script that adds the button. Run:
//   node xyian-bot-project/test/my-year.test.js
// Discord is a stand-in. Two cards are drawn for real, in the process the bot starts for it. Every avatar in here is made in here.

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const M = require('../lib/my-year');
const { createMyYear, drawYearCard } = require('../lib/my-year-desk');
const { shownOf } = require('../lib/year-card');
const addButton = require('../scripts/add-year-button').main;

const TRACKS = { community: { channels: { exclude: ['log'] }, achievements: ['first-words'] }, 'arch-ai': { channels: { include: ['ai'] }, achievements: [] } };
const DAY = 24 * 60 * 60 * 1000, JUNE = Date.parse('2026-06-01T19:00:00Z'), LATER = Date.parse('2027-01-02T20:00:00Z');
const wrote = (userId, ts, more) => ({ type: 'message', messageId: `${userId}${ts}`, userId, username: `${userId}_name`, channelId: 'general', parentId: null, ts, attachments: 0, ...more });
const HISTORY = [
    ...[0, 1, 2, 3].map((d) => wrote('ana', JUNE + d * DAY)),
    wrote('ben', JUNE), wrote('ben', M.UNTIL - 1000), wrote('ben', M.UNTIL + 1000),
    wrote('late', M.UNTIL + 5000), wrote('early', Date.parse('2026-01-01T07:59:00Z')),
];

/** A desk with a small Discord around it. */
function desk({ saved = null, history = async () => ({ events: HISTORY, skipped: [] }), out = [], draw = async () => Buffer.from('picture'), saves = true, at = LATER } = {}) {
    const box = { time: at, files: [], logs: [], told: [], waits: [], saves, drawn: [], refuse: null, dms: [], counted: 0 };
    const my = createMyYear({
        state: saved, save: (s) => { if (box.saves) box.files.push(structuredClone(s)); return box.saves; },
        history: () => { box.counted++; return history(); }, tracks: TRACKS, isOut: (id) => out.includes(id),
        draw: (card, avatar, o) => { box.drawn.push(card); return draw(card, avatar, o); }, loadAvatar: async () => Buffer.from('face'),
        now: () => box.time, later: (fn, ms) => box.waits.push({ fn, ms }), log: (l) => box.logs.push(l), tell: (l) => box.told.push(l),
    });
    const press = async (id, what = 'card', member = { displayName: `${id} here` }) => {
        const said = [];
        const answer = (p, how) => { if (p.files && box.refuse) throw Object.assign(new Error('no'), box.refuse); said.push({ how, ...p }); };
        const user = { id, username: id, displayName: id, displayAvatarURL: () => 'https://cdn.discordapp.com/a.webp', send: async (p) => { if (box.dmFails) throw box.dmFails; box.dms.push({ to: id, ...p }); } };
        await my.interaction({ id: `i${box.time}`, customId: `yr:${what}:2026`, user, member: member && { ...member, displayAvatarURL: user.displayAvatarURL }, deferred: false, replied: false,
            async deferReply(p) { this.deferred = true; said.deferred = p; }, reply: async (p) => answer(p, 'reply'), editReply: async (p) => answer(p, 'edit'), followUp: async (p) => answer(p, 'follow') });
        return said;
    };
    return Object.assign(box, { my, press });
}
const EPHEMERAL = 64;

test('the numbers of 2026: what came before the year or after the count is in none of them', async () => {
    const d = desk();
    await d.my.start();
    const { members } = d.files[0];
    assert.deepEqual(Object.keys(members).sort(), ['ana', 'ben']);
    assert.deepEqual(members.ben.map((s) => `${s.number} ${s.label}`), ['2 messages', '2 days active', '1 achievement earned']);
    assert.ok(!JSON.stringify(d.files[0]).includes('_name'), 'no username is saved');
});
test('whoever is not counted is not in the file', async () => {
    const d = desk({ out: ['ana'] });
    await d.my.start();
    assert.deepEqual(Object.keys(d.files[0].members), ['ben']);
});
test('a start with the numbers in the file counts nothing again, and the button works at once', async () => {
    const first = desk(); await first.my.start();
    const d = desk({ saved: first.files[0] });
    const [said] = await d.press('ana');
    assert.equal(said.files.length, 1);
    await d.my.start();
    assert.equal(d.counted, 0);
});
test('the count fails: a kind word, one line in the log, and it is tried again', async () => {
    let fine = false;
    const d = desk({ history: async () => { if (!fine) throw new Error('Discord is down'); return { events: HISTORY, skipped: [] }; } });
    await d.my.start();
    assert.equal(d.files.length, 0);
    assert.equal((await d.press('ana'))[0].content, M.text.counting());
    await d.waits.find((w) => w.ms === M.AGAIN_MS).fn();
    assert.equal(d.told.length, 1, 'the officials read about it once, not every ten minutes');
    fine = true;
    await d.waits.find((w) => w.ms === M.AGAIN_MS).fn();
    assert.equal(d.files.length, 1);
    assert.match(d.told[1], /My 2026: counted, 2 members have a card/);
});

test('the line after January 31, word for word: the bot deleted its numbers, and it does not say that there is no copy', () => {
    assert.equal(M.text.over(), 'The 2026 cards are closed, and the bot has deleted the numbers behind them. Thank you for a great year!');
});

test('a tap: only they see it, with their name, their card, the words of the private messages, and the button for a copy', async () => {
    const d = desk(); await d.my.start();
    const said = await d.press('ana');
    assert.equal(said.deferred.flags, EPHEMERAL);
    assert.equal(said.length, 1);
    assert.match(said[0].content, /^🎆 \*\*Happy New Year, ana here!\*\*\nYour 2026 in Arch 2 Addicts: .*\*\*4\*\* messages.*\.\nThank you for being such a big part of it\. Cheers to 2027! 🥂$/);
    assert.equal(said[0].files[0].name, 'my-2026.webp');
    assert.deepEqual(said[0].allowedMentions, { parse: [] });
    assert.deepEqual(said[0].components, [M.copyRow()]);
    assert.equal(d.dms.length, 0, 'no private message that nobody asked for');
    assert.deepEqual(d.drawn[0], { year: 2026, name: 'ana here', stats: d.files[0].members.ana });
});
test('the owner is like anybody, and so is somebody whose member Discord did not send', async () => {
    const d = desk(); await d.my.start();
    assert.match((await d.press('ben', 'card', null))[0].content, /Happy New Year, ben!/);
});
test('nothing in 2026: a kind sentence, no card and no second button', async () => {
    const d = desk({ out: [] }); await d.my.start();
    const [said] = await d.press('late');
    assert.equal(said.content, M.text.none());
    assert.ok(!said.files && !said.components?.length); assert.equal(d.drawn.length, 0);
});
test('tapped again and again: one drawing, and a word to wait', async () => {
    const d = desk(); await d.my.start();
    await d.press('ana');
    const [said] = await d.press('ana');
    assert.equal(said.content, M.text.slower()); assert.equal(said.flags, EPHEMERAL);
    assert.match((await d.press('ben'))[0].content, /Happy New Year/, 'somebody else does not wait');
    d.time += M.REST_MS;
    assert.equal((await d.press('ana'))[0].files.length, 1);
    assert.equal(d.drawn.length, 2, 'one each: the picture is kept for some minutes');
});
test('no picture, or Discord refuses it: the same in words', async () => {
    const broken = desk({ draw: async () => { throw new Error('no'); } }); await broken.my.start();
    const [a] = await broken.press('ana');
    assert.match(a.content, /Happy New Year/); assert.ok(!a.files); assert.equal(broken.logs.length > 0, true);
    const d = desk(); await d.my.start(); d.refuse = { status: 403 };
    const [b] = await d.press('ana');
    assert.match(b.content, /Happy New Year/); assert.ok(!b.files);
});

test('a copy: one private message after the second tap, and not a second one right after', async () => {
    const d = desk(); await d.my.start();
    await d.press('ana');
    const [said] = await d.press('ana', 'copy');
    assert.equal(said.content, M.text.copySent());
    assert.equal(d.dms.length, 1); assert.equal(d.dms[0].to, 'ana');
    assert.match(d.dms[0].content, /Happy New Year, ana here/); assert.equal(d.dms[0].files.length, 1);
    assert.deepEqual(d.dms[0].allowedMentions, { parse: [] }); assert.equal(d.dms[0].enforceNonce, true); assert.ok(d.dms[0].nonce.length <= 25);
    assert.equal((await d.press('ana', 'copy'))[0].content, M.text.copyThere());
    assert.equal(d.dms.length, 1);
});
test('a copy that Discord refuses, and one where nobody knows', async () => {
    const d = desk(); await d.my.start();
    d.dmFails = Object.assign(new Error('closed'), { status: 403, code: 50007 });
    assert.equal((await d.press('ana', 'copy'))[0].content, M.text.copyClosed());
    d.dmFails = null;
    assert.equal((await d.press('ana', 'copy'))[0].content, M.text.copySent(), 'they opened them: it can be asked for again');
    d.dmFails = new Error('socket hang up');
    assert.equal((await d.press('ben', 'copy'))[0].content, M.text.copyUnsure());
});

test('after 31 January the numbers are deleted, and the button says so, also after a restart', async () => {
    const d = desk(); await d.my.start();
    d.time = M.END;
    assert.equal((await d.press('ana'))[0].content, M.text.over());
    await d.waits.find((w) => w.ms === M.LOOK_MS).fn();
    assert.deepEqual(d.files.at(-1).members, {});
    const after = desk({ saved: d.files.at(-1), at: M.END + DAY }); await after.my.start();
    assert.equal(after.counted, 0); assert.equal((await after.press('ana'))[0].content, M.text.over());
});
test('a button of another year or that nobody knows gets an answer', async () => {
    const d = desk(); await d.my.start();
    assert.equal((await d.press('ana', 'x'))[0].content, M.text.over());
});
test('!forget: the entry goes, also from memory', async () => {
    const d = desk(); await d.my.start(); await d.press('ana');
    assert.ok(d.my.memory.some((m) => m.has('ana')));
    for (const m of d.my.memory) m.delete('ana');
    assert.ok(!d.my.memory.some((m) => m.has('ana')));
    const { ana, ...members } = d.my.state().members;
    assert.ok(ana); assert.equal(d.my.replace({ ...d.my.state(), members }), true);
    d.time += M.REST_MS;
    assert.equal((await d.press('ana'))[0].content, M.text.none());
});

test('small numbers: three where there are three, and one of something is not "messages"', () => {
    const all = { a: { chat: 1, days: 1, badges: 2, ai: 0, bestStreak: 1, replies: 0, appreciated: 0 }, b: { chat: 1, days: 1, badges: 0, ai: 0, bestStreak: 1, replies: 0, appreciated: 0 } };
    assert.deepEqual(shownOf(all, 'a').map((s) => `${s.number} ${s.label}`), ['1 message', '1 day active', '2 achievements earned']);
    assert.equal(shownOf(all, 'b').length, 2, 'one day is no row of days');
});

test('drawn for real: a WebP of 1024 x 1024 with the avatar on it, and one with the hardest name and without', async () => {
    const face = await sharp({ create: { width: 512, height: 512, channels: 3, background: { r: 230, g: 30, b: 30 } } }).webp().toBuffer();
    const stats = [{ label: 'achievements earned', number: 123456 }, { label: 'questions to Arch AI', number: 12345 }, { label: 'posts with a reaction', number: 5 }];
    const picture = await drawYearCard({ year: 2026, name: 'Ana', stats }, face, { ms: 30000 }), { format, width, height } = await sharp(picture).metadata();
    assert.deepEqual([format, width, height], ['webp', 1024, 1024]);
    const dots = await sharp(picture).extract({ left: 0, top: 150, width: 1024, height: 140 }).removeAlpha().raw().toBuffer();
    let red = 0; for (let i = 0; i < dots.length; i += 3) if (dots[i] > 200 && dots[i + 1] < 70 && dots[i + 2] < 70) red++;
    assert.ok(red > 10000, `their own avatar is on it (${red})`);
    for (const name of ['W'.repeat(32), '愛と勇気']) assert.ok((await drawYearCard({ year: 2026, name, stats: stats.slice(0, 1) }, null, { ms: 30000 })).length > 10000);
});

// ── The script that puts the button on the post ─────────────────────────────

function post(more) { return { id: 'm', author: { id: 'bot' }, content: 'Happy New Year', attachments: [{ id: 'a', size: 5 }], embeds: [], components: [], ...more }; }
async function script(args, { there = post(), after } = {}) {
    const calls = [], said = [];
    const fetch = async (url, { method, body }) => {
        calls.push({ url, method, body: body && JSON.parse(body) });
        const answer = url.endsWith('/channels') ? [{ id: 'c', name: 'general', type: 0 }] : url.endsWith('/users/@me') ? { id: 'bot' } : method === 'PATCH' ? {} : calls.some((c) => c.method === 'PATCH') ? (after || { ...there, components: [M.postRow()] }) : there;
        return { ok: true, status: 200, json: async () => structuredClone(answer) };
    };
    const code = await addButton(['general', 'm', ...args], { env: { DISCORD_TOKEN: 't', GUILD_ID: 'g' }, log: (l) => said.push(l), fetch }).catch((e) => e.message);
    return { code, calls, said: said.join('\n'), edits: calls.filter((c) => c.method !== 'GET') };
}
test('the script changes nothing without --send', async () => {
    for (const args of [[], ['--dry'], ['--send', '--dry']]) assert.equal((await script(args)).edits.length, 0);
});
test('with --send it changes only the buttons, and reads the post back', async () => {
    const { edits, said, code } = await script(['--send']);
    assert.deepEqual(edits.map((e) => e.body), [{ components: [M.postRow()] }]);
    assert.match(said, /words and picture are the same/); assert.equal(code, true);
});
test('it says so when something else is different afterwards', async () => {
    assert.match((await script(['--send'], { after: post({ content: 'other', components: [M.postRow()] }) })).code, /not the same/);
    assert.match((await script(['--send'], { after: post() })).code, /button is not there/);
});
test('it leaves a post of somebody else alone, and one with other buttons', async () => {
    assert.match((await script(['--send'], { there: post({ author: { id: 'x' } }) })).code, /not from the bot/);
    const { code, edits } = await script(['--send'], { there: post({ components: [{ type: 1, components: [{ type: 2, custom_id: 'pv:x' }] }] }) });
    assert.match(code, /other buttons/); assert.equal(edits.length, 0);
});
test('--remove takes it off again', async () => {
    const { edits } = await script(['--remove', '--send'], { there: post({ components: [M.postRow()] }), after: post() });
    assert.deepEqual(edits.map((e) => e.body), [{ components: [] }]);
});
