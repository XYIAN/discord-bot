# Docs index

Everything written down about the bot. Start with the row that matches what you
are about to do. The repo's working rules are in [`CLAUDE.md`](../../CLAUDE.md),
which also lists the project skills in `.claude/skills/`: short procedures for
running a session, splitting work, a knowledge drop, a release, a health check and
the work on Discord itself. Each one points back at the doc here that owns the detail.

## Running and shipping

| Doc | Read it when |
|---|---|
| [RELEASE-GUIDE.md](RELEASE-GUIDE.md) | You are about to merge, or a deploy has gone wrong. Every merge to `main` is a production deploy |
| [OFFICIAL-DISCORD.md](OFFICIAL-DISCORD.md) | You are about to open the official Archero 2 server, or any Discord server in Chrome. Lists its channels and the ones that ban you for posting ([trap list](discord-trap-channels.csv)) |
| [DISCORD-TOOLKIT.md](DISCORD-TOOLKIT.md) | You want something from Discord: what the bot can do there today, what Discord does not allow, and which skill or command does which job |
| [ENV-AND-CHANNELS.md](ENV-AND-CHANNELS.md) | You need an environment variable, a channel ID, a role, or a feature flag |
| [FORGET-A-MEMBER.md](FORGET-A-MEMBER.md) | A member asks what the bot has saved about them, or wants it deleted. Also when a new file of the bot has something about members in it |
| [coding-standards/debugging.md](coding-standards/debugging.md) | You want to see what the live bot said or did. Read text, not screenshots |
| [../scripts/README.md](../scripts/README.md) | You are looking for a maintenance script |

## Community features

| Doc | Read it when |
|---|---|
| [ACHIEVEMENTS.md](ACHIEVEMENTS.md) | You are adding or retuning a badge, rank, or track |
| [ONE-TAP.md](ONE-TAP.md) | You are changing the menu, the rank card, the pings, the suggestions or the list of open questions |
| [PERSONA.md](PERSONA.md) | You are writing anything in Arch AI's voice |
| [recruitment/](recruitment/) | You need the recruitment copy and its images |
| [brainstorms/dab-corner-gamification.md](brainstorms/dab-corner-gamification.md) | You want the reasoning behind the #dab-corner rules |
| [plans/year-in-review-2026.md](plans/year-in-review-2026.md) | You are building the year in review, the awards for 2026 or the badges for 2027. A plan: nothing in it is built or approved yet |

## Game knowledge

| Doc | Read it when |
|---|---|
| [KNOWLEDGE-DROP-PLAYBOOK.md](KNOWLEDGE-DROP-PLAYBOOK.md) | A game update landed and the bot has to learn it. The full procedure |
| [KNOWLEDGE-GUIDE.md](KNOWLEDGE-GUIDE.md) | You need the format or category for one entry in `knowledge.json` |
| [FACT-SYNC.md](FACT-SYNC.md) | You are pulling members' `!addfact` entries into the repo |
| [ARCH-AI-AUDIT.md](ARCH-AI-AUDIT.md) | You suspect a member's contribution was never credited |
| [game-knowledge/INDEX.md](game-knowledge/INDEX.md) | You want the human-readable source notes and update transcripts |
| [prompts/knowledge-drop-agent.md](prompts/knowledge-drop-agent.md) | You want the copy-paste prompt for a knowledge drop |

## History

| Doc | What it is |
|---|---|
| [RESTART-PLAN.md](RESTART-PLAN.md) | The 2026 rebuild plan. Describes files and commands that no longer exist |
| [../CHANGELOG.md](../CHANGELOG.md) | Every release. The bot reads its version from the top entry |
