'use strict';

// The trap channel: rules, texts and the Discord half, against a made-up Discord with a
// clock of its own, so a week passes in no time. Run:
//   node xyian-bot-project/test/trap-channel.test.js
//
// How it is wired into the real bot is in trap-channel.bot.test.js.
const assert = require('assert');
const T = require('../lib/trap-channel');
const { createTrapChannel } = require('../lib/trap-channel-desk');

const MINUTE = 60 * 1000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const SERVER = '10', ELDER = '900', TRAP = '1001', OFFICE = '1002', DEBUG = '1003', CHAT = '1004', VOICE = '1005', THREAD = '1006', QUIET = '1007', HIDDEN = '1008', TRAP_THREAD = '1009';
const PLACES = [TRAP, OFFICE, DEBUG, CHAT, VOICE, THREAD, QUIET, HIDDEN, TRAP_THREAD];
const FOREVER = new Promise(() => {});

const real = {}; for (const k of ['log', 'warn', 'error']) real[k] = console[k];
const logged = [];

const no = (code, message = 'Missing Permissions', status = 403) => Object.assign(new Error(message), { code, status });
const lost = () => new Error('other side closed');

/** A made-up Discord. It outlives the bot: `start()` is a new start of the bot with what was saved. */
async function world() {
    const w = {
        now: Date.parse('2026-12-23T12:00:00Z'), seq: 0, timers: [], calls: [], saved: null, saves: true, log: [], out: new Set(), office: ['300', '301', '302'], admins: ['300', '301'],
        members: new Map(), bans: new Set(), messages: new Map(PLACES.map((id) => [id, []])), closedChats: new Set(),
        /** Who was forgotten, and when. */
        forgotten: new Map(),
        /** What happens before Discord does something, and before its answer arrives. A test refuses, delays or loses things here. */
        before: () => {}, after: () => {},
        pins: [{ message: { author: { id: ELDER }, content: T.notice().content } }],
    };
    w.saved = JSON.stringify({ cases: [], armed: { channelId: TRAP, at: w.now - 30 * DAY } });      // on for a month already
    w.id = (at = w.now) => String((BigInt(at - 1420070400000) << 22n) + BigInt(++w.seq));
    w.join = (...ids) => { for (const id of ids) w.members.set(id, { until: 0, joined: w.now - 3 * DAY }); };
    w.join('300', '301', '302', '400', '401', '402');

    const alive = (gen) => gen === w.gen;
    /** One request. A bot that was stopped sends nothing any more, and hears nothing. */
    async function request(gen, call, happen) {
        if (!alive(gen)) return FOREVER;
        w.calls.push(call);
        await w.before(call);
        if (!alive(gen)) return FOREVER;
        const answer = happen();
        await w.after(call);
        if (!alive(gen)) return FOREVER;
        return answer;
    }
    const at = (channelId) => { const m = w.messages.get(channelId); if (!m) throw no(10003, 'Unknown Channel', 404); return m; };
    const shown = (p) => JSON.parse(JSON.stringify({ content: p.content || '', embeds: p.embeds || [], components: p.components || [] }));
    /** Discord returns the message that is there when the same bot sends the same nonce again within minutes. */
    function send(channelId, p) {
        const there = p.enforceNonce && [...w.messages.values()].flat().find((m) => m.nonce === p.nonce && w.now - m.at < 5 * MINUTE);
        if (there) return { id: there.id, channelId: there.channel_id };
        const m = { id: w.id(), channel_id: channelId, author: { id: ELDER, bot: true }, at: w.now, nonce: p.nonce, ...shown(p) };
        at(channelId).push(m);
        return { id: m.id, channelId };
    }
    /** A message as discord.js hands it over. */
    const heard = ({ id, channel_id: channelId, author, content, webhook_id: webhookId = null, type = 0, more = {} }) => {
        const thread = { [THREAD]: CHAT, [TRAP_THREAD]: TRAP }[channelId], member = w.members.get(author.id);
        return { id, type, channelId, guildId: SERVER, channel: { isThread: () => Boolean(thread), parentId: thread || 'a category' }, author, content, webhookId, member: member ? { joinedTimestamp: member.joined } : null, attachments: new Map(), stickers: new Map(), messageSnapshots: new Map(), poll: null, ...more };
    };
    /** Resolves when the bot has looked at the trap. Before that it mutes nobody. */
    w.start = async ({ channelId = TRAP, ready = true, settled = true } = {}) => {
        w.gen = (w.gen || 0) + 1;
        const gen = w.gen, on = {};
        w.timers = [];
        const asMember = (userId) => ({ id: userId, user: { id: userId, username: `m${userId}`, tag: `m${userId}` }, joinedTimestamp: w.members.get(userId).joined, communicationDisabledUntilTimestamp: w.members.get(userId).until });
        const guild = {
            id: SERVER, name: 'our_server', systemChannelId: w.systemChannel || CHAT,
            members: {
                me: { permissions: { has: (r) => !(w.lacks || []).includes(r) } }, cache: new Map(),
                edit: (userId, { communicationDisabledUntil }) => request(gen, `PATCH member ${userId}`, () => { if (!w.members.has(userId)) throw no(10007, 'Unknown Member', 404); w.members.get(userId).until = communicationDisabledUntil ? +communicationDisabledUntil : 0; }),
                fetch: (what) => { const userId = what.user || what; return request(gen, `GET member ${userId}`, () => { if (!w.members.has(userId)) throw no(10007, 'Unknown Member', 404); return asMember(userId); }); },
            },
            bans: { fetch: ({ user }) => request(gen, `GET ban ${user}`, () => { if (!w.bans.has(user)) throw no(10026, 'Unknown Ban', 404); return {}; }) },
        };
        const chatWith = (userId) => { const channel = `5${userId}`; if (!w.messages.has(channel)) w.messages.set(channel, []); return { id: channel, send: (p) => request(gen, `POST ${channel}`, () => { if (w.closedChats.has(userId)) throw no(50007, 'Cannot send messages to this user'); return send(channel, p); }) }; };
        const client = {
            user: { id: ELDER }, on: (event, fn) => { on[event] = fn; },
            rest: {
                get: (route, { query } = {}) => {
                    const channelId = route.split('/')[2];
                    if (route.endsWith('/pins')) return request(gen, `PINS ${channelId}`, () => ({ items: w.pins, has_more: false }));
                    return request(gen, `GET ${channelId}`, () => { const after = BigInt(query.get('after')); return at(channelId).filter((m) => BigInt(m.id) > after).slice(0, 100).reverse(); });
                },
                delete: (route) => { const [, , channelId, , mid] = route.split('/'); return request(gen, `DELETE ${channelId}`, () => { if (w.undeletable?.includes(mid)) throw no(50021, 'Cannot execute action on a system message'); const all = at(channelId), i = all.findIndex((m) => m.id === mid); if (i < 0) throw no(10008, 'Unknown Message', 404); all.splice(i, 1); }); },
                post: (route, { body }) => { const channelId = route.split('/')[2]; assert.ok(body.messages.length >= 2 && body.messages.length <= 100); return request(gen, `BULK ${channelId}`, () => { if (new Set(body.messages).size < body.messages.length || body.messages.some((id) => w.undeletable?.includes(id))) throw no(50035, 'Invalid Form Body', 400); w.messages.set(channelId, at(channelId).filter((m) => !body.messages.includes(m.id))); }); },
            },
            users: { cache: new Map(), fetch: (userId) => request(gen, `GET user ${userId}`, () => ({ id: userId, username: `m${userId}` })), createDM: (userId) => request(gen, `OPEN ${userId}`, () => chatWith(userId)) },
            channels: {
                cache: new Map(PLACES.map((channel) => [channel, { id: channel, guildId: SERVER, parentId: { [THREAD]: CHAT, [TRAP_THREAD]: TRAP }[channel] || 'a category', isTextBased: () => true, get lastMessageId() { return w.last?.[channel] || w.messages.get(channel)?.at(-1)?.id || null; } }])),
                fetch: async (channelId) => ({ id: channelId, name: 'do-not-post-here', send: (p) => request(gen, `POST ${channelId}`, () => send(channelId, p)), messages: {
                    fetch: ({ message, limit, before }) => (limit ? request(gen, `READ ${channelId}`, () => new Map(at(channelId).filter((m) => !before || BigInt(m.id) < BigInt(before)).slice(-limit).reverse().map((m) => [m.id, heard(m)]))) : request(gen, `GET ${channelId}/${message}`, () => { const m = at(channelId).find((x) => x.id === message); if (!m) throw no(10008, 'Unknown Message', 404); return { embeds: m.embeds.map((e) => ({ toJSON: () => ({ type: 'rich', ...JSON.parse(JSON.stringify(e)) }) })) }; })),
                    edit: (mid, p) => request(gen, `EDIT ${channelId} ${mid}`, () => { const m = at(channelId).find((x) => x.id === mid); if (!m) throw no(10008, 'Unknown Message', 404); assert.strictEqual(typeof p.content, 'string'); Object.assign(m, shown(p)); }),
                } }),
            },
        };
        const log = async (text) => { if (alive(gen)) w.log.push(text); };
        const canBan = (userId) => w.admins.includes(userId);
        /** As `!untimeout` does it, and the button. */
        const unmute = ({ target, by }) => w.desk.doneBy(by.id, (async () => { await guild.members.edit(target.id, {}); w.desk.lifted(target.id, by.id); await log(`Timeout lifted ${target.id} by ${by.id}`); })());
        w.untimeout = (userId, by) => unmute({ target: { id: userId }, by: { id: by } });
        w.client = client;
        w.desk = createTrapChannel({
            client, channelId, state: w.saved && JSON.parse(w.saved), save: (s) => { if (!alive(gen) || !w.saves) return false; w.saved = JSON.stringify(s); return true; },
            guild: () => guild, log, officialIds: () => [OFFICE, DEBUG],
            ask: async (p) => { for (const where of [OFFICE, DEBUG]) { const sent = await client.channels.fetch(where).then((c) => c.send(p)).catch(() => null); if (sent) return sent; } return null; },
            isProtected: (userId) => w.office.includes(userId),
            may: (member, action) => (action === 'ban' ? canBan(member.id) : w.office.includes(member.id)),
            guard: (i, action, target) => (w.above?.includes(target.id) ? '❌ above you' : null),
            ban: async ({ target, by, reason, deleteMessageSeconds }) => {
                await chatWith(target.id).send({ content: `banned: ${reason}` }).catch(() => {});
                await request(gen, `BAN ${target.id} ${deleteMessageSeconds}`, () => { w.bans.add(target.id); w.members.delete(target.id); });
                await log(`Ban ${target.id} by ${by.id}`);
            },
            unmute,
            whoMay: { ban: 'ROLES THAT BAN', untimeout: 'ROLES THAT UNMUTE' },
            wasForgotten: (userId, at) => at <= w.forgotten.get(userId),
            now: () => w.now, later: (fn, ms) => { if (alive(gen)) w.timers.push({ at: w.now + ms, fn, n: ++w.seq }); },
        });
        if (ready) on.shardReady();
        w.signIn = () => on.shardReady();
        w.desk.start();
        if (settled) { await w.pass(0); await w.pass(0); }
    };
    /** Lets time pass: everything that is due happens in its order. */
    w.pass = async (ms) => {
        const until = w.now + ms, idle = async () => { for (let k = 0; k < 40; k++) await null; await new Promise((r) => setImmediate(r)); };
        for (;;) {
            await idle(); await idle();
            const [next] = w.timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at || a.n - b.n);
            if (!next) break;
            w.timers.splice(w.timers.indexOf(next), 1);
            w.now = Math.max(w.now, next.at);
            next.fn();
        }
        w.now = until;
        await idle();
    };
    /**
     * Somebody writes. Returns whether the bot is done with it, so that nothing else may happen. `unheard`: the bot does
     * not listen, or hears of it later, with w.hear(). `ago`: how long ago it was written.
     */
    w.write = (userId, channelId, content = 'free nitro https://evil.example/x', { unheard = false, bot = false, webhookId = null, ago = 0, type = 0, ...more } = {}) => {
        const m = { id: w.id(w.now - ago), channel_id: channelId, type, author: { id: userId, bot, username: `m${userId}` }, content, at: w.now - ago, more, ...(webhookId ? { webhook_id: webhookId } : {}) };
        const all = w.messages.get(channelId);
        all.push(m);
        all.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
        w.last = { ...w.last, [channelId]: all.at(-1).id };
        return unheard ? m : w.hear(m);
    };
    w.hear = (m) => w.desk.message(heard(m));
    const ours = (channelId) => (w.messages.get(channelId) || []).filter((m) => m.author.id === ELDER);
    w.posts = () => [...ours(OFFICE), ...ours(DEBUG)];
    w.post = () => { assert.strictEqual(w.posts().length, 1, `${w.posts().length} posts`); return w.posts()[0]; };
    w.toldTo = (userId) => ours(`5${userId}`).map((m) => m.content);
    w.by = (userId) => PLACES.flatMap((channel) => w.messages.get(channel) || []).filter((m) => m.author.id === userId).length;
    w.cases = () => JSON.parse(w.saved || '{"cases":[]}').cases;
    w.count = (start) => w.calls.filter((c) => c.startsWith(start)).length;
    /** An official presses a button. `on` is the post it is under, or what the bot answered before. */
    w.press = (userId, customId, { ackFails = false, on = null } = {}) => {
        const i = { customId, user: { id: userId, tag: `m${userId}` }, member: { id: userId }, channelId: OFFICE, message: { id: on || ours(OFFICE).at(-1)?.id }, answers: [], isButton: () => true };
        const ack = async () => { if (ackFails) throw no(10062, 'Unknown interaction', 404); };
        Object.assign(i, { reply: async (p) => { assert.strictEqual(p.flags, 64, 'only for the one who pressed'); i.answers.push(p); }, deferReply: async (p) => { assert.strictEqual(p.flags, 64); await ack(); }, deferUpdate: ack, editReply: async (p) => { await ack(); i.answers.push(p); } });
        i.done = w.desk.interaction(i);
        return i;
    };
    await w.start();
    return w;
}
const field = (m, name) => m.embeds[0].fields.find((f) => f.name.includes(name))?.value || '';
const DID = 'What I did', FAILED = 'Did not work', DECIDED = 'Decided';
const ids = (m) => m.components.flatMap((r) => r.components).map((b) => b.custom_id);
const idOf = (m, action) => ids(m).find((x) => x.startsWith(`tc:${action}:`));
const answer = (i) => { assert.strictEqual(i.answers.length, 1, `${i.answers.length} answers`); return i.answers[0].content; };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ── Texts ───────────────────────────────────────────────────────────────────

