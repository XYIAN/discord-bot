# Forgetting one member

The privacy page ([legal/xy-elder-privacy.md](../../legal/xy-elder-privacy.md)) promises that
the owner deletes what the bot saved about somebody who asks. `!forget` does it. It works
only for the owner and only in `#debug-logs`, because the answer lists what is saved.
Nobody gets a private message about it.

| Command | What it does |
|---|---|
| `!forget @user` | Shows what is saved, place by place, and what the command cannot reach. Changes nothing |
| `!forget @user real` | Deletes it. The answer comes from reading the files again |
| `!forget @user back` | Counts them again. They start at zero |

For somebody who left, use the number of their account instead of `@user`. The same for an official
or anybody else who can read `#debug-logs`: the bot's answers ping nobody, but a tag in your own message
does. A number that Discord does not know and that is in no file is taken for a typing mistake: nothing changes.

## Before you type `real`

- **It cannot be undone.** Look first, without `real`.
- **Suggestions that wait** for a decision lose their words. To keep one, approve it first:
  the fact then stays, without the name.
- **Records** leave the board, and the one before takes the place again, as after
  `!removerecord`.
- **A request for a guild role** that waits goes as well, and nobody sees it any more. The first
  answer says when there is one. Answer it first, or they have to press ⚔️ again.
- **They wrote in the trap channel, and no official has decided yet:** that case stays, whatever you
  type, and so does the mute. It is what keeps a spam bot quiet. Both answers say so, and `real` ends with
  "Not finished". Press **Ban** or **Let them write again** under the post in `#leadership-roundtable` first,
  then type `!forget @user real`. Without a decision the case ends by itself after 7 days.
- **A giveaway:** they are out of one that is open, and cannot win it any more. If they won one, nobody else gets
  that prize by itself: `!giveaway reroll` draws one more winner. If they started one whose result is not out yet, the
  result tells the winners to ask an official for the prize, so somebody else has to have it. Both answers
  name the giveaways by their number.
- **Roles** that the files say the bot gave are taken off. Roles that somebody can also
  have given by hand are only named in the answer. `AI Enabled` and all others stay.
- **"Found by the username alone"** in the first answer is what has no id beside it. If the
  number looks wrong for them, somebody else may have had that name.

## What happens to what

