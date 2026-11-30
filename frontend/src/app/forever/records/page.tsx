import { permanentRedirect } from "next/navigation";

/** Records boards are now tabs of the Characters page; old links keep their board and filters. */
export default async function ForeverRecordsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) if (typeof value === "string") params.set(key, value);
  if (!params.has("board")) params.set("board", "itemLevel");
  permanentRedirect(`/forever/characters?${params}`);
}
