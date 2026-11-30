import { permanentRedirect } from "next/navigation";

/** Leveling is now the first tab of the Characters page. */
export default function ForeverLevelingPage() {
  permanentRedirect("/forever/characters");
}
