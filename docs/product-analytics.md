# SuomiWoW public journeys · v1 · 19 December 2026

Juha owns product decisions. Koodattu's analytics operator owns Rybbit sites,
expiry, exports and saved reports. Review weekly after the first complete
Monday–Sunday cycle and at season changes. Revisit coverage for new routes.

[Production dashboard](https://analytics.koodattu.dev/1/dashboards/2) ·
[Journeys](https://analytics.koodattu.dev/1/journeys) ·
[Funnels](https://analytics.koodattu.dev/1/funnels) ·
[Goals](https://analytics.koodattu.dev/1/goals) ·
[Performance](https://analytics.koodattu.dev/1/performance) ·
[QA dashboard](https://analytics.koodattu.dev/2/dashboards/1)

The dashboard counts observations within its selected dates. Use the separate
closed-session method below for cohort comparisons. Saved funnels are Search
to profile, Raid progression details, Guild discovery, Collectibles discovery
and Header search to profile. The matching header goal measures sessions
with a loaded suggestion destination among all sessions. The funnel uses only
sessions with a suggestion start. The operator maintains 18 cards, five
funnels and four goals on production and QA.

## Decisions and reports

Where do visitors find answers, where do they explore further and where is
delivery failing? Prioritize broken or slow high-volume screens before moving
navigation links. A player reading standings and leaving may have succeeded.
More detail opens could mean the summary got worse. Ask players before
treating clicks or longer visits as improvements.

* Use closed, non-bot production sessions with at least one measured view.
  Group by first view date in Europe/Helsinki. Wait a day after period end,
  include the rest of each session, recheck after late ingestion and compare
  the prior full week. Annotate patches, season changes, outages and releases.
  Use Rybbit sessions. Daily salts, shared networks, multiple tabs, midnight
  and blockers can merge or split journeys. No repeat-player claims.
* Show landing share over all such sessions. For each landing, show first
  next pageview (including repeats or none), any later reach by path, loops
  and single-view share over that landing cohort. Explore both directions.
  Also show sessions ending at X / sessions seeing X using the final pageview.
  Separate exits with usable content from failures and unknowns. Opt-outs
  can truncate starts. Private detours are gaps. Consecutive observations
  need not be adjacent actions. Do not prescribe an order between features.
* For each instrumented route, ready, empty and failed counts each divided
  by views of that route. Recovered shows / failures, slow shows / shows.
  Failed then recovered contributes to both. Unresolved views include
  abandonment, delivery loss and interrupted loads. Compare like source mixes,
  device family, country and locale separately where supported.
* For ordered funnels count distinct sessions reaching each step after the
  previous steps / sessions with step one in the same session. Show counts,
  step losses and overall completion. Filter events at the step itself.
  Use / → content_shown(progress, ready) → progress_detail_opened to check
  demand for in-place raid details. Compare /guilds → guild profile →
  content_shown(guild, ready) to deep-link profile loads. Use /collectibles →
  content_shown(collectibles, ready) → collectibles_explored to separate
  startup from discovery. Check WebGL failures before changing the overview.
* Search A → B → C → D covers the full results page. Header suggestions,
  direct links, Forever search and reloads do not establish C → D. Compare
  zero / B, failures / A, recovered B / failures, slow B / B. Repeated searches
  can mix within a session. Do not infer per-attempt selection rates or
  filter starts by selected kind. Check coverage before ranking changes
  and profile delivery before redesigning results.
* Withhold breakdowns below ten sessions or ten visitor hashes and avoid
  revealing small groups by subtraction. Require 100 starts and replication
  over another week before navigation experiments. Investigate doubled
  failure share with ≥10 failures immediately. For sparse data use synthetic
  checks and feedback. Rising completion with disappearing starts calls for
  an ingestion check.

## Coverage by job

Direct links, menus, table links, keyboard activation and history can lead to
the same screens. One pageview per visible committed pathname, including a
different entity behind the same template. Reload and restored history count.
Hydration, visibility resumes, polling, prefetch, filters, modals, pagination,
locale and query changes add no views.

| Entry paths and safe templates | Job and scope |
| --- | --- |
| /, /guilds, /guilds/:realm/:name, /characters, /characters/:realm/:name, /search | Raid leaderboard (including raidid), directory, guild progress, ranking tabs, character choice/profile, committed results. |
| /analytics, /analytics/raids, /analytics/compare, /analytics/mechanics, /analytics/network, /death-analysis, /tierlists, /tierlists/characters | Inspect reports, comparisons, graph and rankings. Views only. Filters, names and report data stay local. |
| /events, /livestreams, /timetable, /reporter, /reporter/:slug | Find raids, schedules, streams and articles. Views include empty lists. Embedded playback, outbound clicks and reading completion unknown. |
| /pickems, /pickems-rules | Contests and rules, including pickem deep links. Measure list availability and manual submission responses. Leave drafts, personal entries, locked rounds and guest imports private. |
| /ccg, /ccg/open, /ccg/collection, /ccg/character-checker, /ccg/leaderboard, /ccg/leaderboard/records | Guest-accessible pack, collection, lookup and public rankings. Measure main board availability and pack requests. No pack contents, recovery IDs, filters, balances, showcase or claim events. |
| /collectibles | Local world. Measure startup and movement beyond overview. No inventory, station names, rewards or game state. |
| /forever, /forever/leveling, /forever/records, /forever/raids, /forever/analytics, /forever/namegame, /forever/search, /forever/characters, /forever/characters/:character, /forever/guilds, /forever/guilds/:guild | Separate hub, rankings, game, results and profiles. Views only. Some map to /other in first-party reports. |
| /fun, /fun/:game (registered slugs), /fun/boss-mechanics/entombed-sentinels, /tools, /tools/rclc | Find public games and tools. Observe local RCLC parse success or failure only. No answers, imported loot or output. |

Drop all other paths. This includes /progress → /, /compare → /analytics/compare,
/raid-analytics → /analytics/raids and /fun/ccg redirects (count targets only),
admin, API, OAuth callbacks, profile, accounts, shared links, guild raid tier
editors (also accept shared lists), CCG overlay, activity, studio and rewards,
development labs, gallery, birthday gift and policy pages. These are private,
operational, unattended, special-purpose or privacy surfaces.

## Contract

The root owns views. Custom events have schema_version 1 and locale fi or en.
Latency is elapsed time from first eligible visible commit to first displayed
result including intervening background time. lt_1s, 1_3s (under three) or
gte_3s. Includes cache hits, excludes pre-render and time before eligibility.
Recovered means a failure was visible first. Surfaces in route order are
/ progress, /guilds guild_directory, guild and character profiles guild and
character, /pickems pickems, /ccg/leaderboard ccg_leaderboard and
/collectibles collectibles.

| Fact | Once per | Additional properties |
| --- | --- | --- |
| landing_source | Eligible initial document path only, when enabled. Exact approved origins classified locally. Internal referrals omitted. | source = search, community, other or unknown, channel as below |
| content_failed | First failure before a result | surface |
| content_shown | First settled display on the seven surfaces | surface, result = ready or empty, latency, recovered boolean |
| progress_detail_opened | First open raid modal on home, including loading | none |
| collectibles_explored | First visible departure from loaded overview | none |
| A search_started | Active trimmed query of at least two characters, including back and deep links | none |
| B search_results_shown | First displayed response for A | result_bucket = zero, 1_5 or 6_20, latency, recovered boolean |
| search_failed | First displayed terminal error before B | none |
| C search_result_selected | Same-tab result navigation | kind = guild or character |
| D search_detail_loaded | Matching ready profile within 60 seconds of C | kind as above |

Character chooser and canonical redirects do not prove profile success. The
committed alias may remain unresolved. Ignore silent retries, later refreshes
and auxiliaries such as home events. C is transient, consumed once and cleared
on mismatch, new search, opt-out, expiry or page exit. Receipt timestamps
can tie or reverse. Check stored order before trusting funnels.

## Additional public outcomes

The same v1 locale and schema apply to custom events. Header suggestions,
ranking modes and task attempts are separate opportunities, never additional
pageviews. Count interrupted attempts in starts. Group failures and recoveries
separately. Do not mix rollout periods that lack the same producers.

| Event | Producer and unit | Allowed fields |
| --- | --- | --- |
| ranking_mode_viewed | First visible /characters mode and each committed mode switch, including deep links and history | mode = rankings, combined, mechanics, mythic-plus |
| ranking_results_shown, ranking_failed | First actual response or first error in that mode. Omit placeholder rows from the prior filters. | mode, plus result = ready or empty, latency and recovered on shown |
| suggestions_started | Navigation dropdown reaches two trimmed characters. Restart after close or dropping below two. No per-keystroke events. | none |
| suggestions_shown, suggestions_failed | First current, settled response or prior terminal error during that opportunity | shown adds result = ready or empty, latency and recovered |
| suggestion_selected, suggestion_detail_loaded | Same-tab suggestion via keyboard or link, then a matching loaded profile under the same 60-second rules as full search | kind = guild or character |
| task_started | One valid pack request including a batch, manual filled Pick'ems submission or selected local file | task = ccg_pack, pickems_submit or rclc_import |
| task_finished | First success or failure for that start, on the same visible visit. Pack mutation, submission API response or local parser result. | task, result = success or failure, latency |
| guild_link_opened | Activation of a guild directory or guild profile service link | destination = raiderio or warcraftlogs |

Compare shown, failed and still-unresolved counts over mode views by mode.
Do not count filters, pages or background refreshes as new opportunities.
Header search to profile uses started → shown → selected → detail loaded.
The first empty display can precede a later selection after reformulation.
Compare success and failure over started for each task. A batch counts once,
a pack acknowledgement does not prove a reveal, and guest imports and drafts
do not establish a submitted pick. A successful import means usable rows,
not that the user understood the report. Never send file data or picks.
Investigate mode availability, lookup quality or task reliability before
adding more entry links. For handoffs count sessions clicking each destination
over sessions viewing a guild list or profile. This is a navigation proxy,
not confirmation the destination loaded or was available for every guild.

Channel is derived from exact referring origins only. Search includes google,
bing and duckduckgo. Community includes discord, twitch, raiderio and
warcraftlogs. Other and unknown retain those respective labels. Older clients
without channel use unknown. No approved campaigns are registered. Ignore
all link parameters and never infer direct traffic from missing sources.
Use the first landing_source on the entry view only. Show missing separately.

Native performance rows carry a single field. LCP and INP round to whole
milliseconds (limits 120000 and 60000), CLS to three decimals (limit 100).
Drop negative, nonfinite or above-limit values. Use Next's web-vitals hook
on the initial eligible document only, one sample per metric. Stop after a
pathname change, opt-out or excluded detour. No IDs, navigation URLs, elements
or timing entries leave the page. Final values often arrive at visibility
loss. Send directly to the same endpoint with keepalive and omitted credentials.
Report p75 by initial path and device with sample counts. Compare samples
against eligible document landings where known. SPA transitions, exits,
unsupported browsers and absent interactions (INP) limit coverage. Never
substitute zeros for missing samples or divide by all SPA views.

## Acceptance fixture

On 19 December 2026 at 20:14:17–18 UTC, a fresh English Chromium tab on
loopback opened /search with an invented query and one synthetic guild.
Activate its result with the local profile and raids APIs stubbed. Expect
/search, landing_source(unknown), A, B(1_5), C(guild), /guilds/:realm/:name,
content_shown(guild, ready), D(guild). Eight 200 responses and eight stored
rows verified in one QA session, search steps 1/1/1/1 and other funnels zero.
QA bot filtering was temporarily disabled and restored by the operator.
An earlier automated run closed before the last response and produced seven
bot rows. Wait for every response before teardown. With interception only,
repeat the query with no results and go back. Expect two more A/B pairs
and no extra view until navigating away. Verify opt-out across tabs and
reload, then reactivate and check the current screen only.

The follow-up first-party QA check on 19 December at 20:30:45–46 UTC
returned eight 204 responses and eight bot rows with filtering restored.
At 20:38:04–06 UTC a /tools/rclc fixture had one view, one landing_source,
two task_started and two task_finished (invalid then valid file), one
suggestions_started and one suggestions_shown. LCP 140 ms, INP 16 ms and
CLS 0.048 brought the stored total to 11 bot-classified rows. Only the first
nine responses were observable in the departing tab. Check storage before
inferring loss. Real Chrome with uBlock Lite Optimal also delivered both
home events through the first-party path, verified by the operator.

## Privacy and release

Keep SiteActivityTracker and /api/telemetry/activity independent, including
the visible minute pulse and one same-ID retry. Existing admin reports cover
pseudonymous visitor and signed-in activity (90 days), temporary sessions
(one day), requests (30-day logs, longer aggregates) and crawler diagnostics.
Use as independent outage and coverage evidence. Never join users.

Configured sites start at the first eligible visible view without a banner.
No default browser write. Disable Rybbit at /privacy. This writes only
suomiwow:optional-analytics:v1 = no to local storage, aborts in-flight work
and drops queued events across open tabs. It cannot retract delivered events.
Re-enabling or clearing the preference restores the default. DNT, GPC,
storage access errors and a previous refusal override collection. No payload
contains titles, raw URLs, parameters, referrers, personal identifiers, free
text or error details. No SDK, cookies, user linking, replay or heartbeat.
The browser sends one same-origin JSON POST to /api/product-events. Nginx
accepts up to 512 bytes, limits each restored address to 5 requests/second
with a burst of 20, caps concurrency at 64 across the site for this route,
rejects encoded bodies and disables request logging on that exact path. It drops
all supplied forwarding headers and restores the client address from trusted
Cloudflare peers or the TCP connection. Do not expose the frontend port.
The handler checks origin, mode, site, schema, privacy signals and template,
then sends validated facts to https://analytics.koodattu.dev/api/track with
the original user agent and production X-Real-IP only. The operator verified
this header takes precedence at the collector. No cookie, URL query, referrer,
authorization or arbitrary header forwarding. No fallback or retry. A blocked
request, full queue (12 waiting), exit or timeout can lose facts. Check device and IP-derived location including city/coordinates,
daily salting, IP storage off, bot filtering and restricted viewer/export
access. Operator handles erasure requests and restore tests. Production
events including bots expire after 90 days, bot observations after 30 days.
Allow up to 30 more days in local backups. Indefinite coarse monthly totals
require both ten-count thresholds. No public dashboard or raw exports.

Set frontend runtime SUOMIWOW_ANALYTICS to qa only on a loopback fixture
server (0562e59641c3, label suomiwow-qa.koodattu.dev, seven days, no rollups).
After QA use production only in the frontend runtime environment of the
production Compose service (cecef3a04d4d, https://suomiwow.vaarattu.tv).
Use SUOMIWOW_ANALYTICS=production in the project .env on the SuomiWoW host.
The normal main deployment runs docker compose -f docker-compose.prod.yml
up --build -d. For a setting-only change run docker compose -f
docker-compose.prod.yml up -d --no-deps --force-recreate frontend and
restart the nginx service to resolve the new container. Missing or
mismatched settings stay off. Nginx has report-only CSP. Keep connect-src
restricted to self. Verify the same-origin POST returns 204 and inspect stored
QA rows separately. A 204 alone does not establish storage. Compare aggregate traffic and
failures the same day. Budget one POST per fact, under 512 bytes of body,
unsampled. At 10k views × 6 facts allow 30.72 MB/day before headers. Operator
checks actual disk and ingest lag weekly.

On privacy, duplication or performance regression, disable ingestion at
the collector for already open clients, unset the variable and recreate the
frontend. Verify silence on reload and contain exposed data. Never replay.
Repeat QA after changing the contract. No production sends in tests. Version 1 originally sent directly to Rybbit.
Annotate the switch to first-party delivery in trend comparisons. Older open
clients may still send directly until reloaded.
