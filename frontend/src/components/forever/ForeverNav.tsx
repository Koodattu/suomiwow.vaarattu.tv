"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { FaDiscord } from "react-icons/fa6";
import { FiArrowLeft, FiBarChart2, FiChevronDown, FiGlobe, FiLogOut, FiPlus, FiSettings, FiShield, FiSmile, FiUser, FiUsers } from "react-icons/fi";
import { useAuth } from "@/context/AuthContext";
import { setLocale } from "@/lib/locale";
import ForeverSearch from "./ForeverSearch";
import { CharacterForm } from "./ForeverShared";
import styles from "./nav.module.css";

const sections = [
  { to: "characters", label: "charactersPage", icon: FiUser },
  { to: "guilds", label: "guilds.title", icon: FiUsers },
  { to: "raids", label: "raids.title", icon: FiShield },
  { to: "analytics", label: "analytics.title", icon: FiBarChart2 },
  { to: "namegame", label: "namegame.title", icon: FiSmile },
] as const;

/**
 * A top bar button that opens a panel under it. Clicking outside or pressing Escape closes it;
 * Escape that a field inside already handled (such as closing search suggestions) is left alone.
 */
function BarPopover({ trigger, triggerClassName, label, panelClassName, children }: {
  trigger: ReactNode; triggerClassName: string; label?: string; panelClassName?: string; children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false), id = useId();
  const root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setOpen(false); button.current?.focus();
    };
    document.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeOnEscape);
    return () => { document.removeEventListener("pointerdown", closeOutside); window.removeEventListener("keydown", closeOnEscape); };
  }, [open]);
  const close = () => setOpen(false);
  return <div ref={root} className={styles.popover}>
    <button ref={button} type="button" className={triggerClassName} aria-expanded={open} aria-controls={id} aria-label={label} title={label}
      onClick={() => setOpen(value => !value)}>{trigger}</button>
    <div id={id} className={`${styles.panel} ${panelClassName ?? ""}`} hidden={!open}>{open && children(close)}</div>
  </div>;
}

/** On the results page the field keeps the searched term, so it can be refined. */
function BarSearch() {
  const params = useSearchParams(), pathname = usePathname();
  const term = pathname === "/forever/search" ? params.get("q") ?? "" : "";
  return <ForeverSearch key={term} initial={term} />;
}

function BarSuggest() {
  const t = useTranslations("forever");
  return <BarPopover triggerClassName={styles.suggest} label={t("search.suggestLink")} panelClassName={styles.suggestPanel}
    trigger={<><FiPlus aria-hidden="true" /><span className={styles.suggestLabel}>{t("search.suggestLink")}</span></>}>
    {() => <CharacterForm compact />}
  </BarPopover>;
}

/** Sign-in button, or the signed-in user's menu with profile, admin and log out. */
function ForeverAccount() {
  const t = useTranslations("forever"), tNavigation = useTranslations("navigation");
  const { user, isLoading, login, logout } = useAuth();
  if (isLoading) return <span className={`${styles.tool} ${styles.pending}`} aria-hidden="true" />;
  if (!user) return <button type="button" className={`${styles.tool} ${styles.signIn}`} title={t("login")}
    onClick={() => void login(`${window.location.pathname}${window.location.search}${window.location.hash}`)}>
    <FaDiscord aria-hidden="true" /><span className={styles.toolLabel}>{t("login")}</span>
  </button>;
  return <BarPopover triggerClassName={`${styles.tool} ${styles.trigger}`} panelClassName={styles.menu} trigger={<>
    {/* eslint-disable-next-line @next/next/no-img-element -- Discord avatars come from an external CDN. */}
    <img src={user.discord.avatarUrl} alt="" />
    <span className={styles.toolLabel}>{user.discord.username}</span>
    <FiChevronDown aria-hidden="true" />
  </>}>
    {close => <>
      <Link href="/profile" onClick={close}><FiUser aria-hidden="true" />{tNavigation("profile")}</Link>
      {user.isAdmin && <Link href="/admin" onClick={close}><FiSettings aria-hidden="true" />{tNavigation("adminPanel")}</Link>}
      <button type="button" className={styles.logout} onClick={() => { close(); void logout(); }}><FiLogOut aria-hidden="true" />{tNavigation("logout")}</button>
    </>}
  </BarPopover>;
}

/**
 * Forever's own top bar, used instead of the main site navigation on every Forever page. Its links prefetch the whole
 * page, which is cheap because only the Forever layout loads data on the server, so switching sections is instant.
 */
export default function ForeverNav() {
  const t = useTranslations("forever"), locale = useLocale(), pathname = usePathname();
  const nextLanguage = locale === "en" ? "Suomi" : "English";
  return <header className={styles.bar}>
    <div className={styles.brand}>
      <Link href="/" className={styles.back} aria-label={t("nav.backToMain")} title={t("nav.backToMain")}>
        <FiArrowLeft aria-hidden="true" />
        <Image src="/logo.png" alt="" width={112} height={51} priority />
      </Link>
      <Link href="/forever" className={styles.home} prefetch aria-current={pathname === "/forever" ? "page" : undefined}>
        <Image className={styles.crest} src="/forever-logo.png" alt="" width={1353} height={1162} sizes="44px" priority />
        <span className={styles.wordmark}><small>SuomiWoW</small><strong>Forever</strong></span>
      </Link>
    </div>
    <nav className={styles.nav} aria-label={t("brand")}>
      {sections.map(({ to, label, icon: Icon }) => {
        const href = `/forever/${to}`;
        const current = pathname === href || pathname.startsWith(`${href}/`);
        return <Link key={to} href={href} prefetch aria-current={current ? "page" : undefined}>
          <span className={styles.icon} aria-hidden="true"><Icon /></span>
          <span className={styles.label}>{t(label)}</span>
        </Link>;
      })}
    </nav>
    <div className={styles.tools}>
      <div className={styles.searchBox}><Suspense fallback={<ForeverSearch />}><BarSearch /></Suspense></div>
      <BarSuggest />
      <button type="button" className={`${styles.tool} ${styles.language}`} onClick={() => setLocale(locale === "en" ? "fi" : "en")}
        aria-label={t("nav.switchLanguage", { language: nextLanguage })} title={t("nav.switchLanguage", { language: nextLanguage })}>
        <FiGlobe aria-hidden="true" /><span>{locale.toUpperCase()}</span>
      </button>
      <ForeverAccount />
    </div>
  </header>;
}
