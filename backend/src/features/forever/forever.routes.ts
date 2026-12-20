import { Router, Request, Response, NextFunction } from "express";
import { requireAdmin } from "../../middleware/admin.middleware";
import discordService from "../../services/discord.service";
import logger from "../../utils/logger";
import * as service from "./forever.service";
import { foreverAnalytics, foreverAnalyticsTimeline } from "./forever-analytics";
import { namegameLeaderboard, namegameOverview } from "./forever-namegame";
import { queueGuildLanguageAssessments } from "./forever-guild-language.worker";
import { foreverDiscoveryCache } from "./forever-discovery";
import { foreverGuildDirectory, publicGuildDetail } from "./forever-guilds";
import { foreverHub, searchForeverHub } from "./forever-hub";
import { guestNetwork } from "./forever-policy";
import { foreverRaids } from "./forever-raids";
import { foreverRecords } from "./forever-records";

function route(handler: (req: Request, res: Response) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try { const result = await handler(req, res); if (!res.headersSent) res.json(result ?? { ok: true }); }
    catch (error) {
      if (error instanceof service.ForeverError) {
        if (error.status === 429) res.setHeader("Retry-After", "3600");
        res.status(error.status).json({ code: error.code });
      } else { logger.error("[Forever] Request failed"); res.status(500).json({ code: "unavailable" }); }
    }
  };
}
async function requireDiscord(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.session?.userId || !await discordService.getUserFromSession(req.session.userId)) {
      res.status(401).json({ code: "login_required" }); return;
    }
    next();
  } catch { res.status(503).json({ code: "unavailable" }); }
}
export const foreverRouter = Router();
foreverRouter.get("/hub", route(async () => foreverHub()));
foreverRouter.get("/hub/search", route(async req => searchForeverHub(req.query.q, req.query.limit)));
foreverRouter.get("/leveling", route(async (req) => service.leaderboard(req.query)));
foreverRouter.get("/analytics", route(async (req) => foreverAnalytics(req.query)));
foreverRouter.get("/analytics/timeline", route(async () => foreverAnalyticsTimeline()));
foreverRouter.get("/discovery", route(async () => foreverDiscoveryCache.get()));
foreverRouter.get("/namegame", route(async (req) => namegameLeaderboard(req.query)));
foreverRouter.get("/namegame/overview", route(async () => namegameOverview()));
foreverRouter.get("/guilds", route(async () => foreverGuildDirectory()));
foreverRouter.get("/raids", route(async () => foreverRaids()));
foreverRouter.get("/records", route(async (req) => foreverRecords(req.query)));
foreverRouter.get("/guilds/:id", route(async (req) => {
  const id = String(req.params.id);
  return publicGuildDetail(/^[a-f\d]{24}$/i.test(id) ? service.objectId(id) : id);
}));
foreverRouter.get("/characters/:id", route(async (req) => service.characterDetail(req.params.id)));
foreverRouter.post("/proposals", requireDiscord, route(async (req, res) => {
  const result = await service.addCharacter(req.body?.url, "proposal", req.session.userId!);
  res.status(202); return result;
}));
// Open to guests: the limits are in requestRefresh.
foreverRouter.post("/characters/:id/refresh", route(async (req, res) => {
  const result = await service.requestRefresh(req.params.id, req.session?.userId ?? `guest:${guestNetwork(req.ip ?? "")}`);
  res.status(202); return result;
}));
foreverRouter.get("/characters/:id/refresh", route(async (req) => service.refreshStatus(req.params.id)));
foreverRouter.post("/guild-proposals", requireDiscord, route(async (req, res) => {
  const result = await service.addGuild(req.body?.url, "proposal", req.session.userId!);
  res.status(202); return result;
}));

export const foreverAdminRouter = Router();
foreverAdminRouter.use(requireAdmin);
foreverAdminRouter.get("/", route(async (req) => service.adminOverview(req.query)));
foreverAdminRouter.post("/guild-language", route(async (_req, res) => {
  const result = await queueGuildLanguageAssessments();
  res.status(202); return result;
}));
foreverAdminRouter.post("/characters", route(async (req) => service.addCharacter(req.body?.url, "admin", req.session.userId!, req.body?.twitchChannel)));
foreverAdminRouter.post("/characters/bulk", route(async (req) => service.adminCharacterAction(req.body?.ids, req.body?.action)));
foreverAdminRouter.patch("/characters/:id/twitch", route(async (req) => service.setCharacterTwitch(req.params.id, req.body?.twitchChannel)));
foreverAdminRouter.patch("/characters/:id", route(async (req) => service.setCharacterStatus(req.params.id, req.body?.status)));
foreverAdminRouter.post("/characters/:id/refresh", route(async (req) => service.adminCharacterAction([req.params.id], "retry")));
foreverAdminRouter.post("/characters/:id/refresh-now", route(async (req) => service.adminRefreshNow(req.params.id)));
foreverAdminRouter.get("/guilds/:id", route(async (req) => service.guildDetail(req.params.id)));
foreverAdminRouter.post("/guilds", route(async (req) => service.addGuild(req.body?.url, "admin", req.session.userId!)));
foreverAdminRouter.patch("/guilds/:id/visibility", route(async (req) => service.setGuildVisibility(req.params.id, req.body?.hidden)));
foreverAdminRouter.patch("/guilds/:id", route(async (req) => service.setGuildStatus(req.params.id, req.body?.status)));
foreverAdminRouter.post("/guilds/:id/refresh", route(async (req) => service.refreshGuild(req.params.id)));
