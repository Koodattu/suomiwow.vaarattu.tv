// Forever raids, from Blizzard's own static data (namespace static-forever-eu, read 28 November
// 2026). The "Conqueror" achievements list the encounters below except Umbrinoth.
// The order is Blizzard's listing, not a guaranteed kill order: Hyjal Summit has branching routes.
// Two achievement versions exist for each raid; both sets of criterion IDs map to the same boss.
// Opening times come from community guides: worldwide at 3pm Pacific on 9 December 2026 (23:00 UTC).

/** `encounter` is the boss's ID on Warcraft Logs, whose names can differ ("Bandalar, Summit Guardian"). */
export interface ForeverRaidBoss {
  name: string; encounter: number | null; criteria: readonly number[];
  icon: string | null;
}
export interface ForeverRaidDefinition {
  key: string; instance: string; aliases: readonly string[]; size: number; opensAt: string | null;
  /** The raid's ID on Warcraft Logs. */
  zone?: number;
  /** Conqueror achievements. Barrow Deeps awards these before Umbrinoth. */
  clearAchievements: readonly number[];
  bosses: readonly ForeverRaidBoss[];
  /** Vanilla raids Forever may bring back; shown only once someone has a kill. */
  legacy?: boolean;
  /** The raid's "Conqueror" achievement icon, from Blizzard's achievement media. */
  icon?: string;
}

// Warcraft Logs uses the original Onyxia portrait for her Forever encounter.
const boss = (name: string, encounter: number | null = null, ...criteria: number[]): ForeverRaidBoss =>
  ({ name, encounter, criteria, icon: encounter ? `/icons/forever-bosses/${encounter === 251084 ? 1084 : encounter}.jpg` : null });

export const FOREVER_RAIDS: readonly ForeverRaidDefinition[] = [
  { key: "barrow-deeps", instance: "Barrow Deeps", aliases: ["The Barrow Deeps"], zone: 3003, size: 10, opensAt: "2026-12-09T23:00:00Z", icon: "https://render.worldofwarcraft.com/forever-eu/icons/56/1417431.jpg",
    clearAchievements: [62035, 64020], bosses: [
      boss("Chillhowl", 3491, 230806, 234187), boss("Elder Tangleclaw", 3486, 230801, 234182), boss("Khalith the Dreadspinner", 3489, 230802, 234183),
      boss("Well of Sorrow", 3483, 230804, 234185), boss("Amethrax", 3484, 230803, 234184), boss("Del'lynar Songwood", 3487, 230805, 234186),
      boss("Ravus and Darlissa", 3485, 230807, 234188), boss("Sonya Darkhallow", 3490, 230800, 234181), boss("Umbrinoth", 3488),
    ] },
  { key: "hyjal-summit", instance: "Hyjal Summit", aliases: [], zone: 3002, size: 20, opensAt: "2026-12-09T23:00:00Z", icon: "https://render.worldofwarcraft.com/forever-eu/icons/56/409547.jpg",
    clearAchievements: [62034, 64019], bosses: [
      boss("Bandalar", 3337, 230812, 234167), boss("Ancient of Decay", 3344, 230813, 234168), boss("Time-Lost Battalion", 3339, 230814, 234169),
      boss("Sylvestris Dusksong", 3340, 230815, 234170), boss("Old Gloomlurker", 3338, 230816, 234171), boss("Gharalis the Abyssal", 3345, 230817, 234172),
      boss("Kathris the Haunted", 3346, 230818, 234173), boss("Anara Chillwind", 3341, 230819, 234174), boss("Elder Minderel", 3342, 230820, 234175),
      boss("Tracker Stillwind", 3343, 230821, 234176), boss("Council of Thorns", 3347, 230822, 234177), boss("Nythus the Dreambound", 3348, 230823, 234178),
      boss("The Wild King", 3349, 230824, 234179),
    ] },
  // A single-boss raid: its achievement is account-wide, so alts have it too; the boss statistic shows who was there.
  { key: "onyxias-lair", instance: "Onyxia's Lair", aliases: [], zone: 3001, size: 40, opensAt: "2026-12-09T23:00:00Z", icon: "https://render.worldofwarcraft.com/forever-eu/icons/56/254650.jpg",
    clearAchievements: [684, 64030], bosses: [boss("Onyxia", 251084)] },
  ...[["molten-core", "Molten Core", 10, 40], ["blackwing-lair", "Blackwing Lair", 8, 40], ["zul-gurub", "Zul'Gurub", 10, 20],
    ["ruins-of-ahn-qiraj", "Ruins of Ahn'Qiraj", 6, 20], ["temple-of-ahn-qiraj", "Temple of Ahn'Qiraj", 9, 40], ["naxxramas", "Naxxramas", 15, 40]]
    .map(([key, instance, count, size]) => ({ key: key as string, instance: instance as string, aliases: [], size: size as number, opensAt: null,
      clearAchievements: [], bosses: Array.from({ length: count as number }, () => boss("")), legacy: true })),
];

const normalize = (value: string) => value.normalize("NFC").toLocaleLowerCase("en").replace(/^the\s+/, "").trim();
const byInstance = new Map(FOREVER_RAIDS.flatMap(raid => [raid.instance, ...raid.aliases].map(name => [normalize(name), raid] as const)));
const byBoss = new Map(FOREVER_RAIDS.flatMap(raid => raid.bosses.filter(entry => entry.name).map(entry => [normalize(entry.name), raid] as const)));
const byCriterion = new Map(FOREVER_RAIDS.flatMap(raid => raid.bosses.flatMap(entry => entry.criteria.map(id => [id, { raid, boss: entry.name }] as const))));
const byEncounter = new Map(FOREVER_RAIDS.flatMap(raid => raid.bosses.flatMap(entry => entry.encounter ? [[entry.encounter, { raid, boss: entry.name }] as const] : [])));
const byClear = new Map(FOREVER_RAIDS.flatMap(raid => raid.clearAchievements.map(id => [id, raid] as const)));

/** Statistics name instances, which may differ slightly ("the Barrow Deeps"); boss names settle it. */
export function raidFor(instance: string, boss?: string): ForeverRaidDefinition | null {
  return byInstance.get(normalize(instance)) ?? (boss ? byBoss.get(normalize(boss)) : undefined) ?? null;
}
export const raidCriterion = (id: number) => byCriterion.get(id) ?? null;
/** The raid boss behind a Warcraft Logs encounter; null for dungeon bosses. */
export const raidEncounter = (id: number) => byEncounter.get(id) ?? null;
export const raidClearAchievement = (id: number) => byClear.get(id) ?? null;
export const RAID_ACHIEVEMENTS = new Set(FOREVER_RAIDS.flatMap(raid => raid.clearAchievements));
/** Identifies one raid boss across Blizzard's and Warcraft Logs' evidence. */
export const raidBossKey = (raid: { key: string }, boss: string) => `${raid.key}:${boss.normalize("NFC").toLocaleLowerCase("en")}`;
/** The boss's icon, or its raid's while it has none. */
export const bossIcon = (raid: ForeverRaidDefinition, name: string) => raid.bosses.find(entry => entry.name === name)?.icon ?? raid.icon ?? null;
/** Bosses named in the catalog; legacy raids only know their boss count. */
export const bossNames = (raid: ForeverRaidDefinition) => raid.bosses.map(entry => entry.name).filter(Boolean);
