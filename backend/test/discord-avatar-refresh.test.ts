import assert from "node:assert/strict";
import test, { TestContext } from "node:test";
import User from "../src/models/User";
import discordBotService, { DiscordBotError } from "../src/services/discord-bot.service";
import { refreshStaleDiscordAvatars } from "../src/services/discord-avatar-refresh.service";
import logger from "../src/utils/logger";

const users = [
  { _id: "live-user", discord: { id: "1", avatar: "live" } },
  { _id: "changed-user", discord: { id: "2", avatar: "old" } },
  { _id: "deleted-user", discord: { id: "3", avatar: "gone" } },
  { _id: "cdn-error-user", discord: { id: "4", avatar: "unknown" } },
];

function setup(t: TestContext, { configured = true } = {}) {
  const lookups: string[] = [];
  const updates: unknown[] = [];
  t.mock.method(logger, "info", () => undefined);
  t.mock.method(logger, "warn", () => undefined);
  t.mock.method(discordBotService, "isConfigured", () => configured);
  t.mock.method(discordBotService, "getUserAvatar", async (id: string) => {
    lookups.push(id);
    if (id === "3") throw new DiscordBotError("Unknown User", 404);
    return "new";
  });
  t.mock.method(User, "find", () => ({ select: () => ({ lean: async () => users }) }) as never);
  t.mock.method(User, "updateOne", async (filter: unknown, update: unknown) => {
    updates.push([filter, update]);
    return { modifiedCount: 1 } as never;
  });
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.includes("/1/live.png")) return new Response(null, { status: 200 });
    if (url.includes("/4/unknown.png")) return new Response(null, { status: 503 });
    return new Response(null, { status: 404 });
  });
  return { lookups, updates };
}

test("only avatars whose image is gone are looked up and replaced, keeping newer logins", async (t) => {
  const { lookups, updates } = setup(t);

  const result = await refreshStaleDiscordAvatars(0);

  assert.deepEqual(lookups, ["2", "3"], "live images and image-server errors are not looked up");
  assert.deepEqual(updates, [
    [{ _id: "changed-user", "discord.avatar": "old" }, { $set: { "discord.avatar": "new" } }],
    [{ _id: "deleted-user", "discord.avatar": "gone" }, { $set: { "discord.avatar": null } }],
  ]);
  assert.deepEqual(result, { checked: 4, stale: 2, updated: 2, failed: 1 });
});

test("nothing is checked when the Discord bot is not configured", async (t) => {
  const { lookups, updates } = setup(t, { configured: false });

  const result = await refreshStaleDiscordAvatars(0);

  assert.equal((User.find as unknown as { mock: { callCount(): number } }).mock.callCount(), 0);
  assert.deepEqual([lookups, updates], [[], []]);
  assert.deepEqual(result, { checked: 0, stale: 0, updated: 0, failed: 0 });
});
