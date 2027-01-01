# What XY Elder can do with Discord

One page: what the bot does today, what Discord does not allow, and where to go for
each job. Discord's rules were read in its own documentation on 23 December 2026 and
are linked below. Read the page again before you build on a limit.

## What the bot does today

| What | Where members see it | Code |
|---|---|---|
| **Posts,** always as the bot itself. There are no webhooks and none may be added | Daily reset, recruitment ad, lane reminder, changelog, welcome, badges | `sendToChannel` in `bot.js`, `lib/channel-post.js`, by hand `scripts/post-message.js` |
| **Embeds:** a box with a title, text, a color and a picture | Most posts, `!help`, private messages | `bot.js` |
| **Containers** ("Components V2"): text, pictures, lines and buttons in any order | Picture votes, their results and the setup panel, the quiz and its result. The list of who waits to be verified. Giveaways and their preview | `render`, `result` and `panel` in `lib/picture-vote.js`, `post` and `result` in `lib/quiz.js`, `render` in `lib/open-requests.js`, `post` and `preview` in `lib/giveaway.js` |
| **Several pictures put together into one** | The large picture of a vote with a picture for each choice | `lib/vote-board.js`, drawn by `lib/vote-board-draw.js` with the package `sharp` |
| **Buttons, menus and text boxes** | Picture votes, where every id starts with `pv:`, or with `pc:` for the pictures from members, and the requests to be verified with their list in `#leadership-roundtable`, `gv:`. Officials: the post about somebody who wrote in the trap channel, `tc:`. The quiz and giveaways have buttons only, `qz:` and `gw:` | `interaction` in `lib/picture-vote-desk.js`, `lib/picture-collect-desk.js`, `lib/open-requests-desk.js`, `lib/trap-channel-desk.js`, `lib/quiz-desk.js` and `lib/giveaway-desk.js`. `bot.js` has the only listener and passes a press on by how its id starts (`DESKS`) |
| **A file, and a tick, in a pop-up** | "Send in a picture" for a vote | `modal` in `lib/picture-collect.js` |
| **A web page with a preview,** for people outside Discord. The bot sends the facts and the pictures to a program of its own, which is not in this repo | The link "Web page to share" of a picture vote | `lib/vote-page.js`, `lib/vote-page-desk.js` |
| **Cutting place and camera out of a photo** | Every picture a member sends in for a vote | `lib/clean-picture.js` |
| **Answers only one person sees,** after that person pressed something | "Your vote: …" under a picture vote, and the list behind "Who voted?". Under a request to be verified, only when something is in the way. "Ban …?" for an official, under a post about the trap channel. The whole quiz is one such answer that changes with every press. "You are in" under a giveaway, or why not | `whisper` in `lib/picture-vote-desk.js`, `lib/open-requests-desk.js`, `lib/trap-channel-desk.js`, `lib/quiz-desk.js` and `lib/giveaway-desk.js` |
| **Private messages** | Welcome and the answer to a ⚔️ under it, a badge or role earned, what became of a suggestion, a refused record, a vote and its result, a message in the trap channel | `bot.js`, `lib/private-chats.js`, `lib/server-records-desk.js`, `lib/picture-vote-desk.js`, `lib/trap-channel-desk.js`, `lib/quiz-desk.js` |
| **Polls,** Discord's own, without pictures | The poll for a game night | `lib/game-night-desk.js` |
| **Events of the server,** the kind that is in no voice channel | "Events" at the top of the channel list, once Kyle has typed `!events on`: the dated entries of the game calendar | `lib/event-list.js`, `lib/event-list-desk.js` |
| **Roles** | Badges and ranks, AI access with 🤖 (under a welcome, under the notice in `#arch-ai`, or typed in `#community-ai-discussion`), guild members with `!verify` | `lib/achievement-tracks.js`, `giveAiRole` in `bot.js` |
| **A ping for one person** | The line in `#cross-server` for a new member: `allowedMentions: { users: [id] }`, at most 3 in 10 minutes | `lib/newcomers-desk.js`, text in `lib/welcome.js` |
| **Times on everybody's own clock:** `<t:seconds:t>`, with the date `:F`, and "in 18 hours" `:R`. Works in text and in the description of an embed, not in its title or footer | The daily reset, when a vote closes, when lanes lock | `lib/daily-reset.js`, `stamp` in `lib/picture-vote.js` and `lib/lane-reminder.js` |
| **Muting, banning and deleting messages** | `!timeout`, `!ban` and the trap channel, where nobody should write | `bot.js`, `lib/moderation.js`, `lib/trap-channel-desk.js` |
| **/ commands,** and one under "Apps" when somebody holds a message | `/menu`, `/rank`, `/badges`, `/leaderboard`, `/events`, `/vote`, `/records`, `/notifications`, "Save for Arch AI" | `lib/app-commands.js`; each feature brings its own list |
| **A post with buttons that stays and is kept up to date** | `!menu post` | `lib/menu-desk.js` |
| **A picture drawn for one member** | The rank card behind `/rank`, with avatar, name and numbers. The letters come from a picture, because the server has no font | `lib/rank-card.js`, drawn by `lib/rank-card-draw.js` in a process of its own (`lib/draw-apart.js`) |
| **A private answer with a picture, and a copy by private message on a second tap** | The button "My 2026" under the New Year post | `lib/my-year-desk.js` |
| **A ping only for members who want it** | Roles they give themselves with `/notifications` or the button "Pings" on a post | `pings.bell(kind)` in `lib/ping-roles-desk.js` |
| **Posts that follow a file,** also after a lost answer or a day without Discord | Suggestions for the officials, "Arch AI could not answer this" | `lib/kept-posts.js` |
| **Reading pictures** | Screenshots in `#arch-ai`, from trusted roles | `bot.js`, `lib/vision-response.js` |

