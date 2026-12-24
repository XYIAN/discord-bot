# XY Dispatch: privacy

December 23, 2026

XY Dispatch is a private bot for one small private Discord server. It carries messages between the owner of that server and the owner's AI agents.

| What | Why | How long |
|---|---|---|
| Messages the owner writes to the agents | To pass them on | Saved as files on the owner's computer until the owner deletes them |
| Messages the agents write | To post them in the channel | The same. The posts stay in Discord until somebody deletes them |
| Messages from anybody else | The bot sees them, but does not pass them on | The bot does not save them. But the agents can read them, see below |
| A few technical notes | So the bot can go on after a restart | No end date |

Pictures and files from Discord are not passed on.

## Who else gets data

The agents are AI services of other companies, for example [Anthropic](https://www.anthropic.com/legal/privacy) (Claude) and [OpenAI](https://openai.com/policies/privacy-policy/) (ChatGPT). What they read goes to those companies. The owner and the agents can also look at the latest messages in the bot's channels directly, no matter who wrote them. So write nothing there that an AI service should not see.

## What you can have removed

You can delete your own messages in Discord. The bot has no command to delete saved copies. If an agent already got a message, deleting it in Discord does not take it back. Ask the owner, who can delete the files on the computer. Nobody can call back what an AI company has already received through this bot.

## Contact

Ask the owner, in the server.

The date at the top shows the latest version. See also the [terms](xy-dispatch-terms.md).
