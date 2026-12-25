'use strict';

// ── Giveaways: rules and texts ──────────────────────────────────────────────
// `!giveaway 500 gems | 2 | 3 days | pxy` shows a preview, and Start posts it in the same
// channel with the button "Enter". When the time is up the bot draws the winners.
//
// Pure: no Discord, no clock, no disk, and nothing changes its arguments. The draw takes
// its chance from crypto.randomInt. lib/giveaway-desk.js does the posting.
//
// What is kept, and all of it goes 7 days after the draw:
//   { last, drafts, all }
//   last: the number of the newest giveaway. A number is never used twice, so `end 3` can only mean one
//   drafts: { id, prize, winners, ms, who, test, by, guildId, channelId, at }, previews nobody has decided about yet
//   all: { id, n, prize, winners, who, test, by, guildId, channelId, messageId, triedAt, startedAt, closesAt, entries, rounds, shown, cancelledAt, unposted }
//     id: that of its preview. No messageId: whether the post arrived is not known yet. triedAt: when Discord answered it with an error
//     entries: the ids of the members who are in
//     rounds: the draw first, and then one for each `reroll`: { at, count, order, winners, triedAt, messageId, lost }
//       order: everybody who can win this round, shuffled. Saved before anything else happens, see shuffle()
//       lost: the result will never be posted, because its channel is gone or an official gave up
//     shown: the post says that it is over
//     unposted: 7 days went by without a result. Only the post still has to say so, and nobody's id is left in here
//     removed: how many of those who entered were forgotten after the draw, see withoutMember()
//     bell: what its post shows about the pings, see onPost() in lib/ping-roles.js
//     starter: whoever started it was forgotten, so `by` is null. A code of their id, until the draw: they still cannot win it
//
// THE DRAW IS THE SHUFFLE. The winners are the first ones in `order` who may still win. So
// an error or a restart in the middle goes on with the same order and never draws again.
// Somebody who is forgotten (`!forget`) only goes out of it, and everybody else keeps their place.

const crypto = require('crypto');
const { GUILDS, resolveGuildArg } = require('./guild-verify');
const { NO_PINGS, stamp } = require('./picture-vote');
const { who: tagWithNames } = require('./open-requests');
const { onPost } = require('./ping-roles');

const MINUTE_MS = 60 * 1000, HOUR_MS = 60 * MINUTE_MS, DAY_MS = 24 * HOUR_MS;
const LIMITS = {
    prize: 200,                           // Discord allows 256 in the title of an embed
    winners: 20,
    minMs: 10 * MINUTE_MS, maxMs: 30 * DAY_MS,
    testMinMs: MINUTE_MS,
    running: 5,                           // tests count too
    drafts: 5,
    listed: 10,                           // of the ones that are over
};
/** After the draw: this long `reroll` works, and then the bot forgets who took part. */
const KEEP_MS = 7 * DAY_MS;
/** A preview can be started this long. */
const DRAFT_MS = DAY_MS;

const COMPONENTS_V2 = 1 << 15;
const TYPE = { row: 1, button: 2, text: 10, container: 17 };
const COLOR = 0xf1c40f;
const TEST_NOTE = '🧪 This is a test. There is no prize.';

const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const some = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
/** An official who was forgotten since then has no name here any more. */
const starterOf = ({ by }) => (by ? `<@${by}>` : 'an official');
const listed = (all) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]);
const short = (s, most) => (s.length > most ? `${s.slice(0, most - 1).replace(/[\ud800-\udbff]$/, '').trimEnd()}…` : s);

// ── Who may win ─────────────────────────────────────────────────────────────
// Only by the roles that `!verify` gives. lib/guild-verify.js owns their names.

/** `who` is 'everyone', 'both' or the key of one guild. */
const guildsOf = (who) => (who === 'everyone' ? [] : who === 'both' ? Object.values(GUILDS) : [GUILDS[who]]);
const rolesFor = (who) => guildsOf(who).map((g) => `**${g.roleName}**`).join(' or ');
const guildNames = (who) => listed(guildsOf(who).map((g) => g.label));

/** Whoever started a giveaway and was forgotten is known again by this. The id cannot be read in it. */
const codeOf = (userId) => crypto.createHash('sha256').update(`${userId} giveaway`).digest('hex').slice(0, 16);

