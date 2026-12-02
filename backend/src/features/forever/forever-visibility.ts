import { ForeverCharacter, ForeverGuild, ForeverWorker } from "./forever.models";

// Confirmed individuals remain visible and polled regardless of guild moderation.
// Guild-only imports, including unfetched members, follow the guild's visibility.
type Candidate = { region?: string; slug?: string; source?: string; independentlyTracked?: boolean | null;
  guild?: { slug?: string } | null };
type Visibility = { filter: Record<string, unknown>; includes: (row: Candidate) => boolean };

// Moderation bumps the leaderboard revision, which replaces the policy at once.
// The age limit picks up roster and character changes that do not bump it.
const FULL_POLICY_MAX_AGE_MS = 60_000;
let fullPolicy: { revision: number; loadedAt: number; policy: Promise<Visibility> } | undefined;

/** With `candidates`, reads only the hidden guilds that can affect those characters,
 * so `includes` answers for them exactly as the full policy would. */
export async function foreverVisibility(candidates?: Candidate[]): Promise<Visibility> {
  if (candidates) return loadVisibility(candidates);
  // Read the revision before the guilds, so a policy is never stored under a newer revision than its data.
  const revision = (await ForeverWorker.findById("armory").select("leaderboardRevision").lean())?.leaderboardRevision ?? 0;
  if (!fullPolicy || fullPolicy.revision !== revision || Date.now() - fullPolicy.loadedAt >= FULL_POLICY_MAX_AGE_MS) {
    const entry = { revision, loadedAt: Date.now(), policy: loadVisibility() };
    fullPolicy = entry;
    entry.policy.catch(() => { if (fullPolicy === entry) fullPolicy = undefined; });
  }
  return fullPolicy.policy;
}

/** Tests replace the stored data between cases; production relies on the revision and age limit. */
export function clearForeverVisibilityCache() {
  fullPolicy = undefined;
}

async function loadVisibility(candidates?: Candidate[]): Promise<Visibility> {
  const scope = candidates && { $or: [
    { slug: { $in: [...new Set(candidates.flatMap(row => row.guild?.slug ? [row.guild.slug] : []))] } },
    { "roster.slug": { $in: [...new Set(candidates.flatMap(row => row.slug ? [row.slug] : []))] } },
  ] };
  const hidden = await ForeverGuild.find({ hidden: true, ...scope }).select("region slug roster.slug").lean();
  const imported = { source: { $nin: ["admin", "seed"] }, independentlyTracked: { $ne: true } };
  // Each region needs only two exclusions regardless of how many guilds are hidden.
  const regions = new Map<string, { guilds: Set<string>; members: Set<string> }>();
  for (const guild of hidden) {
    const group = regions.get(guild.region) ?? { guilds: new Set<string>(), members: new Set<string>() };
    group.guilds.add(guild.slug);
    for (const member of guild.roster) group.members.add(member.slug);
    regions.set(guild.region, group);
  }
  // Hidden rosters list tens of thousands of names, few of them stored characters. Sending
  // every name made each filtered query hundreds of kilobytes, so the full policy sends only stored ones.
  const excludedMembers = await Promise.all([...regions].map(async ([region, group]) => [region,
    candidates || !group.members.size ? [...group.members]
      : await ForeverCharacter.distinct("slug", { region, slug: { $in: [...group.members] } })] as const));
  const filter: Record<string, unknown> = regions.size ? { $nor: excludedMembers.flatMap(([region, members]) => [
    { ...imported, region, "guild.slug": { $in: [...regions.get(region)!.guilds] } },
    { ...imported, region, guild: null, slug: { $in: members } },
  ]) } : {};
  // Full-population snapshot reads already need every candidate. Set membership
  // avoids evaluating large lists of hidden roster names inside the ranked scan.
  function includes(row: Candidate) {
    if (row.independentlyTracked || row.source === "admin" || row.source === "seed") return true;
    const group = regions.get(row.region ?? "");
    if (!group) return true;
    return row.guild == null ? !group.members.has(row.slug ?? "") : !group.guilds.has(row.guild.slug ?? "");
  }
  return { filter, includes };
}

export async function visibleForeverCharacters(): Promise<Record<string, unknown>> {
  return (await foreverVisibility()).filter;
}
