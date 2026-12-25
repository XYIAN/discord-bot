'use strict';

/**
 * Discord's own commands: what shows up when somebody types "/", and under "Apps" when they
 * hold a message or a member. The `!` commands stay as they are, in bot.js.
 *
 * In the 60 days before this, members typed two `!` commands in all, and pressed the buttons of
 * one vote 22 times. So what is for members belongs here or on a button. `!` is for officials.
 *
 * A command is `{ data, run }`: `data` as Discord wants it (type 1 is "/", 2 a member, 3 a
 * message), and `run(interaction)`, which answers within 3 seconds or defers. The answer is for
 * the one who asked, unless the command is there to show something to everybody: use whisper().
 *
 * They belong to our server, not to the app as a whole, so they are there at once after a start.
 */
const { ApplicationCommandType, MessageFlags } = require('discord.js');

const CHAT = ApplicationCommandType.ChatInput;
const FAILED = '❌ That did not work. Please try again in a minute.';

const keyOf = ({ type = CHAT, name }) => `${type}:${name}`;

/** What of a command can differ, always in the same form: Discord sends back more fields than it was given, and leaves out others. */
function shape(command) {
    const option = (o) => ({
        type: o.type, name: o.name, description: o.description || '', required: Boolean(o.required),
        choices: (o.choices || []).map(({ name, value }) => ({ name, value })),
        options: (o.options || []).map(option),
        min: o.min_value ?? o.minValue ?? null, max: o.max_value ?? o.maxValue ?? null,
        minLength: o.min_length ?? o.minLength ?? null, maxLength: o.max_length ?? o.maxLength ?? null,
        channels: [...(o.channel_types || o.channelTypes || [])].sort(), autocomplete: Boolean(o.autocomplete),
    });
    const rights = command.default_member_permissions ?? command.defaultMemberPermissions ?? null;
    return JSON.stringify({
        type: command.type || CHAT, name: command.name, description: command.description || '',
        options: (command.options || []).map(option),
        rights: rights === null ? null : String(rights.bitfield ?? rights),
    });
}

/** Whether Discord has exactly these commands already. The order does not matter. */
const same = (wanted, there) => wanted.length === there.length
    && JSON.stringify(wanted.map(shape).sort()) === JSON.stringify(there.map(shape).sort());

/** An answer only the one who asked can see. */
const whisper = (payload) => {
    const p = typeof payload === 'string' ? { content: payload } : payload;
    return { allowedMentions: { parse: [] }, ...p, flags: (p.flags || 0) | MessageFlags.Ephemeral };
};

/** Discord did not answer properly: once more after so many minutes. */
const AGAIN = [1, 2, 4, 8, 15, 30, 60, 60, 60];

function createAppCommands({ commands, later = (fn, ms) => setTimeout(fn, ms).unref() }) {
    const byKey = new Map();
    const ids = new Map();                                 // what Discord calls them, for mention()
    const learn = (there) => { for (const c of there) if (c.id) ids.set(keyOf(c), c.id); };
    for (const command of commands) {
        if (byKey.has(keyOf(command.data))) throw new Error(`Two commands are called ${command.data.name}`);
        byKey.set(keyOf(command.data), command);
    }

    /** Is this event one of ours? Buttons, menus and text boxes are not: they have an id, and go to their desk. */
    const handles = (interaction) => Boolean(interaction.isCommand?.() || interaction.isAutocomplete?.());

    async function run(interaction) {
        const command = byKey.get(keyOf({ type: interaction.commandType, name: interaction.commandName }));
        if (interaction.isAutocomplete?.()) return command?.autocomplete?.(interaction)?.catch?.(() => null);
        try {
            if (!command) return await interaction.reply(whisper('This command is gone. Type `/menu` to see what there is.'));
            return await command.run(interaction);
        } catch (e) {
            console.error(`❌ /${interaction.commandName}: ${e.message}`);
            // Whoever asked must hear something. When even that fails, the line above is all there is.
            return (interaction.deferred || interaction.replied ? interaction.followUp(whisper(FAILED)) : interaction.reply(whisper(FAILED))).catch(() => null);
        }
    }

    /**
     * Tell Discord which commands there are. Only when something is different: a server may get 200 new ones a day, and
     * we start often. Returns whether they are right now. Never throws, because without them the rest of the bot works.
     * A no from Discord (4xx) stays a no. After anything else it is asked again by itself: #changelog may have told everybody about them already.
     */
    async function register(guild, tries = 0) {
        const wanted = commands.map((c) => c.data);
        try {
            const there = [...(await guild.commands.fetch()).values()];
            learn(there);
            const late = () => { if (tries > 2) console.error('⚠️ The / commands: Discord has them now, so all is well again'); return true; };
            if (same(wanted, there)) return late();
            learn([...((await guild.commands.set(wanted))?.values() || [])]);
            console.log(`⌨️ Told Discord about ${wanted.length} command(s): ${wanted.map((c) => (c.type && c.type !== CHAT ? c.name : `/${c.name}`)).join(', ') || 'none'}`);
            return late();
        } catch (e) {
            const again = e.status >= 400 && e.status < 500 ? undefined : AGAIN[tries];
            if (again) later(() => register(guild, tries + 1), again * 60 * 1000);
            const line = `Discord did not take the / commands: ${e.message}`;
            if (!again) console.error(`❌ ${line}. The bot does not try again before its next start`);
            else if (tries === 2) console.error(`⚠️ ${line}. The bot goes on trying by itself`);
            else console.warn(`⚠️ ${line}. The next try is in ${again} minute(s)`);
            return false;
        }
    }

    /** A "/" command in a text. Whoever taps it has it in their message box. Until Discord has told us its id, only the word. */
    const mention = (name) => (ids.has(keyOf({ name })) ? `</${name}:${ids.get(keyOf({ name }))}>` : `\`/${name}\``);

    return { handles, run, register, mention, commands };
}

module.exports = { createAppCommands, whisper, same, FAILED };
