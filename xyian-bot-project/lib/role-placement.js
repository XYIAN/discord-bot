'use strict';

// ── Where a new achievement role goes in the server's role list ─────────────
// Pure: takes the role list Discord returns, says what to create and move.
// scripts/create-achievement-roles.js does the talking.
//
// HOW DISCORD ORDERS ROLES. By position, and roles that share a position by id,
// the older one on top. Creating a role puts it at position 1 and moves nothing
// else: on 2026-12-22 this server had 13 roles tied at 1. The first version of
// the script assumed every other role moved up by one, so its dry run was clean
// and the real run would have created six roles and placed none.
//
// So nothing is renumbered here. A new role gets the SAME position as the role
// it belongs under and, being newer, sorts right below it. Only the new roles
// are sent, so no staff role can move by accident. That day's rank order fix
// worked the same way: a few roles sent, ties included, and Discord did the rest.

const LOWEST_RANK = 'Arch Tactician';
const HIGHEST_RANK = 'Arch Legend';
/** Everyone has it and it has a color, so a role below it never shows its own. */
const BASE_ROLE = 'ArchAddict';

/** Highest first. */
const ordered = (roles) => [...roles].sort((a, b) => b.position - a.position || (BigInt(a.id) < BigInt(b.id) ? -1 : 1));

const named = (roles, name) => roles.find((r) => r.name === name);

/** The roles a placement is measured against. Throws, before anything is created, when one is missing or out of reach. */
function anchorsFor(roles, bot) {
    const need = (role, what) => { if (!role) throw new Error(`${what} not found, so there is no place to put the new roles`); return role; };
    const channel = need(named(roles, LOWEST_RANK), `role "${LOWEST_RANK}"`);
    need(named(roles, HIGHEST_RANK), `role "${HIGHEST_RANK}"`);
    need(named(roles, BASE_ROLE), `role "${BASE_ROLE}"`);
    // The bot's own integration role, not its highest: the bot also holds XYIAN OFFICIAL, and
    // "just under that" would put an award above Admin.
    const top = need(roles.find((r) => r.tags && r.tags.bot_id === bot.id), "the bot's own role");
    const highest = need(ordered(roles).find((r) => bot.roles.includes(r.id)), "the bot's highest role");
    for (const a of [channel, top]) if (a.position >= highest.position) throw new Error(`"${a.name}" is not below the bot's highest role, so Discord would refuse to place anything next to it`);
    return { channel, top };
}

/** What is wrong with where `names` sit. Empty means every one of them is where its color shows. */
function misplaced(roles, wanted, names, bot) {
    const order = ordered(roles).map((r) => r.name);
    const at = (name) => order.indexOf(name);
    const { top } = anchorsFor(roles, bot);
    const out = [];
    for (const w of wanted.filter((x) => x.place && names.includes(x.name))) {
        if (at(w.name) < 0) out.push(`${w.name} does not exist`);
        else if (at(w.name) > at(BASE_ROLE)) out.push(`${w.name} is below ${BASE_ROLE}, so its color never shows`);
        else if (w.place === 'channel' && at(w.name) < at(LOWEST_RANK)) out.push(`${w.name} is above ${LOWEST_RANK}`);
        else if (w.place === 'top' && !(at(w.name) > at(top.name) && at(w.name) < at(HIGHEST_RANK))) out.push(`${w.name} is not between ${top.name} and ${HIGHEST_RANK}`);
    }
    return out;
}

/**
 * @param {object[]} roles   as GET /guilds/:id/roles returns them
 * @param {object[]} wanted  ACHIEVEMENT_ROLES
 * @param {{id: string, roles: string[]}} bot
 * @returns {{create: object[], move: {name: string, position: number}[], after: object[]}} `after` is the list as it should end up
 */
function planRoles(roles, wanted, bot) {
    const create = wanted.filter((w) => !named(roles, w.name));
    // Judged by where a role SITS, not by whether this run created it. A run that died halfway
    // leaves its roles at the bottom, and the next one has to pick them up.
    const order = ordered(roles).map((r) => r.name);
    const unplaced = wanted.filter((w) => w.place && (create.includes(w) || order.indexOf(w.name) > order.indexOf(BASE_ROLE)));
    if (!unplaced.length) return { create, move: [], after: ordered(roles) };
    const anchors = anchorsFor(roles, bot);
    let id = roles.reduce((max, r) => (BigInt(r.id) > max ? BigInt(r.id) : max), 0n);
    const after = roles.concat(create.map((w) => ({ id: String(++id), name: w.name, position: 1, permissions: '0' })))
        .map((r) => { const w = unplaced.find((x) => x.name === r.name); return w ? { ...r, position: anchors[w.place].position } : r; });
    const wrong = misplaced(after, wanted, unplaced.map((w) => w.name), bot);
    if (wrong.length) throw new Error(`cannot place the new roles: ${wrong.join('; ')}`);
    return { create, move: unplaced.map((w) => ({ name: w.name, position: anchors[w.place].position })), after: ordered(after) };
}

module.exports = { planRoles, misplaced, ordered, BASE_ROLE, LOWEST_RANK, HIGHEST_RANK };
