$ErrorActionPreference = "Stop"

$node = Get-Command node -ErrorAction SilentlyContinue
$npm = Get-Command npm -ErrorAction SilentlyContinue
$curl = Get-Command curl.exe -ErrorAction SilentlyContinue
$tar = Get-Command tar.exe -ErrorAction SilentlyContinue
if (-not $node -or -not $npm -or -not $curl -or -not $tar) {
    throw "browserdock needs Node.js 20+, npm, curl.exe and tar.exe. Install Node.js from https://nodejs.org, then rerun this installer."
}

$nodeMajor = [int](& node -p "Number(process.versions.node.split('.')[0])")
if ($nodeMajor -lt 20) {
    throw "browserdock needs Node.js 20 or newer; found $(& node --version)."
}

Write-Host "Installing browserdock from github.com/browserdock/browserdock..."
$work = Join-Path $env:TEMP ("browserdock-install-" + [guid]::NewGuid().ToString("N"))
$archive = Join-Path $work "browserdock.tar.gz"
$source = Join-Path $work "source"
New-Item -ItemType Directory -Path $source -Force | Out-Null
try {
    & curl.exe -fsSL "https://codeload.github.com/browserdock/browserdock/tar.gz/refs/heads/main" -o $archive
    if ($LASTEXITCODE -ne 0) { throw "Could not download the browserdock source archive." }
    & tar.exe -xzf $archive --strip-components=1 -C $source
    if ($LASTEXITCODE -ne 0) { throw "Could not unpack the browserdock source archive." }

    Push-Location $source
    & npm ci --include=dev --ignore-scripts
    if ($LASTEXITCODE -ne 0) { throw "Installing build dependencies failed (npm exited $LASTEXITCODE)." }
    & npm run build
    if ($LASTEXITCODE -ne 0) { throw "Building browserdock failed (npm exited $LASTEXITCODE)." }
    & npm pack --silent --pack-destination $work
    if ($LASTEXITCODE -ne 0) { throw "Packaging browserdock failed (npm exited $LASTEXITCODE)." }
    $packageArchive = Get-ChildItem -Path $work -Filter "browserdock-*.tgz" | Select-Object -First 1
    if (-not $packageArchive) { throw "Could not create the browserdock install package." }
    & npm install --global --ignore-scripts $packageArchive.FullName
    if ($LASTEXITCODE -ne 0) { throw "Installing browserdock failed (npm exited $LASTEXITCODE)." }
} finally {
    if ((Get-Location).Path -eq $source) { Pop-Location }
    Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}

Write-Host "`nInstalled. Start the browserdock app with:"
Write-Host "  browserdock --open"
Write-Host "`nConnect Claude Code with:"
Write-Host "  claude mcp add browserdock -- browserdock mcp"
