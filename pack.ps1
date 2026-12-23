# Run from the project folder after `pnpm build`:
#   powershell -ExecutionPolicy Bypass -File pack.ps1
$ErrorActionPreference = "Stop"
if (-not (Test-Path "dist/index.js")) { throw "dist/index.js not found. Run: pnpm build" }
$name = (Get-Content plugin.json -Raw | ConvertFrom-Json).name
$out = "out"
$stage = Join-Path $out $name
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null
Copy-Item plugin.json, package.json, main.py, engine.py, LICENSE $stage
Copy-Item dist -Destination $stage -Recurse
# tar.exe ships with Windows 10/11 and stores forward-slash paths, as Decky expects
tar.exe -a -c -f "$out/$name.zip" -C $out $name
Write-Host "Done: $out/$name.zip"
