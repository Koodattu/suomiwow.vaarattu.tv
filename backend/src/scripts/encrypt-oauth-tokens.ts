import "dotenv/config";
import mongoose from "mongoose";
import User from "../models/User";
import TwitchBotAuth from "../models/TwitchBotAuth";
import TwitchChannelPointsAuth from "../models/TwitchChannelPointsAuth";
import WarcraftLogsUserAuth from "../models/WarcraftLogsUserAuth";
import { checkTokenEncryptionKey, encryptToken } from "../utils/token-encryption";

async function migrate(): Promise<void> {
  if (!checkTokenEncryptionKey() || !process.env.MONGODB_URI) throw new Error("Missing migration configuration");
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
  try {
    const tokens = ["accessToken", "refreshToken"];
    const targets = [
      { collection: User.collection.name, paths: ["discord", "twitch", "battlenet"].flatMap(provider => tokens.map(name => provider + "." + name)) },
      ...[TwitchBotAuth.collection.name, TwitchChannelPointsAuth.collection.name, WarcraftLogsUserAuth.collection.name]
        .map(collection => ({ collection, paths: tokens })),
    ];
    for (const { collection, paths } of targets) {
      const rows = mongoose.connection.db!.collection(collection);
      let changed = 0;
      for (const path of paths) {
        const cursor = rows.find({ [path]: { $type: "string" } }, { projection: { [path]: 1 } });
        for await (const row of cursor) {
          const value = path.split(".").reduce((object, part) => object[part], row as any) as string;
          const encrypted = encryptToken(value);
          if (encrypted === value) continue;
          // Concurrent token refreshes already use the new encrypted representation.
          const result = await rows.updateOne({ _id: row._id, [path]: value }, { $set: { [path]: encrypted } });
          changed += result.modifiedCount;
        }
      }
      console.log(collection, "token fields encrypted:", changed);
    }
  } finally { await mongoose.disconnect(); }
}

migrate().catch(() => { console.error("Token migration failed"); process.exitCode = 1; });
