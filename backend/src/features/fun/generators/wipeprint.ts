import { mainRaidBosses } from "../../../config/raid-encounters";
import { TRACKED_RAIDS } from "../../../config/guilds";
import BossPullHistory from "../../../models/BossPullHistory";
import Guild from "../../../models/Guild";
import Raid from "../../../models/Raid";
import { resolveFightProgress } from "../../../utils/fight-progress";
import type { IGuildCrest } from "../../../models/Guild";
import type { WipeprintBossOption, WipeprintRound } from "../fun-game.types";
import { bossKey, FunRoundUnavailableError, newRoundBase, shuffle } from "../fun-game.utils";

type GuildCard = { _id: unknown; name: string; realm: string; faction?: string; crest?: IGuildCrest };

const MINIMUM_PULLS = 20;

export async function generateWipeprintRound(): Promise<WipeprintRound> {
  const [candidates, raids] = await Promise.all([
    // Answered from the index alone; pulls are loaded only for the boss that gets picked.
    BossPullHistory.find({ difficulty: "mythic", killed: true, raidId: { $in: TRACKED_RAIDS }, pullCount: { $gte: MINIMUM_PULLS } })
      .select("-_id raidId bossId guildId")
      .lean()
      .maxTimeMS(15_000),
    Raid.find({ id: { $in: TRACKED_RAIDS } }).select("id name expansion iconUrl bosses -_id").lean(),
  ]);

  const allBossOptions: WipeprintBossOption[] = raids.flatMap((raid) =>
    mainRaidBosses(raid.id, raid.bosses).map((boss, index) => ({
      key: bossKey(raid.id, boss.id),
      raidId: raid.id,
      raidName: raid.name,
      expansion: raid.expansion,
      bossId: boss.id,
      bossName: boss.name,
      bossIconUrl: boss.iconUrl ?? null,
      raidIconUrl: raid.iconUrl ?? null,
      bossIndex: index + 1,
      bossCount: mainRaidBosses(raid.id, raid.bosses).length,
    })),
  );
  const optionByKey = new Map(allBossOptions.map((option) => [option.key, option]));
  const eligibleBossKeys = new Set(candidates.map((candidate) => bossKey(candidate.raidId, candidate.bossId)));

  for (const candidate of shuffle(candidates)) {
    const boss = optionByKey.get(bossKey(candidate.raidId, candidate.bossId));
    if (!boss) continue;
    const bossOptions = allBossOptions
      .filter((option) => option.expansion === boss.expansion && eligibleBossKeys.has(option.key))
      .sort((left, right) => left.bossName.localeCompare(right.bossName) || left.raidName.localeCompare(right.raidName));
    if (bossOptions.length < 2) continue;
    const history = await BossPullHistory.findOne({ ...candidate, difficulty: "mythic" }).select("-_id pulls").lean();
    if (!history) continue;
    const pulls = [...history.pulls]
      .sort((left, right) => left.pullNumber - right.pullNumber)
      .map((pull) => ({
        pullNumber: pull.pullNumber,
        progressPercentage: resolveFightProgress(pull).percentage,
        phase: pull.phase ?? null,
        duration: typeof pull.duration === "number" && Number.isFinite(pull.duration) ? pull.duration : null,
        isKill: pull.isKill === true,
      }));
    if (pulls.filter((pull) => pull.progressPercentage !== null).length < MINIMUM_PULLS || !pulls.some((pull) => pull.isKill)) continue;
    const guild = await Guild.findById(candidate.guildId).select("name realm faction crest").lean<GuildCard>();
    if (!guild) continue;

    return {
      ...newRoundBase(),
      game: "wipeprint",
      pulls,
      bossOptions,
      solution: {
        boss,
        sourceGuild: {
          id: String(guild._id),
          name: guild.name,
          realm: guild.realm,
          faction: guild.faction ?? null,
          crest: guild.crest ?? null,
        },
      },
    };
  }

  throw new FunRoundUnavailableError("No completed boss has a usable pull fingerprint");
}
