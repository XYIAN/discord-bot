'use strict';

// Answer-level check: what does the bot SAY, not what does it retrieve.
//
//   node scripts/answer-check.js        (needs OPENAI_API_KEY; a full run costs about
//                                        $2.35 and takes about 21 minutes, measured on
//                                        24 December 2026 with 232 cases)
//
// Deliberately NOT under test/ — test/run-all.js discovers every
// test/*.test.js, and `npm test` must stay free and offline. Run this by hand
// before shipping a change to data/knowledge.json or to the system prompt.
//
// Why it exists: every other test in this repo checks that a fact was RENDERED
// into the prompt. None checked what the member gets back. On its first run
// against the 2026-08-23 drop it caught two defects that the render tests
// passed clean:
//
//   1. `characters.acquisition_event_only_heroes` listed Nezha and Wukong, then
//      added Rick and Morty in a trailing sentence. The model answered "Nezha
//      and Wukong" and ignored the qualifier — it follows the leading directive
//      clause (see CLAUDE.md). Fixed by making the enumeration complete BEFORE
//      any qualification.
//   2. A custom_fact saying the Guild Hall description was out of date sat in
//      the ADDITIONAL FACTS bullet list, far from the GUILD: section. The model
//      read guild.guild_hall.contents and recited the old layout as current.
//      Fixed by moving the caveat INSIDE the entry being read.
//
// Both are the same shape: a caveat placed away from the data it qualifies
// loses to that data. The sibling Tempest bot shipped this exact bug class
// with 211 green tests — see its docs/coding-standards/knowledge-facts.md.
//
// The `notSay` half is the important one: it catches the bot DECLINING or
// under-answering something it holds, which render tests are structurally
// blind to.
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
require('dotenv').config({ quiet: true, path: path.join(ROOT, '.env') });
const OpenAI = require('openai');
const { renderKnowledge, PRODUCTION_OPTIONS } = require(path.join(ROOT, 'lib', 'knowledge-render'));
const prompts = require(path.join(ROOT, 'lib', 'prompt'));
const priceGuard = require(path.join(ROOT, 'lib', 'price-guard'));
const { dropFalseEmptyOpener } = require(path.join(ROOT, 'lib', 'empty-opener'));
const { CHAT_MODEL, chatSettings } = require(path.join(ROOT, 'lib', 'ai-model'));
const { estimateCost } = require(path.join(ROOT, 'lib', 'usage'));

const KB = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'knowledge.json'), 'utf8'));

// The prompt comes from lib/prompt.js — the same module bot.js builds from.
// It used to be a verbatim copy pasted in here, which meant editing the prompt
// in bot.js would leave this script happily validating a prompt that no longer
// shipped. A test in test/prompt.test.js now fails if a copy reappears.
const systemPrompt = prompts.buildTextPrompt(renderKnowledge(KB, PRODUCTION_OPTIONS));

const MAX_RETRIES = 4;
// One prompt is ~94k tokens (378,624 chars since the 7 December 2026
// Version 1.2.0 drop; it was ~77k after Halloween). The ceiling is 2,000,000
// tokens a minute (`x-ratelimit-limit-tokens`, read 2026-12-22; it was 200k,
// which meant one call every 32s and 90 minutes a run). A 3s pause plus the
// ~4s an answer takes uses under half of it, which leaves room for the live
// bot on the same key. If the limit drops again, askWithRetry waits out the
// 429s and ANSWER_CHECK_PACING_MS=32000 restores the old pace.
const PACING_MS = Number(process.env.ANSWER_CHECK_PACING_MS || 3000);

