import ForeverCharacters from "@/components/forever/ForeverCharacters";
import type { ForeverBoard } from "@/lib/forever-api";

export default async function ForeverCharactersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { board } = await searchParams;
  let initialData: ForeverBoard | undefined;
  // Leveling is the default tab; render it with server data so the first view is immediate.
  if (!board) {
    try {
      const response = await fetch(`${process.env.API_URL || "http://localhost:3001"}/api/forever/leveling`, {
        cache: "no-store", signal: AbortSignal.timeout(3000),
      });
      if (response.ok) initialData = await response.json();
    } catch {
      // The client query can recover if the API is restarting or the initial fetch times out.
    }
  }
  return <ForeverCharacters initialData={initialData} now={new Date().toISOString()} />;
}
