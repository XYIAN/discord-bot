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
function world() {
    const w = {
        now: Date.parse('2026-12-23T12:00:00Z'), seq: 0, timers: [], calls: [], saved: null, saves: true, log: [], out: new Set(), office: ['300', '301', '302'], admins: ['300', '301'],
        members: new Map(), bans: new Set(), messages: new Map(PLACES.map((id) => [id, []])), closedChats: new Set(),
        /** What happens before Discord does something, and before its answer arrives. A test refuses, delays or loses things here. */
        before: () => {}, after: () => {}, dead: false,
    };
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
    w.start = ({ channelId = TRAP, ready = true, id = TRAP } = {}) => {
        w.gen = (w.gen || 0) + 1;
        const gen = w.gen, on = {};
        w.timers = [];
        const asMember = (userId) => ({ id: userId, user: { id: userId, username: `m${userId}`, tag: `m${userId}` }, joinedTimestamp: w.members.get(userId).joined, communicationDisabledUntilTimestamp: w.members.get(userId).until });
        const guild = {
            id: SERVER, name: 'our_server',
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
                    return request(gen, `GET ${channelId}`, () => { const after = BigInt(query.get('after')); return at(channelId).filter((m) => BigInt(m.id) > after).slice(0, 100).reverse(); });
                },
                delete: (route) => { const [, , channelId, , mid] = route.split('/'); return request(gen, `DELETE ${channelId}`, () => { const all = at(channelId), i = all.findIndex((m) => m.id === mid); if (i < 0) throw no(10008, 'Unknown Message', 404); all.splice(i, 1); }); },
                post: (route, { body }) => { const channelId = route.split('/')[2]; assert.ok(body.messages.length >= 2 && body.messages.length <= 100); return request(gen, `BULK ${channelId}`, () => { w.messages.set(channelId, at(channelId).filter((m) => !body.messages.includes(m.id))); }); },
            },
            users: { cache: new Map(), fetch: (userId) => request(gen, `GET user ${userId}`, () => ({ id: userId, username: `m${userId}` })), createDM: (userId) => request(gen, `OPEN ${userId}`, () => chatWith(userId)) },
            channels: {
                cache: new Map(PLACES.map((channel) => [channel, { id: channel, guildId: SERVER, isTextBased: () => true, get lastMessageId() { return w.last?.[channel] || w.messages.get(channel)?.at(-1)?.id || null; } }])),
                fetch: async (channelId) => ({ id: channelId, send: (p) => request(gen, `POST ${channelId}`, () => send(channelId, p)), messages: {
                    fetch: ({ message }) => request(gen, `GET ${channelId}/${message}`, () => { const m = at(channelId).find((x) => x.id === message); if (!m) throw no(10008, 'Unknown Message', 404); return { embeds: m.embeds.map((e) => ({ toJSON: () => ({ type: 'rich', ...JSON.parse(JSON.stringify(e)) }) })) }; }),
                    edit: (mid, p) => request(gen, `EDIT ${channelId}`, () => { const m = at(channelId).find((x) => x.id === mid); if (!m) throw no(10008, 'Unknown Message', 404); assert.strictEqual(typeof p.content, 'string'); Object.assign(m, shown(p)); }),
                } }),
            },
        };
        const log = async (text) => { if (alive(gen)) w.log.push(text); };
        const canBan = (userId) => w.admins.includes(userId);
        w.client = client;
        w.desk = createTrapChannel({
            client, channelId: channelId && id, state: w.saved && JSON.parse(w.saved), save: (s) => { if (!alive(gen) || !w.saves) return false; w.saved = JSON.stringify(s); return true; },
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
            unmute: async ({ target, by }) => { await guild.members.edit(target.id, {}); await log(`Timeout lifted ${target.id} by ${by.id}`); },
            whoMay: { ban: 'ROLES THAT BAN', untimeout: 'ROLES THAT UNMUTE' },
            now: () => w.now, later: (fn, ms) => { if (alive(gen)) w.timers.push({ at: w.now + ms, fn, n: ++w.seq }); },
        });
        if (ready) on.shardReady();
        w.desk.start();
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
    /** Somebody writes. Returns whether the bot is done with it, so that nothing else may happen. `unheard`: before the bot listened. */
    w.write = (userId, channelId, content = 'free nitro https://evil.example/x', { unheard = false, bot = false, webhookId = null, ago = 0, ...more } = {}) => {
        const m = { id: w.id(w.now - ago), channel_id: channelId, author: { id: userId, bot, username: `m${userId}` }, content, at: w.now - ago, ...(webhookId ? { webhook_id: webhookId } : {}) };
        w.messages.get(channelId).push(m);
        if (unheard) return undefined;
        const thread = { [THREAD]: CHAT, [TRAP_THREAD]: TRAP }[channelId];
        return w.desk.message({ id: m.id, channelId, guildId: SERVER, channel: { isThread: () => Boolean(thread), parentId: thread || 'a category' }, author: m.author, content, webhookId, member: { joinedTimestamp: w.members.get(userId)?.joined }, attachments: new Map(), stickers: new Map(), messageSnapshots: new Map(), poll: null, ...more });
    };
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
    w.start();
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
test('the longest post fits into Discord, whatever went wrong', () => {
    const many = Array.from({ length: 60 }, (_, k) => String(10n ** 17n + BigInt(k)));
    const problems = { mute: 'x'.repeat(100), dm: 'y'.repeat(100), read: many, restart: true, save: true, erase: Object.fromEntries(many.map((id, k) => [id, { n: 3, why: `reason ${k}` }])) };
    const p = T.post({ ...T.newCase('400', 1), raid: 1234, said: said('`'.repeat(5000), { poll: {}, messageSnapshots: new Map([['1', { content: '' }]]) }), problems }, { username: '_'.repeat(32), joined: 1 });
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
    const w = world();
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
        const w = world();
        assert.strictEqual(w.write('400', where, content, more), true);
        await w.pass(MINUTE);
        assert.ok(w.members.get('400').until > w.now);
        assert.strictEqual(w.by('400'), 0);
        w.post();
    }
});
test('officials, bots and webhooks: the message goes, one line in #debug-logs, and nothing else happens', async () => {
    for (const [userId, more] of [['300', {}], ['777', { bot: true }], ['778', { webhookId: '778' }]]) {
        const w = world();
        assert.strictEqual(w.write(userId, TRAP, 'hello', more), true);
        await w.pass(MINUTE);
        assert.strictEqual(w.by(userId), 0);
        assert.strictEqual(w.log.length, 1);
        assert.match(w.log[0], new RegExp(`\\*\\*m${userId}\\*\\* \\(${userId}\\) wrote in the trap channel.*only deleted the message`));
        assert.deepStrictEqual([w.count('PATCH'), w.posts().length, w.cases().length, w.toldTo(userId).length], [0, 0, 0, 0]);
    }
});
test('an official whose message cannot be deleted: the line says so. A flood is one line a minute', async () => {
    const w = world();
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
    const w = world();
    assert.strictEqual(w.write(ELDER, TRAP, T.notice().content, { bot: true }), true);
    await w.pass(MINUTE);
    assert.deepStrictEqual([w.by(ELDER), w.log.length], [1, 0]);
});
test('without a channel id nothing happens at all, and the start says so in one line', async () => {
    const w = world();
    logged.length = 0;
    w.calls.length = 0;
    w.start({ channelId: null });
    for (const where of [TRAP, CHAT]) assert.strictEqual(w.write('400', where), false);
    await w.pass(3 * HOUR);
    assert.deepStrictEqual(w.calls, []);
    assert.deepStrictEqual(w.cases(), []);
    assert.deepStrictEqual(logged, [T.text.off()]);
});
test('a message that breaks something: nothing is thrown, and a normal one is still answered', () => {
    const w = world(), broken = (channelId) => w.desk.message({ id: 'no number', guildId: SERVER, channelId, author: { id: '400' } });
    logged.length = 0;
    assert.deepStrictEqual([broken(CHAT), broken(TRAP), logged.length], [false, true, 2]);
});
test('a private message to the bot is not looked at', () => {
    const w = world();
    assert.strictEqual(w.desk.message({ id: w.id(), guildId: null, channelId: TRAP, author: { id: '400' } }), false);
});

