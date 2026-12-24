'use strict';

// ── Forgetting one member: the steps ────────────────────────────────────────
// `!forget @user` looks, `!forget @user real` deletes, `!forget @user back` counts them
// again. What is where, and every text, is in lib/forget-member.js; bot.js has the wiring.
//
// THE ORDER MATTERS. Their id goes on the list of who is not counted first, so that no
// message brings anything back meanwhile. The names stand there too until all is done:
// a second try needs them for the facts, and the files that had them may be clean by then.
// Afterwards only a mark of each is left, see markOf() in lib/forget-member.js.
// Then what Discord has to do (posts with typed ideas, roles, a welcome that is not done, the posts about the
// trap channel, a quiz that is being closed, giveaways, the posts about guild requests), because the files say which. Each of
// these ends first what is on its way about them and would be saved later.
// Then every file in one go, without waiting for anything. The answer comes from reading
// the files again, never from what should have happened.

const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');
const F = require('./forget-member');
const { parseTarget } = require('./moderation');

/** A damaged file that was set aside, or one from before a backup was put back. */
const OLD_COPY = /\.(?:damaged|before-restore)-|\.tmp$/;
/** Discord's "Unknown User": there is no such account any more. And its "Invalid Form Body": no account can have this number. */
const isNobody = (e) => e.code === 10013 || e.code === 50035;

/**
 * @param {object} deps
 * @param {string} deps.channelId      the only channel it works in
 * @param {string} deps.dataDir
 * @param {() => object} deps.list     who is not counted, see lib/forget-member.js
 * @param {(list: object) => boolean} deps.saveList
 * @param {Object<string, () => object>} deps.held     what the bot has in memory, by file. The others are read from the disk
 * @param {Object<string, (next: object, id: string) => boolean>} deps.save   false when it could not be saved. The others go through saveState
 * @param {(store: string, next: object) => boolean} deps.saveState
 * @param {(Map|Set)[]} deps.memory    what is only in memory, by id
 * @param {() => {knowledge: object, suggestions: object[]}} deps.seeds       the files in the public code
 * @param {() => Map<string, {id: string, by: string}>} deps.people           from CONTRIBUTORS
 * @param {() => string} deps.ownerId
 * @param {(id: string) => Promise<object>} deps.fetchUser
 * @param {(message: object, id: string, files: object) => Promise<{mine: object[], ask: object[]}>} deps.rolesOf   Discord roles they hold: given by the bot, and maybe given by it
 * @param {(id: string) => Promise} deps.hideIdeas     takes typed ideas off the posts of picture votes, and then out of the file
 * @param {(id: string) => Promise} deps.dropPictures  takes what they sent in for a vote away from the officials, and out of the file
 * @param {(id: string) => Promise} deps.dropNewcomer  no welcome any more, and counts them in the week they joined
 * @param {(id: string) => Promise<number>} deps.dropCases      takes what is over about them in the trap channel, and their name off what they decided there. Returns how many posts could not be changed
 * @param {(id: string) => Promise} deps.dropQuiz      takes them out of the quiz, after what is being posted about them
 * @param {(id: string) => Promise} deps.dropGiveaways out of every giveaway, without another draw for the others
 * @param {(id: string) => Promise<number>} deps.dropRequests   takes their requests for a guild role away from the officials, and their name off the ones they answered. Returns how many posts could not be changed
 * @param {() => boolean} deps.isBusy  Member of the Month is being worked out
 * @param {() => number} [deps.now]
 */
