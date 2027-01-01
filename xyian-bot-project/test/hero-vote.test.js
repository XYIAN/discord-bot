'use strict';

// Tests for the hero vote. Run:
//   node xyian-bot-project/test/hero-vote.test.js
//
// `world()` is a small Discord plus a disk. restart() throws the running vote
// away and starts a new one from what was really saved, like a Railway redeploy.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { MessagePayload, Options } = require('discord.js');
const H = require('../lib/hero-vote');
const B = require('../lib/hero-ballot');
const CONFIG = require('../lib/hero-vote-config');
const { buildDailyReset } = require('../lib/daily-reset');
const knowledge = require('../data/knowledge.json');
const { ringer, ONLY, TAG_LINE, BUTTON, hasButton } = require('./fixtures/pings');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const T = (iso) => Date.parse(iso);
const HOUR = 3600e3, DAY = 24 * HOUR, MINUTE = 60e3;
/** What these tests vote on, so that a new list in the config changes nothing here. The real lists have their own tests. */
const LISTS = { pvp: ['Wukong', 'Thor', 'Gilgamesh', 'Otta', 'Loki'], pve: ['Wukong', 'Thor', 'Gilgamesh', 'Otta', 'Dracoola'] };
const CFG = { ...CONFIG, polls: CONFIG.polls.map((p) => ({ ...p, heroes: LISTS[p.id] })) };
const WEEKLY = { ...CFG, every: 'week' }, MONTHLY = { ...CFG, every: 'month' };
const TYPED_ON = T('2026-12-23T20:00:00Z'), JAN_1 = T('2027-01-01T18:00:00Z'), APR_1 = T('2027-04-01T17:00:00Z');   // 10 AM, PST and then PDT

/** What the live bot saved when the two polls of January 2027 were cancelled, a few hours after the start. */
const CANCELLED = { enabledAt: TYPED_ON, open: null, past: [{ period: '2027-01-01', label: 'January 2027', startedAt: JAN_1, cancelled: true }] };
/** An open round of the version before this one: two of Discord's own polls. */
const OLD_HEROES = { pvp: ['Artemis', 'Cleo', 'Demon King Atreus', 'Gilgamesh', 'Otta', 'Thor', 'Wukong', 'Loki', 'Phynx', 'Helix'], pve: ['Artemis', 'Cleo', 'Demon King Atreus', 'Gilgamesh', 'Otta', 'Thor', 'Wukong', 'Dracoola', 'Phynx', 'Rolla'] };
const oldPoll = (id, messageId) => ({ heroes: OLD_HEROES[id].map((name) => ({ name, rarity: CONFIG.heroes[name] })), triedAt: JAN_1, messageId, closesAt: JAN_1 + 7 * DAY });
const OLD_STATE = { enabledAt: TYPED_ON, open: { id: JAN_1, period: '2027-01-01', label: 'January 2027', startedAt: JAN_1, guildId: 'g', channelId: 'chat', polls: { pvp: oldPoll('pvp', '11'), pve: oldPoll('pve', '12') }, result: {} }, past: [] };

const clone = (x) => JSON.parse(JSON.stringify(x));
const gone = () => Object.assign(new Error('Unknown Message'), { code: 10008 });

function world({ at = TYPED_ON, cfg = CFG, pings = null, state = {}, picture = () => Buffer.from('a picture') } = {}) {
    const w = { pings, picture, now: at, disk: JSON.stringify(state), messages: [], sends: 0, edits: 0, reports: [], votes: {}, final: true, dropResults: false, onSend: null, onEdit: null, saveWorks: true, exists: new Set(['chat', 'lab']) };
    let seq = 0;
    for (const [id, s] of Object.entries(state.open && state.open.polls ? state.open.polls : {})) w.messages.push({ id: s.messageId, at: state.open.startedAt, channelId: 'chat', closesAt: s.closesAt, old: id, poll: { question: { text: id } } });
    const raw = (m) => {
        const out = { id: m.id, author: { id: 'elder' }, embeds: m.embeds || [], components: clone(m.components || []) };
        if (m.old) {
            const counts = w.votes[m.old] || {};
            out.poll = { question: m.poll.question };
            if (!w.dropResults) out.poll.results = { is_finalized: w.final, answer_counts: OLD_HEROES[m.old].map((name, i) => ({ id: i + 1, count: counts[name] || 0 })).filter((a) => a.count) };
        }
        return out;
    };
    const channelOf = (channelId) => ({
        guildId: 'g',
        async send(payload) {
            w.sends++;
            const known = w.messages.find((m) => m.nonce === payload.nonce && w.now - m.at < 3 * MINUTE);
            const m = known || { id: String((BigInt(H.idAt(w.now)) + BigInt(++seq))), at: w.now, channelId, ...payload };
            if (w.onSend) w.onSend('before', payload);
            if (!known) w.messages.push(m);
            if (w.onSend) w.onSend('after', payload);
            return { id: m.id };
        },
        messages: {
            async edit(id, payload) {
                w.edits++;
                if (w.onEdit) await w.onEdit(payload);
                const m = w.messages.find((x) => x.id === id);
                if (!m) throw gone();
                assert.ok(!m.old, 'the polls of January are never edited');
                Object.assign(m, payload);
            },
            delete: async (id) => { const i = w.messages.findIndex((m) => m.id === id); if (i < 0) throw gone(); w.messages.splice(i, 1); },
        },
    });
    const only = (id) => { if (!w.exists.has(id)) throw Object.assign(new Error('Unknown Channel'), { code: 10003 }); };
    const client = {
        user: { id: 'elder' },
        channels: { fetch: async (id) => { only(id); return channelOf(id); } },
        rest: { async get(route, opts) {
            const at2 = route.split('/')[2];
            only(at2);
            const id = /messages\/(\d+)$/.exec(route);
            if (!id) return w.messages.filter((m) => m.channelId === at2 && BigInt(m.id) > BigInt(opts.query.get('after'))).map(raw).slice(0, Number(opts.query.get('limit'))).reverse();
            const m = w.messages.find((x) => x.id === id[1]);
            if (!m) throw gone();
            return raw(m);
        } },
    };
    w.restart = (channelId = 'chat') => {
        w.vote = H.createHeroVote({ client, channelId, testChannelId: 'lab', cfg, pings: w.pings, ...(w.picture ? { picture: (name) => w.picture(name) } : {}), now: () => w.now, state: JSON.parse(w.disk),
            save: (s) => { if (w.saveWorks) w.disk = JSON.stringify(s); return w.saveWorks; }, report: async (t) => { w.reports.push(t); } });
        return w;
    };
    w.saved = () => JSON.parse(w.disk);
    w.posts = () => w.messages.filter((m) => m.components && m.channelId === 'chat');
    w.tries = () => w.messages.filter((m) => m.components && m.channelId === 'lab');
    w.results = () => w.messages.filter((m) => m.embeds).map((m) => m.embeds[0]);
    w.say = (text, channelId = 'lab') => w.vote.command(text, { channelId });
    w.settled = async () => { for (let i = 0; i < 12; i++) await new Promise(setImmediate); };
    /** A press on a button, or a hero typed into the box. `which`: 'open' or 'trial'. Returns what the member gets. */
    w.click = async (userId, customId, typed) => {
        const got = {};
        await w.vote.interaction({
            customId, user: { id: userId }, isButton: () => typed === undefined, isModalSubmit: () => typed !== undefined, fields: { getTextInputValue: () => typed },
            reply: async (p) => { Object.assign(got, p); }, followUp: async (p) => { Object.assign(got, p); }, showModal: async (m) => { got.modal = m; },
        });
        await w.settled();
        return got;
    };
    w.pick = (userId, poll, name, which = 'open') => {
        const round = w.saved()[which], n = round.heroes[poll].findIndex((h) => h.name === name), at3 = `hv:${B.keyOf(round)}:${poll}`;
        return n < 0 ? w.click(userId, `${at3}:idea`, name) : w.click(userId, `${at3}:${n}`);
    };
    /** So many members for each hero. */
    w.cast = async (all) => { for (const [poll, counts] of Object.entries(all)) { let u = 0; for (const [name, n] of Object.entries(counts)) for (let i = 0; i < n; i++) await w.pick(`u${++u}`, poll, name); } };
    /** Let time pass with the timer running, checking every `every`. */
    w.run = async (until, every = HOUR) => { while (w.now < until) { w.now = Math.min(until, w.now + every); await w.vote.tick(); } return w; };
    return w.restart();
}
/** A world where the owner turned it on in December and the vote of January is open. */
async function january(options) {
    const w = world(options);
    await w.say('on');
    w.now = JAN_1;
    await w.vote.tick();
    return w;
}
const quietly = async (fn) => { const e = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = e; } };
function* nodes(list) { for (const c of list || []) { yield c; yield* nodes(c.components); } }
const words = (p) => [...nodes(p.components)].filter((c) => c.type === 10).map((c) => c.content).join('\n');
const buttons = (p) => [...nodes(p.components)].filter((c) => c.type === 2);
const text = (reply) => (typeof reply === 'string' ? reply : reply.components ? words(reply) : reply.embeds[0].description);
const sentBody = (payload) => JSON.parse(JSON.stringify(new MessagePayload({ client: { options: { jsonTransformer: Options.createDefault().jsonTransformer || ((x) => x) } } }, payload).resolveBody().body));

