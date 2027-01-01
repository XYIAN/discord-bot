# One tap: menu, rank card, pings, saved answers

Since v3.62.0 a member can reach everything without typing a command by heart. In the 60 days before it, members typed two
`!` commands in all, and pressed the buttons of one vote 22 times.

`!` commands are for officials. **Something new for members gets a button or a / command.** The / commands are in
`lib/app-commands.js`: a feature brings its own list, bot.js puts the lists together, and the bot tells Discord at every start,
only if something differs.

## The menu and `!help`

**The menu and `!help`** (`lib/menu.js` rules and texts, `lib/menu-desk.js` the Discord half, `lib/help.js` the
sections of `!help`): the / commands for members, the panel of `/menu` and `!menu`, the posts of `!menu post`, "Show
everyone", and the button under the welcome in #general. What they answer is made by the same functions as for the `!`
commands. **A new command is one line in the section of those who may use it** (`lib/help.js`, or `HELP_EXTRA` in bot.js;
a new / command goes into `HELP_EXTRA.taps` as well). `test/help.test.js` reads the `case` words of bot.js and fails for a
command that is in no section, and for a line about one that does not exist. The section "Owner" is the only place for
the owner's secret line, and `helpSections()` gets it only for a press by the owner, never for `!help` itself. A post of
`!menu post` is known by the code on its buttons (`mn:rank:<code>`, codeOf()), so keep a code on that button. When Discord gave no answer to it, the bot
looks for 10 minutes (`LATE` of the picture vote, also after a restart) before it drops the entry. One that comes even later is in no
file: `!menu post` and `!menu remove` look through the last 100 messages first and take it over (takeOver()). So nothing is posted
while the bot cannot read the channel. When there are two by then, `!menu post` keeps the newest and takes the other one away, also
one that is still on its way (takeAway()). At a start a post is
edited when its words or buttons differ (look()), so nothing in `panel()` may change by itself: no date, no
number, no `</rank:id>`, or every start edits every post. "Show everyone" makes the answer again for the channel it goes to, so
that `hiddenStats()` counts there. It is only offered where the bot answers commands (`mayShow`: not in the trap channel, not
in the recruit channels) and where that member may write. `/events` is for members, `!events` is the owner's switch
for Discord's event list: two different things. **"On now" is only for an event with a printed end** (nowAndNext()). One without is
under "Started", with the line that it may be over already, and `told: 'always'` under "New in the game". With `lasts` in the calendar
it is under "Started" too, but that line is not about it: `told` has to be the last day of that length (`test/event-calendar.test.js`
counts), so it goes away when it is over. What is still to come has
its hour, because midnight UTC is the day before in America. A command that is not in `GENERAL_OK` gets no answer in #general, so its
line in the sections for members says so; `test/menu.bot.test.js` types every one of them there. A text that sends members to
something a / command does names that one, with `appCommands.mention()`: not in the title or the footer of an embed, where nothing can be tapped.
A / command that is tapped in a text is about whoever taps it, and an answer can be about somebody else or be shown to everybody. So it says "See yours: `/badges`", never "The list: `/badges`".

`data/menu.json` has no member in it (`NO_MEMBER_DATA`).

**A post of the buttons that stays:** `!menu post` in the channel, `!menu remove` takes it away.

Left as it is: `!cheer`, `!spotlight` and `!invite-ai` still name `!achievements` or `!rank` to somebody without the badge, and so do private
messages about a badge. A / command of the server cannot be used in a private message, so those have to stay.

## The rank card

**The rank card** (`lib/rank-card.js` what is on it, what is kept and the answer, `lib/rank-card-draw.js` the drawing, `lib/draw-apart.js` the process and the queue it shares with the board of a vote): the answer to `!rank` and the picture on the post about a new rank. **Never load `sharp` in the bot, and give nothing that draws a queue of its own:** two drawings at once need twice the memory of a small server. **No font is used, because the server has none:** the letters are cut out of `assets/rank-card/letters-*.png`, and `library()` forbids the text of `sharp` and SVG, so a new word on the card is no problem but a new SIGN has to be on the sheet (`scripts/make-rank-card-letters.js`, on a Mac). Signs of a name that are not there are left out, and with half of its letters or fewer left the card has no name; the post names the member in its first line, so keep that. It says who it is instead of a description, because Discord prints "ALT" over a picture that has one. The card is an extra: when it is not there within 4 seconds (`LIMITS.ms`, the avatar, the waiting and the drawing together), the answer is the embed from before with one 🖼️ line in #debug-logs. So change both when `!rank` gets something new. `rankAnswer()` can take these 4 seconds, looking up the member included: a / command or a button has to answer with "thinking" first. **Post what it returns with `postCard()`**, as the post about a new rank does too: when Discord refuses the one with the card (a 4xx, and only that), the words go out in its place. After any other error nobody knows whether it is there, so there is no second one. The answer has the flag for the newer kind of post (Components V2), so it can have no `content` and no `embeds`, and buttons go to the end of its `components`. A card is kept for 5 minutes, one for each member, and is only used again while everything on it is the same, so never keep one by the id alone. A timer takes it away (`tidy()`), also when nobody asks for a card again: the privacy page promises the 5 minutes. `kept` is in `memory` of `!forget`. A new community rank needs an entry in `RANKS` and in `scripts/make-rank-card-art.js`. The avatar only comes from `cdn.discordapp.com`, without following a redirect.

