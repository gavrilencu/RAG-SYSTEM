import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // build separat pentru un mediu de test (ex. NEXT_DIST_DIR=.next-test), fără a atinge build-ul principal
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // în Docker: server Node minimal, fără node_modules complete (imagine mică)
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
