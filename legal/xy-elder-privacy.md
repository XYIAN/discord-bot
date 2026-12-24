# XY Elder: privacy

Latest version: December 23, 2026 · [Terms](xy-elder-terms.md)

XY Elder is the bot of the ARCH2 Addicts Discord server. It sees the messages in channels it can open, and keeps this ("id" is your Discord account's number):

| What | Why | How long |
|---|---|---|
| Id, username, badges, first and last activity, counts (messages, active days, replies, pictures, reactions, thanks, AI questions and more), some per channel group. Not the texts | Badges, ranks, Member of the Month | No end date |
| Your last 3 messages to the AI, with answers | For follow-up questions | Used for 10 minutes. In memory only, gone after a restart |
| Rated answers (👍 or 👎): the question and the start of the answer. Not who asked or rated | To improve answers | The newest 500 |
| Suggestions, facts and opinions from you or your screenshot, with username, often id and a screenshot link | Facts for the bot's answers, credit for you | No end date, also if turned down |
| Your pick in a picture vote | To count it | Until the vote closes. The bot's private message still names it |
| Ideas typed in a vote, with your id | Shown to everyone | The last 200 votes |
| Server records: id, username, result, link to your message. Not the picture | The record board | No end date, also if turned down |

It also keeps small helper lists, for example who switched off vote messages and who thanked whom lately.

## Who else gets data

- **Everyone in the server** can look up your badges, counts and records, and the bot posts new ones.
- **OpenAI** ([privacy](https://openai.com/policies/privacy-policy/), [data use](https://developers.openai.com/api/docs/guides/your-data)) writes the answers. If you have the AI role, it gets what you write in the AI channel, question or not, and screenshots you may send. It gets no commands, and no replies to other members unless you tag the bot. The bot does not add your name or id, but names and tags you type go along, and some facts name who shared them. The bot asks OpenAI not to store the conversation. OpenAI can still keep it for up to 30 days to check for abuse. The bot does not train an AI with your messages.
- **Railway** ([privacy](https://railway.com/legal/privacy)) runs the bot and holds its files and logs, which can contain usernames, ids and the start of a question.
- **GitHub:** accepted facts can go into the bot's public code, with your username. So can messages to the AI, as tests, sometimes with a username.
- **Staff channels** get suggestions, records, joins, role changes, refused commands, bans, errors and a weekly facts and suggestions backup, with usernames and ids. These posts stay.
- **The bot's owner** reads channels through the bot to improve it, with AI tools such as Claude from Anthropic ([privacy](https://www.anthropic.com/legal/privacy)). They get those messages, with usernames.

## Removing or correcting data

**Ask an official, and the bot's owner deletes or corrects what the bot saved about you.** Your badges, records and the roles the bot gave you for them go with it. This works for people who left, too.

- **What stays:** accepted facts, opinions, suggestions and ratings, without your name. If your name is inside the words of one, it is taken out by hand. A pick in an open vote, until the vote closes. If you switched off vote messages, that too.
- **After that the bot does not count you any more.** For this it keeps a list with your id, the date, and a code made from your username, so that it knows your name again if an old backup brings it back. If you want to be counted again, tell an official. You then start at zero.
- **What you do later is saved like anybody's,** for example if you join again or send a suggestion.

Some things you can do yourself or get done faster:

- **Vote messages:** press "No more vote messages" under one.
- **One vote idea, fact, opinion or record:** ask an official. Some facts need the bot's owner. The suggestion behind a fact and the bot's note of a removed record stay.

Not reached by this: the bot's posts and private messages, backups in a staff channel, logs, and the public code on GitHub with its older versions. Names in there have to be taken out by hand. As long as something of yours is in there, the bot's settings also keep your id and username, to know whose it is. Deleting a message or leaving the server does not remove what the bot saved.

## Contact

Ask an official, or [open a GitHub issue](https://github.com/XYIAN/discord-bot/issues). Issues are public: write only that it is about your data.
