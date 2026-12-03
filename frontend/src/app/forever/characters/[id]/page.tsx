import ForeverCharacterProfile from "@/components/forever/ForeverCharacterProfile";

export default async function ForeverCharacterPage({ params }: { params: Promise<{ id: string }> }) {
  return <ForeverCharacterProfile segment={(await params).id} />;
}
