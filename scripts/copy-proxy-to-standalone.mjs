// Next.js 16 compiles proxy.ts to .next/server/middleware.js but its standalone
// output omits that file, while the OpenNext Cloudflare adapter expects it.
// Copy it across after `next build` so the adapter can bundle the proxy.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";

const source = path.join(".next", "server", "middleware.js");
const target = path.join(".next", "standalone", ".next", "server", "middleware.js");

if (existsSync(source) && existsSync(path.dirname(path.dirname(target)))) {
  mkdirSync(path.dirname(target), { recursive: true });
  copyFileSync(source, target);
  console.log("Copied proxy bundle into standalone output.");
}
