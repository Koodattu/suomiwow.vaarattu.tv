# Deployment and database backups

## December 2026 runtime update

The backend, worker, and frontend use Node.js 26.14.0 LTS. Both application
Dockerfiles, the root `.nvmrc`, and both npm engine ranges track the same
[Node.js release](https://nodejs.org/en/blog/release/v26.14.0). Its Alpine 3.25
base installs FFmpeg 9.1 in the backend image. Its MP3 encoder writes about 30 ms of
extra start padding, so re-encoded supporter audio is that much longer than with FFmpeg 8.1.

Development and production use MongoDB 7.0.48 for the database and replica-set
initialization. The published Linux/amd64 image includes mongosh 2.14.2.
Plan a database major upgrade separately with a tested backup and the required
replica-set and feature compatibility version transitions.

The reverse proxy uses the official nginx 1.31.10 Alpine slim image.

## Client addresses and crawler analytics

Nginx accepts `CF-Connecting-IP` only from the Cloudflare networks listed in
`nginx/nginx.conf`. Review that list against [Cloudflare's published ranges](https://www.cloudflare.com/ips/)
when updating the proxy. The access log records the connection peer first and
the normalized client address last. Express receives that client address in a
single forwarded hop. Keep the API and worker ports internal to the proxy.

The backend refreshes the official Google common-crawler and Bingbot ranges
hourly. A failed refresh can use the last successful list for up to 48 hours.
The backend labels unverified crawler claims and anonymous sweeps of retail
character and Forever character or guild profiles for reporting only.
The daily breakdown starts with the first classified requests after rollout.

On 2 January 2027 a distributed crawl inflated Forever audience and profile
counts. Nginx returns 403 on `/forever` and its subpages for Lightpanda and
the ten desktop user agents in `$forever_crawler`. It returns 204 without
forwarding their activity, profile or product events anywhere on the site.
Direct API reads still reach the backend.

The desktop signatures can also match real older browsers. Review 403s on
Forever pages in the proxy log before expanding or retiring the list.
Run `python scripts/test-nginx.py` after changing it. The filter only affects
new traffic. Exclude the incident from audience comparisons.

## Deployment overview

The VM runs the Bash scripts tracked in this repository. Deployment and database
backups are independent. Normal autodeploy never creates a database backup.

## Pickem streak rule transition

On startup, before serving requests, unversioned pickems receive a persisted
`streakConfig.rule`. Finalized competitions keep `relative-order-v1`; competitions
that are not finalized receive `exact-consecutive-v1`. Voting deadlines do not
determine whether the competition is finished. Existing versioned rules are never
overwritten by this initialization, including after a pickem is finalized.

New pickems use `exact-consecutive-v1`. Only consecutive exact positions qualify;
wrong, unranked, or missing picks break the run. Bonuses start at `minStreak`
(at least the second pick), with no bonus backfilled to earlier picks. The original
relative-order calculation remains available for historical competitions. The
frontend explains and displays the persisted rule returned by the backend.

## Production access and credentials

The SSH alias signs in as `suomiwow-admin`; use `sudo` for operations under
`/root`. Before first startup run `sudo bash scripts/prepare-production-secrets.sh`.
It generates the database credentials, replica-set key, and OAuth encryption key
under `/etc/suomiwow`. Keep that directory private. A database archive alone
cannot decrypt OAuth tokens. Preserve the matching encryption key during recovery.
Production MongoDB is available only on the private database network.

For an existing populated replica set, provision the matching `trackerAdmin`
user locally before switching on access control. The one-shot initializer
creates the separate app and backup users. After deploying the encryption-aware
API and worker, run `docker exec wow-prog-backend node dist/scripts/encrypt-oauth-tokens.js`
and repeat to verify that zero legacy fields remain. Previously completed archives
retain the credential format used at the time of backup.

The application containers run as UID 1000. Their existing icon, media, Next.js
cache and backend log directories must be writable by that UID.

## VM cron

The root crontab on `suomiwow-server` contains these entries:

```cron
* * * * * /bin/bash /root/wow-guild-progress-tracker/scripts/deploy.sh >> /root/wow-guild-progress-tracker/deploy.log 2>&1
0 * * * * /bin/bash /root/wow-guild-progress-tracker/scripts/backup-db.sh --scheduled >> /root/wow-guild-progress-tracker/backup.log 2>&1
0 5 * * * truncate -s 0 /root/wow-guild-progress-tracker/backup.log
30 4 * * * /bin/bash /root/wow-guild-progress-tracker/scripts/prune-frontend-cache.sh >> /root/wow-guild-progress-tracker/frontend-cache-prune.log 2>&1
```

The frontend cache prune deletes Next.js fetch-cache entries not written for 30
days. Next.js never removes them and the cache volume survives deploys. It writes
one line a day, so its log is not truncated. After each successful deploy,
`deploy.sh` also prunes Docker build cache unused for 24 hours and images unused
for 7 days.

The backup cron checks hourly, but the script only starts the backup at **11:00
Europe/Helsinki**. This handles summer and winter time while the VM stays on UTC.
Ubuntu cron does not support setting a separate scheduling timezone per job.
The backup log is truncated at 05:00 UTC and holds the most recent day's output.
The deploy log keeps a rolling 7 days instead, so a failed deploy's output survives
to be read. `/etc/logrotate.d/wow-guild-deploy` rotates it with the system's daily
logrotate timer:

```
/root/wow-guild-progress-tracker/deploy.log {
    daily
    rotate 6
    missingok
    notifempty
    compress
    delaycompress
}
```

Older days are in `deploy.log.1` and the compressed `deploy.log.2.gz` onwards.

Both scripts acquire `/tmp/wow-guild-deploy.lock` themselves. Do not wrap them in
another `flock` on that path. Deployment skips a busy lock and retries next minute.
A backup waits up to one hour for an active deployment or backup, then fails with
a logged error if the lock is still busy. No application jobs are paused: 11:00
is a scheduled start, not a guarantee that overnight work or cache warming has
finished. The dump reads one collection at a time at lower CPU priority to limit contention with application queries.

## Backup on demand

```sh
ssh suomiwow-server 'sudo -n bash /root/wow-guild-progress-tracker/scripts/backup-db.sh'
```

Before a migration or risky data change, wait for this command to succeed **before
pushing to main** or running the data-changing command. The deployment cron can
pick up pushed code within a minute. This script does not stop application writers;
follow the migration's own maintenance instructions when writers must be stopped.

Backups are compressed MongoDB archives in `/root/wow-backups`, named
`wow_db_backup_YYYYMMDD_HHMMSS.gz`. The latest five completed archives are retained.
Manual and scheduled backups share this retention. A failed dump or gzip check
removes its temporary file and leaves existing backups intact.

New backups include the replica set oplog. Restore these full archives with
`mongorestore --archive=... --gzip --oplogReplay` into an appropriate isolated
replica set when testing recovery. Older archives created by the previous deploy
script do not include the oplog. Gzip validation checks file integrity, not a full
restore. MongoDB operations such as collection renames or `$out` during the dump
can cause an oplog backup to fail; inspect `backup.log` before relying on a backup.

## Verification

### Raid affiliation and character rankings

Character rankings now require a qualified, tier-specific raid affiliation. The
participation rebuild derives `raidNightCount`, `mythicNightCount`, and
`affiliationQualifiedAt` before atomically replacing the participation collection.
Multiple uploads between 06:00 UTC and the following 06:00 UTC count as one night.
Only Heroic/Mythic fights in the tier's character-scoring encounter pool qualify.
Where appearance fight IDs are available, the actor must appear in a qualifying
fight; report-only appearances retain the existing report-level fallback.

Two nights with a matching character-guild snapshot qualify. Without that
corroboration, qualification requires at least three nights spanning seven days
and participation in at least half of the last six observed guild nights since
the character first appeared. Qualification earned earlier in a tier is retained;
later inactivity does not erase history. Among qualified guilds, total raid nights
take precedence over Mythic nights, then existing report-count and recency ties.
This is evidence of raid affiliation, not a replacement for actual guild membership.

For rollout, complete the database backup described above and coordinate with
scheduled workers so an old worker cannot overwrite the new participation fields.
Using the new build, run
`characterService.rebuildCharacterRaidParticipations({ reconcileIdentities: false })`
before directing traffic to the new API. Rows without the new qualification field
are intentionally excluded, including historical tiers. Then run
`characterService.buildCharacterLeaderboards()` and rebuild generated character
tier lists for the tracked raids. The ranking API filters old stored rows before
counting and pagination; historical WCL leaderboard rebuilds are not required for
that exclusion. Individual ranking backfills also remove ineligible stored rows.
No report, character, actual-guild history, or raw ranking needs deletion.

Run the focused database integration test against a disposable MongoDB on
`127.0.0.1:27138` with
`node --test -r ts-node/register integration/character-raid-affiliation.test.ts`
from `backend`. It creates and removes only its process-specific test database.

On Linux, run the isolated operations tests with:

```sh
python3 scripts/test-operations.py
```

They use temporary directories and stub Git/Docker commands, never the live
database. For a live check, run the manual backup, inspect its successful completion
in the output, and validate the archive with the installed MongoDB restore tools
without importing into production.
