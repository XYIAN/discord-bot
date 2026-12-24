#!/usr/bin/env node
'use strict';

// Template for ONE change to the live server: rights of a role, rights in a channel, order of roles,
// the bot's profile text.
// How and when: SKILL.md beside this file. Copy it to .claude/local/ in the main checkout, edit the
// part marked below, then:
//   node <copy>.js                          dry: what would change, and for how many people
//   node <copy>.js --apply                  saves the way back, changes it, reads it back
//   node <copy>.js --back <saved file>      the way back, dry too until you add --apply
// It never prints a name or an id of a member. The saved file is not for the repo.

// ── EDIT THIS PART ──────────────────────────────────────────────────────────
const WHY = 'Members may not ping everyone';         // goes into the server's audit log
const COUNT = { right: 'MentionEveryone' };          // people to count before and after; add channel: 'name' for one channel
function plan({ give, take, channelRight, move, profile }) {
    take('@everyone', 'MentionEveryone');            // already so: running this unchanged does nothing
    // give('ProjectXY Official', 'MentionEveryone');
    // channelRight('community-votes', '@everyone', 'deny', 'SendMessages');     'allow', 'deny' or 'inherit'
    // move('Arch Legend', 20);                      bigger is higher; the roles it passes get new numbers too
    // profile('Text for "About Me" on XY Elder');   the same in every server
}
// ────────────────────────────────────────────────────────────────────────────

const fs = require('fs'), path = require('path');
const MAIN = require('child_process').execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: __dirname, encoding: 'utf8' }).split('\n')[0].slice('worktree '.length);
require(MAIN + '/node_modules/dotenv').config({ quiet: true, path: MAIN + '/xyian-bot-project/.env' });
const { PermissionsBitField } = require(MAIN + '/node_modules/discord.js');
const { ordered } = require(MAIN + '/xyian-bot-project/lib/role-placement');
const G = process.env.GUILD_ID, APPLY = process.argv.includes('--apply');
const backAt = process.argv.findIndex((a) => a.startsWith('--back')), BACK = backAt > 0 && process.argv[backAt + 1];
// Without this, --back with no file would be a normal run and make the change again.
if (backAt > 0 && !(BACK && fs.existsSync(BACK))) { console.error('FAILED: --back needs the path of a saved file right after it. Nothing was changed.'); process.exit(1); }

const bit = (right) => { const b = PermissionsBitField.Flags[right]; if (!b) throw new Error(`no such right: ${right}`); return b; };
const words = (bits) => new PermissionsBitField(BigInt(bits)).toArray().join(', ') || 'nothing';
async function api(method, p, body, tries = 5) {
    const r = await fetch('https://discord.com/api/v10' + p, { method, body: body && JSON.stringify(body), headers: { Authorization: 'Bot ' + process.env.DISCORD_TOKEN, 'Content-Type': 'application/json', 'X-Audit-Log-Reason': encodeURIComponent(WHY) } });
    if (r.status === 429 && tries > 1) {
        const wait = Math.ceil(Number((await r.json().catch(() => ({}))).retry_after || r.headers.get('retry-after')) || 5) + 1;
        if (wait > 120) throw new Error(`Discord answered 429, too many requests, and wants a pause of ${wait} seconds`);
        console.log(`too many requests, waiting ${wait} seconds`);
        await new Promise((done) => setTimeout(done, wait * 1000));
        return api(method, p, body, tries - 1);
    }
    if (method === 'DELETE' && r.status === 404) return null;          // already gone, which is what we want
    if (!r.ok) throw new Error(`Discord answered ${r.status}: ${await r.text()}`);
    return r.status === 204 ? null : r.json();
}
/** Sends one request after the other. If one fails, says which ones are through and which are not. */
async function send(list) {
    for (const [i, c] of list.entries()) {
        try { await api(c.method, c.path, c.body); console.log('done:', c.text); }
        catch (e) { throw new Error(`${e.message}\nNOT done: ${list.slice(i).map((x) => x.text).join(' | ')}`); }
    }
}
const read = async () => ({ roles: await api('GET', `/guilds/${G}/roles`), channels: await api('GET', `/guilds/${G}/channels`), profile: (await api('GET', '/applications/@me')).description });
/** By name, or by id where two channels share a name. */
const byName = (list, name) => { const found = list.filter((x) => x.name === name || x.id === name); if (found.length !== 1) throw new Error(`${found.length} found with the name "${name}", there must be one${found.length ? '. Use its id instead (ENV-AND-CHANNELS.md)' : ''}`); return found[0]; };
const entryOf = (channel, id) => channel.permission_overwrites.find((o) => o.id === id);