const said = (content, more = {}) => T.wrote({ content, attachments: new Map(), stickers: new Map(), messageSnapshots: new Map(), ...more });
const show = (what) => T.post({ ...T.newCase('400', Date.parse('2026-12-23')), said: what }, { username: 'a_b*c', joined: 1700000000000 });

test('what they wrote is in a code block that they cannot end, so nothing in it is a link, a mention or a picture', () => {
    const p = show(said('hey @everyone <@&55> **big** ```\n[x](https://evil.example) https://evil.example/a.png ``` discord.gg/abc'));
    const { value } = p.embeds[0].fields[0];
    assert.match(value, /^```\n[^`]*\n```$/);
    assert.ok(value.includes('https://evil.example/a.png'), 'the officials can still read it');
    assert.deepStrictEqual(p.allowedMentions, { parse: [] });
    assert.ok(!p.embeds[0].image && !p.embeds[0].thumbnail && !p.embeds[0].url);
    assert.strictEqual(p.content, '', 'a mention outside of an embed would ping');
});
test('300 characters at most, and an emoji is never cut in half', () => {
    const { text, notes } = said('😀'.repeat(400));
    assert.strictEqual([...text].length, 301);
    assert.ok(text.endsWith('😀…'));
    assert.deepStrictEqual(notes, ['The first 300 of 400 characters.']);
    assert.strictEqual(said('x'.repeat(300)).text.length, 300);
});
test('a picture, a sticker, a poll, a forwarded message and invisible characters are named, not shown', () => {
    const files = (n) => new Map(Array.from({ length: n }, (_, k) => [k, {}]));
    assert.deepStrictEqual(said('', { attachments: files(1) }), { text: '', notes: ['1 picture or file, not shown here.'] });
    assert.deepStrictEqual(said('', { attachments: files(3), stickers: files(1), poll: {} }).notes, ['3 pictures or files, not shown here.', '1 sticker, not shown here.', 'A poll, not shown here.']);
    assert.deepStrictEqual(said('', { messageSnapshots: new Map([['1', { content: 'free nitro', attachments: files(2) }]]) }), { text: 'free nitro', notes: ['A forwarded message.', '2 pictures or files, not shown here.'] });
    assert.strictEqual(said('\u202eabc\u200b').text, 'abc');
    assert.match(show(said('')).embeds[0].fields[0].value, /Nothing that can be shown/);
});
test('the post says who it is without a ping, how old the account is and when they joined', () => {
    const { description } = show(said('hi')).embeds[0];
    assert.ok(description.startsWith('**a\\_b\\*c** · <@400>'));
    assert.match(description, /Account made <t:\d+:D>, <t:\d+:R>/);
    assert.match(description, /Joined <t:1700000000:D>/);
    assert.doesNotMatch(T.post({ ...T.newCase('400', 1), said: said('x') }, {}).embeds[0].description, /undefined|Joined/);
});
test('the post has the name they are known by too, because the app shows a tag of somebody it has not loaded as "@unknown-user"', () => {
    const start = (who) => T.post({ ...T.newCase('400', 1), said: said('x') }, who).embeds[0].description.split('\n')[0];
    assert.strictEqual(start({ username: 'm_400', shown: 'Free [gems](https://evil.example)' }), '**Free \\[gems\\]\\(https\\://evil.example\\)** (m\\_400) · <@400>');
    for (const shown of [undefined, 'M_400', '\u202e\u200b ']) assert.strictEqual(start({ username: 'm_400', shown }), '**m\\_400** · <@400>', String(shown));
    assert.strictEqual(start({ shown: 'x' }), '<@400>');
});
test('the longest post fits into Discord, whatever went wrong', () => {
    const many = Array.from({ length: 60 }, (_, k) => String(10n ** 17n + BigInt(k)));
    const problems = { mute: 'x'.repeat(100), dm: 'y'.repeat(100), read: many, restart: true, save: true, erase: Object.fromEntries(many.map((id, k) => [id, { where: many[k], why: `reason ${k}`, open: k % 2 === 0 }])) };
    const p = T.post({ ...T.newCase('400', 1), raid: 1234, said: said('`'.repeat(5000), { poll: {}, messageSnapshots: new Map([['1', { content: '' }]]) }), problems }, { username: '_'.repeat(32), shown: '*'.repeat(32), joined: 1 });
    for (const f of p.embeds[0].fields) assert.ok(f.value.length <= 1024 && f.value.length > 0, `${f.name}: ${f.value.length}`);
    assert.ok(JSON.stringify(p.embeds[0]).length < 6000);
    assert.match(field(p, FAILED), /and \d+ more$/);
});
test('ids on buttons are short enough and come back as they were', () => {
    const { id } = T.newCase('9'.repeat(20), Date.parse('2099-01-01'));
    for (const action of ['ban', 'yes', 'free']) assert.deepStrictEqual(T.parseId(`tc:${action}:${id}`), { action, id, userId: '9'.repeat(20), at: Date.parse('2099-01-01') });
    assert.ok(`tc:free:${id}`.length <= 100);
    for (const other of ['pv:abc:0', 'tc:kick:1-a', 'tc:ban:', 'tc:ban:abc-1', '', undefined]) assert.strictEqual(T.parseId(other), null);
});
test('private messages say what happened, in both cases they can be in, and end with a thank-you', () => {
    const caught = T.text.caught({ server: 'our_server', channelId: TRAP, muted: true }), freed = T.text.freed({ server: 'our_server', channelId: TRAP });
    assert.match(caught, /slip[\s\S]*keep all your roles and badges[\s\S]*Change your Discord password/);
    assert.match(caught, /An official will look at it/);
    assert.doesNotMatch(T.text.caught({ server: 'x', channelId: TRAP }), /can't write/, 'not muted: then it must not say so');
    for (const letter of [caught, freed]) { assert.match(letter.split('\n').at(-1), /^💜 Thank you for your patience/); assert.ok(letter.length < 2000); assert.ok(letter.includes('our\\_server')); }
});
test('the notice is plain text, so that it is there for people who switched embeds off', () => {
    const { content, embeds } = T.notice();
    assert.ok(content.startsWith('# ⛔ Do not post here\n') && content.length <= 2000 && !embeds);
    assert.match(content, /real member\? Then you don't need to do anything/);
    assert.ok(T.TOPIC.length <= 1024);
});

// ── Who is caught ───────────────────────────────────────────────────────────

test('a member writes there: muted for 7 days first, everything of the last hour deleted, one post, one private message', async () => {
    const w = await world();
    await w.pass(2 * HOUR);
    w.write('401', CHAT, 'somebody else');
    w.write('400', CHAT, 'an old one'); await w.pass(61 * MINUTE);
    for (const where of [CHAT, CHAT, VOICE, THREAD]) assert.strictEqual(w.write('400', where), false, 'a normal message is nobody\'s business');
    await w.pass(MINUTE);
    w.calls.length = 0;
    const start = w.now;
    assert.strictEqual(w.write('400', TRAP, 'FREE NITRO https://evil.example'), true);
    await w.pass(10 * 1000);

    assert.strictEqual(w.calls[0], 'PATCH member 400', 'the mute goes out before anything else');
    assert.strictEqual(w.members.get('400').until, start + 7 * DAY);
    assert.strictEqual(w.by('400'), 1, 'only the one from more than an hour ago is left');
    assert.strictEqual(w.by('401'), 1);
    assert.strictEqual(w.post().channel_id, OFFICE);
    assert.match(field(w.post(), 'What they wrote'), /FREE NITRO/);
    assert.match(field(w.post(), DID), /Muted until <t:\d+:f>\n.*Deleted 5 messages of the last hour, in 4 channels\n.*Told them/);
    assert.strictEqual(field(w.post(), FAILED), '');
    assert.deepStrictEqual(ids(w.post()).map((x) => x.split(':')[1]), ['ban', 'free']);
    assert.strictEqual(w.toldTo('400').length, 1);
    assert.match(w.toldTo('400')[0], /can't write/);
    assert.strictEqual(w.count('GET 10'), 0, 'the bot listened for more than an hour, so there is nothing to look up');
    assert.strictEqual(w.count('EDIT'), 0, 'the post was right at once');
});
test('a picture without words, a sticker, a forwarded message, and one in a thread under the channel count too', async () => {
    for (const [where, content, more] of [[TRAP, '', { attachments: new Map([['1', {}]]) }], [TRAP, '', { stickers: new Map([['1', {}]]) }], [TRAP, '', { messageSnapshots: new Map([['1', { content: 'hi' }]]) }], [TRAP_THREAD, 'hi', {}]]) {
        const w = await world();
        assert.strictEqual(w.write('400', where, content, more), true);
        await w.pass(MINUTE);
        assert.ok(w.members.get('400').until > w.now);
        assert.strictEqual(w.by('400'), 0);
        w.post();
    }
});
test('officials, bots and webhooks: the message goes, one line in #debug-logs, and nothing else happens', async () => {
    for (const [userId, more] of [['300', {}], ['777', { bot: true }], ['778', { webhookId: '778' }]]) {
        const w = await world();
        assert.strictEqual(w.write(userId, TRAP, 'hello', more), true);
        await w.pass(MINUTE);
        assert.strictEqual(w.by(userId), 0);
        assert.strictEqual(w.log.length, 1);
        assert.match(w.log[0], new RegExp(`\\*\\*m${userId}\\*\\* \\(${userId}\\) wrote in the trap channel.*only deleted the message`));
        assert.deepStrictEqual([w.count('PATCH'), w.posts().length, w.cases().length, w.toldTo(userId).length], [0, 0, 0, 0]);
    }
});
test('an official whose message cannot be deleted: the line says so. A flood is one line a minute', async () => {
    const w = await world();
    w.before = (call) => { if (/DELETE|BULK/.test(call)) throw no(50013); };
    for (let k = 0; k < 30; k++) w.write('777', TRAP, 'x', { bot: true });
    await w.pass(MINUTE);
    assert.strictEqual(w.log.length, 1);
    assert.match(w.log[0], /could not delete the message: I don't have the right to/);
    await w.pass(MINUTE);
    w.write('777', TRAP, 'x', { bot: true });
    await w.pass(MINUTE);
    assert.strictEqual(w.log.length, 2);
});
test('the notice of the bot itself stays', async () => {
    const w = await world();
    assert.strictEqual(w.write(ELDER, TRAP, T.notice().content, { bot: true }), true);
    await w.pass(MINUTE);
    assert.deepStrictEqual([w.by(ELDER), w.log.length], [1, 0]);
});
test('without a channel id nothing happens at all, and the start says so in one line', async () => {
    const w = await world();
    logged.length = 0;
    w.calls.length = 0;
    await w.start({ channelId: null });
    for (const where of [TRAP, CHAT]) assert.strictEqual(w.write('400', where), false);
    await w.pass(3 * HOUR);
    assert.deepStrictEqual(w.calls, []);
    assert.deepStrictEqual(w.cases(), []);
    assert.deepStrictEqual(logged, [T.text.off()]);
});
test('a message that breaks something: nothing is thrown, and a normal one is still answered', async () => {
    const w = await world(), broken = (channelId) => w.desk.message({ id: 'no number', guildId: SERVER, channelId, author: { id: '400' } });
    logged.length = 0;
    assert.deepStrictEqual([broken(CHAT), broken(TRAP), logged.length], [false, true, 2]);
});
test('a private message to the bot is not looked at', async () => {
    const w = await world();
    assert.strictEqual(w.desk.message({ id: w.id(), guildId: null, channelId: TRAP, author: { id: '400' } }), false);
});

// ── When something does not work ────────────────────────────────────────────

test('the mute is refused: the rest happens, the post says it, and the private message does not claim it', async () => {
    const w = await world();
    w.before = (call) => { if (call.startsWith('PATCH')) throw no(50013); };
    w.write('400', CHAT); w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 0);
    assert.match(field(w.post(), FAILED), /not muted:\*\* I don't have the right to\. They can still write/);
    assert.doesNotMatch(field(w.post(), DID), /Mut/);
    assert.doesNotMatch(w.toldTo('400')[0], /can't write/);
    assert.strictEqual(ids(w.post()).length, 2);
    await w.pass(3 * HOUR);
    assert.strictEqual(ids(w.post()).length, 2, 'never muted is not "unmuted in another way"');
    // They write again, and now the right is there.
    w.before = () => {};
    w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.ok(w.members.get('400').until > w.now);
    assert.strictEqual(field(w.post(), FAILED), '');
    assert.match(field(w.post(), DID), /Muted until[\s\S]*Deleted 3 messages/);
});
test('deleting is refused in one channel: the others are cleaned, and the post names the channel and the reason', async () => {
    const w = await world();
    w.before = (call) => { if (call === `BULK ${CHAT}` || call === `DELETE ${CHAT}`) throw no(50013); };
    w.write('400', CHAT); w.write('400', CHAT); w.write('400', VOICE); w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 2);
    assert.match(field(w.post(), DID), /Deleted 2 messages of the last hour, in 2 channels/);
    assert.strictEqual(field(w.post(), FAILED), `🗑️ 2 messages not deleted in <#${CHAT}>: I don't have the right to.`);
    assert.ok(w.members.get('400').until > w.now);
});
test('private messages are closed: the post says so, and it is not tried again', async () => {
    const w = await world();
    w.closedChats.add('400');
    w.write('400', TRAP);
    await w.pass(3 * HOUR);
    assert.match(field(w.post(), FAILED), /no private message: they take no private messages from me/);
    assert.strictEqual(w.count('POST 5400'), 1);
});
test('everything is refused at the same time: there is still one post, with both buttons', async () => {
    const w = await world();
    w.before = (call) => { if (!call.startsWith('POST 10')) throw no(50013); };
    w.write('400', CHAT); w.write('400', TRAP);
    await w.pass(3 * HOUR);
    for (const what of [/not muted/, /2 messages not deleted/, /could not look for more/, /no private message/]) assert.match(field(w.post(), FAILED), what);
    assert.strictEqual(ids(w.post()).length, 2);
});
test('Discord does not answer the mute: messages go all the same, the post is there after seconds, and is corrected later', async () => {
    const w = await world();
    let arrive;
    w.before = (call) => call.startsWith('PATCH') && new Promise((r) => { arrive = r; });
    w.write('400', CHAT); w.write('400', TRAP);
    await w.pass(6000);
    assert.strictEqual(w.by('400'), 0);
    assert.match(field(w.post(), DID), /Discord has not answered yet/);
    arrive();
    await w.pass(6000);
    assert.match(field(w.post(), DID), /Muted until/);
    assert.strictEqual(w.toldTo('400').length, 1);
});
test('an answer gets lost: nothing is done twice, and nothing is said to have failed', async () => {
    for (const lose of ['PATCH', 'BULK', 'DELETE', 'POST 5400', `POST ${OFFICE}`, 'OPEN']) {
        const w = await world();
        let times = 0;
        const twice = !['BULK', 'DELETE'].includes(lose);                       // there a second lost answer cannot be told from a refusal
        w.after = (call) => { if (call.startsWith(lose) && ++times <= (twice ? 2 : 1)) throw lost(); };
        w.write('400', CHAT); w.write('400', CHAT); w.write('400', TRAP);
        await w.pass(10 * MINUTE);
        assert.ok(times > 0, `${lose} never happened`);
        assert.strictEqual(w.by('400'), 0, lose);
        assert.match(field(w.post(), DID), /Muted until[\s\S]*Deleted 3 messages of the last hour, in 2 channels/, lose);
        if (lose !== 'POST 5400' && lose !== 'OPEN') assert.strictEqual(field(w.post(), FAILED), '', lose);
        assert.ok(w.toldTo('400').length <= 1, lose);
        assert.strictEqual(w.members.get('400').until, w.cases()[0].until, lose);
    }
});
test('neither channel takes the post: it is tried again until it is there, once', async () => {
    const w = await world();
    w.before = (call) => { if (/^POST 100[23]/.test(call)) throw lost(); };
    w.write('400', TRAP, 'spam spam');
    await w.pass(10 * MINUTE);
    assert.strictEqual(w.posts().length, 0);
    assert.ok(w.members.get('400').until > w.now, 'the rest is done');
    w.before = () => {};
    await w.pass(HOUR);
    assert.match(field(w.post(), 'What they wrote'), /spam spam/);
    assert.ok(w.count('PATCH') === 1 && w.toldTo('400').length === 1);
});
test('the officials\' channel is out of reach: the post goes to #debug-logs, and its buttons work there', async () => {
    const w = await world();
    w.before = (call) => { if (call === `POST ${OFFICE}`) throw no(50001, 'Missing Access'); };
    w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.strictEqual(w.post().channel_id, DEBUG);
    await w.press('300', idOf(w.post(), 'free'), { on: w.post().id }).done;
    await w.pass(MINUTE);
    assert.deepStrictEqual(ids(w.post()), []);
});
test('the disk does not take it: the bot goes on, says so, and saves later', async () => {
    const w = await world();
    w.saves = false;
    w.write('400', TRAP);
    await w.pass(30 * 1000);
    assert.ok(w.members.get('400').until > w.now);
    assert.match(field(w.post(), FAILED), /could not save/);
    w.saves = true;
    await w.pass(5 * MINUTE);
    assert.strictEqual(field(w.post(), FAILED), '');
    assert.strictEqual(w.cases().length, 1);
});

// ── Many at once ────────────────────────────────────────────────────────────

test('ten messages in one second: one mute, one post, one private message, one request per channel', async () => {
    const w = await world();
    await w.pass(2 * HOUR);
    w.calls.length = 0;
    for (let k = 0; k < 5; k++) { w.write('400', TRAP, `spam ${k}`); assert.strictEqual(w.write('400', CHAT), true, 'in the same moment elsewhere: dealt with as well'); await w.pass(100); }
    await w.pass(MINUTE);
    assert.deepStrictEqual([w.count('PATCH'), w.toldTo('400').length, w.cases().length], [1, 1, 1]);
    assert.strictEqual(w.by('400'), 0);
    assert.match(field(w.post(), DID), /Deleted 10 messages of the last hour, in 2 channels/);
    assert.match(field(w.post(), 'What they wrote'), /spam 0/);
    assert.ok(w.count('BULK') + w.count('DELETE') <= 4, w.calls.join(', '));
});
test('first a picture, then the words: the officials see the words', async () => {
    const w = await world();
    w.write('400', TRAP, '', { attachments: new Map([['1', {}]]) }); w.write('400', TRAP, 'buy now');
    await w.pass(MINUTE);
    assert.match(field(w.post(), 'What they wrote'), /buy now[\s\S]*1 picture or file/);
});
test('messages in other channels are only taken away in the same minute, not for the seven days', async () => {
    const w = await world();
    w.before = (call) => { if (call.startsWith('PATCH')) throw no(50013); };
    w.write('400', TRAP);
    await w.pass(2 * MINUTE);
    assert.strictEqual(w.write('400', CHAT), false);
    await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 1);
});
test('twenty accounts at once: twenty mutes and posts, and one line about a raid, on the newest post', async () => {
    const w = await world();
    await w.pass(2 * HOUR);
    w.calls.length = 0;
    const crowd = Array.from({ length: 20 }, (_, k) => String(500 + k));
    w.join(...crowd);
    for (const id of crowd) { w.write(id, CHAT); w.write(id, TRAP); }
    await w.pass(3 * MINUTE);
    for (const id of crowd) { assert.ok(w.members.get(id).until > w.now, id); assert.strictEqual(w.by(id), 0); assert.strictEqual(w.toldTo(id).length, 1); }
    assert.ok(w.calls.slice(0, 20).every((c) => c.startsWith('PATCH')), 'all mutes go out before anything else');
    assert.deepStrictEqual([w.count('PATCH'), w.posts().length, w.count('BULK') + w.count('DELETE')], [20, 20, 2]);
    const raid = w.posts().filter((p) => /looks like a raid/.test(p.content));
    assert.strictEqual(raid.length, 1);
    assert.strictEqual(raid[0], w.posts().at(-1));
    assert.match(raid[0].content, /20 accounts/);

    w.join('600');
    w.write('600', TRAP);
    await w.pass(MINUTE);
    const now = w.posts().filter((p) => /looks like a raid/.test(p.content));
    assert.strictEqual(now.length, 1, 'the line moved');
    assert.strictEqual(now[0], w.posts().at(-1));
    assert.match(now[0].content, /21 accounts/);
    await w.press('300', idOf(now[0], 'ban').replace('ban', 'yes')).done;
    await w.pass(MINUTE);
    assert.strictEqual(now[0].content, '', 'and is gone when that post is over');
});
test('private messages go out one a second, so that Discord does not block the bot', async () => {
    const w = await world(), times = [];
    const crowd = ['501', '502', '503', '504'];
    w.join(...crowd);
    w.before = (call) => { if (call.startsWith('OPEN')) times.push(w.now); };
    for (const id of crowd) w.write(id, TRAP);
    await w.pass(MINUTE);
    assert.strictEqual(times.length, 4);
    for (let k = 1; k < 4; k++) assert.ok(times[k] - times[k - 1] >= 1000);
});
test('five accounts are no raid, six are, and six within an hour are not', async () => {
    for (const [n, gap, line] of [[5, 0, false], [6, 0, true], [6, 11 * MINUTE, false]]) {
        const w = await world();
        for (let k = 0; k < n; k++) { w.join(String(500 + k)); w.write(String(500 + k), TRAP); await w.pass(gap); }
        await w.pass(MINUTE);
        assert.strictEqual(w.posts().some((p) => /raid/.test(p.content)), line, `${n} accounts, ${gap}`);
    }
});

// ── The buttons ─────────────────────────────────────────────────────────────

/** A caught account, with its post up. */
async function caught(w) {
    w ||= await world();
    w.write('400', CHAT); w.write('400', TRAP);
    await w.pass(MINUTE);
    return w;
}

test('"Ban" asks once more, and "Yes, ban" does what !ban does, with the messages of the last day', async () => {
    const w = await caught();
    const asked = w.press('300', idOf(w.post(), 'ban'));
    await asked.done;
    assert.match(answer(asked), /^Ban <@400>\?\n/);
    assert.strictEqual(w.bans.size, 0, 'nothing has happened yet');
    const [yes] = asked.answers[0].components[0].components;
    assert.strictEqual(yes.label, 'Yes, ban');
    const pressed = w.press('300', yes.custom_id);
    await pressed.done;
    await w.pass(MINUTE);
    assert.ok(w.bans.has('400'));
    assert.strictEqual(w.count(`BAN 400 ${DAY / 1000}`), 1);
    assert.deepStrictEqual(w.log, ['Ban 400 by 300']);
    assert.match(answer(pressed), /is banned/);
    assert.deepStrictEqual(pressed.answers[0].components, [], 'the question has no button any more');
    assert.deepStrictEqual(ids(w.post()), []);
    assert.match(field(w.post(), DECIDED), /Banned by <@300>/);
    assert.match(field(w.post(), 'What they wrote'), /nitro/, 'the rest of the post stays');
});
test('"Let them write again" ends the mute, tells the member, and says on the post who did it', async () => {
    const w = await caught();
    const pressed = w.press('302', idOf(w.post(), 'free'));                       // a moderator, who may not ban
    await pressed.done;
    await w.pass(MINUTE);
    assert.strictEqual(w.members.get('400').until, 0);
    assert.deepStrictEqual(w.log, ['Timeout lifted 400 by 302']);
    assert.match(w.toldTo('400')[1], /You can write in our\\_server again[\s\S]*Thank you/);
    assert.match(answer(pressed), /can write again\. I told them/);
    assert.match(field(w.post(), DECIDED), /They can write again, thanks to <@302>/);
    assert.deepStrictEqual(ids(w.post()), []);
    assert.strictEqual(w.write('400', CHAT, 'thank you'), false, 'and they really can');
    await w.pass(2 * HOUR);
    assert.strictEqual(w.by('400'), 1);
});
test('no right to ban, or no right at all: they hear who can, and nothing happens. The right is checked at the second press too', async () => {
    const w = await caught();
    for (const [userId, action, roles] of [['302', 'ban', 'ROLES THAT BAN'], ['401', 'ban', 'ROLES THAT BAN'], ['401', 'free', 'ROLES THAT UNMUTE']]) {
        const pressed = w.press(userId, idOf(w.post(), action));
        await pressed.done;
        assert.ok(answer(pressed).includes(roles));
        assert.ok(!pressed.answers[0].components);
    }
    const yes = idOf(w.post(), 'ban').replace('ban', 'yes');
    w.admins = [];
    const late = w.press('300', yes);
    await late.done;
    assert.ok(answer(late).includes('ROLES THAT BAN'));
    assert.deepStrictEqual([w.bans.size, w.log.length, ids(w.post()).length], [0, 0, 2]);
});
test('somebody the official may not touch: the answer of the command, and the buttons stay', async () => {
    const w = await caught();
    w.above = ['400'];
    const pressed = w.press('300', idOf(w.post(), 'free'));
    await pressed.done;
    assert.strictEqual(answer(pressed), '❌ above you');
    assert.ok(w.members.get('400').until > w.now);
    assert.strictEqual(ids(w.post()).length, 2);
});
test('two officials at the same moment: it is done once, and the second hears who was faster', async () => {
    for (const [first, second] of [['free', 'yes'], ['yes', 'free'], ['yes', 'yes'], ['free', 'free']]) {
        const w = await caught();
        const id = (action) => idOf(w.post(), 'ban').replace('ban', action);
        const [a, b] = [w.press('300', id(first)), w.press('301', id(second))];
        await Promise.all([a.done, b.done]);
        await w.pass(MINUTE);
        assert.match(answer(b), /^<@300> was faster/);
        assert.strictEqual(w.log.length, 1);
        assert.strictEqual(w.bans.size, first === 'yes' ? 1 : 0);
        assert.match(field(w.post(), DECIDED), /<@300>/);
    }
});
test('a second press by the same official, and "Ban" on a post that is over', async () => {
    const w = await caught();
    const [ban, free] = ids(w.post());
    await w.press('300', free).done;
    const again = w.press('300', free), other = w.press('301', ban);
    await Promise.all([again.done, other.done]);
    assert.match(answer(again), /^You did that already/);
    assert.match(answer(other), /^<@300> was faster/);
    assert.strictEqual(w.log.length, 1);
});
test('Discord refuses the ban: the official hears it, the buttons stay and work later', async () => {
    const w = await caught();
    const yes = idOf(w.post(), 'ban').replace('ban', 'yes');
    w.before = (call) => { if (call.startsWith('BAN')) throw no(50013); };
    const pressed = w.press('300', yes);
    await pressed.done;
    assert.match(answer(pressed), /did not work: I don't have the right to/);
    assert.strictEqual(ids(w.post()).length, 2);
    w.before = () => {};
    await w.press('300', yes).done;
    assert.ok(w.bans.has('400'));
});
test('the answer to the ban or the unmute gets lost: it counts, once', async () => {
    for (const [action, call, how] of [['yes', 'BAN', /Banned by <@300>/], ['free', 'PATCH', /thanks to <@300>/]]) {
        const w = await caught();
        const id = idOf(w.post(), 'ban').replace('ban', action);
        w.after = (c) => { if (c.startsWith(call)) throw lost(); };
        const pressed = w.press('300', id);
        await pressed.done;
        await w.pass(MINUTE);
        assert.doesNotMatch(answer(pressed), /did not work/);
        assert.match(field(w.post(), DECIDED), how);
        assert.strictEqual(w.log.length, 1);
    }
});
test('Discord was too slow for the press: what was pressed counts all the same', async () => {
    const w = await caught();
    await w.press('300', idOf(w.post(), 'free'), { ackFails: true }).done;
    await w.pass(MINUTE);
    assert.strictEqual(w.members.get('400').until, 0);
    assert.match(field(w.post(), DECIDED), /<@300>/);
});
test('let go while the mute still hangs: it does not come back afterwards', async () => {
    const w = await world();
    let arrive;
    w.before = (call) => call.startsWith('PATCH') && !arrive && new Promise((r) => { arrive = r; });
    w.write('400', TRAP);
    await w.pass(10 * 1000);
    const pressed = w.press('300', idOf(w.post(), 'free'));
    await w.pass(1000);
    arrive();
    await w.pass(MINUTE);
    assert.strictEqual(w.members.get('400').until, 0);
    assert.match(answer(pressed), /can write again/);
});
test('the file with the cases is lost: the buttons still work, and the post keeps what it says', async () => {
    const w = await caught();
    const did = field(w.post(), DID);
    w.saved = null;
    await w.start();
    const pressed = w.press('300', idOf(w.post(), 'free'));
    await pressed.done;
    await w.pass(MINUTE);
    assert.strictEqual(w.members.get('400').until, 0);
    assert.strictEqual(field(w.post(), DID), did);
    assert.match(field(w.post(), DECIDED), /<@300>/);
    assert.deepStrictEqual(ids(w.post()), []);
});
test('buttons of another feature are left alone', async () => {
    const w = await caught(), before = w.calls.length;
    const pressed = w.press('300', 'pv:abc:0');
    await pressed.done;
    assert.deepStrictEqual([pressed.answers.length, w.calls.length], [0, before]);
});

// ── It ended in another way ─────────────────────────────────────────────────

const OTHER_WAYS = {
    'banned by hand': [(w) => { w.members.delete('400'); w.bans.add('400'); }, /banned in another way/],
    'unmuted by hand': [(w) => { w.members.get('400').until = 0; }, /mute was ended in another way/],
    'left or kicked': [(w) => { w.members.delete('400'); }, /not in the server any more/],
};
for (const [how, [happen, words]] of Object.entries(OTHER_WAYS)) {
    test(`${how}: within the hour the post says so and has no buttons`, async () => {
        const w = await caught();
        happen(w);
        await w.pass(61 * MINUTE);
        assert.match(field(w.post(), DECIDED), words);
        assert.deepStrictEqual(ids(w.post()), []);
    });
    test(`${how} while the bot was off: it sees that at its start`, async () => {
        const w = await caught();
        happen(w);
        await w.start();
        await w.pass(5000);
        assert.match(field(w.post(), DECIDED), words);
        assert.match(field(w.post(), DID), /Muted until[\s\S]*Deleted 2 messages/, 'the rest of the post is still there');
        assert.match(field(w.post(), 'What they wrote'), /nitro/);
    });
    test(`${how}, and an official presses before the bot has seen it`, async () => {
        const w = await caught();
        const id = idOf(w.post(), 'free');
        happen(w);
        const pressed = w.press('300', id);
        await pressed.done;
        await w.pass(MINUTE);
        assert.deepStrictEqual(ids(w.post()), []);
        if (how !== 'unmuted by hand') { assert.match(answer(pressed), words); assert.strictEqual(w.log.length, 0); }
    });
}
test('nobody decides for 7 days: the post says that they can write again', async () => {
    const w = await caught();
    await w.pass(6.9 * DAY);
    assert.strictEqual(ids(w.post()).length, 2);
    await w.pass(0.1 * DAY + 2 * MINUTE);
    assert.match(field(w.post(), DECIDED), /7 days are over and nobody decided/);
    assert.deepStrictEqual(ids(w.post()), []);
});
test('an open case costs one request an hour', async () => {
    const w = await caught();
    w.calls.length = 0;
    await w.pass(10 * HOUR);
    assert.ok(w.calls.length >= 9 && w.calls.length <= 11, String(w.calls.length));
    assert.ok(w.calls.every((c) => c === 'GET member 400'));
});
test('Discord does not answer the look, or the edit: it is tried again, and nothing is concluded from it', async () => {
    const w = await caught();
    w.before = (call) => { if (call.startsWith('GET member')) throw lost(); };
    await w.pass(3 * HOUR);
    assert.strictEqual(ids(w.post()).length, 2);
    w.members.get('400').until = 0;
    w.before = (call) => { if (call.startsWith('EDIT')) throw lost(); };
    await w.pass(3 * HOUR);
    assert.strictEqual(ids(w.post()).length, 2);
    w.before = () => {};
    await w.pass(2 * HOUR);
    assert.match(field(w.post(), DECIDED), /ended in another way/);
});
test('somebody deletes the post by hand: no second one, and no error every hour', async () => {
    const w = await caught();
    w.messages.set(OFFICE, []);
    await w.press('300', `tc:free:${w.cases()[0].id}`, { on: '1' }).done;
    await w.pass(3 * HOUR);
    assert.strictEqual(w.posts().length, 0);
    assert.strictEqual(w.members.get('400').until, 0);
    assert.ok(w.cases()[0].shown);
});
test('they left before the bot could do anything: one post that says so, without buttons', async () => {
    const w = await world();
    w.write('400', CHAT); w.write('400', TRAP);
    w.members.delete('400');
    await w.pass(MINUTE);
    assert.match(field(w.post(), DECIDED), /not in the server any more/);
    assert.deepStrictEqual(ids(w.post()), []);
    assert.doesNotMatch(field(w.post(), FAILED), /still write/);
    assert.strictEqual(w.by('400'), 0);
});
test('banned, and their last messages arrive only then: they are deleted, without a second post', async () => {
    const w = await caught();
    await w.press('300', idOf(w.post(), 'ban').replace('ban', 'yes')).done;
    w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 0);
    assert.deepStrictEqual(ids(w.post()), []);
    assert.strictEqual(w.cases().length, 1);
});
test('let go, and they write there again: a new mute and a new post', async () => {
    const w = await caught();
    await w.press('300', idOf(w.post(), 'free')).done;
    await w.pass(DAY);
    w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.ok(w.members.get('400').until > w.now);
    assert.strictEqual(w.posts().length, 2);
    assert.deepStrictEqual(w.posts().map((p) => ids(p).length), [0, 2]);
});
test('unmuted by hand, and they write there again before the bot has seen it: the old post is closed, and a new one is made', async () => {
    const w = await caught();
    await w.pass(5 * MINUTE);
    w.members.get('400').until = 0;
    w.write('400', TRAP); w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.ok(w.members.get('400').until > w.now);
    assert.deepStrictEqual(w.posts().map((p) => ids(p).length), [0, 2]);
    assert.match(field(w.posts()[0], DECIDED), /ended in another way/);
    assert.strictEqual(w.by('400'), 0);
});

// ── After a restart ─────────────────────────────────────────────────────────

test('caught soon after a start: the bot looks up what was written before it listened, and only where something was written', async () => {
    const w = await world();
    w.write('400', CHAT, 'spam', { unheard: true, ago: 30 * MINUTE }); w.write('400', VOICE, 'spam', { unheard: true, ago: 20 * MINUTE }); w.write('400', CHAT, 'old', { unheard: true, ago: 61 * MINUTE });
    w.write('401', CHAT, 'normal', { unheard: true, ago: 10 * MINUTE });
    w.write('401', QUIET, 'long ago', { unheard: true, ago: 5 * HOUR });
    w.messages.get(CHAT).sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
    await w.start();
    w.calls.length = 0;
    w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.deepStrictEqual([w.by('400'), w.by('401')], [1, 2]);
    assert.match(field(w.post(), DID), /Deleted 3 messages of the last hour, in 3 channels/);
    assert.deepStrictEqual([w.count(`GET ${CHAT}`), w.count(`GET ${QUIET}`)], [1, 0]);

    // Somebody else a moment later: the channels are not read again.
    const reads = w.count('GET 100');
    w.write('402', TRAP);
    await w.pass(MINUTE);
    assert.strictEqual(w.count('GET 100'), reads);
});
test('more than 100 messages in a channel since then: all of them are looked at', async () => {
    const w = await world();
    for (let k = 0; k < 250; k++) w.write(k % 5 ? '401' : '400', CHAT, 'x', { unheard: true });
    await w.start();
    w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.deepStrictEqual([w.by('400'), w.by('401')], [0, 200]);
});
test('reading back takes minutes: what was read first is not forgotten before it is deleted', async () => {
    const w = await world();
    w.write('400', CHAT, 'spam', { unheard: true, ago: 59 * MINUTE }); w.write('401', VOICE, 'x', { unheard: true });
    await w.start();
    let arrive;
    w.before = (call) => call === `GET ${VOICE}` && new Promise((r) => { arrive = r; });
    w.write('400', TRAP);
    await w.pass(5 * MINUTE);
    arrive();
    await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 0);
});
test('a channel with more messages than the bot looks through is named on the post', async () => {
    const w = await world();
    for (let k = 0; k < 1001; k++) w.write('401', CHAT, 'x', { unheard: true });
    await w.start();
    w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.strictEqual(field(w.post(), FAILED), `🔎 I could not look for more of their messages in <#${CHAT}>.`);
});
test('a channel that cannot be read is named on the post, and the others are cleaned', async () => {
    const w = await world();
    for (const where of [CHAT, HIDDEN]) w.write('400', where, 'spam', { unheard: true, ago: MINUTE });
    await w.start();
    w.before = (call) => { if (call === `GET ${HIDDEN}`) throw no(50001, 'Missing Access'); };
    w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.strictEqual(field(w.post(), FAILED), `🔎 I could not look for more of their messages in <#${HIDDEN}>.`);
    assert.strictEqual(w.by('400'), 1);
});
test('looking takes long: the post does not wait for it, and gets the right numbers afterwards', async () => {
    const w = await world();
    w.write('400', CHAT, 'spam', { unheard: true, ago: MINUTE });
    await w.start();
    let arrive;
    w.before = (call) => call === `GET ${CHAT}` && new Promise((r) => { arrive = r; });
    w.write('400', TRAP);
    await w.pass(6000);
    assert.match(field(w.post(), DID), /Deleted 1 message of the last hour, in 1 channel\n.*Still looking/);
    arrive();
    await w.pass(MINUTE);
    assert.match(field(w.post(), DID), /Deleted 2 messages of the last hour, in 2 channels/);
    assert.doesNotMatch(field(w.post(), DID), /Still looking/);
});
test('the bot had to sign in to Discord anew: it may have missed something, so it looks again', async () => {
    const w = await world();
    await w.pass(5 * HOUR);
    w.write('400', CHAT, 'missed', { unheard: true, ago: MINUTE });
    w.client.on = null;
    const calls = w.calls.length;
    w.write('401', TRAP); await w.pass(MINUTE);
    assert.strictEqual(w.calls.slice(calls).filter((c) => c === `GET ${CHAT}`).length, 0);
    await w.start();                                                                  // the same signal as at a start
    w.write('400', TRAP); await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 0);
});

/** Everything that has to be true in the end, however often the bot stopped on the way. */
function allDone(w, how) {
    assert.ok(w.members.get('400').until > w.now, `${how}: not muted`);
    assert.strictEqual(w.members.get('400').until, w.cases()[0].until, `${how}: another end of the mute`);
    assert.strictEqual(w.by('400'), 0, `${how}: ${w.by('400')} messages left`);
    assert.strictEqual(w.posts().length, 1, `${how}: ${w.posts().length} posts`);
    assert.strictEqual(w.toldTo('400').length, 1, `${how}: ${w.toldTo('400').length} private messages`);
    assert.match(field(w.post(), 'What they wrote'), /nitro/, how);
    assert.match(field(w.post(), DID), /Muted until/, how);
    assert.doesNotMatch(field(w.post(), DID), /Still looking|not answered/, how);
    assert.strictEqual(ids(w.post()).length, 2, how);
    assert.strictEqual(w.cases().length, 1, how);
    assert.ok(w.cases()[0].done && !w.cases()[0].said, how);
}
test('the bot is stopped before and after every single request, and started again: each step happens once', async () => {
    const steps = await world();
    steps.calls.length = 0;
    steps.write('400', CHAT); steps.write('400', VOICE); steps.write('400', TRAP);
    await steps.pass(MINUTE);
    allDone(steps, 'without a restart');
    const total = steps.calls.length;
    assert.ok(total >= 6, `only ${total} requests`);
    for (const moment of ['before', 'after']) for (let k = 1; k <= total; k++) for (const down of [0, 20 * MINUTE]) {
        const w = await world();
        let n = 0, stopped = null;
        w[moment] = (call) => { if (++n === k) { stopped = call; w.gen = -1; } };
        w.write('400', CHAT); w.write('400', VOICE); w.write('400', TRAP);
        await w.pass(MINUTE);
        assert.ok(stopped, `request ${k} never came`);
        w[moment] = () => {};
        w.now += down;
        w.gen = 100;
        await w.start();
        await w.pass(5 * MINUTE);
        allDone(w, `stopped ${moment} ${stopped} (${k}), off for ${down / MINUTE} minutes`);
    }
});
test('the same while an official decides: in the end the post says what is true, and has no buttons', async () => {
    for (const action of ['yes', 'free']) for (const moment of ['before', 'after']) for (let k = 1; k <= 6; k++) {
        const w = await caught();
        const id = idOf(w.post(), 'ban').replace('ban', action);
        let n = 0, stopped = null;
        w[moment] = (call) => { if (++n === k) { stopped = call; w.gen = -1; } };
        w.press('300', id);
        await w.pass(10 * 1000);
        w[moment] = () => {};
        w.gen = 100;
        await w.start();
        await w.pass(MINUTE);
        const how = `${action}, stopped ${moment} ${stopped} (${k})`;
        const acted = action === 'yes' ? w.bans.has('400') : w.members.get('400').until === 0;
        if (acted) {
            assert.deepStrictEqual(ids(w.post()), [], how);
            assert.match(field(w.post(), DECIDED), action === 'yes' ? /anned/ : /can write again/, how);
        } else {
            assert.strictEqual(ids(w.post()).length, 2, how);
            await w.press('300', id).done;
            await w.pass(MINUTE);
            assert.match(field(w.post(), DECIDED), /<@300>/, how);
        }
        assert.ok(w.count('BAN') <= 2 && w.posts().length === 1, how);
    }
});
test('stopped before the mute went out, and off for 8 days: it is too late for a mute or a private message, and the post says so', async () => {
    const w = await world();
    w.before = () => { w.gen = -1; };
    w.write('400', TRAP);
    await w.pass(1000);
    w.before = () => {};
    w.now += 8 * DAY;
    w.gen = 100;
    w.calls.length = 0;
    await w.start();
    await w.pass(3 * MINUTE);
    assert.deepStrictEqual([w.count('PATCH'), w.members.get('400').until, w.toldTo('400').length], [0, 0, 0]);
    assert.match(field(w.post(), DECIDED), /7 days are over/);
    assert.deepStrictEqual(ids(w.post()), []);
});
test('caught while the bot is still starting: start() does not do it a second time', async () => {
    const w = await world();
    w.write('400', TRAP);
    w.desk.start();
    await w.pass(MINUTE);
    assert.deepStrictEqual([w.count('PATCH'), w.posts().length, w.toldTo('400').length], [1, 1, 1]);
});

// ── What does not count, and what is never touched ──────────────────────────

test('what Discord writes in a member\'s name is not theirs: nobody is muted for it in the trap, and it stays everywhere else', async () => {
    // 6: pinned a message, 7: joined, 8: boosted, 24: an alert of AutoMod, 46: the result of a poll
    for (const type of [6, 7, 8, 24, 46]) for (const who of ['400', '300']) {
        const w = await world();
        assert.strictEqual(w.write(who, TRAP, '', { type }), true);
        await w.pass(MINUTE);
        assert.deepStrictEqual([w.by(who), w.count('PATCH'), w.cases().length, w.posts().length, w.toldTo(who).length, w.log.length], [0, 0, 0, 0, 0, 0], `${type} of ${who}`);
    }
    for (const unheard of [false, true]) {
        const w = await world();
        await w.pass(2 * HOUR);
        for (const [where, type] of [[OFFICE, 24], [CHAT, 7], [CHAT, 8]]) w.write('400', where, 'blocked words', { type, unheard });
        w.write('400', CHAT, 'a reply', { type: 19, unheard }); w.write('400', VOICE, 'the name of a thread', { type: 18, unheard });
        if (unheard) await w.start();
        w.write('400', TRAP);
        await w.pass(MINUTE);
        assert.strictEqual(w.by('400'), 3, `heard: ${!unheard}`);
        assert.match(field(w.post(), DID), /Deleted 3 messages of the last hour, in 3 channels/);
    }
});
test('let go within the first minute, with !untimeout or by hand: what they write then stays, and the post says so at once', async () => {
    const w = await world();
    w.write('400', TRAP);
    await w.pass(20 * 1000);
    w.members.get('400').until = 0;
    assert.strictEqual(w.write('400', CHAT, 'thanks, sorry about that!'), false, 'a message like any other');
    await w.pass(1000);
    assert.strictEqual(w.write('400', VOICE, 'good evening'), false);
    await w.pass(5000);
    assert.strictEqual(w.by('400'), 2);
    assert.match(field(w.post(), DID), /Deleted 1 message /);
    assert.match(field(w.post(), DECIDED), /mute was ended in another way/);
    assert.deepStrictEqual(ids(w.post()), []);
});
test('let go with the button while the bot is still reading the channels back: what they write then stays', async () => {
    const w = await world();
    w.write('401', CHAT, 'x', { unheard: true }); w.write('400', VOICE, 'spam', { unheard: true, ago: MINUTE });
    await w.start();
    const arrive = [];
    w.before = (call) => call.startsWith('GET 100') && new Promise((r) => { arrive.push(r); });
    w.write('400', TRAP);
    await w.pass(20 * 1000);
    await w.press('300', idOf(w.post(), 'free')).done;
    assert.strictEqual(w.write('400', CHAT, 'thank you'), false);
    w.before = () => {};
    arrive.forEach((r) => r());
    await w.pass(MINUTE);
    assert.deepStrictEqual(w.messages.get(CHAT).filter((m) => m.author.id === '400').map((m) => m.content), ['thank you']);
    assert.match(field(w.post(), DID), /Deleted 2 messages/, 'what was written before is still found');
    assert.ok(w.cases()[0].shown);
});
test('let go in the same second: what they write from then on stays, whatever the clocks say', async () => {
    const w = await world();
    w.write('400', TRAP);
    await w.pass(400);
    await w.press('300', `tc:free:${w.cases()[0].id}`).done;
    await w.pass(1);
    assert.strictEqual(w.write('400', CHAT, 'thank you'), false);
    await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 1);
});
test('our clock is wrong by some seconds: what was written before the mute goes all the same', async () => {
    const w = await world();
    w.write('400', TRAP);
    await w.pass(10 * 1000);
    w.write('400', CHAT, 'spam', { ago: 3000 });
    await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 0);
    assert.strictEqual(ids(w.post()).length, 2);
});