function createForgetDesk(deps) {
    const now = deps.now || Date.now;
    const setEntry = (id, entry) => deps.saveList({ ...deps.list(), [id]: entry });

    /** Every file on the volume as text, by name. */
    function readAll() {
        const raw = {}, broken = [];
        for (const file of fs.readdirSync(deps.dataDir, { withFileTypes: true })) {
            if (file.isDirectory()) continue;
            try { raw[file.name] = fs.readFileSync(path.join(deps.dataDir, file.name), 'utf8'); }
            catch (e) { if (e.code !== 'ENOENT') broken.push(file.name); }
        }
        return { raw, broken };
    }

    /**
     * Why the list on the disk must not be written over, as a text, or null. After a start with a damaged one the bot goes on
     * with an empty list, and its first save would lose everybody who was on the other, also when that one is repaired by then.
     */
    function listProblem() {
        try {
            const saved = F.readList(JSON.parse(fs.readFileSync(path.join(deps.dataDir, `${F.LIST_STORE}.json`), 'utf8')));
            if (!saved) return F.text.listBroken();
            return isDeepStrictEqual(saved, deps.list()) ? null : F.text.listChanged();
        } catch (e) { return e.code === 'ENOENT' ? null : F.text.listBroken(); }
    }

    /** What the files say right now. `who`: from an earlier look, because the names go with what is deleted. */
    function look(id, username, who = null) {
        const { raw, broken } = readAll();
        const files = {}, unread = [];
        for (const store of F.STORES) {
            const file = `${store}.json`;
            if (broken.includes(file)) unread.push(store);
            if (raw[file] === undefined) continue;
            try { files[store] = JSON.parse(raw[file]); } catch { unread.push(store); }
        }
        const credited = [...deps.people().values()].find((p) => p.id === id);
        const listed = deps.list()[id] || {};
        const { names, shared, marks } = F.knownNames(files, id, [username, credited && credited.by, ...(listed.names || [])], listed.marks);
        const them = who || { id, names, marks };

        const found = F.STORES.filter((store) => files[store]).flatMap((store) => {
            try { return F.look({ [store]: files[store] }, them); }
            catch (e) { console.error(`❌ !forget: ${store}.json is not what it should be: ${e.message}`); unread.push(store); return []; }
        });
        // Whatever the places above do not know: the number itself, and in old copies the name too.
        const holds = (text) => F.holdsId(text, id) || [...text.matchAll(/"([^"\\]*(?:\\.[^"\\]*)*)"/g)].some(([, word]) => word.length < 80 && F.isTheirName(them, word));
        const others = Object.keys(raw).filter((file) => file !== `${F.LIST_STORE}.json`);
        const storeOf = (file) => file.replace(/\.json$/, '');
        /** In a file or a corner of one that lib/forget-member.js does not know. */
        const isStray = (store, text) => F.holdsId(text, id) && !unread.includes(store) && !(files[store] && !F.hasStray(store, files[store], them));
        return {
            who: them, shared, files, found, unread,
            setups: unread.length ? 0 : F.openSetups(files, id, now()),
            copies: others.filter((file) => OLD_COPY.test(file) && holds(raw[file])),
            strays: others.filter((file) => !OLD_COPY.test(file) && isStray(storeOf(file), raw[file])).map(storeOf),
        };
    }

    function cleanFiles(who, files) {
        const failed = [];
        for (const store of F.STORES) {
            try {
                const data = deps.held[store] ? deps.held[store]() : files[store];
                if (!data) continue;
                const next = F.clean(store, data, who);
                // Memory can be clean while the file is not, after somebody put an old file back.
                if (next === data && (!files[store] || F.clean(store, files[store], who) === files[store])) continue;
                const save = deps.save[store] || ((content) => deps.saveState(store, content));
                if (!save(next, who.id)) failed.push(store);
            } catch (e) {
                console.error(`❌ !forget: ${store}.json could not be cleaned: ${e.message}`);
                failed.push(store);
            }
        }
        return failed;
    }

    async function takeOff(roles, member) {
        const done = { taken: [], failed: [] };
        for (const role of roles) {
            try { await member.roles.remove(role); done.taken.push(role.name); }
            catch (e) { console.error(`❌ !forget: the role ${role.name} could not be taken off: ${e.message}`); done.failed.push(role.name); }
        }
        return done;
    }

    /** A number that Discord does not know and that stands nowhere: a typing mistake. On the list it would stay for good. */
    const isTypo = (id, username, { who, found, strays, copies }) => !username && !deps.list()[id] && !who.names.length && !found.length && !strays.length && !copies.length;

    const names = (roles) => roles.map((r) => r.name);
    const publicCode = (who) => F.inPublicCode(deps.seeds(), who, deps.people());
    const inMemory = (id) => deps.memory.filter((m) => m.has(id)).length;

    async function show(message, id, username) {
        const { files, ...seen } = look(id, username);
        if (isTypo(id, username, seen)) return F.text.unknown(seen.unread);
        const { mine, ask } = await deps.rolesOf(message, id, files);
        return F.text.show({ ...seen, roles: { mine: names(mine), ask: names(ask) }, memory: inMemory(id), publicCode: publicCode(seen.who), entry: deps.list()[id] });
    }

    async function forget(message, id, username) {
        if (deps.isBusy()) return [F.text.busy()];
        const before = look(id, username), { who } = before;
        if (isTypo(id, username, before)) return F.text.unknown(before.unread);
        const { mine, ask, member } = await deps.rolesOf(message, id, before.files);
        // The time of the end, not of the start: what they do while this runs goes too.
        const entry = () => ({ at: new Date(now()).toISOString(), names: who.names, marks: (deps.list()[id] || {}).marks || [] });
        if (!setEntry(id, entry())) return [F.text.notStarted()];

        const has = (key) => before.found.some((p) => p.store === 'picture-vote' && p.items.some((i) => i.key === key));
        if (has('ideas')) await deps.hideIdeas(id);
        await deps.dropPictures(id);
        const roles = await takeOff(mine, member);
        await deps.dropNewcomer(id);
        const trapPosts = await deps.dropCases(id);
        await deps.dropQuiz(id);
        await deps.dropGiveaways(id);
        const posts = await deps.dropRequests(id);

        // No waiting from here to the second look, so that nothing can come in between.
        const memory = inMemory(id);
        for (const m of deps.memory) m.delete(id);
        const failed = cleanFiles(who, look(id, username, who).files);
        const after = look(id, username, who);
        const result = { after: after.found, unread: after.unread, strays: after.strays, failed };
        const listFailed = F.isFinished(result) && !setEntry(id, F.doneEntry(id, entry()));
        console.log(`🧹 !forget: ${F.isFinished({ ...result, listFailed }) ? 'finished' : 'not finished'}`);
        return F.text.done({ ...result, who, before: before.found, listFailed, roles: { ...roles, ask: names(ask) }, memory, setups: before.setups, posts, trapPosts, shared: before.shared, copies: after.copies, publicCode: publicCode(who) });
    }

    function back(id) {
        const entry = deps.list()[id];
        if (!entry || entry.back) return F.text.notOut();
        if (entry.names) return F.text.backNotYet();
        return setEntry(id, { ...entry, back: new Date(now()).toISOString() }) ? F.text.back() : F.text.backNotSaved();
    }

    async function answer(message, argText) {
        if (message.channel.id !== deps.channelId) return F.text.wrongChannel(deps.channelId);
        const { userId: id, rest } = parseTarget(argText), word = rest.toLowerCase();
        if (!id || !['', 'real', 'back'].includes(word)) return F.text.usage();
        if (id === deps.ownerId()) return F.text.owner();
        const problem = listProblem();
        if (word && problem) return problem;
        if (word === 'back') return back(id);
        try {
            const user = await deps.fetchUser(id).catch((e) => { if (isNobody(e)) return null; throw Object.assign(e, { discord: true }); });
            if (user && user.bot) return F.text.bot();
            const lines = await (word === 'real' ? forget : show)(message, id, user && user.username);
            return [problem || [], lines].flat();
        } catch (e) {
            console.error(`❌ !forget: ${e.message}`);
            return e.discord ? F.text.noAnswer() : F.text.stopped();
        }
    }

    /** bot.js has checked that it is the owner. */
    async function command(message, argText) {
        const [first, ...more] = F.pages([await answer(message, argText)].flat());
        const quiet = { parse: [] };
        const sent = await message.reply({ content: first, allowedMentions: { ...quiet, repliedUser: true } });
        for (const content of more) await message.channel.send({ content, allowedMentions: quiet });
        return sent;
    }

    return { command, listProblem };
}

module.exports = { createForgetDesk };