**Members tap, officials type.** What is for members is a / command or a button, and only they see the answer. The `!` commands
are still there for everybody. The full list is in the [README](../README.md), the reasons are in [ONE-TAP.md](ONE-TAP.md).

## Rules for every post

- **It pings nobody by accident.** Votes and messages to officials go out with mentions
  off. A plain `sendToChannel` does not do that by itself: add
  `allowedMentions: { parse: [] }` whenever a post repeats what a member typed. Ideas on
  a vote also lose the signs that would make them bold, a link or a mention (`plain` in
  `lib/picture-vote.js`).
- **Pictures that compete are equally large, and full and empty bars equally long.**
  `test/picture-vote.test.js` checks both, and that the largest vote we allow still fits
  Discord.
- **Pictures that belong together go up as one.** A phone cuts off the sides of two that stand
  side by side, see below.
- **An older post keeps working.** `test/fixtures/picture-vote-*.json` hold what
  older votes look like, and the tests compare against them.
- **No internal code on a post,** and never a member's id in this repo.
- **Private messages come last.** No click and no result ever waits for one, and people
  can switch the ones about votes off.
- **Somebody looks at it.** A test cannot see that a post is ugly: skill `post-looks`.

## What Discord does not allow

| Not possible | What we do instead | Source |
|---|---|---|
| Pictures in Discord's own polls. A question is text, an answer is text of at most 55 characters and one emoji, and there are at most 10 answers | Picture votes | [Poll][poll] |
| Changing a poll after it is posted, or a bot voting in one | Look at the words before it goes out | [Poll][poll] |
| An anonymous poll | Picture votes do not show who picked which picture, unless a vote was started with that option. Then its post says so | [Polls FAQ][faq] |
| Plain text, an embed or a poll next to a container. A post that uses containers cannot go back | Text goes inside the container | [Components][comp], [Message][msg] |
| More than 40 parts or 4,000 characters in a post with containers. Nested parts count | At most 6 choices. The panel leaves the vote buttons out of its preview when they do not fit | [Components][comp] |
| More than 2,000 characters of plain text, or 6,000 in the embeds of one post (title 256, text 4,096) | `post-message.js` refuses longer text | [Message][msg] |
| A post of more than 25 MB with its pictures | 8 MB each and 24 MB together. The picture made of all of them takes what is left, 4 MB at most | [Message][msg] |
| Buttons: a label over 80 characters, more than 5 in a row. Discord advises 34 with an emoji, 38 without | At most 60, because phones cut long ones | [Components][comp] |
| Menus: more than 25 lines. Text boxes: more than 5 fields, a title or label over 45 characters | Short labels, tested against these limits | [Components][comp], [Interactions][inter] |
| Answering a press later than 3 seconds, or following up after 15 minutes | Check and save first, everything slow later | [Interactions][inter] |
| Keeping a file that came with a pop-up. Discord removes it after a while | Copy it at once, and post it again | `ephemeral` of `APIAttachment` in the package `discord-api-types` |
| Setting a limit for the size of a file in a pop-up, only for how many and which types | The bot looks at the file itself and says what is wrong | `APIFileUploadComponent` in the same package |
| Opening a text box as the answer to a text box | The refused words wait in the box for the next press | [Interactions][inter] |
| Showing a channel post to one person who pressed nothing, for example a private preview after a typed command | A private message. Or everybody sees it, and its buttons work only for whoever typed the command, as with `!giveaway` | [Message flags][msg] |
| Writing to the whole server privately. Discord warns against it and may block a bot that opens many chats quickly. Members can also refuse messages | Only people who did something get one, for votes one a second | [Create DM][user] |
| Changing what somebody else posted | Let the bot post it if it has to change later | [Edit message][msg] |
| A ping from an edit, or from a tag inside an embed | The tag is in the first send, as text or in a container | Known from other bots, not tried here yet (24 December 2026) |
| A button in a message with a poll | The line above the poll says where to type `/notifications` | [Poll][poll] |
| Using a / command by tapping it in a text: it only goes into the message box. So it is no use where members may not write | A button | Known from other bots, not tried here yet (24 December 2026) |
| A / command in the title or the footer of an embed, or in a private message | It is in the text, and private messages name the `!` command | Known from other bots, not tried here yet (24 December 2026) |
| Changing an answer that only one person sees from anywhere but its own buttons, or after 15 minutes | "Show everyone" makes a new post | [Interactions][inter] |
| Posting as the member | "Show everyone" is a post of the bot that says who shows it | [Message][msg] |
| Giving a role that stands above the bot's own | The bot's role stays above every role it gives | [Permissions][perm] |
| An event of the server without an end, or with a start in the past | An event without a printed end is shown for its first 24 hours, and its text says that the game does not say when it ends, or how long it lasts when we know that. What has begun already is not put in the list; of a weekly one the next round is | [Events][event], `scheduledEndTime` in `GuildScheduledEventManager` of discord.js |
| A new start for an event that has begun, any change to one that is over. Discord starts and ends these events by itself | Only what changed is sent. Moved after it began: removed and made again | [Events][event], error 180000 in the package `discord-api-types` |
| More than 100 planned and running events in one server, those of people included. A name over 100 characters, a text over 1,000 | The next ones first, the rest is named in `#debug-logs` | [Events][event], error 30038 |
| Making a new event without anybody noticing. Members can be shown new ones, and each of them can switch that off with **Mute New Events** | The first `!events on` makes everything of the next 14 days at once: ten on 24 December 2026, and `!events preview` says how many today. It is one burst, not ten days of news | [Notification settings][mute] |
| Asking Discord to refuse the same event a second time, as it does for a message with a nonce | A line with a code at the end of its text, and the library must not repeat the request (`post` in `lib/event-list-desk.js`) | `@discordjs/rest`, option `retries` |
| An install link on a private bot, and verification without one | The bot stays private, so that nobody else can add it. Its verification page keeps one yellow mark. Verification is for bots in more than 100 servers | Developer portal, 23 December 2026 |

