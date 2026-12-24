'use strict';

// Tests for the web pages of picture votes. Run:
//   node xyian-bot-project/test/vote-page.test.js
//
// First lib/vote-page.js: what a page is told, and how. Then lib/vote-page-desk.js inside the real picture vote, in the
// small Discord of picture-vote.test.js and picture-collect.test.js. The program that makes the pages is not in this repo.
// helper() below plays it: it takes and refuses what the contract says, in words of our own, and can be slow, full or away.
const assert = require('assert');
const V = require('./picture-vote.test.js');
const C = require('./picture-collect.test.js');
const P = require('../lib/picture-vote');
const W = require('../lib/vote-page');
const swap = require('../scripts/swap-vote-pictures');
const collect = require('../lib/picture-collect');
const { createPageDesk } = require('../lib/vote-page-desk');
const { story, inShort } = require('./fixtures/before-vote-pages');

const { world, opened, panelled, editing, tied, handedOver, vote, votes, worst, fits, fitsPlain, pic, pics, said, heard, quietly, buttons, linkOf, chosen, menuOf, START, T0, SIX, EACH, WORST_QUESTION, WORST_CHOICES, OLD } = V;
const SECOND = 1000, MINUTE = 60e3, HOUR = 3600e3, DAY = 24 * HOUR;
const ADMIN = '9001', MOD = '9002';
const SITE = 'https://votes.example', INSIDE = 'http://pages.internal:9999';
/** Long enough for everything a page needs: pictures from the post, a form, an answer. */
const settle = async () => { for (let k = 0; k < 40; k++) await new Promise((done) => setImmediate(done)); };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ── The helper, as the contract describes it ────────────────────────────────

const LINK = /^https:\/\/discord\.com\/channels\/[^/]+\/[^/]+\/\d{17,20}$/;
const plainText = (x, most) => typeof x === 'string' && x.trim() !== '' && x.length <= most && !/[\u0000-\u001f\u007f\u2028\u2029]/.test(x) && !/\d{17}/.test(x);
const ids = /^[a-z0-9]{6,12}$/;
/** What is wrong with these facts, or null. */
function wrong(f, id, pictures) {
    const only = (o, keys) => Object.keys(o).every((k) => keys.includes(k));
    if (f.v !== 1 || f.id !== id || !ids.test(id) || !Number.isInteger(f.n) || f.n < 1) return 'v, id or n';
    if (typeof f.name !== 'string' || f.name.length > 45 || !/^[a-z0-9]+(-[a-z0-9]+)+$/.test(f.name) || !f.name.endsWith(`-${id}`) || /\d{17}/.test(f.name)) return `the name ${f.name}`;
    if (['called-off', 'removed'].includes(f.state)) return only(f, ['v', 'id', 'name', 'n', 'state']) && !pictures ? null : 'something is left of a vote that ended';
    if (!only(f, ['v', 'id', 'name', 'n', 'state', 'question', 'choices', 'other', 'closes', 'accent', 'vote', 'result'])) return `a field that is not known: ${Object.keys(f)}`;
    if (!['open', 'closed'].includes(f.state)) return `the state ${f.state}`;
    if (!plainText(f.question, 200)) return `the question ${JSON.stringify(f.question)}`;
    if (!Array.isArray(f.choices) || f.choices.length < 2 || f.choices.length > 6 || !f.choices.every((c) => plainText(c, 60))) return `the choices ${JSON.stringify(f.choices)}`;
    if (typeof f.other !== 'boolean' || !Number.isInteger(f.closes) || String(f.closes).length !== 10 || !/^#[0-9a-f]{6}$/.test(f.accent) || !LINK.test(f.vote)) return `other, closes, accent or vote: ${JSON.stringify(f)}`;
    if (pictures !== 1 && pictures !== f.choices.length) return `${pictures} pictures for ${f.choices.length} choices`;
    if (!f.result) return null;
    const { first, other, votes: all, otherVotes } = f.result, most = Math.max(1, ...all, otherVotes ?? 0);
    if (f.state !== 'closed' || !only(f.result, ['first', 'other', 'votes', 'otherVotes']) || all.length !== f.choices.length || (otherVotes === undefined) === f.other) return `the result ${JSON.stringify(f.result)}`;
    return JSON.stringify(all.flatMap((v, i) => (v === most ? [i] : []))) === JSON.stringify(first) && other === (otherVotes === most) ? null : `the wrong winner: ${JSON.stringify(f.result)}`;
}

const answer = (status, x) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } });
/** `h.votes`: what is up: id → { facts, pictures }. `h.mode` decides what comes next: (what, facts) → a status, 'hang', 'away', 'lost' (done, but the answer never comes) or nothing. */
function helper() {
    const h = { votes: new Map(), sent: [], asked: 0, mode: () => null, drawing: 'ok', refused: [] };
    h.fetch = async (url, { method = 'GET', body, signal } = {}) => {
        const { pathname, host } = new URL(url);
        assert.strictEqual(host, 'pages.internal:9999', `the bot asked ${host}`);
        const facts = body && JSON.parse(body.get('facts')), what = h.mode(method, facts);
        if (method === 'PUT') h.sent.push(facts); else h.asked++;
        if (what === 'hang') return new Promise((_, no) => { signal.addEventListener('abort', () => no(signal.reason)); });
        if (what === 'away') throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED 10.0.0.7:9999'), { code: 'ECONNREFUSED' }) });
        if (typeof what === 'number') return answer(what, { error: `no, ${what}` });
        if (method === 'GET') { assert.strictEqual(pathname, '/votes'); return answer(200, { votes: Object.fromEntries([...h.votes].map(([id, x]) => [id, x.facts.n])), drawing: h.drawing }); }
        const id = pathname.replace('/votes/', ''), pictures = await Promise.all(body.getAll('picture').map(async (b) => Buffer.from(await b.arrayBuffer()).toString()));
        const no = wrong(facts, id, pictures.length);
        if (no) { h.refused.push(no); return answer(400, { error: no }); }
        const up = h.votes.get(id);
        if (up && up.facts.n > facts.n) return answer(409, { error: `there is a version ${up.facts.n} already` });
        h.votes.set(id, { facts, pictures });
        if (what === 'lost') throw new TypeError('terminated');
        return answer(200, { id, n: facts.n });
    };
    h.pages = W.createVotePages({ url: INSIDE, site: SITE, fetch: h.fetch, ms: 25 });
    /** The page that somebody sees at this link, or null. */
    h.at = (link) => {
        const [, name] = /^https:\/\/votes\.example\/([a-z0-9-]+)\/(?:\?v=\d+)?$/.exec(link) || [];
        assert.ok(name, `not a link to a page: ${link}`);
        return [...h.votes.values()].find((x) => x.facts.name === name) || null;
    };
    return h;
}
const pagesOf = (w) => w.state().pages || [];
const pageOf = (w, id) => pagesOf(w).find((p) => p.id === id);
/** The link to a web page in a message, or null. */
const shared = (m) => (m && /\[[Ww]eb page to share\]\(([^)]+)\)/.exec(said(m.body || m)) || [])[1] || null;
const versionIn = (link) => Number((/\?v=(\d+)$/.exec(link) || [0, 1])[1]);
/** Pages, and the edits they lead to. */
const quiet = async (w, ms = 12 * SECOND) => { await settle(); await w.advance(ms); await settle(); await w.advance(ms); await settle(); };

/** A world with pages and a real vote that is open, and its page is up. */
async function shown({ command = START, files = pics(3), h = helper() } = {}) {
    const w = await opened({ pages: h.pages }, command, files);
    w.h = h;
    await quiet(w);
    w.id = w.vote().id;
    w.up = (id = w.id) => (h.votes.get(id) || { facts: null }).facts;
    return w;
}
/** Every line that asks an official to do something. */
const acts = (w) => w.reports.filter((_, i) => w.acts[i]);

// ── lib/vote-page.js ────────────────────────────────────────────────────────

