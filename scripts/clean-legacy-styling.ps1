$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot

# Remove the stale PostCSS configuration that tries to load Tailwind v4.
$legacyPostcssFiles = @(
  "postcss.config.js",
  "postcss.config.cjs"
)
foreach ($name in $legacyPostcssFiles) {
  $path = Join-Path $projectRoot $name
  if (Test-Path $path) {
    Remove-Item $path -Force
    Write-Host "Removed $name"
  }
}

$postcssPath = Join-Path $projectRoot "postcss.config.mjs"
if (Test-Path $postcssPath) {
  $postcssText = Get-Content $postcssPath -Raw
  if ($postcssText -match '@tailwindcss/postcss|tailwindcss\s*:') {
    @'
// Broadcast Desk uses plain CSS. Keep PostCSS configured without Tailwind plugins.
const config = { plugins: {} };
export default config;
'@ | Set-Content -Path $postcssPath -Encoding utf8
    Write-Host "Replaced legacy Tailwind PostCSS configuration"
  }
}

$legacyConfigFiles = @(
  "tailwind.config.js",
  "tailwind.config.cjs",
  "tailwind.config.ts",
  "tailwind.config.mjs"
)
foreach ($name in $legacyConfigFiles) {
  $path = Join-Path $projectRoot $name
  if (Test-Path $path) {
    Remove-Item $path -Force
    Write-Host "Removed $name"
  }
}

$nextCache = Join-Path $projectRoot ".next"
if (Test-Path $nextCache) {
  Remove-Item $nextCache -Recurse -Force
  Write-Host "Cleared .next build cache"
}

Write-Host "Legacy styling cleanup complete. Run npm install, then npm run build."
