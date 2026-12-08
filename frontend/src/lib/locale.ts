"use client";

import { useSyncExternalStore } from "react";

export const LOCALE_CHANGE_EVENT = "locale-change";

export type Locale = "en" | "fi";

function isLocale(value: string | undefined): value is Locale {
  return value === "en" || value === "fi";
}

export function setLocale(locale: Locale) {
  document.cookie = `NEXT_LOCALE=${locale}; path=/; max-age=31536000`;
  window.dispatchEvent(new CustomEvent<Locale>(LOCALE_CHANGE_EVENT, { detail: locale }));
}

export function getLocale(): Locale {
  if (typeof document === "undefined") return "en";

  const match = document.cookie.match(/NEXT_LOCALE=([^;]+)/);
  return isLocale(match?.[1]) ? match[1] : "en";
}

function subscribeToLocale(onChange: () => void) {
  window.addEventListener(LOCALE_CHANGE_EVENT, onChange);
  return () => window.removeEventListener(LOCALE_CHANGE_EVENT, onChange);
}

/** The language saved in the locale cookie, kept current when it changes. English while the server renders. */
export function useSavedLocale(): Locale {
  return useSyncExternalStore(subscribeToLocale, getLocale, () => "en");
}
