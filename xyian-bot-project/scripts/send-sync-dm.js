#!/usr/bin/env node
/**
 * Send the "your contributions have been synced" DM to a specific user (retroactive).
 * Use when someone was credited in a past sync but never got the DM. Counts what
 * seeds/suggestions.json credits them with; CONTRIBUTORS says who they are.
 *
 * Usage: node scripts/send-sync-dm.js <username>
 *
 * It says "sent" only when Discord took the message. Discord refuses it when the member takes no private messages.
 */

const path = require('path');
const envDir = path.join(__dirname, '..');
require('dotenv').config({ quiet: true, path: path.join(envDir, '.env') });
require('dotenv').config({ quiet: true, path: path.join(envDir, '.env.local'), override: true });
const { loadArchive } = require('../lib/ledger-archive');

const TIER_THRESHOLDS = [
    { name: 'Arch Scholar', threshold: 5 },
    { name: 'Arch Sage', threshold: 15 },
];

const API = 'https://discord.com/api/v10';

/** What Discord answers. Throws when it did not say yes: `sure` is true after a clear no, and then nothing happened. */
async function askDiscord({ token, fetch }, apiPath, body) {
    const res = await fetch(API + apiPath, { method: 'POST', headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const answer = await res.json().catch(() => ({}));
    if (res.ok) return answer;
    throw Object.assign(new Error(`Discord answered ${res.status} (${answer.code || 'no code'}: ${answer.message || 'no reason'})`), { sure: res.status >= 400 && res.status < 500 });
}

/** Returns the exit code: 0 only when the message is there. */
async function main([username], { env = process.env, archive = loadArchive, fetch = global.fetch, log = console.log } = {}) {
    if (!env.DISCORD_TOKEN) { log('❌ DISCORD_TOKEN not set. Set it in xyian-bot-project/.env or .env.local'); return 1; }
    if (!username) { log('Usage: node scripts/send-sync-dm.js <username>'); return 1; }
    const discord = { token: env.DISCORD_TOKEN, fetch };
    const { records, people, problem } = archive();
    if (problem) { log(`❌ ${problem}`); return 1; }
    const [key, person] = [...people].find(([, p]) => p.by === username.toLowerCase()) || [];
    const approved = records.filter(s => key && s.status === 'approved' && s.contributor === key);
    if (!approved.length) { log(key ? `❌ ${key} has no approved contribution in seeds/suggestions.json` : `❌ CONTRIBUTORS has nobody called "${username}"`); return 1; }

    const userId = person.id;
    const totalApproved = approved.length;
    const nextTier = TIER_THRESHOLDS.find(t => t.threshold > totalApproved);
    const progressLine = nextTier
        ? `You now have **${totalApproved}** approved contribution${totalApproved === 1 ? '' : 's'}. ${nextTier.threshold - totalApproved} more until **${nextTier.name}**!`
        : `You now have **${totalApproved}** approved contributions. You've reached the highest tier!`;

    const factLines = approved.map(s => `> ${(s.text || '').substring(0, 400)}${(s.text || '').length > 400 ? '…' : ''}`).join('\n\n');
    const factsSection = `**Fact(s) added to the knowledge base:**\n\n${factLines}\n\n`;

    const dmBody = `✅ **Your contributions have been synced!**\n\n` +
        `${totalApproved} of your facts have been reviewed and added to the bot's permanent knowledge base.\n\n` +
        factsSection +
        `${progressLine}\n\n` +
        `*Thank you for making the bot smarter for everyone!*`;
    const dmContent = dmBody.length > 2000 ? dmBody.substring(0, 1990) + '\n\n…_(message truncated)_' : dmBody;

    let sending = false;
    try {
        const chat = await askDiscord(discord, '/users/@me/channels', { recipient_id: userId });
        sending = true;
        await askDiscord(discord, `/channels/${chat.id}/messages`, { content: dmContent, allowed_mentions: { parse: [] } });
        log(`📬 DM sent to ${username} (${totalApproved} fact(s)).`);
        return 0;
    } catch (e) {
        log(`❌ No DM to ${username}: ${e.message}. ${!sending || e.sure ? 'Nothing was sent.' : 'It may have arrived all the same: ask before you send it again.'}`);
        return 1;
    }
}

module.exports = { main };
if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
