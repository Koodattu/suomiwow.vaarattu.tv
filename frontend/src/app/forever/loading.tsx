import { getTranslations } from "next-intl/server";
import world from "@/components/forever/forever.module.css";

// Shown at once when a link opens a Forever page, while the server loads its data.
export default async function ForeverLoading() {
  const t = await getTranslations("forever");
  return <div className={world.world}><div className={world.shell}>
    <p className={world.empty} role="status">{t("loading")}</p>
  </div></div>;
}
