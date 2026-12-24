'use strict';

// One life of the REAL bot.js in a process of its own, for test/all-features.bot.test.js. Only on the branch try/all-six.
//   node whole-bot.js <file with the job as JSON>
//
// Two things are made up. TIME: every timer and every Date goes by a clock of our own, so days pass in seconds and two
// runs meet the same minutes. DISCORD: packets go in the way the gateway sends them, and every request of the real
// discord.js is answered here and written down. So two versions of the bot can be compared by what they really asked for.
//
// job: { root, server, scene, from, to, latency, world, out, map }   root: a folder with bot/ in it, prepared by the test.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const at = (...p) => path.join(job.root, 'bot', ...p);
process.chdir(job.root);                                            // so that no .env is read
Object.assign(process.env, { OPENAI_API_KEY: 'test', DISCORD_TOKEN: 'test', OWNER_ID: job.owner, PORT: '0', CONTRIBUTORS: job.contributors || '' });

// The same "random" numbers in every run.
let dice = 1;
Math.random = () => { dice = (dice * 48271) % 2147483647; return dice / 2147483647; };
const crypto = require('crypto');
crypto.randomBytes = (n) => Buffer.from(Array.from({ length: n }, () => Math.floor(Math.random() * 256)));
crypto.randomUUID = () => crypto.randomBytes(16).toString('hex');
crypto.randomInt = (a, b) => (b === undefined ? Math.floor(Math.random() * a) : a + Math.floor(Math.random() * (b - a)));

// ── nothing leaves this process ─────────────────────────────────────────────

const net = require('net');
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) { problems.push(`a connection to somewhere: ${JSON.stringify(args[0])}`); throw new Error('network in a test'); };
void connect;

// ── time ────────────────────────────────────────────────────────────────────

const RealDate = Date, realImmediate = setImmediate, realTimeout = setTimeout;
let clock = Date.parse(job.from), timerSeq = 0;
global.Date = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(clock); }
    static now() { return clock; }
};
const timers = new Map();
/** What each interval and long timer is, for the question whether things pile up. */
class Timer {
    constructor(fn, ms, args, every) { this.id = ++timerSeq; this.fn = fn; this.args = args; this.ms = Math.max(1, Number(ms) || 0); this.every = every; this.due = clock + this.ms; timers.set(this.id, this); }
    unref() { return this; } ref() { return this; } hasRef() { return true; }
    refresh() { this.due = clock + this.ms; timers.set(this.id, this); return this; }
    [Symbol.toPrimitive]() { return this.id; }
}
const stop = (t) => { if (t !== undefined && t !== null) timers.delete(typeof t === 'object' ? t.id : Number(t)); };
global.setTimeout = (fn, ms, ...args) => new Timer(fn, ms, args, false);
global.setInterval = (fn, ms, ...args) => new Timer(fn, ms, args, true);
global.clearTimeout = global.clearInterval = stop;
const settle = async (n = 2) => { for (let i = 0; i < n; i++) await new Promise((r) => realImmediate(r)); };
async function advance(until) {
    for (;;) {
        let due = Infinity;
        for (const t of timers.values()) if (t.due < due) due = t.due;
        if (due > until) break;
        clock = Math.max(clock, due);
        for (const t of [...timers.values()].filter((x) => x.due <= clock).sort((a, b) => a.due - b.due || a.id - b.id)) {
            if (!timers.has(t.id)) continue;
            if (t.every) t.due = clock + t.ms; else timers.delete(t.id);
            t.fn(...t.args);
            await null;
        }
        await settle();
    }
    clock = Math.max(clock, until);
    await settle();
}

// A picture is drawn in a real process, which takes as long as this computer needs. Our clock stands still meanwhile.
let drawing = 0;
const children = require('child_process'), { execFile } = children;
children.execFile = (...a) => { drawing++; const end = a.pop(); return execFile(...a, (...answer) => { drawing--; end(...answer); }); };

// ── what is written down ────────────────────────────────────────────────────

