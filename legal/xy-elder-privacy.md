# XY Elder: privacy

Latest version: January 1, 2027 · [Terms](xy-elder-terms.md)

XY Elder is the bot of the ARCH2 Addicts Discord server. It sees the messages in channels it can open. In your private chat with it, it sees the buttons you press and the reactions you add. Sometimes it looks through the messages there to find one of its own, or reads the one you put a ⚔️ on. It does not save what you write there. It keeps this ("id" is your Discord account's number):

| What | Why | How long |
|---|---|---|
| Id, username, badges, first and last activity, counts (messages, active days, replies, pictures, reactions, thanks, AI questions and more), some per channel group, some for the year 2027 alone. Not the texts | Badges, ranks, Member of the Month | No end date |
| When you join: your id, the time, and whether you wrote something since. Not what you wrote | To welcome you once, and to count how many new members stay | 7 days. After that only the numbers, without ids |
| Your name and picture in the server, on your rank card | To draw the card when somebody looks up your rank, or when you reach a new one | 5 minutes, in memory only. The posts with the card stay |
| If you won one of the six awards of 2026: your id, your place and your number | For the post with the winners in #achievements, and for your badges | No end date |
| The button "My 2026": your id and up to three of your numbers of 2026 | To draw your card when you tap it. Only you see it, and you get a private message only if you ask for the copy | Until January 31, 2027. The drawn card, with your name and picture: 5 minutes, in memory only. The bot's owner keeps a private record of 2026 outside the bot, with no end date: the cards of the New Year night, and the names, ids, counts and awards of 2026. Ask an official and you are taken out of it |
| Your last 3 messages to the AI, with answers | For follow-up questions | Used for 10 minutes. In memory only, gone after a restart |
| Your request to be verified (⚔️, or an official puts you on the list): your id, when you asked, who put you on the list, who answered it, how and when | So that nobody waits without an answer | Until it is answered, and then 30 days |
| Rated answers (👍 or 👎): id and username of who rated, the question and the start of the answer. Not who asked | To improve answers, and to see who helps with that | The newest 500 |
| Suggestions, facts and opinions from you or your screenshot, with username, often id and a screenshot link | Facts for the bot's answers, credit for you | No end date, also if turned down |
| A message of yours that somebody saved for Arch AI: the words, your username and id, a link to it, and who saved it. The bot tells you under your message | The same as a suggestion | The same. If you press "Please don't use it" there, your words go. Your name and the link stay, so that nobody saves it again |
| A question that the AI could not answer: its words, and how often and when it was asked. Not who asked | So that officials can add the answer | Until 30 days after it was last asked |
| Your picks in the hero vote, with your id. A hero you type yourself is shown on the post with your name | To count them, and so that you can change them | Until the vote closes. Then your name is taken off the post, and only the heroes and their number of votes are kept |
| Your pick in a picture vote | To count it, and to show it if the post of the vote says so | Until the vote closes. If the post says that it shows who voted for what: the last 200 votes, and the last 5 test votes. The bot's private message still names it |
| Ideas typed in a vote, with your id | Shown to everyone | The last 200 votes |
| A picture you send in for a vote, its name, your id, and how many you sent | So the officials can pick some for the vote | Until that vote starts, or 7 days after the last day for sending one in. Picked ones and their names are in the vote for everyone to see, and maybe on its public web page, both without your id. That page has no end date |
| Your internet address, if you open the web page of a vote | So that nobody can use up all its traffic | Until midnight UTC. In memory only, never in a file |
| If you write in the trap channel, where nobody should write: id, when, how it ended and which official decided. What you wrote only until the officials have it | To mute spam bots and let officials decide | 30 days after it ended |
| The quiz: id, username and your answers | To show you how you did, and for the result | Your answers until the quiz closes. After that only how many you had right, for the last 52 quizzes. How many you finished, had all right and won: no end date |
| That you entered a giveaway: your id. If you win, that too. If you started one: your id | To draw the winners, and to tell them who to write to | Until you take your entry back, the giveaway is cancelled, or 7 days after the draw. A preview that nobody started: one day. The post that names the winners and who started it stays |
| Server records: id, username, result, link to your message. Not the picture | The record board | No end date, also if turned down |

For about an hour it remembers who wrote which message where, without the text, so that it can delete spam. This is in memory only, gone after a restart.

It also keeps small helper lists, for example who switched off vote messages, who thanked whom lately, and who got the last 500 welcome messages and asked there to be verified.

## Who else gets data

- **Everyone in the server** can look up your badges, counts and records, and the bot posts new ones. If the post of a picture vote says so, they can also see who voted for what. The result of a quiz shows who played and how many answers each one had right, not which ones they picked. A giveaway shows how many entered and who won, not who else entered.
- **Everyone on the web** can see the page of a picture vote, if it has one: the question, the pictures with their names, until when it is open, and in the end who won and the numbers. Never who voted, and never what somebody typed. The page has no end date: it stays until it is taken down. If your picture can get there, you read that before you send it in. If you did not read that, an official has to ask you first.
- **OpenAI** ([privacy](https://openai.com/policies/privacy-policy/), [data use](https://developers.openai.com/api/docs/guides/your-data)) writes the answers. If you have the AI role, it gets what you write in the AI channel, question or not, and screenshots you may send. It gets no commands, and no replies to other members unless you tag the bot. The bot does not add your name or id, but names and tags you type go along, and some facts name who shared them. The bot asks OpenAI not to store the conversation. OpenAI can still keep it for up to 30 days to check for abuse. The bot does not train an AI with your messages.
- **Railway** ([privacy](https://railway.com/legal/privacy)) runs the bot and the web pages of votes, and holds the bot's files and logs, which can contain usernames, ids and the start of a question. When you open such a page, it goes through Railway, which sees your internet address.
- **GitHub:** accepted facts can go into the bot's public code, with your username. So can messages to the AI, as tests, sometimes with a username.
- **Staff channels** get what somebody wrote in the trap channel (the first 300 characters), suggestions, questions the AI could not answer (without who asked), records, pictures sent in for a vote, joins, guild verification requests, role changes, refused commands, bans, errors and a weekly facts and suggestions backup, with usernames and ids. Once a week they also get how many people joined, wrote something and left, as numbers only. These posts stay, except the ones with questions and the ones with pictures for a vote. If an official refuses a picture, a line with its name and your id stays.
- **The bot's owner** reads channels through the bot to improve it, with AI tools such as Claude from Anthropic ([privacy](https://www.anthropic.com/legal/privacy)). They get those messages, with usernames.

## Removing or correcting data

**Ask an official, and the bot's owner deletes or corrects what the bot saved about you.** Your badges, records and the roles the bot gave you for them go with it. So does a request for a guild role that nobody has answered yet, and so do your answers in a quiz that is open and your entry in a giveaway: you cannot win it any more. This works for people who left, too.

- **What stays:** accepted facts, opinions, suggestions and ratings, without your name. If your name is inside the words of one, or of a question that the AI could not answer, it is taken out by hand. A pick in an open vote, until the vote closes. If you switched off vote messages, that too. How many questions you had right in a closed quiz, without your name. If you joined less than 7 days before, the numbers of new members count you, without your id. If you wrote in the trap channel, what the bot keeps about that can be deleted once an official has decided, at the latest after 7 days. If you entered a giveaway that is drawn already, the number of people who entered still counts you, without your id. If you started one that is still open, a code made from your id stays until the draw, because you cannot win it.
- **After that the bot does not count you any more.** For this it keeps a list with your id, the date, and a code made from your username, so that it knows your name again if an old backup brings it back. When you thank somebody, a code made from your id is kept for about two days, so that they get one point a day for it. If you want to be counted again, tell an official. You then start at zero.
- **What you do later is saved like anybody's,** for example if you send a suggestion or ask for a guild role. If you join again, the bot welcomes you once more. For that it keeps your id and the time for 7 days, but not whether you write something. Like everybody, you are then also on the list of who got the last 500 welcome messages, with id and username. If you play the quiz again, its result shows you like everybody else, but as long as the bot does not count you, it gives you no badge.

Some things you can do yourself or get done faster:

- **Vote messages:** press "No more vote messages" under one.
- **Pings:** type `/notifications` and pick what you want. The bot does not save this. Each ping is a role, so Discord keeps it until you turn it off, and others can see it on your profile.
- **A giveaway:** press **Enter** again while it is open, and take your entry back.
- **A message saved for Arch AI:** press **Please don't use it** under what the bot wrote to you there. That works until an official has added it.
- **Vote ideas, pictures for a vote, single facts, opinions or records:** ask an official. Some facts need the bot's owner. The suggestion behind a fact and the bot's note of a removed record stay. An official can also take down the web page of a vote, and the bot's owner that of a vote from before the last 200 votes. People who saw it before can have a copy, and other apps keep the preview they made.

Not reached by this: most of the bot's posts, the web pages of votes, its private messages, backups in a staff channel, logs, and the public code on GitHub with its older versions. Names in there have to be taken out by hand. As long as something of yours is in there, the bot's settings also keep your id and username, to know whose it is. Deleting a message or leaving the server does not remove what the bot saved.

## Contact

Ask an official, or [open a GitHub issue](https://github.com/XYIAN/discord-bot/issues). Issues are public: write only that it is about your data.
