import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Broadcast Desk is fully dynamic (authenticated pages and API routes), so no
// incremental cache is configured. See https://opennext.js.org/cloudflare/caching
// if you later add ISR or `use cache`.
const config = defineCloudflareConfig();

// Next.js 16 standalone output omits the compiled proxy.ts; copy it after the build.
config.buildCommand = "npm run build && node scripts/copy-proxy-to-standalone.mjs";

export default config;
