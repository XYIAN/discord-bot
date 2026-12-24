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

For somebody who left, use the number of their account instead of `@user`. A number that
Discord does not know and that is in no file is taken for a typing mistake: nothing changes.

## Before you type `real`

- **It cannot be undone.** Look first, without `real`.
- **Suggestions that wait** for a decision lose their words. To keep one, approve it first:
  the fact then stays, without the name.
- **Records** leave the board, and the one before takes the place again, as after
  `!removerecord`.
- **Roles** that the files say the bot gave are taken off. Roles that somebody can also
  have given by hand are only named in the answer. `AI Enabled` and all others stay.
- **"Found by the username alone"** in the first answer is what has no id beside it. If the
  number looks wrong for them, somebody else may have had that name.

## What happens to what

| File in `data/` | What goes | What stays |
|---|---|---|
| `achievements` | Counts, badges, ranks, thank-yous of the last days, perk use | The points of the people they thanked. For about two days a code made from the number stands beside each, so that two thank-yous on one day count once |
| `monthly-award` | Their name on a month they won | The month, without a winner, or it would be awarded again |
| `suggestions` | Id, name, picture link. The words too, if it was not accepted. Their name as the official who checked one. Tags of them in what others wrote | An empty record with its number, or the merge at the next start would bring it back |
| `knowledge` | The name on facts and opinions. Found by the name, because no id is saved there. Tags of them | The fact |
| `server-records` | Everything except the number of the record. Tags of them in the reason on somebody else's | |
| `picture-vote` | Typed ideas, also on the posts. Who voted for what in a closed vote, notes about private messages, setups | The pick in an open vote, until it closes. The number of votes: "Who voted?" then says "and 1 more" in place of the name. The wish for no messages |
| `picture-collect` | The picture they sent in for a vote, with its message to the officials. How often they tried, and who asked for pictures | A picture that is in a vote already. Its post does not say who sent it. **A setup that an official has open with such a picture cannot start any more:** `!picvote new` has to be typed again. Both answers say when there is one |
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
- **A suggestion, a record or a rating:** change the file in a shell on the service, and
  restart at once, because the bot holds some files in memory.

What is only in memory (the last questions to the AI, when somebody may ask again) goes
too, except the notes about private messages of an open vote: those go when it closes. The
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
middle, the next start says so in the log.

- **An idea is still there:** its post could not be changed. Try again later.
- **A file could not be read:** it is damaged. The command only writes over it when the bot
  still has something of theirs from it in memory. Otherwise repair or remove it first.
- **"in a place this command does not know":** the bot saves something new about members.
  Add it to `PLACES`, see below.

## What it cannot reach

- **Posts in channels, private messages, logs.** Delete posts by hand if somebody asks.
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
  also holds it in memory, add it to `held` and `save` of the desk in `bot.js`. If it counts
  members, send it past `counted()` or `isForgotten()`.
- **Nothing about a member:** add it to `NO_MEMBER_DATA` with the reason.

A new field with an id in a file that is already there needs the same. The test cannot see
that one, but the command does: it says that the number is in a place it does not know.

The steps and why they are in this order: `lib/forget-member-desk.js`.
`test/forget-member.bot.test.js` is the rehearsal, with the real bot on real files.