// ── When something does not work ────────────────────────────────────────────

test('the mute is refused: the rest happens, the post says it, and the private message does not claim it', async () => {
    const w = world();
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
    const w = world();
    w.before = (call) => { if (call === `BULK ${CHAT}` || call === `DELETE ${CHAT}`) throw no(50013); };
    w.write('400', CHAT); w.write('400', CHAT); w.write('400', VOICE); w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 2);
    assert.match(field(w.post(), DID), /Deleted 2 messages of the last hour, in 2 channels/);
    assert.strictEqual(field(w.post(), FAILED), `🗑️ 2 messages not deleted in <#${CHAT}>: I don't have the right to.`);
    assert.ok(w.members.get('400').until > w.now);
});
test('private messages are closed: the post says so, and it is not tried again', async () => {
    const w = world();
    w.closedChats.add('400');
    w.write('400', TRAP);
    await w.pass(3 * HOUR);
    assert.match(field(w.post(), FAILED), /no private message: they take no private messages from me/);
    assert.strictEqual(w.count('POST 5400'), 1);
});
test('everything is refused at the same time: there is still one post, with both buttons', async () => {
    const w = world();
    w.before = (call) => { if (!call.startsWith('POST 10')) throw no(50013); };
    w.write('400', CHAT); w.write('400', TRAP);
    await w.pass(3 * HOUR);
    for (const what of [/not muted/, /2 messages not deleted/, /could not look for more/, /no private message/]) assert.match(field(w.post(), FAILED), what);
    assert.strictEqual(ids(w.post()).length, 2);
});
test('Discord does not answer the mute: messages go all the same, the post is there after seconds, and is corrected later', async () => {
    const w = world();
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
        const w = world();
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
    const w = world();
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
    const w = world();
    w.before = (call) => { if (call === `POST ${OFFICE}`) throw no(50001, 'Missing Access'); };
    w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.strictEqual(w.post().channel_id, DEBUG);
    await w.press('300', idOf(w.post(), 'free'), { on: w.post().id }).done;
    await w.pass(MINUTE);
    assert.deepStrictEqual(ids(w.post()), []);
});
test('the disk does not take it: the bot goes on, says so, and saves later', async () => {
    const w = world();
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
    const w = world();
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
    const w = world();
    w.write('400', TRAP, '', { attachments: new Map([['1', {}]]) }); w.write('400', TRAP, 'buy now');
    await w.pass(MINUTE);
    assert.match(field(w.post(), 'What they wrote'), /buy now[\s\S]*1 picture or file/);
});
test('messages in other channels are only taken away in the same minute, not for the seven days', async () => {
    const w = world();
    w.before = (call) => { if (call.startsWith('PATCH')) throw no(50013); };
    w.write('400', TRAP);
    await w.pass(2 * MINUTE);
    assert.strictEqual(w.write('400', CHAT), false);
    await w.pass(MINUTE);
    assert.strictEqual(w.by('400'), 1);
});
test('twenty accounts at once: twenty mutes and posts, and one line about a raid, on the newest post', async () => {
    const w = world();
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
    const w = world(), times = [];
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
        const w = world();
        for (let k = 0; k < n; k++) { w.join(String(500 + k)); w.write(String(500 + k), TRAP); await w.pass(gap); }
        await w.pass(MINUTE);
        assert.strictEqual(w.posts().some((p) => /raid/.test(p.content)), line, `${n} accounts, ${gap}`);
    }
});

