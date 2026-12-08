import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import process from "node:process";
import path from "node:path";

// Runtime packages referenced by BoardUI's copied source. Keep these in the
// app manifest instead of relying on the CLI's transient npm installation.
const requiredPackages = {
  "react-aria-components": "^1.23.0",
  "@remixicon/react": "^4.9.0",
  motion: "^15.0.1",
};

const components = [
  "globals",
  "button",
  "input",
  "select",
  "chip",
  "skeleton",
  "table",
  "toast",
  "modal",
  "command-palette",
  "checkbox",
];

const requiredStyles = [
  "src/styles/boardui/globals.css",
  "src/styles/boardui/theme.css",
  "src/styles/boardui/typography.css",
  "src/utils/boardui/cx.ts",
];

const requiredComponents = [
  "src/components/boardui/base/buttons/button",
  "src/components/boardui/base/input/input",
  "src/components/boardui/base/select/select",
  "src/components/boardui/base/badges/chip",
  "src/components/boardui/base/skeleton/skeleton",
  "src/components/boardui/base/table/table",
  "src/components/boardui/base/toast/toast",
  "src/components/boardui/base/modal/modal",
  "src/components/boardui/base/command-palette/command-palette",
  "src/components/boardui/base/checkbox/checkbox",
];

function readManifest() {
  const manifestPath = path.join(process.cwd(), "package.json");
  try {
    return { manifestPath, manifest: JSON.parse(readFileSync(manifestPath, "utf8")) };
  } catch (error) {
    console.error(`Could not read package.json: ${error.message}`);
    process.exit(1);
  }
}

function ensureRequiredPackagesInManifest() {
  const { manifestPath, manifest } = readManifest();
  manifest.dependencies ??= {};
  manifest.devDependencies ??= {};
  let changed = false;

  for (const [name, version] of Object.entries(requiredPackages)) {
    // These are used by browser/runtime components, so they belong in
    // dependencies, not devDependencies.
    const declared = manifest.dependencies[name] ?? manifest.devDependencies[name];
    if (!declared) {
      manifest.dependencies[name] = version;
      changed = true;
    } else if (!manifest.dependencies[name]) {
      manifest.dependencies[name] = declared;
      delete manifest.devDependencies[name];
      changed = true;
    }
  }

  if (changed) {
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log("Added missing BoardUI runtime dependencies to package.json.");
  }
  return changed;
}

function packageIsInstalled(name) {
  const packagePath = path.join(process.cwd(), "node_modules", ...name.split("/"), "package.json");
  return existsSync(packagePath);
}

function runNpmInstall() {
  const command = process.platform === "win32" ? "npm.cmd" : "npm";
  console.log("\n▶ Install and sync project dependencies");
  const result = spawnSync(command, ["install"], {
    cwd: process.cwd(),
    stdio: "inherit",
    shell: process.platform === "win32",
    env: process.env,
  });
  if (result.error) {
    console.error(`Could not run npm install: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error("npm install failed while preparing BoardUI dependencies.");
    process.exit(result.status ?? 1);
  }
}

function isFile(filePath) {
  try {
    return statSync(path.join(process.cwd(), filePath)).isFile();
  } catch {
    return false;
  }
}

function sourceModuleExists(basePath) {
  const candidates = [
    `${basePath}.tsx`,
    `${basePath}.ts`,
    `${basePath}.jsx`,
    `${basePath}.js`,
    path.join(basePath, "index.tsx"),
    path.join(basePath, "index.ts"),
    path.join(basePath, `${path.basename(basePath)}.tsx`),
    path.join(basePath, `${path.basename(basePath)}.ts`),
  ];
  return candidates.some(isFile);
}

function getMissingFiles() {
  return [
    ...requiredStyles.filter((file) => !isFile(file)),
    ...requiredComponents.filter((file) => !sourceModuleExists(file)),
  ];
}

function runBoardUICli(label, args) {
  const command = process.platform === "win32" ? "npx.cmd" : "npx";
  console.log(`\n▶ ${label}`);
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    stdio: "inherit",
    shell: process.platform === "win32",
    env: process.env,
  });
  if (result.error) {
    console.error(`Could not start BoardUI CLI: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`BoardUI setup failed during: ${label}`);
    process.exit(result.status ?? 1);
  }
}

// Do this on every predev/prebuild/pretypecheck. If the CLI previously
// installed packages without saving them to the manifest, this repairs it.
const manifestChanged = ensureRequiredPackagesInManifest();
const missingPackages = Object.keys(requiredPackages).filter((name) => !packageIsInstalled(name));
if (manifestChanged || missingPackages.length > 0) {
  if (missingPackages.length > 0) {
    console.log(`Missing BoardUI runtime packages: ${missingPackages.join(", ")}`);
  }
  runNpmInstall();
  const missingAfterInstall = Object.keys(requiredPackages).filter((name) => !packageIsInstalled(name));
  if (missingAfterInstall.length > 0) {
    console.error(`npm install completed, but these BoardUI runtime packages are still unavailable: ${missingAfterInstall.join(", ")}`);
    console.error("Check your npm registry/network configuration and retry npm install.");
    process.exit(1);
  }
}

const missingBeforeInstall = getMissingFiles();
if (missingBeforeInstall.length === 0) {
  console.log("BoardUI foundations, component source files and runtime dependencies are present.");
  process.exit(0);
}

// A broken older installer can leave a directory named `globals.css`.
for (const cssPath of requiredStyles.filter((file) => file.endsWith(".css"))) {
  const absolutePath = path.join(process.cwd(), cssPath);
  try {
    if (existsSync(absolutePath) && statSync(absolutePath).isDirectory()) {
      let backupPath = `${absolutePath}.directory-backup`;
      let suffix = 1;
      while (existsSync(backupPath)) backupPath = `${absolutePath}.directory-backup-${suffix++}`;
      renameSync(absolutePath, backupPath);
      console.warn(`Moved invalid directory out of the way: ${cssPath} → ${path.basename(backupPath)}`);
    }
  } catch (error) {
    console.error(`Could not prepare BoardUI stylesheet path ${cssPath}: ${error.message}`);
    process.exit(1);
  }
}

console.log("BoardUI installation is incomplete. Missing required source files:");
for (const file of missingBeforeInstall) console.log(`  - ${file}`);

runBoardUICli("Initialize BoardUI foundations", ["--yes", "boardui@latest", "init"]);
runBoardUICli("Install BoardUI globals and required components", [
  "--yes", "boardui@latest", "add", ...components,
]);

// A CLI release may alter the manifest while resolving internal dependencies.
// Reconcile the required runtime packages again before reporting success.
const manifestChangedAfterCli = ensureRequiredPackagesInManifest();
const missingPackagesAfterCli = Object.keys(requiredPackages).filter((name) => !packageIsInstalled(name));
if (manifestChangedAfterCli || missingPackagesAfterCli.length > 0) runNpmInstall();

const stillMissing = getMissingFiles();
if (stillMissing.length > 0) {
  console.error("\nBoardUI CLI finished, but the installation is still incomplete:");
  for (const file of stillMissing) console.error(`  - ${file}`);
  process.exit(1);
}

const packagesStillMissing = Object.keys(requiredPackages).filter((name) => !packageIsInstalled(name));
if (packagesStillMissing.length > 0) {
  console.error(`BoardUI runtime packages still missing: ${packagesStillMissing.join(", ")}`);
  process.exit(1);
}

console.log("\nBoardUI foundations, components and runtime dependencies are ready.");