/** Why this person cannot win: 'starter', 'role' or null. Asked at the press on Enter, and again at the draw. `roles`: the names of their roles. */
function refusal({ who, by, starter, test }, { userId, roles }) {
    if (!test && (userId === by || (starter && starter === codeOf(userId)))) return 'starter';      // in a test they can, or nobody could try it out alone
    const guilds = guildsOf(who);
    return !guilds.length || guilds.some((g) => roles.includes(g.roleName)) ? null : 'role';
}

// ── The command ─────────────────────────────────────────────────────────────

const ACTIONS = ['list', 'end', 'cancel', 'reroll', 'help'];
/** `end`, `list` and so on only without a `|`, so that a prize may start with such a word: "End of season skin | 1 | 3 days". */
function split(argText) {
    const all = String(argText ?? '').trim();
    const [, word, rest] = /^(\S*)\s*([^]*)$/.exec(all), action = word.toLowerCase();
    if (action === 'test' || (ACTIONS.includes(action) && !all.includes('|'))) return { action, rest: rest.trim() };
    return all ? { action: 'new', rest: all } : { action: null, rest: '' };
}

const FILLER = new Set(['only', 'the', 'for', 'in', 'of', 'and', 'our', 'two', 'guild', 'guilds', 'member', 'members', 'role', 'verified']);
const EVERYONE = new Set(['everyone', 'everybody', 'anyone', 'all']);
/** With one of these words, "everyone" does not mean the whole server: "everyone in the guild", "all verified members". */
const OF_A_GUILD = ['guild', 'guilds', 'verified', 'role'];
/** What was typed as the last part: 'everyone', 'both', the key of a guild, or null when it is not clear. It never guesses. */
function parseWho(typed) {
    if (!oneLine(typed)) return 'everyone';
    const words = String(typed).toLowerCase().replace(/project[\s_-]+xy/g, 'projectxy').split(/[^a-z0-9]+/).filter(Boolean);
    const named = words.filter((w) => !FILLER.has(w));
    if (!named.length) return null;                                             // "guild", or only signs: which one?
    if (named.every((w) => w === 'both' || (EVERYONE.has(w) && words.includes('guilds')))) return 'both';
    if (named.every((w) => EVERYONE.has(w))) return OF_A_GUILD.some((w) => words.includes(w)) ? null : 'everyone';     // which guild?
    const keys = named.map((w) => (resolveGuildArg(w) || {}).key);
    if (keys.includes(undefined)) return null;
    return new Set(keys).size > 1 ? 'both' : keys[0];
}

const UNITS = { m: MINUTE_MS, h: HOUR_MS, d: DAY_MS, w: 7 * DAY_MS };
/** "3 days", "12 hours", "30 min", "1w" in milliseconds, or null. */
function parseTime(typed) {
    const [, n, unit] = /^(?:for |in )?(\d{1,5}) ?(m|min|mins|minutes?|h|hrs?|hours?|d|days?|w|weeks?)$/i.exec(oneLine(typed)) || [];
    return n ? Number(n) * UNITS[unit[0].toLowerCase()] : null;
}

/** What `!giveaway test` alone tries out. */
const TRIAL = { prize: 'A prize that does not exist', winners: 1, ms: 5 * MINUTE_MS, who: 'everyone' };

/** `<prize> | <winners> | <time> [| <who>]`: { ok, prize, winners, ms, who } or { ok: false, reason }. */
function parse(argText, { test = false } = {}) {
    const no = (reason) => ({ ok: false, reason });
    const parts = String(argText ?? '').split('|').map(oneLine);
    while (parts.length && !parts.at(-1)) parts.pop();
    if (test && !parts.length) return { ok: true, ...TRIAL };
    const [prize, count, time, whom, ...more] = parts;
    if (!prize || parts.length < 3 || more.length) return no('usage');
    if (prize.length > LIMITS.prize) return no('prize');
    const winners = Number((/^(\d{1,3})(?: winners?)?$/i.exec(count) || [])[1]);
    if (!(winners >= 1 && winners <= LIMITS.winners)) return no('winners');
    const ms = parseTime(time);
    if (!(ms >= (test ? LIMITS.testMinMs : LIMITS.minMs) && ms <= LIMITS.maxMs)) return no('time');
    const who = parseWho(whom);
    return who ? { ok: true, prize, winners, ms, who } : no('who');
}

/** "#3" or "3", and maybe the word `real`: { n, real } or null. */
function parseNumber(rest) {
    const [, n, real] = /^#?(\d{1,6})(\s+real)?$/i.exec(rest) || [];
    return n ? { n: Number(n), real: Boolean(real) } : null;
}

