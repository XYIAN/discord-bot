'use strict';

// ── The model Arch AI runs on ────────────────────────────────────────────────
// The one place that names it. The bot, scripts/answer-check.js and
// scripts/ask.js all take their settings from here: a check that asks a
// different model than the one members talk to proves nothing.
//
// gpt-4o-mini ran Arch AI until 2026-12-22. OpenAI shuts it down on 14 January
// 2027 and names gpt-6-luna as the replacement. The old model also could not
// hold the whole knowledge base: asked about one rune, it read out another
// one's list, and which entry it got wrong moved every time the text changed.
//
// What gpt-6-luna accepts (tried against the API, 2026-12-22):
//   max_tokens                      rejected, it is max_completion_tokens now
//   temperature 0.4                 rejected unless reasoning_effort is 'none'
//   reasoning_effort 'none'         no hidden thinking eating the answer's tokens
//   store false                     OpenAI keeps no copy for its dashboard. Without it the
//                                   account's setting decides (tried 2026-12-23)
//
// Why not a bigger one: gpt-6.1-terra got the same 12 harder questions right,
// took about twice as long and costs ten times as much ($0.10 an answer instead
// of $0.01). Luna with reasoning_effort 'low' was worse than with 'none': it
// ranked a Rare hero above an Epic at the same stars. Changing model is this
// line plus a price in lib/usage.js, then a full answer-check run.
const CHAT_MODEL = 'gpt-6-luna';

/** Request settings for one answer. Spread into chat.completions.create(). */
function chatSettings(maxTokens) {
    if (!Number.isInteger(maxTokens) || maxTokens <= 0) throw new Error(`chatSettings needs a token limit, got ${maxTokens}`);
    return { model: CHAT_MODEL, max_completion_tokens: maxTokens, temperature: 0.4, reasoning_effort: 'none', store: false };
}

/**
 * How long one request may take, and how often the library tries again by itself. Its own defaults are 10 minutes and
 * 2 retries, so a member could wait half an hour for "something went wrong". This way it is two minutes at most.
 */
const CLIENT_SETTINGS = { timeout: 60 * 1000, maxRetries: 1 };

module.exports = { CHAT_MODEL, CLIENT_SETTINGS, chatSettings };
