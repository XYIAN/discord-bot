'use strict';

// ── Pings that members pick themselves: the Discord half ────────────────────
// `/notifications`, its switches, the button "Pings" that opens them too, and what a post needs to ping a role. The rules and
// every text are in lib/ping-roles.js; bot.js routes the presses here (`pr:`).
//
// There is no state: who wants what is in the roles, and Discord has those. A switch only
// ever changes the member who pressed it, and only that one role.
//
// A PING IS NEVER WORTH A POST. bell() and mention() do not throw and do not wait long. When
// something is wrong with the pings, the post goes out without one.

const { setTimeout: wait } = require('node:timers/promises');
const { Routes } = require('discord.js');
const home = require('./home-server');
const { whisper } = require('./app-commands');
const P = require('./ping-roles');

/** A post waits this long at most to hear whether anybody has the role. */
const COUNT_MS = 5000;
const REASON = 'Picked in /notifications';

/** Discord understood and refused, so nothing has changed. After any other error that is not known. */
const isNo = (e) => e.status >= 400 && e.status < 500;

/** The ids of somebody's roles. In a press they come as Discord has them at that moment. */
const rolesOf = (member) => (!member || !member.roles ? [] : member.roles.cache ? [...member.roles.cache.keys()] : [...member.roles]);

/**
 * @param {object} deps
 * @param {import('discord.js').Client} deps.client
 * @param {(name: string) => string} deps.mentionCommand   from lib/app-commands.js
 * @param {() => string|null} [deps.typeIn]                 a channel where every member can type the command, for posts in a channel where they cannot
 * @param {number} [deps.countMs]
 */
