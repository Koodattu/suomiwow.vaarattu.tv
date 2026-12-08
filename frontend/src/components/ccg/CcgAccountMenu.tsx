"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { FaGift, FaArrowRightFromBracket, FaChevronDown, FaClockRotateLeft, FaGear, FaMagnifyingGlass, FaUser } from "react-icons/fa6";
import DiscordAvatar from "@/components/DiscordAvatar";
import { useAuth } from "@/context/AuthContext";
import styles from "./ccg.module.css";

export default function CcgAccountMenu() {
  const pathname = usePathname();
  const t = useTranslations("ccg");
  const tNavigation = useTranslations("navigation");
  const { user, isLoading, login, logout } = useAuth();
  // The menu stays open only on the page where it was opened.
  const [openOnPath, setOpenOnPath] = useState<string | null>(null);
  const isOpen = openOnPath === pathname;
  const setIsOpen = (open: boolean) => setOpenOnPath(open ? pathname : null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpenOnPath(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenOnPath(null);
    };

    document.addEventListener("mousedown", closeOnOutsideClick);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [isOpen]);

  if (isLoading) {
    return <span className={styles.accountLoading} aria-label={tNavigation("profile")}><span /></span>;
  }

  if (!user) {
    return (
      <button type="button" className={`${styles.primaryButton} ${styles.guestNoticeButton}`} onClick={() => login(pathname)}>
        {t("guest.login")}
      </button>
    );
  }

  return (
    <div ref={menuRef} className={styles.accountMenu}>
      <button
        type="button"
        className={styles.accountTrigger}
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-label={tNavigation("profile")}
      >
        <DiscordAvatar src={user.discord.avatarUrl} alt="" width={30} height={30} />
        <span className={styles.accountName}>{user.discord.username}</span>
        <FaChevronDown className={isOpen ? styles.accountChevronOpen : ""} aria-hidden="true" />
      </button>

      {isOpen ? (
        <div className={styles.accountDropdown} role="menu">
          <Link href="/profile" role="menuitem" onClick={() => setIsOpen(false)}>
            <FaUser aria-hidden="true" />
            {tNavigation("profile")}
          </Link>
          <Link href="/ccg/activity" role="menuitem" className={styles.accountPromotedMenuItem} onClick={() => setIsOpen(false)}>
            <FaClockRotateLeft aria-hidden="true" />
            {t("activity.menuLabel")}
          </Link>
          <Link href="/ccg/character-checker" role="menuitem" className={styles.accountPromotedMenuItem} onClick={() => setIsOpen(false)}>
            <FaMagnifyingGlass aria-hidden="true" />
            {t("characterChecker.menuLabel")}
          </Link>
          <Link href="/ccg/rewards" role="menuitem" className={styles.accountPromotedMenuItem} onClick={() => setIsOpen(false)}>
            <FaGift aria-hidden="true" />{t("rewards.title")}
          </Link>
          {user.isAdmin ? (
            <Link href="/admin" role="menuitem" className={styles.accountAdminLink} onClick={() => setIsOpen(false)}>
              <FaGear aria-hidden="true" />
              {tNavigation("adminPanel")}
            </Link>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className={styles.accountLogout}
            onClick={() => {
              setIsOpen(false);
              void logout();
            }}
          >
            <FaArrowRightFromBracket aria-hidden="true" />
            {tNavigation("logout")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
