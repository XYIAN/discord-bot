'use strict';

// ── Web pages of picture votes: when they are sent ──────────────────────────
// What a page is told, and the sending itself, are in lib/vote-page.js. lib/picture-vote-desk.js
// runs the votes and tells this file when something happened to one.
//
// THE LEAST IMPORTANT THING. A page is a comfort for people who are not in Discord. So it has a
// queue of its own, and no click, closing, result, last call or private message ever waits for
// it or fails with it. The vote is posted first, and gets its link when the page is up.
//
// WHAT THERE IS TO DO IS READ FROM THE STATE, every minute and after every change: which facts
// the vote has now, and which ones the page has. So a restart loses nothing. Every version has a
// number, saved before it is sent, and one number never stands for two different things.
//
// THE NUMBER AT THE END. Discord and others keep the preview of a link for a while, so the link
// ends with the number of the version. The closed post can never be drawn again, so it gets the
// number of the last version before that one is sent. See closing().
//
// `state.pages`, only there once it was needed. A list of its own and nothing inside a vote:
// versions before 3.57.0 keep a list they do not know, but drop such a field when a vote closes.
//   { id, name, question, images, at, n, sent, says, v, end, down, gave, warned, asked, over }
//     id       of the vote. name: the end of the link. Both never change
//     n, at    the newest version and when it was made. 0: none yet
//     sent     the version that the page has for sure
//     says     the facts in version n. end: 'removed' or 'called-off' instead, when nothing of the vote is left on it
//     v        the version in our links to it. Without it there is no link, and nobody knows if the page is up
//     down     an official took it down. asked: the officials have to hear when it is up, or down
//     gave     the version that is not tried any more. warned: the one about which the officials have heard that it takes long
//     over     it says how a past vote ended, and nothing more is to come
// A vote without an entry has no page. The entry is made when its post is up, and never later.
// A run-off has the same pictures as the vote before it, so it only gets a page when that one has one. See atStart().

const P = require('./picture-vote');
const W = require('./vote-page');

const HOUR_MS = 60 * 60 * 1000;
/** A page is given up after a day, and not before this many tries: the bot itself can have been away that long. */
const MOST_TRIES = 5;
/** A page that shows a vote which is gone, or a picture that has to go: the officials hear of it after this long. */
const WARN_MS = HOUR_MS;

/** Too busy or too slow says no as well, but only for now. */
const isForNow = ({ status }) => !(status >= 400 && status < 500) || [408, 409, 425, 429].includes(status);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isPage = (p) => Boolean(p && typeof p === 'object' && typeof p.id === 'string' && typeof p.name === 'string' && /^[a-z0-9-]+$/.test(p.name) && p.name.endsWith(`-${p.id}`) && Number.isInteger(p.n) && p.n >= 0 && Array.isArray(p.images));

/** Without the two variables: no page, no link, no save, no command. */
const NO_PAGES = { on: false, ids: () => [], makes: () => false, linkOf: () => undefined, atStart: () => ({}), closing: () => {}, run: async () => {}, command: () => W.text.none() };

/**
 * @param {object} deps
 * @param {object|null} deps.pages       from createVotePages(). Null: there are no pages
 * @param {import('discord.js').Client} deps.client
 * @param {() => object} deps.state      the newest one of the picture votes
 * @param {(state: object) => boolean} deps.commit   false when it cannot be saved
 * @param {(media: object) => Promise<Buffer>} deps.download
 * @param {(vote: object) => string} deps.urlOf
 * @param {(vote: object) => string} deps.nameOf
 * @param {(line: string, options?: { act?: boolean }) => Promise<*>} deps.tell   one line for the log; `act`: for the officials
 * @param {(id: string) => void} deps.relink         the link to the page of this vote is another one now, or gone
 * @param {(id: string) => object} deps.redrawing    what goes into the save of that, so that no stop of the bot leaves an old link on a result
 * @param {(e: Error) => boolean} deps.isGone
 * @param {() => number} deps.now
 */
