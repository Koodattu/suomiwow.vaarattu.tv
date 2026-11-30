import "dotenv/config";
import mongoose from "mongoose";
import { ensureBossPullHistoryMigration, verifyBossPullHistoryMigration } from "../services/boss-pull-history.service";

async function main(): Promise<void> {
  const mongoUri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/wow_guild_tracker";
  await mongoose.connect(mongoUri);
  try {
    await ensureBossPullHistoryMigration();
    const result = await verifyBossPullHistoryMigration();
    if (result.legacyGuilds !== 0 || result.missing !== 0) {
      throw new Error(`Pull history verification failed: ${JSON.stringify(result)}`);
    }
    console.log(`[Pull history] Ready: ${result.bosses} bosses with history, ${result.documents} stored histories`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
