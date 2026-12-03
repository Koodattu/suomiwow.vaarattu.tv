"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { NextIntlClientProvider, useLocale } from "next-intl";

// False on the server and while hydrating, true afterwards.
const subscribeToNothing = () => () => {};
const getMountedOnClient = () => true;
const getMountedOnServer = () => false;

/**
 * Relative times ("5 min ago") and LIVE badges render on the server; while the page hydrates they
 * use the server's clock, so both sides show the same text. After that they follow the browser's clock.
 */
export default function ForeverClock({ serverNow, children }: { serverNow: number; children: ReactNode }) {
  const locale = useLocale();
  const mounted = useSyncExternalStore(subscribeToNothing, getMountedOnClient, getMountedOnServer);
  return <NextIntlClientProvider locale={locale} now={mounted ? undefined : new Date(serverNow)}>{children}</NextIntlClientProvider>;
}
