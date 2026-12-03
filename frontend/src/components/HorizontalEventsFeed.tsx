"use client";

import { Event } from "@/types";
import EventCard from "./EventCard";

interface HorizontalEventsFeedProps {
  events: Event[];
}

// Two cards on phones, three on regular screens, four from 2560 CSS px (4K screens at
// 100-150% scaling). Media queries decide, so the server-rendered page already matches.
const CARD_VISIBILITY = ["", "", "max-md:hidden", "max-[2560px]:hidden"];

export default function HorizontalEventsFeed({ events }: HorizontalEventsFeedProps) {
  if (events.length === 0) {
    return <div className="text-center text-gray-500 py-4 md:py-6 text-sm md:text-base">No events yet. Events will appear as guilds make progress!</div>;
  }

  return (
    <div className="flex gap-2 md:gap-3">
      {events.slice(0, CARD_VISIBILITY.length).map((event, index) => (
        <EventCard key={event._id} event={event} className={`flex-1 min-w-0 ${CARD_VISIBILITY[index]}`} />
      ))}
    </div>
  );
}