/** Has this person the right, in the server or in one channel? Same order as Discord: everyone, roles, the person. */
function can(member, right, { roles, channels }, owner) {
    let p = roles.filter((r) => r.id === G || member.roles.includes(r.id)).reduce((a, r) => a | BigInt(r.permissions), 0n);
    if (member.user.id === owner || p & bit('Administrator')) return true;
    if (COUNT.channel) for (const who of [(o) => o.id === G, (o) => o.type === 0 && o.id !== G && member.roles.includes(o.id), (o) => o.type === 1 && o.id === member.user.id]) {
        const all = (k) => byName(channels, COUNT.channel).permission_overwrites.filter(who).reduce((a, o) => a | BigInt(o[k]), 0n);
        p = (p & ~all('deny')) | all('allow');
    }
    return (p & bit(right)) === bit(right) && (!COUNT.channel || !!(p & bit('ViewChannel')));
}

(async () => {
    if (BACK) {
        const { undo } = JSON.parse(fs.readFileSync(BACK, 'utf8'));
        for (const c of undo) console.log('back:', c.text);
        if (!APPLY) return console.log('Dry run, nothing changed.');
        await send(undo);
        return console.log('Now run it without --back: it must show the change as still to do.');
    }
    const now = await read(), next = structuredClone(now);
    const me = await api('GET', '/users/@me'), mine = (await api('GET', `/guilds/${G}/members/${me.id}`)).roles;
    const top = ordered(now.roles).find((r) => mine.includes(r.id));
    const role = (name) => { const r = byName(next.roles, name); if (r.tags?.bot_id === me.id) throw new Error(`${r.name} is the bot's own role. Changing it could lock the bot out, and --back needs its rights too`); return r; };
    plan({
        give: (name, ...rights) => { const r = role(name); r.permissions = String(rights.reduce((p, x) => p | bit(x), BigInt(r.permissions))); },
        take: (name, ...rights) => { const r = role(name); r.permissions = String(rights.reduce((p, x) => p & ~bit(x), BigInt(r.permissions))); },
        move: (name, position) => { role(name).position = position; },
        profile: (text) => { next.profile = text; },
        channelRight: (channel, name, how, ...rights) => {
            const c = byName(next.channels, channel), id = role(name).id;
            if (!['allow', 'deny', 'inherit'].includes(how)) throw new Error(`"${how}" is not allow, deny or inherit`);
            if (!entryOf(c, id)) c.permission_overwrites.push({ id, type: 0, allow: '0', deny: '0' });
            const o = entryOf(c, id), bits = rights.reduce((p, x) => p | bit(x), 0n);
            for (const k of ['allow', 'deny']) o[k] = String((BigInt(o[k]) & ~bits) | (k === how ? bits : 0n));
        },
    });

    // What to send, and next to each one what puts it back.
    const list = [], byHand = [];
    const add = (text, back, method, p, body, undoBody) => list.push({ text, method, path: p, body, undo: { text: back, method: undoBody ? method : 'DELETE', path: p, body: undoBody } });
    for (const r of next.roles) {
        const old = now.roles.find((x) => x.id === r.id);
        if (old.permissions === r.permissions) continue;
        const gets = BigInt(r.permissions) & ~BigInt(old.permissions), loses = BigInt(old.permissions) & ~BigInt(r.permissions);
        if (gets & bit('Administrator')) throw new Error('nobody gets Administrator from a script');
        const text = `role ${r.name}: gets ${words(gets)}, loses ${words(loses)}`;
        if (r.position >= top.position) byHand.push({ id: r.id, text });
        else add(text, `role ${r.name}: gets ${words(loses)}, loses ${words(gets)}`, 'PATCH', `/guilds/${G}/roles/${r.id}`, { permissions: r.permissions }, { permissions: old.permissions });
    }
    for (const c of next.channels) for (const o of c.permission_overwrites) {
        const old = entryOf(now.channels.find((x) => x.id === c.id), o.id);
        if (old ? old.allow === o.allow && old.deny === o.deny : o.allow === '0' && o.deny === '0') continue;
        const say = (x) => (x ? `allow ${words(x.allow)}, deny ${words(x.deny)}` : 'no entry'), who = `#${c.name}, ${next.roles.find((r) => r.id === o.id).name}`;
        add(`${who}: ${say(old)} -> ${say(o)}`, `${who}: ${say(o)} -> ${say(old)}`, 'PUT', `/channels/${c.id}/permissions/${o.id}`, { type: 0, allow: o.allow, deny: o.deny }, old && { type: 0, allow: old.allow, deny: old.deny });
    }
    if (next.profile !== now.profile) add(`profile text: "${now.profile}" -> "${next.profile}"`, 'the old profile text', 'PATCH', '/applications/@me', { description: next.profile }, { description: now.profile });
    const moved = next.roles.filter((r) => r.position !== now.roles.find((x) => x.id === r.id).position);
    const order = (s) => ordered(s.roles).map((r) => r.id).join();
    if (moved.length) {
        const old = moved.map((r) => now.roles.find((x) => x.id === r.id)), at = (l) => l.map((r) => ({ id: r.id, position: r.position }));
        if ([...moved, ...old].some((r) => r.position >= top.position)) throw new Error(`the bot can only move roles below its own highest one, ${top.name}`);
        add(`order of ${moved.map((r) => r.name).join(', ')}`, 'the old order', 'PATCH', `/guilds/${G}/roles`, at(moved), at(old));
        for (const [when, s] of [['now  ', now], ['after', next]]) console.log(`order ${when}: ${ordered(s.roles).map((r) => `${r.position} ${r.name}`).join(' > ')}`);
    }

    const guild = await api('GET', `/guilds/${G}`), members = (await api('GET', `/guilds/${G}/members?limit=1000`)).filter((m) => !m.user.bot);
    const count = (s) => members.filter((m) => can(m, COUNT.right, s, guild.owner_id)).length;
    // A member's highest role decides who can moderate them, so a new order must not turn anybody's rank around.
    const mods = members.filter((m) => m.roles.some((id) => BigInt(now.roles.find((r) => r.id === id).permissions) & (bit('KickMembers') | bit('BanMembers') | bit('ModerateMembers') | bit('Administrator'))));
    const above = (s) => { const o = ordered(s.roles).map((r) => r.id), h = (m) => Math.min(o.length, ...m.roles.map((id) => o.indexOf(id))); return mods.map((a) => members.map((b) => Number(h(a) < h(b))).join('')).join(); };
    if (above(now) !== above(next)) throw new Error('with this order a moderator would gain or lose authority over somebody');

    for (const c of list) console.log('change:', c.text);
    for (const h of byHand) console.log(`BY HAND, Discord does not let the bot touch its own highest role (${top.name}) or anything above it: ${h.text}`);
    console.log(`people with ${COUNT.right}${COUNT.channel ? ' in #' + COUNT.channel : ''}: ${count(now)} -> ${count(next)} of ${members.length}`);
    if (!list.length && !byHand.length) return console.log('Nothing to change.');
    if (!APPLY) return console.log('Dry run, nothing changed.');
    if (!list.length) return console.log('Nothing the bot can do. See BY HAND above.');

    const saved = path.join(MAIN, '.claude/local', `server-before-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.mkdirSync(path.dirname(saved), { recursive: true });
    fs.writeFileSync(saved, JSON.stringify({ why: WHY, undo: list.map((c) => c.undo).reverse(), before: now }, null, 1), { flag: 'wx' });
    console.log('the way back is saved in', saved);
    await send(list);

    const after = await read();
    const right = next.roles.every((r) => byHand.some((h) => h.id === r.id) || after.roles.find((x) => x.id === r.id)?.permissions === r.permissions) && order(after) === order(next) && after.profile === next.profile
        && next.channels.every((c) => c.permission_overwrites.every((o) => { const x = entryOf(after.channels.find((y) => y.id === c.id), o.id); return x ? x.allow === o.allow && x.deny === o.deny : o.allow === '0' && o.deny === '0'; }));
    console.log(right ? 'Read back: everything is as planned.' : 'Read back: NOT as planned. Run it again without --apply to see what is left.');
    console.log(`people with ${COUNT.right} now: ${count(after)}${byHand.length ? '. Still to do by hand: ' + byHand.map((h) => h.text).join(' | ') : ''}`);
    if (!right) process.exitCode = 1;
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
