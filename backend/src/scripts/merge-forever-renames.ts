import dotenv from "dotenv";
import mongoose from "mongoose";
import { ForeverCharacter } from "../features/forever/forever.models";
import { mergeForeverCharacter } from "../features/forever/forever-renames";

dotenv.config({ quiet: true });

// Forced renames from November 2026, before rosters supplied character IDs. Each "Player…" placeholder left
// its guild's roster and, in the next roster poll, a character of the same race, class and level joined it.
const RENAMES: [placeholder: string, current: string][] = [
  ["playercpzxfr-nnbbxh", "käntty-rehabbed"],
  ["playerpnfxfv-mqtwwp", "runq-mulq"],
  ["playertlddrs-rpppzy", "vanha-goblini"],
  ["playerxjrnsx-zjrsrm", "styge-kentwait"],
  ["playerjfbzhn-vrnfyk", "hippi-saatana"],
  ["playerbsxjjn-btkggf", "morast-kylkkee"],
];

async function main() {
  const apply = process.argv.includes("--apply");
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
  await mongoose.connect(process.env.MONGODB_URI);
  try {
    for (const [placeholderSlug, currentSlug] of RENAMES) {
      const fields = "slug name level race className rosterGuildSlug status";
      const [placeholder, current] = await Promise.all([
        ForeverCharacter.findOne({ region: "eu", slug: placeholderSlug }).select(fields).lean(),
        ForeverCharacter.findOne({ region: "eu", slug: currentSlug }).select(fields).lean(),
      ]);
      const mismatch = !placeholder ? "already merged" : !current ? "current name not tracked"
        : placeholder.race !== current.race || placeholder.className !== current.className ? "race or class differs"
        : (placeholder.level ?? 0) > (current.level ?? 0) ? "placeholder has a higher level" : null;
      if (mismatch || !apply) {
        console.log(JSON.stringify({ placeholder: placeholderSlug, current: currentSlug, action: mismatch ? `skip: ${mismatch}` : "would merge" }));
        continue;
      }
      await mongoose.connection.transaction(session => mergeForeverCharacter(placeholder!._id, current!._id, session));
      console.log(JSON.stringify({ placeholder: placeholderSlug, current: currentSlug, action: "merged" }));
    }
  } finally { await mongoose.disconnect(); }
}
main().catch(() => { console.error("Forever rename merge failed. Check database access and configuration."); process.exitCode = 1; });
