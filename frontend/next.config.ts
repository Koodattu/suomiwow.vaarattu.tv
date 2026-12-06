import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  experimental: {
    // Reopening a page visited in the last 30 seconds reuses its render instead of asking the server again.
    staleTimes: { dynamic: 30 },
  },
  async rewrites() {
    const backendUrl = process.env.API_URL || "http://localhost:3001";
    return [
      {
        source: "/api/ccg/media/assets/:assetId",
        destination: `${backendUrl}/api/ccg/media/assets/:assetId`,
      },
      {
        source: "/api/ccg/media/supporter/:assetId",
        destination: `${backendUrl}/api/ccg/media/supporter/:assetId`,
      },
      // Wowhead's model viewer and its files, for the Forever 3D character (ForeverModelViewer.tsx). Wowhead
      // sends no CORS headers, so the browser loads them from this site; Wowhead's own cache headers pass through.
      {
        source: "/modelviewer/classicplus/:path*",
        destination: "https://wow.zamimg.com/modelviewer/classicplus/:path*",
      },
    ];
  },
  async redirects() {
    return [
      {
        source: "/fun/ccg/:path*",
        destination: "/ccg/:path*",
        permanent: true,
      },
    ];
  },
  output: "standalone",
  // Include Sharp's platform binaries in the minimal production image.
  outputFileTracingIncludes: {
    "/*": ["./node_modules/@img/**/*"],
  },
  images: {
    localPatterns: [
      {
        pathname: "/**",
        search: "",
      },
      {
        pathname: "/api/ccg/render",
      },
    ],
    qualities: [75, 95],
    remotePatterns: [
      {
        protocol: "http",
        hostname: "localhost",
        port: "3001",
        pathname: "/icons/**",
      },
      {
        protocol: "http",
        hostname: "backend",
        port: "3001",
        pathname: "/icons/**",
      },
      {
        protocol: "https",
        hostname: "cdn.raiderio.net",
        pathname: "/images/wow/icons/**",
      },
      {
        protocol: "https",
        hostname: "**",
        pathname: "/icons/**",
      },
      {
        protocol: "https",
        hostname: "render.worldofwarcraft.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "cdn.discordapp.com",
        pathname: "/**",
      },
    ],
    // Local development uses backend hostnames that the image optimizer cannot resolve reliably.
    unoptimized: process.env.NODE_ENV === "development",
  },
};

export default withNextIntl(nextConfig);