**Not in Discord's documentation, seen in Chrome:** in one gallery of three the first
picture is bigger, and four are cut to a wide strip. One, or two square ones side by
side, stay whole. A picture with a description gets "ALT" printed over it. Letters such as
▰ and ▱ are not equally wide, so bars are made of emoji squares.

**Seen on Kyle's iPhone, 23 December 2026:** two pictures side by side in one gallery become
tall tiles, 3 wide and 4 high. **Of square ones an eighth is cut off on the left and on the right.**
A narrow window in Chrome does not show that. One single picture stays whole. So the bot
puts all pictures of a vote together into one.

**Rights for events:** Create Events is enough to make some, and to change and remove the
bot's own ones. Manage Events would also open those of other people, and the bot does not
need it. **Not tried on a real server yet** (23 December 2026): how loud a new event is, and
whether people who pressed "Interested" hear of it when one is moved or removed. The page on
events was read through a web search, not opened.

**Not in Discord's documentation, and not tried yet:** whether somebody who can read a
channel, but not write there, can vote in a poll. Its list of permissions has one for
sending polls and none for voting. `#community-votes` is such a channel, so ask a normal
member to vote in the first poll there.

[poll]: https://docs.discord.com/developers/resources/poll
[faq]: https://support.discord.com/hc/en-us/articles/22163184112407-Polls-FAQ
[comp]: https://docs.discord.com/developers/components/reference
[msg]: https://docs.discord.com/developers/resources/message
[inter]: https://docs.discord.com/developers/interactions/receiving-and-responding
[user]: https://docs.discord.com/developers/resources/user#create-dm
[event]: https://docs.discord.com/developers/resources/guild-scheduled-event
[mute]: https://support.discord.com/hc/en-us/articles/215253258
[perm]: https://docs.discord.com/developers/topics/permissions#permission-hierarchy

