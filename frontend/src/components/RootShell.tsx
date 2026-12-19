"use client";

import { Geist, Geist_Mono } from "next/font/google";
import dynamic from "next/dynamic";
import { ProductAnalytics } from "@/components/ProductAnalytics";
import SiteActivityTracker from "@/components/SiteActivityTracker";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import { usePathname } from "next/navigation";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { useEffect, useState, useMemo, useSyncExternalStore } from "react";
import { AuthProvider } from "@/context/AuthContext";
import { QueryProvider } from "@/lib/query-provider";
import { GIFT_PATH } from "@/lib/figurine-gift";
import { LOCALE_CHANGE_EVENT, type Locale } from "@/lib/locale";
import type { Preferences } from "@/lib/preference-cookies";
import { PreferencesProvider } from "@/lib/preferences-context";
import {
  buildWebSiteStructuredData,
  getCanonicalUrl,
  getPageEmbedImageAlt,
  getPageEmbedImageUrl,
  getPageEmbedImageSize,
  getPageMetadata,
  getPageTwitterCard,
  SEO_KEYWORDS,
  SITE_IMAGE_ALT,
  SITE_NAME,
} from "@/lib/seo";

// Loaded only on CCG pages so its large stylesheets stay off every other page.
const CcgInitialSkeleton = dynamic(() => import("@/components/ccg/CcgPageSkeletons"));

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const WEBSITE_STRUCTURED_DATA = buildWebSiteStructuredData();
const KEYWORDS = SEO_KEYWORDS.join(", ");

// Pages whose content is rendered on the server: the home page, Pickems and every Forever page. Every other
// page shows the loading shell until it mounts in the browser, as it did before server rendering existed.
const isServerRendered = (pathname: string) =>
  pathname === "/" || pathname === "/pickems" || pathname === "/forever" || pathname.startsWith("/forever/");

// False on the server and while hydrating, true afterwards.
const subscribeToNothing = () => () => {};
const getMountedOnClient = () => true;
const getMountedOnServer = () => false;

