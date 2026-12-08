import assert from "node:assert/strict";
import test from "node:test";
import { getDiscordDefaultAvatarUrl } from "../src/lib/discord-avatar.ts";

test("a missing avatar falls back to the owner's Discord default avatar", () => {
  assert.equal(
    getDiscordDefaultAvatarUrl("https://cdn.discordapp.com/avatars/155011632345382912/c5cee49e58a49586.png"),
    "https://cdn.discordapp.com/embed/avatars/4.png",
  );
  assert.equal(
    getDiscordDefaultAvatarUrl("https://cdn.discordapp.com/avatars/698567523494526986/a157aadcd313437555c84c82e1f59ae9.png"),
    "https://cdn.discordapp.com/embed/avatars/0.png",
  );
});

test("an avatar URL without a Discord user uses the first default avatar", () => {
  assert.equal(getDiscordDefaultAvatarUrl("https://cdn.discordapp.com/embed/avatars/3.png"), "https://cdn.discordapp.com/embed/avatars/0.png");
  assert.equal(getDiscordDefaultAvatarUrl("/ccg/alternative/character/labubu.png"), "https://cdn.discordapp.com/embed/avatars/0.png");
});