// ── The config ──────────────────────────────────────────────────────────────

test('rarities match what Arch AI says, and every hero in a part is listed once', () => {
    for (const [name, rarity] of Object.entries(CONFIG.heroes)) {
        assert.strictEqual(rarity.toLowerCase(), knowledge.characters[name.toLowerCase().replace(/ /g, '_')].rarity, name);
    }
    for (const p of CONFIG.polls) {
        assert.strictEqual(new Set(p.heroes).size, p.heroes.length);
        assert.ok(p.heroes.every((h) => CONFIG.heroes[h]), p.id);
    }
    const { pvp, pve } = Object.fromEntries(CONFIG.polls.map((p) => [p.id, [...p.heroes].sort()]));
    assert.deepStrictEqual([pvp, pve], [['Artemis', 'Cleo', 'Demeter', 'Gilgamesh', 'Otta', 'Wukong'], ['Dracoola', 'Gilgamesh', 'Otta', 'Thor', 'Wukong']], 'as the owner picked them on January 1, 2027');
    for (const name of Object.values(CONFIG.alsoCalled)) assert.ok(CONFIG.heroes[name], name);
});
test('a vote is over before the next one is due, and a late start cannot reach the next one', () => {
    const days = { week: 7, month: 28, quarter: 90 }[CONFIG.every];
    assert.ok(CONFIG.openDays <= days && CONFIG.catchUpDays < days);
});

const ASSETS = path.join(__dirname, '..', 'assets', 'hero-vote');
const nameFor = (poll) => B.pictureName(poll, B.ballot(poll, CONFIG));
test('EVERY HERO OF THE LISTS IS IN A PICTURE: a new list needs a new one from scripts/make-hero-vote-pictures.js', () => {
    assert.deepStrictEqual(fs.readdirSync(ASSETS).filter((f) => f.endsWith('.webp')).sort(), CONFIG.polls.map(nameFor).sort());
});
test('the pictures: as wide as three tiles, small enough for a phone connection, and nothing in them about where they come from', async () => {
    for (const poll of CONFIG.polls) {
        const file = path.join(ASSETS, nameFor(poll)), meta = await sharp(file).metadata();
        assert.deepStrictEqual([meta.format, meta.width, meta.height], ['webp', 1200, poll.heroes.length === 6 ? 970 : 800], poll.id);
        assert.ok(fs.statSync(file).size < 300 * 1024, `${poll.id}: ${fs.statSync(file).size} bytes`);
        assert.deepStrictEqual([meta.exif, meta.xmp, meta.iptc, meta.icc], [undefined, undefined, undefined, undefined], poll.id);
        const chunks = fs.readFileSync(file).toString('latin1');
        assert.ok(!/c2pa|jumbf/i.test(chunks), poll.id);
    }
});

// ── When ────────────────────────────────────────────────────────────────────

test('10 AM Pacific in winter, in summer and on the days the clock changes', () => {
    assert.strictEqual(H.pacificTime('2027-01-01', 10), T('2027-01-01T18:00:00Z'));
    assert.strictEqual(H.pacificTime('2027-07-01', 10), T('2027-07-01T17:00:00Z'));
    assert.strictEqual(H.pacificTime('2026-11-01', 10), T('2026-11-01T18:00:00Z'), 'back to PST that night');
    assert.strictEqual(H.pacificTime('2027-03-14', 10), T('2027-03-14T17:00:00Z'), 'to PDT that night');
});
test('every three months: January, April, July and October. Monthly is the 1st, weekly is Monday', () => {
    const starts = [];
    for (let at = JAN_1 - 1; starts.length < 5;) { const s = H.scheduled(at, 1, CONFIG); starts.push(s.period); at = s.at; }
    assert.deepStrictEqual(starts, ['2027-01-01', '2027-04-01', '2027-07-01', '2027-10-01', '2028-01-01']);
    assert.strictEqual(H.scheduled(APR_1 - 1, -1, CONFIG).period, '2027-01-01');
    assert.deepStrictEqual(H.scheduled(APR_1, -1, CONFIG), { period: '2027-04-01', at: APR_1 });
    assert.strictEqual(H.scheduled(JAN_1, 1, MONTHLY).period, '2027-02-01');
    assert.deepStrictEqual(H.scheduled(T('2026-12-23T20:00:00Z'), 1, WEEKLY), { period: '2026-12-28', at: T('2026-12-28T18:00:00Z') });
    assert.strictEqual(H.periodLabel('2027-04-01', CONFIG), 'April 2027');
    assert.strictEqual(H.periodLabel('2027-01-04', WEEKLY), 'week of January 4, 2027');
});

// ── January 2027 was cancelled ──────────────────────────────────────────────

