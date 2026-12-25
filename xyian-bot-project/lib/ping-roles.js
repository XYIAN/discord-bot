'use strict';

// ── Pings that members pick themselves: rules and texts ─────────────────────
// One role for each kind of news. `/notifications` shows a switch for each of them, and a
// post about that news pings the role. Whoever wants none hears nothing.
//
// Pure: no Discord, no clock, no disk. lib/ping-roles-desk.js does the asking and giving.
//
// NOTHING IS SAVED ABOUT A MEMBER. Who wants what is in the roles, and Discord has those.
// Keep it that way, or it needs a place in lib/forget-member.js.
//
// The roles are found by their NAME, like all others here, and scripts/create-ping-roles.js
// makes them. As long as one does not exist, its switch is left out, and the posts look as
// they did before there were pings.

/** The order on the screen. `about` says when the ping comes, never that something is there right now: it has to be true on every day. */
const KINDS = [
    { id: 'vote', role: 'Vote Pings', emoji: '🖼️', name: 'Votes', about: 'When a new vote opens, or a last call goes out.' },
    { id: 'quiz', role: 'Quiz Pings', emoji: '🧠', name: 'Quiz', about: 'When a new quiz opens.' },
    { id: 'giveaway', role: 'Giveaway Pings', emoji: '🎁', name: 'Giveaways', about: 'When a giveaway for everyone opens.' },
    { id: 'game', role: 'Game Night Pings', emoji: '🎮', name: 'Game night', about: 'When we look for an evening to play together.' },
    { id: 'war', role: 'Guild War Pings', emoji: '⚔️', name: 'Guild war', about: 'Before lanes lock. For members of our guilds.' },
];
const kindOf = (id) => KINDS.find((k) => k.id === id) || null;

const COMMAND = 'notifications';
const COMPONENTS_V2 = 1 << 15;
const TYPE = { row: 1, button: 2, section: 9, text: 10 };
const STYLE = { green: 3, grey: 2 };
const NO_PINGS = { parse: [] };

// ── What a post says ────────────────────────────────────────────────────────

const small = (words) => `-# 🔔 ${words}`;

/**
 * What a post gets because of the pings, or null for nothing at all.
 *   role   the tag of the role, or null when nobody has it: then there is nobody to ping, and a tag would only look odd
 *   hint   how to get these pings. Null while the command cannot be tapped: before Discord has said its id, or when it refused it
 *   line   both in one small line, for a post that has room for one line
 *   allowedMentions   for the FIRST send. An edit never gets them
 * @param {string|null} roleId   of a role that somebody has
 * @param {string} command       from mention() in lib/app-commands.js
 */
function bell(roleId, command) {
    const role = roleId ? `<@&${roleId}>` : null, tappable = /^<\/.+:\d+>$/.test(command) ? command : null;
    const hint = tappable && `Want a ping next time? ${tappable}`;
    if (!role && !hint) return null;
    return { role, hint, line: small(!role ? hint : !tappable ? role : `${role} · Want it? ${tappable}`), allowedMentions: { ...NO_PINGS, ...(role ? { roles: [roleId] } : {}) } };
}

// ── /notifications ──────────────────────────────────────────────────────────

const words = (content) => ({ type: TYPE.text, content });
const whole = (...components) => ({ flags: COMPONENTS_V2, components, allowedMentions: NO_PINGS });

const NOT_READY = '## 🔔 Your pings\nThere is nothing to switch on yet. Please try again another day. Thank you!';
const REFUSED = '⚠️ Discord did not let me change this. Please tell an official.';
const UNSURE = '⚠️ That did not work. Please try again in a minute.';

/**
 * The switches. One button beside each line, and not a menu: on a phone a menu opens a list, and there it takes a press for each choice and one
 * more to close it. A button says what it does, and the line beside it how it is now. The button names what it leads to (`on` or `off`),
 * so pressing it twice does the same thing twice, and never back again.
 * @param {string[]} there   the ids of the kinds whose role exists
 * @param {string[]} on      the ids of the kinds this member has
 * @param {Record<string, string>} [failed]   REFUSED or UNSURE for a kind that could not be changed
 */
function panel(there, on, failed = {}) {
    const kinds = KINDS.filter((k) => there.includes(k.id));
    if (!kinds.length) return whole(words(NOT_READY));
    return whole(
        words('## 🔔 Your pings\nSwitch on what you want a ping for.'),
        ...kinds.map((k) => {
            const isOn = on.includes(k.id);
            return {
                type: TYPE.section,
                components: [words(`${k.emoji} **${k.name}** · ${isOn ? '✅ on' : 'off'}\n-# ${failed[k.id] || k.about}`)],
                accessory: { type: TYPE.button, style: isOn ? STYLE.grey : STYLE.green, label: isOn ? 'Turn off' : 'Turn on', custom_id: `pr:${k.id}:${isOn ? 'off' : 'on'}` },
            };
        }),
        words('-# Only you see this message. Each ping is a role, and others can see your roles.'),
    );
}

/** What a press on one of these buttons asks for: { kind, on }, or null when it is none. */
function wish(customId) {
    const [, id, to] = /^pr:([a-z]+):(on|off)$/.exec(String(customId)) || [];
    return kindOf(id) ? { kind: kindOf(id), on: to === 'on' } : null;
}

module.exports = { KINDS, COMMAND, REFUSED, UNSURE, kindOf, bell, small, panel, wish };
