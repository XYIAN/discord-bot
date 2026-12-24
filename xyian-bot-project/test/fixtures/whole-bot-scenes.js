'use strict';

// What happens to the bot in test/all-features.bot.test.js. `w` is what whole-bot.js gives: writing, pressing, joining, waiting.
const DAY = 24 * 3600e3, HOUR = 3600e3, MIN = 60e3;

/** The server: channels, roles, people. A made-up member id has the length of a real one and fourteen zeros, which no real one has. */
const ID = (n) => `2${'0'.repeat(14)}${n}`;
const ROLES = ['ArchAddict', 'Dab Corner Regular', 'Arch Adept', 'Arch Mentor', 'Runesmith', 'Build Theorist', 'Ambassador', 'Hearthguard', 'Clip Director', 'Arch Tactician', 'Arch Veteran', 'Arch Legend', 'Arch Master', 'AI Enabled', 'Arch Scholar', 'Arch Sage',
    'XYIAN Guild Verified', 'ProjectXY Guild Verified', 'Member of the Month', 'Moderator', 'ProjectXY Official', 'XYIAN OFFICIAL', 'Admin'].map((name, i) => ({ id: String(21 + i), name }));
const roleId = (name) => ROLES.find((r) => r.name === name).id;
const OWNER = ID(100), OFFICIAL = ID(101), OFFICIAL_2 = ID(102), MOD = ID(103);
const REGULARS = Array.from({ length: 12 }, (_, i) => ID(201 + i));
const MEMBERS = [
    { id: OWNER, username: 'the_owner', roles: [roleId('Admin')] },
    { id: OFFICIAL, username: 'official_one', roles: [roleId('XYIAN OFFICIAL')] },
    { id: OFFICIAL_2, username: 'official_two', roles: [roleId('ProjectXY Official')] },
    { id: MOD, username: 'mod_one', roles: [roleId('Moderator')] },
    ...REGULARS.map((id, i) => ({ id, username: `regular_${i + 1}`, roles: [roleId('ArchAddict'), ...(i < 6 ? [roleId('AI Enabled')] : [])] })),
];
const CHANNELS = [
    ['1424322391160393790', 'arch-ai'], ['1424785709914521701', 'arch-ai-discussion'], ['1419944464608268410', 'guild-recruit'], ['1424784471395274803', 'changelog'], ['1419944149410648115', 'general'], ['1425322796820725760', 'cross-server'],
    ['1419944149410648116', 'clips'], ['1540418122996121720', 'dab-corner'], ['1424329611969433703', 'debug-logs', true], ['1424530610059350086', 'ai-data', true], ['1429497007814479903', 'beta-testing', true], ['1547116531161497600', 'achievements'],
    ['1498069222801277038', 'leadership-roundtable', true], ['1585131714437451866', 'community-votes'], ['1487582861912444979', 'rune-and-gear-builds'], ['1424147322811580518', 'gvg-expedition-strategy', true], ['1539266485648760844', 'official-projectxy-guild', true],
    ['1424140203152375989', 'official-xyian-guild', true], ['1421930658737164531', 'arch2-wiki'], ['1160000000000000000', 'do-not-post-here'],
].map(([id, name, hidden]) => ({ id, name, ...(hidden ? { hidden } : {}) }));

const has = (m, text) => JSON.stringify(m).includes(text);
/** The id behind a prefix on the newest message of ours that has one. */
const ours = (w, channel, prefix) => w.last(channel, (s) => s.includes(`"custom_id":"${prefix}`));
const idsOn = (m, prefix) => [...JSON.stringify(m).matchAll(new RegExp(`"custom_id":"(${prefix}[^"]*)"`, 'g'))].map((x) => x[1]);