## My 2026

**The button under the New Year post** (`lib/my-year.js` the rules and every text, `lib/my-year-desk.js` the Discord half, `lib/year-card-draw.js` the
drawing, `lib/year-card.js` the counting). A tap shows the member their card of 2026, only to them. "Send me a copy" sends it as a private message, and
nothing else does: **no tap, no message.**

- **Where the numbers come from:** `achievements.json` has one total for everything and goes on growing, so a year cannot be read from it. The first
  start with this feature reads the history of the server once, which takes some minutes, and saves only what is on the cards, in `data/year-cards.json`.
  Then `#debug-logs` says "My 2026: counted". Until then the button says that it is still counting. It tries again after 10 minutes when that fails.
- **It counts until 8:10 PM Pacific on 31 December** (`UNTIL`), like the picture in the post and the cards of the New Year night. Checked on 1 January 2027: all 76 members
  have the same three numbers as on the cards drawn that night.
- **The letters are not quite the same** as on those cards: the server has no font, so they come from the rank card. A name in signs we do not have is not on
  the picture. It is in the words above it.
- **After 31 January 2027** the bot deletes the numbers and the button says so (`END`). The owner has a private record of the year outside the bot. Take it off then: `scripts/add-year-button.js … --remove --send`.
- **The order of the release:** merge into `production`, wait for "My 2026: counted", then `scripts/add-year-button.js`. The other way round, the button answers nothing.
- **Going back to an older version:** take the button off first. An older version does not know it, so a press would fail.

## Pings that members pick

**Pings that members pick** (`lib/ping-roles.js` the list, rules and texts, `lib/ping-roles-desk.js` the Discord half): `/notifications` and the button "🔔 Pings" on a post (`pr:open`) open the same switches for five roles, found by their NAME, so renaming one in Discord switches its ping off. **Nothing is saved about it:** Discord has the roles, so `!forget` has nothing to do and leaves them. A role with any right, in the server or in a single channel, or one that belongs to an app, is never given out, because anybody can press the switch. A switch names what it leads to (`pr:<kind>:on`), and the presses of one member go one after the other, so the last one decides. A post asks `pings.bell(kind)` right before its FIRST send and hears what it gets, or null: no role, and the post is exactly what it was before. It never throws and waits 5 seconds at most, because no ping is worth a post. When what the post shows cannot be saved, a picture vote goes out without it. **An edit never pings and never asks again.**
**How a post says where to get the pings depends on where it is.** In #community-votes members can press a button, but they cannot write, and a "/" command that somebody taps only goes into the message box. So a post with buttons (picture vote, quiz, giveaway) gets one more, and its line only names the role: keep `bell.saved` with the post and draw both with `onPost()`, or they are gone after the first vote. A post without `bell` in its state is from before there were pings and stays as it was. **That button is never the first one:** the bot finds its own posts by the button they begin with. In a picture vote it is in the row below the choices, beside "Who voted?". `scripts/swap-vote-pictures.js` knows it, and refuses any other button that is not from the vote. A poll cannot have buttons, so `bell.pollLine` says to type `/notifications` in #general. Nobody can change the text above a poll later, so it has to be true after the vote too. Only a text in a channel where members can write has the command to tap (`bell.line`: the last call, and `bell.hint`: the lane reminder), and only once Discord has said its id.
Tests, previews and a giveaway for one guild get no ping and no button, because not everybody with the role could win that one. The lane reminder has its tag as text above the embed, because a tag in an embed pings nobody: `isPost()` knows its own post by no text or by the words `⚔️ Lanes lock soon! <@&`, so keep those. Going back to an older version: that one does not know the button, so a press on it fails until the next edit of that post takes it away. It does not know a lane post with a ping either, but only looks for one whose answer got lost.