// ── Is it the trap at all? ──────────────────────────────────────────────────

test('the id of another channel: without the bot\'s own notice pinned there, nobody is muted, and #debug-logs hears why', async () => {
    for (const pins of [[], [{ message: { author: { id: ELDER }, content: 'welcome to #general' } }], [{ message: { author: { id: '400' }, content: T.notice().content } }]]) {
        const w = await world();
        w.pins = pins;
        logged.length = 0;
        await w.start();
        for (const id of ['400', '401']) assert.deepStrictEqual([w.write(id, TRAP, 'good morning'), w.write(id, CHAT, 'which rune is best?')], [false, false]);
        await w.pass(3 * HOUR);
        assert.deepStrictEqual([w.by('400'), w.by('401'), w.count('PATCH'), w.posts().length], [2, 2, 0, 0]);
        assert.deepStrictEqual(logged, [T.text.noNotice('do-not-post-here')], 'said once');
        assert.match(logged[0], /OFF/);
        // Pinned again, for example with the script.
        w.pins = [{ message: { author: { id: ELDER }, content: '# ⛔ Do not post here\nthe words of an older version' } }];
        w.messages.set(TRAP, []);
        await w.pass(HOUR);
        assert.ok(logged.includes(T.text.on('do-not-post-here', 0)));
        w.write('402', TRAP);
        await w.pass(MINUTE);
        assert.ok(w.members.get('402').until > w.now);
    }
});
const PINNED = () => [{ message: { author: { id: ELDER }, content: T.notice().content } }];
/** Nobody is muted for it and nobody hears of it. The message itself goes. */
function letBe(w, ...userIds) {
    for (const id of userIds) assert.deepStrictEqual([w.members.get(id).until, w.toldTo(id).length, w.messages.get(TRAP).filter((m) => m.author.id === id).length], [0, 0, 0], id);
    assert.strictEqual(w.posts().length, 0);
}
test('written there before the trap was on for the first time: the channel is made, and the release with its id comes days later', async () => {
    const w = await world();
    w.saved = null;
    await w.start({ channelId: null });
    w.write('400', TRAP, 'what is this for?'); w.write('400', CHAT, 'good morning');
    await w.pass(3 * DAY);
    w.write('401', TRAP, 'seems not to do anything');
    await w.pass(MINUTE);
    await w.start();
    await w.pass(2 * MINUTE);
    letBe(w, '400', '401');
    assert.strictEqual(w.by('400'), 1, 'what they wrote elsewhere stays');
    w.write('402', TRAP);
    await w.pass(MINUTE);
    assert.ok(w.members.get('402').until > w.now, 'from now on it is on');
});
test('written there while the trap was off, by unpinning the notice: nobody is muted for it when it is on again', async () => {
    const w = await world();
    w.pins = [];
    await w.start();
    w.write('400', TRAP, 'is this channel used?');
    await w.pass(2 * DAY);
    w.pins = PINNED();
    w.write('401', TRAP, 'hello');
    await w.pass(2 * HOUR);
    letBe(w, '400', '401');
    w.write('402', TRAP, 'spam', { unheard: true });
    await w.pass(MINUTE);
    await w.start();
    await w.pass(MINUTE);
    assert.ok(w.members.get('402').until > w.now, 'a restart does not switch it off');
});
test('let go while the trap was off, and they write there again before it is on: no new mute', async () => {
    const w = await world();
    w.write('400', TRAP);
    await w.pass(MINUTE);
    w.pins = [];
    await w.start();
    w.members.get('400').until = 0;
    await w.pass(2 * HOUR);
    w.write('400', TRAP, 'I can write again');
    await w.pass(MINUTE);
    w.pins = PINNED();
    await w.pass(2 * HOUR);
    assert.strictEqual(w.members.get('400').until, 0);
    assert.match(field(w.post(), DECIDED), /mute was ended in another way/);
    assert.deepStrictEqual(w.messages.get(TRAP), []);
});
test('another channel becomes the trap: what was written in that one before does not count', async () => {
    const w = await world();
    w.saved = JSON.stringify({ cases: [], armed: { channelId: QUIET, at: w.now - 30 * DAY } });
    w.write('400', TRAP, 'an old talk', { unheard: true, ago: DAY });
    await w.start();
    await w.pass(MINUTE);
    letBe(w, '400');
    assert.deepStrictEqual(JSON.parse(w.saved).armed, { channelId: TRAP, at: w.now - MINUTE });
});
test('without a channel id it is off, and the file says so', async () => {
    const w = await world();
    await w.start({ channelId: null });
    assert.deepStrictEqual(JSON.parse(w.saved), { cases: [] });
    w.write('400', TRAP, 'hm', { ago: 0 });
    await w.pass(HOUR);
    await w.start();
    await w.pass(MINUTE);
    letBe(w, '400');
});
test('Discord does not answer whether it is the trap: nobody is muted until it does, and then nobody is forgotten', async () => {
    const w = await world();
    w.before = (call) => { if (call.startsWith('PINS')) throw lost(); };
    await w.start();
    assert.strictEqual(w.write('400', TRAP), true, 'not answered either');
    w.write('400', CHAT);
    await w.pass(3 * MINUTE);
    assert.strictEqual(w.count('PATCH'), 0);
    w.before = () => {};
    await w.pass(2 * MINUTE);
    assert.ok(w.members.get('400').until > w.now);
    assert.strictEqual(w.by('400'), 0);
    w.post();
});
test('the start says so when Discord writes joins and boosts into the trap', async () => {
    const w = await world();
    logged.length = 0;
    w.systemChannel = TRAP;
    await w.start();
    assert.ok(logged.includes(T.text.isSystemChannel()));
});