test('AFTER THE CANCELLED JANUARY: nothing on February 1 and March 1, the next vote is April 1, compared with nothing', async () => {
    const w = world({ at: JAN_1 + DAY, state: CANCELLED });
    assert.match(text(await w.say('')), new RegExp(`no vote yet\\. The first one starts <t:${APR_1 / 1000}:F>`));
    await w.run(APR_1 - MINUTE);
    assert.strictEqual(w.sends, 0);
    await w.run(APR_1);
    assert.match(words(w.posts()[0]), /Hero vote: April 2027/);
    await w.cast({ pvp: { Wukong: 5 } });
    await w.run(APR_1 + 7 * DAY);
    assert.strictEqual(w.posts().length, 1);
    assert.match(w.results()[0].description, /^\*\*⚔️ PvP: best hero\*\* · 5 votes\n🥇 \*\*Wukong\*\* \(Legendary\): 5 votes\n/);
    assert.doesNotMatch(w.results()[0].description, /compared|January|new in the ranking/);
});

// ── A round of the version before, two polls of Discord ─────────────────────

test('two open polls stay as they are, get their result when they close, and the next vote is in April', async () => {
    const w = world({ at: JAN_1 + DAY, state: OLD_STATE }), before = clone(w.messages);
    await w.run(JAN_1 + 7 * DAY - MINUTE);
    assert.deepStrictEqual([clone(w.messages), w.sends, w.edits], [before, 0, 0]);
    w.votes = { pvp: { Wukong: 3, Thor: 3, Cleo: 1 }, pve: { Wukong: 4 } };
    await w.run(JAN_1 + 7 * DAY);
    assert.deepStrictEqual(clone(w.messages.slice(0, 2)), before);
    const [{ title, description }] = w.results();
    assert.strictEqual(title, '🗳️ Hero vote results: January 2027');
    assert.ok(description.startsWith([
        '**⚔️ PvP: best hero** · 7 votes',
        '🥇 **Thor** (Legendary): 3 votes (tie)',
        '🥇 **Wukong** (Legendary): 3 votes (tie)',
        '🥉 **Cleo** (Legendary): 1 vote',
        'No votes: Artemis, Demon King Atreus, Gilgamesh, Helix, Loki, Otta, Phynx',
        '',
        '**🏰 PvE: best hero** · 4 votes',
        'Not enough votes for a ranking. It takes at least 5.',
    ].join('\n')), description);
    await w.run(APR_1 - MINUTE);
    assert.strictEqual(w.sends, 1, 'nothing in February and March');
    await w.run(APR_1);
    await w.cast({ pvp: { Wukong: 5, Loki: 2 } });
    await w.run(APR_1 + 7 * DAY);
    assert.match(w.results()[1].description, /^\*\*⚔️ PvP: best hero\*\* · 7 votes · compared with January 2027\n🥇 \*\*Wukong\*\* \(Legendary\): 5 votes · same place\n🥈 \*\*Loki\*\* \(Epic\): 2 votes · new in the ranking/);
});
test('the open polls: in !herovote with both links, in the daily reset, and `cancel` removes both', async () => {
    const w = world({ at: JAN_1 + DAY, state: OLD_STATE });
    assert.match(text(await w.say('')), /\[⚔️ PvP\]\(https:\/\/discord\.com\/channels\/g\/chat\/11\)[^]*\[🏰 PvE\]\(https:\/\/discord\.com\/channels\/g\/chat\/12\)/);
    assert.deepStrictEqual(w.vote.openVote(), { closesAt: JAN_1 + 7 * DAY, channelId: 'chat', polls: ['PvP', 'PvE'] });
    await w.say('cancel');
    assert.deepStrictEqual([w.messages.length, w.saved().open], [0, null]);
});
test('the open polls: waits for the exact count, for an hour at most, and left out results are unknown, not zero', async () => {
    const w = world({ at: JAN_1 + DAY, state: OLD_STATE });
    w.votes = { pvp: { Wukong: 6 }, pve: { Thor: 6 } }; w.final = false;
    await w.run(JAN_1 + 7 * DAY + 59 * MINUTE, 59 * MINUTE);
    assert.strictEqual(w.results().length, 0);
    w.dropResults = true;
    await quietly(() => w.run(JAN_1 + 8 * DAY));
    assert.strictEqual(w.results().length, 0);
    w.dropResults = false;
    await w.run(w.now + 2 * HOUR);
    assert.match(w.results()[0].description, /🥇 \*\*Wukong\*\*/);
});
test('the open polls: one removed by hand has no result, and with both gone nothing is posted', async () => {
    const one = world({ at: JAN_1 + DAY, state: OLD_STATE });
    one.votes = { pve: { Thor: 9 } };
    one.messages.shift();
    await one.run(JAN_1 + 7 * DAY);
    assert.match(one.results()[0].description, /\*\*⚔️ PvP: best hero\*\*\nNo result: the post was removed\.\n\n\*\*🏰 PvE: best hero\*\* · 9 votes/);
    const both = world({ at: JAN_1 + DAY, state: OLD_STATE });
    both.messages.length = 0;
    await both.run(JAN_1 + 8 * DAY);
    assert.strictEqual(both.messages.length, 0);
    assert.match(both.reports.at(-1), /removed, so there is no result/);
});

// ── The post ────────────────────────────────────────────────────────────────

