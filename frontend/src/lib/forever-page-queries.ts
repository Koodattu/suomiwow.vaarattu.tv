// The data each Forever page shows first, which the Forever layout loads when a page is opened from its address.
import { foreverRecordBoards, foreverRouteIdentity, type ForeverRecordBoard } from "./forever-api";
import { foreverLevelingOptions, readForeverLevelingRequest } from "./forever-leveling-query";
import { namegameOptions, namegameOverviewOptions, readNamegameRequest } from "./forever-namegame-query";
import {
  foreverAnalyticsOptions, foreverCharacterOptions, foreverGuildDirectoryOptions, foreverGuildOptions, foreverHubOptions,
  foreverRaidsOptions, foreverRecordsOptions, INITIAL_ANALYTICS_REQUEST, readForeverRecordsRequest,
} from "./forever-queries";
import { foreverSearchOptions, foreverSearchTerm, RESULTS_LIMIT } from "./forever-search";

/** Query options for the page at this address, matching what its components ask for first. */
export function foreverPageQueries(url: URL) {
  const get = (key: string) => url.searchParams.get(key);
  const [section, segment, ...rest] = url.pathname.split("/").slice(2);
  if (rest.length) return [];
  if (segment !== undefined) {
    if (section === "characters") return [foreverCharacterOptions(foreverRouteIdentity(segment))];
    if (section === "guilds") return [foreverGuildOptions(foreverRouteIdentity(segment))];
    return [];
  }
  switch (section) {
    case undefined: return [foreverHubOptions()];
    // Leveling is the default tab, also for an unknown board, as in ForeverCharacters.
    case "characters": {
      if (foreverRecordBoards.includes(get("board") as ForeverRecordBoard)) return [foreverRecordsOptions(readForeverRecordsRequest(get).request)];
      const { filters, page } = readForeverLevelingRequest(get);
      return [foreverLevelingOptions(filters, page)];
    }
    case "analytics": return [foreverAnalyticsOptions(INITIAL_ANALYTICS_REQUEST)];
    case "guilds": return [foreverGuildDirectoryOptions()];
    case "raids": return [foreverRaidsOptions()];
    case "namegame": {
      const { expanded, filters, page } = readNamegameRequest(get);
      return [expanded ? namegameOptions(filters, page) : namegameOverviewOptions()];
    }
    case "search": {
      const term = foreverSearchTerm(get("q"));
      return term ? [foreverSearchOptions(term, RESULTS_LIMIT)] : [];
    }
    default: return [];
  }
}
