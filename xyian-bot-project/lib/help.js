'use strict';

/**
 * Every text of `!help`: a short overview for members, and one section for each group of people, picked from a menu.
 *
 * Until v3.61.1 it was one embed with everything in it, and Discord's limits were reached: 4,096 characters in a
 * description, 1,024 in a field, 6,000 together. Now each section is an answer of its own, with room for more.
 *
 * A NEW COMMAND IS ONE LINE in the section of those who may use it, here or in HELP_EXTRA of bot.js.
 * test/help.test.js compares these lines with the list of commands in bot.js: it fails for a command that is in no
 * section, and for a line about one that does not exist.
 *
 * A command for members that is not in GENERAL_OK of bot.js gets no answer in #general, so its line says "(not in #general)".
 *
 * Everybody may read the sections for contributors and officials. "Owner" only opens for the owner: that is the one
 * place for the owner's secret line, see lib/game-night.js.
 */
const { CHANNELS } = require('./welcome');

const COMPONENTS_V2 = 1 << 15;
const TYPE = { row: 1, button: 2, select: 3, text: 10, container: 17 };
const COLOR = 0x9b59b6;
/** Discord allows 4,096 in the description of an embed, and 6,000 in all embeds of a message together. */
const PER_EMBED = 3900;

const channel = (key) => `<#${CHANNELS[key].id}>`;

/** The / commands, for the overview and for the section "Members". */
const TAPS = {
    menu: 'All of this on buttons',
    rank: 'Your rank and points',
    badges: 'Your badges',
    leaderboard: 'The top 10',
    events: 'Events in the game',
    vote: 'The picture vote',
    records: 'The server records',
};
const taps = (mention, more = []) => [...Object.entries(TAPS), ...more].map(([name, about]) => `${mention(name)} ${about}`);

/**
 * The sections, as { [key]: { emoji, label, about, blocks } }. A block is { title?, lines }.
 *
 * @param {object} o
 * @param {(name: string) => string} o.mention     a / command that can be tapped
 * @param {string[]} o.visionRoles                 who may ask about a screenshot
 * @param {boolean} [o.webPages]                   picture votes get a web page
 * @param {string} [o.secret]                      the owner's secret line. It is in no other section
 * @param {Object<string, string[]>} [o.extra]     more lines for a section, by its key. `taps`: more / commands, as [name, what it does]
 */
