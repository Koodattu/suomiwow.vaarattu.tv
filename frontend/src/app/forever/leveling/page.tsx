import { permanentRedirect } from "next/navigation";

/** Leveling is now one of the boards on the Characters page. */
export default function ForeverLevelingPage() {
  permanentRedirect("/forever/characters?board=leveling");
}
