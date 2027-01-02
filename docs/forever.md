# Forever leveling

## Guild directory

The Forever hub and navigation link to `/forever/guilds`. The public directory at
`GET /api/forever/guilds` includes every approved, non-hidden guild, including those
waiting for their first roster but not those Blizzard has not found for three days (renamed or disbanded; `missingGuilds`), with its crest, founding date, level 60 count, average item level of ranked
members and bosses killed and place in each current raid (from the record and raid snapshots), its Guild Master
(the roster's rank 0) and its level 60s per class, drawn as one bar in class colours. It also counts
members seen online in the last 7 days (Blizzard saves a character only while it is online) and members who
reached level 60 in them, dated by the level 60 estimate when there is one. Search,
faction/ruleset filters and sorting by size, activity, level 60s, item level, raid progress, age or name
run in the browser over the summaries; lists display 50 results per page. The column headings sort the list;
a second press reverses size, age and name. Members who reached level 60 this week are a sort of their own.
Browsing choices are kept in the URL. Returning from a roster restores the filtered
page and focuses the guild's row. At 1,000px and below each guild becomes a card and a sort menu replaces the headings.
Below 1,240px the Guild Master column is left out, and below 1,130px the founding date. Unfetched roster sizes sort after known sizes in either direction.

`GET /api/forever/guilds/:id` applies the same visibility rules, except that a guild Blizzard no longer finds keeps its
page for old links and its raid kills. It returns the saved
roster, including untracked members, with each member's guild rank (0 is the Guild Master; Blizzard sends no
rank names) and when tracked members were last seen online. Only publicly
tracked characters receive profile links. Neither endpoint exposes moderation data.
Faction and ruleset come from Blizzard's guild API; every member shares its guild's ruleset.
A guild not yet read from the API shows neither. The directory summary uses a server-prepared shared snapshot;
individual rosters still read the saved data directly. Neither adds external Armory requests.

EU guild pages live at `/forever/guilds/<slug>`. Older links with the guild's ID still load and
the page replaces the address with the slug. Rosters show each tracked member's portrait, main
talent tree (the tree with the most points), item level, talent split, professions, achievements, honorable kills,
epics equipped (from the records snapshot, so from level 40) and when it reached level 60, and can be filtered by class.

**Guild data** comes from the profile API (`/data/wow/guild/<slug>?namespace=profile-forever-eu`;
Forever guilds have no realm): name, faction, ruleset, crest and founding time. The profile worker reads
it in the same turn as a guild's first roster, then weekly, or daily while the guild has no crest (`guildCheckedAt`). A failed read fails that
roster turn and keeps the stored data. Crest artwork names match the retail crest files the site already
serves. As on the retail pages, crests are drawn at 128px, where their layer offsets are tuned, and scaled
down with CSS.

## Background page caches

Analytics, Namegame and the guild directory warm at server startup, then check every
15 seconds for snapshots at least 30 seconds old, even without visitors.
API processes run the warmer. Each page refreshes
independently, with shared leases preventing duplicate builds across processes. A slow
or failed page refresh does not block the other pages; failures retry on the next tick.

These snapshots have a 60-second lifetime and use the existing isolated
`forever_leaderboard_cache` and `forever_leaderboard_leases` collections, plus an
in-process cache. Refreshing ahead of expiry keeps data ready between visits.
Fresh saved snapshots survive API process replacement. The last fresh result remains
readable during a proactive refresh; a genuinely cold or expired snapshot still waits
for a build. Shutdown stops the schedules and drains active builds.

Each read checks the indexed moderation revision. Admin visibility/status changes and
automatic guild moderation invalidate all three pages across processes immediately.
An older in-flight build cannot publish into the new revision. Normal roster, level and
name-score updates appear through the periodic refresh without requiring a page visit.
Name Game checks a revision written with score batches, roster membership changes and
rated character guild changes. An unchanged revision reuses the ranked population during
proactive refreshes. Hard expiry and a 15-minute reconciliation rebuild it from source.

`node --test -r ts-node/register test/forever-snapshot.test.ts` covers startup and idle
warming for all three pages, shared reuse, concurrency, failures, moderation and shutdown.

## Namegame

The Forever hub and navigation link to `/forever/namegame`. Its overview shows the top five overall and
in each humor category; each list's heading opens an expanded searchable, sortable leaderboard, where a strip
of all the lists switches between them.
`GET /api/forever/namegame/overview` returns all nine previews and their counts from the same snapshot.
The overall expanded view uses `?view=all`; category views use `?category=wordplay`, for example.
The public API at `GET /api/forever/namegame`
accepts `category`, literal case-insensitive `search`, `sort` (`score-desc`, `score-asc`, or `name`),
and a one-based `page`. Each page contains up to 48 names. The default order is overall score,
then name and character ID for stable ties. Ranks are scoped to the selected leaderboard and stay fixed
while searching or changing the sort order.
The screen keeps criteria in the URL, retains results during loading, and prefetches the next page.

One projected name population is cached for 60 seconds using the existing Forever shared snapshot/lease
collections and an in-process cache. Concurrent requests share the build; search, sort, counts and pagination
run on that snapshot. Each request checks the indexed moderation revision before using cached data.
Admin moderation invalidates it across processes; background warming refreshes worker roster/score updates.
The browser checks for updates every 30 seconds, with a 15-second query freshness window.

The backend worker automatically scores existing and newly eligible tracked characters when `OPENAI_API_KEY` is configured.
Guild imports must belong to an approved, visible guild's current roster. A profile can establish membership before
the first roster fetch. Independently confirmed characters and legacy admin/seed entries qualify on their own.
Eligibility is checked when building the snapshot, so moderation also applies to previously rated names.

Each Responses API request sends up to 64 names with their own guild context to `gpt-6-luna` at medium reasoning
effort. The rubric and strict output schema live in `forever-namegame-rating.ts`. Every character has its own
required output slot and gets one overall 0–100 score and a primary humor category. Existing scores survive
guild moves, pauses, worker restarts and rubric edits.

The worker claims character IDs and records the batch in MongoDB in one transaction. It saves the OpenAI background
response ID, polls that generation, then commits the scores and removes the job together. An explicit submission
rejection backs off and retries. An ambiguous submission, invalid result or expired response keeps its claims to
prevent duplicate scoring. Inspect `forever_namegame_batches` and the worker logs for these exceptions. If a submission
lost its acknowledgement, match the batch ID to `namegame_batch` in OpenAI request metadata, record the original
`responseId` on the batch and clear its `error` to resume polling. A process interruption before acknowledgement
can leave the same case with neither field set.

## Character profiles, records and raids

