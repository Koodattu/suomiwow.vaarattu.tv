import ForeverSearchResults from "@/components/forever/ForeverSearchResults";

export default async function ForeverSearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { q } = await searchParams;
  return <ForeverSearchResults term={(typeof q === "string" ? q : "").trim().slice(0, 100)} />;
}
