# Hero vote, rebuilt: one post, every three months

Status: built, not released. The owner picked the heroes and the words of the post on January 1, 2027. Nothing members notice goes out before the owner has said yes to the exact
post, the two lists and the pictures.

## Why

The vote of January 1, 2027 was two of Discord's own polls, one for PvP and one for PvE. They looked
like the same post twice. The owner asked for: every three months, both in one message, pictures, our own
heroes for each, and "Other" where a member types one.

## What changes

| | Before | After |
|---|---|---|
| When | The 1st of each month | January 1, April 1, July 1 and October 1, 10 AM Pacific, open 7 days |
| Where a member votes | Two polls | One post with a red part (⚔️ PvP) and a green part (🏰 PvE) |
| Heroes | Ten each | Our own, six for PvP and five for PvE, plus "Other…" with a box to type in |
| Pictures | None, a poll cannot have them | One for each part, with its heroes |
| Who sees what | Discord keeps the votes | The bot keeps one pick per member and part until the vote closes. Typed heroes show on the post with the name |

The result post stays: a ranking for each part, compared with the last vote that had enough votes.

## Why not the picture vote as it is

A picture vote is one question, two to six choices and one pick per member. Two questions in one post need
two picks per member, so the hero vote has its own small module, `lib/hero-ballot.js`, with the same pattern
and the same cleaning of typed words. `lib/picture-vote.js` is not changed.

## Discord's limits

- A post holds 40 parts, nested ones included. This one has 30. A section with a thumbnail for each of the
  thirteen choices would need more than 40, so each part has one large picture instead.
- Five buttons in a row, but on a phone a row of four already wraps. So there are at most three, in the order of
  the picture above them. With six heroes "Other…" has the last row for itself, and a bar across the picture.
- 4,000 characters in all text of a post. So at most six typed heroes are listed in each part, then "and 3 more".
- A poll cannot be edited and shows no pictures. This post can be edited, so the numbers on it are live.

## January 2027

The two polls were cancelled on January 1, a few hours after the start, and January has no result. So the first
vote is the one of April 1, and it is compared with nothing.

**The version before this one still votes every month.** Until this is released, it posts two polls again on
February 1, 2027 at 10 AM Pacific, unless the owner types `!herovote off`. If that happens, the new code
closes those polls and posts their result. It never edits them.

## Trying it out

`!herovote preview` shows the post with dead buttons, and `!herovote test` a working one for an hour. Both only
in #debug-logs, where no member can look. A test pings nobody and is in no history.

## Pictures

`scripts/make-hero-vote-pictures.js` draws the two pictures from one painting for each hero. Names are drawn
by the script, never painted. The heroes are in the file name, so a changed list never goes out with an old
picture: then the post goes out without one, and #debug-logs says so.