Character pages are one page: the Armory-style gear and render first, then record ranks (led by the
character's place in the race to level 60, in leveling leaderboard order), raid progress,
talents, professions, achievements, statistics and the leveling journey in a grid, with a section rail
that follows the scroll. Older `?tab=` links scroll to the matching section. Renders use the collectible
cards' alpha fitting, so each figure fills the space from head to feet without cropping. Profiles link to
the Blizzard Armory, Warcraft Logs (`forever.warcraftlogs.com/character/<region>/<ruleset>/<full name>`, ruleset lowercased with
spaces as dashes) and Raider.IO (`forever.raiderio.com/characters/…`, the same way); the last two are left out while the ruleset is
unknown. Guild pages link to the same three, with Raider.IO under `/guilds/…` and Warcraft Logs by the ID of the guild their raids
are logged under, when one is known (the first of `ids` in `forever_log_guilds`).
Each equipped item opens its page in Wowhead's Forever database (`wowhead.com/forever/item=<id>`), which
shows Forever's own version of reused vanilla items. Guild pages add level 60
counts, class mix, average item level and raid progress. `/forever/characters?board=…` ranks characters. The
API still returns the top three under the current filters (`podium`), which the tables no longer show apart.
Leveling, records and roster tables share one row: character with main talent tree, class and race, then guild,
figures, talent split and primary professions with their skill (gold when maxed), and last seen. Each records board
also shows item level, achievements, quests, mounts, exalted reputations and honorable kills beside its own figure,
headed by their board icons. On phones each row becomes a card instead of scrolling sideways; the extra record
figures are left out there. Its name search keeps each character's global rank. Its search, filters and page, like those of the leveling board, are kept in the URL.
On phones the filters of every board fold behind a **Filters** button. `/forever/raids` opens on every current raid together: guilds rank by bosses killed, then by who
reached that count first. `?raid=` shows one raid, with its standings, first kills and recent guild kills. Standings show the first 25 guilds until
the rest are asked for. A row of boss icons is one tab stop, moved along with the arrow keys. A killed boss's icon opens
its log, there and on guild pages. Verified 10 December 2026.

**Gear, talents, professions, PvP, statistics and achievements** of every character from level 10 come from
the official profile API (`profile-forever-eu`): `/equipment`, `/specializations`, `/professions`, `/pvp-summary`,
`/achievements`, `/achievements/statistics`, `/appearance` (the look, for the 3D character) and `/character-media`
(the images). A failed read of the last two keeps what was read before rather than failing the character, unless it is
a rate limit or authorization error. The Blizzard worker (`forever-blizzard.worker.ts`, lease
`blizzard`) reads a level 60 when the profile worker sees a new save (`statsNextCheckAt` set; null once read),
so idle 60s cost nothing. Below 60 there is no save signal, so characters are checked on a schedule
(`DETAIL_TIERS` in `forever-policy.ts`): levels 40 to 59 every 12 hours and levels 10 to 39 weekly, with
never-read characters due at once. A check starts with `/achievements` sent `If-Modified-Since` the last save
seen; every section shares that time, so a character not played since answers 304 and costs one request.
Each four-second turn takes one character: a due level 60 first, then 40 to 59, then 10 to 39, each from its
own partial index. A visitor's **Refresh** goes ahead of all of them (see [Refreshing a character](#refreshing-a-character)). A 404 waits a day; other failures back off from an hour. Rate limits and authorization
errors pause the worker. Records boards rank characters from level 40, whose details are read at least twice a
day; the item level board, guild average item levels and the hub's best geared rank level 60s only, since
leveling gear is replaced too often to compare.

**Alts** are matched by account-wide achievements (`forever-accounts.ts`). Class and profession milestones,
Spelunker, PvP ranks and similar achievements are earned once per account and show on each of its characters
with the same completion time, rounded to the whole minute; exploration and other per-character achievements
carry exact seconds. Every details read stores a character's whole-minute completions in
`forever_account_signals`. Two characters are on one account when they share at least five and disagree on
none; a completion one lacks is no evidence, as an alt learns newer ones only when played. Profiles list the
other visible characters of the group (`alts`), grown through matches of matches, and list none if any two
members disagree or the group passes 50. On first start the worker seeds the collection from stored details.
Verified against production data on 1 December 2026: pairs sharing four or more never disagreed.

Each item keeps the parts of its tooltip apart (binding, armor, weapon damage, typed stats, enchants,
durability, class and other requirements, effects, flavour text, set pieces worn, set bonuses with their
counts, sell price and required level), so
pages lay tooltips out in the game's order, as Wowhead does (`gearTooltip`), with class names in their
colours. Profiles stored before that keep flattened lines, which are sorted into the same parts by their
wording. The Blizzard worker re-reads their equipment (one request each) in turns no character needs, until
none is left; characters no longer shown, and failed reads, are skipped (`armory.gearUpgradeFailedAt`). Blizzard leaves out most "Equip:" effects, though: 123 of 162 worn items sampled on
5 December 2026 lacked at least one effect Wowhead shows. So each item ID is also queued in `forever_items`
(`effectsNextCheckAt`) for Wowhead's Forever tooltip (`nether.wowhead.com/forever/tooltip/item/<id>`, the
unofficial endpoint its tooltip script reads). The Wowhead worker (`forever-wowhead.ts`, lease `wowhead`)
reads one item every two seconds and keeps only the "Equip:", "Use:" and "Chance on hit:" lines and the item level
(`wowheadLevel`). Patches and hotfixes change Forever's items, so every item is read again three days after its last read
(`ITEM_RECHECK`), as is Blizzard's item level: on 25 December 2026, when both were still read only once, 17 of 40 sampled
Forever items had other effects on Wowhead than ours, and 11 another item level. The rest of a tooltip is as Blizzard
reported it at the character's last details read, so a character not played since a patch can still show the item's old stats.
A tooltip naming a different item, or a 404, is retried weekly. Other failures pause the worker for ten minutes.
Tooltips add the Wowhead effect lines Blizzard's lack (without Wowhead's "Proc chance" and "10ms cooldown" notes).
Blizzard's amounts include the wearer's talents ("Deal 160 to 197 Holy damage" on a paladin where Wowhead's says "151 to
185"), so an "Equip:" line is matched by its wording without the numbers; Wowhead's "Use:" and "Chance on hit:" lines are
used only where Blizzard has none of that kind, as the two always listed equally many (954 item and effect combinations
on 25 December 2026). The character's own enchants, durability and set count still come from Blizzard. Blizzard lists bonuses such as
spell power, hit or attack power as stats; once Wowhead's "Equip:" lines are read they replace them, and
until then those stats show as green lines. Bonus armor and mana or health regeneration stay as stats, as
Wowhead shows them. A comparison of 85 worn items on 5 December 2026 found nothing else Wowhead has that
Blizzard lacks, apart from item levels (below). Should Wowhead change or block the endpoint, tooltips fall
back to Blizzard's data. Clicking an item opens Wowhead in a new tab and keeps our tooltip shut until the pointer
comes back to the slot or focus moves to another element. Paperdoll columns form no stacking layers of their own,
so an open tooltip is never covered by another slot. A tooltip opened by the mouse sits above and right of the
cursor and follows it, as on Wowhead, turning below it rather than under the sticky top bar; keyboard focus and touch keep it beside the slot. Enchantments and each
kind of effect (Equip, Chance on hit, Use) are set apart by a small gap. Talents come from the active talent group (see **Talent trees** below). Sections are
stored in `forever_character_details`, beside the character, so leaderboard scans stay small.

**Renders and portraits** are Blizzard's files, at the addresses `/character-media` names. Since early December 2026 a
newly saved character's are filed under `render.worldofwarcraft.com/forever-eu/character/<number>/<id % 256>/<id>-…`; the
number cannot be worked out from anything else Blizzard sends. The older address without it still answers, with an image
that no longer changes. Every details read stores the addresses, and characters not read since (`imagesReadAt` missing)
are read separately, up to four per worker turn, highest level first. Blizzard replaces the files without changing their
addresses, so ours end in `?v=<time of the read>`, which Blizzard ignores: after each read browsers and the image cache
load the image again. The render proxy (`/api/ccg/render`) keeps Forever renders for an hour, against 30 days for the
collectible cards' renders, and the image optimizer for at least four.

**3D character.** The gear tile draws the character with Wowhead's model viewer (`ForeverModelViewer.tsx`),
the one on Wowhead's item pages, and shows the render image until the model has loaded, or for good when there
is no WebGL or the viewer fails. The viewer build is pinned (`35ee72d`) and loads on demand with jQuery from
cdnjs (with an integrity hash). Wowhead sends no CORS headers, so the viewer and its model files come through
the `/modelviewer/classicplus/*` rewrite in `next.config.ts`, keeping Wowhead's 30-day cache headers. The
mouse wheel scrolls the page, and nothing is drawn while the model is off screen. The component handles dragging
itself instead of the viewer: a sideways drag turns the character, the camera never tilts, and on touch screens a
vertical swipe scrolls the page. The canvas reaches 80px past the figure above and below, under the identity bar,
so tall shoulders and helmets are not cut off; the component resizes it with the figure and steps the camera back
by the same ratio, so the character stays the figure's size. These use the renderer's `azimuth`, `zoom` and
`onResize`, which need the same recheck as the weapon patch when the pin changes. The profile's `model`
(`characterModel` in `forever-appearance.ts`) gives Wowhead's model ID for the race and gender (both Skyborne races
use 218 and 219), `[inventory type, display ID]` for each armour piece, the weapons, and the character's
customization choices from `/appearance` (skin colour, face, hair and the rest; Wowhead's files know the same IDs).
Each worn item shows its transmog: `/equipment` names it by item modified appearance ID. "Hidden" transmogs have
display 0 (or an empty display) and draw nothing. A transmog the tables do not know yet shows the item's own look.
Blizzard reports some ranged weapons as transmogrified to the main hand's melee look (all four ranged transmogs among
28 level 60s checked on 8 December 2026), which the game does not allow, so a ranged transmog that is not a ranged
weapon is ignored. Blizzard's API has no display IDs; Forever's game tables do. The appearance worker
(`forever-appearance.ts`) reads `ItemModifiedAppearance`, `ItemAppearance` and `Item` from wago.tools (branch
`wowf`) once a day and mirrors every wearable appearance into `forever_appearances` (display, inventory type,
sheath type, and whether it is the item's own look), writing only rows that changed.
**Weapons.** Hunters hold their bow, gun or crossbow with melee weapons put away; rogues and warriors hold their
melee weapons with the ranged weapon slung on the back (thrown weapons on the hip); other classes hold their melee
weapons, and wands, relics, idols and librams are not drawn. The viewer itself can only hold every weapon or put
every weapon away, and has two weapon slots. `viewerWeapons` (`frontend/src/lib/forever-model.ts`) assigns weapons
to its main hand, off hand and quiver slots (the quiver slot carries a third weapon) and picks an attachment point
for each from its sheath type. `ForeverModelViewer.tsx` patches the viewer's attachment method (`Az` in the pinned
build) to use those points. If the method is missing, the character gets the viewer's own put-away look and the
third weapon is left off. Recheck the patch whenever the pinned build changes. A character whose look has not been
read gets the default look: the viewer draws an empty choice list as a black silhouette, so none is sent.
Gender comes from the profile summary (or the public Armory page); characters without one are read in full
once. A guild roster names no gender, so a roster member below 60 without one, which otherwise gets no profile
reads, is queued for a single read at a time spread over six hours; a read that fails or finds no gender is
tried again a week later (`coveredMemberSchedule` in `forever-policy.ts`). Limits: a character's look and transmogs
appear from its next details read; characters read from the public Armory page keep the default look; and Wowhead
could block or change the files at any time.

