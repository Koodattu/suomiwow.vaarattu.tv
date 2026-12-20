import { foreverAnalyticsCache } from "./forever-analytics";
import { foreverDiscoveryCache } from "./forever-discovery";
import { foreverGuildsCache } from "./forever-guilds";
import { foreverLeaderboardCache } from "./forever-leaderboard";
import { foreverNamegameCache } from "./forever-namegame";
import { foreverRaidsCache } from "./forever-raids";
import { foreverRecordsCache } from "./forever-records";

// Builds run in the worker process so they never hold up API requests; API processes read the published snapshots.
const caches = [foreverLeaderboardCache, foreverAnalyticsCache, foreverGuildsCache, foreverNamegameCache, foreverRaidsCache, foreverRecordsCache, foreverDiscoveryCache];

export function startForeverPageCaches() {
  for (const cache of caches) cache.start();
}

export async function stopForeverPageCaches() {
  await Promise.all(caches.map(cache => cache.stop()));
}