test('a link ends with words from the start of the question, in small letters and digits, and with the id', () => {
    for (const [question, name] of [
        ['New server icon?', 'new-server-icon-cake42'], ['Which banner for January?', 'which-banner-for-january-cake42'],
        ['Whose cake was the best at our summer party', 'whose-cake-was-the-best-at-our-cake42'], ['Exactly thirty characters here', 'exactly-thirty-characters-here-cake42'], ['Exactly thirty characters heres', 'exactly-thirty-characters-cake42'],
        ['Donaudampfschifffahrtsgesellschaftskapitän', 'donaudampfschifffahrtsgesellsc-cake42'], ['Größte Übung für Ægir? Łódź!', 'grosste-ubung-fur-aegir-lodz-cake42'], ['Pie or cake? 🥧', 'pie-or-cake-cake42'],
        ['最好的图标是哪个?', 'vote-cake42'], ['???', 'vote-cake42'], ['', 'vote-cake42'], ['  -- A   B --', 'a-b-cake42'], ['ＦＵＬＬ ｗｉｄｔｈ ①', 'full-width-1-cake42'],
        ['10000000000000000042 what', 'vote-cake42'], ['İstanbul', 'istanbul-cake42'],
    ]) assert.strictEqual(W.linkEnd(question, 'cake42'), name, question);
});
test('the color of a page is the one of the vote, and orange for the normal purple', () => {
    const of = (color) => W.factsOf({ ...vote({ color }), messageId: '1' }, 'x').accent;
    assert.deepStrictEqual([undefined, 'gold', 'blue', 'green', 'red', 'nonsense'].map(of), ['#d9791f', '#f1c40f', '#3498db', '#2ecc71', '#e74c3c', '#d9791f']);
    assert.strictEqual(W.pageColor(0x00000a), '#00000a', 'six digits also for a dark color');
});
test('the texts are written for Discord, and a page gets them without its signs, without a member and without an id', () => {
    const id = '100000000000000042';
    for (const [text, words] of [
        [`Is <@${id}> or <@!${id}> right?`, 'Is a member or a member right?'], [`For <@&${id}> in <#${id}>`, 'For a role in a channel'], [`Hat <:hat:${id}> <a:party:${id}>`, 'Hat hat party'], [`Use </vote now:${id}>`, 'Use /vote now'],
        ['Until <t:1798676979:R>?', 'Until a date?'], ['**Best** __cake__ *of* _all_ ~~x~~ ||y|| `z`', 'Best cake of all x y z'], ['snake_case and 2 * 3', 'snake_case and 2 * 3'], ['5 \\* stars \\_ok\\_', '5 * stars _ok_'], ['\\**a*', '*a'],
        ['See [the rules](https://example.com/x) first', 'See the rules first'], [`Number ${id}99?`, 'Number a number?'], ['a\u200b\u202eb\u0007 c', 'ab c'], ['  two   \n lines ', 'two lines'], [`<@${id}>`, 'a member'], ['<id:customize>', 'a channel'], ['# Big **** ???', '# Big **** ???'], ['I <3 cake', 'I <3 cake'], [`\\<@${id}>`, 'a member'], [`1234567890**${id.slice(0, 9)}**`, 'a number'], ['**__*all*__**', 'all'],
    ]) assert.strictEqual(W.clean(text, 200, 'nothing'), words, text);
    for (const nothing of ['', '   ', '\u200b', '\u0007', null, undefined]) assert.strictEqual(W.clean(nothing, 200, 'Community vote'), 'Community vote', JSON.stringify(nothing));
    assert.strictEqual(W.clean('x'.repeat(300), 60, '-').length, 60);
    assert.ok(W.clean(`${'x'.repeat(59)}👑`, 60, '-').isWellFormed(), 'never half an emoji');
});
test('the name of a picture that a member sent in stands on the page as it was typed', () => {
    const v = { ...vote({ fromMembers: true, web: true, choices: ['**bold** [Free](https://x.example)', '<@100000000000000042>', '\\o/'] }), messageId: '1' };
    assert.deepStrictEqual(W.factsOf(v, 'x').choices, ['**bold** [Free](https://x.example)', 'a member', '\\o/']);
    assert.deepStrictEqual(W.factsOf({ ...v, fromMembers: undefined }, 'x').choices, ['bold Free', 'a member', '\\o/']);
});
test('an open vote: only what stands on its post, no number of votes, no name and nothing that people typed', () => {
    const v = { ...votes(vote({ images: EACH }), [['1001', 0], ['1002', 'other', 'Plum pudding'], ['1003', 1]]), messageId: '77' };
    assert.deepStrictEqual(W.factsOf(v, 'https://discord.com/channels/g/votes/77'), { state: 'open', question: 'Best cake?', choices: ['Apple', 'Berry', 'Cocoa'], other: true, closes: (T0 + 7 * DAY) / 1000, accent: '#d9791f', vote: 'https://discord.com/channels/g/votes/77' });
    assert.strictEqual(W.factsOf(vote({ other: false }), 'x').other, false);
});
test('a closed vote: who came first and the numbers, still no name and no idea; the page of a vote that an older version closed says the same', () => {
    const cases = [
        ['nobody', [], {}, { first: [], other: false, votes: [0, 0, 0], otherVotes: 0 }],
        ['one winner', [['1001', 1], ['1002', 1], ['1003', 0]], {}, { first: [1], other: false, votes: [1, 2, 0], otherVotes: 0 }],
        ['a tie', [['1001', 0], ['1002', 2]], {}, { first: [0, 2], other: false, votes: [1, 0, 1], otherVotes: 0 }],
        ['Other', [['1001', 'other', 'Plum pudding'], ['1002', 'other', 'x'], ['1003', 1]], {}, { first: [], other: true, votes: [0, 1, 0], otherVotes: 2 }],
        ['a tie with Other', [['1001', 'other', 'Plum pudding'], ['1003', 1]], {}, { first: [1], other: true, votes: [0, 1, 0], otherVotes: 1 }],
        ['without Other', [['1001', 2]], { other: false, color: 'red', names: true, hideNumbers: true }, { first: [2], other: false, votes: [0, 0, 1] }],
    ];
    for (const [what, list, over, result] of cases) {
        const v = { ...votes(vote({ images: EACH, question: '**Best** cake?', ...over }), list), messageId: '77' }, facts = W.factsOf(v, 'LINK', { closed: true });
        assert.deepStrictEqual([facts.state, facts.result], ['closed', result], what);
        assert.doesNotMatch(JSON.stringify(facts), /100[123]|Plum/, what);
        assert.deepStrictEqual(W.pastFacts({ ...P.summary(v, v.closesAt), url: 'LINK' }), facts, `${what}, from the past`);
    }
    const named = { ...votes(vote({ images: EACH, fromMembers: true, web: true, choices: ['**bold**', 'a_b', 'C'] }), [['1001', 0]]), messageId: '7' };
    assert.deepStrictEqual(W.pastFacts({ ...P.summary(named, named.closesAt), url: 'LINK' }), W.factsOf(named, 'LINK', { closed: true }), 'the rows of the past have the names in another form');
});
test('whatever the texts are, the facts are what the helper takes', () => {
    const parts = ['<@100000000000000042>', '1234567890', '10000000000000042', '**', '_', '||', '\\', '👑', '\u200d', '\u202e', '\n', ' ', 'word', '-', '`', '[x](y)', '<:a:100000000000000042>', 'é', '最', '|', '<', '>', '#', '\ud83d', '１２３４５６７８９０'];
    let seed = 7;
    const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
    const some = (most) => Array.from({ length: rnd(14) }, () => parts[rnd(parts.length)]).join('').slice(0, most);
    for (let k = 0; k < 4000; k++) {
        const n = 2 + rnd(5), v = { ...vote({ question: some(200), choices: Array.from({ length: n }, () => some(60)), images: ['1.png'], fromMembers: rnd(2) === 1, other: rnd(2) === 1 }), id: 'mj3k9x2a', messageId: '1' };
        const facts = W.factsOf(v, 'https://discord.com/channels/g/votes/10000000000000042', { closed: rnd(2) === 1 });
        assert.strictEqual(wrong({ v: 1, id: v.id, name: W.linkEnd(v.question, v.id), n: 1, ...facts }, v.id, 1), null, JSON.stringify([v.question, v.choices]));
    }
});
test('without both variables there are no pages, and with a wrong one neither', () => {
    const made = (url, site) => W.createVotePages({ url, site, fetch: () => assert.fail('nothing is asked') });
    for (const [url, site] of [[undefined, undefined], ['', ''], [INSIDE, undefined], [undefined, SITE], [INSIDE, ''], ['pages.internal:9999', SITE], [INSIDE, 'votes.example'], [INSIDE, 'http://votes.example'], ['ftp://x', SITE], [INSIDE, `${SITE}/) [x](https://evil.example`], [INSIDE, `${SITE}/somewhere`]]) assert.strictEqual(made(url, site), null, `${url} ${site}`);
    for (const site of [SITE, `${SITE}/`, ` ${SITE} `]) assert.strictEqual(made(`${INSIDE}/`, site).site, SITE);
});
test('sending: a form with the facts first and then every picture; and only an answer that names this version counts', async () => {
    const h = helper(), facts = { v: 1, id: 'abcdef12', name: 'best-cake-abcdef12', n: 3, ...W.factsOf(vote(), 'https://discord.com/channels/g/votes/10000000000000042') };
    let form;
    const pages = (reply) => W.createVotePages({ url: `${INSIDE}/`, site: SITE, ms: 25, fetch: async (url, options) => { form = { url, ...options }; return reply(url, options); } });
    await pages(h.fetch).send(facts, [Buffer.from('one'), Buffer.from('two'), Buffer.from('three')]);
    assert.deepStrictEqual([form.url, form.method, [...form.body.keys()]], [`${INSIDE}/votes/abcdef12`, 'PUT', ['facts', 'picture', 'picture', 'picture']]);
    assert.deepStrictEqual(h.votes.get('abcdef12'), { facts, pictures: ['one', 'two', 'three'] });
    for (const reply of [{ id: 'abcdef12', n: 2 }, {}, []]) await assert.rejects(pages(async () => answer(200, reply)).send(facts, []), /answer/);
    await assert.rejects(pages(async () => new Response('<html>', { status: 200 })).send(facts, []));
    await assert.rejects(pages(async () => answer(413, { error: 'too big' })).send(facts, []), (e) => e.status === 413 && /413/.test(e.message) && /too big/.test(e.message));
    await assert.rejects(pages(async () => new Response('gateway', { status: 502 })).send(facts, []), (e) => e.status === 502);
    const { mode } = h;
    h.mode = () => 'away';
    await assert.rejects(pages(h.fetch).send(facts, []), (e) => e.status === undefined && /ECONNREFUSED/.test(e.message) && !/10\.0\.0\.7|internal/.test(e.message), 'its address is nobody\'s business');
    h.mode = () => 'hang';
    await assert.rejects(pages(h.fetch).send(facts, []), (e) => e.status === undefined && /no answer/.test(e.message));
    h.mode = mode;
    assert.deepStrictEqual(await pages(h.fetch).list(), { votes: { abcdef12: 3 }, drawing: 'ok' });
});

// ── The link in our posts ───────────────────────────────────────────────────

const PAGE = `https://${'a'.repeat(50)}.up.railway.app/${'n'.repeat(30)}-mj3k9x2a/?v=999`;
const VOTE_URL = 'https://discord.com/channels/g/votes/1';
test('the link stands on the post, the last call and the result, always in a text, and the bot recognizes its own posts as before', () => {
    const v = { ...votes(vote({ images: EACH, runoffOf: 'v0' }), [['1', 0], ['2', 0]]), messageId: '1', call: { for: T0 + 7 * DAY } };
    for (const [what, make] of [
        ['open', (page) => P.render(v, { state: 'open', page })], ['closed', (page) => P.render(v, { state: 'closed', page })],
        ['result', (page) => P.resultPayload(v, VOTE_URL, [], page)], ['a result with a run-off', (page) => P.result({ ...P.summary(v, T0), url: VOTE_URL, runoff: `${VOTE_URL}9`, page })],
    ]) {
        const b = fits(make(PAGE), what);
        assert.strictEqual(shared(b), PAGE, what);
        assert.ok(!buttons(b).some((x) => x.url === PAGE), 'never a button');
        assert.deepStrictEqual(make(undefined), JSON.parse(JSON.stringify(make(undefined))), what);
        assert.strictEqual(said(b).replace(`\n🔗 [Web page to share](${PAGE})`, ''), said(make(undefined)), `${what}: nothing else changes`);
        assert.deepStrictEqual([P.isPostOf(b, 'v1'), P.isResultOf(b, VOTE_URL), P.isResultOf(b, PAGE)], [what === 'open', what.includes('result'), false], what);
    }
    const texts = V.all(P.render(v, { state: 'open', page: PAGE })).filter((c) => c.type === 10).map((c) => c.content);
    assert.match(texts.at(-1), /closes <t:(\d+):R>/, 'the script that exchanges pictures reads the time in the last text');
    assert.ok(texts.at(-1).includes(PAGE));
    for (const call of [{ for: v.closesAt }, { for: v.closesAt - DAY }]) {
        const m = P.callMessage({ ...v, call }, VOTE_URL, PAGE);
        assert.strictEqual(m.content, `${P.callMessage({ ...v, call }, VOTE_URL).content} · 🔗 [web page to share](${PAGE})`);
        assert.deepStrictEqual([P.isCallOf(m, VOTE_URL), P.isCallOf(m, PAGE), fitsPlain(m, 'call').flags], [true, true, 4]);
    }
    assert.ok(!P.isCallOf({ content: `⏰ **Last call!** [x](${VOTE_URL}2) · [web page to share](${PAGE})` }, VOTE_URL));
});
test('the longest link fits on the longest posts', () => {
    for (const idea of ['👑'.repeat(100), '*'.repeat(200), 'W'.repeat(200)]) for (const over of [{}, { images: ['1.png'] }, { names: true }, { names: true, hideNumbers: true }]) {
        const v = { ...worst(() => idea, over), reworded: [WORST_CHOICES] };
        for (const state of ['open', 'closed']) fits(P.render(v, { state, page: PAGE }), `${state} ${JSON.stringify(over)}`);
        fits(P.result({ ...P.summary(v, T0), url: VOTE_URL, runoff: VOTE_URL, page: PAGE, spelled: true, pictures: SIX.map((name, i) => ({ name, label: WORST_CHOICES[i] })) }), 'the result');
    }
    fitsPlain(P.callMessage({ ...vote({ question: WORST_QUESTION }), call: { for: 0 } }, VOTE_URL, PAGE), 'the last call');
});

// ── Without the two variables ───────────────────────────────────────────────

test('WITHOUT THE TWO VARIABLES everything is what it was in version 3.56.0: every message, answer, line, saved state and call', async () => {
    const before = require('./fixtures/before-vote-pages.json');
    assert.ok(before.length > 250);
    assert.deepStrictEqual(inShort(await quietly(() => story())), before);
});
test('A HELPER THAT NEVER ANSWERS changes nothing for a vote: its posts, private messages, last call, result and run-off are those of 3.56.0', async () => {
    const before = require('./fixtures/before-vote-pages.json').filter((x) => /^(setup|plain) (posts|private|deleted) /.test(x));
    for (const mode of ['hang', 'away', 503, 500, 'garbage']) {
        const h = helper();
        h.mode = () => mode;
        if (mode === 'garbage') h.fetch = async () => new Response('?', { status: 200 });
        const now = inShort(await quietly(() => story({ pages: W.createVotePages({ url: INSIDE, site: SITE, ms: 5, fetch: h.fetch }) })));
        assert.deepStrictEqual(now.filter((x) => /^(setup|plain) (posts|private|deleted) /.test(x)), before, String(mode));
    }
});

// ── A page for every real vote ──────────────────────────────────────────────