// ── Written while the bot did not listen ────────────────────────────────────

test('written in the trap while the bot was off: caught at the start, with everything around it', async () => {
    const w = await world();
    w.write('400', CHAT, 'spam', { unheard: true, ago: 21 * 1000 }); w.write('400', TRAP, 'free nitro', { unheard: true, ago: 20 * 1000 }); w.write('400', VOICE, 'spam', { unheard: true, ago: 19 * 1000 });
    w.write('401', TRAP_THREAD, 'spam', { unheard: true, ago: 10 * 1000 }); w.write('300', TRAP, 'oops', { unheard: true });
    w.write('402', TRAP, '', { unheard: true, type: 7 });
    await w.start();
    await w.pass(MINUTE);
    for (const id of ['400', '401']) assert.ok(w.members.get(id).until > w.now, id);
    for (const id of ['300', '402']) assert.strictEqual(w.members.get(id).until, 0, id);
    assert.deepStrictEqual(['400', '401', '300', '402'].map(w.by), [0, 0, 0, 0]);
    assert.strictEqual(w.posts().length, 2);
    assert.match(field(w.posts().find((p) => p.embeds[0].description.includes('<@400>')), DID), /Deleted 3 messages of the last hour, in 3 channels/);
    assert.strictEqual(w.log.length, 1, 'the line about the official');
});
test('written there 40 minutes before the start: the hour before that counts, not the hour before the start', async () => {
    const w = await world();
    w.write('400', CHAT, 'too old', { unheard: true, ago: 101 * MINUTE }); w.write('400', CHAT, 'spam', { unheard: true, ago: 95 * MINUTE }); w.write('400', TRAP, 'spam', { unheard: true, ago: 40 * MINUTE });
    await w.start();
    await w.pass(MINUTE);
    assert.deepStrictEqual(w.messages.get(CHAT).map((m) => m.content), ['too old']);
    assert.strictEqual(w.members.get('400').until, w.now - MINUTE - 40 * MINUTE + 7 * DAY);
});
test('more than 100 messages in it: the oldest is found too', async () => {
    const w = await world();
    w.write('400', TRAP, 'the oldest one', { unheard: true });
    for (let k = 0; k < 230; k++) w.write('401', TRAP, 'x', { unheard: true });
    await w.start();
    await w.pass(30 * 1000);
    assert.deepStrictEqual([w.by('400'), w.by('401'), w.posts().length], [0, 0, 2]);
});
test('somebody wrote there a hundred times and left: Discord is asked once who it is', async () => {
    const w = await world();
    for (let k = 0; k < 100; k++) w.write('400', TRAP, 'x', { unheard: true });
    w.members.delete('400');
    w.calls.length = 0;
    await w.start();
    await w.pass(MINUTE);
    assert.ok(w.count('GET member 400') <= 3, String(w.count('GET member 400')));
    assert.strictEqual(w.by('400'), 0);
    assert.match(field(w.post(), DECIDED), /not in the server any more/);
});
test('Discord does not say who somebody is: an official could be muted, so nothing happens until it does', async () => {
    const w = await world();
    w.write('400', TRAP, 'spam', { unheard: true }); w.write('300', TRAP, 'oops', { unheard: true });
    w.before = (call) => { if (call === 'GET member 300') throw lost(); };
    await w.start();
    await w.pass(30 * 1000);
    assert.strictEqual(w.by('300'), 1, 'not known whether this is an official: nothing happens yet');
    w.before = () => {};
    await w.pass(2 * MINUTE);
    assert.deepStrictEqual([w.by('400'), w.by('300'), w.posts().length, w.members.get('300').until], [0, 0, 1, 0]);
});
test('the connection broke and Discord does not send again what was missed: the trap is read within a minute', async () => {
    const w = await world();
    await w.pass(HOUR);
    w.write('400', TRAP, 'spam', { unheard: true });
    await w.pass(10 * MINUTE);
    assert.strictEqual(w.by('400'), 1);
    w.signIn();
    await w.pass(2 * MINUTE);
    assert.ok(w.members.get('400').until > w.now);
    assert.strictEqual(w.by('400'), 0);
});
test('let go, but their message in the trap could not be deleted: the next start does not catch them again. Nor one from last week', async () => {
    const w = await world();
    w.before = (call) => { if (/^(DELETE|BULK)/.test(call)) throw no(50013); };
    w.write('400', TRAP);
    await w.pass(MINUTE);
    await w.press('300', idOf(w.post(), 'free')).done;
    await w.pass(MINUTE);
    w.write('401', TRAP, 'old', { unheard: true, ago: 7 * DAY });
    await w.start();
    await w.pass(MINUTE);
    assert.deepStrictEqual([w.members.get('400').until, w.members.get('401').until, w.posts().length], [0, 0, 1]);
    w.before = () => {};
    await w.start();
    await w.pass(MINUTE);
    assert.deepStrictEqual([w.by('400'), w.by('401'), w.posts().length], [0, 0, 1], 'but it is tidied up');
});
test('Discord sends messages a minute late: they count by when they were written', async () => {
    const w = await world(), late = [];
    await w.pass(2 * HOUR);
    for (const where of [CHAT, TRAP, VOICE, THREAD]) late.push(w.write('400', where, 'spam', { unheard: true }));
    await w.pass(70 * 1000);
    for (const m of late.slice(0, 2)) w.hear(m);
    await w.pass(70 * 1000);
    for (const m of late.slice(2)) assert.strictEqual(w.hear(m), true);
    await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 0);
    assert.match(field(w.post(), DID), /Deleted 4 messages/);
});

