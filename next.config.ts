import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Keep Turbopack scoped to this app instead of detecting a lockfile in the
  // parent user directory on Windows machines.
  turbopack: {
    root: process.cwd(),
  },
  // This is an application project, so don't generate AI-agent instructions
  // or upgrade reminder blocks in the repository on every dev-server start.
  agentRules: false,
};

export default nextConfig;

// Lets `next dev` read Cloudflare bindings and variables from wrangler.jsonc / .dev.vars.
initOpenNextCloudflareForDev();
