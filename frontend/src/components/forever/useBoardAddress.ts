"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** A board's address with some parameters changed; empty values and page 1 are left out. */
export function boardHref(pathname: string, current: string, values: Record<string, string | number>) {
  const next = new URLSearchParams(current);
  for (const [key, value] of Object.entries(values)) { if (value === "" || value === 1 && key === "page") next.delete(key); else next.set(key, String(value)); }
  const text = next.toString();
  return text ? `${pathname}?${text}` : pathname;
}

/** Keeps a character board's filters, search and page in the address, so a view can be shared and survives going back. */
export function useBoardAddress(search: string) {
  const params = useSearchParams(), router = useRouter(), pathname = usePathname();
  const [input, setInput] = useState(search), [shownSearch, setShownSearch] = useState(search);
  // Back and forward navigation can change the search without typing.
  if (search !== shownSearch) {
    setShownSearch(search);
    if (input.trim() !== search) setInput(search);
  }
  // The search applies after a short pause in typing.
  useEffect(() => {
    const term = input.trim();
    if (term === search) return;
    const timer = setTimeout(() => router.replace(boardHref(pathname, window.location.search, { page: 1, search: term }), { scroll: false }), 200);
    return () => clearTimeout(timer);
  }, [input, search, pathname, router]);
  const update = (values: Record<string, string | number>) => router.replace(boardHref(pathname, params.toString(), { page: 1, ...values }), { scroll: false });
  return { input, setInput, update };
}