test('ONE POST for both: PvP and PvE each with their own emoji, color, picture and six buttons', async () => {
    const w = await january();
    assert.strictEqual(w.posts().length, 1);
    const [post] = w.posts(), [pvp, pve] = post.components.filter((c) => c.type === 17);
    assert.notStrictEqual(pvp.accent_color, pve.accent_color);
    assert.deepStrictEqual([pvp, pve].map((c) => c.components[0].content), ['## ⚔️ PvP: who is the best hero?', '## 🏰 PvE: who is the best hero?']);
    assert.deepStrictEqual([pvp, pve].map((c) => buttons(c).map((b) => b.label)), [['Gilgamesh', 'Otta', 'Thor', 'Wukong', 'Loki', 'Other…'], ['Gilgamesh', 'Otta', 'Thor', 'Wukong', 'Dracoola', 'Other…']]);
    assert.deepStrictEqual([pvp, pve].map((c) => c.components.filter((r) => r.type === 1).map((r) => r.components.length)), [[3, 3], [3, 3]]);
    assert.notStrictEqual(buttons(pvp)[0].style, buttons(pve)[0].style);
    const shown = [...nodes(post.components)].filter((c) => c.type === 12).map((c) => c.items[0].media.url.replace('attachment://', ''));
    assert.deepStrictEqual(shown, post.files.map((f) => f.name));
    assert.deepStrictEqual(shown, ['pvp-gilgamesh-otta-thor-wukong-loki.webp', 'pve-gilgamesh-otta-thor-wukong-dracoola.webp']);
    assert.match(words(post), /^# 🗳️ Hero vote: January 2027\nTwo votes in one post: ⚔️ PvP and 🏰 PvE\. Pick one hero in each\. Compare them all at 5 stars, with their best skin\.$/m);
    assert.match(words(post), new RegExp(`0 members voted · closes <t:${(JAN_1 + 7 * DAY) / 1000}:R>`));
});
test('the real lists: buttons in rows of three under a picture in the same order, and with six heroes "Other…" has a row of its own', async () => {
    const w = await january({ cfg: CONFIG }), rows = w.posts()[0].components.filter((c) => c.type === 17).map((c) => c.components.filter((r) => r.type === 1).map((r) => r.components.map((b) => b.label)));
    assert.deepStrictEqual(rows, [[['Artemis', 'Cleo', 'Demeter'], ['Gilgamesh', 'Otta', 'Wukong'], ['Other…']], [['Gilgamesh', 'Otta', 'Thor'], ['Wukong', 'Dracoola', 'Other…']]]);
    assert.match((await w.pick('ana', 'pvp', 'Demeter')).content, /your pick is \*\*Demeter\*\*/);
    assert.match(words(w.posts()[0]), /\*\*Demeter\*\* · 1/);
});
test('the fullest post fits Discord: 40 parts, 4,000 characters, 5 buttons in a row, ids of 100, as discord.js really sends it', async () => {
    const w = await january({ cfg: CONFIG, pings: ringer() });
    for (let i = 0; i < 9; i++) for (const poll of ['pvp', 'pve']) await w.pick(String(i).repeat(19), poll, `${'*_'.repeat(19)}${i}`);
    const [post] = w.posts(), body = sentBody({ flags: post.flags, components: post.components, allowedMentions: post.allowedMentions });
    const all = [...nodes(body.components)];
    assert.ok(all.length <= 40, `${all.length} parts`);
    assert.ok(words(body).length <= 4000, `${words(body).length} characters`);
    assert.ok(all.filter((c) => c.type === 1).every((r) => r.components.length <= 5));
    const ids = buttons(body).map((b) => b.custom_id);
    assert.ok(ids.every((id) => id.length <= 100) && new Set(ids).size === ids.length);
    assert.match(words(body), /> and 3 more/);
    assert.ok(hasButton(post));
});
test('a picture that is missing: the post goes out without it, and #debug-logs hears of it', async () => {
    const w = await january({ picture: (name) => (name.startsWith('pvp') ? Buffer.from('x') : null) });
    const [post] = w.posts();
    assert.deepStrictEqual([[...nodes(post.components)].filter((c) => c.type === 12).length, (post.files || []).length, buttons(post).length], [0, 0, 12]);
    assert.match(w.reports.join('\n'), /without pictures[^]*pve-gilgamesh-otta-thor-wukong-dracoola\.webp/);
    await w.pick('ana', 'pvp', 'Thor');
    assert.strictEqual([...nodes(w.posts()[0].components)].filter((c) => c.type === 12).length, 0);
});
test('Discord refuses an edit because the picture is gone: once more without pictures, and the vote goes on', async () => {
    const w = await january();
    w.onEdit = (p) => { if (JSON.stringify(p).includes('attachment://')) throw Object.assign(new Error('Invalid Form Body'), { status: 400 }); };
    await quietly(() => w.pick('ana', 'pvp', 'Thor'));
    assert.match(words(w.posts()[0]), /\*\*Thor\*\* · 1/);
    await w.run(JAN_1 + 7 * DAY);
    assert.strictEqual(w.results().length, 1);
});

// ── Voting ──────────────────────────────────────────────────────────────────

test('one pick in each part, seen at once on the post; only the member sees the answer', async () => {
    const w = await january();
    const first = await w.pick('ana', 'pvp', 'Thor');
    assert.deepStrictEqual([first.content, first.flags, first.allowedMentions], ['✅ ⚔️ PvP: your pick is **Thor**. Now pick one for 🏰 PvE too.', 64, { parse: [] }]);
    assert.strictEqual((await w.pick('ana', 'pve', 'Otta')).content, '✅ 🏰 PvE: your pick is **Otta**.');
    assert.match(words(w.posts()[0]), /🟥{6} \*\*Thor\*\* · 1[^]*🟩{6} \*\*Otta\*\* · 1[^]*1 member voted/u);
    assert.strictEqual(w.sends, 1, 'an edit, no new post');
});
test('changing a pick moves the vote and never adds one. The same again changes nothing', async () => {
    const w = await january();
    await w.pick('ana', 'pvp', 'Thor');
    assert.match((await w.pick('ana', 'pvp', 'Loki')).content, /your pick is now \*\*Loki\*\*/);
    const before = w.disk;
    assert.match((await w.pick('ana', 'pvp', 'Loki')).content, /your pick for ⚔️ PvP already/);
    assert.strictEqual(w.disk, before);
    const { total, rows } = B.tally(w.saved().open, 'pvp');
    assert.deepStrictEqual([total, rows.filter((r) => r.votes).map((r) => r.name)], [1, ['Loki']]);
});
test('Other: a box, and what is typed shows on the post with the name, without pinging anybody', async () => {
    const w = await january(), { modal } = await w.click('ana', `hv:${B.keyOf(w.saved().open)}:pvp:other`);
    assert.deepStrictEqual([modal.title, modal.components[0].description, modal.components[0].component.max_length], ['⚔️ PvP: another hero', 'Everyone can see it, with your name.', 40]);
    assert.ok(modal.title.length <= 45 && modal.components[0].label.length <= 45 && modal.components[0].description.length <= 100);
    await w.pick('ana', 'pvp', 'My *own*  hero @everyone');
    const post = w.posts()[0];
    assert.ok(words(post).includes('> My \\*own\\* hero \\@everyone · <@ana>'), words(post));
    assert.match(words(post), /\*\*Other\*\* · 1/);
    assert.deepStrictEqual(post.allowedMentions, { parse: [] });
});
test('a typed hero that has a button counts for the button, a short name for the hero, and another hero under Other', async () => {
    const w = await january();
    for (const [i, typed] of ['wukong', 'WK', ' Wu Kong '].entries()) await w.click(`u${i}`, `hv:${B.keyOf(w.saved().open)}:pvp:idea`, typed);
    assert.match((await w.pick('ben', 'pvp', 'dka')).content, /your pick is \*\*Demon King Atreus\*\*/);
    await w.pick('cal', 'pvp', 'constructor');
    const { rows, typed } = B.tally(w.saved().open, 'pvp');
    assert.deepStrictEqual([rows.find((r) => r.name === 'Wukong').votes, typed.map((t) => t.name)], [3, ['constructor', 'Demon King Atreus']]);
});
test('nothing but blanks typed, a button of another vote, and a press after the close: a sentence, and nothing is saved', async () => {
    const w = await january(), before = w.disk, key = B.keyOf(w.saved().open);
    assert.match((await w.click('ana', `hv:${key}:pvp:idea`, ' \u200b ')).content, /Type the name of a hero/);
    assert.match((await w.click('ana', 'hv:old:pvp:0')).content, /closed/);
    assert.match((await w.click('ana', `hv:${key}:pvp:9`)).content, /another vote/);
    w.now = JAN_1 + 7 * DAY;
    assert.match((await w.click('ana', `hv:${key}:pvp:0`)).content, /closed/);
    assert.match((await w.click('ana', `hv:${key}:pvp:other`)).content, /closed/);
    assert.strictEqual(w.disk, before);
});
test('the pick itself is refused once the vote has closed, whoever asks', async () => {
    const { open } = (await january()).saved();
    const pick = (now) => B.cast(open, { userId: 'ana', poll: 'pvp', choice: 0, now }, CFG);
    assert.deepStrictEqual([pick(open.closesAt - 1).ok, pick(open.closesAt)], [true, { ok: false, reason: 'closed' }]);
});
test('a pick that cannot be saved is not counted, and the member hears it', async () => {
    const w = await january();
    w.saveWorks = false;
    assert.match((await w.pick('ana', 'pvp', 'Thor')).content, /could not be saved/);
    w.saveWorks = true;
    await w.pick('ben', 'pvp', 'Otta');
    assert.deepStrictEqual(Object.keys(w.saved().open.ballots), ['ben']);
});
test('many presses while Discord is slow: a few edits, and the last one has every vote', async () => {
    const w = await january();
    let open; const slow = new Promise((r) => { open = r; });
    w.onEdit = () => slow;
    await Promise.all(Array.from({ length: 30 }, (_, i) => w.pick(`u${i}`, 'pvp', 'Thor')));
    w.onEdit = null; open();
    await w.settled();
    assert.match(words(w.posts()[0]), /\*\*Thor\*\* · 30/);
    assert.ok(w.edits <= 3, `${w.edits} edits`);
});
test('an edit that fails is made up for by the timer, also after a restart', async () => {
    for (const again of [false, true]) {
        const w = await january();
        w.onEdit = () => { throw new Error('503'); };
        await quietly(() => w.pick('ana', 'pvp', 'Thor'));
        w.onEdit = null;
        if (again) w.restart();
        await w.run(w.now + 10 * MINUTE, MINUTE);
        await w.settled();
        assert.match(words(w.posts()[0]), /\*\*Thor\*\* · 1/);
    }
});
test('a press that is faster than the answer to the post is kept and shown', async () => {
    const w = world();
    await w.say('on');
    w.now = JAN_1;
    let press;
    w.onSend = (phase) => { if (phase === 'after') press = w.pick('ana', 'pvp', 'Thor'); };
    await w.vote.tick();
    await press; await w.settled();
    assert.ok(w.saved().open.post.messageId);
    assert.match(words(w.posts()[0]), /\*\*Thor\*\* · 1/);
});
test('an official takes off what somebody typed: the vote counts, the words are gone, also what they type next', async () => {
    const w = await january();
    await w.pick('123456', 'pvp', 'something rude');
    assert.match(await w.say('hide 123456'), /no longer on the post/);
    await w.settled();
    assert.doesNotMatch(words(w.posts()[0]), /rude|123456/);
    assert.match(words(w.posts()[0]), /\*\*Other\*\* · 1/);
    assert.match((await w.pick('123456', 'pve', 'rude again')).content, /counts, but it is not shown/);
    assert.doesNotMatch(words(w.posts()[0]), /rude/);
    assert.ok(!w.disk.includes('rude'), 'nor in the file');
    assert.match(await w.say('hide 999'), /Nothing/);
    await w.cast({ pvp: { Thor: 5 } });
    await w.run(JAN_1 + 7 * DAY);
    assert.doesNotMatch(JSON.stringify(w.results()) + w.disk, /rude|123456/);
    assert.match(w.results()[0].description, /6 votes\n🥇 \*\*Thor\*\* \(Legendary\): 5 votes\n[^]*Taken off by an official: 1 vote/);
});

// ── The result ──────────────────────────────────────────────────────────────

test('when it closes: no buttons any more, one ranking with the typed heroes, and no id of anybody is kept', async () => {
    const w = await january();
    await w.cast({ pvp: { Wukong: 6, 'Demon King Atreus': 4, Otta: 2, mymu: 1, Zorro: 1 } });
    await w.run(JAN_1 + 7 * DAY);
    const [post] = w.posts();
    assert.strictEqual(buttons(post).length, 0);
    assert.match(words(post), /Closed <t:\d+:D> · 14 members voted/);
    assert.match(words(post), /\*\*Other\*\* · 6/);
    assert.doesNotMatch(words(post), /<@/, 'who typed what is off the post: later `!forget` could not find it any more');
    assert.ok(w.results()[0].description.startsWith([
        '**⚔️ PvP: best hero** · 14 votes',
        '🥇 **Wukong** (Legendary): 6 votes',
        '🥈 **Demon King Atreus** (Legendary): 4 votes',
        '🥉 **Otta** (Legendary): 2 votes',
        '**4.** **Mymu** (Rare): 1 vote (tie)',
        '**4.** **Zorro**: 1 vote (tie)',
        'No votes: Gilgamesh, Loki, Thor',
    ].join('\n')), w.results()[0].description);
    assert.ok(!/"u\d+"|ballots/.test(w.disk), w.disk);
});
test('ties share a place, the next place is skipped, and heroes without votes are not ranked', () => {
    const rows = H.rank([['Thor', 3], ['Cleo', 5], ['Otta', 5], ['Loki', 0], ['Helix', 1], ['Phynx', 3]].map(([name, votes]) => ({ name, votes })));
    assert.deepStrictEqual(rows.map((r) => [r.name, r.place]), [['Cleo', 1], ['Otta', 1], ['Phynx', 3], ['Thor', 3], ['Helix', 5], ['Loki', null]]);
});
test('nobody voted: it says so instead of naming a winner', async () => {
    const w = await january();
    await w.run(JAN_1 + 7 * DAY);
    assert.strictEqual(w.results()[0].description.match(/· 0 votes\nNot enough votes/g).length, 2);
    assert.doesNotMatch(w.results()[0].description, /🥇/);
});
test('the change is against the last real ranking, and a vote without enough votes does not count as one', async () => {
    const w = await january();
    await w.cast({ pvp: { Wukong: 6, Thor: 4, Otta: 2, Cleo: 1 } });
    await w.run(APR_1);
    await w.cast({ pvp: { Cleo: 2 } });
    await w.run(T('2027-07-01T17:00:00Z'));
    await w.cast({ pvp: { Thor: 7, Wukong: 5, Otta: 3, Loki: 1 } });
    await w.run(T('2027-07-09T18:00:00Z'));
    assert.strictEqual(w.results().length, 3);
    assert.ok(w.results()[2].description.startsWith([
        '**⚔️ PvP: best hero** · 16 votes · compared with January 2027',
        '🥇 **Thor** (Legendary): 7 votes · up 1',
        '🥈 **Wukong** (Legendary): 5 votes · down 1',
        '🥉 **Otta** (Legendary): 3 votes · same place',
        '**4.** **Loki** (Epic): 1 vote · new in the ranking',
    ].join('\n')), w.results()[2].description);
});
test('sixty different typed heroes still make a result that Discord takes', async () => {
    const w = await january();
    await w.cast({ pvp: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`${'*_'.repeat(18)}${i}`, 1])), pve: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`${'*_'.repeat(18)}${i}`, 1])) });
    await w.run(JAN_1 + 7 * DAY);
    assert.ok(w.results()[0].description.length <= 4096, String(w.results()[0].description.length));
    assert.match(w.results()[0].description, /and 50 more/);
});
test('changing the hero list while a vote is open does not mix up its votes', async () => {
    const cfg = structuredClone(CFG), w = await january({ cfg });
    await w.cast({ pvp: { Wukong: 9 } });
    cfg.polls[0].heroes = ['Alex', 'Hela', 'Mymu'];
    w.restart();
    await w.cast({ pvp: { Otta: 1 } });
    assert.match(words(w.posts()[0]), /\*\*Wukong\*\* · 8/);
    await w.run(JAN_1 + 7 * DAY);
    assert.match(w.results()[0].description, /🥇 \*\*Wukong\*\* \(Legendary\): 8 votes/);
});
test('moving the vote to another channel does not lose the one that is open', async () => {
    const w = await january();
    await w.cast({ pvp: { Wukong: 9 } });
    w.restart('another-channel');
    await w.run(JAN_1 + 7 * DAY);
    assert.match(w.results()[0].description, /🥇 \*\*Wukong\*\*/);
});
test('the post was deleted by hand: no result', async () => {
    const w = await january();
    await w.cast({ pvp: { Wukong: 9 } });
    w.messages.length = 0;
    await quietly(() => w.run(JAN_1 + 8 * DAY));
    assert.strictEqual(w.messages.length, 0);
    assert.match(w.reports.at(-1), /removed, so there is no result/);
    assert.ok(!w.disk.includes('ballots'));
});

