'use strict';

// ── Open requests: the Discord half ─────────────────────────────────────────
// The posts with buttons in #leadership-roundtable, the list of the day, and `!waiting`.
// The rules and every text are in lib/open-requests.js; bot.js routes commands and presses here.
//
// ONE WAY TO THE ROLE. A button and `!newxy` / `!newpxy` / `!verify` all go through verify()
// or press(), and both call `give` from bot.js. For one member these run one after the other,
// so two officials at the same moment give the role once, and the second one hears who was faster.
//
// POSTS FOLLOW THE STATE. Closing a request is saved first. Then fixPosts() writes every post
// that no longer says the right thing, however many there are. What fails is tried again, and
// after a restart too, because the state knows what each post said last.
//
// NEVER TWICE. A post is saved before it is sent. When Discord's answer gets lost, or the bot
// is stopped in between, settle() looks for the post in the channel before another one goes out.
// This is why the list does not go through sendToChannel() with lib/rotating-post.js: that turns
// a lost answer into "not sent", and tries to delete an old post again only with the next one.
//
// `!forget` (lib/forget-member-desk.js) goes through removeMember(), because this memory is what gets saved the next
// time: whatever it only took out of the file would be back. A post keeps its place in the state as long as its request,
// so that one which has been answered can lose a name as well.

const R = require('./open-requests');
const { GUILDS, guildOf } = require('./guild-verify');
const { idAt } = require('./hero-vote');

/** Members in one `!waiting`, so that the answer fits in one message. */
const AT_ONCE = 20;

/** Discord's "Unknown Channel" and "Unknown Message". */
const isGone = (e) => e.code === 10003 || e.code === 10008;
/** Discord's "Missing Access": the channel is there, but the bot may no longer look into it. */
const isClosedOff = (e) => e.code === 50001;
/** Discord's "Unknown Member" and "Unknown User". */
const isNobody = (e) => e.code === 10007 || e.code === 10013;
/** Discord's "Interaction has already been acknowledged". */
const isAnswered = (e) => e.code === 40060;
/** Discord understood and refused, so nothing was posted. After any other error that is not known. */
const isNo = (e) => e.status >= 400 && e.status < 500;

/** [username, name in the server], the second one only when it says something else. Null for somebody discord.js does not know. */
function namesOf(client, server, userId) {
    const user = client.users.cache.get(userId), shown = server?.members.cache.get(userId)?.displayName || user?.displayName;
    if (!user?.username) return null;
    return shown && shown.toLowerCase() !== user.username.toLowerCase() ? [user.username, shown] : [user.username];
}

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {() => object|undefined} deps.server      our server, or undefined before it is there
 * @param {() => string} deps.channelId             where the officials read
 * @param {object|null} deps.state                  as loaded
 * @param {(state: object) => *} deps.save
 * @param {() => object[]} deps.welcomes            what is saved about the welcome messages. Read once, at the first start
 * @param {(what: { message, target, guild, via }) => Promise<boolean>} deps.give   gives the role, tells the member and writes the log. When it did
 *                                                  not work it has said why with message.reply(), and returns false
 * @param {(member: object) => boolean} deps.mayAnswer
 * @param {(message: object, cmd: string) => Promise<*>} deps.deny                  for somebody who may not: a line in the log, and message.reply()
 * @param {string} deps.roles                       who may, in words
 * @param {(message: object, text: string) => Promise<{ member?: object, error?: string }>} deps.findMember
 * @param {(text: string) => *} [deps.log]          a line for #debug-logs that asks nobody for anything. Nothing waits for it
 * @param {() => number} [deps.now]
 */
