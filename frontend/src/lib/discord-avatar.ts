const DISCORD_AVATAR_PATTERN = /^https:\/\/cdn\.discordapp\.com\/avatars\/(\d+)\//;

/** Discord's default avatar for the user of an avatar URL, chosen the way Discord picks it for current accounts. */
export function getDiscordDefaultAvatarUrl(avatarUrl: string): string {
  const userId = DISCORD_AVATAR_PATTERN.exec(avatarUrl)?.[1];
  const index = userId ? Number((BigInt(userId) >> BigInt(22)) % BigInt(6)) : 0;
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}
