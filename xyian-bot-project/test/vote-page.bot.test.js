'use strict';

// What bot.js does with the two variables of the web pages for votes. Run:
//   node xyian-bot-project/test/vote-page.bot.test.js
//
// The variables are read when the bot starts, so every case starts bot.js in a process of its own, with a login that does
// nothing and a fetch that fails. What the pages do is tested in vote-page.test.js.
const assert = require('assert');
const { execFileSync } = require('child_process');

const SITE = 'https://votes.example', INSIDE = 'http://pages.internal:9999';

if (process.env.VOTE_PAGE_CASE) child();
else parent();

function child() {
    const { Client, Collection } = require('discord.js');
    const stateStore = require('../lib/state-store');
    stateStore.saveState = () => true;
    stateStore.loadState = (name, defaults) => defaults;
    global.fetch = async () => { throw new Error('a request in a test'); };
    const lines = [];
    for (const kind of ['log', 'warn', 'error']) console[kind] = (...parts) => lines.push(parts.join(' '));
    const desk = require('../lib/picture-vote-desk'), collect = require('../lib/picture-collect-desk'), { createPictureVote } = desk, { createPictureCollect } = collect;
    const seen = {};
    desk.createPictureVote = (deps) => { seen.site = deps.pages && deps.pages.site; return createPictureVote(deps); };
    collect.createPictureCollect = (deps) => { seen.web = deps.web; return createPictureCollect(deps); };
    const help = require('../lib/help'), { overview } = help;
    let sections;
    help.overview = (o) => { sections = o.all; return overview(o); };
    let client;
    Client.prototype.login = async function () { client = this; return 'test'; };
    require('../lib/home-server').id = 'g';
    require('../bot.js');
    (async () => {
        const said = {}, user = { id: 'ana', username: 'ana', bot: false, displayAvatarURL: () => 'https://example.com/a.png' };
        for (const text of ['!help', '!picvote page', '!picvote page remove']) {
            const member = { id: 'ana', displayName: 'ana', user, permissions: { has: () => false }, roles: { cache: new Collection(), add: async () => {} } };
            const message = {
                id: '1', author: user, member, guild: { id: 'g', channels: { cache: new Collection() }, members: { fetch: async () => member }, roles: { cache: new Collection() } }, guildId: 'g',
                channel: { id: 'general-id', name: 'general', type: 0, isThread: () => false, send: async () => ({ id: '2' }) }, content: text, createdTimestamp: Date.now(), webhookId: null, system: false, partial: false, reference: null,
                attachments: new Collection(), embeds: [], reactions: { cache: new Collection() }, mentions: { repliedUser: null, users: new Collection(), members: new Collection() },
                reply: async (p) => { said[text] = typeof p === 'string' ? p : p.content || (p.embeds ? p.embeds[0].data.description : JSON.stringify(p)); return { id: '3' }; },
            };
            for (const fn of client.listeners('messageCreate')) await fn(message);
        }
        said['!help'] = Object.values(sections).flatMap((s) => help.embeds(s)).map((e) => e.description).join('\n');
        process.stdout.write(JSON.stringify({ ...seen, said, lines: lines.filter((l) => /web page/i.test(l)) }), () => process.exit(0));
    })();
}

function parent() {
    /** What bot.js did with these two. Undefined: not set at all. */
    const started = (url, site) => {
        const env = { ...process.env, VOTE_PAGE_CASE: '1', OPENAI_API_KEY: '', DISCORD_TOKEN: 'test', OWNER_ID: 'owner', PORT: '0' };
        for (const [name, value] of [['VOTE_PAGES_URL', url], ['VOTE_PAGES_SITE', site]]) if (value === undefined) delete env[name]; else env[name] = value;
        return JSON.parse(execFileSync(process.execPath, [__filename], { env, encoding: 'utf8' }));
    };
    const tests = [];
    const test = (name, fn) => tests.push([name, fn]);

    test('WITHOUT THEM: no pages, no word about them, and `!picvote page` is what it was, a question for the open vote', () => {
        const { site, web, said, lines } = started();
        assert.deepStrictEqual([site, web, lines], [null, false, []]);
        assert.doesNotMatch(said['!help'], /web page/);
        for (const text of ['!picvote page', '!picvote page remove']) assert.match(said[text], /no picture vote|No picture vote/, said[text]);
    });
    test('with both: votes get pages, members are told when they send in a picture, and only admins can use the command', () => {
        const { site, web, said, lines } = started(INSIDE, `${SITE}/`);
        assert.deepStrictEqual([site, web, lines], [SITE, true, [`✅ Picture votes get a web page: ${SITE}`]]);
        assert.match(said['!help'], /`!picvote page`: Make its web page again/);
        assert.match(said['!help'], /`!picvote start [^\n]*public web page/, 'before the start, not after it');
        assert.match(said['!picvote page'], /\*\*XYIAN OFFICIAL\*\*/);
    });
    test('with one of them, or a wrong one: no pages, and one line in the log that says why, without the address', () => {
        for (const [url, site] of [[INSIDE], [undefined, SITE], [INSIDE, 'http://votes.example'], ['pages.internal', SITE]]) {
            const all = started(url, site);
            assert.deepStrictEqual([all.site, all.web, all.lines.length], [null, false, 1], `${url} ${site}`);
            assert.match(all.lines[0], /VOTE_PAGES_URL and VOTE_PAGES_SITE/);
            assert.doesNotMatch(all.lines[0], /internal|example/);
        }
    });

    let failed = 0;
    for (const [name, fn] of tests) {
        try { fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.error(`  ✗ ${name}\n    ${e.stack}`); }
    }
    console.log(failed ? `\n${failed} of ${tests.length} FAILED` : `\nAll ${tests.length} passed`);
    process.exitCode = failed ? 1 : 0;
}