test('a real vote gets a page: the post first and without a link, then the page, then the link on the post and one line for the officials', async () => {
    const h = helper(), w = world({ pages: h.pages });
    const told = await w.say(START, { files: pics(3) }), id = w.vote().id, [post] = w.posts();
    assert.strictEqual(shared(V.body(post.payload)), null, 'there is no page yet');
    assert.match(told, /is open until[^]*public web page[^]*as soon as the page is there/);
    await quiet(w);
    const { facts, pictures } = h.votes.get(id);
    assert.deepStrictEqual(facts, { v: 1, id, name: `best-cake-${id}`, n: 1, state: 'open', question: 'Best cake?', choices: ['Apple', 'Berry', 'Cocoa'], other: true, closes: (T0 + 7 * DAY) / 1000, accent: '#d9791f', vote: w.link(post) });
    assert.deepStrictEqual(pictures.map((p) => p.replace(/\?.*/, '')), EACH.map((name) => `bytes behind https://cdn.invalid/attachments/${post.id}/${name}`), 'the pictures on the post, in the order of the choices');
    assert.strictEqual(shared(post), `${SITE}/best-cake-${id}/`);
    assert.strictEqual(h.at(shared(post)).facts.n, 1);
    assert.deepStrictEqual(w.reports.filter((x) => /web page/.test(x)), [`🖼️ **Picture vote** — “Best cake?”: its web page is up: ${SITE}/best-cake-${id}/`]);
    assert.deepStrictEqual([h.sent.length, w.sends, acts(w)], [1, 1, []]);
    await w.run(w.now + 2 * HOUR);
    await w.click('1001', 0); await w.idea('1002', 'Plum'); await w.say('hide 1002', { from: MOD }); await quiet(w);
    assert.strictEqual(h.sent.length, 1, 'votes, typed ideas and hiding one change nothing on the page');
    assert.doesNotMatch(JSON.stringify([...h.votes]), /Plum|100[12]/);
    assert.strictEqual(shared(post), `${SITE}/best-cake-${id}/`, 'and the link stays while the numbers change');
});
test('one picture for the whole vote', async () => {
    const w = await shown({ files: [pic()] });
    assert.deepStrictEqual([w.h.votes.get(w.id).pictures.length, w.up().choices.length], [1, 3]);
});
test('the switch in the setup panel: on by default, and a vote without a page stays without one to the end', async () => {
    const h = helper(), w = await panelled('new Best cake? | Apple | Berry | Cocoa', pics(3), { pages: h.pages });
    assert.deepStrictEqual([chosen(w.panel.body, 'options'), menuOf(w.panel.body, 'options').options.length], [['other', 'dms', 'call', 'web'], 6]);
    assert.match(menuOf(w.panel.body, 'options').options.at(-1).description, /Anybody with the link sees the pictures, and later the result\. It names no member/);
    fits(w.panel.body, 'the panel');
    await w.use('options', { values: ['other', 'dms', 'call'] });
    assert.deepStrictEqual([w.draft().web, chosen(w.panel.body, 'options')], [false, ['other', 'dms', 'call']]);
    await w.use('color', { values: ['red'] });
    assert.strictEqual(w.draft().web, false, 'another menu does not switch it on again');
    await w.use('start');
    await quiet(w);
    await w.click('1001', 0); await w.click('1002', 1);
    await w.say('close real'); await quiet(w); await w.boot(); await quiet(w);
    assert.deepStrictEqual([h.sent, pagesOf(w), w.messages.map(shared).filter(Boolean)], [[], [], []]);
    assert.doesNotMatch(w.replies.map(said).join('\n'), /public web page to share/);

    const again = w.press(ADMIN, `pv:${w.state().offers[0].id}:again`, { on: w.messages.find((m) => /^🤝/.test(m.body.content || '')) });
    await again.done; await quiet(w);
    assert.deepStrictEqual([w.vote().web, h.sent], [false, []], 'and its run-off has none either');

    const on = await panelled('new', pics(2), { pages: helper().pages });
    await on.use('options', { values: [] });
    await on.use('options', { values: ['web'] });
    assert.deepStrictEqual(['web' in on.draft(), chosen(on.panel.body, 'options')], [false, ['web']], 'ticked again, it is a plain vote again');
});
test('a panel from the version before has no such entry: what is picked there says nothing about a page', async () => {
    const h = helper(), w = await panelled('new Best cake? | Apple | Berry | Cocoa', pics(3));
    w.pages = h.pages;
    w.restart();
    await w.use('options', { values: ['other'] });                              // on the old panel, which had five entries
    assert.ok(!('web' in w.draft()));
    assert.ok(chosen(w.panel.body, 'options').includes('web'), 'the new one shows it');
    await w.use('start'); await quiet(w);
    assert.strictEqual(h.votes.size, 1);
});
test('PICTURES FROM THE MESSAGE OF SOMEBODY ELSE, who was not asked: no page by itself, and whoever starts the vote reads why', async () => {
    const h = helper(), words = 'Best fan art? | Apple | Berry';
    const plain = world({ pages: h.pages });
    const told = await plain.say(`start ${words}`, { reference: pics(2), referenceBy: '1001' }); await quiet(plain);
    assert.match(told, /✅ The vote is open until[^]*no web page, because the pictures are from somebody else's message/);
    assert.deepStrictEqual([h.sent, pagesOf(plain), shared(plain.posts()[0])], [[], [], null]);

    const w = await panelled(`new ${words}`, [], { pages: h.pages }, (() => { const x = world({ pages: h.pages }), { say } = x; x.say = (typed, options) => say(typed, { ...options, reference: pics(2), referenceBy: '1001' }); return x; })());
    const option = () => menuOf(w.panel.body, 'options').options.find((o) => o.value === 'web');
    assert.deepStrictEqual([option().default, /public web[^]*somebody else[^]*ask/.test(option().description)], [false, true], option().description);
    fits(w.panel.body, 'the panel');
    await w.use('color', { values: ['red'] });
    assert.strictEqual(option().default, false, 'another menu does not switch it on');
    await w.use('options', { values: ['other', 'web'] });
    assert.deepStrictEqual([option().default, /somebody else/.test(option().description)], [true, true], 'an official can switch it on');
    await w.use('color', { values: ['gold'] });
    assert.strictEqual(option().default, true);
    await w.use('start'); await quiet(w);
    assert.strictEqual(h.votes.size, 1);
    assert.doesNotMatch(JSON.stringify(w.state().open), /untold/);

    const mine = world({ pages: helper().pages });
    assert.match(await mine.say(`start ${words}`, { reference: pics(2), referenceBy: ADMIN }), /public web page to share/, 'their own message, and nobody has to be asked');
    const attached = world({ pages: helper().pages });
    assert.match(await attached.say(`start ${words}`, { files: pics(2), reference: pics(2), referenceBy: '1001' }), /public web page to share/, 'the pictures on the command count');
    assert.doesNotMatch(await mine.say(`test ${words}`, { channel: 'lab', reference: pics(2), referenceBy: '1001' }), /web page/, 'a test vote never has one, so there is nothing to say');
    const without = world();
    assert.doesNotMatch(await without.say(`start ${words}`, { reference: pics(2), referenceBy: '1001' }), /web page/);
    await without.say('cancel real'); await without.say(`new ${words}`, { reference: pics(2), referenceBy: '1001' });
    assert.doesNotMatch(without.disk, /untold|"web"/);
});
test('officials read BEFORE the start that the pictures get on the public web: in the words about the command and in the preview', async () => {
    const w = world({ pages: helper().pages }), public_ = /public web page/;
    for (const typed of ['start', 'test', 'preview']) assert.match(await w.say(typed), public_, typed);
    const preview = await w.say('preview Best pie? | Apple | Berry', { files: pics(2) });
    assert.match(preview, /Nothing is posted yet\.[^]*`!picvote start`[^]*public web page[^]*`!picvote new`/);
    assert.doesNotMatch(await w.say('preview Best pie? | Apple | Berry', { reference: pics(2), referenceBy: '1001' }), public_, 'that one would get none');
    assert.doesNotMatch((await panelled('new', pics(2), { pages: helper().pages }), said(w.lastReply)), /undefined/);
    for (const over of [{}, { names: true }]) fits(P.render(worst(() => 'w'.repeat(P.LIMITS.idea), over), { state: 'preview', goesPublic: true }), 'the longest preview');
    const without = world();
    for (const typed of ['start', 'preview Best pie? | Apple | Berry']) assert.doesNotMatch(await without.say(typed, { files: pics(2) }), /web page/, typed);
});
test('a setup from before there were pages is started after that: the line that stays of it says that the vote gets a public one', async () => {
    const h = helper(), w = await panelled('new Best cake? | Apple | Berry | Cocoa', pics(3));
    w.pages = h.pages;
    w.restart();
    await w.use('start');
    assert.match(said(w.panel.body), /^✅ The vote is open until[^]*public web page[^]*`!picvote page remove`/);
    await quiet(w); await w.use('start');
    assert.match(said(w.panel.body), /public web page/, 'a second press says the same');

    const off = await panelled('new Best cake? | Apple | Berry | Cocoa', pics(3), { pages: h.pages });
    await off.use('options', { values: ['other'] }); await off.use('start');
    assert.doesNotMatch(said(off.panel.body), /web page/);
});
test('a test vote never gets a page, and neither does a preview, a setup or a try from the panel', async () => {
    const h = helper(), w = await panelled('new Best cake? | Apple | Berry | Cocoa', pics(3), { pages: h.pages });
    await w.use('test'); await quiet(w);
    await w.say('close test'); await quiet(w);
    await w.say('test Best pie? | Apple | Berry', { files: pics(2), channel: 'lab' });
    await w.say('preview Best pie? | Apple | Berry', { files: pics(2) });
    await quiet(w); await w.run(w.now + HOUR);
    assert.deepStrictEqual([h.sent, pagesOf(w), w.messages.map(shared).filter(Boolean)], [[], [], []]);
    assert.doesNotMatch(w.replies.map(said).join('\n'), /public web page to share/);
    assert.match(await w.say('page', { channel: 'lab' }), /test vote never gets a web page/);
});
test('THE VOTE THAT IS OPEN when this version comes has its own page already: it gets no second one, not after an edit, a last call, a restart or its end', async () => {
    const h = helper(), w = handedOver();
    w.pages = h.pages;
    await w.boot(); await quiet(w);
    const { messageId } = OLD.vote;
    await w.click('1003', 1);
    await w.press(ADMIN, `pv:${OLD.vote.id}:more:0`, { kind: 'select', values: ['1'], on: { ...w.posts()[0], body: w.posts()[0].body } }).done;
    await quiet(w);
    assert.match(await w.say('page'), /The bot makes no web page for this vote/);
    assert.match(await w.say('page remove'), /The bot makes no web page for this vote/);
    await w.boot();
    await w.run(w.vote().closesAt + HOUR, HOUR / 2); await quiet(w);
    await w.boot(); await quiet(w);
    assert.match(await w.say('page 1'), /The bot makes no web page for this vote/);
    assert.deepStrictEqual([w.results().length, w.state().past.length, h.sent, pagesOf(w), w.messages.map(shared).filter(Boolean)], [1, 1, [], [], []]);
    assert.ok(w.messages.some((m) => m.id === messageId));
});

// ── What changes on the page ────────────────────────────────────────────────

test('an edit makes a new version at the same address: the link gets the number, on the post and in the last call', async () => {
    const w = await shown(), name = `best-cake-${w.id}`;
    const panel = await editing(w);
    await panel.words('Which pie is the best?', ['Apple', 'Berry', 'Cherry']); await quiet(w);
    assert.deepStrictEqual([w.up().n, w.up().name, w.up().question, w.up().choices], [2, name, 'Which pie is the best?', ['Apple', 'Berry', 'Cherry']]);
    assert.strictEqual(shared(w.posts()[0]), `${SITE}/${name}/?v=2`);
    assert.strictEqual(w.reports.filter((x) => /web page/.test(x)).length, 1, 'no line for that');
    await w.run(w.vote().closesAt - 11 * HOUR, HOUR); await quiet(w);
    const [call] = w.in('general');
    assert.match(call.body.content, /^⏰ \*\*Last call!\*\*/);
    assert.deepStrictEqual([shared(call.payload), shared(call)], [`${SITE}/${name}/?v=2`, `${SITE}/${name}/?v=2`], 'from the start, not with an edit');
    const calls = w.in('general').length;
    await (await editing(w)).days(2); await quiet(w); await w.run(w.now + 5 * MINUTE); await quiet(w);
    assert.deepStrictEqual([w.up().n, w.up().closes, shared(w.posts()[0]), shared(call), w.in('general').length], [3, w.vote().closesAt / 1000, `${SITE}/${name}/?v=3`, `${SITE}/${name}/?v=3`, calls]);
    assert.match(call.body.content, /^⏰ \*\*More time:\*\*/);
});
test('the last call does not wait for a page. It gets the link later, also when its answer was lost', async () => {
    const h = helper();
    h.mode = () => 503;
    const w = await opened({ pages: h.pages }, `${START} | 3 days`, pics(3));
    await quietly(() => w.run(w.vote().closesAt - 12 * HOUR + MINUTE, HOUR / 2));
    const [call] = w.in('general');
    assert.ok(call && !shared(call));
    h.mode = () => null;
    await w.say('page'); await quiet(w); await w.run(w.now + 2 * MINUTE);
    assert.ok(shared(call) && h.at(shared(call)), call.body.content);
    assert.strictEqual(w.in('general').length, 1);
    assert.deepStrictEqual(w.reports.filter((x) => /last call/.test(x)), []);

    const lost = await shown({ command: `${START} | 3 days` });
    lost.onSend = (when, _, channel) => { if (when === 'after' && channel === 'general') { lost.onSend = null; throw V.unavailable(); } };
    await lost.run(lost.vote().closesAt - 11 * HOUR, HOUR / 2); await quiet(lost);
    assert.deepStrictEqual([lost.in('general').length, lost.vote().call.messageId], [1, lost.in('general')[0].id], 'found again with the link in it');
});
test('THE END: the closed post and the result carry the number that the page gets right after, and the page shows who won', async () => {
    const w = await shown(), { h } = w;
    await (await editing(w)).days(1); await quiet(w);
    await w.click('1001', 1); await w.click('1002', 1); await w.click('1003', 0); await w.idea('1004', 'Plum');
    await w.run(w.vote().closesAt - MINUTE, 6 * HOUR); await quiet(w);
    const order = [];
    h.mode = (method, facts) => { order.push(facts ? `page ${facts.n}` : method); return null; };
    w.onSend = (when, payload) => { if (when === 'before' && linkOf(V.body(payload))) order.push(`result ${versionIn(shared(V.body(payload)))}, vote ${w.vote() ? 'open' : 'past'}`); };
    await w.run(w.now + 3 * MINUTE); await quiet(w);
    assert.deepStrictEqual(order, ['result 3, vote open', 'page 3']);
    const [result] = w.results(), [post] = w.posts();
    assert.deepStrictEqual([versionIn(shared(result)), versionIn(shared(post)), w.up().n], [3, 3, 3]);
    assert.deepStrictEqual([w.up().state, w.up().closes, w.up().result], ['closed', w.state().past[0].closedAt / 1000, { first: [1], other: false, votes: [1, 2, 0], otherVotes: 1 }]);
    assert.match(said(post.body), /^Closed /m);
    const edits = w.edits.length;
    await w.run(w.now + 3 * HOUR); await quiet(w); await w.boot(); await quiet(w);
    assert.deepStrictEqual([h.votes.get(w.id).facts.n, w.edits.length, w.results().length], [3, edits, 1], 'and then it is over');
    assert.doesNotMatch(said(w.letters('1001', 'result')[0].body) + JSON.stringify(w.letters('1001')[0].body), /votes\.example/, 'the private messages stay as they are');
    assert.match(w.in('general').map((m) => m.body.content).join(), /^🏆 “Best cake\?” is decided/);
    assert.ok(!shared(w.in('general')[0]));
});
test('ending it early: the page gets the real time and the result', async () => {
    const w = await shown();
    await w.click('1001', 0); await w.click('1002', 2);
    const at = w.now;
    await w.say('close real'); await quiet(w);
    assert.deepStrictEqual([w.up().state, w.up().closes, w.up().result.first, versionIn(shared(w.results()[0])), versionIn(shared(w.posts()[0]))], ['closed', Math.floor(at / 1000), [0, 2], 2, 2]);
});
test('the helper is away at the end: the posts do not wait, and the page follows within the day, at the address and with the number that stand there', async () => {
    const w = await shown(), { h } = w;
    await w.click('1001', 0);
    h.mode = () => 'away';
    await quietly(() => w.say('close real'));
    assert.strictEqual(w.results().length, 1);
    await quietly(() => w.run(w.now + 5 * HOUR, 5 * MINUTE));
    assert.deepStrictEqual([w.up().n, w.up().state], [1, 'open']);
    const tries = h.sent.length - 1;
    assert.ok(tries >= 6 && tries <= 10, `${tries} tries in 5 hours`);
    h.mode = () => null;
    await w.run(w.now + 61 * MINUTE, MINUTE); await quiet(w);
    assert.deepStrictEqual([w.up().n, w.up().state, versionIn(shared(w.results()[0])), versionIn(shared(w.posts()[0]))], [2, 'closed', 2, 2]);
    assert.deepStrictEqual(acts(w).filter((x) => /web page/.test(x)), []);
});
test('the result needs several tries: the page keeps the number that stands on the closed post', async () => {
    const w = await shown();
    let fail = 5;
    w.onSend = (when, payload) => { if (when === 'before' && linkOf(V.body(payload)) && fail-- > 0) throw V.unavailable(); };
    await quietly(async () => { await w.say('close real'); await w.run(w.now + 40 * MINUTE); await quiet(w); });
    assert.deepStrictEqual([fail < 0, w.results().length, w.up().n, versionIn(shared(w.posts()[0])), versionIn(shared(w.results()[0]))], [true, 1, 2, 2, 2]);
});
test('no page was there in time: closed post and result have no dead link, and the result gets one once the page is up', async () => {
    const h = helper();
    h.mode = () => 'hang';
    const w = await opened({ pages: h.pages }, START, pics(3));
    await w.click('1001', 0);
    await quietly(() => w.say('close real')); await new Promise((done) => setTimeout(done, 40)); await quietly(() => quiet(w));
    assert.deepStrictEqual([shared(w.results()[0]), shared(w.posts()[0])], [null, null]);
    h.mode = () => null;
    await new Promise((done) => setTimeout(done, 60));
    await quietly(() => w.run(w.now + 90 * MINUTE)); await quiet(w); await w.run(w.now + 2 * MINUTE);
    const id = w.state().past[0].id;
    assert.deepStrictEqual([h.votes.get(id).facts.state, h.at(shared(w.results()[0])).facts.n, versionIn(shared(w.results()[0]))], ['closed', h.votes.get(id).facts.n, h.votes.get(id).facts.n]);
    assert.strictEqual(w.results().length, 1);
});
test('a vote that is cancelled: the page says so and loses its pictures, and nothing is kept about it', async () => {
    const w = await shown(), { h } = w;
    const link = shared(w.posts()[0]);
    await w.say('cancel real'); await quiet(w);
    assert.deepStrictEqual(h.at(link), { facts: { v: 1, id: w.id, name: `best-cake-${w.id}`, n: 2, state: 'called-off' }, pictures: [] });
    assert.deepStrictEqual([pagesOf(w), w.messages], [[], []]);
    await w.say(START, { files: pics(2 + 1) }); await quiet(w);
    assert.notStrictEqual(w.vote().id, w.id);
    assert.deepStrictEqual([...h.votes.values()].map((x) => x.facts.state), ['called-off', 'open'], 'the same question again gets a page of its own');
});
test('a vote whose post somebody deletes by hand ends the same way for its page', async () => {
    const w = await shown();
    w.messages = w.messages.filter((m) => m.channelId !== 'votes');
    await w.run(w.now + 2 * HOUR, 5 * MINUTE); await quiet(w);
    assert.deepStrictEqual([w.state().open, w.up().state, pagesOf(w)], [[], 'called-off', []]);
});
test('cancelled before the page was tried: the helper never hears of it. Cancelled while it is being made: it is called off right after', async () => {
    const h = helper(), w = world({ pages: h.pages });
    w.client.rest.get = ((get) => async (...a) => { if (/messages\/\d+$/.test(a[0])) throw V.unavailable(); return get(...a); })(w.client.rest.get);   // the pictures cannot be fetched
    await w.say(START, { files: pics(3) }); await quietly(() => quiet(w));
    await quietly(() => w.say('cancel real')); await quietly(() => quiet(w));
    assert.ok(h.sent.every((f) => f.state === 'called-off'));

    const slow = helper(), x = world({ pages: slow.pages });
    let go;
    slow.fetch = ((fetch) => async (url, o) => { if (o.method === 'PUT' && !go) await new Promise((done) => { go = done; }); return fetch(url, o); })(slow.fetch);
    x.pages = W.createVotePages({ url: INSIDE, site: SITE, ms: 60000, fetch: (...a) => slow.fetch(...a) });
    x.restart();
    await x.say(START, { files: pics(3) }); await settle();
    const id = x.vote().id;
    await x.say('cancel real'); await settle();
    assert.strictEqual(slow.sent.length, 0);
    go(); await quiet(x);
    assert.deepStrictEqual([slow.sent.map((f) => f.state), slow.votes.get(id).facts.n, pagesOf(x)], [['open', 'called-off'], 2, []]);
});
test('cancelled before the bot could even ask what is there: the helper never hears of the vote', async () => {
    const h = helper(), w = world({ pages: { site: SITE, send: h.pages.send, list: () => new Promise((done) => { h.go = () => done({ votes: {}, drawing: 'ok' }); }) } });
    await w.say(START, { files: pics(3) }); await settle();
    await w.say('cancel real'); await settle();
    h.go(); await quiet(w);
    assert.deepStrictEqual([h.sent, pagesOf(w)], [[], []]);
});
test('taken down while the pictures are on their way to the bot: they are never sent', async () => {
    const h = helper(), w = world({ pages: h.pages });
    let go;
    w.onDownload = (a) => (a.name || go ? null : new Promise((done) => { go = done; }));
    await w.say(START, { files: pics(3) }); await settle();
    await w.say('page remove'); await settle();
    go(); await quiet(w);
    assert.deepStrictEqual(h.sent.map((f) => f.state), ['removed']);
});
test('taken down while it is being made: the officials hear of the end, not of what was on its way', async () => {
    const h = helper(), w = world({ pages: h.pages });
    let go;
    w.pages = W.createVotePages({ url: INSIDE, site: SITE, ms: 60000, fetch: async (url, o) => { if (o.method === 'PUT' && !go) await new Promise((done) => { go = done; }); return h.fetch(url, o); } });
    w.restart();
    await w.say(START, { files: pics(3) }); await settle();
    await w.say('page remove'); await settle();
    go(); await quiet(w);
    assert.deepStrictEqual([h.sent.map((f) => f.state), shared(w.posts()[0]), w.reports.filter((x) => /web page/.test(x))], [['open', 'removed'], null, ['🖼️ **Picture vote** — “Best cake?”: its web page is down.']]);

    const late = helper(), x = world({ pages: late.pages });
    late.mode = () => 503;
    await quietly(async () => { await x.say(START, { files: pics(3) }); await quiet(x); await x.say('cancel real'); await x.run(x.now + 20 * MINUTE); });
    late.mode = () => null;
    await x.run(x.now + 20 * MINUTE); await quiet(x);
    assert.deepStrictEqual([pagesOf(x), [...late.votes.values()].map((y) => y.facts.state), x.reports.filter((y) => /web page/.test(y))], [[], ['called-off'], []], 'cancelled before its page was ever up: nobody has to hear of that page');
});
test('a post that Discord answers with an error gets its page when it is found, not before; and when it never comes there is none', async () => {
    for (const ms of [2 * MINUTE, null]) {
        const h = helper(), w = V.late(world({ pages: h.pages }), ms);
        assert.doesNotMatch(await quietly(() => w.say(START, { files: pics(3) })), /web page/);
        await w.run(w.now + MINUTE); await quiet(w);
        assert.deepStrictEqual([h.sent, pagesOf(w)], [[], []]);
        await w.run(w.now + 12 * MINUTE); await quiet(w);
        assert.deepStrictEqual([h.votes.size, pagesOf(w).length], ms ? [1, 1] : [0, 0]);
        if (ms) assert.ok(h.at(shared(w.posts()[0])));
    }
});
test('a tie: the run-off gets a page of its own, and the result keeps the link to the first one', async () => {
    const h = helper(), w = await tied({ w: world({ pages: h.pages }) });
    await quiet(w); await w.again(); await quiet(w); await w.run(w.now + 2 * MINUTE); await quiet(w);
    const [first] = w.state().past, second = w.vote();
    assert.deepStrictEqual([h.votes.get(first.id).facts.state, h.votes.get(second.id).facts.question, h.votes.get(second.id).pictures.length], ['closed', 'Run-off: Best cake?', 2]);
    const result = w.results()[0], post = w.messages.find((m) => m.id === second.messageId);
    assert.match(said(result.body), /This tie goes to a run-off/);
    assert.deepStrictEqual([h.at(shared(result)).facts.id, h.at(shared(post)).facts.id], [first.id, second.id]);
});
/** "Vote again" under the question to the officials. Returns the answer. */
const voteAgain = async (w) => {
    const i = w.press(ADMIN, `pv:${w.state().offers.at(-1).id}:again`, { on: w.messages.find((m) => /^🤝/.test(m.body.content || '')) });
    await i.done; await quiet(w); await w.run(w.now + 2 * MINUTE); await quiet(w);
    return heard(i);
};
test('A PAGE THAT WAS TAKEN DOWN does not come back with the run-off: not when it went before the end, not when it went after it, and not in the last second', async () => {
    for (const when of ['before the end', 'after the end', 'while the post of the run-off is on its way']) {
        const w = await shown(), { h } = w;
        const remove = async (typed) => { await w.say(typed); await quiet(w); };
        if (when === 'before the end') await remove('page remove');
        await w.click('1001', 0); await w.click('1002', 1);
        await w.say('close real'); await quiet(w);
        if (when === 'after the end') await remove('page remove 1');
        let going = null;
        if (/on its way/.test(when)) w.onSend = (phase, payload, channel) => { if (phase === 'after' && channel === 'votes' && !going) going = w.say('page remove 1'); };
        const told = await voteAgain(w);
        await going;
        assert.match(told, /✅ The vote is open until/, when);
        assert.doesNotMatch(told, /web page/, when);
        assert.deepStrictEqual([[...h.votes.values()].map((x) => x.facts.state), pagesOf(w).length, shared(w.posts().at(-1))], [['removed'], 1, null], when);
        assert.match(await w.say('page'), /The bot makes no web page for this vote/, when);
    }
});
test('taken down and made again before the button is pressed: then the run-off has a page too', async () => {
    const w = await shown(), { h } = w;
    await w.click('1001', 0); await w.click('1002', 1); await w.say('close real'); await quiet(w);
    await w.say('page remove 1'); await quiet(w); await w.say('page 1'); await quiet(w);
    assert.match(await voteAgain(w), /public web page to share/);
    assert.deepStrictEqual([...h.votes.values()].map((x) => x.facts.state), ['closed', 'open']);
});
test('a tie of a vote without a page: its run-off has none either, also when the bot no longer knows why', async () => {
    const old = handedOver(), h = helper();                                     // open since before there were pages
    old.pages = h.pages;
    await old.boot();
    const counts = old.counts(), most = Math.max(...counts.slice(0, 2));
    let who = 5000;
    for (const i of [0, 1]) for (let n = counts[i]; n < most + 5; n++) await old.click(String(who++), i);
    await old.say('close real'); await quiet(old);
    assert.doesNotMatch(await voteAgain(old), /web page/);
    assert.deepStrictEqual([h.sent, pagesOf(old)], [[], []]);

    // Switched off in the setup, and an older version closed it. That one drops `web`.
    const w = await panelled('new Best cake? | Apple | Berry', pics(2), { pages: h.pages });
    await w.use('options', { values: ['other', 'dms', 'call'] }); await w.use('start');
    await w.click('1001', 0); await w.click('1002', 1); await w.say('close real'); await quiet(w);
    const s = w.state();
    delete s.offers[0].web; delete s.past[0].web;
    w.disk = JSON.stringify(s);
    await w.boot();
    assert.doesNotMatch(await voteAgain(w), /web page/);
    assert.deepStrictEqual([h.sent, pagesOf(w)], [[], []]);
});

// ── When it does not work ───────────────────────────────────────────────────

test('a helper that never answers holds nothing up: votes, the last call, a closing and the result come at the same time as without one', async () => {
    const when = async (pages) => {
        const w = await opened({ pages }, `${START} | 3 days`, pics(3));
        await w.click('1001', 0); await w.run(w.vote().closesAt - 12 * HOUR + MINUTE, HOUR);
        const call = w.in('general').map((m) => m.at);
        await w.run(w.vote().closesAt + MINUTE, HOUR / 4);
        return [call, w.results().map((m) => m.at), w.letters('1001').map((m) => m.at)];
    };
    const never = { site: SITE, send: () => new Promise(() => {}), list: () => new Promise(() => {}) };
    assert.deepStrictEqual(await when(never), await when(null));
    const w = await opened({ pages: never }, START, pics(3));
    w.now = w.vote().closesAt + MINUTE;
    await w.boot();
    assert.strictEqual(w.results().length, 1, 'also right after a start');
    const broken = { site: SITE, send: () => { throw new Error('no'); }, list: () => { throw null; } };
    assert.deepStrictEqual(await quietly(() => when(broken)), await when(null));
});
test('a page that never gets done does not hold up a single step: closing, starting, voting, editing, cancelling', async () => {
    const h = helper(), w = world({ pages: { site: SITE, list: h.pages.list, send: (facts, files) => (facts.n > 1 ? new Promise(() => {}) : h.pages.send(facts, files)) } });
    await w.say(START, { files: pics(3) }); await quiet(w);
    await w.click('1001', 0);
    await w.say('close real'); await settle();
    assert.ok(w.reports.some((x) => /closed with 1 vote/.test(x)), 'the closing was finished');
    await w.say('start Best pie? | Apple | Berry', { files: pics(2) });
    assert.match(heard(await w.click('1002', 1)), /Your vote: \*\*Berry/);
    await (await editing(w)).days(1);
    await w.run(w.now + 2 * MINUTE);
    assert.match(await w.say('cancel real'), /cancelled|removed/i);
    assert.deepStrictEqual([w.vote() || null, w.results().length, w.letters('1001', 'result').length], [null, 1, 1]);
});
test('the helper is away for a day: longer and longer pauses, then one line that says what to do, and `!picvote page` tries again', async () => {
    const h = helper(), w = world({ pages: h.pages });
    h.mode = () => 'away';
    await quietly(async () => {
        await w.say(START, { files: pics(3) });
        await w.run(w.now + 23 * HOUR, 5 * MINUTE);
        assert.deepStrictEqual(w.reports.filter((x) => /web page/.test(x)), [], 'nobody is bothered before that');
        assert.ok(h.sent.length > 10 && h.sent.length < 40, `${h.sent.length} tries`);
        await w.run(w.now + 3 * HOUR, 5 * MINUTE);
    });
    const lines = acts(w).filter((x) => /web page/.test(x));
    assert.strictEqual(lines.length, 1);
    assert.match(lines[0], /^⚠️ 🖼️ \*\*Picture vote\*\* — “Best cake\?”: its web page could not be made\. The vote is not affected\. `!picvote page` tries again\./);
    assert.doesNotMatch(lines[0], /internal|10\.0|9999/);
    const tries = h.sent.length;
    h.mode = () => null;
    await w.run(w.now + 3 * HOUR, 5 * MINUTE); await w.boot(); await quiet(w);
    assert.strictEqual(h.sent.length, tries, 'after that line it is left alone');
    assert.match(await w.say('page'), /making the web page of “Best cake\?” again/);
    await quiet(w);
    assert.ok(h.at(shared(w.posts()[0])));
});
test('something is wrong with the request: that ends at once, with the reason. Damaged pictures are fetched once more first', async () => {
    for (const [status, most] of [[400, 1], [413, 1], [404, 1], [415, 2]]) {
        const h = helper(), w = world({ pages: h.pages });
        h.mode = (method) => (method === 'PUT' ? status : null);
        await quietly(async () => { await w.say(START, { files: pics(3) }); await w.run(w.now + 2 * HOUR); await w.boot(); await w.run(w.now + 2 * HOUR); });
        assert.deepStrictEqual([h.sent.length, acts(w).filter((x) => /web page could not be made/.test(x) && x.includes(`no, ${status}`)).length], [most, 1], String(status));
        await w.click('1001', 0); await w.say('close real');
        assert.strictEqual(w.results().length, 1);
    }
});
test('a new change gets its try at once, however long the pause of the one before was', async () => {
    const w = await shown(), { h } = w;
    h.mode = () => 503;
    await quietly(async () => { await (await editing(w)).days(1); await w.run(w.now + 6 * HOUR); });
    h.mode = () => null;
    const tries = h.sent.length;
    await (await editing(w)).days(1); await quiet(w);
    assert.deepStrictEqual([h.sent.length, w.up().n, w.up().closes], [tries + 1, 3, w.vote().closesAt / 1000]);
});
test('the helper has a higher number than the bot: it takes the next one after that', async () => {
    const w = await shown(), { h } = w;
    h.votes.get(w.id).facts.n = 9;
    await quietly(async () => { await (await editing(w)).days(1); await w.run(w.now + 5 * MINUTE); await quiet(w); });
    assert.deepStrictEqual([w.up().n, versionIn(shared(w.posts()[0])), w.up().closes], [10, 10, w.vote().closesAt / 1000]);
});
test('a cancelled vote whose page stays up: one line to the officials after an hour, and the bot goes on trying for as long as it takes', async () => {
    const w = await shown(), { h } = w;
    h.mode = () => 'away';
    await quietly(async () => {
        await w.say('cancel real');
        await w.run(w.now + 50 * MINUTE);
        assert.deepStrictEqual(acts(w), []);
        await w.run(w.now + 30 * HOUR, 5 * MINUTE); await w.boot(); await w.run(w.now + 5 * HOUR, 5 * MINUTE);
    });
    assert.deepStrictEqual(acts(w).map((x) => x.replace(/“.*?”/, 'Q')), ['⚠️ 🖼️ **Picture vote** — Q ended without a result, but its web page still shows it. The bot keeps trying to change that. The program that makes the pages does not answer (ECONNREFUSED).']);
    h.mode = () => null;
    await w.run(w.now + 61 * MINUTE); await quiet(w);
    assert.deepStrictEqual([w.up().state, pagesOf(w)], ['called-off', []]);
});
test('A PAGE THAT NEVER CAME UP: nobody reads that it still shows something. The bot does not know, and says so', async () => {
    const start = async () => {
        const h = helper(), w = world({ pages: h.pages });
        h.mode = () => 'away';
        await quietly(async () => { await w.say(START, { files: pics(3) }); await quiet(w); });
        return { h, w };
    };
    const { h, w } = await start();
    await quietly(async () => { await w.say('cancel real'); await w.run(w.now + 5 * HOUR, 5 * MINUTE); });
    const lines = w.reports.filter((x) => /web page/.test(x));
    assert.deepStrictEqual([lines.length, acts(w)], [1, []], 'its link was never on a post, so no official has to do anything');
    assert.match(lines[0], /ended without a result\. It is not known if its web page is up/);
    assert.doesNotMatch(lines[0], /still shows it/);
    h.mode = () => null;
    await w.run(w.now + 61 * MINUTE); await quiet(w);
    assert.deepStrictEqual(pagesOf(w), []);

    const { h: h2, w: x } = await start();
    const told = await quietly(() => x.say('page remove'));
    assert.match(told, /is not up, as far as the bot knows[^]*`!picvote page` makes it/);
    assert.doesNotMatch(told, /link on the post goes|taking the web page/);
    await quietly(() => x.run(x.now + 3 * HOUR, 5 * MINUTE));
    assert.deepStrictEqual([acts(x).length, /not known if its web page is up/.test(acts(x)[0]), /could not be taken down/.test(acts(x)[0])], [1, true, false], acts(x).join('\n'));
    h2.mode = () => null;
    await x.run(x.now + 61 * MINUTE); await quiet(x);
    assert.strictEqual(x.up ? x.up() : h2.votes.get(x.vote().id).facts.state, 'removed');

    for (const [typed, line] of [['cancel real', /trying again does not help/], ['page remove', /tries again/]]) {
        const { h: h3, w: y } = await start();
        h3.mode = (method) => (method === 'PUT' ? 400 : null);
        await quietly(async () => { await y.say(typed); await quiet(y); await y.run(y.now + 5 * MINUTE); });
        const said3 = y.reports.filter((l) => /web page/.test(l)).at(-1);
        assert.ok(/not known if its web page is up/.test(said3) && line.test(said3), said3);
        assert.ok(acts(y).includes(said3), 'nobody tries again, so an official has to look');
    }
});
test('the bot was away for more than a day while a page was due: it gets several tries, and not one', async () => {
    const h = helper(), w = world({ pages: h.pages });
    h.mode = () => 'away';
    await quietly(async () => {
        await w.say(`${START} | 7 days`, { files: pics(3) }); await quiet(w);
        w.now += 30 * HOUR;
        await w.boot(); await quiet(w);
        assert.deepStrictEqual(acts(w), []);
        h.mode = () => null;
        await w.run(w.now + 5 * MINUTE); await quiet(w);
    });
    assert.ok(h.at(shared(w.posts()[0])));

    const never = helper(), x = world({ pages: never.pages });
    never.mode = () => 'away';
    await quietly(async () => { await x.say(START, { files: pics(3) }); await quiet(x); x.now += 30 * HOUR; await x.boot(); await x.run(x.now + 2 * HOUR); });
    assert.strictEqual(acts(x).filter((l) => /web page could not be made/.test(l)).length, 1, 'and then it ends, as always');
});
test('the words were changed and the vote is over before its page came up: the line names it as it is called now', async () => {
    const h = helper(); let release;
    const gate = new Promise((done) => { release = done; }), w = world({ pages: { ...h.pages, send: async (...all) => { await gate; return h.pages.send(...all); } } });
    await w.say(START, { files: pics(3) }); await settle();
    await (await editing(w)).words('Best pie of all?', ['Apple', 'Berry', 'Cherry']);
    await w.say('close real'); await settle();
    release();
    await quiet(w); await w.run(w.now + 5 * MINUTE); await quiet(w);
    assert.deepStrictEqual(w.reports.filter((l) => /its web page is up/.test(l)).map((l) => /“(.*?)”/.exec(l)[1]), ['Best pie of all?']);
});
test('an entry that is of no use any more, and a disk that cannot be written: that is tried with pauses too, and does not hold up the other pages', async () => {
    const h = helper(), w = world({ pages: h.pages });
    w.disk = JSON.stringify({ open: [], past: [], pages: [{ id: 'zzzzzz', name: 'a-zzzzzz', question: 'Old?', images: [], at: T0, n: 2, sent: 2, end: 'called-off', says: null }] });
    w.saveWorks = false;
    const saves = w.saves;
    await quietly(async () => { await w.boot(); await w.run(w.now + 3 * HOUR); });
    assert.ok(w.saves - saves >= 2 && w.saves - saves < 12, `${w.saves - saves} saves in 3 hours`);
    w.saveWorks = true;
    await w.run(w.now + 61 * MINUTE);
    assert.deepStrictEqual(pagesOf(w), []);
});
test('a picture that did not arrive whole is fetched once more', async () => {
    const h = helper(), w = world({ pages: h.pages });
    const get = w.client.rest.get;
    w.client.rest.get = async (route, options) => {
        const m = await get(route, options);
        return Array.isArray(m) ? m : { ...m, attachments: m.attachments.map((a) => ({ ...a, size: `bytes behind https://cdn.invalid/attachments/${m.id}/${a.filename}?ex=fresh`.length })) };
    };
    const cut = new Set();
    w.onDownload = (a) => { if (!a.name && !cut.has(a.url)) { cut.add(a.url); throw new Error('terminated'); } };
    await w.say(START, { files: pics(3) }); await quiet(w);
    assert.deepStrictEqual([h.votes.size, w.downloads.length], [1, 9], 'each of them failed once');

    const x = world({ pages: helper().pages }), sizes = x.client.rest.get;
    x.client.rest.get = async (route, options) => { const m = await sizes(route, options); return Array.isArray(m) ? m : { ...m, attachments: m.attachments.map((a) => ({ ...a, size: 5 })) }; };
    x.pages = { site: SITE, list: async () => ({ votes: {}, drawing: 'ok' }), send: async () => assert.fail('a picture with another size than Discord names is not sent') };
    x.restart();
    await quietly(async () => { await x.say(START, { files: pics(3) }); await quiet(x); });
    assert.strictEqual(x.downloads.filter((a) => !a.name).length, 2, 'the first one twice, and the rest waits for the next try');
});
test('drawing does not work at the helper: one line after a start, nothing more', async () => {
    const h = helper(), w = world({ pages: h.pages });
    h.drawing = 'the font is missing';
    await quietly(async () => { await w.boot(); await w.run(w.now + 3 * HOUR); });
    assert.deepStrictEqual(w.reports, ['⚠️ Web pages of picture votes cannot be drawn right now: the font is missing']);
    assert.strictEqual(h.asked, 1);
    h.drawing = 'not tried yet';
    await w.boot(); await quiet(w);
    assert.strictEqual(w.reports.length, 1, 'that only means that nothing was drawn since its start');
});

// ── Never twice, and nothing lost ───────────────────────────────────────────

/** A whole vote: start, votes, an edit, a last call, the end. The bot is started again whenever it was stopped. */
async function life(w) {
    const h = w.h;
    const go = async (fn) => { try { await fn(); } catch (e) { if (!w.dead) throw e; } await settle(); if (w.dead) { await w.boot(); await settle(); } };
    await go(() => w.say(START, { files: pics(3) }));
    await go(() => quiet(w));
    if (!w.vote() || !w.posts().length) return null;                            // it was stopped before the post was out
    const id = w.vote().id;
    for (const [who, what] of [['1001', 0], ['1002', 0], ['1003', 1]]) await go(() => w.click(who, what));
    await go(() => w.click('1001', 0));
    await go(() => quiet(w));
    await go(async () => { await (await editing(w)).days(1); });
    await go(() => quiet(w));
    for (let k = 0; k < 40 && w.vote(); k++) await go(() => w.run(w.now + 6 * HOUR, 3 * HOUR));
    if (h.late) await new Promise((done) => setTimeout(done, h.late));          // the time for an answer is real time here
    for (let k = 0; k < 4; k++) { await go(() => w.run(w.now + 10 * MINUTE)); await go(() => quiet(w)); }
    const page = h.votes.get(id), result = w.results(), [post] = w.posts();
    assert.deepStrictEqual([result.length, w.posts().length, page.facts.state, page.facts.closes], [1, 1, 'closed', w.state().past[0].closedAt / 1000]);
    assert.deepStrictEqual(h.refused, []);
    assert.strictEqual(h.at(shared(result[0])).facts.id, id, 'the result leads to the page');
    assert.ok(!shared(post) || h.at(shared(post)));
    const all = h.sent.map((f) => f.n);
    assert.ok(all.every((n, i) => !i || n >= all[i - 1]), `the number never goes down: ${all}`);
    for (const n of new Set(all)) assert.strictEqual(new Set(h.sent.filter((f) => f.n === n).map((f) => JSON.stringify(f))).size, 1, `version ${n} never says two different things`);
    return { page, result: versionIn(shared(result[0])), post: shared(post) && versionIn(shared(post)) };
}
test('THE BOT IS STOPPED at any save, before or after it: one post, one result, and the page is right in the end', async () => {
    const whole = world({ pages: null });
    const h0 = helper(); Object.assign(whole, { h: h0, pages: h0.pages }); whole.restart();
    const plain = await life(whole), saves = whole.saves;
    assert.deepStrictEqual([plain.page.facts.n, plain.result, plain.post], [3, 3, 3]);
    assert.ok(saves > 15);
    let checked = 0;
    for (let save = 1; save <= saves; save++) for (const when of ['before', 'after']) {
        const h = helper(), w = world({ pages: h.pages });
        w.h = h;
        w.killAt = { save, when };
        const end = await quietly(() => life(w));
        if (!end) continue;
        assert.strictEqual(end.result, end.page.facts.n, `save ${save}, ${when}: the result has the number of the page`);
        checked++;
    }
    assert.ok(checked > saves, `${checked} of ${2 * saves}`);
});
test('the answer of the helper gets lost, or a send does not reach it, at any point: the page is right in the end', async () => {
    for (let call = 1; call <= 6; call++) for (const how of ['lost', 'away', 503, 'hang']) {
        const h = helper(), w = world({ pages: h.pages });
        let n = 0;
        w.h = h;
        if (how === 'hang') h.late = 60;
        h.mode = () => (++n === call ? how : null);
        await quietly(() => life(w));
    }
});
test('THE BOT IS STOPPED at any save around `!picvote page` for a past vote: the link on its result is right in the end', async () => {
    for (const typed of ['page remove 1', 'page 1']) for (let save = 1; save <= 6; save++) for (const when of ['before', 'after']) {
        const w = await shown(), { h } = w, what = `${typed}, save ${save}, ${when}`;
        await w.click('1001', 0); await w.say('close real'); await quiet(w); await w.run(w.now + 5 * MINUTE); await quiet(w);
        assert.strictEqual(versionIn(shared(w.results()[0])), 2);
        w.killAt = { save: w.saves + save, when };
        await quietly(async () => { try { await w.say(typed); await quiet(w); } catch (e) { if (!w.dead) throw e; } });
        w.killAt = null;
        await w.boot(); await quiet(w); await w.run(w.now + 5 * MINUTE); await quiet(w);
        const page = pageOf(w, w.id), link = shared(w.results()[0]);
        assert.deepStrictEqual([link, h.votes.get(w.id).facts.n], [page.down ? null : `${SITE}/${page.name}/?v=${page.v}`, page.n], what);
    }
});
test('it is up, but that cannot be saved: it goes out again with the usual pauses and not every minute', async () => {
    const w = await shown(), { h } = w, tries = h.sent.length;
    h.mode = (method) => { if (method === 'PUT') w.saveWorks = false; return null; };
    await quietly(async () => { await (await editing(w)).days(1); await w.run(w.now + 3 * HOUR); });
    assert.ok(h.sent.length - tries >= 1 && h.sent.length - tries < 10, `${h.sent.length - tries} sends in 3 hours`);
    h.mode = () => null;
    w.saveWorks = true;
    await w.run(w.now + 61 * MINUTE); await quiet(w);
    assert.strictEqual(shared(w.posts()[0]), `${SITE}/best-cake-${w.id}/?v=2`);
});
test('the disk is full: the vote goes on, and the page is not sent again and again', async () => {
    const w = await shown(), { h } = w;
    w.saveWorks = false;
    const tries = h.sent.length;
    h.votes.clear();
    await quietly(async () => { await w.run(w.now + 3 * HOUR); });
    assert.ok(h.sent.length - tries <= 2, `${h.sent.length - tries} sends`);
    w.saveWorks = true;
});
test('the helper has lost everything: after its next start the bot sends every page again, with the same number and at the same address', async () => {
    const w = await shown(), { h } = w;
    await w.click('1001', 0); await w.say('close real'); await quiet(w);
    await w.say('start Best pie? | Apple | Berry', { files: pics(2) }); await quiet(w);
    const before = [...h.votes].map(([id, x]) => [id, x.facts]), reports = w.reports.length, edits = w.edits.length;
    h.votes.clear();
    await w.boot(); await quiet(w);
    assert.deepStrictEqual([...h.votes].map(([id, x]) => [id, x.facts]).sort(), before.sort());
    assert.strictEqual(w.reports.length, reports, 'without a word');
    const [again] = [h.sent.length];
    await w.boot(); await quiet(w);
    assert.strictEqual(h.sent.length, again, 'and what is there is not sent again');
    assert.ok(w.edits.length - edits <= 2, 'the posts only get the edit that every start brings');
});
test('they are lost and cannot be made again: the officials hear of the open vote, and not of every past one', async () => {
    const w = await shown(), { h } = w;
    await w.say('close real'); await quiet(w);
    await w.say('start Best pie? | Apple | Berry', { files: pics(2) }); await quiet(w);
    h.votes.clear();
    h.mode = (method) => (method === 'PUT' ? 503 : null);
    await quietly(async () => { await w.boot(); await w.run(w.now + 26 * HOUR, 5 * MINUTE); });
    assert.deepStrictEqual(acts(w).map((x) => /“(.*?)”: (its web page could not be \w+)/.exec(x).slice(1)), [['Best pie?', 'its web page could not be made']]);
});
test('a page that was taken down is taken down again when the helper has lost that, because the closed post still leads to it', async () => {
    const w = await shown(), { h } = w;
    await w.say('close real'); await quiet(w); await w.say('page remove 1'); await quiet(w);
    h.votes.clear();
    await w.boot(); await quiet(w);
    assert.deepStrictEqual([w.up().state, w.up().n, h.at(shared(w.posts()[0])).facts.state], ['removed', 3, 'removed']);
});
test('the entry of a vote is made once', () => {
    const state = { open: [], past: [] }, desk = createPageDesk({ pages: helper().pages, state: () => state, now: () => T0 }), v = vote({ images: EACH });
    Object.assign(state, desk.atStart(v));
    assert.deepStrictEqual([state.pages.length, desk.atStart(v), desk.atStart(vote({ test: true })), desk.atStart(vote({ web: false }))], [1, {}, {}, {}]);
});
test('200 votes later the oldest one leaves the list of past votes. Its page stays as it is', async () => {
    const w = await shown(), { h } = w;
    await w.say('close real'); await quiet(w);
    const s = w.state();
    w.disk = JSON.stringify({ ...s, past: Array.from({ length: 200 }, (_, i) => ({ ...s.past[0], id: `old${i}` })) });
    await w.boot(); await quiet(w); await w.run(w.now + HOUR);
    assert.deepStrictEqual([w.up().state, pagesOf(w)], ['closed', []]);
});
test('whatever is in the file, the bot starts and votes work', async () => {
    for (const pages of ['x', 7, {}, [null, 7, 'x', {}, { id: 'a' }, { id: 5, name: 'x', n: 1 }, { id: 'zz', name: '../x', n: 1 }, { id: 'zzzzzz', name: 'a-zzzzzz', n: -1 }, { id: 'yyyyyy', name: 'b-yyyyyy', n: 1, says: 'x', images: 'y' }]]) {
        const h = helper(), w = world({ pages: h.pages });
        w.disk = JSON.stringify({ open: [], past: [], pages });
        await w.boot(); await quiet(w);
        await w.say(START, { files: pics(3) }); await quiet(w);
        await w.click('1001', 0); await w.say('close real'); await quiet(w);
        assert.deepStrictEqual([w.results().length, Boolean(h.at(shared(w.results()[0])))], [1, true], JSON.stringify(pages));
    }
});

test('an entry that makes no sense does not hold up the others', async () => {
    const h = helper(), w = world({ pages: h.pages });
    w.disk = JSON.stringify({ open: [], past: [{ id: 'zzzzzz', question: 'Odd?', url: 'x' }], pages: [{ id: 'zzzzzz', name: 'a-zzzzzz', question: 'Odd?', images: [], at: T0, n: 1, sent: 0, says: null }] });
    await w.boot(); await quietly(() => quiet(w));
    await w.say(START, { files: pics(3) }); await quietly(() => quiet(w));
    assert.ok(h.at(shared(w.posts()[0])));
});

// ── Other versions and the switch of the variables ──────────────────────────

test('the variables are taken away while a vote is open: no link to nowhere, the vote ends as before 3.57.0; and when they are back, the page gets the result', async () => {
    const w = await shown(), { h } = w;
    await w.click('1001', 1);
    w.pages = null;
    await w.boot(); await quiet(w);
    assert.strictEqual(shared(w.posts()[0]), null);
    assert.strictEqual(w.desk.needs('page'), null);
    assert.match(await w.say('page'), /1 vote so far/);
    await w.say('close real'); await quiet(w);
    assert.deepStrictEqual([w.results().length, shared(w.results()[0]), w.up().n, pagesOf(w).length], [1, null, 1, 1]);
    w.pages = h.pages;
    await w.boot(); await quiet(w); await w.run(w.now + 2 * MINUTE);
    assert.deepStrictEqual([w.up().n, w.up().state, w.up().result, shared(w.results()[0])], [2, 'closed', { first: [1], other: false, votes: [0, 1, 0], otherVotes: 0 }, `${SITE}/best-cake-${w.id}/?v=2`]);
});

// ── `!picvote page` ─────────────────────────────────────────────────────────

test('`!picvote page` is for admins, and only there when the bot makes pages', async () => {
    assert.deepStrictEqual(['page', 'PAGE remove', 'page\n1'].map(world({ pages: helper().pages }).desk.needs), ['admin', 'admin', 'admin']);
    assert.deepStrictEqual(['page', 'page remove'].map(world().desk.needs), [null, null]);
});
test('`!picvote page` makes it again with the pictures that are on the post now', async () => {
    const w = await shown(), { h } = w, [post] = w.posts();
    assert.match(await w.say('page'), new RegExp(`making the web page of “Best cake\\?” again, with the pictures that are on its post now\\.[^]*<${SITE}/best-cake-${w.id}/>`));
    await quiet(w);
    assert.deepStrictEqual([w.up().n, shared(post), h.votes.get(w.id).pictures.length], [2, `${SITE}/best-cake-${w.id}/?v=2`, 3]);
    assert.ok(w.reports.some((x) => x === `🖼️ **Picture vote** — “Best cake?”: its web page is up: ${SITE}/best-cake-${w.id}/?v=2`), w.reports.join('\n'));
});
test('`!picvote page remove` takes the page and its pictures down and the link off the post and the last call; `!picvote page` brings it back', async () => {
    const w = await shown({ command: `${START} | 3 days` }), { h } = w, [post] = w.posts();
    await w.run(w.vote().closesAt - 11 * HOUR, HOUR); await quiet(w);
    const [call] = w.in('general');
    assert.ok(shared(call));
    const told = await w.say('page remove real');
    assert.match(told, /taking the web page of “Best cake\?” down[^]*can still open for up to a day for whoever has their address[^]*own copy[^]*`!picvote page` brings it back/);
    await quiet(w); await w.run(w.now + 2 * MINUTE);
    assert.deepStrictEqual([h.votes.get(w.id), shared(post), shared(call)], [{ facts: { v: 1, id: w.id, name: `best-cake-${w.id}`, n: 2, state: 'removed' }, pictures: [] }, null, null]);
    assert.ok(w.reports.some((x) => /its web page is down\.$/.test(x)));
    await w.click('1001', 1); await (await editing(w)).days(1); await quiet(w); await w.boot(); await quiet(w);
    assert.deepStrictEqual([w.up().n, shared(post)], [2, null], 'nothing else brings it back');
    await w.say('page remove'); await quiet(w);
    assert.strictEqual(w.up().n, 2, 'twice is once');
    await w.say('close real'); await quiet(w);
    assert.deepStrictEqual([w.up().state, shared(w.results()[0]), shared(post)], ['removed', null, null]);
    assert.match(await w.say('page 1'), /making the web page/);
    await quiet(w); await w.run(w.now + 2 * MINUTE);
    assert.deepStrictEqual([w.up().n, w.up().state, w.up().result.first, versionIn(shared(w.results()[0]))], [3, 'closed', [1], 3]);
});
test('taken down while the helper is away: the link goes at once, and the officials hear of it after an hour if the page is still there', async () => {
    const w = await shown(), { h } = w, [post] = w.posts();
    h.mode = () => 'away';
    await quietly(async () => {
        await w.say('page remove'); await quiet(w);
        assert.deepStrictEqual([shared(post), w.up().state], [null, 'open']);
        await w.run(w.now + 3 * HOUR);
    });
    assert.deepStrictEqual(acts(w), ['⚠️ 🖼️ **Picture vote** — “Best cake?”: its web page could not be taken down so far. The bot keeps trying. The program that makes the pages does not answer (ECONNREFUSED).']);
    h.mode = () => null;
    await w.run(w.now + 61 * MINUTE); await quiet(w);
    assert.deepStrictEqual([w.up().state, w.reports.at(-1)], ['removed', '🖼️ **Picture vote** — “Best cake?”: its web page is down.']);
});
test('a past vote by its number in the history: made again, taken down, and its result follows', async () => {
    const w = await shown(), { h } = w;
    await w.say('close real'); await quiet(w);
    await w.say('start Best pie? | Apple | Berry', { files: pics(2) }); await quiet(w);
    await w.say('close real'); await quiet(w);
    assert.match(await w.say('page remove 2'), /“Best cake\?” down[^]*`!picvote page 2` brings it back/);
    await quiet(w); await w.run(w.now + 2 * MINUTE);
    const result = w.results().find((m) => /Best cake/.test(said(m.body)));
    assert.deepStrictEqual([w.up().state, shared(result), [...h.votes.values()].map((x) => x.facts.state)], ['removed', null, ['removed', 'closed']]);
    assert.ok(!shared(V.body((await w.say('history 2'), w.lastReply))) && shared(V.body((await w.say('history 1'), w.lastReply))), '`!picvote history` shows the link of a page that is up');
    assert.match(await w.say('page 3'), /There are 2 past votes/);
    assert.match(await w.say('page'), /There is no open picture vote[^]*`!picvote page 1`/);
    for (const typed of ['page please', 'page remove now', 'page 1 2', 'page remove remove', 'page 0', 'page -1']) assert.match(await w.say(typed), /`!picvote page remove`/, typed);
    await quiet(w);
    assert.strictEqual(h.sent.length, 5, 'and none of that did anything');
});
test('the answer says what will happen also while a vote is on its way, and nothing about pages is asked in turn', async () => {
    const w = V.late(world({ pages: helper().pages }), null);
    await quietly(() => w.say(START, { files: pics(3) }));
    assert.match(await w.say('page'), /did not say if the vote got through/);
    const x = await shown();
    x.onEdit = () => new Promise(() => {});
    x.h.mode = () => 'hang';
    assert.match(await x.say('page'), /making the web page/);
});
test('when it cannot be saved, `!picvote page` says that it did not work, and nothing is sent', async () => {
    const w = await shown(), tries = w.h.sent.length;
    w.saveWorks = false;
    await quietly(() => w.say('page remove'));
    assert.match(w.replies.map(said).at(-1), /did not work|could not/i);
    await quietly(() => quiet(w));
    assert.deepStrictEqual([w.h.sent.length, w.up().state], [tries, 'open']);
    assert.match(await world({ pages: helper().pages }).say('page 1'), /There is no past picture vote yet/);
});
test('an idea that is taken off a past result leaves the link where it is', async () => {
    const w = await shown();
    await w.idea('1004', 'Plum'); await w.click('1001', 0);
    await w.say('close real'); await quiet(w);
    const link = shared(w.results()[0]);
    await w.say('hide 1004', { from: MOD }); await quiet(w);
    assert.doesNotMatch(said(w.results()[0].body), /Plum/);
    assert.deepStrictEqual([shared(w.results()[0]), versionIn(link), w.up().n], [link, 2, 2]);
    assert.doesNotMatch(JSON.stringify(w.state().past), /votes\.example/, 'the link is never kept with a past vote');
});
test('the ids of pages are never used again', async () => {
    const h = helper(), w = world({ pages: h.pages }), id = w.now.toString(36);
    w.disk = JSON.stringify({ open: [], past: [], pages: [{ id, name: `x-${id}`, question: 'X', images: [], at: w.now, n: 1, sent: 1, over: true, says: null, v: 1 }] });
    w.restart();
    await w.say(START, { files: pics(3) });
    assert.notStrictEqual(w.vote().id, id);
});
test('after the pictures of an open vote were exchanged, the script says what to do about its web page', async () => {
    const buttonsOf = (page) => ({ guild_id: 'g', components: [{ type: 17, components: [{ type: 10, content: '## 🖼️ Best cake?' }, { type: 12, items: [{ media: { url: 'https://cdn.invalid/1.png?x', width: 1, height: 1 } }] }, { type: 10, content: `1 vote · closes <t:1798660800:R>${page ? `\n🔗 [Web page to share](${page})` : ''}\n-# One vote each.` }, { type: 1, components: [{ type: 2, custom_id: 'pv:v1:0' }] }] }] });
    const said = async (page) => {
        const lines = [], dir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'swap-')), file = require('path').join(dir, 'new.png');
        require('fs').writeFileSync(file, Buffer.from('\x89PNG\r\n\x1a\n0000IHDR00000000', 'latin1'));
        let changed = false;
        const fetch = async (url, { method } = {}) => { if (!/api\/v10/.test(url)) return new Response('old'); if (method === 'PATCH') changed = true; const m = buttonsOf(page); if (changed) m.components[0].components[1].items[0].media.url = 'https://cdn.invalid/new/1.png?x'; return answer(200, m); };
        await swap.swap([`https://discord.com/channels/${'1'.repeat(18)}/${'2'.repeat(18)}/${'3'.repeat(18)}`, `1.png=${file}`, '--apply', '--real'], { token: 't', fetch, now: () => T0, keepIn: dir, log: (x) => lines.push(x) });
        return lines.join('\n');
    };
    assert.match(await said(`${SITE}/best-cake-v1/?v=2`), /web page[^]*`!picvote page`/);
    assert.doesNotMatch(await said(null), /web page/);
});

