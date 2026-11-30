import type { NextConfig } from "next";

// Cache Components is off on purpose: every screen in Rewind is per-user and
// dynamic, and the recording screens must fully unmount (releasing the mic)
// when the user navigates away rather than being kept alive in <Activity>.
const nextConfig: NextConfig = {
  // Minimal self-contained server for the Docker image (see Dockerfile).
  output: "standalone",
  // lib/storage.ts resolves process.cwd()/.data at runtime; never trace local
  // recordings or the TTS cache into the standalone bundle.
  outputFileTracingExcludes: { "/*": [".data/**/*"] },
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