// ── No answer is not a no ───────────────────────────────────────────────────

test('Discord is out for a moment: the mute and the deleting work a second later', async () => {
    const w = await world();
    let broken = true;
    w.before = (call) => { if (broken && /^(PATCH|DELETE|BULK)/.test(call)) throw lost(); };
    w.write('400', CHAT); w.write('400', TRAP);
    await w.pass(500);
    broken = false;
    await w.pass(10 * 1000);
    assert.ok(w.members.get('400').until > w.now);
    assert.strictEqual(w.by('400'), 0);
    assert.strictEqual(field(w.post(), FAILED), '');
    assert.match(w.toldTo('400')[0], /can't write/);
});
test('Discord is out for minutes: the bot keeps trying and says so, and what they write meanwhile goes too', async () => {
    const w = await world();
    let broken = true;
    w.before = (call) => { if (broken && /^(PATCH|DELETE|BULK)/.test(call)) throw lost(); };
    w.write('400', CHAT); w.write('400', TRAP);
    await w.pass(4 * MINUTE);
    assert.match(field(w.post(), FAILED), /not muted:\*\* no answer from Discord\. They can still write\. I keep trying\.\n.*2 messages not deleted in .*: no answer from Discord\. I keep trying\./);
    assert.ok(!w.cases()[0].done);
    for (const where of [VOICE, THREAD]) assert.strictEqual(w.write('400', where), true, 'still not muted');
    broken = false;
    await w.pass(8 * MINUTE);
    assert.ok(w.members.get('400').until > w.now);
    assert.strictEqual(w.by('400'), 0);
    assert.strictEqual(field(w.post(), FAILED), '');
    assert.match(field(w.post(), DID), /Muted until[\s\S]*Deleted 4 messages of the last hour, in 4 channels/);
    assert.ok(w.cases()[0].done);
    assert.strictEqual(w.toldTo('400').length, 1);
    const calls = w.calls.length;
    await w.pass(30 * MINUTE);
    assert.strictEqual(w.calls.length, calls, 'and then it is quiet');
});
test('Discord does not answer, and an official lets them go meanwhile: no try to mute them comes after that', async () => {
    const w = await world();
    w.before = (call) => { if (w.broken && call.startsWith('PATCH')) throw lost(); };
    w.broken = true;
    w.write('400', TRAP);
    await w.pass(30 * 1000);
    w.broken = false;
    let arrive;
    w.before = (call) => call === 'GET member 400' && !arrive && new Promise((r) => { arrive = r; });
    const pressed = w.press('300', idOf(w.post(), 'free'));
    await w.pass(5 * MINUTE);                                                   // tick() wants to try the mute again while the official waits
    assert.strictEqual(w.members.get('400').until, 0);
    arrive();
    await pressed.done;
    await w.pass(2 * HOUR);
    assert.strictEqual(w.members.get('400').until, 0);
    assert.match(field(w.post(), DECIDED), /thanks to <@300>/);
    assert.deepStrictEqual(ids(w.post()), []);
});
test('Discord does not answer, and an official uses !untimeout meanwhile: no try to mute them comes after that', async () => {
    const w = await world();
    w.before = (call) => { if (call.startsWith('PATCH')) throw lost(); };
    w.write('400', TRAP);
    await w.pass(30 * 1000);
    w.before = () => {};
    w.desk.lifted('400', '302');
    w.desk.lifted('401', '302');                                                // somebody who was never caught
    await w.pass(2 * HOUR);
    assert.strictEqual(w.members.get('400').until, 0);
    assert.match(field(w.post(), DECIDED), /thanks to <@302>/);
    assert.deepStrictEqual(ids(w.post()), []);
});
test('the mute takes longer than a minute: what they write until then goes, an hour of it at most', async () => {
    const w = await world();
    let arrive;
    w.before = (call) => call.startsWith('PATCH') && !arrive && new Promise((r) => { arrive = r; });
    w.write('400', TRAP);
    for (let k = 0; k < 6; k++) { await w.pass(30 * 1000); assert.strictEqual(w.write('400', k % 2 ? CHAT : VOICE), true); }
    await w.pass(HOUR);
    assert.strictEqual(w.write('400', CHAT, 'more than an hour later'), false);
    arrive();
    await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 1);
    assert.match(field(w.post(), DID), /Deleted 7 messages/);
});
test('stopped before the mute, and back after 90 seconds: what was written until the mute goes too', async () => {
    const w = await world();
    w.before = () => { w.gen = -1; };
    w.write('400', TRAP);
    await w.pass(1000);
    w.before = () => {};
    for (let k = 0; k < 6; k++) { await w.pass(15 * 1000); w.write('400', k % 2 ? CHAT : VOICE, 'spam', { unheard: true }); }
    w.gen = 100;
    await w.start();
    await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 0);
    assert.match(field(w.post(), DID), /Muted until[\s\S]*Deleted 7 messages/);
});
test('one message that Discord never lets anybody delete: the others in the same request go', async () => {
    const w = await world();
    w.write('400', CHAT, 'a'); w.write('400', CHAT, 'b'); w.write('400', CHAT, 'c');
    w.undeletable = [w.messages.get(CHAT)[1].id];
    w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.deepStrictEqual(w.messages.get(CHAT).map((m) => m.content), ['b']);
    assert.match(field(w.post(), DID), /Deleted 3 messages/);
    assert.match(field(w.post(), FAILED), /^🗑️ 1 message not deleted in <#1004>/);
    // A missing right is the same for every message, so they are not asked for one by one.
    w.calls.length = 0; w.undeletable = [];
    w.before = (call) => { if (/^(BULK|DELETE)/.test(call)) throw no(50013); };
    for (let k = 0; k < 20; k++) w.write('401', CHAT);
    w.write('401', TRAP);
    await w.pass(MINUTE);
    assert.strictEqual(w.count('BULK') + w.count('DELETE'), 2);
});

// ── They leave at once ──────────────────────────────────────────────────────

test('they left, and the bot is stopped while it still deletes: the rest goes after the restart', async () => {
    const w = await world();
    await w.pass(2 * HOUR);
    w.before = (call) => (/^(DELETE|BULK)/.test(call) ? FOREVER : undefined);
    for (const where of [CHAT, VOICE, THREAD, TRAP]) w.write('400', where);
    w.members.delete('400');
    await w.pass(10 * 1000);
    assert.match(field(w.post(), DECIDED), /not in the server any more/);
    assert.deepStrictEqual(ids(w.post()), [], 'over, so there is nothing to press');
    assert.match(field(w.post(), DID), /Still looking/, 'but it does not look finished');
    w.before = () => {};
    await w.start();
    await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 0);
    assert.match(field(w.post(), DID), /Deleted 4 messages/);
    assert.ok(w.cases()[0].shown);
});
test('they left, and deleting takes long or fails: the closed post still gets the right number and says what is left', async () => {
    const w = await world();
    await w.pass(2 * HOUR);
    w.before = async (call) => { if (/^(DELETE|BULK)/.test(call)) { await new Promise((r) => w.timers.push({ at: w.now + 20 * 1000, fn: r, n: 0 })); if (call.endsWith(VOICE)) throw no(50013); } };
    for (const where of [CHAT, VOICE, THREAD, TRAP]) w.write('400', where);
    w.members.delete('400');
    await w.pass(10 * 1000);
    assert.deepStrictEqual(ids(w.post()), []);
    await w.pass(MINUTE);
    assert.match(field(w.post(), DID), /Deleted 3 messages of the last hour, in 3 channels/);
    assert.match(field(w.post(), FAILED), /1 message not deleted in <#1005>: I don't have the right to\./);
});
test('they left, and what they wrote before arrives only then: it goes, in every channel', async () => {
    const w = await world();
    const late = [CHAT, TRAP].map((where) => w.write('400', where, 'spam', { unheard: true }));
    w.write('400', TRAP);
    w.members.delete('400');
    await w.pass(10 * 1000);
    for (const m of late) assert.strictEqual(w.hear(m), true);
    await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 0);
    assert.strictEqual(w.posts().length, 1);
});
test('they left, and come back after 20 seconds to do it again: a new mute, a new post, and everything goes', async () => {
    const w = await world();
    w.write('400', CHAT); w.write('400', TRAP);
    w.members.delete('400');
    await w.pass(20 * 1000);
    w.join('400');
    for (const where of [CHAT, VOICE, TRAP, THREAD]) w.write('400', where, 'second round');
    await w.pass(MINUTE);
    assert.ok(w.members.get('400').until > w.now);
    assert.strictEqual(w.by('400'), 0);
    assert.deepStrictEqual(w.posts().map((p) => ids(p).length), [0, 2]);
});
test('they left, and the list of bans cannot be read: the post says that they left, and nothing else about it', async () => {
    for (const error of [lost(), no(50013)]) {
        const w = await world();
        w.before = (call) => { if (call.startsWith('GET ban')) throw error; };
        w.write('400', TRAP);
        w.members.delete('400');
        await w.pass(MINUTE);
        assert.match(field(w.post(), DECIDED), /not in the server any more/);
        assert.deepStrictEqual([ids(w.post()), field(w.post(), FAILED)], [[], '']);
    }
});
test('somebody who was muted and left may come back: the closed post says until when they are muted, and how to end it', async () => {
    const w = await caught();
    const { until } = w.members.get('400');
    w.members.delete('400');
    const pressed = w.press('300', idOf(w.post(), 'free'));
    await pressed.done;
    await w.pass(MINUTE);
    const words = `If they come back before <t:${until / 1000}:f>, they are still muted. \`!untimeout\` ends that.`;
    assert.ok(field(w.post(), DECIDED).includes(words) && answer(pressed).includes(words), answer(pressed));

    const never = await world();                                                // gone before the mute: then it is not true
    never.write('400', TRAP);
    never.members.delete('400');
    await never.pass(MINUTE);
    assert.doesNotMatch(field(never.post(), DECIDED), /still muted/);
});

