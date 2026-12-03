"use client";

import { Event } from "@/types";
import { useEffect, useState } from "react";
import EventCard from "./EventCard";

interface HorizontalEventsFeedProps {
  events: Event[];
}

export default function HorizontalEventsFeed({ events }: HorizontalEventsFeedProps) {
  const [visibleCount, setVisibleCount] = useState(3);

  // 2560 CSS px covers 4K screens at 100-150% scaling; 1080p screens stay at 3.
  useEffect(() => {
    const updateVisibleCount = () => {
      if (window.innerWidth < 768) {
        setVisibleCount(2);
      } else if (window.innerWidth < 2560) {
        setVisibleCount(3);
      } else {
        setVisibleCount(4);
      }
    };

    updateVisibleCount();
    window.addEventListener("resize", updateVisibleCount);
    return () => window.removeEventListener("resize", updateVisibleCount);
  }, []);

  const displayEvents = events.slice(0, visibleCount);

  if (events.length === 0) {
    return <div className="text-center text-gray-500 py-4 md:py-6 text-sm md:text-base">No events yet. Events will appear as guilds make progress!</div>;
  }

  return (
    <div className="flex gap-2 md:gap-3">
      {displayEvents.map((event) => (
        <EventCard key={event._id} event={event} className="flex-1 min-w-0" />
      ))}
    </div>
  );
}