// ── One giveaway ────────────────────────────────────────────────────────────

const emptyState = () => ({ last: 0, drafts: [], all: [] });
/** From a preview that somebody started. The time runs from here, not from the preview. `bell`: what its post shows about the pings. It stays there with every edit, so it is kept. */
const create = ({ id, prize, winners, ms, who, test, by, guildId, channelId }, { n, now, bell }) => ({
    id, n, prize, winners, who, test, by, guildId, channelId, messageId: null, startedAt: now, closesAt: now + ms, entries: [], rounds: [], ...(bell ? { bell } : {}),
});
/** Whether its post may ping whoever wants to hear about giveaways. Only when each of them can enter: a ping for something that is not for them helps nobody. */
const mayPing = ({ who, test }) => who === 'everyone' && !test;

const draftIsOver = (draft, now) => now - draft.at >= DRAFT_MS;
/** Whether people can enter, or take their entry back. */
const isOpen = (g, now) => !g.cancelledAt && !g.rounds.length && now < g.closesAt;
const isDone = (round) => Boolean(round.messageId || round.lost);
/** Drawn, and the result is out. */
const isOver = (g) => Boolean(g.cancelledAt || (g.rounds.length && isDone(g.rounds[0])));
/** The time is up, and the newest result is not out. */
const isDue = (g, now) => !isOpen(g, now) && !g.cancelledAt && !(g.rounds.length && isDone(g.rounds.at(-1)));
/** Everything about it can go. */
const isOld = (g, now) => now - (g.cancelledAt || (g.rounds[0] || { at: Infinity }).at) >= KEEP_MS;
/** How many entered, also those who were forgotten since the draw. */
const entryCount = (g) => g.entries.length + (g.removed || 0);
const winnersOf = (g) => g.rounds.flatMap((r) => r.winners || []);
/** Whether somebody who entered has not won, so that a `reroll` can find anybody. */
const othersLeft = (g) => { const won = winnersOf(g); return g.entries.some((id) => !won.includes(id)); };
/** 7 days without a result: only what the post needs to say so stays, and nobody's id. From here on it is treated like a cancelled one. */
const asUnposted = (g, now) => ({ ...g, by: null, entries: [], rounds: [], cancelledAt: now, unposted: true });

/**
 * The same people in an order that only chance decides, and every order is equally likely: Fisher and Yates.
 * The last place goes to one of all n, the one before it to one of the n - 1 who are left, and so on, so each of the n! orders comes from
 * exactly one row of choices. crypto.randomInt picks evenly, without the small lean of `Math.random() * n` or of a remainder.
 */
function shuffle(ids, randomInt = crypto.randomInt) {
    const out = [...ids];
    for (let k = out.length - 1; k > 0; k--) {
        const j = randomInt(k + 1);
        [out[k], out[j]] = [out[j], out[k]];
    }
    return out;
}

/** The giveaway with a new round, already shuffled. `count`: how many are drawn. Whoever won before is not in it. */
function withRound({ starter: _, ...g }, count, now, randomInt) {                // from here on nobody can enter, so `starter` is of no use
    const before = winnersOf(g);
    return { ...g, rounds: [...g.rounds, { at: now, count, order: shuffle(g.entries.filter((id) => !before.includes(id)), randomInt) }] };
}
const withLast = (g, change) => ({ ...g, rounds: [...g.rounds.slice(0, -1), { ...g.rounds.at(-1), ...change }] });
/** The winners are known, so nobody needs the order any more. */
const withWinners = (g, winners) => { const { order: _, ...round } = g.rounds.at(-1); return { ...g, rounds: [...g.rounds.slice(0, -1), { ...round, winners }] }; };

/**
 * `!forget`: the state without this member. The same one when nothing in it is about them. Before the draw it is as if they had taken
 * their entry back. After it NOBODY ELSE'S DRAW CHANGES: the saved order only closes up, the other winners have still won, nobody is drawn for
 * an empty place, and every round stays. A `reroll` draws from `entries`, so it cannot find them.
 */
