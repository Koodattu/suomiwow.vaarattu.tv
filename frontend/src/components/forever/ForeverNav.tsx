"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { FaDiscord } from "react-icons/fa6";
import { FiArrowLeft, FiBarChart2, FiChevronDown, FiGlobe, FiLogOut, FiSettings, FiShield, FiSmile, FiUser, FiUsers } from "react-icons/fi";
import { useAuth } from "@/context/AuthContext";
import { setLocale } from "@/lib/locale";
import styles from "./nav.module.css";

const sections = [
  { to: "characters", label: "charactersPage", icon: FiUser },
  { to: "guilds", label: "guilds.title", icon: FiUsers },
  { to: "raids", label: "raids.title", icon: FiShield },
  { to: "analytics", label: "analytics.title", icon: FiBarChart2 },
  { to: "namegame", label: "namegame.title", icon: FiSmile },
] as const;

/** Sign-in button, or the signed-in user's menu with profile, admin and log out. */
function ForeverAccount() {
  const t = useTranslations("forever"), tNavigation = useTranslations("navigation");
  const { user, isLoading, login, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeOnEscape);
    return () => { document.removeEventListener("pointerdown", closeOutside); window.removeEventListener("keydown", closeOnEscape); };
  }, [open]);
  if (isLoading) return <span className={`${styles.tool} ${styles.pending}`} aria-hidden="true" />;
  if (!user) return <button type="button" className={`${styles.tool} ${styles.signIn}`}
    onClick={() => void login(`${window.location.pathname}${window.location.search}${window.location.hash}`)}>
    <FaDiscord aria-hidden="true" /><span className={styles.toolLabel}>{t("login")}</span>
  </button>;
  const close = () => setOpen(false);
  return <div ref={root} className={styles.account}>
    <button ref={trigger} type="button" className={`${styles.tool} ${styles.trigger}`} aria-expanded={open} aria-controls="forever-account-menu"
      onClick={() => setOpen(value => !value)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- Discord avatars come from an external CDN. */}
      <img src={user.discord.avatarUrl} alt="" />
      <span className={styles.toolLabel}>{user.discord.username}</span>
      <FiChevronDown aria-hidden="true" />
    </button>
    <div id="forever-account-menu" className={styles.menu} hidden={!open}>
      <Link href="/profile" onClick={close}><FiUser aria-hidden="true" />{tNavigation("profile")}</Link>
      {user.isAdmin && <Link href="/admin" onClick={close}><FiSettings aria-hidden="true" />{tNavigation("adminPanel")}</Link>}
      <button type="button" className={styles.logout} onClick={() => { close(); void logout(); }}><FiLogOut aria-hidden="true" />{tNavigation("logout")}</button>
    </div>
  </div>;
}

/** Forever's own top bar, used instead of the main site navigation on every Forever page. */
export default function ForeverNav() {
  const t = useTranslations("forever"), locale = useLocale(), pathname = usePathname();
  const nextLanguage = locale === "en" ? "Suomi" : "English";
  return <header className={styles.bar}>
    <div className={styles.brand}>
      <Link href="/" className={styles.back} aria-label={t("nav.backToMain")} title={t("nav.backToMain")}>
        <FiArrowLeft aria-hidden="true" />
        <Image src="/logo.png" alt="" width={112} height={51} priority />
      </Link>
      <Link href="/forever" className={styles.home} aria-current={pathname === "/forever" ? "page" : undefined}>
        <Image className={styles.crest} src="/forever-logo.png" alt="" width={1353} height={1162} sizes="44px" priority />
        <span className={styles.wordmark}><small>SuomiWoW</small><strong>Forever</strong></span>
      </Link>
    </div>
    <nav className={styles.nav} aria-label={t("brand")}>
      {sections.map(({ to, label, icon: Icon }) => {
        const href = `/forever/${to}`;
        const current = pathname === href || pathname.startsWith(`${href}/`);
        return <Link key={to} href={href} aria-current={current ? "page" : undefined}>
          <span className={styles.icon} aria-hidden="true"><Icon /></span>
          <span className={styles.label}>{t(label)}</span>
        </Link>;
      })}
    </nav>
    <div className={styles.tools}>
      <button type="button" className={`${styles.tool} ${styles.language}`} onClick={() => setLocale(locale === "en" ? "fi" : "en")}
        aria-label={t("nav.switchLanguage", { language: nextLanguage })} title={t("nav.switchLanguage", { language: nextLanguage })}>
        <FiGlobe aria-hidden="true" /><span>{locale.toUpperCase()}</span>
      </button>
      <ForeverAccount />
    </div>
  </header>;
}
