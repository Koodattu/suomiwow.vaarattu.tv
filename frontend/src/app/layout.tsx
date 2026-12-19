import { cookies } from "next/headers";
import { getLocale, getMessages } from "next-intl/server";
import RootShell from "@/components/RootShell";
import type { Locale } from "@/lib/locale";
import { readPreferences } from "@/lib/preference-cookies";
import "./globals.css";

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Language comes from the NEXT_LOCALE cookie (see src/i18n/request.ts), so only its messages are sent.
  const locale = (await getLocale()) as Locale;
  const messages = await getMessages();
  const cookieStore = await cookies();
  const mode = process.env.SUOMIWOW_ANALYTICS;
  const preferences = readPreferences((name) => cookieStore.get(name)?.value);

  return (
    <html lang={locale}>
      <RootShell analyticsMode={mode === "qa" || mode === "production" ? mode : null} initialLocale={locale} initialMessages={messages} initialPreferences={preferences}>
        {children}
      </RootShell>
    </html>
  );
}