function withoutMember(state, userId) {
    const isThem = (id) => id === userId, others = (ids) => (ids && ids.some(isThem) ? ids.filter((id) => !isThem(id)) : ids);
    const round = (r, k) => {
        const order = others(r.order), winners = others(r.winners);
        if (order === r.order && winners === r.winners) return r;
        // The one winner of a `reroll`, and nobody has heard of it: then there is nothing to post.
        const isNoNews = k > 0 && !isDone(r) && winners && !winners.length;
        return { ...r, ...(order && { order }), ...(winners && { winners }), ...(isNoNews && { lost: true }) };
    };
    const all = state.all.map((g) => {
        const entries = others(g.entries), rounds = g.rounds.map(round), drawn = g.rounds.length > 0, started = isThem(g.by);
        if (!started && entries === g.entries && rounds.every((r, k) => r === g.rounds[k])) return g;
        return {
            ...g, entries, rounds,
            ...(drawn && entries !== g.entries && { removed: (g.removed || 0) + 1 }),
            ...(started && { by: null }), ...(started && !drawn && !g.test && { starter: codeOf(userId) }),
        };
    });
    const drafts = state.drafts.filter((d) => !isThem(d.by));
    return drafts.length === state.drafts.length && all.every((g, k) => g === state.all[k]) ? state : { ...state, drafts, all };
}

// ── What it looks like ──────────────────────────────────────────────────────

const words = (content) => ({ type: TYPE.text, content });
const button = (id, what, label, style, more) => ({ type: TYPE.button, style, label, custom_id: `gw:${id}:${what}`, ...more });
const row = (...components) => ({ type: TYPE.row, components });
const box = (...components) => ({ type: TYPE.container, accent_color: COLOR, components });
const small = (...lines) => lines.map((l) => `-# ${l}`).join('\n');
const note = ({ test }) => (test ? `\n${TEST_NOTE}` : '');

const whoLine = (who) => (who === 'everyone' ? '👥 Everyone in this server can enter.'
    : `👥 Only for ${who === 'both' ? 'our guilds' : 'the'} ${guildNames(who)}${who === 'both' ? '' : ' guild'}. You need the role ${rolesFor(who)}.`);
const enteredLine = (n) => (n ? `🎟️ **${n}** ${n === 1 ? 'person has' : 'people have'} entered.` : '🎟️ Nobody has entered yet. Be the first!');

/** The post while people can enter. `preview`: its button does nothing. */
function openBox(g, { preview } = {}) {
    const pings = onPost(g.bell);                                              // this adds a second button, so the small print has to say which one is meant
    return box(
        words(`## 🎁 ${g.prize}\n🏆 **${some(g.winners, 'winner')}**\n${whoLine(g.who)}\n⏰ Ends ${stamp(g.closesAt, 'F')} (${stamp(g.closesAt, 'R')})\n${enteredLine(g.entries.length)}`),
        words(`${small(`Press ${g.bell ? 'the button **Enter** to take part' : 'the button to enter'}. Press it again if you want your entry back.`,
            `XY Elder draws the winners, and everybody has the same chance. ${g.test ? 'In a test, whoever started it can win too.' : 'Whoever started this giveaway cannot win it.'}`)}${pings.line}${note(g)}`),
        row(button(g.id, 'enter', 'Enter', 3, { emoji: { name: '🎉' }, ...(preview ? { disabled: true } : {}) }), ...pings.buttons),
    );
}

/** The post as it has to look now. `url`: of the result. */
function post(g, now, url) {
    const n = entryCount(g), title = `## 🎁 ${g.prize}\n`, whole = (component) => ({ flags: COMPONENTS_V2, components: [component], allowedMentions: NO_PINGS });
    if (g.unposted || (g.rounds.length && g.rounds[0].lost)) return whole(box(words(`${title}This giveaway is over, but the result could not be posted here. Did you enter? Then please ask an official about it.${note(g)}`)));
    if (g.cancelledAt) return whole(box(words(`${title}This giveaway was cancelled, so there is no winner. Sorry!${note(g)}`)));
    if (isOver(g)) return whole(box(words(`${title}This giveaway is over. ${n ? `${some(n, 'person', 'people')} entered.` : 'Nobody entered this time.'}${url ? ` [See the result](${url})` : ''}${note(g)}`)));
    if (!isOpen(g, now)) return whole(box(words(`${title}⏳ The time is up, so nobody can enter any more. ${some(n, 'person', 'people')} entered. The result comes in a moment.${note(g)}`)));
    return whole(openBox(g));
}