**Talent trees.** The talents tile draws the class's three trees as small grids, with learned talents lit and
arrows between talents; a click opens them full size in a dialog with each talent's name and rank. Forever's
talents are one trait tree per class, and Blizzard's API names learned talents only by trait definition ID. The
same daily pass of the appearance worker reads `TraitNode`, `TraitNodeXTraitNodeEntry`, `TraitNodeEntry`,
`TraitDefinition`, `TraitEdge`, `SpellName` and `SpellMisc` from wago.tools (`forever-talents.ts`) and stores one
layout per class in `forever_talent_trees`: column groups more than 1,200 units apart are separate trees, talents
sit 600 units apart, and stray nodes off the grid are left out. A download that yields fewer than nine class trees
is not stored. The profile's `talentTree` fills the layout with the character's ranks (a choice node shows the
learned option), and names each tree after the Blizzard spec whose talents it holds. A tree with no points has no
name unless Blizzard lists all three specs. Characters fall back to the per-tree list of learned talents until the
trees are stored. Table rows show the talent split (such as 31/20/0) worked out against the same layouts
(`talentSplit`), because Blizzard lists only the specs with points and their order cannot stand in for tree order;
before the class's trees are stored the split is left empty.

**Wowhead talent data.** In the dialog each talent links to its Wowhead page at the character's rank
(`/forever/spell=<spell>?def=<talent ID>&rank=<rank>`, as Wowhead's own calculator links it), and its tooltip adds
the talent's description at that rank (the first rank while unlearned). The header links the whole build to Wowhead's
Forever talent calculator. Both come from the data that calculator loads,
`nether.wowhead.com/forever/data/talents-classic` (about 1 MB, unofficial for other sites), read once a day by the same
pass (`forever-wowhead.ts`) and stored per tree in `forever_wowhead_talent_trees`; a read with fewer than 27 trees or
any malformed talent is not stored. A build link is Wowhead's `hashVersion` followed by each tree's ranks in row and
column order, trailing zeros dropped, trees joined by `-` in tree order (such as `vgakgd21-01-1`). On 9 December 2026
Wowhead's tree order, rows and columns matched the stored trees for all 467 talents; Wowhead keeps older versions'
layouts, so earlier links still open after a patch. Until the data is read, talents have no description and there is
no build link.

**Icons** are not part of the profile API. Each item, talent spell, specialization, profession and achievement ID is
queued once in `forever_media` and resolved from `/data/wow/media/<kind>/<id>` in `static-forever-eu`;
IDs without media are retried weekly. Pages join the icons when read.

**Statistics** keep a curated set: epics equipped and acquired, mounts, Exalted reputations, battlegrounds
won, duels won, total kills, deaths, quests completed, dungeons and raids entered, flight paths and fish caught,
plus every boss kill statistic. Blizzard's other statistics are not stored. Forever achievements award no
points, so records count completed achievements.

**Boss kill times** are exact. Each boss statistic holds a kill count and the second of the latest kill.
When the worker first sees a count of one, that is the first kill. Any later change of time is another kill.
Raid lockouts allow one kill per boss per reset, and every save is read, so every raid kill is seen. Kills before tracking
show as "Before tracking". Up to 30 kill times per boss are kept, with the character's guild at the time.
Statistics with no kills are omitted by Blizzard, so new raids appear automatically on their first kill.

**Group kills** come from public logs first (see [Warcraft Logs](#warcraft-logs)): one kill with everyone who was in
it. Where no log matches, tracked players' statistic kills of the same boss dated within two minutes of each other form
a group; guild members who kill a boss together share the same second. A kill is credited to a guild when at
least three of its tracked members were there and they make up at least half the raid: 5 in Barrow Deeps, 10 in
Hyjal Summit and 20 in Onyxia's Lair, or half the logged group if that is larger. Kills that no
guild is credited with, such as pickup groups, are not shown anywhere except on the raiders' own profiles. Only catalog raids form group kills; dungeon boss
statistics are kept but not shown.

**Raids** are listed in `forever-raid-catalog.ts`. Barrow Deeps (10 players, 9 bosses), Hyjal Summit (20 players,
13 bosses) and Onyxia's Lair (40 players, 1 boss) opened worldwide at 3pm Pacific on 9 December 2026
(01:00 on 10 December in Finland). The catalog follows Blizzard's achievement order. Hyjal Summit's route can vary.
Both versions of each "Conqueror" achievement map to the same bosses. [Warcraft Logs](https://forever.warcraftlogs.com/zone/rankings/3003?metric=progress)
also counts Umbrinoth (3488) after Sonya, bringing the total to 23. Neither Barrow Deeps achievement (62035 or 64020)
covers Umbrinoth. A full clear needs evidence for all nine, including a log or statistic for Umbrinoth.
Vanilla raids appear only once a guild has a kill. A new Forever raid needs a catalog entry.

Raid icons come from Blizzard's "Conqueror" achievement media. Boss portraits are local JPEGs in
`frontend/public/icons/forever-bosses/`, sourced on 16 December 2026 from Warcraft Logs
(`https://assets.rpglogs.com/img/warcraft/bosses/{id}-icon.jpg?v=4`). The filename is the encounter ID
with a `.jpg` extension, except Onyxia (encounter 251084, portrait 1084).

**Raid kills** use the best evidence available, in this order:

1. A public log names the boss, the time and the whole group. When a participant's Blizzard statistic dates the same
   kill, its second replaces the log's, because a log runs on the raider's own clock.
2. A boss kill statistic gives exact times, grouped as above. As of 10 December 2026 Blizzard has one only for Onyxia.
3. The raid achievement lists the encounters completed, without times, and only after the player logs out and the
   profile is checked again. Each criterion is stored with the check that first showed it (`seenAt`) and the previous
   check (`after`). A guild is credited once half a raid of its members show the boss, dated to the check that showed
   the third, and the page marks it "≈". Exact credit replaces approximate credit.

Raid achievements and their criteria are **account-wide**: on 10 December 2026 five characters had Onyxia's achievement
without its statistic, and each matched the account of a character that was there. This evidence is therefore counted once per
account (`accountGroups`), and ignored where a log or statistic already shows a kill by one of the account's
characters. Onyxia's one-boss achievement adds nothing to her statistic and is not used as a kill. A guild has cleared a
raid once it is credited with every boss, whoever was there for each, and the last of them dates it ("≈" when that kill is
approximate). A character's clear also uses the latest first kill across all bosses, even when they joined a
lockout in progress. For a boss known only from a criterion, the "Conqueror" achievement can date it earlier
than the profile check when calculating the clear. It cannot replace a dated kill or supply Umbrinoth.
Achievement evidence uses each player's current guild. Logs and statistics use the guild when the kill was first read.
The boss tooltips show Finnish guild rank by first kill time for that encounter, with equal times sharing a rank.
Guilds rank by bosses killed, then by full clear, then by when they
reached that count.

**Item level** is not in Forever's profile API. Each new item ID is queued in
`forever_items` and looked up in `static-forever-eu`, then `static-classic1x-eu`. A fallback result is
accepted only when its name matches the item Forever shows, or is its base name when Forever shows a random
suffix ("Heavy Lamellar Helm" for "Heavy Lamellar Helm of the Tiger"; `sameItemName`). Wowhead tooltips are
matched the same way. Suffixed items rejected before that was allowed were queued again once. Resolved levels are read again every three days, as patches change them. Missing items are
retried weekly. Blizzard withholds many new Forever items from its catalogs, though it still serves their
icons; those take the item level from Wowhead's tooltip (see above) where it has one. So do items only Classic's
catalog lists, as Forever changed the level of some (Quel'Serrar and other raid items among them). The average uses the 17 equipment slots: empty slots count as zero and a two-hander counts twice.
Unknown items are left out of the average. Level 60 characters with at most two unknown items are ranked,
and each row shows its unknown count.

Raid and record pages use the shared page snapshots (`forever:raids`, `forever:records`) and are
warmed with the other Forever pages. Their source data changes only when a level 60 is saved and read or a log is read, so they have a
five-minute lifetime and refresh ahead after half of it, instead of the other pages' 60 seconds. Each records
board is sorted and indexed once per snapshot, so searches, filters and character ranks scan memory only.
Guild detail pages read the same snapshots.

## Guild language estimates

In **Admin → Forever → Discovered guilds**, choose **Assess Finnish language for all guilds**.
The worker evaluates every saved Forever guild across regions and moderation states, including guilds outside the current filters.
The button queues work in MongoDB and the run continues after the panel closes. Both the API and worker use the backend `OPENAI_API_KEY`.

The guild inspector shows two GPT-6 Luna estimates of the likelihood that Finnish is the guild's main shared language.
Strict structured output uses low reasoning effort. Decisions returns a boolean choice and a probability for each option.
The percentage always refers to **Yes**. The confidence label describes the chosen answer using the API's separate confidence value
(low below 65%, medium from 65% to below 85%, high from 85%). These are model estimates from names alone.

Each method receives the guild name and every name in its saved roster. Until a roster is available, the worker uses all linked
character names in the same region, or just the guild name if none are known. The inspector records the source, number of names
and assessment time. Running again reuses completed scores for identical names and rubric, retries missing methods, and
reassesses changed inputs. Scores are available only through the Forever admin API.

Automatic moderation requires a successfully fetched, non-empty roster. Profile-only estimates and empty rosters remain
informational, even when both scores cross a threshold; the first fetched roster triggers another assessment.
Unreviewed, visible proposed/pending guilds are automatically approved when both percentages are strictly above 85%.
This queues a fresh roster and tracks current and future members through the normal roster worker, respecting fetch backoffs.
When both percentages are strictly below 30%, the guild is hidden and rejected, roster coverage is released and the leaderboard
cache is invalidated. Exact boundaries, mixed results and missing scores remain for manual review. Existing completed assessments
are also evaluated automatically without repeating paid calls for unchanged evidence. Missing results retain the hourly retry.
Manual status/visibility changes prevent subsequent automatic moderation, including changes made while scoring is in flight.
Already approved, paused, rejected or hidden guilds are never automatically changed.

Admins can **Reject and hide guild** from any guild state, including approved guilds. This records a manual review,
sets rejected/hidden together, stops roster polling and hides guild-dependent imports while preserving history and
individually confirmed characters. Resuming a rejected hidden guild requires both approval and restoring visibility.

New automatic decisions retain the exact guild/member names, evidence fingerprint, model, rubric version and roster fetch time
alongside their original scores. Later assessments cannot overwrite that snapshot. The admin detail API includes the evidence;
paginated summaries omit the name list. Older decisions retain their original scores without a fabricated evidence snapshot.

The **LLM decision history** status filter combines recorded automatic approvals and rejections;
**Auto approved** and **Auto rejected** narrow it to one outcome. Selecting any history filter defaults to
**LLM decision · newest first**, ordered by the original decision time before pagination. Guild search still applies.
Hidden guilds and guilds later changed manually remain in history. The list shows the automatic action and timestamp
alongside the current status. Each guild retains both percentages used for that action, separately from its latest assessment.
The worker commits moderation, audit evidence and assessment completion in one transaction.

## Leaderboard performance and freshness

The leveling endpoint shares a 30-second ranked snapshot across API processes,
using the same lease-based cache service as M+. Its storage remains isolated in
`forever_leaderboard_cache` and `forever_leaderboard_leases`. Each API process
warms the snapshot every 15 seconds; a shared lease prevents duplicate builds.
Expired snapshots wait for a fresh build rather than serving indefinitely stale data.

A build reads only public character fields, without histories, using MongoDB
snapshot read concern for a consistent population during concurrent worker updates.
Ranks are assigned once by level descending, with the level-60 timing rule below.
Filtering, statistics and pagination operate on that ranked population
in memory. Warm requests perform one indexed worker-revision read, rather than
repeating population scans and ranking queries. Admin visibility/status changes
bump that revision so all API processes invalidate the old population.

The first page receives server-fetched data and renders its rows in the initial
HTML. The browser caches filter/page results, prefetches adjacent pages, debounces
search and cancels obsolete requests. Active views refresh within roughly one
minute of the snapshot timestamp, including when revisiting cached pages. This
bounds presentation delay for data already in our database; Blizzard publication
delays and the separate Armory polling schedule still apply.

The isolated `integration/forever-leaderboard.test.ts` checks global ranks,
concurrent build coalescing, shared cache reuse, moderation and expiry. Frontend
query freshness and cancellation are covered by
`node --test test/forever-leveling-query.test.mjs`.

## Community analytics

`/forever/analytics` is linked from the Forever hub and the Leveling/Analytics tabs.
`GET /api/forever/analytics` returns aggregates for the same visible, tracked EU
population as the leaderboard, with observed levels 1–60. Pending, paused, rejected,
unfetched and US characters are excluded. Independently confirmed characters retain
the existing exception to guild hiding. No retail collections are involved.

The page includes all sixty level bins, class and race counts/shares, the faction split of each
ruleset as 100% bars with their counts, and a centered race × class heatmap.
Skyborne is split by faction in the race bars and matrix. Unknown race/class values
remain explicit categories; zero heatmap cells are empty and transparent. Nonzero
cells use a dark-to-bright blue scale from the smallest to the largest observed count,
with white count labels. Bar axes start at zero. The population charts reuse the
Leveling components and this same API response, without an extra request.

The date slider defaults to today and follows live refreshes. Every Helsinki date
from the earliest valid observation is available; completed days use the final
observed level before local midnight, carrying the last known level across gaps.
Characters are absent before their first observation. Characters without valid
history appear only today. Historical views use **current metadata and current
visibility**, not archived race/class/ruleset or moderation states; only levels and
observation times are recorded historically. Days across DST have their actual
23/24/25-hour boundaries. Both sliders sit in a compact strip at the top of the
page. The minimum-level slider (1–60 inclusive) filters population charts
and totals, while the level histogram keeps the entire selected day's distribution:
levels below the cutoff are gray, with unchanged heights and full-population tooltip
percentages. The Leveling activity chart uses each character's level on the sampled
day and ends at the selected date. Levels 1–9 always count toward both the
active and observed totals. At levels 10–59, a first sighting or level gain in the
preceding 24 hours counts as active. At level 60, so does being online in those 24 hours;
samples whose 24 hours begin before online times were recorded (`onlineSince`) count
level 60s as always active, as before.

**Online times.** Blizzard's `last_login_timestamp` equals the profile's `Last-Modified`
save time (checked on twelve level 60s on 1 December 2026), so the save time read every two
hours is when a level 60 was last online, at most two hours late. Each level 60 keeps its
latest save of each Helsinki day (`onlineDays`), which answers "online in the 24 hours before"
exactly for every day end and for now. `onlineSince` on the `armory` worker record marks when
recording started.

`GET /api/forever/analytics/timeline` returns sparse daily buckets keyed by level and a shared
race/class/faction/ruleset dictionary. Each bucket stores count, active/new counts,
observed gains and history coverage, with no character identities or raw histories.
A single sweep through sorted histories builds every day; the 60-second shared
snapshot and background warmer prepare that work before viewers arrive. Both controls
fold cached buckets locally without requests or database aggregation per slider
movement. Today's summary is a few kilobytes and renders first; the timeline
(several hundred kilobytes compressed, growing by a day at a time) loads separately and
brings the sliders. The browser checks the summary at most every 30 seconds, scheduled
by its generation time, and the timeline every five minutes. No 60-fold set of
precomputed minimum-level variants or separate historical snapshot collection is needed.
The selected view's activity series uses daily samples; the legacy top-level API
activity remains sampled every six hours. A level cutoff shows the population at
or above a level, not a measured abandonment rate or the reason someone stopped.

The **Active · 24 h** summary and legacy API activity series use a rolling 24-hour count of distinct characters first observed,
gaining at least one level or, at level 60, online. First observations start an active window without inventing any
level gains. Repeated/lower levels, malformed and future observations do not extend
activity. Multiple overlapping windows per character merge so a character counts
only once. An observation at exactly `sample time - 24h` has expired. Level-one
characters are excluded from this metric. Newly observed and recently capped level-60 characters
are active for 24 hours, and later for 24 hours after each time they are online.
The original API series samples every six hours for up to thirty days, plus the current endpoint;
the interactive UI uses daily samples, offers 7/30-day views and shows the number of cohort members observed by each
sample. There is no invented history before the first observation. The summary also
shows first observations in the last 24 hours (including level one) and the sum of
actual observed level increases in that window. Duplicate or regressed levels never
inflate this sum, and first sightings contribute zero gains.

History is retrospective for the **currently tracked cohort**, not a historical
snapshot of all users or proof of churn. Moderation/removal changes that cohort.
First discovery now contributes to activity, so bulk imports can increase that
metric without proving in-game activity. Armory delays can shift when gains become observable. Dates use
Finnish formatting in Europe/Helsinki in both languages.

The API reads only the fields needed for aggregation and caches the result in the shared
snapshot storage and in-process for 60 seconds, coalescing concurrent reads. The moderation
revision is checked before cache reuse; a changed revision triggers a new aggregate
immediately. Other updates appear through background warming. No history arrays or character identities
are returned to the browser. The sweep over merged gain intervals avoids scanning
every character for every timeline point. Tests:

```powershell
node --test -r ts-node/register test/forever-analytics.test.ts test/forever-analytics-timeline.test.ts
node --test -r ts-node/register integration/forever-analytics.test.ts
```

The integration test uses the same disposable replica-set environment variable as
the other Forever tests below.

Frontend bucket selection and minimum-level filtering:
`cd frontend; node --test test/forever-analytics.test.mjs`.

`/forever/characters` opens on the item level board; every other records board and the leveling leaderboard
(`?board=leveling`) have a tab each. `/forever/leveling` and `/forever/records` redirect there,
keeping a records link's board and filters. It started as an unlisted community leaderboard,
with a small `/forever` hub and readable `/forever/characters/firstname-surname`
links for EU profiles. Existing ID links still load and switch to the name URL. These routes
are excluded from navigation and the sitemap and marked `noindex, nofollow`.
Administration lives at `/admin?tab=forever`.

The admin panel has separate character and guild workspaces. Character search
matches name, guild or Twitch channel across all pages; status and fetch-health
filters can be combined. Page selection supports tracking, pausing, rejecting
pending suggestions and retrying up to 50 characters. Actions report updated
and skipped counts. The guild list has the same fetch-health filter (all, fetch
errors, never fetched), combinable with its status filter, so tracked guilds
failing on the Armory can be listed together. Guild inspection shows roster membership/tracking states,
attempts, errors and retry times beside the guild list. No guild is approved
merely by inspecting it.

Admin retries can bring forward an individual character or guild's failed
retry, after five minutes since its last attempt. On a suggested guild, a retry
fetches its roster once for review without approving it or tracking members.
Paused entries are excluded,
and the shared worker's rate-limit/Retry-After deadline is never shortened.
Visitors' refreshes have their own limits (see [Refreshing a character](#refreshing-a-character)).

## Adding characters

An admin pastes a Blizzard Forever character URL to start tracking. Signed-in
Discord users can submit proposals (five per account per UTC hour); proposals
are private and do not trigger upstream requests until approved or an admin
queues a guild roster preview. Duplicate
proposals preserve the existing decision.

A successful character fetch discovers its guild. The worker fetches a preview
roster once, but **does not track its members until an admin approves the guild**.
Approval imports the current roster and checks for new members every fifteen minutes.
Explicitly paused/rejected characters remain excluded. Pausing guild imports
does not pause members already being tracked; pause those individually if needed.
Leaving a guild does not automatically end character tracking. Newly discovered
guilds always need their own approval, so discovery cannot recursively approve
an entire network of guilds.

Approved rosters set each member's level, class, race, faction and guild, and the guild's ruleset from
Blizzard's guild API. Rulesets are never inferred from guildmates. A character saved after the roster was
built (Blizzard caches rosters for hours) and in another guild or none is not claimed by that roster.

Known levels 1–9 with current roster membership are roster-only; public and admin
profile refreshes remain blocked. A roster observation reaching level 10 queues
the first profile immediately. Unknown-level characters still need an initial lookup.
When roster coverage is absent (departure, guild moderation, expiry, or a guildless
character), a historical low level may no longer be current. `lowLevelRecheck`
enables a slow automatic discovery check, initially spread over 1–2 hours by identity.
Unavailable profiles wait at least six hours before another attempt; longer error
backoff/Retry-After still applies. This lane uses regular character turns, not new
character priority. Fresh roster presence cancels it. A successful level-10+ profile clears the
flag and resumes normal tracking. These deadlines and failures survive restart;
no speculative level changes are stored. Each unavailable check counts as a failure, so
a character that stays unpublished is retired as missing after a week (see below).

Hiding a guild only hides guild-dependent imports. Seeded characters, direct admin
additions and individually approved characters remain visible and continue polling
even in hidden/rejected guilds. Their own explicit pause/rejection still wins.
`independentlyTracked` records this confirmation without losing the original
`source`. Adding/approving an existing guild import also sets that flag. Seed reruns
and initialization confirm already-stored seed identities without changing status,
channels or history. Legacy tracked proposals are treated as individually approved;
new proposals promoted automatically through guild approval explicitly remain
guild-dependent.

## Discovery map

`/forever/discovery` shows how tracking grew: the characters added by hand (seed list, admins, suggestions) in the middle,
a line from each character to the guild it revealed, and around every guild the characters first found through it. No page
links to it yet.

Guilds are placed like the growth rings of a tree: distance from the middle is time, with a dated ring for each week (every
two or four weeks once there would be more than twelve). Horde and Alliance have a side each, since a character never leads
from one to the other. The timeline plays the history back, slower where more was found, above bars of the characters found
each day. Selecting a guild or character lights its route from the start and everything found through it, *Follow the route*
moves along it stop by stop, and `?guild=<slug>` or `?character=<slug>` in the address opens the map there.

A guild found through a profile read stores that character in `foundBy`, and merging a renamed character's records carries
it over. Guilds found before the field existed lack it, and characters never store the guild that added them, so
`GET /api/forever/discovery` (`forever-discovery.ts`) rebuilds those links from timestamps:

- **Guild from a character.** Profile reads run one at a time, and a read that reveals an unknown guild stores the guild right
  after the level it saw. A current member whose level was read within a second before, or a former member within 150 ms,
  is therefore the one. If the read brought no new level, the longest known member is shown as a *probable* link.
- **Character from a guild.** Every level seen in one roster read has the same time, so a new character came from the guild
  most characters with a level from that read are in. Levels from the first days (5–10 November 2026) lack a source; those
  characters are grouped by the time they were stored.
- Guilds with `proposedBy` were added by hand. Anything else has an unknown origin and is drawn without a line.

On 20 December 2026 this traced 198 guilds to a character and 65 as probable, besides 95 added by hand; 68 had an unknown
origin, some of which led to others. 124 of 28,524 public characters could not be placed (`unplaced`). Only public characters are
named: a guild found by a paused or hidden one keeps its line without a name. The snapshot (`forever:discovery`) is rebuilt
about every ten minutes and is roughly 320 KB compressed. Positions come from
`layoutDiscovery` in `frontend/src/lib/forever-discovery.ts`, which is deterministic. `discovery-renderer.ts` draws the map with
WebGL 2, `discovery-canvas.ts` writes the names over it and handles the camera and pointer. Without WebGL 2 the search and
routes still work.

## Warcraft Logs

`forever-logs.worker.ts` reads our guilds' raid logs from `forever.warcraftlogs.com/api/v2/client` with the existing
`WCL_CLIENT_ID` and `WCL_CLIENT_SECRET`. Only the logs of approved guilds with at least ten level 60s are read, as the
smallest raids take ten players: 177 of 403 guilds on 11 December. So the cost follows the number of those guilds, not how many
log in Europe. A guild that falls below ten is forgotten here and found again once it is back; kills already read stay. The
progress of smaller guilds still shows what Blizzard's data does. Verified on 10 December 2026.

1. **Same name.** Every ten minutes each of these guilds is looked up by name and ruleset (the Forever sites' servers are the
   rulesets). 23 of 399 had a page on 10 December. A linked guild's reports are listed every ten minutes.
   Each request lists up to 100 reports for each of at most 90 guild or uploader IDs to stay below the
   50,000 query complexity limit. A failed batch leaves the guilds due for another attempt.
2. **Other pages.** Some guilds log elsewhere: EL Forever under "Exploding Labrats", Kartelli under its Anniversary page on
   Spineshatter, and some raiders without a guild. When Blizzard shows a guild's kill that no log explains, two things are
   looked up: guilds of that name on EU Classic realms, and the recent logs of all those raiders, up to 40. A report at least
   three of them share is read. This starts at once for each new unexplained boss, and is repeated an hour later and then after
   twice as long each time (2, 4, 8 hours), as logs are often uploaded long after the raid.
3. **Linking.** When a raid credited to our guild was logged under some Warcraft Logs guild, that guild is listed for ours
   from then on. When it was a player's personal log, that player's personal logs are. Names alone never link a guild
   outside step 1.

**World ranks.** Every hour each linked Warcraft Logs guild's progress rank in each current raid is read (`worldRanks` in
`forever_log_guilds`). Guild pages show it beside the guild's place among Finnish guilds, in raids the guild has a kill in:
Warcraft Logs also ranks guilds that have only tried the bosses. It ranks no raid team across raids, so only the Finnish rank
covers all raids together, and some guilds have no rank there at all, such as EL Forever, whose page is under another name.
Raider.IO's Forever API has one world rank for all raids (`raid_rankings`), but on 10 December it knew 1 of EL Forever's 16 kills
and none of most others', so it is not used.

A log filed under a differently named Classic page cannot be found this way, because characters' recent logs leave such
reports out, also on the Classic sites. Characters' rankings leave them out too, and their guilds are only the pages found in
step 1. Those kills keep Blizzard's approximate time, as do bosses killed before the logging was started.

A raid report is read again whenever it grows. Reports filed under dungeons can contain raid bosses: 30 minutes after their
last event their kills are checked, and they are read only if a raid boss is among them.

Once a day the logs worker checks the tracked raid zones together in one Warcraft Logs query. It records
unrecognized encounter IDs in `forever_worker.logs` (`logUnknownEncounters`) and logs a warning with the
zone, name and ID when a new one appears. Review the encounter and add it to `forever-raid-catalog.ts`
with its portrait before it affects standings.

Normal reads retain unrecognized kill IDs in `forever_log_reports.unmappedEncounters`, including dungeon
reports. Once an ID appears in the local catalog, the worker rereads matching reports, at most one every
five minutes when the live queue is clear and the shared points budget allows. Existing kills keep their
original guilds. Unavailable reports retry with increasing delays up to five attempts. For reports predating
this index, the first pass targets only recorded Sonya kills without Umbrinoth in the same report.

`forever_log_guilds` holds each guild's Warcraft Logs guild and uploader IDs and last search, `forever_log_reports` each report's schedule,
and `forever_log_kills` each raid kill with its players and their guild when it was first read. Encounter IDs are in
`forever-raid-catalog.ts`. Logs of one kill by several raiders are merged: the same boss within 15 minutes, sharing at least
half the smaller group. The earliest gives the time.

**Points** are shared with the retail updates (9,000 an hour). Looking up 100 guild names costs about 3 points (some 35 an hour for 180 guilds), listing one
guild's reports 1, six players' personal reports 1, one character's recent reports 1, reading a report 2, or 1 for its kills alone, and one guild's world ranks 1.5. The first run on
10 December cost 134 points in all. Never request `fights` in a report list: one such scan cost over 5,000 points. The worker waits
while less than 30% of the hourly points is left for background work. Its state is the `logs` document in `forever_worker`.
The admin usage chart only records requests made by production.

## Blizzard API sources

Verified on 1 December 2026 with read-only requests against production characters and guilds. All
requests use the existing Blizzard app credentials against `eu.api.blizzard.com`. The public Armory page
is read only as the character summary fallback described below.

| Data | Endpoint (`profile-forever-eu` unless noted) |
| --- | --- |
| Members' level, class and race IDs, faction, character ID | `/data/wow/guild/<slug>/roster` |
| Guild name, faction, ruleset, crest, founding time | `/data/wow/guild/<slug>` |
| Character level, class, race, faction, ruleset, guild, character ID; save time as `Last-Modified` | `/profile/wow/character/<slug>` |
| Gear, talents, professions, PvP, achievements, statistics, look, images | the eight character sections above |
| Class and race names | `playable-class/index`, `playable-race/index` (`static-forever-eu`, read daily) |
| Item levels | `/data/wow/item/<id>` (`static-forever-eu`, then `static-classic1x-eu`); Wowhead's tooltip before Classic's, whose level Forever sometimes changed |
| Icons | `/data/wow/media/<kind>/<id>` (`static-forever-eu`) |
| Item effects Blizzard leaves out | Wowhead: `nether.wowhead.com/forever/tooltip/item/<id>` (not Blizzard) |
| Item and transmog looks for the 3D character | wago.tools game tables, branch `wowf` (not Blizzard) |
| Talent tree layouts | wago.tools trait and spell tables, branch `wowf` (not Blizzard) |
| Talent descriptions and build links | Wowhead's Forever talent calculator data (not Blizzard) |

Profiles answer `If-Modified-Since` with 304 while the character is unsaved since our copy, so a check
of an idle character returns no body. The first API read of each character is unconditional, to record
its character ID and gender. Characters below level 10 return 404. The official roster matched the website roster
for all 1,876 members of eight sampled guilds, and the guild API's ruleset matched all 803 members whose own
profile was read. Responses are bounded to 4 MB and 20 seconds, redirects are rejected and every identity
is checked against the request. Guild and member identities are realmless.

Since 30 November 2026 the profile API answers 404 for some characters whose public Armory page
(`worldofwarcraft.blizzard.com/en-gb/forever/<region>/armory/character/<slug>`) still shows current saves: on
6 December, 66 of 5,249 level 60s. A character summary that answers 404 is read from that page instead, from
the JSON it embeds as `characterProfileInitialState`: the same fields, the save time from
`lastUpdatedTimestamp`, and the character ID from the portrait path. A save no newer than our copy counts as
unchanged, like a 304. The page answers 500 for a character that does not exist, so when it fails, lacks the
data, names another character or is marked outdated, the API's 404 stands and missing-character retirement
works as before; a 429 or Retry-After from the page pauses the queue like the API's. The details worker
does the same for gear: when the profile sections answer 404, it reads the equipment and image addresses the page embeds; the equipment
is in the API's own `equipped_items` shape and is saved as the API's would be, with item and icon lookups
queued as usual. The page's equipment includes transmogs. Talents, professions, PvP, achievements, statistics and
the look come only from the profile API, so for these characters they stay as last read.

Identity is region plus full-name slug, matching the Armory URL. Renames are not
automatically linked.

The public UI takes its look from the Forever emblem. Its colours, surfaces and fonts are defined once in
`theme.module.css`: its blue for the page, surfaces, buttons and, lightened, links; its warm white for headings and text;
and its sand only for the current choice, the figure that ranks and small echoes of the emblem's ring. The ornate
`Forever Display` face (LifeCraft) sets titles, raid names, a guild's or character's own name and the few largest figures;
everything else is the site's sans. LifeCraft has no accented letters, so `public/LifeCraft_Accents.ttf` adds them, composed
from its own shapes. `Section` in `ForeverShared.tsx` is every titled part of a page: the title stands above the card, never
in it. Pages opened from the navigation have no visible title of their own. `ForeverPlace.tsx` draws places on a leaderboard,
the first three in the emblem's outline. Outside tables, short lists are rows straight on the page (`tintRows` in `forever.module.css`).
Character rows are lit across by their class colour (`rowColour`), and each raid's
colour is set by `data-raid` in `forever.module.css`.

The hub opens with the emblem, what the site is, the search, and the totals, each in its own colour and linking to its section, then links to
every character board. The raid race follows in four columns, over all raids and in each, from the same request as
`/forever/raids`. Under it stand four lists of five rows: best geared, latest guild kills, latest level-60 milestones, and the
classes and factions at 60, in two columns. Milestones require an earlier
observation below 60 and are ordered by the first observation at 60. A search with no matches offers the suggestion form
for missing entries. The subpages share a bar with
the brand, centered Characters/Guilds/Raids/Analytics/Namegame navigation, and
the same search box. It stays in view while scrolling; on phones it does not, the search takes its own row and the
navigation sits at the bottom of the screen. Character and guild pages carry the name, read from the address, in their title.

Search uses `GET /api/forever/hub/search?q=&limit=` (limit 1–50, default 6), which returns matching
characters and guilds plus total counts. Each snapshot's names are normalized and sorted once, so a
request is a single scan: exact names first, then names starting with the term, then the rest.
Suggestions appear as you type; arrow keys pick one and Enter opens it. Without a pick, Enter opens the
only match directly, or `/forever/search?q=` (the first 50 characters and guilds) when there are several or
none. The results page offers the suggestion form when nothing matches.
Sign-in returns to the current page,
including its filters. The home card links to the Forever hub.
The EU-only leaderboard spans the content width. Race, class, guild, faction, ruleset,
level and update time have separate columns; a Twitch icon beside the name links to a character's channel.
Guild, race, class, faction and ruleset filters apply before pagination. Their options
come from all published EU characters. On mobile the table scrolls horizontally
with character identity pinned. Dates use Finnish numeric formatting and
Europe/Helsinki time in both languages, including daylight saving time. The
leaderboard's Updated column uses minutes/hours/days ago, updating every 30
seconds, with the exact Finnish-formatted timestamp in its hover tooltip.
Both Windshaper Skyborne and High Order Skyborne display as Skyborne and share
one race filter; their original Armory race remains in storage.

Selecting a character row opens the character's profile; the name is the link, so it also
opens in a new tab. The level history chart is on the profile's Journey to 60 tab. The chart
plots observed levels on a proportional time axis with a fixed 1–60 level scale.
Chart point tooltips show each observed level and its timestamp.
Single-point and not-yet-observed histories have
explicit states. Summary gains start at the first observation; no XP percentage,
estimated completion time or missing intermediate levels are invented.
Direct name links reuse these details and place a clear return link above the
character header. Names resolve to tracked EU characters only; legacy ID lookups
continue to support existing non-EU identities.

Portrait URLs are restricted to the matching Forever region on Blizzard's render
host. Existing characters gain portraits on their next normal refresh; until then,
or if an image fails, the UI shows a bundled class icon. The same compact visual
system is used on character profiles and the hub.

The leaderboard ranks characters by observed level. Below 60, ties use the first
observation at that level, then stable record ID. At 60, ranking uses the minute
of the estimated finish when available, otherwise the minute first observed at 60.
Ties within a minute use the original first observation at 60, then stable ID.
Ranks are global before filtering and pagination.

The EU Battle.net character achievements endpoint in `profile-forever-eu`
returns a timestamp for the account’s first level 60 in each class. The worker
checks the character slug, class-specific Master achievement ID and completed
criterion. It uses a single consistent timestamp after the last lower-level
observation and no later than the earliest evidence of 60. Dated profiles
can narrow the window or disprove a previously accepted estimate.
The window must be at most seven days. Gaps of a few days are common because
profile refreshes slow down near the cap, while the Novice (25) and
Experienced (45) timestamps matched observed level histories to the minute.
Characters first seen at 60, longer gaps and conflicting evidence use the
first sighting. Two characters of the same class on one account could finish
within the same window, so the UI labels the Legacy time as an estimate. The
level history keeps its observation times.

The Blizzard worker settles the estimate in the details read of a new level 60, from the same
achievements document. A completion not yet published is checked again with the next save
(`level60NextCheckAt` is null once settled). Accepted estimates appear on the next leaderboard snapshot.

## Storage and worker

All feature data is in `forever_characters`, `forever_guilds`, `forever_worker`,
`forever_request_limits`, `forever_log_guilds`, `forever_log_reports`, `forever_log_kills`, `forever_character_details`, `forever_items`, `forever_media` and `forever_appearances`. No retail model, raid, character identity, or CCG
collection is used. Only the existing Discord session/admin checks and MongoDB
connection are shared. The request-limit collection has a TTL index. Proposals
retain the submitter's internal user ID for administration, never in public
responses. Startup performs the bounded additive initialization described above;
no separate migration command or production dependency is required.

The existing `WORKER_MODE=worker` or `both` process always starts this worker;
there is no Forever enable flag. Both API and worker
processes initialize the collections and unique indexes on startup. MongoDB must
be a replica set, as already required by the application.

The durable due times survive restarts. A global 90-second lease serializes all
Forever requests across workers; transaction writes fence against the current
lease token. Expired leases recover after crashes. Shutdown waits for the active
fetch. Request starts are at least 250 milliseconds apart, including across
processes, with one request in flight (up to four requests/second). A guild's
weekly guild read and its roster share one turn. The queue starts
immediately, continues as soon as that spacing permits, and checks for new work
every five seconds when idle. Each runner checks for expired roster coverage and unscheduled low-level rechecks every 30 seconds. Due rosters get bounded priority over individual
checks as described above.

First-fetch jobs have bounded priority within each job type. Up to three new
character profiles run before a due existing-profile check, and new guild rosters
similarly get up to three turns before an existing roster refresh. The
three-rosters/one-character fairness rule and admin instant-refresh precedence
still apply. Counters persist across worker restarts and lease handoffs. New means
no successful direct profile, or no successful roster fetch. Automatic priority never
bypasses retry deadlines, moderation, visibility, or the level-10 profile threshold.

- Members below 60 covered by an approved roster: no individual profile checks.
- Level 60s: a profile check every two hours, answered 304 while unsaved.
- Characters without roster coverage: every 10 minutes while gaining levels, hourly
  after 24 hours without a gain.
- Approved guild rosters: stable fifteen-minute slots; unapproved successful previews wait
  for an admin refresh or approval.
- Failures: exponential backoff with jitter; 404 starts at 15 minutes, other
  failures at two minutes, increasing to approximately one day. Retry-After
  (seconds or HTTP date) is honored, capped at seven days.
- Ordinary failures back off only the affected character or guild; other due
  jobs continue at normal spacing. Ten distinct failed jobs without a healthy
  response within five minutes pause the shared queue for two minutes. This
  outage evidence is persisted across worker restarts. A successful response,
  404, stale snapshot or identity mismatch clears it; those profile-specific
  issues do not establish an outage. The evidence resets after an outage pause.
- HTTP 429, 401/403 and explicit Retry-After responses pause the shared queue
  immediately for at least two minutes, respecting longer Retry-After values.
  No failure deletes data. Guilds and roster-covered characters are never abandoned.
- Missing characters: a tracked character outside every approved roster with at least
  five failed profile checks (404 or upstream error) and no roster sighting or successful
  profile for seven days is paused with `retiredAt`, keeping its history. It most likely
  was deleted or renamed. Retirement runs only while the Armory answered successfully
  within the last ten minutes. Any approved roster listing it again resumes it; an admin
  status change replaces the worker's pause, and an admin pause is never undone by a roster.
- Renames: a character keeps its Blizzard ID through a rename. When a roster lists a known
  ID under a new name, the record moves to that name with its history, Twitch channel and
  details, and its name rating is cleared for the new name. If the new name is already
  tracked, the old record's earlier history, online days, Twitch channel and details fold
  into it and the old record is deleted, freeing its name. Forced renames show as
  `PlayerXXXXXX YYYYYY` placeholders until the owner picks a new name.
  `npm run merge:forever-renames` previews, and with `--apply` merges, six November 2026
  placeholders that predate roster character IDs. It skips pairs already merged or no longer matching.

These are eligibility intervals, not freshness promises. Response times, queue
size, and upstream backoff determine actual freshness. The public
pages show actual check times and worker activity; admin views show error codes.

Blizzard publishes a [36,000 calls/hour developer API limit](https://www.blizzard.com/en-us/legal/a2989b50-5f16-43b1-abec-2ae17cc09dd6/blizzard-developer-api-terms-of-use).
With about 270 approved guilds and 3,700 level 60s, steady load is roughly 1,100 roster, 1,900
level 60 and up to 2,000 uncovered-character requests an hour, plus six per new save of a level 60:
well within that limit. 429 and Retry-After still override our pacing.

## Twitch links and launch seeds

Characters can have an optional Twitch channel, managed in the Forever admin tab
when adding a character or through its **Edit Twitch channel** control. Clearing
the field removes the association. Public suggestions cannot change channels.
The leaderboard and profile link to Twitch; a recent positive observation adds
a LIVE badge. This means the channel is broadcasting, not necessarily playing
that specific character. Unknown, offline, or stale statuses retain a plain link.

The separate Forever Twitch worker uses the existing Twitch app credentials and
stores observations only in `forever_characters`, with its lease in
`forever_worker`. It checks up to 20 due characters per request, spaces batches
15 seconds apart, and makes channels eligible again after two minutes. Requests
time out after 20 seconds. Failures pause checks for two minutes and preserve
previous observations; LIVE expires after five minutes. The Twitch worker also
starts automatically. No Twitch credentials means plain channel links.
The batch size fits the [Twitch Streams endpoint's default page size](https://dev.twitch.tv/docs/api/reference/#get-streams).

`backend/src/features/forever/forever-seeds.json` contains 100 unique EU characters:
51 friends and 50 streamer characters, with Wiba Wiba merged. The friend list is
the union of all supplied snapshots; no earlier entries are removed.
The latest snapshot adds Galardodric Felrain, Jannun Mutsi, Jonio Pyhäshokki,
Kick Kare, Morini Ikuisesti, Nasty Sock, Peikonkorvat Nokkavuotaa, Roo Perro,
Thaekor Stormcaller, Wi Bank and Zen Illusion. Bomb Kerava is also included from the subsequent snapshot. Earlier names remain tracked.
Elyriannà, Eppugrip, Flînk, Np and Perähudlari remain excluded because their surnames are missing.
Katti Mau and Zeta Cygni remain despite being absent from the later snapshot. It incorporates the
user-confirmed Kiuza Tiäksää and Zaikow Reborn spellings. The resolved Edd Shanks, Oma Quu, Flexi Pala and Bull Meato identities are now included.
Haiga Prongs remains a tentative spelling (Armory returned HTTP 500 during verification).
Warlockdrake is excluded as Retail; Tools Maldik remains unconfirmed. Names from the 2026-11-05 stream captures
are not Armory-verified; the normal queue validates them before public listing.
Tashi Washi (sekasingaming), Lancer Deadheart (rpsjesse) and Vaarattu Tv (vaarattu)
are included. Pujo and taxfree_ lack readable full names; Loremaani was playing
Retail, so these three associations remain excluded.
EU is the initial region assumption for this Finnish community list.

From `backend`, after `npm run build`:

```powershell
npm run seed:forever
npm run seed:forever -- --apply
```

The first command previews without connecting to a database. `--apply` uses the
configured `MONGODB_URI`, inserts missing characters as tracked, and leaves all
existing records untouched, including status, history and Twitch edits. If a
character already exists without a channel, add its channel through admin.
Seeding never approves guilds and does not run automatically on startup.

## Verification

From `backend`, run:

```powershell
npm run build
node --test -r ts-node/register test/forever.test.ts test/forever-auth.test.ts test/forever-twitch.test.ts test/twitch.service.test.ts
$env:FOREVER_TEST_MONGODB_URI='mongodb://127.0.0.1:27028/?directConnection=true'
node --test -r ts-node/register integration/forever.test.ts
node --test -r ts-node/register integration/forever-roster.test.ts
node --test -r ts-node/register integration/forever-refresh.test.ts
node --test -r ts-node/register test/forever-guild-language.test.ts integration/forever-guild-language.test.ts
node --test -r ts-node/register test/forever-guild-ruleset.test.ts
node --test -r ts-node/register test/forever-details.test.ts
node --test -r ts-node/register test/forever-log-kills.test.ts integration/forever-raid-logs.test.ts
```

The integration suite needs a disposable MongoDB replica set. It creates and
drops only its own randomly named `forever_test_*` database. It covers approval
gates, duplicate submissions, retries, retained history, concurrent workers,
in-flight admin pauses, rate limits, and collection isolation. Frontend checks:
`npx tsc --noEmit`, ESLint on the Forever pages, components, and API client,
and `node --test test/forever-stream.test.mjs` for live badge expiry.

After deployment, run the additive seed command explicitly to import new seed
characters. Additional characters and guild approvals are managed in Forever admin.

Admin **Refresh now** starts a fetch immediately when the shared Armory lease is free.
Otherwise its durable priority request runs before ordinary characters and guilds.
It bypasses per-character cooldowns, retains global Blizzard cooldowns, and consumes
the priority after one attempt (including an upstream error). Bulk queue retries keep their existing limits.

## Refreshing a character

The character page shows when its data was read and a **Refresh** button at the top right, for guests too.
`POST /api/forever/characters/:id/refresh` puts the character first in both queues: the profile worker reads it
(`refreshRequestedAt`), then the Blizzard worker reads its details unconditionally (`detailsRequestedAt`), so the
dates move even when the character was not played. Each mark is cleared after one attempt; a failed profile read
also ends the details request. The page asks `GET /api/forever/characters/:id/refresh` every two seconds while one is
under way (every ten after the first minute) and reloads its data when it ends, usually within ten seconds. The state is
stored with the character, so every visitor sees the same refresh.

Limits are in `forever-policy.ts`:

- A character can be refreshed once per five minutes, whoever asks. Asking again joins the refresh under way or
  returns when the next is allowed, and costs the visitor nothing.
- A visitor gets ten refreshes an hour, counted by account or, for guests, by IP address (by /64 network for IPv6).
  The address is stored only as a hash in `forever_request_limits`, which expires within two hours.
- Everyone together gets 300 an hour. One takes a four-second turn of the Blizzard worker, so routine updates keep
  at least two thirds of them.
- A character whose last profile read failed waits for its own retry, and pauses after rate limits apply as usual.

## Leaderboard population statistics

Faction and ruleset charts and the faction-by-ruleset table appear on Analytics,
not in the leveling header. The leveling toolbar retains character count,
average observed level, and characters at level 60. Queue size and automatic-update status
are omitted from the public header; worker status remains in admin. Aggregation uses the same
EU/tracked/fetched population and every active table filter, before pagination.
Missing faction or ruleset values remain an explicit unknown group; unfetched,
paused, rejected, pending-approval and US characters do not enter the denominator.
An empty selection returns no average, rather than a misleading level zero.
