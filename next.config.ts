import type { NextConfig } from "next";

// Cache Components is off on purpose: every screen in Rewind is per-user and
// dynamic, and the recording screens must fully unmount (releasing the mic)
// when the user navigates away rather than being kept alive in <Activity>.
const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  serverExternalPackages: ["postgres"],
};

export default nextConfig;
