$ErrorActionPreference = "Stop"

$node = Get-Command node -ErrorAction SilentlyContinue
$npm = Get-Command npm -ErrorAction SilentlyContinue
if (-not $node -or -not $npm) {
    throw "browserdock needs Node.js 20+ and npm. Install Node.js from https://nodejs.org, then rerun this installer."
}

$nodeMajor = [int](& node -p "Number(process.versions.node.split('.')[0])")
if ($nodeMajor -lt 20) {
    throw "browserdock needs Node.js 20 or newer; found $(& node --version)."
}

Write-Host "Installing browserdock from github.com/browserdock/browserdock..."
& npm install --global "github:browserdock/browserdock#main"
if ($LASTEXITCODE -ne 0) {
    throw "browserdock installation failed (npm exited $LASTEXITCODE)."
}

Write-Host "`nInstalled. Start the browserdock app with:"
Write-Host "  browserdock --open"
Write-Host "`nConnect Claude Code with:"
Write-Host "  claude mcp add browserdock -- browserdock mcp"