function createRequestDesk({ client, server, channelId, state, save, welcomes, give, mayAnswer, deny, roles, findMember, log = () => {}, now = () => Date.now() }) {
    if (!state || !Array.isArray(state.requests) || !Array.isArray(state.posts)) state = R.emptyState();
    /** The memory changes also when the disk fails: a member's request counts more than a file. saveState() reports it. */
    const commit = (next) => { if (next !== state) { state = next; save(next); } };

    /** One after the other, for each key: a member's id, or 'list'. */
    const turns = new Map();
    function inTurn(key, fn) {
        const run = (turns.get(key) || Promise.resolve()).then(fn);
        const last = run.catch(() => {}).then(() => { if (turns.get(key) === last) turns.delete(key); });
        turns.set(key, last);
        return run;
    }

    /**
     * What somebody is doing right now with a button or a command: { userId, work }. The last thing it does can be to save
     * who it was, and it runs in the turn of the member it is about. So `!forget` has to wait for these as well.
     */
    const doing = new Set();
    function doneBy(userId, work) {
        const entry = { userId, work: work.catch(() => {}).then(() => { doing.delete(entry); }) };
        doing.add(entry);
        return work;
    }
    const doingsOf = (userId) => [...doing].filter((d) => d.userId === userId).map((d) => d.work);

    /** The member as Discord has them, or null when they are not in the server. With `fresh`, not from memory. */
    const memberOf = async (userId, fresh) => server().members.fetch({ user: userId, force: fresh }).catch((e) => { if (isNobody(e)) return null; throw e; });
    const nameOf = (userId) => namesOf(client, server(), userId);

    // ── Posts ───────────────────────────────────────────────────────────────

    /** Posts that are on their way right now. */
    const sending = new Set();
    const urlOf = (post) => `https://discord.com/channels/${server().id}/${post.channelId}/${post.messageId}`;

    async function send(post, nonce) {
        const channel = await client.channels.fetch(post.channelId);
        return channel.send({ ...R.render(state, post, nameOf), nonce, enforceNonce: true });
    }
    function newPost(requests, more) {
        const post = { key: R.newId(state, now()), ids: requests.map((r) => r.id), channelId: channelId(), messageId: null, done: 0, at: now(), ...more };
        commit({ ...state, posts: [...state.posts, post] });
        return post;
    }

    /** Posts nobody knows the id of: are they there? Throws when that cannot be found out. */
    async function settle() {
        for (const post of state.posts.filter((p) => !p.messageId && !sending.has(p.key))) {
            const query = new URLSearchParams({ after: idAt(post.at - 60000), limit: '100' });
            const messages = await client.rest.get(`/channels/${post.channelId}/messages`, { query }).catch((e) => { if (isGone(e) || isClosedOff(e)) return []; throw e; });
            const there = messages.find((m) => m.author.id === client.user.id && R.isPost(m, post));
            commit(there ? R.posted(state, post.key, there.id) : R.withoutPost(state, post.key));
        }
    }

    /** Per post that could not be changed: { tries, until }. Only in memory. */
    const waits = new Map();
    let fixing = null;
    /** Write every post that says something old, and delete the lists that were replaced. Never throws. The one that is running sees the newest state. */
    const fixPosts = () => (fixing ??= fixAll());
    async function fixAll() {
        await null;                                                             // `fixing` has to be set before this can be over
        try {
            for (;;) {
                const post = state.posts.find((p) => R.isStale(state, p) && now() >= (waits.get(p.key)?.until ?? 0));
                if (!post) return;
                try {
                    await fix(post);
                    waits.delete(post.key);
                } catch (e) {
                    const tries = (waits.get(post.key)?.tries || 0) + 1;
                    waits.set(post.key, { tries, until: now() + Math.min(60, 2 ** (tries - 1)) * 60000 });
                    // An error is copied to #debug-logs, so there is one when it lasts.
                    console[tries === 3 ? 'error' : 'warn'](`❌ Open requests: a post could not be changed (will retry): ${e.message}`);
                }
            }
        } finally {
            fixing = null;
        }
    }
    async function fix(post) {
        let over = Boolean(post.drop), done;
        try {
            const channel = await client.channels.fetch(post.channelId);
            if (over) {
                await channel.messages.delete(post.messageId);
            } else {
                for (const { userId } of post.ids.map((id) => R.find(state, id)).filter(Boolean)) if (!nameOf(userId)) await client.users.fetch(userId).catch(() => null);
                done = R.doneOn(state, post);
                await channel.messages.edit(post.messageId, R.render(state, post, nameOf));
            }
        } catch (e) {
            if (!isGone(e)) throw e;
            over = true;
        }
        // Somebody on it was forgotten while Discord was writing it: what it has written has the name in it.
        const latest = state.posts.find((p) => p.key === post.key);
        if (!over && latest !== post && latest && R.mayShowForgotten(latest)) return;
        commit(over ? R.withoutPost(state, post.key) : R.setPost(state, post.key, { done }));
    }

    /** Close it, and let every post say so. */
    function finish(id, answer) {
        commit(R.close(state, id, { ...answer, now: now() }));
        fixPosts();
    }

    /**
     * They are not in the server any more. One line in #debug-logs, and only for a request that was open until now.
     * Nothing waits for that line. Somebody who left while the bot was away is in no memory, so Discord is asked for the
     * name first: a line with only a tag would show "@unknown-user", or a number.
     */
    function left(id) {
        const request = R.find(state, id);
        if (!request || request.closed) return;
        finish(id, { how: 'left' });
        (async () => {
            if (!nameOf(request.userId)) await client.users.fetch(request.userId).catch(() => null);
            await log(R.text.leftLog(request, nameOf(request.userId)));
        })().catch(() => {});                                                   // a log line is worth no request
    }

    // ── The ⚔️ ──────────────────────────────────────────────────────────────

    /** Why this ⚔️ does not go to the officials, or null. `asked`: what is saved about the welcome message they pressed it on. */
    const heldBack = (userId, asked) => R.heldBack(state, userId, { asked, now: now() });

    /**
     * Put a request in front of the officials. False when Discord refused its post, and then there is no request.
     * When nobody knows whether the post is there, the request counts: settle() finds the post, or the next list has it.
     * The nonce: when the post is made but its answer is lost, a second try within minutes does not make a second
     * post. So one is made at once. It has the request before this one in it, because whoever asks again after an
     * answer needs a post of their own. Somebody who was forgotten a moment ago has none before this one, and Discord
     * would give back the post from before that, without buttons: that is why `deletions` is in there. 25 characters at most.
     */
    async function ask(userId) {
        const before = R.openOf(state, userId);
        const nonce = `gv-${userId.slice(-12)}-${R.newestOf(state, userId)?.id || state.deletions || 0}`;
        commit(R.ask(state, userId, now()));
        const { id } = R.openOf(state, userId), post = newPost([{ id }]);
        let refused = true;
        const attempt = () => send(post, nonce).catch((e) => { refused = refused && isNo(e); throw e; });
        sending.add(post.key);
        try {
            const { id: messageId } = await attempt().catch(attempt);
            commit(R.posted(state, post.key, messageId));
            fixPosts();                                                         // a button can be faster than Discord's answer
            return true;
        } catch (e) {
            console.warn(`⚠️  Open requests: a request ${refused ? 'could not be posted' : 'may not have been posted (will look for it)'}: ${e.message}`);
            if (refused) commit(R.takeBack(state, id, post.key, before));
            return !refused;
        } finally {
            sending.delete(post.key);
        }
    }

    // ── Who is done without anybody pressing anything ───────────────────────

    /**
     * Whoever has a Guild Verified role by now, however they got it, or left the server. discord.js knows both for everybody it has seen,
     * so asking every minute costs nothing. For a handled one it only means that their next ⚔️ is about something new.
     */
    async function check({ fresh = false } = {}) {
        let failed = 0;
        for (const { id, userId, closed } of [...R.waiting(state), ...R.handledLately(state, now())]) {
            if (turns.has(userId)) continue;                                    // an official is at it, and the line should say who
            try {
                const member = await memberOf(userId, fresh && !closed), guild = member && guildOf(member);
                if (turns.has(userId) || (member && !guild)) continue;
                if (closed) commit(R.setOver(state, id));
                else if (!member) left(id);
                else finish(id, { how: 'verified', guild: guild.key });
            } catch (e) {
                console.warn(`⚠️  Open requests: could not look a member up: ${e.message}`);
                if (++failed === 3) return;                                     // Discord has trouble. Until it is over they stay on the list
            }
        }
    }

    // ── The list ────────────────────────────────────────────────────────────

    /** Post it in the place of the one before. Runs in turn, after settle(). */
    async function putList(requests, more) {
        const post = newPost(requests, { list: true, ...more });
        sending.add(post.key);
        try {
            const { id } = await send(post, `gv-${post.key}`);
            commit(R.posted(state, post.key, id));
        } catch (e) {
            if (isNo(e)) commit(R.withoutPost(state, post.key));                // after any other error, settle() finds out
            throw e;
        } finally {
            sending.delete(post.key);
        }
        fixPosts();
        return state.posts.find((p) => p.key === post.key);
    }

    async function putToday() {
        await settle();
        if (!R.dueDay(state, now())) return;                                    // it was there, only the answer had got lost
        await check({ fresh: true });
        const day = R.dueDay(state, now()), requests = R.forToday(state, now());
        if (!day) return;                                                       // midnight came meanwhile, so the next one is at 9
        if (requests.length) await putList(requests, { day });
        else { commit(R.nobodyToday(state, day)); fixPosts(); }
    }

    const today = { tries: 0, until: 0 };
    async function daily() {
        if (!R.dueDay(state, now()) || now() < today.until) return;
        try {
            await inTurn('list', putToday);
            today.tries = 0;
        } catch (e) {
            today.until = now() + Math.min(60, 2 ** today.tries++) * 60000;
            console[today.tries === 1 ? 'error' : 'warn'](`❌ The list of open verification requests could not be posted (will retry): ${e.message}`);
        }
    }

    let ticking = false;
    /** Call every minute, and only once the bot is ready. Never throws. */
    async function tick() {
        if (ticking || !server()) return;
        ticking = true;
        try {
            if (!state.adopted) commit(R.takeOver(state, welcomes(), now()));
            await inTurn('list', settle).catch((e) => console.warn(`⚠️  Open requests: could not look for a post: ${e.message}`));
            await check();
            await daily();
            commit(R.cleanUp(state, now()));
            await fixPosts();
        } catch (e) {
            console.error(`❌ Open requests: ${e.message}`);
        } finally {
            ticking = false;
        }
    }

    // ── Buttons ─────────────────────────────────────────────────────────────

    /** An answer only that person sees. */
    async function whisper(i, answer) {
        const payload = typeof answer === 'string' ? { content: answer } : answer;
        const tell = () => i[i.deferred || i.replied ? 'followUp' : 'reply']({ ...payload, flags: 64, allowedMentions: R.NO_PINGS });
        try {
            await tell().catch((e) => {
                if (!isAnswered(e)) throw e;
                i.deferred = true;                                              // discord.js does not know, because it never heard back from deferUpdate()
                return tell();
            });
        } catch (e) { console.warn(`⚠️  Open requests: could not answer a press: ${e.message}`); }
    }
    /** A press in the form of the command that does the same. */
    const asMessage = (i) => ({ author: i.user, guild: server(), channel: i.channel || { id: i.channelId }, reply: (answer) => whisper(i, answer) });

    /** For every `interactionCreate` with an id that starts with `gv:`. Never throws. */
    async function interaction(i) {
        const button = i.isButton() && R.readButton(i.customId);
        if (!button) return;
        // Discord wants an answer within 3 seconds, and giving a role can take longer. The press counts without it too.
        await i.deferUpdate().catch((e) => console.warn(`⚠️  Open requests: could not answer a press in time: ${e.message}`));
        try {
            await press(i, button);
        } catch (e) {
            console.error(`❌ Open requests: a button did not work: ${e.message}`);
            await whisper(i, R.text.failed());
        }
    }

    async function press(i, { id, action, key }) {
        const { guild, via, off } = R.ACTIONS[action];
        if (!mayAnswer(i.member)) return deny({ ...asMessage(i), reply: () => whisper(i, R.text.onlyOfficials(roles)) }, via);
        // Discord's answer to this post may have been lost, but here it is. Then the id on the button can be an older one, too.
        const post = state.posts.find((p) => p.key === key || p.messageId === i.message.id);
        if (post && !post.messageId) commit(R.posted(state, key, i.message.id));
        const request = R.find(state, id) || (post && !post.list && R.find(state, post.ids[0]));
        if (!request) return whisper(i, R.text.unknown());

        return inTurn(request.userId, async () => {
            const latest = R.find(state, request.id);
            if (!latest) return whisper(i, R.text.unknown());                   // the member was forgotten a moment ago
            const { userId, closed } = latest;
            if (closed) { fixPosts(); return whisper(i, R.text.tooLate({ userId, closed }, i.user.id)); }
            if (!guild) return finish(request.id, { how: off, by: i.user.id });
            const target = await memberOf(userId, true), has = target && guildOf(target);
            if (!target) { left(request.id); return whisper(i, R.text.left(request)); }
            if (has) { finish(request.id, { how: 'verified', guild: has.key }); return whisper(i, R.text.hasRole(request, has)); }
            if (await give({ message: asMessage(i), target, guild, via })) finish(request.id, { how: 'given', guild: guild.key, by: i.user.id });
        });
    }

    // ── Commands ────────────────────────────────────────────────────────────

    /** `!verify`, `!newxy` and `!newpxy`. In turn with the buttons. True when the role was given. */
    const verify = ({ message, target, guild, via }) => inTurn(target.id, async () => {
        // Asked again, because discord.js does not know a role it has just given until Discord tells it.
        const member = await memberOf(target.id, true).catch(() => null) || target;
        const given = await give({ message, target: member, guild, via });
        const has = given ? guild : guildOf(member), open = R.openOf(state, target.id);
        if (has && open) finish(open.id, given ? { how: 'given', guild: has.key, by: message.author.id } : { how: 'verified', guild: has.key });
        return given;
    });

    /** `!waiting`: the list with everybody on it, also who asked only just now. Typed elsewhere, the answer leads to it. */
    async function show(message) {
        await settle();
        await check({ fresh: true });
        const all = R.waiting(state);
        if (!all.length) return R.text.nobody();
        const post = await putList(all);
        return message.channel.id === post.channelId ? null : R.text.listIsIn(urlOf(post));
    }

    /** As findMember does it. That one cannot tell somebody who is not here from a Discord that does not answer. */
    const byTag = (userId) => memberOf(userId).then((member) => (member ? { member } : { error: R.text.notHere(userId) }), () => ({ error: R.text.noAnswer(userId) }));

    /** `!waiting @user …`: for somebody who asked in another way. */
    async function putOn(message, argText) {
        const tag = /<@!?(\d+)>/g;
        const tags = [...new Set([...argText.matchAll(tag)].map(([, userId]) => userId))];
        const words = [...new Set(argText.replace(tag, ' ').split(/[\s,]+/).filter(Boolean))];
        const names = tags.length ? tags : words;
        if (names.length > AT_ONCE) return R.text.tooMany(AT_ONCE);
        const done = { added: [], there: [], verified: [], problems: [] };
        for (const name of names) {
            const { member, error } = await (tags.length ? byTag(name) : findMember(message, name));
            if (!member) { if (error) done.problems.push(error); continue; }
            const { id: userId, user } = member, guild = guildOf(member), open = R.openOf(state, userId);
            if (user.bot) done.problems.push(R.text.isBot(userId));
            else if (guild) done.verified.push({ userId, guild });
            else if (open) { if (!done.added.includes(userId)) done.there.push(open); }
            else { commit(R.add(state, { userId, at: now(), via: 'official', by: message.author.id })); done.added.push(userId); }
        }
        // Beside tags, a word can be a name that did not turn blue. It is not looked up, because it can also be an "and".
        if (tags.length && words.length) done.problems.push(R.text.leftOut(words));
        const answer = R.text.putOn(done);
        if (!done.added.length) return answer || R.text.usage();
        const list = await show(message).catch((e) => {
            console.error(`❌ !waiting: no answer to the list: ${e.message}`);
            return R.text.listFailed();
        });
        return [answer, list].filter(Boolean).join('\n');
    }

    /** Check first who may. Never throws. */
    async function command(message, argText) {
        const answer = await inTurn('list', () => (argText.trim() ? putOn(message, argText) : show(message))).catch((e) => {
            console.error(`❌ !waiting failed: ${e.message}`);
            return R.text.listFailed();
        });
        if (!answer) return;
        await message.reply({ content: answer.slice(0, 2000), allowedMentions: { ...R.NO_PINGS, repliedUser: true } })
            .catch((e) => console.error(`⚠️  !waiting: could not reply: ${e.message}`));
    }

    // ── `!forget` ───────────────────────────────────────────────────────────

    /** Puts a clean state in the place of this one. Always saved: the file can have something in it that the memory does not. False when that failed. */
    function replace(next) {
        state = next;
        const isSaved = save(state) !== false;
        fixPosts();
        return isSaved;
    }

    /**
     * Their requests, and their name as an official. An answer to them that is on its way ends first, and so does what they
     * are doing as an official. Returns how many posts that show somebody who was forgotten Discord did not let the bot
     * write again. They stay in the state, so tick() goes on trying, also after a restart.
     */
    async function removeMember(userId) {
        const clean = () => {
            commit(R.withoutMember(state, userId));
            for (const post of state.posts) if (R.mayShowForgotten(post)) waits.delete(post.key);
        };
        await inTurn(userId, clean);
        do {                                                                    // once more for what they began in the meantime
            await Promise.all(doingsOf(userId));
            clean();
            await fixPosts();
        } while (doingsOf(userId).length || R.withoutMember(state, userId) !== state);
        return state.posts.filter((p) => p.messageId && R.mayShowForgotten(p)).length;
    }

    return {
        tick, heldBack, ask, open: () => R.waiting(state).length, state: () => state, replace, removeMember,
        interaction: (i) => doneBy(i.user.id, interaction(i)),
        command: (message, argText) => doneBy(message.author.id, command(message, argText)),
        verify: (what) => doneBy(what.message.author.id, verify(what)),
    };
}

module.exports = { createRequestDesk, namesOf };
