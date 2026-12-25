#!/usr/bin/env node
'use strict';

// Create the roles that members pick for themselves with /notifications, from the list in lib/ping-roles.js.
//
//   node xyian-bot-project/scripts/create-ping-roles.js --dry     # changes nothing
//   node xyian-bot-project/scripts/create-ping-roles.js
//   node xyian-bot-project/scripts/create-ping-roles.js --with game     # that one too, after the first game night poll
//
// They can do nothing, have no color, are not shown separately, and members cannot ping them: only the bot
// does. Discord puts a new role at the bottom of the list, right above @everyone, and that is where they
// belong, so nothing is moved. A role that is there already stays as it is. When it is not as it should be,
// the script says so and ends with an error, because the bot gives no role to anybody that can do something.
//
// The bot finds them by name, so it needs no restart. As long as one is missing, there are no pings for it, and members do not see its
// switch. So the one in WAITS is only made when somebody asks for it: the switch "Game night" would tell everybody about the owner's
// surprise (lib/game-night.js). After the first poll, take it out of there.

const path = require('path');
const { PermissionFlagsBits: P } = require('discord.js');
const { KINDS } = require('../lib/ping-roles');
const { ordered, BASE_ROLE } = require('../lib/role-placement');
const home = require('../lib/home-server');

/** Not made by itself, see above. */
const WAITS = ['game'];
const API = 'https://discord.com/api/v10';
const wait = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));

/** What is not as it should be with one of them, in plain words. */
function wrongWith(role, roles, channels) {
    const open = channels.filter((c) => (c.permission_overwrites || []).some((o) => o.id === role.id && BigInt(o.allow) !== 0n)).map((c) => `#${c.name}`);
    const order = ordered(roles).map((r) => r.id), base = roles.find((r) => r.name === BASE_ROLE);
    return [
        BigInt(role.permissions) !== 0n && 'it has rights. The bot gives it to nobody until they are taken away',
        open.length && `it has rights in ${open.join(', ')}. The bot gives it to nobody until they are taken away`,
        role.managed && 'it belongs to an app, so nobody can be given it',
        role.mentionable && 'every member can ping it',
        role.hoist && 'it is shown separately in the list of members',
        role.color && 'it has a color',
        base && order.indexOf(role.id) < order.indexOf(base.id) && `it is above ${BASE_ROLE}`,
    ].filter(Boolean);
}

async function create(argv, { token, guildId = home.id, fetch = globalThis.fetch, log = console.log }) {
    const asked = argv.filter((a, i) => argv[i - 1] === '--with'), without = WAITS.filter((id) => !asked.includes(id));
    const strange = argv.find((a, i) => a !== '--dry' && a !== '--with' && argv[i - 1] !== '--with') || asked.find((id) => !WAITS.includes(id)) || (argv.at(-1) === '--with' && '--with');
    if (strange) throw new Error(`"${strange}" is not understood. There is --dry, and --with ${WAITS.join(' or ')}`);
    if (!token) throw new Error('DISCORD_TOKEN is not set (.env or environment)');
    const dry = argv.includes('--dry');

    async function api(method, route, body) {
        const res = await fetch(API + route, {
            method,
            headers: { Authorization: `Bot ${token}`, 'X-Audit-Log-Reason': 'Pings that members pick themselves', ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body && JSON.stringify(body),
        });
        const answer = await res.json().catch(() => null);
        if (res.status === 429) { await wait(Number(answer && answer.retry_after) || 1); return api(method, route, body); }
        if (!res.ok) throw new Error(`Discord answered ${res.status} to ${method} ${route}: ${JSON.stringify(answer).slice(0, 400)}`);
        return answer;
    }
    const rolesOf = () => api('GET', `/guilds/${guildId}/roles`);

    let roles = await rolesOf();
    for (const { id, role: name, about } of KINDS) {
        if (roles.some((r) => r.name === name)) { log(`✓ ${name} is there`); continue; }
        if (without.includes(id)) { log(`– ${name} is left out. It is made with --with ${id}`); continue; }
        log(`${dry ? '[dry] would make' : 'making'} ${name}: ${about}`);
        if (!dry) await api('POST', `/guilds/${guildId}/roles`, { name, permissions: '0', color: 0, hoist: false, mentionable: false });
    }
    if (!dry) roles = await rolesOf();                                          // what Discord has now, not what was asked for

    const channels = await api('GET', `/guilds/${guildId}/channels`);
    const problems = KINDS.flatMap(({ id, role: name }) => {
        const same = roles.filter((r) => r.name === name);
        if (!same.length) return dry || without.includes(id) ? [] : [`${name} does not exist`];
        return [...(same.length > 1 ? [`there are ${same.length} roles called ${name}`] : []), ...same.flatMap((r) => wrongWith(r, roles, channels).map((what) => `${name}: ${what}`))];
    });
    const me = await api('GET', '/users/@me'), mine = (await api('GET', `/guilds/${guildId}/members/${me.id}`)).roles;
    const rights = roles.filter((r) => mine.includes(r.id) || r.id === guildId).reduce((all, r) => all | BigInt(r.permissions), 0n);
    const can = (right) => Boolean(rights & (right | P.Administrator));
    if (!can(P.ManageRoles)) problems.push('the bot has no "Manage Roles", so it cannot give them to anybody');
    if (!can(P.MentionEveryone)) problems.push('the bot has no "Mention @everyone, @here and All Roles", so its posts do not ping them');
    const left = without.filter((id) => !roles.some((r) => r.name === KINDS.find((k) => k.id === id).role));
    if (problems.length) throw new Error(`Not as it should be:\n${problems.map((p) => `  • ${p}`).join('\n')}`);
    log(dry ? 'Nothing was changed. Without --dry it is done.' : `✅ All roles are there${left.length ? `, without ${left.join(', ')}` : ''}, and the bot can give and ping them`);
}

if (require.main === module) {
    require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
    create(process.argv.slice(2), { token: process.env.DISCORD_TOKEN }).catch((e) => { console.error(`❌ ${e.message}`); process.exit(1); });
}

module.exports = { create };
