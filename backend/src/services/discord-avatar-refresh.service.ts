import User from "../models/User";
import logger from "../utils/logger";
import discordBotService, { DiscordBotError } from "./discord-bot.service";
import discordService from "./discord.service";

// Spaces out Discord API lookups so a large batch of changed avatars stays well inside its rate limits.
const LOOKUP_PAUSE_MS = 250;

export interface DiscordAvatarRefreshResult {
  checked: number;
  stale: number;
  updated: number;
  failed: number;
}

/**
 * Discord deletes the old avatar image when someone changes their avatar, and a user's saved avatar only
 * updates when they log in again. Checks every saved avatar image and, for those that are gone, saves the
 * owner's current avatar through the bot.
 */
export async function refreshStaleDiscordAvatars(pauseMs = LOOKUP_PAUSE_MS): Promise<DiscordAvatarRefreshResult> {
  const result: DiscordAvatarRefreshResult = { checked: 0, stale: 0, updated: 0, failed: 0 };
  if (!discordBotService.isConfigured()) {
    logger.info("[Discord/Avatars] Discord bot is not configured; skipping avatar refresh");
    return result;
  }

  const users = await User.find({ "discord.avatar": { $nin: [null, ""] } }).select("discord.id discord.avatar").lean();
  for (const user of users) {
    const { id, avatar } = user.discord;
    result.checked++;
    try {
      const image = await fetch(discordService.getAvatarUrl(id, avatar ?? null), { method: "HEAD" });
      if (image.ok) continue;
      if (image.status !== 404) {
        result.failed++;
        continue;
      }

      result.stale++;
      const current = await getCurrentAvatar(id);
      // Matching the checked hash leaves alone a newer avatar that a login saved meanwhile.
      const { modifiedCount } = await User.updateOne({ _id: user._id, "discord.avatar": avatar }, { $set: { "discord.avatar": current } });
      result.updated += modifiedCount;
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    } catch (error) {
      result.failed++;
      logger.warn(`[Discord/Avatars] Could not refresh the avatar of Discord user ${id}:`, error);
    }
  }

  logger.info(`[Discord/Avatars] checked=${result.checked}, stale=${result.stale}, updated=${result.updated}, failed=${result.failed}`);
  return result;
}

async function getCurrentAvatar(discordUserId: string): Promise<string | null> {
  try {
    return await discordBotService.getUserAvatar(discordUserId);
  } catch (error) {
    // Discord no longer knows the account, so it can only have the default avatar.
    if (error instanceof DiscordBotError && error.statusCode === 404) return null;
    throw error;
  }
}
