"use client";

import { usePageOutcome, useJourney } from "@/components/ProductAnalytics";

import { useState, useMemo } from "react";
import Link from "next/link";
import Image from "next/image";
import { getGuildProfileUrl, getRaiderIOGuildUrl } from "@/lib/utils";
import { useTranslations } from "next-intl";
import { useGuildList } from "@/lib/queries";
import { GuildDirectoryItem } from "@/types";

export default function GuildsPage() {
  const t = useTranslations("guildsPage");
  const tTable = useTranslations("guildTable");
  const { data, isLoading, error } = useGuildList();
  const guilds = useMemo(() => data ?? [], [data]);
  const journey = useJourney();
  usePageOutcome({ surface: "guild_directory", status: isLoading ? "loading" : error ? "failed" : guilds.length ? "ready" : "empty" });
  const [searchQuery, setSearchQuery] = useState("");

  // Filter and group guilds by first letter
  const groupedGuilds = useMemo(() => {
    const filtered = guilds.filter(
      (guild) =>
        guild.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        guild.parent_guild?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        guild.realm.toLowerCase().includes(searchQuery.toLowerCase()),
    );

    const grouped: Record<string, GuildDirectoryItem[]> = {};

    filtered.forEach((guild) => {
      // Use parent_guild for grouping if it exists, otherwise use guild name
      const nameForGrouping = guild.name; //guild.parent_guild || guild.name;
      const firstLetter = nameForGrouping.charAt(0).toUpperCase();
      if (!grouped[firstLetter]) {
        grouped[firstLetter] = [];
      }
      grouped[firstLetter].push(guild);
    });

    // Sort guilds within each letter group alphabetically
    Object.keys(grouped).forEach((letter) => {
      grouped[letter].sort((a, b) => {
        // Use parent_guild for sorting if it exists, otherwise use guild name
        const aName = a.parent_guild || a.name;
        const bName = b.parent_guild || b.name;
        return aName.localeCompare(bName);
      });
    });

    return grouped;
  }, [guilds, searchQuery]);

  // Get sorted letters
  const sortedLetters = useMemo(() => {
    return Object.keys(groupedGuilds).sort();
  }, [groupedGuilds]);

  // Calculate split point for two columns
  const { firstColumnLetters, secondColumnLetters } = useMemo(() => {
    if (sortedLetters.length === 0) {
      return { firstColumnLetters: [], secondColumnLetters: [] };
    }

    // Count total rows (including letter headers)
    const totalRows = sortedLetters.reduce((sum, letter) => {
      return sum + groupedGuilds[letter].length + 1; // +1 for the letter header
    }, 0);

    const targetFirstColumnRows = Math.ceil(totalRows / 2);

    let currentRows = 0;
    let splitIndex = 0;

    for (let i = 0; i < sortedLetters.length; i++) {
      const letter = sortedLetters[i];
      const rowsForThisLetter = groupedGuilds[letter].length + 1; // +1 for header

      if (currentRows + rowsForThisLetter <= targetFirstColumnRows) {
        currentRows += rowsForThisLetter;
        splitIndex = i + 1;
      } else {
        // Check if adding this letter makes it closer to the target
        const diffWithout = Math.abs(targetFirstColumnRows - currentRows);
        const diffWith = Math.abs(targetFirstColumnRows - (currentRows + rowsForThisLetter));

        if (diffWith < diffWithout) {
          splitIndex = i + 1;
        }
        break;
      }
    }

    return {
      firstColumnLetters: sortedLetters.slice(0, splitIndex),
      secondColumnLetters: sortedLetters.slice(splitIndex),
    };
  }, [sortedLetters, groupedGuilds]);

  if (isLoading) {
    return (
      <div className="min-h-scree flex items-center justify-center">
        <div className="text-center">
          <div className="text-4xl mb-4">⚔️</div>
          <div className="text-white text-xl">{t("loading")}</div>
        </div>
      </div>
    );
  }

  return (
    <main className="min-h-scree text-white">
      <div className="container mx-auto px-3 md:px-4 max-w-full md:max-w-[95%] lg:max-w-[90%]">
        <div className="mb-6 md:mb-8">
          {/* Search box */}
          <input
            type="text"
            placeholder={t("search")}
            value={searchQuery}
            onChange={(e) => { journey?.discover("directory_filter"); setSearchQuery(e.target.value); }}
            className="w-full max-w-md px-4 py-2 bg-gray-800 border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 transition-colors text-sm md:text-base"
          />
        </div>

        {error && (
          <div className="bg-red-900/20 border border-red-700 text-red-300 px-4 py-3 rounded-lg mb-8 text-sm md:text-base">
            {error instanceof Error ? error.message : "Failed to load guilds."}
          </div>
        )}

        {guilds.length === 0 && !isLoading && !error && <div className="text-center py-12 text-gray-500">{t("noGuilds")}</div>}

        {sortedLetters.length === 0 && searchQuery && <div className="text-center py-12 text-gray-500">{t("noGuilds")}</div>}

        {/* Guild list - Single column on mobile, two columns on desktop */}
        {sortedLetters.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8">
            {/* First Column */}
            <div className="space-y-4 md:space-y-6">
              {firstColumnLetters.map((letter) => (
                <div key={letter}>
                  <h2 className="text-2xl md:text-4xl font-bold text-blue-400 mb-2 md:mb-3">{letter}</h2>
                  <div className="space-y-1">
                    {groupedGuilds[letter].map((guild) => (
                      <div
                        key={`${guild.realm}-${guild.name}`}
                        className={`flex items-center gap-2 flex-wrap ${guild.isCurrentlyRaiding ? "border-l-4 border-l-green-500 pl-2 md:pl-4" : ""}`}
                      >
                        <Link href={getGuildProfileUrl(guild.realm, guild.name)} className="text-gray-300 hover:text-white transition-colors">
                          {guild.parent_guild ? (
                            <>
                              <span className="text-lg md:text-4xl font-semibold">{guild.name}</span>
                              <span className="text-lg md:text-4xl text-gray-400">
                                {" "}
                                ({guild.parent_guild}-{guild.realm})
                              </span>
                            </>
                          ) : (
                            <>
                              <span className="text-lg md:text-4xl font-semibold">{guild.name}</span>
                              <span className="text-lg md:text-4xl text-gray-400">-{guild.realm}</span>
                            </>
                          )}
                        </Link>
                        <div className="flex items-center gap-1.5">
                          {guild.warcraftlogsId && (
                            <a
                              onClick={() => journey?.guildLink("warcraftlogs")}
                              href={`https://www.warcraftlogs.com/guild/id/${guild.warcraftlogsId}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center justify-center w-5 h-5 md:w-6 md:h-6 hover:opacity-80 transition-opacity"
                              title="View on Warcraft Logs"
                            >
                              <Image src="/wcl-logo.png" alt="WCL" width={24} height={24} className="w-full h-full object-contain" />
                            </a>
                          )}
                          <a
                            onClick={() => journey?.guildLink("raiderio")}
                            href={getRaiderIOGuildUrl(guild.region, guild.realm, guild.name)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center justify-center w-5 h-5 md:w-6 md:h-6 hover:opacity-80 transition-opacity"
                            title="View on Raider.IO"
                          >
                            <Image src="/raiderio-logo.png" alt="Raider.IO" width={24} height={24} className="w-full h-full object-contain" />
                          </a>
                          {guild.isCurrentlyRaiding && (
                            <span className="text-xs md:text-sm px-2 md:px-3 py-0.5 md:py-1 rounded font-semibold bg-green-900/50 text-green-300">{tTable("raiding")}</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* Second Column */}
            <div className="space-y-4 md:space-y-6">
              {secondColumnLetters.map((letter) => (
                <div key={letter}>
                  <h2 className="text-2xl md:text-4xl font-bold text-blue-400 mb-2 md:mb-3">{letter}</h2>
                  <div className="space-y-1">
                    {groupedGuilds[letter].map((guild) => (
                      <div
                        key={`${guild.realm}-${guild.name}`}
                        className={`flex items-center gap-2 flex-wrap ${guild.isCurrentlyRaiding ? "border-l-4 border-l-green-500 pl-2 md:pl-4" : ""}`}
                      >
                        <Link href={getGuildProfileUrl(guild.realm, guild.name)} className="text-gray-300 hover:text-white transition-colors">
                          {guild.parent_guild ? (
                            <>
                              <span className="text-lg md:text-4xl font-semibold">{guild.name}</span>
                              <span className="text-lg md:text-4xl text-gray-400">
                                {" "}
                                ({guild.parent_guild}-{guild.realm})
                              </span>
                            </>
                          ) : (
                            <>
                              <span className="text-lg md:text-4xl font-semibold">{guild.name}</span>
                              <span className="text-lg md:text-4xl text-gray-400">-{guild.realm}</span>
                            </>
                          )}
                        </Link>
                        <div className="flex items-center gap-1.5">
                          {guild.warcraftlogsId && (
                            <a
                              onClick={() => journey?.guildLink("warcraftlogs")}
                              href={`https://www.warcraftlogs.com/guild/id/${guild.warcraftlogsId}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center justify-center w-5 h-5 md:w-6 md:h-6 hover:opacity-80 transition-opacity"
                              title="View on Warcraft Logs"
                            >
                              <Image src="/wcl-logo.png" alt="WCL" width={24} height={24} className="w-full h-full object-contain" />
                            </a>
                          )}
                          <a
                            onClick={() => journey?.guildLink("raiderio")}
                            href={getRaiderIOGuildUrl(guild.region, guild.realm, guild.name)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center justify-center w-5 h-5 md:w-6 md:h-6 hover:opacity-80 transition-opacity"
                            title="View on Raider.IO"
                          >
                            <Image src="/raiderio-logo.png" alt="Raider.IO" width={24} height={24} className="w-full h-full object-contain" />
                          </a>
                          {guild.isCurrentlyRaiding && (
                            <span className="text-xs md:text-sm px-2 md:px-3 py-0.5 md:py-1 rounded font-semibold bg-green-900/50 text-green-300">{tTable("raiding")}</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