function createPageDesk({ pages: maker, client, state, commit, download, urlOf, nameOf, tell, relink, redrawing, isGone, now }) {
    if (!maker) return NO_PAGES;

    const pages = () => (Array.isArray(state().pages) ? state().pages.filter(isPage) : []);
    const find = (id) => pages().find((p) => p.id === id) || null;
    const openVote = (id) => state().open.find((v) => v.id === id) || null;
    const pastVote = (id) => state().past.find((p) => p.id === id) || null;

    const addressOf = ({ name }) => `${maker.site}/${name}/`;
    /** For our own messages, or undefined when there is nothing to lead to. */
    const linkTo = (page) => (page && page.v && !page.down ? `${addressOf(page)}${page.v > 1 ? `?v=${page.v}` : ''}` : undefined);
    const linkOf = (id) => linkTo(find(id));
    /** It has a page, or gets one. */
    const makes = (id) => Boolean(find(id) && !find(id).down);

    /** Memory follows the disk, as for a vote. Whatever shows the link is drawn again when it is another one now. */
    function change(id, what) {
        const before = find(id), after = { ...before, ...what }, isOther = linkTo(after) !== linkTo(before);
        if (!commit({ ...state(), ...(isOther ? redrawing(id) : {}), pages: pages().map((p) => (p === before ? after : p)) })) throw new Error('could not save data/picture-vote.json');
        if (isOther) relink(id);
    }
    const drop = (id) => { if (!commit({ ...state(), pages: pages().filter((p) => p.id !== id) })) throw new Error('could not save data/picture-vote.json'); };

    /**
     * What goes into the save that records the post of a vote. Never throws. Twice does no harm. A run-off has none when the vote before it has none, or
     * a page that an official took down would be back at another address. What that vote says about it is not enough: older versions drop its `web`.
     */
    function atStart(vote) {
        try {
            if (!P.wantsPage(vote) || find(vote.id) || (vote.runoffOf && !makes(vote.runoffOf))) return {};
            return { pages: [...pages(), { id: vote.id, name: W.linkEnd(W.clean(vote.question, P.LIMITS.question, ''), vote.id), question: vote.question, images: vote.images, at: now(), n: 0, sent: 0, says: null, asked: true }] };
        } catch (e) {
            console.warn(`⚠️  Picture vote ${vote.id}: it gets no web page: ${e.message}`);
            return {};
        }
    }

    /**
     * The time of a vote is up, and its closed post and its result are drawn next. Both have to lead to the last version of the page, which is
     * made after them. So it gets its number now. Only when a page is up: a link to nothing is worse than none. Never throws.
     */
    function closing(vote) {
        try {
            const page = find(vote.id), says = page && W.factsOf(vote, urlOf(vote), { closed: true });
            if (!page || same(says, page.says)) return;
            commit({ ...state(), pages: pages().map((p) => (p !== page ? p : { ...p, says, question: vote.question, ...(p.down ? {} : { n: p.n + 1, at: now(), ...(p.v ? { v: p.n + 1 } : {}) }) })) });
        } catch (e) {
            console.warn(`⚠️  Picture vote ${vote.id}: its web page does not know the result yet: ${e.message}`);
        }
    }

    // ── What there is to do ─────────────────────────────────────────────────

    /** What the page has to say now: { says } or { end }. Null while the result is on its way, because after that it changes once more. */
    function wanted(page) {
        const vote = openVote(page.id), past = pastVote(page.id);
        if (page.down) return { end: 'removed' };
        if (vote) return now() < vote.closesAt ? { says: W.factsOf(vote, urlOf(vote)) } : null;
        if (!past) return { end: 'called-off' };
        return { says: page.says && page.says.state === 'closed' ? page.says : W.pastFacts(past) };    // an older version of the bot may have closed it
    }
    const isNew = (page, { end, says }) => (end ? page.end !== end : Boolean(page.end) || !same(page.says, says));

    /** Per page: { n, tries, retryAt }, for that version. Only in memory: after a restart everything gets one more try. */
    const pauses = new Map();
    const waits = (id, n) => { const pause = pauses.get(id); return Boolean(pause && pause.n === n && now() < pause.retryAt); };
    /** Before a try, so that nothing it does can lead to the next one right after it. How many there were before this one. */
    function pause(id, n) {
        const { tries } = pauses.get(id)?.n === n ? pauses.get(id) : { tries: 0 };
        pauses.set(id, { n, tries: tries + 1, retryAt: now() + Math.min(60, 2 ** tries) * 60000 });
        return tries;
    }
    /** Pages of past votes that only go out again because the program had lost them. Nobody has to hear of it, or it could be 200 lines. */
    const again = new Set();

    /** What to do for this page: a function, or null. */
    function jobFor(page) {
        const { id } = page, isLeft = openVote(id) || pastVote(id);
        // The oldest of the past votes leave their list, and their pages stay. And of a vote that ended before anybody tried to make its page nothing is there.
        if (!isLeft && (page.over || (page.end && page.sent === page.n) || !page.n)) return waits(id, 'drop') ? null : () => { pause(id, 'drop'); drop(id); pauses.delete(id); };
        const want = wanted(page);
        if (!want) return null;
        const fresh = isNew(page, want), n = fresh ? page.n + 1 : page.n;
        if (!fresh && (page.sent === n || page.gave === n)) return null;
        return waits(id, n) ? null : () => bring(id, want, n, fresh);
    }

    async function bring(id, want, n, fresh) {
        const tries = pause(id, n);
        if (fresh) change(id, { n, at: now(), end: want.end, ...(want.says ? { says: want.says } : {}), question: (openVote(id) || find(id)).question });
        try {
            const page = find(id), files = want.end ? [] : await picturesOf(page);
            const newest = find(id), then = newest && wanted(newest);
            if (!then || newest.n !== n || isNew(newest, then)) return void pauses.delete(id);    // something happened while the pictures came in
            await maker.send({ v: 1, id, name: page.name, n, ...(want.end ? { state: want.end } : want.says) }, files);
        } catch (e) {
            return failed(id, n, tries, e);
        }
        isUp(id, n, want);
        pauses.delete(id);                                                      // not before that is saved, or it would go out every minute
    }

    function isUp(id, n, { end }) {
        const page = find(id);
        again.delete(id);
        if (!page) return;
        // While it was on its way, an official may have taken the page down, or the vote may be over. Then more is to come, and the line waits for that.
        const next = wanted(page), isLast = page.n === n && !(next && isNew(page, next));
        change(id, { sent: n, v: end ? undefined : Math.max(n, page.v || 0), ...(isLast ? { asked: undefined } : {}), ...(isLast && pastVote(id) ? { over: true } : {}) });
        if (!isLast || !page.asked || end === 'called-off') return;
        tell(`${nameOf(page)}${end ? W.text.down() : W.text.up({ link: linkOf(id) })}`);
    }

    /** The command for this vote. A past one is known by its number, which grows with every vote that closes. */
    function howFor(id, word = '') {
        const { past } = state(), i = past.findIndex((p) => p.id === id);
        return `\`!picvote page${word}${i < 0 ? '' : ` ${past.length - i}`}\``;
    }

    async function failed(id, n, tries, e) {
        const page = find(id);
        if (!page || page.n !== n) return;                                      // there is a newer version, which gets its own tries
        console.warn(`⚠️  Picture vote ${id}: its web page (version ${n}) was not made: ${e.message}`);
        // It has a newer one than we know, for example after our records were lost.
        if (e.status === 409) {
            const { votes } = await maker.list(), theirs = votes[id];
            if (find(id)?.n !== n) return;
            if (Number.isInteger(theirs) && theirs >= n) return change(id, { n: theirs + 1 });
        }
        // 415: a picture that did not arrive whole is worth one more try. And pictures that are not on the post of a past vote will not come back.
        const forGood = e.missing ? !openVote(id) : !isForNow(e) && !(e.status === 415 && !tries);
        const took = now() - page.at, line = (words, act = true) => { if (!again.has(id)) tell(`⚠️ ${nameOf(page)}${words}`, { act }); };
        if (page.end) {
            // Something is on the web that should not be there. So this is never given up, only what cannot work.
            if (!forGood && (took < WARN_MS || page.warned === n)) return;
            change(id, forGood ? { gave: n } : { warned: n });
            const up = Boolean(page.v), words = page.end === 'removed' ? (forGood ? 'stillUpForGood' : 'stillUp') : forGood ? 'staysForGood' : 'stays';
            // An official took it down and waits for this. The page of a cancelled vote is nobody's work when its link was never on a post.
            line(W.text[words]({ up, why: e.message, how: howFor(id, ' remove') }), up || page.end === 'removed');
            if (forGood && !openVote(id) && !pastVote(id)) drop(id);
            return;
        }
        if (!forGood && (took < P.ERRANDS.ms || tries + 1 < MOST_TRIES)) return;
        change(id, { gave: n, ...(pastVote(id) ? { over: true } : {}) });
        line(W.text.failed({ up: Boolean(page.v && page.sent), why: e.message, how: howFor(id) }));
        again.delete(id);
    }

    /** New copies of the pictures on the post of the vote. */
    async function picturesOf({ id, images }) {
        const vote = openVote(id), past = pastVote(id);
        const { channelId, messageId } = vote || { ...past, messageId: past.url.split('/').pop() };
        const message = await client.rest.get(`/channels/${channelId}/messages/${messageId}`).catch((e) => { throw isGone(e) ? noPicture() : new Error('Its pictures could not be read from Discord.'); });
        const files = [];
        for (const name of images) files.push(await copyOf(message, name));     // one after the other: together they can be 24 MB
        return files;
    }
    const noPicture = () => Object.assign(new Error('Its pictures are not on the post of the vote any more.'), { missing: true });

    /** Twice, when the first copy fails or has another size than Discord names. */
    async function copyOf(message, name) {
        const media = P.mediaOf(message, name), { size } = (message.attachments || []).find((a) => a.filename === name) || {};
        if (!media) throw noPicture();
        const once = async () => {
            const data = await download(media);
            if (size && data.length !== size) throw new Error('it did not arrive whole');
            return data;
        };
        try { return await once().catch(once); }
        catch (e) { throw new Error(`One of its pictures could not be copied: ${e.message}.`); }
    }

    // ── The queue ───────────────────────────────────────────────────────────

    let compared = false;
    /** Once after a start: what the program has lost goes out again, with the same number and without a word. */
    async function compare() {
        if (compared || waits('', 'list')) return;
        pause('', 'list');
        const { votes, drawing } = await maker.list();
        compared = true;
        pauses.delete('');
        for (const { id, n, sent } of pages()) {
            if (sent !== n || votes[id] >= n) continue;
            change(id, { sent: 0, at: now() });
            if (!openVote(id)) again.add(id);
        }
        if (typeof drawing === 'string' && !['ok', 'not tried yet'].includes(drawing)) await tell(W.text.noDrawing({ why: drawing.slice(0, 200) }));
    }

    let busy = false, broken = null;
    /** Once, not every minute. */
    function complain(e) {
        const why = String((e && e.message) || e);
        if (broken !== why) console.warn(`⚠️  Picture vote: a web page has to wait: ${why}`);
        broken = why;
    }
    /** The next thing to do. An entry that makes no sense must not hold up the others. */
    function next() {
        for (const page of pages()) {
            try {
                const job = jobFor(page);
                if (job) return job;
            } catch (e) {
                complain(e);
            }
        }
        return null;
    }
    /** Everything that is due, one after the other. Never throws, and nobody waits for it. */
    async function run() {
        if (busy) return;
        busy = true;
        try {
            await compare().catch((e) => console.warn(`⚠️  Picture vote: the web pages could not be compared: ${e && e.message}`));
            for (let job; (job = next());) await job();
        } catch (e) {
            complain(e);
        } finally {
            busy = false;
        }
    }

    // ── `!picvote page` ─────────────────────────────────────────────────────

    /** `!picvote page [remove] [real | number]`: the answer, at once. What comes of it is a line in the log. */
    function command(rest) {
        const words = rest.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const remove = words.includes('remove'), [which = '', ...more] = words.filter((x, i) => x !== 'remove' || i !== words.indexOf('remove'));
        if (more.length || !/^(|real|test|[1-9]\d{0,2})$/.test(which)) return W.text.usage();
        if (which === 'test') return W.text.onlyReal();
        const past = /^\d/.test(which) ? state().past.at(-Number(which)) : null;
        if (/^\d/.test(which) && !past) return state().past.length ? P.text.noSuchPast(state().past.length) : P.text.noPastYet();
        const vote = past || state().open.find((v) => !v.test);
        if (!vote) return state().open.length ? W.text.onlyReal() : W.text.noneOpen();
        if (!past && !vote.messageId) return P.text.unsure(vote);
        const page = find(vote.id);
        if (!page) return W.text.none();
        pauses.delete(vote.id);
        again.delete(vote.id);
        const link = addressOf(page), { question } = vote;
        if (remove) {
            change(page.id, { down: true, asked: true, gave: undefined, over: undefined });
            run();
            return W.text[page.v ? 'taking' : 'notUp']({ question, link, how: howFor(page.id), past: Boolean(past) });
        }
        // The same facts under a new number: the pictures can be other ones.
        change(page.id, { ...(page.down ? { down: undefined, v: undefined } : {}), ...(page.end ? {} : { n: page.n + 1, at: now() }), asked: true, gave: undefined, over: undefined });
        run();
        return W.text.making({ question, link });
    }

    return { on: true, ids: () => pages().map(({ id }) => ({ id })), makes, linkOf, atStart, closing, run, command };
}

module.exports = { createPageDesk };