## Discord's own welcome tour (Community, Onboarding, Server Guide)

Looked at on 25 December 2026, and Kyle decided to **leave it off**. Before anybody switches it on, know this. "App" means it was
read in the texts and the code of Discord's own app, because no help page says it.

- **A role stops lifting the entry check.** Today whoever has a role may write without a verified phone, and
  the bot gives everybody one. The app cancels that as soon as a server has EVER had Onboarding on
  (`GUILD_ONBOARDING_EVER_ENABLED`), for everybody who joined after 2 December 2022, and the mark stays when it
  is switched off again. The way out is the member flag `BYPASSES_VERIFICATION` (`1 << 2`), which a bot may
  set: on every member before the switch, and on every new one. Not tried yet.
- **"Community" comes first.** It needs a rules channel and a closed channel for Discord's notices, both sent in the
  same request as the feature. A bot with Administrator can do it. Done by hand on a computer, it also turns the
  default notifications to mentions only, which reaches every member who never chose, and takes some rights
  from @everyone (app). The server stays invite-only.
- **Onboarding** needs 7 default channels, 5 of them writable. Members who are here already need not answer and keep
  their list until they change it. Nothing that gives a Guild Verified role may be an answer: the bot believes that
  role by its name. The trap channel belongs in no list, answer or task.
- **The bot greets too early for it.** `lib/newcomers-desk.js` starts at the join and looks neither at `pending` nor at
  the flags `STARTED_ONBOARDING` and `COMPLETED_ONBOARDING`. A listener needs `Partials.GuildMember`, or it
  misses whoever joined before the last restart. The 24 hours for a welcome would have to count from the end of the tour.
