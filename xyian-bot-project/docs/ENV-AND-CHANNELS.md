# Env vars and channel IDs (single reference)

Use this when setting up `.env` or Railway. The bot (`npm start`) loads `.env` from the directory it is started in, normally the repo root. The scripts in `scripts/` load `xyian-bot-project/.env`, and several also load `.env.local` beside it as an override. A template is in `xyian-bot-project/.env.example`.

## Required to run the bot

| Variable | Description |
|----------|-------------|
| `DISCORD_TOKEN` | Bot token from Discord Developer Portal → Bot |

That is the only credential it needs to start. Since v3.39.0 the bot posts the daily
reset, the recruitment ad and its `#debug-logs` lines with the bot token, to channel IDs.
The old settings `GENERAL_CHAT_WEBHOOK`, `GUILD_RECRUIT_WEBHOOK` and `ADMIN_WEBHOOK`
are gone: no code reads them, the last webhook of our own was deleted from Discord on
2026-12-23, and the settings were removed from Railway the same day. Do not add a webhook for a new channel: add its ID to
`CONFIG.channels` and post as the bot.

The bot needs **View Channel**, **Send Messages** and **Embed Links** in
`#general`, `#cross-server`, the recruit channel, `#debug-logs`, `#leadership-roundtable` and the
two channels of the lane reminder (`#gvg-expedition-strategy`, `#official-projectxy-guild`), plus
**Read Message History** in `#general` (the daily reset checks whether a member has posted
before it cleans up the previous one), in `#general` and `#cross-server` (after a restart the bot
looks whether a new member was welcomed already), in the two channels of the lane reminder (after a
restart it looks for its own post before it sends one), and **Attach Files** in `#debug-logs`.
It checks these at every start and logs
`✅ Post channels healthy: general, recruit, admin, officials, crossServer, lanes-xyian, lanes-projectxy`, or names what is missing.

Not checked at start: **Manage Messages** in `#general` and the recruit
channel. It is needed only to delete the daily resets and recruitment ads that
the old webhooks wrote before v3.39.0; the bot can always delete its own.

The trap channel needs **Time out members**, **Manage Messages**, **Read Message History**
and **Ban Members** in the whole server. The start names the ones that are missing, if the
trap channel is on. A channel the bot cannot see cannot be cleaned up.