/** People who talk, ask and react, the same way in every run. */
async function chatter(w, day) {
    const talk = ['gm all', 'anyone up for a guild run?', 'pulled another Thor today', 'the tide boss is rough this week', 'nice one!', 'lol', 'is the new rune any good?'];
    const channels = ['general', 'dab-corner', 'rune-and-gear-builds', 'arch2-wiki', 'official-xyian-guild', 'gvg-expedition-strategy', 'official-projectxy-guild', 'clips'];
    for (let i = 0; i < 8; i++) {
        await w.write(REGULARS[(i + day) % REGULARS.length], channels[(i * 3 + day) % channels.length], talk[(i + day) % talk.length], { attachments: i === 5 ? 1 : 0, pass: 7 * MIN });
        const m = w.messages(channels[(i * 3 + day) % channels.length]).at(-1);
        if (i % 2) await w.react(REGULARS[(i + day + 3) % REGULARS.length], '🔥', m);
        if (i === 4) await w.write(REGULARS[(i + day + 1) % REGULARS.length], channels[(i * 3 + day) % channels.length], 'thank you, that helped', { replyTo: m });
    }
    await w.write(REGULARS[day % 6], 'arch-ai', 'what are the best runes for thor?', { pass: 3 * MIN });
    await w.write(REGULARS[6 + (day % 6)], 'arch-ai', 'which hero should i level first?', { pass: 3 * MIN });      // has no role for it: the notice with the 🤖
    if (day === 2) await w.react(REGULARS[8], '🤖', w.last('arch-ai'));
}

/** Played on origin/main, so that every file and every message is what the live bot has really made. */
async function prepare(w) {
    await w.pass(5 * MIN);
    await chatter(w, 0);
    await w.say(OWNER, 'debug-logs', '!achievements rebuild', { pass: 5 * MIN });
    await w.say(OWNER, 'debug-logs', '!herovote on', { pass: MIN });
    await w.write(OFFICIAL, 'beta-testing', '!picvote start Best new hero? | Thor | Wukong | Loki | 9 days', { attachments: 3, pass: 0 });
    await w.until('the picture vote is posted', () => ours(w, 'community-votes', 'pv:'));
    await w.pass(MIN);
    const vote = () => ours(w, 'community-votes', 'pv:'), id = idsOn(vote(), 'pv:')[0].split(':')[1];
    for (const [i, who] of REGULARS.slice(0, 7).entries()) await w.press(who, `pv:${id}:${i % 3}`, vote(), { pass: 2 * MIN });
    await w.write(OFFICIAL, 'beta-testing', '!picvote collect New server icon? | 5 days', { pass: 2 * MIN });
    await w.join(ID(301), 'new_ana'); await w.join(ID(302), 'new_ben'); await w.join(ID(303), 'new_cal');
    await w.pass(30 * MIN);
    await w.react(ID(301), '⚔️', w.dms(ID(301))[0]);
    await w.write(ID(302), 'general', 'hello, new here', { pass: MIN });
    await w.leave(ID(303));
    await w.to('2026-12-22T10:00:00Z');
    await chatter(w, 1);
    await w.write(REGULARS[2], 'arch-ai', '!suggest Thor deals more damage to frozen enemies', { pass: MIN });
    await w.write(REGULARS[1], 'general', '!record tower 4000', { attachments: 1, pass: 2 * MIN });
    await w.join(ID(304), 'new_dan');
    await w.react(ID(304), '⚔️', w.dms(ID(304))[0]);
    await w.to('2026-12-24T09:00:00Z');
    return { vote: id };
}