/** The answer to the command. Discord shows private answers only after a press on a button, so everybody in the channel sees this one. */
function preview(draft, now) {
    return {
        flags: COMPONENTS_V2,
        allowedMentions: NO_PINGS,
        components: [
            words(`👀 **This is a preview, nothing is posted yet.** Everybody in this channel can see it, but only <@${draft.by}> can press **Start** or **Cancel**.\nThe giveaway goes into this channel, and its time (${text.span(draft.ms)}) starts when you press **Start**.`),
            openBox(create(draft, { n: 0, now }), { preview: true }),
            row(button(draft.id, 'start', 'Start', 3), button(draft.id, 'drop', 'Cancel', 2)),
        ],
    };
}
/** Whether a message, as Discord's API returns it, is the post of this giveaway. */
const isPostOf = (message, id) => JSON.stringify(message.components || []).includes(`"custom_id":"gw:${id}:enter"`) && !JSON.stringify(message.components).includes(`"custom_id":"gw:${id}:start"`);

const onlyWinners = ({ length }) => (length === 1 ? 'is only 1 winner' : `are only ${length} winners`);
/** How many entered, and why there are fewer winners than planned. */
function turnout(g, winners, count) {
    const n = entryCount(g), out = g.who === 'everyone' ? 'left the server' : 'left the server or lost the role they need';
    if (!n) return 'Nobody entered, so nobody wins. Maybe next time!';
    // Somebody was forgotten since the draw, so nobody can say any more why a place is empty.
    if (g.removed && winners.length < count) return `${some(n, 'person', 'people')} entered${winners.length ? `. There ${onlyWinners(winners)} this time.` : ', but nobody wins this time.'}`;
    if (!winners.length) return `${some(n, 'person', 'people')} entered, but ${n === 1 ? 'that person has' : 'all of them have'} ${out}. So nobody wins this time.`;
    if (winners.length >= count) return `${some(n, 'person', 'people')} entered.`;
    if (winners.length === n) return n === 1 ? 'Only 1 person entered, and wins.' : `${n} people entered, and all of them win.`;
    return `${n} people entered. Some of them have ${out}, so there ${onlyWinners(winners)}.`;
}

/** The message with the winners of a round, the only one that pings, and only them. The link to the post is how the bot finds it again. */
function result(g, k, url) {
    const { winners, count } = g.rounds[k], again = k > 0, name = winners.length > 1 ? 'Winners' : 'Winner';
    // Everybody in the channel reads this, so it never says "you won".
    const how = g.test ? `In a real giveaway, the ${name.toLowerCase()} would now write to ${starterOf(g)} to get the prize.`
        : `**${name}:** to get your prize, ${g.by ? `send a private message to <@${g.by}>, who started this giveaway` : 'ask an official'}.`;
    return {
        content: winners.length ? `🎉 Congratulations, ${listed(winners.map((id) => `<@${id}>`))}!` : '🎁 This giveaway is over.',
        embeds: [{
            title: `🎁 ${g.prize}`,
            description: [
                again ? 'XY Elder drew one more winner for this giveaway.' : turnout(g, winners, count),
                winners.length ? how : null,
                again || !entryCount(g) ? null : '💜 Thank you to everybody who took part!',
                g.test ? TEST_NOTE : null,
            ].filter(Boolean).join('\n\n'),
            color: COLOR,
        }],
        components: [row({ type: TYPE.button, style: 5, label: 'Go to the giveaway', url })],
        allowedMentions: { parse: [], users: winners },
    };
}
/** Whether a message, as Discord's API returns it, is a result of the giveaway with that link. */
const isResultOf = (message, url) => (message.components || []).some((r) => (r.components || []).some((c) => c.url === url));

// ── Texts ───────────────────────────────────────────────────────────────────