It is on only while the bot's own notice is pinned in that channel. Otherwise the start says
`🚨 Trap channel is OFF` and why, nobody is muted, and the bot looks again every hour. The channel
where Discord itself writes "… joined" and boosts (the server's system messages) has to be another one.

For the game events in Discord's event list (`!events on`) it needs **Create Events**.
Not checked at start either: `!events` and `!events on` say it when it is missing, and so
does one line in `#debug-logs`.

## Optional (for full bot or future features)

| Variable | Description |
|----------|-------------|
| `OPENAI_API_KEY` | Turns on Q&A in `#arch-ai`. Without it the bot runs with Q&A off |
| `OWNER_ID` | Discord user ID for owner-only commands. Unset, they are disabled for everyone. `sync-facts.js --apply` needs it too, so that it does not DM the owner |
| `CONTRIBUTORS` | Who the keys in `seeds/suggestions.json` are, see [below](#contributors). Needed to rebuild the contribution ledger, and by `sync-facts.js --apply` and `send-sync-dm.js` |
| `VOTE_PAGES_URL` | Where the bot reaches the program that makes the web pages of picture votes. A private address, `http://` is fine. Its name and port are in the private repo of that program |
| `VOTE_PAGES_SITE` | Where everybody sees those pages, `https://` and nothing after the name. It goes into public posts. **Without both, votes have no web page** and nothing speaks of one. With only one, or one that makes no sense, the log says so at the start |
| `GUILD_ID` | Server ID. Not read by the bot; required by most scripts in `scripts/` |
| `PORT` | HTTP port for /health (default 3000) |

### CONTRIBUTORS

`seeds/suggestions.json` is public and names contributors by key. This variable says
who they are: `key=Discord user id:username`, with commas between the entries.

```
CONTRIBUTORS=c1=<Discord user id>:<username>, c2=<Discord user id>:<username>
```

- **All on one line, without quotes.** With one entry per line, an `.env` file keeps only
  the first one and reads the others as variables of their own.
- In the `.env`, write the whole line. In Railway the name is `CONTRIBUTORS` and the
  value is everything after `CONTRIBUTORS=`.
- The username is the lowercase account name, not the display name. It is the name a
  restored record is credited to, so it stays as it is when a member renames.
- To get an id: Discord, Settings, Advanced, Developer Mode on, then right-click the
  member, Copy User ID.
- It is read strictly. One entry that is malformed or there twice makes the whole value
  unusable, so a typing error cannot credit the wrong person. The bot then runs as
  usual, leaves the live ledger alone, and says in `#debug-logs` which entry it is. It
  also names a key of the seed that has no entry here.
- Never remove or renumber a key: records in the seed use it. A new contributor gets
  the next number.
- Keep it out of the repo, screenshots and issues, the same as a token. How it is used
  and checked: [FACT-SYNC.md](FACT-SYNC.md#who-a-contributor-is-keys-not-ids).

## Railway settings

They stood in `railway.json` until 24 December 2026. Railway stops reading that file on 1 January 2027, so
they are in the service's own **Settings** now, and only there. Nothing in this repo changes them, and no test
sees them.

| Setting | Value | Why |
|---|---|---|
| Builder | Nixpacks | It picks Node 24 from `engines` in `package.json`. Railway calls it deprecated. After a change to another one: `!picvote preview` with three pictures in `#beta-testing`, because `sharp` has to work there too |
| Start command | `node xyian-bot-project/bot.js` | Never through npm: npm reports an ordinary restart as a crash |
| Health check | `/health`, 30 seconds | A version that does not come up is thrown away, and the one before it goes on running |
| Restart policy | On failure, 10 times | |

## Channel IDs (hardcoded in bot)

| Purpose | Channel name | ID |
|---------|--------------|-----|
| Main Q&A (only channel we reply to for normal messages) | arch-ai | `1424322391160393790` |
| AI discussion + reaction-role (vision redirect target) | community-ai-discussion | `1424785709914521701` |
| cross-server (main/day-to-day chat; was Lobby), and the hello to a new member | cross-server | `1425322796820725760` |
| Guild recruit (never reply; only cron sends) | guild-recruit-chat | `1419944464608268410` |
| Daily reset, and the last call of a picture vote (re-resolved by name at start; this ID is the fallback) | general | `1419944149410648115` |
| Debug, errors and deploy notices | debug-logs | `1424329611969433703` |
| Guild requirements (embed posted via !post-guild-requirements or script) | guild-requirements | `1425139641199235133` |
| Changelog (bot posts release notes on deploy) | changelog | `1424784471395274803` |
| Achievements feed (every badge, rank-up and Member of the Month) | achievements | `1547116531161497600` |
| Hero vote and picture votes with their results, and the game night poll; read-only for members. Also the button to send in a picture (`pictureCollect`) and the weekly quiz (`quiz`), each a setting of its own | community-votes | `1585131714437451866` |
| Lane reminder for XYIAN (`lanesXyian`) and for ProjectXY (`lanesProjectxy`) | gvg-expedition-strategy, official-projectxy-guild | `1424147322811580518`, `1539266485648760844` |
| Clips track | clips-and-highlights | `1419944149410648116` |
| Dab Corner track | dab-corner | `1540418122996121720` |
| What officials have to check: new suggestions, new server records, a picture vote that ended in a tie, pictures that members send in, somebody who wrote in the trap channel, a giveaway whose result cannot be posted, the result of a game night poll (these seven fall back to debug-logs) and verification requests | leadership-roundtable | `1498069222801277038` |
| Trap channel: whoever writes there is muted (`CONFIG.channels.trap`). `null` switches it off | do-not-post-here | `1585748042173259980` |
| Excluded from community points | ai-data, beta-testing | `1424530610059350086`, `1429497007814479903` |

## Feature flags (`CONFIG.features` in `bot.js`)

Defaults live in `bot.js`. The owner can switch `aiEnabled` at runtime with `!ai on/off`; that choice is saved to `data/ai-switch.json` and survives redeploys. The others change only in code.

| Flag | Default | Owner-toggleable | What it controls |
|------|---------|------------------|-------------------|
| `aiEnabled` | `true` | Yes (`!ai on`/`!ai off`) | Master kill switch for ALL OpenAI Q&A in `#arch-ai` (text + vision). When off, users see an offline embed and no OpenAI call is made. |
| `visionEnabled` | `true` | No (code only) | Vision-specific flag. If false but `aiEnabled` is true, image attachments are stripped and the question is answered text-only. |
| `visionMaxImages` | `2` | No | Hard cap on images per vision call. |
| `visionDetail` | `'low'` | No | OpenAI image-detail level. `'low'` ≈ 85 tokens/image; `'high'` is much pricier. |
| `visionCooldownMs` | `60_000` | No | Per-user cooldown between vision calls (in milliseconds). |
| `tipOfTheDay` | `false` | No | Adds a random fact to the daily reset embed. |

## Vision trusted roles (`CONFIG.visionTrustedRoleNames` in `bot.js`)

Image attachments in `#arch-ai` only trigger the vision pipeline for members holding one of these roles. Anyone else who attaches an image gets a redirect embed and no OpenAI call.

| Role | Source |
|------|--------|
| `XYIAN OFFICIAL` | Server role |
| `ProjectXY Official` | Server role |
| `Admin` | Server role |
| `Moderator` | Server role |
| `Arch Legend` | Top community rank (20,000 points) |

### XYIAN Guild category (`XYIAN-Guild`)

Private to **XYIAN OFFICIAL**, **XYIAN Guild Verified**, **Admin**, and the bot (same overwrite pattern). `#official-projectxy-guild` is also open to **ProjectXY Official** and **ProjectXY Guild Verified**. `#leadership-roundtable`, `#gvg-expedition-strategy` and `#official-projectxy-guild` are in `CONFIG.channels`; add another one there only if the bot starts posting in it.

| Channel | ID |
|---------|-----|
| gvg-expedition-strategy (renamed from `expedition`) | `1424147322811580518` |
| boss-strategy | `1487167727608266863` |
| shackled-jungle | `1487167728556052752` |
| rune-gear-strategy-and-presets | `1487167729910677564` |
| leadership-roundtable | `1498069222801277038` |
| official-xyian-guild | `1424140203152375989` |
| official-projectxy-guild | `1539266485648760844` |
| requests | `1487099280228614194` |
| a2-strategy-forum (forum) | `1487095169743327303` |

### Strategy category (`Strategy`)

Public channels (no permission overwrites — @everyone can view and post). Welcome embeds posted in each.

| Channel | ID |
|---------|-----|
| arch2-wiki (forum) | `1421930658737164531` |
| umbral-tempest | `1419944602651197511` |
| arena-pvp | `1421948149827895498` |
| fishing-event | `1429496650627551332` |
| gem-spending | `1487582830702759936` |
| campaign-and-hard-mode | `1487582836327186482` |
| peak-arena | `1487582841507151883` |
| sky-tower-and-challenges | `1487582846548971620` |
| abyssal-tide | `1487582851808624731` |
| boss-strategy | `1487582856732606596` |
| rune-and-gear-builds | `1487582861912444979` |
| event-guides | `1487582867822215300` |
| all-star-cup | `1487582873094721789` |
| airship-trade-mode | `1563903165903016058` |

### Achievement roles

Listed in `ACHIEVEMENT_ROLES` (`lib/achievement-tracks.js`) and created by
`scripts/create-achievement-roles.js`. The bot finds them by NAME, so do not
rename them in Discord.

| Role | Earned by |
|------|-----------|
| Arch Mentor | 5 thank-you points: thanked 5 times by other members, once a day per person |
| Build Theorist | 50 strategy-channel messages |
| Runesmith | 25 messages in #rune-and-gear-builds |
| Ambassador | 30 different days in #cross-server |
| Hearthguard | 30 different days in either guild's channels |
| Clip Director | 5 posts with a clip or screenshot in #clips-and-highlights |
| Member of the Month | Most appreciated posts last month; one holder at a time |
| Arch Adept | First Arch AI question |
| Dab Corner Regular | 7 different days in #dab-corner |

### Community rank roles

What earns each rank is in the [Achievements section](#achievements-v3350) below.
The strategy-only XP ladder (100 / 350 / 750 / 1500) was replaced in v3.35.0.

| Role | ID | Color |
|------|-----|-------|
| ArchAddict (everyone, on join) | `1424599883502977024` | `#5A017A` (Purple) |
| Arch Tactician | `1488667635326386226` | `#7289DA` (Steel blue) |
| Arch Veteran | `1488667640384979012` | `#2ECC71` (Emerald) |
| Arch Warlord | `1488667645741105203` | `#FFD700` (Gold) |
| Arch Legend | `1488667650841116693` | `#00FFFF` (Bright cyan) |

**Order matters.** Discord lists a member under their highest displayed role and
colors their name from their highest colored one. Until 2026-12-22 all four ranks
sat below ArchAddict with Tactician on top, so every Veteran was listed as a
Tactician. Keep them Legend, Warlord, Veteran, Tactician, just above ArchAddict.
A role the bot creates lands at the bottom: move it if it should show.

### Read-only channels (Rules & Requirements category)

These channels have `@everyone` denied SEND_MESSAGES, ADD_REACTIONS, and CREATE_THREADS. Only the bot (ADMINISTRATOR) can post.

| Channel | ID |
|---------|-----|
| guild-requirements | `1425139641199235133` |
| archero-addicts-community-rules-and-safety | `1425139850599731365` |
| arch-ai-privacy-policy-and-disclosure | `1425139939758178375` |

### Server roles reference

| Role | ID | Purpose |
|------|-----|---------|
| XYIAN OFFICIAL | `1424144223501815808` | Guild leadership — admin bot commands, pin messages |
| Admin | `1424144920096014448` | Full admin — kick/ban/manage channels/roles (AI channels protected) |
| Moderator | `1492192809426620566` | Mod duties — kick, mute/timeout, delete messages, manage suggestions |
| XYIAN Guild Verified | `1424146498475659415` | Verified guild members — Q&A access, bypasses tier checks |
| ProjectXY Official | `1539266483022987275` | ProjectXY leadership — same bot commands as XYIAN OFFICIAL |
| ProjectXY Guild Verified | `1539266483794747452` | Verified ProjectXY members — same access as XYIAN Guild Verified |

### AI channel protection

Admin and Moderator roles are denied MANAGE_CHANNELS and MANAGE_ROLES on:
- `#arch-ai` (`1424322391160393790`)
- `#community-ai-discussion` (`1424785709914521701`)

To get a channel ID: Discord → User Settings → App Settings → Developer Mode ON → right‑click channel → Copy ID.

## Achievements (v3.35.0)

State: `data/achievements.json` (state-store, on the volume) — per-(track, member)
stats and unlock dates; `data/ai-switch.json` — the owner's `!ai on/off` choice.
Both gitignored; missing means empty.

Tracks and thresholds live in `lib/achievement-tracks.js`; every rung is
`stat >= threshold`, calibrated on real traffic (the arithmetic is beside each
number). Roles the engine grants, resolved BY NAME:

| Role | Track | Earned by |
|---|---|---|
| Arch Tactician / Veteran / Warlord / Legend | community | 100 / 300 / 5,000 / 20,000 community points (1 per message, once a minute, anywhere but bot plumbing and #guild-recruit-chat) |

The badge roles are listed under [Achievement roles](#achievement-roles) above.

Arch Scholar / Arch Sage remain the CONTRIBUTION ladder (approved suggestions,
`lib/contributions.js`) — a different thing, shown side by side in `!rank`.

**Leadership track** (v3.36.0): every member a leader verifies or grants access to
(`!verify` / `!newxy` / `!newpxy` / `!grant` / `!invite-ai` / `!role add`) counts
toward Door Opener (1) → Recruiter (5) → Roundtable Steward (25) → Roundtable
Marshal (100). Not channel-based; nothing to replay — counts from launch.

**Role-grant audit** (v3.36.0): all of those commands go through
`grantRoleAudited()` in bot.js, so #debug-logs carries a uniform line per grant
(role → member, by whom, via which command, in which channel) and a line per
failure: permission denied (who tried what), role missing, already held, role
above the bot, or Discord refusing the change. A button under a verification
request leaves the same lines as `!newxy` / `!newpxy`, because it does the same.
The request (⚔️ on the welcome DM) is posted in #leadership-roundtable with these
buttons, and #debug-logs gets one line about it. Whoever has waited for more than 12
hours is on the list there at 9 AM Pacific, and everybody is on the one that `!waiting`
makes (`lib/open-requests.js`).

**Off the list without a role** (v3.63.0). Two buttons, so that the two reasons can be told apart later:

| Button | When | Saved in `closed` | Line on the post |
|---|---|---|---|
| **Handled** | taken care of in another way | `how: 'handled'`, `by`, `at` | ☑️ … handled by … |
| 🗑️ **Remove** | wrong, or not allowed: should not be on the list | `how: 'removed'`, `by`, `at` | 🗑️ … removed by … |

Both are kept for 30 days like every answer, and for a week both hold back another ⚔️ of that member, who then
reads that an official has looked at the request. Taken off by mistake: `!waiting @user` puts them back. With four
buttons a member takes 6 of Discord's 40 parts, so one list has buttons for 6 members and counts the rest.

**Whoever leaves the server comes off by itself:** the bot looks once a minute, and asks Discord anew right before
every list. The request is closed with `how: 'left'`, the post that showed it says `👋 … left the server`, the
next list is without them, and #debug-logs gets one line, without a ping.

**A line names the member first and has the tag last:** `**name in the server** · username · @tag`. The phone app
shows "@unknown-user" for a tag of somebody it has not loaded, which is nearly everybody who never writes. The posts
ping nobody, so Discord sends no names with them, and the bot cannot change that. On 26 December 2026 a list showed
that for 5 of 6 members, and all 6 were in the server.

`!achievements rebuild [dry]` (owner) replays channel history through the same
reducer: stats are recomputed, unlocks are merged (never removed), roles granted,
one admin summary, nothing announced per member. Run it after any threshold
change. `scripts/achievements-report.js` previews the same computation locally.