function createPingRoles({ client, mentionCommand, typeIn = () => null, countMs = COUNT_MS }) {
    const guild = () => home.of(client);
    const named = ({ role }) => guild()?.roles.cache.find((r) => r.name === role) || null;
    /** A role without any rights can still have some in a channel: see a hidden one, for example. */
    const hasRightsIn = (channel, { id }) => Boolean(channel.permissionOverwrites?.cache.get(id)?.allow.bitfield);
    /** Anybody can press a switch, so a role that can do something in the server or in one of its channels is never given out by one, whatever it is called. */
    const isHarmless = (role) => !role.managed && !(role.permissions?.bitfield ?? 0n) && !guild().channels.cache.some((c) => hasRightsIn(c, role));
    const roleFor = (kind) => { const role = kind && named(kind); return role && isHarmless(role) ? role : null; };
    const there = () => P.KINDS.filter(roleFor).map((k) => k.id);

    // ── For a post ──────────────────────────────────────────────────────────

    /** Asked at Discord, because after a start the bot knows only some of the members. When Discord does not say, the ones it knows have to do. */
    async function isWanted(role) {
        try {
            const late = wait(countMs, null, { ref: false }).then(() => { throw new Error(`no answer within ${countMs / 1000} seconds`); });
            const counts = await Promise.race([client.rest.get(Routes.guildRoleMemberCounts(guild().id)), late]);
            return counts[role.id] > 0;
        } catch (e) {
            console.warn(`⚠️  Pings: Discord did not say who has ${role.name}: ${e.message}`);
            return role.members.size > 0;
        }
    }

    /** Everything a post of this kind needs, see bell() in lib/ping-roles.js. Null: the role does not exist, and the post stays as it was before there were pings. Never throws. */
    async function bell(id) {
        try {
            const role = roleFor(P.kindOf(id));
            return role && P.bell(await isWanted(role) ? role.id : null, mentionCommand(P.COMMAND), typeIn());
        } catch (e) {
            console.warn(`⚠️  Pings: a post goes out without one: ${e.message}`);
            return null;
        }
    }
    /** Only the tag: { text, allowedMentions }, or null when there is nobody to ping. */
    async function mention(id) {
        const { role, allowedMentions } = await bell(id) || {};
        return role ? { text: role, allowedMentions } : null;
    }

    // ── /notifications ──────────────────────────────────────────────────────

    const panelFor = (roleIds, failed) => P.panel(there(), P.KINDS.filter((k) => roleIds.includes(roleFor(k)?.id)).map((k) => k.id), failed);

    /** Shows the switches to whoever asked, from a "/" command or from a button of any other post. */
    const open = (i) => i[i.deferred || i.replied ? 'followUp' : 'reply'](whisper(panelFor(rolesOf(i.member))));

    /** Per member: what is still to be done. One after the other in the order of the presses, so the last one decides. */
    const turns = new Map();
    function inTurn(userId, fn) {
        const run = (turns.get(userId) || Promise.resolve()).then(fn);
        const done = run.catch(() => {}).then(() => { if (turns.get(userId) === done) turns.delete(userId); });
        turns.set(userId, done);
        return run;
    }

    /** Their roles as they are right now, or null when Discord does not say. Not from memory: the press before this one is not in there yet. */
    const rolesNow = (user) => guild().members.fetch({ user: user.id, force: true }).then(rolesOf, () => null);

    /** Makes it so, and changes nothing that is so already. Returns the roles after it, and why it could not be done. */
    async function turn({ user, member }, { kind, on }) {
        const role = roleFor(kind), before = await rolesNow(user);
        const has = before || rolesOf(member);
        if (!role || (before && before.includes(role.id) === on)) return { has };
        try {
            await guild().members[on ? 'addRole' : 'removeRole']({ user: user.id, role: role.id, reason: REASON });
            return { has: on ? [...has, role.id] : has.filter((id) => id !== role.id) };
        } catch (e) {
            const after = await rolesNow(user);                                  // only the answer can have got lost
            if (after && after.includes(role.id) === on) return { has: after };
            // Without a name: this gets into #debug-logs, and who wants which ping is nobody's business.
            if (isNo(e)) console.error(`❌ Pings: Discord does not let the bot ${on ? 'give' : 'take'} the role ${role.name}: ${e.message}. Its own role has to be above it, with "Manage Roles".`);
            else console.warn(`⚠️  Pings: ${role.name} could not be changed: ${e.message}`);
            return { has: after || has, failed: { [kind.id]: isNo(e) ? P.REFUSED : P.UNSURE } };
        }
    }

    /** For every `interactionCreate`. Ignores what is not ours. Never throws. */
    async function interaction(i) {
        try {
            if (i.isButton() && i.customId === P.OPEN) return void await open(i);
            const asked = i.isButton() ? P.wish(i.customId) : null;
            if (!asked) return;
            // Discord wants an answer within 3 seconds. The switch counts without it too. Not waited for before the turn: that would mix up two quick presses.
            const seen = i.deferUpdate().catch((e) => console.warn(`⚠️  Pings: could not answer a press: ${e.message}`));
            await inTurn(i.user.id, async () => {
                const { has, failed } = await turn(i, asked);
                await seen;
                await i.editReply(panelFor(has, failed));
            });
        } catch (e) {
            console.warn(`⚠️  Pings: could not show the switches: ${e.message}`);
        }
    }

    // ── For the log ─────────────────────────────────────────────────────────

    /** At a start: whether the roles are there. */
    function check() {
        const names = (which) => P.KINDS.filter(which).map((k) => k.role).join(', ');
        const missing = names((k) => !named(k)), strong = names((k) => named(k) && !roleFor(k));
        if (strong) console.error(`❌ Pings: ${strong} can do something in the server or in a channel, so the bot gives it to nobody. Take all rights away from it, also in the channels.`);
        console.log(missing ? `ℹ️  Pings: these roles do not exist, and there are no pings for them: ${missing}. scripts/create-ping-roles.js makes them.` : '✅ Pings: all roles are there');
    }

    const commands = [{ data: { name: P.COMMAND, description: 'Pick what you want a ping for: votes, quiz, giveaways and more' }, run: open }];
    return { bell, mention, open, interaction, check, commands };
}

module.exports = { createPingRoles };