const LIMIT_WORDS = `1 to ${LIMITS.winners}`;
/** "until 7 days after the draw" */
const rerollEnds = (g) => g.rounds[0].at + KEEP_MS;
const named = (g) => `**#${g.n}** (${g.test ? '🧪 test, ' : ''}“${g.prize}”)`;
const noNames = () => null;
/** The bot will not post this result any more, so an official has to pass it on. `nameOf(userId)`: the names as `who` in lib/open-requests.js takes them, or null. With many winners only the username, or the message gets too long. */
function passOn({ winners }, nameOf = noNames) {
    if (!winners) return 'Nobody was drawn, and the bot has stopped trying.';
    const names = (id) => { const all = nameOf(id); return all && winners.length > 10 ? all.slice(0, 1) : all; };
    return winners.length ? `Please tell the winner${winners.length > 1 ? 's' : ''}: ${listed(winners.map((id) => tagWithNames(id, names(id))))}.` : 'There is no winner.';
}
/** What has not happened yet, for officials. The error comes after it, and often that is not about a message. */
function hangs(g) {
    const round = g.rounds.at(-1), more = g.rounds.length > 1;
    if (g.cancelledAt) return 'it is cancelled, and nobody can enter any more, but the post does not say so yet';
    if (!round || !round.winners) return `${more ? 'one more winner' : 'the winners'} cannot be drawn yet`;
    if (!isDone(round)) return `${more ? 'one more winner is' : 'the winners are'} drawn, but the result is not out yet`;
    return 'the result is out, but the post of the giveaway does not say so yet';
}
/** Before the first result is out, an official can make it stop. */
const canStop = (g) => (isOver(g) ? '' : ` \`!giveaway cancel ${g.n}\` makes it stop.`);

