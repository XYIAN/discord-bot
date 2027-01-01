# Arch 2 Addicts bot (XY Elder) — agent notes

Discord bot for the **Arch 2 Addicts** community and the **XYIAN OFFICIAL**
guild in **Archero 2** (Habby). CommonJS Node, discord.js v14, deployed on
Railway (auto-deploy from `production`; work merges into `development`, the default branch, and a release is a merge of `development` into `production`). The bot lives in `xyian-bot-project/`.

Sibling project: `../discord-bot-tempest` (Wittle Defender). Newer, TypeScript,
better structured — worth copying *decisions* from, not its architecture.

## Hard rules

- **No `Co-Authored-By` / `Generated with` trailers in commit messages.** Kyle's
  explicit rule — the deploy notice and #changelog both derive from the commit
  message, so trailers surface to members as noise.
- **Never modify `data/knowledge.json` without explicit review.** It is the live
  knowledge base, it was wiped once by an infrastructure incident, and
  `seeds/knowledge.json` is the committed fallback that rehydrates a fresh
  volume.
- **`CHANGELOG.md` is the version source**, not package.json — the opposite of
  the Tempest bot. `lib/changelog.js` parses it; a release is a new
  `## [x.y.z]` section. Entries may be prose OR bullets (v3.18.1 shipped
  nothing to #changelog because the parser only understood bullets). A start looks for exactly its own version among
  the last 100 messages there, only in posts of the bot (`isPosted()`).
- **Only `screenshots/` directories are gitignored** — `*.png` / `*.jpg` are
  NOT (checked with `git check-ignore`, 2026-09-28). Put every image under a
  `screenshots/` folder and `git add` files by name, never `-A`. The one exception is
  `xyian-bot-project/assets/`: pictures the bot itself posts, so they have to be tracked.
- **Production runs OpenAI `gpt-6-luna`**, named only in `lib/ai-model.js` (the bot,
  `answer-check.js` and `ask.js` all read it). It replaced `gpt-4o-mini` on
  2026-12-22, which OpenAI shuts down on 14 January 2027. It reads our long prompt far
  more reliably, but keep writing facts for a SMALL model: it follows the
  most directive sentence it finds, does not reconcile facts that disagree — it
  picks one — and will not notice that a stale "no data on X" line is outranked
  by fifty facts about X. Every contradiction in `data/knowledge.json` is a
  coin-flip on the answer. The system has to do the reasoning, not the model.

## Skills

Short procedures in `.claude/skills/`. Each points at the doc that owns the
detail; when a step changes, fix the doc.

- `elder-awaken` — start or restart the lead session: read live state, reconcile the local handoff file, report, ask once.
- `elder-threads` — split work across threads, what two threads must not share, and what to do while Kyle is away.
- `elder-thread-reminder` — a one-minute check: is independent work waiting that a thread could be doing?
- `knowledge-drop` — new game facts, from an official notice, screenshots or community advice, to release.
- `elder-release` — ship a version and prove it works. Read it before merging anything to `production`.
- `elder-health` — read-only health check of the bot and the repo.
- `achievements` — add or retune badges, ranks and tracks.
- `official-discord` — read the official Archero 2 server safely. Read it before opening any Discord server in Chrome.
- `picture-vote` — run a vote with pictures from idea to result: test, Kyle's yes, start, intro, close.
- `vote-picture-swap` — exchange the pictures of a vote that is already open, without losing a vote.
- `post-looks` — look at a new or changed bot post in Chrome, wide and as narrow as a phone, before and after its release.
- `discord-server-settings` — change our own server with the bot's token: roles and their order, channel rights, a new channel, the bot's profile text.

What the bot can do on Discord, what Discord does not allow, and which skill or command
does which job: `xyian-bot-project/docs/DISCORD-TOOLKIT.md`.

Open work is tracked in GitHub issues (`gh issue list`). This repo is public, so an issue
holds only what anybody may read: no member names or ids, nothing about private repos.
Put `Closes #<n>` into the pull request that finishes it.

## Commands

- `npm test` — `test/run-all.js` DISCOVERS every `test/*.test.js`. Do not chain
  files by name in package.json; one was written, passed locally and was never
  run for weeks because nobody added it to the `&&` chain.
- `node --check xyian-bot-project/bot.js` — bot.js is a large single file; check
  syntax before committing.
- **CI** — `.github/workflows/test.yml` runs both of the above on every push to
  `development` or `production` and on PRs (`gh run list` to read it). It does NOT gate the deploy by
  itself: Railway deploys a push to `production` regardless unless "Wait for CI" is enabled on
  the service. A red run on `production` means the bot is already running it.
- `node xyian-bot-project/scripts/answer-check.js` — asks the REAL model the real
  questions and asserts on the ANSWER. Needs `OPENAI_API_KEY`, ~$2.35 and ~21
  minutes for 232 cases (it paces itself under the 2M/min token limit) — run
  it in the background and read the log. **Run it before
  shipping any change to `data/knowledge.json` or to a prompt.** Every other
  test checks what was RENDERED into the prompt; only this checks what the bot
  SAYS, and it has already caught four defects the render tests passed clean.
- **Knowledge changes go through a fragment**, never by hand-editing the JSON:
  write `data/knowledge-fragments/<name>.json`, then
  `node xyian-bot-project/scripts/merge-knowledge.js <fragment> --dry-run`.
  Additive by default; `--repair <dotted.path>` to overwrite one reviewed value.
  It backs up, validates, mirrors `seeds/`, and handles `custom_facts` too. A
  fragment must replay as a clean no-op — that is what makes it a record.
  The full procedure for a game update — transcript, diff, fragment, review,
  apply, re-pin, answer-check, release — is
  `xyian-bot-project/docs/KNOWLEDGE-DROP-PLAYBOOK.md`.

## Inspecting the live bot — read text, don't drive the screen

Full rule in `xyian-bot-project/docs/coding-standards/debugging.md`.

```bash
node xyian-bot-project/scripts/read-channel.js arch-ai 40
node xyian-bot-project/scripts/read-channel.js --list
gh api repos/XYIAN/discord-bot/deployments   # deploy status
node xyian-bot-project/scripts/post-message.js <channel> --file reply.txt --reply-to <id>   # speak AS XY Elder
```

**Replies to members come from XY Elder, sent with `post-message.js`** (bot token,
CLI). When Kyle says "respond to <member>", post it. A draft left in chat doesn't
count, and neither does typing it as Kyle through Chrome. `read-channel.js`
prints the message ids that `--reply-to` and `--edit` take.

Reviewing member conversations by screenshotting the Discord app is slow, takes
a dozen round trips to read what one command prints, and has already typed into
somebody's half-written DM. **Screen/browser control has exactly three legitimate
uses. Two go through Claude in Chrome — his real logged-in browser, never the
desktop app: acting as Kyle on Discord (test messages, admin commands like
`!recruit`), and looking at how a new or changed bot post LOOKS (Kyle's rule since
the first picture vote result worked but looked broken). The third is iPhone
Mirroring via desktop control, for game data capture only.**
Everything else — reading, checking, measuring — has a text path. Find it or
write it. The one exception is reading the **official Archero 2 Discord**, where
the bot is not a member: use the `official-discord` project skill.

**Trap channels.** Some servers run a honeypot: send one message there and the
account is banned. The official server's is `#only-nonparticipation`. Before
opening ANY Discord server in Chrome, check
`xyian-bot-project/docs/discord-trap-channels.csv`; never click into or type in
a message box unless Kyle asked for that post; add new traps to the list.
**Our own server gets one as well** (`CONFIG.channels.trap`). Never type in it, not even
for a test and not as Kyle, except with an account made for testing.

## Architecture notes

- **`bot.js` is a monolith.** The pattern for anything worth testing is to
  extract it to `lib/` with a `test/*.test.js` beside it — see `changelog.js`,
  `usage.js`, `price-guard.js`, `knowledge-render.js`, `vision-response.js`,
  `rotating-post.js`, `state-store.js`, `prompt.js`, `guild-requirements.js`,
  `arch-ai-intake.js`, `history.js`, `monthly-award.js`.
- **Anything a member READS in a channel and can also ASK the bot must have one
  source.** The guild power minimums lived in three bot.js strings and again in
  `knowledge.json` with nothing comparing them, so the bot could state a number
  the recruitment ad contradicted. `lib/guild-requirements.js` owns them and
  `test/guild-requirements.test.js` fails if any surface drifts. Same reasoning
  put both system prompts in `lib/prompt.js`. **No text says whether a guild is open or
  full:** two of them did, and each went on saying it when it was wrong. What happens when
  somebody applies is `applications()` there, in Kyle's words. The ad, both welcomes and both
  prompts (`JOINING_NOTE`) render it, and `knowledge.json` has no copy. Only XYIAN OFFICIAL has a
  waitlist, ProjectXY has none. "Right away" is only true from ProjectXY's power minimum, so
  the sentence itself says from which power on.
- **A message that is not a question must not reach the model.** Only a message
  that STARTS with `!` is a command; `addfact! <fact>` went to gpt-4o-mini, which
  answered "Noted! … now updated" with nothing saved, then "came up empty" to the
  same syntax three days later. `lib/arch-ai-intake.js` sits in front of the Q&A
  path: it catches mistyped knowledge commands, owns the one copy of the
  access-gate text (self-serve 🤖, not "ask an admin"), and its `decide()` says
  what happens to every message there: a reply to another member, a lone emoji or
  a "lol" gets nothing, and the access gate shows at most once in 24 hours per
  member. Since v3.54.0 the 🤖 that gives the role is under that notice
  (`offerAiAccess()` in bot.js). `lib/history.js` uses the same `decide()`, so a rebuild counts what the
  bot would answer. Kept narrow on purpose — "suggest a build" is a question; its
  test pins the real messages.
- **Every post goes out with the BOT TOKEN. There are no channel webhooks, and
  none may be added** (Kyle's rule, v3.39.0). The daily reset, the recruitment
  ad and `#debug-logs` used three webhook URLs until 2026-12-15, when the
  `#general` one was deleted from Discord while the bot still depended on it and
  the daily reset did not post. `sendToGeneral` / `sendToRecruit` /
  `sendToAdmin` / `sendToOfficials` go through `sendToChannel`, which posts to a channel id from
  `postTargets()`; `lib/channel-post.js` holds the channel resolution and the
  boot check (`✅ Post channels healthy: …`). A new channel is an id in
  `CONFIG.channels`, never an env var. Still true: a failed send returns `null`,
  which almost no caller distinguishes from success, so read the log line it
  leaves. Nothing can be posted before the first `ready` (no guild in the
  cache); those lines reach Railway's log only. Anything that asks an official to
  act goes through `sendToOfficials` (#leadership-roundtable, which all of them can
  see); a plain log line goes through `sendToAdmin` (#debug-logs, which most cannot).
- **Never delete or rotate a credential the running bot might read to find out
  whether it is in use.** Check first (the boot log names what it uses), get the
  replacement deployed and verified, then remove the old one.
- **Recurring posts** (`daily-reset`, `recruitment`, `lane-reminder`) rotate: the new one
  replaces the old. Keyed by WHAT THE POST IS, never by channel — keying on the
  channel is what made welcome messages inherit the daily reset's delete slot
  and get deleted. Permanence is the default; rotation is opt-in. See
  `lib/rotating-post.js`.
- **Achievements are one engine, tracks as config.** `lib/achievements.js` is a
  pure reducer (message / reaction / AI-question events → per-(track, member)
  stats; every badge and tier is `stat >= threshold`); `lib/achievement-tracks.js`
  is the config — a new demographic channel is one entry there. Design rules,
  measured paces and the add-achievement ceremony:
  `xyian-bot-project/docs/ACHIEVEMENTS.md` + the `achievements` project skill. Thresholds are
  calibrated on measured traffic and the arithmetic sits beside each number:
  the ladder this replaced (100/350/750/1500, strategy channels only) had
  0/0/0/0 holders after five months. `!achievements rebuild` replays history
  through the same reducer, so a threshold is a number plus a rebuild, never a
  reset. Unlocks are merged on rebuild, never removed. A badge that grants a
  role needs an entry in `ACHIEVEMENT_ROLES` and
  `scripts/create-achievement-roles.js` run BEFORE the deploy. A new TRACK
  counts from zero until `!achievements rebuild` runs; the deploy notice names
  any track still waiting for it.
- **Member of the Month** (`lib/monthly-award.js`) replays the month from
  history on the first, 9 AM Pacific, rather than counting live. The walk is
  `lib/history.js`, shared with the achievements rebuild.
- **Open requests** (v3.53.0, `lib/open-requests.js` rules and texts,
  `lib/open-requests-desk.js` the Discord half): who pressed ⚔️ to be verified and has no
  answer yet. Post with buttons, list at 9 AM Pacific, `!waiting`. Two buttons take a name off without a role, and
  the difference is what is saved: **Handled** (`handled`, taken care of in another way) and 🗑️ **Remove** (`removed`,
  wrong or not allowed). Whoever leaves the server is closed as `left` within a minute, with one line in #debug-logs.
  A line has the name first and the tag last (`who()`): a phone shows "@unknown-user" for a tag it has not loaded.
  Versions before 3.63.0 do not know `removed`: their `doneLine()` throws for such a request, and its post is tried
  again for good. Before going back, no removed request may be younger than 30 days. There is one way to a
  Guild Verified role, `giveGuildRole()` in bot.js, in turn for each member: commands go there
  through `requestDesk.verify()`. A role that comes in another way (`!role`, by hand) closes the
  request too, within a minute, but nobody is named for it.
  A request is open, then closed, and never open again; asking again makes a new one. For a week
  after a ⚔️ the next one is held back (`heldBack()`), and the member hears why: the officials
  have it, or one of them pressed "Handled" or "Remove". Never say they have it when it is closed. The posts
  follow the state: change that, call `fixPosts()`, and every post that shows the request is
  written again, also after a restart. A post is saved before it is sent, and each of its
  buttons names it (`gv:<request>:<action>:<post>`), because that is how one whose answer got
  lost is found again. Only a 4xx means that Discord refused something. After any other error
  nobody knows, so keep the request and its post, and let `settle()` look for it. The one
  `interactionCreate` listener (`DESKS` in bot.js) passes a press on by how its id starts. Member ids are in
  `data/open-requests.json` as `userId`, `by` and `closed.by`. A `by` can be missing, after that
  official was forgotten: every text about one goes through `official()`. A post stays in the state as
  long as its requests, also when nothing on it can change any more, because `!forget` has to write it
  again. `done: -1` on a post means that this is still to be done, and nothing may drop it before.
- **Hero vote** (`lib/hero-vote.js`, heroes and timing in `lib/hero-vote-config.js`)
  posts one post for PvP and PvE in #community-votes, 10 AM Pacific on the first of January, April,
  July and October, and a ranking when it closes. The post and the picks are in `lib/hero-ballot.js`, its
  buttons start with `hv:`. Picks with member ids are in `data/hero-vote.json` only while the vote is open.
  A round with `polls` is the one of January 2027, two of Discord's polls: it is only read and closed.
  New heroes need new pictures (`scripts/make-hero-vote-pictures.js`), or the post goes out without any.
  Off until the owner types `!herovote on`. The daily reset links to an open vote.
- **Lane reminder** (`lib/lane-reminder.js`): Thursdays 18:00 UTC, one post in #gvg-expedition-strategy,
  which both guilds use, that lanes lock on Friday 12:00 UTC (not one per guild: Kyle, 2026-12-31). A post in a channel
  that is no longer on its list is deleted once its lanes are locked (`retire()`). Off until the owner types `!lanes on`. It only
  knows the weeks that have a "Guild Expedition sign-up" in `lib/event-calendar.js`; in any
  other week it posts nothing and leaves one line in #debug-logs. Never make it work out a
  date beyond those. It keeps its message ids in `data/lane-reminder.json`, not in
  `rotating-posts.json`, because it saves before it sends: after a restart it finds its own
  post by the time stamp of the lock in the embed, so keep that stamp in the text. The file has
  nothing about members, not even who turned it on, so it is in `NO_MEMBER_DATA` for `!forget`.
- **Game night poll** (`lib/game-night.js` rules and texts, `lib/game-night-desk.js` the
  Discord half): `!executeorder66` is a secret of the owner. For everybody else it has to stay
  a word the bot does not know: it is looked at before the `switch`, so no `denyAndLog()`, no
  entry in `GENERAL_OK`, and its name in no `console` line (those reach #debug-logs) and never
  in `CHANGELOG.md` (that is posted). `!help` never names it. Its section
  "Owner" does, as the last line, and only as a whisper to the owner (`helpSections({ isOwner })` in bot.js); the tests press every
  section as everybody else. The bot finds a lost poll by its
  question and a lost result by `OVER` and the link, so do not change those words while a poll is open.
  Its file says nothing about a member: not who typed the command, and the bot never asks Discord who
  voted. That is why `!forget` has nothing to do there. Off until `!executeorder66 on`.
- **One tap** (v3.62.0; all of it, with the reasons, in `xyian-bot-project/docs/ONE-TAP.md`: read the part you change). Members
  tap, officials type: something new for members gets a button or a / command (`lib/app-commands.js`), not a `!` command.
  - **Menu and `!help`** (`lib/menu.js`, `lib/menu-desk.js`, `lib/help.js`): a new command is one line in the section of those who may
    use it, or `test/help.test.js` fails. Nothing in `panel()` may change by itself, or every start edits every standing post.
    `helpSections({ isOwner: true })` only for a press by the owner: that section has the secret line.
  - **Rank card** (`lib/rank-card.js`, `lib/rank-card-draw.js`, `lib/draw-apart.js`): the server has no font, so the letters are cut out
    of a picture. Everything that draws goes through the one queue of `draw-apart.js`, in a process of its own. Post it with
    `postCard()`: when there is no card, or Discord refuses it, the answer in words goes out.
  - **Pings** (`lib/ping-roles.js`, `lib/ping-roles-desk.js`): roles found by their name, nothing saved. A role with any right is never given
    out. A post asks `pings.bell(kind)` right before its FIRST send; an edit never pings. The button "Pings" is never the first one on a post.
    "Game Night Pings" does not exist before the first game night poll, because its switch would give the surprise away.
  - **Suggestions** (`lib/saved-answers.js`, `lib/saved-answers-desk.js`, `lib/kept-posts.js`): the ledger is the truth, the posts follow it.
    Never write `data/suggestions.json` past `saveSuggestions()`. No `await` between reading and saving it. A post knows its
    suggestion by number AND time (`refOf()`). The author is told that an official can take a fact out again: "Take it out again" does it, also
    under a topic.
  - **What Arch AI could not answer** (`lib/open-questions.js`): read from the words of its own answer. Whoever changes how the prompt
    says "I don't know" has to measure it again. Never save who asked or where.
- **Picture vote** (`lib/picture-vote.js` rules and texts, `lib/picture-vote-desk.js`
  the Discord half): `!picvote new` with pictures attached opens a setup panel,
  `!picvote start` posts a plain one at once, from one line. Its buttons, menus and text
  boxes have ids that start with `pv:`, and those with `pc:` go on to the pictures from members.
  A panel's draft is in the vote's state file (24 hours, 5 at most) and its
  pictures are read from the panel message. The vote gets the id of its draft, and the
  save that records the post removes the draft: that is why Start can never post twice.
  A draft whose vote is being posted neither runs out nor is pushed out. Options
  (`other: false`, `hideNumbers`, `dms: false`, `lastCall: false`, `names`, `color`) are stored
  only when they differ from a plain vote; `test/fixtures/picture-vote-*.json` pin what older
  versions left.
  Ideas typed under "Other" are public at once (Kyle's decision); `!picvote hide @user`
  takes them off the open vote and every past result, but on a test vote only off that
  one, so that trying it out changes nothing real. After closing, the totals and the
  typed ideas with their member ids are kept, 200 votes back, for `!picvote history`;
  who pressed which picture is not, except for a vote with `names` (next paragraph). Closing
  or cancelling a real vote needs the word `real`, because neither can be undone. Try changes
  out with `!picvote test` in #beta-testing. The pictures go up as one, see the next bullet.
  A post whose answer got lost is found again
  by its first button (`pv:<id>:0`), so keep that id on the post. After an error that is not a
  4xx **nobody knows whether the post is up, and it can appear minutes later** (v3.56.0): the vote
  stays in `open` without a `messageId` and with `lostAt`, the bot looks again for 10 minutes, also
  after a restart, and only then drops it. Until then no vote of that kind can start, and no text may
  say that it is open, that it failed, or that somebody should start it again now. A press on one of
  its buttons proves that the post is there (`arrived()`). Whoever cancels it meanwhile also ends its
  setup or its offer, because `fixes` then has an order to delete the post with that id: **no second
  post may ever get the id of a cancelled vote** (`latePosts()`, which `newId()` leaves out). The bot recognizes a
  result it already posted by the link in its button, so keep that link when changing
  the result. `!picvote edit` changes the words or adds days. It is saved before the first
  `await`, like a click, and refused once the time is up. Ballots hold the POSITION of a
  choice, so the number and the order of the choices must never change, and a name people
  voted for must never move to another position, not in several steps either:
  `vote.reworded` has the earlier names. The menu and the box carry the number of changes
  in their id, so an old panel cannot add days twice or overwrite newer words.
- **The board of a picture vote** (v3.52.0, `lib/vote-board.js`): with a picture for every
  choice, all of them go up as ONE picture, two in a row. **Two pictures side by side in a post are
  whole on a computer, also in a narrow window, but the phone app cuts an eighth off the left and the
  right of each** (seen on Kyle's iPhone, 23 December 2026). One picture is whole on both. The single
  ones stay on the post, small beside the choices, and the result takes the winner from there. `board`
  in the vote is the name of the file: `board-other.webp` has the tile for Other
  (`assets/picture-vote-other.png`) on it, `board.webp` does not. It has no description, because
  Discord prints "ALT" over a picture that has one. It is drawn with the package `sharp` in a process
  of its own (`lib/vote-board-draw.js`), one at a time, 10 seconds at most: a picture made to do harm
  ends that process and not the bot, and its memory is free again afterwards. **Never load `sharp` in the
  bot.** It is drawn once, before a vote or a setup is posted. A click, `!picvote edit` and the closing
  never need it. Start takes the one from the panel. `board: false` on a draft: it could not be made, and
  nobody tries again. **When it cannot be made, nothing stops:** the vote looks as votes did before, with
  one ⚠️ line in #debug-logs. A vote without `board` keeps that older look for good (pairs, `other.png`
  beside an odd one, an odd number without Other only small), and
  `test/fixtures/picture-vote-before-board.json` pins it. Going back to an older version hurts no vote:
  it shows the single pictures in pairs, an odd one alone. Discord may then drop the file of the board, and
  refuses every edit that names a file the post has lost. So `editPost()` sends such an edit once more
  without the board, or the vote could never close. A picture has 20,000 dots at most on its longer side:
  the memory for one line grows with its length, however few lines there are. After a release that touches this, type
  `!picvote preview` with three pictures in #beta-testing: only that shows that `sharp` works on Railway.
- **A vote that shows who voted for what** (v3.50.0, `names: true`): off unless ticked in the
  setup panel, and never switched on or off for an open vote, because people have voted by
  then on another promise. The post says it in a line above the small print, the answer to a
  click and the private message say it too. **No text may tell a voter of such a vote that it is
  a secret,** and Discord's own "Only you can see this" is why the answer says otherwise. The
  button "Who voted?" (`pv:<id>:who`) is on the open post for whoever has voted, and on the
  result for everybody; with `hideNumbers` only on the result. It only reads and is never in a
  queue. The list goes into the past entry as `who`, ids by row, in the save that closes the
  vote, and ONLY for such a vote. Never into `mailings` or `offers`. A test vote is in no past, so
  the newest 5 of them are in `trials`. A ballot has `told: true` when its post said it: after a
  time on an older version, whose post does not, the others are only counted. The list is an
  embed, because nothing else holds 25 names for each of 7 rows. A typed idea is never in it:
  `hide` takes the idea away and the name stays under Other.
- **Around a picture vote** (v3.49.0, `lib/picture-vote-errands.js`): the last call in
  #general, the "Vote again" question to the officials after a tie, and the messages that
  have to say something else later. The same rule as for the private messages: a queue of
  their own, nothing waits for them, and whatever keeps failing stops within a day with one
  line in #debug-logs. `offers` are ties that can still become a run-off. The run-off gets
  the id of its offer, and the save that records its post removes the offer, as with a
  draft. It keeps the place of the officials' message in `tie`, so that this message can
  say so when the run-off is removed. `fixes` are the messages still to be changed. The
  last call and the question are sent by the errands themselves, not with `sendToGeneral` /
  `sendToOfficials`: those turn an error into `null`, and after a lost answer the bot has to
  look for its message, not send a second one. It finds the last call by `⏰` and the link
  to the vote, and the question by `🤝` and the link to the result, so keep those.
- **Private messages to voters** (v3.48.0, same two files, called letters there) are
  the least important thing the bot does: they have a queue of their own, and no click,
  closing or result may ever wait for one or fail with one. `vote.letters` says which
  message belongs to whom and goes away with the vote. The save that closes a vote also
  saves `mailings`, the ids of who still gets the result; it is empty again once they
  have it, or after 24 hours. `quiet` is who switched them off, for good. Before a first
  message the bot looks into the private chat for one with the same link, so a lost
  answer is found again instead of sent twice: the message about the vote links to the
  vote, the one with the result links to the result, and that has to stay so. Typed ideas
  are never in the message with the result, because `hide` could not take them out of it.
  The switch (`pv:dm:off`, `pv:dm:on`) is pressed where there is no server and no member.
  There is one switch for all votes, so on a `!picvote test` it is real too: press "Turn
  them back on" before you close the test, or you get neither its result nor the next real
  one. The message about a vote is not corrected when that vote is cancelled or closed
  early, so its words have to be true then as well. It stays in the private chat and goes
  on naming the picture; only the bot's own records forget who picked what (not for `names`).
  Every private message the bot sends to members ends with a short thank-you (Kyle's rule,
  2026-12-23). Under a result it is one of four, and the id of the vote says which one. The
  older private messages outside picture votes (achievements, contributor roles, `!grant`) lack it so far.
- **Quiz** (`lib/quiz.js` rules and texts, `lib/quiz-desk.js` the Discord half,
  `lib/quiz-questions.js`, day and hour in `lib/quiz-config.js`): off until the owner types
  `!quiz on`. **`checked: true` means that an official has read that question. Never set it
  yourself,** and set it back to `false` when you change one. `says` has the exact words from
  `data/knowledge.json` a question stands on, so a changed fact fails `quiz-questions.test.js`:
  read the question again before you copy the new words. Only official notices and game screens,
  and nothing that changes with a season. An open round has its own copy of its questions, so a
  deploy cannot change it. The first answer counts and is saved before the first `await`. The
  bot finds a lost post by its Play button (`qz:<id>:play`) and a lost result by the link in its
  button, so keep both. The result names who played and never what they picked, and the first
  message after Play promises exactly that; so with fewer than 3 players it does not say how
  many had a question right either. The badge counts are SET from `data/quiz.json` (`syncQuiz`),
  never counted up, and the other way round when that file is gone (`quizCounts`). The quiz
  announces its badges itself, not with `announceUnlocks()`: they wait in `news` until they are
  out, and the bot finds a post it already made by the line with the badge in it. **After
  `!forget`** a closed quiz still has how many that member had right, but no id: `standings()` has
  `n` for how many are in a place and `ids` for who, so count with `n`. If they play again, their
  player has `uncounted: true` and that quiz gives them nothing, also when they are counted again
  before it closes. They take the win from nobody either, and an open quiz keeps how many were taken out
  of it (`forgotten`), so that five stay five for a win of the others. After every `await`, look up the round or the item of the news again: they can
  be gone from it.
- **New members** (v3.54.0, `lib/newcomers.js` rules, `lib/newcomers-desk.js` the Discord half,
  texts in `lib/welcome.js`): role, post in #general, line in #cross-server, private message, in this
  order. `people[id].todo` in `data/newcomers.json` says which are still open. Each is saved once it is
  done. After a restart, or a version of the bot that did not know this file, it first looks whether its
  message is there already. It finds the post by
  the title and the member's mention, the line by `👋 Say hi to`, the private message by its title, so
  keep those three. They do not go through `sendToGeneral`: that turns an error into `null`, and here a
  no from Discord ends a step, while a lost answer has it tried again within the hour. Tell the two apart by
  the HTTP `status`, never by `code`: a request that got no answer in time has a `code` too (20). When
  Discord says that the member is gone, nothing more is sent. The welcomes are short on purpose, and `test/welcome.test.js` counts their words: for
  something new, something else has to go. The id of a new member is deleted 7 days after they joined,
  and only `weeks` stays, numbers without ids. The line in the weekly report is about the week that
  ended 7 days before, so the first one comes 8 to 14 days after the release. A week in which somebody
  joined makes the Sunday report due until it was in one (`newMembersWeek` in the state of the report).
  Only a bot that is away at that very moment can still miss a week. There is no
  listener for somebody leaving: whoever is gone after the 7 days counts as left. Whoever is forgotten
  before that is counted at that moment. Their row is gone then, so `start()` would take them for
  somebody it has missed: `wasForgotten()` prevents that. A row with `uncounted` is somebody on that
  list who joined again: the welcome like for anybody, no number, and never a `wrote`.
- **Pictures from members** (v3.51.0, `lib/picture-collect.js` rules and texts,
  `lib/picture-collect-desk.js` the Discord half, `lib/clean-picture.js`):
  `!picvote collect` posts a button, members send in one picture each through a pop-up, officials pick
  in #leadership-roundtable, and `!picvote new` without a picture takes the picked ones. A
  queue and a state file of its own (`picture-collect.json`): an open vote never waits for
  it or fails with it. The vote asks it for the pictures for `!picvote new`, before its own
  turn starts, and from memory (`outdated()`) whether a panel still has only picked pictures:
  it holds copies, and a refused one must not get into the vote that way. That a vote was
  started is found by looking once a minute for a vote with the id of a panel we filled. A
  file from a pop-up is only there for a while, so it is copied before anything else; it is
  never on our disk, so a restart before the officials' message is there loses it. Who sent
  what goes away with the collection, except for the line in #debug-logs about a refused
  picture. Nothing an official has not seen may ever take the place of a picked picture.
  `clean-picture.js` keeps only the blocks that draw the picture; new kinds of notes are cut
  out without anybody adding them to a list, so never turn that into a list of what goes. A
  name that a member typed is not a choice an official typed: such a vote has `fromMembers`,
  and every text with a choice in it goes through `choiceText()`, or a name like `[Free
  gems](…)` becomes a link in the bot's own post. `tally()` has done that for its rows, and
  so for everything made from them (`past`, `trials`, `mailings`, the list behind "Who
  voted?"): never do it twice. `chores` are messages still to be changed
  or deleted. The post with the button may link to the vote only in its text: a BUTTON with
  that link in the vote channel is how the bot recognizes the result. That text is never
  changed again, so it has to be true after the vote too. Versions before 3.51.0 do not know
  `fromMembers`: before going back with such a vote open, change names like that one with
  `!picvote edit real`. Discord does not say whether a member who may not write in
  #community-votes can send a file from there. **A normal member has to try it before
  anybody announces it;** if it fails, change `CONFIG.channels.pictureCollect` to #general.
- **Trap channel** (`lib/trap-channel.js` rules and texts, `lib/trap-channel-desk.js` the
  Discord half): off while `CONFIG.channels.trap` is null, and while the bot's own notice is not
  pinned in that channel: that is the guard against a wrong id, so never go around it, and keep
  the first line of the notice (`isNotice()` knows it by that). Whoever writes there is muted for
  7 days, their messages of the last hour go, and the officials get a post with "Ban" and "Let
  them write again" (ids start with `tc:`), which do what `!ban` and `!untimeout` do through
  the same functions. `trapChannel.message()` is the first line of the message handler and has
  to stay there. The mute waits for nothing, and a failed save does not stop it: here memory
  is the truth and the file follows, the other way round than in a picture vote. The
  bot finds its own post again by the id on its "Ban" button. `kase.muted` is the TIME of the
  mute, `false` after a no from Discord (never tried again by itself), and missing while there
  is no answer (tried until there is one). What gets deleted goes by when a message was
  WRITTEN (its id), never by when it arrived: until the mute, and nothing after somebody was let
  go. The bot reads the trap at every start and after every new connection, but nobody is muted for what
  they wrote while it was off: `armed` in the file says since when it is on, and in which channel. What Discord writes
  in a member's name ("… joined") is never theirs. `scripts/create-trap-channel.js`
  makes the channel and prints what to do with its id. The id is the switch, so its notes may only be released
  with it: `test/trap-channel-off.bot.test.js` fails otherwise. **`!forget` takes a case only when it is
  over and its post says so** (`isOver()`); an open one stays with its mute, its post and its buttons.
  `redo` on a case means that its post still shows somebody who was forgotten: `tidy()` writes it
  again, also while the trap is off. Once the case is gone, the bot does not know that it was dealt with,
  so `wasForgotten()` has to stop an old message in the trap and an old button from starting it anew.
- **The web page of a picture vote** (v3.57.0, `lib/vote-page.js` what a page is told, the sending and
  the texts, `lib/vote-page-desk.js` when), for people outside Discord. A program of its own makes and
  shows the pages. Its code is private, and only `VOTE_PAGES_URL` and `VOTE_PAGES_SITE` name its
  address, so never write that into this repo. **Without both of them everything is as it was in
  3.56.0:** `test/fixtures/before-vote-pages.json` pins every message, answer and save. With them, every
  real vote gets a page, unless the switch in the panel was off. A test never does, and a vote that was
  open before never gets one later. **A run-off only gets one when the vote before it has one at that
  moment** (`atStart()`), or a page that an official took down would be back at another address. So the
  run-off of a vote from before v3.57.0 has none. Pictures from a message of somebody else (`untold` in
  the draft): off until an official ticks it, and `!picvote start` makes no page. It is the least
  important thing the bot does: it has a queue of its own, and nothing may wait for it or fail with it.
  The vote is posted first, and gets its link when the page is up. A page has what stands on the post,
  and after the end who won and the numbers. **Never a member, never a typed idea,** so `hide` sends
  nothing. What there is to do is read from the state, not remembered. `pages` is a list of its own
  there, because older versions keep a list they do not know, but drop such a field when a vote closes.
  Every version has a number, saved before it is sent, and one number never stands for two different
  things. The link ends with it, or chat apps go on showing the old preview. The closed post can never
  be drawn again, so it gets the number of the last version BEFORE that one is sent (`closing()`). The
  order to draw a result again is in the same save as its new link (`redrawing()`). After some time on
  an older version a link can be missing on a result: `!picvote page <n>` puts it back. Without `v` in
  an entry nobody knows if the page was ever up, and then no text may say that it shows something. The
  link is only ever in a text, never a button and never the first words: that is how the bot knows its
  own posts. On the post it has to stay in the last text, where `swap-vote-pictures.js` reads the
  closing time. Pictures from members: a page is on by itself only when the pop-up said so to every one
  of them (`pc:<id>:told`, `web` in the entry, `told` in the draft). **A picture that has to go:** a new
  version is not enough, because the old files stay up for older previews. Only `!picvote page remove`
  deletes them, and `!picvote page` then makes the page of what is on the post now.
- **Giveaways** (`lib/giveaway.js` rules and texts, `lib/giveaway-desk.js` the Discord half):
  `!giveaway`, a preview with Start and Cancel, a post with "Enter" (`gw:<id>:enter`), and the
  draw. **The draw is the shuffle,** `crypto.randomInt` in `shuffle()`, and it is saved before
  anything else happens. The winners are the first ones in that order who are still in the
  server and have the role. After an error the bot goes on with the same order: shuffling again,
  or skipping somebody because Discord did not answer, would make it uneven. `step()` saves
  after every single thing it does, and `giveaway.test.js` stops the bot before and after each
  one, so put a new step in there as well. A result is found again by its link button to the
  post, and the post by the id of its button; keep both. Guild members are known by the names
  in `GUILDS` of `lib/guild-verify.js`: with such a role renamed, a draw waits and asks the
  officials, because otherwise it would say that nobody won. When Discord answers Start with an
  error, the post can still appear some seconds later: `settle()` waits a minute before it
  believes that there is none. Once winners are saved they must never just vanish: a result
  that cannot be posted, also when somebody types `cancel` then, names them to the officials.
  Winners get no private message, because the only switch for those is about votes. Everything
  about a giveaway, also who entered, is deleted 7 days after the draw. The legal page says so.
  `!forget` goes through `withoutMember()`: **it must never change the draw of anybody else.** The
  saved order only closes up, a round is never taken out (its position is in the `nonce`), an empty
  place stays empty, and a `reroll` draws from `entries`, where they are not any more. `removed` counts
  them, so ask `entryCount()` how many entered, not `entries.length`. `by` can be null then, so every text needs
  words for that, and `starter` still keeps them from winning their own giveaway.
- **Server records** (`lib/server-records.js` rules and texts, `lib/server-records-desk.js`
  the Discord half): `!record` with a screenshot, an official approves, the bot
  announces. Taking one back with `!removerecord` is one of the two things that can
  remove a badge; the message link is the only proof, so records are refused in
  channels not everyone can open.
- **Game events in Discord's event list** (`lib/event-list.js` rules and texts, `lib/event-list-desk.js` the
  Discord half): the entries of `lib/event-calendar.js` and nothing else, compared once a day and
  after a start. Off until `!events on`. Discord demands an end; for `end: null` that is 24 hours after the
  start, and **no text may ever call it the end of the event.** An event is ours when its id is in our state,
  or when the bot made it and the last line of its text is `Made by XY Elder · code <code>`: keep reading that
  line in its old form when you change it, or events that are up are made twice. discord.js repeats a request
  by itself when the answer is lost, and Discord has no nonce for events, so making one goes through `post()`
  with `retries: 0`, never `guild.scheduledEvents.create()`. Of two copies the older one stays, never "the one
  in our state": two bots that clean up at the same moment would each remove the other's. What somebody removed
  by hand stays away until `!events on` is typed again. `off` and `off clear` do not wait for Discord and `on`
  does, so `on` looks right before it saves whether one of them was typed after it. Its file has the ids of the
  bot's own events and nothing about a member, so `!forget` has nothing to do there (`NO_MEMBER_DATA`). Never save
  who made an event, although Discord sends that with every list, who is interested, or who typed a command.
- **`!forget`** (`lib/forget-member.js` rules and texts, `lib/forget-member-desk.js` the
  steps; `docs/FORGET-A-MEMBER.md`): what is saved about one member, and how it goes. Owner
  only, only in #debug-logs. **Every file the bot writes is in one of two lists there:**
  `PLACES`, how it is read and cleaned, or `NO_MEMBER_DATA`, why there is nothing to do. The
  test reads the code and fails for a new file that is in neither. A new FIELD with an id
  in a file that is already in `PLACES` it cannot see, so add that to the place and to
  `test/fixtures/forget-member.js` yourself; the command only notices at run time, and
  says so. Whoever is forgotten is on a list (`data/forgotten.json`), and everything that
  counts members has to go past it: `counted(evt)` for an event, `isForgotten(id)` for the
  rest, also right before a role is given after an `await`. A desk that keeps its state in memory
  (picture collection, open requests, new members, trap channel, quiz, giveaways) has `removeMember()`, which lets what is on its way
  end first (for the requests and the trap also what they are doing as an official, `doneBy()`), and `state` and
  `replace`, or its next save brings the member back. The ledger is cleaned whenever it
  is read (`loadSuggestions`), and both the ledger and the facts at every start
  (`keepForgotten`). That goes by the id and by the marks on the list, which are the names the
  deletion used, hashed. Never by the username in `CONTRIBUTORS`: somebody else may have it by
  now. A record in the ledger is never taken out, only emptied, or the merge brings it back.
- **State that matters must be persisted** via `lib/state-store.js` (atomic
  tmp+rename under `data/`). Railway redeploys often — 32 times in one
  fortnight. Module-level variables holding message ids or clocks WILL be lost,
  and have been: reaction-role ids (the 🤖 stopped granting AI access after
  every deploy) and the recruitment counter (the ad effectively never posted).
- **The weekly report in #debug-logs is the only backup** of the live knowledge base
  and the live suggestions ledger (`lib/weekly-backup.js`; restoring:
  `xyian-bot-project/docs/FACT-SYNC.md`). A changed ledger is always due, and only a post that carried
  the file counts. Type `!syncreport` before a change to how either is merged at boot.
- **`data/` is a mounted Railway volume.** `seeds/knowledge.json` is copied there on
  first mount. `seeds/suggestions.json` never is: it names contributors by key, and
  `restoreSuggestionsLedger()` puts the ids back from `CONTRIBUTORS` and adds what the
  live ledger lacks. New runtime state files need a `.gitignore` entry and no seed —
  missing means empty.
- **No member id in this repo, anywhere.** It is public. Contributors are `c1`, `c2`, …
  in `seeds/suggestions.json`; who they are is in `CONTRIBUTORS` (Railway and the
  `.env`). `test/no-member-ids.test.js` fails on every 17 to 20 digit number that is not
  a listed server, channel, role or message. The history was deliberately not rewritten.
  Rules, and what the check for swapped keys cannot see:
  `xyian-bot-project/docs/FACT-SYNC.md`, last section.

## Gotchas

- **The bot listens to one server** (`lib/home-server.js`, v3.49.2). Officials are recognized by the
  NAME of their role, and anybody can make a role called "Admin" in a server of their own. So every
  `client.on()` for something that comes from a server goes through `home.only()`, and our server is
  `home.of(client)`, never `guilds.cache.first()`. `test/home-server.bot.test.js` fails on a listener
  without it. A test that loads all of bot.js sets `require('../lib/home-server').id` first. The bot
  is also private in the developer portal; keep it so.
- **No reaction or message from a private chat arrives by itself** (button presses do). It needs an
  intent of its own (`DirectMessageReactions`, `DirectMessages`), and after a restart discord.js
  14.28.1 still drops a reaction there, because it does not know the chat: `lib/private-chats.js`
  builds it. No log says so when one of the two is missing: that is why the ⚔️ under the welcome DM
  never worked before v3.50.1. Do not add `Partials.Channel` for it; that file says what it breaks.
  The bot asks for reactions only, so Discord does not send it what members write there. It reads
  there in two cases, and the privacy page names both: the picture vote looks for its own message,
  and a ⚔️ on a message that is not in the store makes it read that one message. A test that calls a handler directly sees none
  of this; `test/welcome-verification.bot.test.js` sends the packet through the real client.
- **The title of the welcome DM is how an old one is recognized** (`isDmWelcome()` in
  `lib/welcome.js`), when its id is not in the store. Change it only together with that function.
- `OWNER_ID` gates every owner-only command. It was unset in production for a
  long time, which disabled them for everyone with a message that read like a
  permissions error.
- **A new contributor needs a key before the push.** `sync-facts.js --apply` stops and
  names the free one. Add it to `CONTRIBUTORS` in Railway as well as in the `.env`, or
  the next boot holds the new records back (an ❌ line in #debug-logs names the key).
- **A missing ledger is not an empty one.** Scripts read it through
  `lib/ledger-archive.js`, which throws. `loadSuggestions()` in bot.js still returns `[]`
  for a damaged file; the boot sets such a file aside before anything is saved.
- The four older `load*/save*` pairs in bot.js (knowledge, usage, feedback,
  activity) write straight over their target — a
  SIGKILL mid-write truncates the file and the next load silently swallows it
  into defaults. Use `lib/state-store.js` for anything new.
- **A `--repair` is not live until `seeds/knowledge.json._repairs` names it.**
  The volume is merged additively on boot (live wins) except for paths in
  that manifest. `merge-knowledge.js` writes it now; for v3.33.0–v3.33.3 it
  did not, and production kept the old values while every unit test stayed
  green — they checked the repo, and the repo was right. Deleting a key from
  the repo does NOT delete it from the volume. `test/seed-manifest.test.js`
  guards the manifest; a live question in `#arch-ai` is the only real proof.
  Custom-fact repairs CHAIN: repairing an already-repaired fact adds a second
  manifest entry that matches the first repair's text, and the boot pass
  applies them in array order (X→Y, then Y→Z). The seed-manifest test follows
  the chain instead of demanding every entry's text still exist in data/.
  A repair that replaces a string with an OBJECT (a name-only hero stub
  becoming a full entry) is recorded with every leaf as well as the parent,
  so a volume holding either shape converges.
- **The daily reset text is `lib/daily-reset.js`**, a pure function, so any day can
  be previewed. Its events are dated entries in `lib/event-calendar.js`: UTC days,
  `end: null` when no source prints an end, and each date must also be in
  `data/knowledge.json` (a test compares them). Its question comes from
  `lib/knowledge-gaps.js`, which is default-deny: most string entries under
  `characters` are helper notes, not heroes, and the bot once asked all of
  #general about "** coverage**".