// ── Twice ───────────────────────────────────────────────────────────────────

test('a second slip within the hour: the new post counts only what was deleted for it', async () => {
    const w = await world();
    for (const where of [CHAT, CHAT, VOICE, THREAD, TRAP]) w.write('400', where);
    await w.pass(MINUTE);
    await w.press('300', idOf(w.post(), 'free')).done;
    await w.pass(10 * MINUTE);
    w.write('400', TRAP, 'again');
    await w.pass(MINUTE);
    assert.deepStrictEqual(w.posts().map((p) => /Deleted (\d+)/.exec(field(p, DID))[1]), ['5', '1']);
});
test('somebody else writes there in the same moment as a second slip: both messages go', async () => {
    const w = await caught();
    await w.pass(5 * MINUTE);
    w.members.get('400').until = 0;
    w.write('400', CHAT, 'spam again'); w.write('400', TRAP, 'spam again'); w.write('401', TRAP, 'another bot');
    await w.pass(MINUTE);
    assert.deepStrictEqual([w.by('400'), w.by('401')], [0, 0]);
    for (const p of w.posts()) assert.strictEqual(field(p, FAILED), '');
    for (const id of ['400', '401']) assert.ok(w.members.get(id).until > w.now);
});
test('let go by hand, they write there again, and Discord does not answer: they are caught once it does', async () => {
    const w = await caught();
    await w.pass(5 * MINUTE);
    w.members.get('400').until = 0;
    w.before = (call) => { if (call.startsWith('GET member')) throw lost(); };
    w.write('400', TRAP, 'again');
    await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 0);
    w.before = () => {};
    await w.pass(10 * MINUTE);
    assert.ok(w.members.get('400').until > w.now);
    assert.deepStrictEqual(w.posts().map((p) => ids(p).length), [0, 2]);
});
test('let go by hand, they write there again, Discord does not answer, and an official lets them go: they are not caught for it', async () => {
    const w = await caught();
    await w.pass(5 * MINUTE);
    w.members.get('400').until = 0;
    w.before = (call) => { if (call.startsWith('GET member')) throw lost(); };
    w.write('400', TRAP, 'again');
    await w.pass(MINUTE);
    w.before = () => {};
    await w.press('300', idOf(w.post(), 'free')).done;
    await w.pass(HOUR);
    assert.deepStrictEqual([w.members.get('400').until, w.by('400'), w.posts().length], [0, 0, 1]);
});
test('our clock is wrong, and Discord does not answer: a message from before the mute never becomes a new case', async () => {
    const w = await caught();
    w.before = (call) => { if (call.startsWith('GET member')) throw lost(); };
    w.write('400', TRAP, 'late');
    await w.pass(MINUTE);
    w.before = () => {};
    await w.pass(2 * HOUR);                                                     // looked at: they are still muted
    w.members.get('400').until = 0;
    await w.pass(2 * HOUR);
    assert.deepStrictEqual([w.members.get('400').until, w.by('400'), w.posts().length], [0, 0, 1]);
});
test('the bot looks at a case while its mute is on the way: the old answer does not close it', async () => {
    const w = await world();
    w.before = () => { w.gen = -1; };
    w.write('400', TRAP);
    await w.pass(1000);
    w.gen = 100;
    let arrive;
    // Asked before the mute, answered after it.
    w.before = (call) => (call.startsWith('PATCH') ? new Promise((r) => w.timers.push({ at: w.now + 1000, fn: r, n: 0 })) : undefined);
    w.after = (call) => (call === 'GET member 400' && !arrive ? new Promise((r) => { arrive = r; }) : undefined);
    w.messages.set(TRAP, []);
    await w.start();
    await w.pass(10 * 1000);
    assert.ok(w.members.get('400').until > w.now && arrive);
    arrive();
    await w.pass(MINUTE);
    assert.strictEqual(ids(w.post()).length, 2);
});