// ── The buttons ─────────────────────────────────────────────────────────────

/** A caught account, with its post up. */
async function caught(w = world()) {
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
    const w = world();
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
    w.start();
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
        w.start();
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
    const w = world();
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
    const w = world();
    w.write('400', CHAT, 'spam', { unheard: true, ago: 30 * MINUTE }); w.write('400', VOICE, 'spam', { unheard: true, ago: 20 * MINUTE }); w.write('400', CHAT, 'old', { unheard: true, ago: 61 * MINUTE });
    w.write('401', CHAT, 'normal', { unheard: true, ago: 10 * MINUTE });
    w.write('401', QUIET, 'long ago', { unheard: true, ago: 5 * HOUR });
    w.messages.get(CHAT).sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
    w.start();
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
    const w = world();
    for (let k = 0; k < 250; k++) w.write(k % 5 ? '401' : '400', CHAT, 'x', { unheard: true });
    w.start();
    w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.deepStrictEqual([w.by('400'), w.by('401')], [0, 200]);
});
test('a channel with more messages than the bot looks through is named on the post', async () => {
    const w = world();
    for (let k = 0; k < 1001; k++) w.write('401', CHAT, 'x', { unheard: true });
    w.start();
    w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.strictEqual(field(w.post(), FAILED), `🔎 I could not look for more of their messages in <#${CHAT}>.`);
});
test('a channel that cannot be read is named on the post, and the others are cleaned', async () => {
    const w = world();
    for (const where of [CHAT, HIDDEN]) w.write('400', where, 'spam', { unheard: true, ago: MINUTE });
    w.start();
    w.before = (call) => { if (call === `GET ${HIDDEN}`) throw no(50001, 'Missing Access'); };
    w.write('400', TRAP);
    await w.pass(MINUTE);
    assert.strictEqual(field(w.post(), FAILED), `🔎 I could not look for more of their messages in <#${HIDDEN}>.`);
    assert.strictEqual(w.by('400'), 1);
});
test('looking takes long: the post does not wait for it, and gets the right numbers afterwards', async () => {
    const w = world();
    w.write('400', CHAT, 'spam', { unheard: true, ago: MINUTE });
    w.start();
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
    const w = world();
    await w.pass(5 * HOUR);
    w.write('400', CHAT, 'missed', { unheard: true, ago: MINUTE });
    w.client.on = null;
    const calls = w.calls.length;
    w.write('401', TRAP); await w.pass(MINUTE);
    assert.strictEqual(w.calls.slice(calls).filter((c) => c === `GET ${CHAT}`).length, 0);
    w.start();                                                                  // the same signal as at a start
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
    const steps = world();
    steps.write('400', CHAT); steps.write('400', VOICE); steps.write('400', TRAP);
    await steps.pass(MINUTE);
    allDone(steps, 'without a restart');
    const total = steps.calls.length;
    assert.ok(total >= 6, `only ${total} requests`);
    for (const moment of ['before', 'after']) for (let k = 1; k <= total; k++) for (const down of [0, 20 * MINUTE]) {
        const w = world();
        let n = 0, stopped = null;
        w[moment] = (call) => { if (++n === k) { stopped = call; w.gen = -1; } };
        w.write('400', CHAT); w.write('400', VOICE); w.write('400', TRAP);
        await w.pass(MINUTE);
        assert.ok(stopped, `request ${k} never came`);
        w[moment] = () => {};
        w.now += down;
        w.gen = 100;
        w.start();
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
        w.start();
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
    const w = world();
    w.before = () => { w.gen = -1; };
    w.write('400', TRAP);
    await w.pass(1000);
    w.before = () => {};
    w.now += 8 * DAY;
    w.gen = 100;
    w.calls.length = 0;
    w.start();
    await w.pass(3 * MINUTE);
    assert.deepStrictEqual([w.count('PATCH'), w.members.get('400').until, w.toldTo('400').length], [0, 0, 0]);
    assert.match(field(w.post(), DECIDED), /7 days are over/);
    assert.deepStrictEqual(ids(w.post()), []);
});
test('caught while the bot is still starting: start() does not do it a second time', async () => {
    const w = world();
    w.write('400', TRAP);
    w.desk.start();
    await w.pass(MINUTE);
    assert.deepStrictEqual([w.count('PATCH'), w.posts().length, w.toldTo('400').length], [1, 1, 1]);
});

// ── What is saved ───────────────────────────────────────────────────────────

test('what they wrote is saved only until the post is up, and in the end hardly anything is left, for 30 days', async () => {
    const w = world();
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
    assert.deepStrictEqual(Object.keys(kase).sort(), ['at', 'end', 'id', 'post', 'shown', 'userId']);
    assert.deepStrictEqual({ userId: kase.userId, how: kase.end.how, by: kase.end.by }, { userId: '400', how: 'freed', by: '300' });
    assert.strictEqual(kase.post.messageId, w.post().id);
    await w.pass(29 * DAY);
    assert.strictEqual(w.cases().length, 1);
    await w.pass(2 * DAY);
    assert.deepStrictEqual(w.cases(), []);
});
test('an open case is never removed, and a damaged file is an empty one', () => {
    const old = T.newCase('400', 0);
    assert.strictEqual(T.withoutOld({ cases: [old] }, 400 * DAY).cases.length, 1);
    const w = world();
    w.saved = '"nonsense"';
    w.start();
    assert.strictEqual(w.write('400', TRAP), true);
    assert.strictEqual(w.cases().length, 1);
});
test('the start names the rights that are missing, and a channel that is not there', async () => {
    const w = world();
    logged.length = 0;
    w.lacks = ['BanMembers', 'ModerateMembers'];
    w.start();
    await w.pass(1000);
    assert.ok(logged.includes(T.text.on(0)));
    assert.ok(logged.some((l) => /missing Time out members, Ban members/.test(l)), logged.join('\n'));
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