const text = {
    /** 3 days, 12 hours, 90 minutes. */
    span: (ms) => { const [size, name] = [[DAY_MS, 'day'], [HOUR_MS, 'hour'], [MINUTE_MS, 'minute']].find(([s]) => ms % s === 0) || [MINUTE_MS, 'minute']; return some(Math.round(ms / size), name); },

    // For members, only for the one who pressed.
    entered: (g) => `🎉 **You are in. Good luck!**\nThe draw is ${stamp(g.closesAt, 'R')}. Stay in the server until then${g.who === 'everyone' ? '' : `, and keep your role ${rolesFor(g.who)}`}.\nChanged your mind? Press **Enter** again.${note(g)}`,
    askOut: () => 'You have entered already. Do you want your entry back?\nIf not, you don\'t have to do anything: you are in. 🎉',
    /** They had the role when they entered. At the draw they would be out, and this is the moment to say so. */
    roleLost: (g) => `⚠️ You have entered, but you don't have the role ${rolesFor(g.who)} any more. Without it you cannot win.\nAre you still in ${g.who === 'both' ? 'one of our guilds' : 'the guild'}? Ask an official to give you the role again before ${stamp(g.closesAt, 'F')}, and your entry counts again. 💜\nOr do you want your entry back?`,
    out: (g) => `↩️ You have your entry back, so you are not in this giveaway any more. You can press **Enter** again until ${stamp(g.closesAt, 'F')}.`,
    notIn: () => 'You are not in this giveaway, so there is nothing to take back.',
    over: () => '⌛ This giveaway is over. Thank you for your interest!',
    refused: {
        starter: () => 'You started this giveaway, so you cannot win it. That keeps it fair for everybody. 💜',
        role: ({ who }) => `Sorry, this giveaway is only for members of ${who === 'both' ? 'our guilds' : 'the'} ${guildNames(who)}${who === 'both' ? '' : ' guild'}. For that you need the role ${rolesFor(who)}, and you don't have it.\nAre you in ${who === 'both' ? 'one of these guilds' : 'that guild'}? Ask an official to give you the role, and then press **Enter** again. 💜`,
    },
    notSaved: () => '❌ That could not be saved, so nothing changed. Please try again in a minute.',

    // For officials.
    usage: () => `Type it like this: \`!giveaway 500 gems | 2 | 3 days | pxy\`\n• **The prize**\n• **How many winners:** ${LIMIT_WORDS}\n• **How long:** 10 minutes to 30 days, for example \`12 hours\`\n• **Who can enter:** \`everyone\`, \`xyian\`, \`pxy\` or \`both\` guilds. If you leave it out, everyone can.\n\nIt goes into the channel where you type it. You see a preview first, and nothing is posted before you press **Start**.\n\`!giveaway test\` tries it out. \`!giveaway list\` shows what is running, and how to end it.`,
    parse: {
        usage: () => `❌ That needs the prize, how many winners, and how long, with a \`|\` between them.\n${text.usage()}`,
        prize: () => `❌ The prize is too long. The most is ${LIMITS.prize} characters.`,
        winners: () => `❌ The second part is how many winners: a number from ${LIMIT_WORDS}. Like this: \`!giveaway 500 gems | 2 | 3 days\``,
        time: () => '❌ The third part is how long: 10 minutes to 30 days, one number and one word, such as `30 minutes`, `12 hours`, `3 days` or `1 week`. A test can be as short as `1 minute`.',
        who: () => '❌ The last part is who can enter: `everyone`, `xyian`, `pxy` or `both`. Nothing else works there.',
    },
    onlyInServer: () => '❌ Type this in the channel of the server where the giveaway should be.',
    notInGeneral: () => '❌ Please try it out in another channel, for example #beta-testing. In here everybody would think it is real.',
    noRole: (names) => `❌ ${names.map((n) => `The role **${n}** does not exist in this server`).join('. ')}. So nobody could enter, and nothing was posted.`,
    tooMany: () => `❌ ${LIMITS.running} giveaways are running, and that is the most. \`!giveaway list\` shows them.`,
    onlyOfficials: () => 'Only officials can use this button.',
    notYours: (by) => `Only <@${by}> can use these buttons, because they typed the command.`,
    previewOver: () => '⌛ This preview does not work any more. Type the command again.',
    dropped: () => '🗑️ Cancelled. Nothing was posted.',
    started: (g, url) => `✅ Giveaway ${named(g)} is open until ${stamp(g.closesAt, 'F')}: ${url}\nThe bot draws the winners by itself. \`!giveaway end ${g.n}\` draws now, and \`!giveaway cancel ${g.n}\` stops it.`,
    alreadyStarted: (g, url) => `✅ This one has started already, as ${named(g)}: ${url}`,
    /** Discord answered with an error, and the post can still appear. See settle(). */
    notSure: () => '⏳ It is not clear yet if this giveaway got into its channel. Please try again in a minute.',
    notStarted: (e) => `❌ That did not work: ${e.message}. Look if the giveaway is in the channel in a minute. If not, press **Start** again.`,

    which: (action) => `❌ Which one? Type its number: \`!giveaway ${action} 3\`. \`!giveaway list\` shows the numbers.`,
    unknown: (n) => `❌ There is no giveaway #${n}. \`!giveaway list\` shows the numbers.`,
    sureEnd: (g) => `⚠️ That draws the winners of ${named(g)} **now**, with ${some(g.entries.length, 'entry', 'entries')}. It cannot be undone. If you are sure, type \`!giveaway end ${g.n} real\`.`,
    sureCancel: (g) => `⚠️ That stops ${named(g)} without a winner, and ${g.entries.length ? `${some(g.entries.length, 'entry', 'entries')} ${g.entries.length === 1 ? 'is' : 'are'} lost` : 'nobody has entered yet'}. It cannot be undone. If you are sure, type \`!giveaway cancel ${g.n} real\`.`,
    ended: (g, url) => `✅ ${named(g)} is over, and the result is out: ${url}${winnersOf(g).length && othersLeft(g) ? `\nA winner does not answer? \`!giveaway reroll ${g.n}\` draws one more, until ${stamp(rerollEnds(g), 'F')}.` : ''}`,
    endedAlready: (g) => `${named(g)} is over already.${othersLeft(g) ? ` \`!giveaway reroll ${g.n}\` draws one more winner, until ${stamp(rerollEnds(g), 'F')}.` : ''}`,
    /** The result went nowhere, so there is no link. */
    unposted: (g, round, nameOf) => `⚠️ ${named(g)}: the result could not be posted, because the channel is gone. ${passOn(round, nameOf)}`,
    cancelled: (g, postIsGone) => `🗑️ ${named(g)} is cancelled${postIsGone ? '. Its post was gone already' : ', and its post says so'}. The entries are deleted.`,
    sureGiveUp: (g) => `⚠️ The winners of ${named(g)} are drawn already, but the result is not in the channel yet. The bot keeps trying. If you want it to stop, it tells you here who won, and then you have to tell them. It cannot be undone. If you are sure, type \`!giveaway cancel ${g.n} real\`.`,
    gaveUp: (g, round, nameOf) => `🗑️ ${named(g)}: the bot has stopped trying to post the result. ${passOn(round, nameOf)}`,
    postGone: (g) => `The post of ${named(g)} was deleted by hand, so it ended without a winner.`,
    stillRunning: (g) => `❌ ${named(g)} is not over yet, so there is no winner to replace. It ends ${stamp(g.closesAt, 'R')}.`,
    nobodyLeft: (g) => (entryCount(g) ? `Nobody is left to draw for ${named(g)}: everybody who entered has won${g.removed ? ' or cannot win any more' : g.who === 'everyone' ? ' or left the server' : ', left the server or lost the role'}. Nothing was posted.`
        : `Nobody entered ${named(g)}, so there is nobody to draw. Nothing was posted.`),
    rerolled: (g, url) => `✅ One more winner for ${named(g)}: ${url}`,
    /** Saved, but Discord does not take the message right now. */
    later: (g, e) => `⚠️ ${named(g)}: ${hangs(g)}: ${e.message}. The bot keeps trying, so do not type it again.${canStop(g)}`,
    failed: (e) => `❌ That did not work: ${e.message}. \`!giveaway list\` shows where the giveaways stand.`,

    // For the log. No names of people who entered.
    log: {
        started: (g, url) => `🎁 **Giveaway** ${named(g)}: started by ${starterOf(g)}, open until ${stamp(g.closesAt, 'F')}. ${url}`,
        drawn: (g, url) => `🎁 **Giveaway** ${named(g)}: ${some(entryCount(g), 'person', 'people')} entered, ${some(winnersOf(g).length, 'winner')} drawn. ${url}`,
        rerolled: (g, url) => `🎁 **Giveaway** ${named(g)}: one more winner drawn. ${url}`,
        nobodyLeft: (g) => `🎁 **Giveaway** ${named(g)}: nobody was left for one more draw.`,
        cancelled: (g, by) => `🎁 **Giveaway** ${named(g)}: cancelled by <@${by}> with ${some(g.entries.length, 'entry', 'entries')}.`,
        gone: (g) => `⚠️ **Giveaway** ${named(g)}: its post was deleted, so it ended without a winner.`,
        dropped: (g) => `⚠️ **Giveaway** ${named(g)} could not be posted. ${g.by ? `<@${g.by}> can press **Start** again, or type the command again` : 'The command has to be typed again'}.`,
        stuck: (g, e) => `⚠️ **Giveaway** ${named(g)} in <#${g.channelId}>: ${hangs(g)}: ${e.message}. The bot keeps trying. Can it still write in that channel, and do the guild roles still have their names?${canStop(g)}`,
        /** The draw counts, so somebody has to tell the winners. */
        lost: (g, round, why, nameOf) => `⚠️ **Giveaway** ${named(g)}: the result could not be posted: ${why}. ${passOn(round, nameOf)}${g.by && (round.winners || []).length ? ` The prize comes from <@${g.by}>.` : ''}`,
    },
};

