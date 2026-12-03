"use client";

import Cookies from "js-cookie";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { PREFERENCE_COOKIES, parsePreference, readPreferences, type PreferenceGroup, type Preferences } from "@/lib/preference-cookies";

const COOKIE_LIFETIME_DAYS = 365;

type UpdatePreference = <Group extends PreferenceGroup>(group: Group, changes: Partial<Preferences[Group]>) => void;

const PreferencesContext = createContext<{ preferences: Preferences; updatePreference: UpdatePreference } | null>(null);

function writePreferenceCookie<Group extends PreferenceGroup>(group: Group, value: Preferences[Group]) {
  Cookies.set(PREFERENCE_COOKIES[group], JSON.stringify(value), {
    expires: COOKIE_LIFETIME_DAYS,
    path: "/",
    sameSite: "lax",
    secure: window.location.protocol === "https:",
  });
}

/** Holds the visitor's preferences, starting from the cookies the server read for this request. */
export function PreferencesProvider({ initialPreferences, children }: { initialPreferences: Preferences; children: React.ReactNode }) {
  const [preferences, setPreferences] = useState(initialPreferences);

  useEffect(() => {
    // Picks up changes made in another tab when the visitor comes back to this one.
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      const cookiePreferences = readPreferences((name) => Cookies.get(name));
      setPreferences((current) => (JSON.stringify(current) === JSON.stringify(cookiePreferences) ? current : cookiePreferences));
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);

  const updatePreference = useCallback<UpdatePreference>((group, changes) => {
    // Starts from the cookie, which holds the latest saved value even if this render's state is a
    // step behind, and parses the result again so invalid values fall back to the defaults.
    const savedValue = parsePreference(group, Cookies.get(PREFERENCE_COOKIES[group]));
    const nextValue = parsePreference(group, JSON.stringify({ ...savedValue, ...changes }));
    writePreferenceCookie(group, nextValue);
    setPreferences((current) => ({ ...current, [group]: nextValue }));
  }, []);

  const value = useMemo(() => ({ preferences, updatePreference }), [preferences, updatePreference]);

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreference<Group extends PreferenceGroup>(group: Group) {
  const context = useContext(PreferencesContext);
  if (!context) throw new Error("usePreference must be used inside PreferencesProvider");

  const { preferences, updatePreference } = context;
  const update = useCallback((changes: Partial<Preferences[Group]>) => updatePreference(group, changes), [group, updatePreference]);

  return [preferences[group], update] as const;
}

/**
 * Earlier versions of the site kept these settings in localStorage. Moves them into the
 * cookie once, unless a cookie already exists, and then removes the old entries.
 */
export function useLegacyPreferenceMigration<Group extends PreferenceGroup>(
  group: Group,
  storageKeys: readonly string[],
  readLegacyValues: (getItem: (key: string) => string | null) => Partial<Preferences[Group]>,
) {
  const [, update] = usePreference(group);

  useEffect(() => {
    if (Cookies.get(PREFERENCE_COOKIES[group]) !== undefined) return;
    if (!storageKeys.some((key) => window.localStorage.getItem(key) !== null)) return;

    update(readLegacyValues((key) => window.localStorage.getItem(key)));

    // Keep the old entries if the browser refused the cookie, so nothing is lost.
    if (Cookies.get(PREFERENCE_COOKIES[group]) !== undefined) {
      storageKeys.forEach((key) => window.localStorage.removeItem(key));
    }
  }, [group, storageKeys, readLegacyValues, update]);
}
