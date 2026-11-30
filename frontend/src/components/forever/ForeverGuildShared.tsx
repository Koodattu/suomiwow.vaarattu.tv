"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { FiArrowLeft } from "react-icons/fi";
import { guildDirectoryQuery, readGuildDirectoryQuery } from "@/lib/forever-guilds";
import ForeverHeader from "./ForeverHeader";

export function GuildHeader({ name }: { name?: string }) {
  const t = useTranslations("forever");
  return <ForeverHeader title={name || t("guilds.title")} current="guilds" />;
}

export const guildPageSize = 50;
/** Back to the directory as the visitor left it, focused on this guild's row; an icon button in the guild header. */
export function GuildDirectoryBackLink({ id, className }: { id: string; className: string }) {
  const t = useTranslations("forever"), params = useSearchParams();
  const href = `/forever/guilds${guildDirectoryQuery(readGuildDirectoryQuery(params))}#guild-${encodeURIComponent(id)}`;
  return <Link className={className} href={href} aria-label={t("guilds.back")} title={t("guilds.back")}><FiArrowLeft aria-hidden="true" /></Link>;
}
