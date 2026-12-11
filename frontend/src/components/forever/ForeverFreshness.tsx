"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNow, useTranslations } from "next-intl";
import { FiRefreshCw } from "react-icons/fi";
import { foreverApi, ForeverApiError, formatForeverDate, type ForeverCharacter, type ForeverRefresh } from "@/lib/forever-api";
import { ForeverDate } from "@/components/forever/ForeverShared";
import styles from "@/components/forever/profile.module.css";

const CHARACTERS = { queryKey: ["forever", "character"] };

/** When the page's data was read, and a button that reads it again. The server keeps the state of a refresh, so the page
 * also follows one that another visitor started, and loads the new data as soon as it is there. */
export function ProfileFreshness({ character }: { character: ForeverCharacter }) {
  const t = useTranslations("forever"), client = useQueryClient(), now = useNow({ updateInterval: 10_000 });
  const { armoryFetchedAt: gear, statsFetchedAt: stats } = character.profile ?? {};
  const { refresh } = character, path = `forever/characters/${character._id}/refresh`;
  const request = useMutation({
    mutationFn: () => foreverApi<ForeverRefresh>(path, "POST"),
    onSuccess: state => client.setQueriesData<ForeverCharacter>(CHARACTERS, old => old?._id === character._id ? { ...old, refresh: state } : old),
  });
  useQuery({
    queryKey: ["forever", "refresh", character._id],
    queryFn: async ({ signal }) => {
      const state = await foreverApi<ForeverRefresh>(path, "GET", undefined, signal);
      // The button keeps turning until the new data is on the page.
      if (!state.pending) await client.invalidateQueries(CHARACTERS);
      return state;
    },
    enabled: !!refresh?.pending, staleTime: 0, gcTime: 0,
    // Most finish within seconds; a paused worker can take minutes.
    refetchInterval: query => query.state.dataUpdateCount + query.state.errorUpdateCount < 30 ? 2_000 : 10_000,
  });

  const refreshing = request.isPending || !!refresh?.pending;
  const cooling = !!refresh?.availableAt && Date.parse(refresh.availableAt) > now.getTime();
  const failed = cooling && !refreshing && refresh.failed;
  const sameTime = !!gear && !!stats && formatForeverDate(gear) === formatForeverDate(stats);
  const error = request.error && (request.error instanceof ForeverApiError && request.error.code === "rate_limited" ? "errors.rate_limited" : "errors.unavailable");
  return <div className={styles.freshness}>
    {sameTime ? <span>{t("checked")} <ForeverDate value={gear} compact /></span> : <>
      {gear && <span>{t("profile.gear")} <ForeverDate value={gear} compact /></span>}
      {stats && <span>{t("profile.statistics")} <ForeverDate value={stats} compact /></span>}
    </>}
    {refresh && (character.level == null || character.level >= 10) && <button type="button" disabled={refreshing || cooling || !!character.errorCode} data-refreshing={refreshing || undefined}
      title={refreshing ? undefined : cooling ? t("refreshAgainAt", { time: formatForeverDate(refresh.availableAt!, "time") }) : character.errorCode ? t("retrying") : undefined}
      onClick={() => request.mutate()}>
      <FiRefreshCw aria-hidden="true" />{t(refreshing ? "refreshing" : "refresh")}
    </button>}
    {(error || failed) && <p role="alert">{t(error || "refreshFailed")}</p>}
    <span className="sr-only" role="status">{refreshing ? t("refreshing") : cooling && !failed ? t("refreshed") : ""}</span>
  </div>;
}
