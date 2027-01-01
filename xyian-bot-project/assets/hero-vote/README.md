# The pictures of the hero vote

One for PvP and one for PvE, with the heroes in the order of the buttons. The heroes are in the file name, and the bot only takes
a picture that has exactly the heroes of the list in `lib/hero-vote-config.js`. After a change there, make them again:

    node scripts/make-hero-vote-pictures.js --paintings <folder with one PNG for each hero>

Then delete the old file. `test/hero-vote.test.js` fails as long as a list and its picture do not match.

The portraits are our own, painted by GPT for this server in December 2026 and January 2027. They show heroes of Archero 2, a game by Habby, so the likeness
is from the game, but no file of the game is in them. Kyle picked each one. The paintings themselves are in a private repo. Names
and colors are drawn by the script.