**The role "Game Night Pings" is not made before the owner's first game night poll.** Its switch would tell everybody about the
surprise. `scripts/create-ping-roles.js` leaves it out by itself and says so (`WAITS` in the script). After the first poll, run it with `--with game`.

## Saved answers and suggestions by one tap

**Suggestions by one tap** (`lib/saved-answers.js` rules and texts, `lib/saved-answers-desk.js` the Discord half,
`lib/kept-posts.js` the posts): "Save for Arch AI" under Apps, and the buttons of the officials under EVERY new suggestion. **The ledger
is the truth and the posts follow it.** `saveSuggestions()` ends in `savedAnswers.changed()`, so never write
`data/suggestions.json` past it, and never edit one of these posts by hand. A new way to send in a suggestion pushes a record, saves, and calls
`savedAnswers.ask([record])`; it does not build a post of its own. `!approve`, `!edit`, `!reject` and the buttons go through
`approveSuggestion()`, `editSuggestion()` and `rejectSuggestion()` in bot.js: keep them without an `await` between reading the ledger and
saving it, that is why two officials get one outcome. **The knowledge base is saved before the ledger:** a bot that is stopped between the two has the fact, the suggestion still
waits, and the next look finds the fact and marks it (`catchUp()`), so nobody has to press again. If one of the two cannot be saved, the fact is taken out
again (`undo()`), nothing was changed, and a second press is harmless.
**What was added has the button "Take it out again"** (`takeOutSuggestion()`), because the author is told that an official can do that. It is the only way
for a fact under a topic: `!removefact` only knows facts of their own. **It deletes from the live knowledge base, so it knows a fact only by `from`** (`factFrom()`): the refOf() of
every suggestion that brought these words. Never go back to looking for words, names or places: the same member can have sent the same words twice, and then the fact of the other
suggestion went. The same words by the same member are there once, with both numbers, and the fact stays until both are taken out. 'before' in that list is an approval from
before 3.62.0. The official hears it when there is nothing to find, when the words stay, or when `seeds/knowledge.json` has the fact too and would bring it back at the next start.
 A saved message is told to its author FIRST (`kind: 'note'`), and only when that
is up do the officials get it; when Discord refuses this very first one, the record is emptied (`undone()`) and nothing was saved. A refused second one empties nothing, because the author knows already. Taken back by the author, a record keeps `saved_from`
without the words, or the next member would save it again. Such a record has the usual fields plus `source: 'message'`, `saved_from`,
`savedBy`, `savedByName`, and `original_text` when the saver changed the words; an answer to an open question has `source: 'question'`. Both are in
`ANSWER_SOURCES` of `lib/knowledge-gaps.js`: a new source has to go there too, or the daily reset goes on asking for what the bot knows. **The words are never repeated
under the message, only that they were changed, or that a question was put in front (`asked`, saved when only the field for the question was filled in):** whoever saves can write anything into the box, and it would stand there in the bot's name under somebody else's.
The officials see both versions. `channelName()` only knows channels that everybody can see. **A post and a button know a suggestion by `refOf()`, its number AND the time it was made,
never by the number alone:** after an older ledger is put back, the next suggestion gets a number that is still on old posts. `S.byRef()` gives `undefined` when nobody has the
number and `null` when another one has it. **What was turned down after that backup waits again.** What was added is marked again, because its fact is still in. What was taken back or taken out has `out` on
the message under the author's, in `data/saved-answers.json` and without a word about who, and `catchUp()` takes it back once more. The author of any other one gets a new message with the button first (`posts.again()`, only when the old one is `gone`: a post with `over` alone is still there, but Discord takes no change),
and until it is up the post to the officials stays as it is (`isTold()`). The bot finds a lost post by its buttons (`sa:<ref>:out` under the message, `sa:<ref>:add` or `:undo` for the officials), so keep those
ids. `since` in `data/saved-answers.json` is when that file was made: suggestions from before are not told again. The number of the message a post answers (`replyTo`) is only
in there until the post is up, because `!forget` does not look into that file. A post shows a new state only when a field in `SHOWN` changed, so a field that is new on a post has to be added there.

## What Arch AI could not answer

