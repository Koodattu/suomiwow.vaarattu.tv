"use client";

import Image, { type ImageProps } from "next/image";
import { useState } from "react";
import { getDiscordDefaultAvatarUrl } from "@/lib/discord-avatar";

type DiscordAvatarProps = Omit<ImageProps, "src" | "unoptimized" | "onError"> & { src: string };

/** A Discord avatar that shows Discord's default avatar when the saved image no longer exists. */
export default function DiscordAvatar({ src, alt, ...props }: DiscordAvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return <Image {...props} src={failedSrc === src ? getDiscordDefaultAvatarUrl(src) : src} alt={alt} unoptimized onError={() => setFailedSrc(src)} />;
}