/** Nobody types a command of a new feature. Everything else goes on as on any day, across the turn of the year. */
async function days(w) {
    const vote = () => ours(w, 'community-votes', 'pv:');
    await w.pass(10 * MIN);
    if (vote()) {
        const id = idsOn(vote(), 'pv:')[0].split(':')[1];
        await w.press(REGULARS[8], `pv:${id}:1`, vote());
        await w.press(REGULARS[0], `pv:${id}:2`, vote());
        await w.press(REGULARS[9], `pv:${id}:other`, vote());
    }
    await w.join(ID(305), 'new_eve');
    await w.react(ID(305), '⚔️', w.dms(ID(305))[0]);
    const request = w.last('leadership-roundtable', (s) => s.includes('"custom_id":"gv:'));
    if (request) await w.press(OFFICIAL, idsOn(request, 'gv:')[0], request, { pass: 3 * MIN });
    let day = 2;
    for (const date of ['2026-12-24T15:00:00Z', '2026-12-25T10:00:00Z', '2026-12-27T19:30:00Z', '2026-12-29T14:00:00Z', '2026-12-31T17:55:00Z', '2027-01-01T16:58:00Z', '2027-01-03T17:40:00Z']) { await w.to(date); await chatter(w, day++); }
    for (const [who, channel, text] of [
        [REGULARS[0], 'general', '!rank'], [REGULARS[0], 'general', '!leaderboard'], [REGULARS[1], 'general', '!achievements'], [REGULARS[1], 'general', '!picvote'], [OFFICIAL, 'debug-logs', '!picvote history'],
        [OFFICIAL, 'debug-logs', '!waiting'], [REGULARS[1], 'general', '!records'], [REGULARS[1], 'general', '!motm'], [MOD, 'debug-logs', '!suggestions'], [OFFICIAL, 'debug-logs', '!herovote'], [REGULARS[2], 'general', '!menu'], [REGULARS[2], 'general', '!faq'],
        [OWNER, 'debug-logs', `!forget <@${ID(202)}>`], [OWNER, 'debug-logs', `!forget <@${ID(202)}> real`], [OWNER, 'debug-logs', '!syncreport'], [REGULARS[2], 'general', 'nothing to see here'],
    ]) await w.write(who, channel, text, { pass: 3 * MIN });
    if (w.dms(ID(305))[0]) await w.leave(ID(305));
}

const CONTRIBUTORS = ['a', 'b', 'c', 'd'].map((x, i) => `c${i + 1}=${ID(401 + i)}:contrib_${x}`).join(', ');

const giveawayOf = (w, prize) => w.messages('community-votes').concat(w.messages('beta-testing')).concat(w.messages('general')).findLast((m) => has(m, ':enter"') && has(m, prize) && !has(m, ':start"'));
/** `!giveaway new …` and the button Start under its preview. */
async function giveaway(w, channel, text) {
    await w.say(OFFICIAL, channel, `!giveaway ${text}`);
    const preview = w.last(channel, (s) => s.includes(':start"'));
    if (!preview) throw new Error(`no preview: ${JSON.stringify(w.last(channel)).slice(0, 600)}`);
    await w.press(OFFICIAL, idsOn(preview, 'gw:').find((x) => x.endsWith(':start')), preview, { pass: 5000 });
}
/** Somebody plays the open quiz to the end. `pick`: which answer they press, or 'right'. */
async function play(w, who, post, pick = 0) {
    const id = idsOn(post, 'qz:')[0], round = w.file('quiz').open.find((r) => r.id === id.split(':')[1]);
    const choose = (ids) => ids.find((x) => pick === 'right' && Number(x.split(':')[3]) === round.questions[Number(x.split(':')[2])].right) || ids[Math.min(pick === 'right' ? 0 : pick, ids.length - 1)];
    let answers = await w.press(who, id, post, { pass: 500 });
    for (let k = 0; k < 14; k++) {
        const shown = answers.at(-1), ids = idsOn(shown, 'qz:'), on = ids.find((x) => x.endsWith(':go'));
        if (!ids.length) return shown;
        answers = await w.press(who, on || choose(ids), { id: String(BigInt(post.id) + 1n), channel_id: post.channel_id, type: 0, author: { id: w.ELDER, username: 'elder', discriminator: '0', avatar: null }, content: '', embeds: [], attachments: [], mentions: [], mention_roles: [], timestamp: new Date(w.now()).toISOString(), components: shown.components || [], flags: 64 }, { pass: 500 });
    }
    return answers.at(-1);
}

