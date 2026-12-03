import { getLocale, getMessages } from "next-intl/server";
import RootShell from "@/components/RootShell";
import type { Locale } from "@/lib/locale";
import "./globals.css";

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Language comes from the NEXT_LOCALE cookie (see src/i18n/request.ts), so only its messages are sent.
  const locale = (await getLocale()) as Locale;
  const messages = await getMessages();

  return (
    <html lang={locale}>
      <RootShell initialLocale={locale} initialMessages={messages}>
        {children}
      </RootShell>
    </html>
  );
}