// ── Off until the owner says so ─────────────────────────────────────────────

test('nothing is posted before it is turned on, not even by hand, and a lost state file means off', async () => {
    const w = world();
    await w.run(T('2027-04-05T00:00:00Z'));
    assert.match(await w.say('start'), /is off/);
    assert.match(text(await w.say('preview')), /[Nn]othing is posted/);
    await w.say('');
    assert.strictEqual(w.sends, 0);
});
test('turning it on posts nothing by itself: the first vote is the next start at 10 AM', async () => {
    const w = world();
    assert.match(await w.say('on'), new RegExp(`goes out <t:${JAN_1 / 1000}:F>`));
    await w.run(JAN_1 - MINUTE);
    assert.strictEqual(w.sends, 0);
    await w.run(JAN_1);
    assert.strictEqual(w.posts().length, 1);
});
test('turned on just after a start, it waits for the next one instead of catching up', async () => {
    const w = world({ at: T('2027-01-02T20:00:00Z') });
    await w.say('on');
    await w.run(APR_1 - MINUTE);
    assert.strictEqual(w.sends, 0);
    await w.run(APR_1);
    assert.match(words(w.posts()[0]), /Hero vote: April 2027/);
});
test('only the owner turns it on or off, admins do the rest, everyone may look', () => {
    const { vote } = world();
    assert.deepStrictEqual(['on', ' OFF ', 'preview', 'test', 'start', 'cancel', 'hide 123', 'hide', '', 'wukong', 'constructor'].map(vote.needs), ['owner', 'owner', 'admin', 'admin', 'admin', 'admin', 'admin', 'admin', null, null, null]);
});