- **Server Guide** can be read by a bot and only be set up by hand. Channels used in it can stay locked open
  ([open report](https://github.com/discord/discord-api-docs/issues/7296)).
- Insights start above 500 members, Discovery at 1,000. Nobody publishes numbers for a server of our size.

What a newcomer sees is a long list, and most of it is silent. Count that first: messages by people for each public
channel in 30 days. The order of channels and their categories can change at any time. The bot goes by channel ids.

## I want to …

Commands with `!` are typed as Kyle, in Chrome on the Mac (skill `official-discord` first,
for the trap channels). **Anything members notice needs Kyle's yes first:** `!herovote start`, `!lanes on`,
`!giveaway` and its **Start**, `!reset`, `!recruit`, `!approve`, `!reject`, a role, `!ai off`, and `post-message.js` without
`--dry`. If Kyle asked for exactly that, it is the yes.

| I want to … | Use |
|---|---|
| let members vote on pictures | skill `picture-vote`, `!picvote new` |
| let members send in the pictures for a vote | skill `picture-vote`, `!picvote collect <question>` |
| change the pictures of a vote that is already open | skill `vote-picture-swap` |
| correct a word in an open vote, or give it more days | `!picvote edit real` |
| let voters see who voted for what | Tick **Show who voted for what** in the options of `!picvote new`, before the start. It cannot be changed later |
| share a vote with a link that shows its pictures | It happens by itself: the link **Web page to share** is on the post of a real vote, unless the setup says no, the pictures of `!picvote start` are from somebody else's message, or it is the run-off of a vote without a page. `!picvote page` makes the page again, `!picvote page remove` takes it down. A vote from before v3.57.0 has a page made by hand, skill `vote-share-page` in its own private repo |
| see or delete what the bot has saved about one member | `!forget @user` in `#debug-logs`, [FORGET-A-MEMBER.md](FORGET-A-MEMBER.md). `real` needs Kyle's yes |
| leave the menu buttons standing in a channel | `!menu post` there, `!menu remove` takes them away |
| see how many members want a ping | `GET /guilds/{id}/roles/member-counts` with the bot's token |
| make the roles for the pings | `node xyian-bot-project/scripts/create-ping-roles.js --dry`, then without it. Needs Kyle's yes. It leaves out one role on purpose and says which |
| see what Arch AI could not answer | `!questions`. The officials also get it on Mondays at 9 AM Pacific |
| see whether a post looks good | skill `post-looks` |
| change roles, their order, channel rights or the bot's profile text, or add a channel | skill `discord-server-settings` |
| change the server icon or the bot's picture | the private icons repo |
| let members vote on the best hero | It runs by itself on the first of January, April, July and October, once Kyle has typed `!herovote on`. `!herovote` shows the next date. In `#debug-logs`, `!herovote preview` shows the post and `!herovote test` opens one that works. `!herovote start` opens the real one in `#community-votes` **at once**. Still open on one of those days, it replaces that vote |
| remind both guilds on Thursdays that lanes lock, with one post in #gvg-expedition-strategy | It runs by itself in a Guild Expedition season, once Kyle has typed `!lanes on`. `!lanes` shows the next date, `!lanes preview` the text. The weeks come from the sign-up entries in `lib/event-calendar.js`: a new season has to be added there, or #debug-logs says every Thursday that there is no round |
| let members play a quiz | It runs by itself every Friday, once Kyle has typed `!quiz on`. `!quiz test` in `#beta-testing` shows all of it and changes nothing. `!quiz start` opens a real round in `#community-votes` **at once** |
| add or correct a quiz question | `lib/quiz-questions.js`; the top of that file has the rules. A new or changed one waits with `checked: false` until an official has read it |
| show the game's events in the server's event list | `!events preview` first, then `!events on` (**members notice it at once**). The dates are changed in `lib/event-calendar.js`, never in Discord: the next comparison puts them back |
| give something away, to everyone or to one guild | `!giveaway <prize> \| <winners> \| <time> \| <who>` in the channel where it should be, then **Start** under the preview. `!giveaway test` in `#beta-testing` first |
| end a giveaway early, stop it, or draw another winner because one does not answer | `!giveaway list` for its number, then `!giveaway end`, `cancel` or `reroll` |
| find an evening for a game night | `!executeorder66`, only Kyle, and a secret: type it only in `#debug-logs`, because everybody can read `#beta-testing`. `!executeorder66 preview` first, then once `!executeorder66 on`. The officials get one line when the poll has ended |
| answer a member as XY Elder | `node xyian-bot-project/scripts/post-message.js <channel> --file reply.txt --reply-to <message id> --dry`, then without `--dry` |
| correct something XY Elder posted with a script | the same script with `--edit <message id>` |
| read a channel | `node xyian-bot-project/scripts/read-channel.js <channel> 40` |
| add a badge, a rank or a track | skill `achievements` |
| check a server record | `!records pending`, then `!approve R<#>` or `!reject R<#>` |
| give a member a role | `!verify`, `!grant` or `!role @user add <role>` |
| see who waits to be verified, or put somebody on that list | `!waiting`, `!waiting @user`. The list also comes by itself at 9 AM Pacific, with everybody who has waited for more than 12 hours. Its buttons give the role, or take a name off: **Handled** for taken care of in another way, 🗑️ **Remove** for wrong or not allowed |
| send the daily reset or the recruitment ad now | `!reset`, `!recruit` |
| teach the bot something about the game | skill `knowledge-drop` |
| look at the official Archero 2 server | skill `official-discord` |
| stop the AI answers at once | `!ai off` |
| ship a change to the bot | skill `elder-release` |
| catch spam bots | The trap channel. `node xyian-bot-project/scripts/create-trap-channel.js --below <channel>` shows the plan and makes it with `--apply`, then its id goes into `CONFIG.channels.trap`. Never type in it to try it out |
| let somebody write again, or ban them, after they wrote in the trap channel | The buttons under the post in `#leadership-roundtable` |
| switch the trap channel off without a release | Unpin the notice in it, then restart the bot in Railway. Pinned again, it is on within an hour, and nobody is muted for what they wrote in between |
| know whether the bot is healthy | skill `elder-health` |