export default function RootShell({
  analyticsMode,
  initialLocale,
  initialMessages,
  initialPreferences,
  children,
}: Readonly<{
  analyticsMode: "qa" | "production" | null;
  initialLocale: Locale;
  initialMessages: AbstractIntlMessages;
  initialPreferences: Preferences;
  children: React.ReactNode;
}>) {
  const pathname = usePathname();
  const isLivestreamsPage = pathname === "/livestreams";
  const isNetworkAnalyticsPage = pathname === "/analytics/network";
  const isCcgPage = pathname.startsWith("/ccg");
  const isForeverPage = pathname === "/forever" || pathname.startsWith("/forever/");
  const isCcgSharePage = pathname.startsWith("/ccg/share/");
  const isCcgOverlayPage = pathname === "/ccg/overlay";
  const isCollectibleOpening = pathname === "/collectibles" || pathname === GIFT_PATH;
  const isCollectiblesPage = isCollectibleOpening || pathname.startsWith("/collectibles/");
  const isHomePage = pathname === "/";
  const robotsContent =
    pathname.startsWith("/admin") || pathname.startsWith("/profile") || pathname.startsWith("/reporter") || pathname.startsWith("/fun") || pathname.startsWith("/tools") || isForeverPage || isCollectiblesPage || isCcgOverlayPage
      ? "noindex, nofollow"
      : "index, follow";
  const [locale, setLocale] = useState<Locale>(initialLocale);
  const [messages, setMessages] = useState<AbstractIntlMessages>(initialMessages);
  const mounted = useSyncExternalStore(subscribeToNothing, getMountedOnClient, getMountedOnServer);

  useEffect(() => {
    let active = true;
    let loadId = 0;

    // The server sends only the current language; another one loads when the visitor switches.
    const handleLocaleChange = (event: Event) => {
      const nextLocale = (event as CustomEvent<Locale>).detail;
      const currentLoadId = ++loadId;
      document.documentElement.lang = nextLocale;

      import(`../../messages/${nextLocale}.json`).then((module: { default: AbstractIntlMessages }) => {
        if (!active || currentLoadId !== loadId) return;
        setLocale(nextLocale);
        setMessages(module.default);
      });
    };

    window.addEventListener(LOCALE_CHANGE_EVENT, handleLocaleChange);

    return () => {
      active = false;
      window.removeEventListener(LOCALE_CHANGE_EVENT, handleLocaleChange);
    };
  }, []);

  const pageMetadata = useMemo(() => getPageMetadata(pathname, locale), [pathname, locale]);
  const fullTitle = `${pageMetadata.title} | ${SITE_NAME}`;
  const canonicalUrl = getCanonicalUrl(pathname);
  const embedImage = getPageEmbedImageUrl(pageMetadata);
  const embedImageSize = getPageEmbedImageSize(pageMetadata);
  const embedImageAlt = getPageEmbedImageAlt(pageMetadata) || SITE_IMAGE_ALT;
  const twitterCard = getPageTwitterCard();
  const serverRendered = isServerRendered(pathname);
  const showLoadingShell = !mounted && !serverRendered;

  return (
    <>
      {/* eslint-disable-next-line @next/next/no-head-element -- this is the root layout's head, moved out of app/layout.tsx */}
      <head>
        {/* Primary Meta Tags */}
        {!isCcgSharePage && (
          <>
            <title>{fullTitle}</title>
            <meta name="title" content={fullTitle} />
            <meta name="description" content={pageMetadata.description} />
            <meta name="robots" content={robotsContent} />
            <link rel="canonical" href={canonicalUrl} />
            <meta property="og:type" content="website" />
            <meta property="og:url" content={canonicalUrl} />
            <meta property="og:title" content={fullTitle} />
            <meta property="og:description" content={pageMetadata.description} />
            <meta property="og:image" content={embedImage} />
            <meta property="og:image:secure_url" content={embedImage} />
            <meta property="og:image:type" content="image/png" />
            <meta property="og:image:width" content={String(embedImageSize.width)} />
            <meta property="og:image:height" content={String(embedImageSize.height)} />
            <meta property="og:image:alt" content={embedImageAlt} />
            <meta property="og:site_name" content={SITE_NAME} />
            <meta property="og:locale" content={locale === "fi" ? "fi_FI" : "en_US"} />
            <meta name="twitter:card" content={twitterCard} />
            <meta name="twitter:url" content={canonicalUrl} />
            <meta name="twitter:title" content={fullTitle} />
            <meta name="twitter:description" content={pageMetadata.description} />
            <meta name="twitter:image" content={embedImage} />
            <meta name="twitter:image:alt" content={embedImageAlt} />
          </>
        )}
        <meta name="application-name" content={SITE_NAME} />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content={SITE_NAME} />
        <meta name="apple-mobile-web-app-status-bar-style" content="black" />
        <meta name="keywords" content={KEYWORDS} />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#1a1a2e" />

        {/* Favicon */}
        <link rel="icon" href="/suomiwow-share.png" type="image/png" sizes="512x512" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />

        {isHomePage && (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify(WEBSITE_STRUCTURED_DATA),
            }}
          />
        )}
      </head>
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased ${isCcgOverlayPage ? "ccg-overlay-body" : ""}`}>
        {showLoadingShell ? (
          !isCcgOverlayPage && (
            isCcgPage
              ? <CcgInitialSkeleton pathname={pathname} />
              : <div className="flex items-center justify-center min-h-screen"><div className="text-white">Loading...</div></div>
          )
        ) : (
          <QueryProvider>
            <AuthProvider>
              <PreferencesProvider initialPreferences={initialPreferences}>
                <SiteActivityTracker />
                {/* Server-rendered pages need a fixed time zone so server and browser format dates alike. */}
                <NextIntlClientProvider locale={locale} messages={messages} timeZone={serverRendered ? "Europe/Helsinki" : undefined}>
                  <ProductAnalytics mode={analyticsMode}>
                    {!isCcgPage && !isForeverPage && !isCollectibleOpening && <Navigation />}
                    {children}
                  </ProductAnalytics>
                  {!isLivestreamsPage && !isNetworkAnalyticsPage && !isCcgPage && !isForeverPage && !isCollectibleOpening && <Footer />}
                </NextIntlClientProvider>
              </PreferencesProvider>
            </AuthProvider>
          </QueryProvider>
        )}
      </body>
    </>
  );
}