// ── What it says and what it remembers ──────────────────────────────────────

test('a text of 300 lines does not push the buttons out of sight', async () => {
    const { text, notes } = said('a\n'.repeat(149) + '\r\n \u2028\n' + 'b');
    assert.strictEqual(text, `${'a\n'.repeat(10)}…`);
    assert.deepStrictEqual(notes, ['The first 10 of 150 lines.']);
    assert.strictEqual(said('a\n\n\n\nb').text, 'a\nb');
    assert.deepStrictEqual(said(`${'x'.repeat(200)}\n`.repeat(20)).notes, ['The first 300 of 4,019 characters.']);
});
test('the private message does not claim what may not be true, and says what else is gone', async () => {
    const w = await world();
    w.before = (call) => { if (/^(DELETE|BULK)/.test(call)) throw no(50013); };
    w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.match(w.toldTo('400')[0], /I am deleting what you wrote there in the last hour/);
    assert.doesNotMatch(w.toldTo('400')[0], /are deleted/);
    assert.match(T.text.freed({ server: 'x', channelId: TRAP }), /!record[\s\S]*send it again/);
});
test('who wrote where is forgotten after an hour, also when nobody writes any more, and after a restart', async () => {
    const w = await world();
    for (const id of ['400', '401']) w.write(id, CHAT, 'hi');
    w.write('401', VOICE, 'hi', { unheard: true, ago: 50 * MINUTE });
    assert.strictEqual(w.desk.remembers(), 2);
    await w.pass(62 * MINUTE);
    assert.strictEqual(w.desk.remembers(), 0);

    w.write('401', CHAT, 'hi', { unheard: true, ago: 50 * MINUTE });
    await w.start();
    w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.ok(w.desk.remembers() >= 2, 'read back');
    await w.pass(11 * MINUTE);
    assert.strictEqual(w.desk.remembers(), 1, 'an hour after it was written, not after it was read');
});

// ── What is saved ───────────────────────────────────────────────────────────

test('what they wrote is saved only until the post is up, and in the end hardly anything is left, for 30 days', async () => {
    const w = await world();
    let atPost = null;
    w.before = (call) => { if (call === `POST ${OFFICE}`) atPost = w.saved; };
    w.write('400', TRAP, 'my secret words');
    await w.pass(MINUTE);
    assert.match(atPost, /my secret words/, 'a restart before the post must not lose it');
    assert.doesNotMatch(w.saved, /my secret words/);
    const pressed = w.press('300', idOf(w.post(), 'free'));
    await pressed.done;
    await w.pass(MINUTE);
    const [kase] = w.cases();
    assert.deepStrictEqual(Object.keys(kase).sort(), ['at', 'end', 'id', 'muted', 'post', 'shown', 'until', 'userId']);
    assert.deepStrictEqual({ userId: kase.userId, how: kase.end.how, by: kase.end.by }, { userId: '400', how: 'freed', by: '300' });
    assert.strictEqual(kase.post.messageId, w.post().id);
    await w.pass(29 * DAY);
    assert.strictEqual(w.cases().length, 1);
    await w.pass(2 * DAY);
    assert.deepStrictEqual(w.cases(), []);
});
test('an open case is never removed, and a damaged file is an empty one', async () => {
    const old = T.newCase('400', 0);
    assert.strictEqual(T.withoutOld({ cases: [old] }, 400 * DAY).cases.length, 1);
    const w = await world();
    w.saved = '"nonsense"';
    await w.start();
    assert.strictEqual(w.write('400', TRAP), true);
    assert.strictEqual(w.cases().length, 1);
});
test('the start names the rights that are missing, and a channel that is not there', async () => {
    const w = await world();
    logged.length = 0;
    w.lacks = ['BanMembers', 'ModerateMembers'];
    await w.start();
    await w.pass(1000);
    assert.ok(logged.includes(T.text.on('do-not-post-here', 0)));
    assert.ok(logged.some((l) => /missing Time out members, Ban members/.test(l)), logged.join('\n'));
});

// ── `!forget` ───────────────────────────────────────────────────────────────

/** What `!forget … real` does with this desk, in its order. Returns how many posts could not be changed. */
async function forget(w, userId, ms = MINUTE) {
    w.forgotten.set(userId, w.now);
    let left;
    const work = w.desk.removeMember(userId).then((n) => {
        w.forgotten.set(userId, w.now);
        w.clean = w.desk.replace(T.withoutMember(w.desk.state(), userId));
        left = n;
    });
    await w.pass(ms);
    await work;
    return left;
}
/** Caught, let go by 300, and the post says so. */
async function over(action = 'free') {
    const w = await caught();
    await w.press('300', idOf(w.post(), 'ban').replace('ban', action)).done;
    await w.pass(MINUTE);
    assert.ok(w.cases()[0].shown);
    w.calls.length = 0;
    return w;
}
/** Neither the number nor the name is saved, or on a post. */
const without = (w, id) => { for (const text of [w.saved, JSON.stringify(w.posts())]) assert.doesNotMatch(text, new RegExp(`(?<!\\d)${id}(?!\\d)`)); };