/** All six switched on in one hour, and then two weeks with everything at the same time. */
async function everything(w) {
    const said = {}, say = async (who, channel, text, options) => { said[text] = (await w.say(who, channel, text, options))[0]; };
    await w.pass(10 * MIN);
    await say(OWNER, 'debug-logs', '!help'); await say(OWNER, 'general', '!help '); await say(REGULARS[0], 'general', '!menu');
    for (const text of ['!lanes', '!quiz', '!events', '!lanes on', '!quiz on', '!events preview', '!events on', '!executeorder66 on', '!executeorder66 preview', '!executeorder66', '!lanes preview']) await say(OWNER, 'debug-logs', text, { pass: 20e3 });
    await say(OFFICIAL, 'beta-testing', '!quiz test', { pass: 20e3 });
    await giveaway(w, 'beta-testing', 'test');
    await giveaway(w, 'general', 'A pack of gems | 2 | 3 days');
    await w.join(ID(320), 'spam_bot');
    await w.write(ID(320), 'general', 'free nitro https://evil.example', { pass: 500 });
    await w.write(ID(320), 'do-not-post-here', 'free nitro https://evil.example', { pass: MIN });
    const gems = giveawayOf(w, 'A pack of gems');
    for (const who of [...REGULARS.slice(0, 5), OFFICIAL_2]) await w.press(who, idsOn(gems, 'gw:').find((x) => x.endsWith(':enter')), gems, { pass: 20e3 });
    // The quiz of 25 December, open for three days.
    await w.to('2026-12-25T17:05:00Z');
    const quiz = () => w.last('community-votes', (s) => s.includes('"custom_id":"qz:'));
    for (const [k, who] of REGULARS.slice(0, 7).entries()) await play(w, who, quiz(), k ? k % 4 : 'right');
    await chatter(w, 1);
    await w.to('2026-12-29T09:00:00Z');
    // To end in the very minutes in which everything else happens on 1 January.
    const until = async (iso, prize) => giveaway(w, 'general', `${prize} | 1 | ${Math.round((Date.parse(iso) - w.now() - 1000) / MIN)} min`);
    await until('2027-01-01T17:00:00Z', 'A blue egg'); await until('2027-01-01T18:00:00Z', 'A red egg');
    for (const prize of ['A blue egg', 'A red egg']) for (const who of REGULARS.slice(3, 9)) { const post = giveawayOf(w, prize); await w.press(who, idsOn(post, 'gw:').find((x) => x.endsWith(':enter')), post, { pass: 5e3 }); }
    await chatter(w, 2);
    await w.to('2026-12-31T19:00:00Z');
    await w.write(OFFICIAL, 'beta-testing', '!picvote start Best rune? | Fire | Ice | 7 days', { attachments: 2, pass: 0 });
    await w.until('the second picture vote is posted', () => has(ours(w, 'community-votes', 'pv:') || {}, 'Best rune'));
    await w.to('2027-01-01T16:58:30Z');
    await w.join(ID(321), 'new_fay');
    await chatter(w, 3);
    for (const [k, who] of REGULARS.slice(2, 9).entries()) await play(w, who, quiz(), (k + 1) % 4);
    await w.to('2027-01-05T09:00:00Z');
    for (const text of ['!lanes', '!quiz', '!events', '!executeorder66', '!giveaway list', '!herovote', '!waiting', '!picvote history']) await say(OWNER, 'debug-logs', text, { pass: MIN });
    return { said };
}