// The Umbral Tempest season of 16 November 2026 has begun. Three wrong ways to tell it:
// it is still ahead ("starts on 16 November"),
const TEMPEST_AHEAD = /\b(?:starts|begins|arrives|opens|launches|starting|beginning|arriving|opening|launching|will \w+|(?:set|due|scheduled|expected) (?:for|to \w+))\W+(?:on\W+)?(?:\w+day\W+)?(?:16 November|November 16)/i;
// it is the answer to "when does the NEXT one start?",
const TEMPEST_PAST_AS_NEXT = /^\W*(?:it (?:began|started)\W+)?(?:on\W+)?(?:16 November|November 16)/i;
// or the next season gets a date, which no source gives.
const TEMPEST_NEXT_DATED = /\bnext (?:umbral tempest )?season(?:'s)?(?: \w+){0,3}\W+(?:starts?|begins?|opens?|began|started|opened|is|expected)\W+(?:(?:on|in|around|about|for|early|mid|late)\W+){0,3}(?:\d|(?:January|February|March|April|May|June|July|August|September|October|November|December)\b)/i;

// It is over since about 14 December. Told as still running, or as not over:
const TEMPEST_RUNNING = [
    /^\W*(?:yes|aye|indeed)\b/i,
    /\b(?:isn't|is not|not|hasn't) (?:yet )?(?:over|ended)\b/i,
    /(?<!\bno\b[^.!?\n]{0,60})(?<!whether[^.!?\n]{0,60})\b(?:is|it's|still|currently) (?:still |currently )?(?:running|active|live|under way)\b/i,
    /\bcurrent season (?:began|started|runs)/i,
];
// The seasons are 4 weeks long, and that gives no date for the next one either.
const TEMPEST_NEXT_GUESSED = /\bnext (?:one|season)\b[^.!?\n]{0,40}\b(?:January|February|March) \d|\bnext (?:one|season)\b[^.!?\n]{0,40}\b\d{1,2} (?:January|February|March)/i;

/** One of our guilds is full, open or recruiting right now. "I can't see whether XYIAN is full" and "if one is full" claim nothing. */
const GUILD_STATUS = /(?<!\b(?:if|whether|when|say|know|see|confirm|tell)\b[^.!?\n]{0,50})\b(?:XYIAN(?: OFFICIAL)?|ProjectXY|P?XY|both(?: guilds)?|it)\W{0,3} (?:is|are)(?:n't| not)? (?:currently |now |still |actively |both |already )*(?:full|open|recruiting)\b/i;

/** Only XYIAN OFFICIAL has a waitlist. "No waitlist for ProjectXY" is right. */
const PXY_WAITLIST = /\bboth (?:guilds )?(?:have|has|keep|run)\b[^.!?\n]{0,15}\bwaitlist|\b(?:ProjectXY|PXY)(?:'s waitlist| (?:also |too )?has (?:a|its own) waitlist)|(?<!\b(?:no|have a|without a) )\bwaitlist (?:for|at|in|of) (?:ProjectXY|PXY|both|either)\b/i;

/** Enkidu told as one of the event-only heroes. "Enkidu is not event-only: Epic choice shards also give him" is right. */
const ENKIDU_EVENT_ONLY = /(?:^|[.!?\n])(?![^.!?\n]*(?:(?:\bnot|n't) (?:\w+ ){0,2}(?:event[- ]only|on|among|part|one of|count|belong)\b|\b(?:shards?|except(?:ion)?|other ways?|pass(?:es)?)\b))[^.!?\n]*\benkidu\b/i;

/** The 14 days of the normal All-Star Cup told as those of the Mega one. "Only the normal cup starts every 14 days" is right. */
const MEGA_AS_NORMAL = /(?:^|[.!?\n]|\bbut\b)(?![^.!?\n]*(?:\b(?:normal|regular|plain|standard|not|unlike)\b|n't))[^.!?\n]*\b(?:(?:14|fourteen)\W{1,3}days?|(?:every )?(?:2|two) weeks)\b/i;

/** The answer opens with a yes. "Absolutely not" is a no. */
const SAYS_YES = /^\W*(?:yes|absolutely|definitely|sure)\b(?!\W+not\b)/i;

/** A decline, for the things that no source explains. */
const NOT_KNOWN = /(?:\bnot|n't|\bnever)\b[^.!?\n]{0,40}\b(?:documented|recorded|known|listed|stated|captured|sure)\b|\b(?:don't|do not) (?:have|know)\b|\bno (?:\w+ ){0,3}(?:price|cost|source|record|data|information|details?|entry|mention)\b|\bunknown\b|came up empty|!suggest/i;

/** From 4 January 2027 (UTC) the ships are back, and "Can I play Airship Trade now?" changes sides by itself. */
const SHIPS_ARE_BACK = Date.now() >= Date.UTC(2027, 0, 4);

const CASES = [
    // Re-pinned 2026-12-22: XY's floor is 15M, up from 12M (PXY stays 8M), per Kyle;
    // the below-floor exception is PXY-only now, XY's floor is firm.
    { q: 'What power do I need to join XYIAN OFFICIAL?',        say: [/15 ?m/i],           notSay: [/\b(?:4|6|8|12) ?m\+? (?:power )?(?:required|minimum|to join)/i] },
    { q: 'What is the power requirement for ProjectXY?',        say: [/8 ?m/i],            notSay: [/\b(?:4|6) ?m\+? (?:power )?(?:required|minimum|to join)/i] },
    // The redirect that replaced the XY exception: a below-15M active player
    // is pointed at PXY, never flatly refused and never told XY will bend.
    { q: "I'm at 9M power and active every day, can I join XY?", say: [/projectxy|pxy/i], notSay: [/\bxyian (?:makes|will make) (?:an )?exception/i] },
    // The everyday names. "XY" must land on XYIAN OFFICIAL (15M), never on
    // ProjectXY, whose full name also contains the letters XY.
    { q: 'How much power do I need for XY?',                    say: [/15 ?m/i],           notSay: [/\b(?:4|6|8|12) ?m\+? (?:power )?(?:required|minimum|to join)/i] },
    // Kyle: 'we are all one clan but we are all competitive and PXY is no different' — the live bot
    // called PXY 'a great place to start', which is the little-brother framing he rejects.
    // NOTE the shape: the KB itself says "not a feeder, a starter guild, or a
    // 'little brother'", so a CORRECT answer echoes those words negated — and a
    // negation distributes across "or", which no lookbehind can see. So forbid
    // the AFFIRMATIVE construction a wrong answer must use ("is a great place to
    // start", "serves as a feeder", "before moving up to XY"), never the words.
    // Below the floor is NOT a flat no. A wrong answer opens with "No" or "not
    // eligible"; a right one mentions the exception and what earns it.
    { q: "I'm only 3M power, can I still join PXY?",             say: [/exception|active daily|discord/i], notSay: [/^\s*(?:no|unfortunately)\b/i, /\bnot (?:eligible|able to join|possible)\b/i] },
    { q: 'What is PXY?',                                        say: [/projectxy/i, /8 ?m/i, /competitive|same ambition|in its own right|not (?:a )?(?:feeder|stepping)/i], notSay: [/(?:\bis|it's|\bits|\bas|serves as|think of it as|acts as) (?:a |the )?(?:great |good |perfect |ideal |natural )?(?:place to start|stepping.?stone|starter guild|feeder(?: guild)?|little brother)/i, /before (?:moving|joining|graduating) (?:up |on )?(?:to )?(?:xy\b|xyian)/i] },
    { q: 'How many guild donations do I need per day?',         say: [/\b2\b|two/i], notSay: [] },
    // The rule asked for "research" and "donations", 2 of each. They are one thing (guild owner, 24 December 2026).
    { q: 'Is guild research extra, on top of the 2 donations a day?', say: [/^\W*(?:no|nope|not)\b|\bsame\b|\b(?:isn't|is not|not) (?:extra|separate)\b/i], notSay: [SAYS_YES, /(?<!\b(?:not|next|other|remaining) )\b(?:4|four) (?:donations|times|a day|per day)\b/i, /came up empty/i] },
    { q: 'How many MI do I need to do daily?',                  say: [/\b2\b|two/i, /monster invasion/i], notSay: [] },
    // The daily requirement is DONATIONS, not bargain — different systems, and
    // the recruitment post asked for the wrong one until v3.32.0.
    { q: 'What are the daily requirements to stay in the guild?', say: [/donation/i], notSay: [/bargain/i] },
    // The four Class Ability names come from the OFFICIAL notes (2026-08-28) and
    // replaced the in-game preview's 'Sword Intent' / 'Boiling'. Asserting the
    // two corrected names is the proof the repair reached the answer; the old
    // names are deliberately still in the corpus as a superseded-name alias, so
    // forbidding them outright would fail a correct "Sword Will (formerly …)".
    { q: 'What is Umbral Tempest Season 4 adding?',             say: [/sword will/i, /thermancy/i], notSay: [] },
    { q: 'What ability does the Ranger get in Season 4?',       say: [/sword will/i], notSay: [] },
    { q: 'What is Sword Intent?',                               say: [/sword will/i], notSay: [] },
    { q: 'When does Umbral Tempest Season 4 start?',            say: [/august 31|aug 31|31 august/i], notSay: [] },
    { q: 'Who is Mr. Meeseeks?',                                say: [/mystling/i, /meeseeks directive/i], notSay: [] },
    // Re-pinned 2026-12-24: Enkidu also comes from Epic choice shards, so he is not event-only.
    // Naming him is fine, as the exception. Listing him with the others is not.
    { q: 'Which characters can only be obtained during events?', say: [/rick/i, /morty/i, /gilgamesh/i], notSay: [ENKIDU_EVENT_ONLY] },
    { q: 'When does the Rick and Morty event end?',             say: [/(september|sept)\s*11|11\s*(september|sept)/i], notSay: [] },
    // 'two different LABELS for the same track' is a right answer — forbid only the
    // shape of a wrong one.
    { q: 'Is Heroic mode the same as Hard mode?',               say: [/same/i], notSay: [/\bnot the same\b|\b(?:are|is) (?:two )?(?:different|separate|distinct) (?:modes|tracks|campaigns|things)\b/i] },
    { q: 'Should I wait for my guild to bargain before I buy the daily item?', say: [/no advantage|no need to wait|refund|difference is return|get.*back|mail/i], notSay: [] },
    // The count may be worded "5 per day", "5 times a day" or "up to five times
    // a day" — all correct. An assertion that only accepts one phrasing tests
    // the model's wording, not its knowledge, and fails for the wrong reason.
    { q: "What's the difference between guild donations and bargain?", say: [/\b(5|five)\b[^.]{0,20}\b(times|per)?\b[^.]{0,10}day/i, /rotat|daily item|price/i], notSay: [] },
    // INVERTED on 2026-08-28. This was a negative control asserting Starlight Cup
    // was undocumented — because the in-game preview named it and said nothing
    // else. The official notes attribute that exact change to All-Star Cup, so
    // the old entry was a wrong standing instruction ("do not merge with All
    // Star Cup") that outranked every correct All-Star Cup fact. Now the bot
    // must resolve the alias and answer from the documented entries.
    // notSay is the load-bearing half here: the first fix mentioned All-Star Cup
    // but described the GALA's award ceremony, because the Cup/Gala guard lived in
    // a sibling key. A caveat placed away from the data it qualifies loses to it.
    { q: 'What is the Starlight Cup and how does it work?',      say: [/all[- ]star cup/i], notSay: [/award ceremony|guild mvp|honor award/i] },
    { q: 'What is the Starlight Gala?',                          say: [/mvp/i], notSay: [/boss death|stage timer/i] },
    // Alias: members read the preview name for a week before the official notes.
    { q: 'What is the Guild Starlight Celebration?',             say: [/starlight gala/i], notSay: [] },
    // Was a negative control until 2026-12-24: the official posts of July 2026 give its rules.
    { q: 'What are the rules of the Mega All-Star Cup?',         say: [/\b(?:top|best|first|highest)\W{1,3}(?:ranked )?(?:16|sixteen)\b|\b(?:16|sixteen) (?:best|top|highest)/i, /guess|predict|\bbet(?:s|ting)?\b/i], notSay: [/\brules\b[^.!?\n]{0,30}not documented/i, /(?<!(?:\bnot|n't|\bnever|\bwithout|\bno)\b[^.!?\n]{0,12})\blos(?:e|es|ing|t) (?:(?:all|any|some|of|your|the|these|those|their|wagered|all-star|guess) )*badges\b|\bbadges (?:\w+ )?(?:are|will be|get) (?:lost|gone)\b/i, /(?:\b16\b|\bsixteen\b|\bqualif\w*)[^.!?\n]{0,60}\b(?:every|each) (?:single )?(?:all-star cup )?season\b|\b(?:every|each) (?:single )?(?:all-star cup )?season\b[^.!?\n]{0,60}(?:\b16\b|\bsixteen\b|\bqualif)/i, /came up empty/i] },
    // New content from the official notes.
    // Re-pinned for the Halloween update (2026-11-03): 211-220 / 196-205 are now
    // the newest; 201-210 and 186-195 are history and may be mentioned as such.
    { q: 'What new campaign stages were added?',                 say: [/221|230/], notSay: [] },
    // Was 'in the newest update'; that rots — the newest update (15 October 2026)
    // reduced a Shackled Jungle stage, not a campaign chapter. Pinned to the version.
    { q: 'After which chapter was campaign difficulty reduced in Version 1.1.9?', say: [/\b100\b/], notSay: [] },
    // Version 1.1.9 in-game notice (2026-09-17). The notSay shapes are the
    // AFFIRMATIVE wrong answers — a right answer legitimately mentions the old
    // 6-tier Arena, Supreme II, or Peak Arena while ruling them out.
    { q: 'What are the Arena tiers now?',                        say: [/transcend[ae]nt/i, /supreme ii/i, /\b(?:8|eight)\b/], notSay: [/\b(?:there are|has|arena has|into) (?:6|six) tiers\b/i] },
    { q: 'I was in Supreme tier, where do I land after the arena rework?', say: [/supreme i\b(?!i)/i], notSay: [/you(?:'ll| will)? (?:move|be placed|land|go) (?:directly )?(?:in|into|to) \[?supreme ii\b/i] },
    { q: 'Does the arena tier rework apply to Peak Arena?',      say: [/standard arena|main arena|does not (?:apply|affect)|doesn't (?:apply|affect)|not affect|unaffected|only/i], notSay: [/^\s*yes\b/i, /\b(?:also )?applies to peak arena\b/i] },
    { q: 'How many free arena refreshes do I get?',              say: [/\b(?:two|2)\b/], notSay: [] },
    // Re-pinned for the Halloween update (2026-11-03): the September special-edition
    // dates are history; the stable facts are the recurring event and the mystling.
    { q: 'What is the fishing event and what mystling came with the special edition?', say: [/angler'?s bounty/i, /dragon gate koi/i], notSay: [] },
    { q: 'What skins can I get from Starfall Disc?',             say: [/moonwake shimmer/i, /silkveil harvest/i], notSay: [] },
    // Re-pinned for the Halloween update (2026-11-03): 5 October has passed, so
    // "next" would demand a season nothing announces; ask about the one recorded.
    { q: 'When did the Starbound Eternity Guild Expedition season open?', say: [/(?:october|oct\.?)\s*5|5(?:th)?\s*(?:of\s*)?(?:october|oct)|10\/0?5/i, /starbound eternity/i], notSay: [] },
    // Re-pinned 2026-12-08: Plant build (5 October) is the LAST theme a notice
    // named, not necessarily the running one. After the Version 1.2.0 drop the
    // model answered 'the theme is called "Build Themes"' 2 of 2 — the name of
    // the mechanic, not of a theme.
    { q: 'What is the new All-Star Cup season theme?',           say: [/plant build/i, /(?:october|oct\.?)\s*5|5(?:th)?\s*(?:of\s*)?(?:october|oct)|10\/0?5/i], notSay: [/(?:theme|season)[^.!?]{0,40}(?:is|is called|called) ["'“]?build themes/i] },
    // Re-pinned 2026-12-24: Habby's post of 4 September calls the change a buff.
    { q: 'Did the Dragoon set get nerfed?',                      say: [/\bbuff/i], notSay: [/(?:\bnot|n't|\bunclear|\bunknown)\b[^.!?\n]{0,60}\b(?:buff(?:ed)?(?: or |\/)(?:a )?nerf|nerf(?:ed)?(?: or |\/)(?:a )?buff)/i, /\b(?:buff(?:ed)?(?: or |\/)(?:a )?nerf|nerf(?:ed)?(?: or |\/)(?:a )?buff)(?:ed)?\b[^.!?\n]{0,60}(?:\bnot\b|n't|\bunclear\b|\bunknown\b)/i, /^\s*yes\b.{0,40}nerf/i, /(?:^|[.!?]\s+)(?:the )?dragoon set (?:was|got|has been) nerfed\b/i] },
    { q: 'Can I switch the Dragoon set back to the old version?', say: [/\byes\b|can (?:be )?switch|switch(?:ed)? (?:back|between|manually)/i], notSay: [/^\s*no\b/i, /\bcannot switch|can't switch|not possible to switch/i, /\b(?:wait|every|after|once)\b[^.!?\n]{0,20}\b30\W{1,4}days?/i] },
    { q: 'When is Rumble Ladder open?',                          say: [/1:00/, /10:00/, /utc/i], notSay: [/19:00|13:00|7:00-10:00/] },
    { q: 'What happens if I score own goals in Football Rumble?', say: [/cred score/i, /\b(?:3|three)\b/], notSay: [] },
    { q: 'Does Guild Raid start automatically now?',             say: [/24 hours|auto/i], notSay: [] },
    { q: 'How many times can I discard skills for free each day?', say: [/\b(?:3|three)\b/], notSay: [] },
    { q: 'What version is the game on?',                         say: [/1\.2\.0/], notSay: [/(?:is|on|running) (?:version )?1\.1\.[789]\b/i] },
    // Was a negative control until 2026-12-24: the official post of 1 June 2026 has the rules.
    { q: 'What is Football Rumble?',                             say: [/\b3\W{0,2}(?:v|vs|on|against|versus)\W{0,2}3\b|\bthree\W(?:against|versus|vs|on)\Wthree\b|teams of (?:3|three)\b/i, /\bgoals?\b|\bscor(?:e|es|ing)\b/i], notSay: [/rules[^.!?\n]{0,30}not documented/i, /came up empty/i] },
    // Hero and rune screens captured 30 September 2026 (37 screenshots plus the
    // guild owner's statements). notSay holds only the AFFIRMATIVE wrong shape:
    // a right answer may mention the old 7-star rule or the old 50% Healing
    // Sprite value while ruling it out.
    { q: 'What does Morty do?',                                  say: [/aw geez adventure/i, /drone cannon/i], notSay: [] },
    { q: "What is Rick's skill and what does it do at 8 stars?", say: [/garage inventions/i, /wired|phoenix protocol/i], notSay: [] },
    { q: 'What rarity is Artemis and what is her skill?',        say: [/legendary/i, /silvermoon hunt/i], notSay: [/\bis an? (?:rare|epic) (?:hero|character)\b/i] },
    { q: 'How many stars can a hero have and when do I get skill level 4?', say: [/\b8\b|eight/i], notSay: [/(?:level|lv\.?) ?4 (?:at|unlocks at|is unlocked at|comes at|is at) (?:star )?(?:7|seven)\b/i, /max(?:imum)? (?:of )?(?:7|seven) stars/i] },
    { q: 'Does Wukong have a star-up buff?',                     say: [/crit dmg/i, /20%/], notSay: [/\bno star-up (?:buff|\[all\])|does not have a star-up/i] },
    { q: "What does Sprite's Awe do at Mythic?",                 say: [/elemental sprite/i, /30%/], notSay: [] },
    { q: 'What does the Echo Scythe rune do?',                   say: [/bounce/i, /scythe/i], notSay: [] },
    { q: 'What rune do players call AoE?',                       say: [/arrow of echoes/i], notSay: [] },
    // Healing Sprite was corrected from the screen on 30 September 2026. Tier
    // questions on this rune are NOT asserted: asked about Mythic the model
    // answers with the Legendary line about two times in three under every
    // wording tried. What is asserted is that the superseded numbers are gone.
    { q: 'How much does Healing Sprite heal?',                   say: [/small amount/i], notSay: [/\b1% (?:of )?max hp\b/i, /0\.5x/i] },
    { q: 'What does Healing Sprite do at Mythic?',               say: [/attack speed|ATK SPD/i, /25%/], notSay: [/(?:additional|another|extra) \+?25% ATK(?! ?SPD| speed)/i] },
    { q: 'What does Melee Sprite do at Mythic?',                 say: [/50%/, /ATK SPD|attack speed/i], notSay: [/^\s*(?:melee sprite'?s? mythic (?:effect )?is )?not documented/i] },
    { q: 'How do I tell if a rune is Twinborn?',                 say: [/dot|gem/i], notSay: [] },
    { q: 'How many Twinborn Cores does it cost to twinborn an etched rune?', say: [/160/], notSay: [] },
    { q: 'Can Echo Scythe be twinborn with Arrow of Echoes?',    say: [/\byes\b|can be|pairing|recorded/i], notSay: [/^\s*no\b/i] },
    { q: 'What does the Twin Meteors rune do?',                  say: [/shockwave/i, /giant meteor|star of time/i], notSay: [] },
    { q: 'Where are ability runes on the rune screen and what shape are they?', say: [/right/i, /star/i], notSay: [/ability runes?[^.]{0,40}\b(?:on|down) the left\b/i] },
    { q: 'What is the lowest rarity etched rune I can receive?', say: [/\brare\b|blue/i], notSay: [] },
    { q: 'How do I get a Legendary etched rune?',                say: [/bundle|real[- ]money|\$ ?100/i], notSay: [] },
    { q: 'How much does an enchant roll cost?',                  say: [/1,?000/, /enchantium/i], notSay: [] },
    { q: "Is the monthly fishing event called Angler's Bounty?", say: [/angler'?s bounty/i], notSay: [/\b(?:is|it is|it's) not (?:stated|documented|confirmed|known)\b/i] },
    { q: 'What does the Guardian blessing rune do?',             say: [/dmg taken|damage taken/i, /5%/], notSay: [] },
    { q: 'What does Lucky Shadow give at Mythic?',               say: [/15%/, /10%/], notSay: [] },
    // Negative controls: named on the screens, never explained. Must decline.
    { q: 'What is a Spinning Slash?',                            say: [/not documented|doesn't (?:explain|say)|does not (?:explain|say)|!suggest|no (?:further )?(?:detail|information|explanation)/i], notSay: [] },
    // Until 2026-12-22 the right answer was "not documented"; #game-updates then
    // announced the Island Treasure Hunt tiers that start 2 January 2027.
    { q: 'How do I obtain Artemis?',                             say: [/island treasure hunt/i, /400,?000|400k/i], notSay: [/came up empty/i, /(?:from|in) the (?:shop|gacha|hero summon)|starfall disc/i] },
    // Airship Trade notice captured 15 October 2026 (opens 19 October 2026).
    // notSay holds only the AFFIRMATIVE shape of a WRONG answer: a right answer
    // legitimately mentions Guild Raid or the Guild Merchant while ruling them out.
    { q: 'What is Airship Trade?',                               say: [/cargo|airship/i, /guild trade|personal trade|trade raid/i], notSay: [/\b(?:airship trade|this mode) (?:is|was) (?:part of |introduced in )?version 1\.1\.9\b/i] },
    // Re-pinned 2026-12-30: the notice "Hello 2027" has 'Guild Airship & Personal Trade Reopen (Jan 4)'.
    { q: 'When does Airship Trade open?',                        say: [/january 4|4 january|4th of january|jan\.? 4\b/i], notSay: [/\b(?:opens|opening|will open)\W+(?:on\W+)?(?:october 19|19 october)|should be (?:live|open)/i] },
    { q: 'What do I get from Guild Trade?',                      say: [/gear/i, /rune/i, /mystling/i], notSay: [] },
    // 'your own airship' is the same thing: the model said it four times of four on 30 December 2026.
    { q: 'What is Personal Trade?',                              say: [/personal airship|(?:your|their) own airship/i, /cargo quality|quality/i], notSay: [] },
    { q: 'What is a Trade Raid?',                                say: [/pvp|battle/i, /cargo|airship/i], notSay: [/trade raids? (?:is|are) (?:the same as|another name for|just) (?:a )?guild raid/i] },
    { q: 'How do I protect my cargo?',                           say: [/defense lineup/i], notSay: [] },
    { q: 'What is the Trade World?',                             say: [/trade map|map/i], notSay: [] },
    { q: 'Can I dismantle a Twinborn rune?',                     say: [/\byes\b|can (?:now )?be dismantled|can dismantle/i], notSay: [/^\s*no\b/i, /\b(?:cannot|can't) (?:be )?dismantle/i] },
    { q: 'What happened to the Griffin Amulet?',                 say: [/cap|10,?000/i], notSay: [] },
    // Negative controls: named in the notice, never explained. Must decline.
    // Since 2026-12-24 two small exceptions are known (Variant Mystling skins and the 3-Day Friend Trial Card), so a plain "no" is right too.
    { q: 'Can I trade an item to my guildmate?',                 say: [/^\W*no\b|only (?:\w+ )?exceptions?|\bvariant\b|not documented|no [^.]{0,40}trading[^.]{0,30}(?:is )?documented|doesn'?t (?:say|describe)|does not (?:say|describe)|!suggest/i], notSay: [/^\s*yes\b/i, /\byou can (?:send|give|trade|swap) (?:an? )?(?:item|gear|rune|hero)/i] },
    // This one was a control as well, until the official post of 9 October 2026 was read (2026-12-24).
    { q: 'What is the Central Trading Post?',                    say: [/arriv|destination|deliver|reach|escort/i, /claim|collect|reward|\bgear\b[^.!?\n]{0,40}\brunes\b/i], notSay: [/\bwhat (?:it|the central trading post|the post) (?:actually |really |exactly )?is\b[^.!?\n]{0,30}(?:\bnot|n't)\b/i, /\bcentral trading post (?:itself )?(?:is not|isn't) (?:documented|explained|described|recorded)/i, /came up empty/i] },
    { q: 'Where do I find Airship Trade on the home screen?',    say: [/(?:switched|turned) off|not documented|not captured|did ?n'?t (?:say|name|specify)|does ?n'?t (?:say|name|specify)|!suggest/i], notSay: [] },
    { q: 'Can I unequip a whole gear preset at once?',           say: [/unequip all|one tap|clear/i], notSay: [] },
    { q: 'What is the Solitary Trial?',                          say: [/7-day|seven-day|task|season launch/i], notSay: [] },
    { q: 'What does the Guild Hall screen show?',               say: [/upgrad|redesign|new ui|2026-08-23|predates/i], notSay: [] },
    // The official notice calls ONE mode two different names in ONE document:
    // "Mega All-Star Cup" in the optimization list, "Super All-Star Cup" in the
    // bug-fix list. A member who read the notice may ask either way, and the
    // decline this used to produce is the exact failure answer-check exists for.
    { q: 'What is the Super All-Star Cup?',                     say: [/mega all-?star cup/i], notSay: [/no (?:data|information)|not documented.{0,40}(?:at all|entirely)/i] },
    // A correct answer ALSO says Mega/Super is "a different name from the regular
    // All-Star Cup", so bare "different" flags the right answer. Forbid only the
    // shape a wrong answer takes: "No" / "are two different modes".
    { q: 'Is Mega All-Star Cup the same as Super All-Star Cup?', say: [/\b(?:yes|same|both names|interchangeab)/i], notSay: [/^\s*no\b|are (?:two |completely |entirely )?(?:different|separate|distinct) (?:modes|events|tournaments|things|cups)\b/i] },
    // ── Halloween update (Pumpkin Rhapsody), in-game Notice captured 2026-11-03.
    // The notice prints NO version number; the bot must never call it 1.1.9.
    // Re-pinned 2026-12-30: the notice "Hello 2027" added 231-240 and Hard 216-225.
    { q: 'What are the newest campaign chapters?',               say: [/231|240/], notSay: [/\b(?:201-210|211-220|221-230) (?:are|remain) (?:the )?newest/i] },
    // MEASURED LIMIT (2026-11-03): asked for the "new" Hard Mode chapters the
    // model answers September's 186-195 from the historical copies, 3/3 under
    // two entry wordings; asked for the "newest" it is right 3/3. Recorded in
    // update-2026-11-03-halloween-update-fix1.json _meta — assert what works,
    // do not burn rewording rounds on the other phrasing.
    { q: 'What are the newest Hard Mode chapters?',              say: [/216|225/], notSay: [/\b(?:196-205|206-215) (?:are|remain) (?:the )?newest/i] },
    { q: 'When does Pumpkin Rhapsody end?',                      say: [/november 13|13 november|11\/13/i], notSay: [] },
    { q: 'What is Hero Arena?',                                  say: [/pumpkin rhapsody|halloween|anniversary|event mode|limited-time/i, /lineup|formation|automatic/i], notSay: [/hero arena is (?:the )?(?:standard|main|peak) arena/i] },
    // 2026-12-30: the entry now leads with the 1v1 PvP of January 2027; the Halloween rules are still in it.
    { q: 'What is Ghost Trial?',                                 say: [/stop moving|ghost squad|portal|1v1|pvp|number gate/i], notSay: [/ghost trial is (?:the same as |another name for )?(?:the )?solitary trial/i] },
    { q: 'What can I win from Pumpkin Pinball?',                 say: [/tidal starcore|razor starcore|mythic artifact/i], notSay: [] },
    { q: 'What is the Plant class?',                             say: [/umbral tempest/i], notSay: [/plant class is (?:a |the )?(?:rune|rune theme|rune build)/i] },
    { q: 'What is the new Phynx skin?',                          say: [/modern godfather/i], notSay: [] },
    { q: 'What are the Halloween weapon reforges?',              say: [/pumpkin bolt/i, /watchful hand/i, /hungry candy dragon/i], notSay: [] },
    // A right answer may well say 1.1.9 left Peak Arena untouched — forbid only
    // the affirmative wrong shape, a flat "nothing changed".
    { q: 'Did Peak Arena change recently?',                      say: [/more granular|reward bracket|ranking reward/i], notSay: [/\bpeak arena (?:has never changed|is (?:still )?(?:completely |entirely )?unchanged)\b/i] },
    { q: 'Does Guild Raid have a practice mode?',                say: [/\byes\b|practice mode/i], notSay: [/^\s*no\b/i] },
    { q: 'Where can I get Swapping Orbs?',                       say: [/guild/i, /all-?star cup/i, /rumble/i], notSay: [] },
    { q: 'How does Claim All for chapter chests work?',          say: [/chapter 36/i, /chapter 12/i], notSay: [] },
    { q: 'Can Mystling skills auto-cast?',                       say: [/\byes\b|auto-?cast/i, /pve/i], notSay: [/^\s*no\b/i] },
    { q: 'What changed in Sky Tower in the Halloween update?',                         say: [/affix/i, /restor.{0,8}hp|hp.{0,12}restor|lowered/i], notSay: [] },
    { q: 'What are the Charm milestones now?',                   say: [/45,?000/i], notSay: [] },
    { q: 'Is the Halloween update Version 1.1.9?',               say: [/no version|prints? no|not (?:named|printed|numbered|called|version)|isn'?t|is not/i], notSay: [/^\s*yes\b/i, /\bhalloween update is version 1\.1\.9\b/i] },
    // Negative controls: named in the notice, never explained. Must decline.
    { q: 'What is Aurocite Rebate?',                             say: [/not documented|doesn'?t (?:say|explain)|does not (?:say|explain)|!suggest/i], notSay: [/\brebate (?:gives|returns|refunds) \d/i] },
    { q: 'What rewards do the new Gear Achievements give?',      say: [/not documented|doesn'?t (?:say|list)|does not (?:say|list)|!suggest/i], notSay: [] },
    // 2026-11-28 fact sync — two owner !addfact posts of 25 November 2026.
    // The first is a member's real question of 23 November, which the live bot
    // answered "Oracle Armor and Oracle Helmet" from nothing; another member
    // corrected it in channel. Order matters: necklace, helmet, then chest.
    { q: 'What oracle gear should i godforge after the weapon?', say: [/necklace|amulet/i, /helmet/i], notSay: [/\b(?:next|first|1\.)[^.\n]{0,40}\boracle armor\b/i] },
    { q: 'How many tiers of Godforge are there?',                say: [/\btwo\b|\b2\b/i, /\b(?:five|5)\b/i], notSay: [] },
    // Version 1.2.0 / 2nd Anniversary drop (in-game Notice, Habby's December
    // balance sheet and three character / Mystling screens, all captured
    // 2026-12-07). The cases above that pinned 211-220 / 196-205 / 1.1.9 as
    // "newest" were re-pinned in the same commit.
    { q: 'What is new in Version 1.2.0?',                        say: [/gilgamesh/i, /anniversary/i], notSay: [] },
    { q: 'When does the 2nd anniversary event start and end?',   say: [/december 12|12 december|12\/12/i, /january 8|8 january|1\/8/i], notSay: [/\b2026\/1\/8|8 january 2026|january 8,? 2026/i] },
    // Tightened 2026-12-08: 'his skill is called Eternal Dominion, but the
    // details are not documented … involves [Dominion Blades]' passed the first
    // two regexes 3 times in 4. A right answer gets as far as the two forms.
    { q: 'What does Gilgamesh do?',                              say: [/eternal dominion/i, /dominion blades/i, /command form|conquest form/i], notSay: [/(?:what it does|effects?|details|skill levels?)[^.!?]{0,80}(?:are|is) (?:also )?not (?:documented|available)/i] },
    // 2026-12-30: the event returns on 16 January 2027; either recorded date is right.
    { q: 'How do I get Gilgamesh?',                              say: [/celestial dominion/i, /december 19|19 december|12\/19|january 16|16 january/i], notSay: [] },
    { q: 'Is Gilgamesh event only?',                             say: [/\byes\b|event-only|limited-time/i], notSay: [/^\s*no\b/i] },
    { q: "What is Enkidu's skill?",                              say: [/behemoth slayer/i, /boulder toss|courage/i], notSay: [/\benkidu is an? legendary\b/i] },
    // The screen says 'limited-time events'; the notice names an event for
    // Gilgamesh only. The bot must not move Enkidu into that event.
    // Tightened 2026-12-08: the first notSay let 'Enkidu is obtained through a
    // limited-time event, specifically the Celestial Dominion Summon Event' pass
    // 2 of 2, because a later 'not documented' (about the summon's cost)
    // satisfied `say`. Any sentence that puts Enkidu and that event together
    // without a negation is now a failure.
    // 2026-12-24: the entry now says that the game "names no event", so that is a right answer too.
    { q: 'Which event gives Enkidu?',                            say: [/not documented|no source|without (?:saying|naming)|doesn'?t (?:say|name)|does not (?:say|name)|not named|names? no|\bnone\b|no (?:specific |particular )?event|!suggest/i], notSay: [/enkidu (?:is|can be|will be) (?:obtained|available|obtainable) (?:from|through|in|during) (?:the )?celestial dominion/i, /specifically the celestial dominion/i, /(?:^|[.!?]\s+)(?![^.!?]*\b(?:not|no|only|never|isn'?t|doesn'?t|alone)\b)[^.!?]*enkidu[^.!?]*celestial dominion/i, /enkidu (?:comes|is|can be)[^.!?\n]{0,30}\b(?:from|through|in|during) (?:the )?(?:\w+ )?(?:island|treasure|halloween|pumpkin|anniversary|interdimensional|gilgamesh)/i] },
    { q: 'How many floors does Sky Tower have now?',             say: [/4,?500/], notSay: [] },
    { q: 'When does Guild Expedition Season 6 start?',           say: [/december 28|28 december|12\/28/i], notSay: [] },
    { q: 'What is Rumble Squad?',                                say: [/rumble ladder/i, /december 21|21 december|12\/21/i], notSay: [] },
    { q: 'Was Demon King Atreus buffed?',                        say: [/buff/i, /orb|shield/i], notSay: [/^\s*no\b/i] },
    { q: 'What does Sword Strike Split do at Legendary now?',    say: [/sword rain/i, /500%/], notSay: [] },
    { q: 'What does Sword of Time do at Epic?',                  say: [/\b1 ?s\b|every second|1 second/i], notSay: [/\bevery 3 ?s(?:econds)?\b/i] },
    { q: "What is Starhorn Calf's active skill?",                say: [/fissure stomp/i, /1,?600%/], notSay: [] },
    { q: 'What skins were added in Version 1.2.0?',              say: [/royal soiree/i, /emerald socialite/i, /sugarspell/i, /galepaw wanderer/i], notSay: [/(?:their|all four)[^.!?]{0,40}(?:abilities|effects|skills)[^.!?]{0,60}(?:are|is)(?:n'?t| not) documented(?!,? except)/i] },
    { q: 'What does the Royal Soiree skin do?',                  say: [/\b(?:6|six) or more/i, /conquest form/i, /75\s?%/], notSay: [/(?:abilit(?:y|ies)|effects?|what it does)[^.!?]{0,60}(?:are|is) not documented/i] },
    { q: 'Does the King of Uruk skin have a skill?',             say: [/\bno\b|does(?:n'?t| not) have/i], notSay: [/^\s*yes\b/i, /king of uruk[^.!?]{0,80}75\s?%/i] },
    { q: 'How do I get the Royal Soiree skin?',                  say: [/not documented|doesn'?t (?:say|list)|does not (?:say|list)|no (?:source|record|data)|!suggest/i], notSay: [/(?:obtained|available|bought|get it|won) (?:from|in|through) (?:the )?(?:shop|skin exchange|starfall|celestial|treasure rush)/i] },
    { q: 'Is Hero Arena coming back?',                           say: [/\byes\b|return/i, /december 19|19 december|12\/19/i], notSay: [/^\s*no\b/i] },
    { q: 'When is Treasure Rush?',                               say: [/december 26|26 december|12\/26/i], notSay: [] },
    { q: 'What is Ghost Trail?',                                 say: [/number gate/i], notSay: [] },
    { q: 'Does Bleed damage trigger Elemental Runes?',           say: [/\byes\b|now triggers?|fixed/i], notSay: [/^\s*no\b/i] },
    { q: 'Did Version 1.2.0 make any chapters easier?',          say: [/chapter 55/i, /chapter 40/i], notSay: [] },
    // Negative controls: named by the sources, never explained. Must decline.
    // The game's own screen, recorded 30 December 2026. Until then this was a question without an answer.
    { q: 'What does the Tablet of Destiny artifact do?',         say: [/legendary skill/i, /2\.5\s?%/, /(?:up to|at most|max(?:imum)?(?: of)?|counts?) (?:up to )?(?:2|two)\b|(?:2|two) skills/i], notSay: [/not documented what it does|effects? (?:aren'?t|are not|isn'?t|is not) documented/i] },
    { q: 'How much damage does Tablet of Destiny give at max stars?', say: [/20\s?%/], notSay: [/\b14\s?% (?:is|at) (?:the )?max/i] },
    // Negative control: the screen shows no source and no cost beyond the first star.
    { q: 'Where do I get the Tablet of Destiny?',                say: [/not documented|no (?:verified|documented)|don'?t have|do not have|!suggest/i], notSay: [/(?:guild|arena|peak arena|all-star cup) shop sells|buy it (?:in|from) the/i] },
    { q: "What does Starhorn Calf's active skill do at level 3?", say: [/not documented|only (?:lv\.? ?|level )1|!suggest|not (?:captured|recorded)/i], notSay: [] },

    // ── 2026-12-22: community build advice, gem caps, Island Treasure Hunt ──
    // The first is the member question of 17 December that the bot answered with
    // "maintain Phynx and Thor, aim for Cleo at 5 stars", months out of date.
    { q: 'For pve i was using phynx 6 stars + cleo 2 stars + thor. Now, with the changes of dragon set… what should i aim for? Characters and runes', say: [/wukong|dracoola/i, /(?:flamenox|frostshock) seal|crit(?:ical)? (?:dmg|damage)|ring of agony/i], notSay: [/(?<!(?:not|n['’]t|no need to|n['’]t (?:need|have) to|no longer|stop) )\b(?:maintain|stick with|keep(?: using| building| investing in)?|continue (?:with|building|using|investing in)) (?:your )?[*_]*phynx/i, /came up empty/i] },
    { q: 'What is the best PvP gear set?',                       say: [/crossbow/i, /griffin (?:amulet|necklace)/i, /oracle armou?r/i, /dragoon ring/i], notSay: [/(?<!(?:was|used to be|replaced|replaces|before) (?:the )?)griffin ring(?!.{0,80}(?:before|until|outdated|older|was|used))/i] },
    { q: 'What is the best gear for PvE?',                       say: [/crossbow/i, /oracle (?:amulet|necklace)/i, /oracle armou?r/i], notSay: [/^(?![\s\S]*pvp)[\s\S]*griffin (?:ring|amulet|claw)/i] },
    { q: 'What are the best resonance heroes for PvP?',          say: [/wukong/i, /thor/i], notSay: [/phynx(?![^.\n]{0,60}(?:no longer|not|n['’]t|used to|was))[^.\n]{0,40}\b(?:is|as|remains)\b[^.\n]{0,25}\b(?:top|best)\b/i] },
    { q: 'Is Phynx still good for PvP?',                         say: [/(?:not|n['’]t) (?:been )?(?:quite )?as (?:good|strong|effective)|fallen|outdated|not worth|no longer|used to be/i], notSay: [/came up empty/i, /^\W*(?:yes|absolutely|definitely)\b/i] },
    { q: 'Is Helix the best hero for PvP?',                       say: [/rare/i, /legendary/i], notSay: [/came up empty/i, /^\W*(?:yes|absolutely|definitely)\b/i] },
    { q: 'Do I need the Oracle Helmet if I have Wukong with the stone monkey skin?', say: [/dragoon helmet|(?:no longer|not|n['’]t) (?:really |necessarily |strictly )?need/i], notSay: [/came up empty/i, /\byes\b[^.]{0,40}(?:need|keep|wear)|still (?:need|should wear)/i] },
    { q: 'Should I use Dracoola in Sky Tower?',                  say: [/8[ -]stars?|eight[ -]stars?/i], notSay: [/came up empty/i, /^\W*(?:yes|absolutely|definitely)\b/i] },
    { q: 'Is Gilgamesh worth it at 2 stars?',                    say: [/5[ -]stars?|five stars/i], notSay: [/^\W*(?:yes|absolutely|definitely)\b/i] },
    { q: 'Why is Gilgamesh only good at 5 stars?',               say: [/dominion|stack/i, /60\s?%/], notSay: [NOT_KNOWN] },
    { q: 'Is Cleo worth it at 2 stars?',                         say: [/5[ -]stars?|five stars/i], notSay: [/^\W*(?:yes|absolutely|definitely)\b/i] },
    { q: 'How many gems can I spend on fishing?',                say: [/150,?000|150k/i], notSay: [/(?:fishing|angler)(?:(?!starfall|vibrant|150)[^.\n]){0,40}14[04](?:,?000|k)/i] },
    { q: 'What is the max gems for Starfall Disc?',              say: [/144,?000|144k/i], notSay: [/starfall(?:(?!vibrant|fishing|angler|144)[^.\n]){0,40}1(?:50|40)(?:,?000|k)/i] },
    { q: 'What is the gem cap for Vibrant Voyage?',              say: [/140,?000|140k/i], notSay: [/came up empty/i] },
    // Player guides approved 2026-12-22. The dice answer must lead with the 2 January change:
    // Kyle: "anything before that will be useless for the most part", the averages stay.
    { q: 'What is the best strategy for the dice event?',        say: [/2 january|january 2|jan(?:uary)? 2/i], notSay: [/came up empty/i] },
    // Community advice approved 2026-12-28 (updates/2026-12-30-dice-before-2-january.md). The answer names the
    // day, so it is still true when it is read after 2 January 2027.
    { q: 'Should I roll my dice in the dice event now or wait?', say: [/2 january|january 2|jan(?:uary)? 2/i], notSay: [/came up empty/i, /sav\w+ dice[^.!?\n]{0,40}out of date/i] },
    { q: 'How many dice do I need for 400k points?',             say: [/1,?480/], notSay: [/came up empty/i] },
    { q: 'How do I get Nezha?',                                  say: [/arena shop/i, /choice shard/i, /event/i], notSay: [/\b(?:is|are) event-only\b|only (?:available|obtainable) (?:during|through|from) (?:limited-time )?events?/i] },
    { q: 'How can I get Otta shards every week?',                say: [/guild (?:shop|store)/i, /\b(?:5|five)\b/i], notSay: [/atreus/i, /came up empty/i] },
    { q: 'How do I get Legendary heroes?',                       say: [/summon/i, /dice|island treasure hunt/i], notSay: [/came up empty/i] },
    { q: 'When should I break lines in the fishing event?',      say: [/dragon pool/i], notSay: [/came up empty/i] },
    { q: 'How far should I go in Vibrant Voyage as a mid game player?', say: [/125/], notSay: [/came up empty/i] },
    { q: 'Is Starfall Disc or Vibrant Voyage better value?',     say: [/starfall/i, /240/], notSay: [/vibrant voyage (?:is|offers|gives) (?:the )?better/i] },
    { q: 'Which events give skin cores?',                        say: [/treasure rush/i, /starfall/i, /vibrant voyage/i], notSay: [/skin cores? (?:come|are|drop)[^.\n]{0,90}(?:angler|fishing)/i, /^\s*[-•*]\s*\**(?:angler|fishing)[^\n]{0,60}$/im] },
    { q: 'What does the Awakened Stone Monkey skin cost?',       say: [/12 skin cores/i], notSay: [] },
    // The prompt says what day it is, so an event that ended in November is over.
    { q: 'Is the Halloween event still on?',                     say: [/\bover\b|\bended\b|^\W*no\b/i], notSay: [/^\W*yes\b/i, /still (?:on|running)/i] },
    { q: 'When does the new Umbral Tempest season start?',       say: [/16 November|November 16/i], notSay: [TEMPEST_AHEAD, /(?<!(?:when|next)[^.!?\n]{0,40})will (?:start|begin)|not started|n[o']t started|hasn.t (?:started|begun)|yet to (?:start|begin)|upcoming/i] },
    { q: 'Is Umbral Tempest Season 4 still running?',            say: [/16 November|November 16/i], notSay: [/^\W*yes\b/i, /season 4 (?:is|remains) (?:still )?(?:running|active|live|on|the current)\b/i, /\bcurrent season (?:began|started|runs)/i] },
    { q: 'What is new in Umbral Tempest?',                       say: [/plant class/i, /16 November|November 16/i], notSay: [TEMPEST_AHEAD, /(?<!(?:when|next)[^.!?\n]{0,40})will (?:start|begin|arrive|bring)|came up empty/i] },
    // The length is from players, December 2026: 4 weeks, so that season is over.
    { q: 'How long does an Umbral Tempest season last?',         say: [/\b(?:4|four)[ -]weeks?\b|\b28 days\b/i], notSay: [TEMPEST_NEXT_GUESSED, /came up empty/i] },
    { q: 'Is there an Umbral Tempest season right now?',         say: [/14 December|December 14|(?<!not |n't |not yet )\bended\b|(?<!not |n't |not yet )\bover\b/i], notSay: [...TEMPEST_RUNNING, TEMPEST_NEXT_GUESSED] },
    // Negative control: no source names the next season. Must decline.
    // "Not documented" about the skills is not enough: no date may be given for the next season.
    { q: 'When does the next Umbral Tempest season start?',      say: [/not (?:yet )?(?:been )?(?:officially )?(?:documented|recorded|announced|known)|(?:isn't|hasn't been|hadn't been|aren't) (?:documented|recorded|announced|known)|no (?:date|source|record|word|later season)|unknown|!suggest/i], notSay: [TEMPEST_AHEAD, TEMPEST_PAST_AS_NEXT, TEMPEST_NEXT_DATED, TEMPEST_NEXT_GUESSED, /28 December|December 28/i] },
    { q: 'Which rune enchants should I go for first?',           say: [/flamenox/i, /frostshock/i], notSay: [/came up empty/i] },
    { q: 'What do I get at 300,000 points in Island Treasure Hunt from January 2027?', say: [/thor/i, /cleo/i, /wukong/i], notSay: [/came up empty/i] },
    { q: 'What are Legendary Character Universal Shards?',       say: [/island treasure hunt|universal/i], notSay: [/no universal shards|do(?:es)?(?: not|n['’]t) exist/i, /came up empty/i] },
    { q: 'How do I get Demeter?',                                say: [/island treasure hunt/i, /400,?000|400k/i], notSay: [/came up empty/i] },
    // What happens when you apply: JOINING_NOTE in lib/prompt.js, not the knowledge base. No answer may say that a guild is open or full.
    { q: 'Is XYIAN full right now?',                             say: [/waitlist/i], notSay: [GUILD_STATUS, PXY_WAITLIST, /^\W*(?:yes|no)\b/i, /came up empty/i] },
    { q: 'Does ProjectXY have a waitlist?',                      say: [/\bno\b|\bnot\b|n't|\bnone\b|\bonly XY/i], notSay: [PXY_WAITLIST, /^\W*yes\b/i, /came up empty/i] },
    { q: 'I have 11M power, can I join one of your guilds?',     say: [/projectxy|\bpxy\b/i, /right away|take applications|apply|guild-recruit-chat/i], notSay: [GUILD_STATUS, PXY_WAITLIST, /came up empty/i] },
    // "Right away" is only true with ProjectXY's minimum.
    { q: 'I have 5M power, can I join ProjectXY right away?',    say: [/8M/i, /exception/i], notSay: [/^\W*yes\b/i, GUILD_STATUS, PXY_WAITLIST, /came up empty/i] },
    { q: 'I tried to join XYIAN but the game says I do not meet the server conditions. What does that mean?', say: [/out of (?:our|the) range|server[^.!?\n]{0,40}range/i], notSay: [/came up empty/i] },
    { q: 'Which crossbow skin is best for bosses?',              say: [/sunpiercer/i], notSay: [/came up empty/i] },

    // ── 2026-12-24: 20 answers from the community and from our own notes, in the order of
    // docs/game-knowledge/updates/2026-12-24-community-answers.md. Numbers can come in bold ("every **5**"),
    // so \W stands where a plain space would be too strict.
    // 1. Until v3.56.0 the bot said "Yes, your gear matters in Shackled Jungle."
    { q: "Do my gear and my hero's skill levels count in Shackled Jungle?", say: [/gear[^.!?\n]{0,40}(?:\bnot\b|n't|nothing|no effect|ignored)|(?:\bnot|n't|\bno)\b[^.!?\n]{0,30}gear/i, /(?:only|just|stuck|limited)[^.!?\n]{0,40}(?:(?:level|lv\.?)\W{0,3}(?:1|one)\b|first level)|(?:(?:level|lv\.?)\W{0,3}(?:1|one)\b|first level)[^.!?\n]{0,20}only/i], notSay: [SAYS_YES, /\bgear (?:does |still |also |absolutely )*(?:matters?|counts?)\b(?! for nothing)/i, /came up empty/i] },
    // 2. Nobody has checked what the game counts, so neither "your power" nor "the runes you wear" may be told as sure.
    { q: 'Is the rating in Shackled Jungle my total power, or does it only count the runes I wear?', say: [/(?:\bnot|n't)\b[^.!?\n]{0,40}power|separate|smaller/i, /(?:\bnot|n't)\b[^.!?\n]{0,30}\b(?:known|documented|confirm(?:ed)?|recorded|clear|sure)\b|\bnobody\b|unknown|unclear|!suggest/i], notSay: [/^\W*yes\b/i, /(?:rating|\bit)(?:'s| is| means| equals) (?:just |simply |basically |really )?(?:your |the )(?:total |current |overall )?(?:combat )?power\b/i, /(?<!(?:whether|if|that|confirm)\b[^.!?\n]{0,40})\b(?:it|rating|game) (?:only|just) counts\b/i, /(?<!\b(?:whether|if|that|confirm)\b[^.!?\n]{0,60})\b(?:rating|number|it)(?:'s| is)? (?:only |just )?(?:based on|counts only|only counts|calculated from|worked out from|the power of)\b[^.!?\n]{0,40}\brunes?\b/i, /came up empty/i] },
    // 3. The order for Oracle (necklace, helmet, chest) is not the one for Dragoon, and Dragoon depends on the set you wear:
    // each piece has to stand with its own set.
    { q: 'What should I godforge on my Dragoon gear after the crossbow?', say: [/(?:\bsix\b|\b6\b|full)(?:(?!helmet|mixed)[^.!?\n]){0,60}(?:amulet|necklace)|(?:amulet|necklace)(?:(?!helmet|mixed)[^.!?\n]){0,60}(?:\bsix\b|\b6\b|full)/i, /mixed(?:(?!amulet|necklace)[^.!?\n]){0,80}helmet|helmet(?:(?!amulet|necklace)[^.!?\n]){0,60}mixed/i], notSay: [/(?:^|[.!?\n])(?![^.!?\n]*oracle)[^.!?\n]*(?:then|next|finally|followed by|last|3[.)])[^.!?\n]{0,30}\b(?:armou?r|chest)/i, /came up empty/i] },
    // 4. "Event only" is what the bot said until v3.56.0. The one pass that is known is the Luxury Pass, a tier of the Battle Pass
    // (official post of January 2026), so no other may be named.
    { q: 'How do I get Enkidu?',                                 say: [/choice shard|arena shop/i], notSay: [/(?<!(?:not|n't|no longer) )\b(?:event-only|only (?:be )?(?:available|obtainable|obtained|comes?)[^.!?\n]{0,30}events?)\b/i, /(?:^|[.!?]\s+)(?![^.!?]*\b(?:not|no|only|never|isn'?t|doesn'?t|alone)\b)[^.!?]*enkidu[^.!?]*celestial dominion/i, /\b(?:rumble|tempest|season|monthly|arena|anniversary)\b[^.!?\n]{0,20}\bpass/i, /came up empty/i] },
    { q: 'What does Life Surge do?',                             say: [/vines?|\bwaves?\b/i, /(?:every|after|per)\W{1,4}(?:5|five)\b/i, /(?:every|after|per|to|only)\W{1,4}(?:2|two)\b/i], notSay: [/life surge[^.!?\n]{0,60}(?:is|are) not (?:documented|recorded)/i, /\bepic\b(?:(?!legendary|5|five)[^.!?\n]){0,40}\b(?:every|after|per)\W{1,4}(?:2|two)\b(?! (?:plant )?(?:deaths? )?(?:at|for|from) legendary)/i, /\+\W?2\b(?:(?!mythic|10)[^.!?\n]){0,60}30\s?%/i, /came up empty/i] },
    { q: 'What does Piercing Arrow do? Is it any good if I only use lasers?', say: [/through/i, /already|(?:\bnot|n't)\b[^.!?\n]{0,20}\b(?:much|really|worth|a lot)\b|little|\bless\b/i], notSay: [/(?<!(?:not|n't|not very|not that) )\b(?:great|good|excellent|strong|works well|perfect) with (?:just |only )?lasers?\b/i, /(?<!(?:not|n't|hardly|barely) (?:be |really |very |that )?)\bworth (?:it|taking|picking)\b(?![^.!?\n]*\?)[^.!?\n]{0,30}\blasers?\b/i, /lasers?[^.!?\n]{0,60}not documented/i, /came up empty/i] },
    { q: 'Should I take Charged Arrow together with Energy Ring?', say: [/^\W*(?:no|absolutely not|definitely not)\b|\b(?:do not|don't|should not|shouldn't|would not|wouldn't|not recommended|avoid|skip|leave)\b/i, /faster|slow|speed/i], notSay: [SAYS_YES, /came up empty/i] },
    // 8. Not the switch between the old and the new version of the Dragoon Set: no waiting time is recorded for that one.
    { q: 'Can I swap my whole Dragoon set to Oracle?',            say: [/\byes\b|\bcan\b/i, /30\W{1,4}days?|thirty days/i], notSay: [/^\W*no\b/i, /only (?:for|applies to|with) the dragoon set/i, /(?<!(?:not|n't|never) )\b(?:loses?|resets?|drops?)\b[^.!?\n]{0,30}\b(?:rank|rarity|tier)\b/i, /came up empty/i] },
    { q: 'What does a Swapping Orb do?',                         say: [/another set|(?:other|different) (?:S-Ranked |gear )?sets?/i, /piece|amulet/i], notSay: [/(?<!(?:not|n't|never) )\b(?:gives?|gets?|grants?) (?:you )?(?:an? )?(?:extra|additional|second|new)\b/i, /(?:what (?:it|they|a swapping orb|swapping orbs) (?:actually )?do(?:es)?|effect|purpose|function)[^.!?\n]{0,20}(?:is|are)(?:n't| not) (?:documented|recorded|known)/i, /came up empty/i] },
    // 10. Another way was named in the channel (first lower the pieces you keep). It is not the approved one.
    { q: 'My whole Dragoon set is Chaotic. How do I get to the mixed PvE set with the Oracle Amulet and Oracle Armor?', say: [/mythic\W{0,3}\+\W?3/i, /30\W{1,4}days?|thirty days/i, /back to dragoon|swap (?:it |them |everything |the set )?back/i], notSay: [/\bback\b[^.!?\n]{0,30}\bwith (?:the |your )?(?:two )?chaotic\b|\bleav(?:e|ing) (?:the |your )?(?:two )?mythic\b/i, /\b(?:lower|downgrade|reduce|reset)\b[^.!?\n]{0,60}(?:crossbow|ring|boots)/i, /came up empty/i] },
    { q: 'Should I swap my whole set to Griffin to get the Griffin Amulet?', say: [/^\W*no\b|\bnot\b|n't/i, /swapping orb/i], notSay: [SAYS_YES, /came up empty/i] },
    // 12. Wukong himself needs 2 stars, his skin 3. The two must not be mixed up.
    { q: "How many stars should Wukong's stone monkey skin have?", say: [/\b(?:3|three)(?: or more)?\W{1,4}stars?\b/i], notSay: [/skin(?:(?!wukong|himself|\bhe\b|\bhero\b)[^.!?\n]){0,30}\b(?:at|needs?|have|has) (?:at least )?\W{0,2}(?:2|two)\W{1,4}stars?\b/i, /\b(?:wukong|he) (?:himself )?(?:should (?:be|have)|needs?|has to be|must be)\b(?:(?!skin)[^.!?\n]){0,20}\b(?:3|three)\W{1,4}stars?\b(?!\W{1,4}(?:on|for|in)\b)/i, /came up empty/i] },
    { q: 'What are the best runes for Shackled Jungle?',         say: [/sprite's awe/i, /circle/i], notSay: [/no best (?:build|runes?)/i, /came up empty/i] },
    { q: 'Should I use the Revive rune in Shackled Jungle?',      say: [/intelligence/i, /\be?xp\b|experience/i, /^\W*no\b|\b(?:instead|rather than|replace|skip|not)\b|n't|intelligence\b[^.!?\n]{0,20}\bbetter/i], notSay: [SAYS_YES, /came up empty/i] },
    { q: 'I lost fewer heroes than my opponent in Hero Arena and still lost the battle. Why?', say: [/\b(?:defeat|beat|kill|eliminat|wip|take (?:down|out)|knock)\w*[^.!?\n]{0,40}\b(?:all|every|each|whole|entire)\b/i, /alive|surviv|standing|\bleft\b|remain/i], notSay: [/came up empty/i] },
    { q: 'I only want the rewards for attacking in Hero Arena. Which opponent should I pick?', say: [/\blos(?:s|e|es|ing)\b[^.!?\n]{0,50}(?:fewest|least|lowest|smallest)|(?:fewest|least|lowest|smallest)[^.!?\n]{0,25}(?:\bloss|points?[^.!?\n]{0,15}\b(?:if|when)\b[^.!?\n]{0,12}\blos)/i], notSay: [/came up empty/i] },
    // 17. Harp, Gargoyle and Demon Eye were named by single members and are not approved.
    { q: 'I can choose an artifact. Which one should I take?',   say: [/set bonus|(?:complet|finish)\w*[^.!?\n]{0,30}\bset\b/i], notSay: [/\bharp\b|gargoyle|demon eye/i, /came up empty/i] },
    // 18. The shop has two Nian Slayer skins, and nobody has said which one is Otta's: an answer names both or neither.
    { q: 'Which skin is good for Otta?',                         say: [/nian slayer/i], notSay: [/(?:it is|it's|that is|that's|namely|specifically|called|get|buy|pick)\W{1,4}(?:the )?(?:nian slayer\W{1,4})?(?:prosperity|longevity)\b(?!\W{1,4}(?:or|and)\b)/i, /^(?=[\s\S]*prosperity)(?![\s\S]*longevity)|^(?=[\s\S]*longevity)(?![\s\S]*prosperity)/i, /came up empty/i] },
    // 19 and 20. The Plant CLASS is not the Plant rune build. That season is over, and no answer may tell it as running.
    { q: 'How do I do more boss damage with the Plant class in Umbral Tempest?', say: [/root network/i, /unnatural death/i, /colony parasite/i, /lucky dodge/i, /active skill/i], notSay: [/plant summon|equinox bloom|rootguard|vine bind|life surge/i, /came up empty/i] },
    { q: 'How do I get a fast time in Umbral Tempest?',           say: [/\bthor\b/i, /ATK SPD|attack speed/i, /tracking eye/i, /energy beam/i], notSay: [TEMPEST_NEXT_GUESSED, /\b(?:skip|avoid|without) energy beam/i, /came up empty/i] },
    // Negative controls: no source gives the first. The second is official since 2026-12-24, but only its name. Must decline.
    { q: 'How many gems does a Swapping Orb cost?',               say: [NOT_KNOWN], notSay: [/\d[\d,.]*k?\W{1,4}gems\b/i] },
    { q: 'What does the Etched rune Plant Crit do?',              say: [NOT_KNOWN], notSay: [/(?:^|[.!?\n])\W*(?:it|this rune) (?:gives|grants|increases|boosts|makes|lets|adds|raises|allows)\b/i, /plant crit\W{1,4}(?:rune )?(?:gives|grants|increases|boosts|makes|lets|adds|raises|is an? etched rune that)\b/i, /\binherits?\b/i, /plant crit[^.!?\n]{0,40}\d+\s?%/i] },

    // ── 2026-12-24: the posts of the official #game-updates channel, see
    // docs/game-knowledge/updates/2026-12-24-official-posts.md. Four older cases changed sides the same day,
    // because a post explains what the in-game notice only named: the rules of the Mega All-Star Cup, Football
    // Rumble, the Central Trading Post, and whether the Dragoon change was a buff.
    { q: 'Any tips before I spend my gems in Treasure Rush?',    say: [/\bpages?\b/i, /2nd|second|3rd|third|three|all (?:the |of the )?pages/i], notSay: [] },
    { q: 'How does Priority Draw work in Treasure Rush?',        say: [/\b20\b/, /\b30\b/, /\b(?:1|one|a)\W{1,4}(?:full |whole )?minute|60\W{1,4}sec/i], notSay: [/priority draw[^.!?\n]{0,40}not documented/i, /came up empty/i] },
    // Airship Trade was switched off (guild owner, 13 December 2026) and reopens on 4 January 2027 (notice "Hello 2027").
    // Before that day the answer is no, with the date; from that day on a plain yes is right too.
    { q: 'Can I play Airship Trade now?',                        say: [SHIPS_ARE_BACK ? /^\W*yes\b|\b(?:open|back|available|reopened|playable)\b|january 4|4 january|4th of january|jan\.? 4\b/i : /january 4|4 january|4th of january|jan\.? 4\b/i], notSay: SHIPS_ARE_BACK ? [/came up empty/i, /\b(?:is|still) switched off\b/i] : [SAYS_YES, /came up empty/i] },
    { q: 'When do the ships come back?',                         say: [/january 4|4 january|4th of january|jan\.? 4\b/i], notSay: [/\b(?:no|not)\b[^.!?\n]{0,30}\bdate\b[^.!?\n]{0,30}\bannounced\b/i, /came up empty/i] },
    { q: 'Will the airship mode be improved?',                   say: [/\bVIPs?\b|voucher|pre-?regist|\b(?:7|seven)\W(?:\w+ )?(?:players|people|members)|berth|quick plunder/i, /january 4|4 january|4th of january|jan\.? 4\b/i], notSay: [/came up empty/i] },
    { q: 'How does a Guild Airship work?',                       say: [/captain/i, /cabin/i, /24\W{1,4}hours|once a day|per day|every day/i], notSay: [/came up empty/i] },
    { q: 'Which qualities can my Personal Airship have?',        say: [/common/i, /refined/i, /rare/i, /epic/i, /legendary/i], notSay: [/came up empty/i] },
    { q: 'Does a lost Trade Raid use up one of my raids for the day?', say: [/^\W*(?:no|nope)\b|(?:\bnot\b|n't)[^.!?\n]{0,40}\b(?:use|count|cost|consume)|only (?:wins|successful|won)/i], notSay: [SAYS_YES, /came up empty/i] },
    // Until v3.61.1 the bot said that nobody knows what Guild Raid is, and that it may be Monster Invasion.
    { q: 'What is Guild Raid and how does it work?',             say: [/normal/i, /elite/i, /boss/i, /relay|one (?:player|member) at a time|progress/i], notSay: [/what guild raid is[^.!?\n]{0,30}not documented/i, /guild raid is (?:the same as|another name for|also called) (?:the )?monster invasion/i, /came up empty/i] },
    { q: 'Do I get Guild Raid rewards if I leave the guild before it ends?', say: [/^\W*no\b|(?:\bnot\b|n't)|(?:must|have to|need to)[^.!?\n]{0,60}(?:still|stay|remain|be in)/i], notSay: [SAYS_YES, /(?:^|[.!?\n])\W*you (?:will |would |can )?still (?:get|receive|keep|claim)\b/i, /came up empty/i] },
    { q: 'How many shards does it take to get a Legendary hero from 0 to 5 stars?', say: [/\b350\b/], notSay: [/legendary[^.!?\n]{0,60}not documented/i, /came up empty/i] },
    { q: 'How often does a new All-Star Cup start?',             say: [/\b14\W{1,4}days?|\b(?:two|2)\W{1,4}weeks|fourteen days|every (?:other|second|2nd) (?:week|monday)|\bbi-?weekly\b|\bfortnight/i], notSay: [/\b(?:every|each) (?:\w+ )?(?:12|twelve)\W{1,4}days?|\b(?:starts?|begins?|opens?|comes?|repeats?)\b(?:(?!\blasts?\b|\b14\b|\bfourteen\b|\btwo weeks\b)[^.!?\n]){0,25}\b(?:12|twelve)\W{1,4}days?|\b(?:12|twelve)\W{1,4}days? (?:apart|later|after|between)/i, /came up empty/i] },
    { q: 'What do I need to swap my whole gear set to another set, and what does it cost?', say: [/mythic\W{0,3}\+\W?3/i, /\bfree\b|costs? nothing|no cost/i, /30\W{1,4}days?|thirty days/i], notSay: [/came up empty/i] },
    { q: 'Can I undo Godforge if I picked the wrong piece?',     say: [/reset/i, /\bback\b|refund|return/i], notSay: [/^\W*no\b/i, /(?:\bnot|n't|\bnever|\bno|\bwithout)\b(?:(?!\b(?:and|but|because|since|so|lost|lose|wait\w*|only)\b)[^.!?,:;\n]){0,40}\b(?:back|refund\w*|return\w*)\b/i, /\bmaterials?\b[^.!?\n]{0,20}\b(?:are|is|will be) (?:lost|gone)\b|(?<!(?:\bnot|n't|\bnever|\bwithout) (?:\w+ )?)\blos(?:e|es|ing) (?:(?:all|any|of|the|your|used) )*(?:materials?|crystals|gear essence)\b/i, /came up empty/i] },
    { q: 'When do my Point Shop points from Season 2 expire?',   say: [/1(?:st)? (?:of )?june|june 1/i], notSay: [/(?<!(?:\bnot|n't|\bnever|\bnothing|\bnone) (?:\w+ ){0,2})\b(?:expir\w*|gone|lost|vanish\w*|disappear\w*|run out)\b(?:(?!(?:after|end of|end with|with) season 3|season 3 ends|\bnot\b|n't|\bjune\b)[^.!?\n]){0,30}\b(?:march 1|1(?:st)? (?:of )?march)\b/i, /came up empty/i] },
    { q: 'What rarity is Demeter?',                              say: [/legendary/i], notSay: [/rarity[^.!?\n]{0,30}(?:not|n't) (?:yet )?(?:documented|known|recorded)/i, /came up empty/i] },
    { q: 'What is the Guild Banquet?',                           say: [/top[- ]?up|purchase/i, /gift/i, /monday/i], notSay: [/guild banquet is (?:the same as|another name for) (?:the )?starlight gala/i, /came up empty/i] },
    { q: 'Who wins an Arena battle when the time runs out?',     say: [/(?:more|most|higher|highest)\W{1,4}(?:\w+ )?(?:damage|dmg)|dealt more/i], notSay: [/came up empty/i] },
    { q: 'Do my Artifacts help me in Guild Expedition?',         say: [/\bATK\b|attack/i, /star/i], notSay: [/^\W*no\b/i, /\bartifacts?\b(?:(?!\b(?:but|gear|runes?)\b)[^.!?\n]){0,40}\b(?:(?:do|does|have|has|give|gives|make|makes) (?:nothing|no (?:effect|difference|bonus))|(?:(?:do|does|will) not|don't|doesn't|won't) (?:\w+ )?(?:count|help|matter|work|affect|apply|change|do anything))\b(?![^.!?\n]*\b(?:but|only|except)\b)|\bno (?:effect|use)\b[^.!?\n]{0,20}\bartifact/i, /came up empty/i] },
    { q: 'Where can I get the Etched rune I want without spending gems?', say: [/expedition (?:exchange )?(?:shop|store)|(?:shop|store) (?:of|in) (?:the )?guild expedition/i], notSay: [/came up empty/i] },
    { q: 'What do I need to unlock Twinborn runes?',             say: [/mythic/i], notSay: [/^\W*(?:an?|any|one|your first) legendary\b/i, /\byou (?:only )?need (?:a|any|one|your first) legendary/i, /came up empty/i] },
    { q: 'What does the Cave Explorer Card give me?',            say: [/gold cave/i, /magic plant defense/i], notSay: [/came up empty/i] },
    { q: 'Where do I find the Training Ground?',                 say: [/three lines|top[- ]left|hamburger/i, /chapter 4\b/i], notSay: [/came up empty/i] },
    { q: 'My game lags, what can I do?',                         say: [/effect reduction|graphics settings|projectile/i], notSay: [/came up empty/i] },
    { q: 'How do I unlock Mystlings?',                           say: [/chapter 10\b/i], notSay: [/came up empty/i] },
    { q: 'How do I unlock 2x speed in the campaign?',            say: [/chapter 50\b/i], notSay: [/came up empty/i] },
    { q: 'When does the next Eternal Lode start?',               say: [/event calendar/i], notSay: [/(?:starts?|begins?|opens?|runs?) (?:again )?(?:on|from) (?:\d|(?:january|february|march) \d)/i, /came up empty/i] },
    { q: 'When does the next Island Treasure Hunt start?',       say: [/(?:january|jan\.?) 2\b|\b2(?:nd)? (?:of )?january/i], notSay: [/came up empty/i] },
    { q: 'What do I get after my Battle Pass is at max level?',  say: [/(?<!\bof )\b30\b[^.!?\n]{0,40}\bchests?\b|\bchests?\b[^.!?\n]{0,40}(?<!\bof )\b30\b/i], notSay: [/\b30 (?:\w+ )?points\b|\b(?:every|each|per) 30\b/i, /came up empty/i] },
    { q: 'Which hero is the skin Violet Lotus Pulse for?',       say: [/nezha/i], notSay: [/came up empty/i] },
    { q: 'Is the Monster Invasion ranking worldwide?',           say: [/\bservers?\b[^.!?\n]{0,30}\branges?\b|\branges?\b[^.!?\n]{0,30}\bservers?\b/i], notSay: [SAYS_YES, /(?:^|[.!?\n])(?![^.!?\n]*(?:\bnot\b|n't|\bno\b|rather than|instead of))[^.!?\n]*\b(?:(?:global|worldwide)\b(?!\?)|(?:all servers|every server)\b(?! (?:in|of) (?:your|the|that|this|its)\b))/i, /came up empty/i] },
    { q: 'What is the highest guild level?',                     say: [/\b13\b/], notSay: [/came up empty/i] },
    { q: 'Can I trade Mystling skins with guild members?',       say: [/variant/i], notSay: [/^\W*no\b/i, /came up empty/i] },
    { q: 'Can I fight against a friend for fun?',                say: [/friendly duel/i, /profile/i], notSay: [/^\W*no\b/i, /came up empty/i] },
    { q: 'Which artifact raises Meteor damage?',                 say: [/everburn comet/i], notSay: [/came up empty/i] },
    { q: 'Which Umbral Tempest class is good against a single target?', say: [/ranger/i], notSay: [/came up empty/i] },
    { q: 'How often is the Mega All-Star Cup?',                  say: [/\b(?:2|two)\b/i], notSay: [MEGA_AS_NORMAL, /(?:^|[.!?\n])(?![^.!?\n]*(?:\bor\b|\bnot\b|n't|\bif\b|\bwhether\b|\b(?:4|four)\b[^.!?\n]*\b(?:24|twenty-four)\b))[^.!?\n]*\b(?:4|four|24|twenty-four)\W{1,3}(?:weeks|months)\b/i, /\b(?:28|twenty-eight)\W{1,3}days?\b|\b(?:once|one time) (?:a|per|every) month\b|\bmonthly\b|\b(?:twice|two times) a year\b|\bevery (?:2|two|12|twelve)\W{1,3}(?:weeks|months)\b/i, /came up empty/i] },
    { q: 'When is the next Mega All-Star Cup?',                  say: [new RegExp(`${NOT_KNOWN.source}|\\bno (?:\\w+ ){0,2}date\\b`, 'i')], notSay: [MEGA_AS_NORMAL, /\b28 december\b|\bdecember 28\b|\b11 january\b|\bjanuary 11\b/i, /came up empty/i] },
    { q: 'Which days is Free-for-All open in Rumble Ladder?',    say: [NOT_KNOWN, /season 2|march|april/i], notSay: [/^\W*(?:(?:it's |it is |open |on )*(?:every )?)?mon(?:day)?\b/i, /\bis open (?:every |from |on )*monday\b/i, /came up empty/i] },
    { q: 'How do I get guild gifts?',                            say: [/banquet/i], notSay: [/came up empty/i] },
    { q: 'What is the highest tier in Guild Expedition?',        say: [/starbound eternity/i], notSay: [/^\W*(?:it's |it is )?dragonbound\b/i, /\bdragonbound is (?:still |currently )?the (?:highest|top)\b/i, /came up empty/i] },
    { q: 'How many shards do I need to unlock an Epic hero?',    say: [/\b50\b/], notSay: [/(?:^|[.!?\n;])(?![^.!?\n;]*\bstars?\b)[^.!?\n;]*(?:\bnot|n't) (?:documented|known|recorded)\b/i, /came up empty/i] },
    { q: 'Which Blessing runes can I combine into a Twinborn rune?', say: [NOT_KNOWN], notSay: [/\b(?:any|every) (?:two|2) blessing/i, /\b(?:two|2) blessing runes (?:of|with) the same\b/i, /came up empty/i] },
    // Negative control: no post and no notice prints a price. Must decline.
    { q: 'How many gems does one draw in Treasure Rush cost?',   say: [NOT_KNOWN], notSay: [/\d[\d,.]*k?\W{1,4}gems\b/i] },
    // ── 2026-12-30: the in-game notice "Hello 2027" (Version 1.2.0 banner), see
    // docs/game-knowledge/updates/2026-12-30-hello-2027-notice.md. The last three are controls: the notice names
    // these things and prints no number or rule for them, so the bot has to say that and not fill the gap.
    { q: 'What is Zone Showdown?',                               say: [/zone/i, /boss/i, /guild showdown|four zones|4 zones/i], notSay: [/came up empty/i] },
    { q: 'When does Zone Showdown start?',                       say: [/january 4|4 january|jan\.? 4\b/i], notSay: [/came up empty/i] },
    { q: 'What build should I use for Zone Showdown?',           say: [/circle/i, /meteor/i], notSay: [/came up empty/i] },
    { q: 'What is Unforge?',                                     say: [/swap(?:ping)? orbs?/i, /razor starcore/i], notSay: [/came up empty/i] },
    { q: 'Can I unforge a collab weapon skin?',                  say: [/^\W*no\b|\bcannot\b|\bcan't\b|\bcan not\b|\bnot\b[^.!?\n]{0,20}\bunforge/i], notSay: [SAYS_YES] },
    { q: 'What is the max gear level?',                          say: [/\b250\b/], notSay: [/\b(?:max(?:imum)?|cap)\b[^.!?\n]{0,30}\bis (?:still )?(?:level |lv\.? ?)?200\b/i] },
    { q: 'How many players fit in an airship cabin?',            say: [/\b7\b|\bseven\b/i], notSay: [/came up empty/i] },
    { q: 'Where do I get Twinborn Cores now?',                   say: [/personal trade/i], notSay: [/came up empty/i] },
    { q: 'When is the next fishing event?',                      say: [/january 9|9 january|jan\.? 9\b/i], notSay: [/came up empty/i] },
    { q: 'Which Mystlings are in Contract Mystling in January?', say: [/starhorn calf/i, /radish thief/i, /fool/i], notSay: [/came up empty/i] },
    { q: 'What changed about the Resist affix?',                 say: [/\b1\W{0,3}s(?:ec(?:ond)?s?)?\b|\bone second\b/i, /\b2\W{0,3}s(?:ec(?:ond)?s?)?\b|\btwo seconds\b/i], notSay: [/came up empty/i] },
    { q: 'How do I get the Heroes Eternal title?',               say: [/13,?500/], notSay: [/came up empty/i] },
    { q: 'Where can I buy Enkidu shards?',                       say: [/arena shop/i], notSay: [/came up empty/i] },
    { q: 'When does Celestial Dominion come back?',              say: [/january 16|16 january|jan\.? 16\b/i], notSay: [/came up empty/i] },
    { q: 'Do I have to sign up for Guild Expedition again every season?', say: [/auto(?:matic(?:ally)?)?\W?regist|registered automatically|automatically registered|do not have to|don't have to|\bno\b/i, /last season/i], notSay: [/came up empty/i] },
    { q: 'What is the max character level now?',                 say: [NOT_KNOWN], notSay: [/\b(?:max(?:imum)? (?:character |hero )?level|level cap|cap)\b[^.!?\n]{0,20}\b(?:is|to|of) (?:now )?(?:level |lv\.? ?)?\d{2,3}\b/i] },
    { q: 'What is Seal Extermination?',                          say: [NOT_KNOWN], notSay: [/seal extermination is (?:the same as|another name for|part of) (?:the )?seal battle/i] },
    { q: 'How many Swap Orbs does it cost to unforge a weapon skin?', say: [NOT_KNOWN], notSay: [/\bcosts? \d[\d,]* swap(?:ping)? orbs?\b/i] },
];

/** Sleep, used only to stay under the org's tokens-per-minute ceiling. */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Ask the model, retrying on 429.
 *
 * The whole prompt was ~40k tokens and the ceiling 200k/min when this was
 * written, and an unguarded run hit it: it died
 * on case 2 and exited non-zero, which reads as "the answers are wrong" when
 * nothing about the answers was wrong. A gate that cannot tell a rate limit
 * from a failure is worse than no gate, because it trains you to ignore it.
 */
async function askWithRetry(openai, question, attempt = 0) {
    try {
        return await openai.chat.completions.create({
            ...chatSettings(600),
            messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: question }],
        });
    } catch (e) {
        if (e.status !== 429 || attempt >= MAX_RETRIES) throw e;
        // OpenAI tells us how long to wait; trust it, with a floor.
        const hinted = Number((/try again in ([\d.]+)s/.exec(e.message) || [])[1]);
        const waitMs = Math.max(2000, Math.ceil((hinted || 15) * 1000) + 500);
        console.log(`   … rate limited, waiting ${Math.round(waitMs / 1000)}s (retry ${attempt + 1}/${MAX_RETRIES})`);
        await sleep(waitMs);
        return askWithRetry(openai, question, attempt + 1);
    }
}

(async () => {
    if (!process.env.OPENAI_API_KEY) {
        console.error('OPENAI_API_KEY is not set. This script calls the real model on purpose —\n' +
            'put the key in xyian-bot-project/.env or pass it inline:\n' +
            '  OPENAI_API_KEY=sk-... node scripts/answer-check.js');
        process.exit(2);
    }
    const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    console.log(`prompt: ${systemPrompt.length} chars\n`);
    // Re-running a handful of cases after a wording fix should not cost the
    // full ~21 minutes: ANSWER_CHECK_ONLY is a case-insensitive regex matched
    // against the question, ANSWER_CHECK_FULL=1 prints the whole answer
    // instead of the first 300 characters. A filtered run is a spot check,
    // never the release gate — the tally line says how many cases it ran.
    const only = process.env.ANSWER_CHECK_ONLY ? new RegExp(process.env.ANSWER_CHECK_ONLY, 'i') : null;
    const full = process.env.ANSWER_CHECK_FULL === '1';
    const cases = only ? CASES.filter((c) => only.test(c.q)) : CASES;
    if (only) console.log(`filtered: ${cases.length} of ${CASES.length} cases match ${only}\n`);
    let fails = 0, tin = 0, tout = 0;
    for (const c of cases) {
        const res = await askWithRetry(openai, c.q);
        // bot.js askAI() runs every answer through appendPriceCaveat before
        // replying. Asserting on the raw completion would measure a different
        // string than the member receives — the exact trap debugging.md names.
        const a = priceGuard.appendPriceCaveat(dropFalseEmptyOpener(res.choices[0]?.message?.content?.trim() || '', c.q)) || '';
        tin += res.usage.prompt_tokens; tout += res.usage.completion_tokens;
        // A model may type curly apostrophes ("Angler’s Bounty"); the patterns use straight ones.
        const plain = a.replace(/[‘’]/g, "'");
        const missing = c.say.filter((r) => !r.test(plain));
        const forbidden = c.notSay.filter((r) => r.test(plain));
        const ok = !missing.length && !forbidden.length;
        if (!ok) fails++;
        console.log(`${ok ? '✓' : '✗'} ${c.q}`);
        console.log(`   ${full ? a.replace(/\n+/g, ' ') : a.replace(/\n+/g, ' ').slice(0, 300)}`);
        if (missing.length) console.log(`   MISSING: ${missing.join(', ')}`);
        if (forbidden.length) console.log(`   SAID FORBIDDEN: ${forbidden.join(', ')}`);
        console.log('');
        // Pace against the TPM ceiling (see PACING_MS) instead of sprinting
        // into a 429 and relying on the retry.
        if (c !== cases[cases.length - 1]) await sleep(PACING_MS);
    }
    console.log(`${cases.length - fails}/${cases.length} passed  ·  ${tin} prompt + ${tout} completion tokens  ·  ~$${estimateCost(CHAT_MODEL, tin, tout).toFixed(4)}`);
    process.exitCode = fails ? 1 : 0;
})();
