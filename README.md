# XYIAN Bot (XY Elder)

[![test](https://github.com/XYIAN/discord-bot/actions/workflows/test.yml/badge.svg)](https://github.com/XYIAN/discord-bot/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

The Discord bot behind **Arch 2 Addicts**, a community for the mobile game
Archero 2, and its in-game guild XYIAN OFFICIAL. It has run in production since
October 2025 and answers members' game questions from a knowledge base that the
community itself writes and moderators review.

[Join the server](https://discord.gg/33y46cJPnm) to see it running.

## What it does

- **Q&A in `#arch-ai`.** A member asks a question; the bot answers from a
  curated knowledge base (more than 1,500 reviewed facts) through OpenAI
  `gpt-6-luna` (named in `lib/ai-model.js`). Trusted roles can attach a screenshot
  and ask about it.
- **Community-written knowledge.** Members submit corrections with `!suggest`.
  Moderators approve or reject them, and approved text joins the bot's memory.
  Five approved suggestions earn the Arch Scholar role, fifteen earn Arch Sage,
  and each tier unlocks direct knowledge commands.
- **Ranks and achievements.** Activity across the server earns community ranks,
  and seven tracks (strategy channels, AI questions and others) award their own
  badges. Thanking a member who helped gives them a point toward the Arch Mentor
  role. One reducer computes all of it, and a rebuild command replays channel
  history through the same code.
- **A weekly quiz.** Five questions about the game, seen only by the member who
  plays, with a ranking when it closes. Every question names the fact it stands
  on, and a test fails when that fact changes.
- **Server upkeep.** Short welcomes for new members, AI access with one tap,
  guild verification, a daily reset reminder, a weekly reminder before guild war
  lanes lock, recruitment posts and moderation commands. A trap channel for spam
  bots: whoever writes there is muted, and an official decides with one button.
- **Releases that announce themselves.** On boot the bot reads `CHANGELOG.md`
  and posts new release notes to `#changelog`, once per version.

The full command list, role tiers and channel map are in
[xyian-bot-project/README.md](xyian-bot-project/README.md).

## How it is built

```
xyian-bot-project/
├── bot.js          Discord client, command router, schedulers (one large file)
├── lib/            logic extracted from bot.js so it can be tested
├── test/           offline tests for lib/, discovered by test/run-all.js
├── data/           live state; a mounted volume in production
├── seeds/          committed snapshot that rehydrates an empty volume; contributors by key, no ids
├── scripts/        maintenance tools: fact sync, audits, answer checks
└── docs/           release guide, knowledge playbook, persona, env reference
```

CommonJS on Node, [discord.js](https://discord.js.org) 14, the OpenAI SDK, [sharp](https://sharp.pixelplumbing.com)
to put the pictures of a vote together, and a small Express server for the health
check. No build step.

A few decisions that shaped the code:

- **The system reasons, not the model.** Production runs a small model that
  picks one of two conflicting facts at random. So the knowledge base is kept
  free of contradictions by tests, prompts are rendered by code in
  `lib/prompt.js` and `lib/knowledge-render.js`, and messages that are not
  questions never reach the model (`lib/arch-ai-intake.js`).
- **One source for anything stated twice.** Guild power minimums, and what
  happens when you apply, appear in channel posts, the welcome DM and the bot's answers. They live in
  `lib/guild-requirements.js`, and a test fails if any surface drifts.
- **State survives redeploys.** Railway redeploys often. Anything that matters
  is written atomically through `lib/state-store.js` to the data volume.
- **bot.js is a monolith, and shrinking.** The pattern for new or risky logic
  is a module in `lib/` with a test in `test/`.

[CLAUDE.md](CLAUDE.md) records the working rules and the incidents behind them.

## Run it locally

The bot is written for one Discord server: channel and role IDs are in the
code. To run your own copy you need a Discord application and a server. The bot
posts with its own token; there are no channel webhooks.

```bash
nvm use                       # the Node version in .nvmrc
npm ci
cp xyian-bot-project/.env.example .env
# fill in .env, then:
npm start
```

`npm start` reads `.env` from the repo root. The maintenance scripts read
`xyian-bot-project/.env` and also need `GUILD_ID`. The variables, channel IDs
and feature flags are described in
[docs/ENV-AND-CHANNELS.md](xyian-bot-project/docs/ENV-AND-CHANNELS.md).

Without `OPENAI_API_KEY` the bot starts with Q&A switched off; everything else
works. Without `VOTE_PAGES_URL` and `VOTE_PAGES_SITE` picture votes have no web
page to share; the program that makes those pages is not part of this repo.
Without `CONTRIBUTORS` it does not credit the contributions in
`seeds/suggestions.json` to anybody: this repo names contributors by key only.

## Tests and CI

```bash
npm test                               # every xyian-bot-project/test/*.test.js
node --check xyian-bot-project/bot.js  # syntax check for the large file
```

The suite is offline and free: it makes no Discord or OpenAI calls. GitHub
Actions runs both commands on every pull request and every push to `development` or `production`
([test.yml](.github/workflows/test.yml)).

One check is deliberately outside CI. `scripts/answer-check.js` asks the real
model real questions and asserts on the answers. It costs money and takes about
15 minutes, so it runs by hand before any change to the knowledge base or a prompt.

## Releases and deploys

Work merges into `development`, the default branch. A release is a merge of `development` into
`production`. Railway deploys every push to `production` and probes `GET /health`. How it builds, starts
and restarts the bot stands in the service's settings:
[docs/ENV-AND-CHANNELS.md](xyian-bot-project/docs/ENV-AND-CHANNELS.md#railway-settings).

`xyian-bot-project/CHANGELOG.md` is the only version source. A release is a new
`## [x.y.z]` section at the top of that file; `package.json` carries no version.
The steps are in
[docs/RELEASE-GUIDE.md](xyian-bot-project/docs/RELEASE-GUIDE.md).

## Contributing game knowledge

You do not need to open a pull request. Join the server, react for AI access,
and use `!suggest <what you know>` in `#arch-ai`. A moderator reviews it, and
you are credited on the contributor leaderboard.

## License

[MIT](LICENSE)
