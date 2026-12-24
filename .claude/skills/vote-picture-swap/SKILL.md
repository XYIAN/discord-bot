---
name: vote-picture-swap
description: "Exchange the pictures inside an OPEN picture vote without losing a vote, using scripts/swap-vote-pictures.js: rehearse on a test vote, get Kyle's yes, swap, prove it, and go back if needed. Use when Kyle wants better, repainted or fixed pictures in a vote that is already running, says swap, replace or update the vote pictures, or asks whether an image can be changed without starting the vote again."
---

# Swap the pictures of an open vote

For running a vote from start to end, see the `picture-vote` skill.

**The iron rule: a better picture of the SAME choice, never a different choice.**
Whoever pressed "Wukong" voted for Wukong. If the new picture shows something else,
those votes are wrong: ask Kyle about cancelling the vote and starting a new one.

Why no vote is lost: the votes are in the bot's own records, and the post only shows
them. The new files take the old names (`1.png`, `2.png`, …), so the bot's next edit
and the final result use the new pictures without knowing about the swap. Private
messages that voters already have do not change. They link to the post.

## 1. The new pictures

- `1.png` is the first choice, `2.png` the second, and so on. **Name all of them,**
  also the ones that stay as they are. The script makes the large picture of all of them new
  (`board.webp` or `board-other.webp`). A vote from before version 3.52.0 has none: there the
  script adds the tile for Other.
- The same size as before, square, with the same border on every one.
- The file has to be what the name says. The post shows `1.png` and you have a JPEG?
  `sips -s format png photo.jpg --out photo.png`.

## 2. Dry run

The bot's answer to `!picvote` has the link to the REAL vote, never to a test. Use the
main checkout's copy of the script: it has the `.env`, and what it keeps does not go away
with a worktree. Not there? Then that checkout is behind: `git -C "$MAIN" pull --ff-only`.

```bash
MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
node "$MAIN/xyian-bot-project/scripts/swap-vote-pictures.js" '<link to the vote>' \
  1.png=/full/path/first.png 2.png=/full/path/second.png 3.png=/full/path/third.png
```

The large picture needs the package `sharp`. `the package sharp is missing`? Run `npm ci` in the
main checkout.

It names the vote (`🖼️ The REAL vote` or `🧪 A test vote`), lists which file goes
where, and marks a PNG of another size with `⚠️`. It cannot read the size of a JPEG, GIF
or WebP, so there it always names the old one: compare with
`sips -g pixelWidth -g pixelHeight <file>`. Read the list slowly. **The script cannot see
that two pictures are mixed up,** and members would then vote for the wrong one.

## 3. Rehearse on a test vote

In `#beta-testing`, as Kyle in Chrome on the Mac (`picture-vote`, section 2):

1. `!picvote test Swapping pictures? | … | 1 day` with the OLD pictures. Press one.
2. Take the link from the bot's answer to `!picvote test`, not the one from section 2.
   Run the script without `--apply`. The first line has to say `🧪 A test vote`. Then
   add `--apply`.
3. **Press a different picture,** not Other…, so that a picture wins. The numbers change,
   and the new pictures have to stay: this is the bot's own edit.
4. `!picvote close test`. The result has to show the new picture of the winner.

## 4. Kyle's yes

In the picker, with the old and the new pictures side by side: the vote, how many
have voted so far, and that the post changes in front of the people who are voting.
A yes to a picture is not a yes to the swap, so ask for both.

## 5. Swap

The same command as in section 2, with `--apply --real` at the end. Without `--real` the
script leaves the real vote alone. It keeps the old post and its pictures in a folder under
`screenshots/`, looks at the post once more, and only then changes it. It pings nobody.

## 6. Prove it

1. The script ends with `✅ … new pictures. The texts, the numbers and the buttons are
   the same.`
2. Open the post in Chrome. The large picture shows the new ones in the order of the choices,
   and every small one stands by its own name.
3. `!picvote` counts as many votes as the post.
4. After the next vote, look again: the new pictures are still there.
5. **The web page** still has the old pictures, and the script says so. Type `!picvote page`, wait a
   minute, and open the link on the post. If an old picture must not be seen any more, type
   `!picvote page remove` before that and wait for `its web page is down` in `#debug-logs`: only that deletes the
   old files. No link on the post? Then the vote has no page, or one made by hand (skill
   `vote-share-page` in the private repo with the vote pages).

## 7. If it goes wrong

**To go back,** run the command the script printed at the end, from any folder. It puts
the kept pictures in again, and the votes stay as they are. Never commit that folder: it can
hold the names of members who typed an idea.

| The script says | It means |
|---|---|
| `this is the real vote` | Rehearsing? Then the link is wrong. Swapping? Kyle's yes first, then `--real` |
| `the post shows 1.png, 2.png, …` | Other names, or one too few or too many. Use exactly the names it lists |
| `could not be put together into one` | It says which picture and why, for example a GIF that moves. Use another file |
| `somebody voted just now` | The numbers changed while it worked, so it stopped. Run the same command again |
| `not an open picture vote`, `a setup or a preview`, `this vote is over` | The wrong link, or too late. A result is never changed |
| `Discord answered 403` | Not the token of XY Elder. Only the bot that posted a message can change it |
| `The post may have changed`, `not only its pictures` | Look at the post first, then decide whether to go back |

**The post shows one vote fewer than `!picvote`?** Somebody voted in the very second of
the swap. The next vote corrects it, or the bot does within an hour. Nothing is lost.

Report: which pictures, the number of votes before and after, and the folder with the
old ones.