// ── Trying it out ───────────────────────────────────────────────────────────

test('preview: the real post with dead buttons and the next date, only in #debug-logs', async () => {
    const w = world({ at: JAN_1 + DAY, state: OLD_STATE, pings: ringer() });
    assert.match(await w.say('preview', 'chat'), /only works in <#lab>/);
    const reply = await w.say('preview');
    assert.match(words(reply), new RegExp(`Hero vote: April 2027[^]*Preview, nothing is posted[^]*<t:${APR_1 / 1000}:F>`));
    assert.deepStrictEqual([buttons(reply).length, buttons(reply).filter((b) => !b.disabled).length, reply.files.length, w.sends, w.pings.asked], [12, 0, 2, 0, []]);
    assert.ok([...nodes(sentBody({ ...reply, files: [] }).components)].length <= 40);
});
test('the bot finds its own pictures: with the real lists the preview has both and says nothing about a missing one', async () => {
    const reply = await world({ cfg: CONFIG, picture: null }).say('preview');
    assert.deepStrictEqual(reply.files.map((f) => f.name), CONFIG.polls.map(nameFor));
    assert.ok(reply.files.every((f) => f.attachment.length > 10000));
    assert.doesNotMatch(words(reply), /[Mm]issing/);
});
test('test: a working vote in #debug-logs beside the real one, without a ping, and the second `test` closes it', async () => {
    const w = world({ at: JAN_1 + DAY, state: OLD_STATE, pings: ringer() }), real = clone(w.saved().open);
    assert.match(await w.say('test', 'chat'), /only works in <#lab>/);
    await w.say('test');
    assert.deepStrictEqual([w.tries().length, w.posts().length, w.pings.asked], [1, 0, []]);
    assert.match(words(w.tries()[0]), /This is a test/);
    await w.pick('ana', 'pvp', 'Thor', 'trial');
    assert.match(words(w.tries()[0]), /\*\*Thor\*\* · 1/);
    assert.match(w.vote.openVote().channelId, /chat/, 'the daily reset never names a test');
    await w.say('test');
    assert.strictEqual(buttons(w.tries()[0]).length, 0);
    assert.match(w.results()[0].title, /test/i);
    assert.deepStrictEqual([w.saved().trial, w.saved().past, w.saved().open], [null, [], real]);
});
test('a test closes by itself after an hour, works while the vote is off, and survives a restart', async () => {
    const w = world({ at: JAN_1 + 20 * DAY });
    await w.say('test');
    w.restart();
    await w.run(w.now + 59 * MINUTE, 59 * MINUTE);
    assert.strictEqual(w.results().length, 0);
    await w.run(w.now + 2 * MINUTE, MINUTE);
    assert.deepStrictEqual([w.results().length, w.saved().trial, w.saved().past], [1, null, []]);
});

// ── Restarts and double posts ───────────────────────────────────────────────

test('three months with a restart every hour: one post, one ranking', async () => {
    const w = await january();
    for (let i = 0; i < 88 * 24; i++) { w.restart(); await w.run(w.now + HOUR); }
    assert.deepStrictEqual([w.posts().length, w.results().length, w.sends], [1, 1, 2]);
});
for (const [when, sentBefore] of [['before the post reached Discord', 0], ['after the post, before it was saved', 1]]) {
    test(`stopped ${when}: the next start finishes the job without a repeat`, async () => {
        const w = world();
        await w.say('on');
        w.now = JAN_1;
        w.onSend = (phase) => { if (phase === (sentBefore ? 'after' : 'before')) { w.saveWorks = false; throw new Error('SIGKILL'); } };
        await quietly(() => w.vote.tick());
        assert.strictEqual(w.messages.length, sentBefore);
        w.onSend = null; w.saveWorks = true;
        w.now += 40 * MINUTE;                     // long after Discord forgot the nonce
        w.restart();
        await w.run(w.now + 2 * HOUR);
        assert.strictEqual(w.posts().length, 1);
        const { closesAt } = w.saved().open;
        assert.ok(words(w.posts()[0]).includes(`<t:${Math.floor(closesAt / 1000)}:R>`), 'it closes when its post says');
        await w.run(JAN_1 + 8 * DAY);
        assert.strictEqual(w.results().length, 1);
    });
}
test('stopped after the ranking was sent but before it was saved: it is not sent again', async () => {
    const w = await january();
    await w.run(JAN_1 + 7 * DAY - MINUTE);
    w.onSend = (phase) => { if (phase === 'after') { w.saveWorks = false; throw new Error('SIGKILL'); } };
    w.now = JAN_1 + 7 * DAY;
    await quietly(() => w.vote.tick());
    w.onSend = null; w.saveWorks = true;
    w.now += DAY;
    w.restart();
    await w.run(w.now + DAY);
    assert.strictEqual(w.results().length, 1);
    assert.strictEqual(w.saved().open, null);
});
test('when the state cannot be saved nothing is sent, because it could not be remembered', async () => {
    const w = world();
    await w.say('on');
    w.now = JAN_1; w.saveWorks = false;
    await quietly(() => w.run(JAN_1 + DAY));
    assert.strictEqual(w.sends, 0);
    w.saveWorks = true;
    await w.run(w.now + 2 * HOUR);
    assert.strictEqual(w.posts().length, 1);
});
test('Discord being down is retried, slower each time, and reported once', async () => {
    const w = world();
    await w.say('on');
    w.now = JAN_1 - MINUTE;
    w.onSend = () => { throw new Error('503'); };
    await quietly(() => w.run(JAN_1 + 6 * HOUR, MINUTE));
    assert.ok(w.sends > 4 && w.sends < 12, `${w.sends} tries in 6 hours`);
    assert.strictEqual(w.reports.length, 1);
    w.onSend = null;
    await w.run(w.now + 2 * HOUR);
    assert.strictEqual(w.posts().length, 1);
    assert.ok(w.saved().open.closesAt > JAN_1 + 7 * DAY + 5 * HOUR, 'open for the full 7 days from the post');
});
test('a command and the timer at the same moment make one vote', async () => {
    const w = world();
    await w.say('on');
    w.now = JAN_1 + MINUTE;                       // so the two differ in id, and Discord's nonce check cannot hide a double
    await Promise.all([w.vote.tick(), w.say('start'), w.vote.tick(), w.say('start')]);
    assert.strictEqual(w.posts().length, 1);
});

// ── Missed times ────────────────────────────────────────────────────────────

test('missed start: down on the 1st, it posts when it is back and stays open for the full 7 days', async () => {
    const w = world();
    await w.say('on');
    w.now = T('2027-01-03T12:00:00Z');
    w.restart();
    await w.vote.tick();
    assert.match(words(w.posts()[0]), /January 2027/);
    assert.strictEqual(w.saved().open.closesAt, w.now + 7 * DAY);
});
test('missed start by too long: that vote is skipped and the next one is on time', async () => {
    const w = world();
    await w.say('on');
    w.now = T('2027-01-09T12:00:00Z');
    w.restart();
    await w.run(APR_1 - MINUTE);
    assert.strictEqual(w.sends, 0);
    await w.run(APR_1);
    assert.strictEqual(w.posts().length, 1);
});
test('missed close: down when it closed, the ranking is posted two weeks later', async () => {
    const w = await january();
    await w.cast({ pvp: { Wukong: 6 }, pve: { Thor: 5 } });
    w.now = JAN_1 + 21 * DAY;
    w.restart();
    await w.vote.tick();
    assert.match(w.results()[0].description, /🥇 \*\*Wukong\*\* \(Legendary\): 6 votes/);
    assert.strictEqual(w.posts().length, 1);
});

// ── Commands ────────────────────────────────────────────────────────────────

test('!herovote shows the open vote with a link, then the last result with the next date', async () => {
    const w = world();
    assert.match(text(await w.say('')), /no vote yet\.$/);
    await w.say('on');
    assert.match(text(await w.say('')), new RegExp(`The first one starts <t:${JAN_1 / 1000}:F>`));
    await w.run(JAN_1);
    const open = text(await w.say(''));
    assert.ok(open.includes(`https://discord.com/channels/g/chat/${w.posts()[0].id}`));
    assert.match(open, new RegExp(`closes <t:${(JAN_1 + 7 * DAY) / 1000}:R>`));
    await w.cast({ pvp: { Wukong: 6 } });
    await w.run(JAN_1 + 7 * DAY);
    assert.match(text(await w.say('')), new RegExp(`Wukong[^]*The next vote starts <t:${APR_1 / 1000}:F>`));
});
test('started by hand on March 28 it is the April vote, so April 1 does not bring a second one', async () => {
    const w = world({ at: T('2027-03-28T20:00:00Z') });
    await w.say('on');
    assert.match(await w.say('start'), /April 2027 vote is open/);
    await w.run(T('2027-07-01T16:00:00Z'));
    assert.strictEqual(w.posts().length, 1);
    await w.run(T('2027-07-01T17:00:00Z'));
    assert.strictEqual(w.posts().length, 2);
});
test('started by hand between two votes it has the name of its own month, and the next one goes ahead', async () => {
    const w = world({ at: JAN_1 + DAY, state: OLD_STATE });
    await w.run(T('2027-02-10T20:00:00Z'));
    assert.match(await w.say('start'), /February 2027 vote is open/);
    await w.run(APR_1);
    assert.deepStrictEqual(w.posts().map((p) => /Hero vote: (\w+)/.exec(words(p))[1]), ['February', 'April']);
});
test('started by hand long after a vote that never ran: it does not get the name of that one', async () => {
    const w = world({ at: T('2027-02-10T20:00:00Z') });
    await w.say('on');
    assert.match(await w.say('start'), /February 2027 vote is open/);
});
test('cancel removes the post, does not repost it, and a new vote can be started right away', async () => {
    const w = await january();
    assert.match(await w.say('cancel'), new RegExp(`removed, without a result\\. The next one goes out <t:${APR_1 / 1000}:F>`));
    await w.run(JAN_1 + 2 * MINUTE, MINUTE);
    assert.strictEqual(w.messages.length, 0);
    await w.say('start');
    assert.strictEqual(w.posts().length, 1);
});
test('a vote tried out on March 28 and cancelled does not use up the one of April 1', async () => {
    const w = world({ at: T('2027-03-28T20:00:00Z') });
    await w.say('on');
    await w.say('start');
    w.now += MINUTE;
    assert.match(await w.say('cancel'), new RegExp(`The next one goes out <t:${APR_1 / 1000}:F>`));
    await w.run(APR_1 - MINUTE);
    assert.strictEqual(w.messages.length, 0);
    await w.run(T('2027-04-30T00:00:00Z'));
    assert.strictEqual(w.posts().length, 1);
});
test('the same when it could not be posted and the vote was turned off and on again', async () => {
    const w = world({ at: T('2027-03-28T20:00:00Z') });
    await w.say('on');
    w.onSend = () => { throw new Error('Missing Permissions'); };
    await quietly(() => w.say('start'));
    w.onSend = null;
    await w.say('off');
    assert.match(await w.say('on'), new RegExp(`goes out <t:${APR_1 / 1000}:F>`));
    await w.run(APR_1);
    assert.strictEqual(w.posts().length, 1);
});
test('started on March 28 and cancelled on April 2, it did stand in for April 1: nothing is reposted', async () => {
    const w = world({ at: T('2027-03-28T20:00:00Z') });
    await w.say('on');
    await w.say('start');
    await w.run(T('2027-04-02T18:00:00Z'));
    assert.match(await w.say('cancel'), new RegExp(`goes out <t:${T('2027-07-01T17:00:00Z') / 1000}:F>`));
    await w.run(T('2027-04-30T00:00:00Z'));
    assert.strictEqual(w.messages.length, 0);
});
for (const how of ['cancel', 'waiting for the close']) {
    test(`the channel is deleted while a vote is open: ${how} ends it, and the next vote goes to the new channel`, async () => {
        const w = await january();
        w.now = JAN_1 + DAY;
        w.messages.length = 0; w.exists = new Set(['new-channel']);
        w.restart('new-channel');
        if (how === 'cancel') assert.match(await quietly(() => w.say('cancel')), /January 2027 vote is removed/);
        await quietly(() => w.run(T('2027-03-31T00:00:00Z')));
        assert.strictEqual(w.saved().open, null);
        assert.strictEqual(w.messages.length, 0);
        await quietly(() => w.run(APR_1));
        assert.deepStrictEqual(w.messages.map((m) => m.channelId), ['new-channel']);
    });
}
test('turned off while a vote is open: that one still takes votes and gets its ranking, and no new one comes', async () => {
    const w = await january();
    assert.match(await w.say('off'), /January 2027 vote stays open/);
    await w.cast({ pvp: { Thor: 5 } });
    await w.run(T('2027-05-01T00:00:00Z'));
    assert.deepStrictEqual([w.posts().length, w.results().length], [1, 1]);
});
test('turned off while it could not post: it stops trying', async () => {
    const w = world();
    await w.say('on');
    w.now = JAN_1;
    w.onSend = () => { throw new Error('Missing Permissions'); };
    await quietly(() => w.vote.tick());
    await w.say('off');
    w.onSend = null;
    await w.run(JAN_1 + 10 * DAY);
    assert.strictEqual(w.messages.length, 0);
});

// ── `!forget` ───────────────────────────────────────────────────────────────

test('a clean state from `!forget`: the picks are gone, the post is drawn again, and it goes on with the next press', async () => {
    const w = await january();
    await w.pick('ana', 'pvp', 'my own'); await w.pick('ben', 'pvp', 'Thor');
    const next = w.saved();
    next.open = B.withoutMember(next.open, 'ana');
    w.saveWorks = false;
    assert.strictEqual(w.vote.replace(next), false);
    assert.ok(w.vote.state().open.ballots.ana, 'not saved, so nothing has changed');
    w.saveWorks = true;
    assert.strictEqual(w.vote.replace(next), true);
    await w.settled();
    assert.ok(!w.disk.includes('ana'));
    assert.doesNotMatch(words(w.posts()[0]), /my own|ana/);
    await w.pick('cal', 'pvp', 'Thor');
    assert.match(words(w.posts()[0]), /\*\*Thor\*\* · 2/);
    assert.strictEqual(B.withoutMember(next.open, 'ana'), next.open, 'nothing of them: the very same object');
});

// ── The line in the daily reset ─────────────────────────────────────────────

/** Run until `until`; the game days ('YYYY-MM-DD', UTC) whose reset post mentions the vote. */
async function reminded(w, until) {
    const days = [];
    for (let reset = Math.ceil(w.now / DAY) * DAY; reset <= until; reset += DAY) {
        await w.run(reset, 10 * MINUTE);
        const before = w.disk;
        if (buildDailyReset({ now: w.now, knowledge: {}, events: [], vote: w.vote.openVote() }).description.includes('Hero vote')) days.push(new Date(reset).toISOString().slice(0, 10));
        assert.strictEqual(w.disk, before, 'asking changes nothing');
    }
    return days;
}
test('the reset mentions the vote from the first post after it opens to the last one that is gone before it closes', async () => {
    const w = world();
    await w.say('on');
    assert.deepStrictEqual(await reminded(w, T('2027-01-31T00:00:00Z')), ['2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07']);
});
test('a vote that is cancelled, not posted yet or closed but not counted is not mentioned', async () => {
    const w = await january();
    assert.deepStrictEqual(w.vote.openVote(), { closesAt: JAN_1 + 7 * DAY, channelId: 'chat', polls: ['PvP', 'PvE'] });
    w.now = JAN_1 + 7 * DAY;
    assert.strictEqual(w.vote.openVote(), null, 'closed, ranking not posted yet');
    w.now = JAN_1 + DAY;
    await w.say('cancel');
    assert.strictEqual(w.vote.openVote(), null, 'cancelled');
    const stuck = world();
    await stuck.say('on');
    stuck.now = JAN_1;
    stuck.onSend = () => { throw new Error('503'); };
    await quietly(() => stuck.vote.tick());
    assert.strictEqual(stuck.vote.openVote(), null, 'not posted');
});
test('weekly: mentioned every day except the Monday it closes', async () => {
    const w = world({ cfg: WEEKLY });
    await w.say('on');
    const days = await reminded(w, T('2027-01-19T00:00:00Z'));
    const expected = [];
    for (let d = T('2026-12-29T00:00:00Z'); d <= T('2027-01-19T00:00:00Z'); d += DAY) if (new Date(d).getUTCDay() !== 1) expected.push(new Date(d).toISOString().slice(0, 10));
    assert.deepStrictEqual(days, expected);
});

// ── Weekly ──────────────────────────────────────────────────────────────────

test('weekly with 7 days open: every Monday the ranking comes first, then the new post', async () => {
    const w = world({ cfg: WEEKLY });
    await w.say('on');
    await w.run(T('2027-01-19T00:00:00Z'), MINUTE * 10);
    assert.deepStrictEqual(w.messages.map((m) => (m.components ? 'post' : 'ranking')), ['post', 'ranking', 'post', 'ranking', 'post', 'ranking', 'post']);
    assert.match(words(w.posts().at(-1)), /Hero vote: week of January 18, 2027/);
});

// ── The ping ────────────────────────────────────────────────────────────────

test('one ping, in the first send. No edit, no ranking and no preview pings anybody', async () => {
    const w = await january({ pings: ringer() }), [post] = w.posts();
    assert.ok(words(post).includes(TAG_LINE) && hasButton(post));
    assert.deepStrictEqual([post.allowedMentions, w.pings.asked], [ONLY, ['vote']]);
    await w.pick('ana', 'pvp', 'Thor');
    assert.deepStrictEqual([post.allowedMentions, words(post).includes(TAG_LINE)], [{ parse: [] }, true]);
    await w.say('preview');
    await w.run(JAN_1 + 8 * DAY);
    assert.deepStrictEqual([w.messages.at(-1).allowedMentions, w.pings.asked.length, hasButton(post), words(post).includes(TAG_LINE)], [{ parse: [] }, 1, false, false]);
});
test('nobody has the role: only the button, and no ping', async () => {
    const [post] = (await january({ pings: ringer({ role: null }) })).posts();
    assert.deepStrictEqual([words(post).includes('🔔'), hasButton(post), post.allowedMentions], [false, true, { parse: [] }]);
    assert.ok(!buttons((await january()).posts()[0]).some((b) => b.custom_id === BUTTON));
});
test('a lost answer: the post with the ping is found by its buttons, and pings once', async () => {
    const w = world({ pings: ringer() });
    await w.say('on');
    w.now = JAN_1;
    w.onSend = (phase) => { if (phase === 'after') throw new Error('socket hang up'); };
    await quietly(() => w.vote.tick());
    w.onSend = null; w.now += 40 * MINUTE; w.restart();
    await w.run(w.now + 2 * HOUR);
    assert.strictEqual(w.posts().length, 1);
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.stack}`); }
    }
    console.log(failed ? `\n${failed} FAILED` : `\nAll ${tests.length} passed`);
    process.exitCode = failed ? 1 : 0;
})();