| File in `data/` | What goes | What stays |
|---|---|---|
| `achievements` | Counts, badges, ranks, thank-yous of the last days, perk use | The points of the people they thanked. For about two days a code made from the number stands beside each, so that two thank-yous on one day count once |
| `monthly-award` | Their name on a month they won | The month, without a winner, or it would be awarded again |
| `suggestions` | Id, name, picture link. The words too, if it was not accepted. The first words of a message that was saved for Arch AI with others, also if it was accepted. Their name as the official who checked one. That they saved a message of somebody else for Arch AI. Tags of them in what others wrote. The bot's message under one that waits goes, and the posts to the officials are written again, see below | An empty record with its number, or the merge at the next start would bring it back |
| `open-questions` | Tags of them. There should be none, because the bot takes them out before it saves a question, and nobody saved who asked | The question, and their name if somebody typed it as a word: the answer names it as "question 7". Until 30 days after it was last asked |
| `knowledge` | The name on facts and opinions. Found by the name, because no id is saved there. Tags of them | The fact |
| `server-records` | Everything except the number of the record. Tags of them in the reason on somebody else's | |
| `hero-vote` | Their picks in a vote that is open, and a hero they typed, also on the post | Nothing. A closed vote has no ids, only the heroes and their votes |
| `picture-vote` | Typed ideas, also on the posts. Who voted for what in a closed vote, notes about private messages, setups | The pick in an open vote, until it closes. The number of votes: "Who voted?" then says "and 1 more" in place of the name. The wish for no messages |
| `picture-collect` | The picture they sent in for a vote, with its message to the officials. How often they tried, and who asked for pictures | A picture that is in a vote already, on its post and on its web page. Neither says who sent it. For the web page there is `!picvote page remove`, see [What it cannot reach](#what-it-cannot-reach). **A setup that an official has open with such a picture cannot start any more:** `!picvote new` has to be typed again. Both answers say when there is one. The message of that setup still shows the picture, until **Throw away** is pressed under it |
| `open-requests` | Their requests for a guild role, open or answered. Their name as the official who put somebody on the list or answered. The posts with the buttons and the list in `#leadership-roundtable` are written again, without them | Everything else about the requests of others: who waits, since when, what the answer was. They say "an official" then. The day of the last list |
| `newcomers` | When they joined in the last 7 days, whether they wrote something, and the rest of their welcome | The numbers of that week: they are counted at once, as if the 7 days were over. That they joined, whether they wrote something until now, and whether they left |
| `trap-channel` | What happened after they wrote in the trap channel, once it is over: decided, left, or the 7 days are up. Their name as the official who decided. The posts in `#leadership-roundtable` are written again: one about them without who it was and what they wrote, one that they decided with "an official" | A case that is still open, with its mute, its post and its buttons. What was done and how it ended, on the post. A ban, and a mute that still runs for somebody who left |
| `quiz` | Their answers in a quiz that is open, how many they finished and won, and a new badge that has not been announced yet. In a closed quiz, who they were | In a closed quiz, how many questions they had right, without a name. So the number of players, the places and the winners of the others stay true. In an open one, that somebody was taken out, as a number. `!quiz` then says "and 1 more" or "1 person" in place of the name |
| `giveaway` | Their entry, open or drawn. Their name as a winner, their previews, their name as the official who started one. Tags of them in the name of a prize | **The draw of everybody else:** the order that was drawn only closes up, the other winners have still won, nobody moves up into an empty place, and a `reroll` cannot find somebody who was taken out. How many entered, once it is drawn. If they started one that is still open, a code made from their number until the draw, because they cannot win it. The message of their preview, until an official presses a button under it: it does not work any more |
| `year-awards` | Their places in the awards of 2026. The places of the others stay as they are | The post in #achievements with their name: edit it by hand |
| `year-cards` | The numbers on their card of 2026. The button then says that there is no card | |
| `welcome-dm-messages`, `access-notices`, `activity` | Their entry | |
| `feedback` | Who gave the rating. Tags of them, and their name where the AI said "(by …)" | The rating, the question and the answer |

**Their name inside a sentence** is never changed, because only a person can say whether it
is them: a username can also be an ordinary word of the game. The answer says how many there are
and where: `#5` is a suggestion, `R5` a record, "fact 2" and "rating 4" count from the top of the
file. Names with three letters or fewer are not looked for. To take one out:

- **A fact or an opinion:** `!removefact` or `!removeopinion`, and add it again without the
  name. If it is in the public code too, or is anything else in `knowledge`, it needs a repair
  in the repo ([the playbook](KNOWLEDGE-DROP-PLAYBOOK.md)), or the next start brings it back.
- **An idea in a vote:** `!picvote hide` for whoever typed it. That takes all of their ideas off.
- **A question that Arch AI could not answer:** `!questions remove 7`. It goes from the file and from the posts at once.
- **A suggestion, a record or a rating:** change the file in a shell on the service, and
  restart at once, because the bot holds some files in memory.

**Posts about requests for a guild role and about the trap channel** follow the file. When Discord does not take a change, the
answer says how many posts may still show somebody who was forgotten, also an earlier one. The bot tries
again by itself, also after a restart, until the post is changed or gone. The command answers after it has tried
every post once. For an official who answered many of them in the last 30 days that can take minutes, and
only then are the files cleaned. Typing it again in the meantime does no harm.

**Posts about suggestions** follow the file too, but the command does not wait for them and does not count them: they
are written again within a few seconds, and when Discord does not take that, the bot tries for a day. It knows the ones that still wait
and the newest 300 that are decided. Older ones, and all from before the version with the buttons, stay as they are. So do posts about suggestions that are not in the file any
more because an older copy was put back: delete those by hand in #leadership-roundtable.

**What is on its way at that moment** ends first, and what it saves goes too: an answer to their request, their
own ⚔️, a step of their welcome, what the bot still does about a case in the trap channel that is over, the result of a
quiz, the post about a new quiz badge, a giveaway that is being posted or drawn, and what they are doing as an official
with somebody else's request or case, also with `!untimeout`. Anything else an
official starts in the same second, for example `!picvote new`, can still be saved after it. Look once more afterwards.

What is only in memory (the last questions to the AI, when somebody may ask again, their rank card or card of 2026 of the last 5 minutes, that somebody showed their rank to everybody) goes
too, except the notes about private messages of an open vote, which go when it closes, and who wrote
which message during the last hour, which goes with the hour: the trap channel deletes spam by it. The
other files hold nothing about a member; `NO_MEMBER_DATA` in
`lib/forget-member.js` says why for each.

## Gone means gone

`data/forgotten.json` has the number of the account, the time, and a mark for each username
they had: a short code made from the name and the number. The name cannot be read there, but
the bot knows it again. Whoever is in there is not counted: not live, not by
`!achievements rebuild`, not for Member of the Month. Their thank-yous and reactions still
count for the people who got them. After `back` only what is newer than `back` counts, so a
rebuild does not bring the old counts back. What somebody does after they were forgotten, for
example send a suggestion, rate an answer or join again, is treated like anybody's. One
exception: facts and opinions are saved with the day only, so what they share on the day of the
deletion itself (in UTC) loses their name at the next start.

**A guild role, a giveaway and joining again**, for somebody on the list:

- **They press ⚔️:** a new request, at once, because nothing from before holds it back. It is
  saved like anybody's until 30 days after the answer. The officials cannot help them otherwise.
- **They press Enter under a giveaway,** also one that they were taken out of: they are in, like anybody, until 7 days after the draw.
- **They leave and join again:** the whole welcome, like anybody. Their number and the time are kept
  for 7 days, so that it comes only once. Whether they write something is not saved, and
  they are in no number of new members. Where the new private message is stays saved like for anybody, with
  their number and username: `welcome-dm-messages` keeps the last 500.
- **They joined shortly before they were forgotten:** nobody welcomes them again, also not after a
  restart. A welcome that was not done stops, so they can lack the ArchAddict role: the first answer
  says what is missing. Give it with `!role`.

**The quiz,** for somebody on the list:

- **They play again:** their answers are saved and the result shows them, like anybody. The first
  message they see says so again. They get no counts and no badges for it, also not when you type
  `back` before that quiz closes. To delete this too, type `real` once more.
- **They had played the quiz that is open:** they can play it a second time, because the bot does not
  know any more that they did. By then they know the answers, so the result can show them in first place.
  Nobody else loses anything: the win for the badge goes to the best of the others, and it still counts
  when they were one of only five.

**When a backup is put back** (or the merge with `seeds/` brings something): the ledger is
cleaned whenever the bot reads it, and both files at every start, by the number and by the
marks. So restart the bot after every restore, also after one of the ledger. Only names the
deletion used are taken out. A name that somebody else in the files has too was left alone
then ("is also the name of another account" in the answer), and it is left alone at a start.

The list is not in the weekly backup. If the whole volume is lost, everybody on it is
counted again, and the command has to be typed again for each. If only the list is damaged,
the log says so at the start, and so does every `!forget`. Everybody on it is counted until it is
repaired, and `real` and `back` refuse to write over it. Repair it in a shell on the service (it is
plain JSON), restart, and type `real` again for the people on it. Before the restart both still
refuse, because the bot works with an empty list until then. An entry without a time (`at`) is
taken for all times: what they send later goes too, until `real` has given it one.

## When it was not finished

The answer then starts with ⚠️ and says what is left. Type the same command again: what is
done stays done. Until it is finished, the names stand in `data/forgotten.json` as well,
because the second try needs them, and `back` is refused. If the bot was stopped in the
middle, the next start says so in the log. It sends them nothing more of a welcome, but a request
that waits is on the list of the day until the command is typed again, and the result of a quiz
they are playing names them if it closes before that.

- **An idea is still there:** its post could not be changed. Try again later.
- **"Trap channel: 1 case that nobody has decided yet":** decide it with the buttons under its post, then type the
  command again. "Its post does not say so yet" means that Discord did not take the change: try again later.
- **A file could not be read:** it is damaged. The command only writes over it when the bot
  still has something of theirs from it in memory. Otherwise repair or remove it first.
- **"in a place this command does not know":** the bot saves something new about members.
  Add it to `PLACES`, see below.

## What it cannot reach

- **Posts in channels, private messages, logs.** Delete posts by hand if somebody asks. The bot
  changes only the ones with a typed idea and the ones about requests for a guild role or the trap
  channel. It no longer knows the posts of requests that were answered more than 30 days ago, or before version
  3.55.0, nor those of trap channel cases that ended more than 30 days ago. The result of a giveaway goes on naming who won
  and who started it, and the results of closed quizzes who played. The welcome in `#general` and the line in
  `#cross-server` stay too, and so do the posts about quiz badges, the rank cards with their name and avatar, and the bot's answers
  to commands with a tag of them, like "On the list now: @user" after `!waiting @user`.
- **The web page of a vote.** It never says who voted or who sent a picture in, but a picture of theirs can be on
  it, with the name they gave it. `!picvote page remove` deletes the page of the open vote with all its pictures, and
  with a number from `!picvote history` that of one of the last 200. A run-off after a tie has a page of its own,
  so look for that one too. An older page has to be deleted in the program that makes the pages, see its private repo.
- **Votes in Discord's own polls:** the poll for a game night, and the hero vote of January 2027. The bot only reads how many
  votes each answer got. Who voted is kept by Discord and can be seen on the poll. The bot cannot take
  a vote out of it. Members can do that themselves while the poll is open.
- **The owner's private record of 2026,** a folder on the owner's computer, in no repo: cards, counts and awards. Its README says which files and
  fields to take the member out of. The privacy page promises it, so do it the same day.
- **The weekly backups in `#debug-logs`.** Older ones still have everything.
- **Old copies on the volume** (`….before-restore-….json`, `….damaged-….json`). The answer
  names the ones with something of theirs. Delete them in a shell on the service.
- **The public code.** `seeds/knowledge.json` and `data/knowledge.json` can have the name on
  facts, `seeds/suggestions.json` has their contributions under a key, and
  `CONTRIBUTORS` (Railway and the `.env`) says whose key that is. To clean these too:
  1. Replace the name with `a member` in the `added_by` fields of both knowledge files (also
     the ones called `added_by_…` and `…_added_by`), and take their records out of
     `seeds/suggestions.json`.
     The answer only counts these two files. Names are also in the changelog, the docs, the
     tests, the scripts and `data/knowledge-fragments/`: `git grep -il '<name>'` finds them all.
     Review, `npm test`, release.
  2. Only then take their entry out of `CONTRIBUTORS`. Until then the bot needs it to know
     whose records those are at a start.
  3. `scripts/sync-facts.js` reads old `!addfact` messages again. Delete those messages
     first, or it asks for a new key.

  Older versions of the files stay in the history of the repo.

## When the bot saves something new

`test/forget-member.test.js` reads the code and fails when `bot.js` or `lib/` writes a file
that `lib/forget-member.js` does not know. Decide which it is:

- **Something about a member** (an id, a username, their words): add a place to `PLACES`
  with `look` and `clean`, and a sample to `test/fixtures/forget-member.js`. If the bot
  also holds it in memory, add it to `held` and `save` of the desk in `bot.js`. If something
  about them can be on its way while the command runs, and is saved after that, it has to end first:
  `removeMember()` in `lib/newcomers-desk.js` shows how. If it counts
  members, send it past `counted()` or `isForgotten()`.
- **Nothing about a member:** add it to `NO_MEMBER_DATA` with the reason.

A new field with an id in a file that is already there needs the same. The test cannot see
that one, but the command does: it says that the number is in a place it does not know.

The steps and why they are in this order: `lib/forget-member-desk.js`.
`test/forget-member.bot.test.js` is the rehearsal, with the real bot on real files.