function sections({ mention, visionRoles, webPages = false, secret, extra = {} }) {
    const more = (key) => (extra[key]?.length ? [{ lines: extra[key] }] : []);
    return {
        members: {
            emoji: '🏘️', label: 'Members', about: 'Ranks, badges, votes and records',
            blocks: [
                { title: 'Tap one, and only you see the answer', lines: taps(mention, extra.taps) },
                {
                    title: 'Type one, and everybody sees the answer', lines: [
                        '`!help`: What I can do',
                        '`!menu`: The buttons, for everybody in the channel',
                        '`!ping`: Am I awake?',
                        '`!rank` or `!level`: Your rank, points, badges and perks',
                        '`!badges` or `!achievements`: Your badges, and the next ones',
                        '`!leaderboard` or `!lb`: The top 10 (`!lb cross` for #cross-server)',
                        '`!record <type> <result>`: Send in a server record, with your screenshot (`!record` lists the types)',
                        '`!records`: Who holds each record (`!records <type>` for older ones)',
                        '`!motm`: Member of the Month, and how it works',
                        '`!picvote`: The picture vote, or the last result (`!picvote history` for older ones)',
                        '`!herovote`: Best PvP and PvE hero, the open vote or the last result',
                        '`!quiz`: The open quiz, or the last result',
                        '`!contributors`: Who had the most suggestions approved (not in #general)',
                        '`!contributions`: The first 15 of them, with the role each one has (not in #general)',
                    ],
                },
                {
                    title: 'With the right badge', lines: [
                        '`!cheer @user`: Celebrate somebody',
                        '`!spotlight @user`: Show their badges to everybody',
                        '`!invite-ai @user`: Give somebody access to the AI, once a day',
                    ],
                },
                ...more('members'),
            ],
        },
        ai: {
            emoji: '🧠', label: 'Arch AI', about: 'Ask about the game, or correct an answer',
            blocks: [
                {
                    lines: [
                        `Ask about Archero 2 in ${channel('archAi')}. You don't need a command.`,
                        `No access? Type 🤖 in ${channel('communityAi')}. Members with a Guild Verified role have it already.`,
                        `📸 Only ${visionRoles.map((r) => `**${r}**`).join(', ')} can ask about a screenshot. Everybody else: please ask with words.`,
                        '`!suggest <text>`: Suggest a correction, or something new (not in #general)',
                        '💾 Did somebody explain something well? Hold their message (on a computer: right click), tap **Apps**, then **Save for Arch AI**.',
                    ],
                },
                ...more('ai'),
            ],
        },
        contributors: {
            emoji: '🎓', label: 'Contributors', about: 'For Arch Scholar and Arch Sage',
            blocks: [
                {
                    title: 'Arch Scholar (5 approved suggestions)', lines: [
                        '`!addfact <text>`: Add a fact to what the AI knows',
                        '`!opinion <text>`: Share an opinion or a theory',
                        '`!faq`: What the AI knows about',
                        '`!listfacts`: The facts that members added',
                        '`!listopinions`: The opinions that members shared',
                    ],
                },
                {
                    title: 'Arch Sage (15 approved suggestions)', lines: [
                        '`!removefact <number>`: Remove a fact that a member added',
                        '`!removeopinion <number>`: Remove an opinion',
                    ],
                },
                ...more('contributors'),
            ],
        },
        officials: {
            emoji: '🛡️', label: 'Officials', about: 'For Moderator and up',
            blocks: [
                {
                    title: 'Moderator, XYIAN OFFICIAL, ProjectXY Official, Admin', lines: [
                        '`!suggestions`: The suggestions that wait (📸 = from a screenshot)',
                        '`!edit <#> <text>`: Fix the text before you approve it',
                        '`!approve <#> [category] [key] [| override]`: Approve a suggestion',
                        '`!reject <#> [reason]`: Turn it down',
                        '`!questions`: What Arch AI could not answer (`!questions remove <#>` deletes one)',
                        '`!records pending`, `!approve R<#>`, `!reject R<#> [reason]`: Check server records',
                        '`!waiting`: Who waits to be verified (`!waiting @user` adds somebody)',
                        '`!verify @user xy|pxy`, `!newxy @user`, `!newpxy @user`: Give the Guild Verified role (xy: XYIAN, pxy: ProjectXY)',
                        '`!grant @user`: Give access to the AI',
                        '`!role @user add|remove <role>`: Add or remove a role',
                        '`!timeout @user <30m|2h|7d> [reason]`: Mute somebody for a while',
                        '`!untimeout @user [reason]`: Let them write again',
                        '`!picvote hide @user`: Take a typed idea off picture votes, open and past',
                        '`!reconcile [dry]`: Give contributors the roles they have earned',
                        '`!syncreport`: The weekly report and its backups, now',
                        '`!usage [days]`: What the AI has cost (7 days if you type no number)',
                        '-# Every member you verify or give access to counts for the Leadership badges.',
                    ],
                },
                {
                    title: 'XYIAN OFFICIAL, ProjectXY Official, Admin', lines: [
                        '`!kick @user [reason]`: Remove a member (they can come back)',
                        '`!ban @user [reason]`: Ban a member',
                        '`!unban <user id> [reason]`: Lift a ban',
                        '`!removerecord R<#> [reason]`: Take back a wrong server record',
                        '`!menu post` / `remove`: Buttons for members that stay in this channel',
                        '`!picvote new` + pictures: Set up a picture vote (it can show who voted)',
                        `\`!picvote start <question> | <choice> | …\` + pictures: Post one right away (also \`preview\`, \`test\`, \`close\`, \`cancel\`)${webPages ? '. Its pictures can be on a public web page' : ''}`,
                        '`!picvote edit`: New words or more days for the open vote',
                        ...(webPages ? ['`!picvote page`: Make its web page again (`page remove` takes it down)'] : []),
                        '`!picvote collect <question>`: Let members send in the pictures',
                        '`!herovote preview` / `test` / `start` / `cancel`: See it, try it (both only in #debug-logs), post it now, or remove the open vote',
                        '`!herovote hide <member id>`: Take a typed hero off the post',
                        '`!quiz test` / `start` / `close real`: Run the quiz',
                        '`!giveaway`: Run a giveaway (type just this to see how)',
                        '`!lanes`: The next lane reminder (`!lanes preview` shows the post)',
                        '`!recruit`: Post the guild recruitment now',
                        '`!reset`: Post the daily reset now',
                        '`!post-guild-requirements`: Post what the guilds ask for',
                        '`!setupreaction`: Post a message with the 🤖 for AI access',
                    ],
                },
                ...more('officials'),
            ],
        },
        owner: {
            emoji: '👑', label: 'Owner', about: 'Only opens for the owner',
            blocks: [
                {
                    lines: [
                        '`!ai status` / `!ai on` / `!ai off`: The AI in #arch-ai',
                        '`!post-changelog [x.y.z]`: Post the notes of a version to #changelog (without a number: the newest)',
                        '`!achievements rebuild [dry]`: Count every badge and rank again, from all channels',
                        '`!achievements recalibrate [dry]`: After a rank got harder: take it from members below it',
                        '`!yearawards`: Count the awards of 2026 and show the post (`!yearawards post` posts it)',
                        '`!motm preview`: This month so far, sent to #debug-logs',
                        '`!herovote on` / `off`: The hero vote every three months',
                        '`!lanes on` / `off`: The lane reminder on Thursdays',
                        '`!quiz on` / `off`: The weekly quiz',
                        '`!events`: The game\'s events in the server\'s event list (also `preview`, `on`, `off`)',
                        '`!forget @user`: What is saved about somebody (`!forget @user real` deletes it)',
                    ],
                },
                ...more('owner'),
                ...(secret ? [{ lines: [secret] }] : []),
            ],
        },
    };
}