test('withoutMember: what is over goes, what is open stays, and what is not about them is the very same object', () => {
    const end = (by) => ({ how: 'freed', by, at: 5 }), post = (messageId) => ({ channelId: OFFICE, messageId });
    const open = { ...T.newCase('400', 1), muted: 1, post: post('91') }, mine = { id: '400-0', userId: '400', at: 0, until: 9, muted: 1, post: post('92'), end: end('300'), shown: true };
    const other = { ...mine, id: '401-0', userId: '401', post: post('93') }, unseen = { ...T.newCase('401', 2), post: post('94'), end: end('300') }, byNobody = { ...mine, id: '402-0', userId: '402', end: { how: 'banned', by: null, at: 5 } };
    const state = { cases: [mine, other, unseen, byNobody, open] }, copy = JSON.stringify(state);

    const member = T.withoutMember(state, '400');
    assert.deepStrictEqual(member.cases[0], { id: 'gone-92', until: 9, muted: 1, post: post('92'), end: end('removed'), shown: true, redo: true }, 'not the official either: the bot will not know this post any more');
    assert.deepStrictEqual(member.cases.slice(1).map((k, i) => k === state.cases[i + 1]), [true, true, true, true]);
    const official = T.withoutMember(member, '300');
    assert.deepStrictEqual(official.cases.map((k) => [k.end?.by, k.redo]), [['removed', true], ['removed', true], ['removed', true], [null, undefined], [undefined, undefined]]);
    assert.ok(!JSON.stringify(official).includes('"300"'));
    for (const [again, id] of [[member, '400'], [official, '300'], [official, '400'], [state, '999']]) assert.strictEqual(T.withoutMember(again, id), again, 'nothing to do: nothing changes');
    assert.strictEqual(JSON.stringify(state), copy, 'it changes nothing it was given');
    assert.strictEqual(T.withoutMember({ cases: [{ ...byNobody, userId: '400' }] }, '400').cases[0].end.by, null, 'nobody stays nobody');
    assert.strictEqual(T.accountsLately(T.withoutMember({ cases: [{ ...mine, at: 100 }] }, '400'), 100), 0);
});
test('forgotten after it is over: the case goes, and the post is written again without who it was and what they wrote', async () => {
    const w = await over(), did = field(w.post(), DID), decided = field(w.post(), DECIDED).replace('<@300>', 'an official');
    assert.strictEqual(await forget(w, '400'), 0);
    assert.deepStrictEqual(w.cases(), []);
    without(w, '400');
    const [embed] = w.post().embeds;
    assert.deepStrictEqual([embed.description, embed.fields.map((f) => f.name)], ['🧹 The bot has deleted who it was, and what they wrote.', [DID, DECIDED]]);
    assert.deepStrictEqual([field(w.post(), DID), field(w.post(), DECIDED), ids(w.post())], [did, decided, []], 'the rest of it stays');
    assert.deepStrictEqual([w.count('PATCH'), w.count('POST'), w.count('EDIT'), w.members.get('400').until], [0, 0, 1, 0]);
    await w.start();
    await w.pass(2 * HOUR);
    assert.deepStrictEqual([w.count('EDIT'), w.count('PATCH'), w.posts().length], [1, 0, 1], 'and that was all');
});
test('forgotten while the case is open: the case, the mute, the post and its buttons stay as they are', async () => {
    const w = await caught(), post = JSON.stringify(w.post()), was = w.saved, { until } = w.members.get('400');
    w.calls.length = 0;
    assert.strictEqual(await forget(w, '400'), 0);
    assert.deepStrictEqual([w.saved, JSON.stringify(w.post()), w.members.get('400').until, w.calls], [was, post, until, []]);
    await w.press('300', idOf(w.post(), 'free')).done;
    await w.pass(MINUTE);
    assert.match(field(w.post(), DECIDED), /thanks to <@300>/, 'the officials can still decide');
    assert.strictEqual(await forget(w, '400'), 0);
    assert.deepStrictEqual(w.cases(), [], 'and then it goes');
    without(w, '400');
});
test('banned, and then forgotten: they stay banned', async () => {
    const w = await over('yes');
    await forget(w, '400');
    without(w, '400');
    assert.deepStrictEqual([w.bans.has('400'), field(w.post(), DECIDED).split('\n')[0]], [true, '🔨 Banned by an official. Their messages of the last day are deleted too.']);
});
test('they left while they were muted, and are forgotten: coming back does not end the mute, and the post still says until when', async () => {
    const w = await caught(), { until } = w.members.get('400');
    w.members.delete('400');
    await w.pass(2 * HOUR);
    await forget(w, '400');
    without(w, '400');
    assert.match(field(w.post(), DECIDED), new RegExp(`If they come back before <t:${until / 1000}:f>, they are still muted`));
    w.join('400'); w.members.get('400').until = until;
    await w.pass(DAY);
    assert.deepStrictEqual([w.members.get('400').until, w.count('PATCH')], [until, 1]);
});
test('NEVER TWICE: let go and forgotten, and their message in the trap could not be deleted. The next start only deletes it', async () => {
    const w = await world();
    w.before = (call) => { if (/^(DELETE|BULK)/.test(call)) throw no(50013); };
    w.write('400', TRAP);
    await w.pass(MINUTE);
    await w.press('300', idOf(w.post(), 'free')).done;
    await w.pass(MINUTE);
    await forget(w, '400');
    for (const works of [false, true]) {
        if (works) w.before = () => {};
        await w.start();
        await w.pass(MINUTE);
        assert.deepStrictEqual([w.members.get('400').until, w.posts().length, w.cases().length, w.by('400')], [0, 1, 0, works ? 0 : 1]);
    }
    assert.strictEqual(w.write('400', TRAP, 'again'), true);
    await w.pass(MINUTE);
    assert.deepStrictEqual([w.members.get('400').until > w.now, w.cases().length, w.posts().length], [true, 1, 2], 'what they write there afterwards is treated like anybody\'s');
});
test('NEVER TWICE: an old "Yes, ban" of a case that was decided and forgotten bans nobody', async () => {
    const w = await over(), yes = `tc:yes:400-${T.parseId(`tc:ban:${w.cases()[0].id}`).at.toString(36)}`;
    await forget(w, '400');
    for (const id of [yes, yes.replace('yes', 'free'), yes.replace('yes', 'ban')]) {
        const pressed = w.press('300', id);
        await pressed.done;
        assert.match(answer(pressed), /The bot has deleted this case, so its buttons do nothing any more\. `!ban @user` and `!untimeout @user` still work\./);
    }
    await w.pass(MINUTE);
    assert.deepStrictEqual([w.bans.size, w.count('PATCH'), w.cases()], [0, 0, []]);
});
test('an official is forgotten: what they decided stays, on the post and in the file, without them', async () => {
    for (const [action, line] of [['free', '✅ They can write again, thanks to an official.'], ['yes', '🔨 Banned by an official. Their messages of the last day are deleted too.']]) {
        const w = await over(action), before = w.post().embeds[0];
        assert.strictEqual(await forget(w, '300'), 0);
        without(w, '300');
        const [after] = w.post().embeds, [kase] = w.cases();
        assert.strictEqual(field(w.post(), DECIDED).split('\n')[0], line);
        assert.deepStrictEqual([after.description, after.fields.slice(0, 2)], [before.description, before.fields.slice(0, 2)], 'who it was about stays');
        assert.deepStrictEqual(Object.keys(kase).sort(), ['at', 'end', 'id', 'muted', 'post', 'shown', 'until', 'userId']);
        const late = w.press('301', `tc:ban:${kase.id}`);
        await late.done;
        assert.ok(answer(late).startsWith('An official was faster. '), answer(late));
    }
});
test('the member and the official who decided it are both forgotten, in either order', async () => {
    for (const order of [['400', '300'], ['300', '400']]) for (const fails of [false, true]) {
        const w = await over();
        if (fails) w.before = (call) => { if (call.startsWith('EDIT')) throw lost(); };
        for (const id of order) assert.strictEqual(await forget(w, id), fails ? 1 : 0);
        w.before = () => {};
        await w.pass(2 * HOUR);
        for (const id of order) without(w, id);
        assert.match(field(w.post(), DECIDED), /thanks to an official/);
        assert.deepStrictEqual(w.cases(), []);
    }
});
test('the member is forgotten while the post is being written again without the official: neither is on it in the end', async () => {
    const w = await over();
    let arrive;
    w.before = (c) => c.startsWith('EDIT') && !arrive && new Promise((r) => { arrive = r; });
    const first = w.desk.removeMember('300');
    await w.pass(1000);
    const second = w.desk.removeMember('400');
    await w.pass(1000);
    arrive();
    await w.pass(MINUTE);
    await first;
    assert.deepStrictEqual([await second, w.count('EDIT'), w.cases()], [0, 2, []]);
    for (const id of ['300', '400']) without(w, id);
});
test('an official decides about somebody else while they are being forgotten: that is waited for as well', async () => {
    const w = await over();
    w.write('401', TRAP);
    await w.pass(MINUTE);
    const [post] = w.posts().slice(-1);
    let arrive, unmuted;
    w.before = (c) => (c.startsWith('EDIT') && !arrive && new Promise((r) => { arrive = r; })) || (c.startsWith('PATCH') && new Promise((r) => { unmuted = r; }));
    let done = false;
    const work = w.desk.removeMember('300').then(() => { done = true; });
    await w.pass(1000);
    const pressed = w.press('300', idOf(post, 'free'), post);
    await w.pass(1000);
    arrive();
    await w.pass(1000);
    assert.ok(unmuted && !done, 'it waits for the second one');
    unmuted();
    await w.pass(MINUTE);
    await Promise.all([work, pressed.done]);
    without(w, '300');
    assert.deepStrictEqual(w.cases().map((k) => [k.end.by, k.redo]), [['removed', undefined], ['removed', undefined]]);
});
test('the bot is just writing the name of an official on a post when they are forgotten: it is written once more', async () => {
    const w = await caught(), arrive = {}, slowly = (what) => new Promise((r) => { arrive[what] = r; });
    w.before = (c) => (c.startsWith('DELETE') ? slowly('delete') : null);
    w.write('401', TRAP);
    await w.pass(MINUTE);
    const [a, b] = w.posts();
    w.before = (c) => { if (c.startsWith('EDIT')) throw lost(); };
    for (const post of [a, b]) await w.press('300', idOf(post, 'free')).done;
    // It waits for what is still to be deleted in the second case. Meanwhile the next try with the first post goes out, with the name.
    const work = w.desk.removeMember('300');
    await w.pass(1000);
    w.before = (c) => (c.startsWith('EDIT') && c.includes(a.id) && !arrive.edit ? slowly('edit') : null);
    await w.pass(10 * MINUTE);
    assert.deepStrictEqual(Object.keys(arrive), ['delete', 'edit']);
    arrive.delete();
    assert.strictEqual(await work, 1);
    arrive.edit();
    await w.pass(2 * MINUTE);
    without(w, '300');
    assert.deepStrictEqual(w.cases().map((k) => [k.end.by, k.shown, k.redo]), [['removed', true, undefined], ['removed', true, undefined]]);
});
test('a post that cannot be changed for more than 30 days is not given up: it still shows who it was', async () => {
    const w = await over();
    w.before = (call) => { if (call.startsWith('EDIT')) throw lost(); };
    assert.strictEqual(await forget(w, '400'), 1);
    await w.pass(31 * DAY);
    w.before = () => {};
    await w.pass(2 * HOUR);
    without(w, '400');
    assert.deepStrictEqual(w.cases(), []);
});
test('Discord does not take the change: it is counted, and tried again until it works, also after a restart', async () => {
    for (const restart of [false, true]) {
        const w = await over();
        w.before = (call) => { if (call.startsWith('EDIT')) throw lost(); };
        assert.strictEqual(await forget(w, '400'), 1);
        assert.ok(!w.saved.includes('400'), 'the file has only where the post is');
        await w.pass(10 * MINUTE);
        w.before = () => {};
        if (restart) await w.start();
        await w.pass(HOUR);
        without(w, '400');
        assert.deepStrictEqual(w.cases(), []);
    }
});
test('it does not wait for the next try of the bot: typing it again tries at once', async () => {
    const w = await over();
    w.before = (call) => { if (call.startsWith('EDIT')) throw lost(); };
    await forget(w, '400');
    await w.pass(3 * HOUR);
    w.before = () => {};
    assert.strictEqual(await forget(w, '400', 0), 0);
    without(w, '400');
});
test('the post was deleted by hand: there is nothing to change, and nothing is left', async () => {
    const w = await over();
    w.messages.set(OFFICE, []);
    assert.strictEqual(await forget(w, '400'), 0);
    assert.deepStrictEqual(w.cases(), []);
});
test('an official is forgotten in the middle of a press: it ends first, and does not bring them back', async () => {
    for (const [action, call] of [['free', 'PATCH'], ['yes', 'BAN']]) {
        const w = await caught(), id = idOf(w.post(), 'ban').replace('ban', action);
        let arrive;
        w.before = (c) => c.startsWith(call) && new Promise((r) => { arrive = r; });
        const pressed = w.press('300', id);
        await w.pass(1000);
        w.forgotten.set('300', w.now);
        let done = false;
        const work = w.desk.removeMember('300').then(() => { done = true; });
        await w.pass(1000);
        assert.ok(arrive && !done, 'it waits');
        arrive();
        await w.pass(MINUTE);
        await Promise.all([work, pressed.done]);
        without(w, '300');
        assert.match(field(w.post(), DECIDED), /an official/);
    }
});
test('…also when it was `!untimeout`', async () => {
    const w = await caught();
    let arrive;
    w.before = (c) => c.startsWith('PATCH') && new Promise((r) => { arrive = r; });
    const typed = w.untimeout('400', '302');
    await w.pass(1000);
    const work = w.desk.removeMember('302');
    await w.pass(1000);
    arrive();
    await w.pass(MINUTE);
    await Promise.all([work, typed]);
    without(w, '302');
    assert.match(field(w.post(), DECIDED), /thanks to an official/);
});
test('it is over, but the bot is still at it: that ends first, and then the case goes', async () => {
    const w = await caught();
    let arrive;
    w.before = (c) => c.startsWith('EDIT') && !arrive && new Promise((r) => { arrive = r; });
    await w.press('300', idOf(w.post(), 'free')).done;
    await w.pass(1000);
    assert.ok(arrive && !w.cases()[0].shown);
    const work = w.desk.removeMember('400');
    await w.pass(1000);
    arrive();
    await w.pass(MINUTE);
    assert.strictEqual(await work, 0);
    assert.deepStrictEqual(w.cases(), []);
    without(w, '400');
});
test('it is over, but Discord does not let the post say so: the case stays until it does, with its buttons, and nothing is done twice', async () => {
    const w = await caught();
    w.before = (c) => { if (c.startsWith('EDIT')) throw lost(); };
    await w.press('300', idOf(w.post(), 'free')).done;
    await w.pass(MINUTE);
    await forget(w, '400');
    assert.deepStrictEqual([w.cases().length, w.cases()[0].userId, T.isOver(w.cases()[0])], [1, '400', false]);
    const again = w.press('301', idOf(w.post(), 'ban').replace('ban', 'yes'));
    await again.done;
    assert.match(answer(again), /^<@300> was faster/);
    assert.strictEqual(w.bans.size, 0);
    w.before = () => {};
    assert.strictEqual(await forget(w, '400'), 0);
    assert.deepStrictEqual(w.cases(), []);
    without(w, '400');
});
test('somebody else is caught while one is forgotten: their case goes on, and is saved as it is', async () => {
    const w = await over();
    let arrive;
    w.before = (c) => c.startsWith('PATCH member 401') && new Promise((r) => { arrive = r; });
    w.write('401', TRAP, 'I am <@400>, m4oo');
    await w.pass(2000);
    await forget(w, '400', 0);
    // What !forget does with a tag in what is not on the post yet: a new object in the place of the case that is being worked on.
    const { cases } = w.desk.state();
    assert.strictEqual(w.desk.replace({ cases: cases.map((k) => (k.said ? { ...k, said: { ...k.said, text: 'I am a member, m4oo' } } : k)) }), true);
    arrive();
    await w.pass(MINUTE);
    const [kase] = w.cases();
    assert.deepStrictEqual([w.cases().length, kase.userId, Boolean(kase.muted), kase.done, kase.said], [1, '401', true, true, undefined]);
    assert.ok(w.members.get('401').until > w.now);
    assert.match(JSON.stringify(w.posts().at(-1)), /I am a member, m4oo[\s\S]*Muted until/);
    assert.ok(!w.saved.includes('400'));
});
test('a clean state that cannot be saved: replace() says so, and it is saved later', async () => {
    const w = await over();
    w.saves = false;
    await forget(w, '400');
    assert.strictEqual(w.clean, false);
    assert.ok(w.saved.includes('400'));
    w.saves = true;
    await w.pass(2 * MINUTE);
    assert.deepStrictEqual(w.cases(), []);
});
test('switched off after it was used: posts are still written again, cases still go after 30 days, and nobody is muted', async () => {
    const w = await over();
    w.before = (call) => { if (call.startsWith('EDIT')) throw lost(); };
    await w.start({ channelId: null });
    assert.strictEqual(await forget(w, '300'), 1);
    w.before = () => {};
    await w.pass(HOUR);
    without(w, '300');
    assert.strictEqual(w.write('400', TRAP), false);
    await w.pass(31 * DAY);
    assert.deepStrictEqual([w.cases(), w.count('PATCH')], [[], 0]);
});

(async () => {
    const only = process.argv[2];
    let failed = 0, run = 0;
    for (const k of ['log', 'warn', 'error']) console[k] = (...args) => logged.push(args.join(' '));
    for (const [name, fn] of tests) {
        if (only && !name.includes(only)) continue;
        run++;
        try { await fn(); real.log(`  ✓ ${name}`); }
        catch (e) { failed++; real.error(`  ✗ ${name}\n    ${only ? e.stack : e.message}`); }
    }
    real.log(failed ? `\n${failed} failed` : `\nAll ${run} passed`);
    process.exit(failed ? 1 : 0);
})();
process.on('unhandledRejection', (e) => { real.error(`  ✗ a rejection nobody handled: ${e && e.stack}`); process.exit(1); });