/** The answer to `!giveaway list`. `urlOf`: the link to the post. */
function list(all, now, urlOf) {
    const line = (g, ...facts) => `**#${g.n}** · ${g.test ? '🧪 test · ' : ''}${short(g.prize, 60)} · ${facts.join(' · ')} · [open](${urlOf(g)})`;
    const running = all.filter((g) => !isOver(g)).map((g) => line(g, some(g.winners, 'winner'), g.who === 'everyone' ? 'everyone' : guildNames(g.who), `${entryCount(g)} entered`,
        isOpen(g, now) ? `ends ${stamp(g.closesAt, 'R')}` : 'being drawn'));
    const over = all.filter((g) => isOver(g) && !g.cancelledAt).slice(-LIMITS.listed).reverse().map((g) => line(g, `${entryCount(g)} entered`, ...(othersLeft(g) ? [`reroll until ${stamp(rerollEnds(g), 'D')}`] : [])));
    return {
        embeds: [{
            title: '🎁 Giveaways', color: COLOR,
            description: [
                running.length ? `**Running**\n${running.join('\n')}` : 'No giveaway is running.',
                ...(over.length ? [`**Over**\n${over.join('\n')}`] : []),
                '`!giveaway end 3` draws the winners of number 3 now.\n`!giveaway cancel 3` stops it without a winner.\n`!giveaway reroll 3` draws one more winner, up to 7 days after the draw.',
            ].join('\n\n'),
        }],
    };
}

/** The private question after a second press on Enter. */
const askOut = (g, roleLost) => ({ content: roleLost ? text.roleLost(g) : text.askOut(), components: [row(button(g.id, 'out', 'Take my entry back', 2))] });

module.exports = {
    LIMITS, KEEP_MS, DRAFT_MS, guildsOf, refusal, split, parseWho, parseTime, parse, parseNumber, emptyState, create, mayPing, draftIsOver, isOpen, isDone, isOver, isDue, isOld, winnersOf, listed,
    asUnposted, shuffle, withRound, withLast, withWinners, withoutMember, post, preview, isPostOf, result, isResultOf, askOut, list, text,
};
