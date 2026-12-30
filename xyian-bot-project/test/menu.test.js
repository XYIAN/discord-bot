'use strict';

// The menu: the texts (lib/menu.js) and the Discord half (lib/menu-desk.js) against a small Discord that can lose an
// answer or say no. The real bot.js is in menu.bot.test.js, the sections of `!help` in help.test.js. Run:
//   node xyian-bot-project/test/menu.test.js
const assert = require('assert');
const M = require('../lib/menu');
const { createMenu } = require('../lib/menu-desk');
const { FAILED } = require('../lib/app-commands');
const { all } = require('./fixtures/help');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const AI = 'https://discord.com/channels/1/2', T0 = Date.parse('2026-12-24T12:00:00Z'), MIN = 60 * 1000, HOUR = 60 * MIN;
const copy = (x) => JSON.parse(JSON.stringify(x));
const nodes = (list) => [...M.nodes(list)];
const idsOf = (payload) => nodes(payload.components).map((c) => c.custom_id).filter(Boolean);
const wordsOf = (payload) => [payload.content, ...(payload.embeds || []).map((e) => e.description), ...nodes(payload.components).filter((c) => c.type === 10).map((c) => c.content)].filter(Boolean).join('\n');
const refused = (code = 50013) => Object.assign(new Error('Missing Permissions'), { code, status: 403 });
const unknown = (code) => Object.assign(new Error('Unknown'), { code, status: 404 });
const lost = () => new Error('the answer was lost');

// ── The texts ───────────────────────────────────────────────────────────────

test('the panel: six answers and the AI, two in a row, and three short lines at most', () => {
    const p = M.panel({ aiUrl: AI }), rows = nodes(p.components).filter((c) => c.type === 1);
    assert.deepStrictEqual(idsOf(p), ['mn:rank', 'mn:badges', 'mn:board', 'mn:records', 'mn:events', 'mn:vote']);
    assert.deepStrictEqual(nodes(p.components).filter((c) => c.url).map((c) => c.url), [AI]);
    for (const r of [...rows, ...nodes(M.panel({ aiUrl: AI, notify: true }).components).filter((c) => c.type === 1)]) assert.ok(r.components.length <= 2 && r.components.map((b) => b.label).join('').length <= 19, `not next to each other on a phone: ${r.components.map((b) => b.label)}`);
    assert.ok(wordsOf(p).split('\n').length <= 3 && wordsOf(p).length < 200, wordsOf(p));
});
test('"Notifications" is only there when something opens for it', () => {
    assert.ok(!JSON.stringify(M.panel({ aiUrl: AI })).includes('Notifications'));
    assert.ok(idsOf(M.panel({ aiUrl: AI, notify: true })).includes('mn:notify'));
});
test('the buttons of a standing post have its code, and no other post is taken for it', () => {
    const p = M.panel({ mark: 'abc', aiUrl: AI, notify: true });
    assert.ok(idsOf(p).every((id) => id.endsWith(':abc')));
    assert.deepStrictEqual([p, M.panel({ aiUrl: AI }), { components: [M.welcomeRow()] }, { components: [{ type: 1, components: [M.showButton('rank', '5')] }] }, {}].map(M.codeOf), ['abc', undefined, undefined, undefined, undefined]);
});
test('what Discord adds or leaves out is no difference; a new word, button, link, emoji or color is', () => {
    const p = M.panel({ mark: 'a', aiUrl: AI }).components, there = copy(p);
    let n = 1;
    for (const c of nodes(there)) { c.id = n++; if (c.type === 17) c.spoiler = false; if (c.emoji) c.emoji = { id: null, name: c.emoji.name.replace(/\ufe0f/g, '') }; if (c.type === 2) c.disabled = false; }
    assert.strictEqual(M.look(there), M.look(p));
    const changes = [(c) => c.type === 10 && (c.content += '!'), (c) => c.label && (c.label += 's'), (c) => c.url && (c.url += '0'), (c) => c.emoji && (c.emoji.name = '🍎'), (c) => c.type === 17 && (c.accent_color = 1), (c) => c.type === 1 && c.components.pop(), (c) => c.style && (c.style = 3)];
    for (const change of changes) { const other = copy(p); nodes(other).find(change); assert.notStrictEqual(M.look(other), M.look(p), String(change)); }
});
test('the line that says who shows it: on top, also of an answer that is all components', () => {
    const line = M.text.sharedBy('5');
    assert.deepStrictEqual(M.withLine({ embeds: [1] }, line), { embeds: [1], content: line });
    assert.strictEqual(M.withLine({ content: 'Nobody yet.' }, line).content, `${line}\nNobody yet.`);
    const v2 = M.withLine({ flags: M.COMPONENTS_V2, components: [{ type: 17 }], files: ['f'] }, line);
    assert.deepStrictEqual(v2, { flags: M.COMPONENTS_V2, components: [{ type: 10, content: line }, { type: 17 }], files: ['f'] });
});
test('without "Show everyone": the other buttons stay, an empty row goes, and pictures on the message are named so that Discord keeps them', () => {
    const row = (...components) => ({ type: 1, components }), show = M.showButton('rank', '5'), other = M.otherBoard('community');
    assert.deepStrictEqual(M.withoutShow([row(show)]), []);
    assert.deepStrictEqual(M.withoutShow([row(other, show)]), [row(other)]);
    const media = { url: 'https://cdn.discordapp.com/ephemeral-attachments/1/2/rank.png?ex=1&is=2', proxy_url: 'https://media.discordapp.net/x', width: 5 };
    assert.deepStrictEqual(M.withoutShow([{ type: 17, components: [{ type: 12, items: [{ media }] }] }, row(show)]), [{ type: 17, components: [{ type: 12, items: [{ media: { url: 'attachment://rank.png' } }] }] }]);
    const link = { type: 2, style: 5, url: 'https://cdn.discordapp.com/attachments/1/2/a.png' };
    assert.deepStrictEqual(M.withoutShow([row(link)]), [row(link)], 'a link button keeps its address');
});
test('the other leaderboard, and back', () => {
    assert.deepStrictEqual(['community', 'cross-server'].map((b) => [M.otherBoard(b).custom_id, M.otherBoard(b).label]), [['mn:to:cross-server', '#cross-server'], ['mn:to:community', 'Everybody']]);
});
test('no dash as punctuation in a text', () => {
    const texts = [...Object.entries(M.text).map(([key, t]) => t(key === 'noneHere' ? ['x'] : 'xxx')), JSON.stringify(M.COMMANDS), JSON.stringify(M.panel({ aiUrl: AI, notify: true })), wordsOf(M.events(T0, AI))];
    assert.doesNotMatch(texts.join('\n'), /[—–]| - /);
});

// ── The events ──────────────────────────────────────────────────────────────