**What Arch AI could not answer** (`lib/open-questions.js`, `lib/open-questions-desk.js`): the bot reads it from the words of its own answer
(`saysItDoesNotKnow()`), because the prompt must not change for it. **Whoever changes how the prompt says "I don't know" has to measure it again**
with the logs of `answer-check.js`: `test/open-questions.test.js` has 35 real answers and 55 made-up ones. In doubt it is an answer: one that was answered on the list is worse than one that is missing.
`isRealQuestion()` also takes questions without a question mark, but not without a subject. Never save who asked or where.
The post on Mondays and the list from `!questions` are replaced by the next one, and both lose a question after 30 days. A question that
is done stays in the file until then, or the same one would be back the next morning. One that was answered has the suggestions with the answers in `answers` (refOf()): when
all of them are turned down, taken out, deleted, or missing after an older ledger was put back, the question waits again (`reopen()`).

### How well it finds what was not answered

Measured on 24 December 2026 with all 8 logs `ac-*.log` (1,026 answers of the real model). I read every answer with a "no" or "not" in it by hand.

| | Before | After |
|---|---|---|
| Not answered, and on the list (hits) | 75 of 75 | 75 of 75 |
| Not answered, and missed | 0 | 0 |
| Answered, but on the list (false alarms) | 1 of 878 | 0 of 878 |
| Answered in part, and on the list (either is fine) | 21 of 73 | 21 of 73 |

| Log | Answers | Hits | Misses | False alarms before | After |
|---|---|---|---|---|---|
| ac-3481 | 157 | 11 | 0 | 0 | 0 |
| ac-3481b | 158 | 11 | 0 | 0 | 0 |
| ac-3494 | 160 | 12 | 0 | 0 | 0 |
| ac-3502 | 162 | 13 | 0 | 1 | 0 |
| ac-354-quick | 6 | 0 | 0 | 0 | 0 |
| ac-354 | 167 | 13 | 0 | 0 | 0 |
| ac-3611 | 189 | 15 | 0 | 0 | 0 |
| ac-cores | 27 | 0 | 0 | 0 | 0 |

The logs only have the words the model uses today, so there are made-up ones as well, half of them answers and half not. The third set was written after the rules were done:

| Made-up set | Found before | After | False alarms before | After |
|---|---|---|---|---|
| 1, the rules were made with it (it has the 10 of the check) | 8 of 40 | 40 of 40 | 15 of 40 | 0 of 40 |
| 2, first try | 18 of 30 | 18 of 30 | 3 of 30 | 0 of 30 |
| 3, first try, after set 2 was used too | 14 of 20 | 15 of 20 | 6 of 20 | 1 of 20 |

Today sets 2 and 3 are at 30 of 30 and 18 of 20, without a false alarm.

**For words nobody thought of it finds far fewer.** An independent check wrote 20 more ways to say "I don't know", and only 5 were found. With the words the model really uses it
is much better: of the 232 answers before v3.61.2 it put 18 on the list, all of them right, and missed one that did not say what was asked ("Where do I find Airship Trade on the home screen?").
So **one week after the release**, read the answers in #arch-ai next to `!questions`, and add the words that were missed to the test and then to the rules.

Questions without a question mark: 15 of the 16 of the check count now (4 before). "For my build, which rune is better" stays out on purpose: nobody can answer it without seeing the build. Of 963 real messages from our channels 136 counted as a question before and 147 now. A message only gets on the list when the bot then also says that it does not know.
In the real #arch-ai transcript the one that was dropped ("Life surge the etched rune, what does it do") is on the list now.

## Tried on the real server

On 24 December 2026, right after the release of v3.62.0, on a computer:

| What | Result |
|---|---|
| `/menu`, all buttons, also on the post of `!menu post` | Each answers in under 3 seconds, and only the one who pressed sees it |
| The rank card (`/rank`, `!rank`, "Show everyone") | Drawn on Railway in under 3 seconds. Whole and sharp |
| `/notifications` | The role is there and gone again within a second. The list moves a little after the first press, because "(edited)" appears under it |
| "Save for Arch AI" on an own message | Text box, note under the message, post for the officials. Nobody gets a ping. "Please don't use it" takes the note away and the words out of the post, and saving it again is refused |
| `!questions` | Of two questions only the one without an answer is on it, without a name |

- **"Save for Arch AI" says no in #beta-testing,** with the words for a closed channel, although everybody can read that one. That is on
  purpose (`mayBeSavedFrom()` in bot.js): nothing from a test may reach Arch AI. So try it in a normal channel, on an old message of your own.
- On a computer it is first under Apps, then XY Elder. After the first use Discord shows it right under Apps ("Frequently Used Commands").
- `!menu post` leaves two lines in the channel: the typed command and the answer. In a channel where only officials write, take both away.
- Not tried yet: a phone, a member without a staff role, a ping that arrives, "Add it" and "Take it out again" with a real suggestion.
