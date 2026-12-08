"use client";

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { LiveStreamer } from "@/types";
import { useLiveStreamers } from "@/lib/queries";
import { getTwitchThumbnailUrl, formatPhaseDisplay, formatPercent } from "@/lib/utils";

const MAX_FEATURED = 7;

// Small deterministic generator, so the featured picks stay put across re-renders.
function seededRandom(seed: number) {
  let state = Math.floor(seed * 2 ** 32) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export default function FeaturedStreamers() {
  const { data: liveStreamers } = useLiveStreamers();
  const router = useRouter();
  const [visibleCount, setVisibleCount] = useState(3);

  // Adjust visible count based on screen width (1-7 streams)
  useEffect(() => {
    const updateVisibleCount = () => {
      const w = window.innerWidth;
      if (w < 480) setVisibleCount(1);
      else if (w < 640) setVisibleCount(2);
      else if (w < 768) setVisibleCount(3);
      else if (w < 1024) setVisibleCount(4);
      else if (w < 1280) setVisibleCount(5);
      else if (w < 1536) setVisibleCount(6);
      else setVisibleCount(7);
    };

    updateVisibleCount();
    window.addEventListener("resize", updateVisibleCount);
    return () => window.removeEventListener("resize", updateVisibleCount);
  }, []);

  // Pick up to MAX_FEATURED random WoW-playing streamers, with one shuffle seed per visit.
  const [shuffleSeed] = useState(() => Math.random());
  const featured = useMemo(() => {
    if (!liveStreamers) return [];
    const wowStreamers = liveStreamers.filter((s) => s.isPlayingWoW && s.guild.isCurrentlyRaiding);
    if (wowStreamers.length <= MAX_FEATURED) return wowStreamers;

    // Fisher-Yates shuffle, pick first MAX_FEATURED
    const shuffled = [...wowStreamers];
    const random = seededRandom(shuffleSeed);
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled.slice(0, MAX_FEATURED);
  }, [liveStreamers, shuffleSeed]);

  const displayStreamers = featured.slice(0, visibleCount);

  if (featured.length === 0) return null;

  const handleClick = (streamer: LiveStreamer) => {
    router.push(`/livestreams?streams=${streamer.channelName}`);
  };

  return (
    <div className="px-3 md:px-4 mb-3">
      <div className="flex justify-center gap-2 md:gap-3">
        {displayStreamers.map((streamer) => (
          <button
            key={`${streamer.guild.name}-${streamer.guild.realm}-${streamer.channelName}`}
            onClick={() => handleClick(streamer)}
            className="relative shrink-0 w-[200px] md:w-60 max-w-60 aspect-video rounded-lg overflow-hidden group cursor-pointer border border-gray-700/50 hover:border-purple-500/60 transition-all hover:scale-[1.02]"
          >
            {/* Thumbnail */}
            <Image
              src={getTwitchThumbnailUrl(streamer.channelName, 440, 248)}
              alt={`${streamer.channelName} stream`}
              width={440}
              height={248}
              unoptimized
              className="absolute inset-0 w-full h-full object-cover"
            />

            {/* Gradient overlays for text readability */}
            <div className="absolute inset-0 bg-linear-to-t from-black/80 via-transparent to-black/40" />

            {/* Top-left: LIVE badge */}
            <div className="absolute top-1.5 left-1.5 flex items-center gap-1 bg-red-600/90 px-1.5 py-0.5 rounded text-[10px] font-bold text-white uppercase tracking-wide">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              Live
            </div>

            {/* Top-right: Boss progress (percentage/phase only) */}
            {streamer.bestPull && (
              <div className="absolute top-1.5 right-1.5 bg-black/70 px-1.5 py-0.5 rounded text-[10px] font-bold text-orange-400 max-w-[60%] truncate">
                {streamer.bestPull.bestPullPhase?.displayString ? formatPhaseDisplay(streamer.bestPull.bestPullPhase.displayString) : formatPercent(streamer.bestPull.bestPercent)}
              </div>
            )}

            {/* Bottom-left: Twitch channel name */}
            <div className="absolute bottom-1.5 left-1.5 flex items-center gap-1">
              <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 text-purple-400 shrink-0" viewBox="0 0 24 24" fill="currentColor">
                <path d="M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z" />
              </svg>
              <span className="text-xs font-bold text-white truncate">{streamer.channelName}</span>
            </div>

            {/* Bottom-right: Guild name only */}
            <div className="absolute bottom-1.5 right-1.5 text-[10px] font-bold text-gray-300 truncate max-w-[45%]">{streamer.guild.name}</div>

            {/* Hover overlay */}
            <div className="absolute inset-0 bg-purple-600/0 group-hover:bg-purple-600/10 transition-colors" />
          </button>
        ))}
      </div>
    </div>
  );
}