const EVENTS = [
    { name: 'Long Event', start: '2026-12-01', end: '2026-12-26' },
    { name: 'Open One', start: '2026-12-20', end: null }, { name: 'Open Two', start: '2026-12-20', end: null, lasts: 'A season lasts 12 weeks.' },
    { name: 'New Hero', start: '2026-12-18', end: null, told: 'always' },
    { name: 'Weekly', start: '2026-12-22', end: '2026-12-23', round: 1 }, { name: 'Weekly', start: '2026-12-29', end: '2026-12-30', round: 2 }, { name: 'Weekly', start: '2027-01-05', end: '2027-01-06', round: 3 },
    { name: 'Next A', start: '2026-12-28', end: null }, { name: 'Next B', start: '2026-12-28', end: '2027-01-02' },
    { name: 'Over', start: '2026-12-01', end: '2026-12-23' }, { name: 'Forgotten', start: '2026-11-01', end: null },
];
const day = (iso, hour = 0) => Date.parse(`${iso}T00:00:00Z`) / 1000 + hour * 3600;
test('events: what is on, what has started, what is new, and what comes next, with the hour', () => {
    const lines = wordsOf(M.events(T0, AI, EVENTS)).split('\n');
    assert.deepStrictEqual(lines, [
        '## 📅 Events in the game',
        '**On now**',
        `- **Long Event** (last day <t:${day('2026-12-26', 12)}:D>)`,
        '',
        '**Started**',
        `- <t:${day('2026-12-20')}:D>: **Open One**, **Open Two** (a season lasts 12 weeks)`,
        '-# The game does not say when the other one ends, so it may be over already.',
        '',
        '**New in the game**',
        `- Since <t:${day('2026-12-18')}:D>: **New Hero**`,
        '',
        '**Coming up**',
        `- <t:${day('2026-12-28')}:f> (<t:${day('2026-12-28')}:R>): **Next A**, **Next B** (last day <t:${day('2027-01-02', 12)}:D>)`,
        `- <t:${day('2026-12-29')}:f> (<t:${day('2026-12-29')}:R>): **Weekly** (last day <t:${day('2026-12-30', 12)}:D>)`,
    ]);
});
/** { [heading]: the lines under it } */
const underHeadings = (text) => Object.fromEntries(text.split('\n\n').map((part) => part.replace(/^## .*\n/, '')).map((part) => [/^\*\*(.+)\*\*\n/.exec(part)?.[1], part]));
test('events: what has no known end is never "On now", on every day for a year, and nothing that has started is left out', () => {
    const { EVENTS: real, nowAndNext } = require('../lib/event-calendar'), seen = new Set();
    for (let t = Date.parse('2026-12-01'); t < Date.parse('2027-12-01'); t += 24 * HOUR) for (const list of [real, EVENTS]) {
        const parts = underHeadings(wordsOf(M.events(t, AI, list))), has = (heading, e) => (parts[heading] || '').includes(`**${e.name}**`), begun = (e) => Date.parse(e.start) <= t;
        for (const e of list.filter((x) => x.end === null)) {
            assert.ok(!has('On now', e), `${e.name} on ${new Date(t).toISOString()}`);
            assert.ok(!has(e.told === 'always' ? 'Started' : 'New in the game', e), `${e.name} is under the wrong heading`);
            for (const heading of ['Started', 'New in the game']) if (has(heading, e)) { seen.add(heading); assert.ok(begun(e), e.name); }
        }
        const { on, started, changed, next } = nowAndNext(t, list);
        assert.ok(next.every((e) => !begun(e)));
        for (const [heading, some] of Object.entries({ 'On now': on, Started: started, 'New in the game': changed })) assert.ok(some.every((e) => has(heading, e)), heading);
        assert.strictEqual(Boolean(parts.Started), Boolean(started.length));
        const noLength = started.filter((e) => !e.lasts), when = `${new Date(t).toISOString()}: ${parts.Started}`;
        assert.strictEqual(/may be over already/.test(parts.Started || ''), Boolean(noLength.length), when);
        assert.strictEqual(/when the others? /.test(parts.Started || ''), Boolean(noLength.length) && noLength.length < started.length, when);
    }
    assert.strictEqual(seen.size, 2, 'both headings were there on some day, or this proves nothing');
});
test('events: "it may be over already" is only said of what has no known length', () => {
    const open = (n) => ({ name: `Open ${n}`, start: '2026-12-20', end: null }), season = { name: 'Season', start: '2026-12-21', end: null, lasts: 'A season lasts 12 weeks.' };
    const note = (...list) => wordsOf(M.events(T0, AI, list)).split('\n').filter((l) => l.startsWith('-# '));
    assert.deepStrictEqual(note(open(1)), ['-# The game does not say when this one ends, so it may be over already.']);
    assert.deepStrictEqual(note(open(1), open(2)), ['-# The game does not say when these end, so some may be over already.']);
    assert.deepStrictEqual(note(open(1), season), ['-# The game does not say when the other one ends, so it may be over already.']);
    assert.deepStrictEqual(note(open(1), open(2), season), ['-# The game does not say when the others end, so some may be over already.']);
    assert.deepStrictEqual(note(season), []);
});
test('events: on a sign-up day in the middle of Season 6, nothing says that the season may be over', () => {
    const text = wordsOf(M.events(Date.parse('2027-01-20T12:00:00Z'), AI));
    assert.match(text, /\*\*Started\*\*\n- <t:\d+:D>: \*\*Guild Expedition Season 6\*\* \(a season lasts 12 weeks\)/);
    // Only of the others, which have no known length: the events of January 2027 print no end.
    assert.doesNotMatch(text.replace('-# The game does not say when the others end, so some may be over already.', ''), /may be over|does not say/);
});
test('events: the hour stands at what is still to come. Without it, that is the day before for members in America', () => {
    const text = wordsOf(M.events(Date.parse('2026-12-24T00:00:00Z'), AI)), coming = underHeadings(text)['Coming up'], at = /<t:(\d+):f>[^\n]*Treasure Rush/.exec(coming);
    assert.ok(at, coming);
    assert.strictEqual(new Date(at[1] * 1000).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', dateStyle: 'long', timeStyle: 'short' }).replace(/\s/g, ' '), 'December 25, 2026 at 4:00 PM');
    for (const line of coming.split('\n').slice(1)) assert.match(line, /^- <t:\d+:f> \(<t:\d+:R>\): /);
});
test('events: without a last day no text names one, whatever the day', () => {
    const open = [{ name: 'Open One', start: '2026-12-20', end: null }, { name: 'New Hero', start: '2026-12-25', end: null, told: 'always' }];
    for (let t = Date.parse('2026-12-10T12:00:00Z'); t < Date.parse('2027-03-01'); t += 24 * HOUR) assert.doesNotMatch(wordsOf(M.events(t, AI, open)), /last day|until|ends (?:on|<)/i);
    assert.match(wordsOf(M.events(T0, AI, open)), /The game does not say when this one ends, so it may be over already\./);
});
test('events: on its last day it is still on, the day after it is gone', () => {
    const one = [{ name: 'Short', start: '2026-12-24', end: '2026-12-26' }], at = (iso) => wordsOf(M.events(Date.parse(iso), AI, one));
    assert.match(at('2026-12-23T23:59:59Z'), /Coming up[^]*Short/);
    assert.match(at('2026-12-24T00:00:00Z'), /On now[^]*Short/);
    assert.match(at('2026-12-26T23:59:59Z'), /On now[^]*Short/);
    assert.match(at('2026-12-27T00:00:00Z'), /no dates of events right now/);
});
test('events: the real calendar, on every day for a year: it says something, and fits', () => {
    for (let t = Date.parse('2026-12-01'); t < Date.parse('2027-12-01'); t += 24 * HOUR) { const text = wordsOf(M.events(t, AI)); assert.ok(text.length > 60 && text.length < 3900, `${new Date(t).toISOString()}: ${text.length}`); }
    assert.match(wordsOf(M.events(T0, AI)), /On now|Coming up/);
});
test('events: a very long calendar is cut at the end, not in a line, and says so', () => {
    const many = Array.from({ length: 200 }, (_, n) => ({ name: `Event number ${n}`, start: new Date(T0 + (n + 1) * 24 * HOUR).toISOString().slice(0, 10), end: null }));
    const lines = wordsOf(M.events(T0, AI, many)).split('\n');
    assert.ok(lines.join('\n').length < 4000 && lines.at(-1) === '- And more after that.' && lines.at(-2).endsWith('**'));
});

// ── A small Discord ─────────────────────────────────────────────────────────

const ELDER = 'elder', LOUNGE = 'c-lounge', TRAP = 'c-trap';
let seq = 0;
/** One channel with its messages. `fail`: what the next send, edit, delete or look does instead, one after the other. `clock`: how far Discord's clock is from ours. */
function world({ state = null, notify = null, saves = () => true, clock = 0 } = {}) {
    const newId = () => String(((BigInt(w.now + clock) - 1420070400000n) << 22n) + BigInt(++seq));      // as Discord makes them: by time
    const w = { now: T0, posts: [], fail: { send: [], edit: [], delete: [], get: [], list: [] }, later: [], saved: copy(state), calls: [], nonces: new Map(), errors: [] };
    const step = (what) => { w.calls.push(what); const f = w.fail[what].shift(); if (f) return f(); };
    const channel = (id, more = {}) => ({
        id, name: id, isThread: () => false,
        async send(p) {
            const there = w.nonces.get(p.nonce);
            const put = () => { if (there) return there; const m = { id: newId(), channelId: id, author: { id: ELDER }, ...copy({ ...p, files: undefined }) }; w.posts.push(m); w.nonces.set(p.nonce, m); return m; };
            const f = w.fail.send.shift(); w.calls.push('send');
            if (f) f(put);
            return put();
        },
        messages: {
            async edit(mid, p) { step('edit'); const m = w.posts.find((x) => x.id === mid); if (!m) throw unknown(10008); Object.assign(m, copy(p)); },
            async delete(mid) { step('delete'); const at = w.posts.findIndex((x) => x.id === mid); if (at < 0) throw unknown(10008); w.posts.splice(at, 1); },
        }, ...more,
    });
    w.channels = { [LOUNGE]: channel(LOUNGE), [TRAP]: channel(TRAP), other: channel('other') };
    w.client = {
        user: { id: ELDER }, channels: { fetch: async (id) => { if (!w.channels[id]) throw unknown(10003); return w.channels[id]; } },
        users: { fetch: async (id) => { if (id === 'nobody') throw unknown(10013); return { id, username: `u${id}` }; } },
        rest: { async get(route, { query } = {}) {
            const [, , cid, , mid] = route.split('/');
            if (!w.channels[cid]) throw unknown(10003);
            if (!mid) {
                step('list');
                const all = w.posts.filter((m) => m.channelId === cid), after = query?.get('after'), most = Number(query?.get('limit') || 50);
                return (after ? all.filter((m) => BigInt(m.id) > BigInt(after)).slice(0, most) : all.slice(-most)).reverse();       // the newest one first
            }
            step('get'); const m = w.posts.find((x) => x.id === mid); if (!m) throw unknown(10008); return m;
        } },
    };
    w.answers = {
        rank: async (user, ch) => ({ embeds: [{ description: `rank of ${user.id} in ${ch.id}` }], files: ['card.png'] }),
        badges: (user, ch) => ({ embeds: [{ description: `badges of ${user.id} in ${ch.id}` }] }),
        board: (b) => (b === 'community' ? { embeds: [{ description: 'top 10' }] } : { content: 'nobody on this one yet' }),
        vote: () => 'There has been no picture vote yet.', records: () => ({ embeds: [{ description: 'the records' }] }),
    };
    w.desk = (st = w.saved) => createMenu({
        client: w.client, state: copy(st), save: (s) => { if (!saves(s)) return false; w.saved = copy(s); return true; }, answers: w.answers, mayShow: (ch) => ch.id !== TRAP, isOwner: (u) => u.id === 'owner',
        help: ({ isOwner }) => all({ secret: isOwner ? 'the secret line' : null }), overview: () => ({ content: 'overview' }), aiUrl: AI, notify, now: () => w.now, later: (fn, ms) => w.later.push({ fn, ms }),
    });
    /** Time goes by, and what was put off for then happens. */
    w.pass = async (ms) => { w.now += ms; const due = w.later.splice(0); for (const { fn } of due) await fn(); };
    w.inChannel = (id = LOUNGE) => w.posts.filter((m) => m.channelId === id);
    return w;
}
const can = (...rights) => ({ has: (r) => [r].flat().every((x) => rights.includes(x)) });
/** Somebody presses a button, picks from a menu or uses a command. */
function press(w, customId, { from = 'ana', channel = LOUNGE, theirs = can('SendMessages'), ours = can('SendMessages', 'EmbedLinks'), message = null, values, whispered = true, options = {} } = {}) {
    const said = [], i = {
        id: `i${++seq}`, customId, values, user: { id: from, username: `u${from}` }, member: { isCommunicationDisabled: () => false }, memberPermissions: theirs, appPermissions: ours,
        channel: typeof channel === 'string' ? w.channels[channel] : channel, channelId: channel?.id || channel || 'unseen', deferred: false, replied: false, said,
        message: customId ? { id: `w${seq}`, flags: { has: () => whispered }, components: (message?.components || []).map((c) => ({ toJSON: () => copy(c) })), ...(message?.id ? { id: message.id } : {}) } : undefined,
        options: { getUser: () => options.member || null, getString: () => options.board || null },
        reply: async (p) => { said.push(['reply', p]); i.replied = true; }, update: async (p) => { said.push(['update', p]); i.replied = true; },
        deferReply: async (p) => { said.push(['deferReply', p]); i.deferred = true; }, deferUpdate: async () => { said.push(['deferUpdate']); i.deferred = true; },
        editReply: async (p) => { said.push(['editReply', p]); }, followUp: async (p) => { said.push(['followUp', p]); },
    };
    return i;
}
const kinds = (i) => i.said.map(([kind]) => kind);
const last = (i) => i.said.at(-1)[1];
const isWhisper = (p) => Boolean(p.flags & M.EPHEMERAL) && p.allowedMentions.parse.length === 0;
const command = (desk, name) => desk.commands.find((c) => c.data.name === name).run;
function typed(w, channel = LOUNGE) { const said = []; return { guildId: '1', channel: w.channels[channel], said, reply: async (p) => { said.push(p); return p; } }; }
/** `!menu <words>`, and what it answered. */
async function type(w, desk, words, channel) { const m = typed(w, channel); await desk.command(m, words); return m.said.at(-1); }
const quietly = async (fn) => { const real = { ...console }, lines = []; for (const k of ['log', 'warn', 'error']) console[k] = (...a) => lines.push([k, a.join(' ')]); try { await fn(lines); } finally { Object.assign(console, real); } return lines; };

// ── The answers ─────────────────────────────────────────────────────────────

test('every button of the panel and every command answers, and only the one who asked sees it', async () => {
    const w = world(), desk = w.desk();
    for (const customId of ['mn:rank', 'mn:badges', 'mn:board', 'mn:events', 'mn:vote', 'mn:records', 'mn:menu', 'mn:rank:code', 'mn:vote:code']) {
        const i = press(w, customId);
        await desk.interaction(i);
        assert.ok(i.said[0][0] === 'deferReply' ? i.said[0][1].flags === M.EPHEMERAL && kinds(i)[1] === 'editReply' : isWhisper(i.said[0][1]), customId);
        assert.ok(wordsOf(last(i)) && !wordsOf(last(i)).includes('does not work any more'), customId);
    }
    for (const { data, run } of desk.commands) { const i = press(w); await run(i); assert.ok(i.said[0][1].flags & M.EPHEMERAL, data.name); }
    assert.strictEqual(w.posts.length, 0);
});
test('rank and badges defer first, bring a picture along, and keep the sign for components', async () => {
    const w = world(), desk = w.desk(), i = press(w);
    await command(desk, 'rank')(i);
    assert.deepStrictEqual([kinds(i), last(i).files, last(i).flags], [['deferReply', 'editReply'], ['card.png'], undefined]);
    w.answers.rank = async () => ({ flags: M.COMPONENTS_V2, components: [{ type: 17, components: [] }], files: ['card.png'] });
    const v2 = press(w);
    await command(desk, 'rank')(v2);
    assert.deepStrictEqual([last(v2).flags, last(v2).components.at(-1).components[0].custom_id], [M.COMPONENTS_V2, 'mn:show:rank:ana']);
});
test('/rank and /badges of somebody else, /leaderboard with a choice', async () => {
    const w = world(), desk = w.desk();
    const rank = press(w, null, { options: { member: { id: 'gone', bot: true } } });
    w.client.users.fetch = async (id) => ({ id });
    await command(desk, 'rank')(rank);
    assert.match(wordsOf(last(rank)), /rank of gone in c-lounge/);
    assert.ok(idsOf(last(rank)).includes('mn:show:rank:gone'));
    const board = press(w, null, { options: { board: 'cross-server' } });
    await command(desk, 'leaderboard')(board);
    assert.match(wordsOf(last(board)), /nobody on this one/);
    assert.deepStrictEqual(idsOf(last(board)), ['mn:to:community', 'mn:show:board:cross-server']);
});
test('in a channel the bot has not seen, the answer comes, without the button', async () => {
    const w = world(), i = press(w, 'mn:rank', { channel: null });
    await w.desk().interaction(i);
    assert.match(wordsOf(last(i)), /rank of ana in unseen/);
    assert.deepStrictEqual(idsOf(last(i)), []);
});
test('the other leaderboard comes in the same answer, and nothing of the first one stays', async () => {
    const w = world(), i = press(w, 'mn:to:cross-server');
    await w.desk().interaction(i);
    assert.deepStrictEqual([kinds(i), last(i).content, last(i).embeds], [['update'], 'nobody on this one yet', []]);
    const back = press(w, 'mn:to:community');
    await w.desk().interaction(back);
    assert.deepStrictEqual([last(back).content, last(back).embeds.length], ['', 1]);
});
test('"Notifications" opens what bot.js gave for it, and an old button without it says so', async () => {
    const opened = [], w = world({ notify: { open: async (i) => opened.push(i.user.id) } });
    await w.desk().interaction(press(w, 'mn:notify:code'));
    assert.deepStrictEqual(opened, ['ana']);
    const without = world(), i = press(without, 'mn:notify:code');
    await without.desk().interaction(i);
    assert.match(last(i).content, /does not work any more/);
});
test('a button nobody knows, or a made-up one, gets a friendly answer', async () => {
    const w = world(), desk = w.desk();
    for (const customId of ['mn:nothing', 'mn:', 'mn:constructor', 'mn:to:elsewhere', 'mn:show:vote:1', 'mn:show:constructor:1']) { const i = press(w, customId); await desk.interaction(i); assert.match(last(i).content, /does not work any more/, customId); assert.ok(isWhisper(last(i))); }
    const pick = press(w, 'mn:help', { values: ['constructor'] });
    await desk.interaction(pick);
    assert.match(last(pick).content, /does not work any more/);
    assert.strictEqual(w.posts.length, 0);
});
test('something breaks: whoever pressed hears so, and the log has a line', async () => {
    const w = world(), desk = w.desk();
    w.answers.rank = async () => { throw new Error('no picture'); };
    w.answers.records = () => { throw new Error('no records'); };
    const lines = await quietly(async () => { for (const customId of ['mn:rank', 'mn:records']) { const i = press(w, customId); await desk.interaction(i); assert.strictEqual(last(i).content, FAILED); assert.ok(isWhisper(last(i))); } });
    assert.deepStrictEqual(lines.map(([k]) => k), ['error', 'error']);
});

// ── The sections of !help ───────────────────────────────────────────────────

test('a section comes as a whisper, the next one takes its place, and the message in the channel stays as it is', async () => {
    const w = world(), desk = w.desk(), first = press(w, 'mn:help', { values: ['members'], whispered: false }), next = press(w, 'mn:help', { values: ['officials'] });
    await desk.interaction(first); await desk.interaction(next);
    assert.deepStrictEqual([kinds(first), kinds(next)], [['reply'], ['update']]);
    assert.ok(isWhisper(last(first)));
    assert.match(wordsOf(last(next)), /`!ban @user/);
});
test('"Owner" opens for the owner, with the secret line, and for nobody else', async () => {
    const w = world(), desk = w.desk();
    for (const whispered of [false, true]) {
        const i = press(w, 'mn:help', { values: ['owner'], whispered }), owner = press(w, 'mn:help', { values: ['owner'], whispered, from: 'owner' });
        await desk.interaction(i); await desk.interaction(owner);
        assert.match(last(i).content, /only opens for the owner/);
        assert.ok(!/secret|forget/.test(JSON.stringify(i.said)));
        assert.match(wordsOf(last(owner)), /the secret line/);
    }
    const other = press(w, 'mn:help', { values: ['members'], from: 'owner' });
    await desk.interaction(other);
    assert.ok(!JSON.stringify(other.said).includes('secret'), 'not in another section');
});

// ── Show everyone ───────────────────────────────────────────────────────────

/** The answer to a press of `customId`, as the message it is on. */
async function answered(w, desk, customId, options) { const i = press(w, customId, options); await desk.interaction(i); return { id: `w-${++seq}`, components: last(i).components || [] }; }
const showOn = (message) => idsOf(message).find((id) => id.startsWith('mn:show:'));

test('show everyone: once, in this channel, with who shows it and the picture, and the button is gone', async () => {
    const w = world(), desk = w.desk();
    for (const [customId, words] of [['mn:rank', 'rank of ana in c-lounge'], ['mn:badges', 'badges of ana in c-lounge'], ['mn:board', 'top 10']]) {
        w.posts.length = 0;
        const message = await answered(w, desk, customId), i = press(w, showOn(message), { message });
        const sent = []; const { send } = w.channels[LOUNGE]; w.channels[LOUNGE].send = async (p) => { sent.push(p); return send(p); };
        await desk.interaction(i);
        w.channels[LOUNGE].send = send;
        assert.deepStrictEqual(kinds(i), ['deferUpdate', 'editReply']);
        assert.ok(!showOn(last(i)));
        const [post] = w.inChannel();
        assert.deepStrictEqual([w.inChannel().length, post.content, post.embeds[0].description], [1, M.text.sharedBy('ana'), words]);
        assert.ok(!post.components?.length, 'no button on what everybody sees');
        assert.deepStrictEqual([sent[0].allowedMentions, sent[0].enforceNonce, sent[0].nonce.length <= 25, sent[0].files], [{ parse: [] }, true, true, customId === 'mn:rank' ? ['card.png'] : undefined]);
        await desk.interaction(press(w, showOn(message), { message }));
        assert.strictEqual(w.inChannel().length, 1, 'a second press posts nothing');
    }
});
test('show everyone: twice at the same moment is one post', async () => {
    const w = world(), desk = w.desk(), message = await answered(w, desk, 'mn:rank');
    await Promise.all([1, 2, 3].map(() => desk.interaction(press(w, showOn(message), { message }))));
    assert.strictEqual(w.inChannel().length, 1);
});
test('whose rank was shown to everybody is only in memory, and `!forget` finds it there and takes it out', async () => {
    const w = world(), desk = w.desk();
    for (const customId of ['mn:rank', 'mn:board']) { const message = await answered(w, desk, customId); await desk.interaction(press(w, showOn(message), { message })); }
    const who = /^mn:show:rank:(.+)$/.exec(showOn(await answered(w, desk, 'mn:rank')))[1];
    assert.deepStrictEqual([desk.shown.has(who), desk.shown.has('1')], [true, false]);
    desk.shown.delete(who);
    assert.deepStrictEqual([desk.shown.has(who), desk.shown.has('community')], [false, true], 'and nothing else');
});
test('show everyone on the leaderboard: the button to the other one stays, and that one can be shown as well', async () => {
    const w = world(), desk = w.desk(), message = await answered(w, desk, 'mn:board'), i = press(w, showOn(message), { message });
    await desk.interaction(i);
    assert.deepStrictEqual(idsOf(last(i)), ['mn:to:cross-server']);
    const to = press(w, 'mn:to:cross-server', { message: { ...message, components: last(i).components } });
    await desk.interaction(to);
    assert.ok(idsOf(last(to)).includes('mn:show:board:cross-server'));
    const back = press(w, 'mn:to:community', { message });
    await desk.interaction(back);
    assert.deepStrictEqual(idsOf(last(back)), ['mn:to:cross-server'], 'what everybody has seen is not offered again');
});
test('show everyone: not where the bot is silent, not without the right to write, not muted, not in a locked thread, not where the bot may not write', async () => {
    const w = world(), desk = w.desk(), thread = (more) => ({ ...w.channels[LOUNGE], isThread: () => true, ...more }), message = await answered(w, desk, 'mn:rank');
    const no = [{ channel: TRAP }, { theirs: can('ViewChannel') }, { theirs: null }, { ours: can('EmbedLinks') }, { ours: can('SendMessages') }, { channel: thread() }, { channel: thread({ locked: true }), theirs: can('SendMessagesInThreads'), ours: can('SendMessagesInThreads', 'EmbedLinks') }];
    for (const options of no) {
        assert.ok(!showOn(await answered(w, desk, 'mn:rank', options)), 'no button');
        const i = press(w, 'mn:show:rank:ana', { ...options, message });         // an old one, or one made up
        await desk.interaction(i);
        assert.strictEqual(last(i).content, M.text.notHere());
    }
    const muted = press(w, 'mn:rank'); muted.member.isCommunicationDisabled = () => true;
    await desk.interaction(muted);
    assert.ok(!showOn(last(muted)));
    assert.ok(showOn(await answered(w, desk, 'mn:rank', { channel: thread(), theirs: can('SendMessagesInThreads'), ours: can('SendMessagesInThreads', 'EmbedLinks') })), 'and in a thread where they may');
    assert.strictEqual(w.posts.length, 0);
});
test('show everyone, and Discord says no: the button is back, they hear why, and it can be tried again', async () => {
    const w = world(), desk = w.desk(), message = await answered(w, desk, 'mn:rank'), i = press(w, showOn(message), { message });
    w.fail.send.push(() => { throw refused(); });
    await quietly(() => desk.interaction(i));
    assert.deepStrictEqual([kinds(i), last(i).content, w.posts.length], [['deferUpdate', 'editReply', 'editReply', 'followUp'], M.text.refused(), 0]);
    assert.ok(showOn(i.said[2][1]));
    await desk.interaction(press(w, showOn(message), { message }));
    assert.strictEqual(w.posts.length, 1);
});
test('show everyone, and the answer is lost: asked again with the same number, so there is one post', async () => {
    for (const arrives of [true, false]) {
        const w = world(), desk = w.desk(), message = await answered(w, desk, 'mn:rank');
        w.fail.send.push((put) => { if (arrives) put(); throw lost(); });
        const i = press(w, showOn(message), { message });
        await desk.interaction(i);
        assert.deepStrictEqual([w.posts.length, kinds(i)], [1, ['deferUpdate', 'editReply']], `arrives: ${arrives}`);
    }
});
test('show everyone, and it is lost twice: the button stays away, and the text says only what is known', async () => {
    const w = world(), desk = w.desk(), message = await answered(w, desk, 'mn:rank'), i = press(w, showOn(message), { message });
    w.fail.send.push((put) => { put(); throw lost(); }, () => { throw lost(); });
    await quietly(() => desk.interaction(i));
    assert.strictEqual(last(i).content, M.text.notSure());
    await desk.interaction(press(w, showOn(message), { message }));
    assert.strictEqual(w.posts.length, 1);
});
test('show everyone, and the answer cannot be made: nothing is posted, and the button is back', async () => {
    const w = world(), desk = w.desk(), message = await answered(w, desk, 'mn:rank'), i = press(w, showOn(message), { message });
    w.answers.rank = async () => { throw new Error('no picture'); };
    await quietly(() => desk.interaction(i));
    assert.deepStrictEqual([last(i).content, w.posts.length, Boolean(showOn(i.said.at(-2)[1]))], [FAILED, 0, true]);
});

// ── Standing posts ──────────────────────────────────────────────────────────

test('who may type what: the panel is for everybody, post and remove are for officials', () => {
    const { needs } = world().desk();
    assert.deepStrictEqual(['', 'what', 'post', ' POST now', 'Remove', 'constructor'].map(needs), [null, null, 'admin', 'admin', 'admin', null]);
});
test('!menu: the panel, open for everybody, and nothing is saved', async () => {
    const w = world(), reply = await type(w, w.desk(), '');
    assert.ok(!(reply.flags & M.EPHEMERAL) && idsOf(reply).includes('mn:rank'));
    assert.strictEqual(w.saved, null);
});
test('!menu post: saved before it is sent, then with its place; a second time there is still one', async () => {
    const w = world(), desk = w.desk(), { send } = w.channels[LOUNGE];
    let before; w.channels[LOUNGE].send = async (p) => { before = copy(w.saved); return send(p); };
    const reply = await type(w, desk, 'post');
    const [post] = w.inChannel(), [entry] = w.saved.posts;
    assert.deepStrictEqual([before.posts.length, before.posts[0].messageId, entry.messageId], [1, null, post.id]);
    assert.ok(M.codeOf(post) === entry.id && post.nonce.length <= 25 && post.enforceNonce);
    assert.ok(reply.content.includes(`https://discord.com/channels/1/${LOUNGE}/${post.id}`));
    assert.match((await type(w, desk, 'post')).content, /in this channel already/);
    assert.strictEqual(w.inChannel().length, 1);
    await type(w, desk, 'post', 'other');
    assert.deepStrictEqual([w.inChannel('other').length, w.saved.posts.length], [1, 2], 'another channel can have one as well');
});
test('!menu post twice at the same moment: one post', async () => {
    const w = world(), desk = w.desk();
    const { send } = w.channels[LOUNGE];
    w.channels[LOUNGE].send = async (p) => { await new Promise((r) => { setTimeout(r, 20); }); return send(p); };
    const [, second] = await Promise.all([type(w, desk, 'post'), type(w, desk, 'post')]);
    assert.match(second.content, /in this channel already/, 'the second one waits, and knows');
    assert.strictEqual(w.inChannel().length, 1);
});
test('!menu post after somebody deleted it by hand: there is a new one', async () => {
    const w = world(), desk = w.desk();
    await type(w, desk, 'post'); w.posts.length = 0; w.now += MIN;
    assert.match((await type(w, desk, 'post')).content, /The buttons are up/);
    assert.deepStrictEqual([w.inChannel().length, w.saved.posts.length], [1, 1]);
});
test('Discord says no: nothing is saved, and the answer says so', async () => {
    const w = world(), desk = w.desk();
    w.fail.send.push(() => { throw refused(); });
    assert.match((await type(w, desk, 'post')).content, /Nothing was posted: Missing Permissions/);
    assert.deepStrictEqual(w.saved.posts, []);
});
test('it cannot be saved: nothing is posted', async () => {
    const w = world({ saves: () => false }), lines = await quietly(async () => assert.match((await type(w, w.desk(), 'post')).content, /did not work/));
    assert.deepStrictEqual([w.posts.length, lines.length], [0, 1]);
});
test('THE ANSWER IS LOST, and the post is there: it is found by its code', async () => {
    const w = world(), desk = w.desk();
    w.fail.send.push((put) => { put(); throw lost(); });
    await quietly(async () => assert.match((await type(w, desk, 'post')).content, /The buttons are up/));
    assert.deepStrictEqual([w.inChannel().length, w.saved.posts[0].messageId], [1, w.posts[0].id]);
});
test('the answer is lost, and the post appears later: no second one until then, and then it is found', async () => {
    const w = world(), desk = w.desk();
    let arrive; w.fail.send.push((put) => { arrive = put; throw lost(); });
    await quietly(async () => assert.match((await type(w, desk, 'post')).content, /do not know yet/));
    w.now += 20 * 1000;
    assert.match((await type(w, desk, 'post')).content, /do not know yet/);
    assert.deepStrictEqual([w.posts.length, w.saved.posts.length], [0, 1]);
    arrive();
    await w.pass(40 * 1000);
    assert.deepStrictEqual([w.posts.length, w.saved.posts[0].messageId], [1, w.posts[0].id]);
});
/** The answer to `!menu post` was lost. Returns the function that makes the post appear. */
async function lostPost(w, desk) { let arrive; w.fail.send.push((put) => { arrive = put; throw lost(); }); await quietly(() => type(w, desk, 'post')); return arrive; }
/** The bot looks again as often as it wants to, until this much time is over. */
async function until(w, ms) { const end = w.now + ms; while (w.now < end) { const due = Math.min(end - w.now, ...w.later.map((x) => x.ms)); w.now += due; const now = w.later.filter((x) => x.ms <= due); w.later = w.later.filter((x) => x.ms > due).map((x) => ({ ...x, ms: x.ms - due })); for (const { fn } of now) await fn(); } }

test('the answer is lost, and the post appears after 90 seconds or 9 minutes: it is found, there is one, and it can be taken away', async () => {
    for (const late of [90 * 1000, 9 * MIN]) for (const restart of [false, true]) {
        const w = world(); let desk = w.desk();
        const arrive = await lostPost(w, desk);
        await until(w, late);
        assert.strictEqual(w.saved.posts.length, 1, 'still looking');
        assert.match((await type(w, desk, 'post')).content, /do not know yet/);
        arrive();
        if (restart) { w.later.length = 0; desk = w.desk(); await desk.start(); } else await until(w, 5 * MIN);
        assert.strictEqual(w.saved.posts[0].messageId, w.posts[0].id, `after ${late} ms, restart: ${restart}`);
        assert.match((await type(w, desk, 'post')).content, /in this channel already/);
        assert.strictEqual(w.posts.length, 1);
        assert.match((await type(w, desk, 'remove')).content, /are gone from this channel/);
        assert.deepStrictEqual([w.posts, w.saved.posts], [[], []]);
    }
});
test('the answer is lost, and it never appears: the bot looks for 10 minutes, not all the time, and then it can be posted again', async () => {
    const w = world(), desk = w.desk();
    await lostPost(w, desk);
    await type(w, desk, 'post'); await type(w, desk, 'post');
    assert.strictEqual(w.later.length, 1, 'typing it again starts no second round of looking');
    w.calls.length = 0;
    await until(w, 10 * MIN - 1);
    assert.strictEqual(w.saved.posts.length, 1);
    await until(w, 6000);
    assert.deepStrictEqual([w.saved.posts, w.later], [[], []]);
    assert.ok(w.calls.length < 15, `${w.calls.length} looks`);
    assert.match((await type(w, desk, 'post')).content, /The buttons are up/);
    assert.strictEqual(w.posts.length, 1);
});
test('looking for it: also when our clock is ahead, and the 10 minutes start when the error came', async () => {
    const w = world({ clock: -50 * 1000 }), desk = w.desk();
    w.fail.send.push((put) => { put(); throw lost(); });
    await quietly(async () => assert.match((await type(w, desk, 'post')).content, /The buttons are up/, 'our clock is 50 seconds ahead'));
    const slow = world(), other = slow.desk();
    slow.fail.send.push(() => { slow.now += 45 * 1000; throw lost(); });
    await quietly(() => type(slow, other, 'post'));
    await until(slow, 10 * MIN - 1);
    assert.strictEqual(slow.saved.posts.length, 1, 'the error took 45 seconds, and from then on 10 minutes are not over');
});
test('the text while nobody knows says how long the bot keeps looking', () => assert.match(M.text.postNotSure(), /which can take 10 minutes/));
test('A POST THAT COMES AFTER THE BOT STOPPED LOOKING is in no file: `!menu post` takes it over, `!menu remove` takes it away', async () => {
    for (const restart of [false, true]) for (const word of ['post', 'remove']) {
        const w = world(); let desk = w.desk();
        const arrive = await lostPost(w, desk);
        await until(w, 11 * MIN);
        assert.deepStrictEqual(w.saved.posts, []);
        arrive();
        if (restart) desk = w.desk();
        const { content } = await type(w, desk, word);
        if (word === 'post') {
            assert.ok(/in this channel already/.test(content) && content.includes(w.posts[0].id), content);
            assert.deepStrictEqual(w.saved.posts.map((p) => [p.id, p.guildId, p.channelId, p.messageId]), [[M.codeOf(w.posts[0]), '1', LOUNGE, w.posts[0].id]]);
            assert.strictEqual(w.posts.length, 1);
            nodes(w.posts[0].components).find((c) => c.type === 10).content = 'old words';
            await quietly(() => w.desk().start());
            assert.match(wordsOf(w.posts[0]), /What do you want to do/, 'and a start looks after it again');
        } else {
            assert.match(content, /are gone from this channel/);
            assert.deepStrictEqual([w.posts, w.saved.posts], [[], []]);
        }
    }
});
test('it is found among 90 newer messages', async () => {
    const w = world(), desk = w.desk(), arrive = await lostPost(w, desk);
    await until(w, 11 * MIN); arrive();
    const [{ id }] = w.posts;
    for (let k = 0; k < 90; k++) await w.channels[LOUNGE].send({ content: 'hello', nonce: `chat-${k}` });
    assert.ok((await type(w, desk, 'post')).content.includes(id));
    assert.strictEqual(w.posts.filter(M.codeOf).length, 1);
});
/** Two posts with buttons in one channel: the first one came after the bot had stopped looking, and the second one was posted by then. */
async function twoPosts() {
    const w = world(), desk = w.desk(), arrive = await lostPost(w, desk);
    await until(w, 11 * MIN);
    await type(w, desk, 'post'); w.now += MIN; arrive();
    assert.strictEqual(w.posts.length, 2);
    return { w, desk, newest: w.posts[1].id };
}
const linksIn = (content) => content.match(/https:\/\/\S+/g).map((url) => url.split('/').at(-1));

test('it comes after a new one was posted: `!menu remove` takes both away', async () => {
    const { w, desk } = await twoPosts();
    assert.match((await type(w, desk, 'remove')).content, /are gone from this channel/);
    assert.deepStrictEqual([w.posts, w.saved.posts], [[], []]);
});
test('it comes after a new one was posted: `!menu post` keeps the newest, and the link is to that one', async () => {
    const { w, desk, newest } = await twoPosts(), { content } = await type(w, desk, 'post');
    assert.match(content, /in this channel already/);
    assert.deepStrictEqual([linksIn(content), w.posts.map((m) => m.id), w.saved.posts.map((p) => p.messageId)], [[newest], [newest], [newest]]);
});
test('two posts, and the older one cannot be taken away: tried again when Discord did not answer, and both are named when it said no', async () => {
    for (const no of [false, true]) {
        const { w, desk, newest } = await twoPosts(), both = w.posts.map((m) => m.id);
        w.fail.delete.push(() => { throw no ? refused() : lost(); });
        const { content } = await type(w, desk, 'post');
        assert.match(content, /in this channel already/);
        assert.deepStrictEqual(linksIn(content).sort(), no ? both : [newest]);
        await until(w, 2 * MIN);
        assert.deepStrictEqual([w.posts.map((m) => m.id), w.saved.posts.map((p) => p.messageId).sort()], no ? [both, both] : [[newest], [newest]], `no: ${no}`);
        assert.ok(w.saved.posts.every((p) => !p.removing), 'a start takes none away');
    }
});
test('the second one is lost as well, and both appear: there is one in the end, whichever comes first', async () => {
    for (const typedBetween of [true, false]) {
        const w = world(), desk = w.desk(), first = await lostPost(w, desk);
        await until(w, 11 * MIN);
        const second = await lostPost(w, desk);
        first();
        if (typedBetween) assert.deepStrictEqual(linksIn((await type(w, desk, 'post')).content), [w.posts[0].id]);
        await until(w, MIN); second(); await until(w, 5 * MIN);
        assert.strictEqual(w.posts.length, typedBetween ? 1 : 2, 'after "in this channel already" with one link, the other one goes by itself when it appears');
        const { content } = await type(w, desk, 'post');
        assert.deepStrictEqual([w.posts.length, w.saved.posts.length, linksIn(content)], [1, 1, [w.posts[0].id]], `typed in between: ${typedBetween}`);
    }
});
test('only posts of the bot with a code are taken over: not an open `!menu`, and not what somebody else posted', async () => {
    const w = world(), desk = w.desk();
    await w.channels[LOUNGE].send({ ...M.panel({ aiUrl: AI }), nonce: 'x' });
    await w.channels[LOUNGE].send({ ...M.panel({ mark: 'theirs', aiUrl: AI }), nonce: 'y' });
    w.posts[1].author = { id: 'another bot' };
    assert.match((await type(w, desk, 'remove')).content, /no buttons of mine/);
    assert.match((await type(w, desk, 'post')).content, /The buttons are up/);
    assert.deepStrictEqual([w.posts.length, w.saved.posts.length], [3, 1]);
});
test('the channel cannot be read: nothing is posted, because there could be one. What is in the file can still be taken away', async () => {
    const w = world(), desk = w.desk();
    w.fail.list.push(() => { throw lost(); });
    await quietly(async () => assert.match((await type(w, desk, 'post')).content, /did not work/));
    assert.deepStrictEqual([w.posts, w.saved], [[], null]);
    await type(w, desk, 'post');
    w.fail.list.push(() => { throw refused(50001); });
    assert.match((await type(w, desk, 'remove')).content, /are gone from this channel/);
    assert.deepStrictEqual(w.posts, []);
    w.fail.list.push(() => { throw lost(); });
    await quietly(async () => assert.match((await type(w, desk, 'remove')).content, /did not work/, 'not "there are none": nobody knows'));
});
test('!menu remove while nobody knows if it is up: it goes as soon as it appears, and `!menu post` meanwhile keeps it', async () => {
    for (const again of [false, true]) {
        const w = world(), desk = w.desk(), arrive = await lostPost(w, desk);
        assert.match((await type(w, desk, 'remove')).content, /keep trying/);
        if (again) assert.match((await type(w, desk, 'post')).content, /do not know yet/);
        await until(w, 90 * 1000); arrive(); await until(w, 5 * MIN);
        assert.deepStrictEqual([w.posts.length, w.saved.posts.length], again ? [1, 1] : [0, 0]);
    }
});
test('THE BOT STOPS between saving and sending, or before it saves the place: the next start knows what happened', async () => {
    const w = world(), entry = { id: 'abc', guildId: '1', channelId: LOUNGE, messageId: null, at: T0 };
    w.now += 11 * MIN;
    await w.desk({ posts: [entry] }).start();
    assert.deepStrictEqual(w.saved.posts, [], 'it was never sent');
    await w.channels[LOUNGE].send({ ...M.panel({ mark: 'abc', aiUrl: AI }), nonce: 'x' });
    await w.desk({ posts: [entry] }).start();
    assert.deepStrictEqual([w.saved.posts[0].messageId, w.posts.length], [w.posts[0].id, 1]);
});
test('a `!menu` that is open for everybody is not taken for a lost standing post', async () => {
    const w = world();
    await w.channels[LOUNGE].send({ ...M.panel({ aiUrl: AI }), nonce: 'x' });
    w.now += 11 * MIN;
    await w.desk({ posts: [{ id: 'abc', guildId: '1', channelId: LOUNGE, messageId: null, at: T0 }] }).start();
    assert.deepStrictEqual(w.saved.posts, []);
});
/** A world with a standing post. */
async function standing(options) { const w = world(options); await type(w, w.desk(), 'post'); w.calls.length = 0; return w; }

test('a start: the same words and buttons are left alone, others are edited, in the same post', async () => {
    const w = await standing(), { id } = w.posts[0];
    await w.desk().start();
    assert.deepStrictEqual(w.calls, ['get'], 'nothing to do, and no edit');
    nodes(w.posts[0].components).find((c) => c.type === 10).content = 'the words of an older version';
    const lines = await quietly(() => w.desk().start());
    assert.strictEqual(M.look(w.posts[0].components), M.look(M.panel({ mark: w.saved.posts[0].id, aiUrl: AI }).components));
    assert.deepStrictEqual([w.posts.length, w.posts[0].id, lines.length], [1, id, 1]);
});
test('a start with "Notifications" for the first time: the post gets that button', async () => {
    const w = await standing();
    const next = world({ notify: { open: async () => {} } });
    next.posts = w.posts; next.saved = w.saved;
    const desk = next.desk(); next.client.rest.get = async () => w.posts[0]; next.channels[LOUNGE].messages.edit = async (id, p) => Object.assign(w.posts[0], copy(p));
    await quietly(() => desk.start());
    assert.ok(idsOf(w.posts[0]).some((x) => x.startsWith('mn:notify:')));
});
test('a start after somebody deleted the post, or its channel: it is dropped, and nothing new is posted', async () => {
    const w = await standing(); w.posts.length = 0;
    await w.desk().start();
    assert.deepStrictEqual([w.saved.posts, w.posts], [[], []]);
    const other = await standing(); delete other.channels[LOUNGE];
    await other.desk().start();
    assert.deepStrictEqual(other.saved.posts, []);
});
test('a start while Discord does not answer: it is not dropped, and the bot looks again later', async () => {
    const w = await standing(); w.fail.get.push(() => { throw lost(); });
    nodes(w.posts[0].components).find((c) => c.type === 10).content = 'old words';
    const lines = await quietly(async () => { await w.desk().start(); assert.strictEqual(w.saved.posts.length, 1); await w.pass(10 * MIN); });
    assert.match(wordsOf(w.posts[0]), /What do you want to do/);
    assert.deepStrictEqual(lines.map(([k]) => k), ['warn', 'log']);
});
test('a start and Discord never answers: a few times, then a line for the officials, and it is still not dropped', async () => {
    const w = await standing(); w.fail.get.push(...Array.from({ length: 50 }, () => () => { throw lost(); }));
    const lines = await quietly(async () => { await w.desk().start(); for (let k = 0; k < 20; k++) await w.pass(10 * MIN); });
    assert.deepStrictEqual([lines.filter(([k]) => k === 'error').length, w.later.length, w.saved.posts.length], [1, 0, 1]);
    assert.ok(lines.length < 10);
});
test('a channel the bot cannot read any more: one line at the start, and the next post is still looked after', async () => {
    const w = await standing(); await type(w, w.desk(), 'post', 'other');
    nodes(w.inChannel('other')[0].components).find((c) => c.type === 10).content = 'old words';
    w.fail.get.push(() => { throw refused(50001); });
    const lines = await quietly(() => w.desk().start());
    assert.deepStrictEqual(lines.map(([k]) => k), ['error', 'log']);
    assert.match(wordsOf(w.inChannel('other')[0]), /What do you want to do/);
});
test('!menu remove: the post is gone, and without one the answer says where the others are', async () => {
    const w = await standing(), desk = w.desk();
    assert.match((await type(w, desk, 'remove', 'other')).content, new RegExp(`no buttons of mine[^]*${LOUNGE}`));
    assert.match((await type(w, desk, 'remove')).content, /are gone from this channel/);
    assert.deepStrictEqual([w.posts, w.saved.posts], [[], []]);
    assert.doesNotMatch((await type(w, desk, 'remove')).content, /are here/);
});
test('!menu remove when it was deleted by hand already: that is fine too', async () => {
    const w = await standing(); w.posts.length = 0;
    assert.match((await type(w, w.desk(), 'remove')).content, /are gone from this channel/);
    assert.deepStrictEqual(w.saved.posts, []);
});
test('!menu remove, and Discord does not answer: it is tried again, also after a restart', async () => {
    for (const restart of [false, true]) {
        const w = await standing(), desk = w.desk(); w.fail.delete.push(() => { throw lost(); });
        assert.match((await type(w, desk, 'remove')).content, /keep trying/);
        assert.deepStrictEqual([w.posts.length, w.saved.posts[0].removing], [1, true]);
        await (restart ? w.desk().start() : w.pass(60 * 1000));
        assert.deepStrictEqual([w.posts, w.saved.posts], [[], []], `restart: ${restart}`);
    }
});
test('!menu remove, and Discord says no: the buttons stay, and a start does not take them away', async () => {
    const w = await standing(); w.fail.delete.push(() => { throw refused(); });
    assert.match((await type(w, w.desk(), 'remove')).content, /could not take them away: Missing Permissions/);
    await w.desk().start();
    assert.strictEqual(w.posts.length, 1);
});
test('a damaged file: what can be read is kept, and nothing breaks', async () => {
    const good = { id: 'a', guildId: '1', channelId: LOUNGE, messageId: 'm', at: 1 };
    for (const [bad, kept] of [[null, 0], [{}, 0], [{ posts: 'x' }, 0], [{ posts: [null, {}, { id: 'b' }, good] }, 1]]) assert.strictEqual(M.readState(bad).posts.length, kept);
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.stack.split('\n').slice(0, 12).join('\n    ')}`); }
    }
    console.log(failed ? `\n${failed} failed` : `\nAll ${tests.length} passed`);
    process.exitCode = failed ? 1 : 0;
})();