// ── Pictures from members ───────────────────────────────────────────────────

/** [member, name, picked?], in the world of picture-collect.test.js. */
const collecting = async (pictures, h = helper()) => { const w = await C.open(pictures, { pages: h.pages }); w.h = h; return w; };
const setUp = async (w) => {
    await w.say('new');
    const panel = w.last, id = /"pv:([a-z0-9]+):start"/.exec(JSON.stringify(panel.body))[1];
    return { panel, id, option: menuOf(panel.body, 'options').options.find((o) => o.value === 'web'), start: async () => { await w.click(ADMIN, `pv:${id}:start`, { on: panel }); await settle(); } };
};
const words = (m) => C.said({ ...m.body });

test('members read that their picture can get on a public web page before they send it, and the officials read that too', async () => {
    const w = await collecting([]), box = await w.box('1001');
    assert.match(words(w.post()), /public web page, without your name/);
    const texts = JSON.stringify(box);
    assert.match(texts, /public web page/);
    assert.match(box.components[1].description, /the picture and name.*public web page\. Only officials see who sent it/, 'nobody has to guess what “both” is');
    for (const { label, description } of box.components) assert.ok(label.length <= 45 && description.length <= 100, `${description.length}: ${description}`);
    assert.match(await w.send('1001', 'Thor'), /^✅/);
    assert.match(words(w.about('Thor')[0]), /public web page[^]*The member has read that/);
    assert.strictEqual(w.entry('Thor').web, true);
    await w.pick('Thor');
    assert.match(words(w.about('Thor')[0]), /public web page[^]*The member has read that/, 'also after the message was drawn again');

    const without = await C.open([['1001', 'Thor']]);
    assert.doesNotMatch(words(without.post()) + JSON.stringify(await without.box('1002')) + words(without.about('Thor')[0]) + JSON.stringify(without.state()), /web page|"web"/);
});
test('a vote with pictures from members who have all read it gets a page like any other', async () => {
    const w = await collecting([['1001', 'Thor', true], ['1002', 'Wukong', true]]), s = await setUp(w);
    assert.deepStrictEqual([s.option.default, s.option.description], [true, 'Puts the pictures on the public web. The members read that when they sent them in']);
    await s.start();
    const [v] = w.votes().open;
    assert.deepStrictEqual([v.web, v.fromMembers, w.h.votes.get(v.id).facts.choices, w.h.votes.get(v.id).pictures.length], [true, true, ['Thor', 'Wukong'], 2]);
    assert.doesNotMatch(JSON.stringify([...w.h.votes]), /100[12]/);
});
test('a tie between pictures from members: the run-off gets a page when the first vote had one', async () => {
    for (const on of [true, false]) {
        const w = await collecting([['1001', 'Thor', true], ['1002', 'Wukong', true]]), s = await setUp(w);
        if (!on) await w.click(ADMIN, `pv:${s.id}:options`, { on: s.panel, values: ['other'] });
        await s.start();
        const [v] = w.votes().open;
        for (const [who, i] of [['1003', 0], ['1004', 1]]) await w.click(who, `pv:${v.id}:${i}`);
        await w.say('close real'); await settle(); await w.tick(); await settle();
        const [offer] = w.votes().offers;
        await w.click(ADMIN, `pv:${offer.id}:again`, { on: w.messages.find((m) => /^🤝/.test(m.body.content || '')) }); await settle(); await w.tick(); await settle();
        assert.deepStrictEqual([[...w.h.votes.values()].map((x) => x.facts.state), w.votes().open.length], [on ? ['closed', 'open'] : [], 1], String(on));
    }
});
test('if one of them was not told, it is off, the officials read why, and only they can switch it on', async () => {
    const h = helper(), w = await C.open([['1001', 'Thor', true]]);
    const old = await w.box('1002'), file = C.upload();                         // opened before pages were switched on
    w.pages = h.pages; w.restart(); w.h = h;
    w.cdn.set(file.raw.url, file.data);
    assert.match(await w.click('1002', old.custom_id, { fields: C.filledIn(old, { name: 'Loki', file }) }), /^✅/, 'the box from before still works');
    assert.ok(!w.entry('Loki').web, 'and does not count as told');
    assert.match(words(w.about('Loki')[0]), /not told[^]*web page/);
    assert.match(await w.send('1003', 'Wukong'), /^✅/);
    await w.pick('Loki'); await w.pick('Wukong');
    const s = await setUp(w);
    assert.deepStrictEqual([s.option.default, s.option.description], [false, 'Puts the pictures on the public web. Not every member was told that, so ask them first']);
    await w.click(ADMIN, `pv:${s.id}:color`, { on: s.panel, values: ['red'] });
    await s.start();
    await w.tick(); await settle();
    assert.deepStrictEqual([h.sent, w.votes().pages, 'web' in w.votes().open[0]], [[], undefined, false]);
    await w.say('cancel real');

    const x = await C.open([['1001', 'Thor', true], ['1002', 'Loki', true]]);
    x.pages = h.pages; x.restart(); x.h = h;
    const t = await setUp(x);
    await x.click(ADMIN, `pv:${t.id}:options`, { on: t.panel, values: ['other', 'web'] });
    assert.strictEqual(menuOf(t.panel.body, 'options').options.find((o) => o.value === 'web').description, 'Puts the pictures on the public web. Not every member was told that, so ask them first');
    await t.start();
    assert.deepStrictEqual([x.votes().open[0].web, h.votes.size], [true, 1]);
});
test('a picture that was refused, or that the member has replaced, before the start never gets to a page', async () => {
    const w = await collecting([['1001', 'Thor', true], ['1002', 'Loki', true], ['1003', 'Wukong', true]]), s = await setUp(w);
    await w.click(ADMIN, `pc:${w.entry('Loki').id}:no`);
    await s.start();
    assert.deepStrictEqual([w.votes().open, w.h.sent], [[], []]);
    const t = await setUp(w);
    await t.start();
    assert.deepStrictEqual([...w.h.votes.values()].map((x) => x.facts.choices), [['Thor', 'Wukong']]);
});
test('the texts about pictures from members fit, with and without pages', () => {
    const c = C.filled([['1', 'x'.repeat(60), true]]), [e] = c.entries;
    for (const web of [true, false]) for (const entry of [e, { ...e, web: true }, { ...e, web: true, picked: undefined, replaces: { name: 'y'.repeat(60), picked: true } }]) C.fits(collect.review({ ...c, question: 'Q'.repeat(200) }, entry, { web }), 'the message to the officials');
    C.fits(collect.post({ ...c, question: 'Q'.repeat(200) }, { now: T0, web: true }), 'the post');
});
test('the privacy page and the terms say what everybody on the web can see', () => {
    const page = (name) => require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'legal', name), 'utf8').split('\n');
    const line = page('xy-elder-privacy.md').find((l) => l.startsWith('- **Everyone on the web**')) || '';
    for (const part of [/pictures with their names/, /who won and the numbers/, /Never who voted/, /what somebody typed/]) assert.match(line, part);
    assert.match(page('xy-elder-privacy.md').find((l) => l.startsWith('| A picture you send in')), /public web page/);
    assert.match(page('xy-elder-terms.md').find((l) => l.startsWith('- **What you share.**')), /public web page/);

    const privacy = page('xy-elder-privacy.md');
    assert.match(line, /no end date/, 'how long');
    assert.match(privacy.find((l) => /take down the web page of a vote/.test(l)) || '', /owner[^]*200 votes/, 'no command reaches an older one');
    assert.match(privacy.find((l) => /^\|.*internet address/.test(l)) || '', /midnight UTC/, 'whoever opens a page');
    assert.match(privacy.find((l) => l.startsWith('- **Railway**')), /internet address/);
    assert.match(privacy.find((l) => l.startsWith('Not reached by this')), /web pages of votes/);
    // Both changed with the web pages, and they say that the date at the top shows the latest version.
    const [, release] = /^## \[3\.57\.0\] - (\S+)$/m.exec(require('fs').readFileSync(require('path').join(__dirname, '..', 'CHANGELOG.md'), 'utf8'));
    for (const name of ['xy-elder-privacy.md', 'xy-elder-terms.md']) {
        const [, date] = /\b([A-Z][a-z]+ \d+, \d{4})/.exec(page(name).join('\n'));
        assert.ok(Date.parse(`${date} UTC`) >= Date.parse(`${release}T00:00:00Z`), `${name}: ${date}, but version 3.57.0 is from ${release}`);
    }
});
test('every new text is plain: no dash as a sign, no name of a part inside the bot, and short', () => {
    const page = { id: 'mjsecret', question: 'Best cake?', name: 'best-cake-mjsecret' }, texts = [...Object.values(W.text)].flatMap((f) => [f({ ...page, link: 'L', how: '`!picvote page`', n: 2, why: 'no', up: true }), f({ ...page, link: 'L', how: '`!picvote page`', n: 1, why: 'no', up: false })]);
    assert.ok(texts.length > 10);
    for (const t of texts) { assert.doesNotMatch(t, /—|undefined|null|NaN|helper|mjsecret|@everyone/, t); assert.ok(t.length <= 600, t); }
});

(async () => {
    process.exitCode = 1;                                // a test that waits forever must not look like a pass
    let failed = 0;
    const only = process.argv[2], alive = setInterval(() => {}, 1000);        // the 30 seconds for an answer do not keep a process running by themselves

    for (const [name, fn] of tests) {
        if (only && !name.includes(only)) continue;
        try { await fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.stack}`); }
    }
    clearInterval(alive);
    console.log(failed ? `\n${failed} of ${tests.length} FAILED` : `\nAll ${tests.length} passed`);
    process.exitCode = failed ? 1 : 0;
})();
