import type { ForeverCharacter } from "./forever-api";

type Row = Record<string, unknown>;
const FIELDS = ["name", "level", "className", "race", "faction", "ruleset", "avatarUrl", "twitchChannel", "twitchIsLive", "twitchCheckedAt"] as const;

/** What already-loaded Forever lists know about a character, so its page can open with that while the full
 * profile loads. Any list whose rows carry a slug and a class or level contributes, without being registered. */
export function foreverCharacterPreview(sources: unknown[], identity: string): ForeverCharacter | undefined {
  let best: Row | undefined, known = 0;
  const visit = (value: unknown, depth: number) => {
    if (Array.isArray(value)) { for (const item of value) visit(item, depth); return; }
    if (!value || typeof value !== "object" || depth > 2) return;
    const row = value as Row;
    // Guild objects carry slugs too, but never a class or level.
    const isCharacter = typeof row.slug === "string" && ("className" in row || "level" in row);
    const id = row._id ?? row.id ?? row.characterId;
    if (isCharacter && ((row.slug === identity && (row.region ?? "eu") === "eu") || (id != null && String(id) === identity))) {
      const count = FIELDS.filter(field => row[field] != null).length + (row.guild ? 1 : 0);
      if (count > known) { best = row; known = count; }
    }
    for (const child of Object.values(row)) if (child && typeof child === "object") visit(child, depth + 1);
  };
  for (const source of sources) visit(source, 0);
  if (!best) return undefined;
  const preview: Row = { _id: String(best._id ?? best.id ?? best.characterId ?? identity), region: best.region ?? "eu", slug: best.slug };
  for (const field of FIELDS) if (best[field] != null) preview[field] = best[field];
  const guild = best.guild as { name?: unknown; slug?: unknown; region?: unknown } | null | undefined;
  if (typeof guild?.name === "string" && typeof guild.slug === "string") preview.guild = { name: guild.name, slug: guild.slug, region: guild.region ?? preview.region };
  return preview as unknown as ForeverCharacter;
}