const asked = [], logs = [], problems = [], prompts = [];
const real = {}; for (const k of ['log', 'warn', 'error']) { real[k] = console[k]; console[k] = (...a) => { logs.push({ t: clock, k, line: a.map((x) => (x instanceof Error ? x.stack : String(x))).join(' ') }); }; }
process.on('uncaughtException', (e) => { real.error('UNCAUGHT', e); process.exit(3); });

// ── Discord ─────────────────────────────────────────────────────────────────

const { Client, REST, Status, PermissionFlagsBits: P } = require(path.join(job.root, 'node_modules', 'discord.js'));
const { Completions } = require(path.join(job.root, 'node_modules', 'openai')).Chat;
Completions.prototype.create = async ({ messages }) => { prompts.push({ t: clock, messages }); return { choices: [{ message: { content: 'Runes are the best ones, of course.' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }; };

const SERVER = job.server, ELDER = `2${'0'.repeat(14)}900`, OWNER = job.owner, PRIVATE = `52${'0'.repeat(14)}`;
const world = job.world && fs.existsSync(job.world) ? JSON.parse(fs.readFileSync(job.world, 'utf8')) : { seq: 0, members: {}, messages: {}, events: [], bans: [], nonces: {}, reactions: {} };
const idOf = (when = clock) => String((BigInt(when - 1420070400000) << 22n) + BigInt(++world.seq));
const user = (id) => ({ id, username: id === ELDER ? 'elder' : world.members[id]?.username || `member_${id}`, global_name: null, discriminator: '0', avatar: null, bot: id === ELDER });
const memberData = (id) => ({ user: user(id), nick: null, avatar: null, roles: world.members[id]?.roles || [], joined_at: world.members[id]?.joined || '2025-01-01T00:00:00.000Z', communication_disabled_until: world.members[id]?.until || null, flags: 0, pending: false, deaf: false, mute: false });
const channelData = (c) => ({ id: c.id, name: c.name, type: 0, guild_id: SERVER, position: 0, parent_id: null, last_message_id: null, permission_overwrites: c.hidden ? [{ id: SERVER, type: 0, allow: '0', deny: String(P.ViewChannel) }, { id: ELDER, type: 1, allow: String(P.ViewChannel), deny: '0' }] : [] });
const inChannel = (id) => (world.messages[id] ||= []);
const no = (code, message, status) => Object.assign(new Error(message), { code, status });
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

function asMessage(channel_id, author, body, files = []) {
    const { nonce, enforce_nonce, allowed_mentions, message_reference, attachments = [], poll, ...rest } = clone(body);
    void nonce; void enforce_nonce; void allowed_mentions;
    const id = idOf();
    const named = (files || []).map((f, i) => ({ id: attachments[i]?.id === undefined ? String(i) : idOf(), filename: f.name, size: f.data?.length || 0, content_type: /\.png$/.test(f.name) ? 'image/png' : 'application/octet-stream', url: `https://cdn.invalid/${channel_id}/${id}/${f.name}`, proxy_url: `https://media.invalid/${channel_id}/${id}/${f.name}` }));
    const m = { id, channel_id, type: 0, author: user(author), content: '', embeds: [], components: [], attachments: named, mentions: [], mention_roles: [], pinned: false, tts: false, edited_timestamp: null, timestamp: new Date(clock).toISOString(), ...rest };
    if (message_reference) m.message_reference = { channel_id, ...message_reference };
    if (poll) m.poll = { ...poll, answers: poll.answers.map((a, i) => ({ answer_id: i + 1, ...a })), expiry: new Date(clock + poll.duration * 3600e3).toISOString(), results: { is_finalized: false, answer_counts: [] } };
    return m;
}
/** As the API shows it: a picture in a container has an address then, not the name of a file. */
const shown = (m) => {
    const out = clone(m);
    if (out.poll && clock >= Date.parse(out.poll.expiry)) out.poll.results.is_finalized = true;
    return JSON.parse(JSON.stringify(out).replace(/"attachment:\/\/([^"]+)"/g, (_, f) => JSON.stringify(`https://cdn.invalid/${m.channel_id}/${m.id}/${f}`)));
};
const events = (m) => ({ ...shown(m), guild_id: SERVER });

let shard;
const discord = (t, d) => client.ws.handlePacket({ op: 0, t, d }, shard);
/** Scenes put a function here: it can refuse or delay a request. */
const hooks = { before: null };

async function answer({ method, fullRoute, body, query, files, reason }) {
    const route = decodeURIComponent(fullRoute), call = `${method} ${route}`;
    asked.push({ t: clock, call, ...(body === undefined ? {} : { body: clone(body) }), ...(files?.length ? { files: files.map((f) => `${f.name} (${f.data?.length ?? '?'})`) } : {}), ...(reason ? { reason } : {}) });
    if (job.latency) await new Promise((r) => { global.setTimeout(r, job.latency); });
    if (hooks.before) await hooks.before(call, body);
    const parts = fullRoute.split('/').slice(1), [kind, id, sub, target, more, emoji] = parts, q = (k) => (query?.get ? query.get(k) : query?.[k]) ?? null;

    if (call === 'POST /users/@me/channels') return { id: `5${body.recipient_id}`, type: 1, last_message_id: null, recipients: [user(body.recipient_id)] };
    if (kind === 'users') { if (!world.members[id] && id !== ELDER) throw no(10013, 'Unknown User', 404); return user(id); }
    if (kind === 'interactions') {
        const press = presses.get(sub), m = press && inChannel(press.channelId).find((x) => x.id === press.on);
        if (body.type === 7 && m && !(m.flags & 64)) edit(m, body.data, files);
        if (press && body.data) press.answers.push(clone(body.data));
        return undefined;
    }
    if (kind === 'webhooks') { const press = presses.get(sub); if (press && body) press.answers.push(clone(body)); return { ...asMessage(press?.channelId || '1', ELDER, body || {}, files) }; }

    if (kind === 'guilds') {
        if (sub === 'channels') return job.map.channels.map(channelData);
        if (sub === 'roles') return roleList();
        if (sub === 'threads') return { threads: [], members: [], has_more: false };
        if (sub === 'scheduled-events') {
            if (method === 'GET') return shownEvents();
            if (method === 'POST') { const e = { id: idOf(), guild_id: SERVER, creator_id: ELDER, status: 1, user_count: 0, ...clone(body), image: body.image ? 'hash' : null }; if (Date.parse(e.scheduled_start_time) <= clock) throw no(50035, 'Cannot schedule event in the past.', 400); world.events.push(e); return clone(e); }
            const i = world.events.findIndex((e) => e.id === target);
            if (i < 0) throw no(10070, 'Unknown Guild Scheduled Event', 404);
            if (method === 'DELETE') { world.events.splice(i, 1); return undefined; }
            return Object.assign(world.events[i], clone(body));
        }
        if (sub === 'bans') {
            if (method === 'PUT') { world.bans.push(target); delete world.members[target]; discord('GUILD_MEMBER_REMOVE', { guild_id: SERVER, user: user(target) }); return undefined; }
            throw no(10026, 'Unknown Ban', 404);
        }
        if (sub === 'members') {
            if (!target) { const all = Object.keys(world.members).sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1)).filter((x) => BigInt(x) > BigInt(q('after') || 0)); return all.slice(0, Number(q('limit') || 1)).map(memberData); }
            if (target === ELDER || target === '@me') return memberData(ELDER);
            const m = world.members[target];
            if (!m) throw no(10007, 'Unknown Member', 404);
            if (more === 'roles') { m.roles = method === 'PUT' ? [...new Set([...m.roles, emoji])] : m.roles.filter((r) => r !== emoji); discord('GUILD_MEMBER_UPDATE', { guild_id: SERVER, ...memberData(target) }); return undefined; }
            if (method === 'PATCH') { if ('communication_disabled_until' in body) m.until = body.communication_disabled_until; discord('GUILD_MEMBER_UPDATE', { guild_id: SERVER, ...memberData(target) }); }
            return memberData(target);
        }
        if (method === 'GET' && !sub) return guildData();
    }
    if (kind === 'channels') {
        if (!sub) { const c = job.map.channels.find((x) => x.id === id); if (!c) throw no(10003, 'Unknown Channel', 404); return channelData(c); }
        if (sub === 'typing') return undefined;
        if (sub === 'threads') return { threads: [], members: [], has_more: false };
        if (sub === 'pins' || (sub === 'messages' && target === 'pins')) {
            if (method === 'GET') { const items = inChannel(id).filter((m) => m.pinned).map((m) => ({ pinned_at: '2026-12-23T00:00:00Z', message: shown(m) })); return { items, has_more: false }; }
            const m = inChannel(id).find((x) => x.id === (more || target)); if (m) m.pinned = method === 'PUT'; return undefined;
        }
        if (sub === 'polls') { const m = inChannel(id).find((x) => x.id === target); m.poll.expiry = new Date(clock).toISOString(); return shown(m); }
        if (sub === 'messages') {
            const all = inChannel(id);
            if (target === 'bulk-delete') { world.messages[id] = all.filter((m) => !body.messages.includes(m.id)); for (const mid of body.messages) discord('MESSAGE_DELETE', { id: mid, channel_id: id, guild_id: SERVER }); return undefined; }
            if (method === 'POST') {
                // Discord gives back the message it has when one with the same nonce was sent in the last minutes, in any channel.
                const nonce = body.nonce === undefined ? null : String(body.nonce);
                if (nonce && nonce.length > 25) throw no(50035, 'Invalid Form Body: nonce', 400);
                if (nonce) {
                    const before = world.nonces[nonce];
                    if (before && body.enforce_nonce && clock - before.t < 5 * 60e3) { problems.push(`nonce ${nonce} twice, at ${new Date(clock).toISOString()}: ${JSON.stringify(body).slice(0, 120)}`); const m = inChannel(before.channel).find((x) => x.id === before.id); if (m) return shown(m); }
                }
                check(id, body);
                const m = asMessage(id, ELDER, body, files);
                all.push(m);
                if (nonce) world.nonces[nonce] = { t: clock, channel: id, id: m.id };
                if (!id.startsWith(PRIVATE)) discord('MESSAGE_CREATE', { ...events(m), member: memberData(ELDER) });
                return shown(m);
            }
            if (method === 'GET' && !target) {
                const after = BigInt(q('after') || 0), before = q('before') ? BigInt(q('before')) : null;
                const some = all.filter((m) => BigInt(m.id) > after && (before === null || BigInt(m.id) < before)).reverse();
                return some.slice(0, Number(q('limit') || 50)).map(shown);
            }
            const i = all.findIndex((m) => m.id === target);
            if (i < 0) throw no(10008, 'Unknown Message', 404);
            if (more === 'reactions') {
                const key = decodeURIComponent(emoji), users = ((world.reactions[target] ||= {})[key] ||= []);
                if (method === 'GET') return users.map(user);
                if (method === 'PUT' && !users.includes(ELDER)) users.push(ELDER);
                return undefined;
            }
            if (method === 'DELETE') { all.splice(i, 1); if (!id.startsWith(PRIVATE)) discord('MESSAGE_DELETE', { id: target, channel_id: id, guild_id: SERVER }); return undefined; }
            if (method === 'PATCH') { check(id, body); edit(all[i], body, files); }
            return shown(all[i]);
        }
    }
    problems.push(`a request nobody answers here: ${call}`);
    if (method === 'GET') return [];
    return undefined;
}
function edit(m, body, files = []) {
    const { allowed_mentions, attachments, nonce, enforce_nonce, ...rest } = clone(body || {});
    void allowed_mentions; void nonce; void enforce_nonce;
    if (attachments) {
        const fresh = (files || []).map((f) => ({ id: idOf(), filename: f.name, size: f.data?.length || 0, content_type: 'image/png', url: `https://cdn.invalid/${m.channel_id}/${m.id}/${f.name}`, proxy_url: `https://media.invalid/${m.channel_id}/${m.id}/${f.name}` }));
        m.attachments = [...m.attachments.filter((a) => attachments.some((x) => x.id === a.id)), ...fresh];
    }
    Object.assign(m, rest, { edited_timestamp: new Date(clock).toISOString() });
}
/** The limits of Discord that a post can break. */
function check(channelId, body) {
    const over = (what, n, max) => { if (n > max) { problems.push(`${what}: ${n} of ${max} in ${channelId}`); throw no(50035, `Invalid Form Body: ${what}`, 400); } };
    over('content', (body.content || '').length, 2000);
    let all = 0;
    for (const e of body.embeds || []) {
        over('title', (e.title || '').length, 256); over('description', (e.description || '').length, 4096); over('fields', (e.fields || []).length, 25);
        for (const f of e.fields || []) { over('field name', f.name.length, 256); over('field value', f.value.length, 1024); }
        all += (e.title || '').length + (e.description || '').length + (e.footer?.text || '').length + (e.fields || []).reduce((n, f) => n + f.name.length + f.value.length, 0);
    }
    over('all embeds', all, 6000);
}
REST.prototype.request = function (options) { return answer(options); };       // of every REST there is, not only client.rest

const role = (id, name, position, permissions = 0n) => ({ id, name, position, permissions: String(permissions), color: 0, colors: { primary_color: 0 }, hoist: false, managed: false, mentionable: false, flags: 0 });
const MINE = P.ViewChannel | P.SendMessages | P.EmbedLinks | P.AttachFiles | P.ReadMessageHistory | P.AddReactions | P.ManageMessages | P.ManageRoles | P.ModerateMembers | P.BanMembers | P.KickMembers | P.CreateEvents | P.SendPolls | P.MentionEveryone | P.UseExternalEmojis;
const roleList = () => [role(SERVER, '@everyone', 0, P.ViewChannel | P.SendMessages | P.ReadMessageHistory), ...job.map.roles.map((r, i) => role(r.id, r.name, i + 1)), role('899', 'elder', 90, job.noEvents ? MINE & ~P.CreateEvents : MINE)];
const guildData = () => ({ id: SERVER, name: 'ours', owner_id: OWNER, member_count: Object.keys(world.members).length, large: false, features: [], emojis: [], stickers: [], roles: roleList(), channels: job.map.channels.map(channelData), threads: [], members: [memberData(ELDER)], presences: [], voice_states: [], stage_instances: [], guild_scheduled_events: [], soundboard_sounds: [], afk_timeout: 300, system_channel_flags: 0, premium_tier: 0, preferred_locale: 'en-US', nsfw_level: 0, verification_level: 0, explicit_content_filter: 0, default_message_notifications: 0, mfa_level: 0 });
world.members[ELDER] ||= { username: 'elder', roles: ['899'] };
for (const m of job.map.members) world.members[m.id] ||= { username: m.username, roles: m.roles, joined: m.joined };
/** Discord starts and ends events by the clock. */
const shownEvents = () => {
    world.events = world.events.filter((e) => !(Date.parse(e.scheduled_end_time || e.scheduled_start_time) < clock));
    return world.events.map((e) => ({ ...clone(e), status: Date.parse(e.scheduled_start_time) <= clock ? 2 : 1 }));
};

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const chunk = (name, data = '') => { const all = Buffer.concat([Buffer.from(name), Buffer.from(data)]); return Buffer.concat([u32(all.length - 4), all, u32(zlib.crc32(all))]); };
const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', Buffer.concat([u32(300), u32(300), Buffer.from([8, 0, 0, 0, 0])])), chunk('IDAT', zlib.deflateSync(Buffer.alloc(300 * 301))), chunk('IEND')]);
global.fetch = async (url) => { if (!/^https:\/\/(cdn|media)\.invalid\//.test(url)) { problems.push(`fetch ${url}`); throw new Error('fetch in a test'); } return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } }); };

// ── the bot ─────────────────────────────────────────────────────────────────

let client;
Client.prototype.login = async function () { client = this; return 'test'; };
const presses = new Map();

/** What a scene can do. Every step lets the bot work until nothing is left to do right now. */
const w = {
    world, job, hooks, asked, logs, problems, prompts, at, ELDER, OWNER,
    now: () => clock,
    channel: (name) => { const c = job.map.channels.find((x) => x.name === name); if (!c) throw new Error(`no channel ${name}`); return c.id; },
    role: (name) => job.map.roles.find((r) => r.name === name).id,
    to: (when) => advance(typeof when === 'number' ? when : Date.parse(when)),
    pass: (ms) => advance(clock + ms),
    /** Until it is true. For what happens in another process, like the drawing of a board. */
    async until(what, isTrue) {
        for (let i = 0; i < 1500; i++) { if (isTrue()) return; await settle(1); await new Promise((r) => realTimeout(r, 4)); if (drawing) i = 0; else if (i % 20 === 19) await advance(clock + 100); }
        throw new Error(`never happened: ${what}\n${logs.slice(-15).map((l) => l.line).join('\n')}`);
    },
    async write(from, channelName, content, { attachments = 0, replyTo = null, mentions = [], pass = 1000 } = {}) {
        const channel_id = w.channel(channelName), id = idOf();
        const files = Array.from({ length: attachments }, (_, i) => ({ id: idOf(), filename: `picture ${i + 1}.png`, size: PNG.length, content_type: 'image/png', url: `https://cdn.invalid/${channel_id}/${id}/${i + 1}.png`, proxy_url: `https://media.invalid/${channel_id}/${id}/${i + 1}.png`, width: 300, height: 300 }));
        const tagged = [...new Set([...mentions, ...[...content.matchAll(/<@(\d+)>/g)].map((m) => m[1])])];
        const m = { id, channel_id, type: replyTo ? 19 : 0, content, author: user(from), timestamp: new Date(clock).toISOString(), edited_timestamp: null, attachments: files, embeds: [], components: [], mentions: tagged.map((x) => ({ ...user(x), member: memberData(x) })), mention_roles: [], pinned: false, tts: false, ...(replyTo ? { message_reference: { channel_id, message_id: replyTo.id, guild_id: SERVER }, referenced_message: shown(replyTo) } : {}) };
        inChannel(channel_id).push(m);
        const from_ = asked.length;
        discord('MESSAGE_CREATE', { ...clone(m), guild_id: SERVER, member: memberData(from) });
        await settle(4);
        if (pass) await advance(clock + pass);
        return asked.slice(from_);
    },
    /** Everything the bot says to a command, in the channel where it was typed. */
    async say(from, channelName, content, options) {
        const calls = await w.write(from, channelName, content, options), channel = w.channel(channelName);
        return calls.filter((c) => c.call === `POST /channels/${channel}/messages`).map((c) => c.body);
    },
    async press(from, customId, on, { type = 3, data = {}, pass = 1000 } = {}) {
        const id = idOf(), token = `t${id}`, channelId = on.channel_id, dm = channelId.startsWith(PRIVATE);
        presses.set(token, { channelId, on: on.id, answers: [] });
        discord('INTERACTION_CREATE', { id, application_id: ELDER, type, token, version: 1, channel_id: channelId, channel: { id: channelId, type: dm ? 1 : 0 }, ...(dm ? { user: user(from) } : { guild_id: SERVER, member: { ...memberData(from), permissions: '0' } }), message: shown(on),
            data: { component_type: 2, custom_id: customId, ...data }, app_permissions: '0', locale: 'en-US', entitlements: [], authorizing_integration_owners: {} });
        await settle(4);
        if (pass) await advance(clock + pass);
        return presses.get(token).answers;
    },
    async react(from, emoji, on) {
        const dm = on.channel_id.startsWith(PRIVATE);
        ((world.reactions[on.id] ||= {})[emoji] ||= []).push(from);
        discord('MESSAGE_REACTION_ADD', { user_id: from, channel_id: on.channel_id, message_id: on.id, ...(dm ? {} : { guild_id: SERVER, member: memberData(from) }), message_author_id: ELDER, emoji: { id: null, name: emoji }, burst: false, type: 0 });
        await settle(4);
        await advance(clock + 1000);
    },
    arrive(id) { discord('GUILD_MEMBER_ADD', { guild_id: SERVER, ...memberData(id) }); },
    async join(id, username = `new_${id}`) {
        world.members[id] = { username, roles: [], joined: new Date(clock).toISOString() };
        discord('GUILD_MEMBER_ADD', { guild_id: SERVER, ...memberData(id) });
        await settle(4);
        await advance(clock + 5000);
    },
    async leave(id) { const u = user(id); delete world.members[id]; discord('GUILD_MEMBER_REMOVE', { guild_id: SERVER, user: u }); await settle(4); await advance(clock + 1000); },
    vote(on, answerId) { const { results } = on.poll, a = results.answer_counts.find((x) => x.id === answerId); if (a) a.count++; else results.answer_counts.push({ id: answerId, count: 1, me_voted: false }); },
    messages: (channelName) => inChannel(w.channel(channelName)),
    dms: (id) => inChannel(`5${id}`),
    last: (channelName, test = () => true) => w.messages(channelName).filter((m) => m.author.id === ELDER && test(JSON.stringify(m))).at(-1),
    file: (name) => { try { return JSON.parse(fs.readFileSync(at('data', `${name}.json`), 'utf8')); } catch { return null; } },
};

(async () => {
    require(at('lib', 'home-server.js')).id = SERVER;
    // What the owner does before two of the features can run: make the trap channel, and read the questions.
    if (job.on) {
        const trap = require(at('lib', 'trap-channel-desk.js')), { createTrapChannel } = trap;
        trap.createTrapChannel = (deps) => createTrapChannel({ ...deps, channelId: w.channel('do-not-post-here') });
        const quiz = require(at('lib', 'quiz-desk.js')), { createQuiz } = quiz;
        quiz.createQuiz = (deps) => createQuiz({ ...deps, questions: require(at('lib', 'quiz-questions.js')).QUESTIONS.map((q) => ({ ...q, checked: true })) });
        const here = inChannel(w.channel('do-not-post-here'));
        if (!here.some((m) => m.author.id === ELDER)) here.push({ ...asMessage(w.channel('do-not-post-here'), ELDER, clone(require(at('lib', 'trap-channel.js')).notice())), pinned: true });
    }
    const t0 = process.hrtime.bigint();
    require(at('bot.js'));
    const loaded = Number(process.hrtime.bigint() - t0) / 1e6;
    shard = { id: 0, status: Status.Ready, checkReady() {}, ping: 1, send(packet) {
        if (packet.op !== 8) return;
        realImmediate(() => discord('GUILD_MEMBERS_CHUNK', { guild_id: SERVER, members: Object.keys(world.members).map(memberData), chunk_index: 0, chunk_count: 1, nonce: packet.d.nonce }));
    } };
    client.ws.shards.set(0, shard);
    discord('READY', { user: user(ELDER), guilds: [], application: { id: ELDER, flags: 0 } });
    discord('GUILD_CREATE', guildData());
    client.ws.status = Status.Ready;
    client.emit('shardReady', 0);
    client.emit('clientReady', client);
    await settle(6);
    const started = Number(process.hrtime.bigint() - t0) / 1e6;
    if (global.gc) global.gc();
    const { heapUsed, rss } = process.memoryUsage();
    let result = null, failure = null;
    try { result = await require('./whole-bot-scenes')[job.scene](w); } catch (e) { failure = e.stack; }
    if (job.to) await advance(Date.parse(job.to));
    if (job.world) fs.writeFileSync(job.world, JSON.stringify(world));
    const data = Object.fromEntries(fs.readdirSync(at('data')).filter((f) => f.endsWith('.json')).sort().map((f) => [f, fs.readFileSync(at('data', f), 'utf8')]));
    fs.writeFileSync(job.out, JSON.stringify({ asked, logs, problems, prompts, result, failure, data, loaded, started, heapUsed, rss, end: clock, timers: [...timers.values()].map((t) => ({ ms: t.ms, due: t.due, every: t.every })) }));
    process.exit(0);
})();
