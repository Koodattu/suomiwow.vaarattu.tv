import ForeverGuildDetail from "@/components/forever/ForeverGuildDetail";

export default async function ForeverGuildPage({ params }: { params: Promise<{ id: string }> }) {
  return <ForeverGuildDetail segment={(await params).id} />;
}
