'use strict';

/**
 * Posting to a channel with the BOT TOKEN.
 *
 * Until v3.39.0 the daily reset, the recruitment ad and every #debug-logs line
 * went through three per-channel webhook URLs held in the environment. A
 * webhook URL is a second secret per channel: it can leak (several sat in this
 * repo's history), it can be deleted from Discord without the bot
 * knowing, and when it is gone the send fails while the bot itself is perfectly
 * healthy. On 2026-12-15 the #general webhook was deleted and the daily reset
 * did not post.
 *
 * The bot is already in every one of those channels, so it posts as itself.
 * One credential (DISCORD_TOKEN), channel ids instead of URLs, and a boot check
 * that reads the bot's real permissions instead of pinging a URL.
 *
 * Pure and dependency-injected so it can be tested without a Discord client:
 * see test/channel-post.test.js.
 */

/** What a scheduled post needs: see the channel, speak in it, show an embed. */
const POST_PERMISSIONS = ['ViewChannel', 'SendMessages', 'EmbedLinks'];

/**
 * Which of `required` are missing.
 *
 * @param {(name: string) => boolean} has  e.g. (p) => permissions.has(p)
 * @param {string[]} required
 */
function missingPermissions(has, required = POST_PERMISSIONS) {
    return required.filter((p) => !has(p));
}

/**
 * A channel.send() payload from whatever a caller handed over.
 *
 * A bare string becomes { content }. `wait` was a webhook-only option; it is
 * dropped so a caller written for the old path cannot send it to the REST API.
 */
function toPayload(content) {
    if (typeof content === 'string') return { content };
    if (!content || typeof content !== 'object') return {};
    const { wait: _wait, ...payload } = content;
    return payload;
}

/**
 * The channel to post in, or an Error that says what is wrong.
 *
 * Never returns a maybe: a missing id, a channel the bot cannot see and a
 * non-text channel each throw with their own reason, so the log line a failed
 * post leaves behind names the cause instead of "returned null".
 *
 * @param {object} args
 * @param {(id: string) => Promise<object|null>} args.fetchChannel
 * @param {string|null|undefined} args.channelId
 */
async function resolveChannel({ fetchChannel, channelId }) {
    if (!channelId) throw new Error('no channel id (not configured, or not resolved by name)');
    const channel = await fetchChannel(channelId);
    if (!channel) throw new Error(`channel ${channelId} not found, or the bot cannot see it`);
    if (typeof channel.send !== 'function') throw new Error(`channel ${channelId} is not a channel the bot can post in`);
    return channel;
}

/**
 * Check every channel the bot posts to on its own schedule.
 *
 * @param {object} args
 * @param {Record<string, string|null|undefined>} args.targets  name → channel id
 * @param {(id: string) => Promise<object|null>} args.fetchChannel
 * @param {(channel: object) => {has: (p: string) => boolean}|null} args.permissionsFor
 * @param {Record<string, string[]>} [args.extra]  extra permissions per target name
 * @returns {Promise<Array<{name: string, ok: boolean, reason?: string}>>}
 */
async function checkTargets({ targets, fetchChannel, permissionsFor, extra = {} }) {
    const results = [];
    for (const [name, channelId] of Object.entries(targets)) {
        if (!channelId) {
            results.push({ name, ok: false, reason: 'no channel id (not configured, or not resolved by name)' });
            continue;
        }
        let channel = null;
        try {
            channel = await fetchChannel(channelId);
        } catch (e) {
            results.push({ name, ok: false, reason: `channel ${channelId} could not be fetched: ${e.message}` });
            continue;
        }
        if (!channel) {
            results.push({ name, ok: false, reason: `channel ${channelId} not found, or the bot cannot see it` });
            continue;
        }
        const perms = permissionsFor(channel);
        if (!perms) {
            results.push({ name, ok: false, reason: `could not read the bot's permissions in ${channelId}` });
            continue;
        }
        const missing = missingPermissions((p) => perms.has(p), [...POST_PERMISSIONS, ...(extra[name] || [])]);
        results.push(missing.length
            ? { name, ok: false, reason: `missing permission(s): ${missing.join(', ')}` }
            : { name, ok: true });
    }
    return results;
}

module.exports = { POST_PERMISSIONS, missingPermissions, toPayload, resolveChannel, checkTargets };