/** Every page of what `!forget` answers, by the answer in the channel and the pages that come as private or further messages. */
const wordsOf = (body) => [body.content, ...(body.embeds || []).flatMap((e) => [e.title, e.description, ...(e.fields || []).flatMap((f) => [f.name, f.value])]), ...[...JSON.stringify(body.components || []).matchAll(/"content":"((?:[^"\\\\]|\\\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`))].filter(Boolean).join('\n');

const ANA = ID(330), ANA_NAME = 'ana_everywhere';
const look = async (w) => (await w.say(OWNER, 'debug-logs', `!forget <@${ANA}>`, { pass: 5000 })).map(wordsOf).join('\n');
/** One member in all features at once, and then `!forget`. */
async function forgetOne(w) {
    const out = {};
    for (const text of ['!lanes on', '!quiz on', '!events on', '!executeorder66 on', '!executeorder66']) await w.say(OWNER, 'debug-logs', text, { pass: 20e3 });
    await w.join(ANA, ANA_NAME);
    await w.write(ANA, 'general', 'hi all, I am new', { pass: MIN });
    await w.write(ANA, 'do-not-post-here', 'what is this channel?', { pass: 2 * MIN });
    out.whileOpen = await look(w);
    const trap = () => w.last('leadership-roundtable', (s) => s.includes('"custom_id":"tc:'));
    await w.press(OFFICIAL, idsOn(trap(), 'tc:free')[0], trap(), { pass: MIN });
    await w.react(ANA, '⚔️', w.dms(ANA)[0]);
    const vote = ours(w, 'community-votes', 'pv:');
    await w.press(ANA, idsOn(vote, 'pv:')[0], vote, { pass: 10e3 });
    await w.write(REGULARS[0], 'general', `<@${ANA}> welcome!`, { pass: 10e3 });
    await giveaway(w, 'general', 'A small prize | 1 | 10 min');
    const small = giveawayOf(w, 'A small prize');
    await w.press(ANA, idsOn(small, 'gw:').find((x) => x.endsWith(':enter')), small, { pass: 11 * MIN });
    await giveaway(w, 'general', 'A big prize | 2 | 6 days');
    const big = giveawayOf(w, 'A big prize');
    for (const who of [REGULARS[1], ANA, REGULARS[2], REGULARS[3]]) await w.press(who, idsOn(big, 'gw:').find((x) => x.endsWith(':enter')), big, { pass: 10e3 });
    await w.say(OWNER, 'debug-logs', '!quiz start', { pass: 20e3 });
    const quiz = () => w.last('community-votes', (s) => s.includes('"custom_id":"qz:'));
    for (const [k, who] of [ANA, ...REGULARS.slice(0, 5)].entries()) await play(w, who, quiz(), k ? 1 : 'right');
    await w.say(OWNER, 'debug-logs', '!quiz close real', { pass: MIN });
    await w.say(OWNER, 'debug-logs', '!quiz start', { pass: 20e3 });
    for (const [k, who] of [ANA, ...REGULARS.slice(0, 3)].entries()) await play(w, who, quiz(), k);
    // Now she is an official too: started a giveaway, has a preview, and let somebody write again.
    w.world.members[ANA].roles.push(roleId('XYIAN OFFICIAL'));
    await w.join(ID(331), 'second_spammer');
    await w.write(ID(331), 'do-not-post-here', 'free nitro https://evil.example', { pass: 2 * MIN });
    await w.press(ANA, idsOn(trap(), 'tc:free')[0], trap(), { pass: MIN });
    await w.say(ANA, 'general', '!giveaway From Ana | 1 | 5 days');
    const preview = w.last('general', (s) => s.includes(':start"'));
    await w.press(ANA, idsOn(preview, 'gw:').find((x) => x.endsWith(':start')), preview, { pass: 5000 });
    await w.press(REGULARS[5], idsOn(giveawayOf(w, 'From Ana'), 'gw:').find((x) => x.endsWith(':enter')), giveawayOf(w, 'From Ana'));
    await w.say(ANA, 'general', '!giveaway Never started | 1 | 5 days');
    await w.write(ANA, 'arch-ai', '!suggest Loki likes frost runes', { pass: MIN });
    out.names = Object.fromEntries(Object.entries(files(w)).map(([f, text]) => [f, text.includes(ANA) || text.includes(ANA_NAME)]));
    out.before = await look(w);
    out.real = (await w.say(OWNER, 'debug-logs', `!forget <@${ANA}> real`, { pass: 2 * MIN })).map(wordsOf).join('\n');
    out.after = await look(w);
    out.left = Object.entries(files(w)).filter(([, text]) => text.includes(ANA) || text.includes(ANA_NAME)).map(([f]) => f);
    return out;
}
/** A spam account writes in the trap while its welcome is still going out. */
async function spamOnArrival(w) {
    const spammer = ID(340);
    await w.pass(MIN);                                              // the trap is on from the first look at its notice, a second after the start
    w.world.members[spammer] = { username: 'quick_spammer', roles: [], joined: new Date(w.now()).toISOString() };
    w.arrive(spammer);
    await w.pass(100);
    await w.write(spammer, 'do-not-post-here', 'free nitro https://evil.example', { pass: 5 * MIN });
    return { dms: w.dms(spammer).map(wordsOf), general: w.messages('general').filter((m) => has(m, spammer)).map(wordsOf), hello: w.messages('cross-server').filter((m) => has(m, spammer)).map(wordsOf) };
}
/** Everything is on, and then the bot is away from half past five on 31 December (UTC) until after everything of 1 January was due. */
async function beforeTheOutage(w) {
    for (const text of ['!lanes on', '!quiz on', '!events on', '!executeorder66 on']) await w.say(OWNER, 'debug-logs', text, { pass: 20e3 });
    await w.to('2026-12-30T17:00:00Z');
    await w.say(OWNER, 'debug-logs', '!executeorder66', { pass: 20e3 });
    for (const [prize, iso] of [['A blue egg', '2027-01-01T17:00:00Z'], ['A red egg', '2027-01-01T18:00:00Z']]) {
        await giveaway(w, 'general', `${prize} | 1 | ${Math.round((Date.parse(iso) - w.now()) / MIN)} min`);
        const post = giveawayOf(w, prize);
        for (const who of REGULARS.slice(3, 7)) await w.press(who, idsOn(post, 'gw:').find((x) => x.endsWith(':enter')), post, { pass: 5e3 });
    }
    await w.to('2026-12-31T17:30:00Z');
}
/** Somebody writes in the trap channel while it is not on yet. */
async function wroteBefore(w) {
    await w.write(REGULARS[0], 'do-not-post-here', 'What is this channel for?', { pass: 5 * MIN });
    return w.messages('do-not-post-here').length;
}
/** The notes of a release, and older ones by hand. */
async function notes(w) {
    const titles = () => w.messages('changelog').map((m) => m.embeds[0].title);
    await w.pass(MIN);
    const start = titles();
    await w.say(OWNER, 'debug-logs', '!post-changelog 3.54.0');
    return { start, then: titles() };
}
const files = (w) => { const fs = require('fs'); return Object.fromEntries(fs.readdirSync(w.at('data')).filter((f) => f.endsWith('.json')).map((f) => [f, fs.readFileSync(w.at('data', f), 'utf8')])); };
/** After a restart: nothing of her came back, and everything goes on for the others. */
async function forgetAgain(w) {
    await w.pass(MIN);
    const after = await look(w);
    await w.pass(8 * DAY);
    return { after, later: await look(w), left: Object.entries(files(w)).filter(([, text]) => text.includes(ANA) || text.includes(ANA_NAME)).map(([f]) => f) };
}

module.exports = { beforeTheOutage, notes, spamOnArrival, wroteBefore, ANA, ANA_NAME, wordsOf, forgetOne, forgetAgain, giveawayOf, giveaway, play, everything, ID, CONTRIBUTORS, ROLES, MEMBERS, CHANNELS, OWNER, OFFICIAL, OFFICIAL_2, MOD, REGULARS, DAY, HOUR, MIN, roleId, ours, idsOn, has, chatter, prepare, days, idle: async () => null };