/** A line about a command is an item of a list: on a phone it goes over two or three lines, and so everybody sees where the next one starts. */
const item = (line) => (/^[`<]/.test(line) ? `- ${line}` : line);
const blockText = ({ title, lines }) => [...(title ? [`**${title}**`] : []), ...lines.map(item)].join('\n');

/** One section as embeds. More than one only when it is too long for one: a line is never cut. */
function embeds({ emoji, label, blocks }) {
    const parts = [''];
    for (const block of blocks) for (const [i, line] of blockText(block).split('\n').entries()) {
        const gap = !parts.at(-1) ? '' : i ? '\n' : '\n\n';
        if (parts.at(-1).length + gap.length + line.length > PER_EMBED) parts.push(line);
        else parts[parts.length - 1] += gap + line;
    }
    return parts.map((description, i) => ({ ...(i ? {} : { title: `${emoji} ${label}` }), description, color: COLOR }));
}

/** The menu with the sections. `open`: the one that is being read. */
const select = (all, open) => ({
    type: TYPE.row,
    components: [{
        type: TYPE.select, custom_id: 'mn:help', placeholder: 'All commands: pick a section',
        options: Object.entries(all).map(([value, { emoji, label, about }]) => ({ value, label, description: about, emoji: { name: emoji }, ...(value === open ? { default: true } : {}) })),
    }],
});

const text = {
    ownerOnly: () => '👑 This section only opens for the owner.',
};

/** What somebody reads after they picked a section. */
const section = (all, key, { isOwner }) => (key === 'owner' && !isOwner
    ? { content: text.ownerOnly(), embeds: [], components: [select(all, key)] }
    : { content: '', embeds: embeds(all[key]), components: [select(all, key)] });

/** The answer to `!help`. Everybody in the channel sees it. `more`: the / commands of `extra.taps`. */
function overview({ all, mention, legalUrl, more }) {
    const words = (content) => ({ type: TYPE.text, content });
    return {
        flags: COMPONENTS_V2,
        allowedMentions: { parse: [] },
        components: [{
            type: TYPE.container, accent_color: COLOR, components: [
                words(`## 👋 What I can do\nTap a command and send it. Only you see the answer.\n${taps(mention, more).map(item).join('\n')}`),
                words(`🧠 **A question about the game?** Ask in ${channel('archAi')}.\nNo access? Type 🤖 in ${channel('communityAi')}`),
                { type: TYPE.row, components: [{ type: TYPE.button, style: 1, custom_id: 'mn:menu', label: 'Open the menu', emoji: { name: '👆' } }] },
                select(all),
                words(`-# 🔒 [What the bot saves about you](${legalUrl}/xy-elder-privacy.md) · [Terms](${legalUrl}/xy-elder-terms.md)`),
            ],
        }],
    };
}

module.exports = { sections, section, embeds, select, overview, text };
